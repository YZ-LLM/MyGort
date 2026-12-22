// phase-9-local-code — yerel modelle Faz 9 risk incelemesi: kod isteme konur (2026-12-22).
//
// Ümit: "Kodu Faz 9'da da Gemma'ya vereyim mi?" → "Evet, ver". Yerel model tek atışla koşar ve dosya açamaz; bulucu ile çürütücü
// yalnız dosya ADLARINI görüyordu. Mercekler, kurallar ve hüküm aynı motordadır (`phase-9-debate-review.ts`); burası yalnız kodu
// demetler, demet cevaplarını tek cevaba birleştirir ve bulguyu sınarken ilgili kodu verir. Bulut modeller eskisi gibi araçla okur.

import { runClaudeCli } from "./cli-run.js";
import { extractKindBlock } from "./cli-json.js";
import { log } from "./logger.js";
import type { DebateFinding } from "./phase-9-debate-review.js";
import {
  ASK_TIMEOUT_MS,
  askWithFiles,
  batchPieces,
  codeCharBudget,
  codeForFinding,
  isTooBigError,
  NEED_FILES_RULE,
  renderPieces,
  splitBatch,
  type AskResult,
  type CodePiece,
} from "./review-code.js";
import { ZERO_TOOLS_DISALLOWED } from "./tool-policy.js";

export interface LocalReviewCode {
  /** Bu istekte değişen üretim dosyaları (tam içerik). */
  files: ReadonlyArray<{ path: string; text: string }>;
  /** Yalnız gerileme merceği: değişen dosyaların ve eski testlerin farkı (`-` satırları eski hâl). */
  diffs: ReadonlyArray<{ path: string; text: string }>;
  /** Modelin isteyebileceği kaynak dosyalar. */
  allowed: readonly string[];
  read: (path: string) => Promise<string | null>;
  stopped: () => boolean;
}

export interface LocalReviewCall {
  code: LocalReviewCode;
  modelId: string;
  projectRoot: string;
  effort: string | undefined;
}

export interface LocalFinderResult extends AskResult {
  /** Mercek bütün kodu okuyamadıysa (`ok: false`) okuyabildiği kısmın cevabı: bulguları düşmez. */
  partial?: string;
}

const STOPPED = "inceleme durduruldu";

/** Araçlı ajan için yazılmış istemin sonuna: bu koşuda araç yok, kod aşağıda. */
const CODE_GIVEN_RULE =
  "\n\n## THIS RUN HAS NO TOOLS\nIgnore every instruction above to use Read, Grep, Glob, Bash or git: you can not open files. " +
  `${NEED_FILES_RULE} Read the given code line by line. Lines starting with '-' in a diff are the OLD version.`;

function asker(c: LocalReviewCall, system: string, user: string): Promise<AskResult> {
  const total = codeCharBudget([c.modelId], system.length + user.length);
  return askWithFiles(
    {
      ask: (o) =>
        runClaudeCli({
          systemPrompt: o.system,
          userMessage: o.user,
          modelId: c.modelId,
          cwd: c.projectRoot,
          allowedTools: [],
          disallowedTools: ZERO_TOOLS_DISALLOWED,
          effort: c.effort,
          timeoutMs: ASK_TIMEOUT_MS,
        }),
      allowed: c.code.allowed,
      read: c.code.read,
      codeChars: Math.max(3_000, Math.floor(total * 0.5)),
      check: () => {
        if (c.code.stopped()) throw new Error(STOPPED);
      },
    },
    system,
    user,
  ).catch((e: unknown): AskResult => ({ ok: false, text: "", error: e instanceof Error ? e.message : String(e) }));
}

const findingsBlock = (text: string): Record<string, unknown> | null => {
  const b = extractKindBlock(text, ["findings"]);
  return b && Array.isArray(b.findings) ? b : null;
};

/**
 * SAF: demet cevaplarını tek `findings` bloğuna birleştirir. Eski test hükmü yalnız o testin farkını GÖREN demetten alınır ve
 * görenlerin hepsi "şartname istiyor" dediyse olumludur. Bir demet yinelenen istek dökümünü vermediyse alan hiç yazılmaz
 * (motor "okunamadı" sayar).
 */
