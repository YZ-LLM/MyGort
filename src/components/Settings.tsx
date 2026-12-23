// Settings — ayarlar paneli. Tab'lar: Modeller, API Keys, Özellikler, Hakkında.

import { useEscapeToClose } from "../hooks/useDismissable";
import { useEffect, useMemo, useState } from "react";
import { t as i18nT } from "../i18n";
import type {
  ModelInfo,
  AgentBackend,
  AgentBackends,
  ModelTiers,
  DesignWorkflowMode,
  TierEffortMap,
  TierUltracodeMap,
  OllamaModelsState,
} from "../types/events";
import type { LlmAdviceState } from "./LlmAdvisorPanel";
import { LocalOptGroups, LocalModelsSettings, OptionalModelField, useLocalModelsDraft, useTeamDraft } from "./LocalModelsSettings";
import { Field, Hint, Notice, Section } from "./SettingsUi";
import { AboutTab, ApiKeysTab, FeaturesTab, useApiKeysDraft } from "./SettingsTabs";
import type { AdviceStepKey, LocalModelsConfig, PhaseModels, TeamModels } from "../types/events";

type Tab = "models" | "claude" | "local" | "phases" | "advisor" | "api_keys" | "features" | "about";
/** Model ayarı taşıyan sekmeler: hepsi aynı seçimleri paylaşır ve aynı "Modelleri Kaydet" düğmesini gösterir. */
const MODEL_TABS: readonly Tab[] = ["models", "claude", "local", "phases", "advisor"];

/** Sekme simgesi, grubu ve başlığın altındaki tek cümlelik açıklama. */
const TAB_INFO: Record<Tab, { icon: string; group: "models" | "general"; desc: string }> = {
  models: { icon: "🧠", group: "models", desc: "Rollerin, iş katmanlarının ve plan modelinin hangi modelle çalışacağı." },
  claude: { icon: "☁️", group: "models", desc: "Yalnız Claude modellerini etkileyen ayarlar: sağlayıcı, efor ve önbellek." },
  local: { icon: "💻", group: "models", desc: "Kendi bilgisayarındaki modeller: Ollama sunucusu, bağlam uzunluğu ve Mac'te Splash." },
  phases: { icon: "🧩", group: "models", desc: "Her fazın hangi modelle çalışacağı. Boş bırakılan faz katmanının modelini kullanır." },
  advisor: { icon: "🧭", group: "models", desc: "Bilgisayarını tarar ve her faz için ona sığan en iyi açık modelleri önerir." },
  api_keys: { icon: "🔑", group: "general", desc: "Anthropic API anahtarları. Zorunlu değil: anahtar yoksa abonelik kullanılır." },
  features: { icon: "⚙️", group: "general", desc: "Akıştaki isteğe bağlı özellikleri aç ya da kapat." },
  about: { icon: "ℹ️", group: "general", desc: "Sürüm, güncelleme ve kayıt dosyalarının yeri." },
};

/** Soldaki sekme menüsü: iki grup (modeller, genel). */
function SettingsNav({ tab, onTab }: { tab: Tab; onTab: (t: Tab) => void }) {
  const tabs = Object.keys(TAB_INFO) as Tab[];
  return (
    <nav className="mg-settings-nav" aria-label={i18nT("settings.title")}>
      <h2>{i18nT("settings.title")}</h2>
      {(["models", "general"] as const).map((g) => (
        <div key={g} style={{ display: "contents" }}>
          <div className="mg-nav-group">{g === "models" ? "Modeller" : "Genel"}</div>
          {tabs.filter((t) => TAB_INFO[t].group === g).map((t) => (
            <button key={t} type="button" className={`mg-nav-item${tab === t ? " is-active" : ""}`} onClick={() => onTab(t)}>
              <span className="mg-nav-icon">{TAB_INFO[t].icon}</span>
              {i18nT(`settings.tab.${t}`)}
            </button>
          ))}
        </div>
      ))}
    </nav>
  );
}

