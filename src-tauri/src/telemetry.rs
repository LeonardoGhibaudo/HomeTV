use crate::apps::{AppEntry, AppType};
use crate::settings::{format_host_port, normalize_casaos_host};
use crate::system::{find_in_path, probe_host_tcp, tcp_reachable, AppState};
use serde::Serialize;
use std::collections::HashMap;
use std::io::Read;
use std::process::Stdio;
use std::sync::Mutex;
use std::time::{Duration, Instant};

pub const INSIGHTS_CACHE_TTL: Duration = Duration::from_secs(3);
const LOCAL_PROBE_TIMEOUT_MS: u64 = 150;
const NET_PROBE_TIMEOUT_MS: u64 = 300;
const COMMAND_TIMEOUT: Duration = Duration::from_millis(1200);
const COMMAND_POLL_INTERVAL: Duration = Duration::from_millis(20);
const MAX_CMD_OUTPUT_BYTES: usize = 32 * 1024;
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
const MIN_NET_DT_SECS: f64 = 0.1;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct CasaServiceStatus {
    pub id: String,
    pub name: String,
    pub status: String, // "running" | "stopped" | "degraded"
    pub source: String, // "casaos" | "docker" | "systemd" | "port"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub port: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct SystemInsights {
    pub cpu_percent: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cpu_temp_c: Option<f32>,
    pub load_1m: f32,
    pub cpu_cores: usize,
    pub ram_used_mb: u64,
    pub ram_total_mb: u64,
    pub ram_percent: f32,
    pub net_rx_bytes_per_sec: u64,
    pub net_tx_bytes_per_sec: u64,
    pub uptime_secs: u64,
    pub hostname: String,
    pub os: String,
    pub network_online: bool,
    pub casaos_online: bool,
    pub services: Vec<CasaServiceStatus>,
    pub source: String, // "linux-proc" | "macos-fallback"
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CpuSample {
    pub total_jiffies: u64,
    pub idle_jiffies: u64,
}

#[derive(Debug, Clone, Copy)]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub struct NetSample {
    pub rx_bytes: u64,
    pub tx_bytes: u64,
    pub sampled_at: Instant,
}

struct InsightsCacheInner {
    generation: u64,
    entry: Option<(Instant, SystemInsights)>,
}

pub struct SystemInsightsCache {
    ttl: Duration,
    inner: Mutex<InsightsCacheInner>,
}