export function mergeFinderAnswers(answers: ReadonlyArray<{ text: string; paths: readonly string[] }>): string {
  const findings: unknown[] = [];
  const inventory: unknown[] = [];
  let inventoryComplete = answers.length > 0;
  const verdicts = new Map<string, { path: string; spec_asks: boolean; reason: string }>();
  for (const a of answers) {
    const b = findingsBlock(a.text);
    if (!b) continue;
    findings.push(...(b.findings as unknown[]));
    if (Array.isArray(b.duplicate_request_inventory)) inventory.push(...(b.duplicate_request_inventory as unknown[]));
    else inventoryComplete = false;
    for (const raw of Array.isArray(b.old_test_verdicts) ? (b.old_test_verdicts as unknown[]) : []) {
      const v = raw as { path?: unknown; spec_asks?: unknown; reason?: unknown } | null;
      const path = typeof v?.path === "string" ? v.path.trim() : "";
      if (!path || typeof v?.spec_asks !== "boolean" || !a.paths.includes(diffPath(path))) continue;
      const before = verdicts.get(path);
      if (before && !before.spec_asks) continue;
      verdicts.set(path, { path, spec_asks: v.spec_asks, reason: typeof v.reason === "string" ? v.reason : "" });
    }
  }
  return JSON.stringify({
    kind: "findings",
    findings,
    old_test_verdicts: [...verdicts.values()],
    ...(inventoryComplete ? { duplicate_request_inventory: inventory } : {}),
  });
}

/** Farkın istemdeki adı. */
export const diffPath = (path: string): string => `${path} (diff)`;

/** Bir merceği değişen kodun bütün demetlerinde koşar; sığmayan ya da okunamayan demet bölünür, bölünemeyen bir kez yinelenir. */
export async function localFinder(c: LocalReviewCall, o: { system: string; user: string; withDiffs: boolean }): Promise<LocalFinderResult> {
  const system = o.system + CODE_GIVEN_RULE;
  const maxChars = codeCharBudget([c.modelId], system.length + o.user.length);
  const sources = [...c.code.files, ...(o.withDiffs ? c.code.diffs : [])];
  // Değişen dosya yoksa da mercek bir kez koşar (araçlı yolla aynı): dış girdiler ve bağlam yine değerlendirilir.
  const queue: Array<{ b: CodePiece[]; tries: number }> = (sources.length > 0 ? batchPieces(sources, maxChars) : [[]]).map((b) => ({ b, tries: 0 }));
  const answers: Array<{ text: string; paths: string[] }> = [];
  let error: string | undefined;
  while (queue.length > 0) {
    const { b, tries } = queue.shift()!;
    const res = await asker(c, system, `${o.user}\n\n## Changed code to review\n${b.length > 0 ? renderPieces(b) : "(no changed production file)"}`);
    if (c.code.stopped()) return { ok: false, text: "", error: STOPPED };
    if (res.ok && findingsBlock(res.text)) {
      answers.push({ text: res.text, paths: b.map((p) => p.path) });
      continue;
    }
    log.warn("phase-9-local", "demet okunamadı", { error: res.error, tries, tail: res.text.slice(-1500) });
    const halves = isTooBigError(res.error) || tries > 0 ? splitBatch(b) : null;
    if (halves) queue.unshift(...halves.map((h) => ({ b: h, tries: 0 })));
    else if (tries === 0) queue.unshift({ b, tries: 1 });
    else error ??= `${b.map((p) => p.path).join(", ") || "bağlam"}: ${res.error ?? "okunabilir findings bloğu yok"}`;
  }
  const text = mergeFinderAnswers(answers);
  return error === undefined ? { ok: true, text } : { ok: false, text: "", error, ...(answers.length > 0 ? { partial: text } : {}) };
}

/** Bulguyu ilgili kodla sınar; okunabilir hüküm gelmezse bir kez yineler (son cevap motora gider). */
export async function localRefuter(c: LocalReviewCall, f: DebateFinding, system: string): Promise<AskResult> {
  const sys = system + CODE_GIVEN_RULE;
  const intro = "Re-check the claimed risk against the code below, then emit the verdict JSON block.\n\n## Code\n";
  const files = [...c.code.files, ...c.code.diffs];
  let max = codeCharBudget([c.modelId], sys.length + intro.length);
  let res: AskResult = { ok: false, text: "" };
  for (let i = 0; i < 2; i++) {
    res = await asker(c, sys, intro + (files.length > 0 ? codeForFinding(f, files, max) : "(no changed production file)"));
    if (c.code.stopped() || (res.ok && extractKindBlock(res.text, ["verdict"]))) return res;
    if (isTooBigError(res.error)) max = Math.max(3_000, Math.floor(max / 2));
  }
  return res;
}
