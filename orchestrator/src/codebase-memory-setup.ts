// codebase-memory-setup — proje haritası: codebase-memory-mcp (DeusData, MIT) kurulumu, tazelenmesi ve sorgusu.
//
// Harita projenin yapısını (hangi dosya hangisini içe aktarır, hangi işlev kimi çağırır, ne nerede) verir; modeller yeri dosya dosya
// okuyarak aramaz. Ümit, 2026-12-23: "haritasız kullanma. hep haritalı" → ayarı yok, her zaman açık. Bir faz haritasız başlamaz:
// açılamazsa bir kez yeniden kurulur, yine olmazsa iş görünür durur (`stopIfModelUnavailable` yolu).
//
// Kurulum: paketin kendi kurulum betiği KULLANILMAZ. O betik sağlama listesine ulaşamayınca uyarmadan kuruyordu; burada arşiv sürüm
// sayfasından indirilir ve sağlaması bu dosyadaki sabit değerle karşılaştırılır, tutmazsa hiçbir şey açılmaz.
// Program yalnız kendi önbelleğine yazar (`~/.mygort/codebase-memory`); projeye dosya koymaz (0.9.0 ağ kapalıyken denendi).
// Bayatlama: harita saklanan bir kopya olarak kullanılmaz; her sorudan önce tazelenir (değişmeyen projede ~0,1 sn).

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { promisify } from "node:util";
import { emitChatMessage } from "./ipc.js";
import { log } from "./logger.js";
import { globalConfigDir } from "./paths.js";

const execFileAsync = promisify(execFile);

/** Pinli sürüm. Yükseltmek = yeni sürümü gözden geçirip bunu ve aşağıdaki sağlamaları birlikte değiştirmek. */
export const CODEBASE_MEMORY_PINNED_VERSION = "0.9.0";

/** Sürümün `checksums.txt` değerleri (SHA-256). Linux'ta her dağıtımda çalışan "portable" derleme. */
const ARCHIVES: Readonly<Record<string, { name: string; sha256: string }>> = {
  "darwin-arm64": { name: "codebase-memory-mcp-darwin-arm64.tar.gz", sha256: "faa02f0404230c451a9812230394481948f80183801fa5bf67044b41c2f25ed4" },
  "darwin-x64": { name: "codebase-memory-mcp-darwin-amd64.tar.gz", sha256: "6af3d02a27f589901fa763d3971089337bc8c9838bbed5d0cf543ca9f1a9e543" },
  "linux-x64": { name: "codebase-memory-mcp-linux-amd64-portable.tar.gz", sha256: "8459d5c9d1457f2c82de3de307ffc7641ecbba2dde893427be1e62eca8ef9b25" },
  "linux-arm64": { name: "codebase-memory-mcp-linux-arm64-portable.tar.gz", sha256: "b0a43fdaf534073c16707d72726b73b149d4c1212034b281ee8b7b2dac755107" },
};

const BIN = "codebase-memory-mcp";

function installDir(): string {
  return join(globalConfigDir(), "codebase-memory");
}

function binaryPath(): string {
  return join(installDir(), CODEBASE_MEMORY_PINNED_VERSION, BIN);
}

/** Kurulu program (pinli sürüm). Yoksa null. */
export function resolveCodebaseMemoryBinary(): string | null {
  return existsSync(binaryPath()) ? binaryPath() : null;
}

/** Deterministik MCP config JSON yolu (yalnız Claude komut satırı yolu kullanır). */
function mcpConfigPath(): string {
  return join(installDir(), "mcp-config.json");
}

async function writeMcpConfig(): Promise<void> {
  const cfg = { mcpServers: { "codebase-memory": { command: binaryPath(), args: [] as string[], env: { CBM_CACHE_DIR: cacheDir() } } } };
  await writeFile(mcpConfigPath(), JSON.stringify(cfg, null, 2));
}

function cacheDir(): string {
  return join(installDir(), "cache");
}

/** SAF: arşiv sabit sağlamayla aynı mı. */
export function archiveMatches(data: Uint8Array, sha256: string): boolean {
  return createHash("sha256").update(data).digest("hex") === sha256;
}

