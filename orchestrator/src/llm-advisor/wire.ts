// llm-advisor/wire — LLM önerisini orkestratöre bağlar: gerçek bağımlılıklar, sonucu ayarlara yazma, tek seferlik koşu kilidi
// ve ilk açılışta kendiliğinden başlatma (Ümit 2026-12-20: "mygort ilk açılışta bilgisayarda yüklü modellere baksın … hiç api
// key kullanmayız").

import { onSplashStatus, splashAdvisorModels } from "../splash.js";
import { promises as fs } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { persistLlmAdvisorState, persistSelectedModels, readLlmAdvisorState, readSelectedModels, type SelectedModels } from "../config.js";
import { readSharedPhaseDurations } from "../cost-forecast.js";
import { emitChatMessage } from "../ipc.js";
import { log } from "../logger.js";
import { globalConfigDir } from "../paths.js";
import {
  contextTokensOf,
  getActiveLocalModelsConfig,
  isLocalModel,
  localModels,
  makeLocalAnthropicClient,
  MODEL_USING_PHASE_KEYS,
  type ModelUsingPhaseKey,
  type PhaseModels,
} from "../local-models.js";
import {
  getActiveOllamaUrl,
  listOllamaModels,
  ollamaVersion,
  ollamaCapabilities,
  ollamaModelInfo,
  ollamaMeasureSpeed,
  ollamaPull,
  OLLAMA_MODEL_PREFIX,
  refusalForUrl,
} from "../ollama.js";
import { hfCandidates } from "./candidates.js";
import { defaultMaximizeDeps, maximizeMachine } from "./maximize.js";
import { shapeFromMetadata } from "./memory.js";
import { fetchRanking } from "./ranking.js";
import { measureMemoryBandwidth } from "./resources.js";
import { measureRemoteBandwidth, readAdvisorResources, remoteFreeDiskBytes, remoteOllamaHost, type AdvisorResources } from "./remote-resources.js";
import type { AdvisorPicks } from "./select.js";
import { applyAdvisorPicks, runAdvisorScan, type AdvisorDeps, type AdvisorProgress, type AdvisorResult, type AdvisorScan } from "./run.js";
import { median, backupViolations, pairViolations } from "./select.js";

/** Araç denemesinin aracı: modelin bunu doğru adla ve doğru girdiyle çağırması beklenir. */
export const PROBE_TOOL = {
  name: "get_weather",
  description: "Returns the current weather for a city.",
  input_schema: { type: "object" as const, properties: { city: { type: "string" } }, required: ["city"] },
};
export const PROBE_PROMPT = "What is the weather in Paris right now? Use the get_weather tool.";

/** SAF: deneme cevabında `get_weather` doğru girdiyle (şehir: Paris) çağrıldı mı; değilse neden. */
export function checkToolProbe(content: ReadonlyArray<{ type: string; name?: string; input?: unknown }> | null | undefined, stopReason?: string | null): string | null {
  // Ollama boş yanıtta `content: null` döndürebiliyor (canlı 2026-12-20, Inkling-2-Mini: "Cannot read properties of null").
  // Nedeni yazılır: max_tokens ise model düşünürken bütçeyi bitirmiştir, araç desteği yok demek değildir.
  if (!content || content.length === 0) return `boş yanıt (durma nedeni: ${stopReason ?? "bilinmiyor"})`;
  const call = content.find((b) => b.type === "tool_use");
  if (!call) return `araç çağırmadı (durma nedeni: ${stopReason ?? "bilinmiyor"})`;
  if (call.name !== PROBE_TOOL.name) return `yanlış araç: ${call.name ?? "adsız"}`;
  const city = (call.input as { city?: unknown } | null)?.city;
  return typeof city === "string" && /paris/i.test(city) ? null : `girdi bozuk: ${JSON.stringify(call.input)}`;
}

