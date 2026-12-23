// security-review-gate — Faz 13 model incelemesinin akışa bağı: modeller, şartname kapsamı, durdurma ve soru kanalı, rapor.
// İncelemenin kendisi `security-review.ts`; `index.ts` yalnız bu dosyayı çağırır.

import { withCallRole } from "./agent-cost-context.js";
import { appendAudit, readAuditLog } from "./audit.js";
import { isApiAccountError } from "./claude-api.js";
import { isCliUsageLimitError } from "./cli-rate-limit.js";
import { phaseBackupModel, phaseOnBackup, resolvePhaseModel, type MyGortConfig } from "./config.js";
import { currentSpecPath } from "./devs-paths.js";
import { codeWriters, distinctReviewerModel, resolveRiskReviewer, reviewerPool } from "./escalation.js";
import { emitChatMessage } from "./ipc.js";
import { phaseWriters } from "./llm-advisor/select.js";
import { isPassiveLocalModel } from "./local-models.js";
import { lastDiscoveredModels } from "./model-discovery.js";
import {
  isScopeBlockedRisk,
  scopeAnswersSection,
  scopeContextBlock,
  scopeQuestionRecords,
  type DebateFinding,
} from "./phase-9-debate-review.js";
import { Phase9Controller, scopeBlockedSummaryLine } from "./phase-9.js";
import { getSpec } from "./phase-registry.js";
import { getSpecSectionMarkdown } from "./relevance/injectors.js";
import { codeCharBudget, fitScopeText, projectReader } from "./review-code.js";
import {
  changedSinceSecurityReview,
  newSecurityMemory,
  runSecurityReview,
  SECOND_EYE_AXIS,
  securityAsk,
  securityFinderPrompt,
  securityReviewBlock,
  SecurityReviewStopped,
  securitySay,
  securityScope,
  securityStandoff,
  type SecurityMemory,
  type SecurityReviewResult,
} from "./security-review.js";
import type { State } from "./types.js";

/** `index.ts`in verdiği iki bağ: koşan denetleyici kaydı ve açık proje. */
export interface SecurityGateHost {
  runController: <T>(p9: Phase9Controller, fn: () => Promise<T>) => Promise<T>;
  projectRoot: () => string | undefined;
}

/** Faz 13 model incelemesinin süreç içi belleği (proje + istek başına; kalıcı depo değil). */
let _securityMemory: { key: string; mem: SecurityMemory } | null = null;
const securityMemoryKey = (state: State): string => `${state.project_root}|${state.iteration_started_at ?? 0}`;
const SECURITY_REVIEW_EVENTS = ["security-review-pass", "security-review-fail"];

async function reviewScopeText(state: State, models: readonly string[]): Promise<string> {
  const root = state.project_root;
  const [scope, outOfScope, audit] = await Promise.all([
    getSpecSectionMarkdown(root, "Scope", currentSpecPath(state), { full: true }),
    getSpecSectionMarkdown(root, "Out of Scope", currentSpecPath(state), { full: true }),
    readAuditLog(root).catch(() => []),
  ]);
  const answers = scopeAnswersSection(scopeQuestionRecords(audit, state.iteration_started_at ?? 0));
  return fitScopeText(models, scopeContextBlock({ intentSummary: state.intent_summary, specScope: scope, specOutOfScope: outOfScope + answers }));
}

async function reportReview(root: string, r: SecurityReviewResult, open: readonly DebateFinding[], models: readonly string[]): Promise<void> {
  const clean = open.length === 0;
  await appendAudit(root, {
    ts: Date.now(),
    phase: 13,
    event: SECURITY_REVIEW_EVENTS[clean ? 0 : 1],
    caller: "mygort-orchestrator",
    detail: `files=${r.reviewedFiles} rechecked=${r.recheckedFindings} open=${open.length} models=${models.join(",")}`,
  });
  if (clean) return emitChatMessage("system", "✅ Faz 13: güvenlik incelemesinde kapanmamış açık yok.");
  emitChatMessage("system", `🔴 Faz 13: güvenlik incelemesinde ${open.length} doğrulanmış açık var; kapanmadan sonraki faza geçmiyorum.`, {
    detail: open.map((f) => `[${f.severity}] ${f.risk}\n${f.detail ?? ""}`).join("\n\n"),
  });
}

