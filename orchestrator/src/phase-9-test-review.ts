// phase-9-test-review — Faz 9'un ikiye bölünmesi: kodu bir model, bu istekte yazılan testleri başka bir model inceler.
//
// Ümit (2026-12-22): "Evet, böl". Altı mercek üretim koduna bakıyordu; yeni yazılan testlerin gerçekten bir şey sınayıp
// sınamadığına bakan mercek yoktu. Mercek var olan motorda koşar (`runDebateReview`); burada yalnız merceğin metni, modelin seçimi
// ve hangi testlerin inceleneceği var. Bulguyu testleri inceleyen model değil, kod denetçisi sınar. Ayar boşsa hiçbiri koşmaz.

import type { MyGortConfig } from "./config.js";
import { emitChatMessage } from "./ipc.js";
import { conflicts, testReaders } from "./llm-advisor/select.js";
import { isLocalModel, isPassiveLocalModel } from "./local-models.js";
import type { DebateAxis } from "./phase-9-debate-review.js";
import type { LocalReviewCode } from "./phase-9-local-code.js";

export const TEST_REVIEW_AXIS: DebateAxis = {
  key: "test-quality",
  wave: 2,
  label: "Tests written in this request",
  focus:
    "Review ONLY the test files listed under 'Test files changed in THIS request'. Would each test FAIL if the behavior it names were " +
    "broken? Report: a test with no real assertion or one that is always true; an expectation that contradicts the spec or was copied " +
    "from the current (wrong) output; a mock that replaces the very code under test; an acceptance criterion or error path the spec " +
    "names that no test covers; a test that depends on order, time or leftover data. Report a production bug only when a test hides it. " +
    "The proposed fix must make the test stricter: never delete, skip or loosen a test.",
};

export interface TestReview {
  modelId: string;
  /** İnceleyen okuyamazsa yerine geçecek model. */
  backup?: string;
  /** Bu istekte eklenen ya da değişen test dosyaları. */
  paths: readonly string[];
  /** İnceleyen model yerelse: yalnız testlerin kodu (başka dosyayı `need_files` ile ister). */
  finderCode?: LocalReviewCode;
  /** Bulguyu sınayan model yerelse: testler ve değişen üretim kodu birlikte. */
  refuterCode?: LocalReviewCode;
}

/**
 * SAF: testleri inceleyecek model. Ayar boşsa ya da seçilen yerel model Pasifse null (mercek koşmaz, eski davranış). Seçilen model
 * testleri yazan modelle aynıysa ya da aynı yerel ailedense inceleme kod denetçisine geçer (üreten kendi işini denetleyemez).
 */
export function testReviewModel(cfg: MyGortConfig, writers: readonly string[], reviewerId: string): { modelId: string; replaced: string | null; backup?: string } | null {
  const chosen = cfg.selected_models.test_review_model;
  if (!chosen || isPassiveLocalModel(chosen)) return null;
  // İkinci denetçi ayarlıysa testleri yazmamış ilk iki model: biri okur, öteki onun yedeğidir (2026-12-23).
  const [first, backup] = cfg.selected_models.review_second_model ? testReaders(cfg.selected_models, writers) : [];
  const modelId = first ?? (writers.some((w) => conflicts(w, chosen)) ? reviewerId : chosen);
  return { modelId, replaced: modelId === chosen ? null : chosen, ...(backup ? { backup } : {}) };
}

/** Test incelemesini hazırlar ve sohbete yazar; koşmayacaksa undefined (nedeni görünür). `code` yerel modele verilecek üretim kodudur. */
export async function planTestReview(o: {
  cfg: MyGortConfig;
  /** Testleri yazan bütün modeller (kırıcı testleri yazan dahil). */
  writers: readonly string[];
  reviewerId: string;
  /** null → hesaplanamadı. */
  tests: readonly string[] | null;
  code: () => Promise<LocalReviewCode>;
}): Promise<TestReview | undefined> {
  const pick = testReviewModel(o.cfg, o.writers, o.reviewerId);
  if (!pick) return undefined;
  if (o.tests === null) {
    emitChatMessage("system", "⚠️ Faz 9: bu istekte değişen testler belirlenemedi; testler ayrıca incelenmedi.");
    return undefined;
  }
  if (o.tests.length === 0) {
    emitChatMessage("system", "🧪 Faz 9: bu istekte yeni ya da değişen test yok; test incelemesi koşmadı.");
    return undefined;
  }
  if (pick.replaced) {
    emitChatMessage("system", `⚠️ Faz 9: testleri incelemesi için seçilen ${pick.replaced}, testleri yazan modelle aynı aileden; testleri ${pick.modelId} inceliyor.`);
  }
  emitChatMessage("system", `🧪 Faz 9: ${o.tests.length} test dosyasını ${pick.modelId} ayrıca inceliyor.`, { detail: o.tests.join("\n") });
  const base = { modelId: pick.modelId, paths: o.tests, ...(pick.backup ? { backup: pick.backup } : {}) };
  if (![pick.modelId, pick.backup, o.reviewerId, o.cfg.selected_models.review_second_model].some((id) => id && isLocalModel(id))) return base;
  const code = await o.code();
  const files: Array<{ path: string; text: string }> = [];
  const unread: string[] = [];
  for (const path of o.tests) {
    const text = await code.read(path);
    if (text === null) unread.push(path);
    else files.push({ path, text });
  }
  if (unread.length > 0) emitChatMessage("system", `⚠️ Faz 9: ${unread.length} test dosyası okunamadı, incelenmeyecek: ${unread.join(", ")}`);
  if (files.length === 0) return undefined;
  return {
    ...base,
    paths: files.map((f) => f.path),
    finderCode: { ...code, files, diffs: [] },
    refuterCode: { ...code, files: [...files, ...code.files], diffs: [] },
  };
}

/** SAF: merceğin bağlamına eklenen test listesi. */
export const testReviewContext = (t: TestReview): string => `\n\n## Test files changed in THIS request\n${t.paths.map((p) => `- ${p}`).join("\n")}`;
