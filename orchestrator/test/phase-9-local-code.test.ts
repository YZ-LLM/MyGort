// Yerel modelle Faz 9: kod isteme girer, demetler birleşir, hüküm yalnız farkı gören demetten alınır (2026-12-22).
import { beforeEach, describe, expect, it, vi } from "vitest";

interface Call { systemPrompt: string; userMessage: string; modelId: string; allowedTools?: string[]; timeoutMs?: number }
const h = vi.hoisted(() => ({ calls: [] as Call[], answer: (_c: Call): { ok: boolean; text: string; error?: string } => ({ ok: true, text: "" }) }));
vi.mock("../src/cli-run.js", async (orig) => ({
  ...(await orig<typeof import("../src/cli-run.js")>()),
  runClaudeCli: async (c: Call) => {
    h.calls.push(c);
    return { toolUses: [], turns: 1, ...h.answer(c) };
  },
}));

import { runDebateReview, type DebateReviewContext } from "../src/phase-9-debate-review.js";
import { diffPath, mergeFinderAnswers, type LocalReviewCode } from "../src/phase-9-local-code.js";
import { fitText } from "../src/review-code.js";

const LOCAL = "llama:gemma4-26b";
const ok = (o: object) => ({ ok: true, text: JSON.stringify(o) });
const none = () => ok({ kind: "findings", findings: [], old_test_verdicts: [], duplicate_request_inventory: [] });
const bug = { risk: "boş sepet çöker", decision: "fix", fix_phase: "code", severity: "high", detail: "src/a.ts:2 x" };
const isFinder = (c: Call) => c.systemPrompt.includes("## YOUR SINGLE LENS");
const lens = (c: Call, name: string) => c.systemPrompt.includes(`## YOUR SINGLE LENS: ${name}`);
const code = (o: Partial<LocalReviewCode> = {}): LocalReviewCode => ({
  files: [{ path: "src/a.ts", text: "const a = 1;\nuse(sepet[0]);" }],
  diffs: [{ path: diffPath("test/old.test.ts"), text: "-expect(1)" }],
  allowed: ["src/a.ts", "src/guard.ts"],
  read: async (p) => (p === "src/guard.ts" ? "KORUMA KODU" : null),
  stopped: () => false,
  ...o,
});
const ctx = (localCode?: LocalReviewCode, more: Partial<DebateReviewContext> = {}): DebateReviewContext => ({
  specRisks: "", phase9Audit: "", techDebtFindings: "", changedFiles: "- src/a.ts", regressionInputs: "GERILEME GIRDISI", localCode, ...more,
});

beforeEach(() => {
  h.calls.length = 0;
  h.answer = none;
});

