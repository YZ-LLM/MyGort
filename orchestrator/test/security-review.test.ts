// Faz 13 model incelemesi (security-review.ts): iki göz, çürütme, durmayan yeniden deneme, yalnız değişen dosyayı yeniden okuma.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEBATE_AXES } from "../src/phase-9-debate-review.js";
import type { MyGortConfig } from "../src/config.js";
import { secondEyeCandidate, standoffText } from "../src/security-review-gate.js";
import { countBlockingSecurityFindings } from "../src/security-convergence.js";
import {
  changedSinceSecurityReview,
  modelForAttempt,
  newSecurityMemory,
  retryWaitMs,
  runSecurityReview,
  SECURITY_AXES,
  securityReviewBlock,
  securityStandoff,
  SecurityReviewAccountError,
  SecurityReviewStopped,
  SecurityReviewUnavailable,
  type SecurityReviewDeps,
} from "../src/security-review.js";
import { batchPieces, codeForFinding, splitBatch, type AskResult } from "../src/review-code.js";

const findings = (...risks: string[]): string =>
  JSON.stringify({ kind: "findings", findings: risks.map((risk) => ({ risk, decision: "fix", fix_phase: "code", severity: "high", detail: "src/a.ts:1 x" })) });
const verdict = (is_real: boolean, more: object = {}): string => JSON.stringify({ kind: "verdict", is_real, conflicts_with_spec: false, reason: "r", ...more });

interface Call { model: string; system: string; user: string }
function rig(files: Record<string, string>, answer: (c: Call, n: number) => string | AskResult) {
  const calls: Call[] = [];
  const said: string[] = [];
  const waits: number[] = [];
  let stop = false;
  const d: SecurityReviewDeps = {
    models: ["m1", "m2"],
    ask: async (c) => {
      calls.push(c);
      const r = answer(c, calls.length);
      return typeof r === "string" ? { ok: true, text: r } : r;
    },
    scope: async () => ({ review: Object.keys(files).filter((f) => f !== "src/guard.ts"), allowed: Object.keys(files) }),
    read: async (p) => files[p] ?? null,
    scopeText: "",
    codeChars: 10_000,
    stopped: () => stop,
    accountError: (e) => e.includes("credit balance"),
    wait: async (ms) => void waits.push(ms),
    say: (t) => void said.push(t),
  };
  return { d, calls, said, waits, stop: () => (stop = true) };
}
const isFinder = (c: Call): boolean => c.system.includes("## YOUR LENS");
const isSecondEye = (c: Call): boolean => c.system.includes("## YOUR LENS: Security second eye");

describe("mercekler Faz 13'te", () => {
  it("Faz 9'da güvenlik ve STRIDE yok, Faz 13'te var", () => {
    expect(DEBATE_AXES.map((a) => a.key)).toEqual(["correctness", "error-paths", "performance", "maintainability", "tech-debt", "regression"]);
    expect(SECURITY_AXES.map((a) => a.key)).toEqual(["security", "stride"]);
  });
});

