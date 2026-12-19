// Ümit 2026-12-19: Faz 8 kod yazarı "Bilgisayardaki Magnitude modeli" seçilirse yerel yazım çağrıları Magnitude'un Anthropic
// uyumlu uç noktasından geçer. Tek slot: model `magnitudeManager.withModel` ile yüklenir (başka model bellekteyse önce o
// boşaltılır); yerel yazım bitince çağıran modeli boşaltır. Cevap, Ollama yolunun sonuç biçimine çevrilir; böylece deneme
// sırası, kod çıkarımı, girdi sınırı ve uzak yazara geçiş aynı koddan yürür.

import type { Phase8WriterConfig } from "./config.js";
import {
  getActiveMagnitudeConfig,
  MAGNITUDE_DEFAULT_URL,
  MAGNITUDE_TEAM_MODELS,
  MAGNITUDE_VALID_N_CTX,
  magnitudeManager,
  makeMagnitudeAnthropicClient,
  type MagnitudeContextOption,
  type MagnitudeSlotManager,
} from "./magnitude.js";
import type { OllamaChatRequest, OllamaChatResult } from "./ollama.js";

/** SAF: Magnitude'a verilecek bağlam. Ayardaki `num_ctx` Magnitude'un kabul ettiği bir değerse o; değilse Magnitude ayarının n_ctx'i. */
export function magnitudeWriterContext(
  numCtx: number,
  configured: MagnitudeContextOption = getActiveMagnitudeConfig().n_ctx,
): MagnitudeContextOption {
  return (MAGNITUDE_VALID_N_CTX as readonly unknown[]).includes(numCtx) ? (numCtx as MagnitudeContextOption) : configured;
}

/** SAF: kayıtlarda ve iletilerde görünen model adı. */
export function phase8WriterModelName(w: Pick<Phase8WriterConfig, "kind" | "ollama_model" | "magnitude_model">): string {
  return w.kind === "magnitude" ? w.magnitude_model || MAGNITUDE_TEAM_MODELS.CODER_V1 : w.ollama_model;
}

export interface MagnitudeWriterDeps {
  manager?: MagnitudeSlotManager;
  /** Testler için: istemci yerine sahte çağrı. */
  create?: (req: OllamaChatRequest, model: string) => Promise<{
    content: Array<{ type: string; text?: string; thinking?: string }>;
    stop_reason: string | null;
    usage: { input_tokens: number; output_tokens: number };
  }>;
}

/** I/O: tek Magnitude çağrısı; hata `ok: false` olarak döner (çağıran dosyayı görünür nedenle uzak yazara bırakır). */
export async function magnitudeWriterChat(
  req: OllamaChatRequest,
  w: Pick<Phase8WriterConfig, "magnitude_url" | "magnitude_model" | "num_ctx">,
  deps: MagnitudeWriterDeps = {},
): Promise<OllamaChatResult> {
  const started = Date.now();
  const manager = deps.manager ?? magnitudeManager;
  const model = w.magnitude_model || MAGNITUDE_TEAM_MODELS.CODER_V1;
  const cfg = { url: w.magnitude_url || MAGNITUDE_DEFAULT_URL, n_ctx: magnitudeWriterContext(w.num_ctx) };
  const empty = { content: "", thinking: "", done_reason: "", prompt_eval_count: null, eval_count: null };
  try {
    const resp = await manager.withModel(model, cfg, async () => {
      if (deps.create) return deps.create(req, model);
      const client = makeMagnitudeAnthropicClient(model, cfg, { timeoutMs: req.timeoutMs, maxRetries: 0, manager });
      return client.messages.create(
        {
          model,
          max_tokens: req.num_predict,
          temperature: req.temperature,
          system: req.system,
          messages: [{ role: "user", content: req.user }],
        },
        { timeout: req.timeoutMs },
      );
    });
    const blocks: Array<{ type: string; text?: string; thinking?: string }> = resp.content ?? [];
    const content = blocks.filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n");
    const thinking = blocks.filter((b) => b.type === "thinking").map((b) => b.thinking ?? "").join("\n");
    return {
      ok: true,
      content,
      thinking,
      done_reason: resp.stop_reason === "max_tokens" ? "length" : (resp.stop_reason ?? ""),
      prompt_eval_count: typeof resp.usage?.input_tokens === "number" ? resp.usage.input_tokens : null,
      eval_count: typeof resp.usage?.output_tokens === "number" ? resp.usage.output_tokens : null,
      ms: Date.now() - started,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err), ...empty, ms: Date.now() - started };
  }
}

/** I/O: Magnitude yerel yazarı kullanılabilir mi — null (hazır) ya da görünür neden (sunucuya ulaşılamadı, model listede yok). */
export async function magnitudeWriterUnavailableReason(
  w: Pick<Phase8WriterConfig, "magnitude_url" | "magnitude_model">,
  list?: (url: string) => Promise<{ ok: boolean; models: Array<{ id: string }>; error?: string }>,
): Promise<string | null> {
  const url = w.magnitude_url || MAGNITUDE_DEFAULT_URL;
  const model = w.magnitude_model || MAGNITUDE_TEAM_MODELS.CODER_V1;
  const res = await (list ?? (async (u: string) => (await import("./magnitude.js")).listMagnitudeModels(u)))(url);
  if (!res.ok) return `Magnitude sunucusuna ulaşılamadı (${url}): ${res.error ?? "bilinmeyen hata"}`;
  if (res.models.length > 0 && !res.models.some((m) => m.id === model)) return `seçilen model Magnitude'un listesinde yok: ${model}`;
  return null;
}

/** I/O: yerel yazım bitince Magnitude modelini bellekten boşaltır (tek slot; hata işi durdurmaz). */
export async function unloadMagnitudeWriter(manager: MagnitudeSlotManager = magnitudeManager): Promise<void> {
  await manager.unload("phase-8-local-writer-done").catch(() => undefined);
}
