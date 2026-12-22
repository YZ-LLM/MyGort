// llm-advisor/select — faz başına model önerisi ve "üreten denetleyemez" kuralı (Ümit 2026-12-20).
//
// Ümit'in kuralı: "yaratan faz o modelse denetleyen faz o model olamaz." Kural faz düzeyindedir: `CHECKS` tablosunda her
// denetleyen fazın denetlediği üretici fazlar yazılıdır. İki yerel model aynı modelse ya da aynı ailedense (aynı kör noktalar)
// kural çiğnenir. Kapalı modellerde farklı model yeter (Ümit: "birinde Opus lazımdır … ötekinde Sonnet"). Hiçbir faz hem
// üretici hem denetleyici olmadığı için kural iki farklı modelle her zaman sağlanabilir.
//
// Kural üç yerde uygulanır: (1) önerilen başlangıç seçimi kuralı çiğneyemez (`defaultPicks`), (2) arayüz kuralı çiğneyen seçeneği
// gri gösterir (tablo ve aile arka uçtan gelir; tek kaynak burası), (3) kaydetmeden önce `pairViolations` (LLM önerisi ve
// Ayarlar'daki elle seçim) kuralı çiğneyen kaydı reddeder.
//
// Bu dosya eski kural seçiminin (`selectByRules`: yazan, inceleyen, tercüman) yerine geçer.

import { MODEL_USING_PHASE_KEYS, type ModelUsingPhaseKey, type PhaseModels } from "../local-models.js";
import { isOllamaModel, ollamaModelName, OLLAMA_MODEL_PREFIX } from "../ollama.js";
import { isSplashModel, splashModelName } from "../splash.js";
import { isLlamaModel, llamaModelName } from "../llama.js";
import type { Candidate } from "./candidates.js";
import { roleScore, sameModel, type RankingData } from "./ranking.js";

export type PhaseRole = "code" | "tests" | "review" | "design" | "design_check" | "security";

export const ROLE_LABELS: Readonly<Record<PhaseRole, string>> = {
  code: "kod yazan",
  tests: "test yazan",
  review: "kod denetçisi",
  design: "tasarlayan",
  design_check: "tasarım denetçisi",
  security: "güvenlik denetçisi",
};

export interface PhaseInfo {
  name: string;
  /** Fazın ne yaptığı (ekranda). */
  description: string;
  role: PhaseRole;
}

export const PHASES: Readonly<Record<ModelUsingPhaseKey, PhaseInfo>> = {
  "0": { name: "Hata Ayıklama", description: "Hatanın kök nedenini bulur ve düzeltmeyi yazar.", role: "code" },
  "1": { name: "Niyet Toplama", description: "Sorular sorarak ne istendiğini çıkarır.", role: "design" },
  "2": { name: "Hassasiyet Denetimi", description: "Toplanan niyetteki belirsizlikleri ve eksikleri denetler.", role: "design_check" },
  "3": { name: "Mühendislik Brifingi", description: "Yığını, fazları ve iş planını çıkarır.", role: "design" },
  "4": { name: "Spec Yazımı", description: "Kabul ölçütleriyle şartnameyi yazar.", role: "design" },
  "5": { name: "UI Yapımı", description: "Arayüz kodunu yazar.", role: "code" },
  "7": { name: "Veritabanı Tasarımı", description: "Şemayı ve göçleri tasarlar.", role: "design" },
  "8": { name: "BDD + TDD Uygulama", description: "Önce testleri, sonra kodu yazar.", role: "code" },
  "9": { name: "Risk İncelemesi", description: "Kodu şartnameye ve risklere karşı denetler.", role: "review" },
  "10": { name: "Lint", description: "Lint hatalarını düzeltir.", role: "code" },
  "11": { name: "Sadeleştirme", description: "Kodu sadeleştirir.", role: "code" },
  "12": { name: "Performans", description: "Performans sorunlarını düzeltir.", role: "code" },
  "13": { name: "Güvenlik", description: "Güvenlik taramasının bulgularını inceler ve düzeltir.", role: "security" },
  "14": { name: "Birim Testler", description: "Birim testlerini yazar, eksikleri kapatır.", role: "tests" },
  "15": { name: "Entegrasyon Testleri", description: "Entegrasyon testlerini yazar.", role: "tests" },
  "16": { name: "E2E Testler", description: "Uçtan uca testleri yazar.", role: "tests" },
  "17": { name: "Sızma Testi", description: "Saldırı senaryolarını dener, açıkları kapatır.", role: "security" },
};

