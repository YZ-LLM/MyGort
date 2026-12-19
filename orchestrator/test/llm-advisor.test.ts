// Ümit 2026-12-20: LLM önerisi. Sahte komutlar, sahte Hugging Face cevapları ve sahte bağımlılıklar; ağ, Ollama ya da gerçek
// model kullanılmaz.
import { describe, expect, it } from "vitest";
import { readSystemResources, parseNvidiaSmi, loadBandBytes, type SystemResources } from "../src/llm-advisor/resources.js";
import {
  CONTEXT_OVERHEAD_BYTES,
  hfCandidates,
  installedCandidates,
  parseParams,
  passesFilter,
  pickQuant,
  quantOf,
  type Candidate,
} from "../src/llm-advisor/candidates.js";
import { bandwidthFrom, bytesPerToken, estimateTps } from "../src/llm-advisor/speed.js";
import { allRoles, parseSelection, validateSelection, buildSelectionPrompt, resolveAliases, promptCandidates, promptRoleKey } from "../src/llm-advisor/select.js";
import { pickSelector } from "../src/llm-advisor/selector.js";
import { runLlmAdvisor, type AdvisorDeps } from "../src/llm-advisor/run.js";
import { acquireAdvisorLock, hasLocalSetup, settingsPatchFrom } from "../src/llm-advisor/wire.js";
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
    expect(quantOf("mmproj-Q8_0.gguf")).toBeNull();
    const files = [
      { path: "m.Q8_0.gguf", size: 9.5 * GB },
      { path: "m.Q6_K.gguf", size: 7.6 * GB },
      { path: "m.Q4_K_M.gguf", size: 5.8 * GB },
    ];
    expect(pickQuant(files, 8.4 * GB)?.quant).toBe("Q4_K_M");
    expect(pickQuant(files, 9.2 * GB)?.quant).toBe("Q6_K");
    expect(pickQuant(files, 5 * GB)).toBeNull();
  });
  it("Hugging Face: süzülen depoların ağacından aday; sığmayan ağaç okunmaz", async () => {
    const urls: string[] = [];
    const f = async (url: string) => {
      urls.push(url);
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
    const c = await hfCandidates(f, { min: 6 * GB, max: 8.4 * GB }, 11.2 * GB, new Date("2026-12-20"));
    expect(c.map((x) => x.id)).toEqual(["hf.co/a/Good-9B-GGUF:Q4_K_M"]);
    expect(urls.some((u) => u.includes("Huge-70B") && u.includes("/tree/"))).toBe(false);
  });
  it("kurulu modeller: üst sınıra sığanlar aday", () => {
    const c = installedCandidates([{ name: "qwen:q6", size: 6 * GB }, { name: "big", size: 10 * GB }, { name: "nosize" }], { max: 8.4 * GB }, 11.2 * GB);
    expect(c.map((x) => x.id)).toEqual(["qwen:q6"]);
    expect(c[0]!.loadShare).toBeCloseTo((6 * GB + CONTEXT_OVERHEAD_BYTES) / (11.2 * GB));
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
  loadShare: 0.68,
  ...o,
});

describe("hız", () => {
  it("bant genişliği ölçülen modelden; MoE çalışan oran kadar okur", () => {
    const measured = cand("m", { fileBytes: 6 * GB });
    const bw = bandwidthFrom(14, measured);
    expect(bw).toBe(14 * 6 * GB);
    expect(estimateTps(cand("d", { fileBytes: 3 * GB }), bw)).toBeCloseTo(28);
    expect(bytesPerToken(cand("moe", { fileBytes: 12 * GB, totalParamsB: 12, activeParamsB: 3 }))).toBe(3 * GB);
    expect(estimateTps(measured, null)).toBeNull();
  });
});

describe("seçim ve doğrulama", () => {
  const cands = [cand("A"), cand("B")];
  const full = (writer: string, reviewer: string) => Object.fromEntries(allRoles().map((r) => [r, r === "phase:9" || r === "phase:13" ? reviewer : writer]));
  it("cevaptan JSON okunur; bozuksa null", () => {
    expect(parseSelection('Sure:\n{"assignments":{"main":"A"},"reasons":{"A":"good"}}')).toEqual({ assignments: { main: "A" }, reasons: { A: "good" } });
    expect(parseSelection("yok")).toBeNull();
  });
  it("gerekçe kısmı bozuksa atamalar yine okunur (canlı deneme biçimi)", () => {
    const t = '```json\n{"assignments": {"phase_8": "c2", "main": "c1"}, "reasons": {"c1":"ok", "c2","bozuk"}}\n```';
    expect(parseSelection(t)).toEqual({ assignments: { phase_8: "c2", main: "c1" }, reasons: {} });
  });
  it("kısa adlar (c1, phase_8) gerçek kimliklere döner", () => {
    const sel = resolveAliases({ assignments: { phase_8: "c2", "tier_strong": "c1", main: " c1 " }, reasons: { c2: "kod" } }, cands);
    expect(sel).toEqual({ assignments: { "phase:8": "B", "tier:strong": "A", main: "A" }, reasons: { B: "kod" } });
  });
  it("istem adayları: kurulular önce, sonra en çok indirilenler, tavanla", () => {
    const many = Array.from({ length: 30 }, (_, i) => cand("h" + i, { downloads: i }));
    const got = promptCandidates([...many, cand("inst", { source: "installed" })]);
    expect(got).toHaveLength(16);
    expect(got[0]!.id).toBe("inst");
    expect(got[1]!.id).toBe("h29");
  });
  it("geçerli seçim boş ihlal listesi verir", () => {
    expect(validateSelection({ assignments: full("A", "B"), reasons: {} }, cands)).toEqual([]);
  });
  it("yazan denetlemez, listede olmayan model, eksik rol, çok model", () => {
    expect(validateSelection({ assignments: full("A", "A"), reasons: {} }, cands).join(";")).toMatch(/yazan denetlemez/);
    const bad = { ...full("A", "B"), main: "Z" };
    expect(validateSelection({ assignments: bad, reasons: {} }, cands).join(";")).toMatch(/aday listesinde olmayan/);
    const missing = { ...full("A", "B") };
    delete missing.translator;
    expect(validateSelection({ assignments: missing, reasons: {} }, cands).join(";")).toMatch(/translator atanmadı/);
    const many = [cand("A"), cand("B"), cand("C"), cand("D"), cand("E")];
    const spread = Object.fromEntries(allRoles().map((r, i) => [r, ["A", "B", "C", "D", "E"][i % 5]!]));
    expect(validateSelection({ assignments: spread, reasons: {} }, many).join(";")).toMatch(/farklı model/);
  });
  it("tek aday varsa yazan ve denetleyen aynı olabilir", () => {
    expect(validateSelection({ assignments: full("A", "A"), reasons: {} }, [cand("A")])).toEqual([]);
  });
  it("istem aday kartlarını ve rolleri taşır", () => {
    const p = buildSelectionPrompt([{ ...cand("A"), estTps: 20 }], "Apple M5, 16 GB");
    expect(p.user).toContain('"id":"c1","name":"A"');
    expect(p.user).toContain('"' + promptRoleKey("phase:8") + '"');
    expect(p.user).not.toContain("phase:8");
    expect(p.system).toContain("JSON");
  });
});

describe("seçici model (kesin kural)", () => {
  it("kurulu varsa en büyük kurulu; indirme yok", () => {
    const r = pickSelector([cand("hf"), cand("small", { source: "installed", totalParamsB: 4 }), cand("big", { source: "installed", totalParamsB: 12 })]);
    expect(r).toEqual({ candidate: expect.objectContaining({ id: "big" }), needsDownload: false });
  });
  it("kurulu yoksa yük aralığındaki en çok indirilenler içinden en büyük; indirilecek", () => {
    const r = pickSelector([
      cand("tiny", { loadShare: 0.3, downloads: 99999, totalParamsB: 2 }),
      cand("mid", { loadShare: 0.65, downloads: 5000, totalParamsB: 9 }),
      cand("big", { loadShare: 0.72, downloads: 3000, totalParamsB: 12 }),
    ]);
    expect(r?.candidate.id).toBe("big");
    expect(r?.needsDownload).toBe(true);
  });
  it("aday yoksa null", () => {
    expect(pickSelector([])).toBeNull();
  });
});

function fakeDeps(o: Partial<AdvisorDeps> & { installed?: Array<{ name: string; size: number }>; hf?: Candidate[]; answer?: string } = {}) {
  const log: string[] = [];
  const res: SystemResources = { os: "darwin", machine: "Apple M5, 16 GB", totalMemoryBytes: 16 * GB, modelMemoryBytes: 11.2 * GB, accelerator: "apple-gpu", estimated: true };
  const deps: AdvisorDeps = {
    readResources: async () => res,
    listInstalled: async () => ({ ok: true, models: o.installed ?? [] }),
    hfCandidates: async () => o.hf ?? [],
    measureSpeed: async (m) => {
      log.push("measure:" + m);
      return { ok: true, speed: { tokensPerSecond: 14, residentBytes: 7 * GB, contextLength: 16384 } };
    },
    pull: async (m) => {
      log.push("pull:" + m);
      return null;
    },
    capabilities: async () => ["completion", "tools"],
    ask: async (modelId) => {
      log.push("ask:" + modelId);
      return { ok: true, text: o.answer ?? "" };
    },
    freeDiskBytes: async () => 500 * GB,
    progress: () => undefined,
    ...o,
  };
  return { deps, log, res };
}

const answerFor = (writer: string, reviewer: string) =>
  JSON.stringify({ assignments: Object.fromEntries(allRoles().map((r) => [r, r === "phase:9" || r === "phase:13" ? reviewer : writer])), reasons: { [writer]: "kod", [reviewer]: "inceleme" } });

describe("akış", () => {
  it("seçici kısa adlarla cevap verir; MyGort gerçek kimliklere çevirir", async () => {
    const hf = [cand("hf.co/x/V2-12B-GGUF:Q4_K_M")];
    const alias = JSON.stringify({ assignments: Object.fromEntries(allRoles().map((r) => [promptRoleKey(r), r === "phase:9" || r === "phase:13" ? "c1" : "c2"])), reasons: { c2: "kod" } });
    const { deps } = fakeDeps({ installed: [{ name: "qwen:q6", size: 6 * GB }], hf, answer: alias });
    const r = await runLlmAdvisor(deps);
    expect(r.assignments["phase:8"]).toBe("ollama:hf.co/x/V2-12B-GGUF:Q4_K_M");
    expect(r.assignments["phase:9"]).toBe("ollama:qwen:q6");
    expect(r.reasons["hf.co/x/V2-12B-GGUF:Q4_K_M"]).toBe("kod");
  });
  it("kurulu modelle seçer, yeni modeli indirir, ölçer; atamalar ollama: önekli", async () => {
    const hf = [cand("hf.co/x/V2-12B-GGUF:Q4_K_M", { fileBytes: 7 * GB, totalParamsB: 12 })];
    const { deps, log } = fakeDeps({ installed: [{ name: "qwen:q6", size: 6 * GB }], hf, answer: answerFor("hf.co/x/V2-12B-GGUF:Q4_K_M", "qwen:q6") });
    const r = await runLlmAdvisor(deps);
    expect(r.selector).toBe("qwen:q6");
    expect(log).toContain("ask:ollama:qwen:q6");
    expect(log).toContain("pull:hf.co/x/V2-12B-GGUF:Q4_K_M");
    expect(log).not.toContain("pull:qwen:q6");
    expect(r.assignments["phase:8"]).toBe("ollama:hf.co/x/V2-12B-GGUF:Q4_K_M");
    expect(r.assignments["phase:9"]).toBe("ollama:qwen:q6");
    expect(r.models.every((m) => m.tokensPerSecond === 14)).toBe(true);
  });
  it("kurulu model yoksa seçici önce indirilir ve seçimi o yapar (API anahtarı yok)", async () => {
    const hf = [cand("hf.co/a/B-9B-GGUF:Q6_K", { loadShare: 0.7 }), cand("hf.co/a/C-12B-GGUF:Q4_K_M", { loadShare: 0.72, totalParamsB: 12 })];
    const { deps, log } = fakeDeps({ hf, answer: answerFor("hf.co/a/C-12B-GGUF:Q4_K_M", "hf.co/a/B-9B-GGUF:Q6_K") });
    const r = await runLlmAdvisor(deps);
    expect(r.selector).toBe("hf.co/a/C-12B-GGUF:Q4_K_M");
    expect(log.indexOf("pull:hf.co/a/C-12B-GGUF:Q4_K_M")).toBeLessThan(log.indexOf("ask:ollama:hf.co/a/C-12B-GGUF:Q4_K_M"));
    expect(log.filter((l) => l === "pull:hf.co/a/C-12B-GGUF:Q4_K_M")).toHaveLength(1);
  });
  it("kurala uymayan cevap bir kez ihlallerle geri verilir; ikincisi de uymazsa görünür hata", async () => {
    const answers = [answerFor("qwen:q6", "qwen:q6"), answerFor("hf.co/x/V2-12B-GGUF:Q4_K_M", "qwen:q6")];
    const users: string[] = [];
    const hf = [cand("hf.co/x/V2-12B-GGUF:Q4_K_M")];
    const { deps } = fakeDeps({
      installed: [{ name: "qwen:q6", size: 6 * GB }],
      hf,
      ask: async (_m, _s, u) => {
        users.push(u);
        return { ok: true, text: answers.shift()! };
      },
    });
    await runLlmAdvisor(deps);
    expect(users[1]).toMatch(/broke these rules.*yazan denetlemez/);
    const bad = fakeDeps({ installed: [{ name: "qwen:q6", size: 6 * GB }], hf, answer: "JSON yok" });
    await expect(runLlmAdvisor(bad.deps)).rejects.toThrow(/kurallara uymadı/);
  });
  it("disk yetmezse indirmeden önce görünür hata", async () => {
    const { deps, log } = fakeDeps({ hf: [cand("hf.co/a/C-12B-GGUF:Q4_K_M")], freeDiskBytes: async () => 1 * GB });
    await expect(runLlmAdvisor(deps)).rejects.toThrow(/Disk alanı yetmiyor/);
    expect(log.some((l) => l.startsWith("pull:"))).toBe(false);
  });
  it("araç çağıramayan model yalnız tercüman kalır; öteki rolleri uyarıyla atanmaz", async () => {
    const hf = [cand("hf.co/x/V2-12B-GGUF:Q4_K_M")];
    const { deps } = fakeDeps({
      installed: [{ name: "qwen:q6", size: 6 * GB }],
      hf,
      answer: answerFor("hf.co/x/V2-12B-GGUF:Q4_K_M", "qwen:q6"),
      capabilities: async (m) => (m === "qwen:q6" ? ["completion"] : ["completion", "tools"]),
    });
    const r = await runLlmAdvisor(deps);
    expect(r.assignments["phase:9"]).toBeUndefined();
    expect(r.warnings.join(";")).toMatch(/qwen:q6 araç çağıramıyor/);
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
    expect(hasLocalSetup({ translator: "hf:a/b/c.gguf" })).toBe(true);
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
