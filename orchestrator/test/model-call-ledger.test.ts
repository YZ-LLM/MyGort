// Her fazda hangi görevi hangi modelin yaptığının kaydı (2026-12-23): agent-cost-context + ipc.costRecordOf.
import { beforeEach, describe, expect, it } from "vitest";
import { answeredModel, runAs, timeModelLoad, trackModelCall, withCallRole, writerRole } from "../src/agent-cost-context.js";
import { predictPipelineCost } from "../src/cost-forecast.js";
import { resolveLlmClient } from "../src/claude-api.js";
import type { MyGortConfig } from "../src/config.js";
import { beginPhaseCost, costRecordOf, recordTokenUsage, takePhaseCost } from "../src/ipc.js";

const SWIFT = "llama:swift";
const MUSE = "llama:muse";
describe("model çağrısı dökümü", () => {
  beforeEach(() => void takePhaseCost());

  it("görev ve cevabı veren model yazılır; en içteki görev geçer; paralel görevler karışmaz", async () => {
    beginPhaseCost(9, 1);
    const call = async (model: string) => {
      await Promise.resolve();
      trackModelCall(model)({ ok: true });
    };
    await withCallRole("denetçi", () => Promise.all([call(SWIFT), call(SWIFT), withCallRole("çeviri", () => call(MUSE))]));
    await call(MUSE);
    const rec = costRecordOf(takePhaseCost())!;
    expect(rec.calls!.map((c) => `${c.role} ${c.model} ${c.calls}`).sort()).toEqual([`denetçi ${SWIFT} 2`, `yardımcı ${MUSE} 1`, `çeviri ${MUSE} 1`].sort());
  });

  it("ayardaki değil, cevap veren model yazılır", () => {
    expect(answeredModel("llama:swift-qwen4", "swift-qwen4")).toBe("llama:swift-qwen4");
    expect(answeredModel("llama:swift-qwen4", "/home/a/models/swift-qwen4/x.gguf")).toBe("llama:swift-qwen4");
    expect(answeredModel("llama:swift-qwen4", "gemma4")).toBe("llama:gemma4");
    expect(answeredModel("claude-haiku-4-5", "claude-haiku-4-5-20251001")).toBe("claude-haiku-4-5-20251001");
    expect(answeredModel(SWIFT)).toBe(SWIFT);
  });

  it("düşen çağrı nedeniyle yazılır; yedek notu kayda girer", () => {
    beginPhaseCost(4, 1);
    trackModelCall(SWIFT)({ ok: false, error: new Error("model\naçılmadı") });
    const rec = costRecordOf(takePhaseCost(), "from=a to=b reason=c")!;
    expect(rec.calls).toEqual([expect.objectContaining({ model: SWIFT, calls: 1, failed: 1, last_error: "model açılmadı" })]);
    expect(rec.backup).toBe("from=a to=b reason=c");
  });

  it("çağrı başladığı faza yazılır; faza ait olmayan iş yazılmaz", () => {
    beginPhaseCost(8, 1);
    const end = trackModelCall(SWIFT);
    const old = takePhaseCost();
    beginPhaseCost(9, 1);
    trackModelCall(MUSE, true)({ ok: true });
    end({ ok: true });
    end({ ok: true });
    expect(old!.ledger.calls).toEqual([expect.objectContaining({ model: SWIFT, calls: 1 })]);
    expect(costRecordOf(takePhaseCost())).toBeNull();
  });

  it("modelsiz faz: Faz 6 ve kapılar boş listeyle yazılır (model yok); tahmine Faz 6 girmez", () => {
    beginPhaseCost(6, 1);
    const six = costRecordOf(takePhaseCost())!;
    expect(six.calls).toEqual([]);
    expect(six.duration_ms).toBeUndefined();
    beginPhaseCost(14, 1);
    expect(costRecordOf(takePhaseCost())!.calls).toEqual([]);
    expect(predictPipelineCost([six], [6])).toBeNull();
    beginPhaseCost(2, 1);
    expect(costRecordOf(takePhaseCost())).toBeNull();
  });

  it("kod yazan arka uç başka fazın içinden çağrılırsa onarandır", async () => {
    beginPhaseCost(13, 1);
    expect(writerRole(8, false)).toBe("onarım");
    expect(writerRole(13, false)).toBe("yapan");
    expect(writerRole(13, true)).toBe("onarım");
    const b = runAs({ n: 1, async run() { trackModelCall(SWIFT)({ ok: true }); return this.n; } }, () => writerRole(8, false));
    expect(await b.run()).toBe(1);
    expect(takePhaseCost()!.ledger.calls[0]!.role).toBe("onarım");
  });

  it("aynı anda beklenen model açılışı bir kez sayılır; birincil model jetondan gelir", async () => {
    beginPhaseCost(5, 1);
    const wait = () => new Promise<void>((r) => setTimeout(r, 40));
    await Promise.all([timeModelLoad(wait), timeModelLoad(wait)]);
    recordTokenUsage({ input_tokens: 5, output_tokens: 5, model: MUSE });
    const b = takePhaseCost()!;
    expect(b.ledger.load_ms).toBeGreaterThan(30);
    expect(b.ledger.load_ms).toBeLessThan(75);
    expect(costRecordOf(b)!.model).toBe(MUSE);
  });

  it("ortak istemcinin tek atış çağrısı kaydedilir", async () => {
    const { client } = resolveLlmClient({} as MyGortConfig, "main", "k", "claude-haiku-4-5", { maxRetries: 0 });
    (client as unknown as { fetch: unknown }).fetch = async () => new Response(JSON.stringify({ model: "claude-haiku-4-5-20251001", content: [] }), { status: 200, headers: { "content-type": "application/json" } });
    beginPhaseCost(3, 1);
    await withCallRole("çeviri", () => client.messages.create({ model: "claude-haiku-4-5", max_tokens: 1, messages: [{ role: "user", content: "a" }] }));
    expect(takePhaseCost()!.ledger.calls).toEqual([expect.objectContaining({ role: "çeviri", model: "claude-haiku-4-5-20251001", failed: 0 })]);
  });
});
