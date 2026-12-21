// llama — llama.cpp (llama-server) yerel çalıştırıcı desteği (Ümit 2026-12-21).
// Testler MYGORT_HOME ile geçici dizine yazar; kullanıcının ~/.mygort dosyasına dokunmaz. Linux sunucuya bağlanılmaz:
// sahte bir HTTP sunucusu llama-server'ın uçlarını taklit eder.

import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import {
  DEFAULT_LLAMA_URL,
  getActiveLlamaUrl,
  isLlamaModel,
  llamaModelName,
  listLlamaModels,
  parseLlamaModels,
  resolveLlamaUrl,
  setActiveLlamaUrl,
} from "../src/llama.js";
import { isLocalModel, isPassiveLocalModel, localBaseUrl, localModelName, setActiveLocalModelsConfig } from "../src/local-models.js";
import { loadConfig, persistLlamaUrl, persistOllamaUrl, readLlamaUrl } from "../src/config.js";
import { resolveLlmClient } from "../src/claude-api.js";

let dir = "";
let prevHome: string | undefined;
let prevEnv: string | undefined;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "mygort-llama-"));
  prevHome = process.env.MYGORT_HOME;
  prevEnv = process.env.MYGORT_LLAMA_URL;
  process.env.MYGORT_HOME = dir;
  delete process.env.MYGORT_LLAMA_URL;
});

afterEach(async () => {
  setActiveLocalModelsConfig(null);
  setActiveLlamaUrl(null);
  if (prevHome === undefined) delete process.env.MYGORT_HOME;
  else process.env.MYGORT_HOME = prevHome;
  if (prevEnv === undefined) delete process.env.MYGORT_LLAMA_URL;
  else process.env.MYGORT_LLAMA_URL = prevEnv;
  await rm(dir, { recursive: true, force: true });
});

describe("kimlik ve adres", () => {
  it("llama: öneki tanınır, ad önek atılarak alınır", () => {
    expect(isLlamaModel("llama:Qwen3-Coder-Next-Q4_K_M.gguf")).toBe(true);
    expect(isLlamaModel("llama:")).toBe(false);
    expect(isLlamaModel("ollama:qwen3:8b")).toBe(false);
    expect(isLlamaModel(undefined)).toBe(false);
    expect(llamaModelName("llama:gemma-4-26B")).toBe("gemma-4-26B");
    expect(localModelName("llama:gemma-4-26B")).toBe("gemma-4-26B");
  });

  it("llama: yerel modeldir; Pasifken buluta düşen yerel model sayılır", async () => {
    expect(isLocalModel("llama:x")).toBe(true);
    await fs.writeFile(join(dir, "config.json"), JSON.stringify({ selected_models: { main: "claude-sonnet-5" }, local_models: { enabled: true } }));
    await loadConfig();
    expect(isPassiveLocalModel("llama:x")).toBe(false);
    await fs.writeFile(join(dir, "config.json"), JSON.stringify({ selected_models: { main: "claude-sonnet-5" }, local_models: { enabled: false } }));
    await loadConfig();
    expect(isPassiveLocalModel("llama:x")).toBe(true);
    expect(isPassiveLocalModel("ollama:x")).toBe(true);
    expect(isPassiveLocalModel("claude-sonnet-5")).toBe(false);
  });

  it("adres: ayar, yoksa MYGORT_LLAMA_URL, yoksa varsayılan", () => {
    expect(resolveLlamaUrl({}, {})).toBe(DEFAULT_LLAMA_URL);
    expect(DEFAULT_LLAMA_URL).toBe("http://127.0.0.1:8080");
    expect(resolveLlamaUrl({}, { MYGORT_LLAMA_URL: "http://192.168.1.172:8080/" })).toBe("http://192.168.1.172:8080");
    expect(resolveLlamaUrl({ llama_url: "http://10.0.0.5:8080" }, { MYGORT_LLAMA_URL: "http://192.168.1.172:8080" })).toBe("http://10.0.0.5:8080");
    expect(resolveLlamaUrl({ llama_url: "bozuk" }, {})).toBe(DEFAULT_LLAMA_URL);
  });
});

describe("model listesi", () => {
  it("OpenAI biçimi { data: [{ id }] } ve { models: [...] } okunur", () => {
    expect(parseLlamaModels({ object: "list", data: [{ id: "b.gguf" }, { id: "a.gguf" }] })).toEqual([{ name: "a.gguf" }, { name: "b.gguf" }]);
    expect(parseLlamaModels({ models: [{ name: "m1", model: "m1" }] })).toEqual([{ name: "m1" }]);
    expect(parseLlamaModels({ nope: 1 })).toBeNull();
  });

  it("sahte llama-server: GET /v1/models listelenir", async () => {
    const seen: string[] = [];
    const srv = await startServer((req, res) => {
      seen.push(req.method + " " + req.url);
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ object: "list", data: [{ id: "Qwen3-Coder-Next-Q4_K_M.gguf", object: "model" }] }));
    });
    try {
      const r = await listLlamaModels(srv.url + "/");
      expect(r).toEqual({ ok: true, url: srv.url, models: [{ name: "Qwen3-Coder-Next-Q4_K_M.gguf" }] });
      expect(seen).toEqual(["GET /v1/models"]);
    } finally {
      await srv.close();
    }
  });

  it("sunucu kapalıysa istisna yok, ok: false ve okunur hata", async () => {
    const srv = await startServer(() => undefined);
    const url = srv.url;
    await srv.close();
    const r = await listLlamaModels(url, { timeoutMs: 2000 });
    expect(r.ok).toBe(false);
    expect(r.models).toEqual([]);
    expect(r.error).toMatch(/ulaşılamadı|ECONNREFUSED/);
    const bad = await listLlamaModels("ftp://x");
    expect(bad.ok).toBe(false);
  });
});

