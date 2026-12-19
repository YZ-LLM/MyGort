// Ümit 2026-12-19: Faz 8 kod yazarı "Bilgisayardaki Magnitude modeli". Gerçek Magnitude yok: sahte tek-slot yöneticisi ve
// sahte istemci çağrısı; proje geçici klasörde.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_PHASE8_WRITER, type Phase8WriterConfig } from "../src/config.js";
import { MAGNITUDE_TEAM_MODELS, type MagnitudeSlotManager } from "../src/magnitude.js";
import {
  magnitudeWriterChat,
  magnitudeWriterContext,
  magnitudeWriterUnavailableReason,
  phase8WriterModelName,
} from "../src/phase-8-magnitude-writer.js";
import { runLocalWriter, type LocalTestRun } from "../src/phase-8-local-writer.js";
import type { OllamaChatRequest, OllamaChatResult } from "../src/ollama.js";
import type { StructurePlan } from "../src/structure-plan.js";

const PLAN = {
  files: [
    { path: "src/sum.js", action: "create", acs: ["AC1"], purpose: "toplama", adds: ["sum"], signatures: ["export function sum(a, b)"], uses: [], rules: [] },
    { path: "test/sum.test.js", action: "create", acs: ["AC1"], purpose: "AC1 testi", adds: [] },
  ],
  dependencies: [],
} as unknown as StructurePlan;

let root = "";
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "mygort-p8mag-"));
  await mkdir(join(root, "src"), { recursive: true });
  await mkdir(join(root, "test"), { recursive: true });
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const magWriter = (o: Partial<Phase8WriterConfig> = {}): Phase8WriterConfig => ({
  ...DEFAULT_PHASE8_WRITER,
  kind: "magnitude",
  num_ctx: 16384,
  ...o,
});
const ok = (content: string): OllamaChatResult => ({
  ok: true,
  content,
  thinking: "",
  done_reason: "stop",
  prompt_eval_count: 10,
  eval_count: 5,
  ms: 1,
});

function fakeManager(log: string[]): MagnitudeSlotManager {
  return {
    withModel: async (id: string, cfg: unknown, fn: () => Promise<unknown>) => {
      log.push(`with:${id}:${JSON.stringify(cfg)}`);
      return fn();
    },
    unload: async (reason: string) => {
      log.push(`unload:${reason}`);
    },
  } as unknown as MagnitudeSlotManager;
}

const req = (o: Partial<OllamaChatRequest> = {}): OllamaChatRequest => ({
  baseUrl: "",
  model: "",
  system: "S",
  user: "U",
  num_ctx: 16384,
  num_predict: 20000,
  temperature: 0,
  seed: 1,
  timeoutMs: 1000,
  ...o,
});

describe("Magnitude çağrısı", () => {
  it("bağlam: Magnitude'un kabul ettiği num_ctx aynen, değilse Magnitude ayarının n_ctx'i", () => {
    expect(magnitudeWriterContext(16384, 8192)).toBe(16384);
    expect(magnitudeWriterContext(32768, 8192)).toBe(32768);
    expect(magnitudeWriterContext(24576, 8192)).toBe(8192);
    expect(magnitudeWriterContext(24576, "auto")).toBe("auto");
  });

  it("model adı: magnitude türünde Magnitude modeli, değilse Ollama modeli", () => {
    expect(phase8WriterModelName(magWriter())).toBe(MAGNITUDE_TEAM_MODELS.CODER_V1);
    expect(phase8WriterModelName({ ...DEFAULT_PHASE8_WRITER, kind: "ollama", ollama_model: "x:7b" })).toBe("x:7b");
  });

  it("çağrı tek-slot yöneticisinden geçer; max_tokens cevabı kesik (length) sayılır; sayılar usage'tan", async () => {
    const log: string[] = [];
    const seen: OllamaChatRequest[] = [];
    const r = await magnitudeWriterChat(req({ num_predict: 1234, temperature: 0.3 }), magWriter({ magnitude_model: MAGNITUDE_TEAM_MODELS.AGENTIC_V2 }), {
      manager: fakeManager(log),
      create: async (q) => {
        seen.push(q);
        return { content: [{ type: "thinking", thinking: "t" }, { type: "text", text: "```js\nx\n```" }], stop_reason: "max_tokens", usage: { input_tokens: 7, output_tokens: 9 } };
      },
    });
    expect(log).toEqual([`with:${MAGNITUDE_TEAM_MODELS.AGENTIC_V2}:{"url":"http://127.0.0.1:10100","n_ctx":16384}`]);
    expect(seen[0]).toMatchObject({ num_predict: 1234, temperature: 0.3 });
    expect(r).toMatchObject({ ok: true, thinking: "t", done_reason: "length", prompt_eval_count: 7, eval_count: 9 });
  });

  it("hata ok:false döner (dosya uzak yazara kalır)", async () => {
    const r = await magnitudeWriterChat(req(), magWriter(), {
      manager: fakeManager([]),
      create: async () => {
        throw new Error("connect ECONNREFUSED");
      },
    });
    expect(r).toMatchObject({ ok: false, error: "connect ECONNREFUSED" });
  });

  it("kullanılabilirlik: ulaşılamayan sunucu ve listede olmayan model görünür neden", async () => {
    expect(await magnitudeWriterUnavailableReason(magWriter(), async () => ({ ok: false, models: [], error: "fetch failed" }))).toMatch(/Magnitude sunucusuna ulaşılamadı/);
    expect(await magnitudeWriterUnavailableReason(magWriter(), async () => ({ ok: true, models: [{ id: "hf:other" }] }))).toMatch(/listesinde yok/);
    expect(await magnitudeWriterUnavailableReason(magWriter(), async () => ({ ok: true, models: [{ id: MAGNITUDE_TEAM_MODELS.CODER_V1 }] }))).toBeNull();
  });
});

