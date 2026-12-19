// Prompt 94: şema kaynağı tek kaynakta (`collectSchemaFiles`); Faz 13'ün db-schema-check.mjs betiği ve Faz 7 kapsam kararı
// aynı yerlere bakar. Betik kendi listesini tutmaz.

import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { collectSchemaFiles, SCHEMA_DIRS } from "../src/db-schema-rules.js";

describe("collectSchemaFiles — şema kaynağı (tek kaynak)", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "mygort-schema-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });
  it("şema yokken boş", async () => {
    await writeFile(join(root, "app.py"), "print(1)\n");
    expect(await collectSchemaFiles(root)).toEqual([]);
  });
  it(".mygort/migrations/x.sql bulunur", async () => {
    await mkdir(join(root, ".mygort", "migrations"), { recursive: true });
    await writeFile(join(root, ".mygort", "migrations", "x.sql"), "CREATE TABLE t (id INTEGER PRIMARY KEY);\n");
    const files = await collectSchemaFiles(root);
    expect(files.map((f) => f.path)).toEqual([join(".mygort", "migrations", "x.sql")]);
  });
  // Prompt 105 (koşu 79): kök "." iken yol iki karakter fazla kesiliyordu (`ycl/migrations/…`).
  it("kök '.' iken de yol .mygort/migrations/… (mutlak kökle aynı)", async () => {
    await mkdir(join(root, ".mygort", "migrations"), { recursive: true });
    await writeFile(join(root, ".mygort", "migrations", "002-registrations.sql"), "CREATE TABLE t (id INTEGER PRIMARY KEY);\n");
    const prev = process.cwd();
    process.chdir(root);
    try {
      expect((await collectSchemaFiles(".")).map((f) => f.path)).toEqual([".mygort/migrations/002-registrations.sql"]);
    } finally {
      process.chdir(prev);
    }
    expect((await collectSchemaFiles(root)).map((f) => f.path)).toEqual([".mygort/migrations/002-registrations.sql"]);
  });
  it(".venv içindeki .sql sayılmaz", async () => {
    await mkdir(join(root, ".venv", "lib"), { recursive: true });
    await writeFile(join(root, ".venv", "lib", "x.sql"), "CREATE TABLE t (id INT);\n");
    expect(await collectSchemaFiles(root)).toEqual([]);
  });
  it("db-schema-check.mjs listeyi kendisi tutmaz, ortak toplayıcıyı kullanır", () => {
    const mjs = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "db-schema-check.mjs"), "utf-8");
    expect(mjs).toContain("collectSchemaFiles");
    expect(mjs).not.toContain("const SCHEMA_DIRS");
    expect(SCHEMA_DIRS).toContain(".mygort/migrations");
  });
});
