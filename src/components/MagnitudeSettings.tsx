import { useEffect, useState } from "react";
import type { OllamaModelsState } from "./Phase8WriterSettings";
import { LlmAdvisorPanel, type LlmAdviceState } from "./LlmAdvisorPanel";
// MagnitudeSettings — Magnitude lokal sunucu ayarları + Faz Bazlı Model Seçimi (Modeller sekmesi).

import type { CSSProperties } from "react";
import type {
  MagnitudeConfig,
  MagnitudeModelsState,
  ModelInfo,
  PhaseModels,
} from "../types/events";

export const MAGNITUDE_TEAM = {
  E4B: "hf:deadbydawn101/gemma-4-E4B-Agentic-Sol-Fable-Reasoning-GeminiCLI-GGUF/gemma-4-E4B-v2-Sol-Fable-Q4_K_M.gguf",
  CODER_V1: "hf:yuxinlu1/gemma-4-12B-coder-fable5-composer2.5-v1-GGUF/gemma4-coding-Q4_K_M.gguf",
  AGENTIC_V2: "hf:yuxinlu1/gemma-4-12B-agentic-fable5-composer2.5-v2-3.5x-tau2-GGUF/gemma4-v2-Q6_K.gguf",
  QWEN_KIMI: "hf:mradermacher/Qwen3.5-9B-Kimi-k3-Distilled-GGUF/Qwen3.5-9B-Kimi-k3-Distilled.Q6_K.gguf",
  QWOPUS_4B: "hf:shuhulx/Qwopus3.5-4B-Coder-Fable5-v1-GGUF/Qwopus3.5-4B-Coder-Fable5-v1-Q5_K_M.gguf",
} as const;

export const MAGNITUDE_TEAM_CATALOG: ReadonlyArray<{ id: string; label: string }> = [
  { id: MAGNITUDE_TEAM.E4B, label: "gemma 4 E4B (5.34 GB · Keşif/Plan/Routing)" },
  { id: MAGNITUDE_TEAM.CODER_V1, label: "gemma 4 12B coder v1 (7.38 GB · Kod/Implement)" },
  { id: MAGNITUDE_TEAM.AGENTIC_V2, label: "gemma 4 12B agentic v2 (9.79 GB · Ağır Kod/Mimari)" },
  { id: MAGNITUDE_TEAM.QWEN_KIMI, label: "Qwen3.5 9B Kimi (8.18 GB · Review/Güvenlik)" },
  { id: MAGNITUDE_TEAM.QWOPUS_4B, label: "Qwopus3.5 4B (3.84 GB · Hızlı Test/Diff/Lint)" },
];

export const DEFAULT_PHASE_MODELS: PhaseModels = {
  "0": MAGNITUDE_TEAM.AGENTIC_V2,
  "1": MAGNITUDE_TEAM.E4B,
  "2": MAGNITUDE_TEAM.E4B,
  "3": MAGNITUDE_TEAM.E4B,
  "4": MAGNITUDE_TEAM.E4B,
  "5": MAGNITUDE_TEAM.CODER_V1,
  "7": MAGNITUDE_TEAM.CODER_V1,
  "8": MAGNITUDE_TEAM.CODER_V1,
  "9": MAGNITUDE_TEAM.QWEN_KIMI,
  "10": MAGNITUDE_TEAM.QWOPUS_4B,
  "11": MAGNITUDE_TEAM.QWOPUS_4B,
  "12": MAGNITUDE_TEAM.QWOPUS_4B,
  "13": MAGNITUDE_TEAM.QWEN_KIMI,
  "14": MAGNITUDE_TEAM.QWOPUS_4B,
  "15": MAGNITUDE_TEAM.QWOPUS_4B,
  "16": MAGNITUDE_TEAM.QWOPUS_4B,
  "17": MAGNITUDE_TEAM.QWEN_KIMI,
};

