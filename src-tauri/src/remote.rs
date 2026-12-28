use crate::apps::load_or_init_apps;
use crate::hardware::{
    detect_lan_ipv4, get_audio_state_blocking, get_display_state_blocking,
    get_now_playing_blocking, set_audio_sink_blocking, set_audio_volume_blocking,
    set_display_state_blocking, toggle_audio_mute_blocking,
};
use crate::system::find_in_path;
#[cfg(target_os = "linux")]
use crate::system::system_command;
use serde::{Deserialize, Serialize};
#[cfg(target_os = "linux")]
use std::env;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
#[cfg(target_os = "linux")]
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const MAX_REMOTE_TYPE_TEXT_CHARS: usize = 256;
const MAX_REMOTE_HEADER_BYTES: usize = 4096;
const MAX_REMOTE_BODY_BYTES: usize = 16384;
const MAX_REMOTE_WORKERS: usize = 8;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RemoteServerStatus {
    pub running: bool,
    pub port: u16,
    pub lan_ip: String,
    pub url: String,
    pub pin_required: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RemoteCommandPayload {
    pub action: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RemoteDispatchTarget {
    Launcher,
    External,
    Audio,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RemoteDispatchOutcome {
    pub ok: bool,
    pub target: RemoteDispatchTarget,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// Abstraction for injecting keyboard/media input into active external X11 applications
/// (such as Chromium/YouTube TV, Jellyfin, Kodi, VLC) when HomeTV is not the focused window.
pub trait ExternalInputDispatcher: Send + Sync {
    fn dispatch_external(&self, cmd: &RemoteCommandPayload) -> Result<(), String>;
}

/// Production X11 external-window dispatcher powered by `xdotool`.
/// Uses `system_command` so AppImage `LD_LIBRARY_PATH`/`LD_PRELOAD` never breaks host binaries,
/// and guarantees `DISPLAY` defaults to `:0`.
pub struct XdotoolDispatcher;

impl ExternalInputDispatcher for XdotoolDispatcher {
    fn dispatch_external(&self, cmd: &RemoteCommandPayload) -> Result<(), String> {
        let args = map_action_to_xdotool_args(&cmd.action, cmd.value.as_deref())?;

        #[cfg(not(target_os = "linux"))]
        {
            let _ = args;
            return Err(
                "Controllo remoto di app esterne (YouTube/Jellyfin) disponibile sull'host Linux X11 con xdotool."
                    .to_string(),
            );
        }

        #[cfg(target_os = "linux")]
        {
            let Some(xdotool_bin) = find_in_path("xdotool") else {
                return Err(
                    "Installa 'xdotool' su Debian (sudo apt install -y xdotool) per controllare YouTube e le app esterne dal telecomando."
                        .to_string(),
                );
            };

            let display = env::var("DISPLAY")
                .ok()
                .filter(|v| !v.trim().is_empty())
                .unwrap_or_else(|| ":0".to_string());

            // Check that an active X11 window exists before injecting keys
            let active_win = system_command(&xdotool_bin)
                .env("DISPLAY", &display)
                .arg("getactivewindow")
                .stdin(Stdio::null())
                .output()
                .map_err(|e| format!("Impossibile interrogare la finestra X11 attiva: {e}"))?;

            let win_id = String::from_utf8_lossy(&active_win.stdout).trim().to_string();
            if !active_win.status.success() || win_id.is_empty() {
                return Err(
                    "Nessuna finestra esterna attiva rilevata su DISPLAY (riapri YouTube o premi Home)."
                        .to_string(),
                );
            }

            // Ensure we never send XTest keys to HomeTV itself
            if let Ok(pid_out) = system_command(&xdotool_bin)
                .env("DISPLAY", &display)
                .args(["getwindowpid", &win_id])
                .stdin(Stdio::null())
                .output()
            {
                if pid_out.status.success() {
                    if let Ok(win_pid) =
                        String::from_utf8_lossy(&pid_out.stdout).trim().parse::<u32>()
                    {
                        if win_pid == std::process::id() {
                            return Err(
                                "HomeTV è la finestra attiva: nessun input inviato all'app esterna."
                                    .to_string(),
                            );
                        }
                    }
                }
            }

            let out = system_command(&xdotool_bin)
                .env("DISPLAY", &display)
                .args(&args)
                .stdin(Stdio::null())
                .output()
                .map_err(|e| format!("Errore invio comando X11 via xdotool: {e}"))?;

            if !out.status.success() {
                let stderr = String::from_utf8_lossy(&out.stderr);
                return Err(format!(
                    "xdotool non ha potuto inviare il comando all'app attiva: {}",
                    stderr.trim()
                ));
            }

            Ok(())
        }
    }
}

/// Maps a remote action to shell-free `xdotool` argv for controlling external X11 apps
/// (YouTube TV in Chromium, Jellyfin, Kodi, VLC, etc.).
pub fn map_action_to_xdotool_args(action: &str, value: Option<&str>) -> Result<Vec<String>, String> {
    let key = match action {
        "nav_up" => Some("Up"),
        "nav_down" => Some("Down"),
        "nav_left" => Some("Left"),
        "nav_right" => Some("Right"),
        "select" => Some("Return"),
        "back" => Some("Escape"),
        "play_pause" => Some("space"),
        "media_next" => Some("XF86AudioNext"),
        "media_prev" => Some("XF86AudioPrev"),
        "fullscreen_toggle" => Some("f"),
        "mouse_click" => {
            return Ok(vec!["click".to_string(), "1".to_string()]);
        }
        "mouse_right_click" => {
            return Ok(vec!["click".to_string(), "3".to_string()]);
        }
        "mouse_scroll" => {
            let btn = match value.unwrap_or("down").trim() {
                "up" => "4",
                _ => "5",
            };
            return Ok(vec!["click".to_string(), btn.to_string()]);
        }
        "mouse_move" => {
            let raw = value.unwrap_or("");
            let Some((xs, ys)) = raw.split_once(',') else {
                return Err("Coordinate mouse_move non valide (atteso 'dx,dy').".to_string());
            };
            let dx = xs
                .trim()
                .parse::<i32>()
                .map_err(|_| "dx mouse_move non valido.".to_string())?
                .clamp(-300, 300);
            let dy = ys
                .trim()
                .parse::<i32>()
                .map_err(|_| "dy mouse_move non valido.".to_string())?
                .clamp(-300, 300);
            return Ok(vec![
                "mousemove_relative".to_string(),
                "--".to_string(),
                dx.to_string(),
                dy.to_string(),
            ]);
        }
        "type_text" => {
            let raw = value.unwrap_or("");
            let cleaned: String = raw
                .chars()
                .filter(|c| !c.is_control())
                .take(MAX_REMOTE_TYPE_TEXT_CHARS)
                .collect();
            let trimmed = cleaned.trim();
            if trimmed.is_empty() {
                return Err("Testo vuoto da inviare all'app esterna.".to_string());
            }
            return Ok(vec![
                "type".to_string(),
                "--clearmodifiers".to_string(),
                "--delay".to_string(),
                "12".to_string(),
                "--".to_string(),
                trimmed.to_string(),
            ]);
        }
        _ => None,
    };

    if let Some(k) = key {
        Ok(vec![
            "key".to_string(),
            "--clearmodifiers".to_string(),
            k.to_string(),
        ])
    } else {
        Err(format!(
            "Azione '{action}' non mappabile su finestra esterna."
        ))
    }
}

/// Returns true if an action is an input/playback command that should be forwarded
/// to the active external app when HomeTV is not focused.
pub fn is_external_forwardable_action(action: &str) -> bool {
    matches!(
        action,
        "nav_up"
            | "nav_down"
            | "nav_left"
            | "nav_right"
            | "select"
            | "back"
            | "type_text"
            | "play_pause"
            | "media_next"
            | "media_prev"
            | "fullscreen_toggle"
            | "mouse_move"
            | "mouse_click"
            | "mouse_right_click"
            | "mouse_scroll"
    )
}

/// Returns true if an action should ALWAYS raise and control the HomeTV launcher itself.
pub fn is_launcher_only_action(action: &str) -> bool {
    matches!(
        action,
        "home"
            | "open_casaos"
            | "open_screensaver"
            | "open_control_center"
            | "open_search"
            | "open_settings"
            | "launch_app"
    )
}

pub fn is_allowed_remote_action(action: &str) -> bool {
    is_external_forwardable_action(action)
        || is_launcher_only_action(action)
        || matches!(
            action,
            "volume_up"
                | "volume_down"
                | "volume_mute"
                | "volume_set"
                | "set_audio_sink"
                | "display_brightness"
                | "night_mode_toggle"
                | "transmission_pause_all"
                | "transmission_resume_all"
                | "transmission_toggle_alt_speed"
        )
}

/// Routes a validated remote command to host audio, active external app, or HomeTV launcher.
pub fn dispatch_remote_command<F, G>(
    cmd: RemoteCommandPayload,
    is_launcher_focused: &G,
    external_dispatcher: &dyn ExternalInputDispatcher,
    on_launcher_command: &F,
) -> RemoteDispatchOutcome
where
    F: Fn(RemoteCommandPayload),
    G: Fn() -> bool,
{
    match cmd.action.as_str() {
        "volume_up" => {
            let cur = get_audio_state_blocking();
            let _ = set_audio_volume_blocking(cur.volume_percent.saturating_add(5));
            on_launcher_command(cmd);
            RemoteDispatchOutcome {
                ok: true,
                target: RemoteDispatchTarget::Audio,
                error: None,
            }
        }
        "volume_down" => {
            let cur = get_audio_state_blocking();
            let _ = set_audio_volume_blocking(cur.volume_percent.saturating_sub(5));
            on_launcher_command(cmd);
            RemoteDispatchOutcome {
                ok: true,
                target: RemoteDispatchTarget::Audio,
                error: None,
            }
        }
        "volume_mute" => {
            let _ = toggle_audio_mute_blocking();
            on_launcher_command(cmd);
            RemoteDispatchOutcome {
                ok: true,
                target: RemoteDispatchTarget::Audio,
                error: None,
            }
        }
        "volume_set" => {
            let Some(pct) = cmd
                .value
                .as_deref()
                .and_then(|v| v.trim().parse::<u8>().ok())
            else {
                return RemoteDispatchOutcome {
                    ok: false,
                    target: RemoteDispatchTarget::Audio,
                    error: Some("Valore volume non valido (0-100).".to_string()),
                };
            };
            let _ = set_audio_volume_blocking(pct.min(100));
            on_launcher_command(cmd);
            RemoteDispatchOutcome {
                ok: true,
                target: RemoteDispatchTarget::Audio,
                error: None,
            }
        }
        "set_audio_sink" => {
            let sink = cmd.value.as_deref().unwrap_or("").trim();
            match set_audio_sink_blocking(sink) {
                Ok(_) => RemoteDispatchOutcome {
                    ok: true,
                    target: RemoteDispatchTarget::Audio,
                    error: None,
                },
                Err(err) => RemoteDispatchOutcome {
                    ok: false,
                    target: RemoteDispatchTarget::Audio,
                    error: Some(err),
                },
            }
        }
        "display_brightness" => {
            let Some(pct) = cmd
                .value
                .as_deref()
                .and_then(|v| v.trim().parse::<u8>().ok())
            else {
                return RemoteDispatchOutcome {
                    ok: false,
                    target: RemoteDispatchTarget::Audio,
                    error: Some("Valore luminosità non valido (35-100).".to_string()),
                };
            };
            let cur = get_display_state_blocking();
            let _ = set_display_state_blocking(pct.clamp(35, 100), cur.night_mode);
            RemoteDispatchOutcome {
                ok: true,
                target: RemoteDispatchTarget::Audio,
                error: None,
            }
        }
        "night_mode_toggle" => {
            let cur = get_display_state_blocking();
            let _ = set_display_state_blocking(cur.brightness_percent, !cur.night_mode);
            RemoteDispatchOutcome {
                ok: true,
                target: RemoteDispatchTarget::Audio,
                error: None,
            }
        }
        "transmission_pause_all" | "transmission_resume_all" | "transmission_toggle_alt_speed" => {
            on_launcher_command(cmd);
            RemoteDispatchOutcome {
                ok: true,
                target: RemoteDispatchTarget::Audio,
                error: None,
            }
        }
        action if matches!(action, "mouse_move" | "mouse_click" | "mouse_right_click" | "mouse_scroll") => {
            match external_dispatcher.dispatch_external(&cmd) {
                Ok(()) => RemoteDispatchOutcome {
                    ok: true,
                    target: RemoteDispatchTarget::External,
                    error: None,
                },
                Err(err) => RemoteDispatchOutcome {
                    ok: false,
                    target: RemoteDispatchTarget::External,
                    error: Some(err),
                },
            }
        }
        action if is_external_forwardable_action(action) && !is_launcher_focused() => {
            match external_dispatcher.dispatch_external(&cmd) {
                Ok(()) => RemoteDispatchOutcome {
                    ok: true,
                    target: RemoteDispatchTarget::External,
                    error: None,
                },
                Err(err) => RemoteDispatchOutcome {
                    ok: false,
                    target: RemoteDispatchTarget::External,
                    error: Some(err),
                },
            }
        }
        _ => {
            on_launcher_command(cmd);
            RemoteDispatchOutcome {
                ok: true,
                target: RemoteDispatchTarget::Launcher,
                error: None,
            }
        }
    }
}

pub struct RemoteServerHandle {
    running: Arc<AtomicBool>,
    port: u16,
    pin: String,
    last_error: Option<String>,
}

pub struct RemoteServerManager {
    inner: Mutex<Option<RemoteServerHandle>>,
}

impl RemoteServerManager {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(None),
        }
    }

    pub fn stop(&self) {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(handle) = guard.take() {
            handle.running.store(false, Ordering::SeqCst);
            // Wake the blocking accept() loop cleanly
            let _ = TcpStream::connect_timeout(
                &format!("127.0.0.1:{}", handle.port).parse().unwrap(),
                Duration::from_millis(80),
            );
        }
    }

    pub fn status(&self, configured_port: u16, configured_pin: &str) -> RemoteServerStatus {
        let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let lan_ip = detect_lan_ipv4();
        if let Some(handle) = guard.as_ref() {
            let is_running = handle.running.load(Ordering::SeqCst);
            let url = build_remote_url(&lan_ip, handle.port, &handle.pin);
            return RemoteServerStatus {
                running: is_running,
                port: handle.port,
                lan_ip,
                url,
                pin_required: !handle.pin.is_empty(),
                error: handle.last_error.clone(),
            };
        }
        RemoteServerStatus {
            running: false,
            port: configured_port,
            lan_ip: lan_ip.clone(),
            url: build_remote_url(&lan_ip, configured_port, configured_pin),
            pin_required: !configured_pin.trim().is_empty(),
            error: None,
        }
    }

    pub fn sync<F, G>(
        &self,
        enabled: bool,
        port: u16,
        pin: String,
        apps_path: PathBuf,
        is_launcher_focused: G,
        on_command: F,
    ) -> RemoteServerStatus
    where
        F: Fn(RemoteCommandPayload) + Send + Sync + 'static,
        G: Fn() -> bool + Send + Sync + 'static,
    {
        let clean_pin = pin.trim().to_string();
        {
            let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(handle) = guard.as_ref() {
                if enabled
                    && handle.running.load(Ordering::SeqCst)
                    && handle.port == port
                    && handle.pin == clean_pin
                {
                    let lan_ip = detect_lan_ipv4();
                    return RemoteServerStatus {
                        running: true,
                        port,
                        lan_ip: lan_ip.clone(),
                        url: build_remote_url(&lan_ip, port, &clean_pin),
                        pin_required: !clean_pin.is_empty(),
                        error: None,
                    };
                }
            }
        }

        self.stop();

        if !enabled {
            return self.status(port, &clean_pin);
        }

        let bind_addr = format!("0.0.0.0:{port}");
        let listener = match TcpListener::bind(&bind_addr) {
            Ok(l) => l,
            Err(e) => {
                let lan_ip = detect_lan_ipv4();
                return RemoteServerStatus {
                    running: false,
                    port,
                    lan_ip: lan_ip.clone(),
                    url: build_remote_url(&lan_ip, port, &clean_pin),
                    pin_required: !clean_pin.is_empty(),
                    error: Some(format!(
                        "Impossibile avviare il telecomando sulla porta {port}: {e}"
                    )),
                };
            }
        };

        let _ = listener.set_nonblocking(false);
        let running = Arc::new(AtomicBool::new(true));
        let running_thread = Arc::clone(&running);
        let pin_thread = clean_pin.clone();
        let cb = Arc::new(on_command);
        let focus_check = Arc::new(is_launcher_focused);
        let external_dispatcher: Arc<dyn ExternalInputDispatcher> = Arc::new(XdotoolDispatcher);

        let _ = std::thread::Builder::new()
            .name("hometv-remote".to_string())
            .stack_size(256 * 1024)
            .spawn(move || {
                let active_workers = Arc::new(AtomicUsize::new(0));
                for incoming in listener.incoming() {
                    if !running_thread.load(Ordering::SeqCst) {
                        break;
                    }
                    if let Ok(mut stream) = incoming {
                        let mut cur = active_workers.load(Ordering::SeqCst);
                        let acquired = loop {
                            if cur >= MAX_REMOTE_WORKERS {
                                break false;
                            }
                            match active_workers.compare_exchange(
                                cur,
                                cur + 1,
                                Ordering::SeqCst,
                                Ordering::SeqCst,
                            ) {
                                Ok(_) => break true,
                                Err(actual) => cur = actual,
                            }
                        };

                        if !acquired {
                            let _ = stream.set_write_timeout(Some(Duration::from_millis(250)));
                            write_http_response(
                                &mut stream,
                                "503 Service Unavailable",
                                "application/json",
                                br#"{"ok":false,"error":"Server telecomando occupato, riprova."}"#,
                            );
                            continue;
                        }

                        struct WorkerSlotGuard(Arc<AtomicUsize>);
                        impl Drop for WorkerSlotGuard {
                            fn drop(&mut self) {
                                self.0.fetch_sub(1, Ordering::SeqCst);
                            }
                        }

                        let slot_guard = WorkerSlotGuard(Arc::clone(&active_workers));
                        let pin_worker = pin_thread.clone();
                        let apps_path_worker = apps_path.clone();
                        let focus_worker = Arc::clone(&focus_check);
                        let dispatcher_worker = Arc::clone(&external_dispatcher);
                        let cb_worker = Arc::clone(&cb);

                        let spawn_res = std::thread::Builder::new()
                            .name("hometv-remote-worker".to_string())
                            .stack_size(128 * 1024)
                            .spawn(move || {
                                let _guard = slot_guard;
                                let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
                                let _ = stream.set_write_timeout(Some(Duration::from_secs(3)));
                                handle_http_connection(
                                    &mut stream,
                                    &pin_worker,
                                    &apps_path_worker,
                                    focus_worker.as_ref(),
                                    dispatcher_worker.as_ref(),
                                    cb_worker.as_ref(),
                                );
                            });

                        if spawn_res.is_err() {
                            // slot_guard dropped here automatically if spawn fails
                        }
                    }
                }
            });

        {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            *guard = Some(RemoteServerHandle {
                running,
                port,
                pin: clean_pin.clone(),
                last_error: None,
            });
        }

        self.status(port, &clean_pin)
    }
}

pub fn build_remote_url(lan_ip: &str, port: u16, pin: &str) -> String {
    let base = format!("http://{lan_ip}:{port}");
    if pin.trim().is_empty() {
        base
    } else {
        format!("{base}/?pin={}", pin.trim())
    }
}

pub fn validate_remote_pin(expected_pin: &str, provided_pin: Option<&str>) -> bool {
    let expected = expected_pin.trim();
    if expected.is_empty() {
        return true;
    }
    provided_pin.map(|p| p.trim() == expected).unwrap_or(false)
}

fn write_http_response(stream: &mut TcpStream, status: &str, content_type: &str, body: &[u8]) {
    let header = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(header.as_bytes());
    let _ = stream.write_all(body);
}

fn find_header_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n")
}

pub(crate) fn status_for_dispatch_outcome(outcome: &RemoteDispatchOutcome) -> &'static str {
    if outcome.ok {
        return "200 OK";
    }
    let err_lower = outcome
        .error
        .as_deref()
        .unwrap_or("")
        .to_ascii_lowercase();
    if err_lower.contains("nessuna finestra")
        || err_lower.contains("finestra esterna") && !err_lower.contains("xdotool")
        || err_lower.contains("finestra attiva") && !err_lower.contains("impossibile interrogare")
    {
        "422 Unprocessable Entity"
    } else if err_lower.contains("xdotool")
        || err_lower.contains("linux x11")
        || err_lower.contains("impossibile interrogare")
        || err_lower.contains("display")
    {
        "503 Service Unavailable"
    } else {
        "422 Unprocessable Entity"
    }
}

