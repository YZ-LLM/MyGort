// magnitude_serve — Ümit 2026-12-19: MyGort Studio açılınca `magnitude serve` kendiliğinden başlar.
//
// Kurallar:
//   - Magnitude zaten erişilebilirse (127.0.0.1:10100 ya da yerel magnitude.url) hiçbir şey yapılmaz;
//     kullanıcının önceden başlattığı servis çıkışta durdurulmaz.
//   - Çalışmıyorsa `magnitude` ikilisi Finder-güvenli çözücüyle (sys_path) bulunur ve arka planda,
//     ayrı süreç grubunda, çıktısı ~/.mygort/magnitude-serve.log dosyasına yönlendirilerek başlatılır.
//     Pencere açılışı beklemez (ayrı thread).
//   - `magnitude` kurulu değilse ya da başlatılamazsa yalnız log yazılır; uygulama normal açılır.
//   - Yalnız MyGort'un kendisinin başlattığı servis, uygulama kapanırken durdurulur (öksüz süreç kalmaz).
//   - Ayarlardaki magnitude.url yerel değilse (uzak sunucu) yerel servis başlatılmaz.

use parking_lot::Mutex;
use std::fs::OpenOptions;
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::time::Duration;

static OWNED: Mutex<Option<Child>> = Mutex::new(None);

fn log_line(msg: &str) {
    eprintln!("[magnitude-serve] {msg}");
    let Some(home) = std::env::var_os("HOME") else { return };
    let dir = PathBuf::from(home).join(".mygort");
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(dir.join("magnitude-serve.log")) {
        use std::io::Write;
        let _ = writeln!(f, "{msg}");
    }
}

/// SAF: ayar dosyasındaki magnitude.url (yoksa None).
pub fn configured_url_from_json(text: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(text).ok()?;
    let url = v.get("magnitude")?.get("url")?.as_str()?.trim().trim_end_matches('/');
    if url.is_empty() {
        None
    } else {
        Some(url.to_string())
    }
}

/// SAF: http(s) adresinden (host, port). Şema yoksa None.
pub fn host_port(url: &str) -> Option<(String, u16)> {
    let (scheme, rest) = url.split_once("://")?;
    let default_port = match scheme {
        "http" => 10100,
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

fn target() -> (String, u16, bool) {
    let url = std::env::var_os("HOME")
        .and_then(|h| std::fs::read_to_string(PathBuf::from(h).join(".mygort").join("config.json")).ok())
        .and_then(|t| configured_url_from_json(&t))
        .unwrap_or_else(|| "http://127.0.0.1:10100".to_string());
    match host_port(&url) {
        Some((h, p)) => {
            let local = is_local_host(&h);
            (h, p, local)
        }
        None => ("127.0.0.1".to_string(), 10100, true),
    }
}

fn spawn_serve(bin: PathBuf) -> std::io::Result<Child> {
    let log = std::env::var_os("HOME").and_then(|h| {
        let dir = PathBuf::from(h).join(".mygort");
        std::fs::create_dir_all(&dir).ok()?;
        OpenOptions::new().create(true).append(true).open(dir.join("magnitude-serve.log")).ok()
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

/// Uygulama açılışında çağrılır; bloklamaz.
pub fn start_on_launch() {
    std::thread::spawn(|| {
        let (host, port, local) = target();
        let up = local && reachable(&host, port);
        let bin = crate::sys_path::find_executable("magnitude").ok();
        match decide(local, up, bin.is_some()) {
            Decision::SkipRemote => log_line(&format!("magnitude.url yerel değil ({host}:{port}); yerel servis başlatılmadı")),
            Decision::AlreadyRunning => log_line(&format!("Magnitude zaten çalışıyor ({host}:{port}); dokunulmadı")),
            Decision::MissingBinary => log_line("magnitude bulunamadı; servis başlatılmadı"),
            Decision::Spawn => {
                let bin = bin.expect("decide checked binary");
                match spawn_serve(bin.clone()) {
                    Ok(child) => {
                        log_line(&format!("magnitude serve başlatıldı (pid {}, {})", child.id(), bin.display()));
                        *OWNED.lock() = Some(child);
                    }
                    Err(e) => log_line(&format!("magnitude serve başlatılamadı: {e}")),
                }
            }
        }
    });
}

#[cfg(unix)]
fn terminate_group(pid: u32, signal: &str) {
    let _ = Command::new("/bin/kill")
        .args([&format!("-{signal}"), "--", &format!("-{pid}")])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

/// Uygulama kapanırken: yalnız bizim başlattığımız servisi durdurur.
pub fn stop_if_owned() {
    let Some(mut child) = OWNED.lock().take() else { return };
    let pid = child.id();
    #[cfg(unix)]
    terminate_group(pid, "TERM");
    #[cfg(not(unix))]
    let _ = child.kill();
    let deadline = std::time::Instant::now() + Duration::from_secs(5);
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if std::time::Instant::now() < deadline => std::thread::sleep(Duration::from_millis(100)),
            _ => {
                #[cfg(unix)]
                terminate_group(pid, "KILL");
                let _ = child.kill();
                let _ = child.wait();
                break;
            }
        }
    }
    log_line(&format!("MyGort'un başlattığı magnitude serve durduruldu (pid {pid})"));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn skips_when_already_running() {
        assert_eq!(decide(true, true, true), Decision::AlreadyRunning);
        assert_eq!(decide(true, true, false), Decision::AlreadyRunning);
    }

    #[test]
    fn spawns_when_stopped_and_installed() {
        assert_eq!(decide(true, false, true), Decision::Spawn);
    }

    #[test]
    fn missing_binary_is_graceful() {
        assert_eq!(decide(true, false, false), Decision::MissingBinary);
    }

    #[test]
    fn remote_url_never_starts_local_service() {
        assert_eq!(decide(false, false, true), Decision::SkipRemote);
    }

    #[test]
    fn parses_configured_url_and_host_port() {
        assert_eq!(
            configured_url_from_json(r#"{"magnitude":{"url":"http://127.0.0.1:10100/"}}"#).as_deref(),
            Some("http://127.0.0.1:10100")
        );
        assert_eq!(configured_url_from_json("{}"), None);
        assert_eq!(host_port("http://127.0.0.1:10100"), Some(("127.0.0.1".into(), 10100)));
        assert_eq!(host_port("http://localhost"), Some(("localhost".into(), 10100)));
        assert_eq!(host_port("http://[::1]:10100"), Some(("[::1]".into(), 10100)));
        assert_eq!(host_port("https://mag.example.com"), Some(("mag.example.com".into(), 443)));
        assert!(is_local_host("localhost") && !is_local_host("mag.example.com"));
    }

    #[test]
    fn stop_without_owned_child_is_noop() {
        stop_if_owned();
    }
}
