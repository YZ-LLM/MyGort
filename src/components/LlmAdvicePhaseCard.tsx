// LLM önerisi ekranında tek fazın kartı (LlmAdvisorPanel.tsx'ten ayrıldı: dosya başına tek büyük birim).
// Kural (Ümit): üreten fazın modeli onu denetleyen fazın modeli olamaz; çakışan seçenek gri görünür ve nedeni yazar.

import { useState } from "react";
import { Chip, Hint, Notice, ScoreBar } from "./SettingsUi";
import type { AdviceStepKey, AdvicePicks, LlmAdvicePhase, LlmAdviceScan, ModelInfo } from "../types/events";

/** Adım faz mı rol mü: faz anahtarı sayıdır ("0".."17"), rol anahtarı addır ("main", "tier:strong"). */
export const isRoleStep = (k: string): boolean => Number.isNaN(Number(k));
/** Adımın kısa adı (rozet) ve başlığı (kart). */
export const stepShort = (p: Pick<LlmAdvicePhase, "phase" | "name">): string => (isRoleStep(p.phase) ? p.name : `Faz ${p.phase}`);
export const stepTitle = (p: Pick<LlmAdvicePhase, "phase" | "name">): string => (isRoleStep(p.phase) ? p.name : `Faz ${p.phase} · ${p.name}`);

