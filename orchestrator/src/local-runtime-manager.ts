// local-runtime-manager — yerel çalıştırıcı geçişi: Ollama ↔ llama.cpp (Ümit 2026-12-21: "sırası gelen modeli ve runtime'ını
// çalıştırmalı; işi bitince sıradaki model aynı runtime'a sahip değilse modeli RAM'den temizlemeli ve runtime'ı kapatmalı").
//
// Her yerel model çağrısından hemen önce (local-models: makeLocalFetch / ensureLoaded / withModel) prepareLocalRuntime çalışır:
//   - hedef ollama:<ad>: llama-server çalışıyorsa SSH ile durdurulur; Ollama'da başka model yüklüyse keep_alive: 0 ile boşaltılır.
//   - hedef llama:<ad>: aynı modeli sunan llama-server varsa yeniden kullanılır; yoksa Ollama'daki modeller boşaltılır, farklı
//     modeli sunan llama-server durdurulur ve istenen GGUF ile llama-server SSH ile arka planda başlatılıp /health 200 beklenir.
// Geçişler tek sıralı kuyrukta (mutex) yürür: aynı anda gelen istekler (çevirmen + orkestratör) birbirine karışmaz.
// SSH hedefi ~/.ssh/config'ten çözülür (remote-resources: sshTargetFor; 192.168.1.172 → linux-ev). llama_url bu bilgisayarı
// gösteriyorsa komutlar yerelde koşar.

import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { log } from "./logger.js";
import { getActiveLlamaUrl, isLlamaModel, llamaModelName, listLlamaModels, type LlamaModelsResult } from "./llama.js";
import { getActiveOllamaUrl, isOllamaModel, ollamaLoadedModels, ollamaModelName, ollamaUnload, type FetchLike } from "./ollama.js";
import { remoteOllamaHost, sshTargetFor } from "./llm-advisor/remote-resources.js";

const execFileAsync = promisify(execFile);

export const GIB = 1024 ** 3;
/**
 * Bundan büyük model Vulkan açıkken yüklenemez (30 GB RAM, 38 GB Qwen3-Coder-Next: Vulkan tamponu ayrılamıyor): yalnız işlemci, kısa
 * bağlam. 29,8 GiB'lık Qwen4 Vulkan açıkken sorunsuz çalıştı.
 */
export const LLAMA_CPU_MIN_BYTES = 32 * GIB;
/** linux-ev'de ölçülen en iyi iş parçacığı sayısı (i7-13700H'nin 6 performans çekirdeği; 20 iş parçacığı yazmayı yavaşlattı). */
export const LLAMA_THREADS = 6;
export const LLAMA_UBATCH = 2048;
/** Bu boydan büyük okuma yığını, ağırlıklar işlemcideyken de Vulkan'da hesaplanır. */
export const LLAMA_OFFLOAD_MIN_BATCH = 256;
/** Hiçbir yığın bu boya ulaşmaz (`-ub` en çok 2048): okuma işlemcide kalır. */
export const LLAMA_OFFLOAD_NEVER = 999_999;
/** Belleğe sığan modelin en uzun bağlamı: Faz 5'in ilk isteği 17-18 bin token, 16384'e sığmıyordu (todo denemesi, 2026-12-21). */
export const LLAMA_MAX_CTX = 32768;
/** Swift'in en uzun bağlamı; yalnız Swift ölçüldü. */
export const LLAMA_SWIFT_MAX_CTX = 65536;
/** Belleğe sığmayan (yalnız işlemci) modelin en uzun bağlamı: Concise Mistral 95B bununla ölçüldü. */
export const LLAMA_CPU_MAX_CTX = 16384;
export const LLAMA_START_TIMEOUT_MS = 180_000;
export const LLAMA_LOG_PATH = "/tmp/mygort-llama-server.log";
/** Okunan istemlerin diskte saklandığı klasör: model değişip geri gelince aynı metin baştan okunmaz. Dolunca en eskisi silinir.
 *  Sınır her açılışta boş yerden hesaplanır: kayıtların kendi yeri dahil boş yerin yarısı, en çok 20 GB; disk dolmaz. */
export const LLAMA_CACHE_DIR = '"$HOME/.cache/mygort-llama"';
export const LLAMA_CACHE_MAX_MIB = 20480;
/** llama-server kapanırken okuduğunu diske yazar; bu kadar saniye beklenir, sonra zorla kapatılır. */
export const LLAMA_STOP_WAIT_S = 60;
const CATALOG_TTL_MS = 30_000;

// ───────────────────────────── GGUF kataloğu ─────────────────────────────

export interface GgufEntry {
  /** MyGort'taki llama:<ad> kimliğinin adı: üst klasör adı (~/models doğrudan altındaysa dosya kökü). */
  id: string;
  /** llama-server -m ile verilen yol (~/models'a göre ./...). */
  path: string;
  /** Tüm parçaların toplam boyutu (bayt). */
  size: number;
  folder: string;
  stem: string;
  /** Aynı klasördeki ple.gguf (~/models'a göre ./...): PLE tablosu modelin kendi dosyasında yoksa llama-server'a --ple ile verilir. */
  ple?: string;
}

/** PLE tablosunu taşıyan yan dosyanın adı; model sayılmaz. */
export const PLE_FILE = "ple.gguf";

