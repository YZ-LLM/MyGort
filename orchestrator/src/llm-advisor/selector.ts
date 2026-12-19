// llm-advisor/selector — seçimi yapan model yereldir, API anahtarı gerekmez (Ümit 2026-12-20: "yüklü modellerin en iyisi ile
// model araştırması yapsın; yüklü model yoksa huggingface'ten o bilgisayara uyan en iyi ve hızlı modeli indirsin").
//
// Kesin kural (seçecek bir model henüz yokken model seçimi bir modele bırakılamaz):
//   1. Kurulu adaylardan (üst sınıra sığan) parametresi en büyük olan; eşitse dosyası büyük olan.
//   2. Kurulu aday yoksa Hugging Face adaylarından: yük aralığına (%60–75) girenler önce, en çok indirilen 10 içinden
//      parametresi en büyük olan; aralıkta aday yoksa en çok indirilen sığan aday.

import { LOAD_BAND } from "./resources.js";
import type { Candidate } from "./candidates.js";

function size(c: Candidate): number {
  return c.totalParamsB ?? c.fileBytes / 0.6e9;
}

/** SAF: seçimi yapacak model (yoksa null). */
export function pickSelector(candidates: readonly Candidate[]): { candidate: Candidate; needsDownload: boolean } | null {
  const installed = candidates.filter((c) => c.source === "installed");
  if (installed.length > 0) {
    const best = [...installed].sort((a, b) => size(b) - size(a) || b.fileBytes - a.fileBytes)[0]!;
    return { candidate: best, needsDownload: false };
  }
  const hf = candidates.filter((c) => c.source === "huggingface");
  if (hf.length === 0) return null;
  const inBand = hf.filter((c) => c.loadShare >= LOAD_BAND.min && c.loadShare <= LOAD_BAND.max);
  const pool = (inBand.length > 0 ? inBand : hf).slice().sort((a, b) => (b.downloads ?? 0) - (a.downloads ?? 0)).slice(0, 10);
  const best = pool.sort((a, b) => size(b) - size(a) || (b.downloads ?? 0) - (a.downloads ?? 0))[0]!;
  return { candidate: best, needsDownload: true };
}
