// llm-advisor/candidates — Hugging Face'te canlı GGUF araması ve makineye uyan aday listesi (Ümit 2026-12-20: aday kaynağı
// Hugging Face canlı; model belleğinin %60–75'i; zekası ve hızı yüksek modeller).
//
// Kaynak: Hugging Face Hub API (`GET /api/models?filter=gguf&sort=…&expand[]=…`, `GET /api/models/<depo>/tree/main?recursive=true`
// dosya boyutları). Süzgeç (kesin kurallar): son 12 ayda güncellenmiş, en az MIN_DOWNLOADS indirme, metin üreten model,
// sohbet eden metin modeli, "uncensored / abliterated / heretic" gibi talimat takibini bozabilen etiketler dışarıda. Kuant seçimi: depo içinde yük
// aralığına sığan en kaliteli kuant (dosya + bağlam belleği + çalışma payı ≤ üst sınır; `memory.ts`). Yapısı okunamayan model elenir
// ve adı görünür listeye yazılır (kural 4). Bilgisayarda zaten kurulu Ollama modelleri de aday.

import type { FetchLike, OllamaModelInfo } from "../ollama.js";
import { sameModel } from "./ranking.js";
import { extraLoadBytes, readGgufShape, RUNTIME_OVERHEAD_BYTES, toContextSpec, type ContextSpec, type ModelShape } from "./memory.js";

/** SAF: model ayardaki bağlamı destekliyor mu; desteklemiyorsa görünür neden. Bilinmiyorsa (null) geçer: yüklemedeki bağlam
 * denetimi (`ollamaContextShortfall`) yine yakalar. */
export function contextTooShort(shape: ModelShape, contextTokens: number): string | null {
  return shape.contextLength !== null && shape.contextLength < contextTokens
    ? `en çok ${shape.contextLength} token bağlam destekliyor, ayar ${contextTokens}`
    : null;
}

export const HF_API = "https://huggingface.co/api";
export const MIN_DOWNLOADS = 500;
export const MAX_AGE_DAYS = 365;
/** Dosya ağacı okunacak en çok depo (her biri bir istek). */
export const MAX_REPOS_TO_INSPECT = 40;

const EXCLUDED = /uncensored|abliterat|heretic|nsfw|erotic|roleplay|\brp\b|lewd/i;
const SPLIT = /-\d{5}-of-\d{5}\.gguf$/i;
// Grup 1: Ollama etiketi (dosya adındaki gibi, ör. unsloth'un "UD-Q4_K_M"'i); grup 2: kuant. Ollama `depo:ETİKET`'i dosya adıyla
// eşler: "UD-Q4_K_M.gguf" için ":Q4_K_M" "file does not exist" verir (canlı 2026-12-20, unsloth/Inkling-2-Mini-GGUF).
const QUANT_RE = /[._-]((?:UD-)?(IQ\d_[A-Z]+|Q\d_K_[SML]|Q\d_K|Q\d_0|MXFP4(?:_MOE)?|BF16|F16))\.gguf$/i;
/** Kaliteye göre sıra (önce gelen tercih). */
// 4 bitin altı (Q3, Q2, IQ3…) hiç önerilmez (Ümit 2026-12-21: kalite için yasak; eskiden Q3 sığmayan büyük modeller için en sondaydı).
export const QUANT_PREFERENCE = ["Q6_K", "Q5_K_M", "Q4_K_M", "Q8_0", "Q5_K_S", "Q4_K_S", "IQ4_XS", "MXFP4_MOE", "MXFP4"] as const;

export interface HfModelRow {
  id: string;
  downloads?: number;
  lastModified?: string;
  tags?: string[];
  cardData?: { base_model?: string | string[]; pipeline_tag?: string; license?: string };
  /** Hugging Face'in GGUF'tan okuduğu bilgi; `chat_template` yoksa model sohbet için eğitilmemiş temel modeldir. */
  /** Hugging Face'in GGUF özeti: sohbet şablonu ve toplam parametre. */
  gguf?: { chat_template?: string; total?: number };
}

