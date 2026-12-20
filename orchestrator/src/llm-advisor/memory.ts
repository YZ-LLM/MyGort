// llm-advisor/memory — bir modelin çalışırken kapladığı bellek: dosya + bağlam belleği (KV cache) + çalışma payı.
// Eski sabit 1,5 GB bağlam payının (CONTEXT_OVERHEAD_BYTES) yerine geçer (kural 15: yeni mekanizma değil, aynı hesabın doğrusu).
//
// Bağlam belleği modelin yapısına ve bağlam uzunluğuna göre büyür; her katman için KV başı × (anahtar + değer boyu) × token × 2 bayt.
// Ollama KV belleğini varsayılan olarak f16 (2 bayt) tutar; MyGort `OLLAMA_KV_CACHE_TYPE` vermez. Kayan pencereli katman (dosyada
// `attention.sliding_window_pattern` ile işaretli, ör. Gemma 4) yalnız pencere kadar token tutar ve kendi baş boyunu (`*_swa`)
// kullanır. Dosyada düzen yoksa llama.cpp'nin kendi kodundaki düzen (KNOWN_SLIDING_PERIOD) kullanılır; o da yoksa bütün katmanlar
// tam bağlamla sayılır (güvenli taraf). Karma modellerde (`full_attention_interval`, ör. Qwen 3.5) yalnız her N. katman bağlam
// tutar; ötekilerin sabit küçük durumu çalışma payına girer.
// Yapı kaynağı: Hugging Face adayında GGUF dosyasının başlığı (HTTP Range ile ilk birkaç MB), kurulu modelde Ollama `/api/show`
// `model_info`. İkisi de aynı GGUF anahtarlarını taşır (`<mimari>.block_count`, `<mimari>.attention.head_count_kv` …).

import type { FetchLike } from "../ollama.js";

const GB = 1073741824;
/** Hesap arabelleği ve çalışma ortamı için sabit pay (bağlamdan bağımsız kısım). */
export const RUNTIME_OVERHEAD_BYTES = 0.5 * GB;
/** KV belleğinde bir öğenin baytı (f16). */
export const KV_BYTES_PER_ELEMENT = 2;
/** GGUF başlığı için okunacak bayt: önce küçük, anahtarlar bulunmazsa büyük. */
export const GGUF_HEAD_BYTES = [2 * 1048576, 16 * 1048576] as const;

/**
 * Pencere düzenini dosyaya yazmayan mimariler: llama.cpp kodundaki düzen (n katmanda bir tam bağlamlı katman, gerisi pencereli).
 * Gemma 2: tek sıradaki katmanlar tam; Gemma 3: her 6. katman tam.
 */
export const KNOWN_SLIDING_PERIOD: Readonly<Record<string, number>> = { gemma2: 2, gemma3: 6 };

export interface LayerShape {
  kvHeads: number;
  keyLength: number;
  valueLength: number;
  /** Kayan pencereli katmanda tutulan en çok token; tam bağlamlı katmanda null. */
  window: number | null;
}

export interface ModelShape {
  architecture: string;
  layers: LayerShape[];
  /** Modelin desteklediği en uzun bağlam (bilinmiyorsa null). */
  contextLength: number | null;
}

/** SAF: bağlam belleği (bayt). */
/** Bağlam: token sayısı ve bağlam belleğinde eleman başına bayt (16 bit = 2, Ollama `q8_0` = 1). */
export interface ContextSpec {
  tokens: number;
  kvBytes: number;
}

/** SAF: yalnız token verildiyse bağlam belleği 16 bit sayılır (Ollama varsayılanı). */
export function toContextSpec(c: number | ContextSpec): ContextSpec {
  return typeof c === "number" ? { tokens: c, kvBytes: KV_BYTES_PER_ELEMENT } : c;
}

export function kvCacheBytes(s: ModelShape, context: number | ContextSpec): number {
  const { tokens: ctx, kvBytes } = toContextSpec(context);
  let total = 0;
  for (const l of s.layers) {
    const tokens = l.window === null ? ctx : Math.min(l.window, ctx);
    total += l.kvHeads * (l.keyLength + l.valueLength) * tokens * kvBytes;
  }
  return total;
}

/** SAF: dosyanın dışında gereken bellek (bağlam belleği + çalışma payı). */
export function extraLoadBytes(s: ModelShape, context: number | ContextSpec): number {
  return kvCacheBytes(s, context) + RUNTIME_OVERHEAD_BYTES;
}

const num = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) return v;
  if (typeof v === "bigint" && v > 0n) return Number(v);
  return null;
};

/** Katman başına değer: dizi ise o katmanınki (eksikse dizinin en büyüğü), tek sayı ise hepsine aynı. */
const perLayer = (v: unknown, i: number): number | null => {
  if (!Array.isArray(v)) return num(v);
  const own = num(v[i]);
  if (own !== null) return own;
  const ns = v.map(num).filter((n): n is number => n !== null);
  return ns.length > 0 ? Math.max(...ns) : null;
};

