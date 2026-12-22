// splash — Mac'te Ollama'nın yanında ikinci yerel çalıştırıcı: Inco AI Splash (https://github.com/incoai/splash, Apache-2.0).
// Ümit 2026-12-20: "Splash'ı MyGort'a ekle ve videodaki en iyi ayarları yapsın". Splash, Qwen4-35B-A3B gibi büyük MoE
// modelleri uzmanlarını SSD'den akıtarak 16 GB Mac'te çalıştırır (Ollama bunu belleğe sığdıramıyor) ve DFlash2 taslak
// modeliyle hızlandırır. Anthropic Messages ucu olduğu için MyGort'un yerel istemcisi araya çevirici koymadan bağlanır.
//
// Kural (tek yuva): Splash bir süreçte tek model sunar. Yükleme = `splash serve` sürecini başlatmak, boşaltma = süreci
// durdurmak (SIGTERM). Ollama ile Splash aynı anda bellekte model tutmaz: tek yuva yöneticisi (local-models) geçişte
// öbürünü boşaltır.
//
// Model listesi kurulu Splash'ın kendi önerdiği listeden okunur (`install/suggested-models.tsv`): MyGort'ta bayatlayacak
// ikinci bir kopya yoktur. Tek ek, videodaki ayar (Qwen4 UD-IQ4_XS, 16 GB Mac'te ~40-50 token/sn) olarak açıkça işaretlidir.

