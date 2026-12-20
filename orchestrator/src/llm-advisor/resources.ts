// llm-advisor/resources — LLM önerisi için sistem kaynakları (Ümit 2026-12-20: "sadece benim bilgisayarıma göre olmamalı;
// sistem kaynaklarını okumalı önce").
//
// macOS (Apple Silicon): toplam bellek `sysctl hw.memsize`; modele ayrılabilen pay, kullanıcı `iogpu.wired_limit_mb` ile
// ayarladıysa o, değilse belleğin %70'i (Metal'in varsayılan çalışma kümesi sınırına yakın; Magnitude bu makinede 16 GB'tan
// 12,1 GB ölçtü). Linux: `nvidia-smi` varsa ekran kartı belleği, yoksa yalnız işlemci (belleğin %60'ı). Okunamayan bilgi
// görünür hata olur (kural 4); tahmin edilen değer `estimated` ile işaretlenir.

import { execFile } from "node:child_process";
import { availableParallelism, totalmem, platform } from "node:os";
import { Worker } from "node:worker_threads";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type CommandRunner = (cmd: string, args: string[]) => Promise<string>;

const defaultRunner: CommandRunner = async (cmd, args) => (await execFileAsync(cmd, args, { timeout: 10_000 })).stdout;

export interface SystemResources {
  os: "darwin" | "linux";
  /** İnsan için tek satır (ör. "Apple M5, 16 GB"). */
  machine: string;
  totalMemoryBytes: number;
  /** Modelin (ağırlık + bağlam) sığması gereken bellek: ekran kartı payı ya da işlemcide kullanılabilir bellek. */
  modelMemoryBytes: number;
  accelerator: "apple-gpu" | "nvidia-gpu" | "cpu";
  /** Pay ölçülmedi, kuralla tahmin edildi. */
  estimated: boolean;
  /** Tek modelin (bağlamıyla) kullanabileceği en çok pay; yoksa LOAD_BAND.max. Uzak yapay zekâ sunucusunda model belleği zaten
   *  o an boş bellektir, %75 orada 6 GB'ı boşa bırakıyordu (Ümit 2026-12-20: "arada bir sürü bellek kayboluyor"). */
  loadMax?: number;
}

/** LLM önerisinin yük aralığı: model, model belleğinin %60–75'ini kullanır (Ümit'in kararı 2026-12-20). */
export const LOAD_BAND = { min: 0.6, max: 0.75 } as const;

export const APPLE_GPU_SHARE = 0.7;
export const CPU_ONLY_SHARE = 0.6;

/** SAF: `nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits` çıktısı → en büyük kart (MiB → bayt). */
export function parseNvidiaSmi(text: string): { name: string; bytes: number } | null {
  let best: { name: string; bytes: number } | null = null;
  for (const line of text.split("\n")) {
    const [name, mib] = line.split(",").map((p) => p.trim());
    const n = Number(mib);
    if (!name || !Number.isFinite(n) || n <= 0) continue;
    if (!best || n * 1048576 > best.bytes) best = { name, bytes: n * 1048576 };
  }
  return best;
}

async function readDarwin(run: CommandRunner): Promise<SystemResources> {
  const total = Number((await run("sysctl", ["-n", "hw.memsize"])).trim());
  if (!Number.isFinite(total) || total <= 0) throw new Error("sysctl hw.memsize okunamadı");
  const chip = (await run("sysctl", ["-n", "machdep.cpu.brand_string"]).catch(() => "")).trim() || "Mac";
  const wiredMb = Number((await run("sysctl", ["-n", "iogpu.wired_limit_mb"]).catch(() => "0")).trim());
  const wired = Number.isFinite(wiredMb) && wiredMb > 0 ? wiredMb * 1048576 : 0;
  return {
    os: "darwin",
    machine: `${chip}, ${Math.round(total / 1073741824)} GB`,
    totalMemoryBytes: total,
    modelMemoryBytes: wired > 0 ? Math.min(wired, total) : Math.floor(total * APPLE_GPU_SHARE),
    accelerator: "apple-gpu",
    estimated: wired === 0,
  };
}