/** SAF: karşı makinede ~/models altındaki GGUF dosyalarını boyutlarıyla listeler (salt okuma). */
export const GGUF_LIST_SCRIPT =
  'cd "$HOME/models" 2>/dev/null && find -L . -type f -name "*.gguf" -exec stat -L -c "%s %n" {} + 2>/dev/null; true';

const SPLIT_RE = /^(.*)-(\d{5})-of-(\d{5})$/;

interface Listing {
  size: number;
  rel: string;
}

function listingOf(text: string): Listing[] {
  const lines: Listing[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*(\d+)\s+(\S.*\.gguf)\s*$/i.exec(raw);
    if (m) lines.push({ size: Number(m[1]), rel: m[2]!.trim() });
  }
  return lines;
}

/** Çok parçalı dosyaların 2..N parçalarının boyutları (klasör/kök → bayt). */
function laterPartSizes(lines: Listing[]): Map<string, number> {
  const extra = new Map<string, number>();
  for (const { size, rel } of lines) {
    const parts = rel.replace(/^\.\//, "").split("/");
    const split = SPLIT_RE.exec(parts[parts.length - 1]!.replace(/\.gguf$/i, ""));
    if (!split || split[2] === "00001") continue;
    const key = parts.slice(0, -1).concat(split[1]!).join("/");
    extra.set(key, (extra.get(key) ?? 0) + size);
  }
  return extra;
}

function entryFor(l: Listing, extra: Map<string, number>): GgufEntry | null {
  const parts = l.rel.replace(/^\.\//, "").split("/");
  const file = parts[parts.length - 1]!;
  const folder = parts.length > 1 ? parts[parts.length - 2]! : "";
  if (file.toLowerCase() === PLE_FILE) return null; // yan dosya, model değil
  let stem = file.replace(/\.gguf$/i, "");
  let size = l.size;
  const split = SPLIT_RE.exec(stem);
  if (split) {
    if (split[2] !== "00001") return null; // sonraki parçalar ayrı model değildir
    stem = split[1]!;
    size += extra.get(parts.slice(0, -1).concat(stem).join("/")) ?? 0;
  }
  return { id: folder || stem, path: "./" + parts.join("/"), size, folder, stem };
}

/** SAF: `stat -c "%s %n"` çıktısı → model listesi. Çok parçalı GGUF tek model olur (ilk parça yolu, toplam boyut). */
export function parseGgufListing(text: string): GgufEntry[] {
  const lines = listingOf(text);
  const extra = laterPartSizes(lines);
  const pleDirs = new Set(
    lines.map((l) => l.rel.replace(/^\.\//, "").split("/")).filter((p) => p[p.length - 1]!.toLowerCase() === PLE_FILE).map((p) => p.slice(0, -1).join("/")),
  );
  const out: GgufEntry[] = [];
  for (const l of lines) {
    const e = entryFor(l, extra);
    if (!e) continue;
    const dir = e.path.replace(/^\.\//, "").split("/").slice(0, -1).join("/");
    if (dir && pleDirs.has(dir)) e.ple = "./" + dir + "/" + PLE_FILE;
    out.push(e);
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/** SAF: karşılaştırma için ad: küçük harf, yalnız harf ve rakam (gemma-4-26b ↔ gemma4-26b). */
export function normalizeModelKey(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/** SAF: istenen adı katalogda bulur: önce birebir kimlik/klasör/kök, sonra normalize eşleşme. */
export function findGguf(catalog: readonly GgufEntry[], name: string): GgufEntry | null {
  const exact = catalog.find((e) => e.id === name || e.folder === name || e.stem === name);
  if (exact) return exact;
  const k = normalizeModelKey(name);
  if (!k) return null;
  return catalog.find((e) => [e.id, e.folder, e.stem].some((x) => normalizeModelKey(x) === k)) ?? null;
}

// ───────────────────────────── Başlatma planı ─────────────────────────────

export interface LlamaLaunchPlan {
  binary: "vk" | "cpu";
  ctx: number;
}

const isSwift = (entry: Pick<GgufEntry, "id" | "stem">): boolean => [entry.id, entry.stem].some((x) => normalizeModelKey(x).includes("swift"));

/**
 * SAF: model boyutuna ve ayardaki bağlama göre llama-server başlatma seçimi.
 * Ağırlıklar her zaman işlemcide (-ngl 0). ≤32 GiB: Vulkan derlemesi, istem okuma ekran kartında; >32 GiB: yalnız işlemci. Bağlam ayardaki kadar,
 * en çok `LLAMA_MAX_CTX` (Swift'te `LLAMA_SWIFT_MAX_CTX`); yalnız işlemcide en çok `LLAMA_CPU_MAX_CTX` (8192'de çıktı payı düşünce isteme yer kalmıyordu).
 * Değerler linux-ev (paylaşımlı bellekli Iris Xe) ölçümüdür: katmanları ekran kartına koymak yazmayı yarıya indirdi (Qwen4 15 → 8,
 * Fable 15 → 8,8 token/sn). Kendi belleği olan güçlü bir ekran kartında bu ayar yavaş kalır.
 */
export function llamaLaunchPlan(entry: Pick<GgufEntry, "id" | "stem" | "size">, nCtx: unknown): LlamaLaunchPlan {
  const cpu = entry.size > LLAMA_CPU_MIN_BYTES;
  const max = cpu ? LLAMA_CPU_MAX_CTX : isSwift(entry) ? LLAMA_SWIFT_MAX_CTX : LLAMA_MAX_CTX;
  return { binary: cpu ? "cpu" : "vk", ctx: typeof nCtx === "number" && nCtx > 0 ? Math.min(nCtx, max) : max };
}

/**
 * `llama:` modelinin sunucuda açıldığı bağlam (token): başlatma planıyla aynı hesap, ayrı tutulan bir sayı yok. Model listesi henüz
 * okunmadıysa boyut bilinmez, kısa sınır sayılır (istem sığmamaktansa fazla kırpılır).
 */
export function llamaContextTokens(modelId: string, nCtx: unknown): number {
  for (const { entries } of catalogCache.values()) {
    const e = findGguf(entries, llamaModelName(modelId));
    if (e) return llamaLaunchPlan(e, nCtx).ctx;
  }
  return llamaLaunchPlan({ id: "", stem: "", size: Infinity }, nCtx).ctx;
}

/** SAF: kabuk için tek tırnaklı güvenli metin. */
export function shQuote(s: string): string {
  return "'" + s.replace(/'/g, "'\\''") + "'";
}

/**
 * SAF: modelin sınavda ölçüldüğü düşünme ve örnekleme ayarı; boşsa model dosyasının kendi varsayılanı geçerlidir (MyGort istekle ayar göndermez).
 * Swift ve Mistral boş: sınav ayarları dosyalarındaki varsayılanla aynı (düşünme düzeyi `high`). Gemma'nın örneklemesi de aynı.
 * Gemma 4: şablonunda düşünme varsayılan olarak kapalıdır, llama-server ise açar; açıkken doğru cevabı bulduktan sonra da dakikalarca
 * yeniden kontrol ediyor (linux-ev, 6 zor görev: açık 16 dakikada 0, kapalı 10 dakikada 6).
 * Muse Glimmer: düşünmesi tamamen kapanmaz; `xhigh` düzeyinde tek soru 40 dakika sürdü, en düşükte 6 görevin 6'sı 20 dakikada doğru.
 * MiniCPM5 ve Cascade 3: ekibe düşünme kapalı ölçülerek girdiler, llama-server ise açık başlatıyordu. Bir güvenlik okuması 4 ile 17 dakika
 * sürdü (1300 ile 6600 token); düşünme kapalıyken sınavda cevap başına 50 ile 160 token yazıyor (linux-ev, 2026-12-23).
 * Bu ikisinde ve Cyber v4'te dosyanın varsayılan örneklemesi sınavdakinden farklıydı (Cyber 0,6 yerine 1,0 sıcaklıkla çalışıyordu); ölçülen değerler verilir.
 */
export function measuredFlags(entry: GgufEntry): string {
  const is = (name: string): boolean => [entry.id, entry.stem].some((x) => normalizeModelKey(x).includes(name));
  if (is("gemma4")) return " --reasoning off";
  if (is("minicpm") || is("cascade")) return " --reasoning off --temp 1.0 --top-p 0.95 --top-k 0 --min-p 0";
  if (is("cyberv4")) return " --reasoning-effort high --temp 0.6 --top-p 0.95 --top-k 20 --min-p 0";
  if (is("museglimmer")) return " --reasoning-effort low";
  return "";
}

/**
 * SAF: bu boydan büyük okuma yığını ekran kartına verilir. Gemma'da kapalı: 18 bin token'dan sonra tümleşik kart zaman aşımına uğruyor ve
 * sunucu çöküyordu. linux-ev ölçümü (2026-12-24, aynı 20.600 token): kartla çöktü, kart ve `-ub 512` ile 15,1 dakika, kartsız 11,6 dakika.
 */
export function offloadMinBatch(entry: GgufEntry): number {
  const gemma = [entry.id, entry.stem].some((x) => normalizeModelKey(x).includes("gemma4"));
  return gemma ? LLAMA_OFFLOAD_NEVER : LLAMA_OFFLOAD_MIN_BATCH;
}

/** Metinde geçen parçaları taslak olarak kullanan yazma ayarı; model her taslağı kendisi doğrular, cevap değişmez. */
export const LLAMA_DRAFT_TYPE = "ngram-map-k";

/**
 * SAF: taslaklı yazma yalnız ölçülen modelde açılır; bazı mimariler desteklemez ve sunucu açılmayabilir.
 * linux-ev ölçümü (Swift, 2026-12-23): var olan dosyayı değiştirirken yazma 11,4 → 19 token/sn, yeni dosyada aynı, cevaplar birebir aynı.
 */
export function usesDraft(entry: GgufEntry): boolean {
  return isSwift(entry);
}

/** SAF: llama-server'ı arka planda başlatan betik. */
export function llamaStartScript(entry: GgufEntry, plan: LlamaLaunchPlan, port: number): string {
  const vk = '"$HOME/llama.cpp/build-vk/bin/llama-server"';
  const cpu = '"$HOME/llama.cpp/build/bin/llama-server"';
  const pick =
    plan.binary === "cpu"
      ? "if [ -x " + cpu + " ]; then BIN=" + cpu + "; else BIN=" + vk + "; fi"
      : "if [ -x " + vk + " ]; then BIN=" + vk + "; else BIN=" + cpu + "; fi";
  const model = '"$HOME/models"/' + shQuote(entry.path.replace(/^\.\//, ""));
  // CPU planı: build/ derlemesi de Vulkan kütüphanesini yükler; -ngl 0 ağırlıkları işlemcide tutar ama okuma tamponlarını
  // yine Vulkan'da ayırır ve belleğe sığmayan modelde "failed to allocate Vulkan0 buffer" ile çöker. -dev none Vulkan'ı tamamen kapatır.
  const dev = plan.binary === "cpu" ? " -dev none" : "";
  // Vulkan planı: tümleşik ekran kartı yüzünden varsayılan yükleme mmap kullanmaz ve katman başına tabloyu (Qwen4'te 11 GB) da
  // belleğe kopyalar. mmap + lazy ile tablo diskte kalır, satırları gerektikçe okunur.
  // İşlemci planı (belleğe sığmayan model): ağırlıklar diskten eşlenir; yeniden paketleme onları belleğe kopyalardı (ölçülen ayar, 2026-12-22).
  const load = plan.binary === "vk" ? " -lm mmap -lzm on" : " -lm mmap --no-repack";
  // Bazı ince ayar GGUF'larında (Qwen4 Fable distill) per_layer_token_embd yok; llama-server onu --ple ile verilen dosyadan okur.
  const ple = entry.ple ? ' --ple "$HOME/models"/' + shQuote(entry.ple.replace(/^\.\//, "")) : "";
  return [
    pick,
    '[ -x "$BIN" ] || { echo "llama-server bulunamadı" >&2; exit 3; }',
    // Eski llama-server bu bayrağı tanımaz ve açılmaz; yalnız destekleyende verilir. Klasör yazılamıyorsa da kayıtsız açılır.
    LLAMA_LOG_KEEP_SCRIPT,
    'set --; if "$BIN" --help 2>/dev/null | grep -q -- --cache-disk-max-size && mkdir -p -m 700 ' + LLAMA_CACHE_DIR + "; then " +
      "MAX=$(( ( $(df -Pk " + LLAMA_CACHE_DIR + " | awk 'NR==2{print $4}') + $(du -sk " + LLAMA_CACHE_DIR + " | cut -f1) ) / 2048 )); [ $MAX -gt " + LLAMA_CACHE_MAX_MIB + " ] && MAX=" + LLAMA_CACHE_MAX_MIB +
      "; set -- --cache-disk " + LLAMA_CACHE_DIR + ' --cache-disk-max-size $MAX; else echo "istem önbelleği diske yazılmayacak"; fi',
    // Eski llama-server ayarı tanımaz ve açılmaz; tanımıyorsa taslaksız açılır, kayda yazılır.
    ...(usesDraft(entry)
      ? [`if "$BIN" --help 2>/dev/null | grep -q -- ${LLAMA_DRAFT_TYPE}; then set -- "$@" --spec-type ${LLAMA_DRAFT_TYPE}; else echo "taslaklı yazma yok"; fi`]
      : []),
    "GGML_OP_OFFLOAD_MIN_BATCH=" + offloadMinBatch(entry) + ' nohup "$BIN" -m ' + model + ple + " --alias " + shQuote(entry.id) + " --host 0.0.0.0 --port " + port + " -c " + plan.ctx +
      " -fa on --cache-type-k q8_0 --cache-type-v q8_0 -ngl 0 -t " + LLAMA_THREADS + " -ub " + LLAMA_UBATCH + load + dev + measuredFlags(entry) + ' "$@" >' + LLAMA_LOG_PATH + " 2>&1 </dev/null &",
    'echo "started $! $BIN"',
  ].join("\n");
}

/** SAF: llama-server süreçlerini durduran betik (önce TERM; okuduğunu diske yazıp kapanması beklenir, sonra KILL). Köşeli harf kalıbı betiğin kendisini eşlemez. */
export const LLAMA_STOP_SCRIPT = [
  "pkill -TERM -f '[l]lama-server' 2>/dev/null || true",
  "i=0; while pgrep -f '[l]lama-server' >/dev/null 2>&1 && [ $i -lt " + LLAMA_STOP_WAIT_S * 2 + " ]; do sleep 0.5; i=$((i+1)); done",
  "if pgrep -f '[l]lama-server' >/dev/null 2>&1; then pkill -KILL -f '[l]lama-server' 2>/dev/null || true; sleep 1; fi",
  "pgrep -f '[l]lama-server' >/dev/null 2>&1 && echo running || echo stopped",
].join("\n");

export const LLAMA_ALIVE_SCRIPT = "pgrep -f '[l]lama-server' >/dev/null 2>&1 && echo running || echo stopped";
const LLAMA_CRASH_PATTERN = "GGML_ASSERT|GGML_ABORT|terminate called|Segmentation fault";
/**
 * SAF: yeni günlük eskisinin üzerine yazılmasın (canlı bulgu 2026-12-23: ilk çökmenin nedeni ikinci açılışta silinmişti). Bir önceki
 * günlük `.onceki`, son çökmenin günlüğü `.cokme` adıyla kalır; model değiştikçe çökme kaydı silinmez, dosya sayısı büyümez.
 */
export const LLAMA_LOG_KEEP_SCRIPT =
  "L=" + LLAMA_LOG_PATH + '; if [ -s "$L" ]; then if grep -qE "' + LLAMA_CRASH_PATTERN + '" "$L"; then cp -f "$L" "$L.cokme"; fi; mv -f "$L" "$L.onceki"; fi; true';
/** SAF: çalışan (ya da az önce düşen) sunucunun çökme satırı; yoksa sürecin durumu. */
export const LLAMA_CRASH_SCRIPT =
  'grep -m1 -E "' + LLAMA_CRASH_PATTERN + '" ' + LLAMA_LOG_PATH + " 2>/dev/null || { " + LLAMA_ALIVE_SCRIPT + "; }";
export const LLAMA_LOG_TAIL_SCRIPT = "tail -n 15 " + LLAMA_LOG_PATH + " 2>/dev/null; true";

// ───────────────────────────── Bağımlılıklar ─────────────────────────────

export type CommandRunner = (target: string | null, script: string) => Promise<string>;

export interface RuntimeDeps {
  fetchImpl?: FetchLike;
  /** target null ise komut bu bilgisayarda (bash) koşar. */
  run?: CommandRunner;
  llamaUrl?: string;
  ollamaUrl?: string;
  /** Yerel modeller Aktif mi (Pasifse hiçbir şey yapılmaz). */
  enabled?: boolean;
  nCtx?: unknown;
  sshConfig?: string;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  startTimeoutMs?: number;
}

const defaultRun: CommandRunner = async (target, script) => {
  const opts = { timeout: 30_000 + LLAMA_STOP_WAIT_S * 1000, maxBuffer: 1 << 20 };
  if (target === null) return (await execFileAsync("bash", ["-c", script], opts)).stdout;
  const args = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=4", "-o", "StrictHostKeyChecking=accept-new", "--", target, script];
  return (await execFileAsync("ssh", args, opts)).stdout;
};

interface Ctx {
  f: FetchLike;
  run: CommandRunner;
  llamaUrl: string;
  ollamaUrl: string;
  nCtx: unknown;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  startTimeoutMs: number;
  target: string | null;
}

async function readSshConfig(): Promise<string> {
  return fs.readFile(join(homedir(), ".ssh", "config"), "utf-8").catch(() => "");
}

async function makeCtx(deps: RuntimeDeps): Promise<Ctx> {
  const llamaUrl = (deps.llamaUrl ?? getActiveLlamaUrl()).replace(/\/+$/, "");
  const host = remoteOllamaHost(llamaUrl);
  const sshConfig = deps.sshConfig ?? (host ? await readSshConfig() : "");
  return {
    f: deps.fetchImpl ?? fetch,
    run: deps.run ?? defaultRun,
    llamaUrl,
    ollamaUrl: (deps.ollamaUrl ?? getActiveOllamaUrl()).replace(/\/+$/, ""),
    nCtx: deps.nCtx,
    sleep: deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
    now: deps.now ?? Date.now,
    startTimeoutMs: deps.startTimeoutMs ?? LLAMA_START_TIMEOUT_MS,
    target: host ? sshTargetFor(host, sshConfig) : null,
  };
}

async function remote(c: Ctx, script: string): Promise<string> {
  try {
    return await c.run(c.target, script);
  } catch (e) {
    const err = e as { stdout?: string; message?: string };
    if (typeof err.stdout === "string" && err.stdout.trim()) return err.stdout;
    throw new Error((c.target ? "SSH " + c.target : "yerel komut") + " başarısız: " + String(err.message ?? e).slice(0, 200));
  }
}

// ───────────────────────────── Katalog önbelleği ─────────────────────────────

const catalogCache = new Map<string, { at: number; entries: GgufEntry[] }>();

export function clearGgufCatalogCache(): void {
  catalogCache.clear();
}

/** ~/models altındaki GGUF modelleri (kısa süreli önbellek). Ulaşılamazsa boş liste. */
export async function discoverGgufCatalog(deps: RuntimeDeps = {}, refresh = false): Promise<GgufEntry[]> {
  const c = await makeCtx(deps);
  const key = c.target ?? "local";
  const hit = catalogCache.get(key);
  if (!refresh && hit && c.now() - hit.at < CATALOG_TTL_MS) return hit.entries;
  try {
    const entries = parseGgufListing(await remote(c, GGUF_LIST_SCRIPT));
    catalogCache.set(key, { at: c.now(), entries });
    return entries;
  } catch (e) {
    log.debug("local-runtime", "gguf discovery failed", { target: key, error: String(e) });
    return hit?.entries ?? [];
  }
}

export interface LlamaCatalogResult extends LlamaModelsResult {
  /** Sunucu kapalıyken diskteki modeller gösteriliyorsa durum metni. */
  status?: string;
  serverRunning?: boolean;
}

/**
 * Model listesi: çalışan llama-server'ın bildirdiği modeller + ~/models altındaki GGUF'lar. Sunucu kapalı ama diskte model
 * varsa ok: true ve "Hazır (otomatik başlar · N GGUF)" durumu döner.
 */
export async function listLlamaModelsWithCatalog(url: string, deps: RuntimeDeps = {}): Promise<LlamaCatalogResult> {
  const live = await listLlamaModels(url, { fetchImpl: deps.fetchImpl });
  if (!live.ok && /http:\/\/ ya da https/.test(live.error ?? "")) return live;
  const catalog = await discoverGgufCatalog({ ...deps, llamaUrl: url }, true);
  const names = live.ok ? live.models.map((m) => m.name) : [];
  const models = names.map((name) => ({ name }));
  for (const e of catalog) {
    const dup = names.some((n) => n === e.id || findGguf([e], n) !== null);
    if (!dup) models.push({ name: e.id });
  }
  if (live.ok) return { ...live, models, serverRunning: true };
  if (catalog.length > 0) {
    return { ok: true, url: live.url, models, serverRunning: false, status: "Hazır (otomatik başlar · " + catalog.length + " GGUF)" };
  }
  return live;
}

// ───────────────────────────── Durum sorguları ─────────────────────────────

type LlamaState = { kind: "ready"; models: string[] } | { kind: "loading" } | { kind: "down" };

async function llamaState(c: Ctx): Promise<LlamaState> {
  try {
    const res = await c.f(c.llamaUrl + "/v1/models", { signal: AbortSignal.timeout(3000) });
    if (res.status === 503) return { kind: "loading" };
    if (!res.ok) return { kind: "down" };
    const body = (await res.json()) as { data?: Array<{ id?: unknown }>; models?: Array<{ name?: unknown }> };
    const ids = [...(body.data ?? []).map((m) => m.id), ...(body.models ?? []).map((m) => m.name)];
    return { kind: "ready", models: [...new Set(ids.filter((x): x is string => typeof x === "string"))] };
  } catch {
    return { kind: "down" };
  }
}

/** Çalışan sunucunun bir isteğe ayırdığı bağlam; okunamazsa null. */
async function servedContext(c: Ctx): Promise<number | null> {
  try {
    const res = await c.f(c.llamaUrl + "/props", { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return null;
    const n = ((await res.json()) as { default_generation_settings?: { n_ctx?: unknown } }).default_generation_settings?.n_ctx;
    return typeof n === "number" && n > 0 ? n : null;
  } catch {
    return null;
  }
}

async function healthOk(c: Ctx): Promise<"ok" | "loading" | "down"> {
  try {
    const res = await c.f(c.llamaUrl + "/health", { signal: AbortSignal.timeout(3000) });
    if (res.ok) return "ok";
    return res.status === 503 ? "loading" : "down";
  } catch {
    return "down";
  }
}

async function ollamaLoaded(c: Ctx): Promise<string[]> {
  const r = await ollamaLoadedModels(c.ollamaUrl, { fetchImpl: c.f });
  return r.ok ? r.models.map((m) => m.name) : [];
}

function sameOllama(a: string, b: string): boolean {
  const n = (s: string) => (s.includes(":") ? s : s + ":latest");
  return a === b || n(a) === n(b);
}

/** Ollama'da yüklü modelleri (keep hariç) boşaltır ve /api/ps boşalana kadar bekler. */
async function unloadOllama(c: Ctx, keep: string | null, waitMs: number): Promise<void> {
  const victims = (await ollamaLoaded(c)).filter((m) => keep === null || !sameOllama(m, keep));
  if (victims.length === 0) return;
  for (const m of victims) {
    const err = await ollamaUnload(c.ollamaUrl, m, { fetchImpl: c.f });
    if (err) log.warn("local-runtime", "ollama unload failed", { model: m, error: err });
    else log.info("local-runtime", "ollama model unloaded (keep_alive 0)", { model: m });
  }
  const until = c.now() + waitMs;
  while (c.now() < until) {
    const left = (await ollamaLoaded(c)).filter((m) => keep === null || !sameOllama(m, keep));
    if (left.length === 0) return;
    await c.sleep(500);
  }
}

async function llamaProcessRunning(c: Ctx): Promise<boolean> {
  try {
    return (await remote(c, LLAMA_ALIVE_SCRIPT)).trim().endsWith("running");
  } catch {
    return false;
  }
}

async function stopLlama(c: Ctx): Promise<void> {
  const out = await remote(c, LLAMA_STOP_SCRIPT);
  log.info("local-runtime", "llama-server stopped", { target: c.target ?? "local", result: out.trim().split(/\n/).pop() });
  const until = c.now() + 5000;
  while (c.now() < until && (await llamaState(c)).kind !== "down") await c.sleep(500);
}

// ───────────────────────────── Geçişler ─────────────────────────────

async function prepareOllama(c: Ctx, modelId: string): Promise<void> {
  const st = await llamaState(c);
  if (st.kind !== "down" || (await llamaProcessRunning(c))) await stopLlama(c);
  await unloadOllama(c, ollamaModelName(modelId), 5000);
}

function servesName(served: string[], wanted: string, entry: GgufEntry | null): boolean {
  return served.some(
    (s) => s === wanted || normalizeModelKey(s) === normalizeModelKey(wanted) || (entry !== null && findGguf([entry], s) !== null),
  );
}

function llamaPort(url: string): number {
  try {
    const p = Number(new URL(url).port);
    return p > 0 ? p : 8080;
  } catch {
    return 8080;
  }
}

async function waitLlamaReady(c: Ctx, entry: GgufEntry): Promise<void> {
  const until = c.now() + c.startTimeoutMs;
  let misses = 0;
  while (c.now() < until) {
    const h = await healthOk(c);
    if (h === "ok") return;
    misses = h === "down" && !(await llamaProcessRunning(c)) ? misses + 1 : 0;
    if (misses >= 3) {
      const tail = await remote(c, LLAMA_LOG_TAIL_SCRIPT).catch(() => "");
      throw new Error("llama-server " + entry.id + " yüklenirken kapandı. Günlük sonu: " + tail.trim().slice(-800));
    }
    await c.sleep(1000);
  }
  throw new Error("llama-server " + entry.id + " " + Math.round(c.startTimeoutMs / 1000) + " sn içinde hazır olmadı");
}

async function catalogFor(c: Ctx): Promise<GgufEntry[]> {
  return discoverGgufCatalog({ run: c.run, llamaUrl: c.llamaUrl, fetchImpl: c.f, now: c.now });
}

/** Bu sürecin en son açtığı llama.cpp modeli: bağlamı zaten plandaki kadar istendi, her çağrıda yeniden sorulmaz. */
let startedHere: string | null = null;

async function prepareLlama(c: Ctx, modelId: string): Promise<void> {
  const wanted = llamaModelName(modelId);
  const st = await llamaState(c);
  // Katalog önbellekten: çalışan sunucunun adı (--alias ya da yol) istenen adla klasör üzerinden eşleşebilir.
  const entry = findGguf(await catalogFor(c), wanted);
  const plan = entry ? llamaLaunchPlan(entry, c.nCtx) : null;
  if (st.kind === "ready" && servesName(st.models, wanted, entry)) {
    // MyGort'ün önceki sürümünden ya da elle kısa bağlamla açılmış sunucu: istem sığmazdı, yeniden açılır. Bu sürecin açtığına bakılmaz.
    const served = plan && startedHere !== entry?.id ? await servedContext(c) : null;
    if (!plan || served === null || served >= plan.ctx) return;
    log.info("local-runtime", "llama-server kısa bağlamla açık, yeniden başlatılıyor", { model: wanted, served, want: plan.ctx });
  }
  if (st.kind === "loading") {
    // Yükleniyor: bizim başlattığımız ya da kullanıcının başlattığı sunucu. Hazır olunca adı denetlenir.
    await waitLlamaReady(c, entry ?? { id: wanted, path: "", size: 0, folder: "", stem: wanted });
    const after = await llamaState(c);
    if (after.kind === "ready" && servesName(after.models, wanted, entry)) return;
  }
  await unloadOllama(c, null, 8000);
  if (st.kind !== "down" || (await llamaProcessRunning(c))) await stopLlama(c);
  if (!entry || !plan) throw new Error("llama.cpp modeli " + wanted + " için ~/models altında GGUF bulunamadı");
  const out = await remote(c, llamaStartScript(entry, plan, llamaPort(c.llamaUrl)));
  log.info("local-runtime", "llama-server starting", { model: entry.id, path: entry.path, plan, out: out.trim() });
  await c.sleep(1000);
  await waitLlamaReady(c, entry);
  startedHere = entry.id;
  log.info("local-runtime", "llama-server ready", { model: entry.id });
}

/** Çökme hatasının değişmez başı: çağıranlar (orkestratör, sohbet mesajı) bu durumu bundan tanır. */
export const LOCAL_MODEL_CRASH_PREFIX = "Yerel model sunucusu çöktü";
export function isLocalModelCrash(message: string): boolean {
  return message.includes(LOCAL_MODEL_CRASH_PREFIX) || isGpuTimeout(message);
}

/** SAF: çökmenin sohbet metni. "Tekrar yaz" demez: aynı istem aynı yerde yine çöker. */
export function localCrashChatText(message: string): string {
  const at = Math.max(message.indexOf(LOCAL_MODEL_CRASH_PREFIX), message.indexOf(GPU_TIMEOUT_PREFIX));
  return "🔴 " + message.slice(Math.max(0, at)).slice(0, 400) + "\nİş durdu; mesajını yeniden yazmak bunu çözmez. Sunucunun günlüğü model bilgisayarında: " +
    LLAMA_LOG_PATH + " (yeni model açılınca .cokme adıyla saklanır).";
}

/**
 * Cevap yarıda kesildiğinde nedeni sunucudan okur: çökme satırı varsa ya da süreç yoksa anlaşılır hata metni, sunucu ayaktaysa null
 * (kesinti başka nedendendir; asıl hata olduğu gibi kalır). Sunucuya ulaşılamazsa da null: bilinmeyen neden çökme diye yazılmaz.
 */
export async function describeLlamaCrash(modelId: string, deps: RuntimeDeps = {}): Promise<string | null> {
  if (!isLlamaModel(modelId)) return null;
  const c = await makeCtx(deps);
  const out = await remote(c, LLAMA_CRASH_SCRIPT).catch(() => null);
  const line = out?.trim().split(/\n/)[0]?.trim() ?? "";
  if (!line || line === "running") return null;
  const why = line === "stopped" ? "süreç kapanmış, günlükte neden yazmıyor" : line.slice(0, 200);
  return LOCAL_MODEL_CRASH_PREFIX + " (" + llamaModelName(modelId) + "): " + why;
}

/**
 * Ekran kartı zaman aşımı: çekirdek kartın işini yarıda kestiyse hesap bozuk olabilir (canlı bulgu 2026-12-23: iki sunucu çökmesinden
 * 3-4 saniye önce i915 "Fence expiration time out"). Böyle bir cevap sağlam sayılmaz. Kalıp Intel, AMD ve NVIDIA sürücülerini kapsar.
 */
export const GPU_TIMEOUT_PREFIX = "Ekran kartı zaman aşımına uğradı";
export function isGpuTimeout(message: string): boolean {
  return message.includes(GPU_TIMEOUT_PREFIX);
}
const GPU_TIMEOUT_PATTERN = "Fence expiration time out|GPU HANG|ring [^ ]* timeout|NVRM: Xid|Timedout job";
/** Açılıştan beri görülen zaman aşımı sayısı ve bilgisayarın saati. Linux değilse "none", çekirdek kaydı okunamıyorsa "unreadable". */
export const GPU_TIMEOUT_SCRIPT = [
  '[ "$(uname -s)" = Linux ] || { echo none; exit 0; }',
  "journalctl -k -q -b -n 1 --no-pager 2>/dev/null | grep -q . || { echo unreadable; exit 0; }",
  'echo "$(journalctl -k -q -b --no-pager 2>/dev/null | grep -cE "' + GPU_TIMEOUT_PATTERN + '") $(date +%s)"',
].join("\n");

/** Bilgisayar başına son bakışta görülen sayı ve o bakışın saati. */
const gpuSeen = new Map<string, { count: number; at: number }>();

/** İlk bakış başlangıç sayısını alır; sonraki her bakış, bir öncekinden beri çıkan yeni zaman aşımlarını verir. */
export async function newGpuTimeouts(modelId: string, deps: RuntimeDeps = {}): Promise<{ count: number; since: number } | "unreadable" | null> {
  if (!isLlamaModel(modelId)) return null;
  const c = await makeCtx(deps);
  const out = (await remote(c, GPU_TIMEOUT_SCRIPT).catch(() => "unreadable")).trim();
  if (out === "none") return null;
  const m = /^(\d+) (\d+)$/.exec(out);
  if (!m) return "unreadable";
  const key = c.target ?? "";
  const prev = gpuSeen.get(key);
  const now = { count: Number(m[1]), at: Number(m[2]) };
  gpuSeen.set(key, now);
  return { count: prev ? Math.max(0, now.count - prev.count) : 0, since: prev?.at ?? now.at };
}

/** İlk çağrıdan önce başlangıç sayısı alınmış mı (alınmadıysa eski zaman aşımları yeni sanılırdı). */
export async function gpuBaselineTaken(deps: RuntimeDeps = {}): Promise<boolean> {
  return gpuSeen.has((await makeCtx(deps)).target ?? "");
}

/**
 * Bozuk hesap sunucunun belleğinde ve diske yazdığı istem önbelleğinde kalmasın: sunucu hemen kapatılır (TERM önbelleği yazardı) ve
 * son sağlam bakıştan sonra yazılan önbellek dosyaları silinir. Sonraki çağrı modeli yeniden açar.
 */
export async function discardSuspectLlamaState(since: number, deps: RuntimeDeps = {}): Promise<void> {
  const c = await makeCtx(deps);
  await remote(c, suspectStateScript(since));
  startedHere = null;
}
export function suspectStateScript(since: number, dir: string = LLAMA_CACHE_DIR): string {
  return "pkill -KILL -f '[l]lama-server' 2>/dev/null; sleep 1; find " + dir + " -maxdepth 1 -name '*.cache' -newermt @" + Math.floor(since) + " -delete 2>/dev/null; echo ok";
}

let chain: Promise<unknown> = Promise.resolve();

/** Sıralı kuyruk: geçişler üst üste binmez. */
function serialized<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

async function defaultEnabled(): Promise<boolean> {
  const m = await import("./local-models.js");
  return m.localModelsActive();
}

async function defaultNCtx(): Promise<unknown> {
  const m = await import("./local-models.js");
  return m.getActiveLocalModelsConfig().n_ctx;
}

/**
 * Yerel model çağrısından önce çalıştırıcıyı hazırlar. Bulut modeli, Splash ya da Pasif yerel modellerde hiçbir şey yapmaz.
 * Hata görünür biçimde fırlatılır (çağıran faz/ajan onu gösterir).
 */
export async function prepareLocalRuntime(modelId: string, deps: RuntimeDeps = {}): Promise<void> {
  const ollama = isOllamaModel(modelId);
  const llama = isLlamaModel(modelId);
  if (!ollama && !llama) return;
  const enabled = deps.enabled ?? (await defaultEnabled());
  if (!enabled) return;
  return serialized(async () => {
    const c = await makeCtx({ ...deps, nCtx: deps.nCtx ?? (await defaultNCtx()) });
    if (ollama) await prepareOllama(c, modelId);
    else await prepareLlama(c, modelId);
  });
}
