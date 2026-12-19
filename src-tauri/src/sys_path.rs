// sys_path — Finder/Explorer'dan açılan paketlenmiş uygulamanın PATH'i minimaldir.
// \`node\`, \`npm\`, \`git\` vb. platforma göre farklı yerlerde (macOS: ~/.local/bin,
// /opt/homebrew/bin, nvm/volta/asdf/mise; Linux: /usr/bin + login/interactive shell;
// Windows: Program Files\nodejs + \`where\`). Bu modül executable resolution + PATH
// enrichment'i PLATFORM-FARKINDA yapar.
//
// v15.8 (2026-06-01): Cross-platform. Önceden Unix-only (sabit /opt/homebrew + zsh)
// idi → Windows/Linux paketinde node hiç bulunamıyordu, orkestratör başlamıyordu.
// v15.9 (2026-12-19): Kullanıcı bin dizinleri (~/.local/bin, ~/.magnitude/bin,
// volta/asdf/mise/fnm/nvm/nodenv/cargo) ve interactive login shell (-ilc) fallback
// eklendi; böylece ~/.zshrc içinde tanımlı node kurulumları .app paketinden bulunur.

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::OnceLock;

use parking_lot::Mutex;

/// Resolved executable cache — name → absolute path. find_executable çağrıları
/// arasında paylaşılır (process lifecycle).
static EXE_CACHE: OnceLock<Mutex<HashMap<String, PathBuf>>> = OnceLock::new();

fn cache() -> &'static Mutex<HashMap<String, PathBuf>> {
    EXE_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Verilen executable'ın absolute path'ini bul (platform-farkında). Cache: ilk
/// başarılı çözüm process lifecycle boyunca saklanır.
pub fn find_executable(name: &str) -> Result<PathBuf, String> {
    if let Some(hit) = cache().lock().get(name).cloned() {
        return Ok(hit);
    }
    if let Some(p) = platform_find(name) {
        cache().lock().insert(name.to_string(), p.clone());
        return Ok(p);
    }
    Err(format!(
        "'{name}' bulunamadı (PATH + bilinen kurulum konumları + login shell tarandı). \
         Lütfen sisteme kurun ve PATH'e ekleyin (node için nodejs.org)."
    ))
}

#[cfg(unix)]
const WHICH_MARKER: &str = "__MYGORT_WHICH__";

/// Kullanıcıya özgü yaygın bin dizinleri ($HOME altında).
#[cfg(unix)]
fn user_bin_dirs() -> Vec<PathBuf> {
    let Ok(home) = std::env::var("HOME") else {
        return Vec::new();
    };
    if home.is_empty() {
        return Vec::new();
    }
    let h = PathBuf::from(home);
    vec![
        h.join(".local/bin"),
        h.join(".magnitude/bin"),
        h.join(".volta/bin"),
        h.join(".asdf/shims"),
        h.join(".local/share/mise/shims"),
        h.join(".fnm/current/bin"),
        h.join(".nvm/current/bin"),
        h.join(".nodenv/shims"),
        h.join(".cargo/bin"),
    ]
}

#[cfg(unix)]
fn system_bin_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    #[cfg(target_os = "macos")]
    {
        dirs.push(PathBuf::from("/opt/homebrew/bin"));
        dirs.push(PathBuf::from("/opt/homebrew/sbin"));
    }
    dirs.push(PathBuf::from("/usr/local/bin"));
    dirs.push(PathBuf::from("/usr/bin"));
    dirs.push(PathBuf::from("/bin"));
    dirs
}

/// Unix (macOS + Linux + BSD): mevcut PATH → kullanıcı bin konumları → sistem bin
/// konumları → login shell (\`-lc\`) → interactive login shell (\`-ilc\`, ~/.zshrc için).
#[cfg(unix)]
fn platform_find(name: &str) -> Option<PathBuf> {
    // 1) Mevcut PATH (ör. dev / terminalden başlatma)
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let p = dir.join(name);
            if p.is_file() {
                return Some(p);
            }
        }
    }
    // 2) Kullanıcı bin dizinleri (~/.local/bin, volta, asdf, mise, fnm, nvm, vb.)
    for dir in user_bin_dirs() {
        let p = dir.join(name);
        if p.is_file() {
            return Some(p);
        }
    }
    // 3) Standart sistem konumları
    for dir in system_bin_dirs() {
        let p = dir.join(name);
        if p.is_file() {
            return Some(p);
        }
    }
    // 4) Login shell (-lc) ardından interactive login shell (-ilc) fallback.
    // macOS'ta zsh -lc yalnızca ~/.zprofile'ı okur, ~/.zshrc'yi atlar;
    // -ilc ile ~/.zshrc içindeki PATH/nvm/fnm tanımları da yakalanır.
    for flag in ["-lc", "-ilc"] {
        for shell in ["/bin/zsh", "/bin/bash", "/bin/sh"] {
            if !PathBuf::from(shell).is_file() {
                continue;
            }
            if let Some(p) = shell_which(shell, flag, name) {
                return Some(p);
            }
        }
    }
    None
}

#[cfg(unix)]
fn parse_which_output(stdout: &str) -> Option<PathBuf> {
    for line in stdout.lines().rev() {
        if let Some(rest) = line.strip_prefix(WHICH_MARKER) {
            let path = rest.trim();
            if !path.is_empty() {
                let p = PathBuf::from(path);
                if p.is_file() {
                    return Some(p);
                }
            }
        }
    }
    None
}

