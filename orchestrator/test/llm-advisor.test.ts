// Ümit 2026-12-20: LLM önerisi. Sahte komutlar, sahte Hugging Face cevapları ve sahte bağımlılıklar; ağ, Ollama ya da gerçek
// model kullanılmaz.
import { familyOfLocal } from "../../src/components/LlmAdvicePhaseCard.js";
import { describe, expect, it } from "vitest";
import { readSystemResources, parseNvidiaSmi, loadBandBytes, type SystemResources } from "../src/llm-advisor/resources.js";
import {
  hfCandidates,
  installedCandidates,
  isBaseModel,
  isBaseTemplate,
  parseParams,
  passesFilter,
  pickQuant,
  quantOf,
  type Candidate,
} from "../src/llm-advisor/candidates.js";
import { kvCacheBytes, parseGgufMetadata, RUNTIME_OVERHEAD_BYTES, shapeFromMetadata, type LayerShape, type ModelShape } from "../src/llm-advisor/memory.js";
import {
  bytesPerToken,
  CHECKS,
  estimateTokensPerSecond,
  familyOfId,
  pairViolations,
  PHASES,
  suggestPhases,
} from "../src/llm-advisor/select.js";
import { applyAdvisorPicks, rankedNamesOf, runAdvisorScan, type AdvisorDeps } from "../src/llm-advisor/run.js";
import type { RankingData } from "../src/llm-advisor/ranking.js";
import { acquireAdvisorLock, checkToolProbe, hasLocalSetup, phaseOutputTokensFrom, settingsPatchFrom, validNoTools, versionChanges } from "../src/llm-advisor/wire.js";
import { listOllamaModels } from "../src/ollama.js";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const GB = 1073741824;

describe("kaynaklar", () => {
  it("macOS: bellek ve wired sınırı yoksa %70 (tahmin)", async () => {
    const run = async (_c: string, a: string[]) => ({ "hw.memsize": "17179869184", "machdep.cpu.brand_string": "Apple M5", "iogpu.wired_limit_mb": "0" })[a[1]!] ?? "";
    const r = await readSystemResources({ run, os: "darwin" });
    expect(r.machine).toBe("Apple M5, 16 GB");
    expect(r.modelMemoryBytes).toBe(Math.floor(16 * GB * 0.7));
    expect(r.estimated).toBe(true);
  });
  it("macOS: kullanıcı wired sınırı koyduysa o, ölçülmüş sayılır", async () => {
    const run = async (_c: string, a: string[]) => ({ "hw.memsize": String(32 * GB), "machdep.cpu.brand_string": "Apple M4", "iogpu.wired_limit_mb": "28000" })[a[1]!] ?? "";
    const r = await readSystemResources({ run, os: "darwin" });
    expect(r.modelMemoryBytes).toBe(28000 * 1048576);
    expect(r.estimated).toBe(false);
  });
  it("Linux: nvidia-smi varsa en büyük kart; yoksa işlemci %60", async () => {
    expect(parseNvidiaSmi("RTX 4060, 8188\nRTX 4090, 24564\n")).toEqual({ name: "RTX 4090", bytes: 24564 * 1048576 });
    const gpu = await readSystemResources({ os: "linux", totalMemory: 64 * GB, run: async () => "RTX 4090, 24564\n" });
    expect(gpu.accelerator).toBe("nvidia-gpu");
    const cpu = await readSystemResources({ os: "linux", totalMemory: 32 * GB, run: async () => { throw new Error("yok"); } });
    expect(cpu.accelerator).toBe("cpu");
    expect(cpu.modelMemoryBytes).toBe(Math.floor(32 * GB * 0.6));
  });
  it("macOS ve Linux dışında görünür hata", async () => {
    await expect(readSystemResources({ os: "win32" })).rejects.toThrow(/yalnız macOS ve Linux/);
  });
});

