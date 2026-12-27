use crate::system::system_curl;
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::env;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering as AtomicOrdering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub const DEFAULT_UPDATE_REPO: &str = "LeonardoGhibaudo/HomeTV";
pub const UPDATE_CACHE_TTL: Duration = Duration::from_secs(60 * 30); // 30 min cache for auto checks
const MIN_VALID_APPIMAGE_BYTES: u64 = 1024 * 1024; // 1 MiB minimum sanity floor
const ELF_MAGIC: [u8; 4] = [0x7F, b'E', b'L', b'F'];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub release_name: String,
    pub release_notes: String,
    pub release_url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub published_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asset_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub download_url: Option<String>,
    pub asset_size_bytes: u64,
    pub can_self_update: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub self_update_note: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct UpdateProgressEvent {
    pub stage: String, // "downloading" | "verifying" | "replacing" | "restarting" | "error"
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: u8,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct UpdateInstallResult {
    pub installed_version: String,
    pub target_path: String,
    pub restarting: bool,
    pub message: String,
}

pub struct UpdateCache {
    ttl: Duration,
    entry: Mutex<Option<(Instant, UpdateInfo)>>,
    pub install_in_flight: AtomicBool,
}

impl UpdateCache {
    pub fn new(ttl: Duration) -> Self {
        Self {
            ttl,
            entry: Mutex::new(None),
            install_in_flight: AtomicBool::new(false),
        }
    }

    pub fn get_cached(&self) -> Option<UpdateInfo> {
        let guard = self.entry.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((ts, info)) = guard.as_ref() {
            if ts.elapsed() < self.ttl {
                return Some(info.clone());
            }
        }
        None
    }

    pub fn set_cached(&self, info: UpdateInfo) {
        let mut guard = self.entry.lock().unwrap_or_else(|e| e.into_inner());
        *guard = Some((Instant::now(), info));
    }
}

#[derive(Debug, Deserialize)]
struct GithubAsset {
    name: String,
    browser_download_url: String,
    #[serde(default)]
    size: u64,
}

#[derive(Debug, Deserialize)]
struct GithubRelease {
    tag_name: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    html_url: Option<String>,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    assets: Vec<GithubAsset>,
}

pub fn current_app_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

pub fn update_repo_slug() -> String {
    env::var("HOMETV_UPDATE_REPO")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && s.contains('/') && !s.contains(char::is_whitespace))
        .unwrap_or_else(|| DEFAULT_UPDATE_REPO.to_string())
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Semver {
    major: u64,
    minor: u64,
    patch: u64,
    prerelease: Option<String>,
}

fn parse_semver(raw: &str) -> Option<Semver> {
    let trimmed = raw.trim();
    let stripped = trimmed
        .strip_prefix('v')
        .or_else(|| trimmed.strip_prefix('V'))
        .unwrap_or(trimmed);

    // Strip build metadata (+...)
    let without_build = stripped.split('+').next().unwrap_or(stripped);
    let (core, pre) = match without_build.split_once('-') {
        Some((c, p)) => (c, Some(p.to_string()).filter(|s| !s.is_empty())),
        None => (without_build, None),
    };

    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;

    Some(Semver {
        major,
        minor,
        patch,
        prerelease: pre,
    })
}

pub fn compare_semver(current: &str, latest: &str) -> Ordering {
    match (parse_semver(current), parse_semver(latest)) {
        (Some(a), Some(b)) => {
            let core_ord = (a.major, a.minor, a.patch).cmp(&(b.major, b.minor, b.patch));
            if core_ord != Ordering::Equal {
                return core_ord;
            }
            // Release > prerelease
            match (&a.prerelease, &b.prerelease) {
                (None, None) => Ordering::Equal,
                (None, Some(_)) => Ordering::Greater,
                (Some(_), None) => Ordering::Less,
                (Some(pa), Some(pb)) => pa.cmp(pb),
            }
        }
        _ => current.trim().cmp(latest.trim()),
    }
}

pub fn is_newer_version(current: &str, latest: &str) -> bool {
    compare_semver(current, latest) == Ordering::Less
}

/// Detect the target AppImage path to safely replace on Linux.
/// Priority:
/// 1. `HOMETV_APPIMAGE_PATH` env var (explicit override)
/// 2. `APPIMAGE` env var (set automatically by the Linux AppImage runtime)
/// 3. `$HOME/launcher.AppImage` or `/home/poro/launcher.AppImage` if present on Linux
pub fn resolve_appimage_target() -> (Option<PathBuf>, Option<String>) {
    if let Ok(explicit) = env::var("HOMETV_APPIMAGE_PATH") {
        let p = PathBuf::from(explicit.trim());
        if !p.as_os_str().is_empty() {
            return (Some(p), None);
        }
    }

    if let Ok(appimage_env) = env::var("APPIMAGE") {
        let p = PathBuf::from(appimage_env.trim());
        if !p.as_os_str().is_empty() {
            return (Some(p), None);
        }
    }

    #[cfg(target_os = "linux")]
    {
        if let Ok(home) = env::var("HOME") {
            let candidate = PathBuf::from(home).join("launcher.AppImage");
            if candidate.is_file() {
                return (Some(candidate), None);
            }
        }
        let default_poro = PathBuf::from("/home/poro/launcher.AppImage");
        if default_poro.is_file() {
            return (Some(default_poro), None);
        }
        return (
            None,
            Some(
                "Esecuzione non da AppImage (es. pacchetto .deb o dev). Imposta HOMETV_APPIMAGE_PATH oppure aggiorna con apt."
                    .to_string(),
            ),
        );
    }

    #[cfg(not(target_os = "linux"))]
    {
        (
            None,
            Some(
                "L'auto-aggiornamento .AppImage è attivo sull'host Linux (su questo sistema puoi comunque verificare le nuove release)."
                    .to_string(),
            ),
        )
    }
}

fn select_appimage_asset<'a>(assets: &'a [GithubAsset], arch: &str) -> Option<&'a GithubAsset> {
    let appimages: Vec<&GithubAsset> = assets
        .iter()
        .filter(|a| a.name.to_ascii_lowercase().ends_with(".appimage"))
        .collect();

    if appimages.is_empty() {
        return None;
    }

    let arch_hints: &[&str] = match arch {
        "x86_64" => &["amd64", "x86_64", "x64"],
        "aarch64" => &["aarch64", "arm64"],
        _ => &[],
    };

    if !arch_hints.is_empty() {
        if let Some(matched) = appimages.iter().find(|a| {
            let lower = a.name.to_ascii_lowercase();
            arch_hints.iter().any(|h| lower.contains(h))
        }) {
            return Some(*matched);
        }
    }

    Some(appimages[0])
}

