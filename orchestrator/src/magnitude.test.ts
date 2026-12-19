import { describe, expect, it } from "vitest";
import {
  DEFAULT_MAGNITUDE_PHASE_MODELS,
  MAGNITUDE_TEAM_MODELS,
  MagnitudeSlotManager,
  isMagnitudeModel,
  parseMagnitudeStatusOutput,
  resolveMagnitudeConfig,
  sanitizeAnthropicBodyForMagnitude,
} from "./magnitude.js";
import { voteBalancedOrStrong } from "./magnitude-vote.js";
import { resolvePhaseModel } from "./config.js";

// Ümit 2026-12-20: yönetici Magnitude modeli yüklemeden önce Ollama'daki modelleri boşaltır; testler gerçek sunucuya gitmesin.
const NO_OLLAMA = {
  load: async () => null,
  unload: async () => null,
  loaded: async () => ({ ok: false as const, error: "test: ollama yok" }),
};

describe("magnitude single-slot manager", () => {
  it("unloads previous model and sets n_ctx before loading a different model", async () => {
    const calls: string[][] = [];
    const mgr = new MagnitudeSlotManager({
      ollama: NO_OLLAMA,
      pollIntervalMs: 1,
      runCli: async (args) => {
        calls.push(args);
        if (args[0] === "status") {
          return { stdout: "  Runtime Ready\n  Active model gemma 4 E4B (Q4_K_M)\n", stderr: "" };
        }
        return { stdout: "{}", stderr: "" };
      },
    });

    await mgr.withModel(MAGNITUDE_TEAM_MODELS.E4B, { n_ctx: 16384 }, async () => {
      expect(mgr.getActiveModelId()).toBe(MAGNITUDE_TEAM_MODELS.E4B);
    });

    await mgr.withModel(MAGNITUDE_TEAM_MODELS.CODER_V1, { n_ctx: 16384 }, async () => {
      expect(mgr.getActiveModelId()).toBe(MAGNITUDE_TEAM_MODELS.CODER_V1);
    });

    const stopIdx = calls.findIndex((c) => c[0] === "models" && c[1] === "stop");
    const secondCtxIdx = calls.findIndex(
      (c) => c[0] === "models" && c[1] === "context" && c[2] === MAGNITUDE_TEAM_MODELS.CODER_V1 && c[3] === "16384",
    );
    const secondLoadIdx = calls.findIndex(
      (c) => c[0] === "models" && c[1] === "load" && c[2] === MAGNITUDE_TEAM_MODELS.CODER_V1,
    );
    expect(stopIdx).toBeGreaterThan(-1);
    expect(secondCtxIdx).toBeGreaterThan(stopIdx);
    expect(secondLoadIdx).toBeGreaterThan(secondCtxIdx);

    await mgr.unload("test-end");
    expect(mgr.getActiveModelId()).toBeNull();
  });

  it("serializes concurrent withModel calls so two models never overlap", async () => {
    const timeline: string[] = [];
    const mgr = new MagnitudeSlotManager({
      ollama: NO_OLLAMA,
      pollIntervalMs: 1,
      runCli: async (args) => {
        if (args[0] === "status") {
          return { stdout: "  Runtime Ready\n  Active model mock\n", stderr: "" };
        }
        return { stdout: "{}", stderr: "" };
      },
    });

    const p1 = mgr.withModel(MAGNITUDE_TEAM_MODELS.E4B, { n_ctx: 16384 }, async () => {
      timeline.push("start:E4B");
      await new Promise((r) => setTimeout(r, 25));
      timeline.push("end:E4B");
    });
    const p2 = mgr.withModel(MAGNITUDE_TEAM_MODELS.QWOPUS_4B, { n_ctx: 16384 }, async () => {
      timeline.push("start:QWOPUS");
      timeline.push("end:QWOPUS");
    });
    await Promise.all([p1, p2]);
    expect(timeline).toEqual(["start:E4B", "end:E4B", "start:QWOPUS", "end:QWOPUS"]);
  });

  it("strips Anthropic-only fields for Magnitude requests", () => {
    const raw = JSON.stringify({
      model: MAGNITUDE_TEAM_MODELS.E4B,
      thinking: { type: "adaptive" },
      output_config: { effort: "high" },
      system: [{ type: "text", text: "sys", cache_control: { type: "ephemeral" } }],
      tools: [{ name: "t", input_schema: {}, cache_control: { type: "ephemeral" } }],
    });
    const clean = JSON.parse(sanitizeAnthropicBodyForMagnitude(raw));
    expect(clean.thinking).toBeUndefined();
    expect(clean.output_config).toBeUndefined();
    expect(clean.system[0].cache_control).toBeUndefined();
    expect(clean.tools[0].cache_control).toBeUndefined();
  });

  it("parses magnitude status output and resolves config & phase models", () => {
    const st = parseMagnitudeStatusOutput("  Runtime Ready\n  Version 0.3.41\n  Active model None\n");
    expect(st.reachable).toBe(true);
    expect(st.activeModel).toBeNull();
    expect(st.loading).toBe(false);

    const cfg = resolveMagnitudeConfig({ n_ctx: 32768 });
    expect(cfg.url).toBe("http://127.0.0.1:10100");
    expect(cfg.n_ctx).toBe(32768);
    expect(cfg.unload_on_phase_change).toBe(true);

    expect(isMagnitudeModel(MAGNITUDE_TEAM_MODELS.E4B)).toBe(true);
    expect(isMagnitudeModel("claude-sonnet-5-5")).toBe(false);

    const m13 = resolvePhaseModel(
      { selected_models: { translator: "a", main: "b", phase_models: DEFAULT_MAGNITUDE_PHASE_MODELS } },
      13,
      "fallback",
    );
    expect(m13).toBe(MAGNITUDE_TEAM_MODELS.QWEN_KIMI);
  });
});

describe("voteBalancedOrStrong", () => {
  it("short-circuits directly to strong when rule matches", async () => {
    let called = 0;
    const res = await voteBalancedOrStrong({
      taskSummary: "Fix JWT auth middleware and security headers",
      runVote: async () => {
        called += 1;
        return "balanced";
      },
    });
    expect(res.tier).toBe("strong");
    expect(res.reason).toBe("rule-direct-strong");
    expect(called).toBe(0);
  });

  it("uses Qwen + Gemma v2 and unloads between voters; tie-breaks with E4B", async () => {
    const unloads: string[] = [];
    const mgr = new MagnitudeSlotManager({
      ollama: NO_OLLAMA,
      pollIntervalMs: 1,
      runCli: async (args) => {
        if (args[0] === "models" && args[1] === "stop") unloads.push("stop");
        return { stdout: "  Runtime Ready\n  Active model mock\n", stderr: "" };
      },
    });
    const order: string[] = [];
    const res = await voteBalancedOrStrong({
      taskSummary: "Add a date range filter to the dashboard table",
      manager: mgr,
      runVote: async (modelId) => {
        order.push(modelId);
        if (modelId === MAGNITUDE_TEAM_MODELS.QWEN_KIMI) return "balanced";
        if (modelId === MAGNITUDE_TEAM_MODELS.AGENTIC_V2) return "strong";
        return "balanced";
      },
    });
    expect(order).toEqual([
      MAGNITUDE_TEAM_MODELS.QWEN_KIMI,
      MAGNITUDE_TEAM_MODELS.AGENTIC_V2,
      MAGNITUDE_TEAM_MODELS.E4B,
    ]);
    expect(unloads.length).toBe(3);
    expect(res.tier).toBe("balanced");
    expect(res.reason).toBe("tiebreak-e4b");
  });
});