const PHASE_ROWS: ReadonlyArray<{ key: keyof PhaseModels; label: string; note: string }> = [
  { key: "0", label: "Faz 0 · Hata Ayıklama", note: "kök neden" },
  { key: "1", label: "Faz 1 · Niyet Toplama", note: "soru-cevap" },
  { key: "2", label: "Faz 2 · Hassasiyet Denetimi", note: "denetim" },
  { key: "3", label: "Faz 3 · Mühendislik Brifingi", note: "brifing" },
  { key: "4", label: "Faz 4 · Spec Yazımı", note: "şartname" },
  { key: "5", label: "Faz 5 · UI Yapımı", note: "arayüz kodu" },
  { key: "7", label: "Faz 7 · Veritabanı Tasarımı", note: "şema" },
  { key: "8", label: "Faz 8 · BDD + TDD Uygulama", note: "ana kodlama" },
  { key: "9", label: "Faz 9 · Risk İncelemesi", note: "inceleme" },
  { key: "10", label: "Faz 10 · Lint", note: "kapı onarım" },
  { key: "11", label: "Faz 11 · Sadeleştirme", note: "kapı onarım" },
  { key: "12", label: "Faz 12 · Performans", note: "kapı onarım" },
  { key: "13", label: "Faz 13 · Güvenlik", note: "güvenlik onarım" },
  { key: "14", label: "Faz 14 · Birim Testler", note: "kapı onarım" },
  { key: "15", label: "Faz 15 · Entegrasyon Testleri", note: "kapı onarım" },
  { key: "16", label: "Faz 16 · E2E Testler", note: "kapı onarım" },
  { key: "17", label: "Faz 17 · Sızma Testi", note: "güvenlik onarım" },
];

const boxStyle: CSSProperties = {
  padding: "12px 14px",
  background: "var(--bg-elev)",
  border: "1px solid var(--border)",
  borderRadius: 6,
  display: "flex",
  flexDirection: "column",
  gap: 10,
};

const selectStyle: CSSProperties = {
  flex: 1,
  background: "var(--bg)",
  border: "1px solid var(--border)",
  borderRadius: 4,
  padding: "5px 8px",
  color: "var(--fg-bright)",
  fontFamily: "var(--font-mono)",
  fontSize: 11,
};

const btnStyle: CSSProperties = {
  background: "var(--bg)",
  border: "1px solid var(--border)",
  borderRadius: 4,
  padding: "5px 10px",
  color: "var(--fg-bright)",
  fontSize: 11,
  cursor: "pointer",
};

/** SAF: Magnitude model kimliği mi (hf:/local: ya da canlı listede görülen kimlik). */
export function looksLikeMagnitudeId(id: string, live: MagnitudeModelsState | null): boolean {
  return id.startsWith("hf:") || id.startsWith("local:") || (live?.models ?? []).some((m) => m.id === id);
}

/** SAF: Yalnız canlı Magnitude servisinin döndürdüğü modeller; sabit liste yok. Ulaşılamıyorsa boş. */
export function liveMagnitudeOptions(live: MagnitudeModelsState | null): Array<{ id: string; label: string }> {
  if (!live?.ok) return [];
  return live.models.map((m) => ({ id: m.id, label: m.name || m.id }));
}

interface MagnitudeServerCardProps {
  config: MagnitudeConfig;
  liveState: MagnitudeModelsState | null;
  onChange: (next: MagnitudeConfig) => void;
  onRefresh: (url: string) => void;
  onApplyTeamDefaults: () => void;
}