/** SAF: ikinci gözün adayı: ayardaki model; seçilmemişse ya da yerel modeller Pasifse Faz 9'un denetçisi. */
export function secondEyeCandidate(cfg: MyGortConfig, riskModel: string): string {
  const chosen = cfg.selected_models.security_second_model;
  return chosen && !isPassiveLocalModel(chosen) ? chosen : riskModel;
}

/**
 * Faz 13'ün model incelemesi (2026-12-22): araç taramalarından sonra koşar; dönen blok kapıyı düşürür ve fazın var olan düzeltme
 * yoluna girer. Koşarken denetleyici Faz 9'unkidir: durdurma ve kapsam dışı koruma sorusu (prompt 224) aynı kanaldan gelir.
 * Durdurulursa ya da proje değişirse `SecurityReviewStopped` fırlatır (temiz sayılmaz).
 */
export async function runSecurityReviewGate(state: State, cfg: MyGortConfig, host: SecurityGateHost): Promise<string | null> {
  const spec9 = getSpec(9);
  if (!spec9) throw new Error("Faz 9 tanımı bulunamadı; güvenlik incelemesi koşamadı");
  const root = state.project_root;
  const key = securityMemoryKey(state);
  if (_securityMemory?.key !== key) _securityMemory = { key, mem: newSecurityMemory() };
  const mem = _securityMemory.mem;

  const risk = resolveRiskReviewer(state, cfg, lastDiscoveredModels()).reviewer;
  const first = resolvePhaseModel(cfg, 13, risk.modelId, state);
  const second = distinctReviewerModel(first, secondEyeCandidate(cfg, risk.modelId), reviewerPool(cfg, lastDiscoveredModels())).id;
  const models: [string, string] = [first, second];
  if (first === second) emitChatMessage("system", `⚠️ Faz 13: ikinci göz için başka model bulunamadı; iki okuma da ${first} ile.`);

  // 2026-12-23: ikinci göz ayrıca seçilmişse sıkı kural; hakem ayarlı değilse anlaşmazlıkta bulgu düşmez.
  const sel = cfg.selected_models;
  const arbiter = sel.security_arbiter_model && !isPassiveLocalModel(sel.security_arbiter_model) ? sel.security_arbiter_model : undefined;
  const audit = await readAuditLog(root).catch(() => []);
  const written = codeWriters(audit, state.iteration_started_at ?? 0);
  const configured = (["5", "7", "8", "11", "12"] as const).flatMap((p) => phaseWriters(sel, p, phaseOnBackup(state, Number(p))));
  const scopeText = await reviewScopeText(state, arbiter ? [...models, arbiter] : models);

  const p9 = new Phase9Controller({ state, config: cfg, spec: spec9 });
  let aborted = false;
  let wake: () => void = () => {};
  const stop = new Promise<never>((_, reject) => {
    p9.onAbort = () => {
      aborted = true;
      wake();
      reject(new SecurityReviewStopped());
    };
  });
  stop.catch(() => {}); // durdurma beklenmiyorken gelirse yakalanmamış ret olmasın
  const ask = securityAsk(cfg, root, risk.effort);

  return host.runController(p9, async () => {
    const r = await runSecurityReview(
      {
        models,
        strict: !!sel.security_second_model || !!arbiter,
        arbiter,
        writers: [...new Set([...written, ...configured])],
        repairers: mem.reviewedAt === undefined ? [] : codeWriters(audit, mem.reviewedAt),
        handOver: phaseBackupModel(cfg, 13) !== undefined,
        ask: (o) => Promise.race([withCallRole(o.model === arbiter ? "hakem" : "denetçi", () => ask(o)), stop]),
        scope: () => securityScope(state, securitySay),
        read: projectReader(root),
        scopeText,
        codeChars: codeCharBudget(arbiter ? [...models, arbiter] : models, securityFinderPrompt(SECOND_EYE_AXIS).length + scopeText.length + 6_000),
        stopped: () => aborted || host.projectRoot() !== root,
        accountError: (e) => isApiAccountError(e) || isCliUsageLimitError(e),
        wait: (ms) =>
          new Promise<void>((resolve) => {
            const t = setTimeout(resolve, ms);
            wake = () => {
              clearTimeout(t);
              resolve();
            };
          }),
        say: securitySay,
      },
      mem,
    );
    const decided = await p9.resolveScopeQuestions(r.findings);
    if (decided === "aborted") throw new SecurityReviewStopped();
    const line = scopeBlockedSummaryLine(decided);
    if (line) emitChatMessage("system", line);
    const open = (decided as DebateFinding[]).filter((f) => !isScopeBlockedRisk(f));
    mem.open = open;
    await reportReview(root, r, open, models);
    return securityReviewBlock(open);
  });
}

