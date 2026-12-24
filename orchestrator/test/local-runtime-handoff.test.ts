// local-runtime-handoff — Ollama ↔ llama.cpp otomatik çalıştırıcı geçişi (Ümit 2026-12-21).
// Sahte HTTP (fetch) ve sahte SSH çalıştırıcı: gerçek sunucuya ya da Linux'a bağlanılmaz.

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, beforeEach } from "vitest";
import {
  GIB,
  clearGgufCatalogCache,
  findGguf,
  listLlamaModelsWithCatalog,
  llamaContextTokens,
  llamaLaunchPlan,
  GGUF_LIST_SCRIPT,
  parseGgufListing,
  llamaStartScript,
  LLAMA_STOP_SCRIPT,
  prepareLocalRuntime,
  measuredFlags,
  type CommandRunner,
} from "../src/local-runtime-manager.js";
import { approxTokens, fitLocalContext, localInputBudgetTokens, setActiveLocalModelsConfig } from "../src/local-models.js";
import type { FetchLike } from "../src/ollama.js";

const LLAMA = "http://192.168.1.172:8080";
const OLLAMA = "http://192.168.1.172:11434";
const SSH_CONFIG = "Host linux-ev\n    HostName 192.168.1.172\n    User ali\n";

const LISTING = [
  "17010980576 ./gemma4-26b/gemma-4-26B-A4B-it-UD-Q4_K_XL.gguf",
  "38429272064 ./qwen3-coder-next/Qwen3-Coder-Next-UD-IQ4_XS.gguf",
  "20516282464 ./qwen4-35b-a3b/Qwen4-35B-A3B-UD-IQ4_XS-00001-of-00002.gguf",
  "11520258240 ./qwen4-35b-a3b/Qwen4-35B-A3B-UD-IQ4_XS-00002-of-00002.gguf",
  "18272862944 ./xing4/xing4_0-29b-iq4_xs.gguf",
].join("\n");

interface Sim {
  llama: { state: "down" | "loading" | "ready"; models: string[]; alias?: string; ctx?: number };
  ollama: string[];
  ssh: Array<{ target: string | null; script: string }>;
  http: string[];
  healthPolls: number;
  loadAfterPolls: number;
  dieOnStart?: boolean;
  clock: number;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function fakeFetch(sim: Sim): FetchLike {
  return async (input, init) => {
    const url = String(input);
    sim.http.push((init?.method ?? "GET") + " " + url.replace(/^http:\/\/[^/]+/, ""));
    if (url.startsWith(LLAMA)) {
      if (sim.llama.state === "down") throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
      if (url.endsWith("/health")) {
        if (sim.llama.state === "loading" && ++sim.healthPolls >= sim.loadAfterPolls) sim.llama.state = "ready";
        return sim.llama.state === "ready" ? json({ status: "ok" }) : json({ error: { message: "Loading model" } }, 503);
      }
      if (sim.llama.state === "loading") return json({ error: "Loading model" }, 503);
      if (url.endsWith("/props")) return sim.llama.ctx ? json({ default_generation_settings: { n_ctx: sim.llama.ctx } }) : json({}, 404);
      return json({ data: sim.llama.models.map((id) => ({ id })) });
    }
    if (url.endsWith("/api/ps")) return json({ models: sim.ollama.map((name) => ({ name })) });
    if (url.endsWith("/api/generate")) {
      const body = JSON.parse(String(init?.body)) as { model: string; keep_alive?: number };
      if (body.keep_alive === 0) sim.ollama = sim.ollama.filter((m) => m !== body.model);
      return json({ done: true });
    }
    return json({}, 404);
  };
}

function fakeRun(sim: Sim): CommandRunner {
  return async (target, script) => {
    sim.ssh.push({ target, script });
    if (script.includes("find -L . -type f")) return LISTING;
    if (script.includes("pkill")) {
      sim.llama = { state: "down", models: [] };
      return "stopped\n";
    }
    if (script.includes("nohup")) {
      const alias = /--alias '([^']+)'/.exec(script)?.[1] ?? "?";
      if (sim.dieOnStart) {
        sim.llama = { state: "down", models: [] };
      } else {
        sim.llama = { state: "loading", models: [alias] };
        sim.healthPolls = 0;
      }
      return "started 123 /home/ali/llama.cpp/build-vk/bin/llama-server\n";
    }
    if (script.includes("pgrep")) return sim.llama.state === "down" ? "stopped\n" : "running\n";
    if (script.includes("tail")) return "llama_model_load: error loading model\n";
    return "";
  };
}

