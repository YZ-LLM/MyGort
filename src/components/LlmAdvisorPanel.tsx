// Ümit 2026-12-20: Ayarlar → Modeller → "LLM önerisi". İki adım:
//   1. Tarama (hiçbir şey indirmez): bilgisayarın kaynakları ve bellek hızı, bağımsız sitelerden açık model sıralaması, bu
//      bilgisayara sığan adaylar. Her faz ayrı kartta: fazın adı, ne yaptığı, önerilen modeller, tahmini saniyede token ve bir
//      işte tahmini süre. Hiçbirini istemeyen kullanıcı "Bu faz için kapalı kaynak kullan" ile güncel Claude listesinden seçer.
//   2. Kullanıcının seçtiği modeller iner, ölçülür ve ayarlara yazılır.
// Kural (Ümit): üreten fazın modeli onu denetleyen fazın modeli olamaz (iki yerel modelde aynı aile de olamaz). Çakışan seçenek
// gri görünür ve nedeni yazar; asıl denetim kayıttan önce arka uçtadır (llm-advisor/select.ts `pairViolations`).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  LlmAdviceProgress,
  LlmAdviceResult,
  LlmAdviceScan,
  ModelInfo,
  OrchestratorEvent,
  AdvicePicks,
  AdviceStepKey,
} from "../types/events";
import { bestForAll, conflicts, effectivePicks, familyMap, GB, gb, isRoleStep, PhaseCard, shortName, stepShort, stepTitle } from "./LlmAdvicePhaseCard";
import { Chip, Hint, Notice, ScoreBar, Section, Stat } from "./SettingsUi";

type Running = { status: "running"; progress: LlmAdviceProgress | null; startedAt: number; stepAt: number; steps: string[]; scan?: LlmAdviceScan; picks?: AdvicePicks };

export type LlmAdviceState =
  | { status: "idle" }
  | Running
  | { status: "picking"; scan: LlmAdviceScan; picks: AdvicePicks; error?: string; startStep?: number }
  | { status: "done"; result: LlmAdviceResult; scan?: LlmAdviceScan }
  | { status: "failed"; error: string };

/** Tarama özeti: bilgisayar, bellek hızı, hız oranı kutucukları; ek ayrıntılar katlanır (sorun değil, sarı yazılmaz). */
function MachineSummary({ scan }: { scan: LlmAdviceScan }) {
  const [host, ...rest] = scan.machine.split(": ");
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div className="mg-grid">
        <Stat label="Bilgisayar" value={host} />
        {rest.length > 0 && <Stat label="Donanım" value={rest.join(": ")} />}
        {scan.bandwidth ? <Stat label="Bellek hızı" value={`${Math.round(scan.bandwidth / 1e9)} GB/sn`} /> : null}
        <Stat
          label="Hız tahmini"
          value={
            <span style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              formülün %{Math.round(scan.speedFactor * 100)}'i
              <Chip tone={scan.speedFactorMeasured ? "success" : "neutral"}>{scan.speedFactorMeasured ? "ölçüldü" : "başlangıç değeri"}</Chip>
            </span>
          }
        />
      </div>
      <Hint>Süreler yalnız yazma süresidir; girdiyi okuma süresi dahil değil.</Hint>
      {scan.warnings.map((w) => (
        <Notice key={w} tone="warn" icon="⚠️">
          {w}
        </Notice>
      ))}
      <Notes notes={scan.notes} />
    </div>
  );
}

/** Sorun olmayan bilgiler: katlanır, sönük. */
function Notes({ notes }: { notes?: string[] }) {
  if (!notes || notes.length === 0) return null;
  return (
    <details>
      <summary className="mg-hint" style={{ cursor: "pointer" }}>
        Ayrıntılar ({notes.length})
      </summary>
      <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 8 }}>
        {notes.map((n) => (
          <Hint key={n}>{n}</Hint>
        ))}
      </div>
    </details>
  );
}

/** Faz adımları: her faz bir rozet; seçilmiş olan yeşil, şu anki mavi. Tıklayınca o faza gider. */
function PhaseSteps({ scan, picks, step, onStep }: { scan: LlmAdviceScan; picks: AdvicePicks; step: number; onStep: (i: number) => void }) {
  return (
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
      {scan.phases.map((p, i) => (
        <span key={p.phase} style={{ display: "contents" }}>
          {isRoleStep(p.phase) && !isRoleStep(scan.phases[i - 1]?.phase ?? "0") && <span className="mg-hint" style={{ alignSelf: "center", marginLeft: 8 }}>Roller:</span>}
          <button type="button" onClick={() => onStep(i)} title={stepTitle(p)} style={{ padding: 0, border: "none", background: "transparent" }}>
            <Chip tone={i === step ? "accent" : picks[p.phase] ? "success" : "neutral"}>
              {picks[p.phase] ? "✓ " : ""}
              {stepShort(p)}
            </Chip>
          </button>
        </span>
      ))}
      <button type="button" onClick={() => onStep(scan.phases.length)} style={{ padding: 0, border: "none", background: "transparent" }}>
        <Chip tone={step >= scan.phases.length ? "accent" : "neutral"}>Özet</Chip>
      </button>
    </div>
  );
}

