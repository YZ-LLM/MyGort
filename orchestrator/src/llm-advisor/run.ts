// llm-advisor/run — LLM önerisinin akışı (Ümit 2026-12-20). İki adım:
//
// Tarama (hiçbir şey indirmez; Ümit: "kullanıcı seçmediği sürece bir şey indirip uğraşmasın, hızlı olması gerekiyor"):
//   0. Ayarlar en yükseğe (GPU sınırı, 8 bit bağlam belleği; `maximize.ts`).  1. Kaynaklar ve bellek hızı.  2. Açık model
//   sıralaması bağımsız sitelerden (`ranking.ts`).  3. Kurulu adaylar ve Hugging Face adayları (sıralamadakiler önce).
//   4. Her faz için seçenekler: rol puanı, tahmini saniyede token, bir işte tahmini süre; kuralı çiğnemeyen başlangıç seçimi.
// Uygulama (kullanıcının seçtikleriyle):
//   5. Kural denetimi (`pairViolations`).  6. Bağlam seçilen modellere göre.  7. Disk denetimi, yalnız seçilen modeller iner.
//   8. Araç desteği gerçek çağrıyla, hız gerçek ölçümle; ölçülen hız tahminin düzeltme oranını günceller.  9. Ayarlar.
// Her adım görünür ilerleme yazar; başarısız adım görünür hata ile durur (kural 4), yarım ayar kaydedilmez.

import { MODEL_USING_PHASE_KEYS, type ModelUsingPhaseKey } from "../local-models.js";
import type { OllamaModelList, OllamaPullProgress, OllamaSpeed } from "../ollama.js";
import { isOllamaModel, ollamaModelName, OLLAMA_MODEL_PREFIX } from "../ollama.js";
import { isSplashModel } from "../splash.js";
import { installedCandidates, type Candidate, type CandidateList, type InstalledInfo } from "./candidates.js";
import type { ContextSpec } from "./memory.js";
import { contextForModels, fitContextTokens, type MaximizeResult } from "./maximize.js";
import type { RankingData } from "./ranking.js";
import { loadBandBytes, type SystemResources } from "./resources.js";
import { ADVISOR_STEP_KEYS, assignmentKey, bytesPerToken, median, pairViolations, PHASE_OUTPUT_TOKENS_START, START_SPEED_FACTOR, stepLabel, suggestPhases, type AdvisorPicks, type AdvisorStepKey, type PhaseSuggestion, type SplashAdvisorModel } from "./select.js";

export type AdvisorStage = "resources" | "ranking" | "search" | "select" | "download" | "verify" | "save";

export interface AdvisorProgress {
  stage: AdvisorStage;
  message: string;
  /** İndirmede 0–100. */
  percent?: number;
}

export interface AdvisorDeps {
  readResources: () => Promise<SystemResources>;
  /** Bellek hızı, bayt/saniye. Yoksa hız tahmini yazılmaz. */
  /** null: ölçülmedi (ör. Ollama başka bilgisayarda), uyarı yazılmaz. */
  measureBandwidth?: () => Promise<number | null>;
  fetchRanking: () => Promise<RankingData>;
  /** Önceki ölçümden kalan hız düzeltme oranı (bu makine için) ya da null. */
  speedFactor: (machine: string) => Promise<number | null>;
  /** Faz → kullanıcının kendi koşularında bir işte üretilen token (ortak kayıt); kaydı olmayan faz yok. */
  phaseOutputTokens: () => Promise<Partial<Record<ModelUsingPhaseKey, number>>>;
  listInstalled: () => Promise<OllamaModelList>;
  hfCandidates: (band: { min: number; max: number }, modelMemoryBytes: number, context: number | ContextSpec, rankedNames: readonly string[]) => Promise<CandidateList>;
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
  /** Bu Mac'te kurulu Splash'ın modelleri (Splash yoksa boş). Seçilirse indirme Splash'ın ilk açılışında olur. */
  splashModels?: () => Promise<{ models: SplashAdvisorModel[]; warning?: string }>;
  /** Bu makinede araç denemesinde daha önce başarısız olmuş ve hâlâ geçerli kayıtlı modeller; tarama bunları önermez. */
  noToolModels?: (machine: string) => Promise<string[]>;
  /** Seçilen Splash modelini gerçekten açar (ilk açılışta indirir); açılamazsa nedeni. Yoksa Splash seçimi denenmeden yazılır. */
  verifySplash?: (id: string) => Promise<string | null>;
  /** Bu makinede araç denemesini daha önce geçen modeller (aynı Ollama sürümü ve aynı dosya): deneme tekrarlanmaz. */
  toolsOkModels?: (machine: string) => Promise<string[]>;
}

