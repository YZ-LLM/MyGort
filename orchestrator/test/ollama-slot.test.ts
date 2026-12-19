// Ümit 2026-12-20: Ollama modelleri Magnitude ile aynı tek yuvayı paylaşır; ajan Ollama'nın Anthropic uyumlu ucuna gider.
// Testler sahte Ollama sunucusuyla (yerel http) ve sahte yuva işlemleriyle koşar; gerçek Ollama ya da Magnitude kullanılmaz.
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
  MAGNITUDE_TEAM_MODELS,
  MagnitudeSlotManager,
  isLocalModel,
  isMagnitudeModel,
  makeMagnitudeAnthropicClient,
  withRequestModel,
  type OllamaSlotOps,
} from "../src/magnitude.js";
import {
  getActiveOllamaUrl,
  isOllamaModel,
  ollamaContextShortfall,
  ollamaLoad,
  ollamaLoadedModels,
  ollamaModelName,
  ollamaUnload,
  setActiveOllamaUrl,
} from "../src/ollama.js";
import { runLocalWriter } from "../src/phase-8-local-writer.js";

function fakeOllamaOps(state: { loaded: Map<string, number | null>; log: string[] }, opts: { loadError?: string } = {}): OllamaSlotOps {
  return {
    load: async (m) => {
      state.log.push("load:" + m);
      if (opts.loadError) return opts.loadError;
      state.loaded.set(m, state.loaded.get(m) ?? 16384);
      return null;
    },
    unload: async (m) => {
      state.log.push("unload:" + m);
      state.loaded.delete(m);
      return null;
    },
    loaded: async () => ({ ok: true, models: [...state.loaded].map(([name, context_length]) => ({ name, context_length })) }),
  };
}

function cliRecorder(log: string[]) {
  return async (args: string[]) => {
    log.push("cli:" + args.slice(0, 2).join(" "));
    if (args[0] === "status") return { stdout: "  Runtime Ready\n  Active model mock\n", stderr: "" };
    return { stdout: "{}", stderr: "" };
  };
}

const QWEN = "ollama:qwen3.5-9b-kimi-k3:q6_k";
const V2 = "ollama:hf.co/yuxinlu1/gemma-4-12B-agentic-fable5-composer2.5-v2-3.5x-tau2-GGUF:Q4_K_M";

describe("Ollama model kimliği", () => {
  it("ollama: öneki Ollama modelidir ve yerel sayılır; Magnitude kimlikleri aynen", () => {
    expect(isOllamaModel(QWEN)).toBe(true);
    expect(isOllamaModel("ollama:")).toBe(false);
    expect(isOllamaModel("claude-opus-5-5")).toBe(false);
    expect(ollamaModelName(QWEN)).toBe("qwen3.5-9b-kimi-k3:q6_k");
    expect(isLocalModel(QWEN)).toBe(true);
    expect(isLocalModel(MAGNITUDE_TEAM_MODELS.E4B)).toBe(true);
    expect(isLocalModel("claude-opus-5-5")).toBe(false);
    expect(isMagnitudeModel(QWEN)).toBe(false);
  });

  it("istek gövdesinde model adı öneksiz yazılır; bozuk gövde aynen kalır", () => {
    expect(JSON.parse(withRequestModel(JSON.stringify({ model: QWEN, max_tokens: 5 }), "qwen")).model).toBe("qwen");
    expect(withRequestModel("bozuk", "qwen")).toBe("bozuk");
  });

  it("etkin adres ayardan; geçersizse varsayılan", () => {
    setActiveOllamaUrl("http://127.0.0.1:11500/");
    expect(getActiveOllamaUrl()).toBe("http://127.0.0.1:11500");
    setActiveOllamaUrl("adres değil");
    expect(getActiveOllamaUrl()).toBe("http://127.0.0.1:11434");
  });

  it("bağlam yetmezse görünür neden; yeterse ya da bilinmiyorsa null", () => {
    expect(ollamaContextShortfall("qwen", 4096, 16384)).toMatch(/4096.*16384/);
    expect(ollamaContextShortfall("qwen", 16384, 16384)).toBeNull();
    expect(ollamaContextShortfall("qwen", null, 16384)).toBeNull();
  });
});

