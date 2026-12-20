// Ümit 2026-12-20: Ayarlar → Modeller → "LLM önerisi". Düğmeye basınca MyGort bilgisayarın kaynaklarını okur, Hugging Face'te
// uyan modelleri arar, kurulu en iyi yerel modelle (yoksa önce indirdiği modelle) her rol için seçim yapar, modelleri indirir,
// ölçer ve ayarları doldurur. Kullanıcı beğenmediği seçimi aşağıdaki faz listesinden değiştirir.

import { useCallback, useEffect, useState, type CSSProperties } from "react";
import type { LlmAdviceProgress, LlmAdviceResult, OrchestratorEvent } from "../types/events";

export type LlmAdviceState =
  | { status: "idle" }
  | { status: "running"; progress: LlmAdviceProgress | null; startedAt: number; stepAt: number; steps: string[] }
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
    <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13 }}>
      <span style={{ color: "var(--fg-dim)" }}>
        {result.machine} · roller sabit kurallarla seçildi
      </span>
      {result.models.map((m) => (
        <div key={m.id} style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <span style={{ fontFamily: "var(--font-mono)", color: "var(--fg-bright)" }}>
            {m.id}
            {m.tokensPerSecond !== null ? ` · ${Math.round(m.tokensPerSecond)} tok/s` : " · hız ölçülemedi"}
            {m.residentBytes !== null ? ` · ${(m.residentBytes / 1073741824).toFixed(1)} GB bellekte` : ""}
            {m.digest ? ` · sürüm ${m.digest.slice(0, 12)}` : ""}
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

const clock = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 60 ? `${s} sn` : `${Math.floor(s / 60)} dk ${s % 60} sn`;
};

/** Çalışırken: tamamlanan adımlar, şu anki adım, adımın ve toplamın geçen süresi (her saniye yenilenir; uzun adımda da donmuş görünmez). */
function RunningView({ state }: { state: Extract<LlmAdviceState, { status: "running" }> }) {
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

export function LlmAdvisorPanel({ state, onRun }: { state: LlmAdviceState; onRun: () => void }) {
  const running = state.status === "running";
  return (
    <div style={box}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span style={{ fontSize: 14, fontWeight: 600, color: "var(--fg-bright)", flex: 1 }}>LLM önerisi</span>
        <button type="button" className="primary" disabled={running} onClick={onRun}>
          {running ? "Çalışıyor…" : "LLM önerisi"}
        </button>
      </div>
      <span style={{ fontSize: 13, color: "var(--fg-dim)" }}>
        Bilgisayarın kaynaklarına uyan, akıllı ve hızlı açık modelleri Hugging Face'ten bulur, kurulu en iyi yerel modelle her faz için
        seçim yapar, modelleri hemen indirir ve ayarları doldurur. API anahtarı gerekmez.
      </span>
      {state.status === "running" && <RunningView state={state} />}
      {state.status === "failed" && <span style={{ fontSize: 13, color: "var(--error, #e5484d)" }}>❌ {state.error}</span>}
      {state.status === "done" && <ResultView result={state.result} />}
    </div>
  );
}

/** Panelin durumu: olayları işler (işlediyse true) ve düğme çağrısını sarar. */
export function useLlmAdvice(
  send: () => Promise<void>,
  ready: boolean,
): { state: LlmAdviceState; handle: (ev: OrchestratorEvent) => boolean; run: () => void } {
  const [state, setState] = useState<LlmAdviceState>({ status: "idle" });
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
    }
    else if (ev.kind === "llm_advice_result") setState(ev.data.ok ? { status: "done", result: ev.data.result } : { status: "failed", error: ev.data.error });
    else return false;
    return true;
  }, []);
  const run = useCallback(() => {
    if (!ready) {
      setState({ status: "failed", error: "Arka uç (orkestratör) çalışmıyor; istek gönderilemedi. Pencereyi kapatıp yeniden aç." });
      return;
    }
    const now = Date.now();
    setState({ status: "running", progress: null, startedAt: now, stepAt: now, steps: [] });
    send().catch((e: unknown) => setState({ status: "failed", error: `İstek gönderilemedi: ${String(e)}` }));
  }, [send, ready]);
  return { state, handle, run };
}
