// local-models-enabled — Ayarlar → Yerel modeller Aktif / Pasif (Ümit 2026-12-21, `local_models.enabled`).
// Pasifken kayıtlı yerel seçimler dosyada kalır; çalışma anında yerel (Ollama / Splash) model yerine bulut varsayılanı.
// Testler MYGORT_HOME ile geçici dizine yazar; kullanıcının ~/.mygort dosyasına dokunmaz.

import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import {
  loadConfig,
  orchestratorModelId,
  receiverModelId,
  requireReceiverModelId,
  persistLocalModelsConfig,
  resolvePhaseModel,
  resolveSelectedModels,
} from "../src/config.js";
import { resolveLocalModelsConfig, setActiveLocalModelsConfig } from "../src/local-models.js";
import { cloudIfLocalPassive } from "../src/local-models-passive.js";
import { modelForTier, resolveKnownModel, selectModelForTask } from "../src/model-catalog.js";

let dir = "";
let prevHome: string | undefined;

const OLLAMA = "ollama:hf.co/Nanbeige/Nanbeige4.3-3B-GGUF:Q6_K";
const SPLASH = "splash:unsloth/Qwen4-35B-A3B-GGUF:UD-IQ4_XS";
const STRONG = modelForTier("strong", undefined).id;
const BALANCED = modelForTier("balanced", undefined).id;

const file = (enabled?: boolean) => ({
  selected_models: {
    main: SPLASH,
    translator: SPLASH,
    model_tiers: { strong: SPLASH, balanced: OLLAMA },
    phase_models: { "2": OLLAMA, "8": SPLASH, "9": "claude-sonnet-5" },
  },
  ollama_url: "http://192.168.1.172:11434",
  local_models: { n_ctx: 32768, unload_on_phase_change: true, ...(enabled === undefined ? {} : { enabled }) },
});

async function writeConfig(enabled?: boolean): Promise<void> {
  await fs.writeFile(join(dir, "config.json"), JSON.stringify(file(enabled), null, 2));
}
async function readRaw(): Promise<Record<string, unknown>> {
  return JSON.parse(await fs.readFile(join(dir, "config.json"), "utf-8")) as Record<string, unknown>;
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "mygort-local-enabled-"));
  prevHome = process.env.MYGORT_HOME;
  process.env.MYGORT_HOME = dir;
});

afterEach(async () => {
  setActiveLocalModelsConfig(null);
  if (prevHome === undefined) delete process.env.MYGORT_HOME;
  else process.env.MYGORT_HOME = prevHome;
  await rm(dir, { recursive: true, force: true });
});

describe("local_models.enabled varsayılanı", () => {
  it("alan yoksa Aktif (true)", () => {
    expect(resolveLocalModelsConfig(undefined).enabled).toBe(true);
    expect(resolveLocalModelsConfig({ n_ctx: 8192 }).enabled).toBe(true);
    expect(resolveLocalModelsConfig({ enabled: false }).enabled).toBe(false);
  });

  it("dosyada alan yoksa loadConfig yerel modelleri Aktif sayar", async () => {
    await writeConfig();
    const c = await loadConfig();
    expect(c.local_models.enabled).toBe(true);
  });
});

describe("kayıt", () => {
  it("Pasif ve yeniden Aktif yazılır; ollama_url ve phase_models silinmez", async () => {
    await writeConfig();
    const off = await persistLocalModelsConfig({ enabled: false });
    expect(off.enabled).toBe(false);
    let raw = await readRaw();
    expect((raw.local_models as { enabled: boolean }).enabled).toBe(false);
    expect(raw.ollama_url).toBe("http://192.168.1.172:11434");
    expect((raw.selected_models as { phase_models: Record<string, string> }).phase_models).toEqual(file().selected_models.phase_models);

    // başka yerel ayar değişince Pasif korunur
    const still = await persistLocalModelsConfig({ unload_on_phase_change: false });
    expect(still.enabled).toBe(false);

    const on = await persistLocalModelsConfig({ enabled: true });
    expect(on.enabled).toBe(true);
    raw = await readRaw();
    expect((raw.selected_models as { phase_models: Record<string, string> }).phase_models["2"]).toBe(OLLAMA);
    expect(raw.ollama_url).toBe("http://192.168.1.172:11434");
  });
});