import { spawn, execFile, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { log } from "./logger.js";
import { noteActivity } from "./ipc.js";
import { thisComputerRefusal } from "./ollama.js";

const execFileP = promisify(execFile);

export const SPLASH_MODEL_PREFIX = "splash:";
/** MyGort'un başlattığı Splash sunucusunun portu (Splash'ın varsayılanı 8000 başka araçlarla çakışabilir). */
export const SPLASH_PORT = 8473;
/** İlk başlatma modeli ve taslağını indirir (Qwen4 IQ4_XS ~30 GB): hazır olana kadar en çok bu kadar beklenir. */
export const SPLASH_READY_TIMEOUT_MS = 3 * 60 * 60 * 1000;

/** Ümit 2026-12-21: kalite için 4 bitin altındaki kuantlar yasak ("2 bitlik modeller yasaklanmalı"; "4 bitin altına inmeyelim"). */
export const MIN_QUANT_BITS = 4;

/**
 * SAF: model kimliğinin ya da dosya adının etiketinden kuant bit sayısı (`UD-Q2_K_XL` → 2, `IQ4_XS` → 4, `Q8_0` → 8,
 * `TQ1_0` → 1); etikette kuant yoksa (ör. `qwen3:8b`, `MXFP4`, `BF16`) null. Ollama, Splash ve Hugging Face adları aynı yazımı kullanır.
 */
export function quantBitsOf(modelId: string | undefined | null): number | null {
  if (typeof modelId !== "string") return null;
  const m = /(?:^|[:/._-])(?:UD-)?(?:IQ|TQ|Q)(\d)(?:_|$)/i.exec(modelId.split("/").pop() ?? modelId);
  return m ? Number(m[1]) : null;
}

/** SAF: kuantı 4 bitin altında mı (bilinmeyen kuant yasak sayılmaz). */
export function isBelowMinQuantBits(modelId: string | undefined | null): boolean {
  const bits = quantBitsOf(modelId);
  return bits !== null && bits < MIN_QUANT_BITS;
}

export function isSplashModel(modelId: string | undefined | null): boolean {
  return typeof modelId === "string" && modelId.startsWith(SPLASH_MODEL_PREFIX) && modelId.length > SPLASH_MODEL_PREFIX.length;
}

/** `splash:<sahip/depo:etiket>` → Splash'ın `--model` aldığı ad. */
export function splashModelName(modelId: string): string {
  return modelId.slice(SPLASH_MODEL_PREFIX.length);
}

export function splashUrl(): string {
  return `http://127.0.0.1:${SPLASH_PORT}`;
}

/** Videodaki ayar: listede yok (Splash 16 GB için UD-Q2_K_XL öneriyor), Ümit'in isteğiyle ayrıca sunulur. */
export const SPLASH_VIDEO_MODEL = "unsloth/Qwen4-35B-A3B-GGUF:UD-IQ4_XS";

export interface SplashModelOption {
  /** `splash:` önekli MyGort kimliği. */
  id: string;
  /** Splash'ın `--model` aldığı ad. */
  model: string;
  label: string;
  /** Tavsiye edilen en küçük Mac belleği (GB); bilinmiyorsa null. */
  minMemoryGb: number | null;
  /** İndirme (model + taslak), GB; bilinmiyorsa null. */
  downloadGb: number | null;
  about: string;
}

/** SAF: `suggested-models.tsv` satırları (MODEL, AD, BELLEK, BOYUT, AÇIKLAMA); yorum ve bozuk satır atlanır. */
export function parseSuggestedModels(tsv: string): SplashModelOption[] {
  const out: SplashModelOption[] = [];
  for (const line of tsv.split("\n")) {
    if (!line.trim() || line.startsWith("#")) continue;
    const [model, name, mem, size, about] = line.split("\t");
    if (!model || !name) continue;
    if (isBelowMinQuantBits(model)) continue; // 4 bitin altı seçenek olarak hiç sunulmaz
    const num = (s: string | undefined) => (s && /^\d+(\.\d+)?$/.test(s.trim()) ? Number(s) : null);
    out.push({ id: SPLASH_MODEL_PREFIX + model, model, label: name, minMemoryGb: num(mem), downloadGb: num(size), about: (about ?? "").trim() });
  }
  return out;
}

/** SAF: bu Mac'in belleğine uyan seçenekler (Splash'ın kendi tavsiyesi) ve videodaki ayar en üstte. */
export function splashOptionsFor(suggested: SplashModelOption[], memoryGb: number): SplashModelOption[] {
  const fit = suggested.filter((m) => m.minMemoryGb === null || m.minMemoryGb <= memoryGb);
  const video: SplashModelOption = {
    id: SPLASH_MODEL_PREFIX + SPLASH_VIDEO_MODEL,
    model: SPLASH_VIDEO_MODEL,
    label: "Qwen4-35B-A3B",
    minMemoryGb: 16,
    downloadGb: null,
    about: "Videodaki ayar: IQ4_XS, 16 GB Mac'te ~40-50 token/sn",
  };
  return [video, ...fit.filter((m) => m.model !== SPLASH_VIDEO_MODEL)];
}

/** Qwen4 ailesi: NVFP4 bağlam belleği ve PLE tablosu ayarı yalnız onda var. */
function isQwen4(model: string): boolean {
  return /qwen4-35b-a3b/i.test(model);
}

/**
 * SAF: `splash serve` argümanları, videodaki en iyi ayarlarla (Bart Explains Local AI, 16 GB Mac mini):
 *   - düşünme kapalı (`--reasoning-effort none`): bekleme 100 sn'den 36 sn'ye, cevap bütçesi düşünmeye gitmez;
 *   - durum belleği BF16 (`--state-format bf16`, FP32'nin yarısı);
 *   - SSD önbelleği kapalı (`--max-cache-disk 0`): diske yazma ~%98 azalır, bellek içi önbellek sürer;
 *   - Qwen4: bağlam belleği NVFP4 (`--kv-format nvfp4`) ve PLE tablosu 64 MB (`--ple-memory 64M`);
 *   - uzman belleği otomatik (bayrak yok): videoda çok turlu sohbette sabit değerden hızlıydı;
 *   - DFlash2 taslağı Splash'ın varsayılanı (bayrak yok).
 * Bağlam MyGort'un yerel bağlam ayarından gelir; "auto" ise Splash belleğe göre kendisi seçer.
 */
export function splashServeArgs(model: string, contextTokens: number | null, port = SPLASH_PORT, maxMemoryMb: number | null = null): string[] {
  return [
    "serve",
    "--model", model,
    "--port", String(port),
    "--reasoning-effort", "none",
    "--state-format", "bf16",
    "--max-cache-disk", "0",
    ...(isQwen4(model) ? ["--kv-format", "nvfp4", "--ple-memory", "64M"] : []),
    ...(contextTokens ? ["--max-context", String(contextTokens)] : []),
    ...(maxMemoryMb ? ["--max-memory", `${maxMemoryMb}M`] : []),
  ];
}

/**
 * SAF: Splash'ın RAM bütçesi, başlatma anındaki gerçek boş belleğe göre (Ümit 2026-12-21: "sığdığı kadar rame koysun.
 * gerisini diske koysun"). Splash'ın kendi bütçesi Mac belleğinin ~%75'i ve o kadar boş yer varsayar; canlıda öteki
 * uygulamalar yüzünden boş bellek azdı ve "not enough free memory to start" ile çıktı. Boş bellek o bütçeden azsa
 * `--max-memory` boş belleğin 1 GB eksiğidir: Splash RAM'e sığanı koyar, uzmanların ve tablonun kalanını SSD'den okur.
 * Boş bellek yetiyorsa bayrak yok (Splash kendi planlar). MB döner ya da null.
 */
export function splashMaxMemoryMb(availableBytes: number | null, totalBytes: number): number | null {
  if (availableBytes === null) return null;
  const MB = 1024 * 1024;
  const own = totalBytes * 0.75;
  const budget = availableBytes - 1024 * MB;
  if (budget >= own) return null;
  return Math.max(0, Math.floor(budget / MB));
}

/** SAF: `vm_stat` çıktısından geri alınabilir bellek (boş + etkin olmayan + spekülatif + boşaltılabilir sayfalar). */
export function availableFromVmStat(out: string): number | null {
  const page = Number(/page size of (\d+) bytes/.exec(out)?.[1]);
  const pages = (name: string) => Number(new RegExp(`Pages ${name}:\\s+(\\d+)`).exec(out)?.[1] ?? NaN);
  const sum = pages("free") + pages("inactive") + pages("speculative") + pages("purgeable");
  return Number.isFinite(page) && Number.isFinite(sum) ? sum * page : null;
}

/** I/O: bu Mac'in şu anki geri alınabilir belleği; okunamazsa null (Splash kendi bütçesini kullanır, hata görünür kalır). */
async function availableMemoryBytes(): Promise<number | null> {
  try {
    const { stdout } = await execFileP("vm_stat", [], { timeout: 5000 });
    return availableFromVmStat(stdout);
  } catch (e) {
    log.warn("splash", "vm_stat okunamadı; Splash kendi bellek bütçesiyle başlar", { error: String(e) });
    return null;
  }
}

export type SplashSupport = { ok: true } | { ok: false; reason: string };

/** SAF: Splash'ın şartı: Apple silicon M3 ya da yenisi, macOS 26.4 ya da üstü. */
export function splashSupportOf(p: { platform: string; arch: string; cpuBrand: string; macosVersion: string }): SplashSupport {
  if (p.platform !== "darwin" || p.arch !== "arm64") return { ok: false, reason: "Splash yalnız Apple silicon Mac'te çalışır" };
  const chip = /Apple M(\d+)/.exec(p.cpuBrand);
  if (!chip) return { ok: false, reason: `işlemci tanınmadı (${p.cpuBrand || "bilinmiyor"}); Splash M3 ya da yenisini ister` };
  if (Number(chip[1]) < 3) return { ok: false, reason: `Splash M3 ya da yenisini ister (bu Mac: ${p.cpuBrand})` };
  const [maj = 0, min = 0] = p.macosVersion.split(".").map((n) => Number(n) || 0);
  if (maj < 26 || (maj === 26 && min < 4)) return { ok: false, reason: `Splash macOS 26.4 ya da üstünü ister (bu Mac: ${p.macosVersion})` };
  return { ok: true };
}

/** I/O: bu Mac Splash'ı çalıştırabilir mi. */
export async function splashSupport(): Promise<SplashSupport> {
  const refusal = thisComputerRefusal();
  if (refusal) return { ok: false, reason: refusal };
  if (process.platform !== "darwin") return { ok: false, reason: "Splash yalnız Apple silicon Mac'te çalışır" };
  try {
    const [{ stdout: brand }, { stdout: ver }] = await Promise.all([
      execFileP("sysctl", ["-n", "machdep.cpu.brand_string"]),
      execFileP("sw_vers", ["-productVersion"]),
    ]);
    return splashSupportOf({ platform: process.platform, arch: process.arch, cpuBrand: brand.trim(), macosVersion: ver.trim() });
  } catch (e) {
    return { ok: false, reason: `Mac bilgisi okunamadı: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** I/O: kurulu `splash` komutu (PATH ya da Homebrew'un yeri); yoksa null. */
export function findSplashBinary(): string | null {
  const dirs = [...(process.env.PATH ?? "").split(":"), "/opt/homebrew/bin", "/usr/local/bin"];
  for (const d of dirs) {
    if (!d) continue;
    const p = path.join(d, "splash");
    try {
      fs.accessSync(p, fs.constants.X_OK);
      return p;
    } catch {
      // bu dizinde yok
    }
  }
  return null;
}

/** SAF: Homebrew'un yazdığı `splash` betiğinden kurulum dizini (`.../libexec`); bulunamazsa null. */
export function splashLibexecFromLauncher(script: string): string | null {
  const m = /"([^"]+)\/install\/launcher\.py"/.exec(script);
  return m ? m[1]! : null;
}

/** I/O: kurulu Splash'ın önerdiği modeller; okunamazsa görünür neden. */
export function readSuggestedModels(binary: string): { ok: true; models: SplashModelOption[] } | { ok: false; error: string } {
  try {
    const libexec = splashLibexecFromLauncher(fs.readFileSync(fs.realpathSync(binary), "utf8"));
    if (!libexec) return { ok: false, error: `Splash'ın kurulum dizini ${binary} içinde bulunamadı` };
    const tsv = fs.readFileSync(path.join(libexec, "install", "suggested-models.tsv"), "utf8");
    return { ok: true, models: parseSuggestedModels(tsv) };
  } catch (e) {
    return { ok: false, error: `Splash'ın model listesi okunamadı: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/**
 * I/O: LLM önerisine giren Splash modelleri. Bu Mac Splash'ı çalıştıramıyorsa boş liste (Splash'ın işi yok, uyarı da yok).
 * `install` verilirse ve Splash kurulu değilse önce kurulur (Ümit 2026-12-20: "LLM önerisine basınca … kursun"); kurulum ya da
 * liste okunamazsa neden `warning` ile döner, tarama Ollama seçenekleriyle sürer.
 */
export async function splashAdvisorModels(install?: (line: string) => void): Promise<{ models: SplashModelOption[]; warning?: string }> {
  if (!(await splashSupport()).ok) return { models: [] };
  let bin = findSplashBinary();
  if (!bin && install) {
    install("Splash bu Mac'te kurulu değil; Homebrew ile kuruluyor");
    const err = await installSplash(install);
    if (err) return { models: [], warning: `Splash kurulamadı: ${err}` };
    bin = findSplashBinary();
    if (!bin) return { models: [], warning: "Splash kuruldu ama splash komutu bulunamadı" };
  }
  if (!bin) return { models: [] };
  const list = readSuggestedModels(bin);
  if (!list.ok) return { models: [], warning: list.error };
  return { models: splashOptionsFor(list.models, Math.round(os.totalmem() / 1024 ** 3)) };
}

/** Arayüzün gördüğü Splash durumu (Ollama listesiyle aynı olayda gider). */
export interface SplashState {
  supported: boolean;
  /** Desteklenmiyorsa ya da liste okunamıyorsa neden. */
  reason?: string;
  installed: boolean;
  version?: string;
  models: Array<{ id: string; label: string; note: string }>;
  install?: { running: boolean; line?: string; error?: string };
}

let installState: SplashState["install"] | undefined;

/** I/O: Splash'ın güncel durumu (destek, kurulum, bu Mac'e uyan modeller). */
export async function splashState(): Promise<SplashState> {
  const support = await splashSupport();
  if (!support.ok) return { supported: false, reason: support.reason, installed: false, models: [] };
  const bin = findSplashBinary();
  if (!bin) return { supported: true, installed: false, models: [], ...(installState ? { install: installState } : {}) };
  let version: string | undefined;
  try {
    version = (await execFileP(bin, ["--version"], { timeout: 20_000 })).stdout.trim();
  } catch (e) {
    return { supported: true, installed: true, reason: `splash --version çalışmadı: ${e instanceof Error ? e.message : String(e)}`, models: [] };
  }
  const list = readSuggestedModels(bin);
  if (!list.ok) return { supported: true, installed: true, version, reason: list.error, models: [] };
  const memGb = Math.round(os.totalmem() / 1024 ** 3);
  const models = splashOptionsFor(list.models, memGb).map((m) => ({
    id: m.id,
    label: `${m.label} · ${m.model.split(":").pop()}`,
    note: [m.about, m.downloadGb ? `indirme ~${m.downloadGb} GB` : ""].filter(Boolean).join(" · "),
  }));
  return { supported: true, installed: true, version, models, ...(installState ? { install: installState } : {}) };
}

/** I/O: Splash'ı Homebrew ile kurar (`brew install incoai/tap/splash`). Kullanıcı butona basınca çağrılır. */
export async function installSplash(onLine: (line: string) => void): Promise<string | null> {
  const support = await splashSupport();
  if (!support.ok) return support.reason;
  const brew = ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"].find((p) => fs.existsSync(p));
  if (!brew) return "Homebrew kurulu değil (https://brew.sh); Splash Homebrew ile kurulur";
  installState = { running: true, line: "kuruluyor…" };
  return new Promise((resolve) => {
    const child = spawn(brew, ["install", "incoai/tap/splash"], { stdio: ["ignore", "pipe", "pipe"] });
    const tail: string[] = [];
    const take = (buf: Buffer) => {
      for (const l of buf.toString().split("\n").map((s) => s.trim()).filter(Boolean)) {
        tail.push(l);
        if (tail.length > 20) tail.shift();
        installState = { running: true, line: l };
        onLine(l);
      }
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    child.on("error", (e) => {
      installState = { running: false, error: e.message };
      resolve(e.message);
    });
    child.on("close", (code) => {
      const err = code === 0 ? null : `brew install çıkış kodu ${code}: ${tail.slice(-5).join(" | ")}`;
      installState = err ? { running: false, error: err } : undefined;
      resolve(err);
    });
  });
}

// ── Sunucu süreci (tek model) ─────────────────────────────────────────────────

let child: ChildProcess | null = null;
let childModel: string | null = null;

function logPath(): string {
  return path.join(os.homedir(), ".mygort", "splash-serve.log");
}

process.on("exit", () => {
  // MyGort kapanırken başlattığı Splash'ı da kapatır; yoksa model bellekte sahipsiz kalırdı.
  if (child && child.exitCode === null) child.kill("SIGTERM");
});

/** Splash süreci yönetimi: tek yuva yöneticisi kullanır, testler sahte verir. */
export interface SplashOps {
  start(model: string, contextTokens: number | null): Promise<string | null>;
  stop(): Promise<void>;
  url(): string;
}

async function isReady(fetchImpl: typeof fetch = fetch): Promise<boolean> {
  try {
    const r = await fetchImpl(`${splashUrl()}/ready`, { signal: AbortSignal.timeout(3000) });
    return r.ok;
  } catch {
    return false;
  }
}

/** I/O: `splash serve` başlatır ve hazır olana kadar bekler. Hata metni döner, ok ise null. */
export async function startSplash(model: string, contextTokens: number | null): Promise<string | null> {
  const refusal = thisComputerRefusal();
  if (refusal) return refusal;
  if (child && child.exitCode === null && childModel === model && (await isReady())) return null;
  await stopSplash();
  if (await isReady()) return `Splash portu ${SPLASH_PORT} başka bir sunucuda dolu; o sunucuyu kapatın`;
  const bin = findSplashBinary();
  if (!bin) return "Splash kurulu değil: Ayarlar > Yerel modeller > Splash > Kur";
  const budget = splashMaxMemoryMb(await availableMemoryBytes(), os.totalmem());
  const first = await startSplashOnce(bin, model, contextTokens, withFloor(budget, floorMb.get(model)));
  if (first.floorBytes === null) return first.error;
  // Bütçe modelin taban belleğinden azdı: Splash tabanı söyler, bir kez o tabanla (+256 MB) yeniden başlatılır. macOS etkin
  // sayfaları sıkıştırıp yer açabilir; yine yetmezse Splash'ın kendi "boş bellek yetmiyor" hatası görünür.
  const floor = Math.ceil(first.floorBytes / (1024 * 1024)) + 256;
  floorMb.set(model, floor);
  log.warn("splash", "bellek bütçesi modelin tabanından azdı; tabanla yeniden başlatılıyor", { model, budgetMb: budget, floorMb: floor });
  const second = await startSplashOnce(bin, model, contextTokens, floor);
  return second.floorBytes === null ? second.error : splashMemoryText(model, second.floorBytes);
}

/** Bu süreçte Splash'ın bildirdiği model taban belleği (MB); bir sonraki açılış ondan az bütçe vermez, boşuna denemez. */
const floorMb = new Map<string, number>();

/** SAF: boş bellekten gelen bütçe modelin bilinen tabanından az olamaz; bütçe yoksa (bellek yeterli) bayrak da yok. */
export function withFloor(budgetMb: number | null, floor: number | undefined): number | null {
  if (budgetMb === null || floor === undefined) return budgetMb;
  return Math.max(budgetMb, floor);
}

/** SAF: Splash'ın bütçe hatasından modelin taban belleği (bayt); başka satırda null. */
export function splashFloorBytes(line: string): number | null {
  const m = /require (\d+) bytes but the Metal memory budget is/.exec(line);
  return m ? Number(m[1]) : null;
}

async function startSplashOnce(
  bin: string,
  model: string,
  contextTokens: number | null,
  maxMemoryMb: number | null,
): Promise<{ error: string | null; floorBytes: number | null }> {
  const args = splashServeArgs(model, contextTokens, SPLASH_PORT, maxMemoryMb);
  fs.mkdirSync(path.dirname(logPath()), { recursive: true });
  const out = fs.openSync(logPath(), "a");
  fs.writeSync(out, `\n[${new Date().toISOString()}] ${bin} ${args.join(" ")}\n`);
  const tail: string[] = [];
  // Bellek hatası satırları çıktının ortasında kalır (sonra uzun açıklama satırları gelir): ayrıca yakalanır.
  const memory: { required: number | null; failed: boolean; floor: number | null } = { required: null, failed: false, floor: null };
  const proc = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
  child = proc;
  childModel = model;
  const take = (buf: Buffer) => {
    fs.writeSync(out, buf);
    for (const l of buf.toString().split("\n").map((s) => s.trim()).filter(Boolean)) {
      tail.push(l);
      if (tail.length > 12) tail.shift();
      // İlk açılışta model ve taslağı iner (Qwen4 IQ4_XS ~33 GB, dakikalar sürer): her indirme satırı durum bandına yazılır.
      const step = splashStatusLine(l);
      if (step) {
        noteActivity(step);
        for (const fn of statusListeners) fn(step);
      }
      const req = /^minimum required: (\d+) bytes/.exec(l);
      if (req) memory.required = Number(req[1]);
      if (/not enough free memory to start/.test(l)) memory.failed = true;
      memory.floor ??= splashFloorBytes(l);
    }
  };
  proc.stdout?.on("data", take);
  proc.stderr?.on("data", take);
  proc.on("close", () => fs.closeSync(out));
  log.info("splash", "splash serve started", { model, args });
  const deadline = Date.now() + SPLASH_READY_TIMEOUT_MS;
  let lastLog = 0;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null || proc.signalCode !== null) {
      child = null;
      childModel = null;
      if (memory.floor !== null) return { error: null, floorBytes: memory.floor };
      if (memory.failed) return { error: splashMemoryText(model, memory.required), floorBytes: null };
      return { error: `Splash ${model} açılamadı (çıkış ${proc.exitCode ?? proc.signalCode}): ${tail.slice(-4).join(" | ")} (tam kayıt: ${logPath()})`, floorBytes: null };
    }
    if (await isReady()) {
      log.info("splash", "splash ready", { model, maxMemoryMb });
      return { error: null, floorBytes: null };
    }
    if (Date.now() - lastLog > 60_000) {
      lastLog = Date.now();
      log.info("splash", "waiting for splash (first start downloads the model)", { model, last: tail.at(-1) });
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  await stopSplash();
  return { error: `Splash ${model} ${Math.round(SPLASH_READY_TIMEOUT_MS / 60000)} dakikada hazır olmadı: ${tail.slice(-3).join(" | ")}`, floorBytes: null };
}

const statusListeners = new Set<(step: string) => void>();
/** Splash'ın indirme ve kurulum satırlarını dinler (LLM önerisi panelinde ilerleme); dönen işlev dinlemeyi bırakır. */
export function onSplashStatus(fn: (step: string) => void): () => void {
  statusListeners.add(fn);
  return () => statusListeners.delete(fn);
}

/**
 * SAF: Splash belleğe sığmadığında sade neden (canlı 2026-12-21: 16 GB Mac'te Qwen4-35B-A3B 12.1 GB boş bellek istedi,
 * Splash "not enough free memory to start" ile çıktı; mesajda yalnız "minimum required: …" satırı görünüyordu).
 */
export function splashMemoryText(model: string, requiredBytes: number | null): string {
  const need = requiredBytes ? `${(requiredBytes / 1024 ** 3).toFixed(1)} GB` : "bu bilgisayarda olandan çok";
  return `Splash ${model} modelini açamadı: bellek yetmiyor (en az ${need} boş bellek istiyor). Öteki uygulamaları kapatıp yeniden dene ya da Ayarlar > LLM önerisi'nden başka model seç`;
}

/**
 * SAF: Splash çıktı satırından durum bandı metni; indirme ve kurulum satırları dışındakiler için null.
 * "Downloading unsloth/Qwen4-35B-A3B-GGUF: 23.08 of 32.94 GB (70%)" → "Splash modeli indiriyor: unsloth/Qwen4-35B-A3B-GGUF 23.08 / 32.94 GB (%70)".
 */
export function splashStatusLine(line: string): string | null {
  const d = /^Downloading (\S+): ([\d.]+) of ([\d.]+) GB \((\d+)%\)/.exec(line);
  if (d) return `Splash modeli indiriyor (ilk açılış): ${d[1]} ${d[2]} / ${d[3]} GB (%${d[4]})`;
  if (/^(Fetching|Installing) /.test(line)) return `Splash hazırlanıyor (ilk açılış): ${line}`;
  return null;
}

/** I/O: MyGort'un başlattığı Splash'ı durdurur (SIGTERM; 60 sn içinde çıkmazsa SIGKILL). */
export async function stopSplash(): Promise<void> {
  const proc = child;
  child = null;
  childModel = null;
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      proc.kill("SIGKILL");
      resolve();
    }, 60_000);
    proc.once("close", () => {
      clearTimeout(timer);
      resolve();
    });
    proc.kill("SIGTERM");
  });
  log.info("splash", "splash stopped");
}

export const defaultSplashOps: SplashOps = { start: startSplash, stop: stopSplash, url: splashUrl };
