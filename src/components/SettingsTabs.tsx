// SettingsTabs — Ayarlar penceresinin API Keys, Özellikler ve Hakkında sekmeleri (Settings.tsx'ten ayrıldı, Ümit 2026-12-20:
// "görünümü güzelleştir tüm ekranda ve diğer sekmelerde"). Sekmeler ortak parçaları (SettingsUi.tsx) kullanır.
import { useState } from "react";
import { isAutoUpdateOnBootEnabled } from "./UpdateButton";
import { Field, Hint, Section, ToggleCard } from "./SettingsUi";

/** API anahtarı taslağı Settings'te tutulur: sekme değişince yazılan anahtar kaybolmaz. */
export function useApiKeysDraft() {
  const [translator, setTranslator] = useState("");
  const [main, setMain] = useState("");
  // v15.5 Orkestrator ajan anahtarı opsiyonel; boşsa ana anahtar kullanılır.
  const [orchestrator, setOrchestrator] = useState("");
  const [showSecret, setShowSecret] = useState(false);
  // Kayıt bir PATCH (merge): en az bir alan doluysa kaydet aktif. Yetkili denetim orkestratörde (hasUsableKeysAfterMerge).
  const valid = [translator, main, orchestrator].some((k) => k.trim().length > 0);
  return { translator, setTranslator, main, setMain, orchestrator, setOrchestrator, showSecret, setShowSecret, valid };
}

export function ApiKeysTab({
  draft,
  saving,
  onSave,
}: {
  draft: ReturnType<typeof useApiKeysDraft>;
  saving: boolean;
  onSave: (translator: string, main: string, orchestrator?: string) => void;
}) {
  const type = draft.showSecret ? "text" : "password";
  return (
    <Section
      icon="🔑"
      title="Anthropic API anahtarları"
      desc={
        <>
          API anahtarı zorunlu değildir: anahtar yoksa bütün roller Claude Code aboneliğiyle (<strong>claude</strong> komutu) çalışır. Anahtar
          girilirse çevirmen ve ana anahtarın ikisi de gerekir; <strong>secrets.json</strong> dosyasına chmod 600 olarak kaydedilir.
        </>
      }
    >
      <Field label="Tercüman anahtarı">
        <input className="mg-mono" type={type} placeholder="sk-ant-..." value={draft.translator} onChange={(e) => draft.setTranslator(e.target.value)} />
      </Field>
      <Field label="Main anahtarı">
        <input className="mg-mono" type={type} placeholder="sk-ant-..." value={draft.main} onChange={(e) => draft.setMain(e.target.value)} />
      </Field>
      <Field
        label="Orkestratör anahtarı (opsiyonel)"
        hint="Yalnız orkestratör rolünün API çağrılarında kullanılır: sohbet özeti, hata analizi ve plan modu. Boş bırakılırsa ana anahtar kullanılır."
      >
        <input className="mg-mono" type={type} placeholder="sk-ant-... (boş bırak → main key kullanılır)" value={draft.orchestrator} onChange={(e) => draft.setOrchestrator(e.target.value)} />
      </Field>
      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, color: "var(--fg-dim)" }}>
        <input type="checkbox" checked={draft.showSecret} onChange={(e) => draft.setShowSecret(e.target.checked)} />
        Anahtarları göster
      </label>
      <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
        <button
          type="button"
          className="primary"
          style={{ padding: "9px 20px" }}
          disabled={!draft.valid || saving}
          onClick={() => onSave(draft.translator.trim(), draft.main.trim(), draft.orchestrator.trim() || undefined)}
        >
          {saving ? "Kaydediliyor..." : "💾 API anahtarlarını kaydet"}
        </button>
        <Hint>
          Anahtarları{" "}
          <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener noreferrer" style={{ color: "var(--accent)" }}>
            console.anthropic.com
          </a>
          'dan alabilirsin.
        </Hint>
      </div>
    </Section>
  );
}

export type Features = {
  playwright_enabled: boolean;
  over_engineering_control?: boolean;
  advisor_enabled?: boolean;
  parallel_task_batching?: boolean;
  turkish?: boolean;
};

