// Ümit 2026-12-20: LLM önerisinin açık model sıralaması ve seçimin kaydı. Sahte sayfalar ve geçici ayar klasörü; ağ ya da Ollama
// kullanılmaz.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  aaMetrics,
  aaRepos,
  fetchRanking,
  nameKey,
  parseAaModels,
  parseBaxBench,
  parseBenchLm,
  parseReviewBench,
  roleScore,
  sameModel,
  type RankingData,
} from "../src/llm-advisor/ranking.js";
import { hfSearchTerm } from "../src/llm-advisor/candidates.js";
import { applyAdvisorAndSave } from "../src/llm-advisor/wire.js";
import { persistSelectedModels, readLlmAdvisorState, readSelectedModels, type SelectedModels } from "../src/config.js";
import type { AdvisorDeps, AdvisorScan } from "../src/llm-advisor/run.js";
import { phaseOutputTokensOfIteration, sharedRecordsForRun } from "../src/cost-forecast.js";
import { mergeModelLists } from "../src/model-discovery.js";

describe("kapalı model listesi (anahtarsız)", () => {
  it("keşfedilen yeni model listede önce; katalogdakiler tekrarlanmadan ardından", () => {
    const got = mergeModelLists(
      [{ id: "claude-new-6", display_name: "New 6" }, { id: "claude-opus-5-5", display_name: "Opus 5.5" }],
      [{ id: "claude-opus-5-5", display_name: "Opus 5.5 (katalog)" }, { id: "claude-sonnet-5-5", display_name: "Sonnet 5.5" }],
    );
    expect(got.map((m) => m.id)).toEqual(["claude-new-6", "claude-opus-5-5", "claude-sonnet-5-5"]);
  });
});

describe("ad eşleşmesi", () => {
  it("sahip, paket ve sıkıştırma ekleri atılır; tarih eki aynı model sayılır; başka boyut sayılmaz", () => {
    expect(nameKey("unsloth/Qwen3.8-27B-Instruct-GGUF")).toBe("qwen3827b");
    expect(nameKey("qwen3.8:27b-q4_K_M")).toBe("qwen3827b");
    expect(nameKey("DeepSeek V4 Pro (High)")).toBe("deepseekv4pro");
    expect(sameModel("Qwen3.8-27B", "hf.co/unsloth/Qwen3.8-27B-GGUF:Q4_K_M")).toBe(true);
    expect(sameModel("DeepSeek V4.1 Flash", "DeepSeek-V4.1-Flash-1214")).toBe(true);
    expect(sameModel("Qwen4", "Qwen4-35B-A3B")).toBe(false);
    expect(sameModel("Qwen3.8-27B", "Qwen3.8-14B")).toBe(false);
    expect(hfSearchTerm("DeepSeek V4 Pro (High)")).toBe("DeepSeek-V4-Pro");
  });
});

const nextPage = (data: unknown) => `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(data)}</script></html>`;

