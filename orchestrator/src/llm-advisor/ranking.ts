// llm-advisor/ranking — açık modellerin işe göre puanı (Ümit 2026-12-20: "MyGort senin yaptığın gibi çeksin bu raporu";
// "hiçbir şeyi statik yapma"). Puanlar her çalışmada bağımsız sıralama sitelerinden güncel çekilir; model adı listesi kodda
// yoktur. Kaynaklar Ümit'in kendi günlük sıralama aracındakilerle (jarvis/llm_selector) aynıdır; açık model ölçmeyenler
// (METR, SWT-bench, Sonar) ve duran tablolar (Open LLM Leaderboard, BigCodeBench) alınmaz.
//
// Kural 15: yeni modül. Yerine geçtiği: adayların Hugging Face indirme sayısıyla sıralanması (`candidatePool`); Ümit bu
// modülü bu konuşmada açıkça istedi.
//
// Kaynak bozulursa (site yapısı değişti, ağ yok) o kaynak görünür hatayla düşer, ötekiler sürer (kural 4); hiç kaynak
// gelmezse çağıran bunu görünür yazar ve boyut kuralına döner.

/** Bir ölçüm: kaynak + ölçtüğü şey; satırlar model adı → puan. */
export interface Metric {
  id: string;
  /** Ekranda görünen ad (kaynak · ölçü). */
  label: string;
  higherIsBetter: boolean;
  rows: Array<{ name: string; score: number }>;
}

export interface RankingData {
  metrics: Metric[];
  /** Sıralamadaki açık modellerin Hugging Face depoları (Artificial Analysis'in verdiği; GGUF araması bunlarla da yapılır). */
  repos?: string[];
  /** Artificial Analysis'in verdiği parametre sayıları (milyar; uzman karışımında çalışan pay). Adında "A5B" gibi çalışan pay
   *  yazmayan MoE modelin (ör. Inkling-2-Mini 26B, çalışan 5.4B) hız tahmini bununla doğru çıkar. */
  params?: Array<{ name: string; totalB: number; activeB: number | null }>;
  /** Kaynak → hata (görünür yazılır). */
  errors: Record<string, string>;
}

/** Rol → o rolün işini ölçen ölçüler (FrontierCode: birleştirilecek değişiklik; Terminal-Bench: uzun terminal işi; uydurma
 *  oranı: denetçinin yanlış bulgusu; Briefcase ve GDP.pdf: belge işi; BaxBench: güvenli kod). */
export const ROLE_METRICS: Readonly<Record<string, readonly string[]>> = {
  code: ["aa.frontiercode", "aa.terminalbench", "benchlm.swebenchpro"],
  tests: ["aa.terminalbench", "benchlm.swebenchpro", "aa.frontiercode"],
  review: ["reviewbench.f1", "aa.hallucination", "aa.frontiercode"],
  design: ["aa.briefcase", "aa.gdppdf", "aa.hallucination"],
  design_check: ["aa.hallucination", "aa.gdppdf"],
  security: ["baxbench.secpass", "aa.hallucination"],
  translate: ["aa.intelligence"],
};

/** SAF: ad karşılaştırma anahtarı — küçük harf; yol (hf.co/sahip/), efor eki, paket ve sıkıştırma ekleri atılır; yalnız harf ve rakam. */
export function nameKey(name: string): string {
  const words = (name.toLowerCase().split("/").pop() ?? "")
    .replace(/:latest$/, "")
    .replace(/\([^)]*\)/g, " ")
    .split(/[^a-z0-9.]+/)
    .filter(Boolean);
  // Paket ve sıkıştırma ekleri modeli değiştirmez: GGUF, instruct, chat, it, hf; Q4_K_M, Q8_0, IQ4_XS, BF16, MXFP4.
  while (words.length > 1 && /^(gguf|instruct|chat|it|hf|ud|i?q\d+|k|m|s|xs|xl|l|0|f16|bf16|fp16|mxfp4|moe)$/.test(words[words.length - 1]!)) words.pop();
  return words.join("").replace(/[^a-z0-9]/g, "");
}

