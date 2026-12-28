use crate::jellyfin::{JellyfinShelfCache, JELLYFIN_CACHE_TTL};
use crate::launcher::{find_kiosk_browser, BrowserBinary};
use crate::media_pipeline::{MediaPipelineCache, MEDIA_PIPELINE_CACHE_TTL};
use crate::overlay::{OverlayKind, OverlayShowEvent, RunningAppRegistry};
use crate::remote::RemoteServerManager;
use crate::settings::{format_host_port, normalize_casaos_host, resolve_settings_path};
use crate::telemetry::{CpuSample, NetSample, SystemInsightsCache, INSIGHTS_CACHE_TTL};
use crate::updater::{UpdateCache, UPDATE_CACHE_TTL};
use serde::Serialize;
use std::collections::HashMap;
use std::env;
use std::net::{IpAddr, SocketAddr, TcpStream, ToSocketAddrs};
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

pub const STATUS_CACHE_TTL: Duration = Duration::from_secs(4);
const TCP_PROBE_TIMEOUT_MS: u64 = 300;
const DNS_POSITIVE_TTL: Duration = Duration::from_secs(60);
const DNS_NEGATIVE_TTL: Duration = Duration::from_secs(30);
const DNS_RESOLVE_TIMEOUT_MS: u64 = 1000;
const DNS_CACHE_MAX_ENTRIES: usize = 64;
const CASA_TOKEN_TTL: Duration = Duration::from_secs(3600);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CasaAuthKey {
    pub host: String,
    pub port: u16,
    pub use_https: bool,
    pub username: String,
    pub password: String,
    pub token: String,
}

#[derive(Debug, Clone)]
pub struct CachedCasaToken {
    pub key: CasaAuthKey,
    pub access_token: String,
    pub cached_at: Instant,
}

#[derive(Debug, Clone)]
pub struct DnsCacheEntry {
    pub addrs: Vec<SocketAddr>,
    pub cached_at: Instant,
}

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

struct StatusCacheInner {
    generation: u64,
    entry: Option<(Instant, SystemStatus)>,
}

pub struct SystemStatusCache {
    ttl: Duration,
    inner: Mutex<StatusCacheInner>,
}

impl SystemStatusCache {
    pub fn new(ttl: Duration) -> Self {
        Self {
            ttl,
            inner: Mutex::new(StatusCacheInner {
                generation: 0,
                entry: None,
            }),
        }
    }

    pub fn invalidate(&self) {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        guard.generation = guard.generation.wrapping_add(1);
        guard.entry = None;
    }

    pub fn get_or_refresh_with<F>(&self, probe: F) -> SystemStatus
    where
        F: FnOnce() -> SystemStatus,
    {
        let captured_generation = {
            let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if let Some((cached_at, status)) = guard.entry.as_ref() {
                if cached_at.elapsed() < self.ttl {
                    return status.clone();
                }
            }
            guard.generation
        };

        let fresh = probe();
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if guard.generation == captured_generation {
            guard.entry = Some((Instant::now(), fresh.clone()));
        }
        fresh
    }
}

