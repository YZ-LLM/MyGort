// Prompt 233: Faz 8 yerel kod yazarının Ollama istemcisi. Bu adrese yalnız proje kodu ve onu yazdıran girdi (proje kuralları,
// iş tanımı, dosyanın içeriği, test çıktısı) gider; şifre, anahtar ya da başka veri gönderilmez, istenmez.
//
// Kaynak: Ollama v0.40.21 belgeleri (github.com/ollama/ollama, v0.40.21 etiketi): docs/api.md ("List Local Models" GET
// /api/tags; "Generate a chat completion" POST /api/chat: `messages`, `think`, `stream`, `options`; cevapta `message.content`,
// `message.thinking`, `done`, `done_reason`, `prompt_eval_count`, `eval_count`, süreler nanosaniye), docs/modelfile.mdx
// (`options`: `seed`, `temperature`, `num_ctx` bağlam penceresi, `num_predict` en çok üretilecek token), docs/capabilities/
// thinking.mdx (`think` true/false/düzey; kapatılamayan modelde false en düşük düzeyi seçer — o durumda da çağrı sürer, cevap
// yine denetlenir; düşünme yeteneği `POST /api/show` cevabındaki `capabilities` listesinden okunur, model adından değil). Belgede çağrıdan önce token sayan
// uç yok: girdi `estimateTokens` ile tahmin edilir, çağrıdan sonra Ollama'nın bildirdiği gerçek sayı (`prompt_eval_count`)
// kaydedilir. Belgede pencere dolunca ne olduğu yazmıyor: çağıran cevabı sayılarla denetler (`ollamaAnswerTruncated`).

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface OllamaModelInfo {
  name: string;
  parameter_size?: string;
  quantization_level?: string;
  size?: number;
  /** Ollama'daki dosya özeti: indirilen sürümün kimliği (aynı ad yeniden indirilip değişirse bu da değişir). */
  digest?: string;
}

export type OllamaModelList = { ok: true; models: OllamaModelInfo[] } | { ok: false; error: string };

/** SAF: ağ hatasının okunur metni (bağlantı reddi, zaman aşımı, HTTP). */
export function describeFetchError(e: unknown): string {
  const err = e as { name?: string; message?: string; cause?: { code?: string; message?: string } };
  if (err?.name === "AbortError" || err?.name === "TimeoutError") return "zaman aşımı";
  const code = err?.cause?.code;
  if (code === "ECONNREFUSED") return "bağlantı reddedildi (Ollama sunucusu çalışmıyor olabilir)";
  if (code) return `${code}: ${err?.cause?.message ?? err?.message ?? ""}`.trim();
  return String(err?.message ?? e).slice(0, 300);
}

/** I/O: Ollama'daki modeller (GET /api/tags), ada göre sıralı. Sunucu kapalıysa ya da cevap bozuksa görünür hata metni. */
export async function listOllamaModels(baseUrl: string, opts: { fetchImpl?: FetchLike; timeoutMs?: number } = {}): Promise<OllamaModelList> {
  const f = opts.fetchImpl ?? fetch;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 5_000);
  try {
    const res = await f(`${baseUrl}/api/tags`, { signal: ctl.signal });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const body = (await res.json()) as { models?: unknown };
    if (!Array.isArray(body.models)) return { ok: false, error: "beklenmeyen cevap (models listesi yok)" };
    const models: OllamaModelInfo[] = [];
    for (const m of body.models as Array<Record<string, unknown> | null>) {
      const name = m?.name;
      if (typeof name !== "string" || name === "") continue;
      const d = (m?.details ?? {}) as Record<string, unknown>;
      const params = d.parameter_size;
      const quant = d.quantization_level;
      const size = m?.size;
      const digest = m?.digest;
      models.push({
        name,
        ...(typeof params === "string" ? { parameter_size: params } : {}),
        ...(typeof quant === "string" ? { quantization_level: quant } : {}),
        ...(typeof size === "number" ? { size } : {}),
        ...(typeof digest === "string" && digest !== "" ? { digest } : {}),
      });
    }
    return { ok: true, models: models.sort((a, b) => a.name.localeCompare(b.name)) };
  } catch (e) {
    return { ok: false, error: describeFetchError(e) };
  } finally {
    clearTimeout(timer);
  }
}