/** Taramanın sonucu: ekranda faz faz gösterilir; uygulama adımı aynı adayları kullanır. */
export interface AdvisorScan {
  machine: string;
  /** Bayt/saniye ya da ölçülemediyse null. */
  bandwidth: number | null;
  speedFactor: number;
  /** Oran bu makinede ölçülerek mi bulundu, yoksa başlangıç değeri mi. */
  speedFactorMeasured: boolean;
  phases: PhaseSuggestion[];
  /** Okunamayan sıralama kaynakları → hata. */
  rankingErrors: Record<string, string>;
  /** Sıralama kaynağı hiç okunamadıysa seçenekler yalnız boyuta göredir. */
  rankingEmpty: boolean;
  warnings: string[];
  /** Bilgi notları: sorun değil (ör. aday olmayan modeller); arayüz sarı değil, "Ayrıntılar" altında gösterir. */
  notes: string[];
  /** Uygulama adımı için; arayüze gönderilmez. */
  candidates: Candidate[];
  context: ContextSpec;
  applyContext?: MaximizeResult["applyContext"];
  modelMemoryBytes: number;
  /** Tek modelin bağlamıyla kullanabileceği en çok bayt (loadBandBytes). */
  bandMaxBytes: number;
}

export interface AdvisorModelReport {
  id: string;
  phases: string[];
  tokensPerSecond: number | null;
  /** Tahmin edilen hız (karşılaştırma için). */
  estimatedTokensPerSecond: number | null;
  residentBytes: number | null;
  tools: boolean | null;
  /** İndirilen sürüm (Ollama dosya özeti); okunamazsa null. */
  digest: string | null;
  /** Splash modeli: burada inmez, ilk kullanıldığı fazda iner (bilgi; sorun değil). */
  runner?: "splash";
  /** Splash modelinin indirme boyutu (bayt; bilinmiyorsa yok). */
  downloadBytes?: number;
}

export interface AdvisorResult {
  machine: string;
  /** Atanamayan fazlar, modele göre (kullanıcı bu fazlar için yeniden seçer). */
  unassigned: Array<{ model: string; phases: AdvisorStepKey[]; reason: string }>;
  /** Araç denemesinde başarısız olan yerel modeller (kayda geçer; tarama bir daha önermez). */
  noTools: string[];
  /** Araç denemesini bu koşuda geçen yerel modeller (kayda geçer; sonraki uygulamada deneme tekrarlanmaz). */
  toolsOk: string[];
  /** Rol → model (`phase:<k>`, `translator`, `main`, …); yüklenemeyen modelin fazları burada yok (eski ayar kalır). */
  assignments: Record<string, string>;
  models: AdvisorModelReport[];
  warnings: string[];
  /** Sorun olmayan bilgiler (sarı uyarı değil; arayüzde katlanmış "Ayrıntılar"). */
  notes: string[];
  /** Bu koşunun ölçümünden çıkan yeni hız düzeltme oranı (ölçüm yoksa null). */
  speedFactor: number | null;
}

