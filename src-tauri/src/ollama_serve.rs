// Ümit 2026-12-20: MyGort Studio açılınca Ollama sunucusu (çalışmıyorsa) arka planda başlatılır. Magnitude kaldırıldı
// (2026-12-20): onun başlatıcısındaki (magnitude_serve.rs) karar kuralı ve adres yardımcıları buraya taşındı.
//
// Sunucu MyGort'un ihtiyacına göre başlatılır:
//   - OLLAMA_CONTEXT_LENGTH: ayarlardaki yerel bağlam (`local_models.n_ctx`, eski kayıtta `magnitude.n_ctx`; "auto" ya da yoksa 16384). Anthropic uyumlu uç istek
//     başına bağlam almaz; düşük bağlamda istem kesilirdi (orkestratör yüklemeden sonra denetler, yetmezse görünür hata).
//   - OLLAMA_MAX_LOADED_MODELS=1: tek yuva (16 GB'ta aynı anda tek model).
//   - OLLAMA_FLASH_ATTENTION=1 + OLLAMA_KV_CACHE_TYPE=q8_0: bağlam belleği 8 bit (Ümit 2026-12-20); bellek yarıya iner.
//   - ~/.mygort/ollama-serve.json: sunucuyu MyGort mu başlattı, hangi bağlam ve bağlam belleği türüyle. LLM önerisi hesabını
//     buna göre yapar; `restart_ollama` komutu yeni bağlam ayarıyla yeniden başlatır (yalnız MyGort'un başlattığını).
//   - OLLAMA_KEEP_ALIVE=-1: model kendiliğinden boşalmaz; boşaltmayı MyGort'un tek yuva yöneticisi yapar.
// İkili dosya önce uygulama paketinden (scripts/fetch-ollama.sh → vendor/ollama), yoksa PATH'ten aranır. Zaten çalışan sunucuya
// dokunulmaz. Yalnız MyGort'un başlattığı süreç kapanışta durdurulur.

use parking_lot::Mutex;
use std::fs::OpenOptions;
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::time::Duration;
use tauri::Manager;

static OWNED: Mutex<Option<Child>> = Mutex::new(None);
static BUNDLED: Mutex<Option<PathBuf>> = Mutex::new(None);

pub const KV_CACHE_TYPE: &str = "q8_0";

pub const DEFAULT_URL: &str = "http://127.0.0.1:11434";
pub const DEFAULT_CONTEXT: u64 = 16384;

fn log_line(msg: &str) {
    eprintln!("[ollama-serve] {msg}");
    let Some(home) = std::env::var_os("HOME") else { return };
    let dir = PathBuf::from(home).join(".mygort");
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(dir.join("ollama-serve.log")) {
        use std::io::Write;
        let _ = writeln!(f, "{msg}");
    }
}

/// Ayarlardan Ollama adresi (tek kaynak: `ollama_url`; eski kayıtta `phase8_writer.ollama_url`, orkestratörün
/// `resolveOllamaUrl` sırasıyla aynı) ve yerel bağlam (`local_models.n_ctx`; eski kayıtta `magnitude.n_ctx`).
pub fn settings_from_json(text: &str) -> (String, u64) {
    let v: serde_json::Value = serde_json::from_str(text).unwrap_or(serde_json::Value::Null);
    let clean = |u: Option<&serde_json::Value>| {
        u.and_then(|u| u.as_str())
            .map(|u| u.trim().trim_end_matches('/').to_string())
            .filter(|u| u.starts_with("http://") || u.starts_with("https://"))
    };
    let url = clean(v.get("ollama_url"))
        .or_else(|| clean(v.get("phase8_writer").and_then(|w| w.get("ollama_url"))))
        .unwrap_or_else(|| DEFAULT_URL.to_string());
    let ctx = v
        .get("local_models")
        .or_else(|| v.get("magnitude"))
        .and_then(|m| m.get("n_ctx"))
        .and_then(|n| n.as_u64())
        .filter(|n| *n >= 2048)
        .unwrap_or(DEFAULT_CONTEXT);
    (url, ctx)
}

