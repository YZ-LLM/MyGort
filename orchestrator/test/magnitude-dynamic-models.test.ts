// Ümit 2026-12-19: Magnitude model listeleri tamamen canlı (sabit model yok) + açılışta `magnitude serve`.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { listMagnitudeModels, parseMagnitudeCliModelList } from "../src/magnitude.js";

const LIVE = [
  { id: "hf:a/one.gguf", name: "one" },
  { id: "hf:b/two.gguf", name: "two" },
];

function jsonResponse(status: number, body: unknown): Response {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
}

describe("listMagnitudeModels: yalnız canlı servis", () => {
  it("servis hazırken indirilmiş bütün modelleri HTTP'den döner", async () => {
    const f = (async () => jsonResponse(200, { object: "list", data: LIVE })) as unknown as typeof fetch;
    const res = await listMagnitudeModels("http://127.0.0.1:10100", { fetchImpl: f, useCli: false, retryMs: 0 });
    expect(res.ok).toBe(true);
    expect(res.models.map((m) => m.id)).toEqual(["hf:a/one.gguf", "hf:b/two.gguf"]);
  });

  it("soğuk açılış: uç önce 404 'Not found' döner, hazır olunca liste gelir", async () => {
    let n = 0;
    const f = (async () => (++n < 3 ? jsonResponse(404, "Not found") : jsonResponse(200, { data: LIVE }))) as unknown as typeof fetch;
    const res = await listMagnitudeModels("http://example.invalid:10100", {
      fetchImpl: f,
      useCli: false,
      retryMs: 3000,
      retryDelayMs: 10,
    });
    expect(res.ok).toBe(true);
    expect(res.models).toHaveLength(2);
    expect(n).toBe(3);
  });

  it("ulaşılamıyorsa ok:false, models:[] ve hata; sabit model dönmez", async () => {
    const f = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    const res = await listMagnitudeModels("http://example.invalid:10100", { fetchImpl: f, useCli: false, retryMs: 0 });
    expect(res.ok).toBe(false);
    expect(res.models).toEqual([]);
    expect(res.error).toMatch(/fetch failed/);
  });

  it("CLI JSON: yalnız kurulu modeller, servis yok hatası null", () => {
    const doc = JSON.stringify({
      models: [
        { modelId: "hf:a/one.gguf", presentation: { displayName: "one", variantLabel: "Q4_K_M" }, acquisitionState: { _tag: "Installed" } },
        { modelId: "hf:c/dl.gguf", presentation: { displayName: "dl" }, acquisitionState: { _tag: "Downloading" } },
      ],
    });
    expect(parseMagnitudeCliModelList(doc)).toEqual([{ id: "hf:a/one.gguf", name: "one (Q4_K_M)" }]);
    expect(parseMagnitudeCliModelList(JSON.stringify({ error: { code: "no_service_running" } }))).toBeNull();
  });
});

async function render(file: string, exportName: string, props: Record<string, unknown>): Promise<string> {
  const esbuild = await import("esbuild");
  const entry = new URL(file, import.meta.url).pathname;
  const out = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: "cjs",
    platform: "node",
    jsx: "automatic",
    logLevel: "silent",
    external: ["react", "react-dom", "react/jsx-runtime"],
    nodePaths: [new URL("../../node_modules", import.meta.url).pathname],
  });
  const mod: { exports: Record<string, unknown> } = { exports: {} };
  const req = (await import("node:module")).createRequire(import.meta.url);
  new Function("module", "exports", "require", out.outputFiles[0]!.text)(mod, mod.exports, req);
  const React = req("react") as typeof import("react");
  const { renderToStaticMarkup } = req("react-dom/server") as typeof import("react-dom/server");
  const Comp = mod.exports[exportName] as React.ComponentType<Record<string, unknown>>;
  return renderToStaticMarkup(React.createElement(Comp, props));
}

