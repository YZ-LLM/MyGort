// sdk-read-loop — ortak salt okunur araç döngüsü (API/SDK yolu).
//
// NEDEN (2026-08-03): kullanım kılavuzu API modunda HİÇ üretilmiyordu ("yalnız CLI/abonelik" deyip
// dönüyordu) → kullanıcı API modundaysa "kılavuz her zaman güncel" sözü sessizce tutulmuyordu.
// Müfettişin zaten çalışan SDK döngüsü ortak modüle çıkarıldı; bu testler hem yeni yolu hem de
// müfettişin davranışının BİREBİR korunduğunu kilitler.

import { describe, expect, it, vi, beforeEach } from "vitest";

const runTurnMock = vi.fn();
const executeToolMock = vi.fn();

vi.mock("../src/claude-api.js", () => ({
  runTurn: (...a: unknown[]) => runTurnMock(...a),
}));
vi.mock("../src/tool-handlers.js", async (orig) => ({
  toolGranted: (await orig<typeof import("../src/tool-handlers.js")>()).toolGranted,
  executeTool: (...a: unknown[]) => executeToolMock(...a),
  TOOLS_CODEGEN: [
    { name: "Read", description: "", input_schema: {} },
    { name: "Grep", description: "", input_schema: {} },
    { name: "Glob", description: "", input_schema: {} },
    { name: "Bash", description: "", input_schema: {} },
    { name: "Write", description: "", input_schema: {} },
  ],
}));

// Kullanıcının kendi ayar dosyası okunmaz (CI'da yoktur).
vi.mock("../src/config.js", async (orig) => ({ ...(await orig<typeof import("../src/config.js")>()), loadConfig: async () => ({ local_models: {} }) }));
const singleShot = vi.fn(async () => ({ ok: true, text: "tek", toolUses: [], turns: 1 }));
vi.mock("../src/local-models.js", async (orig) => ({ ...(await orig<typeof import("../src/local-models.js")>()), runLocalSingleShot: () => singleShot() }));
const { runClaudeCli } = await import("../src/cli-run.js");
const { runReadOnlySdkLoop, selectTools, extractSdkText } = await import("../src/sdk-read-loop.js");

const cfg = {} as never;
const base = {
  systemPrompt: "sys",
  userMessage: "user",
  projectRoot: "/proj",
  modelId: "m",
  maxTurns: 5,
  toolResultCap: 100,
  tag: "test",
};

beforeEach(() => {
  runTurnMock.mockReset();
  executeToolMock.mockReset();
});

describe("selectTools", () => {
  it("yalnız istenen araçları verir — istenmeyen (Write) SIZMAZ", () => {
    const { tools, unknown } = selectTools(["Read", "Grep", "Glob"]);
    expect(tools.map((t) => (t as { name: string }).name)).toEqual(["Read", "Grep", "Glob"]);
    expect(unknown).toEqual([]);
  });
  it("bilinmeyen araç adı sessizce yutulmaz (görünür şekilde bildirilir)", () => {
    const { tools, unknown } = selectTools(["Read", "Uydurma"]);
    expect(tools).toHaveLength(1);
    expect(unknown).toEqual(["Uydurma"]);
  });
});

describe("extractSdkText", () => {
  it("yalnız metin bloklarını birleştirir", () => {
    expect(
      extractSdkText([
        { type: "text", text: "a" },
        { type: "tool_use", id: "1", name: "Read", input: {} },
        { type: "text", text: "b" },
      ] as never),
    ).toBe("ab");
  });
});

const says = (text: string, stop_reason = "end_turn") => ({ assistantContent: [{ type: "text", text }], toolUses: [], stop_reason });
const calls = (name: string, input: Record<string, unknown>) => ({
  assistantContent: [{ type: "tool_use", id: "t", name, input }],
  toolUses: [{ id: "t", name, input }],
  stop_reason: "tool_use",
});
const sent = () => JSON.stringify(runTurnMock.mock.calls.map((c) => c[2].messages));

