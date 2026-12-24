import { Agent, fetch as undiciFetch } from "undici";
// local-models — yerel model (Ollama) tek yuva yöneticisi, yerel ayarlar ve Anthropic uyumlu istemci köprüsü.
// Ümit 2026-12-20: Magnitude kaldırıldı; bu dosya `magnitude.ts`'in yerine geçer (yerel ortam yalnız Ollama).
//
// Kural (tek yuva, 16 GB birleşik bellek):
//   - Aynı anda en fazla BİR yerel model bellekte olur (sıralı kuyruk).
//   - Başka modele geçmeden önce ve (ayar açıksa) faz geçişlerinde önceki model boşaltılır (`keep_alive: 0`).
//   - Yüklemeden sonra Ollama'nın modeli hangi bağlamla açtığına bakılır; ayardan kısaysa model boşaltılır ve görünür hata.
//   - Koşu bittiğinde, iptalde veya kapanışta bellek boşaltılır.

import Anthropic from "@anthropic-ai/sdk";
import { answeredModel, timeModelLoad, trackModelCall } from "./agent-cost-context.js";
import { emitChatMessage, recordTokenUsage } from "./ipc.js";
import { log } from "./logger.js";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { globalConfigFile } from "./paths.js";
import { WALL_CLOCK_MAX_MS, type CliRunOpts, type CliRunResult } from "./cli-run.js";
import {
  getActiveOllamaUrl,
  isOllamaModel,
  ollamaContextShortfall,
  ollamaLoad,
  ollamaLoadedModels,
  ollamaModelName,
  ollamaUnload,
  type OllamaLoadedList,
  refusalForUrl,
  setRunOnThisComputer,
} from "./ollama.js";
import { defaultSplashOps, isBelowMinQuantBits, isSplashModel, splashModelName, type SplashOps } from "./splash.js";
import { getActiveLlamaUrl, isLlamaModel, llamaModelName } from "./llama.js";
import {
  describeLlamaCrash,
  discardSuspectLlamaState,
  GPU_TIMEOUT_PREFIX,
  gpuBaselineTaken,
  isGpuTimeout,
  llamaContextTokens,
  newGpuTimeouts,
  prepareLocalRuntime,
} from "./local-runtime-manager.js";

export const LOCAL_DEFAULT_N_CTX = 16384;
export const LOCAL_VALID_N_CTX = [8192, 16384, 32768, 65536, "auto"] as const;
export type LocalContextOption = (typeof LOCAL_VALID_N_CTX)[number];

export const MODEL_USING_PHASE_KEYS = [
  "0", "1", "2", "3", "4", "5",
  "7", "8", "9",
  "10", "11", "12", "13", "14", "15", "16", "17",
] as const;
export type ModelUsingPhaseKey = (typeof MODEL_USING_PHASE_KEYS)[number];
export type PhaseModels = Partial<Record<ModelUsingPhaseKey, string>>;

/** Yerel model ayarları (ayar dosyasında `local_models`; eski kayıtta `magnitude` içindeki aynı alanlar okunur). */
export interface LocalModelsConfig {
  n_ctx: LocalContextOption;
  unload_on_phase_change: boolean;
  /**
   * Ümit 2026-12-21: yerel modeller Aktif / Pasif. Pasifken (false) kayıtlı yerel seçimler silinmez ama çalışma anında
   * kullanılmaz; o işler bulut (Claude) kataloğunun varsayılan modeline düşer. Alan yoksa Aktif (eski kurulumlar aynı kalır).
   */
  enabled: boolean;
  /** Ümit 2026-12-22: false ise yerel model bu bilgisayarda çalışmaz ve kurulmaz; başka bilgisayardaki sunucular kullanılır. Alan yoksa açık. */
  this_computer: boolean;
}

export const DEFAULT_LOCAL_MODELS_CONFIG: LocalModelsConfig = {
  n_ctx: LOCAL_DEFAULT_N_CTX,
  unload_on_phase_change: true,
  enabled: true,
  this_computer: true,
};

export function resolveLocalModelsConfig(raw?: Partial<LocalModelsConfig> | null): LocalModelsConfig {
  const d = DEFAULT_LOCAL_MODELS_CONFIG;
  if (!raw || typeof raw !== "object") return { ...d };
  const nCtxRaw = raw.n_ctx;
  const n_ctx: LocalContextOption =
    nCtxRaw === "auto" || (typeof nCtxRaw === "number" && [8192, 16384, 32768, 65536].includes(nCtxRaw)) ? nCtxRaw : d.n_ctx;
  return {
    n_ctx,
    unload_on_phase_change: typeof raw.unload_on_phase_change === "boolean" ? raw.unload_on_phase_change : d.unload_on_phase_change,
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : d.enabled,
    this_computer: typeof raw.this_computer === "boolean" ? raw.this_computer : d.this_computer,
  };
}

/** Ayardaki bağlam token olarak ("auto" = varsayılan). */
export function contextTokensOf(cfg: LocalModelsConfig): number {
  return cfg.n_ctx === "auto" ? LOCAL_DEFAULT_N_CTX : cfg.n_ctx;
}

/** Eski Magnitude kimliği (`hf:` / `local:`): Magnitude kaldırıldığı için artık çalıştırılamaz. */
export function isRemovedMagnitudeId(modelId: string | undefined | null): boolean {
  return typeof modelId === "string" && (modelId.startsWith("hf:") || modelId.startsWith("local:"));
}

/** Ayardan atılacak kimliğin nedeni: kaldırılmış Magnitude kimliği ya da 4 bitin altındaki kuant; geçerliyse null. */
export function refusedModelReason(modelId: string | undefined | null): "magnitude" | "low-bit" | null {
  if (isRemovedMagnitudeId(modelId)) return "magnitude";
  if (isBelowMinQuantBits(modelId)) return "low-bit";
  return null;
}