describe("ortak tek yuva (Magnitude + Ollama)", () => {
  it("Ollama modeli istenince Magnitude boşaltılır, öteki Ollama modeli boşaltılır, model yüklenip bağlamı denetlenir", async () => {
    const st = { loaded: new Map<string, number | null>([["eski-model", 8192]]), log: [] as string[] };
    const mgr = new MagnitudeSlotManager({ pollIntervalMs: 1, runCli: cliRecorder(st.log), ollama: fakeOllamaOps(st) });
    await mgr.withModel(QWEN, { n_ctx: 16384 }, async () => {
      expect(mgr.getActiveModelId()).toBe(QWEN);
    });
    expect(st.log).toEqual(["cli:models stop", "unload:eski-model", "load:qwen3.5-9b-kimi-k3:q6_k"]);
  });

  it("Ollama'dan Magnitude'a geçişte Ollama modeli keep_alive ile boşaltılır, sonra Magnitude yüklenir", async () => {
    const st = { loaded: new Map<string, number | null>(), log: [] as string[] };
    const mgr = new MagnitudeSlotManager({ pollIntervalMs: 1, runCli: cliRecorder(st.log), ollama: fakeOllamaOps(st) });
    await mgr.withModel(QWEN, { n_ctx: 16384 }, async () => undefined);
    st.log.length = 0;
    await mgr.withModel(MAGNITUDE_TEAM_MODELS.E4B, { n_ctx: 16384 }, async () => {
      expect(mgr.getActiveModelId()).toBe(MAGNITUDE_TEAM_MODELS.E4B);
    });
    expect(st.log[0]).toBe("unload:qwen3.5-9b-kimi-k3:q6_k");
    expect(st.log).toContain("cli:models load");
    expect(st.log.indexOf("unload:qwen3.5-9b-kimi-k3:q6_k")).toBeLessThan(st.log.indexOf("cli:models load"));
    expect(st.loaded.size).toBe(0);
  });

  it("iki Ollama modeli arasında geçiş: önceki boşaltılır; aynı model ikinci kez yüklenmez", async () => {
    const st = { loaded: new Map<string, number | null>(), log: [] as string[] };
    const mgr = new MagnitudeSlotManager({ pollIntervalMs: 1, runCli: cliRecorder(st.log), ollama: fakeOllamaOps(st) });
    await mgr.withModel(QWEN, { n_ctx: 16384 }, async () => undefined);
    await mgr.withModel(QWEN, { n_ctx: 16384 }, async () => undefined);
    expect(st.log.filter((l) => l.startsWith("load:"))).toHaveLength(1);
    await mgr.withModel(V2, { n_ctx: 16384 }, async () => undefined);
    expect(st.log).toContain("unload:qwen3.5-9b-kimi-k3:q6_k");
    expect([...st.loaded.keys()]).toEqual([ollamaModelName(V2)]);
    // Ollama → Ollama geçişinde Magnitude yeniden durdurulmaz
    expect(st.log.filter((l) => l === "cli:models stop")).toHaveLength(1);
  });

  it("Magnitude kapalıysa (enabled=false) Ollama modeline geçerken Magnitude komutu çalışmaz", async () => {
    const st = { loaded: new Map<string, number | null>(), log: [] as string[] };
    const mgr = new MagnitudeSlotManager({ pollIntervalMs: 1, runCli: cliRecorder(st.log), ollama: fakeOllamaOps(st) });
    await mgr.withModel(QWEN, { enabled: false, n_ctx: 16384 }, async () => undefined);
    expect(st.log.some((l) => l.startsWith("cli:"))).toBe(false);
  });

  it("model düşük bağlamla yüklendiyse görünür hata, model boşaltılır, yuva boş kalır", async () => {
    const st = { loaded: new Map<string, number | null>([["qwen3.5-9b-kimi-k3:q6_k", 4096]]), log: [] as string[] };
    const mgr = new MagnitudeSlotManager({ pollIntervalMs: 1, runCli: cliRecorder(st.log), ollama: fakeOllamaOps(st) });
    await expect(mgr.withModel(QWEN, { n_ctx: 16384 }, async () => "çalışmamalı")).rejects.toThrow(/4096.*16384/);
    expect(mgr.getActiveModelId()).toBeNull();
    expect(st.loaded.size).toBe(0);
  });

  it("model yüklenemezse görünür hata; yuva boş kalır", async () => {
    const st = { loaded: new Map<string, number | null>(), log: [] as string[] };
    const mgr = new MagnitudeSlotManager({
      pollIntervalMs: 1,
      runCli: cliRecorder(st.log),
      ollama: fakeOllamaOps(st, { loadError: "HTTP 404" }),
    });
    await expect(mgr.withModel(QWEN, { n_ctx: 16384 }, async () => undefined)).rejects.toThrow(/yüklenemedi.*HTTP 404/);
    expect(mgr.getActiveModelId()).toBeNull();
  });

  it("unload (faz geçişi, iptal, kapanış) etkin Ollama modelini boşaltır", async () => {
    const st = { loaded: new Map<string, number | null>(), log: [] as string[] };
    const mgr = new MagnitudeSlotManager({ pollIntervalMs: 1, runCli: cliRecorder(st.log), ollama: fakeOllamaOps(st) });
    await mgr.withModel(QWEN, { n_ctx: 16384 }, async () => undefined);
    await mgr.unload("phase-transition:8");
    expect(st.log.at(-1)).toBe("unload:qwen3.5-9b-kimi-k3:q6_k");
    expect(mgr.getActiveModelId()).toBeNull();
  });
});

// Sahte Ollama sunucusu: /api/generate, /api/ps ve Anthropic uyumlu /v1/messages.
let server: Server | null = null;
afterEach(async () => {
  if (server) await new Promise<void>((r) => server!.close(() => r()));
  server = null;
  setActiveOllamaUrl(null);
});

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  let raw = "";
  for await (const c of req) raw += c;
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