describe("ayar kaydı", () => {
  it("llama_url yazılır; ollama_url ve phase_models silinmez", async () => {
    const before = {
      ollama_url: "http://192.168.1.172:11434",
      selected_models: { main: "claude-sonnet-5", translator: "claude-sonnet-5", phase_models: { "8": "ollama:qwen3:8b" } },
      local_models: { n_ctx: 32768, unload_on_phase_change: true, enabled: true },
    };
    await fs.writeFile(join(dir, "config.json"), JSON.stringify(before));
    expect(await readLlamaUrl()).toBe(DEFAULT_LLAMA_URL);
    const saved = await persistLlamaUrl("http://192.168.1.172:8080/");
    expect(saved).toBe("http://192.168.1.172:8080");
    const raw = JSON.parse(await fs.readFile(join(dir, "config.json"), "utf-8"));
    expect(raw.llama_url).toBe("http://192.168.1.172:8080");
    expect(raw.ollama_url).toBe(before.ollama_url);
    expect(raw.selected_models.phase_models).toEqual(before.selected_models.phase_models);
    expect(raw.local_models).toEqual(before.local_models);
    expect(getActiveLlamaUrl()).toBe("http://192.168.1.172:8080");
    const c = await loadConfig();
    expect(c.llama_url).toBe("http://192.168.1.172:8080");
    expect(localBaseUrl("llama:any")).toBe("http://192.168.1.172:8080");

    // Ollama adresi sonradan değişince llama_url kalır
    await persistOllamaUrl("http://127.0.0.1:11434");
    const raw2 = JSON.parse(await fs.readFile(join(dir, "config.json"), "utf-8"));
    expect(raw2.llama_url).toBe("http://192.168.1.172:8080");
    await expect(persistLlamaUrl("192.168.1.172:8080")).rejects.toThrow(/http/);
  });
});

describe("çalıştırma", () => {
  it("llama: model isteği llama-server'a öneksiz model adıyla gider ve cevap okunur", async () => {
    const seen: Array<{ method?: string; url?: string; body: Record<string, unknown> }> = [];
    const srv = await startServer((req, res) => {
      let data = "";
      req.on("data", (c) => (data += c));
      req.on("end", () => {
        const body = data ? JSON.parse(data) : {};
        seen.push({ method: req.method, url: req.url, body });
        res.setHeader("content-type", "application/json");
        if (body.stream) {
          res.setHeader("content-type", "text/event-stream");
          const msg = { id: "msg_1", type: "message", role: "assistant", model: "gemma-4-26B", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 3, output_tokens: 0 } };
          const ev = (type: string, d: unknown) => res.write("event: " + type + "\ndata: " + JSON.stringify(d) + "\n\n");
          ev("message_start", { type: "message_start", message: msg });
          ev("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
          ev("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "merhaba llama" } });
          ev("content_block_stop", { type: "content_block_stop", index: 0 });
          ev("message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 2 } });
          ev("message_stop", { type: "message_stop" });
          res.end();
          return;
        }
        res.end(
          JSON.stringify({
            id: "msg_1",
            type: "message",
            role: "assistant",
            model: "gemma-4-26B",
            content: [{ type: "text", text: "merhaba llama" }],
            stop_reason: "end_turn",
            stop_sequence: null,
            usage: { input_tokens: 3, output_tokens: 2 },
          }),
        );
      });
    });
    try {
      await fs.writeFile(join(dir, "config.json"), JSON.stringify({ selected_models: { main: "claude-sonnet-5" }, llama_url: srv.url, local_models: { enabled: true } }));
      await loadConfig();
      const { client, model } = resolveLlmClient({ local_models: { n_ctx: 16384, unload_on_phase_change: true, enabled: true } } as never, "main", "k", "llama:gemma-4-26B");
      expect(model).toBe("llama:gemma-4-26B");
      const resp = await client.messages.create({ model, max_tokens: 16, messages: [{ role: "user", content: "selam" }] });
      const text = resp.content.map((b) => (b.type === "text" ? b.text : "")).join("");
      expect(text).toBe("merhaba llama");
      expect(seen).toHaveLength(1);
      expect(seen[0].method).toBe("POST");
      expect(seen[0].url).toBe("/v1/messages");
      expect(seen[0].body.model).toBe("gemma-4-26B");
    } finally {
      await srv.close();
    }
  });
});

async function startServer(
  handler: (req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => void,
): Promise<{ url: string; close: () => Promise<void>; server: Server }> {
  const server = createServer(handler);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as AddressInfo).port;
  return {
    url: "http://127.0.0.1:" + port,
    server,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