describe("kaynak ayrıştırıcılar", () => {
  it("Artificial Analysis: RSC yükünden açık modeller; efor sürümlerinin en iyisi; kullanımdan kalkan atlanır", () => {
    const models = [
      { name: "K (High)", release: { name: "Kimi K3.1 Pro" }, frontiercode20: 0.2, omniscienceHallucinationRate: 0.5 },
      { name: "K (Max)", release: { name: "Kimi K3.1 Pro" }, frontiercode20: 0.25, omniscienceHallucinationRate: 0.4 },
      { name: "Old", release: { name: "Old" }, frontiercode20: 0.9, deprecated: true },
    ];
    const payload = JSON.stringify(`x"initialModels":${JSON.stringify(models)},"y":1`).slice(1, -1);
    const page = `<script>self.__next_f.push([1,"${payload}"])</script>`;
    const metrics = aaMetrics(parseAaModels(page));
    expect(metrics.find((m) => m.id === "aa.frontiercode")!.rows).toEqual([{ name: "Kimi K3.1 Pro", score: 0.25 }]);
    // Uydurma oranında düşük olan iyidir.
    expect(metrics.find((m) => m.id === "aa.hallucination")!.rows).toEqual([{ name: "Kimi K3.1 Pro", score: 0.4 }]);
    expect(() => parseAaModels("<html></html>")).toThrow(/initialModels bulunamadı/);
  });
  it("Artificial Analysis: modelin Hugging Face deposu aramaya gider", () => {
    expect(aaRepos([{ modelWeightsSourceUrl: "https://huggingface.co/openbmb/MiniCPM5-15B-A2.5B" }, { modelWeightsSourceUrl: null }, { modelWeightsSourceUrl: "https://example.com/x/y" }])).toEqual([
      "openbmb/MiniCPM5-15B-A2.5B",
    ]);
  });
  it("BenchLM, ReviewBench ve BaxBench", () => {
    const b = parseBenchLm(nextPage({ props: { pageProps: { leaderboard: [{ model: "A", score: 50 }, { model: "A", score: 60 }, { model: "B", score: null }] } } }));
    expect(b.rows).toEqual([{ name: "A", score: 60 }]);
    const r = parseReviewBench({ reviewerMetrics: [{ configurationLabel: "agent · model=deepseek-v4-flash", groundedPrecision: 50, groundedRecall: 50 }, { configurationLabel: "ürün", groundedPrecision: 90, groundedRecall: 90 }] });
    expect(r.rows).toEqual([{ name: "deepseek-v4-flash", score: 50 }]);
    const x = parseBaxBench([[{ model: "Q*", sec_pass_1: 0.3 }, { model: "E", sec_pass_1: 0.9 }], [{ model: "Q", sec_pass_1: 0.1 }], [{ model: "Q", sec_pass_1: 0.2 }]]);
    expect(x.rows).toEqual([{ name: "Q", score: expect.closeTo(0.2) }]);
    expect(() => parseBenchLm("<html></html>")).toThrow(/__NEXT_DATA__ bulunamadı/);
  });
  it("bozulan kaynak görünür hataya düşer, ötekiler sürer", async () => {
    const get = async (url: string) => {
      if (url.includes("benchlm")) return nextPage({ props: { pageProps: { leaderboard: [{ model: "A", score: 1 }] } } });
      throw new Error("HTTP 403");
    };
    const d = await fetchRanking(get);
    expect(d.metrics.map((m) => m.id)).toEqual(["benchlm.swebenchpro"]);
    expect(Object.keys(d.errors).sort()).toEqual(["Artificial Analysis", "BaxBench", "ReviewBench"]);
  });
});

describe("rol puanı", () => {
  const data: RankingData = {
    metrics: [
      { id: "aa.frontiercode", label: "FC", higherIsBetter: true, rows: [{ name: "A", score: 3 }, { name: "B", score: 2 }, { name: "C", score: 1 }] },
      { id: "aa.hallucination", label: "H", higherIsBetter: false, rows: [{ name: "A", score: 0.9 }, { name: "C", score: 0.1 }] },
    ],
    errors: {},
  };
  it("her ölçüde yüzdelik sıra (1 en iyi), rolün ölçülerinin ortalaması; ölçüsü yoksa null", () => {
    expect(roleScore(["A"], "code", data).score).toBe(1);
    expect(roleScore(["C"], "code", data).score).toBe(0);
    // Denetçi: uydurma oranında C en iyi (1), FrontierCode'da en kötü (0).
    expect(roleScore(["C"], "review", data)).toEqual({ score: 0.5, sources: [{ label: "H", value: 0.1 }, { label: "FC", value: 1 }] });
    expect(roleScore(["Z"], "code", data)).toEqual({ score: null, sources: [] });
    // Uydurma oranı tek başına puan vermez (yetenek ölçmez).
    const onlyHallu: RankingData = { metrics: [{ id: "aa.hallucination", label: "H", higherIsBetter: false, rows: [{ name: "Tiny", score: 0.1 }, { name: "Big", score: 0.5 }] }], errors: {} };
    expect(roleScore(["Tiny"], "security", onlyHallu)).toEqual({ score: null, sources: [] });
    expect(roleScore(["Tiny"], "any", onlyHallu).score).toBeNull();
    // Son yedek: bütün ölçüler.
    expect(roleScore(["C"], "any", data).sources).toHaveLength(2);
  });
});

