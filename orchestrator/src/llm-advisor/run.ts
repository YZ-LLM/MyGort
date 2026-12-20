// llm-advisor/run — LLM önerisinin akışı (Ümit 2026-12-20). Her adım görünür ilerleme yazar; başarısız adım görünür hata
// ile durur (kural 4), yarım ayar kaydedilmez.
//
// 0. Ayarlar en yükseğe (GPU sınırı, 8 bit bağlam belleği, en uzun bağlam; `maximize.ts`).  1. Kaynaklar → yük aralığı.  2. Kurulu modeller; varsa biri ölçülür → etkin bant genişliği.  3. Hugging Face adayları +
// kurulu adaylar, tahmini hız.  4. Seçici model (kurulu en iyi; yoksa indirilir).  5. Seçici rolleri atar; kesin kurallarla
// doğrulanır, ihlal varsa ihlaller bir kez geri verilir.  6. Disk alanı denetlenir, seçilen modeller hemen indirilir.
// 7. Araç desteği: araç çağıramayan model yalnız tercüman olabilir.  8. Her model gerçek hızla ölçülür.  9. Ayarlar doldurulur.

import type { OllamaModelList, OllamaPullProgress, OllamaSpeed } from "../ollama.js";
import { OLLAMA_MODEL_PREFIX } from "../ollama.js";
import { installedCandidates, type Candidate, type CandidateList, type InstalledInfo } from "./candidates.js";
import type { ContextSpec } from "./memory.js";
import { contextForModels, type MaximizeResult } from "./maximize.js";
import { loadBandBytes, type SystemResources } from "./resources.js";
import { allRoles, buildSelectionPrompt, parseSelection, promptCandidates, resolveAliases, validateSelection, type Selection } from "./select.js";
import { pickSelector } from "./selector.js";
import { bandwidthFrom, estimateTps } from "./speed.js";

export type AdvisorStage = "resources" | "measure" | "search" | "selector" | "select" | "download" | "verify" | "save";

export interface AdvisorProgress {
  stage: AdvisorStage;
  message: string;
  /** İndirmede 0–100. */
  percent?: number;
}

