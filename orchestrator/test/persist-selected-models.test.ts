// persistSelectedModels — alan bazlı merge + AÇIK temizleme.
//
// NEDEN (YZLLM 2026-08-04): merge boş/eksik değeri "mevcut değeri koru" sayıyor. Bu koruma 2026-06-07'de
// bilinçli eklendi (eksik arayüz yükü mevcut per-rol modeli sessizce silmesin). Ama yan etkisi şuydu:
// opsiyonel bir alan bir kez set edildikten sonra arayüzden GERİ ALINAMIYORDU. "Plan modeli boş
// bırakılırsa bugünkü davranış sürer" sözü, boş bırakabilmeyi gerektiriyor.
//
// Testler GERÇEK diske değil, MYGORT_HOME ile geçici dizine yazar — kullanıcının ~/.mygort dosyasına dokunmaz.

import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { persistSelectedModels, readSelectedModels, type SelectedModels } from "../src/config.js";

let dir = "";
let prevHome: string | undefined;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "mygort-cfg-"));
  prevHome = process.env.MYGORT_HOME;
  process.env.MYGORT_HOME = dir;
});

afterEach(async () => {
  if (prevHome === undefined) delete process.env.MYGORT_HOME;
  else process.env.MYGORT_HOME = prevHome;
  await rm(dir, { recursive: true, force: true });
});

const base: SelectedModels = { translator: "claude-haiku-4-5", main: "claude-opus-5" };

describe("persistSelectedModels", () => {
  it("geçici dizine yazar (kullanıcının gerçek config'i etkilenmez)", async () => {
    await persistSelectedModels(base);
    await expect(fs.access(join(dir, "config.json"))).resolves.toBeUndefined();
  });

  it("plan_model yazılır ve okunur", async () => {
    await persistSelectedModels({ ...base, plan_model: "claude-fable-5" });
    expect((await readSelectedModels())?.plan_model).toBe("claude-fable-5");
  });

  it("KORUMA: sonraki kayıt alanı taşımıyorsa plan_model SİLİNMEZ", async () => {
    await persistSelectedModels({ ...base, plan_model: "claude-fable-5" });
    await persistSelectedModels(base); // eksik yük — 2026-06-07 koruması
    expect((await readSelectedModels())?.plan_model).toBe("claude-fable-5");
  });

  it("AÇIK TEMİZLEME: clear listesi verilirse alan gerçekten silinir", async () => {
    await persistSelectedModels({ ...base, plan_model: "claude-fable-5" });
    await persistSelectedModels(base, { clear: ["plan_model"] });
    expect((await readSelectedModels())?.plan_model).toBeUndefined();
  });

  it.each(["security_second_model", "test_review_model", "review_second_model", "security_arbiter_model"] as const)("%s yazılır, eksik yükte korunur, açıkça temizlenir", async (key) => {
    await persistSelectedModels({ ...base, [key]: "llama:m" });
    await persistSelectedModels(base);
    expect((await readSelectedModels())?.[key]).toBe("llama:m");
    await persistSelectedModels(base, { clear: [key] });
    expect((await readSelectedModels())?.[key]).toBeUndefined();
  });

  it("phase_backups yazılır, eksik yükte korunur, gelen harita bütünüyle geçer", async () => {
    await persistSelectedModels({ ...base, phase_backups: { "5": "llama:a", "8": "llama:b" } });
    await persistSelectedModels(base);
    expect((await readSelectedModels())?.phase_backups).toEqual({ "5": "llama:a", "8": "llama:b" });
    await persistSelectedModels({ ...base, phase_backups: { "5": "llama:c", "8": undefined } });
    expect((await readSelectedModels())?.phase_backups).toEqual({ "5": "llama:c" });
  });

  it("temizleme YALNIZ istenen alanı siler — diğerleri korunur", async () => {
    await persistSelectedModels({
      ...base,
      plan_model: "claude-fable-5",
      orchestrator: "claude-opus-5",
      model_tiers: { strong: "claude-opus-5" },
    });
    await persistSelectedModels(base, { clear: ["plan_model"] });
    const sel = await readSelectedModels();
    expect(sel?.plan_model).toBeUndefined();
    expect(sel?.orchestrator).toBe("claude-opus-5");
    expect(sel?.model_tiers?.strong).toBe("claude-opus-5");
    expect(sel?.main).toBe("claude-opus-5");
  });
});