export interface Candidate {
  /** Ollama'nın indireceği ad: `hf.co/<depo>:<kuant>` ya da kurulu modelin adı. */
  id: string;
  source: "huggingface" | "installed";
  repo: string;
  quant: string;
  fileBytes: number;
  /** Toplam ve (MoE ise) çalışan parametre, milyar; addan okunur, okunamazsa null. */
  totalParamsB: number | null;
  activeParamsB: number | null;
  downloads: number | null;
  lastModified: string | null;
  baseModel: string | null;
  /** Dosyanın dışında gereken bellek: bağlam belleği (ayardaki bağlam uzunluğunda) + çalışma payı. */
  extraBytes: number;
  /** Model belleğine oranı (dosya + extraBytes). */
  loadShare: number;
  /** Bağlam belleğini hesaplamak için yapı (seçimden sonra bağlam bununla hesaplanır). */
  shape?: ModelShape;
}

/** Kurulu modelin Ollama'dan okunan yapısı ve şablonu (bilinmiyorsa null). */
export interface InstalledInfo {
  shape: ModelShape | null;
  template: string | null;
}

/** Aday listesi ve yapısı okunamadığı için elenen modeller (ad ve neden). */
export interface CandidateList {
  candidates: Candidate[];
  dropped: string[];
}

/** SAF: addan parametre sayısı: "12B", "4.5B", MoE için "35B-A3B" → toplam 35, çalışan 3. */
export function parseParams(name: string): { totalB: number | null; activeB: number | null } {
  const moe = /(\d+(?:\.\d+)?)B[-_]A(\d+(?:\.\d+)?)B/i.exec(name);
  if (moe) return { totalB: Number(moe[1]), activeB: Number(moe[2]) };
  const all = [...name.matchAll(/(?:^|[^A-Za-z0-9.])(\d+(?:\.\d+)?)B(?![A-Za-z])/gi)].map((m) => Number(m[1]));
  return { totalB: all.length > 0 ? Math.max(...all) : null, activeB: null };
}

/** SAF: sohbet şablonu olmayan (temel, "base") model: talimatı izlemez, soruyu metnin devamı gibi sürdürür. GGUF bilgisi hiç
 * gelmediyse bilinmez (false). */
export function isBaseModel(row: HfModelRow): boolean {
  return row.gguf !== undefined && !(typeof row.gguf.chat_template === "string" && row.gguf.chat_template.trim() !== "");
}

/** SAF: kurulu modelin Ollama şablonu yalnız istemi geçiriyorsa (ya da boşsa) sohbet şablonu yoktur: temel model. */
export function isBaseTemplate(template: string | null): boolean {
  return template !== null && (template.trim() === "" || /^\{\{-?\s*\.Prompt\s*-?\}\}$/.test(template.trim()));
}

/** SAF: süzgeç — yaş, indirme, etiket, görev türü, sohbet şablonu. */
export function passesFilter(row: HfModelRow, now: Date): boolean {
  if (isBaseModel(row)) return false;
  if (EXCLUDED.test(row.id) || (row.tags ?? []).some((t) => EXCLUDED.test(t))) return false;
  if ((row.downloads ?? 0) < MIN_DOWNLOADS) return false;
  const age = row.lastModified ? (now.getTime() - Date.parse(row.lastModified)) / 86_400_000 : Infinity;
  if (!(age <= MAX_AGE_DAYS)) return false;
  // Sohbet eden metin modeli olmalı: görev türü metin üretimi ya da depo "conversational" / "text-generation" etiketli.
  const task = row.cardData?.pipeline_tag;
  if (task !== undefined) return task === "text-generation" || task === "image-text-to-text";
  return (row.tags ?? []).some((t) => t === "conversational" || t === "text-generation");
}

/**
 * Ana modelin yanındaki yardımcı dosyalar: görüntü kodlayıcı, taslak (hızlandırıcı) model, önem matrisi. Ümit 2026-12-20 canlı
 * hata: unsloth DeepSeek-V4.1-Flash deposundaki 8 GB'lık `dspark-…-Q8_0.gguf` taslak modeli ana modelin Q8_0'ı sanıldı.
 */
const SIDECAR = /mmproj|dspark|draft|\bmtp\b|[-_.]mtp[-_.]|imatrix|eagle/i;

