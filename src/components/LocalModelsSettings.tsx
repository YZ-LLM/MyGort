import { useEffect, useState } from "react";
import { SplashCard } from "./SplashCard";
import { LlmAdvisorPanel, type LlmAdviceState } from "./LlmAdvisorPanel";
// LocalModelsSettings — yerel model (Ollama) ayarları + Faz Bazlı Model Seçimi + LLM önerisi.
// Ümit 2026-12-20: Magnitude kaldırıldı; bu dosya MagnitudeSettings.tsx'in yerine geçer.

import type { CSSProperties } from "react";
import type {
  LocalModelsConfig,
  ModelInfo,
  OllamaModelsState,
  PhaseModels,
} from "../types/events";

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

interface Props {
  config: LocalModelsConfig;
  phaseModels: PhaseModels;
  claudeModels: ModelInfo[];
  onChangeConfig: (next: LocalModelsConfig) => void;
  onChangePhaseModel: (phaseKey: keyof PhaseModels, modelId: string) => void;
  /** Ümit 2026-12-20: canlı Ollama listesi ve yenileme (faz seçicilerinde Ollama grubu). */
  ollamaLive?: OllamaModelsState | null;
  onRefreshOllama?: (url: string) => void;
  onInstallSplash?: () => void;
  /** Ollama adresi (tek kaynak: ayarlardaki `ollama_url`) ve kaydı. */
  ollamaUrl?: string | null;
  onSaveOllamaUrl?: (url: string) => void;
  llmAdvice?: LlmAdviceState;
  onRunLlmAdvisor?: () => void;
  onPickLlmAdvice?: (phase: keyof PhaseModels, id: string | undefined) => void;
  onApplyLlmAdvice?: () => void;
  onRepickLlmAdvice?: () => void;
  /** Hangi sekmenin parçası çizilir: yerel sunucular, faz seçimi ya da LLM önerisi. */
  section: "local" | "phases" | "advisor";
}