const TEAM_IDS = [
  "gemma-4-E4B-v2-Sol-Fable",
  "gemma4-coding-Q4_K_M",
  "gemma4-v2-Q6_K",
  "Qwen3.5-9B-Kimi-k3-Distilled",
  "Qwopus3.5-4B-Coder-Fable5",
];

const writer = {
  kind: "magnitude",
  ollama_url: "http://127.0.0.1:11434",
  ollama_model: "",
  num_ctx: 16384,
  num_predict: 20000,
  temperature: 0,
  input_limit: 12000,
  magnitude_url: "http://127.0.0.1:10100",
  magnitude_model: "",
};
const noop = () => {};

describe("Faz 8 kod yazarı Magnitude listesi: yalnız canlı", () => {
  it("Magnitude'a ulaşılamıyorsa hiçbir sabit model gösterilmez", async () => {
    const html = await render("../../src/components/Phase8WriterSettings.tsx", "Phase8WriterSettings", {
      value: { ...writer, magnitude_model: "" },
      models: null,
      onSave: noop,
      onListModels: noop,
      magnitudeModels: { ok: false, url: "http://127.0.0.1:10100", models: [], status: {}, error: "fetch failed" },
    });
    for (const id of TEAM_IDS) expect(html).not.toContain(id);
    expect(html).toContain("(model bulunamadı)");
    expect(html).toContain("Magnitude&#x27;a ulaşılamadı");
    expect(html).toContain("Modelleri yenile");
  });

  it("canlı liste gelince yalnız canlı modeller; kayıtlı ama listede olmayan tek değer işaretlenir", async () => {
    const live = await render("../../src/components/Phase8WriterSettings.tsx", "Phase8WriterSettings", {
      value: writer,
      models: null,
      onSave: noop,
      onListModels: noop,
      magnitudeModels: { ok: true, url: "http://127.0.0.1:10100", models: [{ id: "hf:x/live-only.gguf", name: "live only" }], status: {} },
    });
    expect(live).toContain("hf:x/live-only.gguf");
    for (const id of TEAM_IDS) expect(live).not.toContain(id);

    const saved = await render("../../src/components/Phase8WriterSettings.tsx", "Phase8WriterSettings", {
      value: { ...writer, magnitude_model: "hf:saved/old-model.gguf" },
      models: null,
      onSave: noop,
      onListModels: noop,
      magnitudeModels: { ok: false, url: "http://127.0.0.1:10100", models: [], status: {}, error: "fetch failed" },
    });
    expect(saved).toContain("old-model (listede görülmedi)");
    for (const id of TEAM_IDS) expect(saved).not.toContain(id);
  });

  it("kaynak: Faz 8 paneli sabit takım kataloğunu kullanmaz", () => {
    const src = readFileSync(new URL("../../src/components/Phase8WriterSettings.tsx", import.meta.url), "utf-8");
    expect(src).not.toContain("MAGNITUDE_TEAM");
  });
});

describe("Ayarlar → Modeller Magnitude grubu: yalnız canlı", () => {
  it("ulaşılamıyorsa seçenek yok; canlıysa yalnız canlı; kayıtlı eksik değer işaretli", async () => {
    const down = await render("../../src/components/MagnitudeSettings.tsx", "MagnitudeOptGroup", {
      live: { ok: false, url: "http://127.0.0.1:10100", models: [], status: {}, error: "fetch failed" },
      selected: "claude-opus-5",
    });
    for (const id of TEAM_IDS) expect(down).not.toContain(id);
    expect(down).not.toContain("claude-opus-5");

    const up = await render("../../src/components/MagnitudeSettings.tsx", "MagnitudeOptGroup", {
      live: { ok: true, url: "http://127.0.0.1:10100", models: [{ id: "hf:x/live-only.gguf", name: "live only" }], status: {} },
      selected: "hf:saved/old-model.gguf",
    });
    expect(up).toContain("hf:x/live-only.gguf");
    expect(up).toContain("hf:saved/old-model.gguf (listede görülmedi)");
    for (const id of TEAM_IDS) expect(up).not.toContain(id);
  });
});
