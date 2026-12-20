// Ümit 2026-12-20: Ayarlar → Modeller → "LLM önerisi". İki adım:
//   1. Tarama (hiçbir şey indirmez): bilgisayarın kaynakları ve bellek hızı, bağımsız sitelerden açık model sıralaması, bu
//      bilgisayara sığan adaylar. Her faz ayrı kartta: fazın adı, ne yaptığı, önerilen modeller, tahmini saniyede token ve bir
//      işte tahmini süre. Hiçbirini istemeyen kullanıcı "Bu faz için kapalı kaynak kullan" ile güncel Claude listesinden seçer.
//   2. Kullanıcının seçtiği modeller iner, ölçülür ve ayarlara yazılır.
// Kural (Ümit): üreten fazın modeli onu denetleyen fazın modeli olamaz (iki yerel modelde aynı aile de olamaz). Çakışan seçenek
// gri görünür ve nedeni yazar; asıl denetim kayıttan önce arka uçtadır (llm-advisor/select.ts `pairViolations`).

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type {
  LlmAdvicePhase,
  LlmAdviceProgress,
  LlmAdviceResult,
  LlmAdviceScan,
  ModelInfo,
  OrchestratorEvent,
  PhaseModels,
} from "../types/events";

type Running = { status: "running"; progress: LlmAdviceProgress | null; startedAt: number; stepAt: number; steps: string[]; scan?: LlmAdviceScan; picks?: PhaseModels };

export type LlmAdviceState =
  | { status: "idle" }
  | Running
  | { status: "picking"; scan: LlmAdviceScan; picks: PhaseModels; error?: string }
  | { status: "done"; result: LlmAdviceResult }
  | { status: "failed"; error: string };

const box: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
  padding: 12,
  border: "1px solid var(--border)",
  borderRadius: 6,
};

const card: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 6,
  padding: 10,
  border: "1px solid var(--border)",
  borderRadius: 6,
  background: "var(--bg-elev)",
};

const GB = 1073741824;
const gb = (b: number) => `${(b / GB).toFixed(1)} GB`;
const isLocal = (id: string) => id.startsWith("ollama:");
const shortName = (id: string) => (isLocal(id) ? id.slice("ollama:".length).replace(/^hf\.co\//, "") : id);

/** Kimlik → aile (taramadaki seçeneklerden; kapalı model için kimliğin kendisi). Kural arka uçtakiyle aynıdır. */
function familyMap(scan: LlmAdviceScan): Map<string, string> {
  const m = new Map<string, string>();
  for (const p of scan.phases) for (const o of p.options) m.set(o.id, o.family);
  return m;
}

function conflicts(a: string, b: string, fam: Map<string, string>): boolean {
  if (a === b) return true;
  return isLocal(a) && isLocal(b) && (fam.get(a) ?? a) === (fam.get(b) ?? b);
}

/** Bu fazda `id` seçilirse çakıştığı fazlar (denetlediği ya da onu denetleyen fazların seçimiyle). */
function clashes(phase: LlmAdvicePhase, id: string, picks: PhaseModels, fam: Map<string, string>): Array<keyof PhaseModels> {
  return [...phase.checks, ...phase.checkedBy].filter((k) => {
    const other = picks[k];
    return !!other && conflicts(id, other, fam);
  });
}

const minutes = (m: number | null): string => (m === null ? "süre: henüz veri yok" : m < 1 ? "~1 dk'dan az" : `~${Math.round(m)} dk`);

function PhaseCard({
  phase,
  picks,
  fam,
  closedModels,
  onPick,
}: {
  phase: LlmAdvicePhase;
  picks: PhaseModels;
  fam: Map<string, string>;
  closedModels: ModelInfo[];
  onPick: (phase: keyof PhaseModels, id: string | undefined) => void;
}) {
  const current = picks[phase.phase];
  const [closedOpen, setClosedOpen] = useState(current !== undefined && !isLocal(current));
  const relation = [
    phase.checks.length > 0 ? `denetlediği: ${phase.checks.map((k) => `Faz ${k}`).join(", ")}` : "",
    phase.checkedBy.length > 0 ? `onu denetleyen: ${phase.checkedBy.map((k) => `Faz ${k}`).join(", ")}` : "",
  ].filter(Boolean);
  const anyFree = phase.options.some((o) => clashes(phase, o.id, picks, fam).length === 0);
  return (
    <div style={card}>
      <div style={{ display: "flex", gap: 8, alignItems: "baseline", flexWrap: "wrap" }}>
        <span style={{ fontSize: 14, fontWeight: 600, color: "var(--fg-bright)" }}>
          Faz {phase.phase} · {phase.name}
        </span>
        <span style={{ fontSize: 12, color: "var(--fg-dim)" }}>{phase.roleLabel}</span>
      </div>
      <span style={{ fontSize: 13 }}>{phase.description}</span>
      {relation.length > 0 && <span style={{ fontSize: 12, color: "var(--fg-dim)" }}>{relation.join(" · ")}</span>}
      <span style={{ fontSize: 12, color: "var(--fg-dim)" }}>
        Bu faz için önerdiğim modeller{phase.outputTokens ? ` (bir işte ortalama ${phase.outputTokens.toLocaleString("tr-TR")} token yazar)` : ""}:
      </span>
      {phase.options.length === 0 && (
        <span style={{ fontSize: 13, color: "var(--warn, #d9a400)" }}>Bu bilgisayara sığan ve bağımsız sıralamalarda puanı olan yerel model yok.</span>
      )}
      {phase.options.map((o) => {
        const clash = clashes(phase, o.id, picks, fam);
        const disabled = clash.length > 0 && current !== o.id;
        return (
          <label key={o.id} style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 13, opacity: disabled ? 0.45 : 1 }}>
            <input type="radio" name={`phase-${phase.phase}`} checked={current === o.id} disabled={disabled} onChange={() => onPick(phase.phase, o.id)} />
            <span style={{ display: "flex", flexDirection: "column", gap: 1 }}>
              <span style={{ fontFamily: "var(--font-mono)", color: "var(--fg-bright)" }}>{shortName(o.id)}</span>
              <span>
                {o.tokensPerSecond !== null ? `${Math.round(o.tokensPerSecond)} token/sn (tahmini)` : "hız tahmini yok"} · {minutes(o.minutes)} ·{" "}
                {o.installed ? "kurulu" : `indirilecek, ${gb(o.fileBytes)}`}
              </span>
              <span style={{ color: "var(--fg-dim)" }}>
                {`puan ${Math.round((o.score ?? 0) * 100)}/100 · ${o.scoreSources.map((s) => s.label).join(", ")}`}
              </span>
              {clash.length > 0 && (
                <span style={{ color: "var(--warn, #d9a400)" }}>
                  {clash.map((k) => `Faz ${k}`).join(", ")} bu modeli ya da ailesini kullanıyor: üreten model kendi işini denetleyemez
                </span>
              )}
            </span>
          </label>
        );
      })}
      {!anyFree && phase.options.length > 0 && !current && (
        <span style={{ fontSize: 13, color: "var(--warn, #d9a400)" }}>Kurala uyan yerel seçenek kalmadı; başka fazda başka model seç ya da kapalı kaynak kullan.</span>
      )}
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <button type="button" onClick={() => setClosedOpen((v) => !v)}>
          Bu faz için kapalı kaynak kullan
        </button>
        {closedOpen && (
          <select value={current && !isLocal(current) ? current : ""} onChange={(e) => onPick(phase.phase, e.target.value || undefined)} style={{ fontSize: 13 }}>
            <option value="">— kapalı model seç —</option>
            {closedModels.map((m) => {
              const clash = clashes(phase, m.id, picks, fam);
              return (
                <option key={m.id} value={m.id} disabled={clash.length > 0 && current !== m.id}>
                  {m.display_name || m.id}
                  {clash.length > 0 ? ` (${clash.map((k) => `Faz ${k}`).join(", ")} kullanıyor)` : ""}
                </option>
              );
            })}
          </select>
        )}
        {current && (
          <button type="button" onClick={() => onPick(phase.phase, undefined)}>
            Seçme (eski ayar kalsın)
          </button>
        )}
      </div>
    </div>
  );
}