/** Kapıyı düşüren tek şey iki gözün onarımlardan sonra süren anlaşmazlığıysa o bulgular (yoksa boş). */
export function securityStandoffOf(state: State, stderr: string): DebateFinding[] {
  return _securityMemory?.key === securityMemoryKey(state) ? securityStandoff(_securityMemory.mem.open, stderr) : [];
}

/** Kullanıcı, iki gözün de "yok" dediği ama tanığı olmayan bulguları kapandı saydı: yalnız onlar kapanır. Kapanan sayısı döner. */
export async function closeUnprovenFindings(state: State): Promise<number> {
  if (_securityMemory?.key !== securityMemoryKey(state)) return 0;
  const mem = _securityMemory.mem;
  const closed = mem.open.filter((f) => f.unproven);
  mem.open = mem.open.filter((f) => !f.unproven);
  await appendAudit(state.project_root, { ts: Date.now(), phase: 13, event: "security-review-user-closed", caller: "user", detail: `count=${closed.length} ${closed.map((f) => f.risk).join(" | ")}`.slice(0, 600) });
  return closed.length;
}

/** SAF: soruda gösterilecek metin: bulgu ve iki modelin gerekçesi. */
export function standoffText(stuck: readonly DebateFinding[]): string {
  return stuck
    .map((f, i) => f.unproven
      ? `${i + 1}. ${f.risk}\n${f.unproven.map((u) => `• ${u.model} artık yok diyor (${u.repaired ? "onarımı yazan aileden" : "bulguya baştan inanmamıştı"}): ${u.reason || "(gerekçe yazmadı)"}`).join("\n")}`
      : `${i + 1}. ${f.risk}\n• Açık duruyor diyen ${f.dispute?.real.model}: ${f.dispute?.real.reason || "(gerekçe yazmadı)"}\n• Açık yok diyen ${f.dispute?.gone.model}: ${f.dispute?.gone.reason || "(gerekçe yazmadı)"}`)
    .join("\n\n");
}

/** Bu istekte Faz 13 incelendikten sonra içeriği değişen ürün dosyaları. İnceleme hiç koşmadıysa (faz atlandı) boş. */
async function changedAfterSecurityReview(state: State): Promise<string[]> {
  const since = state.iteration_started_at ?? 0;
  const ran = (await readAuditLog(state.project_root)).some((e) => (e.ts ?? 0) >= since && SECURITY_REVIEW_EVENTS.includes(e.event));
  if (!ran) return [];
  // Süreç yeniden başladıysa bellek boştur → bütün dosyalar "görülmedi" sayılır ve yeniden okunur (kuşkuda incele).
  const mem = _securityMemory?.key === securityMemoryKey(state) ? _securityMemory.mem : newSecurityMemory();
  return changedSinceSecurityReview({ scope: () => securityScope(state, () => {}), read: projectReader(state.project_root) }, mem);
}

/** Akış sonu: Faz 13'ten sonra ürün kodu değiştiyse görünür yazar ve true döner (çağıran Faz 13'e geri döner). */
export async function securityReviewStale(state: State): Promise<boolean> {
  const files = await changedAfterSecurityReview(state);
  if (files.length === 0) return false;
  emitChatMessage("system", `🛡️ Faz 13'ten sonra ${files.length} dosya değişti; güvenlik incelemesi bu dosyalar için yeniden koşuyor.`, {
    detail: files.join("\n"),
  });
  return true;
}