describe("adaylar", () => {
  it("parametre okuma (yoğun ve MoE)", () => {
    expect(parseParams("Qwen3.5-9B-Kimi-k3-Distilled-GGUF")).toEqual({ totalB: 9, activeB: null });
    expect(parseParams("Mellum2.1-12B-A2.5B-Thinking-GGUF")).toEqual({ totalB: 12, activeB: 2.5 });
    expect(parseParams("gemma-4-E4B-GGUF").totalB).toBeNull();
  });
  it("süzgeç: yaş, indirme, etiket, görev", () => {
    const now = new Date("2026-12-20T00:00:00Z");
    const ok = { id: "a/Qwen3.5-9B-GGUF", downloads: 5000, lastModified: "2026-10-01T00:00:00Z", tags: ["gguf", "conversational"] };
    expect(passesFilter(ok, now)).toBe(true);
    expect(passesFilter({ ...ok, id: "a/Qwen-9B-Uncensored-GGUF" }, now)).toBe(false);
    expect(passesFilter({ ...ok, tags: ["abliteration"] }, now)).toBe(false);
    expect(passesFilter({ ...ok, downloads: 10 }, now)).toBe(false);
    expect(passesFilter({ ...ok, lastModified: "2024-01-01T00:00:00Z" }, now)).toBe(false);
    expect(passesFilter({ ...ok, cardData: { pipeline_tag: "text-to-image" } }, now)).toBe(false);
    expect(passesFilter({ ...ok, tags: ["gguf", "diffusion-single-file", "i2v"] }, now)).toBe(false);
    expect(passesFilter({ ...ok, tags: ["gguf"], cardData: { pipeline_tag: "text-generation" } }, now)).toBe(true);
  });
  it("kuant: bölünmüş ve mmproj dosyası yok sayılır; sığan en kaliteli seçilir", () => {
    expect(quantOf("m.Q6_K.gguf")).toBe("Q6_K");
    expect(quantOf("m-Q4_K_M-00001-of-00002.gguf")).toBeNull();
    // Ümit 2026-12-20 canlı hata: taslak model ana modelin kuantı sanıldı.
    expect(quantOf("dspark-DeepSeek-V4.1-Flash-1214-Q8_0.gguf")).toBeNull();
    expect(quantOf("mmproj-F16.gguf")).toBeNull();
    expect(quantOf("mmproj-Q8_0.gguf")).toBeNull();
    const files = [
      { path: "m.Q8_0.gguf", size: 9.5 * GB },
      { path: "m.Q6_K.gguf", size: 7.6 * GB },
      { path: "m.Q4_K_M.gguf", size: 5.8 * GB },
    ];
    expect(pickQuant(files, 8.4 * GB, 1.5 * GB)?.quant).toBe("Q4_K_M");
    expect(pickQuant(files, 9.2 * GB, 1.5 * GB)?.quant).toBe("Q6_K");
    expect(pickQuant(files, 5 * GB, 1.5 * GB)).toBeNull();
    // Bağlam belleği büyürse daha küçük kuanta iner.
    expect(pickQuant(files, 9.2 * GB, 3 * GB)?.quant).toBe("Q4_K_M");
  });
  it("Hugging Face: süzülen depoların ağacından aday; sığmayan ağaç okunmaz", async () => {
    const urls: string[] = [];
    const f = async (url: string) => {
      urls.push(url);
      if (url.includes("/resolve/main/")) return new Response(gguf(LLAMA8B), { status: 206 });
      const body = url.includes("/tree/")
        ? [{ type: "file", path: "x.Q4_K_M.gguf", size: 5 * GB }]
        : url.includes("sort=downloads&direction=-1&limit=100")
          ? [
              { id: "a/Good-9B-GGUF", downloads: 9000, lastModified: "2026-11-01T00:00:00Z", tags: ["conversational"] },
              { id: "a/Huge-70B-GGUF", downloads: 9000, lastModified: "2026-11-01T00:00:00Z", tags: ["conversational"] },
            ]
          : [];
      return new Response(JSON.stringify(body), { status: 200 });
    };
    const { candidates: c, dropped } = await hfCandidates(f, { min: 6 * GB, max: 8.4 * GB }, 11.2 * GB, 16384, new Date("2026-12-20"));
    expect(c.map((x) => x.id)).toEqual(["hf.co/a/Good-9B-GGUF:Q4_K_M"]);
    expect(dropped).toEqual([]);
    expect(c[0]!.extraBytes).toBe(2 * GB + RUNTIME_OVERHEAD_BYTES);
    expect(urls.some((u) => u.includes("Huge-70B") && u.includes("/tree/"))).toBe(false);
  });
  it("Hugging Face: başlığı okunamayan depo görünür listeye düşer", async () => {
    const f = async (url: string) => {
      if (url.includes("/resolve/main/")) return new Response("yok", { status: 401 });
      const body = url.includes("/tree/")
        ? [{ type: "file", path: "x.Q4_K_M.gguf", size: 5 * GB }]
        : url.includes("limit=100")
          ? [{ id: "a/Gated-9B-GGUF", downloads: 9000, lastModified: "2026-11-01T00:00:00Z", tags: ["conversational"] }]
          : [];
      return new Response(JSON.stringify(body), { status: 200 });
    };
    const r = await hfCandidates(f, { min: 6 * GB, max: 8.4 * GB }, 11.2 * GB, 16384, new Date("2026-12-20"));
    expect(r.candidates).toEqual([]);
    expect(r.dropped[0]).toContain("a/Gated-9B-GGUF (Hugging Face 401");
  });
  it("kurulu modeller: dosya + bağlam belleği üst sınıra sığanlar aday; yapısı bilinmeyen görünür elenir", () => {
    const shapes = infoMap([["qwen:q6", LLAMA8B_SHAPE], ["big", LLAMA8B_SHAPE], ["noinfo", null]]);
    const r = installedCandidates(
      [{ name: "qwen:q6", size: 6 * GB }, { name: "big", size: 6.5 * GB }, { name: "nosize" }, { name: "noinfo", size: 1 * GB }],
      shapes,
      { max: 8.6 * GB },
      11.2 * GB,
      16384,
    );
    expect(r.candidates.map((x) => x.id)).toEqual(["qwen:q6"]);
    expect(r.candidates[0]!.loadShare).toBeCloseTo((6 * GB + 2 * GB + RUNTIME_OVERHEAD_BYTES) / (11.2 * GB));
    expect(r.dropped).toEqual(["noinfo (Ollama model yapısını vermedi)"]);
  });
  it("ayardaki bağlamı desteklemeyen model görünür nedenle elenir; bilinmeyen bağlam geçer", () => {
    const short: ModelShape = { ...LLAMA8B_SHAPE, contextLength: 8192 };
    const unknown: ModelShape = { ...LLAMA8B_SHAPE, contextLength: null };
    const r = installedCandidates(
      [{ name: "old", size: 4 * GB }, { name: "nolen", size: 4 * GB }],
      infoMap([["old", short], ["nolen", unknown]]),
      { max: 8.4 * GB },
      11.2 * GB,
      16384,
    );
    expect(r.candidates.map((c) => c.id)).toEqual(["nolen"]);
    expect(r.dropped).toEqual(["old (en çok 8192 token bağlam destekliyor, ayar 16384)"]);
  });
});

const infoMap = (rows: Array<[string, ModelShape | null]>) =>
  new Map(rows.map(([n, shape]) => [n, { shape, template: "{{- range .Messages }}{{ .Content }}{{ end }}" }]));

