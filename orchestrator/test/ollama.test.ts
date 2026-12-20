// Ollama istemcisi: model listesi, yetenekler, token tahmini ve Ollama adresi ayarı. Sahte HTTP sunucusu; gerçek Ollama yok.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codeText, oneLine } from "./helpers/source-text.js";
import { loadConfig, persistOllamaUrl, readOllamaUrl, resolveOllamaUrl } from "../src/config.js";
import { estimateTokens, listOllamaModels, ollamaCapabilities } from "../src/ollama.js";

type Handler = (req: IncomingMessage, body: string, res: ServerResponse) => void;
let handler: Handler = (_q, _b, res) => res.end();
const seen: Array<{ url: string; body: string }> = [];
let server: Server;
let base = "";

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ url: req.url ?? "", body });
      handler(req, body, res);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});
beforeEach(() => {
  seen.length = 0;
});

/** Kapalı bir kapının adresi (sunucu açılıp kapatılır). */
async function deadUrl(): Promise<string> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
  const port = (s.address() as AddressInfo).port;
  await new Promise((r) => s.close(r));
  return `http://127.0.0.1:${port}`;
}

const TAGS = {
  models: [
    { name: "zeta-coder:12b", size: 7_000_000_000, details: { parameter_size: "12B", quantization_level: "Q4_K_M" } },
    { name: "alpha:1b", details: {} },
    { name: "" },
  ],
};
const tags: Handler = (req, _b, res) => {
  if (req.url !== "/api/tags") return void res.writeHead(404).end();
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(TAGS));
};

describe("model listesi (GET /api/tags)", () => {
  it("adlar Ollama'dan gelir, ada göre sıralı; boyut ve niceleme bilgisi taşınır; adsız kayıt atlanır", async () => {
    handler = tags;
    expect(await listOllamaModels(base)).toEqual({
      ok: true,
      models: [
        { name: "alpha:1b" },
        { name: "zeta-coder:12b", parameter_size: "12B", quantization_level: "Q4_K_M", size: 7_000_000_000 },
      ],
    });
    expect(seen.map((s) => s.url)).toEqual(["/api/tags"]);
  });
  it("sunucu kapalı → görünür hata; HTTP hatası ve bozuk cevap da görünür", async () => {
    const down = await listOllamaModels(await deadUrl());
    expect(down.ok).toBe(false);
    expect(!down.ok && down.error).toContain("bağlantı reddedildi");
    handler = (_q, _b, res) => res.writeHead(500).end("x");
    expect(await listOllamaModels(base)).toEqual({ ok: false, error: "HTTP 500" });
    handler = (_q, _b, res) => res.writeHead(200).end(JSON.stringify({ hello: 1 }));
    expect(await listOllamaModels(base)).toEqual({ ok: false, error: "beklenmeyen cevap (models listesi yok)" });
  });
});

describe("model yetenekleri (POST /api/show, capabilities) — model adından değil, modelin bildirdiğinden", () => {
  it("liste döner; liste yoksa ya da okunamazsa null", async () => {
    const show = (b: unknown, status = 200): Handler => (req, _b, res) => {
      if (req.url !== "/api/show") return void res.writeHead(404).end();
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(b));
    };
    handler = show({ capabilities: ["completion", "tools"] });
    expect(await ollamaCapabilities(base, "m")).toEqual(["completion", "tools"]);
    expect(JSON.parse(seen[0]!.body)).toEqual({ model: "m" });
    handler = show({ modelfile: "x" });
    expect(await ollamaCapabilities(base, "m")).toBeNull();
    handler = show({ error: "model not found" }, 404);
    expect(await ollamaCapabilities(base, "m")).toBeNull();
    expect(await ollamaCapabilities(await deadUrl(), "m")).toBeNull();
  });
});

describe("token tahmini", () => {
  it("UTF-8 baytın üçte biri, yukarı yuvarlanmış", () => {
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("abc")).toBe(1);
    expect(estimateTokens("abcd")).toBe(2);
    expect(estimateTokens("ğ")).toBe(1);
    expect(estimateTokens("x".repeat(36_000))).toBe(12_000);
  });
});

describe("ayar: Ollama adresi", () => {
  let dir = "";
  let prevHome: string | undefined;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mygort-ollama-url-"));
    prevHome = process.env.MYGORT_HOME;
    process.env.MYGORT_HOME = dir;
  });
  afterEach(async () => {
    if (prevHome === undefined) delete process.env.MYGORT_HOME;
    else process.env.MYGORT_HOME = prevHome;
    await rm(dir, { recursive: true, force: true });
  });

  it("çözüm: yeni alan, yoksa eski Faz 8 yazar kaydındaki adres, yoksa varsayılan; bozuk adres atlanır", () => {
    expect(resolveOllamaUrl({})).toBe("http://127.0.0.1:11434");
    expect(resolveOllamaUrl({ ollama_url: " http://10.0.0.2:11434/ " })).toBe("http://10.0.0.2:11434");
    expect(resolveOllamaUrl({ phase8_writer: { ollama_url: "http://10.0.0.3:11434" } })).toBe("http://10.0.0.3:11434");
    expect(resolveOllamaUrl({ ollama_url: "ftp://x", phase8_writer: { ollama_url: "http://10.0.0.3:11434" } })).toBe("http://10.0.0.3:11434");
  });

  it("kaydet: öteki alanlar korunur, eski yazar kaydı silinir, loadConfig aynı adresi taşır; bozuk adres görünür hata", async () => {
    await writeFile(join(dir, "config.json"), JSON.stringify({ selected_models: { main: "claude-opus-5" }, phase8_writer: { kind: "ollama", ollama_url: "http://10.0.0.3:11434" } }));
    expect(await readOllamaUrl()).toBe("http://10.0.0.3:11434");
    expect(await persistOllamaUrl("http://10.0.0.9:11434/")).toBe("http://10.0.0.9:11434");
    const file = JSON.parse(await readFile(join(dir, "config.json"), "utf-8"));
    expect(file).toEqual({ selected_models: { main: "claude-opus-5" }, ollama_url: "http://10.0.0.9:11434" });
    expect((await loadConfig()).ollama_url).toBe("http://10.0.0.9:11434");
    await expect(persistOllamaUrl("10.0.0.9")).rejects.toThrow(/http/);
  });
});

describe("kablolama (kaynak metni)", () => {
  it("arayüz adresi okur, kaydeder ve modelleri Ollama'dan ister", () => {
    const idx = oneLine(codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8")));
    expect(idx).toContain('ipcRouter.register("read_ollama_url", async () => { await handleReadOllamaUrl(); });');
    expect(idx).toContain('ipcRouter.register("save_ollama_url", async (data: unknown) => {');
    expect(idx).toContain('ipcRouter.register("list_ollama_models", async (data: unknown) => {');
  });
});

describe("Ollama hata nedeni görünür", () => {
  it("yükleme hatasında Ollama'nın yazdığı neden HTTP koduyla birlikte döner", async () => {
    const { ollamaLoad } = await import("../src/ollama.js");
    const f = (async () => new Response(JSON.stringify({ error: "model requires more system memory (24.1 GiB) than is available (21.3 GiB)" }), { status: 500 })) as never;
    expect(await ollamaLoad("http://x", "m", { fetchImpl: f })).toBe("HTTP 500: model requires more system memory (24.1 GiB) than is available (21.3 GiB)");
    const plain = (async () => new Response("", { status: 500 })) as never;
    expect(await ollamaLoad("http://x", "m", { fetchImpl: plain })).toBe("HTTP 500");
  });
});
