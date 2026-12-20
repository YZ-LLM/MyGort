// Ümit 2026-12-20: LLM önerisi aramadan önce ayarları en yükseğe çeker (GPU sınırı, 8 bit bağlam belleği, en uzun bağlam).
// Testler sahte komut ve sahte durum dosyasıyla koşar; gerçek sysctl, osascript ya da Ollama kullanılmaz.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  kvBytesOf,
  launchDaemonPlist,
  maxContextTokens,
  maximizeMachine,
  raiseGpuLimit,
  readOllamaServeState,
  targetWiredLimitMb,
  type MaximizeDeps,
  type OllamaServeState,
} from "../src/llm-advisor/maximize.js";
import { kvCacheBytes } from "../src/llm-advisor/memory.js";
import type { SystemResources } from "../src/llm-advisor/resources.js";

const GB = 1073741824;
const MAC16: SystemResources = {
  os: "darwin",
  machine: "Apple M5, 16 GB",
  totalMemoryBytes: 16 * GB,
  modelMemoryBytes: Math.floor(16 * GB * 0.7),
  accelerator: "apple-gpu",
  estimated: true,
};

describe("hesaplar", () => {
  it("GPU sınırı: macOS'a en az 3 GB ya da %10 kalır", () => {
    expect(targetWiredLimitMb(16 * GB)).toBe(16384 - 3072);
    expect(targetWiredLimitMb(64 * GB)).toBe(65536 - 6554);
  });

  it("bağlam: 8 bitte aynı payla iki kat uzun bağlam sığar", () => {
    const band = 13312 * 1048576 * 0.75;
    expect(maxContextTokens(band, 1)).toBe(32768);
    expect(maxContextTokens(band, 2)).toBe(16384);
    expect(maxContextTokens(1 * GB, 2)).toBe(8192);
  });

  it("8 bit bağlam belleği yarı yer tutar", () => {
    const shape = { architecture: "llama", contextLength: null, layers: [{ kvHeads: 8, keyLength: 128, valueLength: 128, window: null }] };
    expect(kvCacheBytes(shape, { tokens: 1000, kvBytes: 1 }) * 2).toBe(kvCacheBytes(shape, 1000));
  });

  it("8 bit yalnız MyGort'un q8_0 ile başlattığı Ollama'da", () => {
    expect(kvBytesOf({ owned: true, context: 16384, kv_cache_type: "q8_0" })).toBe(1);
    expect(kvBytesOf({ owned: false })).toBe(2);
    expect(kvBytesOf(null)).toBe(2);
  });

  it("LaunchDaemon açılışta sınırı yeniden yazar", () => {
    const p = launchDaemonPlist(13312);
    expect(p).toContain("<string>iogpu.wired_limit_mb=13312</string>");
    expect(p).toContain("<key>RunAtLoad</key><true/>");
  });
});

describe("GPU sınırı", () => {
  it("zaten yüksekse şifre sorulmaz", async () => {
    const calls: string[] = [];
    const msg = await raiseGpuLimit(MAC16, async (cmd, args) => (calls.push(cmd), args[1] === "iogpu.wired_limit_mb" ? "13312\n" : ""));
    expect(msg).toContain("zaten 13312");
    expect(calls).not.toContain("osascript");
  });

  it("düşükse şifre penceresiyle yükseltilir; pencere kapatılırsa görünür uyarı", async () => {
    const calls: string[][] = [];
    const ok = await raiseGpuLimit(MAC16, async (cmd, args) => (calls.push([cmd, ...args]), cmd === "sysctl" ? "0\n" : ""));
    expect(ok).toContain("13312 MB'a çıkarıldı");
    expect(calls.find((c) => c[0] === "osascript")?.join(" ")).toContain("with administrator privileges");
    const cancel = await raiseGpuLimit(MAC16, async (cmd) => {
      if (cmd === "osascript") throw new Error("execution error: User canceled. (-128)");
      return "0\n";
    });
    expect(cancel).toMatch(/^⚠️ GPU bellek sınırı yükseltilmedi/);
  });

  it("Linux'ta komut çalışmaz", async () => {
    const msg = await raiseGpuLimit({ ...MAC16, os: "linux" }, async () => {
      throw new Error("çağrılmamalı");
    });
    expect(msg).toContain("yalnız macOS");
  });
});

function deps(states: Array<OllamaServeState | null>, log: string[]): MaximizeDeps {
  let i = 0;
  return {
    readResources: async () => ({ ...MAC16, modelMemoryBytes: 13312 * 1048576, estimated: false }),
    raiseGpuLimit: async () => "GPU tamam",
    readState: async () => states[Math.min(i++, states.length - 1)] ?? null,
    currentContext: () => 16384,
    saveContext: async (t) => void log.push(`save:${t}`),
    requestRestart: () => void log.push("restart"),
    sleep: async () => {},
    progress: (m) => void log.push(m),
  };
}

describe("maximizeMachine", () => {
  it("en uzun bağlamı yazar, Ollama'yı yeniden başlatır ve yeni bağlamı durum dosyasından doğrular", async () => {
    const log: string[] = [];
    const r = await maximizeMachine(MAC16, deps([{ owned: true, context: 16384, kv_cache_type: "q8_0" }, { owned: true, context: 32768, kv_cache_type: "q8_0" }], log));
    expect(r.context).toEqual({ tokens: 32768, kvBytes: 1 });
    expect(r.resources.modelMemoryBytes).toBe(13312 * 1048576);
    expect(log).toContain("save:32768");
    expect(log).toContain("restart");
  });

  it("bağlam zaten doğruysa yeniden başlatmaz", async () => {
    const log: string[] = [];
    await maximizeMachine(MAC16, deps([{ owned: true, context: 32768, kv_cache_type: "q8_0" }], log));
    expect(log).not.toContain("restart");
  });

  it("dışarıda açılmış Ollama: ayar değişmez, 16 bit hesaplanır, görünür uyarı", async () => {
    const log: string[] = [];
    const r = await maximizeMachine(MAC16, deps([{ owned: false }], log));
    expect(r.context).toEqual({ tokens: 16384, kvBytes: 2 });
    expect(log.some((m) => m.startsWith("⚠️ Ollama MyGort dışında"))).toBe(true);
    expect(log.some((m) => m.startsWith("save:"))).toBe(false);
  });

  it("Ollama yeni bağlamla başlamazsa görünür hata", async () => {
    await expect(maximizeMachine(MAC16, deps([{ owned: true, context: 16384, kv_cache_type: "q8_0" }], []))).rejects.toThrow(/yeniden başlamadı/);
  });
});

describe("durum dosyası", () => {
  it("okunur; yoksa ya da bozuksa null", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mygort-state-"));
    expect(await readOllamaServeState(dir)).toBeNull();
    await writeFile(join(dir, "ollama-serve.json"), '{"owned":true,"context":32768,"kv_cache_type":"q8_0"}');
    expect(await readOllamaServeState(dir)).toEqual({ owned: true, context: 32768, kv_cache_type: "q8_0" });
    await writeFile(join(dir, "ollama-serve.json"), "bozuk");
    expect(await readOllamaServeState(dir)).toBeNull();
  });
});