/// SAF: http(s) adresinden (sunucu, kapı). Kapı yazılmamışsa http için Ollama'nın varsayılanı 11434, https için 443.
pub fn ollama_host_port(url: &str) -> Option<(String, u16)> {
    let (scheme, rest) = url.split_once("://")?;
    let default_port = match scheme {
        "http" => 11434,
        "https" => 443,
        _ => return None,
    };
    let authority = rest.split('/').next().unwrap_or("");
    let authority = authority.rsplit_once('@').map(|(_, h)| h).unwrap_or(authority);
    if authority.is_empty() {
        return None;
    }
    if let Some(end) = authority.strip_prefix('[') {
        let (h, tail) = end.split_once(']')?;
        let port = tail.strip_prefix(':').and_then(|p| p.parse().ok()).unwrap_or(default_port);
        return Some((format!("[{h}]"), port));
    }
    match authority.rsplit_once(':') {
        Some((h, p)) if !h.is_empty() => Some((h.to_string(), p.parse().ok()?)),
        _ => Some((authority.to_string(), default_port)),
    }
}

/// SAF: adres bu bilgisayarı mı gösteriyor.
pub fn is_local_host(host: &str) -> bool {
    matches!(host, "127.0.0.1" | "localhost" | "[::1]" | "::1" | "0.0.0.0")
}

#[derive(Debug, PartialEq, Eq)]
pub enum Decision {
    AlreadyRunning,
    Spawn,
    SkipRemote,
    MissingBinary,
}

/// SAF: başlatma kararı.
pub fn decide(local_target: bool, reachable: bool, binary_found: bool) -> Decision {
    if !local_target {
        Decision::SkipRemote
    } else if reachable {
        Decision::AlreadyRunning
    } else if !binary_found {
        Decision::MissingBinary
    } else {
        Decision::Spawn
    }
}

fn reachable(host: &str, port: u16) -> bool {
    let host = host.trim_start_matches('[').trim_end_matches(']');
    let host = if host == "localhost" { "127.0.0.1" } else { host };
    let Ok(addrs) = (host, port).to_socket_addrs() else { return false };
    addrs
        .into_iter()
        .any(|a: SocketAddr| TcpStream::connect_timeout(&a, Duration::from_millis(700)).is_ok())
}

fn bundled_binary(app: &tauri::AppHandle) -> Option<PathBuf> {
    ["../vendor/ollama/ollama", "../vendor/ollama/bin/ollama"].iter().find_map(|rel| {
        app.path()
            .resolve(rel, tauri::path::BaseDirectory::Resource)
            .ok()
            .filter(|p| p.is_file())
    })
}

fn spawn_serve(bin: PathBuf, host: &str, port: u16, ctx: u64) -> std::io::Result<Child> {
    let log = std::env::var_os("HOME").and_then(|h| {
        let dir = PathBuf::from(h).join(".mygort");
        std::fs::create_dir_all(&dir).ok()?;
        OpenOptions::new().create(true).append(true).open(dir.join("ollama-serve.log")).ok()
    });
    let (out, err) = match log {
        Some(f) => {
            let e = f.try_clone()?;
            (Stdio::from(f), Stdio::from(e))
        }
        None => (Stdio::null(), Stdio::null()),
    };
    let mut cmd = Command::new(bin);
    cmd.arg("serve")
        .env("PATH", crate::sys_path::extended_path())
        .env("OLLAMA_HOST", format!("{host}:{port}"))
        .env("OLLAMA_CONTEXT_LENGTH", ctx.to_string())
        .env("OLLAMA_MAX_LOADED_MODELS", "1")
        .env("OLLAMA_KEEP_ALIVE", "-1")
        .env("OLLAMA_FLASH_ATTENTION", "1")
        .env("OLLAMA_KV_CACHE_TYPE", KV_CACHE_TYPE)
        .stdin(Stdio::null())
        .stdout(out)
        .stderr(err);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    cmd.spawn()
}