/** SAF: GGUF anahtarlarından yapı; zorunlu anahtar yoksa null. */
export function shapeFromMetadata(meta: Readonly<Record<string, unknown>>): ModelShape | null {
  const arch = meta["general.architecture"];
  if (typeof arch !== "string" || arch === "") return null;
  const k = (s: string) => meta[`${arch}.${s}`];
  const count = num(k("block_count"));
  if (count === null) return null;
  const embed = num(k("embedding_length"));
  const window = num(k("attention.sliding_window"));
  const pattern = k("attention.sliding_window_pattern");
  const period = KNOWN_SLIDING_PERIOD[arch];
  const isSliding = (i: number): boolean =>
    window !== null && (Array.isArray(pattern) ? pattern[i] === true : period !== undefined && (i + 1) % period !== 0);
  const fullEvery = num(k("full_attention_interval"));
  const layers: LayerShape[] = [];
  for (let i = 0; i < count; i++) {
    if (fullEvery !== null && (i + 1) % fullEvery !== 0) continue;
    const sliding = isSliding(i);
    const heads = perLayer(k("attention.head_count"), i);
    const kvHeads = perLayer(k("attention.head_count_kv"), i) ?? heads;
    const fullKey = num(k("attention.key_length")) ?? (embed !== null && heads !== null ? embed / heads : null);
    const keyLength = (sliding ? num(k("attention.key_length_swa")) : null) ?? fullKey;
    const valueLength = (sliding ? num(k("attention.value_length_swa")) : null) ?? num(k("attention.value_length")) ?? keyLength;
    if (kvHeads === null || keyLength === null || valueLength === null) return null;
    layers.push({ kvHeads, keyLength, valueLength, window: sliding ? window : null });
  }
  return { architecture: arch, layers, contextLength: num(k("context_length")) };
}

class Truncated extends Error {}

/**
 * SAF: GGUF başlığındaki anahtar–değer çiftleri (v2/v3, küçük uçlu). Bayt dizisi bitince okunanı döndürür (`complete: false`).
 * Dizilerin içeriği (ör. tokenizer sözlüğü) yapı için gerekmez: sayı dizileri tutulur, metin dizileri atlanır.
 */
export function parseGgufMetadata(buf: Uint8Array): { meta: Record<string, unknown>; complete: boolean } {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const meta: Record<string, unknown> = {};
  let o = 0;
  const need = (n: number) => {
    if (o + n > buf.byteLength) throw new Truncated();
  };
  const u32 = () => (need(4), (o += 4), view.getUint32(o - 4, true));
  const u64 = () => (need(8), (o += 8), Number(view.getBigUint64(o - 8, true)));
  const str = () => {
    const n = u64();
    need(n);
    o += n;
    return new TextDecoder().decode(buf.subarray(o - n, o));
  };
  const SIZES: Record<number, number> = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };
  const scalar = (t: number): unknown => {
    const sz = SIZES[t];
    if (t === 8) return str();
    if (sz === undefined) throw new Error(`GGUF: bilinmeyen değer türü ${t}`);
    need(sz);
    o += sz;
    const at = o - sz;
    switch (t) {
      case 0: return view.getUint8(at);
      case 1: return view.getInt8(at);
      case 2: return view.getUint16(at, true);
      case 3: return view.getInt16(at, true);
      case 4: return view.getUint32(at, true);
      case 5: return view.getInt32(at, true);
      case 6: return view.getFloat32(at, true);
      case 7: return view.getUint8(at) !== 0;
      case 10: return Number(view.getBigUint64(at, true));
      case 11: return Number(view.getBigInt64(at, true));
      default: return view.getFloat64(at, true);
    }
  };
  try {
    if (u32() !== 0x46554747) throw new Error("GGUF değil (sihirli sayı tutmuyor)");
    const version = u32();
    if (version < 2) throw new Error(`GGUF sürümü ${version} desteklenmiyor`);
    u64(); // tensör sayısı
    const kvCount = u64();
    for (let i = 0; i < kvCount; i++) {
      const key = str();
      const t = u32();
      if (t !== 9) {
        meta[key] = scalar(t);
        continue;
      }
      const et = u32();
      const n = u64();
      if (et === 8) {
        for (let j = 0; j < n; j++) str();
        continue;
      }
      const sz = SIZES[et];
      if (sz === undefined) throw new Error(`GGUF: bilinmeyen dizi türü ${et}`);
      if (n > 4096) {
        need(n * sz);
        o += n * sz;
        continue;
      }
      const arr: unknown[] = [];
      for (let j = 0; j < n; j++) arr.push(scalar(et));
      meta[key] = arr;
    }
    return { meta, complete: true };
  } catch (e) {
    if (e instanceof Truncated) return { meta, complete: false };
    throw e;
  }
}

/** I/O: Hugging Face'teki GGUF dosyasının başlığından yapı; okunamazsa nedeniyle hata. */
export async function readGgufShape(f: FetchLike, repo: string, path: string): Promise<ModelShape> {
  const url = `https://huggingface.co/${repo}/resolve/main/${path.split("/").map(encodeURIComponent).join("/")}`;
  for (const bytes of GGUF_HEAD_BYTES) {
    const res = await f(url, { headers: { range: `bytes=0-${bytes - 1}` } });
    if (!res.ok) throw new Error(`Hugging Face ${res.status}: ${path}`);
    const { meta, complete } = parseGgufMetadata(new Uint8Array(await res.arrayBuffer()));
    const shape = shapeFromMetadata(meta);
    if (shape) return shape;
    if (complete) throw new Error(`${path}: başlıkta katman ya da dikkat başı sayısı yok`);
  }
  throw new Error(`${path}: başlık ${GGUF_HEAD_BYTES.at(-1)! / 1048576} MB içinde bitmedi`);
}