/** SAF: dosya adından kuant (bölünmüş dosya, yardımcı dosya ve tanınmayan biçim null). */
export function quantOf(path: string): string | null {
  if (SPLIT.test(path) || SIDECAR.test(path)) return null;
  const m = QUANT_RE.exec(path);
  return m ? m[2]!.toUpperCase() : null;
}

/** SAF: depodaki dosyalardan üst sınıra sığan en kaliteli kuant; `quant` Ollama etiketidir (dosya adındaki gibi, ör. UD-Q4_K_M). */
export function pickQuant(
  files: ReadonlyArray<{ path: string; size: number }>,
  maxBytes: number,
  extraBytes: number,
): { quant: string; bytes: number } | null {
  // Ollama bölünmüş GGUF'u indiremez ve `depo:KUANT` önce bölünmüş dosyayı bulur: o kuantın tek dosyası olsa bile alınmaz.
  const splitQuants = new Set<string>();
  for (const f of files) {
    const m = SPLIT.test(f.path) ? QUANT_RE.exec(f.path.replace(SPLIT, ".gguf")) : null;
    if (m) splitQuants.add(m[2]!.toUpperCase());
  }
  // Kuant → etiket ve boyut; aynı kuantın hem düz hem "UD-" dosyası varsa düz olan (Ollama etiketi kısa ve tek anlamlı).
  const byQuant = new Map<string, { tag: string; bytes: number }>();
  for (const f of files) {
    const q = quantOf(f.path);
    const tag = QUANT_RE.exec(f.path)?.[1];
    if (!q || !tag) continue;
    const had = byQuant.get(q);
    if (!had || (had.tag.toUpperCase() !== q && tag.toUpperCase() === q)) byQuant.set(q, { tag: tag.toUpperCase(), bytes: f.size });
  }
  for (const q of QUANT_PREFERENCE) {
    if (splitQuants.has(q)) continue;
    const hit = byQuant.get(q);
    if (hit && hit.bytes + extraBytes <= maxBytes) return { quant: hit.tag, bytes: hit.bytes };
  }
  return null;
}

/** Hugging Face isteği; ağ kopukluğunda bir kez daha denenir (canlı 2026-12-20: aralıklı EHOSTUNREACH). */
async function getJson<T>(f: FetchLike, url: string): Promise<T> {
  let last: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await f(url, { headers: { accept: "application/json" } });
      if (!res.ok) throw new Error(`Hugging Face ${res.status}: ${url}`);
      return (await res.json()) as T;
    } catch (e) {
      last = e;
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

/**
 * I/O: Ollama'nın `hf.co/<depo>:<etiket>` için çekeceği her dosya gerçekten iniyor mu (Hugging Face kayıt defteri: manifest ve
 * içindeki her blob). İnmeyen aday önerilmez; neden "aday olmayan" uyarısına yazılır. Canlı 2026-12-20: unsloth/Inkling-2-Mini-GGUF
 * ":Q4_K_M" manifesti vardı ama yapılandırma blob'u 404'tü, indirme "file does not exist" ile kaldı (Ümit: "indirme linki olmayan bir
 * şeyle uğraştırmasın bizi"). Blob'un yalnız ilk baytı istenir. Hata yoksa null, varsa neden.
 */
export async function pullProblem(f: FetchLike, repo: string, tag: string): Promise<string | null> {
  const base = `https://huggingface.co/v2/${repo}`;
  let manifest: { config?: { digest?: string }; layers?: Array<{ digest?: string }> };
  try {
    const res = await f(`${base}/manifests/${tag}`, { headers: { accept: "application/vnd.docker.distribution.manifest.v2+json" } });
    if (!res.ok) return `indirme kaydı yok (HTTP ${res.status})`;
    manifest = (await res.json()) as typeof manifest;
  } catch (e) {
    return `indirme kaydı okunamadı (${e instanceof Error ? e.message : String(e)})`;
  }
  const digests = [manifest.config?.digest, ...(manifest.layers ?? []).map((l) => l.digest)].filter((d): d is string => !!d);
  for (const d of digests) {
    try {
      const res = await f(`${base}/blobs/${d}`, { headers: { range: "bytes=0-0" }, redirect: "follow" });
      await res.body?.cancel().catch(() => {});
      if (!res.ok) return `indirilecek dosya yok (${d.slice(0, 19)}…: HTTP ${res.status})`;
    } catch (e) {
      return `indirilecek dosya okunamadı (${e instanceof Error ? e.message : String(e)})`;
    }
  }
  return null;
}

/** SAF: sıralamadaki ad → Hugging Face araması ("DeepSeek V4.1 Flash 1214" → "DeepSeek-V4.1-Flash-1214"). */
export function hfSearchTerm(name: string): string {
  return name.replace(/\([^)]*\)/g, " ").trim().split(/\s+/).join("-");
}