/// SAF: durum dosyasının içeriği (LLM önerisi okur).
pub fn state_json(owned: bool, ctx: u64) -> String {
    if owned {
        format!(r#"{{"owned":true,"context":{ctx},"kv_cache_type":"{KV_CACHE_TYPE}"}}"#)
    } else {
        r#"{"owned":false}"#.to_string()
    }
}

fn write_state(owned: bool, ctx: u64) {
    let Some(home) = std::env::var_os("HOME") else { return };
    let dir = PathBuf::from(home).join(".mygort");
    if std::fs::create_dir_all(&dir).is_ok() {
        if let Err(e) = std::fs::write(dir.join("ollama-serve.json"), state_json(owned, ctx)) {
            log_line(&format!("ollama-serve.json yazılamadı: {e}"));
        }
    }
}

/// Ümit 2026-12-21: ayarlardaki "Yerel modeller" Aktif / Pasif (`local_models.enabled`). Alan yoksa Aktif.
pub fn local_models_enabled(text: &str) -> bool {
    let v: serde_json::Value = serde_json::from_str(text).unwrap_or(serde_json::Value::Null);
    v.get("local_models").and_then(|m| m.get("enabled")).and_then(|e| e.as_bool()).unwrap_or(true)
}

/// Ümit 2026-12-22: yerel modeller bu bilgisayarda çalışabilir mi (`local_models.this_computer`). Alan yoksa evet.
pub fn runs_on_this_computer(text: &str) -> bool {
    let v: serde_json::Value = serde_json::from_str(text).unwrap_or(serde_json::Value::Null);
    v.get("local_models").and_then(|m| m.get("this_computer")).and_then(|e| e.as_bool()).unwrap_or(true)
}

/// Ayar Ollama'yı burada başlatmayı kapatıyorsa nedeni.
fn start_refusal() -> Option<&'static str> {
    let text = std::env::var_os("HOME")
        .and_then(|h| std::fs::read_to_string(PathBuf::from(h).join(".mygort").join("config.json")).ok())?;
    if !local_models_enabled(&text) {
        return Some("Yerel modeller Pasif (Ayarlar → Yerel modeller); Ollama başlatılmadı");
    }
    if !runs_on_this_computer(&text) {
        return Some("Bu bilgisayarda yerel model çalıştırma kapalı (Ayarlar → Yerel modeller); Ollama başlatılmadı");
    }
    None
}

fn read_settings() -> (String, u64) {
    std::env::var_os("HOME")
        .and_then(|h| std::fs::read_to_string(PathBuf::from(h).join(".mygort").join("config.json")).ok())
        .map(|t| settings_from_json(&t))
        .unwrap_or_else(|| (DEFAULT_URL.to_string(), DEFAULT_CONTEXT))
}

/// Ayarı okur, gerekiyorsa sunucuyu başlatır, durum dosyasını yazar. Başlatılmadıysa nedeni döner.
fn start_now() -> Result<(), String> {
    if let Some(m) = start_refusal() {
        log_line(m);
        return Err(m.to_string());
    }
    let (url, ctx) = read_settings();
    let (host, port) = ollama_host_port(&url).unwrap_or(("127.0.0.1".to_string(), 11434));
    let local = is_local_host(&host);
    let up = local && reachable(&host, port);
    let bin = BUNDLED.lock().clone().or_else(|| crate::sys_path::find_executable("ollama").ok());
    let res = match decide(local, up, bin.is_some()) {
        Decision::SkipRemote => Err(format!("Ollama adresi yerel değil ({host}:{port}); yerel sunucu başlatılmadı")),
        Decision::AlreadyRunning => Err(format!(
            "Ollama MyGort dışında çalışıyor ({host}:{port}); dokunulmadı (bağlam ve bağlam belleği ayarı onun başlatılışına bağlı)"
        )),
        Decision::MissingBinary => Err("ollama bulunamadı (paket ya da PATH); sunucu başlatılmadı".to_string()),
        Decision::Spawn => {
            let bin = bin.expect("decide checked binary");
            match spawn_serve(bin.clone(), &host, port, ctx) {
                Ok(child) => {
                    log_line(&format!("ollama serve başlatıldı (pid {}, {}, bağlam {ctx}, bağlam belleği {KV_CACHE_TYPE})", child.id(), bin.display()));
                    *OWNED.lock() = Some(child);
                    write_state(true, ctx);
                    return Ok(());
                }
                Err(e) => Err(format!("ollama serve başlatılamadı: {e}")),
            }
        }
    };
    if let Err(m) = &res {
        log_line(m);
    }
    write_state(false, ctx);
    res
}

pub fn start_on_launch(app: &tauri::AppHandle) {
    *BUNDLED.lock() = bundled_binary(app);
    std::thread::spawn(|| {
        let _ = start_now();
    });
}

