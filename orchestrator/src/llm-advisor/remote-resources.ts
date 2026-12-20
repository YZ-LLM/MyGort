// llm-advisor/remote-resources — Ollama başka bilgisayardaysa LLM önerisi o bilgisayarın donanımını okur (Ümit 2026-12-20:
// "ollama adresi neresiyse oraya bakması lazım … SSH yoksa Mac belleğini kullansın, varsa SSH'i kullansın").
//
// Akış: ollama_url'in sunucusu yerel değilse (localhost, 127.0.0.1, ::1, 0.0.0.0 dışı) adres ~/.ssh/config içindeki HostName
// ile eşleşen takma ada (ör. linux-ev) çevrilir; yoksa adresin kendisi denenir. Şifresiz, etkileşimsiz SSH ile tek bir okuma
// betiği koşar. SSH başarısızsa (ulaşılamadı, izin yok, ssh yok, çözümlenemedi, zaman aşımı) bu bilgisayarın donanımına
// dönülür ve neden görünür bir not olarak yazılır.

import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { APPLE_GPU_SHARE, parseNvidiaSmi, readSystemResources, type SystemResources } from "./resources.js";

const execFileAsync = promisify(execFile);

/** Uzak Linux'ta (ayrı ekran belleği yoksa) boş bellek okunamazsa modele ayrılan pay. Uzak makine yapay zekâ sunucusudur,
 *  belleği masaüstüyle paylaşmaz; yerel bilgisayardaki %60 yerine %80 (Ümit 2026-12-20: "%80'e çıkar"). */
export const REMOTE_SERVER_SHARE = 0.8;

/** SAF: uzak Linux sunucuda modele ayrılan bellek = o an boş bellek (MemAvailable); okunamazsa toplamın %80'i. Ümit
 *  2026-12-20: "Bellek 28 GB'tı" (toplamın %80'i 24.7 GB'ta kalıyordu). */
/** Uzak yapay zekâ sunucusunda tek modelin boş belleğin en çok ne kadarını kullanacağı (kalan pay işletim sistemi ve anlık artış için). */
export const REMOTE_SERVER_LOAD_MAX = 0.88;

export function remoteServerModelMemory(p: Pick<RemoteProbe, "mem" | "memAvail">): number {
  return p.memAvail > 0 ? Math.min(p.memAvail, p.mem) : Math.floor(p.mem * REMOTE_SERVER_SHARE);
}

export type SshRunner = (target: string, script: string) => Promise<string>;

export const SSH_OPTIONS = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=4", "-o", "StrictHostKeyChecking=accept-new"] as const;

const defaultSsh: SshRunner = async (target, script) =>
  (await execFileAsync("ssh", [...SSH_OPTIONS, "--", target, script], { timeout: 15_000, maxBuffer: 1 << 20 })).stdout;

/** Karşı makinede koşan salt okuma betiği: her satır anahtar=değer. */
export const REMOTE_PROBE_SCRIPT = [
  'echo "os=$(uname -s)"',
  'echo "host=$(hostname 2>/dev/null)"',
  'echo "ncpu=$(nproc 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null)"',
  'if [ "$(uname -s)" = "Darwin" ]; then',
  '  echo "mem=$(sysctl -n hw.memsize)"',
  '  echo "cpu=$(sysctl -n machdep.cpu.brand_string)"',
  '  echo "wired=$(sysctl -n iogpu.wired_limit_mb 2>/dev/null)"',
  "else",
  '  echo "mem=$(awk \'/^MemTotal:/ {print $2 * 1024}\' /proc/meminfo)"',
  '  echo "memavail=$(awk \'/^MemAvailable:/ {print $2 * 1024}\' /proc/meminfo)"',
  '  echo "cpu=$(awk -F: \'/^model name/ {sub(/^[ \\t]+/, "", $2); print $2; exit}\' /proc/cpuinfo)"',
  '  nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits 2>/dev/null | sed "s/^/gpu=/"',
  "  # NVIDIA dışı ekran kartları (Intel Iris Xe, AMD): DRM kartları, üretici, sürücü, ayrı bellek ve lspci adı.",
  '  for c in /sys/class/drm/card[0-9] /sys/class/drm/card[0-9][0-9]; do',
  '    case "\${c##*/}" in *-*) continue;; esac',
  '    [ -e "$c/device/vendor" ] || continue',
  '    echo "drm=$(cat "$c/device/vendor" 2>/dev/null)|$(basename "$(readlink -f "$c/device/driver")" 2>/dev/null)|$(cat "$c/device/mem_info_vram_total" 2>/dev/null)|$(lspci -s "$(basename "$(readlink -f "$c/device")")" 2>/dev/null)"',
  "  done",
  '  systemctl show ollama -p Environment 2>/dev/null | sed "s/^/ollama_env=/"',
  "fi",
  "true",
].join("\n");

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0"]);

