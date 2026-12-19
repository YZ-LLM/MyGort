// paths — Platform-aware global config/data directory resolution.
//
// v15.8 (2026-05-30): Cross-platform Stage. Önceden `~/.mygort` her yerde
// `join(homedir(), ".mygort")` ile hardcode'du. `homedir()` zaten cross-platform
// ama `~/.mygort` Windows/Linux'ta idiomatik değil (Windows kullanıcısı
// %APPDATA%, Linux XDG bekler). Bu modül tek otorite:
//
//   - macOS: ~/.mygort (DEĞİŞMEZ — mevcut kullanıcıların config/secrets'ı korunur)
//   - Windows: %APPDATA%\MyGort
//   - Linux/diğer: $XDG_CONFIG_HOME/mygort yoksa ~/.config/mygort
//   - MYGORT_HOME env override hepsinin önünde
//   - Migration guard: eski ~/.mygort mevcutsa (herhangi platform) onu kullan —
//     önceki homedir()-tabanlı kurulumları orphan etme.
//
// resolveConfigDir() PURE — fs/process'e dokunmaz, parametrelerle çalışır →
// platform branch'leri host'tan bağımsız unit-test edilebilir. globalConfigDir()
// gerçek process/fs ile wrap eder.

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { win32 as pathWin32, posix as pathPosix } from "node:path";

export interface ResolveConfigDirParams {
  platform: NodeJS.Platform;
  env: {
    MYGORT_HOME?: string;
    APPDATA?: string;
    XDG_CONFIG_HOME?: string;
  };
  /** homedir() çıktısı — caller'dan enjekte (test için). */
  home: string;
  /** `<home>/.mygort` legacy dizini mevcut mu (migration guard). */
  legacyExists: boolean;
}

/**
 * Global config dizinini saf (side-effect'siz) çöz. Platform param'a göre
 * `path.win32` veya `path.posix` kullanır → host platform'dan bağımsız,
 * deterministik (mac'te bile win32 branch'i doğru üretir).
 */
export function resolveConfigDir(params: ResolveConfigDirParams): string {
  const { platform, env, home, legacyExists } = params;
  const p = platform === "win32" ? pathWin32 : pathPosix;

  // 1. Açık override — her şeyin önünde.
  if (env.MYGORT_HOME && env.MYGORT_HOME.trim().length > 0) {
    return env.MYGORT_HOME;
  }

  // 2. Migration guard — eski ~/.mygort varsa onu kullan (orphan etme).
  if (legacyExists) {
    return p.join(home, ".mygort");
  }

  // 3. Platform varsayılanı (fresh kurulum).
  if (platform === "darwin") {
    return p.join(home, ".mygort");
  }
  if (platform === "win32") {
    return env.APPDATA && env.APPDATA.trim().length > 0
      ? p.join(env.APPDATA, "MyGort")
      : p.join(home, ".mygort");
  }
  // linux + diğer POSIX
  return env.XDG_CONFIG_HOME && env.XDG_CONFIG_HOME.trim().length > 0
    ? p.join(env.XDG_CONFIG_HOME, "mygort")
    : p.join(home, ".config", "mygort");
}

/**
 * Gerçek process/fs ile global config dizini. Tüm modüller (config.ts,
 * logger.ts, agent-memory/store.ts, index.ts) bunu kullanır.
 */
export function globalConfigDir(): string {
  const home = homedir();
  const legacy = pathPosix.join(home, ".mygort");
  // Windows'ta legacy check için win32 join — ama existsSync her iki ayraçla
  // da çalışır; basitlik için platforma uygun join.
  const legacyPath =
    process.platform === "win32" ? pathWin32.join(home, ".mygort") : legacy;
  return resolveConfigDir({
    platform: process.platform,
    env: {
      MYGORT_HOME: process.env.MYGORT_HOME,
      APPDATA: process.env.APPDATA,
      XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
    },
    home,
    legacyExists: existsSync(legacyPath),
  });
}

/** Global config dizini altında bir dosya yolu. */
export function globalConfigFile(filename: string): string {
  const p = process.platform === "win32" ? pathWin32 : pathPosix;
  return p.join(globalConfigDir(), filename);
}