/** I/O: gerçek bağımlılıklar. Ölçümden önce tek yuva hazırlanır (öteki model boşaltılır, bağlam denetlenir). */
export function defaultAdvisorDeps(progress: (p: AdvisorProgress) => void, requestOllamaRestart: () => void = () => {}, opts: { installSplash?: boolean } = {}): AdvisorDeps {
  const url = () => getActiveOllamaUrl();
  // Ollama başka bilgisayardaysa donanım SSH ile oradan okunur (SSH yoksa bu bilgisayar); yerel ayarlar en yükseğe çekilmez.
  const remote = () => remoteOllamaHost(url()) !== null;
  const resources = () => readAdvisorResources({ ollamaUrl: url() });
  return {
    readResources: async () => {
      // Öneri bu bilgisayar için model indirip deneyecekti: burada çalıştırma kapalıysa hiçbir şeye başlamadan durur.
      const refusal = refusalForUrl(url());
      if (refusal) throw new Error(refusal);
      return resources();
    },
    maximize: (r) =>
      maximizeMachine(r, {
        ...defaultMaximizeDeps(() => resources(), requestOllamaRestart, (message) => progress({ stage: "resources", message })),
        remoteOllama: remote() || (r as Partial<AdvisorResources>).remoteOllama === true,
        remoteKv: (r as Partial<AdvisorResources>).remoteKv,
      }),
    listInstalled: async () => {
      // Ollama MyGort'la birlikte açılır; ilk açılışta hazır olması birkaç saniye sürebilir.
      for (let i = 0; ; i++) {
        const r = await listOllamaModels(url());
        if (r.ok || i >= 15) return r;
        await new Promise((res) => setTimeout(res, 2000));
      }
    },
    // Bellek hızı Ollama'nın bulunduğu bilgisayarda ölçülür: yerelse burada, uzaktaysa SSH ile orada.
    measureBandwidth: async () => (remote() ? measureRemoteBandwidth({ ollamaUrl: url() }) : measureMemoryBandwidth()),
    fetchRanking: () => fetchRanking(),
    speedFactor: async (machine) => {
      const f = (await readLlmAdvisorState()).speed_factor;
      // 1'i geçen kayıt bozuk bir ölçümden kalmıştır (bellek hızını aşamaz): kullanılmaz, başlangıç değerine dönülür
      // ve taramada "başlangıç değeri" görünür (canlı 2026-12-20: %193 kaydedilmişti).
      return f && f.machine === machine && f.factor > 0 && f.factor <= 1 ? f.factor : null;
    },
    phaseOutputTokens: async () => phaseOutputTokensFrom(await readSharedPhaseDurations()),
    noToolModels: async (machine) => {
      const rec = (await readLlmAdvisorState()).no_tools;
      if (!rec || rec.machine !== machine) return [];
      const installed = await listOllamaModels(url());
      return validNoTools(rec, await ollamaVersion(url()), installed.ok ? installed.models : []);
    },
    toolsOkModels: async (machine) => {
      const rec = (await readLlmAdvisorState()).tools_ok;
      if (!rec || rec.machine !== machine) return [];
      const installed = await listOllamaModels(url());
      const models = installed.ok ? installed.models : [];
      // Yalnız kurulu ve dosyası kayıttakiyle aynı model: kurulu olmayan yeniden iner, inen dosya denenmemiş olabilir.
      return validNoTools(rec, await ollamaVersion(url()), models).filter((id) => models.some((m) => m.name === id));
    },
    hfCandidates: (band, mem, ctx, ranked) => hfCandidates(fetch, band, mem, ctx, new Date(), ranked),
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
    verifySplash: async (id) => {
      let last = 0;
      const off = onSplashStatus((step) => {
        if (Date.now() - last < 3000) return;
        last = Date.now();
        progress({ stage: "download", message: step });
      });
      try {
        await localModels.ensureLoaded(id);
        return null;
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      } finally {
        off();
      }
    },
    pull: (model, onProgress) => ollamaPull(url(), model, onProgress),
    capabilities: (model) => ollamaCapabilities(url(), model),
    splashModels: () => {
      // Kullanıcı butona bastıysa Splash yoksa kurulur; ilk açılıştaki kendiliğinden tarama hiçbir şey kurmaz.
      if (!opts.installSplash) return splashAdvisorModels();
      let last = 0;
      return splashAdvisorModels((line) => {
        if (Date.now() - last < 5000) return;
        last = Date.now();
        progress({ stage: "resources", message: `Splash: ${line}` });
      });
    },
    probeTools: async (model) => {
      try {
        const client = makeLocalAnthropicClient(OLLAMA_MODEL_PREFIX + model, undefined, { timeoutMs: 300_000, maxRetries: 0 });
        const resp = await client.messages.create({
          model: OLLAMA_MODEL_PREFIX + model,
          max_tokens: 4096,
          tools: [PROBE_TOOL],
          messages: [{ role: "user", content: PROBE_PROMPT }],
        });
        const why = checkToolProbe(resp.content, resp.stop_reason);
        return why === null ? { ok: true } : { ok: false, error: why };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    },
    freeDiskBytes: async () => {
      // Modeller Ollama'nın bulunduğu bilgisayara iner: uzaktaysa onun diski (SSH), değilse bu bilgisayar.
      const remoteFree = await remoteFreeDiskBytes({ ollamaUrl: url() });
      if (remoteFree !== null) return remoteFree;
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

/** SAF: ortak kayıttan faz başına bir işte üretilen tokenin ortancası (kaydı olmayan faz yok). */
export function phaseOutputTokensFrom(rows: ReadonlyArray<{ phase: number; output_tokens?: number }>): Partial<Record<ModelUsingPhaseKey, number>> {
  const out: Partial<Record<ModelUsingPhaseKey, number>> = {};
  for (const k of MODEL_USING_PHASE_KEYS) {
    const m = median(rows.filter((r) => String(r.phase) === k && typeof r.output_tokens === "number" && r.output_tokens > 0).map((r) => r.output_tokens!));
    if (m !== null) out[k] = Math.round(m);
  }
  return out;
}

/** Arayüze giden tarama (adaylar ve iç alanlar arka uçta kalır). */
export type PublicAdvisorScan = Omit<AdvisorScan, "candidates" | "context" | "applyContext" | "modelMemoryBytes">;

export function publicScan(scan: AdvisorScan): PublicAdvisorScan {
  const { candidates: _c, context: _x, applyContext: _a, modelMemoryBytes: _m, ...rest } = scan;
  void _c, _x, _a, _m;
  return rest;
}

/** Son tarama: uygulama adımı aynı adayları kullanır (uygulama yeniden başlarsa tarama yeniden istenir). */
let lastScan: AdvisorScan | null = null;

const chatProgress = (emit: (kind: string, data: unknown) => void) => (p: AdvisorProgress) => {
  emit("llm_advice_progress", p);
  // Ayarlar kapalıyken de görünsün (ilk açılış): yüzdesiz adım satırları sohbete de yazılır.
  // İndirme satırları (katman katman) sohbete yazılmaz; yalnız bitince bir satır.
  if (p.percent === undefined && (p.stage !== "download" || p.message.endsWith(": success"))) emitChatMessage("system", `🧭 LLM önerisi: ${p.message}`);
};

const depsFor = (emit: (kind: string, data: unknown) => void, opts: { installSplash?: boolean } = {}): AdvisorDeps =>
  // Ollama'yı Rust kabuğu başlattığı için yeniden başlatmayı arayüz ister (Tauri `restart_ollama`).
  defaultAdvisorDeps(chatProgress(emit), () => emit("ollama_restart", {}), opts);

async function withLock<T>(emit: (kind: string, data: unknown) => void, resultKind: string, run: () => Promise<T>): Promise<T | null> {
  await fs.mkdir(globalConfigDir(), { recursive: true });
  if (!(await acquireAdvisorLock())) {
    emit(resultKind, { ok: false, error: "LLM önerisi başka bir MyGort penceresinde zaten çalışıyor" });
    return null;
  }
  try {
    return await run();
  } finally {
    await fs.rm(lockPath(), { force: true });
  }
}

type ToolRecord = { machine: string; ollama: string | null; models: Record<string, string | null> };

/** I/O: araç denemesi kaydı (geçemeyenler ya da geçenler); aynı makine ve aynı Ollama sürümünde eskileri korunur. */
async function toolRecord(prev: ToolRecord | undefined, machine: string, ids: readonly string[], digests: Map<string, string | null>): Promise<ToolRecord> {
  const ollama = await ollamaVersion(getActiveOllamaUrl());
  const keep = prev && prev.machine === machine && prev.ollama === ollama ? prev.models : {};
  return { machine, ollama, models: { ...keep, ...Object.fromEntries(ids.map((id) => [id, digests.get(id) ?? null])) } };
}

/** I/O: kullanıcının bastığı tarama: Splash bu Mac'te çalışabiliyor ama kurulu değilse önce kurulur (model indirilmez). */
export function runAdvisorScanFromButton(emit: (kind: string, data: unknown) => void): Promise<AdvisorScan | null> {
  return runAdvisorScanAndEmit(emit, depsFor(emit, { installSplash: true }));
}

/** I/O: tarama (hiçbir şey indirmez) ve faz faz önerilerin arayüze gönderilmesi. */
export async function runAdvisorScanAndEmit(
  emit: (kind: string, data: unknown) => void,
  deps: AdvisorDeps = depsFor(emit),
): Promise<AdvisorScan | null> {
  return withLock(emit, "llm_advice_scan", async () => {
    try {
      const scan = await runAdvisorScan(deps);
      lastScan = scan;
      await persistLlmAdvisorState({ scanned_at: new Date().toISOString(), machine: scan.machine });
      emit("llm_advice_scan", { ok: true, scan: publicScan(scan) });
      emitChatMessage("system", "🧭 LLM önerisi hazır: her faz için önerilen modeller Ayarlar → Modeller → LLM önerisi'nde. Seçtiğin modeller indirilir.");
      return scan;
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      log.error("llm-advisor", "scan failed", { error });
      emit("llm_advice_scan", { ok: false, error });
      emitChatMessage("system", `❌ LLM önerisi durdu, ayarlar değişmedi: ${error}`);
      return null;
    }
  });
}

/**
 * I/O: kullanıcının seçimini uygular ve kaydeder. Kural, kayıttan önce kaydın son hâline (eski ayar + yeni seçim) bir kez daha
 * uygulanır: yüklenemeyen modelin fazında kalan eski ayar yeni seçimle çakışırsa ayarlar kaydedilmez.
 */
export async function applyAdvisorAndSave(
  emit: (kind: string, data: unknown) => void,
  picks: AdvisorPicks,
  deps: AdvisorDeps = depsFor(emit),
  scan: AdvisorScan | null = lastScan,
): Promise<AdvisorResult | null> {
  if (!scan) {
    emit("llm_advice_result", { ok: false, error: "Önce LLM önerisini başlat (tarama yok ya da uygulama yeniden başladı)" });
    return null;
  }
  return withLock(emit, "llm_advice_result", async () => {
    try {
      const previous = await readLlmAdvisorState();
      const result = await applyAdvisorPicks(deps, scan, picks);
      const after = await deps.listInstalled();
      const digests = new Map(after.ok ? after.models.map((m) => [m.name, m.digest ?? null] as const) : []);
      for (const m of result.models) m.digest = digests.get(m.id) ?? null;
      result.warnings.push(...versionChanges(previous.models ?? {}, result.models));
      const patch = settingsPatchFrom(result.assignments);
      // Kayıt faz modellerini bütünüyle değiştirir: atanmayan fazın (yüklenemeyen model) eski ayarı burada korunur.
      const current = (await readSelectedModels())?.phase_models ?? {};
      patch.phase_models = { ...current, ...patch.phase_models };
      // Katmanlar da birleşir: yalnız biri seçildiyse öteki eski ayarında kalır (kayıt model_tiers'ı bütünüyle değiştirir).
      if (patch.model_tiers) patch.model_tiers = { ...((await readSelectedModels())?.model_tiers ?? {}), ...patch.model_tiers } as SelectedModels["model_tiers"];
      const violations = [...pairViolations(patch.phase_models), ...backupViolations({ ...((await readSelectedModels()) ?? {}), ...patch } as SelectedModels)];
      if (violations.length > 0) throw new Error(`Kaydın son hâli kuralı çiğniyor, ayarlar kaydedilmedi: ${violations.join("; ")}`);
      await persistSelectedModels(patch as SelectedModels);
      const versions = Object.fromEntries(result.models.filter((m) => m.digest !== null).map((m) => [m.id, m.digest!]));
      await persistLlmAdvisorState({
        completed_at: new Date().toISOString(),
        machine: result.machine,
        models: { ...(previous.models ?? {}), ...versions },
        ...(result.speedFactor !== null ? { speed_factor: { machine: result.machine, factor: result.speedFactor } } : {}),
        ...(result.noTools.length > 0 ? { no_tools: await toolRecord(previous.no_tools, result.machine, result.noTools, digests) } : {}),
        ...(result.toolsOk.length > 0 ? { tools_ok: await toolRecord(previous.tools_ok, result.machine, result.toolsOk, digests) } : {}),
      });
      emit("llm_advice_result", { ok: true, result });
      emitChatMessage("system", `🧭 LLM önerisi kaydedildi: ${result.models.map((m) => m.id).join(", ") || "yalnız kapalı modeller"}. Ayarlar → Modeller'den değiştirebilirsin.`);
      return result;
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      log.error("llm-advisor", "apply failed", { error });
      emit("llm_advice_result", { ok: false, error });
      emitChatMessage("system", `❌ LLM önerisi durdu, ayarlar değişmedi: ${error}`);
      return null;
    }
  });
}

/**
 * SAF: araç çağıramadığı kayıtlı modellerden hâlâ geçerli olanlar. Ollama sürümü değiştiyse hiçbiri (yeni sürüm okuyabilir);
 * model kuruluysa dosya özeti kayıttakiyle aynı olmalı (yeni sürüm yeniden denenir). Kurulu değilse kayıt geçerli kalır.
 */
export function validNoTools(
  rec: { ollama: string | null; models: Record<string, string | null> },
  currentOllama: string | null,
  installed: ReadonlyArray<{ name: string; digest?: string | null }>,
): string[] {
  if (rec.ollama !== currentOllama) return [];
  return Object.entries(rec.models)
    .filter(([id, digest]) => {
      const now = installed.find((m) => m.name === id);
      return !now || digest === null || (now.digest ?? null) === digest;
    })
    .map(([id]) => id);
}

/** SAF: kullanıcı yerel modelleri zaten kendisi ayarlamış mı (Ollama kimliği herhangi bir alanda). */
export function hasLocalSetup(sel: Partial<SelectedModels> | null): boolean {
  if (!sel) return false;
  const ids = [sel.translator, sel.main, sel.orchestrator, sel.plan_model, sel.security_second_model, sel.test_review_model, sel.review_second_model, sel.security_arbiter_model, ...Object.values(sel.model_tiers ?? {}), ...Object.values(sel.phase_models ?? {}), ...Object.values(sel.phase_backups ?? {})];
  return ids.some((id) => typeof id === "string" && isLocalModel(id));
}

/**
 * I/O: ilk açılışta kendiliğinden tarama (bir kez): öneri hiç taranmadıysa ve kullanıcı yerel modelleri kendisi ayarlamadıysa.
 * Tarama hiçbir şey indirmez; seçim ve indirme kullanıcının onayıyla olur.
 */
export async function maybeAutoRunAdvisor(emit: (kind: string, data: unknown) => void): Promise<void> {
  const st = await readLlmAdvisorState();
  if (st.completed_at || st.scanned_at) return;
  if (hasLocalSetup(await readSelectedModels())) return;
  emit("llm_advice_progress", { stage: "resources", message: "İlk açılış: bu bilgisayar taranıyor (hiçbir şey indirilmez)" });
  await runAdvisorScanAndEmit(emit);
}
