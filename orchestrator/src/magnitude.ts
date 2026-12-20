// magnitude — Tek-slot yerel model yaşam döngüsü yöneticisi + Anthropic uyumlu istemci köprüsü.
//
// Kural (tek slot, 16 GB birleşik bellek):
//   - Aynı anda en fazla BİR Magnitude modeli bellekte olur (async mutex ile sıralı).
//   - Başka bir modele geçmeden önce ve faz geçişlerinde magnitude models stop ile önceki model boşaltılır.
//   - Yüklemeden önce yapılandırılan n_ctx (magnitude models context <id> <n_ctx>) uygulanır.
//   - Koşu bittiğinde, iptalde veya beklenmeyen kapanışta bellek boşaltılır.
//   - Ümit 2026-12-20: Ollama modelleri (`ollama:<ad>`) aynı yuvayı paylaşır. Ollama modeli istenince Magnitude'daki model,
//     Magnitude modeli istenince Ollama'daki yüklü modeller boşaltılır: iki ortamda aynı anda tek model. Ollama'da yükleme
//     ilk isteğin kendisidir; boşaltma `keep_alive: 0`.

import { execFile } from "node:child_process";
import { accessSync, constants as fsConstants } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import Anthropic from "@anthropic-ai/sdk";
import { log } from "./logger.js";
import type { CliRunOpts, CliRunResult } from "./cli-run.js";
import {
  getActiveOllamaUrl,
  isOllamaModel,
  ollamaContextShortfall,
  ollamaLoad,
  ollamaLoadedModels,
  ollamaModelName,
  ollamaUnload,
  type OllamaLoadedList,
} from "./ollama.js";

const execFileAsync = promisify(execFile);

export const MAGNITUDE_DEFAULT_URL = "http://127.0.0.1:10100";
export const MAGNITUDE_DEFAULT_N_CTX = 16384;
export const MAGNITUDE_VALID_N_CTX = [8192, 16384, 32768, 65536, "auto"] as const;
export type MagnitudeContextOption = (typeof MAGNITUDE_VALID_N_CTX)[number];

export const MAGNITUDE_TEAM_MODELS = {
  E4B: "hf:deadbydawn101/gemma-4-E4B-Agentic-Sol-Fable-Reasoning-GeminiCLI-GGUF/gemma-4-E4B-v2-Sol-Fable-Q4_K_M.gguf",
  CODER_V1: "hf:yuxinlu1/gemma-4-12B-coder-fable5-composer2.5-v1-GGUF/gemma4-coding-Q4_K_M.gguf",
  AGENTIC_V2: "hf:yuxinlu1/gemma-4-12B-agentic-fable5-composer2.5-v2-3.5x-tau2-GGUF/gemma4-v2-Q6_K.gguf",
  QWEN_KIMI: "hf:mradermacher/Qwen3.5-9B-Kimi-k3-Distilled-GGUF/Qwen3.5-9B-Kimi-k3-Distilled.Q6_K.gguf",
  QWOPUS_4B: "hf:shuhulx/Qwopus3.5-4B-Coder-Fable5-v1-GGUF/Qwopus3.5-4B-Coder-Fable5-v1-Q5_K_M.gguf",
} as const;

export const MODEL_USING_PHASE_KEYS = [
  "0", "1", "2", "3", "4", "5",
  "7", "8", "9",
  "10", "11", "12", "13", "14", "15", "16", "17",
] as const;
export type ModelUsingPhaseKey = (typeof MODEL_USING_PHASE_KEYS)[number];
export type PhaseModels = Partial<Record<ModelUsingPhaseKey, string>>;