pub struct AppState {
    pub apps_path: PathBuf,
    pub apps_lock: Mutex<()>,
    pub settings_path: PathBuf,
    pub settings_lock: Mutex<()>,
    pub status_cache: SystemStatusCache,
    pub insights_cache: SystemInsightsCache,
    pub casaos_token_cache: Mutex<Option<CachedCasaToken>>,
    pub casaos_dns_cache: Mutex<HashMap<String, DnsCacheEntry>>,
    #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
    pub cpu_sample: Mutex<Option<CpuSample>>,
    #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
    pub net_sample: Mutex<Option<NetSample>>,
    pub capabilities_cache: OnceLock<InstallerCapabilities>,
    pub browser_cache: OnceLock<Option<BrowserBinary>>,
    pub update_cache: Arc<UpdateCache>,
    pub jellyfin_cache: JellyfinShelfCache,
    pub remote_manager: RemoteServerManager,
    pub running_apps: Arc<RunningAppRegistry>,
    pub allow_exit: AtomicBool,
    pub launcher_focused: Arc<AtomicBool>,
    pub overlay_visible: Arc<AtomicBool>,
    pub active_overlay_state: Mutex<OverlayShowEvent>,
    pub last_external_window: Mutex<Option<String>>,
    pub media_pipeline_cache: Arc<MediaPipelineCache>,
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
            insights_cache: SystemInsightsCache::new(INSIGHTS_CACHE_TTL),
            casaos_token_cache: Mutex::new(None),
            casaos_dns_cache: Mutex::new(HashMap::new()),
            cpu_sample: Mutex::new(None),
            net_sample: Mutex::new(None),
            capabilities_cache: OnceLock::new(),
            browser_cache: OnceLock::new(),
            update_cache: Arc::new(UpdateCache::new(UPDATE_CACHE_TTL)),
            jellyfin_cache: JellyfinShelfCache::new(JELLYFIN_CACHE_TTL),
            remote_manager: RemoteServerManager::new(),
            running_apps: Arc::new(RunningAppRegistry::new()),
            allow_exit: AtomicBool::new(false),
            launcher_focused: Arc::new(AtomicBool::new(false)),
            overlay_visible: Arc::new(AtomicBool::new(false)),
            active_overlay_state: Mutex::new(OverlayShowEvent {
                kind: OverlayKind::ControlCenter,
                audio: None,
                toast_title: None,
                toast_subtitle: None,
                toast_kind: None,
                ui_zoom: Some(100),
            }),
            last_external_window: Mutex::new(None),
            media_pipeline_cache: Arc::new(MediaPipelineCache::new(MEDIA_PIPELINE_CACHE_TTL)),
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

    pub fn get_cached_casa_token(&self, key: &CasaAuthKey) -> Option<String> {
        let mut guard = self
            .casaos_token_cache
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if let Some(entry) = guard.as_ref() {
            if &entry.key == key && entry.cached_at.elapsed() < CASA_TOKEN_TTL {
                return Some(entry.access_token.clone());
            }
        }
        *guard = None;
        None
    }

    pub fn set_cached_casa_token(&self, key: CasaAuthKey, access_token: String) {
        let mut guard = self
            .casaos_token_cache
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        *guard = Some(CachedCasaToken {
            key,
            access_token,
            cached_at: Instant::now(),
        });
    }

    pub fn invalidate_casa_token_cache(&self) {
        let mut guard = self
            .casaos_token_cache
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        *guard = None;
    }

