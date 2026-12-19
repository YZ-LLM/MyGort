// Ümit 2026-12-20: Ayarlar → Modeller → "LLM önerisi". Düğmeye basınca MyGort bilgisayarın kaynaklarını okur, Hugging Face'te
// uyan modelleri arar, kurulu en iyi yerel modelle (yoksa önce indirdiği modelle) her rol için seçim yapar, modelleri indirir,
// ölçer ve ayarları doldurur. Kullanıcı beğenmediği seçimi aşağıdaki faz listesinden değiştirir.

import { useCallback, useState, type CSSProperties } from "react";
import type { LlmAdviceProgress, LlmAdviceResult, OrchestratorEvent } from "../types/events";

export type LlmAdviceState =
  | { status: "idle" }
  | { status: "running"; progress: LlmAdviceProgress | null }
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

function roleLabel(role: string): string {
  if (role.startsWith("phase:")) return "Faz " + role.slice(6);
  if (role.startsWith("tier:")) return role === "tier:strong" ? "güçlü katman" : "dengeli katman";
  return { translator: "tercüman", main: "ana model", orchestrator: "orkestratör", plan_model: "plan modeli" }[role] ?? role;
}

function ResultView({ result }: { result: LlmAdviceResult }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 11 }}>
      <span style={{ color: "var(--fg-dim)" }}>
        {result.machine} · seçimi yapan yerel model: {result.selector}
      </span>
      {result.models.map((m) => (
        <div key={m.id} style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <span style={{ fontFamily: "var(--font-mono)", color: "var(--fg-bright)" }}>
            {m.id}
            {m.tokensPerSecond !== null ? ` · ${Math.round(m.tokensPerSecond)} tok/s` : " · hız ölçülemedi"}
            {m.residentBytes !== null ? ` · ${(m.residentBytes / 1073741824).toFixed(1)} GB bellekte` : ""}
          </span>
          <span>{m.roles.map(roleLabel).join(", ") || "rol atanmadı"}</span>
          {result.reasons[m.id] && <span style={{ color: "var(--fg-dim)" }}>{result.reasons[m.id]}</span>}
        </div>
      ))}
      {result.warnings.map((w) => (
        <span key={w} style={{ color: "var(--warn, #d9a400)" }}>
          ⚠️ {w}
        </span>
      ))}
      <span style={{ color: "var(--fg-dim)" }}>Beğenmediğin seçimi aşağıdaki listelerden değiştirip kaydedebilirsin.</span>
    </div>
  );
}

export function LlmAdvisorPanel({ state, onRun }: { state: LlmAdviceState; onRun: () => void }) {
  const running = state.status === "running";
  return (
    <div style={box}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: "var(--fg-bright)", flex: 1 }}>LLM önerisi</span>
        <button type="button" className="primary" disabled={running} onClick={onRun}>
          {running ? "Çalışıyor…" : "LLM önerisi"}
        </button>
      </div>
      <span style={{ fontSize: 11, color: "var(--fg-dim)" }}>
        Bilgisayarın kaynaklarına uyan, akıllı ve hızlı açık modelleri Hugging Face'ten bulur, kurulu en iyi yerel modelle her faz için
        seçim yapar, modelleri hemen indirir ve ayarları doldurur. API anahtarı gerekmez.
      </span>
      {running && state.progress && (
        <span style={{ fontSize: 11 }}>
          {state.progress.message}
          {state.progress.percent !== undefined ? ` (%${state.progress.percent})` : ""}
        </span>
      )}
      {state.status === "failed" && <span style={{ fontSize: 11, color: "var(--error, #e5484d)" }}>❌ {state.error}</span>}
      {state.status === "done" && <ResultView result={state.result} />}
    </div>
  );
}

/** Panelin durumu: olayları işler (işlediyse true) ve düğme çağrısını sarar. */
export function useLlmAdvice(send: () => void): { state: LlmAdviceState; handle: (ev: OrchestratorEvent) => boolean; run: () => void } {
  const [state, setState] = useState<LlmAdviceState>({ status: "idle" });
  const handle = useCallback((ev: OrchestratorEvent): boolean => {
    if (ev.kind === "llm_advice_progress") setState({ status: "running", progress: ev.data });
    else if (ev.kind === "llm_advice_result") setState(ev.data.ok ? { status: "done", result: ev.data.result } : { status: "failed", error: ev.data.error });
    else return false;
    return true;
  }, []);
  const run = useCallback(() => {
    setState({ status: "running", progress: null });
    send();
  }, [send]);
  return { state, handle, run };
}