pub fn parse_github_release_json(
    raw_json: &str,
    current_version: &str,
    arch: &str,
    target_path: Option<PathBuf>,
    self_update_note: Option<String>,
) -> Result<UpdateInfo, String> {
    let release: GithubRelease = serde_json::from_str(raw_json)
        .map_err(|e| format!("Risposta GitHub Releases non valida: {e}"))?;

    let latest_clean = release
        .tag_name
        .trim()
        .trim_start_matches(['v', 'V'])
        .to_string();

    if latest_clean.is_empty() {
        return Err("Tag versione mancante nella risposta GitHub.".to_string());
    }

    let update_available = is_newer_version(current_version, &latest_clean);
    let selected_asset = select_appimage_asset(&release.assets, arch);

    let (asset_name, download_url, asset_size_bytes) = match selected_asset {
        Some(asset) => (
            Some(asset.name.clone()),
            Some(asset.browser_download_url.clone()),
            asset.size,
        ),
        None => (None, None, 0),
    };

    let (can_self_update, note) = match (&target_path, download_url.as_deref()) {
        (Some(_), Some(url)) if is_safe_download_url(url) => (true, None),
        (Some(_), _) => (
            false,
            Some("Nessun file .AppImage trovato negli asset della release GitHub.".to_string()),
        ),
        (None, _) => (false, self_update_note),
    };

    let release_notes = release
        .body
        .unwrap_or_default()
        .trim()
        .chars()
        .take(2400)
        .collect::<String>();

    Ok(UpdateInfo {
        current_version: current_version.to_string(),
        latest_version: latest_clean,
        update_available,
        release_name: release
            .name
            .filter(|n| !n.trim().is_empty())
            .unwrap_or_else(|| release.tag_name.clone()),
        release_notes,
        release_url: release.html_url.unwrap_or_else(|| {
            format!(
                "https://github.com/{}/releases/latest",
                update_repo_slug()
            )
        }),
        published_at: release.published_at,
        asset_name,
        download_url,
        asset_size_bytes,
        can_self_update,
        target_path: target_path.map(|p| p.to_string_lossy().into_owned()),
        self_update_note: note,
    })
}

