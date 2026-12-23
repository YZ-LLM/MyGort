// Prompt 189 (deneme 162): girişteki kör nokta merceği kararı 44 saniye bekletti; sonucu yalnız bir sohbet iletisiydi ve hiçbir
// şeyi değiştirmedi. Mercek artık arka planda başlar, karar hemen yürür; ileti bugünkü metniyle sonradan düşer. Bu arada proje
// değiştiyse ya da iş iptal edildiyse ileti sohbete değil denetim kaydına yazılır.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { decisionLensOutput, decisionLensTiming, formatLensFindings, type LensResult } from "../src/pre-commit-lens.js";
import { codeText } from "./helpers/source-text.js";

const mk = (p: Partial<LensResult>): LensResult => ({ ran: true, clean: false, blindspots: [], ...p });
const FINDINGS = mk({
  blindspots: [{ severity: "high", note: "iptal edilen işin verisi kaybolur", recommendation: "önce yedek al" }],
});
const TIMEOUT = mk({ error: "mercek zaman aşımı (60s) — karar bloklanmadan sürdü" });
const HERE = { sameProject: true, cancelledSince: false };

describe("karar merceğinin sonucu nereye yazılır (prompt 189, SAF)", () => {
  it("aynı proje, iptal yok → bugünkü ileti aynen sohbete (yalnız sırası değişir)", () => {
    expect(decisionLensOutput(FINDINGS, HERE)).toEqual({ chat: formatLensFindings(FINDINGS) });
    expect(decisionLensOutput(TIMEOUT, HERE)).toEqual({ chat: formatLensFindings(TIMEOUT) });
    expect(formatLensFindings(TIMEOUT)).toContain("Bağımsız mercek çalışmadı (mercek zaman aşımı (60s)");
  });

  it("temiz sonuç bugünkü gibi hiçbir yere yazılmaz", () => {
    const clean = mk({ clean: true });
    expect(decisionLensOutput(clean, HERE)).toBeNull();
    expect(decisionLensOutput(clean, { sameProject: false, cancelledSince: true })).toBeNull();
  });

  it("proje değiştiyse ya da iş iptal edildiyse ileti sohbete değil kayda", () => {
    const msg = formatLensFindings(FINDINGS)!;
    expect(decisionLensOutput(FINDINGS, { sameProject: false, cancelledSince: false })).toEqual({
      audit: `sohbete yazılmadı (proje değişti): ${msg}`,
    });
    expect(decisionLensOutput(FINDINGS, { sameProject: true, cancelledSince: true })).toEqual({
      audit: `sohbete yazılmadı (iş iptal edildi): ${msg}`,
    });
    expect(decisionLensOutput(TIMEOUT, { sameProject: true, cancelledSince: true })).toEqual({
      audit: `sohbete yazılmadı (iş iptal edildi): ${formatLensFindings(TIMEOUT)}`,
    });
  });
});

describe("kablolama: karar merceği beklemeden başlar (prompt 189)", () => {
  const src = codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8"));

  it("karar yürütmesi merceği beklemez; tetik koşulu aynen", () => {
    expect(src).toContain(
      'if ( blindspotLensDecision({ lensFlag: runtime.config.claude_code_flags.blindspot_lens ?? "consequential", ' +
        'isConsequential: decisionIsConsequential(decision), isReversible: false, }) === "run" ) { startDecisionLens(decision); }',
    );
    expect(src).toContain("function startDecisionLens(decision: AgentDecision): void {");
    expect(src).not.toContain("await startDecisionLens(");
    expect(src).not.toContain("await Promise.race<LensResult>(");
    expect(src).toContain("void runDecisionLens(decision, runtime.config, root, runtime.state.current_phase, chosen);");
  });

  it("60 saniye sert sınırı ve hata notu aynen; hedef seçimi proje ve iptal sayacıyla", () => {
    expect(src).toContain("const LENS_HARD_TIMEOUT_MS = 60_000;");
    expect(src).toContain('error: "mercek zaman aşımı (60s) — karar bloklanmadan sürdü",');
    expect(src).toContain(
      "const out = decisionLensOutput(lens, { sameProject: runtime.state?.project_root === root, " +
        "cancelledSince: _workCancelCount !== cancelsAtStart, });",
    );
    expect(src).toContain('if ("chat" in out) { emitChatMessage("system", out.chat); return; }');
    expect(src).toContain('event: "blindspot-lens-decision",');
    expect(src).toContain("async function cancelCurrentWork(): Promise<void> { dropDeferredDecisionLens(\"iş iptal edildi\"); _workCancelCount++; cancelLlmOutageWait();");
  });
});

describe("yerel mercek Faz 2'nin başını bekler (Ümit 2026-12-24)", () => {
  const MINI = "llama:aday-minicpm";
  const SWIFT = "llama:swift-qwen4-35b-a3b";
  const base = {
    lensModelId: MINI,
    activeLocalModelId: SWIFT,
    phase2ModelId: MINI,
    action: "develop_new_or_iter" as const,
    otherFlowRunning: false,
  };

  it("mercek modeli kapalıysa ve Faz 2'nin modeliyse bekler", () => {
    expect(decisionLensTiming(base)).toBe("phase-2");
  });

  it("model zaten açıksa, buluttaysa, Faz 2'nin modeli değilse, karar Faz 2'ye gitmiyorsa ya da başka akış sürüyorsa hemen koşar", () => {
    expect(decisionLensTiming({ ...base, activeLocalModelId: MINI })).toBe("now");
    expect(decisionLensTiming({ ...base, lensModelId: "claude-opus-5-5", phase2ModelId: "claude-opus-5-5" })).toBe("now");
    expect(decisionLensTiming({ ...base, phase2ModelId: SWIFT })).toBe("now");
    expect(decisionLensTiming({ ...base, action: "debug_triage" })).toBe("now");
    expect(decisionLensTiming({ ...base, otherFlowRunning: true })).toBe("now");
  });

  it("Faz 2 denetiminden önce, model açıldıktan sonra koşar; koşmazsa nedeni her çıkışta kayda düşer", () => {
    const src = codeText(readFileSync(new URL("../src/index.ts", import.meta.url), "utf-8"));
    expect(src).toContain("await runDeferredDecisionLens(runtime.config, runtime.state.project_root); return await fn();");
    expect(src.indexOf("await localModels.prepareRuntimeFor(d.modelId)")).toBeLessThan(src.indexOf("await runDecisionLens(d.decision"));
    for (const reason of [
      '"iş iptal edildi"',
      '"proje değişti"',
      '"iş Faz 2\'ye varmadan durdu"',
      '"yerine yeni karar geldi"',
      "`Faz 2 koşmadan Faz ${n} başladı`",
    ])
      expect(src).toContain(`dropDeferredDecisionLens(${reason})`);
    expect(src).toContain("noteDecisionLens(d.root, 1 as PhaseId, `koşmadı: ${reason}`)");
  });
});