describe("yerel yazım Magnitude yoluyla", () => {
  const runMag = async (w: Phase8WriterConfig, chat: (q: OllamaChatRequest) => Promise<OllamaChatResult>, tests: LocalTestRun[] = []) => {
    const said: string[] = [];
    const records: Array<{ event: string; detail: string }> = [];
    const unloaded: string[] = [];
    const res = await runLocalWriter({
      root,
      plan: PLAN,
      rules: "# kurallar",
      writer: w,
      chat,
      runTests: async () => tests.shift() ?? { ran: true, green: true, output: "" },
      say: (l) => said.push(l),
      record: async (event, detail) => {
        records.push({ event, detail });
      },
      unloadMagnitude: async () => {
        unloaded.push("unload");
      },
    });
    return { res, said, records, unloaded };
  };

  it("Magnitude modeli dosyayı yazar; bitince model boşaltılır; Ollama'ya gidilmez", async () => {
    const calls: OllamaChatRequest[] = [];
    const { res, said, unloaded } = await runMag(magWriter(), async (q) => {
      calls.push(q);
      return ok("```js\nexport function sum(a, b) { return a + b; }\n```");
    });
    expect(res).toMatchObject({ written: ["src/sum.js"], remote: [], red: null });
    expect(await readFile(join(root, "src/sum.js"), "utf-8")).toBe("export function sum(a, b) { return a + b; }\n");
    expect(calls[0]).toMatchObject({ num_ctx: 16384, num_predict: 20000 });
    expect(unloaded).toEqual(["unload"]);
    expect(said[0]).toContain(`yerel Magnitude modeli **${MAGNITUDE_TEAM_MODELS.CODER_V1}**`);
  });

  it("kod çıkmazsa iki denemeden sonra dosya görünür nedenle uzak yazara kalır; model yine boşaltılır", async () => {
    let n = 0;
    const { res, records, unloaded } = await runMag(magWriter(), async () => {
      n++;
      return ok("kod yok");
    });
    expect(n).toBe(2);
    expect(res.remote).toHaveLength(1);
    expect(records.some((x) => x.event === "phase-8-local-fallback")).toBe(true);
    expect(unloaded).toEqual(["unload"]);
  });

  it("Magnitude çağrı hatası: dosya Magnitude nedeniyle uzak yazara, model boşaltılır", async () => {
    const { res, unloaded } = await runMag(magWriter(), async () => ({ ...ok(""), ok: false, error: "ECONNREFUSED" }) as OllamaChatResult);
    expect(res.remote[0]!.reason).toMatch(/^Magnitude çağrısı hata verdi: ECONNREFUSED/);
    expect(unloaded).toEqual(["unload"]);
  });

  it("Ollama yolunda Magnitude boşaltması çağrılmaz", async () => {
    const unloaded: string[] = [];
    await runLocalWriter({
      root,
      plan: PLAN,
      rules: "# kurallar",
      writer: { ...DEFAULT_PHASE8_WRITER, kind: "ollama", ollama_model: "m" },
      chat: async () => ok("```js\nexport const a = 1;\n```"),
      thinks: async () => false,
      runTests: async () => ({ ran: true, green: true, output: "" }),
      say: () => undefined,
      record: async () => undefined,
      unloadMagnitude: async () => {
        unloaded.push("u");
      },
    });
    expect(unloaded).toEqual([]);
  });
});