interface ModelsList {
  models: ModelInfo[];
  fetched_at: number;
  loading: boolean;
}

interface Props {
  open: boolean;
  initialTab?: Tab;
  /** Settings ekranı zorla açıldıysa (model selection missing gibi) kapatılamasın. */
  forceModelSetup?: boolean;
  currentSelected: { translator?: string; main?: string; orchestrator?: string } | null;
  modelsTranslator: ModelsList;
  modelsMain: ModelsList;
  onFetchModels: (which: "translator" | "main", force: boolean) => void;
  onSaveModels: (
    translator: string,
    main: string,
    orchestrator?: string,
    effort?: string,
    backends?: AgentBackends,
    modelTiers?: ModelTiers,
    designWorkflow?: DesignWorkflowMode,
    cacheTtl?: "5m" | "1h",
    opts?: {
      planModel?: string;
      securitySecondModel?: string; testReviewModel?: string; team?: TeamModels;
      /** Prompt 213: sınıf başına efor; boş metin o sınıfı temizler. */
      tierEffort?: TierEffortMap;
      /** Prompt 219: sınıf başına ultracode anahtarı; false o sınıfı kapatır. */
      tierUltracode?: TierUltracodeMap;
      /** Faz bazlı model seçimi. */
      phaseModels?: PhaseModels;
      /** Yerel model (Ollama) ayarları. */
      localModels?: LocalModelsConfig;
    },
  ) => void;
  /** v15.8: rol başına backend (api/cli) mevcut değerleri — seçiciler için. */
  currentBackends?: AgentBackends;
  onSaveApiKeys: (
    translator: string,
    main: string,
    orchestrator?: string,
  ) => void;
  onClose: () => void;
  savingModels: boolean;
  savingKeys: boolean;
  errorDetail?: string;
  /** v15.7 (2026-05-25): Feature flags */
  features?: {
    playwright_enabled: boolean;
    over_engineering_control?: boolean;
    advisor_enabled?: boolean;
    parallel_task_batching?: boolean;
    turkish?: boolean;
  };
  onSaveFeatures?: (features: {
    playwright_enabled?: boolean;
    over_engineering_control?: boolean;
    advisor_enabled?: boolean;
    parallel_task_batching?: boolean;
    turkish?: boolean;
  }) => void;
  /** Bağlam sadeleştirme doktoru: enjekte-bağlamı ölç + kesim öner (non-destructive; chat + .mygort raporu). */
  onRunContextTrim?: () => void;
  /** Ollama adresi ve Ollama'nın model listesi. */
  ollamaUrl?: string | null;
  ollamaModels?: OllamaModelsState | null;
  /** Ümit 2026-12-20: LLM önerisinin durumu ve düğmesi. */
  llmAdvice?: LlmAdviceState;
  onRunLlmAdvisor?: () => void;
  onPickLlmAdvice?: (phase: AdviceStepKey, id: string | undefined) => void;
  onApplyLlmAdvice?: () => void;
  onRepickLlmAdvice?: () => void;
  onSaveOllamaUrl?: (url: string) => void;
  onListOllamaModels?: (url: string) => void;
  onInstallSplash?: () => void;
  /** v15.8 (2026-05-30): Main model efor seçimi (CLI backend için). */
  effort?: string;
  /** v15.13 (auto-model): mevcut iş-seviyesi model katmanları (seçiciler için). */
  currentModelTiers?: ModelTiers;
  /** Plan modunda planı yazan model (boş = varsayılan). */
  currentPlanModel?: string;
  currentSecuritySecondModel?: string; currentTestReviewModel?: string; currentTeam?: TeamModels;
  /** Prompt 213: mevcut sınıf başına efor (güçlü, dengeli; boş = genel efor). */
  currentTierEffort?: TierEffortMap;
  /** Prompt 219: mevcut sınıf başına ultracode anahtarı (yalnız açık sınıflar). */
  currentTierUltracode?: TierUltracodeMap;
  /** v15.13: mevcut çok-ajanlı tasarım fan-out kapsamı. */
  currentDesignWorkflow?: DesignWorkflowMode;
  /** v15.13: mevcut Agent Teams müzakere opt-in. */
  /** v15.14 (F2): mevcut prompt cache ömrü (5m/1h). */
  currentCacheTtl?: "5m" | "1h";
  /** Faz bazlı model seçimi. */
  currentPhaseModels?: PhaseModels;
  /** Yerel model (Ollama) ayarları. */
  currentLocalModels?: LocalModelsConfig;
}