pub fn is_safe_download_url(url: &str) -> bool {
    let trimmed = url.trim();
    if !trimmed.starts_with("https://") {
        return false;
    }
    // Restrict downloads strictly to official GitHub release hosts
    let rest = &trimmed["https://".len()..];
    let host = rest.split('/').next().unwrap_or("");
    matches!(
        host,
        "github.com"
            | "objects.githubusercontent.com"
            | "release-assets.githubusercontent.com"
            | "api.github.com"
    )
}

pub fn check_for_update_blocking(cache: &UpdateCache, force: bool) -> Result<UpdateInfo, String> {
    if !force {
        if let Some(cached) = cache.get_cached() {
            return Ok(cached);
        }
    }

    let repo = update_repo_slug();
    let api_url = format!("https://api.github.com/repos/{repo}/releases/latest");
    let ua = format!("HomeTV-Updater/{}", current_app_version());

    let output = system_curl()
        .args([
            "-fsSL",
            "--connect-timeout",
            "8",
            "--max-time",
            "15",
            "-H",
            "Accept: application/vnd.github+json",
            "-H",
            &format!("User-Agent: {ua}"),
            &api_url,
        ])
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("Impossibile eseguire curl per verificare aggiornamenti: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!(
            "Controllo aggiornamenti GitHub fallito: {}",
            stderr.trim()
        ));
    }

    let body = String::from_utf8(output.stdout)
        .map_err(|e| format!("Risposta GitHub non UTF-8: {e}"))?;

    let (target_path, note) = resolve_appimage_target();
    let info = parse_github_release_json(
        &body,
        current_app_version(),
        env::consts::ARCH,
        target_path,
        note,
    )?;

    cache.set_cached(info.clone());
    Ok(info)
}

pub fn temp_update_path(target: &Path) -> PathBuf {
    let mut name = target.as_os_str().to_os_string();
    name.push(".new");
    PathBuf::from(name)
}

/// Validates that a downloaded `.AppImage` file is a non-empty ELF binary and matches expected size.
pub fn verify_downloaded_appimage(
    path: &Path,
    expected_size: u64,
    min_bytes: u64,
) -> Result<u64, String> {
    let meta = fs::metadata(path)
        .map_err(|e| format!("File scaricato non trovato ({}): {e}", path.display()))?;
    let actual_size = meta.len();

    if actual_size < min_bytes {
        return Err(format!(
            "File scaricato troppo piccolo ({actual_size} byte): download incompleto."
        ));
    }

    if expected_size > 0 && actual_size != expected_size {
        return Err(format!(
            "Dimensione file non corrispondente (attesi {expected_size} byte, scaricati {actual_size} byte)."
        ));
    }

    let mut file = File::open(path)
        .map_err(|e| format!("Impossibile leggere il file scaricato: {e}"))?;
    let mut magic = [0u8; 4];
    file.read_exact(&mut magic)
        .map_err(|e| format!("Impossibile verificare intestazione binaria: {e}"))?;

    if magic != ELF_MAGIC {
        return Err(
            "Il file scaricato non è un eseguibile Linux ELF/AppImage valido.".to_string(),
        );
    }

    Ok(actual_size)
}

/// Atomically replaces `target_path` with `temp_path` after setting `chmod +x` (0o755).
/// On ext4/same-filesystem, `fs::rename` safely replaces the directory entry while the
/// currently running AppImage keeps its open inode until exit, never corrupting the running binary
/// or touching `~/.config/com.hometv.launcher/` (`apps.json`, `settings.json`).
pub fn apply_staged_appimage(temp_path: &Path, target_path: &Path) -> Result<(), String> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let perms = fs::Permissions::from_mode(0o755);
        fs::set_permissions(temp_path, perms)
            .map_err(|e| format!("Impossibile impostare permessi eseguibili (chmod +x): {e}"))?;
    }

    fs::rename(temp_path, target_path).map_err(|e| {
        format!(
            "Impossibile sostituire {} con {}: {e}",
            target_path.display(),
            temp_path.display()
        )
    })
}

