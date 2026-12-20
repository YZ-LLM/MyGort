// llm-advisor/select — yerel seçici model adaylardan her rol için model seçer; MyGort seçimi kesin kurallarla doğrular
// (Ümit 2026-12-20: "hangisinde hangisi kullanılacak seçer; kullanıcı beğenmezse değiştirir"; seçici yerel model, API anahtarı yok).
//
// Kesin kurallar (doğrulama; seçici modelin sözüne güvenilmez):
//   - Her rol tam olarak listedeki bir adaya atanır.
//   - En çok MAX_MODELS farklı model (indirme ve disk sınırı).
//   - Yazan denetlemez: Faz 8 (kod yazımı) modeli Faz 9 (risk incelemesi) ve Faz 13 (güvenlik) modeliyle aynı olamaz
//     (birden çok aday varsa).

import { MODEL_USING_PHASE_KEYS } from "../local-models.js";
import type { Candidate } from "./candidates.js";

export const MAX_MODELS = 4;

export const PHASE_ROLE_NOTES: Record<(typeof MODEL_USING_PHASE_KEYS)[number], string> = {
  "0": "debugging, root cause (agentic, tools)",
  "1": "intent gathering, asks the user questions",
  "2": "precision audit of the request",
  "3": "engineering brief, planning",
  "4": "writing the specification",
  "5": "building the UI code (agentic coding)",
  "7": "database schema design",
  "8": "main implementation, BDD + TDD (agentic coding; the writer)",
  "9": "risk review of the written code (the reviewer; must differ from phase 8)",
  "10": "lint gate repairs",
  "11": "simplification gate repairs",
  "12": "performance gate repairs",
  "13": "security review and repairs (must differ from phase 8)",
  "14": "unit test gate repairs",
  "15": "integration test gate repairs",
  "16": "end-to-end test gate repairs",
  "17": "penetration test repairs",
};

export const EXTRA_ROLES: Record<string, string> = {
  translator: "translates between the user's language and English; no tools needed; speed matters most",
  main: "default model for work outside phase settings",
  orchestrator: "routing and helper steps",
  plan_model: "writes plans in plan mode (strong reasoning)",
  "tier:strong": "strong tier: planning and reviewing work",
  "tier:balanced": "balanced tier: writing and fixing code",
};

export function allRoles(): string[] {
  return [...MODEL_USING_PHASE_KEYS.map((k) => `phase:${k}`), ...Object.keys(EXTRA_ROLES)];
}

/** SAF: istemde rol anahtarı (küçük modeller ":" içeren anahtarı bozuyor; canlı deneme 2026-12-20: "phase:0" → "phase_0"). */
export const promptRoleKey = (role: string): string => role.replace(":", "_");

/** SAF: istemde aday takma adı. Uzun Hugging Face kimliğini küçük model kısaltıp bozuyordu; kısa ad birebir geri döner. */
export const candidateAlias = (i: number): string => `c${i + 1}`;

/** İstemdeki aday sayısı tavanı: kurulu adaylar her zaman, kalan yer en çok indirilen Hugging Face adaylarına (istem kısa kalsın). */
export const MAX_PROMPT_CANDIDATES = 16;

export interface Selection {
  assignments: Record<string, string>;
  reasons: Record<string, string>;
}

/** SAF: seçici modele giden istem. Aday kartları ölçülebilir bilgiyle (boyut, yük oranı, tahmini hız, indirme, taban model). */
export function buildSelectionPrompt(candidates: readonly (Candidate & { estTps: number | null })[], machine: string): { system: string; user: string } {
  const cards = candidates.map((c, i) => ({
    id: candidateAlias(i),
    name: c.repo,
    quant: c.quant,
    source: c.source,
    file_gb: Math.round((c.fileBytes / 1073741824) * 100) / 100,
    load_share: Math.round(c.loadShare * 100) / 100,
    est_tokens_per_sec: c.estTps === null ? null : Math.round(c.estTps),
    params_b: c.totalParamsB,
    active_params_b: c.activeParamsB,
    downloads: c.downloads,
    base_model: c.baseModel,
    last_modified: c.lastModified,
  }));
  const roles = Object.fromEntries([
    ...MODEL_USING_PHASE_KEYS.map((k) => [promptRoleKey(`phase:${k}`), PHASE_ROLE_NOTES[k]]),
    ...Object.entries(EXTRA_ROLES).map(([k, v]) => [promptRoleKey(k), v]),
  ]);
  const system =
    "You choose local open-weight models for MyGort, an app that builds software in phases with strict gates. " +
    "Pick for each role the candidate with the best intelligence for that job, then speed. Use what you know about each model " +
    "family, its fine-tune and the teachers it was distilled from; prefer models with tool calling for agentic roles. " +
    "Rules: use at most " + MAX_MODELS + " distinct models; the phase 8 model (writer) must differ from the phase 9 and phase 13 " +
    "models (reviewers), ideally from a different family or teacher; prefer load_share between 0.60 and 0.75 for heavy roles. " +
    "Answer with JSON only, no other text. Use the role keys exactly as given and the short candidate ids (c1, c2, ...): " +
    "{\"assignments\": {\"phase_8\": \"c3\", ...every role...}, \"reasons\": {\"c3\": \"one short English sentence on why\"}}.";
  const user = `Machine: ${machine}\nRoles: ${JSON.stringify(roles)}\nCandidates: ${JSON.stringify(cards)}`;
  return { system, user };
}