/// Tauri komutu: MyGort'un başlattığı Ollama'yı ayardaki yeni bağlamla yeniden başlatır (LLM önerisi ister). Dışarıda
/// açılmış sunucuya dokunmaz; görünür hata döner.
#[tauri::command]
pub async fn restart_ollama() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| {
        if OWNED.lock().is_none() {
            return start_now();
        }
        stop_if_owned();
        std::thread::sleep(Duration::from_millis(500));
        start_now()
    })
    .await
    .map_err(|e| e.to_string())?
}

pub fn stop_if_owned() {
    if let Some(mut child) = OWNED.lock().take() {
        let _ = child.kill();
        let _ = child.wait();
        log_line("MyGort'un başlattığı ollama serve durduruldu");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn start_decision() {
        assert_eq!(decide(true, true, true), Decision::AlreadyRunning);
        assert_eq!(decide(true, true, false), Decision::AlreadyRunning);
        assert_eq!(decide(true, false, true), Decision::Spawn);
        assert_eq!(decide(true, false, false), Decision::MissingBinary);
        assert_eq!(decide(false, false, true), Decision::SkipRemote);
        assert!(is_local_host("localhost") && !is_local_host("ollama.example.com"));
    }

    #[test]
    fn state_file_says_who_started_ollama() {
        assert_eq!(state_json(true, 32768), r#"{"owned":true,"context":32768,"kv_cache_type":"q8_0"}"#);
        assert_eq!(state_json(false, 32768), r#"{"owned":false}"#);
    }

    #[test]
    fn new_local_models_key_wins_over_legacy() {
        assert_eq!(settings_from_json(r#"{"local_models":{"n_ctx":8192},"magnitude":{"n_ctx":32768}}"#).1, 8192);
    }

    #[test]
    fn reads_url_and_context_from_settings() {
        assert_eq!(settings_from_json("{}"), (DEFAULT_URL.to_string(), DEFAULT_CONTEXT));
        assert_eq!(
            settings_from_json(r#"{"ollama_url":"http://127.0.0.1:11500/","magnitude":{"n_ctx":32768}}"#),
            ("http://127.0.0.1:11500".to_string(), 32768)
        );
        // eski kayıt: adres Faz 8 kod yazarı ayarında; yeni alan önce gelir
        assert_eq!(settings_from_json(r#"{"phase8_writer":{"ollama_url":"http://127.0.0.1:11600"}}"#).0, "http://127.0.0.1:11600");
        assert_eq!(
            settings_from_json(r#"{"ollama_url":"http://127.0.0.1:11500","phase8_writer":{"ollama_url":"http://127.0.0.1:11600"}}"#).0,
            "http://127.0.0.1:11500"
        );
        // "auto" ya da geçersiz bağlam → varsayılan
        assert_eq!(settings_from_json(r#"{"magnitude":{"n_ctx":"auto"}}"#).1, DEFAULT_CONTEXT);
    }

    #[test]
    fn local_models_enabled_defaults_to_active() {
        assert!(local_models_enabled("{}"));
        assert!(local_models_enabled(r#"{"local_models":{"n_ctx":8192}}"#));
        assert!(local_models_enabled(r#"{"local_models":{"enabled":true}}"#));
        assert!(!local_models_enabled(r#"{"local_models":{"enabled":false}}"#));
    }

    #[test]
    fn this_computer_defaults_to_on() {
        assert!(runs_on_this_computer("{}"));
        assert!(runs_on_this_computer(r#"{"local_models":{"enabled":true}}"#));
        assert!(!runs_on_this_computer(r#"{"local_models":{"enabled":true,"this_computer":false}}"#));
    }

    #[test]
    fn default_port_is_ollama_port() {
        assert_eq!(ollama_host_port("http://127.0.0.1:11434"), Some(("127.0.0.1".into(), 11434)));
        assert_eq!(ollama_host_port("http://localhost"), Some(("localhost".into(), 11434)));
        assert_eq!(ollama_host_port("http://localhost:9000"), Some(("localhost".into(), 9000)));
        assert_eq!(ollama_host_port("http://[::1]"), Some(("[::1]".into(), 11434)));
        assert_eq!(ollama_host_port("http://[::1]:9000"), Some(("[::1]".into(), 9000)));
    }

    #[test]
    fn stop_without_owned_child_is_noop() {
        stop_if_owned();
    }
}