function PickingView({
  state,
  closedModels,
  onPick,
  onApply,
  saved,
}: {
  state: Extract<LlmAdviceState, { status: "picking" }>;
  saved: AdvicePicks;
  closedModels: ModelInfo[];
  onPick: (phase: AdviceStepKey, id: string | undefined) => void;
  onApply: () => void;
}) {
  const { scan } = state;
  // Kural denetimi kaydın son hâline bakar: seçilmeyen fazda kayıtlı eski ayar kalır.
  const picks = effectivePicks(saved, state.picks);
  const fam = useMemo(() => familyMap(scan), [scan]);
  // Ümit 2026-12-20: "her fazı sıra sıra göstermeli. birini seçince diğerine geçmeli." Son adım seçimin özetidir.
  const [step, setStep] = useState(state.startStep ?? 0);
  const pickAndNext = (phase: AdviceStepKey, id: string | undefined) => {
    onPick(phase, id);
    if (id) setStep((s) => s + 1);
  };
  const violations = scan.phases.flatMap((p) =>
    p.checks.filter((k) => picks[p.phase] && picks[k] && conflicts(picks[p.phase]!, picks[k]!, fam)).map((k) => `Faz ${p.phase} ↔ Faz ${k}`),
  );
  const toDownload = new Map<string, number>();
  for (const p of scan.phases) {
    const o = p.options.find((x) => x.id === state.picks[p.phase]);
    // Splash modeli de kaydederken iner ve açılarak denenir (boyutu Splash listesinden; zaten inmişse yeniden inmez).
    if (o && !o.installed) toDownload.set(o.id, o.fileBytes);
  }
  const total = [...toDownload.values()].reduce((a, b) => a + b, 0);
  const picked = Object.values(state.picks).filter(Boolean).length;
  const summary = step >= scan.phases.length;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <MachineSummary scan={scan} />
      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <button
          type="button"
          className="primary"
          onClick={() => {
            const best = bestForAll(scan.phases, {}, fam, closedModels);
            for (const p of scan.phases) onPick(p.phase, best[p.phase]);
            setStep(scan.phases.length);
          }}
        >
          ✨ Her adım için en iyisini seç
        </button>
        <Hint>ya da fazları ve rolleri tek tek seç: seçince sonraki adıma geçer.</Hint>
      </div>
      <PhaseSteps scan={scan} picks={state.picks} step={step} onStep={setStep} />
      {!summary ? (
        <>
          <PhaseCard key={scan.phases[step]!.phase} phase={scan.phases[step]!} picks={picks} fam={fam} closedModels={closedModels} onPick={pickAndNext} />
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <button type="button" disabled={step === 0} onClick={() => setStep(step - 1)}>
              ← Önceki adım
            </button>
            <span className="mg-hint" style={{ flex: 1, textAlign: "center" }}>
              {step + 1} / {scan.phases.length}
            </span>
            <button type="button" onClick={() => setStep(step + 1)}>
              {state.picks[scan.phases[step]!.phase] ? "Sonraki adım →" : "Atla (eski ayar kalsın) →"}
            </button>
          </div>
        </>
      ) : (
        <div className="mg-section" style={{ gap: 10 }}>
          <h3 className="mg-section-title">📋 Seçimin</h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(340px, 1fr))", gap: 8 }}>
            {scan.phases.map((p, i) => {
              const now = state.picks[p.phase];
              const old = !now ? picks[p.phase] : undefined;
              return (
                <button key={p.phase} type="button" className="mg-option" onClick={() => setStep(i)} title="Değiştirmek için tıkla" style={{ flexDirection: "column", gap: 4, textAlign: "left" }}>
                  <span style={{ color: "var(--fg-bright)", fontSize: 14 }}>{stepTitle(p)}</span>
                  <span className="mg-mono" style={{ fontSize: 13, color: now ? "var(--fg)" : "var(--fg-dim)" }}>
                    {now ? shortName(now) : old ? shortName(old) : "seçilmedi"}
                  </span>
                  {old && <Chip>eski ayar kalır</Chip>}
                </button>
              );
            })}
          </div>
        </div>
      )}
      {violations.length > 0 && <Notice tone="error" icon="❌">Kuralı çiğneyen seçim: {violations.join(", ")}</Notice>}
      {state.error && <Notice tone="error" icon="❌">{state.error}</Notice>}
      {summary && (
        <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <button type="button" className="primary" disabled={violations.length > 0 || picked === 0} onClick={onApply}>
            {toDownload.size > 0 ? `⬇️ Seçilenleri indir (${toDownload.size} model, ${gb(total)}) ve kaydet` : "💾 Seçilenleri kaydet"}
          </button>
          <Hint>Seçilmeyen fazın eski ayarı kalır.</Hint>
        </div>
      )}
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

