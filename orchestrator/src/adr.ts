// adr — Architecture Decision Records (mimari karar kayıtları).
//
// MyGort mimari kararları (.mygort/decisions/ADR-NNNN-<slug>.md, MADR formatı) kalıcı
// + izlenebilir tutar. SAW (SAFe Agentic Workflow) esinli; mahkeme kararı: salt
// "dosya yaz" TİYATRODUR → değer için iki şart var ve İKİSİ de burada karşılanır:
//   1) ÜRETEN: living-docs ajanı (gerçek koddan türetir; uydurmaz). Bkz. living-docs.ts.
//   2) OKUYAN: relevance recall (chunk source "decisions") → Faz 2 grounding'e
//      enjekte → ajan ÖNCEKİ kararla çelişmez / gereksiz yeniden-karar vermez.
//
// Bayatlama-guard (mahkeme düşman-müfettiş şartı): her ADR dosyası deterministik
// numara + tarih + içerik-HASH taşır. İçerik DEĞİŞMEMİŞSE numara+tarih korunur
// (gereksiz tarih-kayması yok); değişmişse tarih bugüne çekilir. ADR'ler TARİHSEL
// kayıttır → bir karar artık emit edilmese bile SİLİNMEZ (help-pages'ten farkı:
// orada kümülatif-temizlik var, burada karar süperseded olur ama kaybolmaz).
//
// Stack-bağımsız: saf markdown; hiçbir runtime araç/dil gerektirmez (Go/Rust/CLI
// projede de aynı çalışır). Sessiz fallback yok: yazım hatası görünür log + audit.

import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import { join } from "node:path";
import { log } from "./logger.js";

export const DECISIONS_DIR_REL = join(".mygort", "decisions");

/** Tek mimari karar — living-docs ajanının {kind:docs} bloğundan gelir. */
export interface AdrDecision {
  /** Kararın STABİL kimliği — kebab-case (ör. "auth-strategy"). Dosya adı + numara eşlemesinin anahtarı. */
  slug: string;
  /** İnsan-okur başlık (ör. "Authentication strategy"). */
  title: string;
  /** Durum: "accepted" | "proposed" | "superseded" | "deprecated". */
  status: string;
  /** Bu kararın NEDEN gerektiği (bağlam, kuvvetler). */
  context: string;
  /** Değerlendirilen seçenekler. */
  options: string;
  /** NE seçildi. */
  decision: string;
  /** Sonuçlar / ödünleşimler (trade-off). */
  consequences: string;
}