/** SAF: Ollama adresi bu bilgisayarı gösteriyorsa null; değilse sunucu adı/IP (köşeli parantezsiz, küçük harf). */
export function remoteOllamaHost(ollamaUrl: string | undefined | null): string | null {
  if (!ollamaUrl) return null;
  let host: string;
  try {
    host = new URL(ollamaUrl.trim()).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (!host || LOCAL_HOSTS.has(host) || /^127\.\d+\.\d+\.\d+$/.test(host)) return null;
  return host.replace(/^\[|\]$/g, "");
}

interface SshBlock {
  aliases: string[];
  hostName?: string;
}

/** SAF: ~/.ssh/config → Host blokları (# ile başlayan satırlar yok sayılır). */
export function parseSshConfig(text: string): SshBlock[] {
  const blocks: SshBlock[] = [];
  let cur: SshBlock | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^(\S+?)(?:\s*=\s*|\s+)(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    const value = m[2]!.replace(/\s+#.*$/, "").trim();
    if (key === "host") {
      cur = { aliases: value.split(/\s+/).filter((a) => a && !/[*?!]/.test(a)) };
      blocks.push(cur);
    } else if (key === "match") {
      cur = null;
    } else if (key === "hostname" && cur && cur.hostName === undefined) {
      cur.hostName = value.toLowerCase();
    }
  }
  return blocks;
}

/** SAF: adrese karşılık gelen SSH hedefi: HostName'i eşleşen takma ad, yoksa adresin kendisi. */
export function sshTargetFor(host: string, sshConfig: string): string {
  const h = host.toLowerCase();
  for (const b of parseSshConfig(sshConfig)) {
    if (b.aliases.includes(h)) return h;
    if (b.hostName === h && b.aliases.length > 0) return b.aliases[0]!;
  }
  return host;
}

export interface RemoteProbe {
  os: string;
  host: string;
  ncpu: number;
  mem: number;
  /** Linux: o an boş bellek (MemAvailable, bayt); okunamazsa 0. */
  memAvail: number;
  cpu: string;
  wired: number;
  gpu: string;
  /** DRM kartları: üretici|sürücü|ayrı bellek (bayt)|lspci satırı. */
  drm: string[];
  /** Ollama servisinin ortamı (tümleşik GPU ayarı için). */
  ollamaEnv: string;
}

/** SAF: betik çıktısı → alanlar. */
export function parseRemoteProbe(text: string): RemoteProbe {
  const f: Record<string, string> = {};
  const gpus: string[] = [];
  const drm: string[] = [];
  const envs: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf("=");
    if (i <= 0) continue;
    const k = line.slice(0, i).trim();
    const v = line.slice(i + 1).trim();
    if (k === "gpu") gpus.push(v);
    else if (k === "drm") drm.push(v);
    else if (k === "ollama_env") envs.push(v);
    else if (f[k] === undefined) f[k] = v;
  }
  return {
    os: f.os ?? "",
    host: f.host ?? "",
    ncpu: Number(f.ncpu) || 0,
    mem: Number(f.mem) || 0,
    memAvail: Number(f.memavail) || 0,
    cpu: f.cpu ?? "",
    wired: Number(f.wired) || 0,
    gpu: gpus.join("\n"),
    drm,
    ollamaEnv: envs.join(" "),
  };
}

export interface DrmGpu {
  name: string;
  vendor: "intel" | "amd" | "nvidia" | "other";
  /** Ayrı ekran kartı belleği (bayt); tümleşik kartta ya da okunamazsa 0. */
  vramBytes: number;
  integrated: boolean;
}

const VENDORS: Record<string, DrmGpu["vendor"]> = { "0x8086": "intel", "0x1002": "amd", "0x1022": "amd", "0x10de": "nvidia" };

/** SAF: lspci satırı → okunur ad ("Intel Corporation Raptor Lake-P [Iris Xe Graphics] (rev 04)" → "Intel Iris Xe Graphics"). */
export function gpuNameFromLspci(line: string, vendor: DrmGpu["vendor"]): string {
  const desc = line.replace(/^\S+\s+[^:]+:\s*/, "").replace(/\s*\(rev [^)]*\)\s*$/, "").trim();
  const brackets = [...desc.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1]!.trim()).filter((b) => !/^AMD\/ATI$/i.test(b));
  const product = brackets.at(-1);
  const label = vendor === "intel" ? "Intel" : vendor === "amd" ? "AMD" : vendor === "nvidia" ? "NVIDIA" : "";
  if (product) return label && !product.toLowerCase().startsWith(label.toLowerCase()) ? label + " " + product : product;
  return desc || (label ? label + " GPU" : "GPU");
}

