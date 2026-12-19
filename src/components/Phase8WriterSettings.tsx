// Prompt 233: Ayarlar → Özellikler içinde "Faz 8 kod yazarı". Varsayılan bugünkü uzak model; öteki seçenekler bilgisayardaki
// Ollama modeli ve (Ümit 2026-12-19) bilgisayardaki Magnitude modeli. Ollama model adı hiçbir yere sabit yazılmaz: liste
// Ollama'nın kendisinden gelir (GET /api/tags), kullanıcı seçer. Magnitude model adı da hiçbir yere sabit yazılmaz:
// liste yalnız canlı Magnitude servisinden gelir (list_magnitude_models).

import { useEffect, useState, type CSSProperties } from "react";
import type { HeatGuardStatus, MagnitudeModelsState, OllamaModelInfo, Phase8WriterConfig } from "../types/events";

export interface OllamaModelsState {
  url: string;
  ok: boolean;
  models: OllamaModelInfo[];
  error?: string;
}

interface Props {
  /** Kayıtlı değer (orkestratörden); yüklenmediyse null. */
  value: Phase8WriterConfig | null;
  /** Prompt 234: ısı bekçisinin durumu (yalnız kayıtlı yazar yerel modelse gelir). */
  heatGuard?: HeatGuardStatus | null;
  /** Son model listesi cevabı; henüz istenmediyse null. */
  models: OllamaModelsState | null;
  onSave: (writer: Phase8WriterConfig) => void;
  onListModels: (url: string) => void;
  /** Ümit 2026-12-19: canlı Magnitude model listesi (Settings'e gelen `magnitudeModels`). */
  magnitudeModels?: MagnitudeModelsState | null;
  onListMagnitudeModels?: (url?: string) => void;
}

const DEFAULT_MAGNITUDE_URL = "http://127.0.0.1:10100";
const MAGNITUDE_CTX = [8192, 16384, 32768, 65536];

/** SAF: Magnitude model kimliğinin kısa adı (dosya adı). */
export function shortMagnitudeName(id: string): string {
  const tail = id.split("/").filter(Boolean).pop() ?? id;
  return tail.replace(/\.gguf$/i, "");
}

/** Magnitude paneli: adres, model listesi (yalnız canlı Magnitude), yenile. */
function MagnitudeWriterPanel({
  draft,
  setDraft,
  live,
  onRefresh,
}: {
  draft: Phase8WriterConfig;
  setDraft: (w: Phase8WriterConfig) => void;
  live: MagnitudeModelsState | null;
  onRefresh?: (url?: string) => void;
}) {
  const url = draft.magnitude_url || DEFAULT_MAGNITUDE_URL;
  const model = draft.magnitude_model || "";
  const liveForUrl = live !== null && live.url.replace(/\/+$/, "") === url.replace(/\/+$/, "");
  // Yalnız canlı Magnitude'un döndürdüğü modeller; sabit liste yok.
  const listed = liveForUrl && live.ok ? live.models : [];
  const savedMissing = model !== "" && !listed.some((m) => m.id === model);
  return (
    <>
      <div style={row}>
        <span style={{ fontSize: 12, minWidth: 140 }}>Magnitude adresi</span>
        <input
          style={{ ...input, flex: 1, minWidth: 200 }}
          value={url}
          onChange={(e) => setDraft({ ...draft, magnitude_url: e.target.value.trim() })}
        />
        <button type="button" style={button} onClick={() => onRefresh?.(url)}>
          Modelleri yenile
        </button>
      </div>
      <div style={row}>
        <span style={{ fontSize: 12, minWidth: 140 }}>Magnitude modeli</span>
        <select
          style={{ ...input, flex: 1, minWidth: 200 }}
          value={model}
          onChange={(e) => setDraft({ ...draft, magnitude_model: e.target.value })}
        >
          {model === "" && <option value="">{listed.length > 0 ? "— model seç —" : "(model bulunamadı)"}</option>}
          {listed.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name || shortMagnitudeName(m.id)}
            </option>
          ))}
          {savedMissing && <option value={model}>{shortMagnitudeName(model)} (listede görülmedi)</option>}
        </select>
      </div>
      {liveForUrl && live.ok && listed.length === 0 && (
        <div style={hint}>Magnitude'da indirilmiş model yok. Önce Magnitude ile bir model indir.</div>
      )}
      {liveForUrl && !live.ok && (
        <div style={{ ...hint, color: "var(--error, #e5534b)" }}>⚠️ Magnitude'a ulaşılamadı: {live.error}</div>
      )}
      <div style={hint}>
        Aynı anda bellekte tek Magnitude modeli olur: Faz 8 yazımı bitince model boşaltılır. Bağlam penceresi Magnitude'un kabul
        ettiği değerlerden biri değilse (8192, 16384, 32768, 65536) Magnitude ayarındaki n_ctx kullanılır.
      </div>
    </>
  );
}

