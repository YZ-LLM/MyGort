// sdk-read-loop — SALT OKUNUR araç döngüsü (API/SDK yolu): runTurn ↔ executeTool.
//
// NEDEN ORTAK MODÜL (2026-08-03): iki rol aynı şeye ihtiyaç duyuyor —
//  1) MÜFETTİŞ: API modunda `claude` binary'si login değil → araç kullanan kanıt toplama SDK ile yapılır.
//  2) YAŞAYAN DÖKÜMANTASYON / KULLANIM KILAVUZU: bugüne kadar API modunda HİÇ üretilmiyordu
//     (living-docs "yalnız CLI/abonelik" deyip dönüyordu) → kullanıcı API modundaysa kılavuz asla oluşmuyor,
//     "her zaman güncel" sözü tutulmuyordu. Kılavuz üretimi kodu OKUMAYI zorunlu kılar (araçsız tek atış
//     modeli uydurmaya iter — `isNoAccessDoc` guard'ı tam da bu yüzden var), o yüzden araç döngüsü şart.
//
// Kopyala-yapıştır yerine tek çekirdek: müfettiş bunu delege eder, davranışı birebir korunur.
// SALT OKUNUR sözleşmesi: çağıran araç adlarını verir; verilmeyen araç çalıştırılmaz. Yazma araçları (Write/Edit) yalnız
// `writable` kalıplarıyla birlikte geçer (tek kullanan: görsel tasarım ajanı, yalnız stil dosyaları).
//  3) YEREL MODEL (2026-12-24): `runClaudeCli` yerel modeli araçsız tek atışa çeviriyordu; yönergesi "dosyaları oku" diyen işler
//     (yapı planı, Faz 0, hata analizi, müfettiş) dosya görmeden cevap veriyordu. Artık bu döngüden geçer (`runLocalToolLoop`).

import type Anthropic from "@anthropic-ai/sdk";
import { runTurn, type ApiMessage } from "./claude-api.js";
import { executeTool, toolGranted, TOOLS_CODEGEN, type ToolContext } from "./tool-handlers.js";
import type { CliRunOpts, CliRunResult } from "./cli-run.js";
import { loadConfig, type MyGortConfig } from "./config.js";
import { localModels } from "./local-models.js";
import { log } from "./logger.js";
import { waitIfPaused } from "./pause.js";

/** assistant content'ten düz metni çıkar. SAF. */
export function extractSdkText(content: Anthropic.MessageParam["content"]): string {
  if (typeof content === "string") return content;
  return content
    .filter((b) => (b as { type?: string }).type === "text")
    .map((b) => (b as { text?: string }).text ?? "")
    .join("")
    .trim();
}

type CatalogTool = (typeof TOOLS_CODEGEN)[number];

/** SAF: istenen araç adlarını codegen araç kataloğundan süz (bilinmeyen ad sessizce düşmesin diye döndürülür). */
export function selectTools(names: readonly string[]): {
  tools: CatalogTool[];
  unknown: string[];
} {
  const catalog = new Map(TOOLS_CODEGEN.map((t) => [(t as { name: string }).name, t]));
  const wanted = toolGranted("CodeMap", names) && !names.includes("CodeMap") ? [...names, "CodeMap"] : names;
  const tools = wanted.map((n) => catalog.get(n)).filter((t): t is CatalogTool => Boolean(t));
  const unknown = names.filter((n) => !catalog.has(n));
  return { tools, unknown };
}

export interface SdkReadLoopOpts {
  systemPrompt: string;
  userMessage: string;
  projectRoot: string;
  modelId: string;
  effort?: string;
  /** İzinli araçlar — yalnız salt okunur olanlar verilmeli (örn. ["Read","Grep","Glob"]). */
  toolNames: readonly string[];
  maxTurns: number;
  toolResultCap: number;
  maxTokens?: number;
  /** Telemetri: her tur metni (bekleme göstergesi/canlılık). */
  onText?: (text: string) => void;
  /** Telemetri: her araç çağrısı. */
  observer?: (toolUse: { name: string; input: Record<string, unknown> }) => void;
  /** Log etiketi (hangi rol koşuyor). */
  tag: string;
  /** Prompt 192: toplam süre sınırı (ms). Verilirse süre dolunca döngü kesilir (`ok:false`, `wallClockExceeded:true`) ve Bash
   *  komutlarının zaman aşımı kalan süreye kısılır. Verilmezse davranış aynı (sınır yok). */
  wallClockMs?: number;
  /** Bitirme notu: son turdan önce ya da sürenin yarısı dolunca bir kez eklenir; model elindekiyle cevabını yazar. */
  closingNote?: string;
  /** true → token sınırında kesilen son cevap hata sayılır (yarım metin tam cevap sanılmasın). */
  failWhenCut?: boolean;
  /** Write/Edit verildiyse yazılabilecek dosyaların kalıpları; verilmezse yazma araçları reddedilir. */
  writable?: readonly string[];
}