/** SAF: DRM satırları → NVIDIA dışı ekran kartları (en büyük ayrı bellekli ya da ilki seçilir). */
export function parseDrmGpus(lines: readonly string[]): DrmGpu[] {
  const out: DrmGpu[] = [];
  for (const line of lines) {
    const [v = "", driver = "", vram = "", lspci = ""] = line.split("|");
    const vendor = VENDORS[v.trim().toLowerCase()] ?? "other";
    if (vendor === "nvidia" || vendor === "other") continue;
    if (!driver && !lspci) continue;
    const vramBytes = Number(vram) || 0;
    const name = gpuNameFromLspci(lspci, vendor);
    // Intel Arc ayrı karttır; öteki Intel kartları (Iris Xe, UHD) tümleşiktir. AMD'de ayrı belleği olmayan kart tümleşiktir.
    const integrated = vendor === "intel" ? !/\barc\b/i.test(name) : vramBytes === 0;
    out.push({ name, vendor, vramBytes: integrated ? 0 : vramBytes, integrated });
  }
  return out;
}

/** SAF: karşı makinenin alanları → SystemResources (yerel okumayla aynı kurallar). Anlaşılmazsa hata. */
export function remoteResourcesOf(p: RemoteProbe, target: string): SystemResources {
  if (!Number.isFinite(p.mem) || p.mem <= 0) throw new Error("karşı makinenin belleği okunamadı");
  const gb = Math.round(p.mem / 1073741824);
  const where = p.host || target;
  const cores = p.ncpu > 0 ? ", " + p.ncpu + " iş parçacığı" : "";
  if (p.os === "Linux") {
    const gpu = parseNvidiaSmi(p.gpu);
    const cpu = p.cpu || "işlemci";
    const other = gpu ? undefined : pickDrmGpu(parseDrmGpus(p.drm));
    if (other) return drmResources(p, other, where, cpu, cores, gb);
    return gpu
      ? {
          os: "linux",
          machine: where + " (Linux): " + gpu.name + " " + Math.round(gpu.bytes / 1073741824) + " GB, " + gb + " GB bellek",
          totalMemoryBytes: p.mem,
          modelMemoryBytes: gpu.bytes,
          accelerator: "nvidia-gpu",
          estimated: false,
        }
      : {
          os: "linux",
          machine: where + " (Linux): " + cpu + cores + ", yalnız işlemci, " + gb + " GB bellek",
          totalMemoryBytes: p.mem,
          modelMemoryBytes: remoteServerModelMemory(p),
          loadMax: REMOTE_SERVER_LOAD_MAX,
          accelerator: "cpu",
          estimated: true,
        };
  }
  if (p.os === "Darwin") {
    const wired = p.wired > 0 ? p.wired * 1048576 : 0;
    return {
      os: "darwin",
      machine: where + " (macOS): " + (p.cpu || "Mac") + cores + ", " + gb + " GB",
      totalMemoryBytes: p.mem,
      modelMemoryBytes: wired > 0 ? Math.min(wired, p.mem) : Math.floor(p.mem * APPLE_GPU_SHARE),
      accelerator: "apple-gpu",
      estimated: wired === 0,
    };
  }
  throw new Error("karşı makinenin sistemi desteklenmiyor (" + (p.os || "bilinmiyor") + ")");
}