/// Shell ile \`command -v <name>\` çalıştırıp absolute path al (Unix).
#[cfg(unix)]
fn shell_which(shell: &str, flag: &str, name: &str) -> Option<PathBuf> {
    let script = format!(
        "p=$(command -v \"$1\" 2>/dev/null) && [ -n \"$p\" ] && printf '{WHICH_MARKER}%s\\n' \"$p\""
    );
    let out = std::process::Command::new(shell)
        .args([flag, &script, "_", name])
        .stdin(std::process::Stdio::null())
        .output()
        .ok()?;
    let stdout = String::from_utf8_lossy(&out.stdout);
    parse_which_output(&stdout)
}

/// Windows: bilinen kurulum konumları → \`where.exe <name>\`.
#[cfg(windows)]
fn platform_find(name: &str) -> Option<PathBuf> {
    let exe = if name.to_ascii_lowercase().ends_with(".exe") {
        name.to_string()
    } else {
        format!("{name}.exe")
    };
    for c in [
        format!("C:\\Program Files\\nodejs\\{exe}"),
        format!("C:\\Program Files (x86)\\nodejs\\{exe}"),
    ] {
        let p = PathBuf::from(&c);
        if p.is_file() {
            return Some(p);
        }
    }
    // \`where\` ilk eşleşmeyi döndürür (PATH + App Paths).
    if let Ok(o) = std::process::Command::new("where").arg(&exe).output() {
        if o.status.success() {
            let s = String::from_utf8_lossy(&o.stdout);
            if let Some(first) = s.lines().next() {
                let p = PathBuf::from(first.trim());
                if p.is_file() {
                    return Some(p);
                }
            }
        }
    }
    None
}

/// Spawn'lanan child process'lere geçirilecek genişletilmiş PATH (platform-farkında).
/// Çözülen executable dizinleri + mevcut kullanıcı bin konumları + sistem bin konumları
/// parent PATH'in başına tekilleştirilerek eklenir → child kendisi npm/git/magnitude
/// spawn ederken bulabilir. Ayraç Unix'te ':', Windows'ta ';'.
#[cfg(unix)]
pub fn extended_path() -> String {
    let mut parts: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let mut push_unique = |s: String| {
        if !s.is_empty() && seen.insert(s.clone()) {
            parts.push(s);
        }
    };

    // 1) Önceden çözülmüş executable'ların bulunduğu dizinler (örn. node → ~/.local/bin)
    {
        let guard = cache().lock();
        for exe in guard.values() {
            if let Some(parent) = exe.parent() {
                push_unique(parent.to_string_lossy().into_owned());
            }
        }
    }
    // 2) Diskte mevcut kullanıcı bin dizinleri
    for dir in user_bin_dirs() {
        if dir.is_dir() {
            push_unique(dir.to_string_lossy().into_owned());
        }
    }
    // 3) Standart sistem konumları
    for dir in system_bin_dirs() {
        push_unique(dir.to_string_lossy().into_owned());
    }
    // 4) Mevcut parent PATH
    if let Ok(p) = std::env::var("PATH") {
        for seg in p.split(':') {
            push_unique(seg.to_string());
        }
    }

    parts.join(":")
}

#[cfg(windows)]
pub fn extended_path() -> String {
    let extras = "C:\\Program Files\\nodejs;C:\\Program Files (x86)\\nodejs";
    match std::env::var("PATH") {
        Ok(p) if !p.is_empty() => format!("{extras};{p}"),
        _ => extras.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extended_path_prepends_common_locations() {
        let p = extended_path();
        #[cfg(target_os = "macos")]
        assert!(p.contains("/opt/homebrew/bin"));
        #[cfg(unix)]
        assert!(p.contains("/usr/bin"));
        #[cfg(windows)]
        assert!(p.contains("nodejs"));
    }

    #[cfg(unix)]
    #[test]
    fn extended_path_deduplicates_and_includes_existing_user_local_bin() {
        let p = extended_path();
        let segs: Vec<&str> = p.split(':').collect();
        let unique: HashSet<&str> = segs.iter().copied().collect();
        assert_eq!(segs.len(), unique.len(), "extended_path yinelenen segment içermemeli");
        if let Ok(home) = std::env::var("HOME") {
            let local_bin = PathBuf::from(&home).join(".local/bin");
            if local_bin.is_dir() {
                assert!(segs.contains(&local_bin.to_string_lossy().as_ref()));
            }
        }
    }

    #[cfg(unix)]
    #[test]
    fn find_executable_finds_ls() {
        // ls /usr/bin veya /bin'de garanti (POSIX).
        let p = find_executable("ls").expect("ls bulunmalı");
        assert!(p.is_file());
        assert!(p.to_string_lossy().ends_with("/ls"));
    }

    #[cfg(unix)]
    #[test]
    fn find_executable_caches_result() {
        let p1 = find_executable("ls").expect("ls bulunmalı");
        let p2 = find_executable("ls").expect("ls bulunmalı");
        assert_eq!(p1, p2);
    }

    #[cfg(unix)]
    #[test]
    fn parse_which_output_ignores_shell_banner_noise() {
        let noisy = "Welcome to zsh!\n__MYGORT_WHICH__/bin/ls\n";
        let p = parse_which_output(noisy).expect("marker satırı ayrıştırılmalı");
        assert_eq!(p, PathBuf::from("/bin/ls"));
    }

    #[test]
    fn find_executable_missing_returns_err() {
        let res = find_executable("__definitely_not_a_real_binary_xyz__");
        assert!(res.is_err());
    }
}
