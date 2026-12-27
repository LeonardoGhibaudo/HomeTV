use crate::launcher::{find_kiosk_browser, BrowserBinary};
use crate::settings::resolve_settings_path;
use serde::Serialize;
use std::env;
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

pub const STATUS_CACHE_TTL: Duration = Duration::from_secs(10);
const TCP_PROBE_TIMEOUT_MS: u64 = 300;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct SystemStatus {
    pub network_online: bool,
    pub casaos_online: bool,
    pub config_path: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct InstallerCapabilities {
    pub os: String,
    pub has_flatpak: bool,
    pub has_pkexec: bool,
    pub system_pkg_manager: Option<String>,
    pub can_install_linux_apps: bool,
    pub notes: String,
}

pub struct SystemStatusCache {
    ttl: Duration,
    entry: Mutex<Option<(Instant, SystemStatus)>>,
}

impl SystemStatusCache {
    pub fn new(ttl: Duration) -> Self {
        Self {
            ttl,
            entry: Mutex::new(None),
        }
    }

    pub fn get_or_refresh_with<F>(&self, probe: F) -> SystemStatus
    where
        F: FnOnce() -> SystemStatus,
    {
        {
            let guard = self.entry.lock().unwrap_or_else(|e| e.into_inner());
            if let Some((cached_at, status)) = guard.as_ref() {
                if cached_at.elapsed() < self.ttl {
                    return status.clone();
                }
            }
        }

        let fresh = probe();
        let mut guard = self.entry.lock().unwrap_or_else(|e| e.into_inner());
        *guard = Some((Instant::now(), fresh.clone()));
        fresh
    }
}

pub struct AppState {
    pub apps_path: PathBuf,
    pub apps_lock: Mutex<()>,
    pub settings_path: PathBuf,
    pub settings_lock: Mutex<()>,
    pub status_cache: SystemStatusCache,
    pub capabilities_cache: OnceLock<InstallerCapabilities>,
    pub browser_cache: OnceLock<Option<BrowserBinary>>,
}

impl AppState {
    pub fn new(apps_path: PathBuf) -> Self {
        let settings_path = resolve_settings_path(&apps_path);
        Self {
            apps_path,
            apps_lock: Mutex::new(()),
            settings_path,
            settings_lock: Mutex::new(()),
            status_cache: SystemStatusCache::new(STATUS_CACHE_TTL),
            capabilities_cache: OnceLock::new(),
            browser_cache: OnceLock::new(),
        }
    }

    pub fn config_path_string(&self) -> String {
        self.apps_path.to_string_lossy().into_owned()
    }

    pub fn capabilities(&self) -> &InstallerCapabilities {
        self.capabilities_cache
            .get_or_init(detect_installer_capabilities)
    }

    pub fn kiosk_browser(&self) -> Option<&BrowserBinary> {
        self.browser_cache.get_or_init(find_kiosk_browser).as_ref()
    }
}

pub fn find_in_path(binary: &str) -> Option<PathBuf> {
    if binary.trim().is_empty() {
        return None;
    }
    let candidate_path = PathBuf::from(binary);
    if candidate_path.is_absolute() && candidate_path.is_file() {
        return Some(candidate_path);
    }
    let path_var = env::var_os("PATH")?;
    for dir in env::split_paths(&path_var) {
        let candidate = dir.join(binary);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

pub fn is_effective_root() -> bool {
    #[cfg(target_os = "linux")]
    {
        if let Ok(status) = std::fs::read_to_string("/proc/self/status") {
            for line in status.lines() {
                if let Some(rest) = line.strip_prefix("Uid:") {
                    let mut parts = rest.split_whitespace();
                    let _ruid = parts.next();
                    if let Some(euid) = parts.next() {
                        return euid == "0";
                    }
                }
            }
        }
    }
    false
}

pub fn build_installer_capabilities(
    os: &str,
    has_flatpak: bool,
    has_pkexec: bool,
    is_root: bool,
    system_pkg_manager: Option<&str>,
) -> InstallerCapabilities {
    let pkg_mgr = system_pkg_manager.map(str::to_string);

    let (can_install_linux_apps, notes) = if os == "linux" {
        let has_sys_priv = (has_pkexec || is_root) && pkg_mgr.is_some();
        let can_install = has_flatpak || has_sys_priv;
        let msg = if has_flatpak && has_sys_priv {
            "Flatpak e gestore pacchetti di sistema disponibili.".to_string()
        } else if has_flatpak {
            "Flatpak disponibile per installare app Linux da Flathub.".to_string()
        } else if has_sys_priv {
            "Gestore pacchetti di sistema disponibile (Flatpak non rilevato).".to_string()
        } else if pkg_mgr.is_some() && !has_pkexec && !is_root {
            "Gestore pacchetti rilevato ma manca 'pkexec' per installare senza privilegi root; installa 'flatpak' o 'polkit'.".to_string()
        } else {
            "Nessun tool di installazione pacchetti rilevato (installa 'flatpak' per abilitare lo store Linux).".to_string()
        };
        (can_install, msg)
    } else {
        (
            false,
            format!(
                "Host {os}: l'installazione di pacchetti Linux è disponibile su Linux; i preset Web TV e i comandi locali restano attivi."
            ),
        )
    };

    InstallerCapabilities {
        os: os.to_string(),
        has_flatpak,
        has_pkexec,
        system_pkg_manager: pkg_mgr,
        can_install_linux_apps,
        notes,
    }
}

pub fn detect_installer_capabilities() -> InstallerCapabilities {
    let os = env::consts::OS;
    let has_flatpak = find_in_path("flatpak").is_some();
    let has_pkexec = find_in_path("pkexec").is_some();
    let is_root = is_effective_root();
    let system_pkg_manager = if find_in_path("apt-get").is_some() {
        Some("apt")
    } else if find_in_path("dnf").is_some() {
        Some("dnf")
    } else if find_in_path("pacman").is_some() {
        Some("pacman")
    } else {
        None
    };

    build_installer_capabilities(os, has_flatpak, has_pkexec, is_root, system_pkg_manager)
}

fn tcp_reachable(addr: &str, timeout_ms: u64) -> bool {
    addr.parse::<SocketAddr>()
        .ok()
        .map(|sock| TcpStream::connect_timeout(&sock, Duration::from_millis(timeout_ms)).is_ok())
        .unwrap_or(false)
}

pub fn probe_system_status(config_path: String, casaos_port: u16) -> SystemStatus {
    let casaos_addr = format!("127.0.0.1:{casaos_port}");
    let (casaos_online, network_online) = std::thread::scope(|s| {
        let casaos_handle = s.spawn(|| tcp_reachable(&casaos_addr, TCP_PROBE_TIMEOUT_MS));
        let dns1_handle = s.spawn(|| tcp_reachable("1.1.1.1:53", TCP_PROBE_TIMEOUT_MS));
        let dns2_handle = s.spawn(|| tcp_reachable("8.8.8.8:53", TCP_PROBE_TIMEOUT_MS));

        let casaos = casaos_handle.join().unwrap_or(false);
        let net1 = dns1_handle.join().unwrap_or(false);
        let net2 = dns2_handle.join().unwrap_or(false);
        (casaos, net1 || net2)
    });

    SystemStatus {
        network_online,
        casaos_online,
        config_path,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn status_cache_returns_cached_within_ttl_and_refreshes_after_expiry() {
        let cache = SystemStatusCache::new(Duration::from_millis(40));
        let calls = AtomicUsize::new(0);

        let s1 = cache.get_or_refresh_with(|| {
            let n = calls.fetch_add(1, Ordering::SeqCst) + 1;
            SystemStatus {
                network_online: true,
                casaos_online: n == 1,
                config_path: "/tmp/apps.json".to_string(),
            }
        });
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert!(s1.casaos_online);

        // Within TTL -> should hit cache without calling probe again
        let s2 = cache.get_or_refresh_with(|| {
            calls.fetch_add(1, Ordering::SeqCst);
            SystemStatus {
                network_online: false,
                casaos_online: false,
                config_path: "/tmp/apps.json".to_string(),
            }
        });
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert_eq!(s2, s1);

        // Wait past TTL -> should refresh
        std::thread::sleep(Duration::from_millis(55));
        let s3 = cache.get_or_refresh_with(|| {
            calls.fetch_add(1, Ordering::SeqCst);
            SystemStatus {
                network_online: false,
                casaos_online: false,
                config_path: "/tmp/apps.json".to_string(),
            }
        });
        assert_eq!(calls.load(Ordering::SeqCst), 2);
        assert!(!s3.network_online);
    }

    #[test]
    fn installer_capabilities_matrix() {
        let mac = build_installer_capabilities("macos", false, false, false, None);
        assert!(!mac.can_install_linux_apps);
        assert!(mac.notes.contains("macos"));

        let linux_flatpak = build_installer_capabilities("linux", true, false, false, Some("apt"));
        assert!(linux_flatpak.can_install_linux_apps);

        let linux_no_pkexec =
            build_installer_capabilities("linux", false, false, false, Some("apt"));
        assert!(!linux_no_pkexec.can_install_linux_apps);
        assert!(linux_no_pkexec.notes.contains("pkexec"));

        let linux_root = build_installer_capabilities("linux", false, false, true, Some("dnf"));
        assert!(linux_root.can_install_linux_apps);
    }
}