export const GB = 1073741824;
export const gb = (b: number) => `${(b / GB).toFixed(1)} GB`;
export const isLocal = (id: string) => id.startsWith("ollama:") || id.startsWith("splash:") || id.startsWith("llama:");
export const shortName = (id: string) =>
  id.startsWith("llama:") ? `llama.cpp · ${id.slice("llama:".length)}` : id.startsWith("splash:") ? `Splash · ${id.slice("splash:".length)}` : isLocal(id) ? id.slice("ollama:".length).replace(/^hf\.co\//, "") : id;

/** Kimlik → aile (taramadaki seçeneklerden; kapalı model için kimliğin kendisi). Kural arka uçtakiyle aynıdır. */
export function familyMap(scan: LlmAdviceScan): Map<string, string> {
  const m = new Map<string, string>();
  for (const p of scan.phases) for (const o of p.options) m.set(o.id, o.family);
  return m;
}

const KNOWN_FAMILY = /(?:^|[^a-z])(qwen|gemma|mistral|nemochonk|inkling|muse|glm|deepseek|nemotron|cascade|kimi|minimax|minicpm|nanbeige|ornith|llama|gpt-oss)/i;

/** SAF: yerel kimlikten aile (arka uçtaki `familyOfId` ile aynı kural); taramada olmayan eski ayar da böyle bulunur. */
export function familyOfLocal(id: string): string {
  const name = id.slice(id.indexOf(":") + 1);
  const last = (name.split("/").pop() ?? "").split(":")[0] ?? "";
  const fam = (KNOWN_FAMILY.exec(last)?.[1] ?? /^[a-z]+/i.exec(last)?.[0] ?? last).toLowerCase();
  return fam === "nemochonk" ? "mistral" : fam === "cascade" ? "nemotron" : fam;
}

export function conflicts(a: string, b: string, fam: Map<string, string>): boolean {
  if (a === b) return true;
  return isLocal(a) && isLocal(b) && (fam.get(a) ?? familyOfLocal(a)) === (fam.get(b) ?? familyOfLocal(b));
}

/**
 * SAF: kaydedilecek son hâl: seçilen fazlar seçimle, seçilmeyenler kayıtlı eski ayarla (kayıt da böyle birleştirir). Kural
 * denetimi buna bakar; yoksa eski ayarla çakışan seçim ancak kayıtta reddediliyordu (canlı 2026-12-20: Faz 1 ve 2 Nanbeige).
 */
export function effectivePicks(saved: AdvicePicks, picks: AdvicePicks): AdvicePicks {
  const out: AdvicePicks = { ...saved };
  for (const [k, v] of Object.entries(picks) as Array<[AdviceStepKey, string | undefined]>) if (v) out[k] = v;
  return out;
}

/** Bu fazda `id` seçilirse çakıştığı fazlar (denetlediği ya da onu denetleyen fazların seçimiyle). */
export function clashes(phase: LlmAdvicePhase, id: string, picks: AdvicePicks, fam: Map<string, string>): Array<AdviceStepKey> {
  return [...phase.checks, ...phase.checkedBy].filter((k) => {
    const other = picks[k];
    return !!other && conflicts(id, other, fam);
  });
}

export const minutes = (m: number | null): string => (m === null ? "süre: henüz veri yok" : m < 1 ? "~1 dk'dan az" : `~${Math.round(m)} dk`);

/** SAF: fazın kurala uyan en yüksek puanlı seçeneği (seçenekler puana göre sıralı gelir); yoksa undefined. */
export function bestFor(phase: LlmAdvicePhase, picks: AdvicePicks, fam: Map<string, string>): string | undefined {
  return phase.options.find((o) => clashes(phase, o.id, picks, fam).length === 0)?.id;
}

/** SAF: kurala uyan en yeni kapalı model (liste yayın tarihine göre; ad sabit yazılmaz). */
export function bestClosedFor(phase: LlmAdvicePhase, picks: AdvicePicks, fam: Map<string, string>, closed: readonly ModelInfo[]): string | undefined {
  const byNewest = [...closed].sort((a, b) => b.created_at.localeCompare(a.created_at));
  return byNewest.find((m) => clashes(phase, m.id, picks, fam).length === 0)?.id;
}

/**
 * SAF: bütün fazlarda en iyisi, sırayla (her seçim sonrakilerin kural denetimine girer). Hiçbir faz boş kalmaz: kurala uyan
 * yerel seçenek yoksa en yeni kapalı model (Ümit 2026-12-20: "kullanıcının buradaki seçimleri düşünmemesi lazım").
 */
export function bestForAll(phases: readonly LlmAdvicePhase[], start: AdvicePicks, fam: Map<string, string>, closed: readonly ModelInfo[]): AdvicePicks {
  const picks: AdvicePicks = { ...start };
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
  picks: AdvicePicks;
  fam: Map<string, string>;
  closedModels: ModelInfo[];
  onPick: (phase: AdviceStepKey, id: string | undefined) => void;
}) {
  const current = picks[phase.phase];
  const [closedOpen, setClosedOpen] = useState(current !== undefined && !isLocal(current));
  const relation = [
    phase.checks.length > 0 ? `denetlediği: ${phase.checks.map((k) => `Faz ${k}`).join(", ")}` : "",
    phase.checkedBy.length > 0 ? `onu denetleyen: ${phase.checkedBy.map((k) => `Faz ${k}`).join(", ")}` : "",
  ].filter(Boolean);
  const anyFree = phase.options.some((o) => clashes(phase, o.id, picks, fam).length === 0);
  return (
    <div className="mg-section" style={{ background: "var(--bg)" }}>
      <div className="mg-section-head">
        <div style={{ display: "flex", flexDirection: "column", gap: 6, flex: 1, minWidth: 0 }}>
          <h3 className="mg-section-title" style={{ fontSize: 18 }}>
            {stepTitle(phase)}
            <Chip tone="info">{phase.roleLabel}</Chip>
          </h3>
          <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>{phase.description}</p>
          {relation.length > 0 && (
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {relation.map((r) => (
                <Chip key={r}>{r}</Chip>
              ))}
            </div>
          )}
        </div>
        {(anyFree || closedModels.length > 0) && (
          <button
            type="button"
            className="primary"
            onClick={() => {
              const others = { ...picks, [phase.phase]: undefined };
              onPick(phase.phase, bestFor(phase, others, fam) ?? bestClosedFor(phase, others, fam, closedModels));
            }}
          >
            ✨ En iyisini seç
          </button>
        )}
      </div>
      <Hint>
        Bu faz için önerdiğim modeller{phase.outputTokens ? ` (bir işte ortalama ${phase.outputTokens.toLocaleString("tr-TR")} token yazar)` : ""}:
      </Hint>
      {phase.options.length === 0 && <Notice tone="warn" icon="⚠️">Bu bilgisayara sığan ve bağımsız sıralamalarda puanı olan yerel model yok.</Notice>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(420px, 1fr))", gap: 10 }}>
        {phase.options.map((o) => {
          const clash = clashes(phase, o.id, picks, fam);
          const disabled = clash.length > 0 && current !== o.id;
          return (
            <label key={o.id} className={`mg-option${current === o.id ? " is-picked" : ""}${disabled ? " is-disabled" : ""}`}>
              <input type="radio" name={`phase-${phase.phase}`} checked={current === o.id} disabled={disabled} onChange={() => onPick(phase.phase, o.id)} style={{ marginTop: 4 }} />
              <span style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0, flex: 1 }}>
                <span className="mg-mono" style={{ color: "var(--fg-bright)", fontSize: 14 }}>
                  {shortName(o.id)}
                </span>
                <span style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13 }}>
                  <ScoreBar value={o.score ?? 0} />
                  <span>puan {Math.round((o.score ?? 0) * 100)}/100</span>
                </span>
                <span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {o.runner === "splash" ? (
                    <>
                      <Chip tone="info">Splash</Chip>
                      <Chip>{o.fileBytes > 0 ? `kaydederken iner ve denenir · ${gb(o.fileBytes)}` : "kaydederken iner ve denenir"}</Chip>
                    </>
                  ) : (
                    <>
                      <Chip tone={o.tokensPerSecond !== null ? "success" : "neutral"}>
                        {o.tokensPerSecond !== null ? `~${Math.round(o.tokensPerSecond)} token/sn` : "hız tahmini yok"}
                      </Chip>
                      <Chip>{minutes(o.minutes)}</Chip>
                      <Chip tone={o.installed ? "success" : "neutral"}>{o.installed ? "kurulu" : `indirilecek · ${gb(o.fileBytes)}`}</Chip>
                      <Chip title="Tek yanıtın en çok yazabileceği token da budur (girdi kadar azalır)">bağlam {o.maxContextTokens.toLocaleString("tr-TR")}</Chip>
                    </>
                  )}
                </span>
                <span className="mg-hint" style={{ fontSize: 12 }}>
                  {o.scoreSources.map((x) => x.label).join(" · ")}
                </span>
                {clash.length > 0 && (
                  <span className="mg-hint" style={{ fontSize: 12 }}>
                    🔒 {clash.map((k) => `Faz ${k}`).join(", ")} bu modeli ya da ailesini kullanıyor: üreten model kendi işini denetleyemez
                  </span>
                )}
              </span>
            </label>
          );
        })}
      </div>
      {!anyFree && phase.options.length > 0 && !current && (
        <Notice tone="warn" icon="⚠️">Kurala uyan yerel seçenek kalmadı; başka fazda başka model seç ya da kapalı kaynak kullan.</Notice>
      )}
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <button type="button" onClick={() => setClosedOpen((v) => !v)}>
          ☁️ Bu faz için kapalı kaynak kullan
        </button>
        {closedOpen && (
          <select value={current && !isLocal(current) ? current : ""} onChange={(e) => onPick(phase.phase, e.target.value || undefined)}>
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
