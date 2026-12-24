import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __initRuntimeForTest, __openWhileRunningForTest } from "../src/index.js";
import { clearActiveAskq, emitAskq, getOpenAskqIds } from "../src/ipc.js";
import { loadOrInit } from "../src/state.js";
import type { MyGortConfig } from "../src/config.js";
import type { PhaseId } from "../src/types.js";

type Sent = { kind: string; data?: Record<string, unknown> };

describe("faz koşarken gelen open_project", () => {
  let root: string;
  let sent: Sent[];
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "mygort-reopen-"));
    __initRuntimeForTest({ ...(await loadOrInit(root)), current_phase: 6 as PhaseId }, {} as MyGortConfig);
    clearActiveAskq();
    emitAskq({ id: "ui-1", question: "Arayüz uygun mu?", options: ["Onayla"], approval_document: { x: 1 } as never });
    sent = [];
    vi.spyOn(process.stdout, "write").mockImplementation((c) => {
      for (const l of String(c).split("\n")) if (l.startsWith("{")) sent.push(JSON.parse(l) as Sent);
      return true;
    });
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    clearActiveAskq();
    await rm(root, { recursive: true, force: true });
  });

  it("aynı proje: hata yok, soru durur, ekran şimdiki fazı ve ardından soruyu belgesiyle alır", async () => {
    await __openWhileRunningForTest(`${root}/`);
    expect(sent.some((e) => e.kind === "error")).toBe(false);
    expect(getOpenAskqIds()).toEqual(["ui-1"]);
    const phase = sent.findIndex((e) => e.kind === "phase_changed");
    const askq = sent.findIndex((e) => e.kind === "askq");
    expect(sent[phase]!.data).toMatchObject({ to: 6, status: "running" });
    expect(sent[askq]!.data).toMatchObject({ id: "ui-1", approval_document: { x: 1 } });
    expect(askq).toBeGreaterThan(phase);
    expect(sent.some((e) => e.kind === "config_status")).toBe(true);
  });

  it("başka proje: bugünkü ret, açık soru silinmez", async () => {
    await __openWhileRunningForTest(`${root}-baska`);
    expect(sent.some((e) => e.kind === "error")).toBe(true);
    expect(sent.some((e) => e.kind === "phase_changed")).toBe(false);
    expect(getOpenAskqIds()).toEqual(["ui-1"]);
  });
});