function MagnitudeServerCard({
  config,
  liveState,
  onChange,
  onRefresh,
  onApplyTeamDefaults,
}: MagnitudeServerCardProps) {
  const connected = liveState?.ok === true;
  const teamReady = connected && liveState.models.length > 0;
  const activeModel = liveState?.status?.activeModel;
  return (
    <div style={boxStyle}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: "var(--fg-bright)" }}>
          Magnitude Lokal Ayarları
        </span>
        <span style={{ fontSize: 11, color: connected ? "var(--ok, #4ade80)" : "var(--fg-dim)" }}>
          {liveState === null
            ? "Durum kontrol edilmedi"
            : connected
              ? "Bağlı (" + liveState.models.length + " model)" + (activeModel ? " · Yüklü: " + activeModel : " · Bellek boş")
              : "Bağlanamadı" + (liveState.error ? " (" + liveState.error + ")" : "")}
        </span>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <span style={{ fontSize: 11, width: 78, color: "var(--fg-dim)" }}>Sunucu URL</span>
        <input
          type="text"
          value={config.url}
          onChange={(e) => onChange({ ...config, url: e.target.value.trim() })}
          style={selectStyle}
          placeholder="http://127.0.0.1:10100"
        />
        <button type="button" style={btnStyle} onClick={() => onRefresh(config.url)}>
          Modelleri Yenile
        </button>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <span style={{ fontSize: 11, width: 78, color: "var(--fg-dim)" }}>n_ctx (bağlam)</span>
        <select
          value={String(config.n_ctx)}
          onChange={(e) => {
            const v = e.target.value;
            onChange({ ...config, n_ctx: v === "auto" ? "auto" : (Number(v) as MagnitudeConfig["n_ctx"]) });
          }}
          style={selectStyle}
        >
          <option value="8192">8192 (en düşük RAM)</option>
          <option value="16384">16384 (önerilen · 16 GB Mac)</option>
          <option value="32768">32768</option>
          <option value="65536">65536</option>
          <option value="auto">auto (Magnitude otomatik)</option>
        </select>
      </div>
      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--fg-bright)", cursor: "pointer" }}>
        <input
          type="checkbox"
          checked={config.unload_on_phase_change}
          onChange={(e) => onChange({ ...config, unload_on_phase_change: e.target.checked })}
        />
        <span>Faz geçişinde modeli bellekten boşalt (tek slot)</span>
      </label>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span style={{ fontSize: 10, color: "var(--fg-dim)" }}>
          {!teamReady && (
            <>
              Takım varsayılanları için önce Magnitude'a ulaşılmalı (canlı model listesi gerekli).{" "}
            </>
          )}
          Tek slot kuralı: aynı anda yalnız bir lokal model yüklenir; geçişlerde otomatik unload yapılır.
        </span>
        <button
          type="button"
          style={{ ...btnStyle, opacity: teamReady ? 1 : 0.5, cursor: teamReady ? "pointer" : "not-allowed" }}
          onClick={onApplyTeamDefaults}
          disabled={!teamReady}
          title={teamReady ? undefined : "Önce Magnitude'a ulaşılmalı ve canlı model listesi gelmeli"}
        >
          Magnitude Lokal Takım Varsayılanlarını Uygula
        </button>
      </div>
    </div>
  );
}

interface Props {
  config: MagnitudeConfig;
  phaseModels: PhaseModels;
  liveState: MagnitudeModelsState | null;
  claudeModels: ModelInfo[];
  onChangeConfig: (next: MagnitudeConfig) => void;
  onChangePhaseModel: (phaseKey: keyof PhaseModels, modelId: string) => void;
  onRefresh: (url: string) => void;
  onApplyTeamDefaults: () => void;
  /** Ümit 2026-12-20: canlı Ollama listesi ve yenileme (faz seçicilerinde Ollama grubu). */
  ollamaLive?: OllamaModelsState | null;
  onRefreshOllama?: () => void;
  llmAdvice?: LlmAdviceState;
  onRunLlmAdvisor?: () => void;
}