async function readLinux(run: CommandRunner, total: number): Promise<SystemResources> {
  const smi = await run("nvidia-smi", ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"]).catch(() => "");
  const gpu = parseNvidiaSmi(smi);
  const gb = Math.round(total / 1073741824);
  if (gpu) {
    return {
      os: "linux",
      machine: `${gpu.name} ${Math.round(gpu.bytes / 1073741824)} GB, ${gb} GB bellek`,
      totalMemoryBytes: total,
      modelMemoryBytes: gpu.bytes,
      accelerator: "nvidia-gpu",
      estimated: false,
    };
  }
  return {
    os: "linux",
    machine: `yalnız işlemci, ${gb} GB bellek`,
    totalMemoryBytes: total,
    modelMemoryBytes: Math.floor(total * CPU_ONLY_SHARE),
    accelerator: "cpu",
    estimated: true,
  };
}

/** I/O: bu makinenin kaynakları. macOS ve Linux dışında görünür hata. */
export async function readSystemResources(
  opts: { run?: CommandRunner; os?: string; totalMemory?: number } = {},
): Promise<SystemResources> {
  const run = opts.run ?? defaultRunner;
  const os = opts.os ?? platform();
  if (os === "darwin") return readDarwin(run);
  if (os === "linux") return readLinux(run, opts.totalMemory ?? totalmem());
  throw new Error(`LLM önerisi yalnız macOS ve Linux'ta çalışır (bu sistem: ${os})`);
}

/** SAF: yük aralığına göre model için en çok ve en az bayt. */
export function loadBandBytes(r: SystemResources): { min: number; max: number } {
  return { min: Math.floor(r.modelMemoryBytes * LOAD_BAND.min), max: Math.floor(r.modelMemoryBytes * (r.loadMax ?? LOAD_BAND.max)) };
}

// ───────── Bellek hızı (Ümit 2026-12-20: saniyede token indirmeden tahmin edilsin) ─────────
// Yerel modelde her token için çalışan ağırlıklar bellekten bir kez okunur; yazma hızını çoğunlukla bellek hızı belirler. Hız
// çip tablosundan değil ölçümle bulunur (tablo yeni çipte bayatlar): her çekirdekte bir iş parçacığı 64 MB'lık iki tamponu
// kısa süre kopyalar; okunan ve yazılan toplam bayt süreye bölünür. İşlemcinin ölçtüğü hız ekran kartının hızından düşük
// olabilir; aradaki fark, ilk model ölçülünce düzeltme oranına girer (`speed_factor`).

const BANDWIDTH_WORKER = `
const { parentPort, workerData } = require("node:worker_threads");
const a = Buffer.alloc(64 << 20, 1), b = Buffer.alloc(64 << 20, 2);
a.copy(b);
let bytes = 0;
const start = Date.now(), end = start + workerData;
while (Date.now() < end) { a.copy(b); bytes += a.length * 2; }
parentPort.postMessage({ bytes, ms: Date.now() - start });
`;

/** I/O: bellek hızı, bayt/saniye (yaklaşık bir saniye sürer). Ölçülemezse görünür hata. */
export async function measureMemoryBandwidth(durationMs = 800): Promise<number> {
  const n = Math.max(1, Math.min(availableParallelism(), 8));
  const results = await Promise.all(
    Array.from(
      { length: n },
      () =>
        new Promise<{ bytes: number; ms: number }>((resolve, reject) => {
          const w = new Worker(BANDWIDTH_WORKER, { eval: true, workerData: durationMs });
          w.once("message", (m: { bytes: number; ms: number }) => resolve(m));
          w.once("error", reject);
          w.once("exit", (code) => code !== 0 && reject(new Error(`bellek hızı ölçümü çıkış kodu ${code}`)));
        }),
    ),
  );
  const bps = results.reduce((s, r) => s + r.bytes / (r.ms / 1000), 0);
  if (!Number.isFinite(bps) || bps <= 0) throw new Error("bellek hızı ölçülemedi");
  return bps;
}
