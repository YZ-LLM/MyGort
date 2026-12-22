// llm-advisor/maximize — LLM önerisi aramadan önce bilgisayarın yerel model ayarlarını en yükseğe çeker (Ümit 2026-12-20:
// "llm önerisini başlattığımda bilgisayardaki tüm ayarların maksimumunu set etsin. ondan sonra arasın"; seçtiği: bağlam
// uzunluğu, 8 bit bağlam belleği, macOS GPU bellek sınırı).
//
// 1. macOS GPU bellek sınırı (`iogpu.wired_limit_mb`): sistemin şifre penceresiyle yükseltilir. Yeniden başlatınca sıfırlanmasın
//    diye aynı izinle bir LaunchDaemon kurulur; yoksa önerilen modeller yeniden başlatmadan sonra sığmazdı. Kullanıcı pencereyi
//    kapatırsa görünür uyarı, var olan sınırla sürer. Linux'ta karşılığı yok (ekran kartı belleği sabit).
// 2. Bağlam belleği: Ollama'yı MyGort başlattıysa 8 bit (`q8_0`; Rust `ollama_serve.rs`), hesap eleman başına 1 bayt. Dışarıda
//    açılmış Ollama'nın türü bilinmez: 16 bit sayılır ve görünür yazılır.
// 3. Bağlam uzunluğu (Ümit 2026-12-20: "Evet, hesapla"): arama 16384 tokenle yapılır (her aday en az buna sığar). Seçimden
//    sonra seçilen modellerin hepsine sığan en uzun seçenek hesaplanır (dosya + bu bağlamın belleği + çalışma payı ≤ model payı,
//    ve modelin desteklediği bağlam). Ollama'da bağlam tek ayar olduğu için en dar model belirler. Ayara yazılır; Ollama yeni
//    bağlamla yeniden başlatılır ve başladığı durum dosyasından doğrulanır.

import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { persistLocalModelsConfig } from "../config.js";
import { contextTokensOf, getActiveLocalModelsConfig, LOCAL_DEFAULT_N_CTX, LOCAL_VALID_N_CTX } from "../local-models.js";
import { thisComputerRefusal } from "../ollama.js";
import type { Candidate } from "./candidates.js";
import { extraLoadBytes, type ContextSpec } from "./memory.js";
import type { RemoteOllamaKv } from "./remote-resources.js";
import type { SystemResources } from "./resources.js";

const execFileAsync = promisify(execFile);
const MB = 1048576;

export const LAUNCH_DAEMON_LABEL = "com.mygort.gpu-wired-limit";

/** SAF: macOS'a bırakılacak bellek: en az 3 GB ya da belleğin %10'u; kalanı GPU sınırı (MB). */
export function targetWiredLimitMb(totalBytes: number): number {
  const totalMb = Math.floor(totalBytes / MB);
  return totalMb - Math.max(3072, Math.ceil(totalMb * 0.1));
}

type ContextOption = Exclude<(typeof LOCAL_VALID_N_CTX)[number], "auto">;
const CONTEXT_OPTIONS_DESC: readonly ContextOption[] = LOCAL_VALID_N_CTX.filter((o): o is ContextOption => o !== "auto").sort((a, b) => b - a);

/** SAF: modelin sığdığı en uzun bağlam seçeneği; yapısı bilinmiyorsa `floor` (aramadaki bağlam, aday ona sığdı). */
export function fitContextTokens(c: Candidate, bandMaxBytes: number, kvBytes: number, floor: number): number {
  if (!c.shape) return floor;
  const shape = c.shape;
  const fit = CONTEXT_OPTIONS_DESC.find(
    (o) =>
      (shape.contextLength === null || shape.contextLength >= o) &&
      c.fileBytes + extraLoadBytes(shape, { tokens: o, kvBytes }) <= bandMaxBytes,
  );
  return Math.max(fit ?? floor, floor);
}

