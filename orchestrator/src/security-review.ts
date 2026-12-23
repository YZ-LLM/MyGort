// security-review — Faz 13'ün model incelemesi (2026-12-22).
//
// Ümit: "Güvenlik incelemesi faz 9'da yapılmayacak. Yanlış olmuş orası. Güvenlik incelemesi güvenlik fazında yapılacak." ve
// "durmaması lazım. güvenlik açıklarının kapatıldığına emin olur ve ondan sonra fazlar devam eder."
//
// Yeni bir denetçi DEĞİL: Faz 9'un `security` ve `stride` merceklerinin yeri değişti; kural metinleri, bulgu biçimi, çürütücü hükmü
// ve tekilleştirme Faz 9 motorundan (`phase-9-debate-review.ts`) gelir. Akış: birinci göz (Faz 13'ün modeli) güvenlik, sonra STRIDE
// merceğiyle okur → ikinci göz (Faz 9'un denetçi modeli) aynı kodu birincinin bulgularını görerek okur, kaçanı arar → her bulguyu
// onu bulmayan model çürütmeye çalışır → doğrulanan bulgu kapıyı düşürür ve Faz 13'ün var olan düzeltme yoluna girer.
//
// - Kod isteme KONUR: yerel modelin aracı yok (`runLocalSingleShot` tek atış). Model başka bir proje dosyasına bakmak isterse
//   `need_files` ile ister; yalnız projenin analiz edilebilir kaynak listesindeki dosya verilir (sır dosyası verilmez).
// - Koşamayan inceleme "temiz" SAYILMAZ ve faz durmaz: görünür neden, artan bekleme, üç başarısızlıkta öteki model.
// - Yeniden koşuda yalnız içeriği değişen dosyalar yeniden okunur; açık bulgular her koşuda güncel koda karşı yeniden sınanır.
//   Bellek süreç içidir (yeni depo yok); süreç yeniden başlarsa inceleme baştan yapılır.

import { createHash } from "node:crypto";
import { runClaudeCli } from "./cli-run.js";
import { extractKindBlock } from "./cli-json.js";
import { backendForRole, type MyGortConfig } from "./config.js";
import { enumerateSourceUnits } from "./edd/enumerate.js";
import { hasSourceExt, isTestPath } from "./file-classify.js";
import { workChangedFiles } from "./fix/scope.js";
import { isGitRepo } from "./git.js";
import { emitChatMessage } from "./ipc.js";
import { runReasoning } from "./llm-reasoning.js";
import { conflicts } from "./llm-advisor/select.js";
import { isLocalModel } from "./local-models.js";
import { log } from "./logger.js";
import { dedupeFindings } from "./phase-9-debate-dedup.js";
import {
  applyValidatorVerdict,
  attachScopeAsk,
  HARDENING_SCOPE_RULE,
  hasFindingsBlock,
  isScopeBlockedRisk,
  OUT_OF_SCOPE_PREFIX,
  parseFindings,
  priorFindingsBlock,
  REAL_HARM_REPORT_RULE,
  REGRESSION_SCOPE_EXCEPTION,
  SCOPE_LABEL_RULE,
  validatorSystemPrompt,
  verdictUnreadable,
  type DebateAxis,
  type DebateFinding,
} from "./phase-9-debate-review.js";
import {
  ASK_TIMEOUT_MS,
  askWithFiles,
  batchPieces,
  codeForFinding,
  isTooBigError,
  NEED_FILES_RULE,
  renderPieces,
  splitBatch,
  type AskResult,
  type CodePiece,
} from "./review-code.js";
import { READ_ONLY_DISALLOWED_TOOLS, withReadOnlyProject, ZERO_TOOLS_DISALLOWED } from "./tool-policy.js";
import type { State } from "./types.js";