function pickDrmGpu(gpus: DrmGpu[]): DrmGpu | undefined {
  return [...gpus].sort((a, b) => b.vramBytes - a.vramBytes || Number(a.integrated) - Number(b.integrated))[0];
}

/**
 * SAF: NVIDIA dışı kart. Ayrı belleği olan kart (AMD/Intel Arc) o belleği kullanır. Tümleşik kart (Intel Iris Xe) sistem
 * belleğini paylaşır: model payı uzak sunucu kuralıyla (belleğin %80'i). Ollama tümleşik GPU'yu varsayılan olarak
 * kullanmaz (OLLAMA_IGPU_ENABLE=1 gerekir); bu yüzden hızlandırıcı "cpu" kalır ve özette durum yazılır.
 */
function drmResources(p: RemoteProbe, g: DrmGpu, where: string, cpu: string, cores: string, gb: number): SystemResources {
  if (!g.integrated && g.vramBytes > 0) {
    return {
      os: "linux",
      machine: where + " (Linux): " + g.name + " " + Math.round(g.vramBytes / 1073741824) + " GB, " + gb + " GB bellek",
      totalMemoryBytes: p.mem,
      modelMemoryBytes: g.vramBytes,
      accelerator: "cpu",
      estimated: false,
    };
  }
  const igpuOn = /\bOLLAMA_IGPU_ENABLE=(1|true)\b/i.test(p.ollamaEnv);
  const how = g.integrated
    ? g.name + " (tümleşik, sistem belleğini paylaşır; " + (igpuOn ? "Ollama tümleşik GPU açık" : "Ollama tümleşik GPU'yu varsayılan olarak kullanmaz") + ")"
    : g.name;
  return {
    os: "linux",
    machine: where + " (Linux): " + cpu + cores + ", " + how + ", " + gb + " GB bellek",
    totalMemoryBytes: p.mem,
    modelMemoryBytes: remoteServerModelMemory(p),
          loadMax: REMOTE_SERVER_LOAD_MAX,
    accelerator: "cpu",
    estimated: true,
  };
}

export interface RemoteOllamaKv {
  /** Bağlam belleği eleman başına bit: 16 (f16), 8 (q8_0) ya da 4 (q4_0). */
  kvBits: 4 | 8 | 16;
  /** Ollama servis ortamındaki değerler (yoksa ""). */
  kvCacheType: string;
  flashAttention: boolean;
}

/**
 * SAF: uzak Ollama servis ortamı → bağlam belleği bit sayısı. Nicelenmiş KV (q8_0, q4_0) yalnız Flash Attention açıkken
 * kullanılır (llama.cpp kuralı); öteki durumda 16 bit sayılır (güvenli taraf). Yerel kvBytesOf ile aynı düşünce.
 */