fn handle_http_connection<F, G>(
    stream: &mut TcpStream,
    expected_pin: &str,
    apps_path: &PathBuf,
    is_launcher_focused: &G,
    external_dispatcher: &dyn ExternalInputDispatcher,
    on_command: &F,
) where
    F: Fn(RemoteCommandPayload),
    G: Fn() -> bool,
{
    let mut head_buf = [0u8; MAX_REMOTE_HEADER_BYTES];
    let mut head_len = 0usize;
    let header_end = loop {
        if let Some(pos) = find_header_end(&head_buf[..head_len]) {
            break pos;
        }
        if head_len >= head_buf.len() {
            write_http_response(
                stream,
                "413 Payload Too Large",
                "application/json",
                br#"{"error":"Intestazioni richiesta troppo grandi"}"#,
            );
            return;
        }
        match stream.read(&mut head_buf[head_len..]) {
            Ok(0) => return,
            Ok(n) => head_len += n,
            Err(_) => return,
        }
    };

    let head = String::from_utf8_lossy(&head_buf[..header_end]);
    let body_start = header_end + 4;
    let already_read_body = &head_buf[body_start..head_len];

    let mut lines = head.lines();
    let Some(request_line) = lines.next() else {
        return;
    };
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let raw_path = parts.next().unwrap_or("/");
    let path = raw_path.split('?').next().unwrap_or("/");

    let mut header_pin: Option<String> = None;
    let mut content_length: Option<usize> = None;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("x-hometv-pin") {
                header_pin = Some(v.trim().to_string());
            } else if k.trim().eq_ignore_ascii_case("content-length") {
                let Ok(len) = v.trim().parse::<usize>() else {
                    write_http_response(
                        stream,
                        "400 Bad Request",
                        "application/json",
                        br#"{"error":"Content-Length non valido"}"#,
                    );
                    return;
                };
                if len > MAX_REMOTE_BODY_BYTES {
                    write_http_response(
                        stream,
                        "413 Payload Too Large",
                        "application/json",
                        br#"{"error":"Payload comando troppo grande"}"#,
                    );
                    return;
                }
                content_length = Some(len);
            }
        }
    }

    match (method, path) {
        ("GET", "/") | ("GET", "/index.html") => {
            write_http_response(
                stream,
                "200 OK",
                "text/html; charset=utf-8",
                REMOTE_HTML.as_bytes(),
            );
        }
        ("GET", "/api/state") => {
            if !validate_remote_pin(expected_pin, header_pin.as_deref()) {
                write_http_response(
                    stream,
                    "401 Unauthorized",
                    "application/json",
                    br#"{"error":"PIN richiesto o non valido"}"#,
                );
                return;
            }
            let apps = load_or_init_apps(apps_path).unwrap_or_default();
            let audio = get_audio_state_blocking();
            let display = get_display_state_blocking();
            let now_playing = get_now_playing_blocking();
            let launcher_focused = is_launcher_focused();
            let payload = serde_json::json!({
                "apps": apps.iter().map(|a| serde_json::json!({
                    "id": a.id,
                    "name": a.name,
                    "accent": a.accent
                })).collect::<Vec<_>>(),
                "audio": audio,
                "display": display,
                "now_playing": now_playing,
                "pin_required": !expected_pin.is_empty(),
                "target_mode": if launcher_focused { "launcher" } else { "external" },
                "xdotool_available": find_in_path("xdotool").is_some()
            });
            let json = serde_json::to_vec(&payload).unwrap_or_else(|_| b"{}".to_vec());
            write_http_response(stream, "200 OK", "application/json", &json);
        }
        ("POST", "/api/command") => {
            if !validate_remote_pin(expected_pin, header_pin.as_deref()) {
                write_http_response(
                    stream,
                    "401 Unauthorized",
                    "application/json",
                    br#"{"error":"PIN richiesto o non valido"}"#,
                );
                return;
            }

            let mut owned_body = Vec::new();
            let body_bytes: &[u8] = if let Some(target_len) = content_length {
                if already_read_body.len() >= target_len {
                    &already_read_body[..target_len]
                } else {
                    owned_body.reserve(target_len);
                    owned_body.extend_from_slice(already_read_body);
                    let mut chunk = [0u8; 2048];
                    while owned_body.len() < target_len {
                        let remaining = target_len - owned_body.len();
                        let to_read = remaining.min(chunk.len());
                        match stream.read(&mut chunk[..to_read]) {
                            Ok(0) => {
                                write_http_response(
                                    stream,
                                    "400 Bad Request",
                                    "application/json",
                                    br#"{"error":"Corpo richiesta incompleto"}"#,
                                );
                                return;
                            }
                            Ok(n) => owned_body.extend_from_slice(&chunk[..n]),
                            Err(_) => {
                                write_http_response(
                                    stream,
                                    "400 Bad Request",
                                    "application/json",
                                    br#"{"error":"Timeout lettura corpo richiesta"}"#,
                                );
                                return;
                            }
                        }
                    }
                    &owned_body
                }
            } else {
                already_read_body
            };

            let body = String::from_utf8_lossy(body_bytes);
            let Ok(cmd) = serde_json::from_str::<RemoteCommandPayload>(body.trim()) else {
                write_http_response(
                    stream,
                    "400 Bad Request",
                    "application/json",
                    br#"{"error":"JSON comando non valido"}"#,
                );
                return;
            };
            if !is_allowed_remote_action(&cmd.action) {
                write_http_response(
                    stream,
                    "400 Bad Request",
                    "application/json",
                    br#"{"error":"Azione non supportata"}"#,
                );
                return;
            }

            let outcome = dispatch_remote_command(
                cmd,
                is_launcher_focused,
                external_dispatcher,
                on_command,
            );
            let status = status_for_dispatch_outcome(&outcome);
            let json = serde_json::to_vec(&outcome).unwrap_or_else(|_| br#"{"ok":false}"#.to_vec());
            write_http_response(stream, status, "application/json", &json);
        }
        _ => {
            write_http_response(
                stream,
                "404 Not Found",
                "application/json",
                br#"{"error":"Not Found"}"#,
            );
        }
    }
}