/** Kaydedilen bir modelin kartı. Splash modeli ilk kullanıldığı fazda iner; hızı orada ölçülür (sorun değil). */
function ModelResultCard({ m }: { m: LlmAdviceResult["models"][number] }) {
  const splash = m.runner === "splash";
  return (
    <div className="mg-option" style={{ cursor: "default", flexDirection: "column", gap: 8 }}>
      <span className="mg-mono" style={{ color: "var(--fg-bright)", fontSize: 14 }}>
        {shortName(m.id)}
      </span>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {splash ? (
          <>
            <Chip tone="info">Splash</Chip>
            {m.phases.length > 0 && <Chip tone="success">açıldı{m.downloadBytes ? ` · ${gb(m.downloadBytes)}` : ""}</Chip>}
          </>
        ) : (
          <>
            {m.tokensPerSecond !== null && (
              <Chip tone="success">
                {Math.round(m.tokensPerSecond)} token/sn{m.estimatedTokensPerSecond !== null ? ` (tahmin ${Math.round(m.estimatedTokensPerSecond)})` : ""}
              </Chip>
            )}
            {m.residentBytes !== null && <Chip>{(m.residentBytes / GB).toFixed(1)} GB bellekte</Chip>}
          </>
        )}
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {m.phases.length > 0 ? m.phases.map((ph) => <Chip key={ph} tone="accent">{ph}</Chip>) : <Hint>hiçbir faza atanmadı</Hint>}
      </div>
    </div>
  );
}

function ResultView({ result, scan, onRepick }: { result: LlmAdviceResult; scan?: LlmAdviceScan; onRepick?: () => void }) {
  const unassigned = result.unassigned ?? [];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <Notice tone="success" icon="✅">
        Seçimin kaydedildi · {result.machine}
      </Notice>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(360px, 1fr))", gap: 10 }}>
        {result.models.map((m) => (
          <ModelResultCard key={m.id} m={m} />
        ))}
      </div>
      {result.speedFactor !== null && <Hint>Bu bilgisayarın hız oranı ölçüldü: %{Math.round(result.speedFactor * 100)}. Sonraki tahminler bununla yapılır.</Hint>}
      {result.warnings.map((w) => (
        <Notice key={w} tone="warn" icon="⚠️">
          {w}
        </Notice>
      ))}
      {unassigned.length > 0 && onRepick && (
        <button type="button" className="primary" style={{ alignSelf: "flex-start" }} onClick={onRepick}>
          {`Bu adımlar için başka model seç (${[...new Set(unassigned.flatMap((u) => u.phases))].map((k) => stepShort(scan?.phases.find((p) => p.phase === k) ?? { phase: k, name: k })).join(", ")})`}
        </button>
      )}
      <Notes notes={[...(result.notes ?? []), ...(scan?.notes ?? [])]} />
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
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {state.steps.map((m, i) => (
        <span key={i} className="mg-hint" style={{ fontSize: 14 }}>
          <span style={{ color: "var(--success)" }}>✓</span> {m}
        </span>
      ))}
      <Notice tone="info" icon="⏳">
        {p ? p.message : "İstek gönderildi, başlıyor…"}
        {p?.percent !== undefined ? ` (%${p.percent})` : ""} · {clock(now - state.stepAt)}
      </Notice>
      {p?.percent !== undefined && <ScoreBar value={p.percent / 100} />}
      <Hint>Toplam: {clock(now - state.startedAt)}</Hint>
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
  saved: AdvicePicks;
  onRun: () => void;
  onPick: (phase: AdviceStepKey, id: string | undefined) => void;
  onApply: () => void;
  onRepick?: () => void;
  closedModels: ModelInfo[];
}) {
  const running = state.status === "running";
  return (
    <Section
      icon="🔍"
      title="Tarama ve seçim"
      desc="Bilgisayarı tarar, açık modellerin güncel sıralamasını bağımsız sitelerden çeker ve bu bilgisayara sığanları her faz için önerir. Tarama hiçbir şey indirmez; yalnız senin seçtiğin modeller iner. Üreten fazın modeli onu denetleyen fazda kullanılamaz."
      actions={
        <button type="button" className="primary" disabled={running} onClick={onRun}>
          {running ? "Çalışıyor…" : state.status === "idle" || state.status === "failed" ? "🔍 Taramayı başlat" : "🔄 Yeniden tara"}
        </button>
      }
    >
      {state.status === "running" && <RunningView state={state} />}
      {state.status === "failed" && <Notice tone="error" icon="❌">{state.error}</Notice>}
      {state.status === "picking" && <PickingView state={state} saved={saved} closedModels={closedModels} onPick={onPick} onApply={onApply} />}
      {state.status === "done" && <ResultView result={state.result} scan={state.scan} onRepick={state.scan && onRepick ? onRepick : undefined} />}
    </Section>
  );
}

/** Panelin durumu: olayları işler (işlediyse true), tarama ve uygulama çağrılarını sarar. */
export function useLlmAdvice(
  sendRun: () => Promise<void>,
  sendApply: (picks: AdvicePicks) => Promise<void>,
  ready: boolean,
): {
  state: LlmAdviceState;
  handle: (ev: OrchestratorEvent) => boolean;
  run: () => void;
  pick: (phase: AdviceStepKey, id: string | undefined) => void;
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
  const pick = useCallback((phase: AdviceStepKey, id: string | undefined) => {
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