function PickingView({
  state,
  closedModels,
  onPick,
  onApply,
}: {
  state: Extract<LlmAdviceState, { status: "picking" }>;
  closedModels: ModelInfo[];
  onPick: (phase: keyof PhaseModels, id: string | undefined) => void;
  onApply: () => void;
}) {
  const { scan, picks } = state;
  const fam = useMemo(() => familyMap(scan), [scan]);
  const violations = scan.phases.flatMap((p) =>
    p.checks.filter((k) => picks[p.phase] && picks[k] && conflicts(picks[p.phase]!, picks[k]!, fam)).map((k) => `Faz ${p.phase} ↔ Faz ${k}`),
  );
  const toDownload = new Map<string, number>();
  for (const p of scan.phases) {
    const o = p.options.find((x) => x.id === picks[p.phase]);
    if (o && !o.installed) toDownload.set(o.id, o.fileBytes);
  }
  const total = [...toDownload.values()].reduce((a, b) => a + b, 0);
  const picked = Object.values(picks).filter(Boolean).length;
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
      {scan.phases.map((p) => (
        <PhaseCard key={p.phase} phase={p} picks={picks} fam={fam} closedModels={closedModels} onPick={onPick} />
      ))}
      {violations.length > 0 && <span style={{ color: "var(--error, #e5484d)" }}>❌ Kuralı çiğneyen seçim: {violations.join(", ")}</span>}
      {state.error && <span style={{ color: "var(--error, #e5484d)" }}>❌ {state.error}</span>}
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <button type="button" className="primary" disabled={violations.length > 0 || picked === 0} onClick={onApply}>
          {toDownload.size > 0 ? `Seçilenleri indir (${toDownload.size} model, ${gb(total)}) ve kaydet` : "Seçilenleri kaydet"}
        </button>
        <span style={{ color: "var(--fg-dim)" }}>Seçilmeyen fazın eski ayarı kalır.</span>
      </div>
    </div>
  );
}

function ResultView({ result }: { result: LlmAdviceResult }) {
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
  closedModels,
}: {
  state: LlmAdviceState;
  onRun: () => void;
  onPick: (phase: keyof PhaseModels, id: string | undefined) => void;
  onApply: () => void;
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
      {state.status === "picking" && <PickingView state={state} closedModels={closedModels} onPick={onPick} onApply={onApply} />}
      {state.status === "done" && <ResultView result={state.result} />}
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
      setState(ev.data.ok ? { status: "picking", scan: ev.data.scan, picks: ev.data.scan.picks } : { status: "failed", error: ev.data.error });
    } else if (ev.kind === "llm_advice_result") {
      const data = ev.data;
      setState((cur) => {
        if (data.ok) return { status: "done", result: data.result };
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
  return { state, handle, run, pick, apply };
}