export function MagnitudeSettings({
  config,
  phaseModels,
  liveState,
  claudeModels,
  onChangeConfig,
  onChangePhaseModel,
  onRefresh,
  onApplyTeamDefaults,
  ollamaLive,
  onRefreshOllama,
  llmAdvice,
  onRunLlmAdvisor,
}: Props) {
  useEffect(() => {
    onRefreshOllama?.();
    // yalnız açılışta bir kez
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const claudeOnly = claudeModels.filter((m) => !m.id.startsWith("hf:") && !m.id.startsWith("local:"));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {onRunLlmAdvisor && <LlmAdvisorPanel state={llmAdvice ?? { status: "idle" }} onRun={onRunLlmAdvisor} />}
      <MagnitudeServerCard
        config={config}
        liveState={liveState}
        onChange={onChangeConfig}
        onRefresh={onRefresh}
        onApplyTeamDefaults={onApplyTeamDefaults}
      />
      <div style={boxStyle}>
        <span style={{ fontSize: 12, fontWeight: 600, color: "var(--fg-bright)" }}>
          Faz Bazlı Model Seçimi (Faz 0–17)
        </span>
        <span style={{ fontSize: 11, color: "var(--fg-dim)" }}>
          Her faz için Magnitude ya da Ollama lokal modeli veya Claude modeli seçilebilir. Faz 6 (UI İnceleme) doğrudan model çağırmaz.
        </span>
        <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
          {PHASE_ROWS.map((row) => (
            <PhaseModelRow
              key={row.key}
              row={row}
              value={phaseModels[row.key] ?? ""}
              liveState={liveState}
              ollamaLive={ollamaLive}
              claudeOnly={claudeOnly}
              onChange={(id) => onChangePhaseModel(row.key, id)}
            />
          ))}
          <div style={{ fontSize: 10, color: "var(--fg-dim)", paddingTop: 4 }}>
            Faz 6 · UI İnceleme — doğrudan model çağırmaz (kullanıcı kararını bekler).
          </div>
        </div>
      </div>
    </div>
  );
}

/** Faz bazlı seçimin bir satırı: Magnitude, Ollama ve Claude grupları; kayıtlı değer listelerde yoksa korunur. */
function PhaseModelRow({
  row,
  value: val,
  liveState,
  ollamaLive,
  claudeOnly,
  onChange,
}: {
  row: { key: string; label: string; note: string };
  value: string;
  liveState: MagnitudeModelsState | null;
  ollamaLive?: OllamaModelsState | null;
  claudeOnly: ModelInfo[];
  onChange: (modelId: string) => void;
}) {
  const localOptions = liveMagnitudeOptions(liveState);
  const inList =
    val === "" ||
    localOptions.some((m) => m.id === val) ||
    val.startsWith(OLLAMA_ID_PREFIX) ||
    claudeOnly.some((m) => m.id === val);
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <span style={{ fontSize: 11, width: 196, color: "var(--fg-bright)", flexShrink: 0 }} title={row.note}>
        {row.label} <span style={{ color: "var(--fg-dim)", fontSize: 10 }}>({row.note})</span>
      </span>
      <select value={val} onChange={(e) => onChange(e.target.value)} style={selectStyle}>
        <option value="">— Varsayılan (katman) —</option>
        <optgroup label={localOptions.length === 0 ? "Magnitude (Lokal · canlı liste yok)" : "Magnitude (Lokal)"}>
          {localOptions.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </optgroup>
        <OllamaOptGroup live={ollamaLive} selected={val} />
        <optgroup label="Claude (Uzak)">
          {claudeOnly.map((m) => (
            <option key={m.id} value={m.id}>
              {m.display_name || m.id}
            </option>
          ))}
        </optgroup>
        {!inList && (
          <option value={val}>
            {val} {looksLikeMagnitudeId(val, liveState) ? "(listede görülmedi)" : "(kayıtlı)"}
          </option>
        )}
      </select>
    </div>
  );
}

/**
 * Rol / iş sınıfı / plan modeli seçicilerindeki Magnitude grubu. Seçenekler yalnız canlı Magnitude listesinden gelir.
 * Kayıtlı değer bir Magnitude kimliğiyse ve canlı listede yoksa yalnız o değer "(listede görülmedi)" ile gösterilir.
 */
export function MagnitudeOptGroup({
  live,
  selected,
}: {
  live: MagnitudeModelsState | null;
  selected?: string;
}) {
  const options = liveMagnitudeOptions(live);
  const sel = selected ?? "";
  const showSaved = sel !== "" && !options.some((m) => m.id === sel) && looksLikeMagnitudeId(sel, live);
  return (
    <optgroup label={options.length === 0 ? "Magnitude (Lokal · canlı liste yok)" : "Magnitude (Lokal)"}>
      {options.map((m) => (
        <option key={m.id} value={m.id}>
          {m.label}
        </option>
      ))}
      {showSaved && (
        <option value={sel}>{sel} (listede görülmedi)</option>
      )}
    </optgroup>
  );
}

/** Ümit 2026-12-20: Ollama model kimliği öneki (orkestratördeki `OLLAMA_MODEL_PREFIX` ile aynı). */
export const OLLAMA_ID_PREFIX = "ollama:";

/** Canlı Ollama listesinden seçenekler: değer `ollama:<ad>`. */
export function liveOllamaOptions(live: OllamaModelsState | null | undefined): Array<{ id: string; label: string }> {
  if (!live || !live.ok) return [];
  return live.models.map((m) => ({ id: OLLAMA_ID_PREFIX + m.name, label: m.name }));
}

/**
 * Seçicilerdeki Ollama grubu. Seçenekler yalnız canlı Ollama listesinden gelir; kayıtlı Ollama değeri listede yoksa
 * "(listede görülmedi)" ile korunur.
 */
export function OllamaOptGroup({ live, selected }: { live: OllamaModelsState | null | undefined; selected?: string }) {
  const options = liveOllamaOptions(live);
  const sel = selected ?? "";
  const showSaved = sel.startsWith(OLLAMA_ID_PREFIX) && !options.some((m) => m.id === sel);
  return (
    <optgroup label={options.length === 0 ? "Ollama (Lokal · canlı liste yok)" : "Ollama (Lokal)"}>
      {options.map((m) => (
        <option key={m.id} value={m.id}>
          {m.label}
        </option>
      ))}
      {showSaved && <option value={sel}>{sel.slice(OLLAMA_ID_PREFIX.length)} (listede görülmedi)</option>}
    </optgroup>
  );
}

/** Ümit 2026-12-20: yerel gruplar birlikte (Magnitude + Ollama); rol, katman ve plan seçicileri kullanır. */
export function LocalOptGroups({
  magnitude,
  ollama,
  selected,
}: {
  magnitude: MagnitudeModelsState | null;
  ollama: OllamaModelsState | null | undefined;
  selected?: string;
}) {
  return (
    <>
      <MagnitudeOptGroup live={magnitude} selected={selected} />
      <OllamaOptGroup live={ollama} selected={selected} />
    </>
  );
}

export const DEFAULT_MAGNITUDE_UI_CONFIG: MagnitudeConfig = {
  enabled: true,
  url: "http://127.0.0.1:10100",
  n_ctx: 16384,
  unload_on_phase_change: true,
};

export function useMagnitudeDraft(
  currentPhaseModels: PhaseModels | undefined,
  currentMagnitude: MagnitudeConfig | undefined,
) {
  const [phaseModelsSel, setPhaseModelsSel] = useState<PhaseModels>(currentPhaseModels ?? {});
  const [magnitudeSel, setMagnitudeSel] = useState<MagnitudeConfig>(
    currentMagnitude ?? DEFAULT_MAGNITUDE_UI_CONFIG,
  );
  useEffect(() => {
    if (currentPhaseModels) setPhaseModelsSel(currentPhaseModels);
  }, [currentPhaseModels]);
  useEffect(() => {
    if (currentMagnitude) setMagnitudeSel(currentMagnitude);
  }, [currentMagnitude]);
  const setPhaseModel = (k: keyof PhaseModels, v: string) =>
    setPhaseModelsSel((prev) => ({ ...prev, [k]: v || undefined }));
  return { phaseModelsSel, setPhaseModelsSel, magnitudeSel, setMagnitudeSel, setPhaseModel };
}

/**
 * "Magnitude Lokal Takım Varsayılanlarını Uygula": takım eşlemesi yalnız canlı listede gerçekten bulunan modellerle
 * uygulanır (kimlik ya da ad eşleşmesi). Canlı listede olmayan model için null döner; çağıran o alanı değiştirmez.
 */
export function buildMagnitudeTeamDefaults(live: MagnitudeModelsState | null) {
  const models = live?.ok ? live.models : [];
  const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const resolve = (teamId: string): string | null => {
    const exact = models.find((m) => m.id === teamId);
    if (exact) return exact.id;
    const file = norm((teamId.split("/").filter(Boolean).pop() ?? teamId).replace(/\.gguf$/i, ""));
    const byName = models.find((m) => norm(m.id) === norm(teamId) || (file !== "" && norm(m.name ?? "").includes(file)));
    return byName?.id ?? null;
  };
  const phaseModels: PhaseModels = {};
  for (const [k, v] of Object.entries(DEFAULT_PHASE_MODELS) as Array<[keyof PhaseModels, string]>) {
    const hit = v ? resolve(v) : null;
    if (hit) phaseModels[k] = hit;
  }
  return {
    available: models.length > 0,
    phaseModels,
    translator: resolve(MAGNITUDE_TEAM.E4B),
    main: resolve(MAGNITUDE_TEAM.CODER_V1),
    orchestrator: resolve(MAGNITUDE_TEAM.E4B),
    planModel: resolve(MAGNITUDE_TEAM.E4B),
    tiers: { strong: resolve(MAGNITUDE_TEAM.AGENTIC_V2), balanced: resolve(MAGNITUDE_TEAM.CODER_V1) },
  };
}

export function useAppMagnitudeState() {
  const [currentPhaseModels, setCurrentPhaseModels] = useState<PhaseModels>({});
  const [currentMagnitude, setCurrentMagnitude] = useState<MagnitudeConfig>(DEFAULT_MAGNITUDE_UI_CONFIG);
  const [magnitudeModels, setMagnitudeModels] = useState<MagnitudeModelsState | null>(null);
  return {
    currentPhaseModels,
    setCurrentPhaseModels,
    currentMagnitude,
    setCurrentMagnitude,
    magnitudeModels,
    setMagnitudeModels,
  };
}