/**
 * Fazların dışındaki roller de seçilir (Ümit 2026-12-20: "bu modellerin de doğru seçilmesi lazım. LLM önerisi bunları
 * düşünsün"). Anahtarlar kayıttaki atama anahtarlarıyla aynıdır. Her rol işine uyan sıralama ölçüsüyle puanlanır; fazlarla
 * aynı kural: ölçüsü yoksa kod puanı yedektir. Önceki davranış (rollerin hepsi Faz 8'in modeli, tercüman en küçük model)
 * bunun yerine geçer.
 */
export const ROLE_STEP_KEYS = ["tier:strong", "tier:balanced", "main", "orchestrator", "plan_model", "translator"] as const;
export type RoleStepKey = (typeof ROLE_STEP_KEYS)[number];
export type AdvisorStepKey = ModelUsingPhaseKey | RoleStepKey;
/** Adım → seçilen kimlik (faz ya da rol). */
export type AdvisorPicks = Partial<Record<AdvisorStepKey, string>>;
export const ADVISOR_STEP_KEYS: readonly AdvisorStepKey[] = [...MODEL_USING_PHASE_KEYS, ...ROLE_STEP_KEYS];

export const ROLE_STEPS: Readonly<Record<RoleStepKey, PhaseInfo>> = {
  "tier:strong": {
    name: "Güçlü katman",
    description: "En zor işler ve orkestratörün kararları bu modelle koşar (faz ayarı olmayan zor işler).",
    role: "code",
  },
  "tier:balanced": { name: "Dengeli katman", description: "Orta zorluktaki işler bu modelle koşar (faz ayarı olmayan işler).", role: "code" },
  main: { name: "Main", description: "Faz ya da katman ayarı olmayan işlerin varsayılan modeli.", role: "code" },
  orchestrator: {
    name: "Orkestratör ajanı",
    description: "Yardımcı orkestratör işleri: modül stoğu, yaşayan dökümantasyon, kalite denetimi, spec tazeleme.",
    role: "design",
  },
  plan_model: { name: "Plan modeli", description: "Plan modunda planı yazar.", role: "design" },
  translator: {
    name: "Tercüman",
    description: "Seninle konuşurken senin dilin ile İngilizce arasında çevirir. Ayarlar → Özellikler → Türkçe açıkken kullanılmaz.",
    role: "design",
  },
};

export const isRoleStep = (k: string): k is RoleStepKey => (ROLE_STEP_KEYS as readonly string[]).includes(k);
/** Atama anahtarı: faz `phase:<k>`, rol kendi adı. */
export const assignmentKey = (k: AdvisorStepKey): string => (isRoleStep(k) ? k : `phase:${k}`);
/** Ekranda ve uyarılarda adımın adı. */
export const stepLabel = (k: AdvisorStepKey): string => (isRoleStep(k) ? ROLE_STEPS[k].name : `Faz ${k}`);

/** Denetleyen faz → denetlediği üretici fazlar. */
export const CHECKS: Readonly<Partial<Record<ModelUsingPhaseKey, readonly ModelUsingPhaseKey[]>>> = {
  "2": ["1"],
  "9": ["4", "5", "7", "8"],
  "13": ["8", "11", "12"],
  "14": ["8"],
  "15": ["8"],
  "16": ["8"],
  "17": ["8", "11", "12"],
};

/**
 * Fazın bir işte ürettiği token için başlangıç değeri: MyGort'un iki gerçek projesindeki ortanca (2026-12-20). Kullanıcının
 * kendi koşuları ortak kayda yazıldıkça (`phase-durations.jsonl`, `output_tokens`) onların ortancası kullanılır. Kaydı olmayan
 * fazda değer yoktur (süre "henüz veri yok" görünür; uydurma sayı yazılmaz).
 */
