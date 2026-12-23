import { useEffect, useRef, useState } from "react";
import { LLAMA_ID_PREFIX, sendLlamaCommand, useLlamaLink } from "./llamaLink";
import type { LlamaModelsState, TeamModels } from "../types/events";
import { SplashCard } from "./SplashCard";
import { LlmAdvisorPanel, type LlmAdviceState } from "./LlmAdvisorPanel";
// LocalModelsSettings — yerel model (Ollama) ayarları + Faz Bazlı Model Seçimi + LLM önerisi.
// Ümit 2026-12-20: Magnitude kaldırıldı; bu dosya MagnitudeSettings.tsx'in yerine geçer.

import { Chip, Field, Hint, Notice, Section, ToggleCard } from "./SettingsUi";
import type {
  AdvicePicks,
  AdviceStepKey,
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

interface Props {
  config: LocalModelsConfig;
  phaseModels: PhaseModels;
  /** Faz → yedek model (asıl model açılmazsa ya da ilk denemesi geçmezse). */
  backups?: PhaseModels;
  onChangeBackup?: (phaseKey: keyof PhaseModels, modelId: string) => void;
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
  onPickLlmAdvice?: (phase: AdviceStepKey, id: string | undefined) => void;
  /** Rollerin kayıtlı ayarı (LLM önerisinde seçilmeyen rol "eski ayar kalır"). */
  savedRoles?: AdvicePicks;
  onApplyLlmAdvice?: () => void;
  onRepickLlmAdvice?: () => void;
  /** Hangi sekmenin parçası çizilir: yerel sunucular, faz seçimi ya da LLM önerisi. */
  section: "local" | "phases" | "advisor";
}

export function LocalModelsSettings({
  section,
  config,
  phaseModels,
  backups,
  onChangeBackup,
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
  savedRoles,
}: Props) {
  useEffect(() => {
    // Adres gelince (açılışta ve her kayıttan sonra) Ollama listesi bir kez istenir.
    if (ollamaUrl) onRefreshOllama?.(ollamaUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ollamaUrl]);
  const claudeOnly = claudeModels.filter((m) => !m.id.startsWith("hf:") && !m.id.startsWith("local:"));
  const passive = config.enabled === false;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {section === "local" && <LocalModelsSwitch config={config} onChangeConfig={onChangeConfig} />}
      {section === "advisor" && onRunLlmAdvisor && onPickLlmAdvice && onApplyLlmAdvice && (
        <LlmAdvisorPanel state={llmAdvice ?? { status: "idle" }} onRun={onRunLlmAdvisor} onPick={onPickLlmAdvice} onApply={onApplyLlmAdvice} onRepick={onRepickLlmAdvice} closedModels={claudeOnly} saved={{ ...phaseModels, ...savedRoles }} />
      )}
      {section === "local" && ollamaUrl && onSaveOllamaUrl && (
        <div style={passive ? { opacity: 0.55 } : undefined} aria-disabled={passive || undefined}>
        <OllamaServerCard
          url={ollamaUrl}
          live={ollamaLive ?? null}
          onSave={onSaveOllamaUrl}
          onRefresh={(u) => onRefreshOllama?.(u)}
          config={config}
          onChangeConfig={onChangeConfig}
        />
        </div>
      )}
      {section === "local" && (
        <div style={passive ? { opacity: 0.55 } : undefined}>
          <SplashCard splash={ollamaLive?.splash} onInstall={onInstallSplash} />
        </div>
      )}
      {section === "local" && (
        <div style={passive ? { opacity: 0.55 } : undefined} aria-disabled={passive || undefined}>
          <LlamaServerCard />
        </div>
      )}
      {section === "phases" && passive && (
        <Notice tone="warn" icon="⏸️">
          Yerel modeller Pasif: yerel (Ollama / Splash / llama.cpp) seçili fazlar şimdilik bulut (Claude) varsayılan modeliyle çalışır. Kayıtlı seçimler silinmez; Yerel modeller sekmesinden yeniden Aktif yapılınca geri gelir.
        </Notice>
      )}
      {section === "phases" && (
        <Section icon="🧩" title="Faz bazlı model seçimi (Faz 0–17)" desc="Her faz için Ollama ya da (Mac'te) Splash yerel modeli veya Claude modeli seçilebilir. Boş bırakılan faz katmanının modelini kullanır.">
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(520px, 1fr))", gap: "10px 24px" }}>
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
          </div>
          <Hint>Faz 6 · UI İnceleme doğrudan model çağırmaz (kullanıcı kararını bekler).</Hint>
        </Section>
      )}
      {section === "phases" && onChangeBackup && (
        <Section icon="🔁" title="Yedek modeller" desc="Asıl model açılmazsa ya da ilk denemesi denetimden geçmezse fazı o istekte yedek model yapar. Yedek de geçemezse iş durur. Boş bırakılan fazda yedek yoktur.">
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(520px, 1fr))", gap: "10px 24px" }}>
            {PHASE_ROWS.map((row) => (
              <PhaseModelRow
                key={row.key}
                row={{ ...row, note: "yedek" }}
                emptyLabel="— Yedek yok —"
                value={backups?.[row.key] ?? ""}
                ollamaLive={ollamaLive}
                claudeOnly={claudeOnly}
                onChange={(id) => onChangeBackup(row.key, id)}
              />
            ))}
          </div>
        </Section>
      )}
    </div>
  );
}