export function remoteOllamaKvOf(env: string): RemoteOllamaKv {
  const value = (key: string): string => {
    const all = [...env.matchAll(new RegExp("(?:^|\\s)" + key + "=([^\\s\"]*)", "g"))];
    return (all.at(-1)?.[1] ?? "").toLowerCase();
  };
  const kvCacheType = value("OLLAMA_KV_CACHE_TYPE");
  const flashAttention = /^(1|true|t|yes|on)$/.test(value("OLLAMA_FLASH_ATTENTION"));
  const kvBits = !flashAttention ? 16 : kvCacheType === "q8_0" ? 8 : kvCacheType === "q4_0" ? 4 : 16;
  return { kvBits, kvCacheType, flashAttention };
}

export interface AdvisorResources extends SystemResources {
  /** Ollama başka bilgisayarda mı (donanım SSH ile okunmuş olsun ya da olmasın). */
  remoteOllama: boolean;
  /** Ollama'nın bulunduğu bilgisayarın donanımı SSH ile mi okundu. */
  remoteRead: boolean;
  /** Görünür not: SSH hedefi ya da yerel donanıma dönüş nedeni. */
  note?: string;
  /** Uzak Ollama'nın SSH ile okunan bağlam belleği ayarı (SSH okunamadıysa yok: 16 bit sayılır). */
  remoteKv?: RemoteOllamaKv;
}

export interface AdvisorResourceOpts {
  ollamaUrl?: string | null;
  ssh?: SshRunner;
  readSshConfig?: () => Promise<string>;
  readLocal?: () => Promise<SystemResources>;
}

const readSshConfigDefault = async (): Promise<string> => fs.readFile(join(homedir(), ".ssh", "config"), "utf-8").catch(() => "");

function shortError(e: unknown): string {
  const err = e as { stderr?: string; message?: string; killed?: boolean };
  if (err?.killed) return "zaman aşımı";
  const s = (err?.stderr || err?.message || String(e)).trim().split("\n").filter(Boolean).pop() ?? "";
  return s.slice(0, 200);
}

/** I/O: LLM önerisinin kullanacağı donanım: Ollama uzaktaysa SSH ile o makine; SSH olmazsa bu bilgisayar. */
export async function readAdvisorResources(opts: AdvisorResourceOpts = {}): Promise<AdvisorResources> {
  const readLocal = opts.readLocal ?? (() => readSystemResources());
  const host = remoteOllamaHost(opts.ollamaUrl);
  if (!host) return { ...(await readLocal()), remoteOllama: false, remoteRead: false };
  const target = sshTargetFor(host, await (opts.readSshConfig ?? readSshConfigDefault)());
  try {
    const out = await (opts.ssh ?? defaultSsh)(target, REMOTE_PROBE_SCRIPT);
    const probe = parseRemoteProbe(out);
    const r = remoteResourcesOf(probe, target);
    return {
      ...r,
      remoteOllama: true,
      remoteRead: true,
      remoteKv: remoteOllamaKvOf(probe.ollamaEnv),
      note: "Ollama " + host + " bilgisayarında; donanım SSH (" + target + ") ile okundu",
    };
  } catch (e) {
    const local = await readLocal();
    return {
      ...local,
      remoteOllama: true,
      remoteRead: false,
      note: "⚠️ Ollama " + host + " bilgisayarında ama SSH (" + target + ") ile donanımı okunamadı (" + shortError(e) + "); bu bilgisayarın donanımı kullanılıyor",
    };
  }
}

/** Karşı makinede bellek hızı: çekirdek başına (en çok 8) eşzamanlı 64 MB'lık bloklarla 2 GB bellek yazımı. Ön bellekten büyük
 *  blok belleğin kendisine gider. Yalnız Linux (`date +%s%N`); öteki sistemde "unsupported" yazar. Ölçüm kabadır: ilk model
 *  indikten sonra ölçülen gerçek hız oranı tahmini düzeltir (run.ts `speedFactor`). Ümit 2026-12-20: uzak Linux'ta "hız tahmini yok". */