function ModelDropdown({
  label,
  selected,
  models,
  loading,
  onChange,
  onRefresh,
  ollamaLive = null,
  hint,
}: {
  label: string;
  hint?: string;
  selected: string | undefined;
  models: ModelInfo[];
  loading: boolean;
  onChange: (id: string) => void;
  onRefresh: () => void;
  /** Ümit 2026-12-20: canlı Ollama model listesi. */
  ollamaLive?: OllamaModelsState | null;
}) {
  // YZLLM 2026-06-16 ("merdiven kullanmıcaz"): model seçimi artık kullanıcıya AÇIK — picker kilidi kaldırıldı.
  // İş-türü hangi tier'ı kullanacağına karar verir (TASK_RELEVANCE), tier'ın modeli buradan seçilir (config kral).
  const count = loading ? "Modeller yükleniyor..." : models.length === 0 ? "Liste boş: ↻ butonuna bas" : `${models.length} Claude modeli · en yeni başta`;
  return (
    <Field label={label} hint={hint ? <>{hint} <span style={{ opacity: 0.7 }}>({count})</span></> : count}>
      <div style={{ display: "flex", gap: 8 }}>
        <select className="mg-mono" value={selected ?? ""} onChange={(e) => onChange(e.target.value)} disabled={loading} style={{ flex: 1, minWidth: 0 }}>
          {!selected && <option value="">— seçin —</option>}
          <LocalOptGroups ollama={ollamaLive} selected={selected} />
          <optgroup label="Claude (Anthropic)">
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.display_name} ({m.id})
              </option>
            ))}
          </optgroup>
        </select>
        <button type="button" onClick={onRefresh} disabled={loading} title="Modelleri yeniden çek">
          {loading ? "..." : "↻"}
        </button>
      </div>
    </Field>
  );
}

/**
 * 2026-06-11 (YZLLM): "tırmanılan ayarı göster orada" — escalation merdiveninde her iş-alanının (domain) o anki
 * model+efor basamağı read-only listelenir. Veri yoksa açıklayıcı not.
 */