/** Diskteki mevcut ADR'den kurtarılan meta — numara/tarih korumak + içerik-değişimi tespiti için. */
interface ExistingAdr {
  number: number;
  date: string;
  hash: string;
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/** kebab-case'e indir (boşluk→-, geçersiz karakter at) — ajan bozuk slug verirse kurtar. */
function normalizeSlug(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

/**
 * SAF: ajan çıktısındaki `adr_decisions` ham dizisini doğrula + normalize et.
 * slug + title + decision ZORUNLU (boşsa atılır — içeriksiz "tiyatro" ADR'yi önle).
 * Dizi değilse / hiç geçerli yoksa boş dizi (fail-soft).
 */
export function parseAdrDecisions(raw: unknown): AdrDecision[] {
  if (!Array.isArray(raw)) return [];
  const out: AdrDecision[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const slug = SLUG_RE.test(str(o.slug)) ? str(o.slug) : normalizeSlug(str(o.slug) || str(o.title));
    const title = str(o.title);
    const decision = str(o.decision);
    // slug + title + decision ZORUNLU — biri eksikse içeriksiz, atla.
    if (!slug || !title || !decision) continue;
    if (seen.has(slug)) continue; // aynı slug iki kez → ilkini al
    seen.add(slug);
    out.push({
      slug,
      title,
      status: str(o.status) || "accepted",
      context: str(o.context),
      options: str(o.options),
      decision,
      consequences: str(o.consequences),
    });
  }
  return out;
}

/** Kararın anlamlı içeriğinden deterministik 8-hex hash — bayatlama tespiti (tarih kayması yalnız içerik değişince). */
export function adrContentHash(d: AdrDecision): string {
  const canonical = [d.title, d.status, d.context, d.options, d.decision, d.consequences].join("\0");
  return createHash("sha1").update(canonical).digest("hex").slice(0, 8);
}

/** Dosya adı: ADR-0007-auth-strategy.md (numara 4-hane sıfır-dolgulu). */
function adrFilename(number: number, slug: string): string {
  return `ADR-${String(number).padStart(4, "0")}-${slug}.md`;
}

/** MADR markdown render — header satırları (Number/Status/Date/Slug/Hash) re-parse edilebilir. */
function renderAdrMarkdown(d: AdrDecision, number: number, date: string): string {
  const hash = adrContentHash(d);
  return (
    `# ADR-${String(number).padStart(4, "0")}: ${d.title}\n\n` +
    `- Number: ${number}\n` +
    `- Status: ${d.status}\n` +
    `- Date: ${date}\n` +
    `- Slug: ${d.slug}\n` +
    `- Hash: ${hash}\n\n` +
    `## Context\n${d.context || "(not recorded)"}\n\n` +
    `## Options Considered\n${d.options || "(not recorded)"}\n\n` +
    `## Decision\n${d.decision}\n\n` +
    `## Consequences\n${d.consequences || "(not recorded)"}\n`
  );
}

/** Mevcut ADR dosyalarını oku → slug→{number,date,hash} (numara+tarih korumak için). Dizin yoksa boş Map. */
async function loadExistingAdrs(projectRoot: string): Promise<Map<string, ExistingAdr>> {
  const dir = join(projectRoot, DECISIONS_DIR_REL);
  const map = new Map<string, ExistingAdr>();
  let entries: string[];
  try {
    entries = await fs.readdir(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return map;
    throw err;
  }
  for (const name of entries) {
    if (!name.endsWith(".md") || !name.startsWith("ADR-")) continue;
    let raw: string;
    try {
      raw = await fs.readFile(join(dir, name), "utf-8");
    } catch {
      continue; // okunamayan dosya → atla (numara çakışması olursa next-number bunu yine de aşar)
    }
    const slug = raw.match(/^- Slug:\s*(.+)$/m)?.[1]?.trim();
    const number = Number.parseInt(raw.match(/^- Number:\s*(\d+)$/m)?.[1] ?? "", 10);
    const date = raw.match(/^- Date:\s*(.+)$/m)?.[1]?.trim() ?? "";
    const hash = raw.match(/^- Hash:\s*([0-9a-f]+)$/m)?.[1]?.trim() ?? "";
    if (slug && Number.isInteger(number)) {
      map.set(slug, { number, date, hash });
    }
  }
  return map;
}

/**
 * Kararları `.mygort/decisions/` altına yaz. Numara + tarih KORUNUR (içerik değişmediyse).
 * `today` deterministik damgalanır (LLM'e ürettirilmez — halüsinasyon riski).
 * ASLA throw etmez (yan-yarar; ana pipeline bloklanmaz) — hata görünür log döner.
 * Döner: yazılan dosya sayısı + dizin yolu.
 */
export async function writeAdrs(
  projectRoot: string,
  decisions: AdrDecision[],
  today: string,
): Promise<{ written: number; dir: string }> {
  const dir = join(projectRoot, DECISIONS_DIR_REL);
  if (decisions.length === 0) return { written: 0, dir };
  try {
    const existing = await loadExistingAdrs(projectRoot);
    let nextNumber = Math.max(0, ...[...existing.values()].map((e) => e.number)) + 1;
    await fs.mkdir(dir, { recursive: true });
    let written = 0;
    for (const d of decisions) {
      const prev = existing.get(d.slug);
      const number = prev?.number ?? nextNumber++;
      const hash = adrContentHash(d);
      // İçerik değişmemişse eski tarihi koru (gereksiz tarih-kayması yok); değişti/yeni → bugün.
      const date = prev && prev.hash === hash && prev.date ? prev.date : today;
      // İçerik aynı + dosya zaten doğru → yine de yaz (idempotent; ucuz). Eski numara dosyası slug'la eşleşir.
      await fs.writeFile(join(dir, adrFilename(number, d.slug)), renderAdrMarkdown(d, number, date), "utf-8");
      written++;
    }
    return { written, dir };
  } catch (err) {
    log.warn("adr", "ADR yazımı başarısız (non-fatal) — kararlar bu tur kaydedilmedi", { error: String(err) });
    return { written: 0, dir };
  }
}
