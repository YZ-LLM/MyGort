// Ümit 2026-12-20: Ayarlar → Modeller → "LLM önerisi". İki adım:
//   1. Tarama (hiçbir şey indirmez): bilgisayarın kaynakları ve bellek hızı, bağımsız sitelerden açık model sıralaması, bu
//      bilgisayara sığan adaylar. Her faz ayrı kartta: fazın adı, ne yaptığı, önerilen modeller, tahmini saniyede token ve bir
//      işte tahmini süre. Hiçbirini istemeyen kullanıcı "Bu faz için kapalı kaynak kullan" ile güncel Claude listesinden seçer.
//   2. Kullanıcının seçtiği modeller iner, ölçülür ve ayarlara yazılır.
// Kural (Ümit): üreten fazın modeli onu denetleyen fazın modeli olamaz (iki yerel modelde aynı aile de olamaz). Çakışan seçenek
// gri görünür ve nedeni yazar; asıl denetim kayıttan önce arka uçtadır (llm-advisor/select.ts `pairViolations`).

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type {
  LlmAdviceProgress,
  LlmAdviceResult,
  LlmAdviceScan,
  ModelInfo,
  OrchestratorEvent,
  PhaseModels,
} from "../types/events";
import { bestForAll, card, conflicts, effectivePicks, familyMap, GB, gb, PhaseCard, shortName } from "./LlmAdvicePhaseCard";

type Running = { status: "running"; progress: LlmAdviceProgress | null; startedAt: number; stepAt: number; steps: string[]; scan?: LlmAdviceScan; picks?: PhaseModels };

export type LlmAdviceState =
  | { status: "idle" }
  | Running
  | { status: "picking"; scan: LlmAdviceScan; picks: PhaseModels; error?: string; startStep?: number }
  | { status: "done"; result: LlmAdviceResult; scan?: LlmAdviceScan }
  | { status: "failed"; error: string };

const box: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
  padding: 12,
  border: "1px solid var(--border)",
  borderRadius: 6,
};