describe("runSecurityReview", () => {
  it("birinci göz iki mercekle, ikinci göz birincinin bulgusunu görerek okur; bulguyu öteki model çürütür", async () => {
    const r = rig({ "src/a.ts": "kod" }, (c) => {
      if (isSecondEye(c)) return findings("ikinci bulgu");
      if (isFinder(c)) return c.system.includes("LENS: Security\n") ? findings("ilk bulgu") : findings();
      return verdict(true);
    });
    const out = await runSecurityReview(r.d, newSecurityMemory());
    expect(out.findings.map((f) => f.risk)).toEqual(["ilk bulgu", "ikinci bulgu"]);
    expect(r.calls.map((c) => c.model)).toEqual(["m1", "m1", "m2", "m2", "m1"]);
    expect(r.calls[2].user).toContain("ilk bulgu");
    expect(r.calls[0].user).toContain("1| kod");
  });

  it("yanlış alarm düşer, kapı temiz", async () => {
    const r = rig({ "src/a.ts": "kod" }, (c) => (isFinder(c) ? findings("x") : verdict(false)));
    expect((await runSecurityReview(r.d, newSecurityMemory())).findings).toEqual([]);
  });

  it("model yanıt vermezse durmaz: bekler, üç hatadan sonra öteki modeli dener, sonunda sonuç verir", async () => {
    const r = rig({ "src/a.ts": "kod" }, (_c, n) => (n <= 4 ? { ok: false, text: "", error: "fetch failed" } : findings()));
    const out = await runSecurityReview(r.d, newSecurityMemory());
    expect(out.findings).toEqual([]);
    expect(r.waits).toEqual([15_000, 30_000, 60_000, 120_000]);
    expect(r.calls.slice(0, 5).map((c) => c.model)).toEqual(["m1", "m1", "m1", "m2", "m2"]);
    expect(r.said.some((s) => s.includes("fetch failed"))).toBe(true);
  });

  it("okunamayan hüküm bulguyu düşürmez", async () => {
    const r = rig({ "src/a.ts": "kod" }, (c) => (isFinder(c) ? (isSecondEye(c) ? findings() : findings("x")) : "düz yazı"));
    expect((await runSecurityReview(r.d, newSecurityMemory())).findings.map((f) => f.risk)).toEqual(["x"]);
    expect(r.said.some((s) => s.includes("gerçek sayılıyor"))).toBe(true);
  });

  it("durdurma temiz sayılmaz ve dosya incelenmiş olmaz", async () => {
    const r = rig({ "src/a.ts": "kod" }, () => (r.stop(), findings()));
    const mem = newSecurityMemory();
    await expect(runSecurityReview(r.d, mem)).rejects.toBeInstanceOf(SecurityReviewStopped);
    expect(mem.reviewed.size).toBe(0);
  });

  it("hesap hatası burada beklemez, var olan bekle ve devam et yoluna gider", async () => {
    const r = rig({ "src/a.ts": "kod" }, () => ({ ok: false, text: "", error: "credit balance too low" }));
    await expect(runSecurityReview(r.d, newSecurityMemory())).rejects.toBeInstanceOf(SecurityReviewAccountError);
    expect(r.waits).toEqual([]);
  });

  it("yeniden koşu: değişmeyen dosya okunmaz, açık bulgu güncel koda karşı yeniden sınanır", async () => {
    const files: Record<string, string> = { "src/a.ts": "açık", "src/b.ts": "temiz" };
    const r = rig(files, (c) => {
      if (isFinder(c)) return c.user.includes("| açık") && !isSecondEye(c) ? findings("delik") : findings();
      return verdict(c.user.includes("| açık"));
    });
    const mem = newSecurityMemory();
    expect((await runSecurityReview(r.d, mem)).findings).toHaveLength(1);
    r.calls.length = 0;
    expect((await runSecurityReview(r.d, mem)).findings).toHaveLength(1); // hiçbir şey değişmedi: açık kapanmış sayılmaz
    expect(r.calls.some(isFinder)).toBe(false);
    files["src/a.ts"] = "kapatıldı";
    expect(await changedSinceSecurityReview(r.d, mem)).toEqual(["src/a.ts"]);
    r.calls.length = 0;
    expect((await runSecurityReview(r.d, mem)).findings).toEqual([]);
    expect(r.calls.filter(isFinder).every((c) => !c.user.includes("| temiz"))).toBe(true);
    expect(await changedSinceSecurityReview(r.d, mem)).toEqual([]);
  });

  it("model listedeki dosyayı isteyebilir, listede olmayan verilmez", async () => {
    const r = rig({ "src/a.ts": "kod", "src/guard.ts": "KORUMA" }, (c) =>
      c.user.includes("### Requested file") ? findings() : JSON.stringify({ kind: "need_files", files: ["src/guard.ts", ".env"] }),
    );
    await runSecurityReview(r.d, newSecurityMemory());
    expect(r.calls[1].user).toContain("KORUMA");
    expect(r.calls[1].user).toContain("### Requested file: .env\n(not available");
  });

  it("sığmayan istem bölünür; hiçbir satır atlanmaz", async () => {
    const text = Array.from({ length: 100 }, (_, i) => `satir${i}`).join("\n");
    const r = rig({ "src/a.ts": text }, (c) =>
      isFinder(c) && c.user.includes("| satir0\n") && c.user.includes("| satir99") ? { ok: false, text: "", error: "request exceeds the available context size" } : findings(),
    );
    await runSecurityReview(r.d, newSecurityMemory());
    const read = r.calls.filter((c) => !(c.user.includes("| satir0\n") && c.user.includes("| satir99"))).map((c) => c.user).join("\n");
    for (let i = 0; i < 100; i++) expect(read).toContain(`${i + 1}| satir${i}`);
    expect(r.waits).toEqual([]);
  });
});

