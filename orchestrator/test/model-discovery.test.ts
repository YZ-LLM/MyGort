import { describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ cli: 0 }));
vi.mock("node:os", async (orig) => {
  const os = await orig<typeof import("node:os")>();
  return { ...os, homedir: () => "/yok/mygort-kesif" }; // gerçek günlük kayıt okunmasın
});
// Gerçek `claude` programı testte başlamasın.
vi.mock("../src/cli-run.js", async (orig) => ({
  ...(await orig<typeof import("../src/cli-run.js")>()),
  runClaudeCli: async () => {
    calls.cli++;
    return { ok: false, text: "", error: "test" };
  },
}));

import { discoverModelsViaWeb, parseDiscoveredModels, verifyModelCallable } from "../src/model-discovery.js";
import type { MyGortConfig } from "../src/config.js";

describe("parseDiscoveredModels (web keşif doğrulama — hatasız liste)", () => {
  it("geçerli claude id'leri parse; claude-olmayan/boş id REDDEDİLİR", () => {
    const text =
      "found:\n" +
      '{"kind":"models","models":[' +
      '{"id":"claude-opus-4-9","display_name":"Opus 4.9"},' +
      '{"id":"claude-sonnet-4-7","display_name":"Sonnet 4.7"},' +
      '{"id":"gpt-4","display_name":"GPT"},' + // claude değil → reddet (uydurma/yanlış)
      '{"id":"","display_name":"boş"}]}'; // boş id → reddet
    const out = parseDiscoveredModels(text);
    expect(out.map((m) => m.id)).toEqual(["claude-opus-4-9", "claude-sonnet-4-7"]);
  });

  it("display_name yoksa id'ye düşer", () => {
    const out = parseDiscoveredModels('{"kind":"models","models":[{"id":"claude-haiku-4-6"}]}');
    expect(out).toHaveLength(1);
    expect(out[0].display_name).toBe("claude-haiku-4-6");
  });

  it("models bloğu yok → []", () => {
    expect(parseDiscoveredModels("hiç JSON yok")).toEqual([]);
  });
});

// Fix 2 (YZLLM 2026-06-13): kabul-öncesi model doğrulama. parseDiscoveredModels biçim-geçerli
// ama VAR-OLMAYAN id'yi (claude-mythos-5) kabul eder; verifyModelCallable bunu çağrı ile yakalar.
// Burada yalnız BİÇİM-RED dalını test ederiz (ağsız, deterministik); gerçek-çağrı dalı E2E işi.
describe("verifyModelCallable (kabul-öncesi var-olma doğrulaması — biçim guard)", () => {
  const cfg = {
    selected_models: { main: "claude-opus-4-8" },
    agent_backends: { main: "cli" },
    api_keys: {},
  } as unknown as MyGortConfig;

  it("claude-olmayan / bozuk-biçim id → çağrı YAPMADAN false", async () => {
    expect(await verifyModelCallable(cfg, "gpt-4", "/tmp")).toBe(false);
    expect(await verifyModelCallable(cfg, "", "/tmp")).toBe(false);
    expect(await verifyModelCallable(cfg, "claude", "/tmp")).toBe(false); // suffix yok
    expect(await verifyModelCallable(cfg, "not a model", "/tmp")).toBe(false);
  });
});

describe("discoverModelsViaWeb (yerel model)", () => {
  const cfg = (orchestrator: string) =>
    ({ selected_models: { main: orchestrator, orchestrator }, agent_backends: { main: "cli" }, api_keys: {} }) as unknown as MyGortConfig;

  it("yerel modelle hiç istek gitmez; bulut modelle bugünkü yol sürer", async () => {
    expect(await discoverModelsViaWeb(cfg("llama:swift-qwen4-35b-a3b"), "/tmp")).toEqual([]);
    expect(calls.cli).toBe(0);
    expect(await discoverModelsViaWeb(cfg("claude-opus-4-8"), "/tmp")).toEqual([]);
    expect(calls.cli).toBe(1);
  });
});
