// Uzun sabit talimat iş yokken bir kez okunur (2026-12-24): önceden okunan metin gerçek isteğin başıyla aynı olmalı, yoksa
// llama-server hiçbir şeyi yeniden kullanamaz.
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fixedRequestOf, runTurn, type RunTurnOptions } from "../src/claude-api.js";
import type { MyGortConfig } from "../src/config.js";
import * as ipc from "../src/ipc.js";
import { setActiveLlamaUrl } from "../src/llama.js";
import {
  alreadyRead,
  fixedRequestKey,
  isLongFixed,
  jobPart,
  LocalSlotManager,
  noticeFixedRead,
  readAhead,
  runLocalSingleShot,
  type FixedRequest,
} from "../src/local-models.js";

const MODEL = "llama:swift";
const LONG = "kural ve açıklama ".repeat(4000);
let dir: string;
let server: Server;
let bodies: Array<{ system: unknown; tools?: unknown; max_tokens: number; messages: unknown[] }>;
let hang = false;

const sse = (events: object[]): string => events.map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
const REPLY = sse([
  { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "swift", content: [], stop_reason: null, usage: { input_tokens: 40, output_tokens: 0 } } },
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "tamam" } },
  { type: "content_block_stop", index: 0 },
  { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } },
  { type: "message_stop" },
]);

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "onceden-"));
  vi.stubEnv("MYGORT_HOME", dir);
  bodies = [];
  hang = false;
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d: Buffer) => (raw += d.toString()));
    req.on("end", () => {
      if (!req.url?.includes("/messages")) return void res.end("{}");
      bodies.push(JSON.parse(raw));
      res.writeHead(200, { "content-type": "text/event-stream" });
      if (hang) res.flushHeaders();
      else res.end(REPLY);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  setActiveLlamaUrl(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
});
afterEach(async () => {
  setActiveLlamaUrl(undefined);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  rmSync(dir, { recursive: true, force: true });
});

const config = { claude_code_flags: { effort: "high", betas: [] }, selected_models: { model_tiers: {} }, local_models: {} } as unknown as MyGortConfig;
const tools = [{ name: "Read", description: "oku", input_schema: { type: "object", properties: {} } }] as unknown as RunTurnOptions["tools"];

describe("önceden okuma", () => {
  it("ajan döngüsünün ilk isteğiyle aynı talimatı ve araçları okutur, tek token üretir", async () => {
    const opts = { system: `${LONG}${jobPart("proje A")}`, model: MODEL, tools };
    const req = fixedRequestOf(config, opts);
    expect(isLongFixed(req)).toBe(true);
    expect(alreadyRead(req)).toBe(false);
    await readAhead(req, new AbortController());
    expect(alreadyRead(req)).toBe(true);
    await runTurn(config, "", { ...opts, messages: [{ role: "user", content: "iş" }] }, () => undefined);
    const [ahead, real] = bodies;
    expect(ahead!.max_tokens).toBe(1);
    expect(ahead!.system).toEqual(real!.system);
    expect(ahead!.tools).toEqual(real!.tools);
    expect(JSON.stringify(real!.messages)).toContain("proje A");
  });
  it("tek çağrılık yolda da aynı talimat gider", async () => {
    await readAhead({ modelId: MODEL, system: LONG }, new AbortController());
    await runLocalSingleShot({ modelId: MODEL, systemPrompt: `${LONG}${jobPart("durum")}`, userMessage: "iş" } as Parameters<typeof runLocalSingleShot>[0]);
    expect(bodies[1]!.system).toEqual(bodies[0]!.system);
  });
  it("başka model istenirse kesilir ve okunmamış sayılır", async () => {
    hang = true;
    const m = new LocalSlotManager({ prepareRuntime: async () => undefined });
    const req: FixedRequest = { modelId: MODEL, system: LONG };
    const p = readAhead(req, new AbortController(), m).catch((e: unknown) => e);
    await vi.waitFor(() => expect(bodies.length).toBe(1));
    await m.prepareRuntimeFor("llama:gemma4-26b");
    expect(await p).toBeInstanceOf(Error);
    expect(alreadyRead(req)).toBe(false);
    expect(m.reading).toBeNull();
  });
  it("anahtar metne, araçlara ve modele bağlı", () => {
    const base: FixedRequest = { modelId: MODEL, system: LONG };
    const keys = [base, { ...base, system: `${LONG}x` }, { ...base, modelId: "llama:gemma4-26b" }, { ...base, tools: tools as never }].map(fixedRequestKey);
    expect(new Set(keys).size).toBe(4);
  });
  it("baştan okuma sohbete yazılır: ilk kez okurken ve diskteki kayıt tutmadığında", async () => {
    const said = vi.spyOn(ipc, "emitChatMessage").mockImplementation(() => undefined);
    const req: FixedRequest = { modelId: MODEL, system: LONG };
    await noticeFixedRead(req, async () => 24_000, (n) => n);
    await noticeFixedRead(req, async () => 300, (n) => n);
    expect(said).toHaveBeenCalledTimes(1);
    expect(said.mock.calls[0]![1]).toContain("Talimat baştan okunuyor");
    await noticeFixedRead(req, async () => 24_000, (n) => n);
    expect(said.mock.calls[1]![1]).toContain("yeniden baştan okudu");
    await noticeFixedRead({ modelId: MODEL, system: "kısa" }, async () => 24_000, (n) => n);
    expect(said).toHaveBeenCalledTimes(2);
  });
});
