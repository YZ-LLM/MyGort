// Faz 8'in düşman testi yerel modelde (2026-12-23): yerel model `claude` ile araç kullanamaz, MyGort'in araçlı döngüsünde koşar.
// Model cevapları sahte, araçlar gerçek (geçici klasör); gerçek model çağrısı yok.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Turn = { text?: string; tool?: { name: string; input: Record<string, unknown> } };
const h = vi.hoisted(() => ({ turns: [] as unknown[], models: [] as string[], results: [] as string[], cli: 0, fail: false }));
vi.mock("../src/claude-api.js", async (orig) => ({
  ...(await orig<typeof import("../src/claude-api.js")>()),
  runTurn: vi.fn(async (_c: unknown, _k: string, o: { model: string; messages: { content: unknown }[] }, on: (e: unknown) => void) => {
    h.models.push(o.model);
    h.results.push(JSON.stringify(o.messages.at(-1)?.content));
    if (h.fail) throw new Error("sunucu kapalı");
    const t = h.turns.shift() as Turn;
    if (t.text) on({ type: "text_delta", text: t.text });
    const uses = t.tool ? [{ type: "tool_use", id: `t${h.models.length}`, ...t.tool }] : [];
    return { assistantContent: [...(t.text ? [{ type: "text", text: t.text }] : []), ...uses], toolUses: uses, stop_reason: "x" };
  }),
}));
vi.mock("../src/cli-run.js", async (orig) => ({
  ...(await orig<typeof import("../src/cli-run.js")>()),
  runClaudeCli: vi.fn(async () => { h.cli++; return { ok: true, text: '{"broke":false,"failures":[]}' }; }),
}));
vi.mock("../src/ipc.js", async (orig) => ({ ...(await orig<typeof import("../src/ipc.js")>()), emitChatMessage: vi.fn(), emitClaudeStream: vi.fn() }));
vi.mock("../src/phase-artifacts.js", async (orig) => ({
  ...(await orig<typeof import("../src/phase-artifacts.js")>()),
  readSpecForGate: vi.fn(async () => "- **AC1**: boş ad reddedilir"),
}));
vi.mock("../src/fix/scope.js", async (orig) => ({
  ...(await orig<typeof import("../src/fix/scope.js")>()),
  resolveWorkBase: vi.fn(() => ({ kind: "iteration" })),
  workChangedFiles: vi.fn(async () => ({ base: { kind: "iteration" }, files: ["src/ad.js"] })),
}));

import { runAdversarialTester } from "../src/adversarial-test.js";
import type { MyGortConfig } from "../src/config.js";
import type { State } from "../src/types.js";

let root: string;
const REVIEWER = "llama:gemma-4-26b";
const cfg = (strong: string, main = "api") =>
  ({
    selected_models: { main: "llama:swift-qwen4", model_tiers: { strong, balanced: "llama:swift-qwen4" }, phase_models: { "8": "llama:swift-qwen4" } },
    agent_backends: { main },
    api_keys: { main: "k", translator: "k", orchestrator: "k" },
    claude_code_flags: {},
    features: {},
  }) as unknown as MyGortConfig;
const run = (c: MyGortConfig, on?: (a: { abort(): void }) => void) => runAdversarialTester({ project_root: root } as unknown as State, c, "node --test", on);

describe("Faz 8 düşman testi yerel modelde", () => {
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "adv-yerel-"));
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src/ad.js"), "module.exports = (a) => true;\n");
    Object.assign(h, { turns: [], models: [], results: [], cli: 0, fail: false });
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("testi araçlarla yazar; kodu yazan model değil denetçi model koşar; üretim dosyasına yazamaz; hüküm okunur", async () => {
    const test = join(root, "test/ad.test.js");
    h.turns = [
      { tool: { name: "Write", input: { file_path: join(root, "src/ad.js"), content: "bozuldu" } } },
      { tool: { name: "Write", input: { file_path: test, content: "// AC1\n" } } },
      { text: '{"broke":true,"failures":["AC1: boş ad kabul edildi"]}' },
    ] satisfies Turn[];
    const r = await run(cfg(REVIEWER));
    expect(r).toMatchObject({ ran: true, broke: true, failures: ["AC1: boş ad kabul edildi"], toolCounts: { Write: 2 } });
    expect(new Set(h.models)).toEqual(new Set([REVIEWER]));
    expect(h.cli).toBe(0);
    expect(readFileSync(join(root, "src/ad.js"), "utf-8")).toContain("module.exports");
    expect(h.results[1]).toContain("phase-denied area");
    expect(existsSync(test)).toBe(true);
    expect(r.writtenFiles).toContain(test);
  });

  it("model çağrısı düşerse koşmadı sayılır; konuşma Faz 8'e kalmaz (ikinci koşu baştan başlar)", async () => {
    h.fail = true;
    const r = await run(cfg(REVIEWER));
    expect(r.ran).toBe(false);
    expect(r.note).toContain("sunucu kapalı");
    h.fail = false;
    h.turns = [{ text: '{"broke":false,"failures":[]}' }];
    expect(await run(cfg(REVIEWER))).toMatchObject({ ran: true, broke: false });
    expect(h.results[1]).toContain("AC1");
  });

  it("kullanıcı durdurursa ajan durur ve koşmadı sayılır", async () => {
    h.turns = [{ text: '{"broke":false,"failures":[]}' }];
    const r = await run(cfg(REVIEWER), (a) => a.abort());
    expect(r).toMatchObject({ ran: false });
    expect(r.note).toContain("durduruldu");
    expect(h.models).toEqual([]);
  });

  it("bulut denetçi eskisi gibi claude ile koşar; API kipinde koşmaz", async () => {
    expect(await run(cfg("claude-opus-5-6", "cli"))).toMatchObject({ ran: true, broke: false });
    expect(h.cli).toBe(1);
    expect(await run(cfg("claude-opus-5-6", "api"))).toMatchObject({ ran: false });
    expect(h.cli).toBe(1);
  });
});
