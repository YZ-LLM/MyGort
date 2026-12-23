// prototype-cache — baseline allowlist (saf) + snapshot/apply round-trip.
// MYGORT_HOME env temp dir'e set edilir → gerçek ~/.mygort KİRLENMEZ (paths.ts:46
// MYGORT_HOME override hepsinin önünde). Conservative allowlist'in feature kodunu
// DIŞARIDA bıraktığını (yeni projeleri kirletmez) + greenfield/stack guard'larını kanıtlar.

import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile, mkdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { appendAudit } from "../src/audit.js";
import { workChangedFiles } from "../src/fix/scope.js";
import { recordIterationBase } from "../src/git.js";
import { collectRegressionInputs } from "../src/phase-9-tech-debt.js";
import {
  matchesBaseline,
  appliedPrototype,
  isDataFileName,
  isStale,
  isStarterFile,
  selectPrototype,
  starterNote,
  type StoredPrototype,
  snapshotPrototype,
  applyPrototype,
  listPrototypes,
  functionalSimilarity,
  prototypeHash,
  PrototypeUnavailable,
  composeStackFingerprint,
  type PrototypeMeta,
} from "../src/prototype-cache.js";
import type { State } from "../src/types.js";

const fakeState = (project_root: string, stack: string, phase = 17): State =>
  ({ project_root, stack, current_phase: phase } as unknown as State);

describe("prototype-cache · composeStackFingerprint (tam-stack klasör adı)", () => {
  it("spec'ten dil + framework ekler (deterministik, base korunur)", () => {
    expect(composeStackFingerprint("node-npm", "A React + TypeScript admin panel")).toBe(
      "node-npm_typescript_react",
    );
    expect(composeStackFingerprint("node-npm", "Angular dashboard")).toBe("node-npm_angular");
  });

  it("Next.js → react + next; Python+Django ayrışır (collision yok)", () => {
    expect(composeStackFingerprint("node-npm", "Built with Next.js")).toBe("node-npm_react_next");
    expect(composeStackFingerprint("python-pip", "Django REST API")).toBe("python-pip_django");
  });

  it("token yoksa yalnız base (geriye-uyumlu) + base sanitize edilir", () => {
    expect(composeStackFingerprint("node-npm", "generic web app")).toBe("node-npm");
    expect(composeStackFingerprint("go", "")).toBe("go");
  });

  it("aynı spec → aynı parmak izi (snapshot=apply eşleşmesi)", () => {
    const spec = "React TypeScript app";
    expect(composeStackFingerprint("node-npm", spec)).toBe(composeStackFingerprint("node-npm", spec));
  });
});

describe("prototype-cache · matchesBaseline (conservative allowlist)", () => {
  it("baseline dosyaları → true", () => {
    for (const p of [
      "package.json", "tsconfig.json", "vite.config.ts", "eslint.config.js",
      "tailwind.config.ts", ".gitignore", "index.html", "src/main.tsx",
      "src/App.tsx", "src/index.css", "public/logo.svg", "public/img/x.png",
      "pyproject.toml", "Cargo.toml", "jest.config.mjs",
    ]) {
      expect(matchesBaseline(p), `${p} baseline olmalı`).toBe(true);
    }
  });

  it("feature kodu / build çıktısı / vcs → false (prototipe SIZMAZ)", () => {
    for (const p of [
      "src/components/Survey.tsx", "src/api/db.ts", "src/lib/calc.ts",
      "src/pages/Home.tsx", "README.md", "src/foo.test.ts",
      "node_modules/x/index.js", "dist/bundle.js", ".git/config",
      ".mygort/state.json", "target/debug/app", "coverage/lcov.info",
    ]) {
      expect(matchesBaseline(p), `${p} baseline OLMAMALI`).toBe(false);
    }
  });
});

describe("prototype-cache · isStale", () => {
  const meta = (createdAt: number): PrototypeMeta =>
    ({ stack: "node-npm", createdAt, nodeVersion: "v22", fileCount: 5 });
  const DAY = 24 * 60 * 60 * 1000;
  it("taze (1 gün) → false", () => {
    const now = 1_000_000_000_000;
    expect(isStale(meta(now - 1 * DAY), now)).toBe(false);
  });
  it("bayat (31 gün > 30) → true", () => {
    const now = 1_000_000_000_000;
    expect(isStale(meta(now - 31 * DAY), now)).toBe(true);
  });
});