export function LocalModelsSettings({
  section,
  config,
  phaseModels,
  claudeModels,
  onChangeConfig,
  onChangePhaseModel,
  ollamaLive,
  onRefreshOllama,
  onInstallSplash,
  ollamaUrl,
  onSaveOllamaUrl,
  llmAdvice,
  onRunLlmAdvisor,
  onPickLlmAdvice,
  onApplyLlmAdvice,
  onRepickLlmAdvice,
}: Props) {
  useEffect(() => {
    // Adres gelince (açılışta ve her kayıttan sonra) Ollama listesi bir kez istenir.
    if (ollamaUrl) onRefreshOllama?.(ollamaUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ollamaUrl]);
  const claudeOnly = claudeModels.filter((m) => !m.id.startsWith("hf:") && !m.id.startsWith("local:"));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {section === "advisor" && onRunLlmAdvisor && onPickLlmAdvice && onApplyLlmAdvice && (
        <LlmAdvisorPanel state={llmAdvice ?? { status: "idle" }} onRun={onRunLlmAdvisor} onPick={onPickLlmAdvice} onApply={onApplyLlmAdvice} onRepick={onRepickLlmAdvice} closedModels={claudeOnly} saved={phaseModels} />
      )}
      {section === "local" && ollamaUrl && onSaveOllamaUrl && (
        <OllamaServerCard
          url={ollamaUrl}
          live={ollamaLive ?? null}
          onSave={onSaveOllamaUrl}
          onRefresh={(u) => onRefreshOllama?.(u)}
          config={config}
          onChangeConfig={onChangeConfig}
        />
      )}
      {section === "local" && <SplashCard splash={ollamaLive?.splash} onInstall={onInstallSplash} />}
      {section === "phases" && <div style={boxStyle}>
        <span style={{ fontSize: 12, fontWeight: 600, color: "var(--fg-bright)" }}>
          Faz Bazlı Model Seçimi (Faz 0–17)
        </span>
        <span style={{ fontSize: 11, color: "var(--fg-dim)" }}>
          Her faz için Ollama ya da (Mac'te) Splash yerel modeli veya Claude modeli seçilebilir. Faz 6 (UI İnceleme) doğrudan model çağırmaz.
        </span>
        <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
          {PHASE_ROWS.map((row) => (
            <PhaseModelRow
              key={row.key}
              row={row}
              value={phaseModels[row.key] ?? ""}
              ollamaLive={ollamaLive}
              claudeOnly={claudeOnly}
              onChange={(id) => onChangePhaseModel(row.key, id)}
            />
          ))}
          <div style={{ fontSize: 10, color: "var(--fg-dim)", paddingTop: 4 }}>
            Faz 6 · UI İnceleme — doğrudan model çağırmaz (kullanıcı kararını bekler).
          </div>
        </div>
      </div>}
    </div>
  );
}

/**
 * Ollama sunucusu: adres (kaydedilir), bağlantı durumu, yenileme, bağlam uzunluğu ve faz geçişinde boşaltma.
 * MyGort açılışta Ollama'yı bu adresle ve bu bağlamla başlatır.
 */
function OllamaServerCard({
  url,
  live,
  onSave,
  onRefresh,
  config,
  onChangeConfig,
}: {
  url: string;
  live: OllamaModelsState | null;
  onSave: (url: string) => void;
  onRefresh: (url: string) => void;
  config: LocalModelsConfig;
  onChangeConfig: (next: LocalModelsConfig) => void;
}) {
  const [draft, setDraft] = useState(url);
  useEffect(() => setDraft(url), [url]);
  const status = live === null ? "denetleniyor…" : live.ok ? `Bağlı (${live.models.length} model)` : `Bağlanamadı: ${live.error ?? "bilinmeyen hata"}`;
  return (
    <div style={boxStyle}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: "var(--fg-bright)" }}>Ollama</span>
        <span style={{ fontSize: 11, color: live?.ok ? "var(--success, #3fb950)" : "var(--fg-dim)" }}>{status}</span>
      </div>
      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11 }}>
        <span style={{ width: 96, color: "var(--fg-dim)" }}>Sunucu adresi</span>
        <input value={draft} onChange={(e) => setDraft(e.target.value)} style={{ flex: 1, fontFamily: "var(--font-mono)", fontSize: 12 }} />
        <button type="button" style={btnStyle} disabled={draft.trim() === url} onClick={() => onSave(draft.trim())}>
          Kaydet
        </button>
        <button type="button" style={btnStyle} onClick={() => onRefresh(url)}>
          Yenile
        </button>
      </label>
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <span style={{ fontSize: 11, width: 96, color: "var(--fg-dim)" }}>Bağlam (token)</span>
        <select
          value={String(config.n_ctx)}
          onChange={(e) => {
            const v = e.target.value;
            onChangeConfig({ ...config, n_ctx: v === "auto" ? "auto" : (Number(v) as LocalModelsConfig["n_ctx"]) });
          }}
          style={selectStyle}
        >
          <option value="8192">8192 (en düşük bellek)</option>
          <option value="16384">16384 (önerilen · 16 GB Mac)</option>
          <option value="32768">32768</option>
          <option value="65536">65536</option>
          <option value="auto">auto (16384)</option>
        </select>
      </div>
      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--fg-bright)", cursor: "pointer" }}>
        <input
          type="checkbox"
          checked={config.unload_on_phase_change}
          onChange={(e) => onChangeConfig({ ...config, unload_on_phase_change: e.target.checked })}
        />
        <span>Faz geçişinde modeli bellekten boşalt</span>
      </label>
      <span style={{ fontSize: 10, color: "var(--fg-dim)" }}>
        Aynı anda yalnız bir yerel model yüklenir; başka modele geçerken öncekisi boşaltılır. Bağlam değişikliği MyGort yeniden açılınca geçerli olur.
      </span>
    </div>
  );
}