/**
 * SAF: sıralamadaki ad aday modelin adı mı. Eşit anahtar ya da biri ötekinin başı ve kalan yalnız rakam (tarih eki:
 * "DeepSeek V4.1 Flash" ↔ "DeepSeek-V4.1-Flash-1214"). "qwen4" "qwen435ba3b"nin başı ama kalan harf içerir: eşleşmez.
 */
export function sameModel(rankingName: string, modelName: string): boolean {
  const a = nameKey(rankingName);
  const b = nameKey(modelName);
  if (!a || !b) return false;
  if (a === b) return true;
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return long.startsWith(short) && /^\d+$/.test(long.slice(short.length));
}

// ───────── Ayrıştırıcılar (SAF; sayfa metninden satırlar) ─────────

/** Next.js RSC yükündeki `"initialModels":[…]` dizisi (Artificial Analysis). */
export function parseAaModels(page: string): Array<Record<string, unknown>> {
  const chunks = [...page.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)].map((m) => JSON.parse(`"${m[1]}"`) as string);
  const text = chunks.join("");
  const at = text.indexOf('"initialModels":');
  if (at < 0) throw new Error("initialModels bulunamadı (sayfa yapısı değişmiş olabilir)");
  const start = text.indexOf("[", at);
  let depth = 0;
  let inStr = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (c === "\\") i++;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "[" || c === "{") depth++;
    else if (c === "]" || c === "}") {
      depth--;
      if (depth === 0) return JSON.parse(text.slice(start, i + 1)) as Array<Record<string, unknown>>;
    }
  }
  throw new Error("initialModels dizisi kapanmadı");
}

const AA_FIELDS: ReadonlyArray<[string, string, string, boolean]> = [
  ["aa.intelligence", "Artificial Analysis · genel zekâ", "intelligenceIndex", true],
  ["aa.frontiercode", "Artificial Analysis · FrontierCode (birleştirilecek kod)", "frontiercode20", true],
  ["aa.terminalbench", "Artificial Analysis · Terminal-Bench (uzun terminal işi)", "terminalBench41", true],
  ["aa.hallucination", "Artificial Analysis · uydurma oranı", "omniscienceHallucinationRate", false],
  ["aa.briefcase", "Artificial Analysis · Briefcase (belge işi)", "briefcaseElo", true],
  ["aa.gdppdf", "Artificial Analysis · GDP.pdf (belgede akıl yürütme)", "gdpPdfAllPass", true],
];

/** SAF: AA model kayıtlarındaki Hugging Face depoları ("https://huggingface.co/openbmb/MiniCPM5-15B-A2.5B" → "openbmb/MiniCPM5-15B-A2.5B"). */
export function aaRepos(models: Array<Record<string, unknown>>): string[] {
  const out = new Set<string>();
  for (const m of models) {
    const u = /^https:\/\/huggingface\.co\/([\w.-]+\/[\w.-]+)/.exec(String(m.modelWeightsSourceUrl ?? ""));
    if (u) out.add(u[1]!);
  }
  return [...out];
}

/** SAF: AA kayıtlarındaki parametre sayıları (ad = depo adı ve model adı). */
export function aaParams(models: Array<Record<string, unknown>>): NonNullable<RankingData["params"]> {
  const out: NonNullable<RankingData["params"]> = [];
  for (const m of models) {
    const totalB = Number(m.parameters);
    if (!(totalB > 0)) continue;
    const a = Number(m.inferenceParametersActiveBillions);
    const activeB = a > 0 && a < totalB ? a : null;
    const repo = /^https:\/\/huggingface\.co\/[\w.-]+\/([\w.-]+)/.exec(String(m.modelWeightsSourceUrl ?? ""))?.[1];
    for (const name of [repo, (m.release as { name?: string } | undefined)?.name, m.name as string | undefined]) if (name) out.push({ name, totalB, activeB });
  }
  return out;
}

