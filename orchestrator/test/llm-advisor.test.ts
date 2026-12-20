// Ümit 2026-12-20: LLM önerisi. Sahte komutlar, sahte Hugging Face cevapları ve sahte bağımlılıklar; ağ, Ollama ya da gerçek
// model kullanılmaz.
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
import { allRoles, candidatePool, familyOf, REVIEWER_PHASES, selectByRules } from "../src/llm-advisor/select.js";
import { runLlmAdvisor, type AdvisorDeps } from "../src/llm-advisor/run.js";
import { acquireAdvisorLock, checkToolProbe, hasLocalSetup, settingsPatchFrom, versionChanges } from "../src/llm-advisor/wire.js";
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

describe("kurallı seçim", () => {
  it("yazan: yük aralığındaki en büyük; inceleyen: farklı aileden en büyük; tercüman: en küçük", () => {
    const sel = selectByRules([
      cand("gemma-12b", { baseModel: "google/gemma-4-12b", totalParamsB: 12, loadShare: 0.7, fileBytes: 7 * GB }),
      cand("gemma-9b", { baseModel: "google/gemma-4-9b", totalParamsB: 9, loadShare: 0.65, fileBytes: 6 * GB }),
      cand("qwen-9b", { baseModel: "Qwen/Qwen3.5-9B", totalParamsB: 9, loadShare: 0.62, fileBytes: 6 * GB }),
      cand("qwen-4b", { baseModel: "Qwen/Qwen3.5-4B", totalParamsB: 4, loadShare: 0.3, fileBytes: 3 * GB }),
      cand("tiny-1b", { baseModel: "Qwen/Qwen3.5-1B", totalParamsB: 1, loadShare: 0.1, fileBytes: 1 * GB }),
    ])!;
    expect(sel.assignments["phase:8"]).toBe("gemma-12b");
    expect(sel.assignments.main).toBe("gemma-12b");
    expect(sel.assignments["tier:strong"]).toBe("gemma-12b");
    for (const k of REVIEWER_PHASES) expect(sel.assignments[`phase:${k}`]).toBe("qwen-9b");
    expect(sel.assignments.translator).toBe("qwen-4b");
    expect(Object.keys(sel.assignments).sort()).toEqual(allRoles().sort());
    expect(sel.reasons["qwen-9b"]).toMatch(/farklı aileden/);
  });
  it("aralıkta aday yoksa sığan en büyük yazar; farklı aile yoksa yazandan farklı inceler; tek aday her şeyi yapar", () => {
    const a = selectByRules([cand("g-12b", { baseModel: "google/gemma-4-12b", totalParamsB: 12, loadShare: 0.5 }), cand("g-4b", { baseModel: "google/gemma-4-4b", totalParamsB: 4, loadShare: 0.3 })])!;
    expect(a.assignments["phase:8"]).toBe("g-12b");
    expect(a.assignments["phase:9"]).toBe("g-4b");
    expect(a.reasons["g-4b"]).toMatch(/farklı aile yok/);
    const one = selectByRules([cand("only")])!;
    expect(new Set(Object.values(one.assignments))).toEqual(new Set(["only"]));
    expect(selectByRules([])).toBeNull();
  });
  it("aile taban modelden, yoksa depo adından", () => {
    expect(familyOf(cand("x", { baseModel: "google/gemma-4-12b-it" }))).toBe("gemma");
    expect(familyOf(cand("unsloth/Qwen3.5-9B-GGUF", { baseModel: null }))).toBe("qwen");
  });
  it("havuz: kurulular önce, sonra en çok indirilenler, tavanla", () => {
    const many = Array.from({ length: 30 }, (_, i) => cand("h" + i, { downloads: i }));
    const got = candidatePool([...many, cand("inst", { source: "installed" })]);
    expect(got).toHaveLength(16);
    expect(got[0]!.id).toBe("inst");
    expect(got[1]!.id).toBe("h29");
  });
});