/** Yerel model mi: yerel SDK yolu ve tek yuva yöneticisi bunu kullanır. Yerel ortam Ollama, (Mac'te) Splash ve llama.cpp. */
export function isLocalModel(modelId: string | undefined | null): boolean {
  return isOllamaModel(modelId) || isSplashModel(modelId) || isLlamaModel(modelId);
}

/** Yerel modelin çalıştırıcıya giden adı (önek atılır). */
export function localModelName(modelId: string): string {
  if (isLlamaModel(modelId)) return llamaModelName(modelId);
  return isSplashModel(modelId) ? splashModelName(modelId) : ollamaModelName(modelId);
}

/** Yerel modelin Anthropic uyumlu ucunun adresi. */
export function localBaseUrl(modelId: string): string {
  if (isLlamaModel(modelId)) return getActiveLlamaUrl();
  return isSplashModel(modelId) ? defaultSplashOps.url() : getActiveOllamaUrl();
}

/** Tek yuva yöneticisinin Ollama'ya eriştiği yol (testler sahte verir). */
export interface OllamaSlotOps {
  load(model: string): Promise<string | null>;
  unload(model: string): Promise<string | null>;
  loaded(): Promise<OllamaLoadedList>;
}

const defaultOllamaOps: OllamaSlotOps = {
  load: (model) => ollamaLoad(getActiveOllamaUrl(), model),
  unload: (model) => ollamaUnload(getActiveOllamaUrl(), model),
  loaded: () => ollamaLoadedModels(getActiveOllamaUrl()),
};

export class LocalSlotManager {
  private activeModelId: string | null = null;
  private queue: Promise<void> = Promise.resolve();
  private inSlotDepth = 0;
  private readonly ollama: OllamaSlotOps;
  private readonly splash: SplashOps;
  private readonly prepareRuntime: (modelId: string) => Promise<void>;

  constructor(opts?: { ollama?: OllamaSlotOps; splash?: SplashOps; prepareRuntime?: (modelId: string) => Promise<void> }) {
    this.ollama = opts?.ollama ?? defaultOllamaOps;
    this.splash = opts?.splash ?? defaultSplashOps;
    // Testlerde (VITEST) gerçek SSH / sunucu geçişi yapılmaz; sahte yönetici kendi kancasını verebilir.
    this.prepareRuntime = opts?.prepareRuntime ?? (process.env.VITEST ? async () => undefined : (id) => prepareLocalRuntime(id));
  }

  /**
   * Ollama ↔ llama.cpp çalıştırıcı geçişi (local-runtime-manager). Her yerel çağrıdan önce, istek zaman aşımı başlamadan
   * çalışır: llama-server yüklemesi (≤180 sn) SDK süresinden sayılmaz.
   */
  async prepareRuntimeFor(modelId: string): Promise<void> {
    this.yieldReading(modelId);
    if (isLocalModel(modelId)) {
      const refusal = refusalForUrl(localBaseUrl(modelId));
      if (refusal) throw new Error(`${modelId} çalıştırılmadı: ${refusal}`);
    }
    if (!isOllamaModel(modelId) && !isLlamaModel(modelId)) return;
    await timeModelLoad(() => this.noteOpen(modelId, () => this.prepareRuntime(modelId)));
  }

  /** Başka model isteniyorsa süren önceden okuma yol verir. */
  private yieldReading(modelId: string): void {
    if (this.reading && this.reading.modelId !== modelId) this.reading.ctrl.abort();
  }

  /** Süren önceden okuma (`readAhead`). */
  reading: { modelId: string; ctrl: AbortController } | null = null;

  /** Modelin açılışı düştüyse nedeni; sonraki başarılı açılış siler (görünür durma kararı bunu okur: `stopIfModelUnavailable`). */
  private readonly openFailures = new Map<string, string>();
  openFailure(modelId: string): string | undefined {
    return this.openFailures.get(modelId);
  }
  private async noteOpen(modelId: string, open: () => Promise<void>): Promise<void> {
    try {
      await open();
      this.openFailures.delete(modelId);
    } catch (e) {
      this.openFailures.set(modelId, e instanceof Error ? e.message : String(e));
      throw e;
    }
  }

  getActiveModelId(): string | null {
    return this.activeModelId;
  }

  private async enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.queue;
    let release!: () => void;
    this.queue = new Promise<void>((r) => {
      release = r;
    });
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  private async stopActiveLocked(reason: string): Promise<void> {
    if (this.activeModelId === null) return;
    const prev = this.activeModelId;
    if (isLlamaModel(prev)) {
      // llama-server kullanıcı tarafından çalıştırılır: MyGort onu durdurmaz, yalnız yuva kaydını bırakır.
      this.activeModelId = null;
      return;
    }
    if (isSplashModel(prev)) {
      await this.splash.stop();
      log.info("local-models", "stopped active splash model", { prev, reason });
      this.activeModelId = null;
      return;
    }
    const err = await this.ollama.unload(ollamaModelName(prev));
    if (err) log.warn("local-models", "ollama unload failed", { prev, reason, error: err });
    else log.info("local-models", "unloaded active ollama model", { prev, reason });
    this.activeModelId = null;
  }

  /** Ollama'da bellekte kalan modelleri boşaltır (`keep` hariç). Sunucu kapalıysa yapılacak bir şey yok. */
  private async unloadResidentsLocked(reason: string, keep?: string): Promise<void> {
    const res = await this.ollama.loaded();
    if (!res.ok) {
      log.debug("local-models", "ollama /api/ps unreachable (nothing to unload)", { reason, error: res.error });
      return;
    }
    for (const { name: m } of res.models) {
      if (keep !== undefined && m === keep) continue;
      const err = await this.ollama.unload(m);
      if (err) log.warn("local-models", "ollama resident unload failed", { model: m, reason, error: err });
      else log.info("local-models", "unloaded resident ollama model", { model: m, reason });
    }
  }