pub fn build_detached_restart_command(target_path: &Path) -> Command {
    let display = env::var("DISPLAY")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| ":0".to_string());

    let mut cmd = crate::system::system_command("sh");
    cmd.arg("-c")
        .arg("sleep 1.2; exec \"$1\"")
        .arg("hometv-restart")
        .arg(target_path)
        .env("DISPLAY", display)
        .env_remove("APPIMAGE")
        .env_remove("APPDIR")
        .env_remove("ARGV0")
        .env_remove("OWD")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // Put the restarter in its own process group so exiting HomeTV never terminates it
        cmd.process_group(0);
    }

    cmd
}

/// Spawns a detached shell helper that waits briefly for the current AppImage FUSE mount
/// to exit cleanly and then `exec`s the newly replaced AppImage on the current `DISPLAY` (default `:0`).
/// When the HomeTV watchdog is active, skips spawning a duplicate process so the watchdog
/// cleanly relaunches via `.restart-pending`.
pub fn spawn_detached_restart(target_path: &Path) -> Result<(), String> {
    if crate::resilience::is_watchdog_running() {
        return Ok(());
    }

    let mut cmd = build_detached_restart_command(target_path);
    cmd.spawn()
        .map_err(|e| format!("Impossibile programmare il riavvio automatico: {e}"))?;
    Ok(())
}