impl SystemInsightsCache {
    pub fn new(ttl: Duration) -> Self {
        Self {
            ttl,
            inner: Mutex::new(InsightsCacheInner {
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

    pub fn get_or_refresh_with<F>(&self, probe: F) -> SystemInsights
    where
        F: FnOnce() -> SystemInsights,
    {
        let captured_generation = {
            let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if let Some((cached_at, insights)) = guard.entry.as_ref() {
                if cached_at.elapsed() < self.ttl {
                    return insights.clone();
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

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn round_one_decimal(val: f64) -> f32 {
    ((val * 10.0).round() / 10.0) as f32
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn parse_thermal_temp_millic(raw: &str) -> Option<f32> {
    let val = raw.trim().parse::<f64>().ok()?;
    let temp_c = val / 1000.0;
    if temp_c.is_finite() && (0.0..=125.0).contains(&temp_c) {
        Some(round_one_decimal(temp_c))
    } else {
        None
    }
}

pub fn read_linux_cpu_temp_c() -> Option<f32> {
    #[cfg(target_os = "linux")]
    {
        let entries = std::fs::read_dir("/sys/class/thermal").ok()?;
        let mut preferred: Option<f32> = None;
        let mut fallback: Option<f32> = None;

        for entry in entries.flatten() {
            let name = entry.file_name();
            if !name.to_string_lossy().starts_with("thermal_zone") {
                continue;
            }
            let zone_path = entry.path();
            let Ok(raw_temp) = std::fs::read_to_string(zone_path.join("temp")) else {
                continue;
            };
            let Some(temp_c) = parse_thermal_temp_millic(&raw_temp) else {
                continue;
            };
            let zone_type = std::fs::read_to_string(zone_path.join("type"))
                .unwrap_or_default()
                .trim()
                .to_ascii_lowercase();

            let is_cpu_zone = zone_type.contains("x86_pkg_temp")
                || zone_type.contains("cpu")
                || zone_type.contains("core")
                || zone_type.contains("k10temp")
                || zone_type.contains("tctl")
                || zone_type.contains("soc")
                || zone_type.contains("acpitz");

            if is_cpu_zone {
                preferred = Some(match preferred {
                    Some(prev) => prev.max(temp_c),
                    None => temp_c,
                });
            } else if fallback.is_none() {
                fallback = Some(temp_c);
            }
        }

        preferred.or(fallback)
    }

    #[cfg(not(target_os = "linux"))]
    {
        None
    }
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn parse_proc_stat(content: &str) -> Option<CpuSample> {
    for line in content.lines() {
        if let Some(rest) = line.strip_prefix("cpu ") {
            let nums: Vec<u64> = rest
                .split_whitespace()
                .filter_map(|tok| tok.parse::<u64>().ok())
                .collect();
            if nums.len() < 4 {
                return None;
            }
            // user(0) nice(1) system(2) idle(3) iowait(4) irq(5) softirq(6) steal(7)
            let idle = nums[3].saturating_add(nums.get(4).copied().unwrap_or(0));
            let total: u64 = nums.iter().take(8).copied().fold(0u64, u64::saturating_add);
            return Some(CpuSample {
                total_jiffies: total,
                idle_jiffies: idle,
            });
        }
    }
    None
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn compute_cpu_percent(prev: &CpuSample, curr: &CpuSample) -> f32 {
    let total_delta = curr.total_jiffies.saturating_sub(prev.total_jiffies);
    if total_delta == 0 {
        return 0.0;
    }
    let idle_delta = curr.idle_jiffies.saturating_sub(prev.idle_jiffies);
    let busy_delta = total_delta.saturating_sub(idle_delta);
    let pct = (busy_delta as f64 / total_delta as f64) * 100.0;
    round_one_decimal(pct.clamp(0.0, 100.0))
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn parse_proc_loadavg(content: &str) -> f32 {
    content
        .split_whitespace()
        .next()
        .and_then(|s| s.parse::<f32>().ok())
        .filter(|v| v.is_finite() && *v >= 0.0)
        .unwrap_or(0.0)
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn parse_proc_meminfo(content: &str) -> (u64, u64, f32) {
    let mut mem_total_kb: u64 = 0;
    let mut mem_available_kb: Option<u64> = None;
    let mut mem_free_kb: u64 = 0;
    let mut buffers_kb: u64 = 0;
    let mut cached_kb: u64 = 0;

    for line in content.lines() {
        let Some((key, rest)) = line.split_once(':') else {
            continue;
        };
        let value_kb = rest
            .split_whitespace()
            .next()
            .and_then(|v| v.parse::<u64>().ok())
            .unwrap_or(0);

        match key.trim() {
            "MemTotal" => mem_total_kb = value_kb,
            "MemAvailable" => mem_available_kb = Some(value_kb),
            "MemFree" => mem_free_kb = value_kb,
            "Buffers" => buffers_kb = value_kb,
            "Cached" => cached_kb = value_kb,
            _ => {}
        }
    }

    if mem_total_kb == 0 {
        return (0, 0, 0.0);
    }

    let avail_kb = mem_available_kb.unwrap_or_else(|| {
        mem_free_kb
            .saturating_add(buffers_kb)
            .saturating_add(cached_kb)
            .min(mem_total_kb)
    });
    let used_kb = mem_total_kb.saturating_sub(avail_kb);
    let ram_total_mb = mem_total_kb / 1024;
    let ram_used_mb = used_kb / 1024;
    let pct = (used_kb as f64 / mem_total_kb as f64) * 100.0;
    (ram_used_mb, ram_total_mb, round_one_decimal(pct.clamp(0.0, 100.0)))
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn parse_proc_net_dev(content: &str) -> (u64, u64) {
    let mut total_rx: u64 = 0;
    let mut total_tx: u64 = 0;

    for line in content.lines() {
        let Some((iface, stats)) = line.split_once(':') else {
            continue;
        };
        if iface.trim() == "lo" {
            continue;
        }
        let cols: Vec<u64> = stats
            .split_whitespace()
            .filter_map(|tok| tok.parse::<u64>().ok())
            .collect();
        if cols.len() >= 9 {
            total_rx = total_rx.saturating_add(cols[0]);
            total_tx = total_tx.saturating_add(cols[8]);
        }
    }

    (total_rx, total_tx)
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn compute_net_rates(
    prev: &NetSample,
    curr_rx: u64,
    curr_tx: u64,
    elapsed: Duration,
) -> (u64, u64) {
    let dt = elapsed.as_secs_f64().max(MIN_NET_DT_SECS);
    let rx_delta = curr_rx.saturating_sub(prev.rx_bytes);
    let tx_delta = curr_tx.saturating_sub(prev.tx_bytes);
    let rx_rate = (rx_delta as f64 / dt).round() as u64;
    let tx_rate = (tx_delta as f64 / dt).round() as u64;
    (rx_rate, tx_rate)
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn parse_proc_uptime(content: &str) -> u64 {
    content
        .split_whitespace()
        .next()
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|v| v.is_finite() && *v >= 0.0)
        .map(|v| v.floor() as u64)
        .unwrap_or(0)
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn parse_docker_host_port(ports_col: &str) -> Option<u16> {
    for segment in ports_col.split(',') {
        let trimmed = segment.trim();
        let Some((host_side, _container_side)) = trimmed.split_once("->") else {
            continue;
        };
        let port_str = host_side.rsplit(':').next().unwrap_or("").trim();
        if let Ok(port) = port_str.parse::<u16>() {
            if port > 0 {
                return Some(port);
            }
        }
    }
    None
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn parse_docker_ps_output(stdout: &str) -> Vec<CasaServiceStatus> {
    let mut services = Vec::new();
    for line in stdout.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let cols: Vec<&str> = trimmed.split('\t').collect();
        let name = cols[0].trim().trim_start_matches('/');
        if name.is_empty() {
            continue;
        }
        let image = cols.get(1).map(|s| s.trim()).unwrap_or("");
        let status_raw = cols.get(2).map(|s| s.trim()).unwrap_or("");
        let ports_raw = cols.get(3).map(|s| s.trim()).unwrap_or("");

        let status_lc = status_raw.to_ascii_lowercase();
        let status = if status_lc.contains("unhealthy") || status_lc.starts_with("restarting") {
            "degraded"
        } else if status_lc.starts_with("up") {
            "running"
        } else {
            "stopped"
        };

        let port = parse_docker_host_port(ports_raw);
        let details = match (image.is_empty(), status_raw.is_empty()) {
            (false, false) => Some(format!("{image} · {status_raw}")),
            (false, true) => Some(image.to_string()),
            (true, false) => Some(status_raw.to_string()),
            (true, true) => None,
        };

        services.push(CasaServiceStatus {
            id: format!("docker:{}", canonical_service_key(name)),
            name: name.to_string(),
            status: status.to_string(),
            source: "docker".to_string(),
            port,
            details,
        });
    }
    services
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn parse_systemctl_output(units: &[&str], stdout: &str) -> Vec<CasaServiceStatus> {
    let mut services = Vec::new();
    for (unit, line) in units.iter().zip(stdout.lines()) {
        let state = line.trim().to_ascii_lowercase();
        let mapped = match state.as_str() {
            "active" => "running",
            "activating" | "reloading" | "degraded" => "degraded",
            "failed" => "stopped",
            _ => continue,
        };
        let clean_name = unit.strip_suffix(".service").unwrap_or(unit);
        services.push(CasaServiceStatus {
            id: format!("systemd:{clean_name}"),
            name: clean_name.to_string(),
            status: mapped.to_string(),
            source: "systemd".to_string(),
            port: None,
            details: Some(format!("systemd ({state})")),
        });
    }
    services
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocalPortTarget {
    pub id: String,
    pub name: String,
    pub port: u16,
    pub is_casaos: bool,
}

fn parse_local_url_port(raw_url: &str) -> Option<u16> {
    let trimmed = raw_url.trim();
    let (default_port, rest) = if let Some(r) = trimmed.strip_prefix("http://") {
        (80u16, r)
    } else if let Some(r) = trimmed.strip_prefix("https://") {
        (443u16, r)
    } else {
        return None;
    };

    let authority = rest.split(['/', '?', '#']).next()?;
    let host_port = authority.rsplit('@').next().unwrap_or(authority);
    if host_port.is_empty() {
        return None;
    }

    let (host, port_opt) = if let Some(after_bracket) = host_port.strip_prefix('[') {
        let (ipv6, rem) = after_bracket.split_once(']')?;
        let port = rem
            .strip_prefix(':')
            .and_then(|p| p.parse::<u16>().ok());
        (ipv6, port)
    } else if let Some((h, p)) = host_port.rsplit_once(':') {
        let port = p.parse::<u16>().ok()?;
        (h, Some(port))
    } else {
        (host_port, None)
    };

    let is_local = host.eq_ignore_ascii_case("localhost") || host == "127.0.0.1" || host == "::1";
    if !is_local {
        return None;
    }

    let port = port_opt.unwrap_or(default_port);
    if port == 0 {
        None
    } else {
        Some(port)
    }
}

pub fn extract_local_app_ports(apps: &[AppEntry], casaos_port: u16) -> Vec<LocalPortTarget> {
    let mut targets = Vec::new();
    let mut seen_ports = std::collections::HashSet::new();

    if casaos_port > 0 {
        seen_ports.insert(casaos_port);
        targets.push(LocalPortTarget {
            id: "casaos".to_string(),
            name: "CasaOS".to_string(),
            port: casaos_port,
            is_casaos: true,
        });
    }

    for app in apps {
        if app.app_type != AppType::KioskUrl {
            continue;
        }
        let Some(port) = parse_local_url_port(&app.target) else {
            continue;
        };
        if !seen_ports.insert(port) {
            continue;
        }
        targets.push(LocalPortTarget {
            id: format!("port:{port}"),
            name: app.name.clone(),
            port,
            is_casaos: false,
        });
    }

    targets
}

fn canonical_service_key(name: &str) -> String {
    name.trim()
        .trim_start_matches('/')
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_lowercase())
        .collect()
}

fn source_priority(source: &str) -> u8 {
    match source {
        "docker" => 4,
        "casaos" => 3,
        "systemd" => 2,
        "port" => 1,
        _ => 0,
    }
}

fn merge_service_pair(primary: CasaServiceStatus, secondary: CasaServiceStatus) -> CasaServiceStatus {
    let (mut winner, loser) = if source_priority(&primary.source) >= source_priority(&secondary.source)
    {
        (primary, secondary)
    } else {
        (secondary, primary)
    };

    if winner.port.is_none() {
        winner.port = loser.port;
    }
    if winner.details.is_none() {
        winner.details = loser.details;
    }
    winner
}

pub fn dedupe_services(services: Vec<CasaServiceStatus>) -> Vec<CasaServiceStatus> {
    let mut merged: Vec<CasaServiceStatus> = Vec::new();
    let mut by_port: HashMap<u16, usize> = HashMap::new();
    let mut by_name: HashMap<String, usize> = HashMap::new();

    for svc in services {
        let name_key = canonical_service_key(&svc.name);
        let existing_idx = svc
            .port
            .and_then(|p| by_port.get(&p).copied())
            .or_else(|| {
                if name_key.is_empty() {
                    None
                } else {
                    by_name.get(&name_key).copied()
                }
            });

        if let Some(idx) = existing_idx {
            let current = merged[idx].clone();
            let updated = merge_service_pair(current, svc);
            if let Some(port) = updated.port {
                by_port.insert(port, idx);
            }
            let updated_key = canonical_service_key(&updated.name);
            if !updated_key.is_empty() {
                by_name.insert(updated_key, idx);
            }
            merged[idx] = updated;
        } else {
            let idx = merged.len();
            if let Some(port) = svc.port {
                by_port.insert(port, idx);
            }
            if !name_key.is_empty() {
                by_name.insert(name_key, idx);
            }
            merged.push(svc);
        }
    }

    merged.sort_by(|a, b| {
        let status_rank = |s: &str| match s {
            "running" => 0,
            "degraded" => 1,
            _ => 2,
        };
        status_rank(&a.status)
            .cmp(&status_rank(&b.status))
            .then_with(|| source_priority(&b.source).cmp(&source_priority(&a.source)))
            .then_with(|| {
                a.name
                    .to_ascii_lowercase()
                    .cmp(&b.name.to_ascii_lowercase())
            })
    });

    merged
}

fn read_bounded_bytes(mut reader: impl Read, max_bytes: usize) -> String {
    let mut buf = Vec::with_capacity(1024);
    let _ = reader
        .by_ref()
        .take(max_bytes as u64)
        .read_to_end(&mut buf);
    let _ = std::io::copy(&mut reader, &mut std::io::sink());
    String::from_utf8_lossy(&buf).to_string()
}

pub fn run_command_with_timeout(
    program: &str,
    args: &[&str],
    timeout: Duration,
    max_bytes: usize,
) -> Option<(bool, String)> {
    let mut child = crate::system::system_command(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;

    let stdout_pipe = child.stdout.take();
    let reader_handle = std::thread::spawn(move || {
        stdout_pipe
            .map(|r| read_bounded_bytes(r, max_bytes))
            .unwrap_or_default()
    });

    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    break None;
                }
                std::thread::sleep(COMMAND_POLL_INTERVAL);
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                break None;
            }
        }
    };

    let output = reader_handle.join().unwrap_or_default();
    status.map(|st| (st.success(), output))
}

fn probe_local_ports_and_network(
    state: &AppState,
    apps: &[AppEntry],
    casaos_port: u16,
    casaos_host: &str,
) -> (bool, bool, Vec<CasaServiceStatus>) {
    let clean_host = normalize_casaos_host(casaos_host);
    let targets = extract_local_app_ports(apps, casaos_port);

    std::thread::scope(|s| {
        let dns1_handle = s.spawn(|| tcp_reachable("1.1.1.1:53", NET_PROBE_TIMEOUT_MS));
        let dns2_handle = s.spawn(|| tcp_reachable("8.8.8.8:53", NET_PROBE_TIMEOUT_MS));

        let port_handles: Vec<_> = targets
            .iter()
            .map(|target| {
                let is_casaos = target.is_casaos;
                let port = target.port;
                let host_ref = clean_host.as_str();
                (
                    target,
                    s.spawn(move || {
                        if is_casaos {
                            probe_host_tcp(Some(state), host_ref, port, LOCAL_PROBE_TIMEOUT_MS)
                        } else {
                            tcp_reachable(&format!("127.0.0.1:{port}"), LOCAL_PROBE_TIMEOUT_MS)
                        }
                    }),
                )
            })
            .collect();

        let net1 = dns1_handle.join().unwrap_or(false);
        let net2 = dns2_handle.join().unwrap_or(false);
        let network_online = net1 || net2;

        let mut casaos_online = false;
        let mut services = Vec::new();

        for (target, handle) in port_handles {
            let reachable = handle.join().unwrap_or(false);
            if target.is_casaos {
                casaos_online = reachable;
                if reachable {
                    services.push(CasaServiceStatus {
                        id: target.id.clone(),
                        name: target.name.clone(),
                        status: "running".to_string(),
                        source: "casaos".to_string(),
                        port: Some(target.port),
                        details: Some(format!("http://{}", format_host_port(&clean_host, target.port))),
                    });
                }
            } else if reachable {
                services.push(CasaServiceStatus {
                    id: target.id.clone(),
                    name: target.name.clone(),
                    status: "running".to_string(),
                    source: "port".to_string(),
                    port: Some(target.port),
                    details: Some(format!("http://127.0.0.1:{}", target.port)),
                });
            }
        }

        (network_online, casaos_online, services)
    })
}

fn read_hostname() -> String {
    #[cfg(target_os = "linux")]
    {
        if let Ok(name) = std::fs::read_to_string("/proc/sys/kernel/hostname") {
            let trimmed = name.trim();
            if !trimmed.is_empty() {
                return trimmed.to_string();
            }
        }
    }

    if let Ok(env_host) = std::env::var("HOSTNAME") {
        let trimmed = env_host.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }

    if let Some((true, out)) =
        run_command_with_timeout("hostname", &[], Duration::from_millis(200), 256)
    {
        let trimmed = out.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }

    "hometv".to_string()
}

#[cfg(target_os = "linux")]
fn collect_linux_cpu_percent(state: &AppState) -> f32 {
    let first_sample = std::fs::read_to_string("/proc/stat")
        .ok()
        .and_then(|c| parse_proc_stat(&c));

    let Some(curr) = first_sample else {
        return 0.0;
    };

    let prev_opt = {
        let mut guard = state.cpu_sample.lock().unwrap_or_else(|e| e.into_inner());
        let prev = *guard;
        if prev.is_some() {
            *guard = Some(curr);
        }
        prev
    };

    if let Some(prev) = prev_opt {
        return compute_cpu_percent(&prev, &curr);
    }

    // First sample: short 80ms interval for an accurate initial reading
    std::thread::sleep(Duration::from_millis(80));
    let second_sample = std::fs::read_to_string("/proc/stat")
        .ok()
        .and_then(|c| parse_proc_stat(&c));

    if let Some(second) = second_sample {
        let mut guard = state.cpu_sample.lock().unwrap_or_else(|e| e.into_inner());
        *guard = Some(second);
        compute_cpu_percent(&curr, &second)
    } else {
        let mut guard = state.cpu_sample.lock().unwrap_or_else(|e| e.into_inner());
        *guard = Some(curr);
        0.0
    }
}

#[cfg(target_os = "linux")]
fn collect_linux_net_rates(state: &AppState) -> (u64, u64) {
    let Ok(content) = std::fs::read_to_string("/proc/net/dev") else {
        return (0, 0);
    };
    let (rx_bytes, tx_bytes) = parse_proc_net_dev(&content);
    let now = Instant::now();

    let mut guard = state.net_sample.lock().unwrap_or_else(|e| e.into_inner());
    let rates = if let Some(prev) = *guard {
        compute_net_rates(
            &prev,
            rx_bytes,
            tx_bytes,
            now.saturating_duration_since(prev.sampled_at),
        )
    } else {
        (0, 0)
    };
    *guard = Some(NetSample {
        rx_bytes,
        tx_bytes,
        sampled_at: now,
    });
    rates
}

#[cfg(target_os = "linux")]
fn probe_docker_services() -> Vec<CasaServiceStatus> {
    if find_in_path("docker").is_none() {
        return Vec::new();
    }
    let Some((ok, stdout)) = run_command_with_timeout(
        "docker",
        &[
            "ps",
            "--format",
            "{{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}",
        ],
        COMMAND_TIMEOUT,
        MAX_CMD_OUTPUT_BYTES,
    ) else {
        return Vec::new();
    };
    if !ok {
        return Vec::new();
    }
    parse_docker_ps_output(&stdout)
}

#[cfg(target_os = "linux")]
fn probe_systemd_casaos_services() -> Vec<CasaServiceStatus> {
    if find_in_path("systemctl").is_none() {
        return Vec::new();
    }
    let units = ["casaos", "casaos-gateway", "casaos-app-management"];
    let args = [
        "is-active",
        "casaos",
        "casaos-gateway",
        "casaos-app-management",
    ];
    let Some((_ok, stdout)) =
        run_command_with_timeout("systemctl", &args, COMMAND_TIMEOUT, MAX_CMD_OUTPUT_BYTES)
    else {
        return Vec::new();
    };
    parse_systemctl_output(&units, &stdout)
}

pub fn collect_system_insights_for_host(
    state: &AppState,
    casaos_port: u16,
    casaos_host: &str,
    apps: &[AppEntry],
) -> SystemInsights {
    let cpu_cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1);
    let hostname = read_hostname();
    let os = std::env::consts::OS.to_string();

    #[cfg(target_os = "linux")]
    {
        let (
            cpu_percent,
            cpu_temp_c,
            (net_rx_bytes_per_sec, net_tx_bytes_per_sec),
            docker_services,
            systemd_services,
            (network_online, casaos_online, port_services),
        ) = std::thread::scope(|s| {
            let cpu_h = s.spawn(|| collect_linux_cpu_percent(state));
            let temp_h = s.spawn(read_linux_cpu_temp_c);
            let net_h = s.spawn(|| collect_linux_net_rates(state));
            let docker_h = s.spawn(probe_docker_services);
            let systemd_h = s.spawn(probe_systemd_casaos_services);
            let port_h =
                s.spawn(|| probe_local_ports_and_network(state, apps, casaos_port, casaos_host));

            (
                cpu_h.join().unwrap_or(0.0),
                temp_h.join().unwrap_or(None),
                net_h.join().unwrap_or((0, 0)),
                docker_h.join().unwrap_or_default(),
                systemd_h.join().unwrap_or_default(),
                port_h.join().unwrap_or((false, false, Vec::new())),
            )
        });

        let load_1m = std::fs::read_to_string("/proc/loadavg")
            .map(|c| parse_proc_loadavg(&c))
            .unwrap_or(0.0);
        let (ram_used_mb, ram_total_mb, ram_percent) = std::fs::read_to_string("/proc/meminfo")
            .map(|c| parse_proc_meminfo(&c))
            .unwrap_or((0, 0, 0.0));
        let uptime_secs = std::fs::read_to_string("/proc/uptime")
            .map(|c| parse_proc_uptime(&c))
            .unwrap_or(0);

        let mut all_services = Vec::with_capacity(
            docker_services.len() + systemd_services.len() + port_services.len(),
        );
        all_services.extend(docker_services);
        all_services.extend(systemd_services);
        all_services.extend(port_services);
        let services = dedupe_services(all_services);

        SystemInsights {
            cpu_percent,
            cpu_temp_c,
            load_1m,
            cpu_cores,
            ram_used_mb,
            ram_total_mb,
            ram_percent,
            net_rx_bytes_per_sec,
            net_tx_bytes_per_sec,
            uptime_secs,
            hostname,
            os,
            network_online,
            casaos_online,
            services,
            source: "linux-proc".to_string(),
        }
    }

    #[cfg(not(target_os = "linux"))]
    {
        let _ = (COMMAND_TIMEOUT, MAX_CMD_OUTPUT_BYTES);
        let _ = find_in_path;
        let (network_online, casaos_online, port_services) =
            probe_local_ports_and_network(state, apps, casaos_port, casaos_host);
        let services = dedupe_services(port_services);

        SystemInsights {
            cpu_percent: 0.0,
            cpu_temp_c: read_linux_cpu_temp_c(),
            load_1m: 0.0,
            cpu_cores,
            ram_used_mb: 0,
            ram_total_mb: 0,
            ram_percent: 0.0,
            net_rx_bytes_per_sec: 0,
            net_tx_bytes_per_sec: 0,
            uptime_secs: 0,
            hostname,
            os,
            network_online,
            casaos_online,
            services,
            source: "macos-fallback".to_string(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::apps::default_presets;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn parse_proc_stat_and_compute_cpu_percent() {
        let sample1 = "\
cpu  1000 50 300 8600 50 0 0 0 0 0
cpu0 500 25 150 4300 25 0 0 0 0 0
";
        let sample2 = "\
cpu  1250 50 400 9250 50 0 0 0 0 0
cpu0 625 25 200 4625 25 0 0 0 0 0
";
        let s1 = parse_proc_stat(sample1).expect("parses sample1");
        let s2 = parse_proc_stat(sample2).expect("parses sample2");

        // total1 = 10000, idle1 = 8650
        // total2 = 11000, idle2 = 9300
        // delta total = 1000, delta idle = 650 => busy = 350 => 35.0%
        assert_eq!(s1.total_jiffies, 10_000);
        assert_eq!(s1.idle_jiffies, 8_650);
        assert_eq!(compute_cpu_percent(&s1, &s2), 35.0);
        assert_eq!(compute_cpu_percent(&s1, &s1), 0.0);
        assert!(parse_proc_stat("intr 123 456\n").is_none());
    }

    #[test]
    fn parse_proc_meminfo_uses_available_and_falls_back_cleanly() {
        let modern = "\
MemTotal:        8192000 kB
MemFree:         1024000 kB
MemAvailable:    4096000 kB
Buffers:          512000 kB
Cached:          2048000 kB
";
        let (used_mb, total_mb, pct) = parse_proc_meminfo(modern);
        assert_eq!(total_mb, 8000);
        assert_eq!(used_mb, 4000);
        assert_eq!(pct, 50.0);

        let legacy = "\
MemTotal:        4096000 kB
MemFree:         1024000 kB
Buffers:          512000 kB
Cached:           512000 kB
";
        let (used_legacy, total_legacy, pct_legacy) = parse_proc_meminfo(legacy);
        assert_eq!(total_legacy, 4000);
        assert_eq!(used_legacy, 2000);
        assert_eq!(pct_legacy, 50.0);
    }

    #[test]
    fn parse_proc_net_dev_skips_loopback_and_clamps_dt() {
        let net_dev = "\
Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 9999999   100    0    0    0     0          0         0  9999999   100    0    0    0     0       0          0
  eth0: 1000000   500    0    0    0     0          0         0   250000   300    0    0    0     0       0          0
 wlan0:  500000   200    0    0    0     0          0         0   150000   100    0    0    0     0       0          0
";
        let (rx, tx) = parse_proc_net_dev(net_dev);
        assert_eq!(rx, 1_500_000);
        assert_eq!(tx, 400_000);

        let prev = NetSample {
            rx_bytes: 1_000_000,
            tx_bytes: 300_000,
            sampled_at: Instant::now(),
        };
        // Extremely short elapsed duration (1ms) must clamp to dt >= 0.1s (10x, not 1000x)
        let (rx_rate, tx_rate) = compute_net_rates(&prev, rx, tx, Duration::from_millis(1));
        assert_eq!(rx_rate, 5_000_000);
        assert_eq!(tx_rate, 1_000_000);

        // Normal 2s interval
        let (rx_2s, tx_2s) = compute_net_rates(&prev, rx, tx, Duration::from_secs(2));
        assert_eq!(rx_2s, 250_000);
        assert_eq!(tx_2s, 50_000);
    }

    #[test]
    fn parse_docker_ps_output_extracts_status_and_host_port() {
        let output = "\
jellyfin\tjellyfin/jellyfin:latest\tUp 3 days (healthy)\t0.0.0.0:8096->8096/tcp, :::8096->8096/tcp
homeassistant\tghcr.io/home-assistant/home-assistant:stable\tUp 5 hours\t127.0.0.1:8123->8123/tcp
broken-worker\tworker:1.0\tRestarting (1) 4 seconds ago\t8080/tcp
";
        let parsed = parse_docker_ps_output(output);
        assert_eq!(parsed.len(), 3);

        assert_eq!(parsed[0].name, "jellyfin");
        assert_eq!(parsed[0].status, "running");
        assert_eq!(parsed[0].source, "docker");
        assert_eq!(parsed[0].port, Some(8096));

        assert_eq!(parsed[1].name, "homeassistant");
        assert_eq!(parsed[1].status, "running");
        assert_eq!(parsed[1].port, Some(8123));

        assert_eq!(parsed[2].name, "broken-worker");
        assert_eq!(parsed[2].status, "degraded");
        assert_eq!(parsed[2].port, None);
    }

    #[test]
    fn parse_systemctl_output_maps_states_and_skips_inactive() {
        let units = ["casaos", "casaos-gateway", "casaos-app-management"];
        let stdout = "active\ninactive\nfailed\n";
        let parsed = parse_systemctl_output(&units, stdout);
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0].name, "casaos");
        assert_eq!(parsed[0].status, "running");
        assert_eq!(parsed[0].source, "systemd");
        assert_eq!(parsed[1].name, "casaos-app-management");
        assert_eq!(parsed[1].status, "stopped");
    }

    #[test]
    fn dedupe_services_prefers_docker_metadata_and_merges_ports() {
        let services = vec![
            CasaServiceStatus {
                id: "port:8096".to_string(),
                name: "Jellyfin".to_string(),
                status: "running".to_string(),
                source: "port".to_string(),
                port: Some(8096),
                details: Some("http://127.0.0.1:8096".to_string()),
            },
            CasaServiceStatus {
                id: "docker:jellyfin".to_string(),
                name: "jellyfin".to_string(),
                status: "running".to_string(),
                source: "docker".to_string(),
                port: Some(8096),
                details: Some("jellyfin/jellyfin:latest · Up 2 days".to_string()),
            },
            CasaServiceStatus {
                id: "systemd:casaos".to_string(),
                name: "casaos".to_string(),
                status: "running".to_string(),
                source: "systemd".to_string(),
                port: None,
                details: Some("systemd (active)".to_string()),
            },
            CasaServiceStatus {
                id: "casaos".to_string(),
                name: "CasaOS".to_string(),
                status: "running".to_string(),
                source: "casaos".to_string(),
                port: Some(80),
                details: Some("http://127.0.0.1:80".to_string()),
            },
        ];

        let deduped = dedupe_services(services);
        assert_eq!(deduped.len(), 2);

        // Both entries are running; docker has higher priority than casaos
        assert_eq!(deduped[0].source, "docker");
        assert_eq!(deduped[0].port, Some(8096));
        assert_eq!(
            deduped[0].details.as_deref(),
            Some("jellyfin/jellyfin:latest · Up 2 days")
        );

        assert_eq!(deduped[1].source, "casaos");
        assert_eq!(deduped[1].port, Some(80));
    }

    #[test]
    fn extract_local_app_ports_filters_remote_urls_and_dedupes() {
        let mut apps = default_presets();
        apps.push(AppEntry {
            id: "plex".to_string(),
            name: "Plex".to_string(),
            description: None,
            icon: "tv".to_string(),
            app_type: AppType::KioskUrl,
            target: "https://127.0.0.1:32400/web".to_string(),
            user_agent: None,
            accent: None,
            category: None,
            source: None,
        });
        apps.push(AppEntry {
            id: "kodi".to_string(),
            name: "Kodi".to_string(),
            description: None,
            icon: "tv".to_string(),
            app_type: AppType::Command,
            target: "kodi".to_string(),
            user_agent: None,
            accent: None,
            category: None,
            source: None,
        });

        let targets = extract_local_app_ports(&apps, 80);
        // Should contain CasaOS(:80), Jellyfin(:8096), Plex(:32400) — skipping YouTube TV (remote) & Kodi (command)
        assert_eq!(targets.len(), 3);
        assert_eq!(targets[0].port, 80);
        assert!(targets[0].is_casaos);
        assert_eq!(targets[1].port, 8096);
        assert_eq!(targets[2].port, 32400);
    }

    #[test]
    fn insights_cache_respects_ttl_and_invalidate() {
        let cache = SystemInsightsCache::new(Duration::from_millis(60));
        let calls = AtomicUsize::new(0);

        let make_sample = |n: usize| SystemInsights {
            cpu_percent: n as f32,
            cpu_temp_c: None,
            load_1m: 0.25,
            cpu_cores: 4,
            ram_used_mb: 1024,
            ram_total_mb: 4096,
            ram_percent: 25.0,
            net_rx_bytes_per_sec: 100,
            net_tx_bytes_per_sec: 50,
            uptime_secs: 3600,
            hostname: "htpc".to_string(),
            os: "linux".to_string(),
            network_online: true,
            casaos_online: true,
            services: vec![],
            source: "linux-proc".to_string(),
        };

        let i1 = cache.get_or_refresh_with(|| {
            let n = calls.fetch_add(1, Ordering::SeqCst) + 1;
            make_sample(n)
        });
        assert_eq!(i1.cpu_percent, 1.0);

        let i2 = cache.get_or_refresh_with(|| {
            let n = calls.fetch_add(1, Ordering::SeqCst) + 1;
            make_sample(n)
        });
        assert_eq!(i2.cpu_percent, 1.0);
        assert_eq!(calls.load(Ordering::SeqCst), 1);

        cache.invalidate();
        let i3 = cache.get_or_refresh_with(|| {
            let n = calls.fetch_add(1, Ordering::SeqCst) + 1;
            make_sample(n)
        });
        assert_eq!(i3.cpu_percent, 2.0);
        assert_eq!(calls.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn insights_cache_invalidate_rejects_stale_in_flight_probe() {
        let cache = std::sync::Arc::new(SystemInsightsCache::new(Duration::from_secs(30)));
        let make_sample = |label: &str, online: bool| SystemInsights {
            cpu_percent: 12.0,
            cpu_temp_c: None,
            load_1m: 0.25,
            cpu_cores: 4,
            ram_used_mb: 1024,
            ram_total_mb: 4096,
            ram_percent: 25.0,
            net_rx_bytes_per_sec: 100,
            net_tx_bytes_per_sec: 50,
            uptime_secs: 3600,
            hostname: label.to_string(),
            os: "linux".to_string(),
            network_online: online,
            casaos_online: online,
            services: vec![],
            source: "linux-proc".to_string(),
        };

        let (started_tx, started_rx) = std::sync::mpsc::channel();
        let (proceed_tx, proceed_rx) = std::sync::mpsc::channel();

        let cache_bg = std::sync::Arc::clone(&cache);
        let handle = std::thread::spawn(move || {
            cache_bg.get_or_refresh_with(|| {
                started_tx.send(()).unwrap();
                proceed_rx.recv().unwrap();
                make_sample("stale", false)
            })
        });

        started_rx.recv().unwrap();
        cache.invalidate();
        proceed_tx.send(()).unwrap();
        let stale_returned = handle.join().unwrap();
        assert_eq!(stale_returned.hostname, "stale");

        // Cache must not be poisoned by the stale probe
        let fresh_calls = AtomicUsize::new(0);
        let next = cache.get_or_refresh_with(|| {
            fresh_calls.fetch_add(1, Ordering::SeqCst);
            make_sample("fresh", true)
        });
        assert_eq!(fresh_calls.load(Ordering::SeqCst), 1);
        assert_eq!(next.hostname, "fresh");
        assert!(next.casaos_online);

        // And an outdated in-flight probe must not overwrite a newer cached entry
        let (started_tx2, started_rx2) = std::sync::mpsc::channel();
        let (proceed_tx2, proceed_rx2) = std::sync::mpsc::channel();
        cache.invalidate();
        let cache_bg2 = std::sync::Arc::clone(&cache);
        let handle2 = std::thread::spawn(move || {
            cache_bg2.get_or_refresh_with(|| {
                started_tx2.send(()).unwrap();
                proceed_rx2.recv().unwrap();
                make_sample("stale-2", false)
            })
        });

        started_rx2.recv().unwrap();
        cache.invalidate();
        let newer = cache.get_or_refresh_with(|| make_sample("newer", true));
        assert_eq!(newer.hostname, "newer");

        proceed_tx2.send(()).unwrap();
        let _ = handle2.join().unwrap();

        let cached_after = cache.get_or_refresh_with(|| {
            panic!("newer cached insights must not be overwritten by stale in-flight probe")
        });
        assert_eq!(cached_after.hostname, "newer");
    }

    #[test]
    fn parse_thermal_temp_millic_validates_bounds_and_rounds_one_decimal() {
        assert_eq!(parse_thermal_temp_millic("48260\n"), Some(48.3));
        assert_eq!(parse_thermal_temp_millic("0"), Some(0.0));
        assert_eq!(parse_thermal_temp_millic("125000"), Some(125.0));
        assert_eq!(parse_thermal_temp_millic("-1000"), None);
        assert_eq!(parse_thermal_temp_millic("126000"), None);
        assert_eq!(parse_thermal_temp_millic("NaN"), None);
        assert_eq!(parse_thermal_temp_millic("not-a-number"), None);
    }

    #[test]
    fn system_insights_serializes_cpu_temp_only_when_present() {
        let base = SystemInsights {
            cpu_percent: 10.0,
            cpu_temp_c: None,
            load_1m: 0.1,
            cpu_cores: 4,
            ram_used_mb: 512,
            ram_total_mb: 2048,
            ram_percent: 25.0,
            net_rx_bytes_per_sec: 0,
            net_tx_bytes_per_sec: 0,
            uptime_secs: 60,
            hostname: "htpc".to_string(),
            os: "linux".to_string(),
            network_online: true,
            casaos_online: false,
            services: vec![],
            source: "linux-proc".to_string(),
        };

        let json_none = serde_json::to_string(&base).unwrap();
        assert!(!json_none.contains("cpu_temp_c"));

        let mut with_temp = base;
        with_temp.cpu_temp_c = Some(52.4);
        let json_some = serde_json::to_string(&with_temp).unwrap();
        assert!(json_some.contains("\"cpu_temp_c\":52.4"));
    }

    #[test]
    fn probe_local_ports_and_network_uses_state_casaos_dns_cache() {
        use crate::system::DnsCacheEntry;
        use std::net::TcpListener;
        use std::path::PathBuf;

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind ephemeral listener");
        let bound_addr = listener.local_addr().expect("listener addr");
        let port = bound_addr.port();

        let state = AppState::new(PathBuf::from("/tmp/hometv_telemetry_dns_test/apps.json"));

        // 1) Pre-populating state.casaos_dns_cache is respected by probe_local_ports_and_network
        let cached_host = "cached-casaos-test.invalid";
        let cached_key = format!("{cached_host}:{port}");
        {
            let mut guard = state.casaos_dns_cache.lock().unwrap();
            guard.insert(
                cached_key.clone(),
                DnsCacheEntry {
                    addrs: vec![bound_addr],
                    cached_at: Instant::now(),
                },
            );
        }

        let (_net_online, casaos_online, services) =
            probe_local_ports_and_network(&state, &[], port, cached_host);
        assert!(casaos_online, "pre-populated DNS cache entry should resolve to bound listener");
        assert!(services.iter().any(|s| s.id == "casaos" && s.port == Some(port)));

        // 2) Probing an uncached hostname populates state.casaos_dns_cache
        let uncached_host = "uncached-casaos-test.invalid";
        let uncached_key = format!("{uncached_host}:{port}");
        assert!(
            !state.casaos_dns_cache.lock().unwrap().contains_key(&uncached_key),
            "uncached host must not be in cache before probe"
        );

        let (_net_online2, casaos_online2, _services2) =
            probe_local_ports_and_network(&state, &[], port, uncached_host);
        assert!(!casaos_online2);
        assert!(
            state.casaos_dns_cache.lock().unwrap().contains_key(&uncached_key),
            "probe_local_ports_and_network should populate state.casaos_dns_cache"
        );
    }
}