describe("iki göz ayrı seçilmişse (2026-12-23)", () => {
  const FIRST = "llama:concise-nemochonk-95b";
  const CYBER = "llama:qwen4-cyber-v4";
  const MUSE = "llama:muse-glimmer";
  const SWIFT = "llama:swift-qwen4";
  /** Birinci göz bir bulgu bulur; hükümler modele göre. */
  const strict = (real: Record<string, boolean | string>, more: Partial<SecurityReviewDeps> = {}) => {
    const files: Record<string, string> = { "src/a.ts": "kod" };
    const r = rig(files, (c) => (isFinder(c) ? (c.model === FIRST && c.system.includes("LENS: Security\n") ? findings("delik") : findings()) : typeof real[c.model] === "string" ? (real[c.model] as string) : verdict(real[c.model] === true)));
    Object.assign(r.d, { models: [FIRST, CYBER], strict: true, writers: [SWIFT], ...more });
    return { ...r, files };
  };
  const judges = (r: { calls: Call[] }) => r.calls.filter((c) => !isFinder(c)).map((c) => c.model);

  it("hakem yoksa tek \"yanlış\" düşürmez; bulgu gerçek sayılır", async () => {
    const r = strict({ [CYBER]: false });
    expect((await runSecurityReview(r.d, newSecurityMemory())).findings).toHaveLength(1);
    expect(judges(r)).toEqual([CYBER]);
    expect(r.said.some((s) => s.includes("anlaşamadı"))).toBe(true);
  });

  it("hakem varsa anlaşmazlıkta karar onundur; hakem gözlerden biriyse sayılmaz", async () => {
    expect((await runSecurityReview(strict({ [CYBER]: false, [MUSE]: false }, { arbiter: MUSE }).d, newSecurityMemory())).findings).toEqual([]);
    expect((await runSecurityReview(strict({ [CYBER]: false, [MUSE]: true }, { arbiter: MUSE }).d, newSecurityMemory())).findings).toHaveLength(1);
    expect((await runSecurityReview(strict({ [CYBER]: false }, { arbiter: CYBER }).d, newSecurityMemory())).findings).toHaveLength(1);
  });

  it("kodu yazanın ailesi, hakemle birlikte de olsa bulguyu düşüremez", async () => {
    const r = strict({ [CYBER]: false, "llama:qwen4": false }, { arbiter: "llama:qwen4" });
    expect((await runSecurityReview(r.d, newSecurityMemory())).findings).toHaveLength(1);
  });

  it("düzeltmeden sonra bulgu ancak iki göz de yok derse kapanır", async () => {
    const answers: Record<string, boolean> = { [CYBER]: true, [FIRST]: true };
    const r = strict(answers);
    const mem = newSecurityMemory();
    await runSecurityReview(r.d, mem);
    answers[CYBER] = false;
    expect((await runSecurityReview(r.d, mem)).findings).toHaveLength(1);
    answers[FIRST] = false;
    r.calls.length = 0;
    expect((await runSecurityReview(r.d, mem)).findings).toEqual([]);
    expect(judges(r)).toEqual([CYBER, FIRST]);
  });

  it("gerçek ekipte iki göz de kodun bir yerini yazan ailelerdendir; ikisi birlikte yok derse bulgu yine kapanır, tek aile kapatamaz", async () => {
    const run = async (second: string) => {
      const answers: Record<string, boolean> = { [second]: true, [FIRST]: true };
      const r = strict(answers, { models: [FIRST, second], writers: [SWIFT, FIRST] });
      const mem = newSecurityMemory();
      await runSecurityReview(r.d, mem);
      answers[second] = answers[FIRST] = false;
      return (await runSecurityReview(r.d, mem)).findings.length;
    };
    expect(await run(CYBER)).toBe(0);
    expect(await run("llama:mistral-small")).toBe(1);
  });

  it("iki göz üç onarımdan sonra hâlâ anlaşamıyorsa iş durup sorulur; ikisi de gerçek diyorsa sınır yok", async () => {
    const rounds = async (cyber: boolean, first: boolean) => {
      const answers: Record<string, boolean> = { [CYBER]: true, [FIRST]: true };
      const r = strict(answers);
      const mem = newSecurityMemory();
      await runSecurityReview(r.d, mem);
      answers[CYBER] = cyber;
      answers[FIRST] = first;
      const stuck: number[] = [];
      for (let i = 0; i < 4; i++) {
        const block = securityReviewBlock((await runSecurityReview(r.d, mem)).findings) ?? "";
        stuck.push(securityStandoff(mem.open, block).length);
      }
      return { stuck, mem };
    };
    const a = await rounds(false, true);
    expect(a.stuck).toEqual([0, 0, 1, 1]);
    expect(a.mem.open[0]!.dispute).toMatchObject({ real: { model: FIRST }, gone: { model: CYBER } });
    expect(standoffText(a.mem.open)).toMatch(/Açık duruyor diyen llama:concise[^]*Açık yok diyen llama:qwen4-cyber/);
    // Bulan göz "artık yok" diyor, öteki "duruyor": bu da anlaşmazlıktır.
    const b = await rounds(true, false);
    expect(b.stuck).toEqual([0, 0, 1, 1]);
    expect(b.mem.open[0]!.dispute).toMatchObject({ real: { model: CYBER }, gone: { model: FIRST } });
    expect((await rounds(true, true)).stuck).toEqual([0, 0, 0, 0]);
    // Araç taraması da bulgu verdiyse ya da anlaşılmış bir bulgu da açıksa onarım sürer.
    const block = securityReviewBlock(a.mem.open)!;
    expect(securityStandoff(a.mem.open, `${block}\n\n---\n\n2 Code Findings`)).toEqual([]);
    const both = [...a.mem.open, { ...a.mem.open[0]!, risk: "öteki", dispute: undefined }];
    expect(securityStandoff(both, securityReviewBlock(both)!)).toEqual([]);
  });

  describe("onaran, kendi onarımını tek başına kapattıramaz", () => {
    /** Bulguyu FIRST bulur, CYBER baştan "yok" der; sonra `repairers` onarır ve FIRST de "yok" der. */
    const run = async (repairers: string[], more: Partial<SecurityReviewDeps> = {}, answersAfter: Record<string, boolean> = {}) => {
      const answers: Record<string, boolean> = { [CYBER]: false, [FIRST]: true, [MUSE]: true };
      const r = strict(answers, more);
      const mem = newSecurityMemory();
      await runSecurityReview(r.d, mem);
      expect(mem.open[0]!.doubtedBy).toEqual([CYBER]);
      answers[FIRST] = false;
      Object.assign(answers, answersAfter);
      r.d.repairers = repairers;
      const block = securityReviewBlock((await runSecurityReview(r.d, mem)).findings) ?? "";
      return { r, mem, answers, stuck: securityStandoff(mem.open, block) };
    };

    it("onarım bulan gözden, öteki baştan inanmamış, hakem yok: kapanmaz ve hemen sorulur", async () => {
      const a = await run([FIRST]);
      expect(a.stuck).toHaveLength(1);
      expect(standoffText(a.stuck)).toMatch(/qwen4-cyber[^\n]*baştan inanmamıştı[^]*concise[^\n]*onarımı yazan aileden/);
      // Yeniden sorulduğunda onaran unutulmaz (yeni yazan yok ama bulgu hâlâ tanıksız).
      a.r.d.repairers = [];
      expect((await runSecurityReview(a.r.d, a.mem)).findings).toHaveLength(1);
    });

    it("onaran başka aileden ise bulan gözün sözü yeter", async () => {
      expect((await run([SWIFT])).mem.open).toEqual([]);
    });

    it("hakem varsa kapanışa o karar verir; onaranın ailesinden hakem sayılmaz", async () => {
      expect((await run([FIRST], { arbiter: MUSE }, { [MUSE]: false })).mem.open).toEqual([]);
      const open = (await run([FIRST], { arbiter: MUSE }, { [MUSE]: true })).mem.open;
      expect(open[0]!.dispute).toMatchObject({ real: { model: MUSE } });
      expect(open[0]!.unproven).toBeUndefined();
      expect((await run([FIRST, MUSE], { arbiter: MUSE }, { [MUSE]: false })).stuck).toHaveLength(1);
    });

    it("baştan inanmayan göz sonradan \"var\" derse tanık sayılır", async () => {
      const { r, mem, answers } = await run([FIRST], {}, { [CYBER]: true });
      expect(mem.open[0]!.doubtedBy).toEqual([]);
      answers[CYBER] = false;
      await runSecurityReview(r.d, mem);
      expect(mem.open).toEqual([]);
    });
  });

  it("akış: anlaşmazlıkta onarım başlamaz, oto-cevap yanıtlamaz, bulguyu yok sayan seçenek yoktur", () => {
    const index = readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8");
    const ask = index.slice(index.indexOf("async function askSecurityStandoff("), index.indexOf("async function handleSecurityGateFail("));
    expect(ask).toContain("const options = unproven ? [OPT_SECURITY_CLOSED, OPT_REANALYZE, OPT_STOP_MANUAL] : [OPT_REANALYZE, OPT_STOP_MANUAL];");
    expect(ask).toContain("protected: true");
    expect(index).toContain("!gateAutofixTried.has(13) && securityStandoffOf(state, outcome.stderr).length === 0 &&");
    const gate = index.slice(index.indexOf("async function handleSecurityGateFail("));
    expect(gate.indexOf("askSecurityStandoff(state, stuck)")).toBeLessThan(gate.indexOf("tryNextRepairApproach(13"));
  });

  it("birinci göz okuyamazsa kodu yazanın ailesinden göz tek başına okumaz: yerel modelde altı denemeden sonra görünür durulur, bulut model beklenir", async () => {
    const down = (first: string) => {
      const r = rig({ "src/a.ts": "kod" }, (c, n) => (c.model === first && n <= 8 ? { ok: false, text: "", error: "kapalı" } : findings()));
      Object.assign(r.d, { models: [first, CYBER], strict: true, writers: [SWIFT] });
      return r;
    };
    const cloud = down("claude-opus-5");
    await runSecurityReview(cloud.d, newSecurityMemory());
    expect(cloud.calls.slice(0, 9).every((c) => c.model === "claude-opus-5")).toBe(true);
    const local = down("llama:aday-minicpm");
    const mem = newSecurityMemory();
    await expect(runSecurityReview(local.d, mem)).rejects.toBeInstanceOf(SecurityReviewUnavailable);
    expect(local.calls).toHaveLength(6);
    expect(mem.reviewedAt).toBeUndefined(); // okunmamış kod incelenmiş sayılmaz
  });

  it("hüküm verecek göz açılamazsa bulan göz kendi bulgusunu sınamaz; bulgu kalır", async () => {
    const r = strict({});
    const ask = r.d.ask;
    r.d.ask = (c) => (c.model === CYBER && !isFinder(c) ? (r.calls.push(c), Promise.resolve({ ok: false, text: "", error: "kapalı" })) : ask(c));
    expect((await runSecurityReview(r.d, newSecurityMemory())).findings).toHaveLength(1);
    expect(new Set(judges(r))).toEqual(new Set([CYBER]));
  });
});

