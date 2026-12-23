// Yedek model ve denetçi seçimi (2026-12-23). Ümit'in iki kuralı, yedeklerin devreye girebildiği BÜTÜN birleşimlerde, çalışma anında
// kullanılan işlevlerle sınanır: kimse kendi ya da ailesinin işini tek başına denetlemez.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { codeWriterPhase, orchestratorModelId, resolvePhaseModel, type MyGortConfig } from "../src/config.js";
import {
  backupStep,
  BREAKER_WRITER_EVENT,
  breakerModel,
  breakerWriters,
  CODE_WRITER_EVENT,
  codeWriters,
  escalatedModelEffort,
  PHASE8_WRITER_EVENT,
  riskReviewers,
  specReaderModel,
  withBackupPhase,
} from "../src/escalation.js";
import { backupViolations, conflicts, familyOfId, pairViolations, type TeamModels } from "../src/llm-advisor/select.js";
import type { ModelUsingPhaseKey } from "../src/local-models.js";
import { subagentModelId } from "../src/config.js";
import { testReviewModel } from "../src/phase-9-test-review.js";
import { postReviewTests } from "../src/phase-9-tech-debt.js";
import { lensModel } from "../src/pre-commit-lens.js";
import type { State } from "../src/types.js";

const SWIFT = "llama:swift-qwen4-35b-a3b";
const QWEN = "llama:qwen4-35b-a3b";
const OPUS = "llama:qwen4-opus-distill";
const CYBER = "llama:qwen4-cyber-v4";
const MISTRAL = "llama:concise-nemochonk-95b";
const GEMMA = "llama:gemma4-26b";
const MUSE = "llama:muse-glimmer-1.5-30b";
const MINI = "llama:aday-minicpm";
const CASCADE = "llama:aday-cascade";

const TEAM = {
  main: SWIFT,
  orchestrator: SWIFT,
  translator: GEMMA,
  model_tiers: { strong: GEMMA, balanced: SWIFT },
  subagent_models: { verifier: MUSE },
  phase_models: { "0": MISTRAL, "1": SWIFT, "2": MISTRAL, "3": SWIFT, "4": MISTRAL, "5": SWIFT, "7": MISTRAL, "8": SWIFT, "9": GEMMA, "10": SWIFT, "11": SWIFT, "12": SWIFT, "13": MISTRAL, "14": SWIFT, "15": SWIFT, "16": SWIFT, "17": MISTRAL },
  phase_backups: { "0": MINI, "1": QWEN, "2": MUSE, "3": MUSE, "4": MUSE, "5": QWEN, "7": MUSE, "8": GEMMA, "9": CASCADE, "10": OPUS, "11": OPUS, "12": OPUS, "14": MUSE, "15": MUSE, "16": MUSE, "17": MUSE },
  review_second_model: MINI,
  test_review_model: MUSE,
  security_second_model: CYBER,
} satisfies TeamModels & Record<string, unknown>;
const cfg = { selected_models: TEAM, claude_code_flags: {} } as unknown as MyGortConfig;
const base = { project_root: "/p", iteration_started_at: 7 } as unknown as State;
const onBackup = (phases: number[]): State => phases.reduce(withBackupPhase, base);

const combos = (phases: number[]): number[][] =>
  Array.from({ length: 1 << phases.length }, (_, bits) => phases.filter((_p, i) => bits & (1 << i)));
/** Fazı yazmış olabilecek modeller: asıl model, yedek devredeyse o da (yarım kalan ilk deneme kodda kalmış olabilir). */
const wrote = (phases: number[], on: number[]): string[] =>
  phases.flatMap((p) => [resolvePhaseModel(cfg, p, SWIFT, base), ...(on.includes(p) ? [resolvePhaseModel(cfg, p, SWIFT, onBackup(on))] : [])]);
const clash = (reader: string, writers: string[]): boolean => writers.some((w) => conflicts(w, reader));