describe("prototype-cache · snapshot + apply round-trip (MYGORT_HOME izole)", () => {
  let mygortHome: string;
  let src: string;
  let target: string;
  const origHome = process.env.MYGORT_HOME;
  const origProtoDir = process.env.MYGORT_PROTOTYPES_DIR;

  beforeEach(async () => {
    mygortHome = await mkdtemp(join(tmpdir(), "mygort-cache-"));
    process.env.MYGORT_HOME = mygortHome;
    // Prototipler artık repo-kökü tabanlı → testte MYGORT_PROTOTYPES_DIR ile temp'e yönlendir
    // (gerçek repo prototypes/'ını KİRLETME).
    process.env.MYGORT_PROTOTYPES_DIR = join(mygortHome, "prototypes");
    src = await mkdtemp(join(tmpdir(), "proto-src-"));
    target = await mkdtemp(join(tmpdir(), "proto-tgt-"));
  });
  afterEach(async () => {
    if (origHome === undefined) delete process.env.MYGORT_HOME;
    else process.env.MYGORT_HOME = origHome;
    if (origProtoDir === undefined) delete process.env.MYGORT_PROTOTYPES_DIR;
    else process.env.MYGORT_PROTOTYPES_DIR = origProtoDir;
    await Promise.all([
      rm(mygortHome, { recursive: true, force: true }),
      rm(src, { recursive: true, force: true }),
      rm(target, { recursive: true, force: true }),
    ]).catch(() => {});
  });

  async function seedSourceProject(): Promise<void> {
    // baseline
    await writeFile(join(src, "package.json"), JSON.stringify({ name: "s", dependencies: { vite: "^5" } }));
    await writeFile(join(src, "vite.config.ts"), "export default {}");
    await mkdir(join(src, "src"), { recursive: true });
    await writeFile(join(src, "src", "main.tsx"), "// entry");
    await mkdir(join(src, "public"), { recursive: true });
    await writeFile(join(src, "public", "logo.svg"), "<svg/>");
    // feature (prototipe SIZMAMALI)
    await mkdir(join(src, "src", "components"), { recursive: true });
    await writeFile(join(src, "src", "components", "Survey.tsx"), "// feature");
    await writeFile(join(src, "README.md"), "# proje");
  }

  it("YEŞİL koşu → TAM proje kaydedilir (feature DAHİL); apply greenfield'e komple kopyalar", async () => {
    await seedSourceProject();
    // YEŞİL audit: tamamlandı + gate-fail yok → verdict PASS → TÜM dosyalar (YZLLM 2026-06-22).
    await appendAudit(src, { ts: Date.now(), phase: 17, event: "phase-17-complete", caller: "mygort-orchestrator" });

    await snapshotPrototype(fakeState(src, "node-npm"));

    const cacheDir = join(mygortHome, "prototypes", "node-npm");
    expect(existsSync(join(cacheDir, "package.json"))).toBe(true);
    expect(existsSync(join(cacheDir, "vite.config.ts"))).toBe(true);
    expect(existsSync(join(cacheDir, "src", "main.tsx"))).toBe(true);
    expect(existsSync(join(cacheDir, "public", "logo.svg"))).toBe(true);
    // YEŞİL → feature DE DAHİL (tam çalışan proje prototip olur):
    expect(existsSync(join(cacheDir, "src", "components", "Survey.tsx"))).toBe(true);
    expect(existsSync(join(cacheDir, "README.md"))).toBe(true);
    // meta yazıldı:
    expect(existsSync(join(mygortHome, "prototypes", "node-npm.meta.json"))).toBe(true);
    const meta = JSON.parse(await readFile(join(mygortHome, "prototypes", "node-npm.meta.json"), "utf-8"));
    expect(meta.stack).toBe("node-npm");

    // apply: boş (greenfield) target'a komple kopyalar (full prototip → feature dahil).
    const applied = await applyPrototype(fakeState(target, "node-npm", 5));
    expect(applied).toBe(true);
    expect(existsSync(join(target, "package.json"))).toBe(true);
    expect(existsSync(join(target, "src", "main.tsx"))).toBe(true);
    expect(existsSync(join(target, "src", "components", "Survey.tsx"))).toBe(true);
  });

  it("gate-fail VAR ama TAMAMLANDI → snapshot YİNE kaydedilir (YZLLM: baseline kalite-fail'inden etkilenmez)", async () => {
    await seedSourceProject();
    await appendAudit(src, { ts: Date.now(), phase: 17, event: "phase-17-complete", caller: "mygort-orchestrator" });
    await appendAudit(src, { ts: Date.now(), phase: 13, event: "security-fail", caller: "mygort-orchestrator", detail: "csp" });
    await snapshotPrototype(fakeState(src, "node-npm"));
    expect(existsSync(join(mygortHome, "prototypes", "node-npm"))).toBe(true);
  });

  it("TAMAMLANMADI (yarım koşu, completion yok) → snapshot kaydetmez", async () => {
    await seedSourceProject();
    // phase-17-complete YOK → verdict.completed=false → yarım koşu prototip olmaz.
    await appendAudit(src, { ts: Date.now(), phase: 8, event: "phase-8-complete", caller: "mygort-orchestrator" });
    await snapshotPrototype(fakeState(src, "node-npm"));
    expect(existsSync(join(mygortHome, "prototypes", "node-npm"))).toBe(false);
  });

  it("force=true → verdict baypas, her durumda kaydeder", async () => {
    await seedSourceProject();
    await snapshotPrototype(fakeState(src, "node-npm"), { force: true });
    expect(existsSync(join(mygortHome, "prototypes", "node-npm"))).toBe(true);
  });

  it("kaynak var olmayan projede şartname `.mygort/spec.md` olsa da uygulanır; stack bilinmese de çerçeveden seçilir", async () => {
    // 2026-12-23: şartname dosyası varken proje "var olan" sayılıyor, stack bilinmeyince sessizce vazgeçiliyordu → hiç uygulanmadı.
    await seedSourceProject();
    await mkdir(join(src, "tests"), { recursive: true });
    await writeFile(join(src, "tests", "old.test.ts"), "// eski istek");
    await mkdir(join(src, "devs", "x"), { recursive: true });
    await writeFile(join(src, "devs", "x", "iter-spec.md"), "eski şartname");
    await writeFile(join(src, "app.sqlite3"), "veri");
    await writeFile(join(src, ".env"), "GIZLI=1");
    await mkdir(join(src, "error_folder"), { recursive: true });
    await writeFile(join(src, "error_folder", "init-errors-db.js"), "export {}");
    await writeFile(join(src, "error_folder", "mygort_errors.db-wal"), "veri");
    await mkdir(join(src, ".mygort"), { recursive: true });
    await writeFile(join(src, ".mygort", "spec.md"), "React + Express");
    await snapshotPrototype(fakeState(src, "node-npm"), { force: true });
    const cache = join(mygortHome, "prototypes", "node-npm_react_express");
    expect(existsSync(join(cache, "app.sqlite3"))).toBe(false);
    expect(existsSync(join(cache, ".env"))).toBe(false);
    expect(existsSync(join(cache, "error_folder", "init-errors-db.js"))).toBe(true);
    expect(existsSync(join(cache, "error_folder", "mygort_errors.db-wal"))).toBe(false);

    await mkdir(join(target, ".mygort"), { recursive: true });
    await writeFile(join(target, ".mygort", "spec.md"), "Todo app with React and Express");
    expect(await starterNote(fakeState(target, "unknown", 4))).toBe("");
    expect(await applyPrototype(fakeState(target, "unknown", 4))).toBe(true);
    expect(existsSync(join(target, "src", "components", "Survey.tsx"))).toBe(true);
    expect(existsSync(join(target, "error_folder", "init-errors-db.js"))).toBe(true);
    expect(existsSync(join(target, "tests"))).toBe(false);
    expect(existsSync(join(target, "devs"))).toBe(false);
    expect(await appliedPrototype(fakeState(target, "unknown", 4))).toEqual({ stack: "node-npm_react_express", clean: false });
    expect(await starterNote(fakeState(target, "unknown", 4))).toContain("STARTER PROJECT");
  });

  it("istek tabanı kopyadan sonra kaydedilince inceleme yalnız değişen dosyayı görür; silinen şablon dosyası gerileme sayılmaz", async () => {
    await seedSourceProject();
    await snapshotPrototype(fakeState(src, "node-npm"), { force: true });
    const git = (...a: string[]) => execFileSync("git", a, { cwd: target, stdio: "pipe" });
    git("init", "-q");
    const ts = Date.now();
    const st = { ...fakeState(target, "node-npm", 4), iteration_started_at: ts } as State;
    expect(await applyPrototype(st)).toBe(true);
    const base = await recordIterationBase(target, ts);
    if (!base.ok) throw new Error(base.reason);
    const cur = { ...st, iteration_base_ref: base.ref, iteration_base_ts: ts } as State;
    expect((await workChangedFiles(cur)).files).toEqual([]);
    await writeFile(join(target, "src", "main.tsx"), "// yeni istek");
    await rm(join(target, "src", "components", "Survey.tsx"));
    expect((await workChangedFiles(cur)).files.sort()).toContain("src/main.tsx");
    expect((await workChangedFiles(cur)).files).not.toContain("vite.config.ts");
    const reg = await collectRegressionInputs(cur);
    expect(reg.deletedProd).toEqual([]);
  });

  it("istenen dilde proje yoksa sıfırdan başlandığı kayda yazılır", async () => {
    await seedSourceProject();
    await appendAudit(src, { ts: Date.now(), phase: 17, event: "phase-17-complete", caller: "mygort-orchestrator" });
    await snapshotPrototype(fakeState(src, "node-npm"));
    await mkdir(join(target, ".mygort"), { recursive: true });
    await writeFile(join(target, ".mygort", "spec.md"), "Django site");
    expect(await applyPrototype(fakeState(target, "unknown", 4))).toBe(false);
    expect(await readFile(join(target, ".mygort", "audit.log"), "utf-8")).toContain("prototype-cache-none");
  });

  it("hazır proje deposu boşsa sıfırdan başlamaz: görünür hata", async () => {
    await expect(applyPrototype(fakeState(target, "unknown", 5))).rejects.toBeInstanceOf(PrototypeUnavailable);
  });

  it("neden seçildiği ve güvenlik incelemesinin geçerliliği kayda yazılır; dosya değişince inceleme düşer", async () => {
    await seedSourceProject();
    await appendAudit(src, { ts: Date.now(), phase: 17, event: "phase-17-complete", caller: "mygort-orchestrator" });
    await snapshotPrototype(fakeState(src, "node-npm"));
    const [stored] = await listPrototypes();
    const metaFile = `${stored!.dir}.meta.json`;
    const hash = await prototypeHash(stored!.dir);
    await writeFile(metaFile, JSON.stringify({ ...stored!.meta, security: { reviewedAt: 1, hash } }));
    const log = () => readFile(join(target, ".mygort", "audit.log"), "utf-8");
    expect(await applyPrototype(fakeState(target, "node-npm", 5))).toBe(true);
    expect(await log()).toMatch(/security=true \| .*işlev benzerliği/);
    await rm(target, { recursive: true, force: true });
    await mkdir(target, { recursive: true });
    await writeFile(join(stored!.dir, "package.json"), "{}");
    expect(await applyPrototype(fakeState(target, "node-npm", 5))).toBe(true);
    expect(await log()).toContain("security=false");
  });

  it("apply: mevcut (greenfield-olmayan) projeye uygulaMAZ → false", async () => {
    // Önce cache oluştur.
    await seedSourceProject();
    await appendAudit(src, { ts: Date.now(), phase: 17, event: "phase-17-complete", caller: "mygort-orchestrator" });
    await snapshotPrototype(fakeState(src, "node-npm"));
    // target'ı "mevcut proje" yap (kaynak dosyalar + manifest).
    await writeFile(join(target, "package.json"), JSON.stringify({ name: "existing" }));
    await mkdir(join(target, "src"), { recursive: true });
    await writeFile(join(target, "src", "existing.ts"), "export const x = 1;");
    const applied = await applyPrototype(fakeState(target, "node-npm", 5));
    expect(applied).toBe(false);
  });
});

