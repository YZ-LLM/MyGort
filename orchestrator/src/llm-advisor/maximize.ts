// llm-advisor/maximize — LLM önerisi aramadan önce bilgisayarın yerel model ayarlarını en yükseğe çeker (Ümit 2026-12-20:
// "llm önerisini başlattığımda bilgisayardaki tüm ayarların maksimumunu set etsin. ondan sonra arasın"; seçtiği: bağlam
// uzunluğu, 8 bit bağlam belleği, macOS GPU bellek sınırı).
//
// 1. macOS GPU bellek sınırı (`iogpu.wired_limit_mb`): sistemin şifre penceresiyle yükseltilir. Yeniden başlatınca sıfırlanmasın
//    diye aynı izinle bir LaunchDaemon kurulur; yoksa önerilen modeller yeniden başlatmadan sonra sığmazdı. Kullanıcı pencereyi
//    kapatırsa görünür uyarı, var olan sınırla sürer. Linux'ta karşılığı yok (ekran kartı belleği sabit).
// 2. Bağlam belleği: Ollama'yı MyGort başlattıysa 8 bit (`q8_0`; Rust `ollama_serve.rs`), hesap eleman başına 1 bayt. Dışarıda
//    açılmış Ollama'nın türü bilinmez: 16 bit sayılır ve görünür yazılır.
// 3. Bağlam uzunluğu: başvuru modelin (8B, 32 katman, 8 KV başı, 128 boy) bağlam belleği model payının dörtte birini geçmeyen en
//    yüksek seçenek. Ayara yazılır; Ollama yeni bağlamla yeniden başlatılır ve başladığı durum dosyasından doğrulanır.

import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { persistLocalModelsConfig } from "../config.js";
import { contextTokensOf, getActiveLocalModelsConfig, LOCAL_VALID_N_CTX } from "../local-models.js";
import type { ContextSpec } from "./memory.js";
import { loadBandBytes, type SystemResources } from "./resources.js";

const execFileAsync = promisify(execFile);
const MB = 1048576;

/** Başvuru model: 16 bitte token başına bağlam belleği (32 katman × 8 KV başı × (128 + 128) × 2 bayt). */
export const REFERENCE_KV_BYTES_PER_TOKEN_16BIT = 32 * 8 * 256 * 2;
/** Bağlam belleği model payının en çok bu kadarı olur; kalanı model ağırlıklarına kalır. */
export const CONTEXT_SHARE_OF_BAND = 0.25;
export const LAUNCH_DAEMON_LABEL = "com.mygort.gpu-wired-limit";

/** SAF: macOS'a bırakılacak bellek: en az 3 GB ya da belleğin %10'u; kalanı GPU sınırı (MB). */
export function targetWiredLimitMb(totalBytes: number): number {
  const totalMb = Math.floor(totalBytes / MB);
  return totalMb - Math.max(3072, Math.ceil(totalMb * 0.1));
}

/** SAF: başvuru modelin bağlam belleğinin model payının dörtte birine sığdığı en yüksek bağlam seçeneği. */
export function maxContextTokens(bandMaxBytes: number, kvBytes: number): number {
  const options = LOCAL_VALID_N_CTX.filter((o): o is Exclude<typeof o, "auto"> => o !== "auto").sort((a, b) => b - a);
  const perToken = (REFERENCE_KV_BYTES_PER_TOKEN_16BIT / 2) * kvBytes;
  return options.find((o) => o * perToken <= bandMaxBytes * CONTEXT_SHARE_OF_BAND) ?? options[options.length - 1]!;
}

/** SAF: sınırı açılışta yeniden yazan LaunchDaemon. */
export function launchDaemonPlist(limitMb: number): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LAUNCH_DAEMON_LABEL}</string>
  <key>ProgramArguments</key>
  <array><string>/usr/sbin/sysctl</string><string>iogpu.wired_limit_mb=${limitMb}</string></array>
  <key>RunAtLoad</key><true/>