describe("süre kaydı", () => {
  it("koşunun fazlarının ürettiği token ortak kayda yazılır", () => {
    const costs = [
      { ts: 1, phase: 8, iteration: 2, turns: 1, input_tokens: 0, output_tokens: 700, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      { ts: 2, phase: 8, iteration: 2, turns: 1, input_tokens: 0, output_tokens: 300, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      { ts: 3, phase: 8, iteration: 1, turns: 1, input_tokens: 0, output_tokens: 99, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    ] as never;
    const out = phaseOutputTokensOfIteration(costs, 2);
    expect(out.get(8)).toBe(1000);
    const recs = sharedRecordsForRun({ verdict: "PASS", stack: "s", iteration: 2, actual: new Map([[8, 60_000], [9, 1]]), outputTokens: out, nowMs: 1 });
    expect(recs.find((r) => r.phase === 8)!.output_tokens).toBe(1000);
    expect(recs.find((r) => r.phase === 9)!.output_tokens).toBeUndefined();
  });
});

describe("seçimin kaydı", () => {
  let home = "";
  let saved: string | undefined;
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "mygort-advisor-"));
    saved = process.env.MYGORT_HOME;
    process.env.MYGORT_HOME = home;
  });
  afterEach(async () => {
    if (saved === undefined) delete process.env.MYGORT_HOME;
    else process.env.MYGORT_HOME = saved;
    await rm(home, { recursive: true, force: true });
  });

  const GB = 1073741824;
  const scan = (): AdvisorScan => ({
    machine: "M",
    bandwidth: 100e9,
    speedFactor: 0.7,
    speedFactorMeasured: false,
    phases: [],
    rankingErrors: {},
    rankingEmpty: true,
    warnings: [],
    candidates: [
      { id: "qwen3.5:9b", source: "installed", repo: "qwen3.5:9b", quant: "Q4_K_M", fileBytes: 6 * GB, totalParamsB: 9, activeParamsB: null, downloads: null, lastModified: null, baseModel: null, extraBytes: 0, loadShare: 0.6 },
      { id: "gemma4:12b", source: "installed", repo: "gemma4:12b", quant: "Q4_K_M", fileBytes: 7 * GB, totalParamsB: 12, activeParamsB: null, downloads: null, lastModified: null, baseModel: null, extraBytes: 0, loadShare: 0.7 },
    ],
    context: { tokens: 16384, kvBytes: 2 },
    modelMemoryBytes: 11 * GB,
  });
  const deps = (o: Partial<AdvisorDeps> = {}): AdvisorDeps =>
    ({
      listInstalled: async () => ({ ok: true, models: [] }),
      capabilities: async () => ["tools"],
      measureSpeed: async () => ({ ok: true, speed: { tokensPerSecond: 10, residentBytes: 1, contextLength: 16384 } }),
      pull: async () => null,
      freeDiskBytes: async () => 100 * GB,
      progress: () => undefined,
      ...o,
    }) as AdvisorDeps;

  it("atanmayan fazın eski ayarı korunur; ölçülen oran kaydedilir", async () => {
    await persistSelectedModels({ main: "claude-opus-5-5", phase_models: { "4": "claude-opus-5-5", "9": "claude-sonnet-5-5" } } as SelectedModels);
    const events: Array<[string, unknown]> = [];
    const r = await applyAdvisorAndSave((k, d) => events.push([k, d]), { "8": "ollama:gemma4:12b" }, deps(), scan());
    expect(r).not.toBeNull();
    const sel = await readSelectedModels();
    expect(sel?.phase_models).toEqual({ "4": "claude-opus-5-5", "8": "ollama:gemma4:12b", "9": "claude-sonnet-5-5" });
    expect((await readLlmAdvisorState()).speed_factor).toEqual({ machine: "M", factor: expect.closeTo(10 / (100e9 / (7 * GB))) });
  });
  it("kaydın son hâli kuralı çiğnerse (eski ayar + yeni seçim) ayarlar kaydedilmez", async () => {
    await persistSelectedModels({ main: "claude-opus-5-5", phase_models: { "9": "ollama:gemma4:12b" } } as SelectedModels);
    const events: Array<[string, unknown]> = [];
    const r = await applyAdvisorAndSave((k, d) => events.push([k, d]), { "8": "ollama:gemma4:12b" }, deps(), scan());
    expect(r).toBeNull();
    expect((await readSelectedModels())?.phase_models).toEqual({ "9": "ollama:gemma4:12b" });
    expect(JSON.stringify(events)).toMatch(/Kaydın son hâli kuralı çiğniyor/);
  });
  it("tarama yoksa görünür hata", async () => {
    const events: Array<[string, unknown]> = [];
    expect(await applyAdvisorAndSave((k, d) => events.push([k, d]), { "8": "ollama:x" }, deps(), null)).toBeNull();
    expect(JSON.stringify(events)).toMatch(/Önce LLM önerisini başlat/);
  });
});