/** Faz 9'dan aynen taşınan iki mercek (odak metinleri değişmedi). */
export const SECURITY_AXES: readonly DebateAxis[] = [
  { key: "security", wave: 1, label: "Security", focus: "Input validation, authz/authn boundaries, secrets, injection (SQL/cmd/XSS), unsafe deserialize, SSRF, path traversal, missing rate limits." },
  { key: "stride", wave: 2, label: "STRIDE threat model", focus: "Walk the 6 STRIDE categories for EACH changed endpoint / data flow / privilege boundary, name the concrete threat, and report ONLY the UNMITIGATED ones: Spoofing (faked identity — weak/missing authn, guessable tokens, no session validation); Tampering (modifiable data/requests — missing integrity/validation, mass-assignment, client-trusted fields); Repudiation (security-relevant actions not logged/auditable — no audit trail on create/delete/permission-change); Information disclosure (response/error/log leaks data the caller shouldn't see — IDOR, verbose stack traces, PII in logs, over-broad SELECT *); Denial of service (attacker-triggerable unbounded work — no pagination/rate-limit, expensive unindexed query, unbounded upload/loop); Elevation of privilege (lower-priv user reaches higher-priv action — missing/!=ownership authz check, insecure direct object reference, role check only in UI)." },
];

/** İkinci göz iki merceği birlikte taşır: işi birincinin kaçırdığını bulmak. */
export const SECOND_EYE_AXIS: DebateAxis = {
  key: "security-second-eye",
  wave: 2,
  label: "Security second eye",
  focus: SECURITY_AXES.map((a) => `${a.label}: ${a.focus}`).join("\n"),
};

/** Kullanıcı durdurdu ya da proje değişti: inceleme sonuç vermeden bitti (temiz DEĞİL). */
export class SecurityReviewStopped extends Error {
  constructor() {
    super("güvenlik incelemesi durduruldu");
    this.name = "SecurityReviewStopped";
  }
}

/** Hesap, oturum ya da kota hatası: burada beklenmez; var olan "bekle ve devam et" yolu (`failPhase`) fazı kendiliğinden sürdürür. */
export class SecurityReviewAccountError extends Error {}

/** Göz okuyamadı ve Faz 13'ün yedeği ayarlı: beklemek yerine yedek devralır. */
export class SecurityReviewUnavailable extends Error {}

export interface SecurityReviewDeps {
  /** Birinci göz (Faz 13 modeli) ve ikinci göz (Faz 9 denetçisi). */
  models: readonly [string, string];
  /**
   * 2026-12-23: iki göz ayrı ayrı seçilmişse açık. Bulguyu tek model düşüremez: bulmayan "yanlış" derse hakem karar verir; hakem yoksa
   * bulgu gerçek sayılır. Düzeltmeden sonraki kontrolde bulgu ancak iki göz de "yok" derse kapanır.
   */
  strict?: boolean;
  /** Anlaşmazlıkta karar veren üçüncü model. */
  arbiter?: string;
  /** Bu istekte kodu yazanlar: onların ailesinden model bir bulguyu tek başına düşüremez, kodu tek başına temiz sayamaz. */
  writers?: readonly string[];
  /** Son incelemeden beri kod yazanlar: açık bulguyu onlar onarmış olabilir; onların ailesi kapanışa tanık sayılmaz. */
  repairers?: readonly string[];
  /** Göz okuyamayınca işi devralacak yedek var: sonsuza dek beklenmez. */
  handOver?: boolean;
  ask: (o: { model: string; system: string; user: string }) => Promise<AskResult>;
  /** İncelenecek dosyalar (projeye göreli) ve modelin isteyebileceği bütün kaynak dosyalar. */
  scope: () => Promise<{ review: string[]; allowed: string[] }>;
  read: (path: string) => Promise<string | null>;
  /** Şartnamenin kapsam bölümleri (bulucu ve çürütücü görür). */
  scopeText: string;
  /** Bir istemdeki kodun karakter sınırı. */
  codeChars: number;
  stopped: () => boolean;
  /** Hata hesap, oturum ya da kota hatası mı (bulut model). */
  accountError: (error: string) => boolean;
  /** Durdurulunca erken döner. */
  wait: (ms: number) => Promise<void>;
  say: (text: string, detail?: string) => void;
}

export interface SecurityMemory {
  /** Dosya → incelenmiş içeriğin özeti. */
  reviewed: Map<string, string>;
  /** Doğrulanmış, henüz kapanmamış bulgular. */
  open: DebateFinding[];
  /** Son bitmiş incelemenin anı. */
  reviewedAt?: number;
}