/** SAF: AA açık model sayfasından ölçüler; bir modelin efor sürümlerinden en iyisi kalır. */
export function aaMetrics(models: Array<Record<string, unknown>>): Metric[] {
  return AA_FIELDS.map(([id, label, field, higher]) => {
    const best = new Map<string, number>();
    for (const m of models) {
      if (m.deprecated) continue;
      const v = m[field];
      if (typeof v !== "number") continue;
      const rel = (m.release as { name?: string } | undefined)?.name ?? String(m.name ?? "");
      const cur = best.get(rel);
      if (cur === undefined || (higher ? v > cur : v < cur)) best.set(rel, v);
    }
    return { id, label, higherIsBetter: higher, rows: [...best].map(([name, score]) => ({ name, score })) };
  });
}

function nextData(page: string): unknown {
  const m = page.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw new Error("__NEXT_DATA__ bulunamadı (sayfa yapısı değişmiş olabilir)");
  return JSON.parse(m[1]!);
}

/** SAF: BenchLM SWE-bench Pro (çözme oranı). */
export function parseBenchLm(page: string): Metric {
  const board = (nextData(page) as { props: { pageProps: { leaderboard: Array<{ model: string; score: number | null }> } } }).props
    .pageProps.leaderboard;
  return {
    id: "benchlm.swebenchpro",
    label: "BenchLM · SWE-bench Pro (gerçek kod hatası)",
    higherIsBetter: true,
    rows: bestRows(board.filter((r) => typeof r.score === "number").map((r) => ({ name: r.model, score: r.score! }))),
  };
}

/** SAF: ReviewBench (kod inceleme; yüksek önem, dengeli; F1). Yalnız modelini adıyla veren girdiler. */
export function parseReviewBench(data: { reviewerMetrics?: Array<Record<string, unknown>> }): Metric {
  const rows: Array<{ name: string; score: number }> = [];
  for (const it of data.reviewerMetrics ?? []) {
    const m = String(it.configurationLabel ?? "").match(/model=([^ ·]+)/);
    const p = it.groundedPrecision;
    const r = it.groundedRecall;
    if (!m || typeof p !== "number" || typeof r !== "number" || p + r === 0) continue;
    rows.push({ name: m[1]!, score: (2 * p * r) / (p + r) });
  }
  return { id: "reviewbench.f1", label: "ReviewBench · kod inceleme", higherIsBetter: true, rows: bestRows(rows) };
}

/** SAF: BaxBench (doğru ve güvenli arka uç kodu; üç zorlukta `sec_pass_1` ortalaması; üçünde de ölçülenler). */
export function parseBaxBench(levels: Array<Array<Record<string, unknown>>>): Metric {
  const acc = new Map<string, number[]>();
  for (const level of levels) {
    for (const r of level) {
      const name = String(r.model ?? "").replace(/\*/g, "").trim();
      if (name && typeof r.sec_pass_1 === "number") acc.set(name, [...(acc.get(name) ?? []), r.sec_pass_1]);
    }
  }
  const rows = [...acc].filter(([, v]) => v.length === levels.length).map(([name, v]) => ({ name, score: v.reduce((a, b) => a + b, 0) / v.length }));
  return { id: "baxbench.secpass", label: "BaxBench · güvenli kod", higherIsBetter: true, rows };
}

function bestRows(rows: Array<{ name: string; score: number }>): Array<{ name: string; score: number }> {
  const best = new Map<string, number>();
  for (const r of rows) if (!best.has(r.name) || r.score > best.get(r.name)!) best.set(r.name, r.score);
  return [...best].map(([name, score]) => ({ name, score }));
}

// ───────── Puan ─────────

export interface RoleScore {
  /** 0–1: rolün ölçülerinde yüzdelik sıraların ortalaması (1 = en iyi). Ölçü yoksa null. */
  score: number | null;
  /** Puanı veren ölçüler ve modelin oradaki ham değeri (ekranda kaynak görünür). */
  sources: Array<{ label: string; value: number }>;
}