  private async ensureLoadedLocked(modelId: string, cfg: LocalModelsConfig): Promise<void> {
    if (!isLocalModel(modelId)) throw new Error(`Yerel model değil: ${modelId} (yerel modeller \`ollama:<ad>\`, \`splash:<ad>\` ya da \`llama:<ad>\` biçimindedir)`);
    if (this.activeModelId === modelId) return;
    if (this.activeModelId !== null) await this.stopActiveLocked("switch-to:" + modelId);
    if (isLlamaModel(modelId)) {
      // llama-server modeli kendi sunar (kullanıcı başlatır): yükleme yok. Mac'teki Ollama / Splash modelleri tek yuva için boşaltılır.
      await this.unloadResidentsLocked("switch-to:" + modelId);
      this.activeModelId = modelId;
      log.info("local-models", "llama.cpp model selected (served by llama-server)", { modelId, url: getActiveLlamaUrl() });
      return;
    }
    if (isSplashModel(modelId)) {
      // Splash kendi belleğini planlar; Ollama'da kalan model o belleği yerdi (tek yuva).
      await this.unloadResidentsLocked("switch-to:" + modelId);
      const err = await this.splash.start(splashModelName(modelId), cfg.n_ctx === "auto" ? null : cfg.n_ctx);
      if (err) throw new Error(err);
      this.activeModelId = modelId;
      log.info("local-models", "splash model loaded (single slot)", { modelId });
      return;
    }
    const name = ollamaModelName(modelId);
    await this.unloadResidentsLocked("switch-to:" + modelId, name);
    // Yükle ve bağlamı doğrula: Anthropic uyumlu uç bağlam ayarı almaz, sunucu düşük bağlamla yüklediyse istem sessizce
    // kesilirdi (kural 4: görünür hata + dur).
    const loadErr = await this.ollama.load(name);
    if (loadErr) throw new Error(`Ollama modeli ${name} yüklenemedi (${getActiveOllamaUrl()}): ${loadErr}`);
    const ps = await this.ollama.loaded();
    if (ps.ok) {
      const ctx = ps.models.find((m) => m.name === name)?.context_length ?? null;
      const short = ollamaContextShortfall(name, ctx, contextTokensOf(cfg));
      if (short) {
        await this.ollama.unload(name);
        throw new Error(short);
      }
    }
    this.activeModelId = modelId;
    log.info("local-models", "ollama model loaded (single slot)", { modelId });
  }

  async ensureLoaded(modelId: string, rawCfg?: Partial<LocalModelsConfig> | null): Promise<void> {
    const cfg = resolveLocalModelsConfig(rawCfg ?? activeLocalModelsConfig);
    await this.prepareRuntimeFor(modelId);
    if (this.inSlotDepth > 0 && this.activeModelId === modelId) return;
    await this.enqueue(() => this.noteOpen(modelId, () => this.ensureLoadedLocked(modelId, cfg)));
  }

  async withModel<T>(modelId: string, rawCfg: Partial<LocalModelsConfig> | null | undefined, fn: () => Promise<T>): Promise<T> {
    const cfg = resolveLocalModelsConfig(rawCfg ?? activeLocalModelsConfig);
    if (this.inSlotDepth > 0 && this.activeModelId === modelId) {
      await this.prepareRuntimeFor(modelId);
      return fn();
    }
    this.yieldReading(modelId); // önceden okuma sırayı tutuyor olabilir: beklemeden önce bırakır
    return this.enqueue(async () => {
      // Model sıra gelince açılır. Önceden açılsaydı aynı anda gelen iki iş birbirinin modelini kapatırdı (canlı 2026-12-24:
      // yapı planı ile arka plan denetimi 43 saniyede modeli iki kez boşuna değiştirdi).
      await this.prepareRuntimeFor(modelId);
      await this.noteOpen(modelId, () => this.ensureLoadedLocked(modelId, cfg));
      this.inSlotDepth += 1;
      try {
        return await fn();
      } finally {
        this.inSlotDepth -= 1;
      }
    });
  }

  async unload(reason: string): Promise<void> {
    await this.enqueue(() => this.stopActiveLocked(reason));
  }
}

export const localModels = new LocalSlotManager();

let activeLocalModelsConfig: LocalModelsConfig = { ...DEFAULT_LOCAL_MODELS_CONFIG };

export function setActiveLocalModelsConfig(cfg?: Partial<LocalModelsConfig> | null): void {
  activeLocalModelsConfig = resolveLocalModelsConfig(cfg);
  setRunOnThisComputer(activeLocalModelsConfig.this_computer);
}

export function getActiveLocalModelsConfig(): LocalModelsConfig {
  return activeLocalModelsConfig;
}

/** Yüklü ayara göre yerel modeller Aktif mi (ayar yüklenmediyse Aktif). */
export function localModelsActive(): boolean {
  return activeLocalModelsConfig.enabled !== false;
}

/** Pasifken çalışma anında kullanılmayan yerel model kimliği mi (kayıtlı seçim dosyada kalır). */
export function isPassiveLocalModel(modelId: string | undefined | null): boolean {
  return !localModelsActive() && isLocalModel(modelId);
}

