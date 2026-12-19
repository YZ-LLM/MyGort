// llm-advisor/speed — hız: makineyi bir kez ölç, adayı modelin boyutundan hesapla (Ümit 2026-12-20: Magnitude'un yöntemi,
// çip tablosu yok — tablo bayatlar).
//
// Yerel üretim belleğin okunma hızıyla sınırlıdır: her token için modelin çalışan ağırlıkları bir kez okunur. Bu yüzden
// kurulu bir modelin gerçek hızı × okunan bayt = makinenin etkin bant genişliği. Aday için: bant genişliği / adayın token
// başına okuduğu bayt (MoE'de çalışan parametre oranı kadar). Kurulumdan sonra her model ayrıca gerçek ölçülür.

import type { Candidate } from "./candidates.js";

/** SAF: token başına okunan bayt (MoE'de çalışan oran; bilinmiyorsa tüm dosya — güvenli taraf: hızı düşük tahmin eder). */
export function bytesPerToken(c: Pick<Candidate, "fileBytes" | "totalParamsB" | "activeParamsB">): number {
  if (c.activeParamsB !== null && c.totalParamsB !== null && c.totalParamsB > 0 && c.activeParamsB < c.totalParamsB) {
    return c.fileBytes * (c.activeParamsB / c.totalParamsB);
  }
  return c.fileBytes;
}

/** SAF: ölçülen model → etkin bant genişliği (bayt/sn). */
export function bandwidthFrom(measuredTps: number, measured: Pick<Candidate, "fileBytes" | "totalParamsB" | "activeParamsB">): number {
  return measuredTps * bytesPerToken(measured);
}

/** SAF: adayın tahmini hızı (token/sn); bant genişliği bilinmiyorsa null. */
export function estimateTps(c: Candidate, bandwidth: number | null): number | null {
  if (bandwidth === null || bandwidth <= 0) return null;
  return bandwidth / bytesPerToken(c);
}