export const REMOTE_BANDWIDTH_SCRIPT = [
  'if [ "$(uname -s)" != "Linux" ]; then echo unsupported; exit 0; fi',
  "n=$(nproc); [ \"$n\" -gt 8 ] && n=8",
  "s=$(date +%s%N)",
  "i=0; while [ $i -lt $n ]; do dd if=/dev/zero of=/dev/null bs=64M count=32 2>/dev/null & i=$((i+1)); done; wait",
  "e=$(date +%s%N)",
  'echo "bytes=$((n*64*1048576*32)) ns=$((e-s))"',
].join("\n");

/** SAF: betik çıktısı → bayt/sn; okunamazsa hata (neden görünür uyarıya gider). */
export function parseRemoteBandwidth(out: string): number {
  if (/unsupported/.test(out)) throw new Error("uzak bilgisayar Linux değil; bellek hızı ölçülmedi");
  const m = /bytes=(\d+) ns=(\d+)/.exec(out);
  const bps = m ? Number(m[1]) / (Number(m[2]) / 1e9) : NaN;
  if (!Number.isFinite(bps) || bps <= 0) throw new Error(`uzak bellek hızı okunamadı: ${out.trim().slice(0, 120)}`);
  return bps;
}

/** I/O: Ollama'nın bulunduğu uzak bilgisayarın bellek hızı (SSH). Yerelse null (yerel ölçüm ayrı). */
export async function measureRemoteBandwidth(opts: Pick<AdvisorResourceOpts, "ollamaUrl" | "ssh" | "readSshConfig"> = {}): Promise<number | null> {
  const host = remoteOllamaHost(opts.ollamaUrl);
  if (!host) return null;
  const target = sshTargetFor(host, await (opts.readSshConfig ?? readSshConfigDefault)());
  try {
    return parseRemoteBandwidth(await (opts.ssh ?? defaultSsh)(target, REMOTE_BANDWIDTH_SCRIPT));
  } catch (e) {
    throw new Error(`SSH (${target}) ile ölçülemedi: ${shortError(e)}`);
  }
}

/** Karşı makinede Ollama'nın model klasörünün bulunduğu diskteki boş yer (KB). Klasör: servis ortamındaki OLLAMA_MODELS, yoksa
 *  Linux servisinin varsayılanı /usr/share/ollama/.ollama/models, o da yoksa ~/.ollama/models; var olan en yakın üst klasör ölçülür. */
export const REMOTE_DISK_SCRIPT = [
  'd=$(systemctl show ollama --property=Environment 2>/dev/null | tr " " "\\n" | sed -n "s/^OLLAMA_MODELS=//p" | tail -1)',
  '[ -z "$d" ] && { [ -d /usr/share/ollama/.ollama ] && d=/usr/share/ollama/.ollama/models || d="$HOME/.ollama/models"; }',
  'while [ ! -e "$d" ] && [ "$d" != "/" ]; do d=$(dirname "$d"); done',
  'echo "free_kb=$(df -Pk "$d" | awk \'NR==2{print $4}\')"',
].join("\n");

/** SAF: betik çıktısı → boş bayt. */
export function parseRemoteDisk(out: string): number {
  const m = /free_kb=(\d+)/.exec(out);
  if (!m) throw new Error(`uzak disk alanı okunamadı: ${out.trim().slice(0, 120)}`);
  return Number(m[1]) * 1024;
}

/** I/O: Ollama uzaktaysa onun diskindeki boş yer (modeller oraya iner); yerelse null. */
export async function remoteFreeDiskBytes(opts: Pick<AdvisorResourceOpts, "ollamaUrl" | "ssh" | "readSshConfig"> = {}): Promise<number | null> {
  const host = remoteOllamaHost(opts.ollamaUrl);
  if (!host) return null;
  const target = sshTargetFor(host, await (opts.readSshConfig ?? readSshConfigDefault)());
  try {
    return parseRemoteDisk(await (opts.ssh ?? defaultSsh)(target, REMOTE_DISK_SCRIPT));
  } catch (e) {
    throw new Error(`Modellerin ineceği ${host} diskinin boş yeri SSH (${target}) ile okunamadı: ${shortError(e)}`);
  }
}
