// llm-advisor/wire — LLM önerisini orkestratöre bağlar: gerçek bağımlılıklar, sonucu ayarlara yazma, tek seferlik koşu kilidi
// ve ilk açılışta kendiliğinden başlatma (Ümit 2026-12-20: "mygort ilk açılışta bilgisayarda yüklü modellere baksın … hiç api
// key kullanmayız").

import { promises as fs } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { runClaudeCli } from "../cli-run.js";
import { persistLlmAdvisorState, persistSelectedModels, readLlmAdvisorState, readSelectedModels, type SelectedModels } from "../config.js";
import { emitChatMessage } from "../ipc.js";
import { log } from "../logger.js";
import { globalConfigDir } from "../paths.js";
import { contextTokensOf, getActiveLocalModelsConfig, isLocalModel, localModels, makeLocalAnthropicClient, MODEL_USING_PHASE_KEYS, type PhaseModels } from "../local-models.js";
import {
  getActiveOllamaUrl,
  listOllamaModels,
  ollamaCapabilities,
  ollamaModelInfo,
  ollamaMeasureSpeed,
  ollamaPull,
  OLLAMA_MODEL_PREFIX,
} from "../ollama.js";
import { ZERO_TOOLS_DISALLOWED } from "../tool-policy.js";
import { hfCandidates } from "./candidates.js";
import { defaultMaximizeDeps, maximizeMachine } from "./maximize.js";
import { shapeFromMetadata } from "./memory.js";
import { readSystemResources } from "./resources.js";
import { runLlmAdvisor, type AdvisorDeps, type AdvisorProgress, type AdvisorResult } from "./run.js";

/** Araç denemesinin aracı: modelin bunu doğru adla ve doğru girdiyle çağırması beklenir. */
export const PROBE_TOOL = {
  name: "get_weather",
  description: "Returns the current weather for a city.",
  input_schema: { type: "object" as const, properties: { city: { type: "string" } }, required: ["city"] },
};
export const PROBE_PROMPT = "What is the weather in Paris right now? Use the get_weather tool.";

/** SAF: deneme cevabında `get_weather` doğru girdiyle (şehir: Paris) çağrıldı mı; değilse neden. */
export function checkToolProbe(content: ReadonlyArray<{ type: string; name?: string; input?: unknown }>): string | null {
  const call = content.find((b) => b.type === "tool_use");
  if (!call) return "araç çağırmadı";
  if (call.name !== PROBE_TOOL.name) return `yanlış araç: ${call.name ?? "adsız"}`;
  const city = (call.input as { city?: unknown } | null)?.city;
  return typeof city === "string" && /paris/i.test(city) ? null : `girdi bozuk: ${JSON.stringify(call.input)}`;
}

/** I/O: gerçek bağımlılıklar. Ölçümden önce tek yuva hazırlanır (öteki model boşaltılır, bağlam denetlenir). */
export function defaultAdvisorDeps(progress: (p: AdvisorProgress) => void, requestOllamaRestart: () => void = () => {}): AdvisorDeps {
  const url = () => getActiveOllamaUrl();
  return {
    readResources: () => readSystemResources(),
    maximize: (r) =>
      maximizeMachine(r, defaultMaximizeDeps(() => readSystemResources(), requestOllamaRestart, (message) => progress({ stage: "resources", message }))),
    listInstalled: async () => {
      // Ollama MyGort'la birlikte açılır; ilk açılışta hazır olması birkaç saniye sürebilir.
      for (let i = 0; ; i++) {
        const r = await listOllamaModels(url());
        if (r.ok || i >= 15) return r;
        await new Promise((res) => setTimeout(res, 2000));
      }
    },
    hfCandidates: (band, mem, ctx) => hfCandidates(fetch, band, mem, ctx),
    installedInfo: async (model) => {
      const r = await ollamaModelInfo(url(), model);
      return { shape: r?.info ? shapeFromMetadata(r.info) : null, template: r?.template ?? null };
    },
    contextTokens: () => contextTokensOf(getActiveLocalModelsConfig()),
    measureSpeed: async (model) => {
      try {
        await localModels.ensureLoaded(OLLAMA_MODEL_PREFIX + model);
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
      return ollamaMeasureSpeed(url(), model);
    },
    pull: (model, onProgress) => ollamaPull(url(), model, onProgress),
    capabilities: (model) => ollamaCapabilities(url(), model),
    probeTools: async (model) => {
      try {
        const client = makeLocalAnthropicClient(OLLAMA_MODEL_PREFIX + model, undefined, { timeoutMs: 300_000, maxRetries: 0 });
        const resp = await client.messages.create({
          model: OLLAMA_MODEL_PREFIX + model,
          max_tokens: 4096,
          tools: [PROBE_TOOL],
          messages: [{ role: "user", content: PROBE_PROMPT }],
        });
        const why = checkToolProbe(resp.content);
        return why === null ? { ok: true } : { ok: false, error: why };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    },
    ask: async (modelId, system, user) => {
      const r = await runClaudeCli({ modelId, systemPrompt: system, userMessage: user, cwd: homedir(), disallowedTools: ZERO_TOOLS_DISALLOWED, timeoutMs: 600_000 });
      return r.ok ? { ok: true, text: r.text } : { ok: false, error: r.error ?? "bilinmeyen hata" };
    },
    freeDiskBytes: async () => {
      const st = await fs.statfs(homedir());
      return st.bavail * st.bsize;
    },
    progress,
  };
}

/** SAF: atamalar → ayar yaması (yalnız atanan alanlar; merge kaydı ötekilere dokunmaz). */
export function settingsPatchFrom(assignments: Record<string, string>): Partial<SelectedModels> {
  const phase_models: PhaseModels = {};
  for (const k of MODEL_USING_PHASE_KEYS) if (assignments[`phase:${k}`]) phase_models[k] = assignments[`phase:${k}`];
  const tiers: Record<string, string> = {};
  for (const t of ["strong", "balanced"]) if (assignments[`tier:${t}`]) tiers[t] = assignments[`tier:${t}`]!;
  const patch: Partial<SelectedModels> = { phase_models };
  for (const f of ["translator", "main", "orchestrator", "plan_model"] as const) if (assignments[f]) patch[f] = assignments[f];
  if (Object.keys(tiers).length > 0) patch.model_tiers = tiers as SelectedModels["model_tiers"];
  return patch;
}

/** Kilit ayar klasöründe (MYGORT_HOME'a uyar); içinde onu alan sürecin numarası. */
const lockPath = (): string => join(globalConfigDir(), "llm-advisor.lock");

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

/**
 * I/O: kilidi al. Kilit varsa ve onu alan süreç yaşamıyorsa (uygulama koşu ortasında kapandı) bayattır: silinip yeniden
 * alınır. Kilit alındıysa true.
 */
export async function acquireAdvisorLock(path: string = lockPath()): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await fs.writeFile(path, String(process.pid), { flag: "wx" });
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      const pid = Number((await fs.readFile(path, "utf-8").catch(() => "")).trim());
      if (Number.isInteger(pid) && pid > 0 && alive(pid)) return false;
      await fs.rm(path, { force: true });
    }
  }
  return false;
}