describe("ikinci gözün modeli", () => {
  const cfg = (m?: string) => ({ selected_models: { main: "claude-opus-5", ...(m ? { security_second_model: m } : {}) } }) as unknown as MyGortConfig;
  it("ayar varsa o model, yoksa Faz 9'un denetçisi (eski davranış)", () => {
    expect(secondEyeCandidate(cfg("claude-fable-5"), "claude-sonnet-5")).toBe("claude-fable-5");
    expect(secondEyeCandidate(cfg(), "claude-sonnet-5")).toBe("claude-sonnet-5");
  });
});

describe("saf parçalar", () => {
  it("demetler bütün satırları taşır ve sınırı aşmaz", () => {
    const text = Array.from({ length: 300 }, (_, i) => `s${i}`).join("\n");
    const b = batchPieces([{ path: "a", text }, { path: "b", text: "x" }], 800);
    expect(b.flat().filter((p) => p.path === "a").flatMap((p) => p.lines).join("\n")).toBe(text);
    expect(b.flat().some((p) => p.path === "b")).toBe(true);
    const [l, r] = splitBatch([{ path: "a", start: 5, lines: Array(41).fill("z") }])!;
    expect([l[0].start, l[0].lines.length, r[0].start, r[0].lines.length]).toEqual([5, 21, 26, 20]);
    expect(splitBatch([{ path: "a", start: 1, lines: ["z"] }])).toBeNull();
  });
  it("büyük dosyada bulgunun satırının çevresi gösterilir", () => {
    const text = Array.from({ length: 2000 }, (_, i) => `satir${i + 1}`).join("\n");
    const f = { risk: "x", decision: "fix", fix_phase: "code", severity: "high", axis: "security", detail: "src/a.ts:1500 kötü" } as const;
    const code = codeForFinding(f, [{ path: "src/a.ts", text }], 3000);
    expect(code).toContain("1500| satir1500");
    expect(code).toContain("of 2000 are shown");
  });
  it("bekleme ve model sırası; blok var olan sayımla sayılır", () => {
    expect([1, 2, 10].map(retryWaitMs)).toEqual([15_000, 30_000, 300_000]);
    expect([0, 2, 3, 5, 6].map((n) => modelForAttempt("a", "b", n))).toEqual(["a", "a", "b", "b", "a"]);
    const f = { risk: "x", decision: "fix", fix_phase: "code", severity: "high", axis: "security" } as const;
    expect(countBlockingSecurityFindings(securityReviewBlock([f, f]))).toBe(2);
    expect(securityReviewBlock([])).toBeNull();
  });
});