export function newSecurityMemory(): SecurityMemory {
  return { reviewed: new Map(), open: [] };
}

/** SAF: n. başarısızlıktan sonraki bekleme (15 sn'den 5 dakikaya). */
export function retryWaitMs(failures: number): number {
  return Math.min(300_000, 15_000 * 2 ** Math.max(0, failures - 1));
}

/** SAF: n. denemenin modeli — üç başarısızlıkta öteki modele geçilir, o da üç kez düşerse geri dönülür. */
export function modelForAttempt(primary: string, other: string, failures: number): string {
  return Math.floor(failures / 3) % 2 === 0 ? primary : other;
}

const hashOf = (s: string): string => createHash("sha256").update(s).digest("hex");
export function securityFinderPrompt(axis: DebateAxis): string {
  return (
    "You are an ADVERSARIAL application-security reviewer. This code ships WITHOUT human review: assume there IS a hole and find it.\n\n" +
    `## YOUR LENS: ${axis.label}\n${axis.focus}\n\n` +
    "## Discipline\n" +
    "- For every value that a caller controls, follow it to where it is used (query, command and its ARGUMENTS, path, URL, template, " +
    "deserializer, permission check). Passing arguments as a list does not stop a value that starts with '-' from being read as an option.\n" +
    "- Ground EVERY finding in the code: file, line, the attacker's input and what it achieves. No speculation, no style remarks.\n" +
    "- Scope is this request's changed files. " + REGRESSION_SCOPE_EXCEPTION + "\n" +
    "- Report ONLY real holes; if there is none, return an empty findings array.\n" +
    `- ${REAL_HARM_REPORT_RULE}\n- ${NEED_FILES_RULE}\n\n` +
    "## Spec scope rule (the user's request wins)\n" +
    "- A finding whose fix would ADD something the spec leaves out of scope, or act against an explicit request, is decision 'rule' " +
    `with fix_phase 'none', and its detail MUST start with "${OUT_OF_SCOPE_PREFIX}" and name the conflict.\n` +
    `- ${SCOPE_LABEL_RULE}\n- ${HARDENING_SCOPE_RULE}\n\n` +
    "## OUTPUT — exactly ONE JSON block, nothing else:\n" +
    '{"kind":"findings","findings":[{"risk":"<concise>","decision":"fix","fix_phase":"code","severity":"high","detail":"<file:line + attacker input + effect + the needed fix>"}]}\n' +
    "fix_phase: 'ui', 'db' or 'code'. severity: 'high', 'medium' or 'low'.\n" +
    'Empty if nothing real: {"kind":"findings","findings":[]}'
  );
}

class Review {
  private allowed: string[] = [];
  /** Son hükmün gerekçesi (anlaşmazlık sorusunda kullanıcıya gösterilir). */
  lastReason = "";
  /** Son hüküm okunabildi mi (okunamayan hüküm "gerçek" sayılır ama modelin sözü değildir). */
  lastRead = false;
  constructor(private readonly d: SecurityReviewDeps) {}

  setAllowed(files: string[]): void {
    this.allowed = files;
  }

  private check(): void {
    if (this.d.stopped()) throw new SecurityReviewStopped();
  }

  private askOnce(model: string, system: string, user: string): Promise<AskResult> {
    return askWithFiles({ ask: (o) => this.d.ask({ model, ...o }), allowed: this.allowed, read: this.d.read, codeChars: this.d.codeChars, check: () => this.check() }, system, user);
  }