/** SAF: Anthropic'e özgü alanları (düşünme, önbellek işaretleri) yerel uca gitmeden siler. */
export function sanitizeAnthropicBodyForLocal(rawBody: string): string {
  try {
    const parsed = JSON.parse(rawBody) as Record<string, unknown>;
    delete parsed.thinking;
    delete parsed.output_config;
    const strip = (b: unknown) => {
      if (b && typeof b === "object") {
        const copy = { ...(b as Record<string, unknown>) };
        delete copy.cache_control;
        return copy;
      }
      return b;
    };
    if (Array.isArray(parsed.system)) parsed.system = parsed.system.map(strip);
    if (Array.isArray(parsed.tools)) parsed.tools = parsed.tools.map(strip);
    return JSON.stringify(parsed);
  } catch {
    return rawBody;
  }
}

/** SAF: istek gövdesindeki `model` alanını değiştirir (Ollama `ollama:` önekini tanımaz). */
export function withRequestModel(rawBody: string, model: string): string {
  try {
    const parsed = JSON.parse(rawBody) as Record<string, unknown>;
    parsed.model = model;
    return JSON.stringify(parsed);
  } catch {
    return rawBody;
  }
}

/** Yerel cevabın sağlamlık denetimi. `before` istekten önce, `after` cevap bitince (ya da kopunca) çağrılır; metin dönerse cevap atılır. */
export interface AnswerGuard {
  before(modelId: string): Promise<void>;
  after(modelId: string): Promise<string | null>;
}
let gpuLogWarned = false;
export const gpuAnswerGuard: AnswerGuard = {
  async before(modelId) {
    if (isLlamaModel(modelId) && !(await gpuBaselineTaken())) await newGpuTimeouts(modelId);
  },
  async after(modelId) {
    const r = await newGpuTimeouts(modelId);
    if (r === "unreadable" && !gpuLogWarned) {
      gpuLogWarned = true;
      emitChatMessage("system", "⚠️ Model bilgisayarının çekirdek kaydı okunamıyor. Ekran kartı cevap sırasında zaman aşımına uğrarsa bunu göremem.");
    }
    if (r === null || r === "unreadable" || r.count === 0) return null;
    await discardSuspectLlamaState(r.since);
    const why = `${GPU_TIMEOUT_PREFIX} (${llamaModelName(modelId)}): çekirdek kaydında ${r.count} yeni satır; cevap sağlam sayılmadı`;
    log.warn("local-models", why);
    return why;
  },
};
const noGuard: AnswerGuard = { before: async () => undefined, after: async () => null };

/** Ekran kartı zaman aşımında aynı çağrı bir kez yinelenir (model yeniden açılır); ikincisinde hata görünür biçimde yukarı çıkar. */
export async function onceMoreAfterGpuTimeout<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (e) {
    if (!isGpuTimeout(String(e))) throw e;
    noteGpuRetry(String(e));
    return call();
  }
}
export function noteGpuRetry(why: string): void {
  emitChatMessage("system", "⚠️ Ekran kartı cevap sırasında zaman aşımına uğradı. O cevabı saymadım; modeli yeniden açıp aynı soruyu bir kez daha soruyorum.", { detail: why });
}

export function makeLocalFetch(
  modelId: string,
  rawCfg?: Partial<LocalModelsConfig> | null,
  manager: LocalSlotManager = localModels,
  guard: AnswerGuard = process.env.VITEST ? noGuard : gpuAnswerGuard, // testlerde SSH yok
): typeof fetch {
  const cfg = resolveLocalModelsConfig(rawCfg ?? activeLocalModelsConfig);
  const send = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    await manager.prepareRuntimeFor(modelId);
    await manager.ensureLoaded(modelId, cfg);
    await guard.before(modelId);
    const nextInit: RequestInit = init ? { ...init } : {};
    if (typeof nextInit.body === "string") {
      nextInit.body = withRequestModel(sanitizeAnthropicBodyForLocal(nextInit.body), localModelName(modelId));
    }
    if (nextInit.headers) {
      const h = new Headers(nextInit.headers);
      h.delete("anthropic-beta");
      nextInit.headers = h;
    }
    // Uzun sessizlik sınırı yok: Node'un yerleşik fetch'i 5 dk veri gelmezse akışı keser ("terminated"). Canlı 2026-12-21:
    // Linux'taki küçük model uzun istemi işleyip cevabı tek parça gönderirken Faz 2 iki kez tam 7.5 dk'da koptu. Üst sınır
    // SDK'nın kendi süresi ve faz bütçesidir.
    const res = (await undiciFetch(input as string | URL, { ...(nextInit as object), dispatcher: LOCAL_DISPATCHER })) as unknown as Response;
    const check = () => guard.after(modelId);
    return explainBrokenStream(res, async () => (await check()) ?? describeLlamaCrash(modelId), nextInit.signal, check);
  };
  return async (input, init) => {
    // Akışlı cevabı çağıran tüketir ve yineler (`onceMoreAfterGpuTimeout`, runTurn). Akışsız cevap burada tamamlanır ve gerekirse yinelenir.
    if (typeof init?.body !== "string" || /"stream"\s*:\s*true/.test(init.body)) return send(input, init);
    for (let retried = false; ; retried = true) {
      const res = await send(input, init);
      const head = { status: res.status, statusText: res.statusText, headers: res.headers };
      try {
        return new Response(await res.text(), head);
      } catch (e) {
        // Hata gövdede kalır: fetch'ten fırlatılırsa SDK gerçek nedeni "Connection error" ile örter.
        if (retried || !isGpuTimeout(String(e))) return new Response(new ReadableStream({ start: (c) => c.error(e) }), head);
        noteGpuRetry(String(e));
      }
    }
  };
}

/**
 * Cevap akışı yarıda koparsa ağ katmanının anlamsız hatası ("terminated") yerine sunucudan okunan gerçek neden verilir. Bütün yerel
 * çağrılar (tek atış, ajan turu, öneri) buradan geçer. Neden bulunamazsa asıl hata olduğu gibi kalır; kullanıcının durdurması
 * çökme sayılmaz. Tam gelen cevap da `check` bir neden verirse hatayla biter (sağlam sayılmaz).
 */