describe("temel model (sohbet şablonu yok)", () => {
  it("Hugging Face: GGUF bilgisinde şablon yoksa süzgeçten geçmez; GGUF bilgisi hiç yoksa bilinmez, geçer", () => {
    const row = { id: "a/M-9B-GGUF", downloads: 9000, lastModified: "2026-11-01T00:00:00Z", tags: ["text-generation"] };
    const now = new Date("2026-12-20");
    expect(isBaseModel({ ...row, gguf: {} })).toBe(true);
    expect(passesFilter({ ...row, gguf: {} }, now)).toBe(false);
    expect(passesFilter({ ...row, gguf: { chat_template: "{% for m in messages %}" } }, now)).toBe(true);
    expect(passesFilter(row, now)).toBe(true);
  });
  it("kurulu model: şablon yalnız istemi geçiriyorsa temel model, görünür nedenle elenir", () => {
    expect(isBaseTemplate("{{ .Prompt }}")).toBe(true);
    expect(isBaseTemplate("  ")).toBe(true);
    expect(isBaseTemplate(null)).toBe(false);
    expect(isBaseTemplate("{{ .System }}{{ .Prompt }}")).toBe(false);
    const r = installedCandidates(
      [{ name: "base", size: 4 * GB }],
      new Map([["base", { shape: LLAMA8B_SHAPE, template: "{{ .Prompt }}" }]]),
      { max: 8.4 * GB },
      11.2 * GB,
      16384,
    );
    expect(r.candidates).toEqual([]);
    expect(r.dropped).toEqual(["base (sohbet şablonu yok: temel model)"]);
  });
});

/** Llama 3 8B yapısı: 32 katman, 8 KV başı, 128 boyutlu baş → 16K bağlamda 2 GB KV. */
const LLAMA8B: Record<string, unknown> = {
  "general.architecture": "llama",
  "llama.block_count": 32,
  "llama.attention.head_count": 32,
  "llama.attention.head_count_kv": 8,
  "llama.embedding_length": 4096,
  "llama.context_length": 131072,
};
const layersOf = (n: number, l: Partial<LayerShape> = {}): LayerShape[] =>
  Array.from({ length: n }, () => ({ kvHeads: 8, keyLength: 128, valueLength: 128, window: null, ...l }));
const LLAMA8B_SHAPE: ModelShape = { architecture: "llama", layers: layersOf(32), contextLength: 131072 };

/** Testte GGUF v3 başlığı üretir: sayılar u32, metinler string; ardından büyük bir metin dizisi (tokenizer gibi). */
function gguf(meta: Record<string, unknown>, extraTokens = 0): Uint8Array {
  const parts: number[] = [];
  const u32 = (n: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); parts.push(...b); };
  const u64 = (n: number) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(n), true); parts.push(...b); };
  const str = (t: string) => { const e = new TextEncoder().encode(t); u64(e.length); parts.push(...e); };
  const entries = Object.entries(meta);
  u32(0x46554747); u32(3); u64(0); u64(entries.length + (extraTokens > 0 ? 1 : 0));
  if (extraTokens > 0) {
    str("tokenizer.ggml.tokens"); u32(9); u32(8); u64(extraTokens);
    for (let i = 0; i < extraTokens; i++) str(`tok${i}`);
  }
  for (const [k, v] of entries) {
    str(k);
    if (typeof v === "string") { u32(8); str(v); } else { u32(4); u32(v as number); }
  }
  return new Uint8Array(parts);
}