    pub fn invalidate_all_caches(&self) {
        self.status_cache.invalidate();
        self.insights_cache.invalidate();
        self.invalidate_casa_token_cache();
        let mut dns_guard = self
            .casaos_dns_cache
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        dns_guard.clear();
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

/// Builds a `std::process::Command` with AppImage library-injection variables removed
/// (`LD_LIBRARY_PATH`, `LD_PRELOAD`) so host system binaries on Linux/Debian (e.g. `curl`,
/// `chromium`, `pactl`, `systemctl`, `openbox`) link cleanly against system libraries.
/// On Linux, also defaults `DISPLAY=:0` and `XAUTHORITY=$HOME/.Xauthority` when unset.
pub fn system_command<S: AsRef<std::ffi::OsStr>>(program: S) -> std::process::Command {
    let mut cmd = std::process::Command::new(program);
    cmd.env_remove("LD_LIBRARY_PATH").env_remove("LD_PRELOAD");
    #[cfg(target_os = "linux")]
    {
        if env::var_os("DISPLAY")
            .filter(|v| !v.is_empty())
            .is_none()
        {
            cmd.env("DISPLAY", ":0");
        }
        if env::var_os("XAUTHORITY")
            .filter(|v| !v.is_empty())
            .is_none()
        {
            if let Some(home) = env::var_os("HOME") {
                let xauth = PathBuf::from(home).join(".Xauthority");
                if xauth.is_file() {
                    cmd.env("XAUTHORITY", xauth);
                }
            }
        }
    }
    cmd
}

/// Builds a `curl` `Command` sanitized against AppImage `LD_LIBRARY_PATH`/`LD_PRELOAD` conflicts.
pub fn system_curl() -> std::process::Command {
    system_command("curl")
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

pub(crate) fn tcp_reachable(addr: &str, timeout_ms: u64) -> bool {
    addr.parse::<SocketAddr>()
        .ok()
        .map(|sock| TcpStream::connect_timeout(&sock, Duration::from_millis(timeout_ms)).is_ok())
        .unwrap_or(false)
}

pub fn resolve_host_addrs(state: Option<&AppState>, host: &str, port: u16) -> Vec<SocketAddr> {
    let clean_host = normalize_casaos_host(host);
    if let Ok(ip) = clean_host.parse::<IpAddr>() {
        return vec![SocketAddr::new(ip, port)];
    }
    if clean_host.eq_ignore_ascii_case("localhost") {
        return vec![
            SocketAddr::from(([127, 0, 0, 1], port)),
            SocketAddr::from(([0, 0, 0, 0, 0, 0, 0, 1], port)),
        ];
    }

    let cache_key = format_host_port(&clean_host, port).to_ascii_lowercase();
    if let Some(st) = state {
        let mut guard = st
            .casaos_dns_cache
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if let Some(entry) = guard.get(&cache_key) {
            let ttl = if entry.addrs.is_empty() {
                DNS_NEGATIVE_TTL
            } else {
                DNS_POSITIVE_TTL
            };
            if entry.cached_at.elapsed() < ttl {
                return entry.addrs.clone();
            }
        }
        guard.remove(&cache_key);
    }

    let lookup_target = format_host_port(&clean_host, port);
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let resolved = lookup_target
            .as_str()
            .to_socket_addrs()
            .map(|iter| iter.take(4).collect::<Vec<_>>())
            .unwrap_or_default();
        let _ = tx.send(resolved);
    });

    let addrs = rx
        .recv_timeout(Duration::from_millis(DNS_RESOLVE_TIMEOUT_MS))
        .unwrap_or_default();

    if let Some(st) = state {
        let mut guard = st
            .casaos_dns_cache
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if guard.len() >= DNS_CACHE_MAX_ENTRIES {
            guard.clear();
        }
        guard.insert(
            cache_key,
            DnsCacheEntry {
                addrs: addrs.clone(),
                cached_at: Instant::now(),
            },
        );
    }

    addrs
}

pub fn probe_host_tcp(state: Option<&AppState>, host: &str, port: u16, timeout_ms: u64) -> bool {
    let addrs = resolve_host_addrs(state, host, port);
    let timeout = Duration::from_millis(timeout_ms);
    addrs
        .into_iter()
        .take(2)
        .any(|sock| TcpStream::connect_timeout(&sock, timeout).is_ok())
}

#[allow(dead_code)]
pub fn probe_system_status(config_path: String, casaos_port: u16) -> SystemStatus {
    probe_system_status_for_host(None, config_path, "127.0.0.1", casaos_port)
}

pub fn probe_system_status_for_host(
    state: Option<&AppState>,
    config_path: String,
    casaos_host: &str,
    casaos_port: u16,
) -> SystemStatus {
    let (casaos_online, network_online) = std::thread::scope(|s| {
        let casaos_handle =
            s.spawn(|| probe_host_tcp(state, casaos_host, casaos_port, TCP_PROBE_TIMEOUT_MS));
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

    #[test]
    fn status_cache_invalidate_rejects_stale_in_flight_probe() {
        let cache = std::sync::Arc::new(SystemStatusCache::new(Duration::from_secs(30)));
        let (started_tx, started_rx) = std::sync::mpsc::channel();
        let (proceed_tx, proceed_rx) = std::sync::mpsc::channel();

        let cache_bg = std::sync::Arc::clone(&cache);
        let handle = std::thread::spawn(move || {
            cache_bg.get_or_refresh_with(|| {
                started_tx.send(()).unwrap();
                proceed_rx.recv().unwrap();
                SystemStatus {
                    network_online: false,
                    casaos_online: false,
                    config_path: "/stale".to_string(),
                }
            })
        });

        // Wait until the slow probe has captured generation and is in flight
        started_rx.recv().unwrap();
        // Invalidate while the probe is still running
        cache.invalidate();
        // Let the stale probe finish and attempt to store
        proceed_tx.send(()).unwrap();
        let returned_from_bg = handle.join().unwrap();
        assert_eq!(returned_from_bg.config_path, "/stale");

        // Cache must remain unpoisoned so the next call runs a fresh probe
        let fresh_calls = AtomicUsize::new(0);
        let next = cache.get_or_refresh_with(|| {
            fresh_calls.fetch_add(1, Ordering::SeqCst);
            SystemStatus {
                network_online: true,
                casaos_online: true,
                config_path: "/fresh".to_string(),
            }
        });
        assert_eq!(fresh_calls.load(Ordering::SeqCst), 1);
        assert_eq!(next.config_path, "/fresh");
        assert!(next.casaos_online);

        // And a second stale in-flight probe must not overwrite the fresh cached value
        let (started_tx2, started_rx2) = std::sync::mpsc::channel();
        let (proceed_tx2, proceed_rx2) = std::sync::mpsc::channel();
        cache.invalidate();
        let cache_bg2 = std::sync::Arc::clone(&cache);
        let handle2 = std::thread::spawn(move || {
            cache_bg2.get_or_refresh_with(|| {
                started_tx2.send(()).unwrap();
                proceed_rx2.recv().unwrap();
                SystemStatus {
                    network_online: false,
                    casaos_online: false,
                    config_path: "/stale-2".to_string(),
                }
            })
        });

        started_rx2.recv().unwrap();
        cache.invalidate();
        let newer = cache.get_or_refresh_with(|| SystemStatus {
            network_online: true,
            casaos_online: true,
            config_path: "/newer".to_string(),
        });
        assert_eq!(newer.config_path, "/newer");

        proceed_tx2.send(()).unwrap();
        let _ = handle2.join().unwrap();

        let cached_after = cache.get_or_refresh_with(|| {
            panic!("newer cached entry must not be overwritten by stale in-flight probe")
        });
        assert_eq!(cached_after.config_path, "/newer");
    }

    #[test]
    fn casaos_token_cache_keys_by_full_connection_tuple_and_invalidates() {
        let state = AppState::new(PathBuf::from("/tmp/hometv_token_test/apps.json"));
        let key1 = CasaAuthKey {
            host: "127.0.0.1".to_string(),
            port: 80,
            use_https: false,
            username: "admin".to_string(),
            password: "pw1".to_string(),
            token: String::new(),
        };
        let mut key2 = key1.clone();
        key2.password = "pw2".to_string();

        assert!(state.get_cached_casa_token(&key1).is_none());
        state.set_cached_casa_token(key1.clone(), "tok-a".to_string());
        assert_eq!(state.get_cached_casa_token(&key1).as_deref(), Some("tok-a"));
        // Different password invalidates mismatch
        assert!(state.get_cached_casa_token(&key2).is_none());

        state.set_cached_casa_token(key1.clone(), "tok-b".to_string());
        state.invalidate_all_caches();
        assert!(state.get_cached_casa_token(&key1).is_none());
    }

    #[test]
    fn resolve_host_addrs_handles_ip_literals_localhost_and_dns_cache() {
        let state = AppState::new(PathBuf::from("/tmp/hometv_dns_test/apps.json"));

        let v4 = resolve_host_addrs(Some(&state), "127.0.0.1", 8080);
        assert_eq!(v4, vec!["127.0.0.1:8080".parse::<SocketAddr>().unwrap()]);

        let v6 = resolve_host_addrs(Some(&state), "::1", 8080);
        assert_eq!(v6, vec!["[::1]:8080".parse::<SocketAddr>().unwrap()]);

        let lh = resolve_host_addrs(Some(&state), "localhost", 80);
        assert!(!lh.is_empty());

        // Pre-seed DNS cache and verify cached lookup avoids real DNS
        {
            let mut guard = state.casaos_dns_cache.lock().unwrap();
            guard.insert(
                "casaos.local:80".to_string(),
                DnsCacheEntry {
                    addrs: vec!["192.168.1.50:80".parse().unwrap()],
                    cached_at: Instant::now(),
                },
            );
        }
        let cached = resolve_host_addrs(Some(&state), "casaos.local", 80);
        assert_eq!(cached, vec!["192.168.1.50:80".parse::<SocketAddr>().unwrap()]);

        state.invalidate_all_caches();
        assert!(state.casaos_dns_cache.lock().unwrap().is_empty());
    }

    #[test]
    fn system_curl_removes_ld_library_path_and_ld_preload() {
        let cmd = system_curl();
        let envs: Vec<_> = cmd.get_envs().collect();
        assert!(envs
            .iter()
            .any(|(k, v)| k == &"LD_LIBRARY_PATH" && v.is_none()));
        assert!(envs.iter().any(|(k, v)| k == &"LD_PRELOAD" && v.is_none()));
    }
}
