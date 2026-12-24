// ensureLocalGitRepo — git olmayan projede yerel depo başlatma (OE denetimi 2026-07-29).
// Gerçek git binary'siyle tmpdir'de: init + .gitignore güvencesi + baseline commit + idempotenlik.
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile, readFile, mkdir, realpath, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { ensureLocalGitRepo, isGitRepo } from "../src/git.js";

let root: string;
beforeEach(async () => {
  // ÖNEMLİ: macOS'ta /tmp sembolik; git üst dizinlerde depo ararsa yanılmasın diye gerçek path kullan.
  root = await mkdtemp(join(tmpdir(), "mygort-gitinit-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("ensureLocalGitRepo", () => {
  it("git olmayan projede: init + .gitignore kritik girişleri + baseline commit", async () => {
    await writeFile(join(root, "app.js"), "console.log('x');\n");
    await mkdir(join(root, "node_modules", "pkg"), { recursive: true });
    await writeFile(join(root, "node_modules", "pkg", "i.js"), "junk\n");
    await writeFile(join(root, ".env"), "SECRET=1\n");

    const r = await ensureLocalGitRepo(root);
    expect(r.status).toBe("initialized");
    expect(await isGitRepo(root)).toBe(true);

    // .gitignore kritik girişleri içeriyor
    const gi = await readFile(join(root, ".gitignore"), "utf-8");
    for (const e of ["node_modules/", ".mygort/", ".env"]) expect(gi).toContain(e);

    // baseline commit var + node_modules/.env İZLENMİYOR (sızmadı)
    const files = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf-8" });
    expect(files).toContain("app.js");
    expect(files).not.toContain("node_modules");
    expect(files).not.toMatch(/^\.env$/m);
    const subject = execFileSync("git", ["log", "-1", "--format=%s"], { cwd: root, encoding: "utf-8" });
    expect(subject).toContain("MyGort baseline");
  });

  it("zaten git'liyse no-op ('already') — mevcut depoya dokunmaz", async () => {
    execFileSync("git", ["init"], { cwd: root });
    await writeFile(join(root, "a.txt"), "x\n");
    const r = await ensureLocalGitRepo(root);
    expect(r.status).toBe("already");
    // dokunulmadı: hâlâ commit'siz + a.txt untracked
    const status = execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf-8" });
    expect(status).toContain("a.txt");
  });

  it("idempotent: ikinci çağrı 'already' döner", async () => {
    await writeFile(join(root, "a.txt"), "x\n");
    expect((await ensureLocalGitRepo(root)).status).toBe("initialized");
    expect((await ensureLocalGitRepo(root)).status).toBe("already");
  });

  it("üstteki depo ev klasörüyse projeye kendi deposu açılır, evdeki depoya dokunulmaz", async () => {
    execFileSync("git", ["init"], { cwd: root });
    const project = join(root, "projeler", "todo");
    await mkdir(project, { recursive: true });
    await writeFile(join(project, "a.txt"), "x\n");
    expect((await ensureLocalGitRepo(project, root)).status).toBe("initialized");
    const top = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: project, encoding: "utf-8" }).trim();
    expect(await realpath(top)).toBe(await realpath(project));
    expect(execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf-8" })).toBe("");
    expect((await ensureLocalGitRepo(project, root)).status).toBe("already");
  });

  it("gerçek üst depo (monorepo) projenin deposu sayılır", async () => {
    execFileSync("git", ["init"], { cwd: root });
    const project = join(root, "paket");
    await mkdir(project);
    expect((await ensureLocalGitRepo(project)).status).toBe("already");
    await expect(stat(join(project, ".git"))).rejects.toThrow();
  });

  it("ev klasörünün kendisinde depo açılmaz", async () => {
    const r = await ensureLocalGitRepo(root, root);
    expect(r).toMatchObject({ status: "failed", reason: expect.stringContaining("ev klasörü") });
    await expect(stat(join(root, ".git"))).rejects.toThrow();
  });

  it("yarıda kalan kurulum kendi `.git`ini siler; önceden var olan bozuk `.git`e dokunmaz", async () => {
    await mkdir(join(root, ".gitignore")); // .gitignore klasör: yazılamaz
    expect((await ensureLocalGitRepo(root)).status).toBe("failed");
    await expect(stat(join(root, ".git"))).rejects.toThrow();

    await mkdir(join(root, ".git"));
    await writeFile(join(root, ".git", "benim.txt"), "x");
    expect((await ensureLocalGitRepo(root)).status).toBe("failed");
    expect(await readFile(join(root, ".git", "benim.txt"), "utf-8")).toBe("x");
  });

  it("boş dizinde de depo kurulur (nothing-to-commit kabul)", async () => {
    const r = await ensureLocalGitRepo(root);
    expect(r.status).toBe("initialized");
    expect(await isGitRepo(root)).toBe(true);
  });
});
