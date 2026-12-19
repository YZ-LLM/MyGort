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
      models.push({
        name,
        ...(typeof params === "string" ? { parameter_size: params } : {}),
        ...(typeof quant === "string" ? { quantization_level: quant } : {}),
        ...(typeof size === "number" ? { size } : {}),
      });
    }
    return { ok: true, models: models.sort((a, b) => a.name.localeCompare(b.name)) };
  } catch (e) {
    return { ok: false, error: describeFetchError(e) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * I/O: seçilen yerel yazar kullanılabilir mi — null (hazır) ya da görünür neden: model seçilmedi, sunucuya ulaşılamadı, model
 * Ollama'nın listesinde yok.
 */
export async function localModelUnavailableReason(
  w: { ollama_url: string; ollama_model: string },
  opts: { fetchImpl?: FetchLike } = {},
): Promise<string | null> {
  if (!w.ollama_model) return "Ayarlar'da yerel model seçilmedi";
  const list = await listOllamaModels(w.ollama_url, opts);
  if (!list.ok) return `Ollama sunucusuna ulaşılamadı (${w.ollama_url}): ${list.error}`;
  if (!list.models.some((m) => m.name === w.ollama_model)) return `seçilen model Ollama'nın listesinde yok: ${w.ollama_model}`;
  return null;
}

/**
 * I/O: model düşünmeyi destekliyor mu — Ollama'nın model bilgisi (`POST /api/show`, `capabilities` listesi, docs/api.md "Show
 * Model Information"; düşünme yeteneğinin adı `thinking`, docs/capabilities/thinking.mdx). true: listede `thinking` var;
 * false: liste var, `thinking` yok; null: bilgi okunamadı. Karar modelin bildirdiği yetenekten gelir, model adından değil.
 */
export async function ollamaModelThinks(
  baseUrl: string,
  model: string,
  opts: { fetchImpl?: FetchLike; timeoutMs?: number } = {},
): Promise<boolean | null> {
  const caps = await ollamaCapabilities(baseUrl, model, opts);
  return caps === null ? null : caps.includes("thinking");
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

export interface OllamaChatRequest {
  baseUrl: string;
  model: string;
  system: string;
  user: string;
  num_ctx: number;
  num_predict: number;
  temperature: number;
  seed: number;
  /** Verilmezse alan gönderilmez (modelin varsayılanı); false düşünmeyi kapatır. */
  think?: boolean;
  /** Toplam süre sınırı. */
  timeoutMs: number;
  /** Akışta bu kadar süre hiç parça gelmezse çağrı kesilir. */
  idleTimeoutMs?: number;
}

export interface OllamaChatAnswer {
  content: string;
  thinking: string;
  /** Ollama'nın bitiş nedeni ("stop", "length", …); gelmediyse "". */
  done_reason: string;
  /** Ollama'nın bildirdiği gerçek girdi token sayısı; gelmediyse null. */
  prompt_eval_count: number | null;
  /** Ollama'nın bildirdiği üretilen token sayısı (düşünme dahil); gelmediyse null. */
  eval_count: number | null;
  ms: number;
}

export type OllamaChatResult = ({ ok: true } & OllamaChatAnswer) | ({ ok: false; error: string } & OllamaChatAnswer);

/** SAF: /api/chat isteğinin gövdesi (testler istek gövdesini buna göre denetler). */
export function ollamaChatBody(req: OllamaChatRequest): Record<string, unknown> {
  return {
    model: req.model,
    messages: [
      { role: "system", content: req.system },
      { role: "user", content: req.user },
    ],
    stream: true,
    options: { num_ctx: req.num_ctx, num_predict: req.num_predict, temperature: req.temperature, seed: req.seed },
    ...(req.think === undefined ? {} : { think: req.think }),
  };
}

/**
 * SAF: cevap kesik mi — Ollama "length" dediyse, üretilen sayı cevap sınırına ulaştıysa ya da girdi ve üretilen birlikte
 * pencereyi doldurduysa. Kesik cevap "kod yok" sayılır (yarım dosya yazılmaz).
 */
export function ollamaAnswerTruncated(a: Pick<OllamaChatAnswer, "done_reason" | "prompt_eval_count" | "eval_count">, w: { num_ctx: number; num_predict: number }): boolean {
  if (a.done_reason === "length") return true;
  if (a.eval_count !== null && a.eval_count >= w.num_predict) return true;
  return a.prompt_eval_count !== null && a.eval_count !== null && a.prompt_eval_count + a.eval_count >= w.num_ctx;
}

/**
 * I/O: tek sohbet çağrısı (POST /api/chat, akışlı). Akış satırları biriktirilir: `message.content`, `message.thinking`; son
 * satırdan bitiş nedeni ve sayılar. Ağ hatası, HTTP hatası, akıştaki `error`, zaman aşımı ya da bitiş satırı gelmeden kapanan
 * akış `ok: false` döner (o ana kadar gelen metinle).
 */
export async function ollamaChat(req: OllamaChatRequest, opts: { fetchImpl?: FetchLike } = {}): Promise<OllamaChatResult> {
  const f = opts.fetchImpl ?? fetch;
  const started = Date.now();
  const ctl = new AbortController();
  // Zamanlayıcıların ve akış okuyucusunun değiştirdiği durum (kapanışlar içinden yazılır).
  const run = { why: "", done: false };
  const total = setTimeout(() => {
    run.why = `zaman aşımı (${Math.round(req.timeoutMs / 1000)} sn)`;
    ctl.abort();
  }, req.timeoutMs);
  const timers: { idle: ReturnType<typeof setTimeout> | null } = { idle: null };
  const touch = () => {
    if (!req.idleTimeoutMs) return;
    if (timers.idle) clearTimeout(timers.idle);
    timers.idle = setTimeout(() => {
      run.why = `akış ${Math.round((req.idleTimeoutMs ?? 0) / 1000)} sn boyunca durdu`;
      ctl.abort();
    }, req.idleTimeoutMs);
  };
  const ans: OllamaChatAnswer = { content: "", thinking: "", done_reason: "", prompt_eval_count: null, eval_count: null, ms: 0 };
  const fail = (error: string): OllamaChatResult => ({ ok: false, error, ...ans, ms: Date.now() - started });
  try {
    touch();
    const res = await f(`${req.baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(ollamaChatBody(req)),
      signal: ctl.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      let msg = text;
      try {
        msg = String((JSON.parse(text) as { error?: unknown }).error ?? text);
      } catch {
        // gövde JSON değil: ham metin
      }
      return fail(`HTTP ${res.status}: ${msg.slice(0, 300)}`);
    }
    if (!res.body) return fail("cevap gövdesi yok");
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    const take = (line: string): string | null => {
      if (line.trim() === "") return null;
      let o: Record<string, unknown>;
      try {
        o = JSON.parse(line) as Record<string, unknown>;
      } catch {
        return `bozuk akış satırı: ${line.slice(0, 120)}`;
      }
      if (typeof o.error === "string") return o.error;
      const m = (o.message ?? {}) as Record<string, unknown>;
      if (typeof m.content === "string") ans.content += m.content;
      if (typeof m.thinking === "string") ans.thinking += m.thinking;
      if (o.done === true) {
        run.done = true;
        ans.done_reason = typeof o.done_reason === "string" ? o.done_reason : "";
        ans.prompt_eval_count = typeof o.prompt_eval_count === "number" ? o.prompt_eval_count : null;
        ans.eval_count = typeof o.eval_count === "number" ? o.eval_count : null;
      }
      return null;
    };
    for (;;) {
      const { value, done: end } = await reader.read();
      if (value) {
        touch();
        buf += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const err = take(buf.slice(0, nl));
          buf = buf.slice(nl + 1);
          if (err) {
            await reader.cancel().catch(() => undefined);
            return fail(err);
          }
        }
      }
      if (end) break;
    }
    const err = take(buf + decoder.decode());
    if (err) return fail(err);
    if (!run.done) return fail("akış bitiş satırı gelmeden kapandı");
    return { ok: true, ...ans, ms: Date.now() - started };
  } catch (e) {
    return fail(run.why || describeFetchError(e));
  } finally {
    clearTimeout(total);
    if (timers.idle) clearTimeout(timers.idle);
  }
}

// Ümit 2026-12-20: Ollama, Magnitude'un yanında ikinci yerel çalışma ortamı. Tek yuva yöneticisi (magnitude.ts) Ollama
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
/** Etkin Ollama adresi: ayarlardaki `phase8_writer.ollama_url` (tek kaynak); config yüklenirken ayarlanır. */
export function setActiveOllamaUrl(url: string | undefined | null): void {
  const u = typeof url === "string" ? url.trim().replace(/\/+$/, "") : "";
  activeOllamaUrl = /^https?:\/\/\S+$/.test(u) ? u : OLLAMA_DEFAULT_URL;
}
export function getActiveOllamaUrl(): string {
  return activeOllamaUrl;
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
    return res.ok ? null : `HTTP ${res.status}`;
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
