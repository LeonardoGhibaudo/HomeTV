use crate::apps::load_or_init_apps;
use crate::hardware::{
    detect_lan_ipv4, get_audio_state_blocking, set_audio_volume_blocking,
    toggle_audio_mute_blocking,
};
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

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

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteCommandPayload {
    pub action: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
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

    pub fn sync<F>(
        &self,
        enabled: bool,
        port: u16,
        pin: String,
        apps_path: PathBuf,
        on_command: F,
    ) -> RemoteServerStatus
    where
        F: Fn(RemoteCommandPayload) + Send + Sync + 'static,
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
                    error: Some(format!("Impossibile avviare il telecomando sulla porta {port}: {e}")),
                };
            }
        };

        let _ = listener.set_nonblocking(false);
        let running = Arc::new(AtomicBool::new(true));
        let running_thread = Arc::clone(&running);
        let pin_thread = clean_pin.clone();
        let cb = Arc::new(on_command);

        let _ = std::thread::Builder::new()
            .name("hometv-remote".to_string())
            .stack_size(256 * 1024)
            .spawn(move || {
                for incoming in listener.incoming() {
                    if !running_thread.load(Ordering::SeqCst) {
                        break;
                    }
                    if let Ok(mut stream) = incoming {
                        let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
                        let _ = stream.set_write_timeout(Some(Duration::from_secs(3)));
                        handle_http_connection(&mut stream, &pin_thread, &apps_path, cb.as_ref());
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

pub fn is_allowed_remote_action(action: &str) -> bool {
    matches!(
        action,
        "nav_up"
            | "nav_down"
            | "nav_left"
            | "nav_right"
            | "select"
            | "back"
            | "home"
            | "open_casaos"
            | "open_screensaver"
            | "open_control_center"
            | "open_search"
            | "open_settings"
            | "launch_app"
            | "type_text"
            | "volume_up"
            | "volume_down"
            | "volume_mute"
    )
}

fn write_http_response(stream: &mut TcpStream, status: &str, content_type: &str, body: &[u8]) {
    let header = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(header.as_bytes());
    let _ = stream.write_all(body);
}

fn handle_http_connection<F>(
    stream: &mut TcpStream,
    expected_pin: &str,
    apps_path: &PathBuf,
    on_command: &F,
) where
    F: Fn(RemoteCommandPayload),
{
    let mut buf = vec![0u8; 8192];
    let n = match stream.read(&mut buf) {
        Ok(n) if n > 0 => n,
        _ => return,
    };
    let req_str = String::from_utf8_lossy(&buf[..n]);
    let Some((head, body)) = req_str.split_once("\r\n\r\n") else {
        return;
    };
    let mut lines = head.lines();
    let Some(request_line) = lines.next() else {
        return;
    };
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let raw_path = parts.next().unwrap_or("/");
    let path = raw_path.split('?').next().unwrap_or("/");

    let mut header_pin: Option<String> = None;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("x-hometv-pin") {
                header_pin = Some(v.trim().to_string());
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
            let payload = serde_json::json!({
                "apps": apps.iter().map(|a| serde_json::json!({
                    "id": a.id,
                    "name": a.name,
                    "accent": a.accent
                })).collect::<Vec<_>>(),
                "audio": audio,
                "pin_required": !expected_pin.is_empty()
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

            // Execute hardware volume actions directly on the host
            match cmd.action.as_str() {
                "volume_up" => {
                    let cur = get_audio_state_blocking();
                    let _ = set_audio_volume_blocking(cur.volume_percent.saturating_add(5));
                }
                "volume_down" => {
                    let cur = get_audio_state_blocking();
                    let _ = set_audio_volume_blocking(cur.volume_percent.saturating_sub(5));
                }
                "volume_mute" => {
                    let _ = toggle_audio_mute_blocking();
                }
                _ => {
                    on_command(cmd);
                }
            }

            write_http_response(stream, "200 OK", "application/json", br#"{"ok":true}"#);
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
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
<title>HomeTV Remote</title>
<style>
  :root{color-scheme:dark;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display",system-ui,sans-serif;}
  *{box-sizing:border-box;-webkit-tap-highlight-color:transparent;}
  body{margin:0;min-height:100vh;background:radial-gradient(ellipse at top,#141d34 0%,#070911 65%);color:#fff;padding:18px 16px 32px;display:flex;flex-direction:column;gap:16px;max-width:440px;margin-inline:auto;}
  .glass{background:linear-gradient(135deg,rgba(255,255,255,.14),rgba(255,255,255,.04));border:1px solid rgba(255,255,255,.18);border-radius:24px;box-shadow:inset 0 1px 1px rgba(255,255,255,.3),0 14px 32px rgba(0,0,0,.45);}
  header{display:flex;align-items:center;justify-content:space-between;padding:4px 4px 0;}
  h1{font-size:18px;letter-spacing:.14em;text-transform:uppercase;margin:0;opacity:.92;}
  .badge{font-size:11px;padding:5px 10px;border-radius:99px;background:rgba(56,189,248,.18);border:1px solid rgba(56,189,248,.35);color:#bae6fd;}
  .dpad{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;padding:16px;}
  button{border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.08);color:#fff;border-radius:18px;font-size:15px;font-weight:600;padding:15px 10px;cursor:pointer;transition:transform .12s ease,background .12s ease;}
  button:active{transform:scale(.94);background:rgba(255,255,255,.22);}
  .ok{background:#fff;color:#000;border-color:#fff;border-radius:50%;aspect-ratio:1/1;font-size:16px;}
  .row{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;}
  .row-2{display:grid;grid-template-columns:repeat(2,1fr);gap:10px;}
  .text-form{display:flex;gap:8px;padding:12px;}
  input{flex:1;background:rgba(0,0,0,.38);border:1px solid rgba(255,255,255,.18);border-radius:14px;color:#fff;padding:11px 13px;font-size:14px;outline:none;}
  .apps{display:grid;grid-template-columns:repeat(2,1fr);gap:10px;padding:12px;}
  .app-btn{text-align:left;padding:13px 14px;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
  .sec{font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:rgba(255,255,255,.55);padding:0 6px;}
  #err{color:#fda4af;font-size:12px;text-align:center;min-height:16px;}
</style>
</head>
<body>
  <header>
    <h1>HomeTV</h1>
    <span class="badge" id="status">Connesso</span>
  </header>

  <div class="glass dpad">
    <div></div>
    <button onclick="send('nav_up')">▲</button>
    <div></div>
    <button onclick="send('nav_left')">◀</button>
    <button class="ok" onclick="send('select')">OK</button>
    <button onclick="send('nav_right')">▶</button>
    <div></div>
    <button onclick="send('nav_down')">▼</button>
    <div></div>
  </div>

  <div class="row">
    <button onclick="send('back')">← Indietro</button>
    <button onclick="send('home')">⌂ Home</button>
    <button onclick="send('open_control_center')">⚙ Controllo</button>
  </div>

  <div class="row">
    <button onclick="send('volume_down')">Vol −</button>
    <button onclick="send('volume_mute')">Muto</button>
    <button onclick="send('volume_up')">Vol +</button>
  </div>

  <div class="row-2">
    <button onclick="send('open_casaos')">CasaOS</button>
    <button onclick="send('open_screensaver')">Salvaschermo</button>
  </div>

  <form class="glass text-form" onsubmit="sendText(event)">
    <input id="txt" type="text" placeholder="Scrivi testo sulla TV..." autocomplete="off" />
    <button type="submit" style="padding:10px 16px;background:#fff;color:#000;">Invia</button>
  </form>

  <div class="sec">Avvio Rapido App</div>
  <div class="glass apps" id="apps"></div>
  <div id="err"></div>

<script>
const params = new URLSearchParams(location.search);
let pin = params.get('pin') || localStorage.getItem('hometv_remote_pin') || '';
if (pin) localStorage.setItem('hometv_remote_pin', pin);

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
  return res.json();
}

async function send(action, value) {
  try {
    document.getElementById('err').textContent = '';
    await api('/api/command', { method: 'POST', body: JSON.stringify({ action, value }) });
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
        assert!(is_allowed_remote_action("launch_app"));
        assert!(is_allowed_remote_action("volume_mute"));
        assert!(!is_allowed_remote_action("exec_shell"));
        assert!(!is_allowed_remote_action(""));
    }
}