  /**
   * Okunabilir cevap gelene kadar sorar; asla "temiz" uydurmaz. "split" = girdi bölünmeli (yalnız `canSplit`). Hata ve neden
   * değişimi sohbette görünür; üç başarısızlıkta öteki model denenir. `giveUp` verilirse o kadar okunamayan cevaptan sonra null.
   */
  async askUntil<T>(o: {
    primary: string;
    system: string;
    user: string;
    parse: (text: string) => T | null;
    canSplit?: boolean;
    giveUp?: number;
    /** Hüküm sorusu: öteki modele geçilmez (bulguyu bulan onu sınamaz), her başarısızlık `giveUp`a sayılır. */
    onlyPrimary?: boolean;
  }): Promise<T | "split" | null> {
    const second = this.d.models.find((m) => m !== o.primary) ?? o.primary;
    const other = o.onlyPrimary || this.writesCode(second) ? o.primary : second;
    let shown = "";
    let unreadable = 0;
    for (let failures = 0; ; ) {
      this.check();
      const model = modelForAttempt(o.primary, other, failures);
      const res = await this.askOnce(model, o.system, o.user).catch((e: unknown): AskResult => {
        if (e instanceof SecurityReviewStopped) throw e;
        return { ok: false, text: "", error: String(e) };
      });
      if (!res.ok && res.error && !isLocalModel(model) && this.d.accountError(res.error)) throw new SecurityReviewAccountError(res.error);
      if (res.ok) {
        const v = o.parse(res.text);
        if (v !== null) return v;
        unreadable++;
        log.warn("security-review", "okunamayan cevap", { model, tail: res.text.slice(-1500) });
      }
      failures++;
      if (o.canSplit && (isTooBigError(res.error) || unreadable >= 2)) return "split";
      if (isTooBigError(res.error)) unreadable++; // aynı istem yine sığmaz
      if (o.giveUp !== undefined && (o.onlyPrimary ? failures : unreadable) >= o.giveUp) return null;
      if (this.d.handOver && !o.giveUp && failures >= 6) throw new SecurityReviewUnavailable(`güvenlik incelemesi yapılamadı: ${model} ${res.ok ? "okunur cevap vermedi" : (res.error ?? "yanıt vermedi")}`);
      const why = res.ok ? "cevabı okunamadı" : (res.error ?? "bilinmeyen hata").replace(/\s+/g, " ").slice(0, 200);
      const waitMs = retryWaitMs(failures);
      const key = `${model}|${why}`;
      if (key !== shown || failures % 10 === 0) {
        shown = key;
        this.d.say(
          `⚠️ Faz 13 güvenlik incelemesi yanıt alamadı (${model}: ${why}). İnceleme bitmeden sonraki faza geçmiyorum; ` +
            `${Math.round(waitMs / 1000)} sn sonra kendiliğinden yeniden deniyorum.`,
        );
      }
      await this.d.wait(waitMs);
    }
  }

  /** Model bu istekte kodu yazanların ailesinden mi (yalnız iki göz ayrı seçilmişken sorulur). */
  writesCode(model: string): boolean {
    return this.d.strict === true && (this.d.writers ?? []).some((w) => conflicts(w, model));
  }

  /** Bir merceği bütün demetlerde koşar; sığmayan ya da okunamayan demet bölünür. */
  async find(axis: DebateAxis, model: string, batches: readonly CodePiece[][], prior: DebateFinding[]): Promise<DebateFinding[]> {
    const out: DebateFinding[] = [];
    const queue = [...batches];
    while (queue.length > 0) {
      const b = queue.shift()!;
      const halves = splitBatch(b);
      const r = await this.askUntil({
        primary: model,
        system: securityFinderPrompt(axis),
        user:
          this.d.scopeText + this.fileList() + "## Changed code to review\n" + renderPieces(b) + priorFindingsBlock([...prior, ...out]),
        parse: (t) => (hasFindingsBlock(t) ? parseFindings(t, axis.key) : null),
        canSplit: halves !== null,
      });
      if (r === "split" && halves) queue.unshift(...halves);
      else if (Array.isArray(r)) out.push(...r);
    }
    return out;
  }