describe("prototype-cache · selectPrototype", () => {
  it("işlev benzerliği: şartnamedeki sözcüklerin kaynakta geçen payı", () => {
    expect(functionalSimilarity("Tasks can be completed", "function completed(task) {}")).toBe(100);
    expect(functionalSimilarity("vehicle rental", "const chores = []")).toBe(0);
  });
  it("aynı yığında işlevce benzer olan, eşitlikte küçük olan", () => {
    const from = [p("node-npm_react_express", { fileCount: 9 }), p("node-npm_typescript_react_express", { fileCount: 5 })];
    const w = { fingerprint: "unknown_react_express" };
    expect(selectPrototype(w, from)?.meta.fileCount).toBe(5);
    expect(selectPrototype({ ...w, similarity: (x) => (x.meta.fileCount === 9 ? 40 : 10) }, from)?.meta.fileCount).toBe(9);
  });
  const p = (stack: string, meta: Partial<PrototypeMeta> = {}): StoredPrototype => ({
    dir: `/p/${stack}`,
    meta: { stack, createdAt: 1, nodeVersion: "v22", fileCount: 1, full: true, ...meta },
  });
  const all = [p("node-npm_react_next"), p("node-npm_react_express"), p("python-pip_flask")];
  const pick = (w: Parameters<typeof selectPrototype>[0], from = all) => {
    const r = selectPrototype(w, from);
    return r ? `${r.meta.stack}${r.converts ? " (çevrilir)" : ""}` : null;
  };

  it("uyan varsa onu, yoksa aynı dilde en yakınını seçer", () => {
    expect(pick({ fingerprint: "unknown_react_express" })).toBe("node-npm_react_express");
    expect(pick({ fingerprint: "unknown_react" })).toBe("node-npm_react_express"); // Next istenmedi
    expect(pick({ fingerprint: "unknown_react_next" })).toBe("node-npm_react_next");
    expect(pick({ fingerprint: "unknown_vue_express" })).toBe("node-npm_react_express (çevrilir)");
    expect(pick({ fingerprint: "unknown_django" })).toBe("python-pip_flask (çevrilir)");
    expect(pick({ stack: "node-pnpm", fingerprint: "node-pnpm_react_express" })).toBe("node-npm_react_express");
    expect(pick({ language: "python", fingerprint: "unknown" })).toBe("python-pip_flask");
  });
  it("istenen dilde prototip yoksa null (yanlış dilin dosyaları teknolojiyi yanlış tanıtır)", () => {
    expect(pick({ language: "go", fingerprint: "unknown" })).toBeNull();
    expect(pick({ fingerprint: "unknown_rails" })).toBeNull();
  });
  it("proje tipi önce gelir; sonra çalışan tam ve temiz olan", () => {
    const py = [p("python-pip", { projectType: "cli" }), p("python-pip_flask", { projectType: "api" })];
    expect(pick({ projectType: "cli", language: "python", fingerprint: "unknown" }, py)).toBe("python-pip");
    expect(pick({ projectType: "web", language: "python", fingerprint: "unknown_flask" }, py)).toBe("python-pip_flask (çevrilir)");
    const from = [p("node-npm_react", { full: false, createdAt: 9 }), p("node-npm_typescript_react_express", { integrityClean: true })];
    expect(pick({ fingerprint: "unknown_react" }, from)).toBe("node-npm_typescript_react_express");
  });
});

