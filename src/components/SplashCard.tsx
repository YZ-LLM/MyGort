// Splash kartı (Ayarlar > Yerel modeller): Mac'te ikinci yerel çalıştırıcı. Durum, kurulum butonu ve uyan modeller.
// Bu bilgisayarda çalışmaması (Linux, eski Mac) sorun değildir: sönük bir rozetle yazılır, sarı uyarı olmaz.
import type { SplashState } from "../types/events";
import { Chip, Hint, Notice, Section } from "./SettingsUi";

const DESC =
  "Apple silicon (M3 ve üstü) için hızlı yerel çalıştırıcı. Bellekten büyük modelleri de SSD'den akıtarak çalıştırır. MyGort onu videodaki ayarlarla başlatır: düşünme kapalı, durum belleği BF16, SSD önbelleği kapalı; Qwen4'te bağlam belleği NVFP4 ve tablo belleği 64 MB. Seçilen model ilk kullanıldığı fazda iner.";

export function SplashCard({ splash, onInstall }: { splash: SplashState | undefined; onInstall?: () => void }) {
  const installing = splash?.install?.running === true;
  const chip = !splash ? (
    <Chip>denetleniyor…</Chip>
  ) : !splash.supported ? (
    <Chip>bu bilgisayarda yok</Chip>
  ) : installing ? (
    <Chip tone="info">kuruluyor…</Chip>
  ) : splash.installed ? (
    <Chip tone="success">● Kurulu{splash.version ? ` · ${splash.version}` : ""} · {splash.models.length} model</Chip>
  ) : (
    <Chip>kurulu değil</Chip>
  );
  return (
    <Section icon="💧" title="Splash (Mac)" desc={DESC} actions={chip}>
      {splash && !splash.supported && <Hint>{splash.reason ?? "Splash bu bilgisayarda çalışmaz."}</Hint>}
      {splash?.reason && splash.supported && (
        <Notice tone="warn" icon="⚠️">
          {splash.reason}
        </Notice>
      )}
      {installing && <Hint>{splash?.install?.line ?? "…"}</Hint>}
      {splash?.install?.error && (
        <Notice tone="error" icon="❌">
          Kurulum başarısız: {splash.install.error}
        </Notice>
      )}
      {splash?.supported && !splash.installed && (
        <button type="button" className="primary" style={{ alignSelf: "flex-start" }} disabled={installing || !onInstall} onClick={() => onInstall?.()}>
          {installing ? "Kuruluyor…" : "⬇️ Splash'ı kur (Homebrew)"}
        </button>
      )}
      {splash?.installed && splash.models.length > 0 && <Hint>Modeller Faz modelleri sekmesinde "Splash (Lokal · Mac)" grubunda seçilir.</Hint>}
    </Section>
  );
}