  /** Bulguyu onu bulmayan model sınar. Hüküm hiç okunamıyorsa bulgu GERÇEK sayılır (güvenlikte kuşkuda düşürme yok). */
  async refute(f: DebateFinding, model: string, code: string, onlyPrimary = false): Promise<DebateFinding | null> {
    this.lastReason = "";
    this.lastRead = false;
    const r = await this.askUntil({
      primary: model,
      system: validatorSystemPrompt(f, this.d.scopeText) + `\n\n${NEED_FILES_RULE}`,
      user: "Re-check the claimed risk against the code below, then emit the verdict JSON block.\n\n" + this.fileList() + "## Code\n" + code,
      parse: (t) => {
        const v = extractKindBlock(t, ["verdict"]);
        return verdictUnreadable(v) ? null : v;
      },
      giveUp: 6,
      onlyPrimary,
    });
    if (r === null || r === "split") {
      this.lastReason = "hükmü okunamadı, bulgu gerçek sayıldı";
      this.d.say(`⚠️ Bir güvenlik bulgusunun doğrulama hükmü okunamadı; bulgu düşürülmedi, gerçek sayılıyor: ${f.risk.slice(0, 160)}`);
      return f;
    }
    this.lastRead = true;
    this.lastReason = String(r.reason ?? "").trim().slice(0, 600);
    const applied = applyValidatorVerdict(f, r);
    if (!applied) {
      log.info("security-review", "yanlış alarm elendi", { risk: f.risk.slice(0, 80), reason: String(r.reason ?? "").slice(0, 300) });
      return null;
    }
    return attachScopeAsk(applied, r);
  }

  /**
   * İki göz de "yok" dedi. Kapanış için en az biri tanık olabilmeli: onarımı yazan aileden olmayan ve bulguya baştan inanmamış
   * sayılmayan göz. Tanık yoksa hakem karar verir; o da yoksa ya da onaranın ailesindense bulgu açık kalır ve kullanıcıya sorulur.
   */
  async settleClosed(f: DebateFinding, code: string, says: ReadonlyArray<{ model: string; reason: string }>): Promise<DebateFinding | null> {
    const repaired = (m: string): boolean => (f.fixedBy ?? []).some((w) => conflicts(w, m));
    if (says.some((s) => !repaired(s.model) && !f.doubtedBy?.includes(s.model))) return null;
    const arbiter = this.d.arbiter;
    if (arbiter && !this.d.models.includes(arbiter) && !repaired(arbiter)) {
      const kept = await this.refute(f, arbiter, code, true);
      return kept && { ...kept, dispute: { real: { model: arbiter, reason: this.lastReason }, gone: says[0]! } };
    }
    this.d.say(`ℹ️ Faz 13: iki göz de artık yok diyor ama biri onarımı yazan aileden, öteki bulguya baştan inanmamıştı; bulgu kendiliğinden kapanmadı: ${f.risk.slice(0, 160)}`);
    return { ...f, unproven: says.map((s) => ({ ...s, repaired: repaired(s.model) })) };
  }

  private fileList(): string {
    const max = 200;
    const more = this.allowed.length > max ? `\n(+${this.allowed.length - max} more)` : "";
    return `## Project file list (names only)\n${this.allowed.slice(0, max).join("\n")}${more}\n\n`;
  }
}

export interface SecurityReviewResult {
  /** Doğrulanmış bulgular (kapsam dışı notlar dahil; ayrımı `isScopeBlockedRisk`). */
  findings: DebateFinding[];
  reviewedFiles: number;
  recheckedFindings: number;
}

/** İki gözün anlaşamadığı bulguda bu kadar onarımdan sonra karar kullanıcıya sorulur (danışman kararı 2026-12-23). */
export const STANDOFF_REPAIRS = 3;

/**
 * SAF: iş anlaşmazlıkta mı kaldı — açık bulguların HEPSİNDE iki göz en az `STANDOFF_REPAIRS` onarımdan sonra hâlâ ayrı düşünüyor ve
 * kapıyı düşüren tek şey bu inceleme (`stderr` yalnız inceleme bloğu). Kapanışı kanıtlanamayan bulguda (`unproven`) onarım beklenmez:
 * iki göz de "yok" diyor, onarılacak bir şey kalmadı. İki gözün de gerçek dediği bulgu varsa boş döner: onarım sürer.
 */
export function securityStandoff(open: readonly DebateFinding[], stderr: string): DebateFinding[] {
  const stuck = open.length > 0 && open.every((f) => f.unproven || (f.dispute && (f.rechecks ?? 0) >= STANDOFF_REPAIRS));
  return stuck && stderr.trim() === securityReviewBlock(open)?.trim() ? [...open] : [];
}