/** SAF: modelin bir roldeki puanı. Ad eşleşmesi `sameModel`; her ölçüde yüzdelik sıra (açık modeller arasında). */
const HALLUCINATION = "aa.hallucination";

export function roleScore(modelNames: readonly string[], role: string, data: RankingData): RoleScore {
  // "any": bütün ölçüler (rol ve genel zekâ ölçüsü olmayan modelin son yedeği).
  const ids = role === "any" ? data.metrics.map((m) => m.id) : (ROLE_METRICS[role] ?? []);
  const parts: number[] = [];
  let capable = false;
  const sources: RoleScore["sources"] = [];
  for (const id of ids) {
    const metric = data.metrics.find((m) => m.id === id);
    if (!metric || metric.rows.length === 0) continue;
    const row = metric.rows.find((r) => modelNames.some((n) => sameModel(r.name, n)));
    if (!row) continue;
    const better = metric.rows.filter((r) => (metric.higherIsBetter ? r.score > row.score : r.score < row.score)).length;
    parts.push(metric.rows.length === 1 ? 1 : 1 - better / (metric.rows.length - 1));
    sources.push({ label: metric.label, value: row.score });
    if (id !== HALLUCINATION) capable = true;
  }
  // Uydurma oranı tek başına yetenek ölçmez: az bilen ve çok çekimser küçük model düşük oran alır (canlı: 1.7B model güvenlikte
  // 100/100 çıktı; Ümit: "bu mümkün mü?"). Yetenek ölçüsü eşleşmeyen modelin puanı yoktur.
  if (!capable) return { score: null, sources: [] };
  return { score: parts.length ? parts.reduce((a, b) => a + b, 0) / parts.length : null, sources };
}

// ───────── Çekme (I/O) ─────────

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36";

async function getText(url: string, timeoutMs = 30000): Promise<string> {
  let last = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html,application/json,application/xhtml+xml,*/*;q=0.8", "Accept-Language": "en-US,en;q=0.9" }, signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.text();
    } catch (e) {
      last = e instanceof Error ? e.message : String(e);
    }
  }
  throw new Error(`${url}: ${last}`);
}

/** Bütün kaynakları paralel çeker; bozulan kaynak `errors`'a düşer. */
const AA_PAGES = ["", "/medium", "/small", "/tiny"].map((p) => `https://artificialanalysis.ai/models/open-source${p}`);

export async function fetchRanking(get: (url: string) => Promise<string> = getText): Promise<RankingData> {
  const errors: Record<string, string> = {};
  const repos: string[] = [];
  const params: NonNullable<RankingData["params"]> = [];
  const jobs: Array<[string, () => Promise<Metric[]>]> = [
    [
      "Artificial Analysis",
      async () => {
        // Ana açık model sayfası yalnız büyük modelleri gösterir; küçük bilgisayara sığanlar boy sayfalarındadır.
        const pages = await Promise.all(AA_PAGES.map(async (u) => parseAaModels(await get(u))));
        const all = pages.flat();
        repos.push(...aaRepos(all));
        params.push(...aaParams(all));
        return aaMetrics(all);
      },
    ],
    ["BenchLM SWE-bench Pro", async () => [parseBenchLm(await get("https://benchlm.ai/benchmarks/swe-bench-pro"))]],
    [
      "ReviewBench",
      async () => [parseReviewBench(JSON.parse(await get("https://review-bench.ai/api/leaderboard/metrics?severities=High&preference=balanced")))],
    ],
    [
      "BaxBench",
      async () => [
        parseBaxBench(
          await Promise.all(["easy", "medium", "hard"].map(async (l) => JSON.parse(await get(`https://baxbench.com/static/data/leaderboard_data_abb_${l}.json`)))),
        ),
      ],
    ],
  ];
  const settled = await Promise.all(
    jobs.map(async ([name, run]) => {
      try {
        return await run();
      } catch (e) {
        errors[name] = e instanceof Error ? e.message : String(e);
        return [];
      }
    }),
  );
  return { metrics: settled.flat(), errors, repos, params };
}