describe("kural: kimse kendi ya da ailesinin işini tek başına denetlemez", () => {
  it("ayarlar denetimden geçer", () => {
    expect(pairViolations(TEAM.phase_models)).toEqual([]);
    expect(backupViolations(TEAM)).toEqual([]);
  });

  it("niyet ve kapsam: Faz 2, Faz 1'i yazandan başka aileden", () => {
    for (const on of combos([1, 2])) expect(clash(resolvePhaseModel(cfg, 2, SWIFT, onBackup(on)), wrote([1], on)), String(on)).toBe(false);
  });

  it("şartname: okuyan, Faz 4'ü yazan hiç kimseyle aynı aileden değil; yedek yazdıysa Gemma okur", () => {
    const reader = (s: State) => specReaderModel(s, cfg) ?? subagentModelId(cfg.selected_models, "verifier");
    for (const on of combos([4])) expect(clash(reader(onBackup(on)), wrote([4], on)), String(on)).toBe(false);
    expect(reader(base)).toBe(MUSE);
    expect(reader(onBackup([4]))).toBe(GEMMA);
  });

  it("Faz 9: kodu yazmamış, birbirinden de ayrı iki aile; kırıcı testleri kodu yazan yazmaz; testleri yazan okumaz", () => {
    for (const on of combos([5, 7, 8])) {
      const code = wrote([5, 7, 8], on);
      const eyes = riskReviewers(cfg, code)!;
      expect(eyes.tooFew, String(on)).toBe(false);
      const two = eyes.ids.slice(0, 2);
      expect(familyOfId(two[0]!)).not.toBe(familyOfId(two[1]!));
      for (const e of eyes.ids) expect(clash(e, code), `${on} ${e}`).toBe(false);
      const breaker = breakerModel(cfg, wrote([8], on));
      expect(clash(breaker, wrote([8], on)), `kırıcı ${on}`).toBe(false);
      const testsBy = [...wrote([8], on), breaker];
      const t = testReviewModel(cfg, testsBy, two[0]!)!;
      expect(clash(t.modelId, testsBy), `test ${on}`).toBe(false);
      if (t.backup) expect(clash(t.backup, testsBy), `test yedeği ${on}`).toBe(false);
    }
    expect(riskReviewers(cfg, wrote([5, 7, 8], []))!.ids.slice(0, 2)).toEqual([GEMMA, MINI]);
    expect(riskReviewers(cfg, wrote([5, 7, 8], [8]))!.ids).toEqual([MINI, CASCADE]);
    expect(breakerModel(cfg, wrote([8], [8]))).toBe(MUSE);
  });

  it("Faz 13: onaran, açığı arayan modellerden biri değildir ve bulguyu kapatan iki göz tek aile değildir; yedek yazarken de", () => {
    const eyes = [resolvePhaseModel(cfg, 13, SWIFT, base), TEAM.security_second_model];
    expect(clash(eyes[0]!, [eyes[1]!])).toBe(false);
    for (const on of combos([8])) {
      const fixer = resolvePhaseModel(cfg, codeWriterPhase(13), SWIFT, onBackup(on));
      expect(fixer).toBe(on.length > 0 ? GEMMA : SWIFT);
      expect(eyes).not.toContain(fixer);
      expect(eyes.some((e) => !conflicts(e, fixer)), String(on)).toBe(true);
    }
    expect([5, 8, 10, 14, 17].map(codeWriterPhase)).toEqual([5, 8, 10, 14, 17]);
    const backend = readFileSync(new URL("../src/codegen/backend.ts", import.meta.url), "utf-8");
    expect(backend).toContain("resolvePhaseModel(opts.config, codeWriterPhase(opts.phaseId), opts.modelId, opts.state)");
  });

  it("karar merceği: kararı veren güçlü sınıfın ailesinden değil; kırıcı testleri yazan testleri okuyamaz (yedekler dahil)", () => {
    expect(clash(lensModel(cfg, "decision")!, [orchestratorModelId(cfg.selected_models)])).toBe(false);
    for (const on of combos([8])) {
      const breaker = breakerModel(cfg, wrote([8], on));
      expect(clash(testReviewModel(cfg, [...wrote([8], on), breaker], GEMMA)!.modelId, [breaker]), String(on)).toBe(false);
    }
    const muse = breakerModel(cfg, wrote([8], [8]));
    expect([muse, testReviewModel(cfg, [...wrote([8], [8]), muse], MINI)!.modelId]).toEqual([MUSE, MINI]);
  });

  it("son inceleme: Faz 10-17'de yazan herkesten ayrı iki aile; değişen testleri onaran okumaz", () => {
    const late = [8, 10, 11, 12, 14, 15, 16, 17]; // Faz 13'ün onarımını Faz 8'in modeli yazar
    let n = 0;
    for (const on of combos(late)) {
      n++;
      const code = wrote(late, on);
      const eyes = riskReviewers(cfg, code)!;
      expect(eyes.tooFew, String(on)).toBe(false);
      for (const e of eyes.ids) expect(clash(e, code)).toBe(false);
      const testsBy = wrote([14, 15, 16], on);
      expect(clash(testReviewModel(cfg, testsBy, eyes.ids[0]!)!.modelId, testsBy), String(on)).toBe(false);
    }
    expect(n).toBe(256);
    expect(testReviewModel(cfg, wrote([14], [14]), GEMMA)!.modelId).toBe(GEMMA);
  });

  it("bozuk ayar yakalanır: ikinci denetçi yok sayılacak kadar az aile, asılla aynı yedek, denetçiyle aynı aileden yedek", () => {
    expect(backupViolations({ ...TEAM, phase_backups: { ...TEAM.phase_backups, "9": undefined } }).join()).toMatch(/iki aile kalmıyor/);
    expect(backupViolations({ ...TEAM, phase_backups: { "5": SWIFT } }).join()).toMatch(/asıl modelin aynısı/);
    expect(backupViolations({ ...TEAM, phase_backups: { ...TEAM.phase_backups, "2": OPUS } }).join()).toMatch(/Faz 2/);
  });

  it("yedek ve ikinci denetçi ayarlanmamış eski ayar etkilenmez", () => {
    const old = { model_tiers: TEAM.model_tiers, phase_models: { "8": SWIFT, "9": GEMMA } };
    expect(backupViolations(old)).toEqual([]);
    expect(riskReviewers({ selected_models: old } as unknown as MyGortConfig, [SWIFT])).toBeNull();
  });
});