async function install(): Promise<void> {
  const archive = ARCHIVES[`${process.platform}-${process.arch}`];
  if (!archive) throw new Error(`bu makine için harita programı yok (${process.platform}-${process.arch})`);
  const url = `https://github.com/DeusData/${BIN}/releases/download/v${CODEBASE_MEMORY_PINNED_VERSION}/${archive.name}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  if (!res.ok) throw new Error(`indirilemedi (HTTP ${res.status})`);
  const data = new Uint8Array(await res.arrayBuffer());
  if (!archiveMatches(data, archive.sha256)) throw new Error("inen dosyanın sağlaması tutmuyor; kurulmadı");
  await mkdir(join(installDir(), CODEBASE_MEMORY_PINNED_VERSION), { recursive: true });
  const tmp = await mkdtemp(join(installDir(), "kur-"));
  try {
    await writeFile(join(tmp, archive.name), data);
    await execFileAsync("tar", ["-xzf", join(tmp, archive.name), "-C", tmp, BIN], { timeout: 120_000 });
    await chmod(join(tmp, BIN), 0o755);
    await rename(join(tmp, BIN), binaryPath());
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

let installing: Promise<"present" | "installed"> | null = null;

/** Program yoksa kurar (aynı anda gelen çağrılar tek kurulumu bekler). Kurulamazsa hata FIRLATIR; sessiz devam yok. */
export function ensureCodebaseMemoryMcp(): Promise<"present" | "installed"> {
  installing ??= (async () => {
    const present = resolveCodebaseMemoryBinary() !== null;
    if (!present) {
      emitChatMessage("system", "🗺️ Proje haritası programı kuruluyor (codebase-memory, yaklaşık 40 MB, bir kez).");
      await install();
      log.info("codebase-memory-setup", "installed", { version: CODEBASE_MEMORY_PINNED_VERSION });
    }
    await writeMcpConfig();
    return present ? ("present" as const) : ("installed" as const);
  })().finally(() => {
    installing = null;
  });
  return installing;
}

/** Claude komut satırı yoluna `--mcp-config` için verilen yol; program ya da ayar dosyası yoksa null (faz zaten başlamaz). */
export function resolveCodebaseMemoryMcpConfig(): string | null {
  return resolveCodebaseMemoryBinary() && existsSync(mcpConfigPath()) ? mcpConfigPath() : null;
}

// ───────────── Sorgu ─────────────

async function call<T>(tool: string, args: Record<string, unknown>): Promise<T> {
  const p = execFileAsync(binaryPath(), ["cli", tool], {
    cwd: installDir(),
    env: { HOME: installDir(), PATH: process.env.PATH ?? "", CBM_CACHE_DIR: cacheDir() },
    timeout: 180_000,
    maxBuffer: 64 * 1024 * 1024,
  });
  p.child.stdin?.end(JSON.stringify(args));
  const { stdout } = await p;
  return JSON.parse(stdout.trim().split("\n").pop() ?? "") as T;
}

/** Haritayı tazeler. Boş ya da dili tanınmayan projede harita boş çıkar; bu hata değildir. */
export async function refreshProjectMap(root: string): Promise<{ project: string; nodes: number }> {
  const r = await call<{ project?: string; nodes?: number; status?: string }>("index_repository", { repo_path: root });
  if (!r.project || r.status !== "indexed") throw new Error(`harita çıkarılamadı: ${JSON.stringify(r).slice(0, 200)}`);
  return { project: r.project, nodes: r.nodes ?? 0 };
}

/**
 * Faz başlamadan: program kurulu ve harita taze mi. İlk deneme düşerse program silinip bir kez yeniden kurulur. Dönen metin
 * null değilse harita açılmadı ve faz başlamamalıdır.
 */
export async function prepareProjectMap(root: string): Promise<{ error: string } | { nodes: number }> {
  if (process.env.VITEST) return { nodes: 0 }; // birim testinde indirme ve program koşusu yok
  for (let attempt = 1; ; attempt++) {
    try {
      await ensureCodebaseMemoryMcp();
      return { nodes: (await refreshProjectMap(root)).nodes };
    } catch (e) {
      const error = String(e instanceof Error ? e.message : e).replace(/\s+/g, " ").slice(0, 300);
      log.warn("codebase-memory-setup", "proje haritası açılamadı", { attempt, error });
      if (attempt === 2) return { error };
      emitChatMessage("system", `⚠️ Proje haritası açılamadı (${error}); programı bir kez yeniden kuruyorum.`);
      await rm(join(installDir(), CODEBASE_MEMORY_PINNED_VERSION), { recursive: true, force: true });
    }
  }
}

type Row = readonly string[];

/**
 * SAF: bağ kesin mi. Harita bazı çağrıları yalnız ad benzerliğinden bağlar (`*suffix*` ya da güveni düşük `unique_name`): denemede
 * sunucunun `log.info` çağrısını ön yüzün `log.js` dosyasına bağladı. Bunlar sayılmaz; içe aktarma bağının türü boştur, kesindir.
 */
export function isSureLink(strategy: string | undefined, confidence: string | undefined): boolean {
  if (!strategy) return true;
  return (strategy === "import_map_suffix" || !strategy.includes("suffix")) && Number(confidence) >= 0.7;
}

/** Kesin bağlar; tür ve güven sona eklenir. */
async function links(project: string, where: string, select: string): Promise<Row[]> {
  const query = `MATCH (a)-[r:CALLS|IMPORTS|INHERITS|IMPLEMENTS]->(b)${where} RETURN ${select}, r.strategy, r.confidence`;
  const r = await call<{ rows?: Row[] }>("query_graph", { project, query });
  return (r.rows ?? []).filter((x) => isSureLink(x.at(-2), x.at(-1)));
}

/** SAF: proje kaynağı mı (gizli dosya ve klasörler, dilin yerleşik adları ve proje dışı yollar değil). */
function isMapped(file: string | undefined): file is string {
  return !!file && !/^[<{/]/.test(file) && !file.split("/").some((s) => s.startsWith("."));
}

export interface MapHit {
  name: string;
  qualified_name: string;
  label: string;
  file_path: string;
  start_line: number;
  end_line: number;
}

/** SAF: haritanın cevabı, modele kısa metin (yalnız ad ve yer; kod yok). */
export function renderMapAnswer(hits: readonly MapHit[], callers: readonly Row[], callees: readonly Row[], total: number): string {
  if (hits.length === 0) return "No match in the project map. Try other words, or Grep for plain text.";
  const at = (own: readonly Row[], q: string): string =>
    [...new Set(own.filter((r) => r[0] === q && isMapped(r[2])).map((r) => (r[1] === r[2] ? r[2] : `${r[1]} (${r[2]})`)))].slice(0, 8).join(", ");
  const lines = hits.map((h) => {
    const by = at(callers, h.qualified_name);
    const to = at(callees, h.qualified_name);
    return `${h.file_path}:${h.start_line}-${h.end_line} ${h.label} ${h.name}${by ? `\n  used by: ${by}` : ""}${to ? `\n  uses: ${to}` : ""}`;
  });
  return lines.join("\n") + (total > hits.length ? `\n(${total - hits.length} more; use more specific words)` : "");
}

/** `CodeMap` aracının cevabı: aranan şeyin yeri, onu kullananlar ve onun kullandıkları. Önce harita tazelenir. */
export async function askProjectMap(root: string, query: string): Promise<string> {
  await ensureCodebaseMemoryMcp();
  const { project } = await refreshProjectMap(root);
  const r = await call<{ total?: number; results?: MapHit[] }>("search_graph", { project, query, limit: 12 });
  const hits = (r.results ?? []).filter((h) => isMapped(h.file_path)).slice(0, 6);
  if (hits.length === 0) return renderMapAnswer([], [], [], 0);
  const names = hits.map((h) => `'${h.qualified_name.replace(/[^\w.$/@:-]/g, "")}'`).join(", ");
  const callers = await links(project, ` WHERE b.qualified_name IN [${names}]`, "b.qualified_name, a.name, a.file_path");
  const callees = await links(project, ` WHERE a.qualified_name IN [${names}]`, "a.qualified_name, b.name, b.file_path");
  return renderMapAnswer(hits, callers, callees, r.total ?? hits.length);
}

/** SAF: verilen dosyalara doğrudan bağlı dosyalar (kendileri hariç), ada göre sıralı. Satır: [bağlanan dosya, bağlanılan dosya]. */
export function directDependents(edges: readonly Row[], files: readonly string[]): string[] {
  const of = new Set(files);
  return [...new Set(edges.filter(([from, to]) => to !== undefined && of.has(to) && isMapped(from) && !of.has(from)).map(([from]) => from!))].sort();
}

/** Haritadan: verilen dosyaları içe aktaran ya da içindeki işlevi çağıran dosyalar. */
export async function mapDependents(root: string, files: readonly string[]): Promise<string[]> {
  if (process.env.VITEST || files.length === 0) return [];
  const { project } = await refreshProjectMap(root);
  const edges = await links(project, "", "a.file_path, b.file_path");
  return directDependents(edges, files.map((f) => relative(root, join(root, f)).split(sep).join("/")));
}
