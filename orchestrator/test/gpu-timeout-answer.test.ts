// Ekran kartı cevap sırasında zaman aşımına uğradıysa o cevap sağlam sayılmaz; aynı çağrı bir kez yinelenir, ikincisinde görünür hata.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GPU_TIMEOUT_PREFIX, isLocalModelCrash, localCrashChatText, newGpuTimeouts, suspectStateScript } from "../src/local-runtime-manager.js";
import { explainBrokenStream, makeLocalFetch, onceMoreAfterGpuTimeout, type AnswerGuard, type LocalSlotManager } from "../src/local-models.js";

const MODEL = "llama:gemma4-26b";
const BAD = `${GPU_TIMEOUT_PREFIX} (gemma4-26b): çekirdek kaydında 2 yeni satır`;
const manager = { prepareRuntimeFor: async () => undefined, ensureLoaded: async () => undefined } as unknown as LocalSlotManager;
const guardOf = (...answers: Array<string | null>): AnswerGuard => ({ before: async () => undefined, after: async () => answers.shift() ?? null });

const MESSAGE = { id: "m", type: "message", role: "assistant", model: "g", content: [{ type: "text", text: "cevap" }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } };
const SSE = [
  { type: "message_start", message: { ...MESSAGE, content: [] } },
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "cevap" } },
  { type: "content_block_stop", index: 0 },
  { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } },
  { type: "message_stop" },
].map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");

let server: Server | undefined;
afterEach(() => void server?.close());
async function client(guard: AnswerGuard): Promise<{ api: Anthropic; hits: () => number }> {
  let n = 0;
  server = createServer((req, res) => {
    n++;
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const stream = (JSON.parse(body) as { stream?: boolean }).stream === true;
      res.writeHead(200, { "content-type": stream ? "text/event-stream" : "application/json" });
      res.end(stream ? SSE : JSON.stringify(MESSAGE));
    });
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  const baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { api: new Anthropic({ apiKey: "x", baseURL, maxRetries: 0, fetch: makeLocalFetch(MODEL, null, manager, guard) }), hits: () => n };
}
const REQ = { model: MODEL, max_tokens: 5, messages: [{ role: "user" as const, content: "s" }] };

describe("cevap sırasında ekran kartı zaman aşımı", () => {
  it("akışlı cevap tam gelse de hatayla biter; bir kez yinelenince sağlam cevap döner", async () => {
    const { api, hits } = await client(guardOf(BAD, null));
    const m = await onceMoreAfterGpuTimeout(() => api.messages.stream(REQ).finalMessage());
    expect(m.content).toEqual([expect.objectContaining({ text: "cevap" })]);
    expect(hits()).toBe(2);
  });
  it("ikinci kez de olursa neden görünür ve üçüncü kez sorulmaz", async () => {
    const { api, hits } = await client(guardOf(BAD, BAD, null));
    await expect(onceMoreAfterGpuTimeout(() => api.messages.stream(REQ).finalMessage())).rejects.toThrow(GPU_TIMEOUT_PREFIX);
    expect(hits()).toBe(2);
    // üst katmanlar da aynı modeli yeniden denemez
    expect(isLocalModelCrash(BAD)).toBe(true);
    expect(localCrashChatText("karar veremedi: " + BAD)).toContain("🔴 " + GPU_TIMEOUT_PREFIX);
  });
  it("akışsız cevap içeride bir kez yinelenir; ikincisinde gerçek neden kaybolmaz", async () => {
    const ok = await client(guardOf(BAD, null));
    expect((await ok.api.messages.create(REQ)).stop_reason).toBe("end_turn");
    expect(ok.hits()).toBe(2);
    server?.close();
    const bad = await client(guardOf(BAD, BAD));
    await expect(bad.api.messages.create(REQ)).rejects.toThrow(GPU_TIMEOUT_PREFIX);
    expect(bad.hits()).toBe(2);
  });
  it("zaman aşımı yoksa tek istek gider; başka hata yinelenmez", async () => {
    const { api, hits } = await client(guardOf(null));
    await onceMoreAfterGpuTimeout(() => api.messages.stream(REQ).finalMessage());
    expect(hits()).toBe(1);
    const call = vi.fn(async () => Promise.reject(new Error("terminated")));
    await expect(onceMoreAfterGpuTimeout(call)).rejects.toThrow("terminated");
    expect(call).toHaveBeenCalledTimes(1);
  });
  it("durdurulan istekte denetim yapılmaz", async () => {
    const ac = new AbortController();
    ac.abort();
    expect(await explainBrokenStream(new Response("tam"), async () => null, ac.signal, async () => BAD).text()).toBe("tam");
  });
});

describe("çekirdek kaydı", () => {
  const deps = (host: string, ...outs: string[]) => ({ run: async () => outs.shift() ?? "", llamaUrl: `http://${host}:8080`, sshConfig: "" });
  it("ilk bakış eski satırları saymaz, sonraki yalnız yenileri verir", async () => {
    const d = deps("10.0.0.1", "63 100\n", "63 200\n", "65 300\n");
    expect(await newGpuTimeouts(MODEL, d)).toEqual({ count: 0, since: 100 });
    expect(await newGpuTimeouts(MODEL, d)).toEqual({ count: 0, since: 100 });
    expect(await newGpuTimeouts(MODEL, d)).toEqual({ count: 2, since: 200 });
  });
  it("okunamıyorsa bunu söyler, Linux değilse ve llama.cpp modeli değilse bakmaz", async () => {
    expect(await newGpuTimeouts(MODEL, deps("10.0.0.2", "unreadable\n"))).toBe("unreadable");
    expect(await newGpuTimeouts(MODEL, { ...deps("10.0.0.2"), run: async () => Promise.reject(new Error("ssh")) })).toBe("unreadable");
    expect(await newGpuTimeouts(MODEL, deps("10.0.0.3", "none\n"))).toBeNull();
    expect(await newGpuTimeouts("claude-opus-5-6", deps("10.0.0.4", "1 1"))).toBeNull();
  });
  it("şüpheli önbellek silinir, eskisi kalır", () => {
    const dir = mkdtempSync(join(tmpdir(), "onbellek-"));
    try {
      for (const [f, at] of [["eski.cache", 1000], ["yeni.cache", 3000], ["yeni.txt", 3000]] as const) {
        writeFileSync(join(dir, f), "x");
        utimesSync(join(dir, f), at, at);
      }
      // sunucu kapatma satırı testte koşmaz
      const s = suspectStateScript(2000, `"${dir}"`).replace(/^pkill[^;]*; sleep 1; /, "").replace("@2000", "'1970-01-01 00:33:20 UTC'");
      execFileSync("bash", ["-c", s]);
      expect(readdirSync(dir).sort()).toEqual(["eski.cache", "yeni.txt"]);
      expect(suspectStateScript(2000)).toContain("pkill -KILL");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