export function Settings({
  open,
  initialTab = "models",
  forceModelSetup,
  currentSelected,
  modelsTranslator,
  modelsMain,
  onFetchModels,
  onSaveModels,
  onSaveApiKeys,
  onClose,
  savingModels,
  savingKeys,
  errorDetail,
  features,
  onSaveFeatures,
  onRunContextTrim,
  ollamaUrl,
  ollamaModels, llmAdvice, onRunLlmAdvisor, onPickLlmAdvice, onApplyLlmAdvice, onRepickLlmAdvice,
  onSaveOllamaUrl,
  onListOllamaModels, onInstallSplash,
  effort,
  currentModelTiers,
  currentPlanModel, currentSecuritySecondModel, currentTestReviewModel, currentTeam,
  currentTierEffort,
  currentTierUltracode,
  currentBackends,
  currentDesignWorkflow, currentCacheTtl,
  currentPhaseModels, currentLocalModels,
}: Props) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [translatorSel, setTranslatorSel] = useState<string>(
    currentSelected?.translator ?? "",
  );
  const [mainSel, setMainSel] = useState<string>(currentSelected?.main ?? "");
  // v15.5 Orkestrator agent — opsiyonel; boş bırakılırsa main model fallback.
  const [orchestratorSel, setOrchestratorSel] = useState<string>(
    currentSelected?.orchestrator ?? "",
  );
  // v15.8 (2026-05-30): Main model efor seçimi (CLI backend için).
  const [effortSel, setEffortSel] = useState<string>(effort ?? "max");
  // YZLLM 2026-06-12: "her zaman auto olsun." Default hepsi "auto" (sistem ulaşabildiğini çalıştırır;
  // CLI ile başlar, limit dolunca API'ye geçer). Kullanıcı yine de API/CLI'ye sabitleyebilir.
  const DEFAULT_BACKENDS: AgentBackends = {
    orchestrator: "auto",
    translator: "auto",
    main: "auto",
  };
  // Rol-başına Sağlayıcı combobox'ı: Otomatik/Claude API/Claude Abonelik (z.ai 2026-07-16'da kaldırıldı).
  const [backends, setBackends] = useState<AgentBackends>(currentBackends ?? DEFAULT_BACKENDS);
  const setBackend = (role: keyof AgentBackends, v: AgentBackend) =>
    setBackends((prev) => ({ ...prev, [role]: v }));
  // v15.13 (auto-model + çok-ajanlı tasarım): iş-seviyesi model katmanları + tasarım flag'leri.
  const [modelTiersSel, setModelTiersSel] = useState<ModelTiers>(currentModelTiers ?? {});
  const [planModelSel, setPlanModelSel] = useState<string>(currentPlanModel ?? "");
  const [secondEyeSel, setSecondEyeSel] = useState<string>(currentSecuritySecondModel ?? ""); const [testReviewSel, setTestReviewSel] = useState<string>(currentTestReviewModel ?? ""); const [teamSel, setTeamSel] = useTeamDraft(currentTeam);
  const setTier = (tier: keyof ModelTiers, v: string) =>
    setModelTiersSel((prev) => ({ ...prev, [tier]: v || undefined }));
  // Prompt 213: sınıf başına efor (yalnız güçlü ve dengeli); "" = genel efor.
  const [tierEffortSel, setTierEffortSel] = useState<TierEffortMap>(currentTierEffort ?? {});
  const setTierEffort = (tier: keyof TierEffortMap, v: string) =>
    setTierEffortSel((prev) => ({ ...prev, [tier]: v || undefined }));
  // Prompt 219: sınıf başına ultracode anahtarı (varsayılan kapalı).
  const [tierUltracodeSel, setTierUltracodeSel] = useState<TierUltracodeMap>(currentTierUltracode ?? {});
  const setTierUltracode = (tier: keyof TierUltracodeMap, on: boolean) =>
    setTierUltracodeSel((prev) => ({ ...prev, [tier]: on || undefined }));
  // SABİT (YZLLM 2026-06-22): bu 2 ayar kullanıcı-değiştirilemez (config read-force ezer). Setter YOK +
  // interaktif kontroller UI'dan kaldırıldı; değer yalnız onSaveModels'a (no-op) geçer. Default'lar = sabit değer.
  const [designWorkflowSel] = useState<DesignWorkflowMode>(currentDesignWorkflow ?? "create-only");
  // v15.14 (F2): prompt cache ömrü (5m/1h).
  const [cacheTtlSel, setCacheTtlSel] = useState<"5m" | "1h">(currentCacheTtl ?? "5m");
  const { phaseModelsSel, localModelsSel, setLocalModelsSel, setPhaseModel } = useLocalModelsDraft(currentPhaseModels, currentLocalModels);

  const keys = useApiKeysDraft();

  // Modeller tabı ilk açılıştaysa auto-fetch.
  useEffect(() => {
    if (!open) return;
    if (tab === "models") {
      if (modelsTranslator.models.length === 0 && !modelsTranslator.loading) {
        onFetchModels("translator", false);
      }
      if (modelsMain.models.length === 0 && !modelsMain.loading) {
        onFetchModels("main", false);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tab]);

  // Current selected değişince form state'i güncelle.
  useEffect(() => {
    setTranslatorSel(currentSelected?.translator ?? "");
    setMainSel(currentSelected?.main ?? "");
    setOrchestratorSel(currentSelected?.orchestrator ?? "");
  }, [currentSelected]);

  // v15.8: efor prop'u değişince senkronize et.
  useEffect(() => {
    if (effort) setEffortSel(effort);
  }, [effort]);
  /**
   * Katman + plan modeli prop'ları geldiğinde form state'ini senkronize et (YZLLM 2026-08-04).
   *
   * Bu bileşen KOŞULSUZ render ediliyor (App.tsx `settingsView`), yani `useState` başlangıç değerleri
   * uygulama açılırken — `config_status` → `read_selected_models` → `selected_models` olayı GELMEDEN —
   * bir kez çalışıyor. Senkronizasyon olmadan seçiciler boş kalıyor ve kullanıcı Ayarlar'da başka bir
   * şeyi değiştirip kaydettiğinde bu alanlar BOŞ gönderiliyordu:
   *   · plan modeli → boş string = açık temizleme → kullanıcının seçtiği model SESSİZCE siliniyordu,
   *   · katmanlar  → boş nesne, merge'de "tanımlı" sayıldığı için mevcut katmanları EZİYORDU.
   * İkisi de sessiz veri kaybı. Mevcut `currentSelected` senkronizasyonunun aynı deseni.
   */
  useEffect(() => {
    if (currentModelTiers) setModelTiersSel(currentModelTiers);
  }, [currentModelTiers]);
  useEffect(() => {
    setPlanModelSel(currentPlanModel ?? ""); setSecondEyeSel(currentSecuritySecondModel ?? ""); setTestReviewSel(currentTestReviewModel ?? "");
  }, [currentPlanModel, currentSecuritySecondModel, currentTestReviewModel]);
  // Prompt 213: aynı sessiz kayıp riski — olay gelmeden kaydedilen boş seçim kullanıcının sınıf eforunu silerdi.
  useEffect(() => {
    setTierEffortSel(currentTierEffort ?? {});
  }, [currentTierEffort]);
  // Prompt 219: aynı kural — olay gelmeden kaydedilen boş seçim kullanıcının açık anahtarını kapatmasın.
  useEffect(() => {
    setTierUltracodeSel(currentTierUltracode ?? {});
  }, [currentTierUltracode]);

  // Çevirmen modeli sabittir (aşağıda kilitli gösterilir) ve kullanıcı seçemez → kayıt için yalnız ana model gerekir;
  // boş çevirmen alanını orkestratör sabit modelle doldurur.
  const modelsValid = !!mainSel;
  const overlayStyle = useMemo(
    () => ({
      position: "fixed" as const,
      inset: 0,
      background: "rgba(0,0,0,0.7)",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      zIndex: 1000,
    }),
    [],
  );

  // ESC ile kapat (forceModelSetup hariç) — 2026-07-18'de ortak hook'a taşındı (LIFO).
  useEscapeToClose(open, onClose, !forceModelSetup);

  if (!open) return null;

  return (
    <div style={overlayStyle} onClick={forceModelSetup ? undefined : onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="settings-title" onClick={(e) => e.stopPropagation()} className="mg-settings">
        <SettingsNav tab={tab} onTab={setTab} />
        <div className="mg-settings-main">
        <div className="mg-settings-head">
          <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
            <h1 id="settings-title">{i18nT(`settings.tab.${tab}`)}</h1>
            <p className="mg-hint" style={{ fontSize: 14 }}>{TAB_INFO[tab].desc}</p>
          </div>
          {!forceModelSetup && <button type="button" onClick={onClose}>{i18nT("settings.close")}</button>}
        </div>

        <div className="mg-settings-body">
          {MODEL_TABS.includes(tab) && (
            <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
              {tab === "models" && (<>
              {/* Ümit 2026-12-19: Tercüman modeli seçilebilir; seçilmezse ana model. YZLLM 2026-06-16: Main ve Orkestratör seçimi açık. */}
              <Section icon="🎭" title="Roller" desc="Listelerde bilgisayardaki yerel modeller ile Claude modelleri birlikte gösterilir. Claude listesi Anthropic API'den çekilir; API anahtarı yoksa MyGort'in yerleşik model kataloğu gösterilir.">
                <ModelDropdown
                  label="Tercüman (Translator)"
                  hint="Yalnız seninle konuşurken senin dilin ile İngilizce arasında çevirir; onun dışında sistem İngilizce ilerler. Seçilmezse Main modeli kullanılır."
                  selected={translatorSel || undefined}
                  models={modelsTranslator.models.length ? modelsTranslator.models : modelsMain.models}
                  loading={modelsTranslator.loading}
                  onChange={setTranslatorSel}
                  onRefresh={() => onFetchModels("translator", true)} ollamaLive={ollamaModels ?? null}
                />
                <ModelDropdown label="Main" hint="Faz ya da katman ayarı olmayan işlerin varsayılan modeli." selected={mainSel} models={modelsMain.models} loading={modelsMain.loading} onChange={setMainSel} onRefresh={() => onFetchModels("main", true)} ollamaLive={ollamaModels ?? null} />
                <ModelDropdown
                  label="Orkestratör ajanı"
                  hint="Orkestratörün KARAR modeli her zaman en güçlü katmandan gelir; bu seçim onu değiştirmez. Bu model yardımcı orkestratör işlerinde kullanılır (modül stoğu, yaşayan dökümantasyon, kalite denetimi, spec tazeleme). Boş bırakırsan Main kullanılır."
                  selected={orchestratorSel || undefined}
                  models={modelsMain.models}
                  loading={modelsMain.loading}
                  onChange={setOrchestratorSel}
                  onRefresh={() => onFetchModels("main", true)} ollamaLive={ollamaModels ?? null}
                />
              </Section>
              {/* Prompt 214: iş sınıfı yalnız strong ve balanced (MyGort hiçbir işi düşük modelle koşturmaz). */}
              <Section icon="🏗️" title="İş seviyesi modelleri" desc="İş türü hangi katmanı kullanacağına karar verir; katmanın modeli buradan seçilir. Boş bırakılan katman Main modelini kullanır.">
                {(["strong", "balanced"] as const).map((tier) => (
                  <Field key={tier} label={tier === "strong" ? "Güçlü (strong)" : "Dengeli (balanced)"}>
                  <select className="mg-mono" value={modelTiersSel[tier] ?? ""} onChange={(e) => setTier(tier, e.target.value)}>
                    <option value="">(main)</option>
                    <LocalOptGroups ollama={ollamaModels} selected={modelTiersSel[tier]} />
                    <optgroup label="Claude (Anthropic)">
                      {modelsMain.models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.display_name || m.id}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                  </Field>
                ))}
                <OptionalModelField label="🗺️ Plan modeli" hint="Plan modunda planı bu model yazar. Boş bırakırsan dengeli katman kullanılır. Onaylanan planı uygulayan fazlar bundan etkilenmez; onlar iş türlerinin katmanını kullanır." value={planModelSel} onChange={setPlanModelSel} testId="settings-plan-model" ollama={ollamaModels} claude={modelsMain.models} />
                <OptionalModelField label="🛡️ Güvenlikte ikinci göz" hint="Faz 13'te kaçan açıkları arar ve bulguları sınar. Boş bırakırsan Faz 9'un modeli kullanılır." value={secondEyeSel} onChange={setSecondEyeSel} testId="settings-security-second" ollama={ollamaModels} claude={modelsMain.models} /> <OptionalModelField label="🧪 Testleri inceleyen model" hint="Faz 9'da kodu Faz 9'un modeli, bu istekte yazılan testleri bu model inceler. Testleri yazan modelle aynı aileden olamaz. Boş bırakırsan testler ayrıca incelenmez." value={testReviewSel} onChange={setTestReviewSel} testId="settings-test-review" ollama={ollamaModels} claude={modelsMain.models} /> <OptionalModelField label="🔎 İkinci kod denetçisi" hint="Faz 9'da kodu Faz 9'un modeliyle birlikte bu model de okur; her bulguyu onu bulmayan sınar. Boş bırakırsan tek denetçi okur." value={teamSel.review_second_model} onChange={(v) => setTeamSel({ ...teamSel, review_second_model: v })} testId="settings-review-second" ollama={ollamaModels} claude={modelsMain.models} /> <OptionalModelField label="⚖️ Güvenlikte hakem" hint="Faz 13'te iki göz anlaşamazsa kararı bu model verir. Boş bırakırsan bulgu düşürülmez, gerçek sayılır." value={teamSel.security_arbiter_model} onChange={(v) => setTeamSel({ ...teamSel, security_arbiter_model: v })} testId="settings-security-arbiter" ollama={ollamaModels} claude={modelsMain.models} />
              </Section>
              </>)}
              {/* Ümit 2026-12-20: yalnız Claude modellerini etkileyen ayarlar kendi sekmesinde. */}
              {tab === "claude" && (<div data-testid="settings-claude-group" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
              <Section icon="🔌" title="Sağlayıcı (rol başına)" desc="Otomatik: abonelik (CLI) ile başlar, limit dolunca API'ye geçer, limit açılınca CLI'ye döner. API anahtarı yoksa API'ye geçilmez: MyGort bekler ve limit açılınca kaldığı yerden devam eder. Bir rol için yerel model seçilirse o rol bu ayardan bağımsız olarak yerelde çalışır.">
                {(["translator", "main", "orchestrator"] as const).map((role) => (
                  <Field key={role} label={role === "orchestrator" ? "Orkestratör" : role === "translator" ? "Tercüman" : "Main"}>
                    <select value={backends[role]} onChange={(e) => setBackend(role, e.target.value as AgentBackend)}>
                      <option value="auto">Otomatik (Claude CLI↔API · önerilen)</option>
                      <option value="api">Claude API</option>
                      <option value="cli">Claude Abonelik</option>
                    </select>
                  </Field>
                ))}
              </Section>
              {/* v15.8: Main model eforu, CLI aktifse `--effort`. Prompt 213/219: sınıf başına efor ve ultracode. */}
              <Section icon="🧠" title="Efor" desc="Yüksek efor daha derin akıl yürütme ve daha çok token demektir. Yalnız abonelik (CLI) kullanılırken etkilidir.">
                <Field label="Main model eforu">
                  <select value={effortSel} onChange={(e) => setEffortSel(e.target.value)}>
                    {(["low", "medium", "high", "xhigh", "max", "ultracode"] as const).map((lvl) => (
                      <option key={lvl} value={lvl}>
                        {lvl}
                      </option>
                    ))}
                  </select>
                </Field>
                {(["strong", "balanced"] as const).map((tier) => (
                  <Field key={tier} label={`${tier === "strong" ? "Güçlü" : "Dengeli"} katman eforu`}>
                    <div style={{ display: "flex", gap: 14, alignItems: "center" }}>
                      <select value={tierEffortSel[tier] ?? ""} onChange={(e) => setTierEffort(tier, e.target.value)} style={{ flex: 1 }} title={`${tier} sınıfının modeliyle koşan işlerin eforu`} data-testid={`settings-tier-effort-${tier}`}>
                        <option value="">(genel efor)</option>
                        {(["low", "medium", "high", "xhigh", "max"] as const).map((lvl) => (
                          <option key={lvl} value={lvl}>
                            {lvl}
                          </option>
                        ))}
                      </select>
                      <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 14, whiteSpace: "nowrap" }} title={`${tier} sınıfının modeliyle koşan uygun abonelik çağrılarına ultracode; efor aynen kalır`}>
                        <input type="checkbox" checked={tierUltracodeSel[tier] === true} onChange={(e) => setTierUltracode(tier, e.target.checked)} data-testid={`settings-tier-ultracode-${tier}`} />
                        ultracode
                      </label>
                    </div>
                  </Field>
                ))}
                <Hint>ultracode kutusu yalnız abonelikte geçerlidir ve eforu değiştirmez. Bugün yalnız Faz 3, Faz 4 ve Faz 7 ajanına verilir; öteki çağrılara neden verilmediği sohbete bir kez yazılır.</Hint>
              </Section>
              <Section icon="⏱️" title="Prompt cache ömrü">
                <Field label="Ömür" hint="1 saat: Claude'a tekrar gönderilen ortak metin daha uzun saklanır; uzun koşularda daha ucuzdur.">
                  <select value={cacheTtlSel} onChange={(e) => setCacheTtlSel(e.target.value as "5m" | "1h")}>
                    <option value="5m">5 dakika (varsayılan)</option>
                    <option value="1h">1 saat (uzun koşularda maliyet ↓)</option>
                  </select>
                </Field>
              </Section>
              </div>)}
              {(tab === "local" || tab === "phases" || tab === "advisor") && <LocalModelsSettings section={tab} config={localModelsSel} phaseModels={phaseModelsSel} backups={teamSel.phase_backups} onChangeBackup={(k, id) => setTeamSel({ ...teamSel, phase_backups: { ...teamSel.phase_backups, [k]: id || undefined } })} claudeModels={modelsMain.models} onChangeConfig={setLocalModelsSel} onChangePhaseModel={setPhaseModel} ollamaLive={ollamaModels ?? null} llmAdvice={llmAdvice} onRunLlmAdvisor={onRunLlmAdvisor} onPickLlmAdvice={onPickLlmAdvice} onApplyLlmAdvice={onApplyLlmAdvice} onRepickLlmAdvice={onRepickLlmAdvice} savedRoles={{ translator: translatorSel || undefined, main: mainSel || undefined, orchestrator: orchestratorSel || undefined, plan_model: planModelSel || undefined, "tier:strong": modelTiersSel.strong || undefined, "tier:balanced": modelTiersSel.balanced || undefined }} ollamaUrl={ollamaUrl ?? null} onSaveOllamaUrl={onSaveOllamaUrl} onRefreshOllama={(url) => onListOllamaModels?.(url)} onInstallSplash={onInstallSplash} />}
              {/* LLM önerisi ayarları kendisi yazar; o sekmede kaydet düğmesi eski seçimi geri yazmasın. */}
              {tab !== "advisor" && <button
                type="button"
                className="primary"
                style={{ alignSelf: "flex-start", padding: "9px 20px" }}
                disabled={!modelsValid || savingModels}
                onClick={() =>
                  onSaveModels(
                    translatorSel, mainSel, orchestratorSel.trim() || undefined,
                    effortSel, backends, modelTiersSel,
                    designWorkflowSel, cacheTtlSel,
                    {
                      planModel: planModelSel, securitySecondModel: secondEyeSel, testReviewModel: testReviewSel, team: teamSel,
                      tierEffort: { strong: tierEffortSel.strong ?? "", balanced: tierEffortSel.balanced ?? "" },
                      tierUltracode: {
                        strong: tierUltracodeSel.strong === true,
                        balanced: tierUltracodeSel.balanced === true,
                      },
                      phaseModels: phaseModelsSel,
                      localModels: localModelsSel,
                    },
                  )
                }
              >
                {savingModels ? "Kaydediliyor..." : "Modelleri Kaydet"}
              </button>}
              {errorDetail && (
                <Notice tone="error" icon="❌">{errorDetail}</Notice>
              )}
            </div>
          )}

          {tab === "api_keys" && <ApiKeysTab draft={keys} saving={savingKeys} onSave={onSaveApiKeys} />}
          {tab === "features" && <FeaturesTab features={features} onSave={onSaveFeatures} onRunContextTrim={onRunContextTrim} />}
          {tab === "about" && <AboutTab />}
        </div>
        </div>
      </div>
    </div>
  );
}