export const DEFAULT_MAGNITUDE_PHASE_MODELS: Record<ModelUsingPhaseKey, string> = {
  "0": MAGNITUDE_TEAM_MODELS.AGENTIC_V2,
  "1": MAGNITUDE_TEAM_MODELS.E4B,
  "2": MAGNITUDE_TEAM_MODELS.E4B,
  "3": MAGNITUDE_TEAM_MODELS.E4B,
  "4": MAGNITUDE_TEAM_MODELS.E4B,
  "5": MAGNITUDE_TEAM_MODELS.CODER_V1,
  "7": MAGNITUDE_TEAM_MODELS.CODER_V1,
  "8": MAGNITUDE_TEAM_MODELS.CODER_V1,
  "9": MAGNITUDE_TEAM_MODELS.QWEN_KIMI,
  "10": MAGNITUDE_TEAM_MODELS.QWOPUS_4B,
  "11": MAGNITUDE_TEAM_MODELS.QWOPUS_4B,
  "12": MAGNITUDE_TEAM_MODELS.QWOPUS_4B,
  "13": MAGNITUDE_TEAM_MODELS.QWEN_KIMI,
  "14": MAGNITUDE_TEAM_MODELS.QWOPUS_4B,
  "15": MAGNITUDE_TEAM_MODELS.QWOPUS_4B,
  "16": MAGNITUDE_TEAM_MODELS.QWOPUS_4B,
  "17": MAGNITUDE_TEAM_MODELS.QWEN_KIMI,
};

export interface MagnitudeConfig {
  enabled: boolean;
  url: string;
  n_ctx: MagnitudeContextOption;
  unload_on_phase_change: boolean;
}

export const DEFAULT_MAGNITUDE_CONFIG: MagnitudeConfig = {
  enabled: true,
  url: MAGNITUDE_DEFAULT_URL,
  n_ctx: MAGNITUDE_DEFAULT_N_CTX,
  unload_on_phase_change: true,
};

export function resolveMagnitudeConfig(raw?: Partial<MagnitudeConfig> | null): MagnitudeConfig {
  const d = DEFAULT_MAGNITUDE_CONFIG;
  if (!raw || typeof raw !== "object") return { ...d };
  const urlRaw = typeof raw.url === "string" ? raw.url.trim().replace(/\/+$/, "") : "";
  const url = /^https?:\/\/\S+$/.test(urlRaw) ? urlRaw : d.url;
  const nCtxRaw = raw.n_ctx;
  const n_ctx: MagnitudeContextOption =
    nCtxRaw === "auto" || (typeof nCtxRaw === "number" && [8192, 16384, 32768, 65536].includes(nCtxRaw))
      ? nCtxRaw
      : d.n_ctx;
  return {
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : d.enabled,
    url,
    n_ctx,
    unload_on_phase_change:
      typeof raw.unload_on_phase_change === "boolean"
        ? raw.unload_on_phase_change
        : d.unload_on_phase_change,
  };
}

const KNOWN_MAGNITUDE_IDS = new Set<string>(Object.values(MAGNITUDE_TEAM_MODELS));

export function registerMagnitudeModelIds(ids: readonly string[]): void {
  for (const id of ids) {
    if (id && typeof id === "string") KNOWN_MAGNITUDE_IDS.add(id);
  }
}

export function isMagnitudeModel(modelId: string | undefined | null): boolean {
  if (!modelId || typeof modelId !== "string") return false;
  return modelId.startsWith("hf:") || modelId.startsWith("local:") || KNOWN_MAGNITUDE_IDS.has(modelId);
}