export const PHASE_OUTPUT_TOKENS_START: Readonly<Partial<Record<ModelUsingPhaseKey, number>>> = {
  "0": 5476, "1": 1609, "2": 8200, "3": 5682, "4": 9584, "5": 4596, "7": 2996, "8": 15247, "9": 32041,
  "10": 2060, "13": 3390, "14": 12200, "16": 6712,
};

/** Başlangıç hız düzeltme oranı (Ümit 2026-12-20: "%70 göster"); ölçüm olunca makinenin kendi oranı geçer. */
export const START_SPEED_FACTOR = 0.7;

/** Yerel kimlik: Ollama, (Mac'te) Splash ya da llama.cpp. */
function isLocalId(id: string): boolean {
  return isOllamaModel(id) || isSplashModel(id) || isLlamaModel(id);
}

/** Adın içinde aranan bilinen temel aileler; ince ayarlı sürümün adı ailesiyle başlamayabilir ("swift-qwen4", "concise-nemochonk").
 *  Arayüzde aynısı vardır (`LlmAdvicePhaseCard.tsx`); ikisinin aynı sonucu verdiği testte sabittir. */
const KNOWN_FAMILY = /(?:^|[^a-z])(qwen|gemma|mistral|nemochonk|inkling|muse|glm|deepseek|nemotron|kimi|minimax|nanbeige|ornith|llama|gpt-oss)/i;

/** SAF: model kimliğinden aile. Yerel: adda geçen ilk bilinen aile ("llama:swift-qwen4-35b-a3b" → "qwen"; NemoChonk = Mistral);
 *  yoksa adın ilk kelimesi. Kapalı: kimliğin kendisi (kapalı modellerde farklı model yeter). */
export function familyOfId(id: string): string {
  if (!isLocalId(id)) return id;
  const name = isLlamaModel(id) ? llamaModelName(id) : isSplashModel(id) ? splashModelName(id) : ollamaModelName(id);
  const last = (name.split("/").pop() ?? "").split(":")[0] ?? "";
  const fam = (KNOWN_FAMILY.exec(last)?.[1] ?? /^[a-z]+/i.exec(last)?.[0] ?? last).toLowerCase();
  return fam === "nemochonk" ? "mistral" : fam;
}

/** SAF: iki kimlik birbirini denetleyemez mi (aynı model ya da iki yerel modelin aynı ailesi). */
export function conflicts(a: string, b: string): boolean {
  if (a === b) return true;
  return isLocalId(a) && isLocalId(b) && familyOfId(a) === familyOfId(b);
}

/** SAF: kuralı çiğneyen çiftler, okunur cümle olarak (boşsa kural sağlanıyor). */
export function pairViolations(phaseModels: PhaseModels): string[] {
  const out: string[] = [];
  for (const [checker, producers] of Object.entries(CHECKS) as Array<[ModelUsingPhaseKey, readonly ModelUsingPhaseKey[]]>) {
    const c = phaseModels[checker];
    if (!c) continue;
    for (const p of producers) {
      const m = phaseModels[p];
      if (!m || !conflicts(c, m)) continue;
      const why = c === m ? `ikisi de ${c}` : `ikisi de ${familyOfId(c)} ailesinden (${c}, ${m})`;
      out.push(`Faz ${checker} (${PHASES[checker].name}), Faz ${p} (${PHASES[p].name}) fazının işini denetliyor; ${why}`);
    }
  }
  return out;
}

// ───────── Öneri ─────────

export interface PhaseOption {
  /** Ayara yazılacak kimlik (`ollama:<ad>`). */
  id: string;
  family: string;
  installed: boolean;
  fileBytes: number;
  /** 0–1 (1 en iyi) ya da sıralamada yoksa null. */
  score: number | null;
  scoreSources: Array<{ label: string; value: number }>;
  /** Tahmini saniyede token (bellek hızı biliniyorsa). */
  tokensPerSecond: number | null;
  /** Bir işte tahmini yazma süresi, dakika (token kaydı ve hız biliniyorsa). */
  minutes: number | null;
  /** Bu bilgisayarda modelle birlikte belleğe sığan en uzun bağlam (token; Ümit 2026-12-20). Tek yanıtın yazabileceği en çok
   *  token da budur: Ollama'da girdi ile yanıt aynı bağlamı paylaşır, yanıt girdi kadar kısalır. */
  maxContextTokens: number;
  /** Çalıştırıcı: Splash seçeneklerinde hız ve bağlam ilk açılışta ölçülür (Splash belleği kendisi planlar). */
  runner?: "ollama" | "splash";
}