/** I/O: Ollama `/api/show`: `model_info` (GGUF anahtarları: katman, dikkat başı, bağlam) ve sohbet şablonu; okunamazsa null. */
export async function ollamaModelInfo(
  baseUrl: string,
  model: string,
  opts: { fetchImpl?: FetchLike; timeoutMs?: number } = {},
): Promise<{ info: Record<string, unknown> | null; template: string | null } | null> {
  const f = opts.fetchImpl ?? fetch;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 10_000);
  try {
    const res = await f(`${baseUrl}/api/show`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model }),
      signal: ctl.signal,
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { model_info?: unknown; template?: unknown };
    const info = body.model_info;
    return {
      info: info !== null && typeof info === "object" ? (info as Record<string, unknown>) : null,
      template: typeof body.template === "string" ? body.template : null,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * I/O: modelin bildirdiği yetenekler (`POST /api/show`, `capabilities`: ör. "completion", "tools", "thinking"). Okunamazsa
 * null. Ümit 2026-12-20: LLM önerisi araç çağıramayan modeli ajan rollerine atamamak için `tools`a bakar.
 */
export async function ollamaCapabilities(
  baseUrl: string,
  model: string,
  opts: { fetchImpl?: FetchLike; timeoutMs?: number } = {},
): Promise<string[] | null> {
  const f = opts.fetchImpl ?? fetch;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 10_000);
  try {
    const res = await f(`${baseUrl}/api/show`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model }),
      signal: ctl.signal,
    });
    if (!res.ok) return null;
    const caps = ((await res.json()) as { capabilities?: unknown }).capabilities;
    return Array.isArray(caps) ? caps.filter((c): c is string => typeof c === "string") : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * SAF: girdinin token tahmini — UTF-8 bayt sayısının üçte biri, yukarı yuvarlanmış. Kod ve İngilizce metinde gerçek sayının
 * üstünde kalır (sınırın güvenli tarafı); Türkçe harfler iki bayt olduğundan Türkçe metinde de üstte kalır. Gerçek sayı
 * çağrıdan sonra Ollama'dan okunur ve fark kaydedilir.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(Buffer.byteLength(text, "utf8") / 3);
}

// Ümit 2026-12-20: Ollama, MyGort'un tek yerel çalışma ortamı. Tek yuva yöneticisi (local-models.ts) Ollama
// modelini bu yardımcılarla boşaltır. Yükleme ayrı bir çağrı değildir: ilk istek modeli yükler (Ollama belgesi, docs/api.md
// "Load a model" / "Unload a model": boş istem ve `keep_alive: 0` modeli bellekten boşaltır; GET /api/ps yüklü modeller).

/** Ollama model kimliği öneki: faz ayarlarında `ollama:<ad>` Ollama'daki `<ad>` modelini gösterir. */
export const OLLAMA_MODEL_PREFIX = "ollama:";
export const OLLAMA_DEFAULT_URL = "http://127.0.0.1:11434";

/** SAF: kimlik Ollama modeli mi. */
export function isOllamaModel(modelId: string | undefined | null): boolean {
  return typeof modelId === "string" && modelId.startsWith(OLLAMA_MODEL_PREFIX) && modelId.length > OLLAMA_MODEL_PREFIX.length;
}

/** SAF: `ollama:<ad>` → `<ad>` (önek yoksa kimliğin kendisi). */
export function ollamaModelName(modelId: string): string {
  return modelId.startsWith(OLLAMA_MODEL_PREFIX) ? modelId.slice(OLLAMA_MODEL_PREFIX.length) : modelId;
}