describe("uzak bellek hızı (SSH)", () => {
  it("Linux çıktısı bayt/sn olur; Linux değilse ya da bozuksa görünür hata", async () => {
    const { parseRemoteBandwidth, measureRemoteBandwidth, REMOTE_BANDWIDTH_SCRIPT } = await import("../src/llm-advisor/remote-resources.js");
    expect(parseRemoteBandwidth("bytes=17179869184 ns=500000000\n")).toBeCloseTo(34359738368);
    expect(() => parseRemoteBandwidth("unsupported")).toThrow(/Linux değil/);
    expect(() => parseRemoteBandwidth("garip")).toThrow(/okunamadı/);
    // Yerel Ollama: uzak ölçüm yok.
    expect(await measureRemoteBandwidth({ ollamaUrl: "http://127.0.0.1:11434" })).toBeNull();
    // Uzak: ~/.ssh/config takma adıyla koşar.
    let seen = "";
    const bps = await measureRemoteBandwidth({
      ollamaUrl: "http://192.168.1.172:11434",
      readSshConfig: async () => "Host linux-ev\n  HostName 192.168.1.172\n",
      ssh: async (target, script) => {
        seen = target;
        expect(script).toBe(REMOTE_BANDWIDTH_SCRIPT);
        return "bytes=1000000000 ns=100000000";
      },
    });
    expect(seen).toBe("linux-ev");
    expect(bps).toBe(1e10);
    await expect(
      measureRemoteBandwidth({ ollamaUrl: "http://10.0.0.9:11434", readSshConfig: async () => "", ssh: async () => Promise.reject(new Error("Permission denied")) }),
    ).rejects.toThrow(/SSH \(10\.0\.0\.9\) ile ölçülemedi: Permission denied/);
  });
});

describe("MoE çalışan payı sıralamadan", () => {
  it("adı çalışan payı söylemeyen MoE'nin hızı sıralamanın parametre sayısıyla hesaplanır", async () => {
    const { aaParams } = await import("../src/llm-advisor/ranking.js");
    const { suggestPhases } = await import("../src/llm-advisor/select.js");
    const params = aaParams([{ name: "Inkling 2 Mini", parameters: 26, inferenceParametersActiveBillions: 5.4, modelWeightsSourceUrl: "https://huggingface.co/thinkingmachines/Inkling-2-Mini" }]);
    expect(params).toContainEqual({ name: "Inkling-2-Mini", totalB: 26, activeB: 5.4 });
    const cand = { id: "hf.co/lmstudio-community/Inkling-2-Mini-GGUF:Q4_K_M", repo: "lmstudio-community/Inkling-2-Mini-GGUF", baseModel: null, source: "huggingface", fileBytes: 16.3e9, totalParamsB: null, activeParamsB: null } as never;
    const ranking = { metrics: [{ id: "aa.frontiercode", label: "FC", higherIsBetter: true, rows: [{ name: "Inkling 2 Mini", score: 0.15 }] }], errors: {}, params };
    const p8 = suggestPhases({ candidates: [cand], ranking, bandwidth: 40e9, factor: 0.7, outputTokens: {}, contextOf: () => 16384 }).find((p) => p.phase === "8")!;
    // 16.3 GB × 5.4/26 ≈ 3.39 GB okunur → 40e9 × 0.7 / 3.39e9 ≈ 8.3 token/sn (dosyanın tamamıyla 1.7 çıkıyordu).
    expect(p8.options[0]!.tokensPerSecond).toBeCloseTo((40e9 * 0.7) / (16.3e9 * (5.4 / 26)), 1);
  });
});

