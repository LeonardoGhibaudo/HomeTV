use crate::hardware::{set_audio_volume_blocking, toggle_audio_mute_blocking, AudioState};
use crate::resilience::LOCAL_CONTROL_PORT;
#[cfg(target_os = "linux")]
use crate::system::find_in_path;
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const LOCAL_SERVER_STACK_SIZE: usize = 128 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RunningAppEntry {
    pub pid: u32,
    pub app_id: String,
    pub name: String,
    pub icon: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub accent: Option<String>,
    pub started_at_ms: u64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum OverlayKind {
    ControlCenter,
    Switcher,
    VolumeHud,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct OverlayShowEvent {
    pub kind: OverlayKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub audio: Option<AudioState>,
}

/// Computes floating overlay window geometry `(x, y, width, height)` for the target monitor size
/// so Control Center, App Switcher, and Volume HUD float cleanly over YouTube / Jellyfin without
/// hiding the entire video.
pub fn compute_overlay_geometry(
    kind: OverlayKind,
    screen_w: u32,
    screen_h: u32,
) -> (i32, i32, u32, u32) {
    let sw = screen_w.max(640);
    let sh = screen_h.max(480);
    match kind {
        OverlayKind::ControlCenter => {
            let w = 440u32.min(sw.saturating_sub(32));
            let h = sh.saturating_sub(56).min(1000).max(420);
            let x = (sw.saturating_sub(w + 24)) as i32;
            let y = ((sh.saturating_sub(h)) / 2) as i32;
            (x, y, w, h)
        }
        OverlayKind::Switcher => {
            let w = 1040u32.min(sw.saturating_sub(80));
            let h = 560u32.min(sh.saturating_sub(100));
            let x = ((sw.saturating_sub(w)) / 2) as i32;
            let y = ((sh.saturating_sub(h)) / 2) as i32;
            (x, y, w, h)
        }
        OverlayKind::VolumeHud => {
            let w = 520u32.min(sw.saturating_sub(48));
            let h = 92u32;
            let x = ((sw.saturating_sub(w)) / 2) as i32;
            let y = 24i32;
            (x, y, w, h)
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct GlobalActionEvent {
    pub action: String, // "home" | "control_center" | "switcher" | "volume" | "mute"
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub audio: Option<AudioState>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
}

pub struct RunningAppRegistry {
    entries: Mutex<Vec<RunningAppEntry>>,
}

impl RunningAppRegistry {
    pub fn new() -> Self {
        Self {
            entries: Mutex::new(Vec::new()),
        }
    }

    pub fn register(
        &self,
        pid: u32,
        app_id: String,
        name: String,
        icon: String,
        accent: Option<String>,
    ) {
        let started_at_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64;
        let mut guard = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        guard.retain(|e| e.pid != pid);
        guard.insert(
            0,
            RunningAppEntry {
                pid,
                app_id,
                name,
                icon,
                accent,
                started_at_ms,
            },
        );
        if guard.len() > 16 {
            guard.truncate(16);
        }
    }

    pub fn unregister(&self, pid: u32) {
        let mut guard = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        guard.retain(|e| e.pid != pid);
    }

    pub fn list(&self) -> Vec<RunningAppEntry> {
        #[cfg_attr(not(target_os = "linux"), allow(unused_mut))]
        let mut guard = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        #[cfg(target_os = "linux")]
        {
            guard.retain(|e| {
                let stat_path = format!("/proc/{}/stat", e.pid);
                match std::fs::read_to_string(&stat_path) {
                    Ok(stat) => parse_proc_stat_is_alive(&stat),
                    Err(_) => false,
                }
            });
        }
        guard.clone()
    }
}

/// Parses `/proc/<pid>/stat` and returns `false` for zombie (`Z`), dead (`X`), or malformed entries.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn parse_proc_stat_is_alive(stat: &str) -> bool {
    let Some(after_comm_idx) = stat.rfind(')') else {
        return false;
    };
    let rest = stat[after_comm_idx + 1..].trim_start();
    match rest.chars().next() {
        Some('Z') | Some('X') | None => false,
        Some(_) => true,
    }
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn format_wmctrl_window_id(wid: &str) -> Option<String> {
    let trimmed = wid.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Some(hex) = trimmed
        .strip_prefix("0x")
        .or_else(|| trimmed.strip_prefix("0X"))
    {
        if !hex.is_empty() && hex.chars().all(|c| c.is_ascii_hexdigit()) {
            return Some(format!("0x{}", hex.to_ascii_lowercase()));
        }
        return None;
    }
    let num = trimmed.parse::<u64>().ok()?;
    Some(format!("0x{num:08x}"))
}

/// Captures the currently focused external X11 window ID (ignoring HomeTV itself).
pub fn capture_active_external_window(hometv_pid: u32) -> Option<String> {
    #[cfg(not(target_os = "linux"))]
    {
        let _ = hometv_pid;
        None
    }

    #[cfg(target_os = "linux")]
    {
        find_in_path("xdotool")?;
        let active_out = crate::system::system_command("xdotool")
            .arg("getactivewindow")
            .stdin(Stdio::null())
            .output()
            .ok()?;
        if !active_out.status.success() {
            return None;
        }
        let win_id = String::from_utf8_lossy(&active_out.stdout).trim().to_string();
        if win_id.is_empty() {
            return None;
        }

        if let Ok(pid_out) = crate::system::system_command("xdotool")
            .args(["getwindowpid", &win_id])
            .stdin(Stdio::null())
            .output()
        {
            if pid_out.status.success() {
                if let Ok(win_pid) = String::from_utf8_lossy(&pid_out.stdout).trim().parse::<u32>() {
                    if win_pid == hometv_pid {
                        return None;
                    }
                }
            }
        }

        Some(win_id)
    }
}

/// Restores X11 focus to a previously captured external window ID using `xdotool` or `wmctrl`.
pub fn restore_external_window_focus(window_id: &str) -> bool {
    let wid = window_id.trim();
    if wid.is_empty()
        || !wid
            .chars()
            .all(|c| c.is_ascii_hexdigit() || c == 'x' || c == 'X')
    {
        return false;
    }

    #[cfg(not(target_os = "linux"))]
    {
        false
    }

    #[cfg(target_os = "linux")]
    {
        if find_in_path("xdotool").is_some() {
            let ok = crate::system::system_command("xdotool")
                .args(["windowactivate", "--sync", wid])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .map(|s| s.success())
                .unwrap_or(false);
            if ok {
                return true;
            }
        }

        if find_in_path("wmctrl").is_some() {
            if let Some(hex_wid) = format_wmctrl_window_id(wid) {
                let ok = crate::system::system_command("wmctrl")
                    .args(["-i", "-a", &hex_wid])
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status()
                    .map(|s| s.success())
                    .unwrap_or(false);
                if ok {
                    return true;
                }
            }
        }

        false
    }
}

/// Parses `wmctrl -l -p` output to find a window ID belonging to the given PID.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn parse_wmctrl_window_for_pid(stdout: &str, target_pid: u32) -> Option<String> {
    for line in stdout.lines() {
        let mut parts = line.split_whitespace();
        let win_id = parts.next()?;
        let _desktop = parts.next()?;
        let pid_str = parts.next()?;
        if let Ok(pid) = pid_str.parse::<u32>() {
            if pid == target_pid {
                return Some(win_id.to_string());
            }
        }
    }
    None
}

/// Focuses the X11 window of a running app by PID (or name fallback) on Linux.
pub fn focus_running_app_blocking(pid: u32, app_name_hint: Option<&str>) -> Result<String, String> {
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (pid, app_name_hint);
        return Ok("Focus app supportato sull'host Linux X11.".to_string());
    }

    #[cfg(target_os = "linux")]
    {
        if find_in_path("wmctrl").is_some() {
            if let Ok(out) = crate::system::system_command("wmctrl").args(["-l", "-p"]).output() {
                let stdout = String::from_utf8_lossy(&out.stdout);
                if let Some(wid) = parse_wmctrl_window_for_pid(&stdout, pid) {
                    let ok = crate::system::system_command("wmctrl")
                        .args(["-i", "-a", &wid])
                        .stdin(Stdio::null())
                        .stdout(Stdio::null())
                        .stderr(Stdio::null())
                        .status()
                        .map(|s| s.success())
                        .unwrap_or(false);
                    if ok {
                        return Ok("Finestra portata in primo piano.".to_string());
                    }
                }
            }
        }

        if find_in_path("xdotool").is_some() {
            let pid_s = pid.to_string();
            if let Ok(out) = crate::system::system_command("xdotool")
                .args(["search", "--pid", &pid_s])
                .output()
            {
                if let Some(wid) = String::from_utf8_lossy(&out.stdout).lines().next() {
                    let wid = wid.trim();
                    if !wid.is_empty() {
                        let ok = crate::system::system_command("xdotool")
                            .args(["windowactivate", "--sync", wid])
                            .stdin(Stdio::null())
                            .stdout(Stdio::null())
                            .stderr(Stdio::null())
                            .status()
                            .map(|s| s.success())
                            .unwrap_or(false);
                        if ok {
                            return Ok("Finestra attivata.".to_string());
                        }
                    }
                }
            }
        }

        if let Some(hint) = app_name_hint.map(str::trim).filter(|s| !s.is_empty()) {
            if find_in_path("wmctrl").is_some() {
                let _ = crate::system::system_command("wmctrl")
                    .args(["-a", hint])
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status();
                return Ok(format!("Passaggio a {hint}..."));
            }
        }

        Err("Installa 'wmctrl' o 'xdotool' su Linux per passare istantaneamente tra finestre aperte.".to_string())
    }
}

/// Gracefully closes a running app launched by HomeTV via SIGTERM.
pub fn close_running_app_blocking(registry: &RunningAppRegistry, pid: u32) -> Result<String, String> {
    if pid == 0 {
        return Err("PID non valido.".to_string());
    }

    #[cfg(unix)]
    {
        let status = crate::system::system_command("kill")
            .args(["-TERM", &pid.to_string()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map_err(|e| format!("Impossibile inviare SIGTERM al processo {pid}: {e}"))?;
        registry.unregister(pid);
        if status.success() {
            Ok("Applicazione chiusa.".to_string())
        } else {
            Ok("Applicazione già terminata e rimossa dalla lista.".to_string())
        }
    }

    #[cfg(not(unix))]
    {
        registry.unregister(pid);
        Ok("Rimossa dalla lista.".to_string())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LocalRoute {
    Home,
    ControlCenter,
    Switcher,
    VolumeDelta(i16),
    VolumeSet(u8),
    Mute,
    Ping,
}

pub fn parse_local_route(path: &str) -> Option<LocalRoute> {
    let (base, query) = match path.split_once('?') {
        Some((b, q)) => (b, Some(q)),
        None => (path, None),
    };

    match base {
        "/local/home" => Some(LocalRoute::Home),
        "/local/control-center" => Some(LocalRoute::ControlCenter),
        "/local/switcher" => Some(LocalRoute::Switcher),
        "/local/mute" => Some(LocalRoute::Mute),
        "/local/ping" => Some(LocalRoute::Ping),
        "/local/volume" => {
            let q = query?;
            for pair in q.split('&') {
                if let Some((k, v)) = pair.split_once('=') {
                    if k == "delta" {
                        if let Ok(d) = v.parse::<i16>() {
                            return Some(LocalRoute::VolumeDelta(d.clamp(-50, 50)));
                        }
                    } else if k == "set" {
                        if let Ok(pct) = v.parse::<u8>() {
                            return Some(LocalRoute::VolumeSet(pct.min(100)));
                        }
                    }
                }
            }
            None
        }
        _ => None,
    }
}

fn handle_local_client<F>(mut stream: TcpStream, on_action: &F)
where
    F: Fn(GlobalActionEvent) + Send + Sync + 'static,
{
    let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(800)));

    let mut buf = [0u8; 1024];
    let n = match stream.read(&mut buf) {
        Ok(n) if n > 0 => n,
        _ => return,
    };

    let req = String::from_utf8_lossy(&buf[..n]);
    let first_line = req.lines().next().unwrap_or("");
    let path = first_line.split_whitespace().nth(1).unwrap_or("");

    let Some(route) = parse_local_route(path) else {
        let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 9\r\nConnection: close\r\n\r\nNot Found");
        return;
    };

    let response_body = match route {
        LocalRoute::Ping => "{\"ok\":true}".to_string(),
        LocalRoute::Home => {
            on_action(GlobalActionEvent {
                action: "home".to_string(),
                audio: None,
                source: Some("hotkey".to_string()),
            });
            "{\"ok\":true,\"action\":\"home\"}".to_string()
        }
        LocalRoute::ControlCenter => {
            on_action(GlobalActionEvent {
                action: "control_center".to_string(),
                audio: None,
                source: Some("hotkey".to_string()),
            });
            "{\"ok\":true,\"action\":\"control_center\"}".to_string()
        }
        LocalRoute::Switcher => {
            on_action(GlobalActionEvent {
                action: "switcher".to_string(),
                audio: None,
                source: Some("hotkey".to_string()),
            });
            "{\"ok\":true,\"action\":\"switcher\"}".to_string()
        }
        LocalRoute::VolumeDelta(delta) => {
            let current = crate::hardware::get_audio_state_blocking().volume_percent as i16;
            let target = (current + delta).clamp(0, 100) as u8;
            let audio = set_audio_volume_blocking(target).ok();
            on_action(GlobalActionEvent {
                action: "volume".to_string(),
                audio: audio.clone(),
                source: Some("hotkey".to_string()),
            });
            serde_json::json!({ "ok": true, "action": "volume", "volume": target }).to_string()
        }
        LocalRoute::VolumeSet(pct) => {
            let audio = set_audio_volume_blocking(pct).ok();
            on_action(GlobalActionEvent {
                action: "volume".to_string(),
                audio: audio.clone(),
                source: Some("hotkey".to_string()),
            });
            serde_json::json!({ "ok": true, "action": "volume", "volume": pct }).to_string()
        }
        LocalRoute::Mute => {
            let audio = toggle_audio_mute_blocking().ok();
            on_action(GlobalActionEvent {
                action: "mute".to_string(),
                audio: audio.clone(),
                source: Some("hotkey".to_string()),
            });
            "{\"ok\":true,\"action\":\"mute\"}".to_string()
        }
    };

    let resp = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        response_body.len(),
        response_body
    );
    let _ = stream.write_all(resp.as_bytes());
}

/// Starts the lightweight loopback-only local control server (`127.0.0.1:8766`)
/// used by Openbox global shortcuts to raise HomeTV / Control Center / Switcher / Volume HUD.
pub fn spawn_local_control_server<F>(on_action: F)
where
    F: Fn(GlobalActionEvent) + Send + Sync + 'static,
{
    let callback = Arc::new(on_action);
    let _ = std::thread::Builder::new()
        .name("hometv-local-ctrl".to_string())
        .stack_size(LOCAL_SERVER_STACK_SIZE)
        .spawn(move || {
            let addr = format!("127.0.0.1:{LOCAL_CONTROL_PORT}");
            let Ok(listener) = TcpListener::bind(&addr) else {
                return;
            };
            for incoming in listener.incoming() {
                let Ok(stream) = incoming else {
                    continue;
                };
                if let Ok(peer) = stream.peer_addr() {
                    if !peer.ip().is_loopback() {
                        continue;
                    }
                }
                handle_local_client(stream, &*callback);
            }
        });
}

/// Lightweight Linux-only global gamepad Guide/Home button watcher (`/dev/input/js0`).
/// Works even when Chromium / YouTube / Jellyfin has focus so the Xbox Guide button
/// (or Back+Start combo) brings up the HomeTV Global Control Center.
#[cfg(target_os = "linux")]
pub fn spawn_linux_global_gamepad_watcher<F>(on_action: F)
where
    F: Fn(GlobalActionEvent) + Send + Sync + 'static,
{
    let _ = std::thread::Builder::new()
        .name("hometv-js-guide".to_string())
        .stack_size(64 * 1024)
        .spawn(move || {
            use std::fs::File;
            let mut back_down = false;
            let mut start_down = false;
            loop {
                let Ok(mut file) = File::open("/dev/input/js0") else {
                    std::thread::sleep(Duration::from_secs(4));
                    continue;
                };
                let mut ev = [0u8; 8];
                while file.read_exact(&mut ev).is_ok() {
                    let value = i16::from_le_bytes([ev[4], ev[5]]);
                    let ev_type = ev[6] & 0x7F; // strip JS_EVENT_INIT
                    let number = ev[7];
                    if ev_type != 1 {
                        continue; // button events only
                    }
                    let pressed = value != 0;
                    // Standard Linux xpad / xone mapping: 6=Back, 7=Start, 8=Guide
                    if number == 6 {
                        back_down = pressed;
                    } else if number == 7 {
                        start_down = pressed;
                    }
                    if (number == 8 && pressed) || (pressed && back_down && start_down) {
                        on_action(GlobalActionEvent {
                            action: "control_center".to_string(),
                            audio: None,
                            source: Some("gamepad_global".to_string()),
                        });
                    }
                }
                std::thread::sleep(Duration::from_secs(2));
            }
        });
}

#[cfg(not(target_os = "linux"))]
pub fn spawn_linux_global_gamepad_watcher<F>(_on_action: F)
where
    F: Fn(GlobalActionEvent) + Send + Sync + 'static,
{
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_local_route_handles_all_global_endpoints() {
        assert_eq!(parse_local_route("/local/home"), Some(LocalRoute::Home));
        assert_eq!(
            parse_local_route("/local/control-center"),
            Some(LocalRoute::ControlCenter)
        );
        assert_eq!(
            parse_local_route("/local/switcher"),
            Some(LocalRoute::Switcher)
        );
        assert_eq!(parse_local_route("/local/mute"), Some(LocalRoute::Mute));
        assert_eq!(
            parse_local_route("/local/volume?delta=5"),
            Some(LocalRoute::VolumeDelta(5))
        );
        assert_eq!(
            parse_local_route("/local/volume?delta=-10"),
            Some(LocalRoute::VolumeDelta(-10))
        );
        assert_eq!(
            parse_local_route("/local/volume?set=75"),
            Some(LocalRoute::VolumeSet(75))
        );
        assert_eq!(parse_local_route("/local/unknown"), None);
    }

    #[test]
    fn running_app_registry_registers_and_unregisters() {
        let reg = RunningAppRegistry::new();
        reg.register(
            999999,
            "youtube-tv".to_string(),
            "YouTube TV".to_string(),
            "youtube".to_string(),
            Some("#FF0033".to_string()),
        );
        // On non-Linux, list returns entries without /proc pruning
        #[cfg(not(target_os = "linux"))]
        {
            assert_eq!(reg.list().len(), 1);
            assert_eq!(reg.list()[0].app_id, "youtube-tv");
        }
        reg.unregister(999999);
        assert!(reg.list().is_empty());
    }

    #[test]
    fn parse_wmctrl_window_for_pid_extracts_matching_hex_id() {
        let sample = "0x01200003  0 1421 hometv YouTube TV - Chromium\n0x01400007  0 1890 hometv HomeTV\n";
        assert_eq!(
            parse_wmctrl_window_for_pid(sample, 1421).as_deref(),
            Some("0x01200003")
        );
        assert_eq!(
            parse_wmctrl_window_for_pid(sample, 1890).as_deref(),
            Some("0x01400007")
        );
        assert_eq!(parse_wmctrl_window_for_pid(sample, 9999), None);
    }

    #[test]
    fn parse_proc_stat_is_alive_prunes_zombies_and_dead_processes() {
        assert!(parse_proc_stat_is_alive("1421 (chromium) S 1000 1421 1421 0 -1 4194304"));
        assert!(parse_proc_stat_is_alive("1421 (Web Content (1)) R 1000 1421 1421"));
        assert!(!parse_proc_stat_is_alive("1421 (chromium) Z 1000 1421 1421"));
        assert!(!parse_proc_stat_is_alive("1421 (Web (Z) App) Z 1000 1421"));
        assert!(!parse_proc_stat_is_alive("1421 (chromium) X 1000 1421"));
        assert!(!parse_proc_stat_is_alive("malformed"));
        assert!(!parse_proc_stat_is_alive("1421 (chromium)"));
    }

    #[test]
    fn format_wmctrl_window_id_normalizes_decimal_and_hex() {
        assert_eq!(
            format_wmctrl_window_id("18874371").as_deref(),
            Some("0x01200003")
        );
        assert_eq!(
            format_wmctrl_window_id("0x01400007").as_deref(),
            Some("0x01400007")
        );
        assert_eq!(format_wmctrl_window_id("bad;id"), None);
        assert_eq!(format_wmctrl_window_id(""), None);
    }

    #[test]
    fn compute_overlay_geometry_fits_1080p_and_720p_cleanly() {
        let (cx, cy, cw, ch) = compute_overlay_geometry(OverlayKind::ControlCenter, 1920, 1080);
        assert_eq!(cw, 440);
        assert_eq!(cx, 1920 - 440 - 24);
        assert!(cy >= 0 && ch <= 1024);

        let (sx, sy, sw, sh) = compute_overlay_geometry(OverlayKind::Switcher, 1920, 1080);
        assert_eq!(sw, 1040);
        assert_eq!(sx, (1920 - 1040) / 2);
        assert_eq!(sh, 560);
        assert!(sy > 0);

        let (vx, vy, vw, vh) = compute_overlay_geometry(OverlayKind::VolumeHud, 1280, 720);
        assert_eq!(vw, 520);
        assert_eq!(vh, 92);
        assert_eq!(vx, (1280 - 520) / 2);
        assert_eq!(vy, 24);
    }
}