let activeOllamaUrl = OLLAMA_DEFAULT_URL;
/** Etkin Ollama adresi: ayarlardaki `ollama_url` (tek kaynak); config yüklenirken ayarlanır. */
export function setActiveOllamaUrl(url: string | undefined | null): void {
  const u = typeof url === "string" ? url.trim().replace(/\/+$/, "") : "";
  activeOllamaUrl = /^https?:\/\/\S+$/.test(u) ? u : OLLAMA_DEFAULT_URL;
}
export function getActiveOllamaUrl(): string {
  return activeOllamaUrl;
}

/**
 * Ümit 2026-12-22: `local_models.this_computer` false ise MyGort bu bilgisayarda yerel model çalıştırmaz, indirmez ve
 * çalıştırıcı kurmaz (Ollama, Splash, llama.cpp); başka bilgisayardaki sunucular kullanılmaya devam eder.
 */
let runOnThisComputer = true;
export function setRunOnThisComputer(on: boolean): void {
  runOnThisComputer = on;
}
/** Bu bilgisayarda çalıştırma kapalıysa görünür neden; açıksa null. */
export function thisComputerRefusal(): string | null {
  return runOnThisComputer
    ? null
    : "Bu bilgisayarda yerel model çalıştırma kapalı (Ayarlar → Yerel modeller → Bu bilgisayarda çalıştır); modeli başka bir bilgisayardaki sunucudan kullan";
}
/** SAF: adres bu bilgisayarı mı gösteriyor (okunamayan adres de bu bilgisayar sayılır). */
export function isThisComputerUrl(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return true;
  }
  return host === "localhost" || host === "0.0.0.0" || host === "[::1]" || host === "[::]" || /^127\./.test(host);
}
/** Sunucu adresi bu bilgisayarsa ve burada çalıştırma kapalıysa neden; değilse null. */
export function refusalForUrl(url: string): string | null {
  return isThisComputerUrl(url) ? thisComputerRefusal() : null;
}

/** I/O: Ollama sürümü (GET /api/version); okunamazsa null. */
export async function ollamaVersion(baseUrl: string, opts: { fetchImpl?: FetchLike; timeoutMs?: number } = {}): Promise<string | null> {
  const f = opts.fetchImpl ?? fetch;
  try {
    const res = await f(`${baseUrl}/api/version`, { signal: AbortSignal.timeout(opts.timeoutMs ?? 5000) });
    if (!res.ok) return null;
    const v = ((await res.json()) as { version?: unknown }).version;
    return typeof v === "string" && v ? v : null;
  } catch {
    return null;
  }
}

/** I/O: hatalı yanıtın durum kodu ve Ollama'nın yazdığı neden ({"error": …}); "HTTP 500" tek başına nedeni söylemiyordu
 *  (canlı 2026-12-20: uzak makinede model yüklenemedi, neden görünmedi). */
export async function httpErrorText(res: Response): Promise<string> {
  const body = await res.text().catch(() => "");
  let reason = body.trim();
  try {
    const j = JSON.parse(body) as { error?: unknown };
    if (typeof j.error === "string") reason = j.error;
  } catch {
    // JSON değil: düz metin olduğu gibi
  }
  return reason ? `HTTP ${res.status}: ${reason.slice(0, 300)}` : `HTTP ${res.status}`;
}