/** Faz bazlı seçimin bir satırı: Ollama ve Claude grupları; kayıtlı değer listelerde yoksa korunur. */
function PhaseModelRow({
  row,
  value: val,
  ollamaLive,
  claudeOnly,
  onChange,
}: {
  row: { key: string; label: string; note: string };
  value: string;
  ollamaLive?: OllamaModelsState | null;
  claudeOnly: ModelInfo[];
  onChange: (modelId: string) => void;
}) {
  const inList =
    val === "" ||
    val.startsWith(OLLAMA_ID_PREFIX) ||
    claudeOnly.some((m) => m.id === val);
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <span style={{ fontSize: 11, width: 196, color: "var(--fg-bright)", flexShrink: 0 }} title={row.note}>
        {row.label} <span style={{ color: "var(--fg-dim)", fontSize: 10 }}>({row.note})</span>
      </span>
      <select value={val} onChange={(e) => onChange(e.target.value)} style={selectStyle}>
        <option value="">— Varsayılan (katman) —</option>
        <LocalOptGroups ollama={ollamaLive} selected={val} />
        <optgroup label="Claude (Uzak)">
          {claudeOnly.map((m) => (
            <option key={m.id} value={m.id}>
              {m.display_name || m.id}
            </option>
          ))}
        </optgroup>
        {!inList && (
          <option value={val}>
            {val} (kayıtlı)
          </option>
        )}
      </select>
    </div>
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

/** Splash model kimliği öneki (orkestratördeki `SPLASH_MODEL_PREFIX` ile aynı). */
export const SPLASH_ID_PREFIX = "splash:";

/** Seçicilerdeki Splash grubu: kurulu Splash'ın bu Mac'e uyan modelleri; kayıtlı değer listede yoksa korunur. */
export function SplashOptGroup({ live, selected }: { live: OllamaModelsState | null | undefined; selected?: string }) {
  const models = live?.splash?.installed ? live.splash.models : [];
  const sel = selected ?? "";
  const showSaved = sel.startsWith(SPLASH_ID_PREFIX) && !models.some((m) => m.id === sel);
  if (models.length === 0 && !showSaved) return null;
  return (
    <optgroup label="Splash (Lokal · Mac)">
      {models.map((m) => (
        <option key={m.id} value={m.id} title={m.note}>
          {m.label}
        </option>
      ))}
      {showSaved && <option value={sel}>{sel.slice(SPLASH_ID_PREFIX.length)} (listede görülmedi)</option>}
    </optgroup>
  );
}

/** Ümit 2026-12-20: yerel gruplar (Ollama ve Mac'te Splash); rol, katman ve plan seçicileri kullanır. */
export function LocalOptGroups({ ollama, selected }: { ollama: OllamaModelsState | null | undefined; selected?: string }) {
  return (
    <>
      <OllamaOptGroup live={ollama} selected={selected} />
      <SplashOptGroup live={ollama} selected={selected} />
    </>
  );
}

export const DEFAULT_LOCAL_MODELS_UI_CONFIG: LocalModelsConfig = {
  n_ctx: 16384,
  unload_on_phase_change: true,
};

export function useLocalModelsDraft(
  currentPhaseModels: PhaseModels | undefined,
  currentLocalModels: LocalModelsConfig | undefined,
) {
  const [phaseModelsSel, setPhaseModelsSel] = useState<PhaseModels>(currentPhaseModels ?? {});
  const [localModelsSel, setLocalModelsSel] = useState<LocalModelsConfig>(currentLocalModels ?? DEFAULT_LOCAL_MODELS_UI_CONFIG);
  useEffect(() => {
    if (currentPhaseModels) setPhaseModelsSel(currentPhaseModels);
  }, [currentPhaseModels]);
  useEffect(() => {
    if (currentLocalModels) setLocalModelsSel(currentLocalModels);
  }, [currentLocalModels]);
  const setPhaseModel = (k: keyof PhaseModels, v: string) =>
    setPhaseModelsSel((prev) => ({ ...prev, [k]: v || undefined }));
  return { phaseModelsSel, setPhaseModelsSel, localModelsSel, setLocalModelsSel, setPhaseModel };
}

export function useAppLocalModelsState() {
  const [currentPhaseModels, setCurrentPhaseModels] = useState<PhaseModels>({});
  const [currentLocalModels, setCurrentLocalModels] = useState<LocalModelsConfig>(DEFAULT_LOCAL_MODELS_UI_CONFIG);
  return { currentPhaseModels, setCurrentPhaseModels, currentLocalModels, setCurrentLocalModels };
}
