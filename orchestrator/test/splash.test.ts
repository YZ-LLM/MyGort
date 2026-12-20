// Ümit 2026-12-20: Splash (Mac'te ikinci yerel çalıştırıcı). Testler saf işlevler ve sahte süreç işlemleriyle koşar;
// gerçek Splash kurulmaz ve başlatılmaz.
import { describe, expect, it } from "vitest";
import {
  isSplashModel,
  parseSuggestedModels,
  splashLibexecFromLauncher,
  splashModelName,
  splashOptionsFor,
  splashServeArgs,
  splashSupportOf,
  SPLASH_VIDEO_MODEL,
  type SplashOps,
} from "../src/splash.js";
import { LocalSlotManager, isLocalModel, localBaseUrl, localModelName, type OllamaSlotOps } from "../src/local-models.js";
import { conflicts, familyOfId, suggestPhases } from "../src/llm-advisor/select.js";

const TSV = [
  "# yorum satırı",
  "unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_M\tQwen4-35B-A3B\t24\t37\tNewest, 1M-token context",
  "unsloth/Qwen4-35B-A3B-GGUF:UD-Q2_K_XL\tQwen4-35B-A3B\t16\t29\tNewest, 1M-token context",
  "unsloth/Inkling-2-Mini-GGUF:UD-Q2_K_XL\tInkling-2-Mini\t16\t11\tAgentic all-rounder",
  "bozuk",
].join("\n");

describe("Splash model kimliği ve listesi", () => {
  it("splash: önekli kimlik yerel modeldir; ad ve adres Splash'a gider", () => {
    const id = "splash:" + SPLASH_VIDEO_MODEL;
    expect(isSplashModel(id)).toBe(true);
    expect(isSplashModel("splash:")).toBe(false);
    expect(splashModelName(id)).toBe(SPLASH_VIDEO_MODEL);
    expect(isLocalModel(id)).toBe(true);
    expect(localModelName(id)).toBe(SPLASH_VIDEO_MODEL);
    expect(localBaseUrl(id)).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  });

  it("kurulu Splash'ın listesi okunur; bu Mac'in belleğine uyanlar kalır, videodaki ayar en üstte ve bir kez", () => {
    const list = parseSuggestedModels(TSV);
    expect(list.map((m) => m.model)).toEqual([
      "unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_M",
      "unsloth/Qwen4-35B-A3B-GGUF:UD-Q2_K_XL",
      "unsloth/Inkling-2-Mini-GGUF:UD-Q2_K_XL",
    ]);
    expect(list[0]).toMatchObject({ minMemoryGb: 24, downloadGb: 37 });
    const on16 = splashOptionsFor(list, 16).map((m) => m.model);
    expect(on16).toEqual([SPLASH_VIDEO_MODEL, "unsloth/Qwen4-35B-A3B-GGUF:UD-Q2_K_XL", "unsloth/Inkling-2-Mini-GGUF:UD-Q2_K_XL"]);
    const withVideo = parseSuggestedModels(`${SPLASH_VIDEO_MODEL}\tQwen4-35B-A3B\t16\t30\tx`);
    expect(splashOptionsFor(withVideo, 16).filter((m) => m.model === SPLASH_VIDEO_MODEL)).toHaveLength(1);
  });

  it("Homebrew betiğinden kurulum dizini bulunur; bulunamazsa null", () => {
    const script = '#!/bin/sh\nexec "/opt/homebrew/opt/splash/libexec/python/bin/python3" -s -u "/opt/homebrew/opt/splash/libexec/install/launcher.py" "$@"\n';
    expect(splashLibexecFromLauncher(script)).toBe("/opt/homebrew/opt/splash/libexec");
    expect(splashLibexecFromLauncher("#!/bin/sh\necho x")).toBeNull();
  });
});

describe("Splash ayarları (videodaki en iyi ayarlar)", () => {
  it("Qwen4: düşünme kapalı, BF16 durum, SSD önbelleği kapalı, NVFP4 bağlam belleği, 64 MB PLE; uzman belleği otomatik", () => {
    const a = splashServeArgs(SPLASH_VIDEO_MODEL, 32768, 8473);
    expect(a.slice(0, 5)).toEqual(["serve", "--model", SPLASH_VIDEO_MODEL, "--port", "8473"]);
    const flag = (f: string) => a[a.indexOf(f) + 1];
    expect(flag("--reasoning-effort")).toBe("none");
    expect(flag("--state-format")).toBe("bf16");
    expect(flag("--max-cache-disk")).toBe("0");
    expect(flag("--kv-format")).toBe("nvfp4");
    expect(flag("--ple-memory")).toBe("64M");
    expect(flag("--max-context")).toBe("32768");
    expect(a).not.toContain("--expert-memory");
  });
  it("Qwen4 dışı modelde yalnız ona ait olmayan ayarlar yok; bağlam 'auto' ise Splash kendisi seçer", () => {
    const a = splashServeArgs("unsloth/Inkling-2-Mini-GGUF:UD-Q2_K_XL", null);
    expect(a).not.toContain("--kv-format");
    expect(a).not.toContain("--ple-memory");
    expect(a).not.toContain("--max-context");
    expect(a).toContain("--reasoning-effort");
  });
});