function deps(sim: Sim, extra: Record<string, unknown> = {}) {
  return {
    fetchImpl: fakeFetch(sim),
    run: fakeRun(sim),
    llamaUrl: LLAMA,
    ollamaUrl: OLLAMA,
    sshConfig: SSH_CONFIG,
    enabled: true,
    nCtx: 32768,
    now: () => sim.clock,
    sleep: async (ms: number) => {
      sim.clock += ms;
      await new Promise((r) => setTimeout(r, 0));
    },
    ...extra,
  };
}

function simOf(p: Partial<Sim> = {}): Sim {
  return { llama: { state: "down", models: [] }, ollama: [], ssh: [], http: [], healthPolls: 0, loadAfterPolls: 2, clock: 0, ...p };
}

const starts = (s: Sim) => s.ssh.filter((x) => x.script.includes("nohup"));
const stops = (s: Sim) => s.ssh.filter((x) => x.script.includes("pkill"));
const unloads = (s: Sim) => s.http.filter((x) => x === "POST /api/generate");

beforeEach(() => clearGgufCatalogCache());

describe("GGUF kataloğu", () => {
  it("listeleme betiği sembolik bağları izler (find -L, stat -L): Ollama blob boyutu gerçek dosyadan okunur", () => {
    expect(GGUF_LIST_SCRIPT).toContain("find -L . -type f");
    expect(GGUF_LIST_SCRIPT).toContain("stat -L -c");
  });

  it("çok parçalı GGUF tek model olur: ilk parça yolu, toplam boyut", () => {
    const cat = parseGgufListing(LISTING);
    expect(cat.map((e) => e.id)).toEqual(["gemma4-26b", "qwen3-coder-next", "qwen4-35b-a3b", "xing4"]);
    const q = cat.find((e) => e.id === "qwen4-35b-a3b")!;
    expect(q.path).toBe("./qwen4-35b-a3b/Qwen4-35B-A3B-UD-IQ4_XS-00001-of-00002.gguf");
    expect(q.size).toBe(20516282464 + 11520258240);
  });

  it("ple.gguf model sayılmaz; aynı klasördeki model onu --ple ile başlatır", () => {
    const cat = parseGgufListing(
      LISTING + "\n21000000000 ./qwen4-35b-a3b-fable-5/Fable-Q4_K_M.gguf\n11520258240 ./qwen4-35b-a3b-fable-5/ple.gguf",
    );
    expect(cat.map((e) => e.id)).not.toContain("ple");
    const f = cat.find((e) => e.id === "qwen4-35b-a3b-fable-5")!;
    expect(f.ple).toBe("./qwen4-35b-a3b-fable-5/ple.gguf");
    expect(cat.find((e) => e.id === "gemma4-26b")!.ple).toBeUndefined();
    const s = llamaStartScript(f, llamaLaunchPlan(f, 32768), 8080);
    expect(s).toContain(" --ple \"$HOME/models\"/'qwen4-35b-a3b-fable-5/ple.gguf'");
    expect(llamaStartScript(cat[0]!, llamaLaunchPlan(cat[0]!, 32768), 8080)).not.toContain("--ple");
  });

  it("çalışan --alias gemma-4-26b klasör gemma4-26b ile eşleşir", () => {
    const cat = parseGgufListing(LISTING);
    expect(findGguf(cat, "gemma-4-26b")?.id).toBe("gemma4-26b");
    expect(findGguf(cat, "xing4")?.id).toBe("xing4");
    expect(findGguf(cat, "yok")).toBeNull();
  });

  it("boyuta göre başlatma planı; uzun bağlam yalnız Swift'te", () => {
    const plan = (id: string, size: number, nCtx: number) => llamaLaunchPlan({ id, stem: id, size }, nCtx);
    expect(plan("swift-qwen4-35b-a3b", 30 * GIB, 65536)).toEqual({ binary: "vk", ctx: 65536 });
    expect(plan("swift-qwen4-35b-a3b", 30 * GIB, 32768).ctx).toBe(32768);
    for (const id of ["gemma4-26b", "aday-minicpm", "aday-cascade", "qwen4-cyber-v4"]) expect(plan(id, 16 * GIB, 65536).ctx).toBe(32768);
    expect(plan("gemma4-26b", 16 * GIB, 32768)).toEqual({ binary: "vk", ctx: 32768 });
    expect(plan("gemma4-26b", 30 * GIB, 32768)).toEqual({ binary: "vk", ctx: 32768 });
    expect(plan("gemma4-26b", 30 * GIB, 4096)).toEqual({ binary: "vk", ctx: 4096 });
    expect(plan("gemma4-26b", 35 * GIB, 32768)).toEqual({ binary: "cpu", ctx: 16384 });
  });

  it("uzun geçmiş blok hâlinde kırpılır: kırpma yeri turlar boyunca aynı kalır, dosya adları ve son adımlar durur", () => {
    const code = (n: number) => `const value${n} = compute(${n});\n`.repeat(60);
    const all: Array<{ role: string; content: unknown }> = [{ role: "user", content: "görev" }];
    const cuts: number[] = [];
    let before: Array<{ role: string; content: unknown }> = [];
    let sameStart = 0;
    for (let i = 0; i < 40; i++) {
      all.push({ role: "assistant", content: [{ type: "tool_use", id: `t${i}`, name: "write", input: { path: `src/f${i}.ts`, content: code(i) } }] });
      all.push({ role: "user", content: [{ type: "tool_result", tool_use_id: `t${i}`, content: code(i) }] });
      const raw = JSON.stringify(all);
      const sent = fitLocalContext(all, "sistem", 20_000);
      expect(JSON.stringify(all)).toBe(raw); // girdi değişmez
      expect(approxTokens(JSON.stringify(sent))).toBeLessThan(21_500);
      expect(sent[0]).toBe(all[0]);
      expect(sent.slice(-4)).toEqual(all.slice(-4));
      const cut = sent.filter((m) => JSON.stringify(m).includes("older output removed")).length;
      if (cut === (cuts.at(-1) ?? 0) && JSON.stringify(sent.slice(0, before.length)) === JSON.stringify(before)) sameStart++;
      cuts.push(cut);
      before = sent;
    }
    expect(new Set(cuts).size).toBeLessThanOrEqual(8); // 40 turda en çok yedi kırpma; eskiden her turda bir
    expect(sameStart).toBeGreaterThanOrEqual(32);
    expect(JSON.stringify(before[1])).toContain("src/f0.ts");
    expect(before.every((m, i) => (m.content as unknown[]).length === (all[i]!.content as unknown[]).length)).toBe(true);
    const short = all.slice(0, 3);
    expect(fitLocalContext(short, "sistem", 20_000)).toBe(short);
  });

  it("tek adımda okunan çok dosya sığmıyorsa sığanlar kalır, kalanı not olur; sonraki turlarda aynı kalır", () => {
    const file = (n: number) => `const value${n} = compute(${n});\n`.repeat(200);
    const step = (from: number, count: number) => {
      const ids = Array.from({ length: count }, (_, i) => from + i);
      return [
        { role: "assistant", content: ids.map((i) => ({ type: "tool_use", id: `t${i}`, name: "Read", input: { file_path: `src/f${i}.jsx` } })) },
        { role: "user", content: ids.map((i) => ({ type: "tool_result", tool_use_id: `t${i}`, content: file(i) })) },
      ];
    };
    const all: Array<{ role: string; content: unknown }> = [{ role: "user", content: "görev" }, ...step(0, 1), ...step(1, 12)];
    const raw = JSON.stringify(all);
    const sent = fitLocalContext(all, "sistem", 10_000);
    expect(JSON.stringify(all)).toBe(raw);
    expect(approxTokens(JSON.stringify(sent))).toBeLessThan(11_000);
    const results = sent.at(-1)!.content as Array<{ tool_use_id: string; content: string }>;
    expect(results.map((r) => r.tool_use_id)).toEqual(Array.from({ length: 12 }, (_, i) => `t${i + 1}`));
    expect(results[0]!.content).toBe(file(1));
    expect(results.at(-1)!.content).toContain("request this one again on its own");
    const next = fitLocalContext([...all, ...step(20, 1)], "sistem", 14_000);
    expect(approxTokens(JSON.stringify(next))).toBeLessThan(15_000);
    // Tek dosya tek başına sığmıyorsa başı kalır.
    const huge = fitLocalContext([all[0]!, { role: "assistant", content: [{ type: "tool_use", id: "h", name: "Read", input: {} }] }, { role: "user", content: [{ type: "tool_result", tool_use_id: "h", content: file(1).repeat(10) }] }], "sistem", 5_000);
    expect(approxTokens(JSON.stringify(huge))).toBeLessThan(5_500);
    const head = (huge[2]!.content as Array<{ content: string }>)[0]!.content;
    expect(head.startsWith("const value1")).toBe(true);
    expect(head).toContain("cut here");
  });

  it("istem bütçesi sunucunun o modele açtığı bağlamdan hesaplanır, tek bir ortak sayıdan değil", async () => {
    expect(llamaContextTokens("llama:gemma4-26b", 32768)).toBe(16384); // liste okunmadı, boyut bilinmiyor
    await listLlamaModelsWithCatalog(LLAMA, deps(simOf()));
    expect(llamaContextTokens("llama:gemma4-26b", 32768)).toBe(32768);
    expect(llamaContextTokens("llama:qwen3-coder-next", 32768)).toBe(16384);
    expect(llamaContextTokens("llama:gemma4-26b", 8192)).toBe(8192);
    setActiveLocalModelsConfig({ n_ctx: 32768 });
    expect(localInputBudgetTokens("llama:qwen4-35b-a3b")).toBe(32768 - 8192); // Faz 5'in ilk isteği (17-18 bin) sığar
    expect(localInputBudgetTokens("llama:qwen3-coder-next")).toBe(16384 - 8192);
    expect(localInputBudgetTokens("ollama:qwen")).toBe(32768 - 8192);
    setActiveLocalModelsConfig(null);
  });

  it("sunucu kapalıyken diskteki modeller listelenir", async () => {
    const sim = simOf();
    const r = await listLlamaModelsWithCatalog(LLAMA, deps(sim));
    expect(r.ok).toBe(true);
    expect(r.status).toBe("Hazır (otomatik başlar · 4 GGUF)");
    expect(r.models.map((m) => m.name)).toEqual(["gemma4-26b", "qwen3-coder-next", "qwen4-35b-a3b", "xing4"]);
    expect(sim.ssh[0]?.target).toBe("linux-ev");
  });

  it("sunucu açıkken canlı ad ile aynı model iki kez listelenmez", async () => {
    const sim = simOf({ llama: { state: "ready", models: ["gemma-4-26b"] } });
    const r = await listLlamaModelsWithCatalog(LLAMA, deps(sim));
    expect(r.ok).toBe(true);
    expect(r.status).toBeUndefined();
    expect(r.models.map((m) => m.name)).toEqual(["gemma-4-26b", "qwen3-coder-next", "qwen4-35b-a3b", "xing4"]);
  });
});

