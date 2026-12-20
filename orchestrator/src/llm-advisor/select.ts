// llm-advisor/select — rollere model, sabit kurallarla (Ümit 2026-12-20: "rol seçimi çok uzun sürdü", "Kurallara bağla").
// Eskiden yerel bir seçici model aday listesini okuyup her role model seçiyordu; 16 GB'lık Mac'te dakikalar sürüyor, kurulu model
// yoksa önce seçicinin indirilmesi gerekiyordu. Kurallar anında biter ve fazladan model indirmez.
//
// Roller üç grupta:
//   - Yazan (kod yazan fazlar, ana model, orkestratör, plan, katmanlar): yük aralığına (%60–75) giren en büyük model; aralıkta
//     aday yoksa sığan en büyük. Eşitlikte çok indirilen.
//   - İnceleyen (Faz 9 risk incelemesi, Faz 13 güvenlik, Faz 17 sızma testi): yazandan farklı aileden en büyük model (yazan
//     denetlemez; farklı aile farklı kör noktalar). Farklı aile yoksa yazandan farklı en büyük model; tek aday varsa yazan.
//   - Tercüman: en küçük dosya (hız; araç gerekmez); 3 milyar parametreden küçükler yalnız başka aday yoksa.
// Aday havuzu: kurulu modeller ve en çok indirilen Hugging Face adayları (en çok POOL_SIZE).

import { MODEL_USING_PHASE_KEYS } from "../local-models.js";
import type { Candidate } from "./candidates.js";
import { LOAD_BAND } from "./resources.js";

export const REVIEWER_PHASES = ["9", "13", "17"] as const;
export const EXTRA_ROLES = ["translator", "main", "orchestrator", "plan_model", "tier:strong", "tier:balanced"] as const;
/** Kurulu modeller her zaman havuzda; kalan yer en çok indirilen Hugging Face adaylarına. */
export const POOL_SIZE = 16;

export function allRoles(): string[] {
  return [...MODEL_USING_PHASE_KEYS.map((k) => `phase:${k}`), ...EXTRA_ROLES];
}

export interface Selection {
  assignments: Record<string, string>;
  /** Model → neden (panelde görünür). */
  reasons: Record<string, string>;
}

/** SAF: model ailesi: taban modelin ya da depo adının ilk kelimesi ("google/gemma-4-12b-it" → "gemma"). */
export function familyOf(c: Candidate): string {
  const name = (c.baseModel ?? c.repo).split("/").pop() ?? "";
  return (/^[a-z]+/i.exec(name)?.[0] ?? name).toLowerCase();
}

/** SAF: boyut sırası için parametre (addan; okunamazsa dosya boyundan kabaca). */
function sizeOf(c: Candidate): number {
  return c.totalParamsB ?? c.fileBytes / 0.6e9;
}

const bySizeThenDownloads = (a: Candidate, b: Candidate) => sizeOf(b) - sizeOf(a) || (b.downloads ?? 0) - (a.downloads ?? 0);
const inBand = (c: Candidate) => c.loadShare >= LOAD_BAND.min && c.loadShare <= LOAD_BAND.max;

/** SAF: havuz: kurulu adaylar ve en çok indirilen Hugging Face adayları. */
export function candidatePool<T extends Candidate>(candidates: readonly T[]): T[] {
  const installed = candidates.filter((c) => c.source === "installed");
  const hf = candidates.filter((c) => c.source !== "installed").sort((a, b) => (b.downloads ?? 0) - (a.downloads ?? 0));
  return [...installed, ...hf].slice(0, Math.max(POOL_SIZE, installed.length));
}

/** SAF: kurallarla seçim; aday yoksa null. */
export function selectByRules(candidates: readonly Candidate[]): Selection | null {
  const pool = candidatePool(candidates);
  if (pool.length === 0) return null;
  const banded = pool.filter(inBand);
  const writer = [...(banded.length > 0 ? banded : pool)].sort(bySizeThenDownloads)[0]!;
  const others = pool.filter((c) => c.id !== writer.id).sort(bySizeThenDownloads);
  const otherFamily = others.filter((c) => familyOf(c) !== familyOf(writer));
  const reviewer = otherFamily[0] ?? others[0] ?? writer;
  // Tercüman Türkçeyi düzgün çevirmeli: 3 milyar parametreden küçükler (biliniyorsa) yalnız başka aday yoksa.
  const able = pool.filter((c) => (c.totalParamsB ?? 3) >= 3);
  const translator = [...(able.length > 0 ? able : pool)].sort((a, b) => a.fileBytes - b.fileBytes || (b.downloads ?? 0) - (a.downloads ?? 0))[0]!;
  const assignments: Record<string, string> = {};
  for (const role of allRoles()) assignments[role] = writer.id;
  for (const k of REVIEWER_PHASES) assignments[`phase:${k}`] = reviewer.id;
  assignments.translator = translator.id;
  const reasons: Record<string, string> = {};
  const add = (c: Candidate, why: string) => (reasons[c.id] = reasons[c.id] ? `${reasons[c.id]}; ${why}` : why);
  add(writer, "yazan: belleğe sığan en büyük model");
  if (reviewer.id !== writer.id) add(reviewer, otherFamily[0] ? "inceleyen: yazandan farklı aileden en büyük model" : "inceleyen: yazandan farklı en büyük model (farklı aile yok)");
  add(translator, "tercüman: en küçük, en hızlı model");
  return { assignments, reasons };
}