/**
 * SAF: modelin kimliği, depodan ve nicemlemeden bağımsız (`hf.co/unsloth/Inkling-2-Mini-GGUF:UD-Q4_K_M` ve
 * `hf.co/lmstudio-community/Inkling-2-Mini-GGUF:Q6_K` → `inkling-2-mini`).
 */
export function modelKey(id: string): string {
  const last = (id.split("/").pop() ?? id).split(":")[0] ?? "";
  return last.toLowerCase().replace(/[-_.]?gguf$/, "");
}

const GB = 1073741824;
const gb = (b: number) => `${(b / GB).toFixed(1)} GB`;

async function gatherCandidates(
  d: AdvisorDeps,
  r: SystemResources,
  context: ContextSpec,
  rankedNames: readonly string[],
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
  const hfList = await d.hfCandidates(band, r.modelMemoryBytes, context, rankedNames);
  const dropped = [...inst.dropped, ...hfList.dropped];
  if (dropped.length > 0) d.progress({ stage: "search", message: `Elenen ${dropped.length} model: ${dropped.join("; ")}` });
  const seen = new Set(installed.map((c) => c.id));
  const all = [...installed, ...hfList.candidates.filter((c) => !seen.has(c.id))];
  if (all.length === 0) throw new Error(`Bu makineye (${r.machine}) uyan aday model bulunamadı`);
  return { candidates: all, dropped };
}

/** SAF: sıralamadaki adlar (aramada önce bakılacaklar): her ölçünün ilk 15'i ve Artificial Analysis'in verdiği depo adları. */
export function rankedNamesOf(data: RankingData): string[] {
  const out = new Set<string>();
  for (const m of data.metrics) {
    const sorted = [...m.rows].sort((a, b) => (m.higherIsBetter ? b.score - a.score : a.score - b.score));
    for (const r of sorted.slice(0, 15)) out.add(r.name);
  }
  for (const repo of data.repos ?? []) out.add(repo.split("/").pop()!);
  return [...out];
}