describe("çalıştırıcı geçişi", () => {
  it("ollama → aynı ollama: boşaltma yok; farklı ollama: önceki keep_alive 0 ile boşalır", async () => {
    const sim = simOf({ ollama: ["a:latest"] });
    await prepareLocalRuntime("ollama:a", deps(sim));
    expect(unloads(sim)).toEqual([]);
    expect(sim.ollama).toEqual(["a:latest"]);
    await prepareLocalRuntime("ollama:b", deps(sim));
    expect(unloads(sim)).toEqual(["POST /api/generate"]);
    expect(sim.ollama).toEqual([]);
    expect(stops(sim)).toEqual([]);
  });

  it("llama → ollama: llama-server SSH ile durur, sonra Ollama çalışır", async () => {
    const sim = simOf({ llama: { state: "ready", models: ["gemma-4-26b"] } });
    await prepareLocalRuntime("ollama:qwen", deps(sim));
    expect(stops(sim)).toHaveLength(1);
    expect(stops(sim)[0]!.target).toBe("linux-ev");
    expect(sim.llama.state).toBe("down");
    expect(starts(sim)).toEqual([]);
  });

  it("ollama → llama: Ollama boşalır, llama-server başlar, /health 503 → 200 beklenir", async () => {
    const sim = simOf({ ollama: ["big:latest"] });
    await prepareLocalRuntime("llama:gemma-4-26b", deps(sim));
    expect(unloads(sim)).toEqual(["POST /api/generate"]);
    expect(sim.ollama).toEqual([]);
    expect(starts(sim)).toHaveLength(1);
    const s = starts(sim)[0]!.script;
    expect(s).toContain("gemma4-26b/gemma-4-26B-A4B-it-UD-Q4_K_XL.gguf");
    expect(s).toContain("--alias 'gemma4-26b'");
    expect(s).toContain("-c 32768");
    // Gemma'nın okuması kartta zaman aşımına uğrayıp sunucuyu çökertiyordu (2026-12-24): işlemcide kalır.
    expect(s).toContain("GGML_OP_OFFLOAD_MIN_BATCH=999999 nohup");
    expect(s).toContain("-ngl 0 -t 6 -ub 2048 -lm mmap -lzm on --reasoning off");
    expect(s).not.toContain("-dev none");
    expect(s).toContain("build-vk");
    expect(sim.http.filter((h) => h === "GET /health").length).toBeGreaterThanOrEqual(2);
    expect(sim.llama.state).toBe("ready");
    // Ollama boşaltması başlatmadan önce
    expect(sim.http.indexOf("POST /api/generate")).toBeLessThan(sim.http.indexOf("GET /health"));
  });

  it("okunan istem diske saklanır; desteklemeyen llama-server kayıtsız açılır, kapanışta yazma beklenir", () => {
    const s = llamaStartScript({ id: "m", path: "./m/m.gguf", size: 1, folder: "m", stem: "m" }, { binary: "vk", ctx: 16384 }, 8080);
    expect(s).toContain("grep -q -- --cache-disk-max-size");
    expect(s).toContain("GGML_OP_OFFLOAD_MIN_BATCH=256 nohup"); // öteki modeller okumada kartı kullanır
    // Taslaklı yazma yalnız ölçülen modelde ve sunucu tanıyorsa.
    expect(s).not.toContain("--spec-type");
    const swift = llamaStartScript({ id: "swift-qwen4-35b-a3b", path: "./s/s.gguf", size: 1, folder: "s", stem: "s" }, { binary: "vk", ctx: 16384 }, 8080);
    expect(swift).toContain('grep -q -- ngram-map-k; then set -- "$@" --spec-type ngram-map-k; else');
    expect(s).toContain('set -- --cache-disk "$HOME/.cache/mygort-llama" --cache-disk-max-size $MAX; else echo');
    // Sınır boş yere bağlı: betiğin o satırı gerçek kabukta, sahte df ve du ile koşar.
    const line = s.split("\n").find((l) => l.includes("--cache-disk-max-size $MAX"))!;
    const cap = (freeKb: number, usedKb: number): string => {
      const home = mkdtempSync(join(tmpdir(), "llama-cache-"));
      try {
        const fake = `BIN=echo; echo() { builtin echo --cache-disk-max-size "$@"; }; df() { builtin echo h; builtin echo x 1 1 ${freeKb}; }; du() { printf "${usedKb}\\tx"; }`;
        return execFileSync("bash", ["-c", `${fake}\n${line}\nbuiltin echo "$4"`], { env: { ...process.env, HOME: home }, encoding: "utf-8" }).trim();
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    };
    expect(cap(24 * 1024 * 1024, 0)).toBe("12288");
    expect(cap(14 * 1024 * 1024, 10 * 1024 * 1024)).toBe("12288");
    expect(cap(200 * 1024 * 1024, 0)).toBe("20480");
    expect(s).toContain('-lm mmap -lzm on "$@" >');
    expect(LLAMA_STOP_SCRIPT).toContain("[ $i -lt 120 ]");
  });

  it("model sınavda ölçüldüğü ayarla, varsayılanı aynı olan ya da ölçülmemiş model bayraksız başlar", () => {
    const flag = (stem: string): string => measuredFlags({ id: stem.toLowerCase(), path: `./${stem}.gguf`, size: 1, folder: "", stem });
    expect(flag("Muse-Glimmer-1.5-30B-INT4-Q4_K")).toBe(" --reasoning-effort low");
    expect(flag("gemma-4-26B-A4B-it")).toBe(" --reasoning off");
    expect(flag("MiniCPM5-15B-A2.5B-Q6_K")).toBe(" --reasoning off --temp 1.0 --top-p 0.95 --top-k 0 --min-p 0"); // düşünme kapalı ölçüldü; ayar ölçümle aynı kalmalı
    expect(flag("cascade-3-Q4_K_M")).toBe(" --reasoning off --temp 1.0 --top-p 0.95 --top-k 0 --min-p 0");
    expect(flag("Qwen4-35B-A3B-Cyber-v4-Q4_K_M")).toBe(" --reasoning-effort high --temp 0.6 --top-p 0.95 --top-k 20 --min-p 0");
    expect(measuredFlags({ id: "qwen4-cyber-v4", path: "./x.gguf", size: 1, folder: "", stem: "x" })).toContain("--temp 0.6");
    expect(flag("Swift-Qwen4-35B-A3B-IQ4_XS")).toBe("");
    expect(flag("Concise-NemoChonk-Nano-95B")).toBe("");
    expect(flag("Qwen4-35B-A3B")).toBe("");
  });

  it("çok parçalı Qwen4 (29,8 GiB): ağırlıklar işlemcide, okuma Vulkan'da", async () => {
    const sim = simOf();
    await prepareLocalRuntime("llama:qwen4-35b-a3b", deps(sim));
    const s = starts(sim)[0]!.script;
    expect(s).toContain("00001-of-00002.gguf");
    expect(s).toContain("-ngl 0");
    expect(s).not.toContain("--reasoning");
    expect(s).toContain("-c 32768");
    expect(s).not.toContain("-dev none");
  });

  it("Vulkan'a sığmayan model: yalnız işlemci, -c 16384, ağırlıklar diskten eşlenir", async () => {
    const sim = simOf();
    await prepareLocalRuntime("llama:qwen3-coder-next", deps(sim));
    const s = starts(sim)[0]!.script;
    expect(s).toContain("-ngl 0");
    expect(s).toContain("-c 16384");
    expect(s).toContain("-lm mmap --no-repack");
    expect(s).not.toContain("-lzm");
    expect(s).toContain("-dev none");
  });

  it("llama → llama aynı model (--alias farklı yazım): yeniden başlatma yok", async () => {
    const sim = simOf({ llama: { state: "ready", models: ["gemma-4-26b"] } });
    await prepareLocalRuntime("llama:gemma-4-26b", deps(sim));
    await prepareLocalRuntime("llama:gemma4-26b", deps(sim));
    expect(starts(sim)).toEqual([]);
    expect(stops(sim)).toEqual([]);
  });

  it("aynı model kısa bağlamla açık kalmış: bir kez yeniden açılır, sonra dokunulmaz", async () => {
    const sim = simOf({ llama: { state: "ready", models: ["xing4"], ctx: 16384 } });
    await prepareLocalRuntime("llama:xing4", deps(sim));
    expect(stops(sim)).toHaveLength(1);
    expect(starts(sim)[0]!.script).toContain("-c 32768");
    sim.llama.ctx = 20000; // sunucu istenenden az bildirse de bu sürecin açtığı sunucu döngüye girmez
    await prepareLocalRuntime("llama:xing4", deps(sim));
    expect(starts(sim)).toHaveLength(1);
  });

  it("llama → llama farklı model: eski durur, yeni başlar", async () => {
    const sim = simOf({ llama: { state: "ready", models: ["gemma-4-26b"] } });
    await prepareLocalRuntime("llama:xing4", deps(sim));
    expect(stops(sim)).toHaveLength(1);
    expect(starts(sim)).toHaveLength(1);
    expect(starts(sim)[0]!.script).toContain("xing4_0-29b-iq4_xs.gguf");
  });

  it("başlarken kapanan llama-server: günlük sonuyla görünür hata", async () => {
    const sim = simOf({ dieOnStart: true });
    await expect(prepareLocalRuntime("llama:xing4", deps(sim))).rejects.toThrow(/error loading model/);
  });

  it("Pasif: SSH ya da boşaltma çağrısı yok", async () => {
    const sim = simOf({ llama: { state: "ready", models: ["gemma-4-26b"] }, ollama: ["a"] });
    await prepareLocalRuntime("ollama:b", deps(sim, { enabled: false }));
    await prepareLocalRuntime("llama:xing4", deps(sim, { enabled: false }));
    expect(sim.ssh).toEqual([]);
    expect(sim.http).toEqual([]);
  });

  it("bulut modeli: hiçbir şey yapılmaz", async () => {
    const sim = simOf({ llama: { state: "ready", models: ["gemma-4-26b"] } });
    await prepareLocalRuntime("claude-sonnet-5", deps(sim));
    expect(sim.ssh).toEqual([]);
    expect(sim.http).toEqual([]);
  });

  it("mutex: aynı anda gelen çağrılar sırayla yürür", async () => {
    const sim = simOf();
    const order: string[] = [];
    const slow = deps(sim, {
      sleep: async (ms: number) => {
        sim.clock += ms;
        await new Promise((r) => setTimeout(r, 2));
      },
    });
    const run = fakeRun(sim);
    const traced: CommandRunner = async (t, script) => {
      if (script.includes("nohup")) order.push("start " + /--alias '([^']+)'/.exec(script)?.[1]);
      if (script.includes("pkill")) order.push("stop");
      return run(t, script);
    };
    const d = { ...slow, run: traced };
    await Promise.all([
      prepareLocalRuntime("llama:gemma-4-26b", d).then(() => order.push("done gemma")),
      prepareLocalRuntime("llama:xing4", d).then(() => order.push("done xing4")),
    ]);
    expect(order).toEqual(["start gemma4-26b", "done gemma", "stop", "start xing4", "done xing4"]);
  });
});