describe("bellek (bağlam belleği)", () => {
  it("GGUF başlığından yapı ve 16K bağlamda KV belleği", () => {
    const { meta, complete } = parseGgufMetadata(gguf(LLAMA8B, 50));
    expect(complete).toBe(true);
    const s = shapeFromMetadata(meta);
    expect(s).toEqual(LLAMA8B_SHAPE);
    expect(kvCacheBytes(s!, 16384)).toBe(2 * GB);
    expect(kvCacheBytes(s!, 32768)).toBe(4 * GB);
  });
  it("yarım başlık: tamamlanmadı der, okunan anahtarlar korunur", () => {
    const full = gguf(LLAMA8B);
    const { meta, complete } = parseGgufMetadata(full.subarray(0, full.length - 3));
    expect(complete).toBe(false);
    expect(meta["general.architecture"]).toBe("llama");
  });
  it("KV başı yoksa dikkat başı; anahtar boyu yoksa gömme / baş; katman başına dizi o katmanın değeri", () => {
    const s = shapeFromMetadata({ "general.architecture": "x", "x.block_count": 2, "x.attention.head_count": [4, 8], "x.embedding_length": 1024 });
    expect(s!.layers).toEqual([
      { kvHeads: 4, keyLength: 256, valueLength: 256, window: null },
      { kvHeads: 8, keyLength: 128, valueLength: 128, window: null },
    ]);
    expect(shapeFromMetadata({ "general.architecture": "x" })).toBeNull();
  });
  it("kayan pencereli katman (Gemma 4 düzeni): pencere kadar token ve kendi baş boyu", () => {
    const pattern = Array.from({ length: 48 }, (_, i) => i % 6 !== 5);
    const s = shapeFromMetadata({
      "general.architecture": "gemma4",
      "gemma4.block_count": 48,
      "gemma4.attention.head_count": 16,
      "gemma4.attention.head_count_kv": pattern.map((p) => (p ? 8 : 1)),
      "gemma4.attention.key_length": 512,
      "gemma4.attention.value_length": 512,
      "gemma4.attention.key_length_swa": 256,
      "gemma4.attention.value_length_swa": 256,
      "gemma4.attention.sliding_window": 1024,
      "gemma4.attention.sliding_window_pattern": pattern,
    })!;
    // 40 pencereli katman: 8 × 512 × 1024 × 2; 8 tam katman: 1 × 1024 × 16384 × 2.
    expect(kvCacheBytes(s, 16384)).toBe(40 * 8 * 512 * 1024 * 2 + 8 * 1 * 1024 * 16384 * 2);
    // Gemma 3 düzeni dosyada yok: llama.cpp'deki gibi her 6. katman tam.
    const g3 = shapeFromMetadata({ "general.architecture": "gemma3", "gemma3.block_count": 12, "gemma3.attention.head_count": 8, "gemma3.attention.head_count_kv": 4, "gemma3.attention.key_length": 256, "gemma3.attention.sliding_window": 1024 })!;
    expect(g3.layers.filter((l) => l.window === null).length).toBe(2);
    // Karma model: her 4. katman bağlam tutar.
    const hybrid = shapeFromMetadata({ "general.architecture": "qwen35", "qwen35.block_count": 33, "qwen35.attention.head_count": 16, "qwen35.attention.head_count_kv": 4, "qwen35.attention.key_length": 256, "qwen35.full_attention_interval": 4 })!;
    expect(hybrid.layers.length).toBe(8);
    // Pencere düzeni ne dosyada ne bilinen listede: hepsi tam bağlam (güvenli taraf).
    const noPattern = shapeFromMetadata({ "general.architecture": "g", "g.block_count": 2, "g.attention.head_count": 1, "g.attention.key_length": 4, "g.attention.sliding_window": 8 })!;
    expect(noPattern.layers.every((l) => l.window === null)).toBe(true);
  });
  it("GGUF olmayan dosya görünür hata", () => {
    expect(() => parseGgufMetadata(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).toThrow("GGUF değil");
  });
});

const cand = (id: string, o: Partial<Candidate> = {}): Candidate => ({
  id,
  source: "huggingface",
  repo: id,
  quant: "Q4_K_M",
  fileBytes: 6 * GB,
  totalParamsB: 9,
  activeParamsB: null,
  downloads: 1000,
  lastModified: null,
  baseModel: null,
  extraBytes: 2.5 * GB,
  loadShare: 0.68,
  ...o,
});

const GEMMA = "hf.co/x/Gemma-4-12B-GGUF:Q4_K_M";
const QWEN = "qwen3.5:9b";
const gemma = () => cand(GEMMA, { repo: "x/Gemma-4-12B-GGUF", fileBytes: 7 * GB, totalParamsB: 12, loadShare: 0.7 });
const qwen = () => cand(QWEN, { repo: QWEN, source: "installed", fileBytes: 6 * GB, totalParamsB: 9, loadShare: 0.6 });
const EMPTY_RANKING: RankingData = { metrics: [], errors: {} };
/** Her rol ölçüsünde verilen adlar (puanı olmayan model listeye girmez); sıra = puan sırası. */
const intel = (...names: string[]): RankingData => ({
  // Her rolün yetenek ölçüsünde aynı sıra (liste yalnız fazın işini ölçen puanla dolar).
  metrics: ["aa.frontiercode", "aa.terminalbench", "reviewbench.f1", "aa.briefcase", "aa.gdppdf", "baxbench.secpass", "aa.intelligence"].map((id) => ({
    id,
    label: id,
    higherIsBetter: true,
    rows: names.map((name, i) => ({ name, score: 100 - i })),
  })),
  errors: {},
});
const RANK = intel("Gemma 4 12B", "Qwen3.5 9B");
const L = (id: string) => "ollama:" + id;

describe("kural: üreten model kendi işini denetleyemez", () => {
  it("aynı model ya da iki yerel modelin aynı ailesi çiğner; kapalıda farklı model yeter", () => {
    expect(pairViolations({ "8": L(GEMMA), "9": L(GEMMA) })).toHaveLength(1);
    expect(pairViolations({ "8": L(GEMMA), "9": L("hf.co/y/gemma-4-4b-it-GGUF:Q6_K") })[0]).toMatch(/ikisi de gemma ailesinden/);
    expect(pairViolations({ "8": L(GEMMA), "9": L(QWEN) })).toEqual([]);
    expect(pairViolations({ "8": "claude-opus-5-5", "9": "claude-sonnet-5-5" })).toEqual([]);
    expect(pairViolations({ "8": "claude-opus-5-5", "9": "claude-opus-5-5" })[0]).toMatch(/Faz 9 \(Risk İncelemesi\), Faz 8/);
    expect(pairViolations({ "8": L(GEMMA), "9": "claude-opus-5-5" })).toEqual([]);
    // Denetim ilişkisi olmayan fazlar aynı modeli kullanabilir.
    expect(pairViolations({ "8": L(GEMMA), "4": L(GEMMA), "1": L(QWEN), "3": L(QWEN) })).toEqual([]);
  });
  it("aile kimlikten: yerelde ad parçasının ilk kelimesi, kapalıda kimliğin kendisi", () => {
    expect(familyOfId(L(GEMMA))).toBe("gemma");
    expect(familyOfId(L(QWEN))).toBe("qwen");
    expect(familyOfId("claude-opus-5-5")).toBe("claude-opus-5-5");
  });
  it("ince ayarlı sürümün ailesi adın içinden bulunur; arayüz aynı sonucu verir", () => {
    const cases: Array<[string, string]> = [
      ["llama:swift-qwen4-35b-a3b", "qwen"],
      ["llama:qwen4-cyber-v4", "qwen"],
      ["llama:concise-nemochonk-95b", "mistral"],
      ["llama:mistral-5-nano", "mistral"],
      ["llama:gemma4-26b", "gemma"],
      ["llama:aday-minicpm", "minicpm"],
      ["llama:aday-cascade", "nemotron"],
      ["llama:qwen4-opus-distill", "qwen"],
      ["ollama:hf.co/unsloth/Inkling-2-Mini-GGUF:Q8_0", "inkling"],
      ["ollama:hf.co/x/Small-GGUF:Q4_K_M", "small"],
      ["ollama:hf.co/qwenfan/Small-GGUF:Q4_K_M", "small"],
    ];
    for (const [id, fam] of cases) {
      expect(familyOfId(id), id).toBe(fam);
      expect(familyOfLocal(id), id).toBe(fam);
    }
    expect(pairViolations({ "8": "llama:swift-qwen4-35b-a3b", "13": "llama:qwen4-cyber-v4" })[0]).toMatch(/ikisi de qwen ailesinden/);
    expect(pairViolations({ "8": "llama:swift-qwen4-35b-a3b", "13": "llama:concise-nemochonk-95b" })).toEqual([]);
  });
  it("hiçbir faz hem üretici hem denetleyici değil: kural iki farklı modelle her zaman sağlanabilir", () => {
    const checkers = new Set(Object.keys(CHECKS));
    const producers = new Set(Object.values(CHECKS).flat());
    expect([...checkers].filter((c) => producers.has(c as never))).toEqual([]);
    for (const k of Object.keys(PHASES)) expect(PHASES[k as keyof typeof PHASES].description.length).toBeGreaterThan(0);
  });
});

describe("faz önerileri", () => {
  it("rol puanı sıralamadan; fazın işini ölçmeyen puan (genel zekâ) listeye sokmaz; puanın kaynağı yazılır", () => {
    const ranking: RankingData = {
      metrics: [
        { id: "aa.frontiercode", label: "FC", higherIsBetter: true, rows: [{ name: "Qwen3.5 9B", score: 0.4 }, { name: "Other", score: 0.2 }] },
        { id: "aa.intelligence", label: "GZ", higherIsBetter: true, rows: [{ name: "Gemma 4 12B", score: 30 }, { name: "X", score: 40 }] },
      ],
      errors: {},
    };
    const phases = suggestPhases({ candidates: [gemma(), qwen(), cand("hf.co/z/Unknown-7B-GGUF:Q4_K_M")], ranking, bandwidth: null, factor: 0.7, outputTokens: {}, contextOf: () => 16384 });
    const p8 = phases.find((p) => p.phase === "8")!;
    expect(p8.options[0]!.id).toBe(L(QWEN));
    expect(p8.options[0]!.score).toBe(1);
    expect(p8.options[0]!.scoreSources).toEqual([{ label: "FC", value: 0.4 }]);
    expect(p8.options).toHaveLength(1);
  });
  it("saniyede token = bellek hızı × oran ÷ token başına bayt; MoE'de çalışan pay; süre = token ÷ hız", () => {
    expect(bytesPerToken({ fileBytes: 20 * GB, totalParamsB: 35, activeParamsB: 3.5 })).toBeCloseTo(2 * GB);
    expect(estimateTokensPerSecond({ fileBytes: 10e9, totalParamsB: 12, activeParamsB: null }, 400e9, 0.7)).toBeCloseTo(28);
    expect(estimateTokensPerSecond({ fileBytes: 10e9, totalParamsB: 12, activeParamsB: null }, null, 0.7)).toBeNull();
    const phases = suggestPhases({ candidates: [cand("m", { fileBytes: 10e9, totalParamsB: 12 })], ranking: intel("m"), bandwidth: 400e9, factor: 0.7, outputTokens: { "8": 16800 }, contextOf: (c) => (c.id === "m" ? 65536 : 16384) });
    // Her seçenek bu bilgisayarda sığdığı en uzun bağlamı taşır (tek yanıtın en çok yazabileceği token da odur).
    expect(phases.find((p) => p.phase === "8")!.options[0]!.maxContextTokens).toBe(65536);
    const o = phases.find((p) => p.phase === "8")!.options[0]!;
    expect(o.minutes).toBeCloseTo(16800 / 28 / 60);
    expect(phases.find((p) => p.phase === "11")!.options[0]!.minutes).toBeNull();
  });
  it("seçenekler önce her ailenin en iyisi (denetleyen faza çakışmayan seçenek kalır)", () => {
    const many = [1, 2, 3, 4, 5, 6].map((i) => cand(`hf.co/x/Gemma-${i}B-GGUF:Q4_K_M`, { totalParamsB: 20 - i }));
    const phases = suggestPhases({ candidates: [...many, qwen()], ranking: intel(...[1, 2, 3, 4, 5, 6].map((i) => `Gemma ${i}B`), "Qwen3.5 9B"), bandwidth: null, factor: 0.7, outputTokens: {}, contextOf: () => 16384 });
    expect(phases.find((p) => p.phase === "9")!.options.map((o) => o.family)).toContain("qwen");
  });
  it("sıralamadan aramaya giden adlar: her ölçünün ilk 15'i, yönüne göre", () => {
    const names = rankedNamesOf({
      metrics: [{ id: "h", label: "", higherIsBetter: false, rows: Array.from({ length: 20 }, (_, i) => ({ name: "m" + i, score: i })) }],
      errors: {},
    });
    expect(names).toHaveLength(15);
    expect(names[0]).toBe("m0");
  });
});

function fakeDeps(o: Partial<AdvisorDeps> & { installed?: Array<{ name: string; size: number }>; hf?: Candidate[] } = {}) {
  const log: string[] = [];
  const res: SystemResources = { os: "darwin", machine: "Apple M5, 16 GB", totalMemoryBytes: 16 * GB, modelMemoryBytes: 11.2 * GB, accelerator: "apple-gpu", estimated: true };
  const deps: AdvisorDeps = {
    readResources: async () => res,
    measureBandwidth: async () => 150e9,
    fetchRanking: async () => RANK,
    speedFactor: async () => null,
    phaseOutputTokens: async () => ({}),
    listInstalled: async () => ({ ok: true, models: o.installed ?? [] }),
    hfCandidates: async () => ({ candidates: o.hf ?? [], dropped: [] }),
    // 4 KV başı: 16K bağlamda 1 GB; 6 GB'lık kurulu model 8,4 GB sınırına sığar.
    installedInfo: async () => ({ shape: { ...LLAMA8B_SHAPE, layers: layersOf(32, { kvHeads: 4 }) }, template: "{{ .System }} {{ .Prompt }}" }),
    contextTokens: () => 16384,
    measureSpeed: async (m) => {
      log.push("measure:" + m);
      return { ok: true, speed: { tokensPerSecond: 14, residentBytes: 7 * GB, contextLength: 16384 } };
    },
    pull: async (m) => {
      log.push("pull:" + m);
      return null;
    },
    capabilities: async () => ["completion", "tools"],
    freeDiskBytes: async () => 500 * GB,
    progress: () => undefined,
    ...o,
  };
  return { deps, log, res };
}

describe("akış", () => {
  it("tarama hiçbir şey indirmez ya da ölçmez; hiçbir modeli kendisi seçmez; hız tahmini verir", async () => {
    const { deps, log } = fakeDeps({ installed: [{ name: QWEN, size: 6 * GB }], hf: [gemma()] });
    const scan = await runAdvisorScan(deps);
    expect(log).toEqual([]);
    // Ümit: "benim yerime seçmesin" — tarama hiçbir modeli kendisi seçmez.
    expect("picks" in scan).toBe(false);
    expect(scan.speedFactor).toBe(0.7);
    expect(scan.speedFactorMeasured).toBe(false);
    expect(scan.phases.find((p) => p.phase === "8")!.options[0]!.tokensPerSecond).toBeCloseTo((150e9 * 0.7) / (7 * GB));
    // Kayıt olmayan fazda başlangıç değeri, kayıt olanda kullanıcının kendi ortancası.
    expect(scan.phases.find((p) => p.phase === "8")!.outputTokens).toBe(15247);
  });
  it("kullanıcının kendi kaydı ve ölçülmüş oran taramaya geçer; sıralama kaynağı okunamazsa görünür uyarı", async () => {
    const { deps } = fakeDeps({
      hf: [gemma()],
      speedFactor: async () => 0.55,
      phaseOutputTokens: async () => ({ "8": 9000 }),
      fetchRanking: async () => ({ metrics: [], errors: { BaxBench: "HTTP 500" } }),
    });
    const scan = await runAdvisorScan(deps);
    expect(scan.speedFactor).toBe(0.55);
    expect(scan.speedFactorMeasured).toBe(true);
    expect(scan.phases.find((p) => p.phase === "8")!.outputTokens).toBe(9000);
    expect(scan.warnings.join(";")).toMatch(/Sıralama kaynağı okunamadı: BaxBench \(HTTP 500\)/);
    expect(scan.warnings.join(";")).toMatch(/Hiçbir sıralama kaynağı okunamadı; puanı olmayan model önerilmediği/);
  });
  it("bellek hızı ölçülemezse tahmin yazılmaz, neden uyarıda", async () => {
    const { deps } = fakeDeps({ hf: [gemma()], measureBandwidth: async () => { throw new Error("işçi düştü"); } });
    const scan = await runAdvisorScan(deps);
    expect(scan.bandwidth).toBeNull();
    expect(scan.phases[0]!.options[0]!.tokensPerSecond).toBeNull();
    expect(scan.warnings.join(";")).toMatch(/Bellek hızı ölçülemedi.*işçi düştü/);
  });
  it("uygulama: yalnız seçilen ve kurulu olmayan model iner; seçilmeyen faz atamada yok", async () => {
    const { deps, log } = fakeDeps({ installed: [{ name: QWEN, size: 6 * GB }], hf: [gemma()] });
    const scan = await runAdvisorScan(deps);
    const r = await applyAdvisorPicks(deps, scan, { "8": L(GEMMA), "9": L(QWEN), main: L(GEMMA), "tier:strong": L(GEMMA), translator: L(QWEN) });
    expect(log.filter((l) => l.startsWith("pull:"))).toEqual(["pull:" + GEMMA]);
    expect(r.assignments["phase:8"]).toBe(L(GEMMA));
    expect(r.assignments["phase:9"]).toBe(L(QWEN));
    expect(r.assignments["phase:4"]).toBeUndefined();
    // Roller kendi adımında seçilir; seçilmeyen rol atamada yok (eski ayar kalır).
    expect(r.assignments.main).toBe(L(GEMMA));
    expect(r.assignments["tier:strong"]).toBe(L(GEMMA));
    expect(r.assignments["tier:balanced"]).toBeUndefined();
    expect(r.assignments.translator).toBe(L(QWEN));
    expect(r.models.find((m) => m.id === GEMMA)!.phases).toEqual(["Faz 8", "Güçlü katman", "Main"]);
    // Ölçülen hız ÷ formül = yeni oran (iki modelin ortancası).
    const ratio = (fb: number) => 14 / (150e9 / fb);
    expect(r.speedFactor).toBeCloseTo((ratio(7 * GB) + ratio(6 * GB)) / 2);
  });
  it("kuralı çiğneyen seçim hiçbir şey indirmeden görünür hatayla reddedilir", async () => {
    const { deps, log } = fakeDeps({ hf: [gemma()] });
    const scan = await runAdvisorScan(deps);
    await expect(applyAdvisorPicks(deps, scan, { "8": L(GEMMA), "9": L(GEMMA) })).rejects.toThrow(/üreten model kendi işini denetleyemez/);
    expect(log).toEqual([]);
  });
  it("kapalı model olduğu gibi yazılır; seçilmeyen rollere dokunulmaz", async () => {
    const { deps, log } = fakeDeps({ installed: [{ name: QWEN, size: 6 * GB }] });
    const scan = await runAdvisorScan(deps);
    const r = await applyAdvisorPicks(deps, scan, { "8": "claude-opus-5-5", "9": L(QWEN) });
    expect(r.assignments["phase:8"]).toBe("claude-opus-5-5");
    expect(r.assignments.main).toBeUndefined();
    expect(log.some((l) => l.startsWith("pull:"))).toBe(false);
  });
  it("Splash kurulamazsa neden uyarıda görünür, tarama Ollama seçenekleriyle sürer; Splash seçimi indirilmez, uyarı yazılır", async () => {
    const { deps, log } = fakeDeps({ hf: [gemma()] });
    deps.splashModels = async () => ({ models: [], warning: "Splash kurulamadı: brew install çıkış kodu 1" });
    const scan = await runAdvisorScan(deps);
    expect(scan.warnings).toContain("Splash kurulamadı: brew install çıkış kodu 1");
    const r = await applyAdvisorPicks(deps, scan, { "8": "splash:unsloth/Qwen4-35B-A3B-GGUF:UD-IQ4_XS" });
    expect(r.assignments["phase:8"]).toBe("splash:unsloth/Qwen4-35B-A3B-GGUF:UD-IQ4_XS");
    expect(r.assignments.main).toBeUndefined();
    expect(r.warnings.some((w) => w.includes("Splash"))).toBe(false);
    expect(r.models.find((m) => m.runner === "splash")).toMatchObject({ phases: ["Faz 8"] });
    expect(log.some((l) => l.startsWith("pull:"))).toBe(false);
  });
  it("taramada olmayan model görünür hata (yeniden tarama istenir)", async () => {
    const { deps } = fakeDeps({ hf: [gemma()] });
    const scan = await runAdvisorScan(deps);
    await expect(applyAdvisorPicks(deps, scan, { "8": L("baska:model") })).rejects.toThrow(/Taramada olmayan model/);
  });
  it("disk yetmezse indirmeden önce görünür hata", async () => {
    const { deps, log } = fakeDeps({ hf: [gemma()], freeDiskBytes: async () => 1 * GB });
    const scan = await runAdvisorScan(deps);
    await expect(applyAdvisorPicks(deps, scan, { "8": L(GEMMA) })).rejects.toThrow(/Disk alanı yetmiyor/);
    expect(log.some((l) => l.startsWith("pull:"))).toBe(false);
  });
  it("araç çağıramayan ya da deneme çağrısını bozan model faza atanmaz; neden uyarıda", async () => {
    const { deps } = fakeDeps({ installed: [{ name: QWEN, size: 6 * GB }], hf: [gemma()], capabilities: async (m) => (m === QWEN ? ["completion"] : ["completion", "tools"]) });
    deps.probeTools = async (m) => (m === GEMMA ? { ok: false, error: "araç çağırmadı" } : { ok: true });
    const scan = await runAdvisorScan(deps);
    const r = await applyAdvisorPicks(deps, scan, { "8": L(GEMMA), "9": L(QWEN) });
    expect(r.assignments["phase:8"]).toBeUndefined();
    expect(r.assignments["phase:9"]).toBeUndefined();
    expect(r.assignments.translator).toBeUndefined();
    expect(r.warnings.join(";")).toMatch(/Gemma-4-12B-GGUF:Q4_K_M: araç çağıramadı: denemede araç çağırmadı\. Ollama bu modelin araç çağrısını okuyamıyor\. Fazlar araçla dosya yazdığı için Faz 8 bu modeli alamadı/);
    expect(r.warnings.join(";")).toMatch(/qwen3.5:9b: Ollama bu model için araç desteği bildirmiyor\. Fazlar araçla dosya yazdığı için Faz 9 bu modeli alamadı/);
    // Atanamayan fazlar yeniden seçim için döner; yalnız denemede başarısız olan kayda geçer (etiketsiz model ayrıca denenmedi).
    expect(r.unassigned.map((u) => [u.model, u.phases])).toEqual([[L(GEMMA), ["8"]], [L(QWEN), ["9"]]]);
    expect(r.noTools).toEqual([GEMMA]);
  });
  it("yüklenemeyen model hiçbir faza atanmaz (tercüman dahil); neden uyarıda", async () => {
    const { deps } = fakeDeps({ installed: [{ name: QWEN, size: 6 * GB }], hf: [gemma()] });
    deps.measureSpeed = async (m) => (m === QWEN ? { ok: false, error: "HTTP 500" } : { ok: true, speed: { tokensPerSecond: 14, residentBytes: 7 * GB, contextLength: 16384 } });
    const scan = await runAdvisorScan(deps);
    const r = await applyAdvisorPicks(deps, scan, { "8": L(GEMMA), "9": L(QWEN), translator: L(QWEN) });
    expect(r.assignments.translator).toBeUndefined();
    expect(r.assignments["phase:9"]).toBeUndefined();
    expect(r.assignments["phase:8"]).toBe(L(GEMMA));
    expect(r.warnings.join(";")).toMatch(/qwen3.5:9b: model yüklenemedi \(HTTP 500\)\. Faz 9, Tercüman bu modeli alamadı/);
    expect(r.unassigned).toEqual([{ model: L(QWEN), phases: ["9", "translator"], reason: "model yüklenemedi (HTTP 500)" }]);
    expect(r.noTools).toEqual([]);
  });
  it("araç çağıramadığı kayıtlı model taramada önerilmez ve neden uyarıda yazar", async () => {
    const { deps } = fakeDeps({ hf: [gemma()] });
    deps.noToolModels = async () => [GEMMA];
    const scan = await runAdvisorScan(deps);
    expect(scan.candidates.some((c) => c.id === GEMMA)).toBe(false);
    expect(scan.notes.join(";")).toMatch(/araç çağıramadılar.*Gemma-4-12B-GGUF:Q4_K_M/);
  });
  it("araç kaydı Ollama sürümü ya da model dosyası değişince geçersizdir", () => {
    const rec = { ollama: "0.30.1", models: { a: "d1", b: null, gone: "d9" } };
    expect(validNoTools(rec, "0.30.2", [])).toEqual([]);
    expect(validNoTools(rec, "0.30.1", [{ name: "a", digest: "d2" }, { name: "b", digest: "x" }])).toEqual(["b", "gone"]);
    expect(validNoTools(rec, "0.30.1", [{ name: "a", digest: "d1" }])).toEqual(["a", "b", "gone"]);
  });
  it("Ollama'ya ulaşılamazsa tarama görünür hatayla durur", async () => {
    const { deps } = fakeDeps({ listInstalled: async () => ({ ok: false, error: "ECONNREFUSED" }) });
    await expect(runAdvisorScan(deps)).rejects.toThrow(/Ollama'ya ulaşılamadı/);
  });
});

describe("süre kaydı", () => {
  it("ortak kayıttan faz başına üretilen tokenin ortancası; kaydı olmayan faz yok", () => {
    const got = phaseOutputTokensFrom([
      { phase: 8, output_tokens: 1000 },
      { phase: 8, output_tokens: 3000 },
      { phase: 8, output_tokens: 2000 },
      { phase: 9 },
      { phase: 6, output_tokens: 50 },
    ]);
    expect(got).toEqual({ "8": 2000 });
  });
});

describe("ayarlara yazma", () => {
  it("atamalar ayar yamasına; atanmayan alan yamada yok", () => {
    const p = settingsPatchFrom({ "phase:8": "ollama:v2", "phase:9": "ollama:qwen", translator: "ollama:qwen", "tier:strong": "ollama:qwen" });
    expect(p).toEqual({ phase_models: { "8": "ollama:v2", "9": "ollama:qwen" }, translator: "ollama:qwen", model_tiers: { strong: "ollama:qwen" } });
  });
  it("ilk açılış: kullanıcı yerel modelleri kendisi ayarladıysa kendiliğinden koşmaz", () => {
    expect(hasLocalSetup(null)).toBe(false);
    expect(hasLocalSetup({ main: "claude-opus-5-5" })).toBe(false);
    expect(hasLocalSetup({ main: "claude-opus-5-5", phase_models: { "8": "ollama:v2" } })).toBe(true);
    // Eski Magnitude kimliği artık yerel kurulum sayılmaz (Magnitude kaldırıldı).
    expect(hasLocalSetup({ translator: "hf:a/b/c.gguf" })).toBe(false);
  });
});

describe("yük aralığı", () => {
  it("%60–75", () => {
    const r = { modelMemoryBytes: 10 * GB } as SystemResources;
    expect(loadBandBytes(r)).toEqual({ min: Math.floor(6 * GB), max: Math.floor(7.5 * GB) });
  });
});

describe("kilit", () => {
  it("boşsa alınır; yaşayan süreç tutuyorsa alınmaz; ölü sürecin kilidi devralınır", async () => {
    const dir = await mkdtemp(join(tmpdir(), "advisor-lock-"));
    const p = join(dir, "llm-advisor.lock");
    expect(await acquireAdvisorLock(p)).toBe(true);
    expect(await readFile(p, "utf-8")).toBe(String(process.pid));
    expect(await acquireAdvisorLock(p)).toBe(false);
    await writeFile(p, "999999");
    expect(await acquireAdvisorLock(p)).toBe(true);
    await writeFile(p, "");
    expect(await acquireAdvisorLock(p)).toBe(true);
  });
});

describe("sürüm kaydı", () => {
  it("Ollama listesinden dosya özeti okunur", async () => {
    const f = async () => new Response(JSON.stringify({ models: [{ name: "m:q4", size: 1, digest: "abc123def4567890" }, { name: "n" }] }), { status: 200 });
    const r = await listOllamaModels("http://x", { fetchImpl: f });
    expect(r.ok && r.models.map((m) => m.digest ?? null)).toEqual(["abc123def4567890", null]);
  });
  it("önceki koşudaki sürümü değişen model uyarı verir; yeni ya da özeti bilinmeyen vermez", () => {
    const prev = { a: "111111111111aaaa", b: "222222222222bbbb" };
    const w = versionChanges(prev, [
      { id: "a", digest: "999999999999ffff" },
      { id: "b", digest: "222222222222bbbb" },
      { id: "c", digest: "333333333333cccc" },
      { id: "a2", digest: null },
    ]);
    expect(w).toEqual(["a: sürüm değişti (111111111111 → 999999999999); davranışı eskisinden farklı olabilir"]);
  });
});

describe("araç denemesi", () => {
  it("doğru araç ve girdi geçer; çağrı yoksa, yanlış araçsa ya da girdi bozuksa neden yazılır", () => {
    expect(checkToolProbe([{ type: "text" }, { type: "tool_use", name: "get_weather", input: { city: "Paris" } }])).toBeNull();
    expect(checkToolProbe([{ type: "text" }])).toBe("araç çağırmadı (durma nedeni: bilinmiyor)");
    expect(checkToolProbe([{ type: "text" }], "end_turn")).toBe("araç çağırmadı (durma nedeni: end_turn)");
    // Ollama boş yanıtta content null döndürebiliyor: çökme değil, görünür neden.
    expect(checkToolProbe(null, "max_tokens")).toBe("boş yanıt (durma nedeni: max_tokens)");
    expect(checkToolProbe([])).toBe("boş yanıt (durma nedeni: bilinmiyor)");
    expect(checkToolProbe([{ type: "tool_use", name: "search", input: {} }])).toBe("yanlış araç: search");
    expect(checkToolProbe([{ type: "tool_use", name: "get_weather", input: { location: "Paris" } }])).toMatch(/^girdi bozuk/);
  });
});

describe("bölünmüş kuant", () => {
  it("bir kuantın bölünmüş dosyası varsa o kuant alınmaz (Ollama indiremez); yardımcı dosya kuant sayılmaz", () => {
    const files = [
      { path: "Q8_0/M-Q8_0-00001-of-00002.gguf", size: 50 * GB },
      { path: "Q8_0/M-Q8_0-00002-of-00002.gguf", size: 50 * GB },
      { path: "M-Q8_0.gguf", size: 8 * GB },
      { path: "dspark-M-Q6_K.gguf", size: 6 * GB },
      { path: "M-Q4_K_M.gguf", size: 5 * GB },
    ];
    expect(pickQuant(files, 9 * GB, 0)).toEqual({ quant: "Q4_K_M", bytes: 5 * GB });
    expect(pickQuant(files.slice(0, 4), 9 * GB, 0)).toBeNull();
  });
});