describe("runReadOnlySdkLoop: sınırlar", () => {
  it("verilmeyen araç ve kalıpsız yazma aracı çalıştırılmaz", async () => {
    runTurnMock.mockResolvedValueOnce(calls("Bash", { command: "rm x" })).mockResolvedValueOnce(calls("Write", { file_path: "a" })).mockResolvedValueOnce(says("bitti"));
    const r = await runReadOnlySdkLoop(cfg, "", { ...base, toolNames: ["Read", "Write"] });
    expect(r.ok).toBe(true);
    expect(executeToolMock).not.toHaveBeenCalled();
    expect(sent()).toContain("'Bash' is not available");
  });

  it("yazma kalıbı verilince araç o kalıpla sınırlı çalışır", async () => {
    executeToolMock.mockResolvedValue({ content: "ok", is_error: false });
    runTurnMock.mockResolvedValueOnce(calls("Write", { file_path: "a.css" })).mockResolvedValueOnce(says("bitti"));
    await runReadOnlySdkLoop(cfg, "", { ...base, toolNames: ["Write"], writable: ["**.css"] });
    expect(executeToolMock.mock.calls[0]![2]).toMatchObject({ extra_denied_patterns: ["**"], extra_allowed_patterns: ["**.css"] });
  });

  it("bitirme notu son turdan önce bir kez gider", async () => {
    executeToolMock.mockResolvedValue({ content: "ok", is_error: false });
    runTurnMock.mockImplementation(async () => (runTurnMock.mock.calls.length < 4 ? calls("Read", { file_path: "a" }) : says("cevap")));
    const r = await runReadOnlySdkLoop(cfg, "", { ...base, toolNames: ["Read"], maxTurns: 4, closingNote: "ŞİMDİ BİTİR" });
    expect(r).toEqual({ ok: true, text: "cevap" });
    const last = JSON.stringify(runTurnMock.mock.calls[3]![2].messages);
    expect(last.split("ŞİMDİ BİTİR")).toHaveLength(2);
  });

  it("token sınırında kesilen cevap istenirse hata sayılır", async () => {
    runTurnMock.mockResolvedValue(says("yarım", "max_tokens"));
    expect((await runReadOnlySdkLoop(cfg, "", { ...base, toolNames: ["Read"], failWhenCut: true })).ok).toBe(false);
  });
});

describe("yerel model `runClaudeCli` yolunda", () => {
  const job = { systemPrompt: "s", userMessage: "u", modelId: "llama:x", cwd: "/proj", disallowedTools: [] };

  it("okuma aracı isteyen iş dosya okur; Bash verilmez ve modele söylenir", async () => {
    executeToolMock.mockResolvedValue({ content: "içerik", is_error: false });
    runTurnMock.mockResolvedValueOnce(calls("Read", { file_path: "a.ts" })).mockResolvedValueOnce(says("rapor"));
    const seen: string[] = [];
    const r = await runClaudeCli({ ...job, allowedTools: ["Read", "Grep", "Glob", "Bash"], observer: (t) => seen.push(t.name) });
    expect(r).toMatchObject({ ok: true, text: "rapor", toolUses: [{ name: "Read" }] });
    expect(seen).toEqual(["Read"]);
    expect(runTurnMock.mock.calls[0]![2].tools.map((t: { name: string }) => t.name)).not.toContain("Bash");
    expect(sent()).toContain("There is no Bash tool");
  });

  it("araç istemeyen iş tek cevap yolunda kalır", async () => {
    await runClaudeCli({ ...job, allowedTools: [] });
    await runClaudeCli(job);
    expect(singleShot).toHaveBeenCalledTimes(2);
    expect(runTurnMock).not.toHaveBeenCalled();
  });
});