/** SAF: seçilen modellerin hepsine sığan en uzun bağlam (Ollama'da tek ayar: en dar model belirler). */
export function contextForModels(models: readonly Candidate[], bandMaxBytes: number, kvBytes: number, floor: number): number {
  if (models.length === 0) return floor;
  return models.reduce<number>((min, c) => Math.min(min, fitContextTokens(c, bandMaxBytes, kvBytes, floor)), CONTEXT_OPTIONS_DESC[0]!);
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
const defaultRunner: Runner = async (cmd, args) => {
  // Test koşusu yönetici penceresi açamaz (testler kendi sahte koşucusunu verir).
  if (process.env.VITEST && cmd === "osascript") throw new Error("test koşusunda yönetici penceresi açılmaz");
  return (await execFileAsync(cmd, args, { timeout: 300_000 })).stdout;
};

/** I/O: macOS GPU sınırını yükseltir. Sonuç bir ilerleme satırı; hata fırlatmaz (pencere kapatıldıysa görünür uyarı). */
export async function raiseGpuLimit(r: SystemResources, run: Runner = defaultRunner): Promise<string> {
  const refusal = thisComputerRefusal();
  if (refusal) return `GPU bellek sınırı değiştirilmedi: ${refusal}`;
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
  /**
   * Ollama başka bilgisayarda (ollama_url yerel değil): bu Mac'in GPU bellek sınırı yükseltilmez ve yerel
   * ~/.mygort/ollama-serve.json'a bakılmaz; bağlam ayardaki uzunluk, 16 bit sayılır (Ümit 2026-12-20).
   */
  remoteOllama?: boolean;
  /**
   * Uzak Ollama'nın SSH ile okunan bağlam belleği ayarı (remote-resources remoteOllamaKvOf). Yoksa uzak Ollama 16 bit sayılır.
   */
  remoteKv?: RemoteOllamaKv;
}

export interface MaximizeResult {
  resources: SystemResources;
  /** Aramadaki bağlam. */
  context: ContextSpec;
  /** Seçimden sonra bağlamı yazar ve Ollama'yı onunla yeniden başlatır; Ollama MyGort dışında açıldıysa yok. */
  applyContext?: (tokens: number) => Promise<void>;
}

/** I/O: en yüksek ayarlar (GPU sınırı, bağlam belleği türü); bağlam uzunluğu seçimden sonra `applyContext` ile. */
export async function maximizeMachine(r0: SystemResources, d: MaximizeDeps): Promise<MaximizeResult> {
  if (d.remoteOllama) {
    const ctx = d.currentContext();
    const kv = d.remoteKv;
    const bits = kv?.kvBits ?? 16;
    const how = kv && bits !== 16 ? `${bits} bit (${kv.kvCacheType}, Flash Attention)` : "16 bit";
    d.progress(`Ollama başka bilgisayarda; bu Mac'in GPU bellek sınırı ve yerel Ollama durum dosyası kullanılmadı, ${ctx} token bağlamla ${how} hesaplanıyor`);
    return { resources: r0, context: { tokens: ctx, kvBytes: bits / 8 } };
  }
  d.progress(await d.raiseGpuLimit(r0));
  const r = r0.os === "darwin" ? await d.readResources() : r0;
  const state = await d.readState();
  if (state?.owned !== true) {
    const ctx = d.currentContext();
    d.progress(`⚠️ Ollama MyGort dışında açılmış; 8 bit bağlam belleği ve bağlam uzunluğu uygulanamıyor, ${ctx} token bağlamla 16 bit hesaplanıyor`);
    return { resources: r, context: { tokens: ctx, kvBytes: 2 } };
  }
  const kvBytes = kvBytesOf(state);
  const applyContext = async (tokens: number): Promise<void> => {
    await d.saveContext(tokens);
    const now = await d.readState();
    if (now?.context === tokens) {
      d.progress(`Bağlam ${tokens} token, bağlam belleği ${kvBytes === 1 ? "8" : "16"} bit`);
      return;
    }
    d.progress(`Bağlam ${tokens} token yapıldı (seçilen modellerin hepsine sığan en uzun); Ollama yeni bağlamla yeniden başlatılıyor`);
    d.requestRestart();
    for (let i = 0; ; i++) {
      await d.sleep(1000);
      const s = await d.readState();
      if (s?.owned === true && s.context === tokens) break;
      if (i >= 60) throw new Error(`Ollama ${tokens} token bağlamla yeniden başlamadı (60 sn); ~/.mygort/ollama-serve.log'a bak`);
    }
    d.progress(`Bağlam ${tokens} token, bağlam belleği ${kvBytes === 1 ? "8" : "16"} bit`);
  };
  return { resources: r, context: { tokens: LOCAL_DEFAULT_N_CTX, kvBytes }, applyContext };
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
      await persistLocalModelsConfig({ n_ctx: tokens as ContextOption });
    },
    requestRestart,
    sleep: (ms) => new Promise((res) => setTimeout(res, ms)),
    progress,
  };
}