describe("isteği ilk karşılayan model", () => {
  it("Ayarlar'daki orkestratör alanıdır, güçlü sınıf değil; boşsa başka modele geçmez, görünür hata verir", () => {
    const tiers = { strong: "llama:gemma4-26b", balanced: SPLASH };
    expect(receiverModelId({ translator: SPLASH, main: SPLASH, orchestrator: SPLASH, model_tiers: tiers })).toBe(SPLASH);
    for (const orchestrator of [undefined, " "]) {
      const sel = { translator: SPLASH, main: SPLASH, orchestrator, model_tiers: tiers };
      expect(receiverModelId(sel)).toBeNull();
      expect(() => requireReceiverModelId(sel)).toThrow(/Orkestratör ajanı için model seçilmemiş/);
    }
    // teşhis yardımcıları güçlü sınıfta kalır
    expect(orchestratorModelId({ translator: SPLASH, main: SPLASH, orchestrator: SPLASH, model_tiers: tiers })).toBe("llama:gemma4-26b");
  });
});

describe("çalışma anı", () => {
  it("Aktifken yerel faz, katman ve rol modelleri aynen kullanılır", async () => {
    await writeConfig(true);
    const c = await loadConfig();
    expect(resolvePhaseModel(c, 2, orchestratorModelId(c.selected_models))).toBe(OLLAMA);
    expect(resolvePhaseModel(c, 8, orchestratorModelId(c.selected_models))).toBe(SPLASH);
    expect(orchestratorModelId(c.selected_models)).toBe(SPLASH);
    expect(selectModelForTask("classification", c.selected_models.model_tiers).modelId).toBe(OLLAMA);
    expect(cloudIfLocalPassive(SPLASH)).toBe(SPLASH);
    expect(resolveSelectedModels(file(true)).translator).toBe(SPLASH);
  });

  it("Pasifken yerel faz seçimi yok sayılır; yerel katman / rol bulut varsayılanına düşer", async () => {
    await writeConfig(false);
    const c = await loadConfig();
    expect(c.local_models.enabled).toBe(false);
    // faz ayarı boşmuş gibi: güçlü katman da yerel → güçlü sınıfın bulut varsayılanı
    expect(resolvePhaseModel(c, 2, orchestratorModelId(c.selected_models))).toBe(STRONG);
    expect(resolvePhaseModel(c, 8, orchestratorModelId(c.selected_models))).toBe(STRONG);
    // bulut faz seçimi etkilenmez
    expect(resolvePhaseModel(c, 9, orchestratorModelId(c.selected_models))).toBe("claude-sonnet-5");
    expect(orchestratorModelId(c.selected_models)).toBe(STRONG);
    expect(selectModelForTask("classification", c.selected_models.model_tiers).modelId).toBe(BALANCED);
    // çevirmen ve doğrudan çağrı sınırları
    expect(cloudIfLocalPassive(c.selected_models.translator, "balanced")).toBe(BALANCED);
    expect(cloudIfLocalPassive("claude-sonnet-5")).toBe("claude-sonnet-5");
    expect(resolveKnownModel(SPLASH, SPLASH, "test").model).toBe(STRONG);
    // kayıtlı seçimler runtime seçim nesnesinde de durur (dosya değişmez)
    expect(c.selected_models.phase_models?.["2"]).toBe(OLLAMA);
    expect(c.selected_models.main).toBe(SPLASH);
  });

  it("Pasif faz seçimi boşsa ve katman bulutsa katmanın bulut modeli kalır", async () => {
    await writeConfig(false);
    const c = await loadConfig();
    expect(resolvePhaseModel(c, 3, "claude-sonnet-5")).toBe("claude-sonnet-5");
  });
});