describe("runReadOnlySdkLoop", () => {
  it("model araç istemezse metni döndürür", async () => {
    runTurnMock.mockResolvedValue({
      assistantContent: [{ type: "text", text: "sonuç" }],
      toolUses: [],
      stop_reason: "end_turn",
    });
    const r = await runReadOnlySdkLoop(cfg, "key", { ...base, toolNames: ["Read"] });
    expect(r).toEqual({ ok: true, text: "sonuç" });
    expect(runTurnMock).toHaveBeenCalledTimes(1);
  });

  it("araç çağrısını çalıştırıp sonucu modele geri verir; çıktı kırpılır", async () => {
    runTurnMock
      .mockResolvedValueOnce({
        assistantContent: [{ type: "tool_use", id: "t1", name: "Read", input: { file_path: "a.ts" } }],
        toolUses: [{ id: "t1", name: "Read", input: { file_path: "a.ts" } }],
        stop_reason: "tool_use",
      })
      .mockResolvedValueOnce({
        assistantContent: [{ type: "text", text: "bitti" }],
        toolUses: [],
        stop_reason: "end_turn",
      });
    executeToolMock.mockResolvedValue({ content: "x".repeat(500), is_error: false });
    const seen: string[] = [];
    const r = await runReadOnlySdkLoop(cfg, "key", {
      ...base,
      toolNames: ["Read"],
      observer: (tu) => seen.push(tu.name),
      onText: () => {},
    });
    expect(r.ok).toBe(true);
    expect(seen).toEqual(["Read"]);
    // NOT: messages dizisi yerinde büyütülüyor → "son mesaj" yerine tool_result taşıyan mesajı ara.
    const call = runTurnMock.mock.calls[1]?.[2] as { messages: { role: string; content: unknown }[] };
    const blocks = call.messages
      .flatMap((m) => (Array.isArray(m.content) ? (m.content as Array<{ type?: string; content?: string }>) : []))
      .filter((b) => b.type === "tool_result");
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.content).toHaveLength(base.toolResultCap); // kırpma uygulandı
  });

  it("araç hatası döngüyü ÇÖKERTMEZ, hata sonucu modele bildirilir", async () => {
    runTurnMock
      .mockResolvedValueOnce({
        assistantContent: [],
        toolUses: [{ id: "t1", name: "Read", input: {} }],
        stop_reason: "tool_use",
      })
      .mockResolvedValueOnce({ assistantContent: [{ type: "text", text: "ok" }], toolUses: [], stop_reason: "end_turn" });
    executeToolMock.mockRejectedValue(new Error("izin yok"));
    const r = await runReadOnlySdkLoop(cfg, "key", { ...base, toolNames: ["Read"] });
    expect(r.ok).toBe(true);
  });

  it("FAIL-CLOSED: sağlayıcı hatası → ok:false (sessiz 'başarılı' yok)", async () => {
    runTurnMock.mockRejectedValue(new Error("429"));
    const r = await runReadOnlySdkLoop(cfg, "key", { ...base, toolNames: ["Read"] });
    expect(r.ok).toBe(false);
    expect(r.error).toContain("429");
  });

  it("FAIL-CLOSED: tur tavanı aşılır ve hiç metin yoksa → ok:false", async () => {
    runTurnMock.mockResolvedValue({
      assistantContent: [],
      toolUses: [{ id: "t", name: "Read", input: {} }],
      stop_reason: "tool_use",
    });
    executeToolMock.mockResolvedValue({ content: "c", is_error: false });
    const r = await runReadOnlySdkLoop(cfg, "key", { ...base, toolNames: ["Read"], maxTurns: 2 });
    expect(r.ok).toBe(false);
    expect(runTurnMock).toHaveBeenCalledTimes(2);
  });

  it("MÜFETTİŞ PARİTESİ: verilen araç seti runTurn'e aynen geçer (Write asla eklenmez)", async () => {
    runTurnMock.mockResolvedValue({ assistantContent: [{ type: "text", text: "v" }], toolUses: [], stop_reason: "end_turn" });
    await runReadOnlySdkLoop(cfg, "key", { ...base, toolNames: ["Read", "Grep", "Glob", "Bash"] });
    const arg = runTurnMock.mock.calls[0]?.[2] as { tools: { name: string }[]; max_tokens: number };
    expect(arg.tools.map((t) => t.name)).toEqual(["Read", "Grep", "Glob", "Bash"]);
    expect(arg.tools.some((t) => t.name === "Write")).toBe(false);
  });
});