function PickingView({
  state,
  closedModels,
  onPick,
  onApply,
  saved,
}: {
  state: Extract<LlmAdviceState, { status: "picking" }>;
  saved: PhaseModels;
  closedModels: ModelInfo[];
  onPick: (phase: keyof PhaseModels, id: string | undefined) => void;
  onApply: () => void;
}) {
  const { scan } = state;
  // Kural denetimi kaydın son hâline bakar: seçilmeyen fazda kayıtlı eski ayar kalır.
  const picks = effectivePicks(saved, state.picks);
  const fam = useMemo(() => familyMap(scan), [scan]);
  // Ümit 2026-12-20: "her fazı sıra sıra göstermeli. birini seçince diğerine geçmeli." Son adım seçimin özetidir.
  const [step, setStep] = useState(state.startStep ?? 0);
  const pickAndNext = (phase: keyof PhaseModels, id: string | undefined) => {
    onPick(phase, id);
    if (id) setStep((s) => s + 1);
  };
  const violations = scan.phases.flatMap((p) =>
    p.checks.filter((k) => picks[p.phase] && picks[k] && conflicts(picks[p.phase]!, picks[k]!, fam)).map((k) => `Faz ${p.phase} ↔ Faz ${k}`),
  );
  const toDownload = new Map<string, number>();
  for (const p of scan.phases) {
    const o = p.options.find((x) => x.id === state.picks[p.phase]);
    if (o && !o.installed) toDownload.set(o.id, o.fileBytes);
  }
  const total = [...toDownload.values()].reduce((a, b) => a + b, 0);
  const picked = Object.values(state.picks).filter(Boolean).length;
  const factorPct = Math.round(scan.speedFactor * 100);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 13 }}>
      <span style={{ color: "var(--fg-dim)" }}>
        {scan.machine}
        {scan.bandwidth ? ` · bellek hızı ${Math.round(scan.bandwidth / 1e9)} GB/sn` : ""} · hız tahmini formülün %{factorPct}'i (
        {scan.speedFactorMeasured ? "bu bilgisayarda ölçülen oran" : "başlangıç değeri; ilk model inince ölçülen oran kullanılır"}). Süre yalnız
        yazma süresidir; girdiyi okuma süresi dahil değil.
      </span>
      {scan.warnings.map((w) => (
        <span key={w} style={{ color: "var(--warn, #d9a400)" }}>
          ⚠️ {w}
        </span>
      ))}
      <button
        type="button"
        className="primary"
        style={{ alignSelf: "flex-start" }}
        onClick={() => {
          const best = bestForAll(scan.phases, {}, fam, closedModels);
          for (const p of scan.phases) onPick(p.phase, best[p.phase]);
          setStep(scan.phases.length);
        }}
      >
        Her faz için en iyisini seç
      </button>
      {step < scan.phases.length ? (
        <>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <span style={{ color: "var(--fg-dim)", flex: 1 }}>
              {step + 1} / {scan.phases.length} · seçince sonraki faza geçer
            </span>
            <button type="button" disabled={step === 0} onClick={() => setStep(step - 1)}>
              ← Önceki faz
            </button>
            <button type="button" onClick={() => setStep(step + 1)}>
              {state.picks[scan.phases[step]!.phase] ? "Sonraki faz →" : "Atla (eski ayar kalsın) →"}
            </button>
          </div>
          <PhaseCard key={scan.phases[step]!.phase} phase={scan.phases[step]!} picks={picks} fam={fam} closedModels={closedModels} onPick={pickAndNext} />
        </>
      ) : (
        <div style={card}>
          <span style={{ fontSize: 14, fontWeight: 600, color: "var(--fg-bright)" }}>Seçimin</span>
          {scan.phases.map((p, i) => (
            <span key={p.phase} style={{ cursor: "pointer" }} onClick={() => setStep(i)} title="Değiştirmek için tıkla">
              Faz {p.phase} · {p.name}: <span style={{ fontFamily: "var(--font-mono)" }}>{state.picks[p.phase] ? shortName(state.picks[p.phase]!) : picks[p.phase] ? `${shortName(picks[p.phase]!)} (eski ayar kalır)` : "seçilmedi"}</span>
            </span>
          ))}
          <button type="button" style={{ alignSelf: "flex-start" }} onClick={() => setStep(scan.phases.length - 1)}>
            ← Son faza dön
          </button>
        </div>
      )}
      {violations.length > 0 && <span style={{ color: "var(--error, #e5484d)" }}>❌ Kuralı çiğneyen seçim: {violations.join(", ")}</span>}
      {state.error && <span style={{ color: "var(--error, #e5484d)" }}>❌ {state.error}</span>}
      <div style={{ display: step < scan.phases.length ? "none" : "flex", gap: 8, alignItems: "center" }}>
        <button type="button" className="primary" disabled={violations.length > 0 || picked === 0} onClick={onApply}>
          {toDownload.size > 0 ? `Seçilenleri indir (${toDownload.size} model, ${gb(total)}) ve kaydet` : "Seçilenleri kaydet"}
        </button>
        <span style={{ color: "var(--fg-dim)" }}>Seçilmeyen fazın eski ayarı kalır.</span>
      </div>
    </div>
  );
}

/**
 * SAF: atanamayan fazlar için yeniden seçim: aynı tarama, çalışmayan modeller seçeneklerden çıkar, seçim boş başlar ve
 * ilk atanamayan fazdan açılır (Ümit 2026-12-20: "sorunları çöz").
 */
export function repickState(scan: LlmAdviceScan, result: LlmAdviceResult): Extract<LlmAdviceState, { status: "picking" }> {
  const failed = new Set((result.unassigned ?? []).map((u) => u.model));
  const phases = new Set((result.unassigned ?? []).flatMap((u) => u.phases));
  const next = { ...scan, phases: scan.phases.map((p) => ({ ...p, options: p.options.filter((o) => !failed.has(o.id)) })) };
  const first = next.phases.findIndex((p) => phases.has(p.phase));
  return { status: "picking", scan: next, picks: {}, startStep: first < 0 ? 0 : first };
}

