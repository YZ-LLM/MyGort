// llm-advisor/run — LLM önerisinin akışı (Ümit 2026-12-20). Her adım görünür ilerleme yazar; başarısız adım görünür hata
// ile durur (kural 4), yarım ayar kaydedilmez.
//
// 0. Ayarlar en yükseğe (GPU sınırı, 8 bit bağlam belleği; `maximize.ts`).  1. Kaynaklar → yük aralığı.  2. Kurulu adaylar +
// Hugging Face adayları.  3. Roller sabit kurallarla atanır (`select.ts`).  4. Bağlam seçilen modellere göre.  5. Disk alanı
// denetlenir, seçilen modeller hemen indirilir.  6. Araç desteği gerçek çağrıyla: araç çağıramayan model yalnız tercüman olabilir.
// 7. Her model gerçek hızla ölçülür.  8. Ayarlar doldurulur.

import type { OllamaModelList, OllamaPullProgress, OllamaSpeed } from "../ollama.js";
import { OLLAMA_MODEL_PREFIX } from "../ollama.js";
import { installedCandidates, type Candidate, type CandidateList, type InstalledInfo } from "./candidates.js";
import type { ContextSpec } from "./memory.js";
import { contextForModels, type MaximizeResult } from "./maximize.js";
import { loadBandBytes, type SystemResources } from "./resources.js";
import { allRoles, selectByRules, type Selection } from "./select.js";

export type AdvisorStage = "resources" | "search" | "select" | "download" | "verify" | "save";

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
): Promise<{ candidates: Candidate[]; dropped: string[] }> {
  const band = loadBandBytes(r);
  const ctx = context.tokens;
  const listed = await d.listInstalled();
  if (!listed.ok) throw new Error(`Ollama'ya ulaşılamadı: ${listed.error}`);
  const infos = new Map<string, InstalledInfo>();
  for (const m of listed.models) infos.set(m.name, await d.installedInfo(m.name));
  const inst = installedCandidates(listed.models, infos, band, r.modelMemoryBytes, context);
  const installed = inst.candidates;
  d.progress({ stage: "search", message: `Hugging Face'te ${ctx} token bağlamla birlikte en çok ${gb(band.max)} tutan modeller aranıyor` });
  const hfList = await d.hfCandidates(band, r.modelMemoryBytes, context);
  const dropped = [...inst.dropped, ...hfList.dropped];
  if (dropped.length > 0) d.progress({ stage: "search", message: `Elenen ${dropped.length} model: ${dropped.join("; ")}` });
  const seen = new Set(installed.map((c) => c.id));
  const all = [...installed, ...hfList.candidates.filter((c) => !seen.has(c.id))];
  if (all.length === 0) throw new Error(`Bu makineye (${r.machine}) uyan aday model bulunamadı`);
  return { candidates: all, dropped };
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
    // Ölçüm modeli yükleyerek yapılır: yüklenemeyen model (canlı 2026-12-20: Ternary Bonsai, Ollama HTTP 500) hiçbir role atanmaz;
    // atanan rolün eski ayarı kalır (boşsa ana model).
    if (!m.ok) warnings.push(`${id}: yüklenemedi ya da ölçülemedi, hiçbir role atanmadı (${m.error})`);
    const kept = !m.ok ? [] : tools === false ? roles.filter((r) => r === "translator") : roles;
    if (m.ok && kept.length < roles.length) warnings.push(`${id} araç çağıramıyor; şu rollere atanmadı (eski ayar kalır): ${roles.filter((r) => !kept.includes(r)).join(", ")}`);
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
  const sel = selectByRules(candidates);
  if (!sel) throw new Error(`Bu makineye (${r.machine}) uyan aday model bulunamadı`);
  d.progress({ stage: "select", message: `Roller kurallarla atandı: ${[...new Set(Object.values(sel.assignments))].join(", ")}` });
  const chosenIds = new Set(Object.values(sel.assignments));
  // Bağlam: seçilen modellerin hepsine sığan en uzun (ölçüm ve doğrulama bu bağlamla yapılsın diye indirmeden önce).
  if (applyContext) await applyContext(contextForModels(candidates.filter((c) => chosenIds.has(c.id)), loadBandBytes(r).max, context.kvBytes, context.tokens));
  const toDownload = candidates.filter((c) => chosenIds.has(c.id) && c.source === "huggingface");
  await ensureDisk(d, toDownload);
  for (const c of toDownload) await pullWithProgress(d, c.id);
  const v = await verifyModels(d, sel);
  // Sürüm kaydı: hangi dosyanın indiği. Aynı ad sonradan yeniden indirilip değişirse bir sonraki koşu bunu uyarı olarak yazar.
  const after = await d.listInstalled();
  const digests = new Map(after.ok ? after.models.map((m) => [m.name, m.digest ?? null] as const) : []);
  for (const m of v.models) m.digest = digests.get(m.id) ?? null;
  const warnings = dropped.length > 0 ? [`Aday olmayan modeller: ${dropped.join("; ")}`, ...v.warnings] : v.warnings;
  return { machine: r.machine, assignments: v.assignments, reasons: sel.reasons, models: v.models, warnings };
}

