// Denetçi seçimi (2026-12-23). Ümit'in iki kuralı çalışma anında kullanılan işlevlerle sınanır: kimse kendi ya da ailesinin işini tek
// başına denetlemez. Yedek model yoktur (Ümit: "yedek model fikrinden vazgeçtim"): model açılmazsa iş görünür biçimde durur.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { codeWriterPhase, receiverModelId, resolvePhaseModel, subagentModelId, type MyGortConfig } from "../src/config.js";
import { BREAKER_WRITER_EVENT, breakerModel, breakerWriters, CODE_WRITER_EVENT, codeWriters, PHASE8_WRITER_EVENT, riskReviewers, specReaderModel } from "../src/escalation.js";
import { conflicts, familyOfId, pairViolations, reviewerViolations, type TeamModels } from "../src/llm-advisor/select.js";
import type { ModelUsingPhaseKey } from "../src/local-models.js";
import { testReviewModel } from "../src/phase-9-test-review.js";
import { postReviewTests } from "../src/phase-9-tech-debt.js";
import { lensModel } from "../src/pre-commit-lens.js";
import type { State } from "../src/types.js";

const SWIFT = "llama:swift-qwen4-35b-a3b";
const OPUS = "llama:qwen4-opus-distill";
const CYBER = "llama:qwen4-cyber-v4";
const GEMMA = "llama:gemma4-26b";
const MINI = "llama:aday-minicpm";

const TEAM = {
  main: SWIFT,
  orchestrator: SWIFT,
  translator: GEMMA,
  model_tiers: { strong: GEMMA, balanced: SWIFT },
  subagent_models: { verifier: MINI },
  phase_models: { "0": GEMMA, "1": SWIFT, "2": MINI, "3": SWIFT, "4": SWIFT, "5": SWIFT, "7": SWIFT, "8": SWIFT, "9": GEMMA, "10": SWIFT, "11": SWIFT, "12": SWIFT, "13": MINI, "14": SWIFT, "15": SWIFT, "16": SWIFT },
  review_second_model: MINI,
  test_review_model: MINI,
  security_second_model: CYBER,
  security_arbiter_model: GEMMA,
} satisfies TeamModels & Record<string, unknown>;
const cfg = { selected_models: TEAM, claude_code_flags: {} } as unknown as MyGortConfig;
const base = { project_root: "/p", iteration_started_at: 7 } as unknown as State;
/** Fazda kodu yazan model; faz ayarı boşsa (Faz 17) dengeli sınıf. */
const wrote = (...phases: number[]): string[] => phases.map((p) => resolvePhaseModel(cfg, codeWriterPhase(p), SWIFT));
const clash = (reader: string, writers: string[]): boolean => writers.some((w) => conflicts(w, reader));

describe("kural: kimse kendi ya da ailesinin işini tek başına denetlemez", () => {
  it("ayarlar denetimden geçer; niyeti ve şartnameyi yazandan başka aile okur", () => {
    expect(pairViolations(TEAM.phase_models)).toEqual([]);
    expect(reviewerViolations(TEAM)).toEqual([]);
    expect(clash(resolvePhaseModel(cfg, 2, SWIFT), wrote(1))).toBe(false);
    const reader = specReaderModel(base, cfg) ?? subagentModelId(cfg.selected_models, "verifier");
    expect([reader, clash(reader, wrote(4))]).toEqual([MINI, false]);
  });

  it("Faz 9: kodu yazmamış, birbirinden de ayrı iki aile; kırıcı testleri kodu yazan yazmaz; testleri yazan okumaz", () => {
    const eyes = riskReviewers(cfg, wrote(5, 7, 8))!;
    expect(eyes).toEqual({ ids: [GEMMA, MINI], tooFew: false });
    expect(familyOfId(GEMMA)).not.toBe(familyOfId(MINI));
    const breaker = breakerModel(cfg, wrote(8));
    expect(clash(breaker, wrote(8))).toBe(false);
    expect(testReviewModel(cfg, [...wrote(8), breaker], GEMMA)).toEqual({ modelId: MINI, replaced: null });
  });

  it("son inceleme: Faz 10-17'de yazan herkesten ayrı iki aile; değişen testleri onaran okumaz", () => {
    expect(riskReviewers(cfg, wrote(8, 10, 11, 12, 13, 14, 15, 16, 17))!.tooFew).toBe(false);
    expect(testReviewModel(cfg, wrote(14, 15, 16), GEMMA)!.modelId).toBe(MINI);
  });

  it("Faz 13: onaran, açığı arayan modellerden biri değildir ve bulguyu kapatan iki göz tek aile değildir", () => {
    const eyes = [resolvePhaseModel(cfg, 13, SWIFT), TEAM.security_second_model];
    const fixer = resolvePhaseModel(cfg, codeWriterPhase(13), SWIFT);
    expect(fixer).toBe(SWIFT);
    expect(eyes).not.toContain(fixer);
    expect(clash(eyes[0]!, [eyes[1]!])).toBe(false);
    expect(eyes.some((e) => !conflicts(e, fixer))).toBe(true);
    expect([5, 8, 10, 14, 17].map(codeWriterPhase)).toEqual([5, 8, 10, 14, 17]);
    const backend = readFileSync(new URL("../src/codegen/backend.ts", import.meta.url), "utf-8");
    expect(backend).toContain("resolvePhaseModel(opts.config, codeWriterPhase(opts.phaseId), opts.modelId)");
  });

  it("karar merceği isteği karşılayan modelin ailesinden değil", () => {
    expect(clash(lensModel(cfg, "decision")!, [receiverModelId(cfg.selected_models)!])).toBe(false);
  });

  it("bozuk ayar yakalanır: iki denetçi aynı aileden, denetçi sonraki fazlarda kod yazıyor; ikinci denetçi yoksa denetim koşmaz", () => {
    expect(reviewerViolations({ ...TEAM, review_second_model: GEMMA }).join()).toMatch(/iki aile kalmıyor/);
    expect(reviewerViolations({ ...TEAM, phase_models: { ...TEAM.phase_models, "17": MINI } }).join()).toMatch(/Faz 8 ve 10-17/);
    const old = { model_tiers: TEAM.model_tiers, phase_models: { "8": SWIFT, "9": GEMMA } };
    expect(reviewerViolations(old)).toEqual([]);
    expect(riskReviewers({ selected_models: old } as unknown as MyGortConfig, [SWIFT])).toBeNull();
  });

  it("yazan bütün modeller sayılır, yalnız sonuncu değil; kırıcı testin yazarı ayrı", () => {
    const e = (event: string, m: string, ts = 10, phase = 8) => ({ event, phase, ts, detail: `model=${m}` });
    const events = [e(PHASE8_WRITER_EVENT, "eski", 1), e(PHASE8_WRITER_EVENT, SWIFT), e(PHASE8_WRITER_EVENT, GEMMA), e(CODE_WRITER_EVENT, OPUS, 11, 10), e(BREAKER_WRITER_EVENT, MINI)];
    expect(codeWriters(events, 7)).toEqual([SWIFT, GEMMA, OPUS]);
    expect(breakerWriters(events, 7)).toEqual([MINI]);
  });
});