/** I/O: modeli bellekten boşalt (POST /api/generate, `keep_alive: 0`). Hata metni döner, ok ise null. */
export async function ollamaUnload(baseUrl: string, model: string, opts: { fetchImpl?: FetchLike; timeoutMs?: number } = {}): Promise<string | null> {
  const f = opts.fetchImpl ?? fetch;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 20_000);
  try {
    const res = await f(`${baseUrl}/api/generate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model, keep_alive: 0 }),
      signal: ctl.signal,
    });
    return res.ok ? null : `HTTP ${res.status}`;
  } catch (e) {
    return describeFetchError(e);
  } finally {
    clearTimeout(timer);
  }
}

export interface OllamaLoadedModel {
  name: string;
  /** Modelin yüklendiği bağlam uzunluğu (Ollama bildirmezse null). */
  context_length: number | null;
  /** Bellekte kapladığı bayt (`size_vram`, yoksa `size`); bildirilmezse null. */
  size_bytes?: number | null;
}
export type OllamaLoadedList = { ok: true; models: OllamaLoadedModel[] } | { ok: false; error: string };

/**
 * I/O: modeli belleğe yükler (POST /api/generate, istemsiz; belge "Load a model"). Bağlam uzunluğu sunucunun ayarından gelir
 * (OLLAMA_CONTEXT_LENGTH): Anthropic uyumlu uç istek başına bağlam ayarı almaz. Hata metni döner, ok ise null.
 */
export async function ollamaLoad(baseUrl: string, model: string, opts: { fetchImpl?: FetchLike; timeoutMs?: number } = {}): Promise<string | null> {
  const refusal = refusalForUrl(baseUrl);
  if (refusal) return refusal;
  const f = opts.fetchImpl ?? fetch;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 180_000);
  try {
    const res = await f(`${baseUrl}/api/generate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model, stream: false }),
      signal: ctl.signal,
    });
    return res.ok ? null : await httpErrorText(res);
  } catch (e) {
    return describeFetchError(e);
  } finally {
    clearTimeout(timer);
  }
}

/** SAF: yüklü modelin bağlamı yetmiyorsa görünür neden; yetiyorsa ya da bilinmiyorsa null. */
export function ollamaContextShortfall(model: string, loaded: number | null, required: number): string | null {
  if (loaded === null || loaded >= required) return null;
  return (
    `Ollama modeli ${model} yalnız ${loaded} token bağlamla yüklendi; MyGort ${required} token istiyor. ` +
    `Uzun istemler kesilirdi. Ollama'yı kapatın, MyGort açılışta onu doğru ayarla başlatır ` +
    `(ya da kendiniz OLLAMA_CONTEXT_LENGTH=${required} ile başlatın).`
  );
}

/** I/O: bellekte yüklü Ollama modelleri (GET /api/ps). Sunucu kapalıysa ya da cevap bozuksa görünür hata. */
export async function ollamaLoadedModels(
  baseUrl: string,
  opts: { fetchImpl?: FetchLike; timeoutMs?: number } = {},
): Promise<OllamaLoadedList> {
  const f = opts.fetchImpl ?? fetch;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 5_000);
  try {
    const res = await f(`${baseUrl}/api/ps`, { signal: ctl.signal });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const body = (await res.json()) as {
      models?: Array<{ name?: unknown; model?: unknown; context_length?: unknown; size_vram?: unknown; size?: unknown }>;
    };
    if (!body || !Array.isArray(body.models)) return { ok: false, error: "beklenmeyen /api/ps cevabı" };
    const models: OllamaLoadedModel[] = [];
    for (const m of body.models) {
      const name = typeof m.name === "string" ? m.name : typeof m.model === "string" ? m.model : "";
      if (!name) continue;
      const size = typeof m.size_vram === "number" && m.size_vram > 0 ? m.size_vram : typeof m.size === "number" ? m.size : null;
      models.push({ name, context_length: typeof m.context_length === "number" ? m.context_length : null, ...(size !== null ? { size_bytes: size } : {}) });
    }
    return { ok: true, models };
  } catch (e) {
    return { ok: false, error: describeFetchError(e) };
  } finally {
    clearTimeout(timer);
  }
}

export interface OllamaPullProgress {
  status: string;
  completed: number | null;
  total: number | null;
}

