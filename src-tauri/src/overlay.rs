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
            guard.retain(|e| std::path::Path::new(&format!("/proc/{}", e.pid)).exists());
        }
        guard.clone()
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
}