export function explainBrokenStream(
  res: Response,
  explain: () => Promise<string | null>,
  signal?: AbortSignal | null,
  check?: () => Promise<string | null>,
): Response {
  if (!res.body) return res;
  const reader = res.body.getReader();
  const body = new ReadableStream<Uint8Array>({
    async pull(ctl) {
      try {
        const { done, value } = await reader.read();
        if (!done) return ctl.enqueue(value);
        const bad = signal?.aborted || !check ? null : await check();
        if (bad) ctl.error(new Error(bad));
        else ctl.close();
      } catch (e) {
        const why = signal?.aborted ? null : await explain().catch(() => null);
        ctl.error(why ? new Error(why, { cause: e }) : e);
      }
    },
    cancel: (reason) => reader.cancel(reason),
  });
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

const LOCAL_DISPATCHER = new Agent({ bodyTimeout: 0, headersTimeout: 0 });

/** Çalıştırıcı geçişinin istek süresine eklenen payı (llama-server başlatma sınırı 180 sn + boşaltma). */
export const RUNTIME_HANDOFF_BUDGET_MS = 200_000;

export function makeLocalAnthropicClient(
  modelId: string,
  rawCfg?: Partial<LocalModelsConfig> | null,
  opts?: { timeoutMs?: number; maxRetries?: number; manager?: LocalSlotManager },
): Anthropic {
  const cfg = resolveLocalModelsConfig(rawCfg ?? activeLocalModelsConfig);
  return new Anthropic({
    // Ollama'nın ya da Splash'ın Anthropic uyumlu ucu: <adres>/v1/messages (SDK yolu ekler); anahtar istenmez ama boş olamaz.
    apiKey: "mygort-local",
    baseURL: localBaseUrl(modelId),
    // Çalıştırıcı geçişi (llama-server yüklemesi ≤180 sn) istek fetch'i içinde beklenebilir: süreye kendi payı eklenir.
    timeout: (opts?.timeoutMs ?? 600_000) + (isOllamaModel(modelId) || isLlamaModel(modelId) ? RUNTIME_HANDOFF_BUDGET_MS : 0),
    maxRetries: opts?.maxRetries ?? 1,
    fetch: makeLocalFetch(modelId, cfg, opts?.manager ?? localModels),
  });
}

/**
 * Tek çağrıda yazılabilecek en çok token. Ümit 2026-12-20 (video dersi): uzun düşünen yerel model 4096'da yarıda kesilirdi
 * (LLM önerisinin seçicisi "okunabilir cevap yok" diye dururdu). Bağlamın içinde kalır: Ollama istemle birlikte bağlama sığdırır.
 */
export const LOCAL_MAX_OUTPUT_TOKENS = 16384;

/**
 * Yerel modelin ajan turunda yazabileceği en çok token: istenen tavan bunun altındaysa buna çıkar. Canlı bulgu 2026-12-21: Faz 2
 * (qa-askq) 4096'yla çağrılıyordu; düşünen yerel model sınırı düşünerek doldurup aracı hiç çağıramadan kesildi
 * ("model stopped without tool_use"). 2026-12-20 dersi yalnız tek çağrılık yola uygulanmıştı. Bağlam penceresinin içinde kalır.
 */
export function localTurnMaxTokens(requested: number): number {
  return Math.max(requested, Math.min(LOCAL_MAX_OUTPUT_TOKENS, contextTokensOf(activeLocalModelsConfig)));
}

// ── İşe göre değişen bölümler ──
// Sistem talimatının her işte değişen parçaları (proje kökü, spec yolu, bağlam) işaretlenir. Bulut modele işaretler silinip metin
// aynen gider. Yerel modele bu parçalar ilk kullanıcı mesajının başında gider: llama-server okuduğu istemi yalnız kullanıcı
// mesajının başladığı yerden sürdürebilir (Qwen4 ve Gemma'nın belleği ortadan geri alınamaz), sistem talimatı bir harf değişse bile
// baştan okur. linux-ev 2026-12-24: talimat aynıyken 58 token, sonuna uyarı eklenince 24 bin token'ın hepsi yeniden okundu.
const JOB_OPEN = "<!--mygort:job-->";
const JOB_CLOSE = "<!--/mygort:job-->";
export function stripJobMarks(text: string): string {
  return text.split(JOB_OPEN).join("").split(JOB_CLOSE).join("");
}
/** Parçayı işaretler; metnin içinden gelen işaretler (kullanıcı metni) silinir. */
export function jobPart(text: string): string {
  return text ? JOB_OPEN + stripJobMarks(text) + JOB_CLOSE : "";
}
/** SAF: talimatı sabit kısım ve bu işin parçaları olarak ayırır; hiçbir metin kaybolmaz, parçalar sırasını korur. */
export function splitJobParts(system: string): { fixed: string; job: string } {
  const job: string[] = [];
  const fixed = system.replace(new RegExp(JOB_OPEN + "([\\s\\S]*?)" + JOB_CLOSE, "g"), (_m, part: string) => {
    job.push(part.trim());
    return "";
  });
  return { fixed: stripJobMarks(fixed), job: job.filter(Boolean).join("\n\n") };
}
/** SAF: bu işin parçaları kullanıcı mesajının önüne gelir; parça yoksa mesaj aynen kalır. */
export function withJobParts(job: string, message: string): string {
  return job ? `# Details for this job (continuation of your instructions)\n\n${job}\n\n---\n\n# Message\n\n${message}` : message;
}

// ── Uzun sabit talimatın önceden okunması ──
/** Bir isteğin işten işe değişmeyen başı: model, sabit talimat, araçlar. */
export interface FixedRequest {
  modelId: string;
  system: string | Array<Anthropic.TextBlockParam>;
  tools?: Anthropic.Tool[];
}
/** Bundan kısa talimat için ne önceden okuma ne bildirim yapılır (17 fazda yalnız ilk adım, Faz 5 ve Faz 8 aşıyor). */
export const LONG_FIXED_TOKENS = 8000;
const fixedText = (r: FixedRequest): string =>
  (typeof r.system === "string" ? r.system : r.system.map((b) => b.text).join("\n")) + (r.tools?.length ? JSON.stringify(r.tools) : "");
/** SAF: anahtar metnin kendisinden çıkar; MyGort'ün sürümü ya da model değişip metin aynı kaldıysa yeniden okunmaz. */
export function fixedRequestKey(r: FixedRequest): string {
  return createHash("sha256").update(`${r.modelId}\n${fixedText(r)}`).digest("hex").slice(0, 24);
}
export function isLongFixed(r: FixedRequest): boolean {
  return isLlamaModel(r.modelId) && approxTokens(fixedText(r)) >= LONG_FIXED_TOKENS;
}
const readMarksPath = (): string => globalConfigFile("local-read-ahead.json");
function readMarks(): Record<string, number> {
  if (!existsSync(readMarksPath())) return {};
  try {
    return JSON.parse(readFileSync(readMarksPath(), "utf-8")) as Record<string, number>;
  } catch (e) {
    log.warn("local-models", "önceden okuma kaydı bozuk, talimatlar okunmamış sayılıyor", e);
    return {};
  }
}
function mark(r: FixedRequest): void {
  const newest = Object.entries({ ...readMarks(), [fixedRequestKey(r)]: Date.now() }).sort((a, b) => b[1] - a[1]);
  writeFileSync(readMarksPath(), JSON.stringify(Object.fromEntries(newest.slice(0, 50))));
}
export function alreadyRead(r: FixedRequest): boolean {
  return fixedRequestKey(r) in readMarks();
}
/** Gerçek çağrı: uzun talimat baştan okunuyorsa sohbete yazar. Sunucunun bildirdiği okunan token kaydı doğrular ya da çürütür. */
export async function noticeFixedRead<T>(r: FixedRequest, call: () => Promise<T>, inputTokens: (result: T) => number | undefined): Promise<T> {
  if (!isLongFixed(r)) return call();
  const known = alreadyRead(r);
  const name = llamaModelName(r.modelId);
  if (!known) emitChatMessage("system", `📖 Talimat baştan okunuyor: ${name} bu uzun talimatı ilk kez görüyor. Birkaç dakika sürer, sonraki işlerde diskten gelir.`);
  const result = await call();
  if (known && (inputTokens(result) ?? 0) >= LONG_FIXED_TOKENS) {
    emitChatMessage("system", `📖 ${name} uzun talimatı yeniden baştan okudu: diskteki kaydı artık yoktu ya da kullanılamadı.`);
  }
  mark(r);
  return result;
}
/** Talimatı iş yokken okutur: tek token üretilir, okunan llama-server'ın önbelleğinde kalır. Durdurulursa okunmamış sayılır. */
export async function readAhead(r: FixedRequest, ctrl: AbortController, manager: LocalSlotManager = localModels): Promise<number> {
  const { signal } = ctrl;
  const cfg = activeLocalModelsConfig;
  return manager.withModel(r.modelId, cfg, async () => {
    signal.throwIfAborted();
    manager.reading = { modelId: r.modelId, ctrl };
    try {
      const client = makeLocalAnthropicClient(r.modelId, cfg, { timeoutMs: WALL_CLOCK_MAX_MS, maxRetries: 0, manager });
      const done = await client.messages
        .stream({ model: r.modelId, max_tokens: 1, system: r.system, ...(r.tools?.length ? { tools: r.tools } : {}), messages: [{ role: "user", content: "." }] }, { signal })
        .finalMessage();
      mark(r);
      return done.usage.input_tokens;
    } finally {
      manager.reading = null;
    }
  });
}

/** Bağlamda cevaba bırakılan pay (token): istem en çok bağlam eksi bu kadar olur. */
export const LOCAL_OUTPUT_RESERVE_TOKENS = 8192;
const OMITTED_NOTE = "[older output removed to fit the context window; read the file again if you need it]";
const NOT_SHOWN_NOTE = "[not shown: the outputs of this step did not fit the context window together; request this one again on its own]";
/** Kırpılan araç girdisinde bu uzunluğa kadar olan alanlar kalır (dosya yolu, kısa komut): model hangi dosyayı okuduğunu ve yazdığını bilir. */
const KEPT_INPUT_CHARS = 200;

/**
 * SAF: metnin yaklaşık token sayısı. Karakter sınıfı başına ağırlık: MyGort'un 61 gerçek dosya parçasında (8 dil) Qwen 4'ün kendi
 * sayacına uyduruldu (2026-12-23): tahmin gerçeğin 0,91 ile 1,12 katı. Eski "karakter / 3" 0,74 (JSON) ile 1,46 (İngilizce) arasındaydı.
 */
export function approxTokens(text: string): number {
  const n = (re: RegExp): number => text.match(re)?.length ?? 0;
  return Math.ceil(
    0.93 * n(/[A-Za-z]+/g) + 0.86 * n(/[A-Za-z]{7,}/g) + 1.8 * n(/\d/g) + 0.49 * n(/[^\sA-Za-z\d\x80-\uffff]/g) + 1.14 * n(/[\x80-\uffff]/g) + 0.51 * n(/\n/g) + 1.84 * n(/[ \t]{2,}/g),
  );
}
/** İçeriğin token tahmini: JSON kaçışları istemde yoktur, sayılmaz. */
const contentTokens = (content: unknown): number => approxTokens(JSON.stringify(content ?? "").replace(/\\n/g, "\n").replace(/\\(["\\])/g, "$1"));

type AgentBlock = { type?: string; content?: unknown; input?: unknown };
/** SAF: eski turun kısa hâli: araç çıktısı nota döner, araç girdisinin uzun alanları nota döner, kısa alanları (dosya yolu) kalır. */
function trimOldTurn(content: unknown): unknown {
  if (!Array.isArray(content)) return content;
  return content.map((b: AgentBlock) => {
    if (b?.type === "tool_result" && JSON.stringify(b.content ?? "").length > OMITTED_NOTE.length + 2) return { ...b, content: OMITTED_NOTE };
    if (b?.type === "tool_use" && JSON.stringify(b.input ?? {}).length > KEPT_INPUT_CHARS) {
      const input = Object.entries((b.input ?? {}) as Record<string, unknown>);
      return { ...b, input: Object.fromEntries(input.map(([k, v]) => [k, JSON.stringify(v ?? null).length > KEPT_INPUT_CHARS ? OMITTED_NOTE : v])) };
    }
    return b;
  });
}

/** SAF: son adımın araç çıktıları birlikte sığmıyorsa sırayla sığanlar kalır, kalanın yerine not konur; ilk çıktı tek başına sığmıyorsa başı kalır. */
function trimLastStep(content: unknown, roomTokens: number): unknown {
  if (!Array.isArray(content)) return content;
  let room = roomTokens;
  let kept = 0;
  return content.map((b: AgentBlock) => {
    const size = contentTokens(b);
    if (b?.type !== "tool_result" || size <= room) {
      room -= size;
      if (b?.type === "tool_result") kept++;
      return b;
    }
    const text = typeof b.content === "string" ? b.content : ((b.content ?? []) as Array<{ text?: string }>).map((c) => c.text ?? "").join("\n");
    const head = kept++ === 0 ? text.slice(0, Math.floor((text.length * Math.max(0, room - 100)) / size)) : "";
    room = 0;
    return { ...b, content: head ? `${head}\n[cut here: the rest did not fit the context window; request the rest separately]` : NOT_SHOWN_NOTE };
  });
}

/**
 * SAF: yerel modelin bağlamına sığmayan ajan geçmişini kırpar. Canlı bulgu 2026-12-21 (todo, Faz 5 Splash'ta): kod yazma döngüsü
 * her turda geçmişi büyütüyordu, istem 32797 token ile modelin 32767 sınırını aştı ve faz düştü (bulut modelin bağlamı büyük
 * olduğu için bu sorun görünmüyordu). En eski turlardan başlayarak araç çıktıları ve uzun araç girdileri kısa bir notla değiştirilir
 * (`trimOldTurn`); ilk kullanıcı mesajı (görev) ve son 4 mesaj olduğu gibi kalır. Son 4 mesaj tek
 * başına sığmıyorsa önce bir önceki adım, sonra son adımın sığmayan çıktıları kısalır (`trimLastStep`); canlı bulgu 2026-12-24 (openTODO,
 * Faz 5): model bir adımda 12 dosya okudu, istem 34679 token oldu ve faz düştü. Yapı bozulmaz (her tool_use'un tool_result'ı
 * yerinde kalır). Kırpınca da sığmıyorsa geçmiş kırpılmış haliyle gider ve sunucunun görünür "prompt is too long" hatası sürer
 * (sessiz kesme yok). Girdi değiştirilmez; kırpılmadıysa aynı dizi döner.
 *
 * Blok hâlinde (2026-12-23): bütçe aşılınca geçmişe kalan yerin yarısına kadar kırpılır, sonraki turlarda kırpma yeri değişmez.
 * Eskiden her turda bir mesaj daha kırpılıyordu; istemin başı her turda değiştiği için sunucu geri kalanı baştan okuyordu. Kırpma
 * yeri saklanmaz: geçmiş yalnız sona eklenerek büyüdüğünden baştan yürütülerek her turda aynı yer bulunur.
 */
export function fitLocalContext<M extends { role: string; content: unknown }>(messages: M[], fixedText: string, budgetTokens: number): M[] {
  if (messages.length === 0) return messages;
  const full = messages.map((m) => contentTokens(m.content));
  const fixed = approxTokens(fixedText) + full[0]!;
  const target = fixed + Math.max(0, budgetTokens - fixed) / 2;
  const short = messages.map((m, i) => (i === 0 ? m.content : trimOldTurn(m.content)));
  const saved = short.map((c, i) => full[i]! - (c === messages[i]!.content ? full[i]! : contentTokens(c)));
  const steps = new Map<number, unknown>(); // son adımken kısalan mesajlar; sonraki turlarda aynı hâliyle kalır
  let total = fixed;
  let cut = 1; // bundan önceki mesajlar (ilki hariç) kırpık
  for (let end = 2; end <= messages.length; end++) {
    total += full[end - 1]!;
    const asked = messages[end - 1]!.role === "user"; // modele yalnız kullanıcı (araç sonucu) mesajından sonra sorulur
    if (!asked || total <= budgetTokens) continue;
    for (const keepFrom = Math.max(1, end - 4); cut < keepFrom && total > target; cut++) total -= saved[cut]!;
    for (const keepFrom = Math.max(1, end - 2); cut < keepFrom && total > budgetTokens; cut++) total -= saved[cut]!;
    if (total <= budgetTokens) continue;
    const last = end - 1;
    const step = trimLastStep(messages[last]!.content, budgetTokens - (total - full[last]!));
    const gain = full[last]! - contentTokens(step);
    if (gain <= 0) continue;
    steps.set(last, step);
    total -= gain;
    saved[last]! -= gain;
  }
  if (cut === 1 && steps.size === 0) return messages;
  log.warn("local-models", "ajan geçmişi yerel bağlama sığsın diye kırpıldı", {
    before_tokens: approxTokens(fixedText) + full.reduce((a, b) => a + b, 0),
    after_tokens: Math.round(total),
    budget_tokens: budgetTokens,
    trimmed_messages: cut - 1,
    trimmed_steps: steps.size,
  });
  return messages.map((m, i) => (i > 0 && i < cut ? { ...m, content: short[i] } : steps.has(i) ? { ...m, content: steps.get(i) } : m));
}

/** Yerel modelin istem bütçesi (token): sunucunun o modele gerçekten açtığı bağlam eksi cevap payı. */
export function localInputBudgetTokens(modelId: string): number {
  const ctx = contextTokensOf(activeLocalModelsConfig);
  return (isLlamaModel(modelId) ? llamaContextTokens(modelId, ctx) : ctx) - LOCAL_OUTPUT_RESERVE_TOKENS;
}

/**
 * SAF: tek çağrılık yerel isteğin toplam süre sınırı (ms). CLI yolunda `timeoutMs` SESSİZLİK sınırıdır ve `0` "sınırsız"
 * demektir; toplam sınır `wallClockMs`'tir. Yerel yol eskiden `timeoutMs`'i doğrudan toplam süre sayıyordu: `0` gönderen
 * çağrı (hata analizi, bağımsız mercek, EDD) 0 ms sınırla başladığı anda "Request timed out" ile düşüyordu. Canlı bulgu
 * 2026-12-21 (todo): Faz 5'in kurulum hatası her denemede hata analizine gidemedi, iş üç denemeyi aynı hatayla bitirdi.
 * Sıra: `wallClockMs` (>0) → pozitif `timeoutMs` (eski davranış) → `timeoutMs` 0 ise CLI'ın toplam tavanı → hiçbiri yoksa 5 dk.
 */
export function localSingleShotTimeoutMs(opts: { timeoutMs?: number; wallClockMs?: number }): number {
  if (opts.wallClockMs !== undefined && opts.wallClockMs > 0) return opts.wallClockMs;
  if (opts.timeoutMs !== undefined && opts.timeoutMs > 0) return opts.timeoutMs;
  if (opts.timeoutMs === 0 || opts.wallClockMs === 0) return WALL_CLOCK_MAX_MS;
  return 300_000;
}

export async function runLocalSingleShot(
  opts: CliRunOpts,
  rawCfg?: Partial<LocalModelsConfig> | null,
  manager: LocalSlotManager = localModels,
): Promise<CliRunResult> {
  const cfg = resolveLocalModelsConfig(rawCfg ?? activeLocalModelsConfig);
  const timeoutMs = localSingleShotTimeoutMs(opts);
  const { fixed, job } = splitJobParts(opts.systemPrompt ?? "");
  let end: ReturnType<typeof trackModelCall> | undefined;
  try {
    return await manager.withModel(opts.modelId, cfg, async () => {
      end = trackModelCall(opts.modelId, opts.sideTask); // kuyrukta ve açılışta geçen süre sayılmaz
      const client = makeLocalAnthropicClient(opts.modelId, cfg, { timeoutMs, maxRetries: 0, manager });
      // Akışlı: yerel model uzun düşünürken de bağlantıya parça gelir. Akışsız istekte cevap bitene kadar hiç bayt gelmez ve
      // Node'un ağ katmanı (undici başlık süresi, 5 dk) isteği keser: canlı bulgu 2026-12-20, LLM önerisinin seçici modeli
      // 5 dakikayı geçince "Request timed out".
      const ask = () => onceMoreAfterGpuTimeout(() =>
        client.messages
          .stream({
            model: opts.modelId,
            max_tokens: Math.min(LOCAL_MAX_OUTPUT_TOKENS, contextTokensOf(cfg)),
            ...(fixed ? { system: fixed } : {}),
            messages: [{ role: "user", content: withJobParts(job, opts.userMessage) }],
          })
          .finalMessage(),
      );
      const resp = await noticeFixedRead({ modelId: opts.modelId, system: fixed }, ask, (m) => m.usage.input_tokens);
      const usage = {
        input_tokens: resp.usage.input_tokens,
        output_tokens: resp.usage.output_tokens,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
      };
      // Denetçi, çürütücü ve mercekler bu yoldan geçer; eskiden jetonları hiçbir kayda girmiyordu.
      recordTokenUsage({ ...usage, model: answeredModel(opts.modelId, resp.model) }, { sideTask: opts.sideTask });
      const text = resp.content
        .filter((b): b is Anthropic.TextBlock => b.type === "text")
        .map((b) => b.text)
        .join("\n");
      const toolUses = resp.content
        .filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use")
        .map((b) => ({ name: b.name, input: (b.input && typeof b.input === "object" ? b.input : {}) as Record<string, unknown> }));
      // Kesilen cevap görünür hata: yarım metin tam cevap sanılmasın (kural 4).
      if (resp.stop_reason === "max_tokens") {
        throw new Error(`${opts.modelId} cevabı token sınırında kesildi (${resp.usage.output_tokens} token); cevap yarım kaldı`);
      }
      if (text && opts.onText) opts.onText(text);
      end({ ok: true, model: resp.model });
      return { ok: true, text, toolUses, turns: 1, usage };
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    (end ?? trackModelCall(opts.modelId, opts.sideTask))({ ok: false, error: msg }); // model hiç açılmadıysa da yazılır
    log.error("local-models", "single-shot failed", { modelId: opts.modelId, error: msg });
    return { ok: false, text: "", toolUses: [], turns: 0, error: msg };
  }
}