async function startFake(): Promise<{ url: string; seen: Array<{ path: string; body: Record<string, unknown> }> }> {
  const seen: Array<{ path: string; body: Record<string, unknown> }> = [];
  server = createServer(async (req, res) => {
    const b = await body(req);
    seen.push({ path: req.url ?? "", body: b });
    res.setHeader("content-type", "application/json");
    if (req.url === "/api/ps") return res.end(JSON.stringify({ models: [{ name: "qwen", context_length: 16384 }] }));
    if (req.url === "/api/generate") return res.end(JSON.stringify({ done: true }));
    if (req.url === "/v1/messages") {
      return res.end(
        JSON.stringify({
          id: "msg_1",
          type: "message",
          role: "assistant",
          model: b.model,
          content: [{ type: "text", text: "merhaba" }],
          stop_reason: "end_turn",
          usage: { input_tokens: 3, output_tokens: 1 },
        }),
      );
    }
    res.statusCode = 404;
    res.end("{}");
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", () => r()));
  return { url: `http://127.0.0.1:${(server!.address() as AddressInfo).port}`, seen };
}

describe("Ollama HTTP yardımcıları ve Anthropic uyumlu istemci (sahte sunucu)", () => {
  it("yükleme, boşaltma (keep_alive: 0) ve yüklü model listesi bağlamıyla", async () => {
    const fake = await startFake();
    expect(await ollamaLoad(fake.url, "qwen")).toBeNull();
    expect(await ollamaUnload(fake.url, "qwen")).toBeNull();
    expect(fake.seen.find((s) => s.path === "/api/generate" && s.body.keep_alive === 0)?.body.model).toBe("qwen");
    expect(await ollamaLoadedModels(fake.url)).toEqual({ ok: true, models: [{ name: "qwen", context_length: 16384 }] });
  });

  it("sunucu kapalıysa görünür hata metni", async () => {
    const res = await ollamaLoadedModels("http://127.0.0.1:1", { timeoutMs: 2000 });
    expect(res.ok).toBe(false);
    expect(await ollamaUnload("http://127.0.0.1:1", "qwen", { timeoutMs: 2000 })).not.toBeNull();
  });

  it("istemci Ollama adresinin /v1/messages ucuna öneksiz model adıyla gider, beta başlığı ve cache_control atılır", async () => {
    const fake = await startFake();
    setActiveOllamaUrl(fake.url);
    const st = { loaded: new Map<string, number | null>(), log: [] as string[] };
    const mgr = new MagnitudeSlotManager({ pollIntervalMs: 1, runCli: cliRecorder(st.log), ollama: fakeOllamaOps(st) });
    const client = makeMagnitudeAnthropicClient("ollama:qwen", { enabled: false, n_ctx: 16384 }, { maxRetries: 0, manager: mgr });
    const resp = await client.messages.create({
      model: "ollama:qwen",
      max_tokens: 10,
      system: [{ type: "text", text: "sys", cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: "selam" }],
    });
    expect(resp.content[0]).toMatchObject({ type: "text", text: "merhaba" });
    const msg = fake.seen.find((s) => s.path === "/v1/messages");
    expect(msg?.body.model).toBe("qwen");
    expect(JSON.stringify(msg?.body.system)).not.toContain("cache_control");
    expect(mgr.getActiveModelId()).toBe("ollama:qwen");
  });
});

describe("Faz 8 Ollama yazıcısı tek yuvayı hazırlar", () => {
  it("yazımdan önce yuva boşaltılır (Magnitude ya da Ollama'daki öteki model)", async () => {
    const calls: string[] = [];
    // Hazırlık çağrısından sonra yazım hemen iptal edilir: yalnız sıra denetlenir.
    await runLocalWriter({
      writer: { kind: "ollama", ollama_model: "qwen" } as never,
      prepareOllamaSlot: async () => {
        calls.push("prepare");
        throw new Error("hazırlık-sonu");
      },
    } as never).catch((e: Error) => calls.push(e.message));
    expect(calls).toEqual(["prepare", "hazırlık-sonu"]);
  });
});

describe("model koruyucusu Ollama modelini ana modele düşürmez", () => {
  it("resolveKnownModel Ollama kimliğine dokunmaz, uyarı yok; katalog dışı Claude kimliği eskisi gibi düşer", async () => {
    const { resolveKnownModel, auditConfiguredModels } = await import("../src/model-catalog.js");
    expect(resolveKnownModel(QWEN, "claude-opus-5-5", "plan modeli")).toEqual({ model: QWEN });
    expect(auditConfiguredModels({ main: "claude-opus-5-5", plan_model: QWEN })).toEqual(
      auditConfiguredModels({ main: "claude-opus-5-5" }),
    );
    expect(resolveKnownModel("claude-yok-1", "claude-opus-4-8", "plan modeli").note).toMatch(/kataloğunda yok/);
  });
});
