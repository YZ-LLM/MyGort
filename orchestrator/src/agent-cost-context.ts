// agent-cost-context — çalışan ALT-AJAN bağlamı (AsyncLocalStorage). YZLLM 2026-06-27 ("Ajan Takımı" popup):
// paralel çoklu-ajan (tasarım paneli / kök-neden mercekleri / modül codegen) çalışırken HER ajanın token'ını
// AYRI atfetmek için. Token muhasebesinin tek chokepoint'i recordTokenUsage'dır; orada currentAgentRun() set ise
// usage o ajana atfedilir (agent_event sub="token_usage"). AsyncLocalStorage paralel async-zincirlerini izole tutar
// (her perspektif/worker kendi bağlamında) → before/after snapshot'ın paralelde çökmesinden kaçınır.

import { AsyncLocalStorage } from "node:async_hooks";

/** Bir alt-ajan koşusunun bağlamı (popup'ta gösterilen takım/faz/etiket). */
export interface AgentRunContext {
  /** Ajan etiketi (örn. "Mimari", "UX", modül id). agent_event.agent_label ile eşleşir. */
  label: string;
  /** Takım/grup adı (popup'ta gruplama): "Tasarım Paneli" / "Kök-neden Mercekleri" / "Modül Codegen" ... */
  group: string;
  /** O ajanın çalıştığı pipeline fazı (popup "hangi fazda" sütunu). */
  phase: number;
}

const als = new AsyncLocalStorage<AgentRunContext>();

/** Şu an çalışan alt-ajanın bağlamı (yoksa undefined → atıf yapılmaz, normal global muhasebe sürer). */
export function currentAgentRun(): AgentRunContext | undefined {
  return als.getStore();
}

/** `fn`'i verilen ajan bağlamında koş. İçindeki TÜM Claude çağrılarının token'ı bu ajana atfedilir (recordTokenUsage).
 *  Paralel çağrılarda her birini ayrı withAgentRun ile sar → bağlamlar karışmaz. fn'in dönüşü aynen iletilir. */
export function withAgentRun<T>(ctx: AgentRunContext, fn: () => Promise<T>): Promise<T> {
  return als.run(ctx, fn);
}

// ── Hangi işi hangi model yaptı (2026-12-23, Ümit: "her aşamada kullanılan LLM model adını kaydetsinler") ──
// Yeni kayıt dosyası yok: faz maliyet kovası (ipc.ts) açılınca burada bir çağrı dökümü açılır, kova kapanınca cost.jsonl satırına girer.

export type CallRole = "yapan" | "onarım" | "denetçi" | "hakem" | "mercek" | "kırıcı test" | "hata analizi" | "orkestratör" | "çeviri" | "yardımcı";

/** Bir fazda bir modelin bir görevdeki çağrıları. `model` cevabı gerçekten veren modeldir (ayardaki değil). */
export interface ModelCallStat {
  role: CallRole;
  model: string;
  calls: number;
  failed: number;
  /** Çağrıların toplam süresi (ms); yerel modelin açılışı `load_ms`tedir. */
  ms: number;
  /** Son başarısız çağrının nedeni (yedeğin neden devraldığı buradan görünür). */
  last_error?: string;
}

export interface CallLedger {
  phase: number;
  calls: ModelCallStat[];
  /** Yerel modellerin açılmasını beklenen süre (ms). */
  load_ms: number;
}

const roleStore = new AsyncLocalStorage<CallRole>();
let ledger: CallLedger | null = null;

/** `fn` içindeki model çağrılarının görevi; en içteki geçer (ör. fazı yapanın içindeki çeviri "çeviri"dir). */
export function withCallRole<T>(role: CallRole, fn: () => T): T {
  return roleStore.run(role, fn);
}

/** Arka ucun `run`ını görevle sarar; nesnenin kendisi döner (abort ve soru yolu aynen). Görev, koşu başlarken seçilir. */
export function runAs<B extends { run(...a: never[]): Promise<unknown> }>(backend: B, role: () => CallRole): B {
  const run = backend.run.bind(backend) as (...a: unknown[]) => Promise<unknown>;
  backend.run = ((...a: unknown[]) => withCallRole(role(), () => run(...a))) as B["run"];
  return backend;
}

/** Yeni fazın dökümünü açar. */
export function openCallLedger(phase: number): CallLedger {
  return (ledger = { phase, calls: [], load_ms: 0 });
}
export function closeCallLedger(): void {
  ledger = null;
}

/** Kod yazan arka ucun görevi: kendi fazında yapan, başka fazın içinden çağrıldıysa onaran. */
export function writerRole(phase: number, repair: boolean): CallRole {
  return repair || (ledger !== null && ledger.phase !== phase) ? "onarım" : "yapan";
}

/**
 * Model çağrısını başlatır; dönen işlev sonucu yazar (ikinci kez çağrılması etkisiz). Çağrı, başladığı fazın dökümüne yazılır.
 * `side`: faza ait olmayan iş (sohbet özeti) yazılmaz.
 */
export function trackModelCall(requested: string, side = false): (r: { ok: boolean; model?: string; error?: unknown }) => void {
  const book = side ? null : ledger;
  const role = roleStore.getStore() ?? "yardımcı";
  const started = Date.now();
  let ended = false;
  return (r) => {
    if (ended || !book) return;
    ended = true;
    const model = answeredModel(requested, r.model);
    let e = book.calls.find((c) => c.role === role && c.model === model);
    if (!e) book.calls.push((e = { role, model, calls: 0, failed: 0, ms: 0 }));
    e.calls += 1;
    e.ms += Date.now() - started;
    if (!r.ok) {
      e.failed += 1;
      e.last_error = (r.error instanceof Error ? r.error.message : String(r.error ?? "bilinmeyen hata")).replace(/\s+/g, " ").slice(0, 200);
    }
  };
}

/**
 * SAF: cevabı veren modelin kimliği. Sunucu ad bildirmediyse istenen modeldir. Yerel sunucu adı öneksiz ya da dosya yolu olarak
 * bildirir: istenen modelin adını taşıyorsa istenen kimlik kalır, başka bir ad ise o ad aynı önekle yazılır (yanlış model görünür).
 */
export function answeredModel(requested: string, reported?: string): string {
  const got = reported?.trim();
  if (!got || got === requested) return requested;
  const m = /^(ollama|splash|llama):(.+)$/.exec(requested);
  if (!m) return got;
  return got === m[2] || got.split("/").includes(m[2]!) ? requested : `${m[1]}:${got}`;
}

let loading = 0;
let loadingSince = 0;
/** Yerel modelin açılmasını bekler ve süreyi faza yazar; aynı anda bekleyenler bir kez sayılır. */
export async function timeModelLoad(open: () => Promise<void>): Promise<void> {
  const book = ledger;
  if (loading++ === 0) loadingSince = Date.now();
  try {
    await open();
  } finally {
    if (--loading === 0 && book) book.load_ms += Date.now() - loadingSince;
  }
}