export interface AdvisorDeps {
  readResources: () => Promise<SystemResources>;
  listInstalled: () => Promise<OllamaModelList>;
  hfCandidates: (band: { min: number; max: number }, modelMemoryBytes: number, context: number | ContextSpec) => Promise<CandidateList>;
  /** Kurulu modelin yapısı (katman, dikkat başı) ve sohbet şablonu. */
  installedInfo: (model: string) => Promise<InstalledInfo>;
  /** Ayardaki yerel bağlam uzunluğu (Ollama bu uzunlukla açılır). */
  contextTokens: () => number;
  /** Aramadan önce ayarları en yükseğe çeker; yeni kaynaklar ve bağlam döner. Yoksa ayar olduğu gibi, bağlam 16 bit. */
  maximize?: (r: SystemResources) => Promise<MaximizeResult>;
  measureSpeed: (model: string) => Promise<{ ok: true; speed: OllamaSpeed } | { ok: false; error: string }>;
  pull: (model: string, onProgress: (p: OllamaPullProgress) => void) => Promise<string | null>;
  capabilities: (model: string) => Promise<string[] | null>;
  /**
   * Gerçek araç çağrısı denemesi (Ümit 2026-12-20, video dersi: araç hatası çoğu kez etiketten değil çağrının bozulmasından
   * gelir). Yoksa yalnız Ollama'nın etiketine bakılır.
   */
  probeTools?: (model: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  /** Yerel seçici modele tek çağrı (`ollama:<ad>` kimliğiyle); metin ya da hata. */
  ask: (modelId: string, system: string, user: string) => Promise<{ ok: true; text: string } | { ok: false; error: string }>;
  freeDiskBytes: () => Promise<number>;
  progress: (p: AdvisorProgress) => void;
}

export interface AdvisorModelReport {
  id: string;
  roles: string[];
  tokensPerSecond: number | null;
  residentBytes: number | null;
  tools: boolean | null;
  /** İndirilen sürüm (Ollama dosya özeti); okunamazsa null. */
  digest: string | null;
}

export interface AdvisorResult {
  machine: string;
  selector: string;
  /** Rol → `ollama:<ad>` (araç desteği yüzünden düşen roller burada yok). */
  assignments: Record<string, string>;
  reasons: Record<string, string>;
  models: AdvisorModelReport[];
  warnings: string[];
}

const GB = 1073741824;
const gb = (b: number) => `${(b / GB).toFixed(1)} GB`;

async function gatherCandidates(
  d: AdvisorDeps,
  r: SystemResources,
  context: ContextSpec,
): Promise<{ candidates: (Candidate & { estTps: number | null })[]; bandwidth: number | null; dropped: string[] }> {
  const band = loadBandBytes(r);
  const ctx = context.tokens;
  const listed = await d.listInstalled();
  if (!listed.ok) throw new Error(`Ollama'ya ulaşılamadı: ${listed.error}`);
  const infos = new Map<string, InstalledInfo>();
  for (const m of listed.models) infos.set(m.name, await d.installedInfo(m.name));
  const inst = installedCandidates(listed.models, infos, band, r.modelMemoryBytes, context);
  const installed = inst.candidates;
  let bandwidth: number | null = null;
  const probe = [...installed].sort((a, b) => a.fileBytes - b.fileBytes)[0];
  if (probe) {
    d.progress({ stage: "measure", message: `Makine ölçülüyor: ${probe.id} ile kısa üretim` });
    const m = await d.measureSpeed(probe.id);
    if (m.ok) bandwidth = bandwidthFrom(m.speed.tokensPerSecond, probe);
    else d.progress({ stage: "measure", message: `Ölçüm yapılamadı (${m.error}); hız tahmini kurulumdan sonraya kaldı` });
  }
  d.progress({ stage: "search", message: `Hugging Face'te ${ctx} token bağlamla birlikte en çok ${gb(band.max)} tutan modeller aranıyor` });
  const hfList = await d.hfCandidates(band, r.modelMemoryBytes, context);
  const dropped = [...inst.dropped, ...hfList.dropped];
  if (dropped.length > 0) d.progress({ stage: "search", message: `Elenen ${dropped.length} model: ${dropped.join("; ")}` });
  const seen = new Set(installed.map((c) => c.id));
  const all = [...installed, ...hfList.candidates.filter((c) => !seen.has(c.id))];
  if (all.length === 0) throw new Error(`Bu makineye (${r.machine}) uyan aday model bulunamadı`);
  return { candidates: all.map((c) => ({ ...c, estTps: estimateTps(c, bandwidth) })), bandwidth, dropped };
}

async function pullWithProgress(d: AdvisorDeps, model: string): Promise<void> {
  let last = -1;
  const err = await d.pull(model, (p) => {
    const pct = p.total && p.completed !== null ? Math.floor((p.completed / p.total) * 100) : undefined;
    if (pct !== undefined && pct === last) return;
    if (pct !== undefined) last = pct;
    d.progress({ stage: "download", message: `${model}: ${p.status}`, ...(pct !== undefined ? { percent: pct } : {}) });
  });
  if (err) throw new Error(`${model} indirilemedi: ${err}`);
}

async function chooseWithSelector(d: AdvisorDeps, selectorId: string, all: (Candidate & { estTps: number | null })[], machine: string): Promise<Selection> {
  const cands = promptCandidates(all);
  const p = buildSelectionPrompt(cands, machine);
  let user = p.user;
  for (let attempt = 1; attempt <= 2; attempt++) {
    d.progress({ stage: "select", message: `${selectorId} rolleri seçiyor (deneme ${attempt}/2)` });
    const res = await d.ask(OLLAMA_MODEL_PREFIX + selectorId, p.system, user);
    if (!res.ok) throw new Error(`Seçici model cevap vermedi: ${res.error}`);
    const parsed = parseSelection(res.text);
    const sel = parsed ? resolveAliases(parsed, cands) : null;
    const errors = sel ? validateSelection(sel, cands) : ["no readable \"assignments\" JSON object"];
    if (errors.length === 0) return sel!;
    if (attempt === 2) throw new Error(`Seçim kurallara uymadı: ${errors.join("; ")}`);
    user = `${p.user}\nYour previous answer broke these rules, fix them: ${errors.join("; ")}`;
  }
  throw new Error("ulaşılmaz");
}

async function ensureDisk(d: AdvisorDeps, toDownload: Candidate[]): Promise<void> {
  const need = toDownload.reduce((s, c) => s + c.fileBytes, 0) * 1.1;
  if (need === 0) return;
  const free = await d.freeDiskBytes();
  if (free < need) throw new Error(`Disk alanı yetmiyor: ${gb(need)} gerekli, ${gb(free)} boş`);
}

async function verifyModels(d: AdvisorDeps, sel: Selection): Promise<{ assignments: Record<string, string>; models: AdvisorModelReport[]; warnings: string[] }> {
  const assignments: Record<string, string> = {};
  const warnings: string[] = [];
  const models: AdvisorModelReport[] = [];
  for (const id of new Set(Object.values(sel.assignments))) {
    const roles = allRoles().filter((r) => sel.assignments[r] === id);
    const caps = await d.capabilities(id);
    let tools = caps === null ? null : caps.includes("tools");
    if (tools === true && d.probeTools) {
      d.progress({ stage: "verify", message: `${id}: araç çağrısı deneniyor` });
      const p = await d.probeTools(id);
      if (!p.ok) {
        tools = false;
        warnings.push(`${id}: etiketi araç destekliyor ama deneme çağrısı başarısız (${p.error})`);
      }
    }
    d.progress({ stage: "verify", message: `${id}: hız ölçülüyor` });
    const m = await d.measureSpeed(id);
    if (!m.ok) warnings.push(`${id}: hız ölçülemedi (${m.error})`);
    const kept = tools === false ? roles.filter((r) => r === "translator") : roles;
    if (kept.length < roles.length) warnings.push(`${id} araç çağıramıyor; şu rollere atanmadı (eski ayar kalır): ${roles.filter((r) => !kept.includes(r)).join(", ")}`);
    for (const r of kept) assignments[r] = OLLAMA_MODEL_PREFIX + id;
    models.push({ id, roles: kept, tokensPerSecond: m.ok ? m.speed.tokensPerSecond : null, residentBytes: m.ok ? m.speed.residentBytes : null, tools, digest: null });
  }
  return { assignments, models, warnings };
}

/** I/O: LLM önerisinin tamamı. Hata fırlatırsa hiçbir ayar kaydedilmemiştir. */
export async function runLlmAdvisor(d: AdvisorDeps): Promise<AdvisorResult> {
  d.progress({ stage: "resources", message: "Sistem kaynakları okunuyor" });
  const r0 = await d.readResources();
  const { resources: r, context, applyContext }: MaximizeResult = d.maximize
    ? await d.maximize(r0)
    : { resources: r0, context: { tokens: d.contextTokens(), kvBytes: 2 } };
  d.progress({ stage: "resources", message: `${r.machine}; model belleği ${gb(r.modelMemoryBytes)}${r.estimated ? " (tahmin)" : ""}` });
  const { candidates, dropped } = await gatherCandidates(d, r, context);
  const pick = pickSelector(candidates);
  if (!pick) throw new Error("Seçimi yapacak model bulunamadı");
  if (pick.needsDownload) {
    d.progress({ stage: "selector", message: `Kurulu model yok; seçici model indiriliyor: ${pick.candidate.id} (${gb(pick.candidate.fileBytes)})` });
    await ensureDisk(d, [pick.candidate]);
    await pullWithProgress(d, pick.candidate.id);
  } else d.progress({ stage: "selector", message: `Seçici model: ${pick.candidate.id}` });
  const sel = await chooseWithSelector(d, pick.candidate.id, candidates, r.machine);
  const chosenIds = new Set(Object.values(sel.assignments));
  // Bağlam: seçilen modellerin hepsine sığan en uzun (ölçüm ve doğrulama bu bağlamla yapılsın diye indirmeden önce).
  if (applyContext) await applyContext(contextForModels(candidates.filter((c) => chosenIds.has(c.id)), loadBandBytes(r).max, context.kvBytes, context.tokens));
  const toDownload = candidates.filter((c) => chosenIds.has(c.id) && c.source === "huggingface" && c.id !== (pick.needsDownload ? pick.candidate.id : ""));
  await ensureDisk(d, toDownload);
  for (const c of toDownload) await pullWithProgress(d, c.id);
  const v = await verifyModels(d, sel);
  // Sürüm kaydı: hangi dosyanın indiği. Aynı ad sonradan yeniden indirilip değişirse bir sonraki koşu bunu uyarı olarak yazar.
  const after = await d.listInstalled();
  const digests = new Map(after.ok ? after.models.map((m) => [m.name, m.digest ?? null] as const) : []);
  for (const m of v.models) m.digest = digests.get(m.id) ?? null;
  const warnings = dropped.length > 0 ? [`Aday olmayan modeller: ${dropped.join("; ")}`, ...v.warnings] : v.warnings;
  return { machine: r.machine, selector: pick.candidate.id, assignments: v.assignments, reasons: sel.reasons, models: v.models, warnings };
}