/** İncelemeyi koşar. Bellek yalnız inceleme SONUNA kadar gidince güncellenir (durdurulan koşu dosyayı incelenmiş saymaz). */
export async function runSecurityReview(d: SecurityReviewDeps, mem: SecurityMemory): Promise<SecurityReviewResult> {
  const review = new Review(d);
  const scope = await d.scope();
  review.setAllowed(scope.allowed);
  const files: Array<{ path: string; text: string }> = [];
  for (const path of scope.review) {
    const text = await d.read(path);
    if (text !== null) files.push({ path, text });
  }
  const fresh = files.filter((f) => mem.reviewed.get(f.path) !== hashOf(f.text));
  const prior: DebateFinding[] = mem.open.map((f) => ({ ...f, dispute: undefined, unproven: undefined, fixedBy: [...new Set([...(f.fixedBy ?? []), ...(d.repairers ?? [])])] }));
  const [first, second] = d.models;
  let found: DebateFinding[] = [];
  if (fresh.length > 0) {
    d.say(`🛡️ Faz 13: ${fresh.length} dosya güvenlik için okunuyor (birinci göz: ${first}, ikinci göz: ${second}).`, fresh.map((f) => f.path).join("\n"));
    const batches = batchPieces(fresh, d.codeChars);
    for (const axis of SECURITY_AXES) found.push(...(await review.find(axis, first, batches, [...prior, ...found])));
    found.push(...(await review.find(SECOND_EYE_AXIS, second, batches, [...prior, ...found])));
  }
  // Önce ikinci göz (birincinin bulgularını sınar), sonra birinci: yerel modelde en az model değişimi.
  const all = dedupeFindings([...prior, ...found]);
  const bySecondEye = (f: DebateFinding): boolean => f.axis === SECOND_EYE_AXIS.key;
  const confirmed: DebateFinding[] = [];
  for (const f of [...all.filter((x) => !bySecondEye(x)), ...all.filter(bySecondEye)]) {
    const code = codeForFinding(f, files, d.codeChars);
    const checker = bySecondEye(f) ? first : second;
    const other = checker === first ? second : first;
    const recheck = prior.includes(f);
    const rechecks = recheck ? (f.rechecks ?? 0) + 1 : 0;
    let dispute: DebateFinding["dispute"];
    // "Var" diyen gözün eski kuşkusu silinir; yeni bulguya "yok" diyen göz kuşkulu yazılır.
    let doubtedBy = f.doubtedBy ?? [];
    let kept = await review.refute(f, checker, code, d.strict);
    const checkerSays = { model: checker, reason: review.lastReason };
    if (kept && review.lastRead) doubtedBy = doubtedBy.filter((m) => m !== checker);
    else if (!kept && !recheck) doubtedBy = [checker];
    if (!kept && d.strict) {
      // Tek "yanlış" düşürmez. Önceki koşudan kalan bulgu düzeltilmiş olabilir: öteki göz de "yok" derse kapanır; yeni bulguda hakem.
      const arbiter = d.arbiter && !d.models.includes(d.arbiter) ? d.arbiter : undefined;
      const judge = recheck ? (first === second ? undefined : other) : arbiter;
      // Kodu yazan aile tek başına düşüremez; iki AYRI aile aynı şeyi söylüyorsa, ikisi de kodun bir yerini yazmış olsa da tek başına değildir.
      if (!judge || (review.writesCode(checker) && review.writesCode(judge) && conflicts(checker, judge))) {
        d.say(`ℹ️ Faz 13: iki göz anlaşamadı; bulgu düşürülmedi, gerçek sayılıyor: ${f.risk.slice(0, 160)}`);
        kept = f;
        if (recheck) dispute = { real: { model: other, reason: f.detail ?? "" }, gone: checkerSays };
      } else {
        kept = await review.refute(f, judge, code, true);
        const judgeSays = { model: judge, reason: review.lastReason };
        if (kept && recheck) {
          dispute = { real: judgeSays, gone: checkerSays };
          if (review.lastRead) doubtedBy = doubtedBy.filter((m) => m !== judge);
        } else if (recheck) {
          kept = await review.settleClosed(f, code, [checkerSays, judgeSays]);
          dispute = kept?.dispute;
        }
      }
    } else if (kept && d.strict && first !== second && rechecks >= STANDOFF_REPAIRS) {
      // Bulan göz "artık yok" diyor olabilir: bunu yalnız sınıra gelince sorarız (her turda bir okuma daha pahalı).
      const still = await review.refute(f, other, code, true);
      if (!still) dispute = { real: checkerSays, gone: { model: other, reason: review.lastReason } };
    }
    if (kept && d.strict) kept = { ...kept, rechecks, dispute, doubtedBy };
    if (kept) confirmed.push(kept);
  }
  for (const f of files) mem.reviewed.set(f.path, hashOf(f.text));
  mem.open = confirmed.filter((f) => !isScopeBlockedRisk(f));
  mem.reviewedAt = Date.now();
  return { findings: confirmed, reviewedFiles: fresh.length, recheckedFindings: prior.length };
}