const strings = (o: unknown): Record<string, string> =>
  Object.fromEntries(Object.entries((o ?? {}) as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string"));

/** SAF: `"key": {` ile başlayan nesneyi ayraç sayarak keser (dizgi içindeki ayraçlar sayılmaz). */
function objectAfter(text: string, key: string): string | null {
  const k = text.indexOf(`"${key}"`);
  if (k < 0) return null;
  const a = text.indexOf("{", k);
  if (a < 0) return null;
  let depth = 0;
  let inStr = false;
  for (let i = a; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (ch === "\\") i++;
      else if (ch === '"') inStr = false;
    } else if (ch === '"') inStr = true;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) return text.slice(a, i + 1);
  }
  return null;
}

function parseObject(raw: string | null): Record<string, string> | null {
  if (raw === null) return null;
  try {
    return strings(JSON.parse(raw));
  } catch {
    return null;
  }
}

/**
 * SAF: cevaptan seçim. Atamalar ve gerekçeler ayrı okunur: gerekçe kısmı bozuksa (canlı deneme: `"c4","…"`) atamalar yine
 * geçerlidir, gerekçeler boş kalır. Atamalar okunamazsa null.
 */
export function parseSelection(text: string): Selection | null {
  const assignments = parseObject(objectAfter(text, "assignments"));
  if (assignments === null) return null;
  return { assignments, reasons: parseObject(objectAfter(text, "reasons")) ?? {} };
}

/** SAF: istem adlarını (phase_8, c3) gerçek adlara (phase:8, aday kimliği) çevirir; tanınmayan ad olduğu gibi kalır (doğrulama yakalar). */
export function resolveAliases(sel: Selection, candidates: readonly Candidate[]): Selection {
  const byAlias = new Map(candidates.map((c, i) => [candidateAlias(i), c.id]));
  const byKey = new Map(allRoles().map((r) => [promptRoleKey(r), r]));
  const id = (v: string) => byAlias.get(v.trim()) ?? v;
  const assignments = Object.fromEntries(Object.entries(sel.assignments).map(([k, v]) => [byKey.get(k) ?? k, id(v)]));
  const reasons = Object.fromEntries(Object.entries(sel.reasons).map(([k, v]) => [id(k), v]));
  return { assignments, reasons };
}

/** SAF: isteme girecek adaylar (kurulular önce, sonra en çok indirilenler; en çok MAX_PROMPT_CANDIDATES). */
export function promptCandidates<T extends Candidate>(candidates: readonly T[]): T[] {
  const installed = candidates.filter((c) => c.source === "installed");
  const hf = candidates.filter((c) => c.source !== "installed").sort((a, b) => (b.downloads ?? 0) - (a.downloads ?? 0));
  return [...installed, ...hf].slice(0, Math.max(MAX_PROMPT_CANDIDATES, installed.length));
}

/** SAF: kesin kurallar; ihlal listesi (boşsa geçerli). */
export function validateSelection(sel: Selection, candidates: readonly Candidate[]): string[] {
  const ids = new Set(candidates.map((c) => c.id));
  const errors: string[] = [];
  for (const role of allRoles()) {
    const id = sel.assignments[role];
    if (!id) errors.push(`${promptRoleKey(role)} atanmadı`);
    else if (!ids.has(id)) errors.push(`${promptRoleKey(role)}: aday listesinde olmayan model (${id})`);
  }
  const distinct = new Set(allRoles().map((r) => sel.assignments[r]).filter(Boolean));
  if (distinct.size > MAX_MODELS) errors.push(`${distinct.size} farklı model seçildi (en çok ${MAX_MODELS})`);
  const writer = sel.assignments["phase:8"];
  if (candidates.length > 1 && writer) {
    for (const r of ["phase:9", "phase:13"]) {
      if (sel.assignments[r] === writer) errors.push(`yazan denetlemez: ${promptRoleKey(r)} Faz 8 ile aynı model (${writer})`);
    }
  }
  return errors;
}
