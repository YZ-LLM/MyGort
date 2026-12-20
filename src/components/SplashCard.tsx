// Splash kartı (Ayarlar > Yerel modeller): Mac'te ikinci yerel çalıştırıcı. Durum, kurulum butonu ve uyan modeller.
import type { CSSProperties } from "react";
import type { SplashState } from "../types/events";

const boxStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
  padding: 12,
  border: "1px solid var(--border)",
  borderRadius: 6,
};
const btnStyle: CSSProperties = { padding: "4px 10px", fontSize: 12, cursor: "pointer" };

export function SplashCard({ splash, onInstall }: { splash: SplashState | undefined; onInstall?: () => void }) {
  if (!splash) {
    return (
      <div style={boxStyle}>
        <span style={{ fontSize: 12, fontWeight: 600, color: "var(--fg-bright)" }}>Splash</span>
        <span style={{ fontSize: 11, color: "var(--fg-dim)" }}>denetleniyor…</span>
      </div>
    );
  }
  const installing = splash.install?.running === true;
  const status = !splash.supported
    ? `Bu Mac'te çalışmaz: ${splash.reason ?? "bilinmeyen neden"}`
    : installing
      ? `Kuruluyor: ${splash.install?.line ?? "…"}`
      : splash.installed
        ? `Kurulu${splash.version ? ` (${splash.version})` : ""} · ${splash.models.length} model`
        : "Kurulu değil";
  return (
    <div style={boxStyle}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: "var(--fg-bright)" }}>Splash</span>
        <span style={{ fontSize: 11, color: splash.installed && !splash.reason ? "var(--success, #3fb950)" : "var(--fg-dim)" }}>{status}</span>
      </div>
      <span style={{ fontSize: 11, color: "var(--fg-dim)" }}>
        Apple silicon (M3 ve üstü) için hızlı yerel çalıştırıcı. Büyük modelleri SSD'den akıtarak bellekten büyük modelleri de
        çalıştırır. MyGort onu videodaki ayarlarla başlatır: düşünme kapalı, durum belleği BF16, SSD önbelleği kapalı; Qwen4'te
        bağlam belleği NVFP4 ve tablo belleği 64 MB. Seçilen model ilk kullanımda iner (Qwen4 IQ4_XS ~30 GB).
      </span>
      {splash.reason && splash.supported && <span style={{ fontSize: 11, color: "var(--warning, #d29922)" }}>⚠️ {splash.reason}</span>}
      {splash.install?.error && <span style={{ fontSize: 11, color: "var(--warning, #d29922)" }}>⚠️ Kurulum başarısız: {splash.install.error}</span>}
      {splash.supported && !splash.installed && (
        <div>
          <button type="button" style={btnStyle} disabled={installing || !onInstall} onClick={() => onInstall?.()}>
            {installing ? "Kuruluyor…" : "Splash'ı kur (Homebrew)"}
          </button>
        </div>
      )}
      {splash.installed && splash.models.length > 0 && (
        <span style={{ fontSize: 11, color: "var(--fg-dim)" }}>
          Modeller Faz modelleri sekmesinde "Splash (Lokal · Mac)" grubunda seçilir.
        </span>
      )}
    </div>
  );
}
