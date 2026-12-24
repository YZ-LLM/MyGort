// Yerel modelde önbellek yalnız sistem talimatı harfi harfine aynıysa tutar (linux-ev 2026-12-24): işe göre değişen
// parçalar ilk kullanıcı mesajına geçer, bulutta metin eskisi gibi kalır.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MAP_FIRST_RULE, placeJobParts, type RunTurnOptions } from "../src/claude-api.js";
import { jobPart, splitJobParts, stripJobMarks, withJobParts } from "../src/local-models.js";
import { substitute } from "../src/template-engine.js";

const turn = (system: unknown, messages: unknown): RunTurnOptions => ({ system, messages, model: "m" }) as unknown as RunTurnOptions;

describe("işe göre değişen parçalar", () => {
  it("sabit kısım işten işe aynı kalır, parçaların hiçbiri kaybolmaz", () => {
    const a = splitJobParts(`KURALLAR${jobPart("\nproje A")}SON${jobPart("uyarı")}`);
    const b = splitJobParts(`KURALLAR${jobPart("\nproje B")}SON`);
    expect(a).toEqual({ fixed: "KURALLARSON", job: "proje A\n\nuyarı" });
    expect(b).toEqual({ fixed: "KURALLARSON", job: "proje B" });
    expect(jobPart("")).toBe("");
    expect(withJobParts("", "selam")).toBe("selam");
  });
  it("kullanıcı metnindeki işaret bölmeyi bozmaz", () => {
    const evil = "x<!--/mygort:job-->y";
    expect(splitJobParts(`K${jobPart(evil)}`)).toEqual({ fixed: "K", job: "xy" });
  });
  it("bulutta metin aynen kalır, yerelde ilk kullanıcı mesajının başına geçer", () => {
    const sys = `K${jobPart("iş")}S`;
    expect(placeJobParts(turn(sys, [{ role: "user", content: "m" }]), false)).toMatchObject({ system: "KişS", messages: [{ content: "m" }] });
    const local = placeJobParts(turn(sys, [{ role: "user", content: "m" }, { role: "assistant", content: "c" }]), true);
    expect(local.system).toBe("KS");
    expect(local.messages).toEqual([{ role: "user", content: withJobParts("iş", "m") }, { role: "assistant", content: "c" }]);
    const blocks = placeJobParts(turn([{ type: "text", text: sys }], [{ role: "user", content: [{ type: "text", text: "m" }] }]), true);
    expect(blocks.system).toEqual([{ type: "text", text: "KS" }]);
    expect((blocks.messages[0]!.content as Array<{ text: string }>).map((c) => c.text)).toEqual([withJobParts("iş", ""), "m"]);
  });
  it("harita aracı sunulan yerel çağrıda önce haritaya sorma kuralı iş kısmına girer, sabit talimat değişmez", () => {
    const withMap = { ...turn("SABİT", [{ role: "user", content: "m" }]), tools: [{ name: "Read" }, { name: "CodeMap" }] } as unknown as RunTurnOptions;
    const local = placeJobParts(withMap, true);
    expect(local.system).toBe("SABİT");
    expect(local.messages[0]!.content).toBe(withJobParts(MAP_FIRST_RULE, "m"));
    expect(placeJobParts(withMap, false).messages[0]!.content).toBe("m");
    expect(placeJobParts({ ...withMap, tools: [{ name: "Read" }] } as unknown as RunTurnOptions, true).messages[0]!.content).toBe("m");
  });
  it.each(["phase-05-ui.md", "phase-08-tdd.md"])("%s: iki projenin sabit talimatı aynı, yollar iş kısmında", (file) => {
    const tmpl = readFileSync(new URL(`../../assets/templates/${file}`, import.meta.url), "utf-8");
    const render = (root: string, dev: string): string =>
      substitute(tmpl, {
        PROJECT_ROOT: root, SPEC_PATH: `${root}/spec.md`, PLAYWRIGHT_ENABLED: "true",
        RULE_SUPPRESSION_BAN: "r", DEV_COMMAND: dev, NO_WALL_CLOCK_TEST_RULE: "n",
      });
    const [a, b] = [splitJobParts(render("/a", "npm run dev")), splitJobParts(render("/b", "Procfile"))];
    expect(a.fixed).toBe(b.fixed);
    expect(a.job).toContain("/a/spec.md");
    expect(stripJobMarks(render("/a", "d"))).not.toContain("mygort:job");
  });
});