/**
 * I/O: aranacak listeler: indirme ve gündem sırası, kod ve damıtma aramaları ve sıralamadaki modellerin adları (Ümit
 * 2026-12-20: "kaynaklardan araştırıp ilk 10 listeyi bulup … onları bulup indiriyor").
 */
export async function searchHfGguf(f: FetchLike, rankedNames: readonly string[] = [], failed: string[] = []): Promise<HfModelRow[]> {
  const ex = "expand[]=downloads&expand[]=lastModified&expand[]=tags&expand[]=cardData&expand[]=gguf";
  const urls = [
    `${HF_API}/models?filter=gguf&sort=downloads&direction=-1&limit=100&${ex}`,
    `${HF_API}/models?filter=gguf&sort=trendingScore&direction=-1&limit=60&${ex}`,
    ...["coder", "distill", "agentic", "instruct"].map(
      (q) => `${HF_API}/models?filter=gguf&search=${q}&sort=downloads&direction=-1&limit=40&${ex}`,
    ),
  ];
  const seen = new Map<string, HfModelRow>();
  const add = (page: HfModelRow[]) => {
    for (const row of page) if (!seen.has(row.id)) seen.set(row.id, row);
  };
  // Temel listeler olmadan aday olmaz: biri okunamazsa görünür hata.
  for (const page of await Promise.all(urls.map((u) => getJson<HfModelRow[]>(f, u)))) add(page);
  // Sıralama adları onlarca arama ekler (sekizer sekizer paralel). Biri okunamazsa o ad görünür listeye düşer, tarama sürer.
  const terms = [...new Set(rankedNames.map(hfSearchTerm))];
  for (let i = 0; i < terms.length; i += 8) {
    const batch = terms.slice(i, i + 8);
    const pages = await Promise.all(
      batch.map((q) =>
        getJson<HfModelRow[]>(f, `${HF_API}/models?filter=gguf&search=${encodeURIComponent(q)}&sort=downloads&direction=-1&limit=10&${ex}`).catch((e: unknown) => {
          failed.push(`${q} (Hugging Face araması yapılamadı: ${e instanceof Error ? e.message : String(e)})`);
          return [] as HfModelRow[];
        }),
      ),
    );
    for (const page of pages) add(page);
  }
  return [...seen.values()];
}

function baseOf(row: HfModelRow): string | null {
  const b = row.cardData?.base_model;
  return Array.isArray(b) ? (b[0] ?? null) : typeof b === "string" ? b : null;
}

/** SAF: yapıyı okumak için depodaki bir GGUF dosyası (yapı bütün kuantlarda aynıdır). */
export function shapeFile(files: ReadonlyArray<{ path: string; size: number }>): string | null {
  return files.find((f) => quantOf(f.path) !== null)?.path ?? null;
}