/** Döngü sonucu. `wallClockExceeded` yalnız toplam süre sınırında kesilince konur. */
export interface SdkReadLoopResult {
  ok: boolean;
  text: string;
  error?: string;
  wallClockExceeded?: true;
}

const DEADLINE = Symbol("deadline");
const WRITE_TOOLS = ["Write", "Edit"];

/** Söz sınırdan önce biterse sonucunu, bitmezse DEADLINE döner; sınır yoksa sözü olduğu gibi bekler. Sınırda yarıda kalan API
 *  isteği iptal edilmez (runTurn iptal sinyali almaz): kendi zaman aşımına dek sürer, yalnız sonucu atılır. */
async function beforeDeadline<T>(p: Promise<T>, deadlineAt: number | undefined): Promise<T | typeof DEADLINE> {
  if (deadlineAt === undefined) return p;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<typeof DEADLINE>((res) => {
    timer = setTimeout(() => res(DEADLINE), Math.max(0, deadlineAt - Date.now()));
  });
  try {
    return await Promise.race([p, expired]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Araç döngüsü: model araç isterse çalıştır, sonucu geri ver; model durunca son metni dön.
 * Fail-closed: hata/tavan aşımı → `ok:false` (çağıran görünür şekilde ele alır, sessiz "başarılı" yok).
 */
export async function runReadOnlySdkLoop(
  config: MyGortConfig,
  apiKey: string,
  opts: SdkReadLoopOpts,
): Promise<SdkReadLoopResult> {
  const { tools, unknown } = selectTools(opts.toolNames);
  if (unknown.length > 0) {
    // Sessiz düşme yok: istenen araç katalogda yoksa görünür log (yanlış araç adı = sessizce yeteneksiz ajan).
    log.warn(opts.tag, "SDK döngüsünde bilinmeyen araç adı yok sayıldı", { unknown });
  }
  // Prompt 192: süre sınırı verildiyse her tur ve her araçtan önce bakılır, API turu sınırla yarışır, Bash kalan süreye kısılır.
  const deadlineAt = opts.wallClockMs !== undefined && opts.wallClockMs > 0 ? Date.now() + opts.wallClockMs : undefined;
  const ctx: ToolContext = {
    project_root: opts.projectRoot,
    ...(deadlineAt !== undefined ? { deadline_at: deadlineAt } : {}),
    ...(opts.writable ? { extra_denied_patterns: ["**"], extra_allowed_patterns: [...opts.writable] } : {}),
  };
  const messages: ApiMessage[] = [{ role: "user", content: opts.userMessage }];
  let lastText = "";
  let noted = false;
  const startedAt = Date.now();
  const mayRun = (name: string): boolean => toolGranted(name, opts.toolNames) && (opts.writable !== undefined || !WRITE_TOOLS.includes(name));
  const expired = (): boolean => deadlineAt !== undefined && Date.now() >= deadlineAt;
  const cut = (): SdkReadLoopResult => {
    log.warn(opts.tag, "SDK araç döngüsü toplam süre sınırında kesildi", { wallClockMs: opts.wallClockMs });
    return { ok: false, text: lastText, error: `SDK wall-clock cap ${opts.wallClockMs}ms aşıldı`, wallClockExceeded: true };
  };
  for (let turn = 0; turn < opts.maxTurns; turn++) {
    await waitIfPaused(); // Duraklat: yeni tur sınırı
    if (expired()) return cut();
    let r: Awaited<ReturnType<typeof runTurn>> | typeof DEADLINE;
    try {
      r = await beforeDeadline(runTurn(
        config,
        apiKey,
        {
          messages,
          system: opts.systemPrompt,
          model: opts.modelId,
          tools: tools as unknown as Parameters<typeof runTurn>[2]["tools"],
          max_tokens: opts.maxTokens ?? 8192,
          // CLI tarafında --effort iletilir; API tarafında efor yalnız adaptive-thinking destekleyen
          // modelde output_config'e yansır (desteklemeyen modelde efektif no-op — dürüst not).
          effortOverride: opts.effort,
        },
        () => {},
      ), deadlineAt);
    } catch (e) {
      return { ok: false, text: lastText, error: String(e) };
    }
    if (r === DEADLINE) return cut();
    messages.push({ role: "assistant", content: r.assistantContent });
    const turnText = extractSdkText(r.assistantContent);
    if (turnText) {
      lastText = turnText;
      opts.onText?.(turnText);
    }
    if (r.toolUses.length === 0) {
      if (r.stop_reason === "max_tokens") {
        log.warn(opts.tag, "SDK turu max_tokens'da kesildi — çıktı truncate olabilir (kısmi metin)", { turn });
        if (opts.failWhenCut) return { ok: false, text: lastText, error: `${opts.modelId} cevabı token sınırında kesildi; cevap yarım kaldı` };
      }
      return { ok: true, text: lastText }; // model durdu → çıktı hazır
    }
    const toolResults: Anthropic.MessageParam["content"] = [];
    for (const tu of r.toolUses) {
      if (expired()) return cut();
      opts.observer?.({ name: tu.name, input: tu.input as Record<string, unknown> });
      const result = mayRun(tu.name)
        ? await executeTool(tu.name, tu.input as Record<string, unknown>, ctx).catch((e) => ({
            content: `tool error: ${String(e)}`,
            is_error: true,
          }))
        : { content: `tool '${tu.name}' is not available in this job. Available: ${opts.toolNames.join(", ")}.`, is_error: true };
      toolResults.push({
        type: "tool_result",
        tool_use_id: tu.id,
        content: String(result.content).slice(0, opts.toolResultCap),
        is_error: result.is_error,
      });
    }
    const late = turn >= opts.maxTurns - 2 || (opts.wallClockMs !== undefined && Date.now() - startedAt >= opts.wallClockMs / 2);
    if (opts.closingNote && !noted && late) {
      noted = true;
      toolResults.push({ type: "text", text: opts.closingNote });
    }
    messages.push({ role: "user", content: toolResults });
  }
  log.warn(opts.tag, "SDK araç-döngüsü tavanı aştı", { turns: opts.maxTurns });
  return {
    ok: Boolean(lastText.trim()),
    text: lastText,
    error: lastText.trim() ? undefined : "SDK araç döngüsü tavanı aştı (çıktı yok)",
  };
}

/** Yerel modelin araçlı işinde tur ve toplam süre tavanı (`localLimits` verilmezse). Çağıranların sınırları bulut hızına göredir. */
const LOCAL_LOOP_TURNS = 12;
const LOCAL_LOOP_MS = 900_000;

/** SAF: yerel modele bu çağrıda verilecek okuma araçları. Bash verilmez: yerel yolda kum havuzu yok, komut projeye yazabilirdi. */
export function localReadToolsOf(opts: Pick<CliRunOpts, "allowedTools">): string[] {
  return (opts.allowedTools ?? []).filter((t) => ["Read", "Grep", "Glob"].includes(t));
}

/** `runClaudeCli`'ın yerel model yolu: okuma aracı isteyen iş dosyaları gerçekten okur. */
export async function runLocalToolLoop(opts: CliRunOpts, toolNames: readonly string[]): Promise<CliRunResult> {
  const toolUses: CliRunResult["toolUses"] = [];
  let turns = 0;
  const noBash = opts.allowedTools?.includes("Bash")
    ? "\n\nThere is no Bash tool in this job. Where the instructions ask you to run a command, read the files instead, and do not claim that you ran anything."
    : "";
  const config = await loadConfig();
  // Model iş boyunca elde tutulur: sıra bekleme ve açılış süre sınırından yenmez, turların arasına başka model girmez.
  const res = await localModels.withModel(opts.modelId, config.local_models, () => runReadOnlySdkLoop(config, "", {
    systemPrompt: opts.systemPrompt,
    userMessage: opts.userMessage + noBash,
    projectRoot: opts.cwd,
    modelId: opts.modelId,
    effort: opts.effort,
    toolNames,
    maxTurns: opts.localLimits?.turns ?? LOCAL_LOOP_TURNS,
    wallClockMs: opts.localLimits?.wallClockMs ?? Math.max(opts.wallClockMs ?? 0, LOCAL_LOOP_MS),
    toolResultCap: 12_000,
    maxTokens: 16_384,
    closingNote: "BUDGET: stop reading now. Write your final answer in the required format with what you have already seen.",
    failWhenCut: true,
    tag: "local-tools",
    onText: (t) => {
      turns++;
      opts.onText?.(t);
    },
    observer: (tu) => {
      toolUses.push(tu);
      opts.observer?.(tu);
    },
  })).catch((e: unknown) => ({ ok: false, text: "", error: e instanceof Error ? e.message : String(e) }));
  return { ...res, toolUses, turns };
}