/** Yerel model mi (Magnitude ya da Ollama): yerel SDK yolu ve tek yuva yöneticisi bunu kullanır. */
export function isLocalModel(modelId: string | undefined | null): boolean {
  return isMagnitudeModel(modelId) || isOllamaModel(modelId);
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

export function resolveMagnitudeCli(): string {
  const localBin = join(homedir(), ".magnitude", "bin", "magnitude");
  try {
    accessSync(localBin, fsConstants.X_OK);
    return localBin;
  } catch {
    return "magnitude";
  }
}

export interface MagnitudeStatusInfo {
  reachable: boolean;
  runtime: string | null;
  version: string | null;
  activeModel: string | null;
  loading: boolean;
  error?: string;
}

export interface MagnitudeModelEntry {
  id: string;
  name: string;
  context_length?: number;
}

export interface MagnitudeModelsResponse {
  ok: boolean;
  url: string;
  models: MagnitudeModelEntry[];
  status: MagnitudeStatusInfo;
  error?: string;
}

export function parseMagnitudeStatusOutput(text: string): MagnitudeStatusInfo {
  const runtime = /^\s*Runtime\s+(.+)$/m.exec(text)?.[1]?.trim() ?? null;
  const version = /^\s*Version\s+(.+)$/m.exec(text)?.[1]?.trim() ?? null;
  const activeRaw = /^\s*Active model\s+(.+)$/m.exec(text)?.[1]?.trim() ?? null;
  const activeModel = activeRaw && activeRaw.toLowerCase() !== "none" ? activeRaw : null;
  const loading = !!activeModel && /\bloading\b/i.test(activeModel);
  return {
    reachable: (runtime !== null && runtime.toLowerCase() !== "stopped") || version !== null,
    runtime,
    version,
    activeModel,
    loading,
  };
}

export async function getMagnitudeStatus(cliPath = resolveMagnitudeCli()): Promise<MagnitudeStatusInfo> {
  try {
    const { stdout } = await execFileAsync(cliPath, ["status"], { timeout: 8_000 });
    return parseMagnitudeStatusOutput(stdout);
  } catch (err) {
    return {
      reachable: false,
      runtime: null,
      version: null,
      activeModel: null,
      loading: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Magnitude yerel mi (yalnız o zaman `magnitude models list` CLI yedeği kullanılır). */
function isLocalMagnitudeUrl(url: string): boolean {
  try {
    const h = new URL(url).hostname;
    return h === "127.0.0.1" || h === "localhost" || h === "[::1]" || h === "::1";
  } catch {
    return false;
  }
}

type HttpModelsResult =
  | { kind: "ok"; models: MagnitudeModelEntry[] }
  | { kind: "unreachable"; error: string }
  | { kind: "not_ready"; error: string };

async function fetchHttpMagnitudeModels(cleanUrl: string, f: typeof fetch, timeoutMs: number): Promise<HttpModelsResult> {
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    const res = await f(cleanUrl + "/inference/v1/models", { signal: ctl.signal }).finally(() =>
      clearTimeout(timer),
    );
    // Servis yeni açılırken (Runtime: Starting) bu uç kısa süre "Not found" (404) döner.
    if (!res.ok) return { kind: "not_ready", error: "HTTP " + res.status };
    const body = (await res.json()) as { data?: Array<{ id?: string; name?: string; context_length?: number }> };
    if (!Array.isArray(body?.data)) return { kind: "not_ready", error: "beklenmeyen cevap" };
    const models: MagnitudeModelEntry[] = body.data
      .filter((m): m is { id: string; name?: string; context_length?: number } => typeof m?.id === "string")
      .map((m) => ({ id: m.id, name: m.name ?? m.id, context_length: m.context_length }));
    return { kind: "ok", models };
  } catch (err) {
    return { kind: "unreachable", error: err instanceof Error ? err.message : String(err) };
  }
}

/** `magnitude models list --json`: bu bilgisayardaki kurulu (indirilmiş, gizli olmayan) modeller. Servis yoksa null. */
export function parseMagnitudeCliModelList(stdout: string): MagnitudeModelEntry[] | null {
  try {
    const body = JSON.parse(stdout) as {
      error?: unknown;
      models?: Array<{
        modelId?: string;
        presentation?: { displayName?: string; variantLabel?: string };
        acquisitionState?: { _tag?: string };
      }>;
    };
    if (body?.error || !Array.isArray(body?.models)) return null;
    return body.models
      .filter((m) => typeof m?.modelId === "string" && (m.acquisitionState?._tag ?? "Installed") === "Installed")
      .map((m) => {
        const name = m.presentation?.displayName || m.modelId!;
        const variant = m.presentation?.variantLabel;
        return { id: m.modelId!, name: variant ? `${name} (${variant})` : name };
      });
  } catch {
    return null;
  }
}

async function listMagnitudeModelsViaCli(cliPath: string): Promise<MagnitudeModelEntry[] | null> {
  try {
    const { stdout } = await execFileAsync(cliPath, ["models", "list", "--json"], { timeout: 10_000 });
    return parseMagnitudeCliModelList(stdout);
  } catch {
    return null;
  }
}

const listRetrySleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Canlı Magnitude model listesi — hiçbir model sabit yazılmaz.
 *  - Kaynak: GET <url>/inference/v1/models (aktif model yokken de bu bilgisayardaki bütün modelleri döner).
 *  - Soğuk açılış: Magnitude yeni başlıyorsa uç kısa süre 404 döner; ~6 sn boyunca yeniden denenir.
 *  - HTTP yine olmazsa ve adres yerel ise `magnitude models list --json` (canlı servisten) denenir.
 *  - Magnitude çalışmıyorsa / ulaşılamıyorsa: { ok: false, models: [], error }.
 */
export async function listMagnitudeModels(
  baseUrl = MAGNITUDE_DEFAULT_URL,
  opts?: { fetchImpl?: typeof fetch; cliPath?: string; retryMs?: number; retryDelayMs?: number; useCli?: boolean },
): Promise<MagnitudeModelsResponse> {
  const cleanUrl = baseUrl.trim().replace(/\/+$/, "") || MAGNITUDE_DEFAULT_URL;
  const f = opts?.fetchImpl ?? globalThis.fetch;
  const cliPath = opts?.cliPath ?? resolveMagnitudeCli();
  const local = isLocalMagnitudeUrl(cleanUrl);
  const status = local
    ? await getMagnitudeStatus(cliPath)
    : { reachable: false, runtime: null, version: null, activeModel: null, loading: false };
  const retryMs = opts?.retryMs ?? 6_000;
  const delay = opts?.retryDelayMs ?? 500;
  const started = Date.now();
  let last = await fetchHttpMagnitudeModels(cleanUrl, f, 8_000);
  // Açılışta MyGort `magnitude serve`'ü kendisi başlatır; servis henüz dinlemiyor olabilir → yerel adreste de beklenir.
  while (last.kind !== "ok" && Date.now() - started < retryMs) {
    await listRetrySleep(delay);
    last = await fetchHttpMagnitudeModels(cleanUrl, f, 8_000);
  }
  if (last.kind === "ok") {
    registerMagnitudeModelIds(last.models.map((m) => m.id));
    return { ok: true, url: cleanUrl, models: last.models, status: { ...status, reachable: true } };
  }
  if (local && (opts?.useCli ?? true)) {
    const viaCli = await listMagnitudeModelsViaCli(cliPath);
    if (viaCli) {
      registerMagnitudeModelIds(viaCli.map((m) => m.id));
      return { ok: true, url: cleanUrl, models: viaCli, status: { ...status, reachable: true } };
    }
  }
  const error =
    last.kind === "unreachable"
      ? `${last.error} (Magnitude servisi çalışmıyor olabilir; MyGort açılışta \`magnitude serve\` başlatır)`
      : `${last.error} (Magnitude servisi hazır değil)`;
  return { ok: false, url: cleanUrl, models: [], status, error };
}

export interface CliRunner {
  (args: string[], timeoutMs?: number): Promise<{ stdout: string; stderr: string }>;
}

async function defaultCliRunner(args: string[], timeoutMs = 30_000): Promise<{ stdout: string; stderr: string }> {
  const cli = resolveMagnitudeCli();
  const res = await execFileAsync(cli, args, { timeout: timeoutMs });
  return { stdout: res.stdout, stderr: res.stderr };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class MagnitudeSlotManager {
  private activeModelId: string | null = null;
  private activeContext: MagnitudeContextOption | null = null;
  private queue: Promise<void> = Promise.resolve();
  private inSlotDepth = 0;
  private readonly runCli: CliRunner;
  private readonly pollIntervalMs: number;
  private readonly loadTimeoutMs: number;
  private readonly ollama: OllamaSlotOps;

  constructor(opts?: { runCli?: CliRunner; pollIntervalMs?: number; loadTimeoutMs?: number; ollama?: OllamaSlotOps }) {
    this.runCli = opts?.runCli ?? defaultCliRunner;
    this.ollama = opts?.ollama ?? defaultOllamaOps;
    this.pollIntervalMs = opts?.pollIntervalMs ?? 500;
    this.loadTimeoutMs = opts?.loadTimeoutMs ?? 120_000;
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
    if (this.activeModelId !== null && isOllamaModel(this.activeModelId)) {
      const prev = this.activeModelId;
      const err = await this.ollama.unload(ollamaModelName(prev));
      if (err) log.warn("magnitude", "ollama unload failed", { prev, reason, error: err });
      else log.info("magnitude", "unloaded active ollama model", { prev, reason });
      this.activeModelId = null;
      this.activeContext = null;
      return;
    }
    try {
      await this.runCli(["models", "stop", "--json"], 20_000);
      log.info("magnitude", "unloaded active model", { prev: this.activeModelId, reason });
    } catch (err) {
      log.debug("magnitude", "models stop ignored/empty", {
        reason,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      this.activeModelId = null;
      this.activeContext = null;
    }
  }

  private async waitUntilReadyLocked(modelId: string): Promise<void> {
    const startedAt = Date.now();
    const deadline = startedAt + this.loadTimeoutMs;
    while (Date.now() < deadline) {
      const { stdout } = await this.runCli(["status"], 8_000);
      const st = parseMagnitudeStatusOutput(stdout);
      if (st.activeModel && !st.loading) return;
      if (!st.activeModel && Date.now() - startedAt > 4_000) {
        log.warn("magnitude", "model not resident after load; request will auto-load or error", { modelId });
        return;
      }
      await sleep(this.pollIntervalMs);
    }
    log.warn("magnitude", "load wait timed out; proceeding to request", { modelId });
  }

  /** Ollama'da bellekte kalan modelleri boşaltır (`keep` hariç). Sunucu kapalıysa yapılacak bir şey yok. */
  private async unloadOllamaResidentsLocked(reason: string, keep?: string): Promise<void> {
    const res = await this.ollama.loaded();
    if (!res.ok) {
      log.debug("magnitude", "ollama /api/ps unreachable (nothing to unload)", { reason, error: res.error });
      return;
    }
    for (const { name: m } of res.models) {
      if (keep !== undefined && m === keep) continue;
      const err = await this.ollama.unload(m);
      if (err) log.warn("magnitude", "ollama resident unload failed", { model: m, reason, error: err });
      else log.info("magnitude", "unloaded resident ollama model", { model: m, reason });
    }
  }

  private async ensureOllamaLoadedLocked(modelId: string, cfg: MagnitudeConfig): Promise<void> {
    if (this.activeModelId === modelId) return;
    const prevWasMagnitude = this.activeModelId === null || !isOllamaModel(this.activeModelId);
    if (this.activeModelId !== null) await this.stopActiveLocked("switch-to:" + modelId);
    // Magnitude'da (bu süreç dışında da) yüklü kalmış model belleği paylaşır: Ollama modeli yüklenmeden önce boşaltılır.
    if (prevWasMagnitude && cfg.enabled) {
      try {
        await this.runCli(["models", "stop", "--json"], 20_000);
      } catch (err) {
        log.debug("magnitude", "magnitude stop before ollama ignored", { error: err instanceof Error ? err.message : String(err) });
      }
    }
    const name = ollamaModelName(modelId);
    await this.unloadOllamaResidentsLocked("switch-to:" + modelId, name);
    // Yükle ve bağlamı doğrula: Anthropic uyumlu uç bağlam ayarı almaz, sunucu düşük bağlamla yüklediyse istem sessizce
    // kesilirdi (kural 4: görünür hata + dur).
    const loadErr = await this.ollama.load(name);
    if (loadErr) throw new Error(`Ollama modeli ${name} yüklenemedi (${getActiveOllamaUrl()}): ${loadErr}`);
    const required = cfg.n_ctx === "auto" ? MAGNITUDE_DEFAULT_N_CTX : cfg.n_ctx;
    const ps = await this.ollama.loaded();
    if (ps.ok) {
      const ctx = ps.models.find((m) => m.name === name)?.context_length ?? null;
      const short = ollamaContextShortfall(name, ctx, required);
      if (short) {
        await this.ollama.unload(name);
        throw new Error(short);
      }
    }
    this.activeModelId = modelId;
    this.activeContext = null;
    log.info("magnitude", "ollama model loaded (single slot)", { modelId });
  }

  private async ensureLoadedLocked(modelId: string, cfg: MagnitudeConfig): Promise<void> {
    if (isOllamaModel(modelId)) return this.ensureOllamaLoadedLocked(modelId, cfg);
    const targetCtx = cfg.n_ctx;
    if (this.activeModelId === modelId && this.activeContext === targetCtx) {
      return;
    }
    if (this.activeModelId !== null) {
      await this.stopActiveLocked("switch-to:" + modelId);
    }
    // Ollama'da yüklü model belleği paylaşır: Magnitude modeli yüklenmeden önce boşaltılır.
    await this.unloadOllamaResidentsLocked("switch-to:" + modelId);
    const ctxArg = targetCtx === "auto" ? "auto" : String(targetCtx);
    try {
      await this.runCli(["models", "context", modelId, ctxArg, "--json"], 15_000);
    } catch (err) {
      log.warn("magnitude", "models context failed (continuing)", {
        modelId,
        ctxArg,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    await this.runCli(["models", "load", modelId, "--json"], 30_000);
    await this.waitUntilReadyLocked(modelId);
    this.activeModelId = modelId;
    this.activeContext = targetCtx;
    log.info("magnitude", "model loaded (single slot)", { modelId, n_ctx: targetCtx });
  }

  async ensureLoaded(modelId: string, rawCfg?: Partial<MagnitudeConfig> | null): Promise<void> {
    const cfg = resolveMagnitudeConfig(rawCfg ?? activeMagnitudeConfig);
    if (this.inSlotDepth > 0 && this.activeModelId === modelId) return;
    await this.enqueue(() => this.ensureLoadedLocked(modelId, cfg));
  }

  async withModel<T>(
    modelId: string,
    rawCfg: Partial<MagnitudeConfig> | null | undefined,
    fn: () => Promise<T>,
  ): Promise<T> {
    const cfg = resolveMagnitudeConfig(rawCfg ?? activeMagnitudeConfig);
    if (this.inSlotDepth > 0 && this.activeModelId === modelId) {
      return fn();
    }
    return this.enqueue(async () => {
      await this.ensureLoadedLocked(modelId, cfg);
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

export const magnitudeManager = new MagnitudeSlotManager();

let activeMagnitudeConfig: MagnitudeConfig = { ...DEFAULT_MAGNITUDE_CONFIG };

export function setActiveMagnitudeConfig(cfg?: Partial<MagnitudeConfig> | null): void {
  activeMagnitudeConfig = resolveMagnitudeConfig(cfg);
}

export function getActiveMagnitudeConfig(): MagnitudeConfig {
  return activeMagnitudeConfig;
}

export function sanitizeAnthropicBodyForMagnitude(rawBody: string): string {
  try {
    const parsed = JSON.parse(rawBody) as Record<string, unknown>;
    delete parsed.thinking;
    delete parsed.output_config;
    if (Array.isArray(parsed.system)) {
      parsed.system = parsed.system.map((b) => {
        if (b && typeof b === "object") {
          const copy = { ...(b as Record<string, unknown>) };
          delete copy.cache_control;
          return copy;
        }
        return b;
      });
    }
    if (Array.isArray(parsed.tools)) {
      parsed.tools = parsed.tools.map((t) => {
        if (t && typeof t === "object") {
          const copy = { ...(t as Record<string, unknown>) };
          delete copy.cache_control;
          return copy;
        }
        return t;
      });
    }
    return JSON.stringify(parsed);
  } catch {
    return rawBody;
  }
}

export function makeMagnitudeFetch(
  modelId: string,
  rawCfg?: Partial<MagnitudeConfig> | null,
  manager: MagnitudeSlotManager = magnitudeManager,
): typeof fetch {
  const cfg = resolveMagnitudeConfig(rawCfg ?? activeMagnitudeConfig);
  return async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    await manager.ensureLoaded(modelId, cfg);
    const nextInit: RequestInit = init ? { ...init } : {};
    if (typeof nextInit.body === "string") {
      nextInit.body = sanitizeAnthropicBodyForMagnitude(nextInit.body);
      if (isOllamaModel(modelId)) nextInit.body = withRequestModel(nextInit.body, ollamaModelName(modelId));
    }
    if (nextInit.headers) {
      const h = new Headers(nextInit.headers);
      h.delete("anthropic-beta");
      nextInit.headers = h;
    }
    return globalThis.fetch(input, nextInit);
  };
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

export function makeMagnitudeAnthropicClient(
  modelId: string,
  rawCfg?: Partial<MagnitudeConfig> | null,
  opts?: { timeoutMs?: number; maxRetries?: number; manager?: MagnitudeSlotManager },
): Anthropic {
  const cfg = resolveMagnitudeConfig(rawCfg ?? activeMagnitudeConfig);
  const ollama = isOllamaModel(modelId);
  return new Anthropic({
    // Ollama'nın Anthropic uyumlu ucu: <adres>/v1/messages (SDK yolu ekler); anahtar istenmez ama boş olamaz.
    apiKey: ollama ? "ollama-local" : "magnitude-local",
    baseURL: ollama ? getActiveOllamaUrl() : cfg.url + "/inference/anthropic",
    timeout: opts?.timeoutMs ?? 600_000,
    maxRetries: opts?.maxRetries ?? 1,
    fetch: makeMagnitudeFetch(modelId, cfg, opts?.manager ?? magnitudeManager),
  });
}

export async function runMagnitudeSingleShot(
  opts: CliRunOpts,
  rawCfg?: Partial<MagnitudeConfig> | null,
  manager: MagnitudeSlotManager = magnitudeManager,
): Promise<CliRunResult> {
  const cfg = resolveMagnitudeConfig(rawCfg ?? activeMagnitudeConfig);
  const timeoutMs = opts.timeoutMs ?? 300_000;
  try {
    return await manager.withModel(opts.modelId, cfg, async () => {
      const client = makeMagnitudeAnthropicClient(opts.modelId, cfg, {
        timeoutMs,
        maxRetries: 0,
        manager,
      });
      // Akışlı: yerel model uzun düşünürken de bağlantıya parça gelir. Akışsız istekte cevap bitene kadar hiç bayt gelmez ve
      // Node'un ağ katmanı (undici başlık süresi, 5 dk) isteği keser: canlı bulgu 2026-12-20, LLM önerisinin seçici modeli
      // 5 dakikayı geçince "Request timed out".
      const resp = await client.messages
        .stream({
          model: opts.modelId,
          max_tokens: 4096,
          ...(opts.systemPrompt ? { system: opts.systemPrompt } : {}),
          messages: [{ role: "user", content: opts.userMessage }],
        })
        .finalMessage();
      const text = resp.content
        .filter((b): b is Anthropic.TextBlock => b.type === "text")
        .map((b) => b.text)
        .join("\n");
      const toolUses = resp.content
        .filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use")
        .map((b) => ({ name: b.name, input: (b.input && typeof b.input === "object" ? b.input : {}) as Record<string, unknown> }));
      if (text && opts.onText) opts.onText(text);
      return {
        ok: true,
        text,
        toolUses,
        turns: 1,
        usage: {
          input_tokens: resp.usage.input_tokens,
          output_tokens: resp.usage.output_tokens,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 0,
        },
      };
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log.error("magnitude", "single-shot failed", { modelId: opts.modelId, error: msg });
    return { ok: false, text: "", toolUses: [], turns: 0, error: msg };
  }
}