function ResultView({ result, onRepick }: { result: LlmAdviceResult; onRepick?: () => void }) {
  const unassigned = result.unassigned ?? [];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13 }}>
      <span style={{ color: "var(--fg-dim)" }}>{result.machine} · seçimin kaydedildi</span>
      {result.models.map((m) => (
        <div key={m.id} style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <span style={{ fontFamily: "var(--font-mono)", color: "var(--fg-bright)" }}>
            {m.id}
            {m.tokensPerSecond !== null ? ` · ölçülen ${Math.round(m.tokensPerSecond)} token/sn` : " · hız ölçülemedi"}
            {m.estimatedTokensPerSecond !== null ? ` (tahmin ${Math.round(m.estimatedTokensPerSecond)})` : ""}
            {m.residentBytes !== null ? ` · ${(m.residentBytes / GB).toFixed(1)} GB bellekte` : ""}
          </span>
          <span>{m.phases.join(", ") || "hiçbir faza atanmadı"}</span>
        </div>
      ))}
      {result.speedFactor !== null && (
        <span style={{ color: "var(--fg-dim)" }}>Bu bilgisayarın hız oranı ölçüldü: %{Math.round(result.speedFactor * 100)}. Sonraki tahminler bununla yapılır.</span>
      )}
      {result.warnings.map((w) => (
        <span key={w} style={{ color: "var(--warn, #d9a400)" }}>
          ⚠️ {w}
        </span>
      ))}
      {unassigned.length > 0 && onRepick && (
        <button type="button" className="primary" style={{ alignSelf: "flex-start" }} onClick={onRepick}>
          {`Bu fazlar için başka model seç (${[...new Set(unassigned.flatMap((u) => u.phases))].map((k) => `Faz ${k}`).join(", ")})`}
        </button>
      )}
    </div>
  );
}

const clock = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 60 ? `${s} sn` : `${Math.floor(s / 60)} dk ${s % 60} sn`;
};

/** Çalışırken: tamamlanan adımlar, şu anki adım, adımın ve toplamın geçen süresi (her saniye yenilenir; uzun adımda da donmuş görünmez). */
function RunningView({ state }: { state: Running }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const p = state.progress;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 13 }}>
      {state.steps.map((m, i) => (
        <span key={i} style={{ color: "var(--fg-dim)" }}>
          ✓ {m}
        </span>
      ))}
      <span style={{ color: "var(--fg-bright)" }}>
        ⏳ {p ? p.message : "İstek gönderildi, başlıyor…"}
        {p?.percent !== undefined ? ` (%${p.percent})` : ""} · {clock(now - state.stepAt)}
      </span>
      <span style={{ color: "var(--fg-dim)" }}>Toplam: {clock(now - state.startedAt)}</span>
    </div>
  );
}

export function LlmAdvisorPanel({
  state,
  onRun,
  onPick,
  onApply,
  onRepick,
  closedModels,
  saved,
}: {
  state: LlmAdviceState;
  saved: PhaseModels;
  onRun: () => void;
  onPick: (phase: keyof PhaseModels, id: string | undefined) => void;
  onApply: () => void;
  onRepick?: () => void;
  closedModels: ModelInfo[];
}) {
  const running = state.status === "running";
  return (
    <div style={box}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span style={{ fontSize: 14, fontWeight: 600, color: "var(--fg-bright)", flex: 1 }}>LLM önerisi</span>
        <button type="button" className="primary" disabled={running} onClick={onRun}>
          {running ? "Çalışıyor…" : state.status === "picking" ? "Yeniden tara" : "LLM önerisi"}
        </button>
      </div>
      <span style={{ fontSize: 13, color: "var(--fg-dim)" }}>
        Bilgisayarı tarar, açık modellerin güncel sıralamasını bağımsız sitelerden çeker ve bu bilgisayara sığanları her faz için önerir.
        Tarama hiçbir şey indirmez; yalnız senin seçtiğin modeller iner. Üreten fazın modeli onu denetleyen fazda kullanılamaz.
      </span>
      {state.status === "running" && <RunningView state={state} />}
      {state.status === "failed" && <span style={{ fontSize: 13, color: "var(--error, #e5484d)" }}>❌ {state.error}</span>}
      {state.status === "picking" && <PickingView state={state} saved={saved} closedModels={closedModels} onPick={onPick} onApply={onApply} />}
      {state.status === "done" && <ResultView result={state.result} onRepick={state.scan && onRepick ? onRepick : undefined} />}
    </div>
  );
}

