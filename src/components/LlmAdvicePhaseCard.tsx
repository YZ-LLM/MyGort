// LLM önerisi ekranında tek fazın kartı (LlmAdvisorPanel.tsx'ten ayrıldı: dosya başına tek büyük birim).
// Kural (Ümit): üreten fazın modeli onu denetleyen fazın modeli olamaz; çakışan seçenek gri görünür ve nedeni yazar.

import { useState, type CSSProperties } from "react";
import type { LlmAdvicePhase, LlmAdviceScan, ModelInfo, PhaseModels } from "../types/events";

export const card: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 6,
  padding: 10,
  border: "1px solid var(--border)",
  borderRadius: 6,
  background: "var(--bg-elev)",
};

export const GB = 1073741824;
export const gb = (b: number) => `${(b / GB).toFixed(1)} GB`;
export const isLocal = (id: string) => id.startsWith("ollama:") || id.startsWith("splash:");
export const shortName = (id: string) =>
  id.startsWith("splash:") ? `Splash · ${id.slice("splash:".length)}` : isLocal(id) ? id.slice("ollama:".length).replace(/^hf\.co\//, "") : id;

/** Kimlik → aile (taramadaki seçeneklerden; kapalı model için kimliğin kendisi). Kural arka uçtakiyle aynıdır. */
export function familyMap(scan: LlmAdviceScan): Map<string, string> {
  const m = new Map<string, string>();
  for (const p of scan.phases) for (const o of p.options) m.set(o.id, o.family);
  return m;
}

/** SAF: yerel kimlikten aile (arka uçtaki `familyOfId` ile aynı kural); taramada olmayan eski ayar da böyle bulunur. */
export function familyOfLocal(id: string): string {
  const name = id.slice(id.indexOf(":") + 1);
  const last = (name.split("/").pop() ?? "").split(":")[0] ?? "";
  return (/^[a-z]+/i.exec(last)?.[0] ?? last).toLowerCase();
}

export function conflicts(a: string, b: string, fam: Map<string, string>): boolean {
  if (a === b) return true;
  return isLocal(a) && isLocal(b) && (fam.get(a) ?? familyOfLocal(a)) === (fam.get(b) ?? familyOfLocal(b));
}

/**
 * SAF: kaydedilecek son hâl: seçilen fazlar seçimle, seçilmeyenler kayıtlı eski ayarla (kayıt da böyle birleştirir). Kural
 * denetimi buna bakar; yoksa eski ayarla çakışan seçim ancak kayıtta reddediliyordu (canlı 2026-12-20: Faz 1 ve 2 Nanbeige).
 */
export function effectivePicks(saved: PhaseModels, picks: PhaseModels): PhaseModels {
  const out: PhaseModels = { ...saved };
  for (const [k, v] of Object.entries(picks) as Array<[keyof PhaseModels, string | undefined]>) if (v) out[k] = v;
  return out;
}

/** Bu fazda `id` seçilirse çakıştığı fazlar (denetlediği ya da onu denetleyen fazların seçimiyle). */
export function clashes(phase: LlmAdvicePhase, id: string, picks: PhaseModels, fam: Map<string, string>): Array<keyof PhaseModels> {
  return [...phase.checks, ...phase.checkedBy].filter((k) => {
    const other = picks[k];
    return !!other && conflicts(id, other, fam);
  });
}

export const minutes = (m: number | null): string => (m === null ? "süre: henüz veri yok" : m < 1 ? "~1 dk'dan az" : `~${Math.round(m)} dk`);

/** SAF: fazın kurala uyan en yüksek puanlı seçeneği (seçenekler puana göre sıralı gelir); yoksa undefined. */
export function bestFor(phase: LlmAdvicePhase, picks: PhaseModels, fam: Map<string, string>): string | undefined {
  return phase.options.find((o) => clashes(phase, o.id, picks, fam).length === 0)?.id;
}

/** SAF: kurala uyan en yeni kapalı model (liste yayın tarihine göre; ad sabit yazılmaz). */
export function bestClosedFor(phase: LlmAdvicePhase, picks: PhaseModels, fam: Map<string, string>, closed: readonly ModelInfo[]): string | undefined {
  const byNewest = [...closed].sort((a, b) => b.created_at.localeCompare(a.created_at));
  return byNewest.find((m) => clashes(phase, m.id, picks, fam).length === 0)?.id;
}

/**
 * SAF: bütün fazlarda en iyisi, sırayla (her seçim sonrakilerin kural denetimine girer). Hiçbir faz boş kalmaz: kurala uyan
 * yerel seçenek yoksa en yeni kapalı model (Ümit 2026-12-20: "kullanıcının buradaki seçimleri düşünmemesi lazım").
 */
export function bestForAll(phases: readonly LlmAdvicePhase[], start: PhaseModels, fam: Map<string, string>, closed: readonly ModelInfo[]): PhaseModels {
  const picks: PhaseModels = { ...start };
  for (const p of phases) {
    delete picks[p.phase];
    const id = bestFor(p, picks, fam) ?? bestClosedFor(p, picks, fam, closed);
    if (id) picks[p.phase] = id;
  }
  return picks;
}

export function PhaseCard({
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
      {(anyFree || closedModels.length > 0) && (
        <button
          type="button"
          className="primary"
          style={{ alignSelf: "flex-start" }}
          onClick={() => {
            const others = { ...picks, [phase.phase]: undefined };
            onPick(phase.phase, bestFor(phase, others, fam) ?? bestClosedFor(phase, others, fam, closedModels));
          }}
        >
          En iyisini seç
        </button>
      )}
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
              {o.runner === "splash" ? (
                <span>
                  Splash ile çalışır (videodaki ayarlar) · hız ilk açılışta ölçülür ·{" "}
                  {o.fileBytes > 0 ? `ilk kullanımda iner, ${gb(o.fileBytes)}` : "ilk kullanımda iner"} · bağlam: yerel bağlam ayarı
                </span>
              ) : (
              <>
              <span>
                {o.tokensPerSecond !== null ? `${Math.round(o.tokensPerSecond)} token/sn (tahmini)` : "hız tahmini yok"} · {minutes(o.minutes)} ·{" "}
                {o.installed ? "kurulu" : `indirilecek, ${gb(o.fileBytes)}`}
              </span>
              <span>
                {`en büyük bağlam ${o.maxContextTokens.toLocaleString("tr-TR")} token · bir yanıtta en çok ${o.maxContextTokens.toLocaleString("tr-TR")} token yazar (girdi kadar azalır)`}
                {o.tokensPerSecond ? `; bunu yazması ~${Math.round(o.maxContextTokens / o.tokensPerSecond / 60)} dk` : ""}
              </span>
              </>
              )}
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
