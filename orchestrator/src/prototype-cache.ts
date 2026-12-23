// prototype-cache — stack başına golden prototip. Yazılan yer `~/.mygort/prototypes/<tam-stack>/` (2026-12-23: proje içeriği
// herkese açık depoya girmesin); okunan yerler orası + repo-içi `prototypes/` (taze clone'da hazır gelenler).
// MYGORT_PROTOTYPES_DIR ikisinin de yerine geçer.
//
// Vizyon (YZLLM): "sağlam + hızlı başlangıç". Bir stack'in projesi pipeline'ı baseline+
// güvenlik YEŞİL geçince (gate-fail yok), MyGort o projenin BASELINE dosyalarını (feature
// kodu HARİÇ — conservative allowlist) golden prototip olarak kaydeder (oto-anlık-görüntü,
// YZLLM kararı 2026-06-04). Aynı stack'te yeni greenfield proje Faz 4 onayından sonra, yapı planından ÖNCE bu prototipten
// kopyalanır → ana ajan üstüne genişletir (sıfırdan değil).
//
// Bayatlama (YZLLM'in işaret ettiği risk): her prototiple `<stack>.meta.json` (createdAt +
// araç sürümü); apply'da MAX_AGE_DAYS'ten eskiyse GÖRÜNÜR uyarı (yine kopyalanır ama
// "taze değil" notu — sessiz değil). Her yeşil koşu prototipi tazeler (overwrite).
//
// Güvenli: snapshot pipeline-end yan-etkisi (ASLA throw etmez); apply yalnız greenfield
// (isExistingProject=false) + stack biliniyor + cache var. Conservative allowlist →
// feature kodu prototipe SIZMAZ (yeni projeleri kirletmez). Çapraz-platform (mac+linux).