/** I/O: tarama. Hiçbir model indirmez. Hata fırlatırsa hiçbir şey kaydedilmemiştir. */
export async function runAdvisorScan(d: AdvisorDeps): Promise<AdvisorScan> {
  d.progress({ stage: "resources", message: "Sistem kaynakları okunuyor" });
  const r0 = await d.readResources();
  const { resources: r, context, applyContext }: MaximizeResult = d.maximize
    ? await d.maximize(r0)
    : { resources: r0, context: { tokens: d.contextTokens(), kvBytes: 2 } };
  const warnings: string[] = [];
  const notes: string[] = [];
  // Uzak Ollama: SSH ile okunan makine ya da SSH olmayınca bu bilgisayara dönüş notu (görünür).
  const note = (r0 as { note?: string }).note;
  if (note) {
    warnings.push(note);
    d.progress({ stage: "resources", message: note });
  }
  let bandwidth: number | null = null;
  if (d.measureBandwidth) {
    try {
      bandwidth = await d.measureBandwidth();
    } catch (e) {
      warnings.push(`Bellek hızı ölçülemedi, saniyede token tahmini yazılmadı: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  d.progress({
    stage: "resources",
    message: `${r.machine}; model belleği ${gb(r.modelMemoryBytes)}${r.estimated ? " (tahmin)" : ""}${bandwidth ? `; bellek hızı ${Math.round(bandwidth / 1e9)} GB/sn` : ""}`,
  });
  d.progress({ stage: "ranking", message: "Açık model sıralaması bağımsız sitelerden çekiliyor" });
  const ranking = await d.fetchRanking();
  const rankingErrors = ranking.errors;
  for (const [src, err] of Object.entries(rankingErrors)) warnings.push(`Sıralama kaynağı okunamadı: ${src} (${err})`);
  const rankingEmpty = ranking.metrics.every((m) => m.rows.length === 0);
  if (rankingEmpty) warnings.push("Hiçbir sıralama kaynağı okunamadı; puanı olmayan model önerilmediği için yerel seçenek yok (kapalı kaynak seçilebilir)");
  const gathered = await gatherCandidates(d, r, context, rankedNamesOf(ranking));
  const { dropped } = gathered;
  // Araç çağıramama modelin yapısından gelir, nicemlemeden ya da depodan değil: aynı modelin başka kopyası da gizlenir
  // (canlı 2026-12-20: unsloth Inkling-2-Mini gizlendi, lmstudio-community Inkling-2-Mini Q6_K önerildi ve yine başarısız oldu).
  const noTools = new Set((d.noToolModels ? await d.noToolModels(r.machine) : []).map(modelKey));
  const candidates = gathered.candidates.filter((c) => !noTools.has(modelKey(c.id)));
  const hidden = gathered.candidates.filter((c) => noTools.has(modelKey(c.id))).map((c) => c.id);
  if (hidden.length > 0) {
    notes.push(`Listede yok, çünkü bu bilgisayarda araç çağıramadılar (fazlar araçla çalışır): ${hidden.join(", ")}. Ollama güncellenince yeniden denenir.`);
  }
  if (dropped.length > 0) notes.push(`Aday olmayan modeller: ${dropped.join("; ")}`);
  const stored = await d.speedFactor(r.machine);
  const factor = stored ?? START_SPEED_FACTOR;
  const recorded = await d.phaseOutputTokens();
  const outputTokens: Partial<Record<ModelUsingPhaseKey, number>> = { ...PHASE_OUTPUT_TOKENS_START, ...recorded };
  const bandMax = loadBandBytes(r).max;
  const contextOf = (c: Candidate) => fitContextTokens(c, bandMax, context.kvBytes, context.tokens);
  const splashRes = d.splashModels ? await d.splashModels() : { models: [] };
  if (splashRes.warning) warnings.push(splashRes.warning);
  const splash = splashRes.models;
  const phases = suggestPhases({ candidates, ranking, bandwidth, factor, outputTokens, contextOf, splash, contextTokens: context.tokens });
  d.progress({ stage: "select", message: `${candidates.length} aday, ${MODEL_USING_PHASE_KEYS.length} faz için öneriler hazır; seçimi sen yapacaksın` });
  return {
    machine: r.machine,
    bandwidth,
    speedFactor: factor,
    speedFactorMeasured: stored !== null,
    phases,
    rankingErrors,
    rankingEmpty,
    warnings,
    notes,
    candidates,
    context,
    ...(applyContext ? { applyContext } : {}),
    modelMemoryBytes: r.modelMemoryBytes,
    bandMaxBytes: bandMax,
  };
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

/**
 * I/O: kullanıcının seçimini uygular. `picks` faz → kimlik (`ollama:<ad>` ya da kapalı model). Kural çiğneniyorsa hiçbir şey
 * indirmeden görünür hata. Yalnız seçilen ve kurulu olmayan yerel modeller iner.
 */
export async function applyAdvisorPicks(d: AdvisorDeps, scan: AdvisorScan, picks: AdvisorPicks): Promise<AdvisorResult> {
  const violations = pairViolations(picks);
  if (violations.length > 0) throw new Error(`Seçim kuralı çiğniyor (üreten model kendi işini denetleyemez): ${violations.join("; ")}`);
  const localIds = [...new Set(Object.values(picks).filter((id): id is string => isOllamaModel(id)).map(ollamaModelName))];
  const byId = new Map(scan.candidates.map((c) => [c.id, c] as const));
  const unknown = localIds.filter((id) => !byId.has(id));
  if (unknown.length > 0) throw new Error(`Taramada olmayan model seçildi: ${unknown.join(", ")}; LLM önerisini yeniden başlat`);
  const chosen = localIds.map((id) => byId.get(id)!);
  // Bağlam: seçilen modellerin hepsine sığan en uzun (ölçüm ve doğrulama bu bağlamla yapılsın diye indirmeden önce).
  if (scan.applyContext && chosen.length > 0) {
    await scan.applyContext(contextForModels(chosen, scan.bandMaxBytes, scan.context.kvBytes, scan.context.tokens));
  }
  const toDownload = chosen.filter((c) => c.source === "huggingface");
  await ensureDisk(d, toDownload);
  for (const c of toDownload) await pullWithProgress(d, c.id);

  const assignments: Record<string, string> = {};
  const warnings: string[] = [];
  const models: AdvisorModelReport[] = [];
  const ratios: number[] = [];
  const unassigned: AdvisorResult["unassigned"] = [];
  const noTools: string[] = [];
  const notes: string[] = [];
  const toolsOk: string[] = [];
  const knownOk = new Set(d.toolsOkModels ? await d.toolsOkModels(scan.machine) : []);
  for (const c of chosen) {
    const phases = ADVISOR_STEP_KEYS.filter((k) => picks[k] === OLLAMA_MODEL_PREFIX + c.id);
    const caps = await d.capabilities(c.id);
    let tools = caps === null ? null : caps.includes("tools");
    let probeError: string | null = null;
    if (tools === true && d.probeTools && !knownOk.has(c.id)) {
      d.progress({ stage: "verify", message: `${c.id}: araç çağrısı deneniyor` });
      const p = await d.probeTools(c.id);
      if (!p.ok) {
        tools = false;
        probeError = p.error;
      } else toolsOk.push(c.id);
    }
    d.progress({ stage: "verify", message: `${c.id}: hız ölçülüyor` });
    const m = await d.measureSpeed(c.id);
    const estimated = scan.bandwidth ? (scan.bandwidth * scan.speedFactor) / bytesPerToken(c) : null;
    // Ölçüm modeli yükleyerek yapılır: yüklenemeyen model (canlı 2026-12-20: Ternary Bonsai, Ollama HTTP 500) hiçbir faza atanmaz;
    // o fazların eski ayarı kalır. Araç çağıramayan model faz işi yapamaz (fazlar araçla dosya yazar).
    // Uyarılar sade: ne oldu, hangi fazlar etkilendi, ne yapılır (Ümit 2026-12-20: "anlamadım").
    const list = phases.map(stepLabel).join(", ");
    if (!m.ok) {
      const reason = `model yüklenemedi (${m.error})`;
      warnings.push(`${c.id}: ${reason}. ${list} bu modeli alamadı; aşağıdaki butonla bunlar için başka model seç.`);
      unassigned.push({ model: OLLAMA_MODEL_PREFIX + c.id, phases: [...phases], reason });
    } else if (tools === false && phases.some((k) => k !== "translator")) {
      const reason = probeError
        ? `araç çağıramadı: denemede ${probeError}. Ollama bu modelin araç çağrısını okuyamıyor`
        : "Ollama bu model için araç desteği bildirmiyor";
      warnings.push(`${c.id}: ${reason}. Fazlar araçla dosya yazdığı için ${list} bu modeli alamadı; aşağıdaki butonla bunlar için başka model seç.`);
      unassigned.push({ model: OLLAMA_MODEL_PREFIX + c.id, phases: phases.filter((k) => k !== "translator"), reason });
      if (probeError) noTools.push(c.id);
    }
    // Tercüman araç çağırmaz (yalnız çevirir): araç çağıramayan model de tercüman olabilir.
    const kept = !m.ok ? [] : tools !== false ? phases : phases.filter((k) => k === "translator");
    for (const k of kept) assignments[assignmentKey(k)] = OLLAMA_MODEL_PREFIX + c.id;
    if (m.ok && scan.bandwidth && m.speed.tokensPerSecond > 0) {
      // Oran 1'i geçemez: model bellek hızının izin verdiğinden hızlı okunamaz. Geçiyorsa token başına bayt yanlıştır
      // (uzman karışımı modelin çalışan payı bilinmiyor); bu ölçüm oranı bozmasın (canlı 2026-12-20: Inkling tahmin 1, ölçülen 6,
      // oran %193 kaydedildi).
      const ratio = m.speed.tokensPerSecond / (scan.bandwidth / bytesPerToken(c));
      if (ratio <= 1) ratios.push(ratio);
      else notes.push(`${c.id}: ölçülen hız (${Math.round(m.speed.tokensPerSecond)} token/sn) tahminden çok yüksek; modelin çalışan payı bilinmediği için bu ölçüm hız oranına katılmadı.`);
    }
    models.push({
      id: c.id,
      phases: kept.map(stepLabel),
      tokensPerSecond: m.ok ? m.speed.tokensPerSecond : null,
      estimatedTokensPerSecond: estimated,
      residentBytes: m.ok ? m.speed.residentBytes : null,
      tools,
      digest: null,
    });
  }
  // Kapalı modeller (Ümit: "bu faz için kapalı kaynak kullan") ve Splash modelleri olduğu gibi yazılır. Splash modeli
  // burada inmez: Splash ilk açılışta modeli ve taslağını kendisi indirir. Bu sorun değil, bilgidir: uyarı olarak değil, sonuçta
  // model satırı olarak yazılır (Ümit 2026-12-20: "sarı yazılar çıkınca sorun var sanıyor kullanıcı").
  // Splash modeli kayıttan önce gerçekten açılır (Ümit 2026-12-21: "cevap veremeyen ajanı niye yükledi … bunlar hep önceden
  // hesaplanmalı"): canlıda 16 GB Mac'te Qwen4-35B-A3B 12.1 GB boş bellek istedi ve ancak Faz 1'de açılamadığı görüldü.
  // Açılamayan Splash modeli Ollama'da yüklenemeyen model gibi hiçbir adıma atanmaz; o adımların eski ayarı kalır.
  const failedSplash = new Set<string>();
  for (const id of new Set(Object.values(picks).filter((id): id is string => isSplashModel(id)))) {
    if (!d.verifySplash) break;
    const steps = ADVISOR_STEP_KEYS.filter((k) => picks[k] === id);
    d.progress({ stage: "verify", message: `${id}: Splash'ta açılıyor (ilk açılışta model iner, uzun sürebilir)` });
    const err = await d.verifySplash(id);
    if (!err) continue;
    failedSplash.add(id);
    warnings.push(`${id}: ${err}. ${steps.map(stepLabel).join(", ")} bu modeli alamadı; aşağıdaki butonla bunlar için başka model seç.`);
    unassigned.push({ model: id, phases: steps, reason: err });
  }
  for (const k of ADVISOR_STEP_KEYS) {
    const id = picks[k];
    if (id && !isOllamaModel(id) && !failedSplash.has(id)) assignments[assignmentKey(k)] = id;
  }
  for (const id of new Set(Object.values(picks).filter((id): id is string => isSplashModel(id)))) {
    const bytes = scan.phases.flatMap((p) => p.options).find((o) => o.id === id)?.fileBytes ?? 0;
    models.push({
      id,
      phases: failedSplash.has(id) ? [] : ADVISOR_STEP_KEYS.filter((k) => picks[k] === id).map(stepLabel),
      tokensPerSecond: null,
      estimatedTokensPerSecond: null,
      residentBytes: null,
      tools: null,
      digest: null,
      runner: "splash",
      ...(bytes > 0 ? { downloadBytes: bytes } : {}),
    });
  }
  // Roller artık kendi adımlarında seçilir (ROLE_STEPS); seçilmeyen rolün eski ayarı kalır (fazlardaki gibi).
  const factor = median(ratios);
  return { machine: scan.machine, assignments, models, warnings, notes, speedFactor: factor, unassigned, noTools, toolsOk };
}
