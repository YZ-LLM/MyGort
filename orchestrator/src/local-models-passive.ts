// local-models-passive — "Yerel modeller: Pasif" iken çalışma anındaki model seçimini buluta çevirir (Ümit 2026-12-21).
// Kayıtlı seçimler (phase_models, roller, katmanlar, ollama_url) dosyada olduğu gibi kalır; yalnız kullanılan model değişir.
// Ayrı dosya: model kataloğu yerel model tanımını (local-models.ts) içe alır; katalog varsayılanını burada ikisi birleştirir.
import { isPassiveLocalModel } from "./local-models.js";
import { MODEL_CATALOG, type WorkTier } from "./model-catalog.js";

/** Kataloğun o sınıf için varsayılan bulut modeli (selectModelForTask ile aynı kural: sınıfın ilk modeli). */
function cloudDefault(tier: WorkTier): string {
  return (MODEL_CATALOG.find((x) => x.tier === tier) ?? MODEL_CATALOG[0]).id;
}

/**
 * Yerel modeller Pasifse ve `modelId` yerel (Ollama / Splash) ise o sınıfın katalog varsayılan bulut modeli; değilse `modelId`.
 * Aktifken hiçbir şeyi değiştirmez.
 */
export function cloudIfLocalPassive(modelId: string, tier: WorkTier = "strong"): string {
  return isPassiveLocalModel(modelId) ? cloudDefault(tier) : modelId;
}