describe("prototype-cache · kopyalanmayan dosyalar", () => {
  it("veri, sır, eski test, şartname ve belge kopyalanmaz", () => {
    for (const n of ["a.db", "tasks.sqlite3", "tasks.sqlite3-wal", "x.sqlite-shm"]) expect(isDataFileName(n), n).toBe(true);
    for (const n of ["db.ts", "sqlite.js", "schema.db.ts"]) expect(isDataFileName(n), n).toBe(false);
    for (const f of ["devs/a/iter-spec.md", "features/x.feature", "tests/a.test.ts", "mygort-e2e/s.e2e.ts", "data/app.db", ".env", "public/docs/help-pages.json"]) {
      expect(isStarterFile(f), f).toBe(false);
    }
    for (const f of ["package.json", "src/App.jsx", "server/db.ts", ".env.example", "public/logo.svg", "src/features/list.ts"]) {
      expect(isStarterFile(f), f).toBe(true);
    }
  });
});

// Harita akışı bulgusu (2026-11-26): yeşil koşuda projenin TAMAMI prototipe kopyalanıyor, `.env` dahil.
// Prototipler repo içinde durur ve başka projelere kopyalanır → sır dosyaları dışarıda kalmalı.
describe("isSecretFileName — prototipe girmeyen dosyalar", () => {
  it("`.env` ailesi dışarıda, örnek dosyalar içeride", async () => {
    const { isSecretFileName } = await import("../src/prototype-cache.js");
    for (const n of [".env", ".env.local", ".env.production", ".ENV", "server.pem", "tls.key", "cert.p12", "secrets.json", "credentials.json", "id_rsa", "id_ed25519.pub"]) {
      expect(isSecretFileName(n), n).toBe(true);
    }
    for (const n of [".env.example", ".env.sample", ".env.template", "env.ts", "package.json", ".npmrc", "keyboard.ts", "monkey.tsx", "index.html"]) {
      expect(isSecretFileName(n), n).toBe(false);
    }
  });
});