function fakeDeps(o: Partial<AdvisorDeps> & { installed?: Array<{ name: string; size: number }>; hf?: Candidate[] } = {}) {
  const log: string[] = [];
  const res: SystemResources = { os: "darwin", machine: "Apple M5, 16 GB", totalMemoryBytes: 16 * GB, modelMemoryBytes: 11.2 * GB, accelerator: "apple-gpu", estimated: true };
  const deps: AdvisorDeps = {
    readResources: async () => res,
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

/** Yazan V2 (büyük, aralıkta), inceleyen ve tercüman kurulu qwen. */
const V2 = "hf.co/x/V2-12B-GGUF:Q4_K_M";
const v2 = () => cand(V2, { fileBytes: 7 * GB, totalParamsB: 12, loadShare: 0.7, baseModel: "google/gemma-4-12b" });

describe("akış", () => {
  it("roller kurallarla; yeni model indirilir ve ölçülür; seçim için model indirilmez ya da çağrılmaz", async () => {
    const { deps, log } = fakeDeps({ installed: [{ name: "qwen:q6", size: 6 * GB }], hf: [v2()] });
    const r = await runLlmAdvisor(deps);
    expect(log.filter((l) => l.startsWith("pull:"))).toEqual(["pull:" + V2]);
    expect(r.assignments["phase:8"]).toBe("ollama:" + V2);
    expect(r.assignments["phase:9"]).toBe("ollama:qwen:q6");
    expect(r.assignments.translator).toBe("ollama:qwen:q6");
    expect(r.models.every((m) => m.tokensPerSecond === 14)).toBe(true);
  });
  it("kurulu model yoksa da seçim anında; yalnız seçilenler indirilir", async () => {
    const hf = [cand("hf.co/a/B-9B-GGUF:Q6_K", { loadShare: 0.65, baseModel: "Qwen/Qwen3.5-9B" }), cand("hf.co/a/C-12B-GGUF:Q4_K_M", { loadShare: 0.72, totalParamsB: 12, baseModel: "google/gemma-4-12b" })];
    const { deps, log } = fakeDeps({ hf });
    const r = await runLlmAdvisor(deps);
    expect(r.assignments["phase:8"]).toBe("ollama:hf.co/a/C-12B-GGUF:Q4_K_M");
    expect(r.assignments["phase:9"]).toBe("ollama:hf.co/a/B-9B-GGUF:Q6_K");
    expect(log.filter((l) => l.startsWith("pull:"))).toHaveLength(2);
  });
  it("disk yetmezse indirmeden önce görünür hata", async () => {
    const { deps, log } = fakeDeps({ hf: [cand("hf.co/a/C-12B-GGUF:Q4_K_M")], freeDiskBytes: async () => 1 * GB });
    await expect(runLlmAdvisor(deps)).rejects.toThrow(/Disk alanı yetmiyor/);
    expect(log.some((l) => l.startsWith("pull:"))).toBe(false);
  });
  it("araç çağıramayan model yalnız tercüman kalır; öteki rolleri uyarıyla atanmaz", async () => {
    const { deps } = fakeDeps({
      installed: [{ name: "qwen:q6", size: 6 * GB }],
      hf: [v2()],
      capabilities: async (m) => (m === "qwen:q6" ? ["completion"] : ["completion", "tools"]),
    });
    const r = await runLlmAdvisor(deps);
    expect(r.assignments["phase:9"]).toBeUndefined();
    expect(r.assignments.translator).toBe("ollama:qwen:q6");
    expect(r.warnings.join(";")).toMatch(/qwen:q6 araç çağıramıyor/);
  });
  it("etiketi araç destekleyen ama deneme çağrısını bozan model de yalnız tercüman kalır; neden uyarıda", async () => {
    const { deps } = fakeDeps({ installed: [{ name: "qwen:q6", size: 6 * GB }], hf: [v2()] });
    deps.probeTools = async (m) => (m === "qwen:q6" ? { ok: false, error: "araç çağırmadı" } : { ok: true });
    const r = await runLlmAdvisor(deps);
    expect(r.assignments["phase:9"]).toBeUndefined();
    expect(r.warnings.join(";")).toMatch(/qwen:q6: etiketi araç destekliyor ama deneme çağrısı başarısız \(araç çağırmadı\)/);
  });
  it("yüklenemeyen model hiçbir role atanmaz (tercüman dahil); neden uyarıda", async () => {
    const { deps } = fakeDeps({ installed: [{ name: "qwen:q6", size: 6 * GB }], hf: [v2()] });
    deps.measureSpeed = async (m) => (m === "qwen:q6" ? { ok: false, error: "HTTP 500" } : { ok: true, speed: { tokensPerSecond: 14, residentBytes: 7 * GB, contextLength: 16384 } });
    const r = await runLlmAdvisor(deps);
    expect(r.assignments.translator).toBeUndefined();
    expect(r.assignments["phase:9"]).toBeUndefined();
    expect(r.assignments["phase:8"]).toBe("ollama:" + V2);
    expect(r.warnings.join(";")).toMatch(/qwen:q6: yüklenemedi ya da ölçülemedi, hiçbir role atanmadı \(HTTP 500\)/);
  });
  it("Ollama'ya ulaşılamazsa görünür hata", async () => {
    const { deps } = fakeDeps({ listInstalled: async () => ({ ok: false, error: "ECONNREFUSED" }) });
    await expect(runLlmAdvisor(deps)).rejects.toThrow(/Ollama'ya ulaşılamadı/);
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
    expect(checkToolProbe([{ type: "text" }])).toBe("araç çağırmadı");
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