// Prompt 192 (deneme 166: mahkeme 11 dk sürdü): toplam süre sınırı. Verilmezse davranış aynı; verilirse sınırda döngü kesilir,
// yarım API turu beklenmez, sıradaki araç koşmaz ve araç bağlamı bitiş anını taşır (Bash kalan süreye kısılır).
describe("runReadOnlySdkLoop · toplam süre sınırı (prompt 192)", () => {
  const toolTurn = (names: string[]) => ({
    assistantContent: [],
    toolUses: names.map((name, i) => ({ id: `t${i}`, name, input: {} })),
    stop_reason: "tool_use",
  });
  const endTurn = { assistantContent: [{ type: "text", text: "ok" }], toolUses: [], stop_reason: "end_turn" };

  it("davranış regresyonu: sınır verilmezse araç bağlamına bitiş anı konmaz, sonuç aynı", async () => {
    runTurnMock.mockResolvedValueOnce(toolTurn(["Read"])).mockResolvedValueOnce(endTurn);
    executeToolMock.mockResolvedValue({ content: "c", is_error: false });
    const r = await runReadOnlySdkLoop(cfg, "key", { ...base, toolNames: ["Read"] });
    expect(r).toEqual({ ok: true, text: "ok" });
    expect(executeToolMock.mock.calls[0]?.[2]).toEqual({ project_root: "/proj" });
  });

  it("sınır verilirse araç bağlamı bitiş anını taşır; sınır içinde biten döngü aynı sonucu verir", async () => {
    runTurnMock.mockResolvedValueOnce(toolTurn(["Read"])).mockResolvedValueOnce(endTurn);
    executeToolMock.mockResolvedValue({ content: "c", is_error: false });
    const before = Date.now();
    const r = await runReadOnlySdkLoop(cfg, "key", { ...base, toolNames: ["Read"], wallClockMs: 60_000 });
    expect(r).toEqual({ ok: true, text: "ok" });
    const ctx = executeToolMock.mock.calls[0]?.[2] as { project_root: string; deadline_at?: number };
    expect(ctx.project_root).toBe("/proj");
    expect(ctx.deadline_at).toBeGreaterThanOrEqual(before + 60_000);
    expect(ctx.deadline_at).toBeLessThanOrEqual(Date.now() + 60_000);
  });

  it("API turu sınırı aşarsa döngü kesilir: ok:false + wallClockExceeded (yarım tur beklenmez)", async () => {
    runTurnMock.mockReturnValue(new Promise(() => {})); // hiç dönmeyen tur
    const r = await runReadOnlySdkLoop(cfg, "key", { ...base, toolNames: ["Read"], wallClockMs: 50 });
    expect(r.ok).toBe(false);
    expect(r.wallClockExceeded).toBe(true);
    expect(r.error).toContain("wall-clock");
  });

  it("araç sırasında sınır dolarsa sıradaki araç koşmaz, döngü kesilir", async () => {
    runTurnMock.mockResolvedValueOnce(toolTurn(["Read", "Grep"]));
    executeToolMock.mockImplementation(
      () => new Promise((res) => setTimeout(() => res({ content: "c", is_error: false }), 80)),
    );
    const r = await runReadOnlySdkLoop(cfg, "key", { ...base, toolNames: ["Read", "Grep"], wallClockMs: 40 });
    expect(r.wallClockExceeded).toBe(true);
    expect(executeToolMock).toHaveBeenCalledTimes(1);
    expect(runTurnMock).toHaveBeenCalledTimes(1);
  });
});