/** SAF: önceki koşuda kaydedilen sürümü değişen modeller (regresyon şüphesi: aynı ad, başka dosya). */
export function versionChanges(previous: Readonly<Record<string, string>>, models: ReadonlyArray<{ id: string; digest: string | null }>): string[] {
  return models
    .filter((m) => m.digest !== null && previous[m.id] !== undefined && previous[m.id] !== m.digest)
    .map((m) => `${m.id}: sürüm değişti (${previous[m.id]!.slice(0, 12)} → ${m.digest!.slice(0, 12)}); davranışı eskisinden farklı olabilir`);
}

/**
 * I/O: tek koşu (aynı anda öteki pencerede koşuyorsa görünür hata). Başarıda ayarlar ve durum kaydedilir; hata olursa hiçbir
 * ayar değişmez.
 */
export async function runAdvisorAndSave(
  emit: (kind: string, data: unknown) => void,
  deps: AdvisorDeps = defaultAdvisorDeps(
    (p) => {
      emit("llm_advice_progress", p);
      // Ayarlar kapalıyken de görünsün (ilk açılış): yüzdesiz adım satırları sohbete de yazılır.
      if (p.percent === undefined) emitChatMessage("system", `🧭 LLM önerisi: ${p.message}`);
    },
    // Ollama'yı Rust kabuğu başlattığı için yeniden başlatmayı arayüz ister (Tauri `restart_ollama`).
    () => emit("ollama_restart", {}),
  ),
): Promise<AdvisorResult | null> {
  await fs.mkdir(globalConfigDir(), { recursive: true });
  if (!(await acquireAdvisorLock())) {
    emit("llm_advice_result", { ok: false, error: "LLM önerisi başka bir MyGort penceresinde zaten çalışıyor" });
    return null;
  }
  try {
    const previous = (await readLlmAdvisorState()).models ?? {};
    const result = await runLlmAdvisor(deps);
    result.warnings.push(...versionChanges(previous, result.models));
    await persistSelectedModels(settingsPatchFrom(result.assignments) as SelectedModels);
    const versions = Object.fromEntries(result.models.filter((m) => m.digest !== null).map((m) => [m.id, m.digest!]));
    await persistLlmAdvisorState({ completed_at: new Date().toISOString(), machine: result.machine, models: { ...previous, ...versions } });
    emit("llm_advice_result", { ok: true, result });
    emitChatMessage("system", `🧭 LLM önerisi tamamlandı: ${result.models.map((m) => m.id).join(", ")}. Ayarlar → Modeller'den değiştirebilirsin.`);
    return result;
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    log.error("llm-advisor", "failed", { error });
    emit("llm_advice_result", { ok: false, error });
    emitChatMessage("system", `❌ LLM önerisi durdu, ayarlar değişmedi: ${error}`);
    return null;
  } finally {
    await fs.rm(lockPath(), { force: true });
  }
}

/** SAF: kullanıcı yerel modelleri zaten kendisi ayarlamış mı (Ollama kimliği herhangi bir alanda). */
export function hasLocalSetup(sel: Partial<SelectedModels> | null): boolean {
  if (!sel) return false;
  const ids = [sel.translator, sel.main, sel.orchestrator, sel.plan_model, ...Object.values(sel.model_tiers ?? {}), ...Object.values(sel.phase_models ?? {})];
  return ids.some((id) => typeof id === "string" && isLocalModel(id));
}

/**
 * I/O: ilk açılışta kendiliğinden başlat: öneri hiç tamamlanmadıysa ve kullanıcı yerel modelleri kendisi ayarlamadıysa
 * (kendi ayarının üstüne yazılmasın; düğme her zaman çalışır).
 */
export async function maybeAutoRunAdvisor(emit: (kind: string, data: unknown) => void, onDone: () => Promise<void>): Promise<void> {
  if ((await readLlmAdvisorState()).completed_at) return;
  if (hasLocalSetup(await readSelectedModels())) return;
  emit("llm_advice_progress", { stage: "resources", message: "İlk açılış: bu bilgisayara uygun yerel modeller seçiliyor" });
  const r = await runAdvisorAndSave(emit);
  if (r) await onDone();
}