/** LLM önerisine giren Splash modeli (kurulu Splash'ın bu Mac'e uyan listesi). */
export interface SplashAdvisorModel {
  id: string;
  model: string;
  label: string;
  downloadGb: number | null;
}

export interface PhaseSuggestion {
  phase: AdvisorStepKey;
  name: string;
  description: string;
  role: PhaseRole;
  roleLabel: string;
  /** Bu fazın denetlediği üretici fazlar. */
  checks: ModelUsingPhaseKey[];
  /** Bu fazı denetleyen fazlar. */
  checkedBy: ModelUsingPhaseKey[];
  outputTokens: number | null;
  options: PhaseOption[];
}

export const OPTIONS_PER_PHASE = 5;

const sizeOf = (c: Candidate): number => c.totalParamsB ?? c.fileBytes / 0.6e9;

/** SAF: token başına okunan bayt: dosya; MoE'de yalnız çalışan uzmanlar okunur (dosya × çalışan ÷ toplam). */
export function bytesPerToken(c: Pick<Candidate, "fileBytes" | "totalParamsB" | "activeParamsB">): number {
  return c.totalParamsB && c.activeParamsB && c.activeParamsB < c.totalParamsB ? c.fileBytes * (c.activeParamsB / c.totalParamsB) : c.fileBytes;
}

/** SAF: tahmini saniyede token = bellek hızı × oran ÷ token başına bayt. */
export function estimateTokensPerSecond(c: Pick<Candidate, "fileBytes" | "totalParamsB" | "activeParamsB">, bandwidth: number | null, factor: number): number | null {
  if (bandwidth === null || bandwidth <= 0) return null;
  return (bandwidth * factor) / bytesPerToken(c);
}

/** SAF: ortanca (boşsa null). */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

const checkedByOf = (phase: ModelUsingPhaseKey): ModelUsingPhaseKey[] =>
  (Object.entries(CHECKS) as Array<[ModelUsingPhaseKey, readonly ModelUsingPhaseKey[]]>).filter(([, ps]) => ps.includes(phase)).map(([c]) => c);

/** SAF: önce her ailenin en iyisi (denetleyen faza çakışmayan seçenek kalsın), kalan yer sıradakilere; en çok OPTIONS_PER_PHASE. */
function diverse<T extends { c: Candidate }>(list: readonly T[]): T[] {
  const seen = new Set<string>();
  const first: T[] = [];
  const rest: T[] = [];
  for (const x of list) {
    const fam = familyOfId(OLLAMA_MODEL_PREFIX + x.c.id);
    (seen.has(fam) ? rest : first).push(x);
    seen.add(fam);
  }
  const keep = new Set([...first, ...rest].slice(0, OPTIONS_PER_PHASE));
  return list.filter((x) => keep.has(x));
}