it("akış: açılamayan model ve okuyamayan denetçi ortam hatasından, hata analizinden ve onarımdan önce işi görünür biçimde durdurur", () => {
  const index = readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8");
  const fail = index.slice(index.indexOf("async function failPhase("));
  const stop = fail.indexOf("if (await stopIfModelUnavailable(n, runtime.config, ctrl?.lastFailReason ?? message, ctrl)) return;");
  expect(stop).toBeGreaterThan(fail.indexOf("makePhaseOutageResume(n)"));
  for (const later of ["if (isEnvironmentError(envReason)) {", "analyzeAndAskError("]) expect(stop, later).toBeLessThan(fail.indexOf(later));
  const fn = index.slice(index.indexOf("async function stopIfModelUnavailable("), index.indexOf("async function failPhase("));
  expect(fn).toContain('event: "phase-model-unavailable"');
  expect(fn).toContain("_pendingNoAutoRetry = true;");
  expect(fn).toContain("localModels.openFailure(id) !== undefined");
  expect(fn).not.toMatch(/claude-|startPhase\(/);
  expect(index).toContain("if (e instanceof SecurityReviewUnavailable) return failPhase(13 as PhaseId, { lastFailReason: e.message, lastFailEscalatable: false, lastFailReviewers: true });");
});

describe("son incelemenin testleri ve mercek modeli", () => {
  it("değişen testler ayıklanır; silinen ve test olmayan girmez", () => {
    expect(postReviewTests(["src/a.ts", "test/b.test.ts", "test/c.test.ts", "test/b.test.ts"], (f) => f !== "test/c.test.ts")).toEqual(["test/b.test.ts"]);
  });
  it("yavaş yerel mercek modeli yalnız şartnameyi okur; kararı veren kendi kararını okumaz", () => {
    expect(lensModel(cfg, "decision")).toBe(MINI);
    expect(lensModel(cfg, "decision", 0)).toBe(GEMMA); // hata kararı: Faz 0'ın modeli zaten açılacak
    const sameFamily = { selected_models: { ...TEAM, phase_models: { ...TEAM.phase_models, "2": SWIFT } } } as unknown as MyGortConfig;
    expect(lensModel(sameFamily, "decision")).toBe(GEMMA);
    const gemmaReceives = { selected_models: { ...TEAM, orchestrator: GEMMA } } as unknown as MyGortConfig;
    expect(lensModel(gemmaReceives, "decision")).toBe(SWIFT);
    expect(lensModel(cfg, "spec" as never)).toBeUndefined();
    // Mercek ayrıca seçilmemişse de kararı verenden başka aile okur.
    expect(lensModel({ selected_models: { ...TEAM, subagent_models: undefined } } as unknown as MyGortConfig, "decision")).toBe(MINI);
    expect(lensModel({ selected_models: { ...TEAM, subagent_models: { verifier: "claude-opus-5" } } } as unknown as MyGortConfig, "decision")).toBeUndefined();
  });
});

const KEYS: ModelUsingPhaseKey[] = ["10", "11", "12", "14", "15", "16"];
it("düzelten fazlar üreticidir: denetleyenleri Faz 9'un denetçileri", () => {
  for (const k of KEYS) expect(pairViolations({ [k]: GEMMA, "9": GEMMA }).length, k).toBe(1);
  expect(pairViolations({ "8": SWIFT, "14": SWIFT, "15": SWIFT, "16": SWIFT })).toEqual([]);
});