/**
 * SAF: kapıyı düşüren blok. "N Code Findings" biçimi bilerek: var olan sayım (`countBlockingSecurityFindings`,
 * `sumSecurityFindings`) inceleme bulgularını da sayar ve düzeltme döngüsü azalmayı görür.
 */
export function securityReviewBlock(findings: readonly DebateFinding[]): string | null {
  if (findings.length === 0) return null;
  return (
    `[security-review]\n${findings.length} Code Findings (model security review)\n` +
    findings.map((f, i) => `${i + 1}. [${f.severity}] ${f.risk.slice(0, 300)}\n   ${(f.detail ?? "").slice(0, 700)}`).join("\n")
  );
}

/** İncelenecek dosyalar: bu isteğin değiştirdiği üretim kaynakları; değişiklik ölçülemiyorsa projenin bütün kaynakları (görünür). */
export async function securityScope(state: State, say: (t: string) => void): Promise<{ review: string[]; allowed: string[] }> {
  const allowed = (await enumerateSourceUnits(state.project_root)).filter((u) => u.analyzable).map((u) => u.unit);
  const source = (f: string): boolean => hasSourceExt(f) && !isTestPath(f);
  let changed: string[] | null = null;
  try {
    if (await isGitRepo(state.project_root)) changed = (await workChangedFiles(state)).files;
  } catch (e) {
    log.warn("security-review", "değişen dosyalar ölçülemedi", e);
  }
  if (changed) return { review: changed.filter(source), allowed };
  say("ℹ️ Faz 13: bu istekte değişen dosyalar ölçülemedi; projenin bütün kaynak dosyaları güvenlik için okunuyor.");
  return { review: allowed.filter(source), allowed };
}

/** Gerçek model çağrısı: yerel model araçsız, abonelik modeli salt okunur araçlarla, API modunda araçsız tek atış. */
export function securityAsk(config: MyGortConfig, projectRoot: string, effort: string | undefined): SecurityReviewDeps["ask"] {
  return async ({ model, system, user }) => {
    const local = isLocalModel(model);
    if (!local && backendForRole(config, "main") !== "cli") {
      return runReasoning(config, { systemPrompt: system, userMessage: user, modelId: model, projectRoot, maxTokens: 16_000, effort, timeoutMs: ASK_TIMEOUT_MS });
    }
    return runClaudeCli({
      systemPrompt: local ? system : withReadOnlyProject(system),
      userMessage: user,
      modelId: model,
      cwd: projectRoot,
      allowedTools: local ? [] : ["Read", "Grep", "Glob", "Bash"],
      disallowedTools: local ? ZERO_TOOLS_DISALLOWED : READ_ONLY_DISALLOWED_TOOLS,
      effort,
      timeoutMs: local ? ASK_TIMEOUT_MS : 300_000,
    });
  };
}

/** Bu isteğin incelenmiş dosyalarından biri incelemeden sonra değişti mi (akış sonu denetimi). */
export async function changedSinceSecurityReview(
  d: Pick<SecurityReviewDeps, "scope" | "read">,
  mem: SecurityMemory,
): Promise<string[]> {
  const out: string[] = [];
  for (const path of (await d.scope()).review) {
    const text = await d.read(path);
    if (text !== null && mem.reviewed.get(path) !== hashOf(text)) out.push(path);
  }
  return out;
}

export const securitySay = (text: string, detail?: string): void => emitChatMessage("system", text, detail ? { detail } : undefined);