/** SAF: her faz için en iyi seçenekler (rol puanına göre; puanı olmayanlar büyükten küçüğe arkada). */
export function suggestPhases(input: {
  candidates: readonly Candidate[];
  ranking: RankingData;
  bandwidth: number | null;
  factor: number;
  /** Faz → bir işte üretilen token (kayıt ya da başlangıç değeri). */
  outputTokens: Readonly<Partial<Record<ModelUsingPhaseKey, number>>>;
  /** Adayın bu bilgisayarda sığdığı en uzun bağlam (maximize.ts `fitContextTokens`). */
  contextOf: (c: Candidate) => number;
  /** Kurulu Splash'ın modelleri (yoksa boş): puanı olanlar Ollama seçenekleriyle aynı listeye girer. */
  splash?: readonly SplashAdvisorModel[];
  /** Ayardaki yerel bağlam: Splash bununla açılır. */
  contextTokens?: number;
}): PhaseSuggestion[] {
  const scoreFor = (names: string[], role: PhaseRole) => {
    const own = roleScore(names, role, input.ranking);
    if (own.score !== null || role === "code" || role === "tests") return own;
    const code = roleScore(names, "code", input.ranking);
    return { score: code.score, sources: code.sources.map((x) => ({ ...x, label: `kod puanından: ${x.label}` })) };
  };
  const byRole = new Map<PhaseRole, Array<{ c: Candidate; s: ReturnType<typeof roleScore> }>>();
  const ranked = (role: PhaseRole) => {
    let list = byRole.get(role);
    if (!list) {
      list = input.candidates
        .map((c0) => {
          let c = c0;
          const names = [c.repo, c.baseModel ?? "", c.id];
          // Adı çalışan payı söylemeyen MoE: sıralamanın parametre sayısı hız tahminini düzeltir.
          if (c.activeParamsB === null) {
            const p = input.ranking.params?.find((x) => x.activeB !== null && names.some((n) => n && sameModel(x.name, n)));
            if (p) c = { ...c, totalParamsB: c.totalParamsB ?? p.totalB, activeParamsB: p.activeB };
          }
          // Liste = bu bilgisayara sığan VE bu fazın işini ölçen bir sıralamada puanı olan modeller (Ümit: "o listede
          // bilgisayarıma uyan modeller artı o fazın işine uyan modeller"). Fazın kendi ölçüsünde olmayan model için tek yedek
          // kod puanıdır: güçlü modeller belge ve güvenlik ölçülerinde çoğu kez yok, yoksa tasarım fazına yalnız küçük model
          // kalıyordu (Ümit 2026-12-20: "yap"). Yedek kaynağı kartta "kod puanından" diye yazar. Genel zekâ yedek değildir.
          return { c, s: scoreFor(names, role) };
        })
        .filter((x) => x.s.score !== null)
        .sort((a, b) => (b.s.score ?? -1) - (a.s.score ?? -1) || sizeOf(b.c) - sizeOf(a.c));
      byRole.set(role, list);
    }
    return list;
  };
  return ADVISOR_STEP_KEYS.map((phase) => {
    const info = isRoleStep(phase) ? ROLE_STEPS[phase] : PHASES[phase];
    const tokens = isRoleStep(phase) ? null : (input.outputTokens[phase] ?? null);
    const options: PhaseOption[] = diverse(ranked(info.role))
      .map(({ c, s }) => {
        const id = OLLAMA_MODEL_PREFIX + c.id;
        const tps = estimateTokensPerSecond(c, input.bandwidth, input.factor);
        return {
          id,
          family: familyOfId(id),
          installed: c.source === "installed",
          fileBytes: c.fileBytes,
          score: s.score,
          scoreSources: s.sources,
          tokensPerSecond: tps,
          minutes: tps && tokens ? tokens / tps / 60 : null,
          maxContextTokens: input.contextOf(c),
          runner: "ollama" as const,
        };
      });
    // Splash seçenekleri: aynı puan kuralı; hız tahmini yok (uzmanları SSD'den akıtır, bellek hızı formülü tutmaz).
    for (const m of input.splash ?? []) {
      const s = scoreFor([m.label, m.model], info.role);
      if (s.score === null) continue;
      options.push({
        id: m.id,
        family: familyOfId(m.id),
        installed: false,
        fileBytes: m.downloadGb ? m.downloadGb * 1024 ** 3 : 0,
        score: s.score,
        scoreSources: s.sources,
        tokensPerSecond: null,
        minutes: null,
        maxContextTokens: input.contextTokens ?? 0,
        runner: "splash",
      });
    }
    options.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    return {
      phase,
      name: info.name,
      description: info.description,
      role: info.role,
      roleLabel: isRoleStep(phase) ? `rol · ${ROLE_LABELS[info.role]} ölçüsüyle` : ROLE_LABELS[info.role],
      checks: isRoleStep(phase) ? [] : [...(CHECKS[phase] ?? [])],
      checkedBy: isRoleStep(phase) ? [] : checkedByOf(phase),
      outputTokens: tokens,
      options,
    };
  });
}

