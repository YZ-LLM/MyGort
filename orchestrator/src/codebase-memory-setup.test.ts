// Proje haritası: sağlama denetimi, cevabın biçimi, Faz 9 bağımlıları, aracın kimlere sunulduğu. Program ve indirme koşulmaz.

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  archiveMatches,
  CODEBASE_MEMORY_PINNED_VERSION,
  directDependents,
  isSureLink,
  mapDependents,
  prepareProjectMap,
  renderMapAnswer,
} from "./codebase-memory-setup.js";
import { applyMcpServerArgs } from "./codegen/cli-backend.js";
import { MAX_DEPENDENTS, mergeMapDependents, renderRegressionInputs } from "./phase-9-tech-debt.js";
import { selectTools } from "./sdk-read-loop.js";
import { executeTool, toolGranted } from "./tool-handlers.js";

describe("proje haritası — kurulum", () => {
  it("sağlaması tutmayan arşiv kabul edilmez", () => {
    const data = new TextEncoder().encode("arşiv");
    const sha = createHash("sha256").update(data).digest("hex");
    expect(archiveMatches(data, sha)).toBe(true);
    expect(archiveMatches(new TextEncoder().encode("arşiv!"), sha)).toBe(false);
  });
  it("sürüm sabit", () => {
    expect(CODEBASE_MEMORY_PINNED_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });
  it("birim testinde indirme ve program koşusu yok", async () => {
    expect(await prepareProjectMap("/yok")).toEqual({ nodes: 0 });
    expect(await mapDependents("/yok", ["a.ts"])).toEqual([]);
  });
});

describe("proje haritası — cevap", () => {
  const hit = (name: string, file: string) => ({ name, qualified_name: `p.${name}`, label: "Function", file_path: file, start_line: 3, end_line: 9 });
  it("yer, kullananlar ve kullandıkları; gizli dosyalar ve dilin yerleşik adları yazılmaz", () => {
    const t = renderMapAnswer(
      [hit("ekle", "src/b.py")],
      [["p.ekle", "iki", "src/c.py"], ["p.ekle", "iki", "src/c.py"], ["p.ekle", "gizli", ".mygort/k.ts"], ["p.baska", "x", "src/x.py"]],
      [["p.ekle", "len", "<python-builtins>"], ["p.ekle", "kaydet", "src/d.py"]],
      4,
    );
    expect(t).toBe("src/b.py:3-9 Function ekle\n  used by: iki (src/c.py)\n  uses: kaydet (src/d.py)\n(3 more; use more specific words)");
  });
  it("sonuç yoksa Grep'e yönlendirir", () => {
    expect(renderMapAnswer([], [], [], 0)).toContain("Grep");
  });
});

describe("proje haritası — Faz 9", () => {
  it("yalnız ad benzerliğinden kurulan bağ sayılmaz", () => {
    expect(isSureLink("", "")).toBe(true);
    expect(isSureLink("lsp_ts_import", "0.95")).toBe(true);
    expect(isSureLink("import_map_suffix", "0.85")).toBe(true);
    expect(isSureLink("unique_name", "0.75")).toBe(true);
    expect(isSureLink("unique_name", "0.38")).toBe(false);
    expect(isSureLink("qualified_suffix", "0.90")).toBe(false);
  });
  it("yalnız değişene doğrudan bağlı olanlar; değişenin kendisi ve gizli dosyalar değil", () => {
    const edges = [["src/App.jsx", "src/a.js"], ["src/a.js", "src/a.js"], [".mygort/x.ts", "src/a.js"], ["src/z.js", "src/b.js"], ["src/A2.jsx", "src/a.js"]];
    expect(directDependents(edges, ["src/a.js"])).toEqual(["src/A2.jsx", "src/App.jsx"]);
  });
  it("grafiğin listesine ekler; grafik yoksa haritanınkini verir, ikisi de yoksa hesaplanamadı kalır", () => {
    expect(mergeMapDependents(["src/x.ts"], ["src/x.ts", "src/y.py", "src/d.ts"], ["src/d.ts"])).toEqual({ list: ["src/x.ts", "src/y.py"], truncated: false });
    expect(mergeMapDependents(null, ["src/y.py"], [])).toEqual({ list: ["src/y.py"], truncated: false });
    expect(mergeMapDependents(null, [], [])).toEqual({ list: null, truncated: false });
    expect(mergeMapDependents([], Array.from({ length: MAX_DEPENDENTS + 1 }, (_, i) => `src/${i}.ts`), []).truncated).toBe(true);
  });
  it("harita sorulamadıysa bulucu bunu görür", () => {
    const r = renderRegressionInputs({ dependents: [], dependentsTruncated: false, deletedProd: [], oldTests: [], changedTests: [], mapError: "zaman aşımı" });
    expect(r).toContain("project map could not be asked (zaman aşımı)");
  });
});

describe("CodeMap aracı", () => {
  it("arama yapabilen her çağrıya sunulur, araçsız çağrıya sunulmaz", () => {
    expect(toolGranted("CodeMap", ["Read", "Grep"])).toBe(true);
    expect(toolGranted("CodeMap", ["Read"])).toBe(false);
    expect(toolGranted("Write", ["Read", "Grep"])).toBe(false);
    expect(selectTools(["Read", "Grep"]).tools.map((t) => t.name)).toEqual(["Read", "Grep", "CodeMap"]);
    expect(selectTools([]).tools).toEqual([]);
  });
  it("boş soru hata döner", async () => {
    expect((await executeTool("CodeMap", { query: " " }, { project_root: "/yok" })).is_error).toBe(true);
  });
});

describe("applyMcpServerArgs — hint MERGE + TEK --mcp-config (mahkeme CRITICAL 2026-07-13)", () => {
  it("servers boş → faz systemPrompt DEĞİŞMEZ, mcpArgs boş (grep/hafıza fallback)", () => {
    const r = applyMcpServerArgs("PHASE_RULES", []);
    expect(r.systemPrompt).toBe("PHASE_RULES");
    expect(r.mcpArgs).toEqual([]);
  });

  // Prompt 222: `--strict-mcp-config` artık yardımcıdan değil, her durumda tool-policy.toolLaunchArgs'tan gelir (sunucu
  // kapalıyken de). Yardımcı yalnız `--mcp-config` yollarını verir; kod yazan ajanın argv'sinde bayrak yine TEK kez geçer
  // (test/tool-launch-args.test.ts).
  it("tek server: hint faz-prompt'una KATILIR (faz talimatı KORUNUR) + mcpArgs tek --mcp-config", () => {
    const r = applyMcpServerArgs("PHASE_RULES", [{ configPath: "/p/cbm.json", hint: "HINT_CBM" }]);
    expect(r.systemPrompt).toContain("PHASE_RULES");
    expect(r.systemPrompt).toContain("HINT_CBM");
    expect(r.mcpArgs).toEqual(["--mcp-config", "/p/cbm.json"]);
    expect(r.mcpArgs).not.toContain("--strict-mcp-config");
  });

  it("İKİ server (codebase-memory+cognee): HER İKİ config TEK --mcp-config altında (variadic, çift-bayrak YOK) + iki hint", () => {
    const r = applyMcpServerArgs("PHASE_RULES", [
      { configPath: "/p/cbm.json", hint: "HINT_CBM" },
      { configPath: "/p/cognee.json", hint: "HINT_COGNEE" },
    ]);
    expect(r.systemPrompt).toContain("HINT_CBM");
    expect(r.systemPrompt).toContain("HINT_COGNEE");
    expect(r.mcpArgs).toEqual(["--mcp-config", "/p/cbm.json", "/p/cognee.json"]);
    expect(r.mcpArgs.filter((a) => a === "--mcp-config")).toHaveLength(1); // TEK bayrak (son-kazanır tuzağı yok)
  });

  it("KRİTİK REGRESYON: mcpArgs ASLA --append-system-prompt İÇERMEZ (Claude Code son-kazanır → faz talimatını ezerdi)", () => {
    const r = applyMcpServerArgs("PHASE_RULES", [{ configPath: "/p/a.json", hint: "H" }]);
    expect(r.mcpArgs).not.toContain("--append-system-prompt");
  });
});
