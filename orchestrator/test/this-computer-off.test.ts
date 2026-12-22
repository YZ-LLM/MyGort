// this-computer-off: `local_models.this_computer: false` iken MyGort bu bilgisayarda hiçbir yerel model açmaz, indirmez, kurmaz
// (Ümit 2026-12-22); başka bilgisayardaki sunucular çalışmaya devam eder.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { persistLocalModelsConfig, readLocalModelsConfig } from "../src/config.js";
import { raiseGpuLimit } from "../src/llm-advisor/maximize.js";
import type { SystemResources } from "../src/llm-advisor/resources.js";
import { defaultAdvisorDeps } from "../src/llm-advisor/wire.js";
import { setActiveLlamaUrl } from "../src/llama.js";
import { LocalSlotManager, setActiveLocalModelsConfig, type OllamaSlotOps } from "../src/local-models.js";
import { isThisComputerUrl, ollamaLoad, ollamaPull, setActiveOllamaUrl } from "../src/ollama.js";
import { installSplash, splashAdvisorModels, startSplash, type SplashOps } from "../src/splash.js";

const REMOTE = "http://192.168.1.172:11434";
const LOCAL = "http://127.0.0.1:11434";
const CLOSED = /Bu bilgisayarda yerel model çalıştırma kapalı/;
const noFetch = async (): Promise<Response> => {
  throw new Error("istek atılmamalıydı");
};

function manager(): { m: LocalSlotManager; calls: string[] } {
  const calls: string[] = [];
  const ollama: OllamaSlotOps = {
    load: async (x) => (calls.push("load " + x), null),
    unload: async () => null,
    loaded: async () => ({ ok: true, models: [] }),
  };
  const splash: SplashOps = { start: async (x) => (calls.push("splash " + x), null), stop: async () => undefined, url: () => "http://127.0.0.1:1" };
  return { calls, m: new LocalSlotManager({ ollama, splash, prepareRuntime: async (id) => void calls.push("prepare " + id) }) };
}

beforeEach(() => setActiveLocalModelsConfig({ this_computer: false }));
afterEach(() => {
  setActiveLocalModelsConfig(null);
  setActiveOllamaUrl(null);
  setActiveLlamaUrl(null);
});

describe("bu bilgisayarda çalıştırma kapalı", () => {
  it("adresin bu bilgisayar olup olmadığı", () => {
    for (const u of [LOCAL, "http://localhost:8080", "http://[::1]:1", "http://0.0.0.0:1", "bozuk"]) expect(isThisComputerUrl(u)).toBe(true);
    for (const u of [REMOTE, "https://ollama.example.com"]) expect(isThisComputerUrl(u)).toBe(false);
  });

  it("üç çalıştırıcı da başlamadan görünür nedenle durur", async () => {
    setActiveOllamaUrl(LOCAL);
    setActiveLlamaUrl("http://127.0.0.1:8080");
    const { m, calls } = manager();
    for (const id of ["ollama:a", "llama:a", "splash:a/b:c"]) {
      await expect(m.ensureLoaded(id)).rejects.toThrow(CLOSED);
      await expect(m.withModel(id, null, async () => 1)).rejects.toThrow(CLOSED);
    }
    expect(calls).toEqual([]);
  });

  it("başka bilgisayardaki sunucular eskisi gibi çalışır", async () => {
    setActiveOllamaUrl(REMOTE);
    setActiveLlamaUrl("http://192.168.1.172:8080");
    const { m, calls } = manager();
    await m.ensureLoaded("ollama:a");
    await m.ensureLoaded("llama:b");
    expect(calls).toEqual(["prepare ollama:a", "load a", "prepare llama:b"]);
  });

  it("indirme, yükleme, Splash kurulumu ve açılışı yapılmaz", async () => {
    expect(await ollamaLoad(LOCAL, "a", { fetchImpl: noFetch })).toMatch(CLOSED);
    expect(await ollamaPull(LOCAL, "a", () => undefined, { fetchImpl: noFetch })).toMatch(CLOSED);
    expect(await ollamaPull(REMOTE, "a", () => undefined, { fetchImpl: noFetch })).not.toMatch(CLOSED);
    expect(await installSplash(() => undefined)).toMatch(CLOSED);
    expect(await startSplash("a", null)).toMatch(CLOSED);
    const lines: string[] = [];
    expect(await splashAdvisorModels((l) => lines.push(l))).toEqual({ models: [] });
    expect(lines).toEqual([]);
  });

  it("LLM önerisi bu bilgisayar için başlamaz; GPU sınırına dokunulmaz", async () => {
    setActiveOllamaUrl(LOCAL);
    await expect(defaultAdvisorDeps(() => undefined).readResources()).rejects.toThrow(CLOSED);
    const run = async (): Promise<string> => {
      throw new Error("komut koşmamalıydı");
    };
    expect(await raiseGpuLimit({ os: "darwin", totalMemoryBytes: 16 * 1024 ** 3 } as SystemResources, run)).toMatch(CLOSED);
  });
});

describe("test koşusu", () => {
  it("gerçek yönetici penceresini açmaz", async () => {
    setActiveLocalModelsConfig(null);
    // 1 TB'lık sahte makine: hedef, gerçek sınırın hep üstünde kalır; gerçek koşucu şifre penceresine giderdi.
    const msg = await raiseGpuLimit({ os: "darwin", totalMemoryBytes: 1024 ** 4 } as SystemResources);
    expect(msg).toContain("test koşusunda yönetici penceresi açılmaz");
  });
});

describe("ayar dosyası", () => {
  let dir = "";
  const prev = process.env.MYGORT_HOME;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mygort-this-computer-"));
    process.env.MYGORT_HOME = dir;
  });
  afterEach(async () => {
    if (prev === undefined) delete process.env.MYGORT_HOME;
    else process.env.MYGORT_HOME = prev;
    await rm(dir, { recursive: true, force: true });
  });

  it("alan yoksa açık; kapalı ayar öteki ayarlar kaydedilince korunur", async () => {
    await fs.writeFile(join(dir, "config.json"), JSON.stringify({ local_models: { n_ctx: 8192 } }));
    expect((await readLocalModelsConfig()).this_computer).toBe(true);
    await persistLocalModelsConfig({ this_computer: false });
    await persistLocalModelsConfig({ n_ctx: 32768 });
    expect(await readLocalModelsConfig()).toMatchObject({ n_ctx: 32768, this_computer: false });
  });
});