describe("büyük model sığsın, tasarım fazı küçük modele kalmasın (2026-12-20)", () => {
  it("4 bitin altına inilmez: Q4 sığmazsa Q3 alınmaz, model önerilmez", async () => {
    const { pickQuant } = await import("../src/llm-advisor/candidates.js");
    const GB = 1073741824;
    const files = [
      { path: "Qwen4-35B-A3B-Q4_K_M.gguf", size: 20 * GB },
      { path: "Qwen4-35B-A3B-Q3_K_M.gguf", size: 16 * GB },
    ];
    expect(pickQuant(files, 18.6 * GB, 1 * GB)).toBeNull();
    expect(pickQuant(files, 22 * GB, 1 * GB)?.quant).toBe("Q4_K_M");
  });
  it("fazın kendi ölçüsünde olmayan model kod puanıyla girer ve kaynağı 'kod puanından' yazar; genel zekâ yedek değildir", async () => {
    const { suggestPhases } = await import("../src/llm-advisor/select.js");
    const mk = (id: string) => ({ id: `hf.co/x/${id}-GGUF:Q4_K_M`, repo: `x/${id}-GGUF`, baseModel: null, source: "huggingface", fileBytes: 5e9, totalParamsB: null, activeParamsB: null }) as never;
    const ranking = {
      metrics: [
        { id: "aa.frontiercode", label: "FC", higherIsBetter: true, rows: [{ name: "Big", score: 0.3 }, { name: "Mid", score: 0.1 }] },
        { id: "aa.briefcase", label: "BC", higherIsBetter: true, rows: [{ name: "Tiny", score: 0.5 }, { name: "Other", score: 0.1 }] },
        { id: "aa.intelligence", label: "GZ", higherIsBetter: true, rows: [{ name: "OnlyIntel", score: 50 }] },
      ],
      errors: {},
    };
    const phases = suggestPhases({ candidates: [mk("Big"), mk("Tiny"), mk("OnlyIntel")], ranking, bandwidth: null, factor: 0.7, outputTokens: {}, contextOf: () => 16384 });
    const p4 = phases.find((p) => p.phase === "4")!;
    expect(p4.options.map((o) => o.id)).toEqual(["ollama:hf.co/x/Big-GGUF:Q4_K_M", "ollama:hf.co/x/Tiny-GGUF:Q4_K_M"]);
    expect(p4.options[0]!.scoreSources[0]!.label).toBe("kod puanından: FC");
    // Güvenlik fazı da boş kalmaz (kod puanı).
    expect(phases.find((p) => p.phase === "13")!.options.length).toBeGreaterThan(0);
  });
});

describe("Ollama etiketi dosya adındaki gibi (unsloth UD-)", () => {
  it("yalnız UD-Q4_K_M varsa etiket UD-Q4_K_M; düz Q4_K_M de varsa düz olan", async () => {
    const { pickQuant } = await import("../src/llm-advisor/candidates.js");
    const GB = 1073741824;
    const ud = [{ path: "Inkling-2-Mini-UD-Q4_K_M.gguf", size: 15.5 * GB }, { path: "Mainline_Support/Inkling-2-Mini-UD-Q4_K_M.gguf_file", size: 15.5 * GB }];
    expect(pickQuant(ud, 18.6 * GB, 1 * GB)).toEqual({ quant: "UD-Q4_K_M", bytes: 15.5 * GB });
    const both = [{ path: "M-UD-Q4_K_M.gguf", size: 5 * GB }, { path: "M-Q4_K_M.gguf", size: 5 * GB }];
    expect(pickQuant(both, 18.6 * GB, 1 * GB)?.quant).toBe("Q4_K_M");
  });
});

describe("indirilebilirlik: Ollama'nın çekeceği her dosya var mı", () => {
  const manifest = { config: { digest: "sha256:cfg" }, layers: [{ digest: "sha256:model" }] };
  const fetchWith = (missing: string | null, noManifest = false) =>
    (async (url: string) => {
      if (url.includes("/manifests/")) return noManifest ? new Response("", { status: 404 }) : new Response(JSON.stringify(manifest), { status: 200 });
      return new Response("x", { status: missing && url.endsWith(missing) ? 404 : 206 });
    }) as never;
  it("hepsi iniyorsa sorun yok; blob ya da manifest yoksa nedeni yazar", async () => {
    const { pullProblem } = await import("../src/llm-advisor/candidates.js");
    expect(await pullProblem(fetchWith(null), "a/b", "Q4_K_M")).toBeNull();
    expect(await pullProblem(fetchWith("sha256:cfg"), "a/b", "Q4_K_M")).toMatch(/indirilecek dosya yok .*404/);
    expect(await pullProblem(fetchWith(null, true), "a/b", "Q4_K_M")).toMatch(/indirme kaydı yok \(HTTP 404\)/);
  });
});