import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import { constants as fsConstants, existsSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { appendAudit, readAuditLog } from "./audit.js";
import { computeVerdict, eventsSince } from "./harness-verdict.js";
import { emitChatMessage } from "./ipc.js";
import { log } from "./logger.js";
import { currentSpecPath } from "./devs-paths.js";
import { hasSourceExt, isFeatureFile, isTestPath, MYGORT_E2E_DIR } from "./file-classify.js";
import { globalConfigDir } from "./paths.js";
import { hasDeliverable, hasProjectSource } from "./phase-1-codebase-probe.js";
import { APPROVED_SPEC_REL } from "./phase-artifacts.js";
import { stackLanguage, type State } from "./types.js";

/** Prototip taze sayılma süresi (gün). Aşılırsa apply'da görünür "bayat" uyarısı. */
const MAX_AGE_DAYS = 30;

/** Yürüyüş sırasında HİÇ girilmeyen dizinler (build çıktısı / vcs / bağımlılık).
 *  EXPORT: code-map.ts (kod haritası; eski module-stock) da aynı deny-listesini kullanır (DRY). */
export const DENY_SEGMENTS = new Set([
  "node_modules", "dist", "build", ".git", ".mygort", "coverage", ".next",
  "target", "__pycache__", ".venv", "venv", ".cache", "out", "tmp", ".turbo",
  ".ruff_cache", ".pytest_cache", ".mypy_cache",
  // Runtime/per-instance çöpü (YZLLM 2026-06-22): prototip baseline'ı temiz KAYNAK olmalı — bunlar
  // yeni projeye kopyalanırsa kirletir (eski projenin test-çıktısı/hata-db'si/OS-noise'u taşınır).
  "error_folder", "test-results", "playwright-report", ".DS_Store",
]);

/** Baseline kök-config dosyaları (TAM ad; feature değil iskelet/araç yapılandırması). */
const ROOT_CONFIG_BASENAMES = new Set([
  "package.json", "tsconfig.json", "tsconfig.node.json", "tsconfig.app.json",
  "vite.config.ts", "vite.config.js", "next.config.js", "next.config.mjs",
  ".gitignore", ".prettierrc", ".prettierrc.json", ".eslintrc.json", ".eslintrc.cjs",
  "eslint.config.js", "eslint.config.mjs", "postcss.config.js",
  "tailwind.config.js", "tailwind.config.ts", ".env.example", "index.html",
  "pyproject.toml", "Cargo.toml", "go.mod", "requirements.txt", "Dockerfile",
]);

/** Baseline giriş-iskeleti yolları (feature kodu DEĞİL — uygulama girişi). */
const ENTRY_PREFIXES = [
  "src/main.", "src/index.", "src/App.", "src/app.", "src/vite-env.d.ts",
  "src/main.rs", "main.py", "app/main.",
];

/**
 * SAF: proje-köküne göreli bir yol BASELINE mi (prototipe alınmalı mı)? Conservative
 * allowlist — eşleşMEyen her şey (feature kodu, testler, business logic) HARİÇ tutulur,
 * böylece feature kodu prototipe sızıp yeni projeleri kirletmez. Test edilebilir.
 */
export function matchesBaseline(relPath: string): boolean {
  const norm = relPath.split(sep).join("/");
  if (norm === "" || norm.startsWith("/")) return false;
  const segments = norm.split("/");
  if (segments.some((s) => DENY_SEGMENTS.has(s))) return false;

  // public/** (statik varlıklar — baseline).
  if (norm.startsWith("public/")) return true;

  // Giriş-iskeleti dosyaları.
  if (ENTRY_PREFIXES.some((p) => norm.startsWith(p))) return true;

  // Kök-config dosyaları (yalnız kökte; alt-dizindeki aynı-adlı dosya feature olabilir).
  if (!norm.includes("/")) {
    if (ROOT_CONFIG_BASENAMES.has(norm)) return true;
    // *.config.{js,ts,mjs,cjs} (eslint/prettier/jest/postcss... jenerik araç config).
    if (
      norm.endsWith(".config.js") ||
      norm.endsWith(".config.ts") ||
      norm.endsWith(".config.mjs") ||
      norm.endsWith(".config.cjs")
    ) {
      return true;
    }
  }
  return false;
}

/** Prototip meta (bayatlama tespiti için). */
/** Prototipteki yeniden-kullanılabilir bir modül (sayfa/route/API) — yeni projede HIZLI arama için. */
export interface PrototypeModule {
  /** İnsan-okur ad, örn. "login sayfası", "urunler sayfası", "auth/login API", "ana sayfa". */
  name: string;
  /** Prototip-içi göreli yol, örn. "app/login/page.js". */
  path: string;
  kind: "page" | "api";
}

export interface PrototypeMeta {
  stack: string;
  createdAt: number;
  nodeVersion: string;
  fileCount: number;
  /** YEŞİL koşuda kaydedilen TAM çalışan proje mi (true) yoksa config-iskelet baseline mi (false/undefined). */
  full?: boolean;
  /** Prototipteki sayfa/route/API modülleri (YZLLM 2026-06-22): yeni proje açarken "login sayfası var mı?"
   *  gibi HIZLI arama buradan yapılır — tüm prototip dosyalarını taramaya gerek kalmaz. */
  modules?: PrototypeModule[];
  /** Kaynak projenin tipi (web, api, cli …); istenen tip farklıysa bu prototip seçilmez. Yoksa bilinmiyor. */
  projectType?: string;
  /**
   * Prompt 176 B: kaydedildiği yinelemenin akış sonu ölçü bütünlüğü emniyeti (kural susturma, ölçü ayarı) koşup ölçtü ve düşmedi mi. Yalnız
   * `true` olan prototip, ondan kopyalanan dosyaların ölçü tabanı olur; işaretli koşunun içeriği sonraki projede taban sayılmaz.
   */
  integrityClean?: boolean;
  /**
   * Baştan sona güvenlik incelemesinden geçtiği an ve o andaki içeriğin özeti (`prototypeHash`). Faz 13 yalnız değişeni okur; bu inceleme
   * kopyanın geri kalanını örter. Özet tutmuyorsa (dosyalar değişmiş) inceleme geçersizdir.
   */
  security?: { reviewedAt: number; hash: string };
}

/** Hazır proje deposu kullanılamıyor: sıfırdan başlanmaz, iş görünür durur. */
export class PrototypeUnavailable extends Error {}

/** Prompt 176 B: akış sonu ölçü bütünlüğü emniyetinin olayları (gate-autofix.ts'teki adlarla aynı). */
const INTEGRITY_GUARD_FAIL = /^(?:rule-suppression|check-config)-guard-fail$/;
const INTEGRITY_GUARD_OK = "request-integrity-guard-ok";

/**
 * Prototip dosya yollarından yeniden-kullanılabilir modülleri (sayfa/route/API) çıkarır — SAF, test edilebilir.
 * Next.js app + pages router (src/ önekli de) sayfa/API'lerini tanır; route-group ("(grup)") segmentleri atlanır.
 * Başka stack'lerde eşleşme yoksa boş döner (best-effort manifest). Yeni-proje modül-aramasını besler.
 */
export function deriveModules(files: string[]): PrototypeModule[] {
  const out: PrototypeModule[] = [];
  const seen = new Set<string>();
  const push = (name: string, path: string, kind: PrototypeModule["kind"]): void => {
    const key = `${kind}:${name}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ name, path, kind });
  };
  const routeFromApp = (dir: string): string =>
    dir
      .split("/")
      .filter((s) => s && !(s.startsWith("(") && s.endsWith(")"))) // route-group segmentlerini at
      .join("/");
  const pageName = (route: string): string => {
    const r = route.replace(/\/+$/, "");
    return r === "" ? "ana sayfa" : `${r} sayfası`;
  };
  for (const f of files) {
    const u = f.replace(/\\/g, "/");
    let m = u.match(/^(?:src\/)?app\/(.*\/)?page\.(?:jsx?|tsx?)$/); // app router sayfa
    if (m) {
      push(pageName(routeFromApp(m[1] ?? "")), f, "page");
      continue;
    }
    m = u.match(/^(?:src\/)?app\/api\/(.+)\/route\.(?:jsx?|tsx?)$/); // app router API
    if (m) {
      push(`${m[1]} API`, f, "api");
      continue;
    }
    m = u.match(/^(?:src\/)?pages\/api\/(.+)\.(?:jsx?|tsx?)$/); // pages router API
    if (m) {
      push(`${m[1]} API`, f, "api");
      continue;
    }
    m = u.match(/^(?:src\/)?pages\/(?!api\/|_)(.+)\.(?:jsx?|tsx?)$/); // pages router sayfa (_app/_document hariç)
    if (m) {
      push(pageName(m[1]), f, "page");
      continue;
    }
  }
  return out;
}

/** Bir modül + hangi prototipte olduğu (çapraz-arama sonucu). */
export interface PrototypeModuleMatch extends PrototypeModule {
  stack: string;
  /** Prototip kök dizini (modül oradan çekilebilir). */
  dir: string;
}

/**
 * TÜM prototiplerin manifest'lerinde (prototypes/<stack>.meta.json) modül arar (YZLLM 2026-06-22):
 * yeni proje açarken "login sayfası lazım" → hangi prototipte HAZIR varsa bulur (tüm dosyaları taramadan,
 * meta'dan). query boş → tüm modüller; query verilirse adında query-kelimelerinden (≥3 harf) biri geçenler
 * (case-insensitive). FS-okur, ASLA throw etmez (bozuk/eksik meta atlanır).
 */
export async function searchPrototypeModules(query = ""): Promise<PrototypeModuleMatch[]> {
  const out: PrototypeModuleMatch[] = [];
  try {
    const terms = query
      .toLowerCase()
      .split(/[^a-zçğıöşü0-9]+/i)
      .filter((t) => t.length >= 3);
    for (const { meta, dir } of await listPrototypes()) {
        for (const mod of meta.modules ?? []) {
          // Tip-sonekini (" sayfası" / " API") AT → ayırt-edici route kısmına ("login", "auth/login",
          // "urunler") eşle. Yoksa "sayfası"/"api" gibi ortak sözcükler TÜM modülleri eşler (aşırı-eşleşme).
          const distinctive = mod.name.replace(/\s+(sayfası|api)$/i, "").toLowerCase();
          if (terms.length === 0 || terms.some((t) => distinctive.includes(t))) {
            out.push({ ...mod, stack: meta.stack, dir });
          }
        }
    }
  } catch {
    /* prototypes/ yok → boş */
  }
  return out;
}

/**
 * IMPURE: Faz 5'te çağrılır. Yeni projenin niyetine (intent_summary) uygun HAZIR modülleri TÜM prototiplerde
 * arayıp chat'e basar → ajan + kullanıcı "login sayfası prototipte var" görür, sıfırdan yazmaz. Eşleşme yoksa
 * / niyet boşsa no-op. NON-BLOCKING — asla throw etmez.
 */
export async function surfacePrototypeModuleSearch(state: State): Promise<void> {
  try {
    const query = state.intent_summary ?? "";
    if (!query.trim()) return;
    const matches = await searchPrototypeModules(query);
    if (matches.length === 0) return;
    const shown = matches.slice(0, 12);
    const list = shown.map((m) => `${m.name} (${m.stack})`).join(", ");
    emitChatMessage(
      "system",
      `🔎 Niyetine uygun HAZIR modüller prototiplerde mevcut (sıfırdan yazma — yeniden kullan/uyarla): ` +
        `${list}${matches.length > shown.length ? " …" : ""}.`,
    );
  } catch (e) {
    log.warn("prototype-cache", "modül-arama yüzeyleme başarısız (non-fatal)", e);
  }
}

/** SAF: meta MAX_AGE_DAYS'ten eski mi (bayat). now ms epoch. */
export function isStale(meta: PrototypeMeta, now: number, maxAgeDays = MAX_AGE_DAYS): boolean {
  return now - meta.createdAt > maxAgeDays * 24 * 60 * 60 * 1000;
}

/**
 * Prototiplerin OKUNDUĞU yerler, öncelik sırasıyla. `MYGORT_PROTOTYPES_DIR` ya da `MYGORT_HOME` (test, ayrı kurulum) verilmişse yalnız
 * orası; yoksa kullanıcının yerel klasörü, sonra depoyla gelenler.
 */
function prototypeRoots(): string[] {
  const override = process.env.MYGORT_PROTOTYPES_DIR;
  if (override && override.trim().length > 0) return [override];
  const local = join(globalConfigDir(), "prototypes");
  const home = process.env.MYGORT_HOME;
  if (home && home.trim().length > 0) return [local];
  return [local, resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "prototypes")];
}
/** Prototiplerin YAZILDIĞI yer: proje içeriği herkese açık depoya girmesin diye her zaman yerel klasör. */
function prototypesBaseDir(): string {
  return prototypeRoots()[0]!;
}
function prototypeDir(stack: string): string {
  return join(prototypesBaseDir(), stack);
}
function prototypeMetaPath(stack: string): string {
  return join(prototypesBaseDir(), `${stack}.meta.json`);
}

/** Kayıtlı bir prototip: bilgisi ve klasörü. */
export interface StoredPrototype {
  meta: PrototypeMeta;
  dir: string;
}

/** Bütün prototipler (aynı adlıda yerel olan kazanır). Bilgi dosyası okunamayan prototip atlanır ve kayda yazılır. */
export async function listPrototypes(): Promise<StoredPrototype[]> {
  const out = new Map<string, StoredPrototype>();
  for (const root of prototypeRoots()) {
    const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => [] as import("node:fs").Dirent[]);
    for (const e of entries) {
      if (!e.isFile() || !e.name.endsWith(".meta.json")) continue;
      const name = e.name.slice(0, -".meta.json".length);
      if (out.has(name)) continue;
      try {
        const meta = JSON.parse(await fs.readFile(join(root, e.name), "utf-8")) as PrototypeMeta;
        out.set(name, { meta: { ...meta, stack: name }, dir: join(root, name) });
      } catch (err) {
        log.warn("prototype-cache", "prototip bilgisi okunamadı, atlandı", { file: e.name, error: String(err) });
      }
    }
  }
  return [...out.values()];
}

/**
 * SAF: temel stack + spec metninden tespit edilen dil/framework token'larıyla ZENGİN,
 * deterministik stack parmak izi üretir (ör. "node-npm_typescript_react"). YZLLM 2026-06-20:
 * klasör adı "node-npm" gibi kaba değil, tam stack olsun ki yeni proje TAM eşleşeni bulsun
 * (React prototipi Angular projesine sızmasın). Hem snapshot (build edilen) hem apply
 * (greenfield = istenen stack) AYNI kaynaktan (spec) türetir → eşleşir. STACK-BAĞIMSIZ:
 * hiçbir framework'e kilitlemez, yalnız etiketler; token yoksa → yalnız base (geriye-uyumlu).
 */
export function composeStackFingerprint(baseStack: string, specText: string): string {
  const t = specText.toLowerCase();
  const tokens: string[] = [];
  const add = (label: string, re: RegExp) => {
    if (re.test(t) && !tokens.includes(label)) tokens.push(label);
  };
  add("typescript", /\btypescript\b|\.tsx?\b/);
  // Ön-yüz
  // Prompt 253 (deneme 274): düz İngilizce "next" sözcüğü Next.js sayılıyordu (projede Next yokken `…react_next_express`); yalnız
  // "Next.js" / "nextjs" biçimi.
  add("react", /\breact\b|\bnext\.?js\b/);
  add("next", /\bnext\.?js\b/);
  add("vue", /\bvue(?:\.?js)?\b|\bnuxt\b/);
  add("angular", /\bangular\b/);
  add("svelte", /\bsvelte(?:kit)?\b/);
  add("solid", /\bsolid(?:js)?\b/);
  add("astro", /\bastro\b/);
  // Arka-uç
  add("django", /\bdjango\b/);
  add("flask", /\bflask\b/);
  add("fastapi", /\bfastapi\b/);
  add("express", /\bexpress(?:\.?js)?\b/);
  add("nest", /\bnest(?:\.?js)?\b/);
  add("rails", /\b(?:ruby on )?rails\b/);
  add("laravel", /\blaravel\b/);
  add("spring", /\bspring(?: boot)?\b/);
  const safe = (s: string) => s.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase();
  return [safe(baseStack), ...tokens].filter(Boolean).join("_");
}

const FRONT_TOKENS = new Set(["react", "next", "vue", "angular", "svelte", "solid", "astro"]);
/** Arka uç çerçevesi → dili (şartname dili ayrıca söylemese de bilinir). */
const BACK_TOKENS: Readonly<Record<string, string>> = {
  django: "python",
  flask: "python",
  fastapi: "python",
  express: "javascript-typescript",
  nest: "javascript-typescript",
  rails: "ruby",
  laravel: "php",
  spring: "java-kotlin",
};

/** Seçilen prototip; `converts`: istenen çerçeve ya da proje tipi ayrı, farklı parçalar istenene çevrilecek. `why`: seçilme nedeni. */
export type PickedPrototype = StoredPrototype & { converts: boolean; why: string };

/** SAF: şartnamedeki sözcüklerin (4 harf ve üstü) yüzde kaçı hazır projenin kaynağında da geçiyor (işlev yakınlığı). */
export function functionalSimilarity(specText: string, sourceText: string): number {
  const words = (t: string): Set<string> =>
    new Set((t.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().match(/[\p{L}]{4,}/gu) ?? []).map((w) => w.replace(/s$/, "")));
  const want = words(specText);
  const has = words(sourceText);
  return want.size === 0 ? 0 : Math.round((100 * [...want].filter((w) => has.has(w)).length) / want.size);
}

/**
 * SAF: isteğe EN YAKIN prototip (Ümit, 2026-12-23: "sıfırdan başlamasın. en uyguna yakınını alsın başlasın"). Çerçeve ya da proje tipi
 * ayrı olabilir; istenen teknoloji geçerlidir, farklı parçalar çevrilir. Yalnız dil aynı olmalı: başka dilin dosyaları kalırsa MyGort
 * projenin teknolojisini yanlış tanır, test ve tarama komutları yanlış araçla koşar. O dilde hiç prototip yoksa null.
 * Sıra (Ümit onayladı): aynı yığın, aynı proje tipi, işlevce en benzer; eşitlikte küçük ve ölçü bütünlüğü temiz olan. Bitmemiş
 * (yalnız iskelet) kayıt, aynı çerçevedeki bitmiş projenin önüne geçmez.
 */
export function selectPrototype(
  wanted: { stack?: string; language?: string; projectType?: string; fingerprint: string; similarity?: (p: StoredPrototype) => number },
  stored: readonly StoredPrototype[],
): PickedPrototype | null {
  const want = new Set(wanted.fingerprint.split("_").slice(1));
  const isBack = (t: string): boolean => Object.prototype.hasOwnProperty.call(BACK_TOKENS, t);
  const isFront = (t: string): boolean => FRONT_TOKENS.has(t);
  const only = (test: (t: string) => boolean, set: ReadonlySet<string>): string => [...set].filter(test).sort().join(",");
  const back = [...want].find(isBack);
  const lang =
    stackLanguage(wanted.stack ?? "unknown") ??
    (wanted.language && wanted.language !== "unspecified" ? wanted.language : null) ??
    (back ? BACK_TOKENS[back]! : [...want].some(isFront) ? "javascript-typescript" : null);
  const type = wanted.projectType && wanted.projectType !== "unknown" ? wanted.projectType : null;
  const scored = stored
    .filter(({ meta }) => lang === null || stackLanguage(meta.stack.split("_")[0]!) === lang)
    .map((p) => {
      const has = new Set(p.meta.stack.split("_").slice(1));
      const misses = (test: (t: string) => boolean): number => (only(test, want) !== "" && only(test, want) !== only(test, has) ? 1 : 0);
      const typeMiss = type && p.meta.projectType && p.meta.projectType !== "unknown" && p.meta.projectType !== type ? 1 : 0;
      const missing = [...want].filter((t) => !has.has(t));
      const extra = [...has].filter((t) => !want.has(t));
      const stackMiss = misses(isBack) + misses(isFront);
      const alike = wanted.similarity?.(p) ?? 0;
      const why =
        `${stackMiss ? "çerçevesi farklı" : "aynı teknoloji"}, ${typeMiss ? `proje tipi farklı (${p.meta.projectType})` : "proje tipi uyuyor"}, ` +
        `işlev benzerliği %${alike}` +
        (missing.length ? `; istenip onda olmayan: ${missing.join(", ")}` : "") +
        (extra.length ? `; onda olup istenmeyen: ${extra.join(", ")}` : "");
      return {
        pick: { ...p, converts: stackMiss + typeMiss > 0, why },
        rank: [stackMiss, p.meta.full ? 0 : 1, [...missing, ...extra].filter((t) => t !== "typescript").length, typeMiss, -alike, p.meta.fileCount, p.meta.integrityClean ? 0 : 1],
      };
    });
  scored.sort((a, b) => {
    for (let i = 0; i < a.rank.length; i++) if (a.rank[i] !== b.rank[i]) return a.rank[i]! - b.rank[i]!;
    return a.pick.meta.stack.localeCompare(b.pick.meta.stack);
  });
  return scored[0]?.pick ?? null;
}

/**
 * Bu isteğin şartname metni (best-effort; yoksa boş): yinelemenin kendi şartnamesi, onaylı kopya, eski kök dosyalar.
 * 2026-12-23: yalnız `.mygort/spec.md` okunuyordu; o dosya yeni projede yok, varsa da proje "var olan" sayılıyordu.
 */
async function readSpecText(state: State): Promise<string> {
  const root = state.project_root;
  const parts: string[] = [];
  for (const path of new Set([
    currentSpecPath(state),
    join(root, APPROVED_SPEC_REL),
    join(root, ".mygort", "spec.md"),
    join(root, ".mygort", "features.md"),
  ])) {
    try {
      parts.push(await fs.readFile(path, "utf-8"));
    } catch {
      /* yoksa atla */
    }
  }
  return parts.join("\n");
}

/** Zengin stack parmak izi (klasör adı) — base stack + spec'ten dil/framework. */
export async function stackFingerprint(state: State): Promise<string> {
  return composeStackFingerprint(state.stack ?? "unknown", await readSpecText(state));
}

/** Baseline yolları topla (DENY dizinlerine girmeden recursive). */
async function collectBaselineFiles(root: string, rel = ""): Promise<string[]> {
  const out: string[] = [];
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(join(root, rel), { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (DENY_SEGMENTS.has(e.name)) continue;
    const childRel = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) {
      // Alt-dizine yalnız baseline-ihtimali varsa in (public/ + src/ giriş). Diğer
      // alt-dizinler (components/api/...) feature → atla (perf + güvenlik).
      if (childRel === "public" || childRel === "src" || childRel === "app" || rel !== "") {
        out.push(...(await collectBaselineFiles(root, childRel)));
      }
    } else if (e.isFile() && matchesBaseline(childRel)) {
      out.push(childRel);
    }
  }
  return out;
}

/**
 * TÜM proje dosyalarını topla (DENY dizinlerine — node_modules/.next/dist/.git/.mygort — girmeden recursive).
 * GREEN-prototip için (YZLLM 2026-06-22 "TÜM dosyalarını"): yeşil koşuda config-iskelet değil, GERÇEK
 * çalışan projenin tamamı (app/components/lib/backend dahil) prototip olarak kaydedilir.
 */
async function collectAllFiles(root: string, rel = ""): Promise<string[]> {
  const out: string[] = [];
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(join(root, rel), { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    // Hata klasörünün KODU alınır (sunucu onu içe aktarır; yoksa kopya açılmaz), veritabanı ve kayıtları alınmaz.
    const errorFolder = rel === ERROR_FOLDER || (rel === "" && e.name === ERROR_FOLDER);
    if (DENY_SEGMENTS.has(e.name) && !errorFolder) continue;
    if (errorFolder && rel !== "" && !(e.isFile() && hasSourceExt(e.name))) continue;
    const childRel = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) {
      out.push(...(await collectAllFiles(root, childRel)));
    } else if (e.isFile()) {
      // Sır ve veri dosyaları prototipe GİRMEZ: prototip başka projelere kopyalanır.
      if (isSecretFileName(e.name) || isDataFileName(e.name)) continue;
      out.push(childRel);
    }
  }
  return out;
}

/** `listProjectFilesStrict` üst sınırı: bundan çok dosyalı projede liste "alınamadı" sayılır (fail-closed). */
export const PROJECT_FILE_LIST_MAX = 20_000;

/**
 * Prompt 74: proje dosyalarının göreli yolları (DENY dizinlerine girmeden; yalnız normal dosyalar, bağlantılar yok). KATI:
 * herhangi bir klasör okunamazsa ya da sınır aşılırsa `null` — `collectAllFiles` gibi sessizce atlamaz, çünkü çağıran
 * (düşman testi karalama temizliği) "önce yoktu" kararını bu listeden verir; eksik liste var olan dosyayı "yeni" gösterirdi.
 */
export async function listProjectFilesStrict(root: string): Promise<string[] | null> {
  const out: string[] = [];
  const stack: string[] = [""];
  while (stack.length > 0) {
    const rel = stack.pop() as string;
    let entries: import("node:fs").Dirent[];
    try {
      entries = await fs.readdir(join(root, rel), { withFileTypes: true });
    } catch {
      return null;
    }
    for (const e of entries) {
      if (DENY_SEGMENTS.has(e.name)) continue;
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) stack.push(childRel);
      else if (e.isFile()) {
        out.push(childRel);
        if (out.length > PROJECT_FILE_LIST_MAX) return null;
      }
    }
  }
  return out;
}

/**
 * SAF: dosya adı sır taşıyan türden mi. `.env` ailesi (örnek dosyalar hariç), özel anahtarlar, kimlik dosyaları.
 * Ölçüt scripts/check.sh sızıntı taramasıyla aynı aileden. REGEX YOK.
 */
export function isSecretFileName(name: string): boolean {
  const n = name.toLowerCase();
  if (n === ".env" || n.startsWith(".env.")) {
    return !(n.endsWith(".example") || n.endsWith(".sample") || n.endsWith(".template"));
  }
  if (n.endsWith(".pem") || n.endsWith(".key") || n.endsWith(".p12") || n.endsWith(".pfx")) return true;
  // `.npmrc` bilerek dışarıda: belirteç taşıyabilir ama proje ayarı da taşır (kayıt adresi vb.); kaldırmak prototipi bozar.
  return n === "secrets.json" || n === "auth.json" || n === "credentials.json" || n.startsWith("id_rsa") || n.startsWith("id_ed25519");
}

const ERROR_FOLDER = "error_folder";

/** SAF: dosya adı veritabanı ya da onun yan dosyası mı (kullanıcı verisi taşır). */
export function isDataFileName(name: string): boolean {
  return /\.(?:db|db3|sqlite|sqlite3)(?:-(?:wal|shm|journal))?$/i.test(name);
}

/**
 * SAF: prototipteki dosya yeni projeye kopyalanır mı. Sır ve veri dosyası, önceki isteğin şartnamesi (`devs/`), belgeleri, davranış
 * dosyaları ve testleri kopyalanmaz: testler eski isteğin ölçütlerini sınar, yeni isteğin testlerini Faz 8 yazar.
 */
export function isStarterFile(rel: string): boolean {
  const norm = rel.split(sep).join("/");
  const segs = norm.split("/");
  const name = segs[segs.length - 1]!;
  if (isSecretFileName(name) || isDataFileName(name)) return false;
  if ([".claude", "devs", "docs", "features", "e2e", MYGORT_E2E_DIR].includes(segs[0]!) && segs.length > 1) return false;
  return !norm.startsWith("public/docs/") && !isTestPath(norm) && !isFeatureFile(norm);
}

/**
 * IMPURE: pipeline-end'de çağrılır. Koşu YEŞİL (gate-fail yok) + stack biliniyorsa,
 * dosyalarını `~/.mygort/prototypes/<stack>/` altına kaydeder (MYGORT_HOME /
 * MYGORT_PROTOTYPES_DIR ile override edilebilir; overwrite=tazele) +
 * meta yazar. NON-BLOCKING — asla throw etmez (yan-yarar). Yeşil değilse / stack yoksa no-op.
 */
export async function snapshotPrototype(
  state: State,
  opts?: { force?: boolean; /** Akış sonu özetinin hükmü (prompt 48): verilirse yeşillik buradan okunur. */ verdict?: string },
): Promise<void> {
  try {
    const baseStack = state.stack;
    if (!baseStack || baseStack === "unknown") return;

    // YZLLM 2026-06-20: baseline (config/scaffold/giriş dosyaları — feature/business kodu HARİÇ,
    // matchesBaseline) test/kalite gate-fail'lerinden ETKİLENMEZ → TAMAMLANAN iterasyon yeşil
    // OLMASA da prototip kaydedilir ("temel modül her durumda prototip olsun"; yeni proje ondan
    // hızlı + düşük-token başlar). Eski "yeşil-zorunlu" kapı prototipi hiç doldurmuyordu (gate-fail'li
    // koşular da boşta kaldı). KÖK FIX (eventsSince) korunur: yalnız BU iterasyona bak. force → manuel
    // snapshot (verdict'i tamamen baypas — pipeline-end dışından force-snapshot için).
    // YZLLM 2026-06-22 ("Faz 17 yeşil → TÜM dosyalar"): YEŞİL (tüm gate'ler PASS, Faz 17 dahil) → GERÇEK
    // çalışan projenin TAMAMI prototip olur. PARTIAL/yeşil-değil ama tamamlanmış → mevcut baseline (config-
    // iskelet, hızlı scaffold fallback). force → tam-snapshot (manuel). Yarım koşu (completed değil) → no-op.
    let green = !!opts?.force;
    // Kayıt okunamazsa (zorla kayıtta da) prototip "temiz" işaretlenmez; zorla olmayan kayıtta hata bugünkü gibi yukarı çıkar.
    const allEvents = await readAuditLog(state.project_root).catch((e: unknown) => {
      if (!opts?.force) throw e;
      return null;
    });
    const iterEvents = eventsSince(allEvents ?? [], state.iteration_started_at ?? 0);
    // Temiz = emniyet bu yinelemede koştu ve ölçtü (olumlu kanıt) ve düşmedi. Emniyet hesaplayamadıysa (taban yok) ya da koşamadıysa
    // prototip temiz sayılmaz.
    const integrityClean =
      allEvents !== null &&
      iterEvents.some((e) => e.event === INTEGRITY_GUARD_OK) &&
      !iterEvents.some((e) => INTEGRITY_GUARD_FAIL.test(e.event));
    if (!opts?.force) {
      const verdict = computeVerdict(iterEvents, {
        projectType: state.project_type,
      });
      if (!verdict.completed) return; // en azından iterasyon SONUNA ulaşmış olmalı (yarım koşu prototip olmaz)
      // Özetin hükmü verildiyse o esas (prompt 48: isteği sınanmamış koşu PASS sayılmaz → tam prototip olmaz).
      green = (opts?.verdict ?? verdict.verdict) === "PASS";
    }

    // BOŞ-BUILD KORUMASI (2026-06-24): deliverable üretilmemiş projeden prototip KAYDETME — boş/iskelet
    // baseline sonraki projeleri zehirler (canlı kanıt: Faz 5 atlandı → app yok → yine de "2 baseline dosyası"
    // kaydedildi). force dahil: manuel snapshot bile boş projeyi baseline yapmamalı.
    if (!(await hasDeliverable(state.project_root))) {
      log.warn("prototype-cache", "deliverable yok → prototip kaydedilmedi (boş-build koruması)");
      return;
    }

    const files = green
      ? await collectAllFiles(state.project_root)
      : await collectBaselineFiles(state.project_root);
    if (files.length === 0) return; // kaydedilecek dosya yok

    // Zengin parmak izi (base + spec'ten dil/framework) — klasör adı tam stack'i taşır.
    const stack = await stackFingerprint(state);
    const destDir = prototypeDir(stack);
    // ATOMİK yaz (sessiz-fallback/veri-kaybı denetimi): eski kod `rm(destDir)` SONRA copy yapıyordu →
    // copy ortada başarısız olursa canlı destDir YARIM/BOZUK kalıyordu (sonraki proje bozuk prototip yükler).
    // Önce tmp'ye TAM yaz, sonra swap → destDir asla yarım kalmaz; tmp-build başarısızsa eski prototip korunur.
    const tmpDir = `${destDir}.tmp`;
    await fs.rm(tmpDir, { recursive: true, force: true });
    for (const rel of files) {
      const src = join(state.project_root, rel);
      const dest = join(tmpDir, rel);
      await fs.mkdir(join(dest, ".."), { recursive: true });
      await fs.copyFile(src, dest);
    }
    await fs.rm(destDir, { recursive: true, force: true });
    await fs.rename(tmpDir, destDir);
    const modules = deriveModules(files); // sayfa/route/API manifest'i → yeni-proje hızlı modül-araması
    const meta: PrototypeMeta = {
      stack,
      createdAt: Date.now(),
      nodeVersion: process.version,
      fileCount: files.length,
      full: green, // YEŞİL → tam çalışan proje; değilse config-iskelet (baseline)
      modules,
      integrityClean,
      ...(state.project_type ? { projectType: state.project_type } : {}),
    };
    await fs.mkdir(prototypesBaseDir(), { recursive: true });
    await fs.writeFile(prototypeMetaPath(stack), JSON.stringify(meta, null, 2), "utf-8");

    await appendAudit(state.project_root, {
      ts: Date.now(),
      phase: state.current_phase,
      event: "prototype-cache-saved",
      caller: "mygort-orchestrator",
      detail: `stack=${stack} files=${files.length}`,
    }).catch((e) => log.error("prototype-cache", "prototype-cache-saved audit yazılamadı (denetim izi eksik)", { error: String(e) }));
    const modNote = modules.length > 0 ? ` · ${modules.length} modül (${modules.slice(0, 4).map((m) => m.name).join(", ")}${modules.length > 4 ? "…" : ""})` : "";
    emitChatMessage(
      "system",
      green
        ? `📦 Golden prototip kaydedildi (${stack}, ${files.length} dosya — TAM YEŞİL proje)${modNote} — bu stack'teki sonraki proje buradan başlar; modüller meta'dan hızlı aranır.`
        : `📦 Prototip iskeleti güncellendi (${stack}, ${files.length} baseline dosyası) — koşu tamamen yeşil olunca TAM proje kaydedilir.`,
    );
  } catch (err) {
    // Yan-yarar; ana akışı ASLA bozma. AMA GÖRÜNÜR kıl (sessiz-fallback denetimi: log.warn kullanıcıya
    // görünmez) + yarım tmp'yi temizle (mevcut prototip atomik swap sayesinde zaten korundu).
    log.error("prototype-cache", "snapshot BAŞARISIZ (non-fatal, atomik → mevcut prototip korundu)", err);
    emitChatMessage(
      "system",
      `⚠️ Golden prototip kaydedilemedi (disk/izin?) — mevcut prototip korundu (atomik swap). Yarım kayıt sonraki koşuda temizlenir. (${String(err).slice(0, 100)})`,
    );
  }
}

/** Bu istekte uygulanan prototip; `clean`: ölçü bütünlüğü temiz koşudan kaydedilmiş. */
export interface AppliedPrototype {
  stack: string;
  clean: boolean;
}

/** Bu istekte uygulanan prototip (denetim kaydından; yeniden açılışta da bilinir) ya da null. */
export async function appliedPrototype(
  state: Pick<State, "project_root" | "iteration_started_at">,
): Promise<AppliedPrototype | null> {
  const events = await readAuditLog(state.project_root).catch(() => []);
  const applied = eventsSince(events, state.iteration_started_at ?? 0).filter((e) => e.event === "prototype-cache-applied");
  const m = /^stack=(\S+)(?: clean=(\S+))?/.exec(String(applied[applied.length - 1]?.detail ?? ""));
  if (!m || m[1]!.includes("..") || m[1]!.includes("/")) return null;
  return { stack: m[1]!, clean: m[2] === "true" };
}

/**
 * Prompt 176 B: bu iterasyonda uygulanan, ölçü bütünlüğü temiz koşudan kaydedilmiş prototip varsa, ondan gelen dosyanın
 * prototipteki içeriği (ölçü bütünlüğünün tabanı).
 * Yeni projede prototipten kopyalanan dosya istek tabanında yoktur; tabanı prototipteki hâlidir — prototipte zaten olan susturma
 * işareti ya da ayar bu isteğin eklemesi sayılmaz. Uygulama yoksa `null`; dosya prototipte yoksa okuyucu `null` döner.
 */
export async function appliedPrototypeReader(
  state: Pick<State, "project_root" | "iteration_started_at">,
): Promise<((rel: string) => Promise<string | null>) | null> {
  const applied = await appliedPrototype(state);
  if (!applied) return null;
  // Yalnız ölçü bütünlüğü emniyeti temiz geçmiş koşudan kaydedilen prototip taban olur; bilgi yoksa, okunamazsa ya da bayrak
  // yoksa (bu özellikten önce kaydedilmiş) taban kullanılmaz: dosya boş tabana göre ölçülür (prompt 175 davranışı).
  const stored = (await listPrototypes()).find((x) => x.meta.stack === applied.stack);
  if (stored?.meta.integrityClean !== true) return null;
  return async (rel: string) => {
    if (!rel || rel.startsWith("..") || rel.startsWith("/")) return null;
    return await fs.readFile(join(stored.dir, rel), "utf-8").catch(() => null);
  };
}

/** Uygulanan prototip için ajan notu (yapı planı, Faz 5, Faz 8); uygulanmadıysa "" (ileti birebir). */
export async function starterNote(state: Pick<State, "project_root" | "iteration_started_at">): Promise<string> {
  if (!(await appliedPrototype(state))) return "";
  return (
    "\n\n## STARTER PROJECT\n" +
    "The source files already in this project were copied from the closest finished project. They are a starting " +
    "point, not a requirement; the approved spec decides. Where the spec asks for another framework or kind of application, convert " +
    "those parts to what the spec asks for and leave nothing of the replaced one. Keep and adapt what the spec needs instead of writing it again. " +
    "What the spec does not ask for must not stay in the new application: pages, routes, menu entries, API endpoints, form fields, " +
    "database columns and texts of the old project. A structure plan marks a file nothing needs any more as `delete`, and every " +
    "file that imports it as `modify`; a code-writing agent removes the leftovers inside the files it is allowed to edit. " +
    "Replace the old project's name and title (package manifest, page title, texts) with the new one. " +
    "The old project's tests were not copied: write the tests of this spec."
  );
}

/**
 * IMPURE: Faz 4 onayından sonra, yapı planından ÖNCE çağrılır (plan kopyalanan dosyaları görsün; yoksa aynı işi yapan ikinci
 * dosyalar planlardı). Projede kaynak yoksa isteğe en yakın prototipi kopyalar (var olan dosya EZİLMEZ). İstenen dilde kayıtlı prototip yoksa ya da kopya
 * düşerse proje sıfırdan başlar ve bu sohbette ve kayıtta görünür. Throw etmez.
 * @returns uygulandı mı.
 */
export async function applyPrototype(state: State): Promise<boolean> {
  const root = state.project_root;
  const none = async (reason: string): Promise<false> => {
    emitChatMessage("system", `ℹ️ Hazır proje kullanılmadı (${reason}) — proje sıfırdan yazılıyor.`);
    await appendAudit(root, {
      ts: Date.now(),
      phase: state.current_phase,
      event: "prototype-cache-none",
      caller: "mygort-orchestrator",
      detail: reason.slice(0, 300),
    }).catch((e) => log.error("prototype-cache", "prototype-cache-none audit yazılamadı", { error: String(e) }));
    return false;
  };
  // Yalnız kaynağı olmayan proje. `.mygort/` altındaki dosyalar kaynak sayılmaz (`isExistingProject` sayıyordu).
  if (await hasProjectSource(root)) return false;
  const wantedPrint = await stackFingerprint(state);
  const stored = (await listPrototypes()).filter((x) => existsSync(x.dir));
  if (stored.length === 0) throw new PrototypeUnavailable(`Hazır projeler klasörü boş ya da okunamıyor (${prototypeRoots().join(", ")}).`);
  const spec = await readSpecText(state);
  const source = new Map<StoredPrototype, string>();
  for (const x of stored) source.set(x, (await starterContents(x.dir)).map(([rel, data]) => `${rel}\n${data.toString("utf-8")}`).join("\n"));
  const pick = selectPrototype(
    {
      stack: state.stack,
      language: state.requested_language,
      projectType: state.project_type,
      fingerprint: wantedPrint,
      similarity: (x) => functionalSimilarity(spec, source.get(x) ?? ""),
    },
    stored,
  );
  if (!pick) return await none(`istenen dilde kayıtlı proje yok; istenen ${wantedPrint}, kayıtlı olanlar: ${stored.map((x) => x.meta.stack).join(", ")}`);
  const { meta, dir } = pick;
  const files = (await collectAllFiles(dir)).filter(isStarterFile);
  if (files.length === 0) throw new PrototypeUnavailable(`Seçilen hazır proje boş: ${dir}`);
  const copied: string[] = [];
  try {
    for (const rel of files) {
      const dest = join(root, rel);
      await fs.mkdir(dirname(dest), { recursive: true });
      await fs.copyFile(join(dir, rel), dest, fsConstants.COPYFILE_EXCL).then(
        () => copied.push(dest),
        (e: { code?: string }) => {
          if (e.code !== "EEXIST") throw e;
        },
      );
    }
  } catch (err) {
    // Yarım kopya bırakılmaz: kalsaydı proje sonraki denemede "var olan" sayılırdı. Yalnız bu çağrının koyduğu dosyalar silinir.
    for (const f of copied) await fs.rm(f, { force: true });
    throw new PrototypeUnavailable(`Hazır proje kopyalanamadı: ${String(err).slice(0, 200)}`);
  }
  const clean = meta.integrityClean === true;
  const secure = meta.security !== undefined && meta.security.hash === (await prototypeHash(dir));
  await appendAudit(root, {
    ts: Date.now(),
    phase: state.current_phase,
    event: "prototype-cache-applied",
    caller: "mygort-orchestrator",
    detail: `stack=${meta.stack} clean=${clean} files=${files.length} wanted=${wantedPrint} converts=${pick.converts} security=${secure} | ${pick.why}`,
  });
  const ageDays = Math.floor((Date.now() - meta.createdAt) / (24 * 60 * 60 * 1000));
  emitChatMessage(
    "system",
    `📦 Proje sıfırdan değil, hazır projeden başlıyor: ${meta.stack} (${files.length} dosya). Neden bu: ${pick.why}. ` +
      `Şartnamede olmayan sayfa ve API'ler kaldırılacak${pick.converts ? ", farklı parçalar istenen teknolojiye çevrilecek" : ""}.` +
      (clean ? "" : " Ölçü bütünlüğü ölçülmemiş; bu yüzden bütün dosyaları yeni kod gibi incelenecek.") +
      (secure || !clean ? "" : " ⚠️ Bu hazır proje güvenlik incelemesinden geçmemiş (ya da sonra değişmiş); değişmeyen dosyalarını Faz 13 okumaz.") +
      (isStale(meta, Date.now()) ? ` ⚠️ ${ageDays} günlük; bağımlılıkları eskimiş olabilir.` : ""),
  );
  return true;
}

/** Kopyalanacak dosyalar ve içerikleri, yola göre sıralı. */
async function starterContents(dir: string): Promise<Array<[string, Buffer]>> {
  const files = (await collectAllFiles(dir)).filter(isStarterFile).sort();
  return Promise.all(files.map(async (rel) => [rel, await fs.readFile(join(dir, rel))] as [string, Buffer]));
}

/** Kopyalanacak içeriğin özeti (SHA-256): güvenlik incelemesi bu içeriğe bağlıdır. */
export async function prototypeHash(dir: string): Promise<string> {
  const h = createHash("sha256");
  for (const [rel, data] of await starterContents(dir)) h.update(`${rel}\0${data.length}\0`).update(data);
  return h.digest("hex");
}