describe("Splash şartı (M3 ve üstü, macOS 26.4 ve üstü)", () => {
  const mac = { platform: "darwin", arch: "arm64", cpuBrand: "Apple M5", macosVersion: "27.2.1" };
  it("şartı sağlayan Mac geçer; sağlamayan görünür nedenle reddedilir", () => {
    expect(splashSupportOf(mac)).toEqual({ ok: true });
    expect(splashSupportOf({ ...mac, macosVersion: "26.4" })).toEqual({ ok: true });
    expect(splashSupportOf({ ...mac, cpuBrand: "Apple M2 Pro" })).toMatchObject({ ok: false, reason: expect.stringContaining("M3") });
    expect(splashSupportOf({ ...mac, macosVersion: "26.3.1" })).toMatchObject({ ok: false, reason: expect.stringContaining("26.4") });
    expect(splashSupportOf({ ...mac, platform: "linux", arch: "x64" })).toMatchObject({ ok: false });
    expect(splashSupportOf({ ...mac, cpuBrand: "Intel(R) Core(TM) i7" })).toMatchObject({ ok: false });
  });
});

describe("tek yuva: Ollama ile Splash aynı anda bellekte model tutmaz", () => {
  function fakes(opts: { startError?: string } = {}) {
    const log: string[] = [];
    const loaded = new Map<string, number | null>();
    const ollama: OllamaSlotOps = {
      load: async (m) => {
        log.push("ollama-load:" + m);
        loaded.set(m, 16384);
        return null;
      },
      unload: async (m) => {
        log.push("ollama-unload:" + m);
        loaded.delete(m);
        return null;
      },
      loaded: async () => ({ ok: true, models: [...loaded].map(([name, context_length]) => ({ name, context_length })) }),
    };
    const splash: SplashOps = {
      start: async (m, ctx) => {
        log.push(`splash-start:${m}:${ctx}`);
        return opts.startError ?? null;
      },
      stop: async () => {
        log.push("splash-stop");
      },
      url: () => "http://127.0.0.1:1",
    };
    return { log, ollama, splash };
  }
  const SPL = "splash:" + SPLASH_VIDEO_MODEL;

  it("Ollama'dan Splash'a geçerken Ollama modeli boşaltılır, Splash bağlam ayarıyla başlar; geri dönüşte Splash durur", async () => {
    const f = fakes();
    const m = new LocalSlotManager({ ollama: f.ollama, splash: f.splash });
    await m.ensureLoaded("ollama:qwen", { n_ctx: 16384 });
    await m.ensureLoaded(SPL, { n_ctx: 32768 });
    expect(m.getActiveModelId()).toBe(SPL);
    await m.ensureLoaded("ollama:qwen", { n_ctx: 16384 });
    expect(f.log).toEqual([
      "ollama-load:qwen",
      "ollama-unload:qwen",
      `splash-start:${SPLASH_VIDEO_MODEL}:32768`,
      "splash-stop",
      "ollama-load:qwen",
    ]);
  });

  it("bağlam 'auto' ise Splash'a bağlam verilmez; açılamazsa görünür hata ve yuva boş kalır", async () => {
    const f = fakes({ startError: "Splash kurulu değil" });
    const m = new LocalSlotManager({ ollama: f.ollama, splash: f.splash });
    await expect(m.ensureLoaded(SPL, { n_ctx: "auto" })).rejects.toThrow("Splash kurulu değil");
    expect(f.log).toEqual([`splash-start:${SPLASH_VIDEO_MODEL}:null`]);
    expect(m.getActiveModelId()).toBeNull();
  });

  it("boşaltma Splash sürecini durdurur", async () => {
    const f = fakes();
    const m = new LocalSlotManager({ ollama: f.ollama, splash: f.splash });
    await m.ensureLoaded(SPL, { n_ctx: 16384 });
    await m.unload("test");
    expect(f.log.at(-1)).toBe("splash-stop");
    expect(m.getActiveModelId()).toBeNull();
  });
});

describe("LLM önerisi: Splash modelleri aynı puan kuralıyla listeye girer", () => {
  const ranking = {
    metrics: [{ id: "aa.frontiercode", label: "FC", higherIsBetter: true, rows: [{ name: "Qwen4-35B-A3B", score: 0.6 }, { name: "Small", score: 0.2 }] }],
    errors: {},
  };
  const small = { id: "hf.co/x/Small-GGUF:Q4_K_M", repo: "x/Small-GGUF", baseModel: null, source: "huggingface", fileBytes: 5e9, totalParamsB: 8, activeParamsB: null } as never;
  const splash = [
    { id: "splash:" + SPLASH_VIDEO_MODEL, model: SPLASH_VIDEO_MODEL, label: "Qwen4-35B-A3B", downloadGb: null },
    { id: "splash:x/Unranked-GGUF:Q4", model: "x/Unranked-GGUF:Q4", label: "Unranked", downloadGb: 10 },
  ];
  it("puanı olan Splash modeli puan sırasıyla girer, puanı olmayan girmez; hız tahmini yoktur", () => {
    const p8 = suggestPhases({ candidates: [small], ranking, bandwidth: 40e9, factor: 0.7, outputTokens: {}, contextOf: () => 16384, splash, contextTokens: 32768 }).find((p) => p.phase === "8")!;
    expect(p8.options.map((o) => o.id)).toEqual(["splash:" + SPLASH_VIDEO_MODEL, "ollama:hf.co/x/Small-GGUF:Q4_K_M"]);
    expect(p8.options[0]).toMatchObject({ runner: "splash", tokensPerSecond: null, maxContextTokens: 32768 });
  });
  it("üreten ve denetleyen kuralı Splash ile Ollama'daki aynı aileyi de yakalar", () => {
    expect(familyOfId("splash:" + SPLASH_VIDEO_MODEL)).toBe("qwen");
    expect(conflicts("splash:" + SPLASH_VIDEO_MODEL, "ollama:hf.co/unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_M")).toBe(true);
    expect(conflicts("splash:" + SPLASH_VIDEO_MODEL, "ollama:hf.co/x/Small-GGUF:Q4_K_M")).toBe(false);
  });
});