describe("yerel modelle Faz 9", () => {
  it("altı mercek de kodu görür; fark yalnız gerileme merceğinde; araç verilmez, süre 20 dakika", async () => {
    const r = await runDebateReview("/p", LOCAL, undefined, ctx(code()));
    expect(r).toMatchObject({ ok: true, axisOk: 6 });
    expect(h.calls).toHaveLength(6);
    for (const c of h.calls) {
      expect(c.userMessage).toContain("2| use(sepet[0]);");
      expect(c.allowedTools).toEqual([]);
      expect(c.timeoutMs).toBe(20 * 60_000);
      expect(c.userMessage.includes("-expect(1)")).toBe(lens(c, "Regression"));
      expect(c.userMessage.includes("GERILEME GIRDISI")).toBe(lens(c, "Regression"));
    }
  });

  it("çürütücü de kodu görür; doğrulanan bulgu döner", async () => {
    h.answer = (c) => (isFinder(c) ? (lens(c, "Correctness") ? ok({ kind: "findings", findings: [bug] }) : none()) : ok({ kind: "verdict", is_real: true, reason: "r" }));
    const r = await runDebateReview("/p", LOCAL, undefined, ctx(code()));
    expect(r.findings.map((f) => f.risk)).toEqual([bug.risk]);
    expect(h.calls.find((c) => !isFinder(c))!.userMessage).toContain("2| use(sepet[0]);");
  });

  it("kod verilmediyse inceleme koşmuş sayılmaz", async () => {
    const r = await runDebateReview("/p", LOCAL, undefined, ctx());
    expect(r.ok).toBe(false);
    expect(r.reason).toContain("dosya açamaz");
    expect(h.calls).toHaveLength(0);
  });

  it("bulut model eskisi gibi araçla okur, kod isteme girmez", async () => {
    await runDebateReview("/p", "claude-opus-5", undefined, ctx(code()));
    for (const c of h.calls) {
      expect(c.allowedTools).toEqual(["Read", "Grep", "Glob", "Bash"]);
      expect(c.userMessage).not.toContain("use(sepet[0])");
    }
  });

  it("model başka dosya isteyince verilir; listede olmayan verilmez", async () => {
    h.answer = (c) =>
      lens(c, "Correctness") && !c.userMessage.includes("### Requested file") ? ok({ kind: "need_files", files: ["src/guard.ts", ".env"] }) : none();
    expect((await runDebateReview("/p", LOCAL, undefined, ctx(code()))).axisOk).toBe(6);
    const second = h.calls.find((c) => c.userMessage.includes("### Requested file"))!;
    expect(second.userMessage).toContain("KORUMA KODU");
    expect(second.userMessage).toContain("### Requested file: .env\n(not available");
  });

  it("sığmayan demet bölünür; okunamayan parça merceği başarısız yapar ama öteki parçanın bulgusu kalır", async () => {
    const lines = Array.from({ length: 80 }, (_, i) => `satir${i}`).join("\n");
    h.answer = (c) => {
      if (!isFinder(c)) return ok({ kind: "verdict", is_real: true, reason: "r" });
      if (!lens(c, "Correctness")) return none();
      if (c.userMessage.includes("satir0\n") && c.userMessage.includes("satir79")) return { ok: false, text: "", error: "exceeds the available context size" };
      return c.userMessage.includes("satir0\n") ? ok({ kind: "findings", findings: [bug] }) : { ok: true, text: "anlamadım" };
    };
    const r = await runDebateReview("/p", LOCAL, undefined, ctx(code({ files: [{ path: "src/a.ts", text: lines }] })));
    expect(r.axisOk).toBe(5);
    expect(r.findings.map((f) => f.risk)).toEqual([bug.risk]);
  });

  it("durdurulunca temiz sayılmaz", async () => {
    let stop = false;
    h.answer = () => ((stop = true), none());
    const r = await runDebateReview("/p", LOCAL, undefined, ctx(code({ stopped: () => stop })));
    expect(r).toMatchObject({ ok: false, reason: "risk incelemesi durduruldu" });
  });
});

describe("mergeFinderAnswers", () => {
  const v = (spec_asks: boolean) => JSON.stringify({ kind: "findings", findings: [], old_test_verdicts: [{ path: "t.ts", spec_asks, reason: "" }] });
  const verdicts = (s: string) => (JSON.parse(s) as { old_test_verdicts: Array<{ spec_asks: boolean }> }).old_test_verdicts;

  it("eski test hükmü farkı görmeyen demetten alınmaz; görenlerden biri hayır derse hayır", () => {
    expect(verdicts(mergeFinderAnswers([{ text: v(true), paths: ["src/a.ts"] }]))).toEqual([]);
    const both = [{ text: v(false), paths: [diffPath("t.ts")] }, { text: v(true), paths: [diffPath("t.ts")] }];
    expect(verdicts(mergeFinderAnswers(both))[0].spec_asks).toBe(false);
    expect(verdicts(mergeFinderAnswers([...both].reverse()))[0].spec_asks).toBe(false);
  });

  it("bir demet dökümü vermediyse alan yazılmaz", () => {
    const withInv = JSON.stringify({ kind: "findings", findings: [], duplicate_request_inventory: [] });
    expect(JSON.parse(mergeFinderAnswers([{ text: withInv, paths: [] }]))).toHaveProperty("duplicate_request_inventory");
    expect(JSON.parse(mergeFinderAnswers([{ text: withInv, paths: [] }, { text: v(true), paths: [] }]))).not.toHaveProperty("duplicate_request_inventory");
  });
});

it("fitText baş ve sonu korur, kesmeyi yazar", () => {
  const t = fitText("BAS" + "x".repeat(500) + "SON", 100);
  expect(t.startsWith("BAS")).toBe(true);
  expect(t.endsWith("SON")).toBe(true);
  expect(t).toContain("do not fit");
});