/**
 * Ümit 2026-12-21: Yerel modeller sekmesinin başındaki Aktif / Pasif anahtarı. Pasifken kayıtlı Ollama adresi ve faz
 * seçimleri silinmez; yalnız çalışma anında yerel modeller kullanılmaz. Değişiklik "Modelleri Kaydet" ile yazılır.
 */
function LocalModelsSwitch({
  config,
  onChangeConfig,
}: {
  config: LocalModelsConfig;
  onChangeConfig: (next: LocalModelsConfig) => void;
}) {
  const active = config.enabled !== false;
  return (
    <ToggleCard
      icon="💻"
      title={
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
          Yerel modeller <Chip tone={active ? "success" : "warn"}>{active ? "Aktif" : "Pasif"}</Chip>
        </span>
      }
      desc={
        active
          ? "Yerel modeller (Ollama, Mac'te Splash ve llama.cpp) kullanılır. Pasif yaparsan yerel seçili işler bulut (Claude) varsayılan modeliyle çalışır; kayıtlı adres ve seçimler silinmez."
          : "Yerel modeller kullanılmıyor: yerel seçili fazlar, roller ve çevirmen bulut (Claude) varsayılan modeliyle çalışır. Kayıtlı Ollama adresi ve model seçimleri korunur."
      }
      checked={active}
      onChange={(v) => onChangeConfig({ ...config, enabled: v })}
      testId="local-models-enabled"
    />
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
  return (
    <Section
      icon="🦙"
      title="Ollama"
      desc="MyGort açılışta Ollama'yı bu adresle ve bu bağlamla başlatır. Aynı anda yalnız bir yerel model yüklenir; başka modele geçerken öncekisi boşaltılır."
      actions={<Chip tone={live === null ? "neutral" : live.ok ? "success" : "error"}>{live === null ? "denetleniyor…" : live.ok ? `● Bağlı · ${live.models.length} model` : "● Bağlanamadı"}</Chip>}
    >
      {live && !live.ok && <Hint style={{ color: "var(--error)" }}>Bağlanamadı: {live.error ?? "bilinmeyen hata"}</Hint>}
      <Field label="Sunucu adresi">
        <div style={{ display: "flex", gap: 8 }}>
          <input className="mg-mono" value={draft} onChange={(e) => setDraft(e.target.value)} style={{ flex: 1 }} />
          <button type="button" disabled={draft.trim() === url} onClick={() => onSave(draft.trim())}>
            Kaydet
          </button>
          <button type="button" onClick={() => onRefresh(url)}>
            ↻ Yenile
          </button>
        </div>
      </Field>
      <Field label="Bağlam (token)" hint="Bağlam değişikliği MyGort yeniden açılınca geçerli olur.">
        <select
          value={String(config.n_ctx)}
          onChange={(e) => {
            const v = e.target.value;
            onChangeConfig({ ...config, n_ctx: v === "auto" ? "auto" : (Number(v) as LocalModelsConfig["n_ctx"]) });
          }}
        >
          <option value="8192">8192 (en düşük bellek)</option>
          <option value="16384">16384 (önerilen · 16 GB Mac)</option>
          <option value="32768">32768</option>
          <option value="65536">65536</option>
          <option value="auto">auto (16384)</option>
        </select>
      </Field>
      <ToggleCard
        icon="💻"
        title="Bu bilgisayarda çalıştır"
        desc="Kapalıyken MyGort bu bilgisayarda hiçbir yerel model açmaz, indirmez, çalıştırıcı kurmaz. Başka bilgisayardaki Ollama ve llama.cpp kullanılmaya devam eder."
        checked={config.this_computer !== false}
        onChange={(v) => onChangeConfig({ ...config, this_computer: v })}
      />
      <ToggleCard
        icon="🧹"
        title="Faz geçişinde modeli bellekten boşalt"
        desc="Faz bitince yerel model bellekten çıkarılır; bellek öteki işlere kalır."
        checked={config.unload_on_phase_change}
        onChange={(v) => onChangeConfig({ ...config, unload_on_phase_change: v })}
      />
    </Section>
  );
}

/**
 * Ümit 2026-12-21: llama.cpp (llama-server) sunucusu: adres (llama_url), bağlantı durumu, model listesi ve yenileme.
 * llama-server'ı kullanıcı başlatır; MyGort yalnız bağlanır. Adres karttaki "Kaydet" ile ya da "Modelleri Kaydet" ile yazılır.
 */
function LlamaServerCard() {
  const { url, live } = useLlamaLink();
  const saved = url ?? "";
  const [draft, setDraft] = useState(saved);
  const draftRef = useRef(draft);
  const savedRef = useRef(saved);
  draftRef.current = draft;
  savedRef.current = saved;
  useEffect(() => setDraft(saved), [saved]);
  const save = (u: string) => {
    void sendLlamaCommand({ kind: "save_llama_url", data: { url: u } }).catch(() => undefined);
  };
  useEffect(() => {
    // "Modelleri Kaydet" düğmesine basılınca değişmiş llama.cpp adresi de kaydedilir (düğme Settings'te).
    const onClick = (e: MouseEvent) => {
      const btn = (e.target as HTMLElement | null)?.closest?.("button");
      if (!btn || !(btn.textContent ?? "").includes("Modelleri Kaydet")) return;
      const d = draftRef.current.trim().replace(/\/+$/, "");
      if (d && d !== savedRef.current) save(d);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);
  const trimmed = draft.trim().replace(/\/+$/, "");
  const status =
    live === null ? (
      <Chip tone="neutral">denetleniyor…</Chip>
    ) : live.ok && live.status ? (
      <Chip tone="success">● {live.status}</Chip>
    ) : live.ok ? (
      <Chip tone="success">● Bağlı · {live.models.length} model</Chip>
    ) : (
      <Chip tone="error">● Bağlanamadı</Chip>
    );
  return (
    <Section
      icon="🦙"
      title="llama.cpp (llama-server)"
      desc="llama.cpp modelleri ~/models altındaki GGUF dosyalarından listelenir. Sırası gelen llama.cpp modeli için MyGort llama-server'ı SSH ile kendisi başlatır; Ollama modeline geçilince durdurur ve belleği boşaltır."
      actions={status}
    >
      {live && !live.ok && <Hint style={{ color: "var(--error)" }}>Bağlanamadı ({live.url}): {live.error ?? "bilinmeyen hata"}</Hint>}
      <Field label="Sunucu adresi" hint="Örnek: http://192.168.1.172:8080. &quot;Kaydet&quot; ya da &quot;Modelleri Kaydet&quot; ile yazılır.">
        <div style={{ display: "flex", gap: 8 }}>
          <input
            className="mg-mono"
            value={draft}
            placeholder="http://192.168.1.172:8080"
            onChange={(e) => setDraft(e.target.value)}
            style={{ flex: 1 }}
            data-testid="llama-url"
          />
          <button type="button" disabled={trimmed === "" || trimmed === saved} onClick={() => save(trimmed)}>
            Kaydet
          </button>
          <button
            type="button"
            onClick={() => void sendLlamaCommand({ kind: "list_llama_models", data: trimmed ? { url: trimmed } : undefined }).catch(() => undefined)}
          >
            ↻ Modelleri yenile
          </button>
        </div>
      </Field>
      {live?.ok && live.models.length > 0 && (
        <Hint>
          Modeller: {live.models.map((m) => m.name).join(", ")}. Faz modelleri, Modeller ve Çevirmen seçicilerinde "llama.cpp (Lokal)" grubunda seçilir.
        </Hint>
      )}
      {live?.ok && live.models.length === 0 && <Hint>llama-server bağlı ama model bildirmedi.</Hint>}
    </Section>
  );
}

/** Faz bazlı seçimin bir satırı: Ollama ve Claude grupları; kayıtlı değer listelerde yoksa korunur. */
function PhaseModelRow({
  row,
  emptyLabel = "— Varsayılan (katman) —",
  value: val,
  ollamaLive,
  claudeOnly,
  onChange,
}: {
  row: { key: string; label: string; note: string };
  emptyLabel?: string;
  value: string;
  ollamaLive?: OllamaModelsState | null;
  claudeOnly: ModelInfo[];
  onChange: (modelId: string) => void;
}) {
  const inList =
    val === "" ||
    val.startsWith(OLLAMA_ID_PREFIX) ||
    val.startsWith(SPLASH_ID_PREFIX) ||
    val.startsWith(LLAMA_ID_PREFIX) ||
    claudeOnly.some((m) => m.id === val);
  return (
    <div style={{ display: "grid", gridTemplateColumns: "220px 1fr", gap: 12, alignItems: "center" }}>
      <span style={{ display: "flex", flexDirection: "column", gap: 2 }} title={row.note}>
        <span style={{ fontSize: 14, color: "var(--fg-bright)" }}>{row.label}</span>
        <span className="mg-hint" style={{ fontSize: 12 }}>{row.note}</span>
      </span>
      <select className="mg-mono" value={val} onChange={(e) => onChange(e.target.value)} style={{ minWidth: 0, color: val ? "var(--fg-bright)" : "var(--fg-dim)" }}>
        <option value="">{emptyLabel}</option>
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
  const llama = useLlamaLink();
  return (
    <>
      <OllamaOptGroup live={ollama} selected={selected} />
      <SplashOptGroup live={ollama} selected={selected} />
      <LlamaOptGroup live={llama.live} selected={selected} />
    </>
  );
}

/** Boş bırakılabilen tek model seçicisi (plan modeli, güvenlikte ikinci göz): boş = varsayılan davranış. */
export function OptionalModelField({ label, hint, value, onChange, testId, ollama, claude }: { label: string; hint: string; value: string; onChange: (v: string) => void; testId: string; ollama: OllamaModelsState | null | undefined; claude: ReadonlyArray<{ id: string; display_name?: string }> }) {
  return (
    <Field label={label} hint={hint}>
      <select className="mg-mono" value={value} onChange={(e) => onChange(e.target.value)} data-testid={testId}>
        <option value="">— varsayılan —</option>
        <LocalOptGroups ollama={ollama} selected={value} />
        <optgroup label="Claude (Anthropic)">
          {claude.map((m) => (
            <option key={m.id} value={m.id}>
              {m.display_name || m.id}
            </option>
          ))}
        </optgroup>
      </select>
    </Field>
  );
}

/** Seçicilerdeki llama.cpp grubu. Kayıtlı llama.cpp değeri listede yoksa "(listede görülmedi)" ile korunur. */
export function LlamaOptGroup({ live, selected }: { live: LlamaModelsState | null | undefined; selected?: string }) {
  const options = live && live.ok ? live.models.map((m) => ({ id: LLAMA_ID_PREFIX + m.name, label: m.name })) : [];
  const sel = selected ?? "";
  const showSaved = sel.startsWith(LLAMA_ID_PREFIX) && !options.some((m) => m.id === sel);
  if (options.length === 0 && !showSaved) return null;
  return (
    <optgroup label="llama.cpp (Lokal)">
      {options.map((m) => (
        <option key={m.id} value={m.id} title={m.label}>
          {m.label}
        </option>
      ))}
      {showSaved && <option value={sel}>{sel.slice(LLAMA_ID_PREFIX.length)} (listede görülmedi)</option>}
    </optgroup>
  );
}

export const DEFAULT_LOCAL_MODELS_UI_CONFIG: LocalModelsConfig = {
  n_ctx: 16384,
  unload_on_phase_change: true,
  enabled: true,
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

export const NO_TEAM: TeamModels = { review_second_model: "", security_arbiter_model: "", phase_backups: {} };

/** Ayarlar taslağı: ikinci denetçi, hakem ve yedekler; kayıtlı değer gelince yenilenir. */
export function useTeamDraft(current: TeamModels | undefined) {
  const draft = useState<TeamModels>(current ?? NO_TEAM);
  const set = draft[1];
  useEffect(() => {
    if (current) set(current);
  }, [current, set]);
  return draft;
}

export function useAppLocalModelsState() {
  const [currentPhaseModels, setCurrentPhaseModels] = useState<PhaseModels>({});
  const [currentLocalModels, setCurrentLocalModels] = useState<LocalModelsConfig>(DEFAULT_LOCAL_MODELS_UI_CONFIG);
  return { currentPhaseModels, setCurrentPhaseModels, currentLocalModels, setCurrentLocalModels };
}