</dict>
</plist>
`;
}

export type Runner = (cmd: string, args: string[]) => Promise<string>;
const defaultRunner: Runner = async (cmd, args) => (await execFileAsync(cmd, args, { timeout: 300_000 })).stdout;

/** I/O: macOS GPU sınırını yükseltir. Sonuç bir ilerleme satırı; hata fırlatmaz (pencere kapatıldıysa görünür uyarı). */
export async function raiseGpuLimit(r: SystemResources, run: Runner = defaultRunner): Promise<string> {
  if (r.os !== "darwin") return "GPU bellek sınırı yalnız macOS'ta ayarlanır; bu makinede ekran kartı belleği sabit";
  const target = targetWiredLimitMb(r.totalMemoryBytes);
  const current = Number((await run("sysctl", ["-n", "iogpu.wired_limit_mb"]).catch(() => "0")).trim()) || 0;
  if (current >= target) return `GPU bellek sınırı zaten ${current} MB`;
  const tmp = join(await fs.mkdtemp(join(tmpdir(), "mygort-gpu-")), `${LAUNCH_DAEMON_LABEL}.plist`);
  await fs.writeFile(tmp, launchDaemonPlist(target));
  const dest = `/Library/LaunchDaemons/${LAUNCH_DAEMON_LABEL}.plist`;
  const sh = `/bin/cp '${tmp}' '${dest}' && /usr/sbin/chown root:wheel '${dest}' && /bin/chmod 644 '${dest}' && /usr/sbin/sysctl iogpu.wired_limit_mb=${target}`;
  const prompt = `MyGort yerel modeller için GPU bellek sınırını ${target} MB yapacak.`;
  try {
    await run("osascript", ["-e", `do shell script "${sh}" with prompt "${prompt}" with administrator privileges`]);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return /-128|User canceled|iptal/i.test(msg)
      ? `⚠️ GPU bellek sınırı yükseltilmedi (şifre penceresi kapatıldı); var olan sınırla sürüyor`
      : `⚠️ GPU bellek sınırı yükseltilemedi (${msg.split("\n")[0]}); var olan sınırla sürüyor`;
  } finally {
    await fs.rm(tmp, { force: true });
  }
  return `GPU bellek sınırı ${current > 0 ? `${current} MB'tan ` : ""}${target} MB'a çıkarıldı (açılışta da uygulanır)`;
}

export interface OllamaServeState {
  owned: boolean;
  context?: number;
  kv_cache_type?: string;
}

/** I/O: Rust'ın yazdığı Ollama durum dosyası (Rust ile aynı yer: ~/.mygort); yoksa ya da bozuksa null. */
export async function readOllamaServeState(dir: string = join(homedir(), ".mygort")): Promise<OllamaServeState | null> {
  try {
    const v = JSON.parse(await fs.readFile(join(dir, "ollama-serve.json"), "utf-8")) as OllamaServeState;
    return typeof v?.owned === "boolean" ? v : null;
  } catch {
    return null;
  }
}

/** SAF: bağlam belleği eleman başına bayt: yalnız MyGort'un 8 bitle başlattığı Ollama'da 1. */
export function kvBytesOf(state: OllamaServeState | null): number {
  return state?.owned === true && state.kv_cache_type === "q8_0" ? 1 : 2;
}

export interface MaximizeDeps {
  readResources: () => Promise<SystemResources>;
  raiseGpuLimit: (r: SystemResources) => Promise<string>;
  readState: () => Promise<OllamaServeState | null>;
  currentContext: () => number;
  saveContext: (tokens: number) => Promise<void>;
  requestRestart: () => void;
  sleep: (ms: number) => Promise<void>;
  progress: (message: string) => void;
}

/** I/O: en yüksek ayarlar. Yeni kaynaklar ve bağlam döner; Ollama yeni bağlamla başlamazsa görünür hata. */
export async function maximizeMachine(r0: SystemResources, d: MaximizeDeps): Promise<{ resources: SystemResources; context: ContextSpec }> {
  d.progress(await d.raiseGpuLimit(r0));
  const r = r0.os === "darwin" ? await d.readResources() : r0;
  const state = await d.readState();
  if (state?.owned !== true) {
    const ctx = d.currentContext();
    d.progress(`⚠️ Ollama MyGort dışında açılmış; 8 bit bağlam belleği ve bağlam uzunluğu uygulanamıyor, ${ctx} token bağlamla 16 bit hesaplanıyor`);
    return { resources: r, context: { tokens: ctx, kvBytes: 2 } };
  }
  const kvBytes = kvBytesOf(state);
  const tokens = maxContextTokens(loadBandBytes(r).max, kvBytes);
  await d.saveContext(tokens);
  if (state.context !== tokens) {
    d.progress(`Bağlam ${tokens} token yapıldı; Ollama yeni bağlamla yeniden başlatılıyor`);
    d.requestRestart();
    for (let i = 0; ; i++) {
      await d.sleep(1000);
      const s = await d.readState();
      if (s?.owned === true && s.context === tokens) break;
      if (i >= 60) throw new Error(`Ollama ${tokens} token bağlamla yeniden başlamadı (60 sn); ~/.mygort/ollama-serve.log'a bak`);
    }
  }
  d.progress(`Bağlam ${tokens} token, bağlam belleği ${kvBytes === 1 ? "8" : "16"} bit`);
  return { resources: r, context: { tokens, kvBytes } };
}

/** I/O: gerçek bağımlılıklar. */
export function defaultMaximizeDeps(
  readResources: () => Promise<SystemResources>,
  requestRestart: () => void,
  progress: (message: string) => void,
): MaximizeDeps {
  return {
    readResources,
    raiseGpuLimit: (r) => raiseGpuLimit(r),
    readState: () => readOllamaServeState(),
    currentContext: () => contextTokensOf(getActiveLocalModelsConfig()),
    saveContext: async (tokens) => {
      await persistLocalModelsConfig({ n_ctx: tokens as Exclude<(typeof LOCAL_VALID_N_CTX)[number], "auto"> });
    },
    requestRestart,
    sleep: (ms) => new Promise((res) => setTimeout(res, ms)),
    progress,
  };
}
