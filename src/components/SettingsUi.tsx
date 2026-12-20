// SettingsUi — Ayarlar penceresinin ortak görünüm parçaları (Ümit 2026-12-20: "bu ekran çok düz yazı oldu. görünümü
// güzelleştir"). Bölüm kartı, etiketli satır, açıklama, bilgi kutusu, rozet ve açma kapama kartı. Bütün sekmeler bunları
// kullanır; renkler App.css değişkenlerinden gelir.
import type { CSSProperties, ReactNode } from "react";

export type Tone = "neutral" | "info" | "success" | "warn" | "error" | "accent";

const TONE: Record<Tone, { fg: string; bg: string; border: string }> = {
  neutral: { fg: "var(--fg)", bg: "rgba(139,148,158,0.10)", border: "rgba(139,148,158,0.28)" },
  info: { fg: "#79c0ff", bg: "rgba(56,139,253,0.10)", border: "rgba(56,139,253,0.35)" },
  success: { fg: "#56d364", bg: "rgba(63,185,80,0.10)", border: "rgba(63,185,80,0.35)" },
  warn: { fg: "#e3b341", bg: "rgba(210,153,34,0.10)", border: "rgba(210,153,34,0.40)" },
  error: { fg: "#ff7b72", bg: "rgba(248,81,73,0.10)", border: "rgba(248,81,73,0.40)" },
  accent: { fg: "#a5d6ff", bg: "rgba(31,111,235,0.18)", border: "rgba(31,111,235,0.55)" },
};

/** Başlıklı kart: bir ayar grubunu ayrı bir kutuda toplar. */
export function Section({
  title,
  icon,
  desc,
  actions,
  children,
  style,
}: {
  title: ReactNode;
  icon?: ReactNode;
  desc?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <section className="mg-section" style={style}>
      <header style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <div className="mg-section-head" style={{ alignItems: "center" }}>
          <h3 className="mg-section-title" style={{ flex: 1, minWidth: 0 }}>
            {icon && <span className="mg-section-icon">{icon}</span>}
            {title}
          </h3>
          {actions && <div style={{ display: "flex", gap: 8, alignItems: "center", flexShrink: 0 }}>{actions}</div>}
        </div>
        {desc && <p className="mg-hint">{desc}</p>}
      </header>
      {children !== undefined && <div className="mg-section-body">{children}</div>}
    </section>
  );
}

/** Etiket solda, denetim sağda; açıklama denetimin altında. Dar pencerede alt alta iner. */
export function Field({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="mg-field">
      <div className="mg-field-label">{label}</div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
        {children}
        {hint && <p className="mg-hint">{hint}</p>}
      </div>
    </div>
  );
}

/** Küçük, sönük açıklama metni. */
export function Hint({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return (
    <p className="mg-hint" style={style}>
      {children}
    </p>
  );
}

/** Renkli bilgi kutusu: info (bilgi), success, warn (gerçek bir sorun), error. Sorun olmayan şey warn ile yazılmaz. */
export function Notice({ tone = "info", icon, children }: { tone?: Tone; icon?: ReactNode; children: ReactNode }) {
  const t = TONE[tone];
  return (
    <div className="mg-notice" style={{ color: t.fg, background: t.bg, borderColor: t.border }}>
      {icon && <span style={{ flexShrink: 0 }}>{icon}</span>}
      <div style={{ flex: 1, minWidth: 0, color: "var(--fg)" }}>{children}</div>
    </div>
  );
}

/** Rozet: kısa durum ya da sayı. */
export function Chip({ tone = "neutral", children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  const t = TONE[tone];
  return (
    <span className="mg-chip" title={title} style={{ color: t.fg, background: t.bg, borderColor: t.border }}>
      {children}
    </span>
  );
}

/** Açma kapama kartı: simge, başlık, açıklama ve sağda anahtar. */
export function ToggleCard({
  icon,
  title,
  desc,
  checked,
  onChange,
  testId,
}: {
  icon: ReactNode;
  title: ReactNode;
  desc: ReactNode;
  checked: boolean;
  onChange: (v: boolean) => void;
  testId?: string;
}) {
  return (
    <label className={`mg-toggle-card${checked ? " is-on" : ""}`}>
      <span className="mg-toggle-icon">{icon}</span>
      <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
        <span className="mg-toggle-title">{title}</span>
        <span className="mg-hint">{desc}</span>
      </span>
      <span className="mg-switch">
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
        <span className="mg-switch-track" aria-hidden="true" />
      </span>
    </label>
  );
}

/** Puan çubuğu (0–1). */
export function ScoreBar({ value }: { value: number }) {
  const pct = Math.max(0, Math.min(100, Math.round(value * 100)));
  const color = pct >= 66 ? "var(--success)" : pct >= 40 ? "var(--accent)" : "var(--warning)";
  return (
    <span className="mg-scorebar" title={`puan ${pct}/100`}>
      <span style={{ width: `${pct}%`, background: color }} />
    </span>
  );
}

/** Kısa anahtar değer satırı (ör. "Bellek · 31 GB"). */
export function Stat({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div className="mg-stat">
      <span className="mg-stat-label">{label}</span>
      <span className="mg-stat-value">{value}</span>
    </div>
  );
}