/** Sayı alanları (bağlam, cevap sınırı, girdi sınırı, sıcaklık); Ollama ve Magnitude panelleri ortak kullanır. */
function NumberFields({
  parsed,
  texts,
  setTexts,
  magnitude,
}: {
  parsed: Array<{ key: NumKey; label: string; n: number | null }>;
  texts: Record<NumKey, string>;
  setTexts: (t: Record<NumKey, string>) => void;
  magnitude: boolean;
}) {
  return (
    <>
      {parsed.map((f) => (
        <div style={row} key={f.key}>
          <span style={{ fontSize: 12, minWidth: 140 }}>
            {magnitude && f.key === "num_ctx" ? "Bağlam penceresi n_ctx (token)" : f.label}
          </span>
          <input
            style={{ ...input, width: 100 }}
            value={texts[f.key]}
            onChange={(e) => setTexts({ ...texts, [f.key]: e.target.value })}
          />
        </div>
      ))}
    </>
  );
}

const box: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
  padding: 12,
  border: "1px solid var(--border)",
  borderRadius: 6,
};
const row: CSSProperties = { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" };
const input: CSSProperties = {
  padding: "4px 6px",
  borderRadius: 4,
  border: "1px solid var(--border)",
  background: "var(--bg-elevated)",
  color: "var(--fg-bright)",
  fontSize: 12,
};
const button: CSSProperties = { ...input, padding: "4px 10px", cursor: "pointer" };
const hint: CSSProperties = { fontSize: 11, color: "var(--fg-dim)" };

type NumKey = "num_ctx" | "num_predict" | "temperature" | "input_limit";
const NUMBERS: Array<{ key: NumKey; label: string; int: boolean }> = [
  { key: "num_ctx", label: "Bağlam penceresi (token)", int: true },
  { key: "num_predict", label: "Cevap sınırı (token)", int: true },
  { key: "input_limit", label: "Girdi sınırı (token)", int: true },
  { key: "temperature", label: "Sıcaklık", int: false },
];

/** Alanın geçerli değeri ya da null (tam sayı alanları 0'dan büyük, sıcaklık 0 ile 2 arası). */
function parseField(text: string, int: boolean): number | null {
  const n = Number(text.replace(",", "."));
  if (!Number.isFinite(n)) return null;
  if (int) return Number.isInteger(n) && n > 0 ? n : null;
  return n >= 0 && n <= 2 ? n : null;
}

export function Phase8WriterSettings({
  value,
  heatGuard = null,
  models,
  onSave,
  onListModels,
  magnitudeModels = null,
  onListMagnitudeModels,
}: Props) {
  const [draft, setDraft] = useState<Phase8WriterConfig | null>(value);
  const [texts, setTexts] = useState<Record<NumKey, string>>({ num_ctx: "", num_predict: "", temperature: "", input_limit: "" });
  useEffect(() => {
    setDraft(value);
    if (value) {
      setTexts({
        num_ctx: String(value.num_ctx),
        num_predict: String(value.num_predict),
        temperature: String(value.temperature),
        input_limit: String(value.input_limit),
      });
    }
  }, [value]);
  // Magnitude seçiliyse canlı liste kendiliğinden istenir.
  useEffect(() => {
    if (value?.kind === "magnitude") onListMagnitudeModels?.(value.magnitude_url || DEFAULT_MAGNITUDE_URL);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value?.kind, value?.magnitude_url]);
  // Magnitude seçili ve model boşsa, canlı liste gelince ilk canlı model seçilir (sabit varsayılan yok).
  useEffect(() => {
    if (!draft || draft.kind !== "magnitude" || draft.magnitude_model) return;
    const u = (draft.magnitude_url || DEFAULT_MAGNITUDE_URL).replace(/\/+$/, "");
    if (magnitudeModels?.ok && magnitudeModels.url.replace(/\/+$/, "") === u && magnitudeModels.models[0]) {
      setDraft({ ...draft, magnitude_model: magnitudeModels.models[0].id });
    }
  }, [draft, magnitudeModels]);
  // Yerel yazar seçiliyse liste kendiliğinden istenir (ayar açılınca ve adres değişip kaydedilince).
  useEffect(() => {
    if (value?.kind === "ollama") onListModels(value.ollama_url);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value?.kind, value?.ollama_url]);

  if (!draft) return <div style={box}>🖥️ Faz 8 kod yazarı ayarı yükleniyor…</div>;

  const parsed = NUMBERS.map((f) => ({ ...f, n: parseField(texts[f.key], f.int) }));
  const invalid = parsed.filter((f) => f.n === null).map((f) => f.label);
  const listed = models !== null && models.ok && models.url === draft.ollama_url ? models.models : null;
  const selectedMissing = draft.ollama_model !== "" && listed !== null && !listed.some((m) => m.name === draft.ollama_model);
  const save = () => {
    if (invalid.length > 0) return;
    const next = { ...draft };
    for (const f of parsed) next[f.key] = f.n as number;
    onSave(next);
  };

  return (
    <div style={box} data-testid="settings-phase8-writer">
      <div style={{ fontSize: 13, color: "var(--fg-bright)" }}>🖥️ Faz 8 kod yazarı</div>
      <div style={hint}>
        Faz 8'de proje kodunu kim yazar. Yerel model seçilirse planın üretim dosyalarını bilgisayarındaki Ollama ya da Magnitude
        modeli yazar; testleri, hata analizini, test güçlendirmeyi, bağımsız düşman testini ve bütün düzeltmeleri uzak model
        yapar. Yerel model kod çıkaramazsa ya da Ollama'ya / Magnitude'a ulaşılamazsa o iş görünür bir iletiyle uzak modele
        geçer.
      </div>
      <label style={row}>
        <input type="radio" checked={draft.kind === "remote"} onChange={() => setDraft({ ...draft, kind: "remote" })} />
        <span style={{ fontSize: 12 }}>Uzak model (bugünkü yazar)</span>
      </label>
      <label style={row}>
        <input type="radio" checked={draft.kind === "ollama"} onChange={() => setDraft({ ...draft, kind: "ollama" })} />
        <span style={{ fontSize: 12 }}>Bilgisayardaki Ollama modeli</span>
      </label>
      <label style={row}>
        <input
          type="radio"
          checked={draft.kind === "magnitude"}
          onChange={() => {
            // Varsayılan bağlam 24576 Magnitude'da geçerli değil; Magnitude'a geçerken 16384 önerilir.
            const ctx = MAGNITUDE_CTX.includes(draft.num_ctx) ? draft.num_ctx : 16384;
            setTexts({ ...texts, num_ctx: String(ctx) });
            setDraft({
              ...draft,
              kind: "magnitude",
              num_ctx: ctx,
              magnitude_url: draft.magnitude_url || DEFAULT_MAGNITUDE_URL,
              // Sabit model seçilmez: kayıtlı değer yoksa canlı liste gelince ilk canlı model seçilir.
              magnitude_model: draft.magnitude_model || "",
            });
            onListMagnitudeModels?.(draft.magnitude_url || DEFAULT_MAGNITUDE_URL);
          }}
        />
        <span style={{ fontSize: 12 }}>Bilgisayardaki Magnitude modeli</span>
      </label>
      {draft.kind === "magnitude" && (
        <>
          <MagnitudeWriterPanel draft={draft} setDraft={setDraft} live={magnitudeModels} onRefresh={onListMagnitudeModels} />
          <NumberFields parsed={parsed} texts={texts} setTexts={setTexts} magnitude />
        </>
      )}
      {draft.kind === "ollama" && (
        <>
          <div style={row}>
            <span style={{ fontSize: 12, minWidth: 140 }}>Ollama adresi</span>
            <input
              style={{ ...input, flex: 1, minWidth: 200 }}
              value={draft.ollama_url}
              onChange={(e) => setDraft({ ...draft, ollama_url: e.target.value.trim() })}
            />
            <button type="button" style={button} onClick={() => onListModels(draft.ollama_url)}>
              Modelleri listele
            </button>
          </div>
          <div style={row}>
            <span style={{ fontSize: 12, minWidth: 140 }}>Model</span>
            <select
              style={{ ...input, flex: 1, minWidth: 200 }}
              value={draft.ollama_model}
              onChange={(e) => setDraft({ ...draft, ollama_model: e.target.value })}
            >
              <option value="">— model seç —</option>
              {(listed ?? []).map((m) => (
                <option key={m.name} value={m.name}>
                  {m.name}
                  {m.parameter_size ? ` (${m.parameter_size}${m.quantization_level ? `, ${m.quantization_level}` : ""})` : ""}
                </option>
              ))}
              {draft.ollama_model !== "" && (listed === null || selectedMissing) && (
                <option value={draft.ollama_model}>{draft.ollama_model} (listede görülmedi)</option>
              )}
            </select>
          </div>
          {models !== null && !models.ok && models.url === draft.ollama_url && (
            <div style={{ ...hint, color: "var(--error, #e5534b)" }}>⚠️ Ollama'ya ulaşılamadı: {models.error}</div>
          )}
          {listed !== null && listed.length === 0 && <div style={hint}>Ollama'da model yok. Önce bir model indir (ollama pull).</div>}
          {selectedMissing && (
            <div style={{ ...hint, color: "var(--error, #e5534b)" }}>
              ⚠️ Seçili model Ollama'nın listesinde yok; Faz 8 bu modelle yazamaz, uzak yazara geçer.
            </div>
          )}
          <NumberFields parsed={parsed} texts={texts} setTexts={setTexts} magnitude={false} />
          <div style={hint}>
            Yerel model her dosyada proje kurallarını ve dosyanın iş tanımını alır. Girdi her çağrıdan önce ölçülür; sınırı aşan
            dosya görünür iletiyle uzak modele geçer. Bağlam penceresi girdiyi, düşünmeyi ve kodu birlikte taşır.
          </div>
          {heatGuard !== null && (
            <div style={{ ...box, gap: 4 }} data-testid="settings-heat-guard">
              <div style={{ fontSize: 12, color: "var(--fg-bright)" }}>🌡️ Isı bekçisi</div>
              {!heatGuard.supported ? (
                <div style={hint}>Isı bekçisi yalnız macOS'ta var.</div>
              ) : heatGuard.error ? (
                <div style={{ ...hint, color: "var(--error, #e5534b)" }}>⚠️ Durum okunamadı: {heatGuard.error}</div>
              ) : (
                <div style={hint}>{heatGuard.running ? "✅ Çalışıyor." : "⚠️ Çalışmıyor."}</div>
              )}
              {heatGuard.supported && heatGuard.command && (
                <>
                  <div style={hint}>
                    Fansız makinede ısı ağır düzeye çıkınca Düşük Güç Modu'nu açar, ısı normale dönünce kapatır. Yönetici hakkı ister:
                    terminalde sen başlatırsın, şifreyi sen girersin (MyGort şifre istemez). Betik kök sahipli klasöre kopyalanır;
                    Ctrl-C ile durur ve modu kapalı bırakır.
                  </div>
                  <code style={{ ...input, userSelect: "all", whiteSpace: "pre-wrap", wordBreak: "break-all" }}>{heatGuard.command}</code>
                </>
              )}
            </div>
          )}
        </>
      )}
      {invalid.length > 0 && (
        <div style={{ ...hint, color: "var(--error, #e5534b)" }}>⚠️ Geçersiz değer: {invalid.join(", ")}</div>
      )}
      <div style={row}>
        <button type="button" style={button} onClick={save} disabled={invalid.length > 0}>
          Kaydet
        </button>
        <span style={hint}>
          Kayıtlı:{" "}
          {value?.kind === "ollama"
            ? `yerel model ${value.ollama_model || "(seçilmedi)"}`
            : value?.kind === "magnitude"
              ? `Magnitude (${value.magnitude_model ? shortMagnitudeName(value.magnitude_model) : "seçilmedi"})`
              : "uzak model"}
        </span>
      </div>
    </div>
  );
}