/** I/O: süzülmüş depoların dosya ağacından adaylar. */
export async function hfCandidates(
  f: FetchLike,
  band: { min: number; max: number },
  modelMemoryBytes: number,
  contextTokens: number | ContextSpec,
  now = new Date(),
  rankedNames: readonly string[] = [],
): Promise<CandidateList> {
  // Sıralamada adı geçen depolar önce incelenir (indirme sayısı az olsa da); kalan yer en çok indirilenlere.
  const isRanked = (r: HfModelRow) => rankedNames.some((n) => sameModel(n, r.id) || (baseOf(r) !== null && sameModel(n, baseOf(r)!)));
  const failedSearches: string[] = [];
  const rows = (await searchHfGguf(f, rankedNames, failedSearches))
    .filter((r) => passesFilter(r, now))
    .filter((r) => {
      // Parametre addan, yoksa Hugging Face'in GGUF özetinden (adında boyut yazmayan dev modeller incelenecek yerleri doldurmasın).
      const totalB = parseParams(r.id).totalB ?? (typeof r.gguf?.total === "number" ? r.gguf.total / 1e9 : null);
      // İzinli en küçük kuantta (IQ4_XS, ~4,25 bit) parametre başına yaklaşık 0,53 bayt: sığması imkânsız olanın ağacı okunmaz.
      return totalB === null || totalB * 0.53e9 + RUNTIME_OVERHEAD_BYTES <= band.max;
    })
    .sort((a, b) => Number(isRanked(b)) - Number(isRanked(a)) || (b.downloads ?? 0) - (a.downloads ?? 0))
    .slice(0, MAX_REPOS_TO_INSPECT);
  const out: Candidate[] = [];
  const dropped: string[] = [...failedSearches];
  for (const row of rows) {
    const tree = await getJson<Array<{ type: string; path: string; size?: number }>>(
      f,
      `${HF_API}/models/${row.id}/tree/main?recursive=true`,
    ).catch(() => []);
    const files = tree.filter((t) => t.type === "file" && typeof t.size === "number").map((t) => ({ path: t.path, size: t.size! }));
    const path = shapeFile(files);
    if (!path) continue;
    let shape: ModelShape;
    try {
      shape = await readGgufShape(f, row.id, path);
    } catch (e) {
      dropped.push(`${row.id} (${e instanceof Error ? e.message : String(e)})`);
      continue;
    }
    const short = contextTooShort(shape, toContextSpec(contextTokens).tokens);
    if (short) {
      dropped.push(`${row.id} (${short})`);
      continue;
    }
    const extra = extraLoadBytes(shape, contextTokens);
    const pick = pickQuant(files, band.max, extra);
    if (!pick) continue;
    const problem = await pullProblem(f, row.id, pick.quant);
    if (problem) {
      dropped.push(`${row.id}:${pick.quant} (${problem})`);
      continue;
    }
    const p = parseParams(row.id);
    out.push({
      id: `hf.co/${row.id}:${pick.quant}`,
      source: "huggingface",
      repo: row.id,
      quant: pick.quant,
      fileBytes: pick.bytes,
      totalParamsB: p.totalB,
      activeParamsB: p.activeB,
      downloads: row.downloads ?? null,
      lastModified: row.lastModified ?? null,
      baseModel: baseOf(row),
      extraBytes: extra,
      shape,
      loadShare: (pick.bytes + extra) / modelMemoryBytes,
    });
  }
  return { candidates: out, dropped };
}

/** SAF: bilgisayarda kurulu Ollama modellerinden üst sınıra sığanlar; yapısı bilinmeyen elenir. */
export function installedCandidates(
  models: readonly OllamaModelInfo[],
  infos: ReadonlyMap<string, InstalledInfo>,
  band: { max: number },
  modelMemoryBytes: number,
  contextTokens: number | ContextSpec,
): CandidateList {
  const candidates: Candidate[] = [];
  const dropped: string[] = [];
  for (const m of models) {
    if (typeof m.size !== "number") continue;
    const info = infos.get(m.name);
    if (info && isBaseTemplate(info.template)) {
      dropped.push(`${m.name} (sohbet şablonu yok: temel model)`);
      continue;
    }
    const shape = info?.shape ?? null;
    if (!shape) {
      dropped.push(`${m.name} (Ollama model yapısını vermedi)`);
      continue;
    }
    const short = contextTooShort(shape, toContextSpec(contextTokens).tokens);
    if (short) {
      dropped.push(`${m.name} (${short})`);
      continue;
    }
    const extra = extraLoadBytes(shape, contextTokens);
    if (m.size + extra > band.max) continue;
    const p = parseParams(m.name);
    candidates.push({
      id: m.name,
      source: "installed",
      repo: m.name.replace(/^hf\.co\//, "").replace(/:[^:]*$/, ""),
      quant: m.quantization_level ?? "",
      fileBytes: m.size,
      totalParamsB: p.totalB,
      activeParamsB: p.activeB,
      downloads: null,
      lastModified: null,
      baseModel: null,
      extraBytes: extra,
      shape,
      loadShare: (m.size + extra) / modelMemoryBytes,
    });
  }
  return { candidates, dropped };
}