pub fn install_update_blocking<F>(
    cache: &Arc<UpdateCache>,
    on_progress: F,
) -> Result<UpdateInstallResult, String>
where
    F: Fn(UpdateProgressEvent) + Send + Sync + 'static,
{
    if cache
        .install_in_flight
        .compare_exchange(false, true, AtomicOrdering::SeqCst, AtomicOrdering::SeqCst)
        .is_err()
    {
        return Err("Un aggiornamento è già in corso.".to_string());
    }

    struct ResetFlag<'a>(&'a AtomicBool);
    impl Drop for ResetFlag<'_> {
        fn drop(&mut self) {
            self.0.store(false, AtomicOrdering::SeqCst);
        }
    }
    let _reset_guard = ResetFlag(&cache.install_in_flight);

    let info = check_for_update_blocking(cache, true)?;
    if !info.update_available {
        return Err(format!(
            "HomeTV è già aggiornato alla versione v{}.",
            info.current_version
        ));
    }

    let download_url = info
        .download_url
        .clone()
        .filter(|u| is_safe_download_url(u))
        .ok_or_else(|| {
            "URL di download .AppImage non valido o non presente nella release GitHub.".to_string()
        })?;

    let target_str = info.target_path.clone().ok_or_else(|| {
        info.self_update_note.clone().unwrap_or_else(|| {
            "Percorso AppImage non rilevato su questo sistema.".to_string()
        })
    })?;
    let target_path = PathBuf::from(&target_str);
    let temp_path = temp_update_path(&target_path);

    // Ensure target parent directory exists and is writable
    if let Some(parent) = target_path.parent() {
        if !parent.exists() {
            return Err(format!(
                "La cartella di destinazione {} non esiste.",
                parent.display()
            ));
        }
    }

    // Remove any stale partial download first
    let _ = fs::remove_file(&temp_path);

    let total_bytes = info.asset_size_bytes;
    on_progress(UpdateProgressEvent {
        stage: "downloading".to_string(),
        downloaded_bytes: 0,
        total_bytes,
        percent: 0,
        message: format!("Download di HomeTV v{} in corso...", info.latest_version),
    });

    // Stream directly to disk with curl (~3 MB RAM footprint, never buffers 80 MB in Rust heap)
    let mut child = system_curl()
        .args([
            "-fSL",
            "--connect-timeout",
            "15",
            "--max-time",
            "600",
            "-o",
        ])
        .arg(&temp_path)
        .arg(&download_url)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Impossibile avviare curl per il download: {e}"))?;

    // Lightweight stat-based progress loop while curl streams directly to disk
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                if !status.success() {
                    let mut stderr_buf = String::new();
                    if let Some(mut err_pipe) = child.stderr.take() {
                        let _ = err_pipe.read_to_string(&mut stderr_buf);
                    }
                    let _ = fs::remove_file(&temp_path);
                    let detail = stderr_buf.trim();
                    let msg = if detail.is_empty() {
                        format!("Download fallito (codice uscita {}).", status)
                    } else {
                        format!("Download fallito: {detail}")
                    };
                    on_progress(UpdateProgressEvent {
                        stage: "error".to_string(),
                        downloaded_bytes: 0,
                        total_bytes,
                        percent: 0,
                        message: msg.clone(),
                    });
                    return Err(msg);
                }
                break;
            }
            Ok(None) => {
                let downloaded = fs::metadata(&temp_path).map(|m| m.len()).unwrap_or(0);
                let pct = if total_bytes > 0 {
                    ((downloaded.saturating_mul(100)) / total_bytes).min(99) as u8
                } else {
                    0
                };
                on_progress(UpdateProgressEvent {
                    stage: "downloading".to_string(),
                    downloaded_bytes: downloaded,
                    total_bytes,
                    percent: pct,
                    message: format!("Download di HomeTV v{} ({pct}%)...", info.latest_version),
                });
                std::thread::sleep(Duration::from_millis(350));
            }
            Err(e) => {
                let _ = child.kill();
                let _ = fs::remove_file(&temp_path);
                return Err(format!("Errore monitoraggio download: {e}"));
            }
        }
    }

    // Verify integrity (ELF magic + exact expected size)
    on_progress(UpdateProgressEvent {
        stage: "verifying".to_string(),
        downloaded_bytes: total_bytes,
        total_bytes,
        percent: 99,
        message: "Verifica integrità file .AppImage...".to_string(),
    });

    if let Err(err) = verify_downloaded_appimage(&temp_path, total_bytes, MIN_VALID_APPIMAGE_BYTES)
    {
        let _ = fs::remove_file(&temp_path);
        on_progress(UpdateProgressEvent {
            stage: "error".to_string(),
            downloaded_bytes: 0,
            total_bytes,
            percent: 0,
            message: err.clone(),
        });
        return Err(err);
    }

    // Atomic replacement + chmod +x
    on_progress(UpdateProgressEvent {
        stage: "replacing".to_string(),
        downloaded_bytes: total_bytes,
        total_bytes,
        percent: 100,
        message: "Sostituzione sicura e permessi di esecuzione...".to_string(),
    });

    if let Err(err) = apply_staged_appimage(&temp_path, &target_path) {
        let _ = fs::remove_file(&temp_path);
        on_progress(UpdateProgressEvent {
            stage: "error".to_string(),
            downloaded_bytes: 0,
            total_bytes,
            percent: 0,
            message: err.clone(),
        });
        return Err(err);
    }

    // Schedule detached restart on current DISPLAY (:0)
    on_progress(UpdateProgressEvent {
        stage: "restarting".to_string(),
        downloaded_bytes: total_bytes,
        total_bytes,
        percent: 100,
        message: format!(
            "Aggiornato a v{}! Riavvio di HomeTV in corso...",
            info.latest_version
        ),
    });

    if let Err(err) = crate::resilience::mark_restart_in_progress() {
        on_progress(UpdateProgressEvent {
            stage: "error".to_string(),
            downloaded_bytes: 0,
            total_bytes,
            percent: 0,
            message: err.clone(),
        });
        return Err(err);
    }

    if let Err(err) = spawn_detached_restart(&target_path) {
        crate::resilience::clear_restart_sentinel();
        on_progress(UpdateProgressEvent {
            stage: "error".to_string(),
            downloaded_bytes: 0,
            total_bytes,
            percent: 0,
            message: err.clone(),
        });
        return Err(err);
    }

    Ok(UpdateInstallResult {
        installed_version: info.latest_version,
        target_path: target_str,
        restarting: true,
        message: "Aggiornamento completato. Riavvio in corso...".to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn unique_temp_dir(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("hometv_updater_test_{name}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn semver_comparison_handles_v_prefix_and_prereleases() {
        assert!(is_newer_version("0.2.0", "0.2.1"));
        assert!(is_newer_version("0.2.0", "v0.10.0"));
        assert!(is_newer_version("0.2.0-beta.1", "0.2.0"));
        assert!(!is_newer_version("0.2.0", "0.2.0"));
        assert!(!is_newer_version("0.2.0", "v0.2.0"));
        assert!(!is_newer_version("0.3.0", "0.2.9"));
    }

    #[test]
    fn parse_github_release_selects_matching_arch_appimage() {
        let sample = r#"{
            "tag_name": "v0.3.0",
            "name": "HomeTV v0.3.0",
            "body": "Auto-updater and improvements",
            "html_url": "https://github.com/LeonardoGhibaudo/HomeTV/releases/tag/v0.3.0",
            "published_at": "2026-12-27T18:00:00Z",
            "assets": [
                {
                    "name": "HomeTV_0.3.0_amd64.deb",
                    "browser_download_url": "https://github.com/LeonardoGhibaudo/HomeTV/releases/download/v0.3.0/HomeTV_0.3.0_amd64.deb",
                    "size": 3100000
                },
                {
                    "name": "HomeTV_0.3.0_aarch64.AppImage",
                    "browser_download_url": "https://github.com/LeonardoGhibaudo/HomeTV/releases/download/v0.3.0/HomeTV_0.3.0_aarch64.AppImage",
                    "size": 79000000
                },
                {
                    "name": "HomeTV_0.3.0_amd64.AppImage",
                    "browser_download_url": "https://github.com/LeonardoGhibaudo/HomeTV/releases/download/v0.3.0/HomeTV_0.3.0_amd64.AppImage",
                    "size": 81500000
                }
            ]
        }"#;

        let info = parse_github_release_json(
            sample,
            "0.2.0",
            "x86_64",
            Some(PathBuf::from("/home/poro/launcher.AppImage")),
            None,
        )
        .expect("parses release");

        assert!(info.update_available);
        assert_eq!(info.latest_version, "0.3.0");
        assert_eq!(info.asset_name.as_deref(), Some("HomeTV_0.3.0_amd64.AppImage"));
        assert_eq!(info.asset_size_bytes, 81500000);
        assert!(info.can_self_update);
        assert_eq!(info.target_path.as_deref(), Some("/home/poro/launcher.AppImage"));

        // Same version -> update_available is false
        let same = parse_github_release_json(
            sample,
            "0.3.0",
            "x86_64",
            Some(PathBuf::from("/home/poro/launcher.AppImage")),
            None,
        )
        .unwrap();
        assert!(!same.update_available);
    }

    #[test]
    fn safe_download_url_only_allows_official_github_https_hosts() {
        assert!(is_safe_download_url(
            "https://github.com/LeonardoGhibaudo/HomeTV/releases/download/v0.3.0/HomeTV.AppImage"
        ));
        assert!(is_safe_download_url(
            "https://objects.githubusercontent.com/github-production-release-asset/123"
        ));
        assert!(!is_safe_download_url("http://github.com/evil.AppImage"));
        assert!(!is_safe_download_url("https://evil.example.com/HomeTV.AppImage"));
        assert!(!is_safe_download_url("file:///etc/passwd"));
    }

    #[test]
    fn verify_and_atomic_apply_staged_appimage_sets_executable_permissions() {
        let dir = unique_temp_dir("atomic_replace");
        let target = dir.join("launcher.AppImage");
        let staged = temp_update_path(&target);
        assert_eq!(staged, dir.join("launcher.AppImage.new"));

        // Existing binary
        fs::write(&target, b"\x7fELF-old-binary").unwrap();

        // Reject non-ELF file (e.g. HTML error page)
        fs::write(&staged, b"<html>404 Not Found</html>").unwrap();
        assert!(verify_downloaded_appimage(&staged, 0, 8).is_err());

        // Write valid ELF payload
        let payload = b"\x7fELF-new-appimage-v0.3.0-payload";
        fs::write(&staged, payload).unwrap();

        // Reject size mismatch
        assert!(verify_downloaded_appimage(&staged, 999, 8).is_err());

        // Accept valid ELF + matching size
        let size = verify_downloaded_appimage(&staged, payload.len() as u64, 8).unwrap();
        assert_eq!(size, payload.len() as u64);

        // Atomically replace & chmod +x
        apply_staged_appimage(&staged, &target).unwrap();
        assert!(!staged.exists());
        assert_eq!(fs::read(&target).unwrap(), payload);

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&target).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o755);
        }

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn detached_restart_command_strips_appimage_and_ld_env() {
        let cmd = build_detached_restart_command(Path::new("/home/poro/launcher.AppImage"));
        let envs: Vec<_> = cmd.get_envs().collect();
        for removed in [
            "LD_LIBRARY_PATH",
            "LD_PRELOAD",
            "APPIMAGE",
            "APPDIR",
            "ARGV0",
            "OWD",
        ] {
            assert!(
                envs.iter().any(|(k, v)| k == &removed && v.is_none()),
                "expected {removed} to be stripped from restart command"
            );
        }
        assert!(envs.iter().any(|(k, v)| k == &"DISPLAY" && v.is_some()));
    }
}