/**
 * I/O: modeli indirir (POST /api/pull, akışlı; belge "Pull a Model": satır başına `status`, varsa `completed`/`total`, sonunda
 * `success`; hata satırı `error`). Ad Hugging Face için `hf.co/<depo>:<kuant>`. Hata metni döner, ok ise null.
 */
export async function ollamaPull(
  baseUrl: string,
  model: string,
  onProgress: (p: OllamaPullProgress) => void,
  opts: { fetchImpl?: FetchLike; idleTimeoutMs?: number } = {},
): Promise<string | null> {
  const refusal = refusalForUrl(baseUrl);
  if (refusal) return refusal;
  const f = opts.fetchImpl ?? fetch;
  const ctl = new AbortController();
  const idle = opts.idleTimeoutMs ?? 120_000;
  let timer = setTimeout(() => ctl.abort(), idle);
  try {
    const res = await f(`${baseUrl}/api/pull`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model, stream: true }),
      signal: ctl.signal,
    });
    if (!res.ok || !res.body) return `HTTP ${res.status}`;
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    let success = false;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      clearTimeout(timer);
      timer = setTimeout(() => ctl.abort(), idle);
      buf += dec.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const j = JSON.parse(line) as { status?: unknown; completed?: unknown; total?: unknown; error?: unknown };
        if (typeof j.error === "string") return j.error;
        const status = typeof j.status === "string" ? j.status : "";
        if (status === "success") success = true;
        onProgress({
          status,
          completed: typeof j.completed === "number" ? j.completed : null,
          total: typeof j.total === "number" ? j.total : null,
        });
      }
    }
    return success ? null : "indirme 'success' satırı olmadan bitti";
  } catch (e) {
    return describeFetchError(e);
  } finally {
    clearTimeout(timer);
  }
}

export interface OllamaSpeed {
  /** Üretim hızı (token/sn): `eval_count / eval_duration`. */
  tokensPerSecond: number;
  /** Bellekte kapladığı bayt (GET /api/ps `size_vram`, yoksa `size`); okunamazsa null. */
  residentBytes: number | null;
  contextLength: number | null;
}

/**
 * I/O: modelin bu makinedeki gerçek üretim hızını ölçer (POST /api/generate, akışsız, kısa sabit istem; cevaptaki
 * `eval_count` ve `eval_duration` nanosaniye). Bellekteki boyutu ve bağlamı /api/ps'ten okur. Hata metni ya da ölçüm.
 */
export async function ollamaMeasureSpeed(
  baseUrl: string,
  model: string,
  opts: { fetchImpl?: FetchLike; timeoutMs?: number } = {},
): Promise<{ ok: true; speed: OllamaSpeed } | { ok: false; error: string }> {
  const f = opts.fetchImpl ?? fetch;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 300_000);
  try {
    const res = await f(`${baseUrl}/api/generate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model,
        prompt: "Write a short Python function that reverses a string, then explain it in two sentences.",
        stream: false,
        think: false,
        options: { num_predict: 96, temperature: 0, seed: 1 },
      }),
      signal: ctl.signal,
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const j = (await res.json()) as { eval_count?: unknown; eval_duration?: unknown };
    const n = typeof j.eval_count === "number" ? j.eval_count : 0;
    const ns = typeof j.eval_duration === "number" ? j.eval_duration : 0;
    if (n <= 0 || ns <= 0) return { ok: false, error: "cevapta eval_count ya da eval_duration yok" };
    const ps = await ollamaLoadedModels(baseUrl, { fetchImpl: f });
    const row = ps.ok ? ps.models.find((m) => m.name === model) : undefined;
    return {
      ok: true,
      speed: { tokensPerSecond: n / (ns / 1e9), residentBytes: row?.size_bytes ?? null, contextLength: row?.context_length ?? null },
    };
  } catch (e) {
    return { ok: false, error: describeFetchError(e) };
  } finally {
    clearTimeout(timer);
  }
}