const REMOTE_HTML: &str = r#"<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,minimum-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover" />
<title>HomeTV Remote</title>
<style>
  :root{color-scheme:dark;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display",system-ui,sans-serif;--bg:#0b0d12;--card:#13161f;--elev:#1b202c;--line:rgba(255,255,255,.1);--accent:#38bdf8;}
  *{box-sizing:border-box;-webkit-tap-highlight-color:transparent;-webkit-touch-callout:none;}
  html,body{height:100%;margin:0;padding:0;background:var(--bg);color:#fff;touch-action:manipulation;overscroll-behavior:none;-webkit-text-size-adjust:100%;user-select:none;-webkit-user-select:none;}
  body{display:flex;flex-direction:column;max-width:460px;margin-inline:auto;overflow:hidden;}
  header{display:flex;align-items:center;justify-content:space-between;padding:calc(12px + env(safe-area-inset-top,0px)) 16px 10px;background:var(--bg);border-bottom:1px solid var(--line);flex-shrink:0;}
  h1{font-size:15px;letter-spacing:.16em;text-transform:uppercase;margin:0;font-weight:700;}
  .badge{font-size:11px;font-weight:600;padding:4px 10px;border-radius:99px;background:#1a2234;border:1px solid rgba(56,189,248,.38);color:#bae6fd;}
  .badge.ext{background:#122922;border-color:rgba(52,211,153,.45);color:#a7f3d0;}
  main{flex:1;min-height:0;overflow-y:auto;padding:14px 14px 18px;display:flex;flex-direction:column;gap:12px;}
  .pane{display:none;flex-direction:column;gap:12px;flex:1;min-height:0;}
  .pane.active{display:flex;}
  .card{background:var(--card);border:1px solid var(--line);border-radius:20px;padding:14px;}
  .sec{font-size:11px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:rgba(255,255,255,.55);margin-bottom:8px;display:flex;align-items:center;justify-content:space-between;}
  button{border:1px solid var(--line);background:var(--elev);color:#fff;border-radius:16px;font-size:14px;font-weight:600;padding:13px 10px;cursor:pointer;touch-action:manipulation;user-select:none;-webkit-user-select:none;transition:transform .1s ease,background .1s ease;}
  button:active{transform:scale(.95);background:#283044;}
  .dpad{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;padding:14px;}
  .dpad button{padding:18px 10px;font-size:18px;border-radius:18px;}
  .ok{background:#fff;color:#000;border-color:#fff;border-radius:50%!important;aspect-ratio:1/1;font-size:16px!important;font-weight:700;}
  .ok:active{background:#e2e8f0;}
  .row{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;}
  .row-2{display:grid;grid-template-columns:repeat(2,1fr);gap:8px;}
  .text-form{display:flex;gap:8px;}
  input[type="text"]{flex:1;background:#0b0d12;border:1px solid rgba(255,255,255,.16);border-radius:14px;color:#fff;padding:12px 13px;font-size:16px;outline:none;user-select:text;-webkit-user-select:text;touch-action:manipulation;}
  input[type="range"]{touch-action:pan-x;width:100%;height:6px;accent-color:var(--accent);}
  .apps{display:grid;grid-template-columns:repeat(2,1fr);gap:8px;}
  .app-btn{text-align:left;padding:13px 12px;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
  #touchpad{flex:1;min-height:240px;border-radius:18px;background:#0d1018;border:1.5px dashed rgba(255,255,255,.22);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;color:rgba(255,255,255,.45);font-size:13px;touch-action:none;user-select:none;}
  #err{color:#fda4af;font-size:12px;text-align:center;min-height:16px;padding:0 12px;}
  nav.tabs{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;padding:8px 12px calc(10px + env(safe-area-inset-bottom,0px));background:#0e1118;border-top:1px solid var(--line);flex-shrink:0;}
  nav.tabs button{display:flex;flex-direction:column;align-items:center;gap:3px;padding:9px 6px;border-radius:14px;border:1px solid transparent;background:transparent;color:rgba(255,255,255,.6);font-size:11px;font-weight:600;}
  nav.tabs button .ic{font-size:17px;line-height:1;}
  nav.tabs button.active{background:#fff;color:#000;border-color:#fff;}
</style>
</head>
<body>
  <header>
    <h1>HomeTV</h1>
    <span class="badge" id="status">Connesso</span>
  </header>

  <main>
    <!-- TAB 1: TELECOMANDO -->
    <section class="pane active" id="pane-remote">
      <div class="card dpad">
        <div></div>
        <button onclick="send('nav_up')" aria-label="Su">▲</button>
        <div></div>
        <button onclick="send('nav_left')" aria-label="Sinistra">◀</button>
        <button class="ok" onclick="send('select')">OK</button>
        <button onclick="send('nav_right')" aria-label="Destra">▶</button>
        <div></div>
        <button onclick="send('nav_down')" aria-label="Giù">▼</button>
        <div></div>
      </div>

      <div class="row">
        <button onclick="send('back')">← Indietro</button>
        <button onclick="send('home')">⌂ Home</button>
        <button onclick="send('play_pause')">⏯ Play</button>
      </div>

      <div class="card" style="display:flex;flex-direction:column;gap:10px;">
        <div class="sec" style="margin-bottom:0;">
          <span>Volume TV</span>
          <span style="font-family:ui-monospace,monospace;font-size:13px;color:#fff;" id="vol-label">50%</span>
        </div>
        <div style="display:flex;align-items:center;gap:10px;">
          <button onclick="send('volume_mute')" id="mute-btn" style="padding:10px 13px;border-radius:12px;font-size:13px;">Muto</button>
          <input id="vol-slider" type="range" min="0" max="100" step="2" value="50" oninput="onVolSlide(this.value)" />
        </div>
        <div id="sinks-row" style="display:flex;flex-wrap:wrap;gap:6px;"></div>
      </div>

      <div class="row-2">
        <button onclick="send('open_control_center')">⚙ Controllo</button>
        <button onclick="send('open_search')">⇄ App Switcher</button>
      </div>
    </section>

    <!-- TAB 2: MOUSE & TESTO -->
    <section class="pane" id="pane-mouse">
      <div id="touchpad">
        <span style="font-size:22px;opacity:.6;">◎</span>
        <span>Trascina per muovere il cursore</span>
        <span style="font-size:11px;opacity:.7;">Tocca per click sinistro</span>
      </div>

      <div class="row">
        <button onclick="send('mouse_click')">Click SX</button>
        <button onclick="send('mouse_right_click')">Click DX</button>
        <div style="display:flex;gap:6px;">
          <button onclick="send('mouse_scroll','up')" style="flex:1;padding:12px 4px;">↑</button>
          <button onclick="send('mouse_scroll','down')" style="flex:1;padding:12px 4px;">↓</button>
        </div>
      </div>

      <div class="card">
        <div class="sec"><span>Tastiera Rapida TV</span></div>
        <form class="text-form" onsubmit="sendText(event)">
          <input id="txt" type="text" placeholder="Scrivi su YouTube, Jellyfin o ricerca..." autocomplete="off" />
          <button type="submit" style="padding:11px 16px;background:#fff;color:#000;border-color:#fff;">Invia</button>
        </form>
      </div>
    </section>

    <!-- TAB 3: APP & MEDIA -->
    <section class="pane" id="pane-apps">
      <div class="card" id="np-box" style="display:none;">
        <div class="sec" style="margin-bottom:4px;"><span id="np-player" style="color:#7dd3fc;">In riproduzione</span></div>
        <div style="font-size:14px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" id="np-title"></div>
        <div style="font-size:12px;color:rgba(255,255,255,.6);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-bottom:10px;" id="np-artist"></div>
        <div class="row">
          <button onclick="send('media_prev')" style="padding:10px 6px;">⏮</button>
          <button onclick="send('play_pause')" style="padding:10px 6px;background:#fff;color:#000;">⏯</button>
          <button onclick="send('media_next')" style="padding:10px 6px;">⏭</button>
        </div>
      </div>

      <div class="card">
        <div class="sec"><span>Avvio Rapido App</span></div>
        <div class="apps" id="apps"></div>
      </div>

      <div class="card">
        <div class="sec"><span>Transmission (:9091)</span></div>
        <div class="row">
          <button onclick="send('transmission_pause_all')" style="padding:10px 6px;font-size:12px;">⏸ Pausa</button>
          <button onclick="send('transmission_resume_all')" style="padding:10px 6px;font-size:12px;">▶ Riprendi</button>
          <button onclick="send('transmission_toggle_alt_speed')" style="padding:10px 6px;font-size:12px;">🐢 Limite</button>
        </div>
      </div>

      <div class="card" style="display:flex;flex-direction:column;gap:8px;">
        <div class="sec" style="margin-bottom:0;">
          <span>Display · <span id="bri-label" style="color:#fff;">100%</span></span>
          <button onclick="toggleNight()" id="night-btn" style="padding:5px 11px;border-radius:99px;font-size:11px;">🌙 Notte: Off</button>
        </div>
        <input id="bri-slider" type="range" min="35" max="100" step="5" value="100" oninput="onBriSlide(this.value)" style="accent-color:#fbbf24;" />
      </div>

      <div class="row-2">
        <button onclick="send('open_casaos')">CasaOS</button>
        <button onclick="send('open_screensaver')">Salvaschermo</button>
      </div>
    </section>

    <div id="err"></div>
  </main>

  <nav class="tabs" role="tablist" aria-label="Sezioni Telecomando">
    <button id="tab-remote" class="active" onclick="switchTab('remote')" role="tab" aria-selected="true">
      <span class="ic">🎮</span><span>Telecomando</span>
    </button>
    <button id="tab-mouse" onclick="switchTab('mouse')" role="tab" aria-selected="false">
      <span class="ic">🖱</span><span>Mouse &amp; Testo</span>
    </button>
    <button id="tab-apps" onclick="switchTab('apps')" role="tab" aria-selected="false">
      <span class="ic">▦</span><span>App &amp; Media</span>
    </button>
  </nav>

<script>
// Lock pinch-zoom and double-tap zoom on iOS Safari & Android Chrome
document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
document.addEventListener('gesturechange', (e) => e.preventDefault(), { passive: false });
document.addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });
document.addEventListener('touchstart', (e) => {
  if (e.touches && e.touches.length > 1) e.preventDefault();
}, { passive: false });
let lastTapEnd = 0;
document.addEventListener('touchend', (e) => {
  const now = Date.now();
  if (now - lastTapEnd <= 280 && e.target && e.target.tagName !== 'INPUT') {
    e.preventDefault();
    if (e.target.closest && e.target.closest('button')) {
      e.target.closest('button').click();
    }
  }
  lastTapEnd = now;
}, { passive: false });

function switchTab(id) {
  ['remote', 'mouse', 'apps'].forEach(k => {
    document.getElementById('pane-' + k).classList.toggle('active', k === id);
    const tb = document.getElementById('tab-' + k);
    tb.classList.toggle('active', k === id);
    tb.setAttribute('aria-selected', k === id ? 'true' : 'false');
  });
}

const params = new URLSearchParams(location.search);
let pin = params.get('pin') || localStorage.getItem('hometv_remote_pin') || '';
if (pin) localStorage.setItem('hometv_remote_pin', pin);
let volTimer = null;
let briTimer = null;
let nightActive = false;

function updateTargetBadge(mode) {
  const el = document.getElementById('status');
  if (mode === 'external') {
    el.textContent = 'App esterna';
    el.classList.add('ext');
  } else {
    el.textContent = 'HomeTV';
    el.classList.remove('ext');
  }
}

function onVolSlide(val) {
  document.getElementById('vol-label').textContent = val + '%';
  if (volTimer) clearTimeout(volTimer);
  volTimer = setTimeout(() => send('volume_set', String(val)), 75);
}

function onBriSlide(val) {
  document.getElementById('bri-label').textContent = val + '%';
  if (briTimer) clearTimeout(briTimer);
  briTimer = setTimeout(() => send('display_brightness', String(val)), 90);
}

async function toggleNight() {
  nightActive = !nightActive;
  document.getElementById('night-btn').textContent = nightActive ? '🌙 Notte: On' : '🌙 Notte: Off';
  await send('night_mode_toggle');
}

(function initTouchpad() {
  const pad = document.getElementById('touchpad');
  if (!pad) return;
  let lastX = 0, lastY = 0, moved = false, accX = 0, accY = 0, moveTimer = null;
  const flush = () => {
    moveTimer = null;
    const dx = Math.round(accX), dy = Math.round(accY);
    accX = 0; accY = 0;
    if (dx !== 0 || dy !== 0) send('mouse_move', dx + ',' + dy);
  };
  pad.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    lastX = t.clientX; lastY = t.clientY; moved = false;
  }, { passive: true });
  pad.addEventListener('touchmove', (e) => {
    const t = e.touches[0];
    const dx = (t.clientX - lastX) * 2.0;
    const dy = (t.clientY - lastY) * 2.0;
    lastX = t.clientX; lastY = t.clientY;
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) moved = true;
    accX += dx; accY += dy;
    if (!moveTimer) moveTimer = setTimeout(flush, 42);
  }, { passive: true });
  pad.addEventListener('touchend', () => {
    if (!moved) send('mouse_click');
  });
})();

async function api(path, opts = {}) {
  const headers = Object.assign({'Content-Type':'application/json'}, opts.headers || {});
  if (pin) headers['X-HomeTV-Pin'] = pin;
  const res = await fetch(path, Object.assign({}, opts, { headers }));
  if (res.status === 401) {
    const entered = prompt('Inserisci il PIN a 4 cifre mostrato su HomeTV:');
    if (entered !== null) {
      pin = entered.trim();
      localStorage.setItem('hometv_remote_pin', pin);
      return api(path, opts);
    }
    throw new Error('PIN richiesto');
  }
  let data = null;
  try { data = await res.json(); } catch (_) { data = null; }
  if (!res.ok) {
    const msg = (data && (data.error || data.message)) || ('Errore HTTP ' + res.status);
    throw new Error(msg);
  }
  return data;
}

async function send(action, value) {
  try {
    document.getElementById('err').textContent = '';
    const data = await api('/api/command', { method: 'POST', body: JSON.stringify({ action, value }) });
    if (data && data.target) updateTargetBadge(data.target === 'external' ? 'external' : 'launcher');
    if (data && data.ok === false && data.error) document.getElementById('err').textContent = data.error;
  } catch (e) {
    document.getElementById('err').textContent = e.message || 'Errore connessione';
  }
}

function sendText(e) {
  e.preventDefault();
  const el = document.getElementById('txt');
  const val = el.value.trim();
  if (!val) return;
  send('type_text', val);
  el.value = '';
}

async function loadState() {
  try {
    const data = await api('/api/state');
    if (data.target_mode) updateTargetBadge(data.target_mode);
    if (data.audio) {
      const v = Math.min(100, Math.max(0, data.audio.volume_percent || 0));
      document.getElementById('vol-slider').value = v;
      document.getElementById('vol-label').textContent = data.audio.muted ? 'Muto' : (v + '%');
      const sinksRow = document.getElementById('sinks-row');
      sinksRow.innerHTML = '';
      (data.audio.sinks || []).forEach(s => {
        const sb = document.createElement('button');
        sb.textContent = s.label;
        sb.style.cssText = 'padding:5px 10px;border-radius:99px;font-size:11px;' + (s.is_default ? 'background:#fff;color:#000;border-color:#fff;' : '');
        sb.onclick = () => send('set_audio_sink', s.name).then(loadState);
        sinksRow.appendChild(sb);
      });
    }
    if (data.display) {
      const b = Math.min(100, Math.max(35, data.display.brightness_percent || 100));
      document.getElementById('bri-slider').value = b;
      document.getElementById('bri-label').textContent = b + '%';
      nightActive = !!data.display.night_mode;
      document.getElementById('night-btn').textContent = nightActive ? '🌙 Notte: On' : '🌙 Notte: Off';
    }
    if (data.now_playing && data.now_playing.available && data.now_playing.title) {
      document.getElementById('np-box').style.display = 'block';
      document.getElementById('np-player').textContent = (data.now_playing.playing ? '▶ ' : '⏸ ') + (data.now_playing.player || 'Media');
      document.getElementById('np-title').textContent = data.now_playing.title;
      document.getElementById('np-artist').textContent = data.now_playing.artist || '';
    }
    const box = document.getElementById('apps');
    box.innerHTML = '';
    (data.apps || []).forEach(app => {
      const b = document.createElement('button');
      b.className = 'app-btn';
      b.textContent = app.name;
      b.onclick = () => send('launch_app', app.id);
      box.appendChild(b);
    });
  } catch (e) {
    document.getElementById('status').textContent = 'Bloccato';
    document.getElementById('err').textContent = e.message || 'Offline';
  }
}
loadState();
</script>
</body>
</html>
"#;

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicBool;

    struct MockExternalDispatcher {
        recorded: Mutex<Vec<RemoteCommandPayload>>,
        fail_with: Option<String>,
    }

    impl MockExternalDispatcher {
        fn ok() -> Self {
            Self {
                recorded: Mutex::new(Vec::new()),
                fail_with: None,
            }
        }

        fn failing(msg: &str) -> Self {
            Self {
                recorded: Mutex::new(Vec::new()),
                fail_with: Some(msg.to_string()),
            }
        }
    }

    impl ExternalInputDispatcher for MockExternalDispatcher {
        fn dispatch_external(&self, cmd: &RemoteCommandPayload) -> Result<(), String> {
            self.recorded.lock().unwrap().push(cmd.clone());
            if let Some(err) = &self.fail_with {
                return Err(err.clone());
            }
            Ok(())
        }
    }

    #[test]
    fn pin_validation_and_url_builder() {
        assert!(validate_remote_pin("", None));
        assert!(validate_remote_pin("4821", Some("4821")));
        assert!(!validate_remote_pin("4821", Some("0000")));
        assert!(!validate_remote_pin("4821", None));

        assert_eq!(
            build_remote_url("192.168.1.148", 8765, ""),
            "http://192.168.1.148:8765"
        );
        assert_eq!(
            build_remote_url("192.168.1.148", 8765, "1234"),
            "http://192.168.1.148:8765/?pin=1234"
        );
    }

    #[test]
    fn action_allowlist_rejects_unknown_commands() {
        assert!(is_allowed_remote_action("nav_up"));
        assert!(is_allowed_remote_action("play_pause"));
        assert!(is_allowed_remote_action("media_next"));
        assert!(is_allowed_remote_action("launch_app"));
        assert!(is_allowed_remote_action("volume_mute"));
        assert!(!is_allowed_remote_action("exec_shell"));
        assert!(!is_allowed_remote_action(""));
    }

    #[test]
    fn map_action_to_xdotool_args_maps_navigation_media_and_safe_text() {
        assert_eq!(
            map_action_to_xdotool_args("nav_up", None).unwrap(),
            vec!["key", "--clearmodifiers", "Up"]
        );
        assert_eq!(
            map_action_to_xdotool_args("select", None).unwrap(),
            vec!["key", "--clearmodifiers", "Return"]
        );
        assert_eq!(
            map_action_to_xdotool_args("back", None).unwrap(),
            vec!["key", "--clearmodifiers", "Escape"]
        );
        assert_eq!(
            map_action_to_xdotool_args("play_pause", None).unwrap(),
            vec!["key", "--clearmodifiers", "space"]
        );

        // Strips control characters and guards leading dashes with `--`
        let text_args =
            map_action_to_xdotool_args("type_text", Some("--evil\nsearch\x00query")).unwrap();
        assert_eq!(
            text_args,
            vec!["type", "--clearmodifiers", "--delay", "12", "--", "--evilsearchquery"]
        );

        // Empty text is rejected cleanly
        assert!(map_action_to_xdotool_args("type_text", Some("   \n\t")).is_err());
        assert!(map_action_to_xdotool_args("home", None).is_err());
    }

    #[test]
    fn dispatch_routes_to_external_when_launcher_unfocused_and_to_launcher_when_focused() {
        let focused = AtomicBool::new(false);
        let external = MockExternalDispatcher::ok();
        let launcher_cmds = Mutex::new(Vec::<RemoteCommandPayload>::new());

        // When HomeTV is NOT focused (e.g. YouTube TV is active), nav/media/text go to external app
        let out1 = dispatch_remote_command(
            RemoteCommandPayload {
                action: "nav_right".to_string(),
                value: None,
            },
            &|| focused.load(Ordering::SeqCst),
            &external,
            &|c| launcher_cmds.lock().unwrap().push(c),
        );
        assert_eq!(out1.ok, true);
        assert_eq!(out1.target, RemoteDispatchTarget::External);
        assert_eq!(external.recorded.lock().unwrap().len(), 1);
        assert!(launcher_cmds.lock().unwrap().is_empty());

        // Launcher-only actions (`home`, `open_control_center`) ALWAYS route to HomeTV even when unfocused
        let out2 = dispatch_remote_command(
            RemoteCommandPayload {
                action: "home".to_string(),
                value: None,
            },
            &|| focused.load(Ordering::SeqCst),
            &external,
            &|c| launcher_cmds.lock().unwrap().push(c),
        );
        assert_eq!(out2.ok, true);
        assert_eq!(out2.target, RemoteDispatchTarget::Launcher);
        assert_eq!(launcher_cmds.lock().unwrap().len(), 1);

        // When HomeTV IS focused, nav commands route to HomeTV launcher
        focused.store(true, Ordering::SeqCst);
        let out3 = dispatch_remote_command(
            RemoteCommandPayload {
                action: "select".to_string(),
                value: None,
            },
            &|| focused.load(Ordering::SeqCst),
            &external,
            &|c| launcher_cmds.lock().unwrap().push(c),
        );
        assert_eq!(out3.ok, true);
        assert_eq!(out3.target, RemoteDispatchTarget::Launcher);
        assert_eq!(launcher_cmds.lock().unwrap().len(), 2);
        assert_eq!(external.recorded.lock().unwrap().len(), 1);
    }

    #[test]
    fn dispatch_handles_missing_external_window_or_unavailable_xdotool_gracefully() {
        let external = MockExternalDispatcher::failing("Nessuna finestra esterna attiva");
        let out = dispatch_remote_command(
            RemoteCommandPayload {
                action: "play_pause".to_string(),
                value: None,
            },
            &|| false,
            &external,
            &|_| {},
        );
        assert!(!out.ok);
        assert_eq!(out.target, RemoteDispatchTarget::External);
        assert!(out.error.as_deref().unwrap_or("").contains("finestra esterna"));
    }

    #[test]
    fn http_api_command_dispatches_to_external_app_end_to_end() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let apps_path = PathBuf::from("/tmp/hometv_remote_test_apps.json");

        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let external = MockExternalDispatcher::ok();
            handle_http_connection(
                &mut stream,
                "1234",
                &apps_path,
                &|| false, // Simulate YouTube TV active (launcher unfocused)
                &external,
                &|_| {},
            );
            let count = external.recorded.lock().unwrap().len();
            count
        });

        let mut client = TcpStream::connect(addr).unwrap();
        let body = r#"{"action":"nav_down"}"#;
        let req = format!(
            "POST /api/command HTTP/1.1\r\nHost: 127.0.0.1\r\nX-HomeTV-Pin: 1234\r\nContent-Length: {}\r\n\r\n{}",
            body.len(),
            body
        );
        client.write_all(req.as_bytes()).unwrap();
        let mut resp = String::new();
        client.read_to_string(&mut resp).unwrap();

        let forwarded_count = server.join().unwrap();
        assert_eq!(forwarded_count, 1);
        assert!(resp.contains("200 OK"));
        assert!(resp.contains(r#""ok":true"#));
        assert!(resp.contains(r#""target":"external""#));
    }

    #[test]
    fn http_api_command_handles_split_tcp_segments_and_oversize_content_length() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let apps_path = PathBuf::from("/tmp/hometv_remote_test_split_apps.json");

        let server = std::thread::spawn(move || {
            let external = MockExternalDispatcher::ok();
            {
                let (mut stream1, _) = listener.accept().unwrap();
                handle_http_connection(
                    &mut stream1,
                    "",
                    &apps_path,
                    &|| false,
                    &external,
                    &|_| {},
                );
            }
            let count1 = external.recorded.lock().unwrap().len();

            {
                let (mut stream2, _) = listener.accept().unwrap();
                handle_http_connection(
                    &mut stream2,
                    "",
                    &apps_path,
                    &|| false,
                    &external,
                    &|_| {},
                );
            }
            count1
        });

        // Request 1: headers and body split across separate TCP writes
        let mut client1 = TcpStream::connect(addr).unwrap();
        let body = r#"{"action":"play_pause"}"#;
        let headers = format!(
            "POST /api/command HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: {}\r\n\r\n",
            body.len()
        );
        client1.write_all(headers.as_bytes()).unwrap();
        client1.flush().unwrap();
        std::thread::sleep(Duration::from_millis(25));
        // Also split body into two segments
        client1.write_all(&body.as_bytes()[..10]).unwrap();
        client1.flush().unwrap();
        std::thread::sleep(Duration::from_millis(15));
        client1.write_all(&body.as_bytes()[10..]).unwrap();
        client1.flush().unwrap();

        let mut resp1 = String::new();
        client1.read_to_string(&mut resp1).unwrap();
        assert!(resp1.contains("200 OK"));
        assert!(resp1.contains(r#""ok":true"#));

        // Request 2: Content-Length > 16384 rejected with 413 Payload Too Large
        let mut client2 = TcpStream::connect(addr).unwrap();
        let req2 = "POST /api/command HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: 20000\r\n\r\n";
        client2.write_all(req2.as_bytes()).unwrap();
        let mut resp2 = String::new();
        client2.read_to_string(&mut resp2).unwrap();
        assert!(resp2.contains("413 Payload Too Large"));

        assert_eq!(server.join().unwrap(), 1);
    }

    #[test]
    fn http_api_command_returns_503_and_422_for_external_dispatch_errors() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let apps_path = PathBuf::from("/tmp/hometv_remote_test_err_apps.json");

        let server = std::thread::spawn(move || {
            // 1. Missing xdotool / X11 -> 503
            {
                let (mut s1, _) = listener.accept().unwrap();
                let d503 = MockExternalDispatcher::failing(
                    "Installa 'xdotool' su Debian per controllare le app esterne.",
                );
                handle_http_connection(&mut s1, "", &apps_path, &|| false, &d503, &|_| {});
            }

            // 2. No active external window -> 422
            {
                let (mut s2, _) = listener.accept().unwrap();
                let d422 = MockExternalDispatcher::failing(
                    "Nessuna finestra esterna attiva rilevata su DISPLAY (riapri YouTube o premi Home).",
                );
                handle_http_connection(&mut s2, "", &apps_path, &|| false, &d422, &|_| {});
            }
        });

        let mut c1 = TcpStream::connect(addr).unwrap();
        let body = r#"{"action":"select"}"#;
        let req = format!(
            "POST /api/command HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: {}\r\n\r\n{}",
            body.len(),
            body
        );
        c1.write_all(req.as_bytes()).unwrap();
        let mut r1 = String::new();
        c1.read_to_string(&mut r1).unwrap();
        assert!(r1.contains("503 Service Unavailable"));
        assert!(r1.contains(r#""ok":false"#));
        assert!(r1.contains("xdotool"));

        let mut c2 = TcpStream::connect(addr).unwrap();
        c2.write_all(req.as_bytes()).unwrap();
        let mut r2 = String::new();
        c2.read_to_string(&mut r2).unwrap();
        assert!(r2.contains("422 Unprocessable Entity"));
        assert!(r2.contains(r#""ok":false"#));
        assert!(r2.contains("finestra esterna"));

        server.join().unwrap();
    }

    #[test]
    fn v13_touchpad_volume_set_and_display_actions_work() {
        assert!(is_allowed_remote_action("volume_set"));
        assert!(is_allowed_remote_action("set_audio_sink"));
        assert!(is_allowed_remote_action("display_brightness"));
        assert!(is_allowed_remote_action("night_mode_toggle"));
        assert!(is_allowed_remote_action("mouse_move"));
        assert!(is_allowed_remote_action("mouse_click"));
        assert!(is_allowed_remote_action("mouse_right_click"));
        assert!(is_allowed_remote_action("mouse_scroll"));

        assert_eq!(
            map_action_to_xdotool_args("mouse_move", Some("420,-500")).unwrap(),
            vec!["mousemove_relative", "--", "300", "-300"]
        );
        assert!(map_action_to_xdotool_args("mouse_move", Some("bad")).is_err());
        assert_eq!(
            map_action_to_xdotool_args("mouse_click", None).unwrap(),
            vec!["click", "1"]
        );
        assert_eq!(
            map_action_to_xdotool_args("mouse_right_click", None).unwrap(),
            vec!["click", "3"]
        );
        assert_eq!(
            map_action_to_xdotool_args("mouse_scroll", Some("up")).unwrap(),
            vec!["click", "4"]
        );
        assert_eq!(
            map_action_to_xdotool_args("mouse_scroll", Some("down")).unwrap(),
            vec!["click", "5"]
        );

        let ext = MockExternalDispatcher::ok();
        let bad_vol = dispatch_remote_command(
            RemoteCommandPayload {
                action: "volume_set".to_string(),
                value: Some("abc".to_string()),
            },
            &|| false,
            &ext,
            &|_| {},
        );
        assert!(!bad_vol.ok);

        let ok_vol = dispatch_remote_command(
            RemoteCommandPayload {
                action: "volume_set".to_string(),
                value: Some("65".to_string()),
            },
            &|| false,
            &ext,
            &|_| {},
        );
        assert!(ok_vol.ok);
        assert_eq!(ok_vol.target, RemoteDispatchTarget::Audio);

        let ok_pad = dispatch_remote_command(
            RemoteCommandPayload {
                action: "mouse_move".to_string(),
                value: Some("12,-8".to_string()),
            },
            &|| true,
            &ext,
            &|_| {},
        );
        assert!(ok_pad.ok);
        assert_eq!(ok_pad.target, RemoteDispatchTarget::External);
        assert_eq!(ext.recorded.lock().unwrap().len(), 1);
    }
}