export function FeaturesTab({
  features,
  onSave,
  onRunContextTrim,
}: {
  features?: Features;
  onSave?: (f: Partial<Features>) => void;
  onRunContextTrim?: () => void;
}) {
  return (
    <>
      <Section icon="⚙️" title="Akış özellikleri" desc="Kapalı özellikler ilgili fazlarda atlanır.">
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(460px, 1fr))", gap: 12 }}>
          <ToggleCard
            icon="🇹🇷"
            title="Türkçe"
            desc="Açıkken çevirmen atlanır, MyGort modellerle Türkçe konuşur. Kapalı: modeller İngilizce çalışır, araya çevirmen girer."
            checked={features?.turkish ?? true}
            onChange={(v) => onSave?.({ turkish: v })}
            testId="settings-turkish"
          />
          <ToggleCard
            icon="🎭"
            title="Playwright (E2E testler)"
            desc="Açık: Faz 16 E2E testleri Playwright ile çalışır, Faz 5 codegen `@playwright/test` kurar. Kapalı: Faz 16 atlanır, kurulum yapılmaz."
            checked={features?.playwright_enabled ?? true}
            onChange={(v) => onSave?.({ playwright_enabled: v })}
          />
          <ToggleCard
            icon="🧮"
            title="Over Engineering kontrolü"
            desc="Açık: kod yazan fazlar (Faz 5/8) işe başlamadan önce “gerçekten ne gerekiyor?” diye düşünür; gereksiz mühendisliği (gold-plating, erken soyutlama, istenmeyen özellik) atlar. Gerekli işi, testleri ya da güvenliği ASLA kesmez."
            checked={features?.over_engineering_control ?? false}
            onChange={(v) => onSave?.({ over_engineering_control: v })}
          />
          <ToggleCard
            icon="⚡"
            title="İş parçaları ve paralel iş kümeleme"
            desc="Açık: bir mesajdaki ve Faz 2 sonucundaki ayrı işler iş parçası olur; kapsamı ayrık parçaların kodu ayrı çalışma kopyalarında aynı anda yazılır. Kuyrukta birbirinden bağımsız 2-3 iş beklerken kod yazma kısımları da aynı anda yapılır; kalite fazları birleşik sonuçta koşar, Faz 6 bu birleşik koşuda otomatik açılmaz. Bağımsızlık kanıtlanamazsa ya da git deposu temiz değilse görünür şekilde sıralı akışa dönülür; iş kaybolmaz."
            checked={features?.parallel_task_batching ?? false}
            onChange={(v) => onSave?.({ parallel_task_batching: v })}
          />
          <ToggleCard
            icon="🧭"
            title="Advisor (danışman)"
            desc="Açık: Faz 5 tasarım panelinin güçlü katmanın altındaki ajanları kritik karar anlarında güçlü katmanın Claude modeline danışır; ajanın kendi modeli değişmez (küçük ek maliyet). Yalnız Claude Code aboneliği (CLI) ve güncel `claude` ile çalışır; API modunda uygulanmaz."
            checked={features?.advisor_enabled ?? false}
            onChange={(v) => onSave?.({ advisor_enabled: v })}
          />
        </div>
      </Section>
      <Section
        icon="🩺"
        title="Bağlamı sadeleştir"
        desc="Ajana her turda eklenen bağlamı (sistem metni ve yönergeler) ölçer, koddan türetilebilen ya da tekrar eden bölümler için kesim ÖNERİR. Hiçbir şey otomatik silinmez; öneri sohbete ve bir rapor dosyasına yazılır, kararı sen verirsin."
        actions={
          <button type="button" onClick={() => onRunContextTrim?.()}>
            Çalıştır
          </button>
        }
      />
    </>
  );
}

/** Hakkında sekmesindeki açılışta otomatik güncelleme anahtarı (localStorage bayrağı, L8). Varsayılan açık. */
function AutoUpdateToggle() {
  const [enabled, setEnabled] = useState(isAutoUpdateOnBootEnabled());
  const onToggle = (v: boolean) => {
    setEnabled(v);
    try {
      localStorage.setItem("mygort.auto_update_on_boot", v ? "true" : "false");
    } catch {
      // localStorage erişimi başarısızsa anahtar yalnız bu oturumda geçerli kalır
    }
  };
  return (
    <ToggleCard
      icon="↻"
      title="Açılışta otomatik güncelle"
      desc="Kaynak değiştiğinde uygulama açılırken 1.5 sn sonra yeniden derleyip yeniden başlar. Kapatırsan sağ üstteki ↻ butonuyla elle yaparsın."
      checked={enabled}
      onChange={onToggle}
    />
  );
}

const PATHS: ReadonlyArray<[string, string]> = [
  ["~/.mygort/trace.log", "açılış kaydı"],
  ["<proje>/.mygort/trace.log", "proje kaydı"],
  ["~/.mygort/tauri-stderr.log", "Tauri (Rust) hata çıktısı"],
  ["~/.mygort/config.json", "ayarlar (chmod 600)"],
  ["~/.mygort/secrets.json", "anahtarlar (chmod 600)"],
];

export function AboutTab() {
  return (
    <>
      <Section icon="🤖" title="MyGort Studio v14" desc="Sürüm 0.1.0-e1">
        <AutoUpdateToggle />
      </Section>
      <Section icon="📁" title="Dosyalar">
        {PATHS.map(([path, what]) => (
          <Field key={path} label={what}>
            <code className="mg-mono" style={{ fontSize: 14, paddingTop: 8 }}>
              {path}
            </code>
          </Field>
        ))}
      </Section>
    </>
  );
}
