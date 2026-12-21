// llama — llama.cpp (llama-server) üçüncü yerel çalıştırıcı: uzak Linux sunucuda ya da bu Mac'te kullanıcı tarafından
// başlatılan llama-server'a bağlanır (Ümit 2026-12-21: "MyGort'a llama.cpp runtime desteği ekle, Linux tarafında
// llama-server'ı ben başlatırım"). Otomatik çalıştırıcı geçişi local-runtime-manager.ts içindedir (2026-12-21).
//
// llama-server OpenAI uyumlu `GET /v1/models` ve Anthropic uyumlu `POST /v1/messages` sunar (llama.cpp, Ocak 2026'dan beri).
// MyGort'un yerel istemcisi (local-models: makeLocalAnthropicClient) Anthropic Messages biçimini kullandığı için `llama:`
// modeller Ollama / Splash ile aynı istemciden, yalnız başka adrese (`llama_url`) gider.
// Adres tek kaynak: ayarlardaki `llama_url`; yoksa `MYGORT_LLAMA_URL` ortam değişkeni; o da yoksa varsayılan 8080.

import { describeFetchError, type FetchLike } from "./ollama.js";

/** llama.cpp model kimliği öneki: faz ayarlarında `llama:<ad>` llama-server'daki `<ad>` modelini gösterir. */
export const LLAMA_MODEL_PREFIX = "llama:";
export const DEFAULT_LLAMA_URL = "http://127.0.0.1:8080";
/** Model listesi için kısa süre: kapalı sunucu ayar ekranını bekletmesin. */
export const LLAMA_LIST_TIMEOUT_MS = 3_500;

/** SAF: kimlik llama.cpp modeli mi. */
export function isLlamaModel(modelId: string | undefined | null): boolean {
  return typeof modelId === "string" && modelId.startsWith(LLAMA_MODEL_PREFIX) && modelId.length > LLAMA_MODEL_PREFIX.length;
}

/** SAF: `llama:<ad>` → `<ad>` (önek yoksa kimliğin kendisi). */
export function llamaModelName(modelId: string): string {
  return modelId.startsWith(LLAMA_MODEL_PREFIX) ? modelId.slice(LLAMA_MODEL_PREFIX.length) : modelId;
}

/** SAF: adres biçimi geçerli mi (http/https). */
export function isValidLlamaUrl(url: string): boolean {
  return /^https?:\/\/\S+$/.test(url.trim().replace(/\/+$/, ""));
}

/**
 * SAF: llama-server adresi. Önce ayardaki `llama_url`, yoksa `MYGORT_LLAMA_URL`, yoksa varsayılan. Sondaki `/` atılır.
 */
export function resolveLlamaUrl(
  file: { llama_url?: unknown },
  env: Record<string, string | undefined> = process.env,
): string {
  for (const raw of [file?.llama_url, env.MYGORT_LLAMA_URL]) {
    const url = typeof raw === "string" ? raw.trim().replace(/\/+$/, "") : "";
    if (/^https?:\/\/\S+$/.test(url)) return url;
  }
  return DEFAULT_LLAMA_URL;
}

let activeLlamaUrl = DEFAULT_LLAMA_URL;
/** Etkin llama-server adresi: config yüklenirken ve kayıtta ayarlanır. */
export function setActiveLlamaUrl(url: string | undefined | null): void {
  const u = typeof url === "string" ? url.trim().replace(/\/+$/, "") : "";
  activeLlamaUrl = /^https?:\/\/\S+$/.test(u) ? u : DEFAULT_LLAMA_URL;
}
export function getActiveLlamaUrl(): string {
  return activeLlamaUrl;
}

export interface LlamaModelInfo {
  /** llama-server'ın bildirdiği model adı (çoğu kurulumda GGUF yolu ya da `--alias`). */
  name: string;
}

export interface LlamaModelsResult {
  ok: boolean;
  url: string;
  models: LlamaModelInfo[];
  error?: string;
}

/** SAF: `/v1/models` cevabından model adları. OpenAI biçimi `{ data: [{ id }] }`; bazı sürümler `{ models: [{ name | model }] }`. */
export function parseLlamaModels(body: unknown): LlamaModelInfo[] | null {
  if (!body || typeof body !== "object") return null;
  const b = body as { data?: unknown; models?: unknown };
  const list = Array.isArray(b.data) ? b.data : Array.isArray(b.models) ? b.models : null;
  if (!list) return null;
  const names: string[] = [];
  for (const m of list as Array<Record<string, unknown> | string | null>) {
    const n =
      typeof m === "string"
        ? m
        : [m?.id, m?.name, m?.model].find((v): v is string => typeof v === "string" && v.trim() !== "");
    if (typeof n === "string" && n.trim() !== "" && !names.includes(n.trim())) names.push(n.trim());
  }
  return names.sort((a, b2) => a.localeCompare(b2)).map((name) => ({ name }));
}

function llamaFetchError(e: unknown, url: string): string {
  const msg = describeFetchError(e).replace("Ollama sunucusu çalışmıyor olabilir", "llama-server çalışmıyor olabilir");
  const code = (e as { cause?: { code?: string } })?.cause?.code;
  if (code === "ECONNREFUSED" || code === "EHOSTUNREACH" || code === "ENETUNREACH" || code === "EHOSTDOWN") {
    return `${url} adresine ulaşılamadı (${msg}); llama-server başlatılmış mı?`;
  }
  return msg;
}

/**
 * I/O: llama-server'daki modeller (`GET <url>/v1/models`). Sunucu kapalıysa, zaman aşımında ya da cevap bozuksa
 * `ok: false` ve okunur hata; istisna fırlatmaz.
 */
export async function listLlamaModels(
  url: string,
  opts: { fetchImpl?: FetchLike; timeoutMs?: number } = {},
): Promise<LlamaModelsResult> {
  const base = url.trim().replace(/\/+$/, "");
  if (!/^https?:\/\/\S+$/.test(base)) return { ok: false, url: base, models: [], error: "adres http:// ya da https:// ile başlamalı" };
  const f = opts.fetchImpl ?? fetch;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? LLAMA_LIST_TIMEOUT_MS);
  try {
    const res = await f(`${base}/v1/models`, { signal: ctl.signal });
    if (res.status === 503) return { ok: false, url: base, models: [], error: "llama-server modeli hâlâ yüklüyor (HTTP 503)" };
    if (!res.ok) return { ok: false, url: base, models: [], error: `HTTP ${res.status}` };
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      return { ok: false, url: base, models: [], error: "beklenmeyen cevap (JSON değil)" };
    }
    const models = parseLlamaModels(body);
    if (!models) return { ok: false, url: base, models: [], error: "beklenmeyen cevap (model listesi yok)" };
    return { ok: true, url: base, models };
  } catch (e) {
    return { ok: false, url: base, models: [], error: llamaFetchError(e, base) };
  } finally {
    clearTimeout(timer);
  }
}