describe("yedeğin devreye girmesi", () => {
  it("asıl → yedek → dur; yedek yalnız bu istekte ve yalnız o fazda geçerli", () => {
    expect(backupStep(base, cfg, 5)).toEqual({ kind: "switch", from: SWIFT, to: QWEN });
    const s = withBackupPhase(base, 5);
    expect(resolvePhaseModel(cfg, 5, "x", s)).toBe(QWEN);
    expect(escalatedModelEffort(s, cfg, "ui-codegen").modelId).toBe(QWEN);
    expect(resolvePhaseModel(cfg, 8, "x", s)).toBe(SWIFT);
    expect(backupStep(s, cfg, 5).kind).toBe("stop");
    const next = { ...s, iteration_started_at: 8 } as State;
    expect(resolvePhaseModel(cfg, 5, "x", next)).toBe(SWIFT);
    expect(backupStep(next, cfg, 5).kind).toBe("switch");
    expect(withBackupPhase(next, 8).backup_phases).toEqual({ ts: 8, phases: [8] });
  });

  it("yedeği olmayan fazda hiçbir şey değişmez", () => {
    expect(backupStep(base, cfg, 13)).toEqual({ kind: "none" });
    expect(resolvePhaseModel(cfg, 13, "x", withBackupPhase(base, 13))).toBe(MISTRAL);
  });

  it("yazan bütün modeller sayılır, yalnız sonuncu değil; kırıcı testin yazarı ayrı", () => {
    const e = (event: string, m: string, ts = 10, phase = 8) => ({ event, phase, ts, detail: `model=${m}` });
    const events = [e(PHASE8_WRITER_EVENT, "eski", 1), e(PHASE8_WRITER_EVENT, SWIFT), e(PHASE8_WRITER_EVENT, GEMMA), e(CODE_WRITER_EVENT, OPUS, 11, 10), e(BREAKER_WRITER_EVENT, MUSE)];
    expect(codeWriters(events, 7)).toEqual([SWIFT, GEMMA, OPUS]);
    expect(breakerWriters(events, 7)).toEqual([MUSE]);
  });

  it("akış: açılamayan model ortam hatasından önce yedeğe geçer; yedek de düşerse yeniden denemeden durur; Faz 13'te bulgu yedek çağırmaz", () => {
    const index = readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8");
    const fail = index.slice(index.indexOf("async function failPhase("));
    const open = fail.indexOf("backupIfModelDidNotOpen(");
    expect(open).toBeGreaterThan(fail.indexOf("makePhaseOutageResume(n)"));
    expect(open).toBeLessThan(fail.indexOf("if (isEnvironmentError(envReason)) {"));
    expect(fail.indexOf("handleWithBackupModel(n, ctrl?.lastFailReason ?? message, ctrl)")).toBeLessThan(fail.indexOf("/keşif.*zaman bütçesi/i.test("));
    const fn = index.slice(index.indexOf("async function handleWithBackupModel("), index.indexOf("async function failPhase("));
    expect(fn).toContain("(n === 13 && !ctrl?.lastFailReviewers)");
    expect(fn).toContain("_pendingNoAutoRetry = true;");
    expect(fn).toContain('event: step.kind === "switch" ? BACKUP_MODEL_EVENT : "phase-backup-failed",');
    expect(fn).not.toMatch(/claude-/);
  });
});

describe("son incelemenin testleri ve mercek modeli", () => {
  it("değişen testler ayıklanır; silinen ve test olmayan girmez", () => {
    expect(postReviewTests(["src/a.ts", "test/b.test.ts", "test/c.test.ts", "test/b.test.ts"], (f) => f !== "test/c.test.ts")).toEqual(["test/b.test.ts"]);
  });
  it("yavaş yerel mercek modeli yalnız şartnameyi okur; kararı veren kendi kararını okumaz", () => {
    expect(lensModel(cfg, "decision")).toBe(SWIFT);
    expect(lensModel(cfg, "spec" as never)).toBeUndefined();
    // Mercek ayrıca seçilmemişse rol güçlü sınıfa düşer; o da kararı verenin kendisidir → yine başka aile okur.
    expect(lensModel({ selected_models: { ...TEAM, subagent_models: undefined } } as unknown as MyGortConfig, "decision")).toBe(SWIFT);
    expect(lensModel({ selected_models: { ...TEAM, subagent_models: { verifier: "claude-opus-5" } } } as unknown as MyGortConfig, "decision")).toBeUndefined();
  });
});

const KEYS: ModelUsingPhaseKey[] = ["10", "11", "12", "14", "15", "16"];
it("düzelten fazlar üreticidir: denetleyenleri Faz 9'un denetçileri", () => {
  for (const k of KEYS) expect(pairViolations({ [k]: GEMMA, "9": GEMMA }).length, k).toBe(1);
  expect(pairViolations({ "8": SWIFT, "14": SWIFT, "15": SWIFT, "16": SWIFT })).toEqual([]);
});