/** Panelin durumu: olayları işler (işlediyse true), tarama ve uygulama çağrılarını sarar. */
export function useLlmAdvice(
  sendRun: () => Promise<void>,
  sendApply: (picks: PhaseModels) => Promise<void>,
  ready: boolean,
): {
  state: LlmAdviceState;
  handle: (ev: OrchestratorEvent) => boolean;
  run: () => void;
  pick: (phase: keyof PhaseModels, id: string | undefined) => void;
  apply: () => void;
  repick: () => void;
} {
  const [state, setState] = useState<LlmAdviceState>({ status: "idle" });
  const stateRef = useRef(state);
  stateRef.current = state;
  const handle = useCallback((ev: OrchestratorEvent): boolean => {
    if (ev.kind === "llm_advice_progress") {
      const p = ev.data;
      setState((cur) => {
        const now = Date.now();
        if (cur.status !== "running") return { status: "running", progress: p, startedAt: now, stepAt: now, steps: [] };
        // Aynı adımın yüzde güncellemesi adımı yenilemez; yeni adım öncekini "tamamlandı" listesine taşır.
        // Aynı modelin indirme satırları (katman katman "pulling …", yüzde) tek satırda güncellenir; adım listesi tekrarla dolmasın.
        const modelOf = (q: LlmAdviceProgress) => (q.stage === "download" ? q.message.split(": ")[0] : null);
        const sameStep =
          cur.progress !== null &&
          cur.progress.stage === p.stage &&
          ((cur.progress.percent !== undefined && p.percent !== undefined) || (modelOf(p) !== null && modelOf(cur.progress) === modelOf(p)));
        if (sameStep) return { ...cur, progress: p };
        const steps = cur.progress ? [...cur.steps, cur.progress.message] : cur.steps;
        return { ...cur, progress: p, stepAt: now, steps };
      });
    } else if (ev.kind === "llm_advice_scan") {
      setState(ev.data.ok ? { status: "picking", scan: ev.data.scan, picks: {} } : { status: "failed", error: ev.data.error });
    } else if (ev.kind === "llm_advice_result") {
      const data = ev.data;
      setState((cur) => {
        if (data.ok) return { status: "done", result: data.result, ...(cur.status === "running" && cur.scan ? { scan: cur.scan } : {}) };
        // Uygulama düştüyse seçim ekranı aynı seçimle ve hatayla geri gelir (seçimi baştan yapmak gerekmesin).
        if (cur.status === "running" && cur.scan && cur.picks) return { status: "picking", scan: cur.scan, picks: cur.picks, error: data.error };
        if (cur.status === "picking") return { ...cur, error: data.error };
        return { status: "failed", error: data.error };
      });
    } else return false;
    return true;
  }, []);
  const run = useCallback(() => {
    if (!ready) {
      setState({ status: "failed", error: "Arka uç (orkestratör) çalışmıyor; istek gönderilemedi. Pencereyi kapatıp yeniden aç." });
      return;
    }
    const now = Date.now();
    setState({ status: "running", progress: null, startedAt: now, stepAt: now, steps: [] });
    sendRun().catch((e: unknown) => setState({ status: "failed", error: `İstek gönderilemedi: ${String(e)}` }));
  }, [sendRun, ready]);
  const pick = useCallback((phase: keyof PhaseModels, id: string | undefined) => {
    setState((cur) => {
      if (cur.status !== "picking") return cur;
      const picks = { ...cur.picks };
      if (id) picks[phase] = id;
      else delete picks[phase];
      return { ...cur, picks, error: undefined };
    });
  }, []);
  const apply = useCallback(() => {
    const cur = stateRef.current;
    if (cur.status !== "picking") return;
    const now = Date.now();
    // İlerleme olayları gelmeden önce de tarama ve seçim tutulur (uygulama düşerse seçim ekranına dönülür).
    setState({ status: "running", progress: null, startedAt: now, stepAt: now, steps: [], scan: cur.scan, picks: cur.picks });
    sendApply(cur.picks).catch((e: unknown) => setState({ status: "picking", scan: cur.scan, picks: cur.picks, error: `İstek gönderilemedi: ${String(e)}` }));
  }, [sendApply]);
  const repick = useCallback(() => {
    setState((cur) => (cur.status === "done" && cur.scan ? repickState(cur.scan, cur.result) : cur));
  }, []);
  return { state, handle, run, pick, apply, repick };
}
