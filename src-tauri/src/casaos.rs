use crate::apps::{
    apply_app_order_and_visibility, load_or_init_apps, AppEntry, AppType,
};
use crate::launcher::launch_app_entry_with_exit;
use crate::settings::{format_host_port, load_or_init_settings, normalize_casaos_host, AppSettings};
use crate::system::{find_in_path, resolve_host_addrs, AppState, CasaAuthKey};
use crate::telemetry::{
    collect_system_insights_for_host, dedupe_services, parse_proc_net_dev, run_command_with_timeout,
    CasaServiceStatus, SystemInsights,
};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::io::{ErrorKind, Read, Write};
use std::net::TcpStream;
use std::process::Stdio;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{Emitter, Window};

const CONNECT_TIMEOUT_MS: u64 = 1500;
const IO_TIMEOUT_MS: u64 = 3000;
const MAX_RESPONSE_BYTES: usize = 2 * 1024 * 1024;
const CURL_TIMEOUT: Duration = Duration::from_millis(4500);
const LOCAL_CMD_TIMEOUT: Duration = Duration::from_millis(1200);
const MAX_LOCAL_CMD_BYTES: usize = 64 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CasaConnectionStatus {
    Online,
    Offline,
    Unauthenticated,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CasaAppAction {
    Start,
    Stop,
    Restart,
}

impl CasaAppAction {
    pub fn as_str(&self) -> &'static str {
        match self {
            CasaAppAction::Start => "start",
            CasaAppAction::Stop => "stop",
            CasaAppAction::Restart => "restart",
        }
    }

    fn resulting_status(&self) -> &'static str {
        match self {
            CasaAppAction::Start | CasaAppAction::Restart => "running",
            CasaAppAction::Stop => "stopped",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CasaPortMapping {
    pub host_port: Option<u16>,
    pub container_port: Option<u16>,
    pub protocol: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct CasaAppItem {
    pub id: String,
    pub name: String,
    pub title: String,
    pub status: String,
    pub state_raw: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub port: Option<u16>,
    pub ports: Vec<CasaPortMapping>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub web_url: Option<String>,
    pub is_compose: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cpu_percent: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub memory_mb: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct CasaDiskInfo {
    pub id: String,
    pub name: String,
    pub mount_point: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub filesystem: Option<String>,
    pub total_bytes: u64,
    pub used_bytes: u64,
    pub available_bytes: u64,
    pub used_percent: f32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub health: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct CasaNetInterface {
    pub name: String,
    pub state: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ipv4: Option<String>,
    pub rx_bytes_per_sec: u64,
    pub tx_bytes_per_sec: u64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct CasaPortInfo {
    pub port: u16,
    pub protocol: String,
    pub app_name: String,
    pub state: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct CasaNetworkInfo {
    pub interfaces: Vec<CasaNetInterface>,
    pub ports: Vec<CasaPortInfo>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct CasaOverview {
    pub connection_status: CasaConnectionStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub latency_ms: Option<u64>,
    pub server_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub casaos_version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hostname: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub os: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub uptime_secs: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cpu_percent: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cpu_temp_c: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ram_used_mb: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ram_total_mb: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ram_percent: Option<f32>,
    pub apps: Vec<CasaAppItem>,
    pub services: Vec<CasaServiceStatus>,
    pub disks: Vec<CasaDiskInfo>,
    pub network: CasaNetworkInfo,
    pub fetched_at_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CasaConnectionConfigInput {
    pub host: String,
    pub port: u16,
    #[serde(default)]
    pub use_https: bool,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub password: String,
    #[serde(default)]
    pub token: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct CasaConnectionTestResult {
    pub status: CasaConnectionStatus,
    pub reachable: bool,
    pub authenticated: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub latency_ms: Option<u64>,
    pub server_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct CasaActionResult {
    pub success: bool,
    pub app_id: String,
    pub action: String,
    pub new_status: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DiagnosticCheck {
    pub id: String,
    pub label: String,
    pub status: String,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct SystemDiagnostics {
    pub timestamp_ms: u64,
    pub hostname: String,
    pub os: String,
    pub config_dir: String,
    pub apps_count: usize,
    pub visible_apps_count: usize,
    pub hidden_apps_count: usize,
    pub kiosk_browser_found: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kiosk_browser_path: Option<String>,
    pub installer_summary: String,
    pub network_online: bool,
    pub casaos_url: String,
    pub casaos_status: CasaConnectionStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub casaos_latency_ms: Option<u64>,
    pub cpu_percent: f32,
    pub ram_percent: f32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cpu_temp_c: Option<f32>,
    pub checks: Vec<DiagnosticCheck>,
}

#[derive(Debug, Clone)]
pub struct ResolvedCasaConfig {
    pub host: String,
    pub port: u16,
    pub use_https: bool,
    pub username: String,
    pub password: String,
    pub token: String,
    pub allow_token_cache: bool,
}

impl ResolvedCasaConfig {
    pub fn from_settings(settings: &AppSettings) -> Self {
        Self {
            host: normalize_casaos_host(&settings.casaos_host),
            port: if settings.casaos_port == 0 {
                80
            } else {
                settings.casaos_port
            },
            use_https: settings.casaos_use_https,
            username: settings.casaos_username.trim().to_string(),
            password: settings.casaos_password.clone(),
            token: settings.casaos_token.trim().to_string(),
            allow_token_cache: true,
        }
    }

    pub fn from_input(input: CasaConnectionConfigInput) -> Self {
        Self {
            host: normalize_casaos_host(&input.host),
            port: if input.port == 0 { 80 } else { input.port },
            use_https: input.use_https,
            username: input.username.trim().to_string(),
            password: input.password,
            token: input.token.trim().to_string(),
            allow_token_cache: false,
        }
    }

    pub fn server_url(&self) -> String {
        let scheme = if self.use_https { "https" } else { "http" };
        format!("{scheme}://{}", format_host_port(&self.host, self.port))
    }

    fn auth_key(&self) -> CasaAuthKey {
        CasaAuthKey {
            host: self.host.clone(),
            port: self.port,
            use_https: self.use_https,
            username: self.username.clone(),
            password: self.password.clone(),
            token: self.token.clone(),
        }
    }
}

#[derive(Debug, Clone)]
struct HttpResponse {
    status: u16,
    body: Vec<u8>,
}

#[derive(Debug, Clone)]
enum HttpTransportError {
    Offline(String),
    Error(String),
}

enum AuthResolution {
    Token(String),
    NoCredentials,
    InvalidCredentials(String),
    Transport(HttpTransportError),
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn is_local_host(host: &str) -> bool {
    let clean = normalize_casaos_host(host);
    clean == "127.0.0.1"
        || clean == "::1"
        || clean.eq_ignore_ascii_case("localhost")
        || clean == "0.0.0.0"
}

fn ensure_no_control_chars(value: &str, label: &str) -> Result<(), HttpTransportError> {
    if value.chars().any(|c| c == '\r' || c == '\n' || c == '\0' || c.is_control()) {
        return Err(HttpTransportError::Error(format!(
            "Valore non valido per {label}: caratteri di controllo non consentiti."
        )));
    }
    Ok(())
}

fn find_header_end(buf: &[u8]) -> Option<(usize, usize)> {
    for i in 0..buf.len() {
        if i + 4 <= buf.len() && &buf[i..i + 4] == b"\r\n\r\n" {
            return Some((i, 4));
        }
        if i + 2 <= buf.len() && &buf[i..i + 2] == b"\n\n" {
            return Some((i, 2));
        }
    }
    None
}

fn parse_status_and_headers(header_bytes: &[u8]) -> Result<(u16, HashMap<String, String>), HttpTransportError> {
    let header_str = String::from_utf8_lossy(header_bytes);
    let mut lines = header_str.lines();
    let status_line = lines
        .next()
        .ok_or_else(|| HttpTransportError::Error("Risposta HTTP vuota.".to_string()))?;

    let mut parts = status_line.split_whitespace();
    let proto = parts.next().unwrap_or("");
    if !proto.starts_with("HTTP/") {
        return Err(HttpTransportError::Error(
            "Intestazione risposta HTTP non valida.".to_string(),
        ));
    }
    let status: u16 = parts
        .next()
        .and_then(|s| s.parse::<u16>().ok())
        .ok_or_else(|| HttpTransportError::Error("Codice di stato HTTP non valido.".to_string()))?;

    let mut headers = HashMap::new();
    for line in lines {
        let trimmed = line.trim_end_matches('\r');
        if let Some((k, v)) = trimmed.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }

    Ok((status, headers))
}

fn decode_chunked_body(raw: &[u8]) -> Result<Vec<u8>, HttpTransportError> {
    let mut out = Vec::new();
    let mut pos = 0;

    while pos < raw.len() {
        let line_end = raw[pos..]
            .iter()
            .position(|&b| b == b'\n')
            .map(|offset| pos + offset)
            .ok_or_else(|| HttpTransportError::Error("Chunk HTTP incompleto.".to_string()))?;

        let size_line = String::from_utf8_lossy(&raw[pos..line_end])
            .trim_end_matches('\r')
            .trim()
            .to_string();
        let hex_part = size_line.split(';').next().unwrap_or("").trim();
        let chunk_len = usize::from_str_radix(hex_part, 16)
            .map_err(|_| HttpTransportError::Error("Dimensione chunk HTTP non valida.".to_string()))?;

        pos = line_end + 1;
        if chunk_len == 0 {
            return Ok(out);
        }

        if out.len().saturating_add(chunk_len) > MAX_RESPONSE_BYTES {
            return Err(HttpTransportError::Error(
                "La risposta HTTP supera il limite massimo di 2 MB.".to_string(),
            ));
        }

        if pos.saturating_add(chunk_len) > raw.len() {
            return Err(HttpTransportError::Error("Corpo chunk HTTP troncato.".to_string()));
        }

        out.extend_from_slice(&raw[pos..pos + chunk_len]);
        pos += chunk_len;

        if pos < raw.len() && raw[pos] == b'\r' {
            pos += 1;
        }
        if pos < raw.len() && raw[pos] == b'\n' {
            pos += 1;
        }
    }

    Err(HttpTransportError::Error(
        "Terminatore chunk HTTP mancante.".to_string(),
    ))
}

fn has_complete_chunked_terminator(raw: &[u8]) -> bool {
    decode_chunked_body(raw).is_ok()
}

fn parse_raw_http_bytes(raw: &[u8]) -> Result<HttpResponse, HttpTransportError> {
    let mut offset = 0usize;
    let (status, headers, body_slice) = loop {
        let slice = &raw[offset..];
        let (hdr_end, sep_len) = find_header_end(slice).ok_or_else(|| {
            HttpTransportError::Error("Separatore intestazioni HTTP mancante.".to_string())
        })?;
        let (status, headers) = parse_status_and_headers(&slice[..hdr_end])?;
        let next_offset = offset + hdr_end + sep_len;
        if (100..200).contains(&status) {
            offset = next_offset;
            continue;
        }
        break (status, headers, &raw[next_offset..]);
    };

    let is_chunked = headers
        .get("transfer-encoding")
        .map(|v| v.to_ascii_lowercase().contains("chunked"))
        .unwrap_or(false);

    let body = if is_chunked {
        decode_chunked_body(body_slice)?
    } else if let Some(len_str) = headers.get("content-length") {
        let expected = len_str
            .trim()
            .parse::<usize>()
            .map_err(|_| HttpTransportError::Error("Content-Length non valido.".to_string()))?;
        if expected > MAX_RESPONSE_BYTES {
            return Err(HttpTransportError::Error(
                "La risposta HTTP supera il limite massimo di 2 MB.".to_string(),
            ));
        }
        if body_slice.len() < expected {
            return Err(HttpTransportError::Error("Corpo HTTP troncato.".to_string()));
        }
        body_slice[..expected].to_vec()
    } else {
        if body_slice.len() > MAX_RESPONSE_BYTES {
            body_slice[..MAX_RESPONSE_BYTES].to_vec()
        } else {
            body_slice.to_vec()
        }
    };

    Ok(HttpResponse { status, body })
}

fn read_http_stream(mut stream: TcpStream) -> Result<HttpResponse, HttpTransportError> {
    let mut raw: Vec<u8> = Vec::with_capacity(4096);
    let mut buf = [0u8; 8192];
    let mut header_scan_offset = 0usize;
    let mut parsed_header: Option<(usize, u16, HashMap<String, String>)> = None;

    loop {
        if raw.len() >= MAX_RESPONSE_BYTES + 64 * 1024 {
            return Err(HttpTransportError::Error(
                "La risposta del server supera il limite consentito.".to_string(),
            ));
        }

        match stream.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                raw.extend_from_slice(&buf[..n]);

                while parsed_header.is_none() {
                    let slice = &raw[header_scan_offset..];
                    let Some((hdr_end, sep_len)) = find_header_end(slice) else {
                        break;
                    };
                    let (status, headers) = parse_status_and_headers(&slice[..hdr_end])?;
                    let body_start = header_scan_offset + hdr_end + sep_len;
                    if (100..200).contains(&status) {
                        header_scan_offset = body_start;
                        continue;
                    }
                    parsed_header = Some((body_start, status, headers));
                }

                if let Some((body_start, _status, ref headers)) = parsed_header {
                    let body_slice = &raw[body_start..];
                    let is_chunked = headers
                        .get("transfer-encoding")
                        .map(|v| v.to_ascii_lowercase().contains("chunked"))
                        .unwrap_or(false);

                    if is_chunked {
                        if has_complete_chunked_terminator(body_slice) {
                            break;
                        }
                    } else if let Some(len_str) = headers.get("content-length") {
                        if let Ok(expected) = len_str.trim().parse::<usize>() {
                            if expected > MAX_RESPONSE_BYTES {
                                return Err(HttpTransportError::Error(
                                    "La risposta del server supera 2 MB.".to_string(),
                                ));
                            }
                            if body_slice.len() >= expected {
                                break;
                            }
                        }
                    }
                }
            }
            Err(e) if e.kind() == ErrorKind::WouldBlock || e.kind() == ErrorKind::TimedOut => {
                if raw.is_empty() {
                    return Err(HttpTransportError::Offline(
                        "Timeout nella connessione al server CasaOS.".to_string(),
                    ));
                }
                break;
            }
            Err(e) => {
                return Err(HttpTransportError::Error(format!(
                    "Errore di lettura HTTP: {e}"
                )));
            }
        }
    }

    parse_raw_http_bytes(&raw)
}

fn send_http_plain(
    state: Option<&AppState>,
    cfg: &ResolvedCasaConfig,
    method: &str,
    path: &str,
    headers: &[(&str, &str)],
    body: Option<&str>,
) -> Result<HttpResponse, HttpTransportError> {
    ensure_no_control_chars(method, "metodo HTTP")?;
    ensure_no_control_chars(path, "percorso HTTP")?;
    for (k, v) in headers {
        ensure_no_control_chars(k, "nome header")?;
        ensure_no_control_chars(v, "valore header")?;
    }

    let addrs = resolve_host_addrs(state, &cfg.host, cfg.port);
    if addrs.is_empty() {
        return Err(HttpTransportError::Offline(format!(
            "Host CasaOS '{}' non raggiungibile o non risolto.",
            cfg.host
        )));
    }

    let connect_timeout = Duration::from_millis(CONNECT_TIMEOUT_MS);
    let mut connected: Option<TcpStream> = None;
    let mut last_err: Option<std::io::Error> = None;

    for addr in addrs.into_iter().take(2) {
        match TcpStream::connect_timeout(&addr, connect_timeout) {
            Ok(s) => {
                connected = Some(s);
                break;
            }
            Err(e) => last_err = Some(e),
        }
    }

    let mut stream = match connected {
        Some(s) => s,
        None => {
            let detail = last_err
                .map(|e| e.to_string())
                .unwrap_or_else(|| "connessione rifiutata".to_string());
            return Err(HttpTransportError::Offline(format!(
                "Impossibile connettersi a {}: {detail}",
                cfg.server_url()
            )));
        }
    };

    let io_timeout = Duration::from_millis(IO_TIMEOUT_MS);
    let _ = stream.set_read_timeout(Some(io_timeout));
    let _ = stream.set_write_timeout(Some(io_timeout));

    let host_header = format_host_port(&cfg.host, cfg.port);
    let mut req = format!(
        "{method} {path} HTTP/1.1\r\nHost: {host_header}\r\nAccept: application/json\r\nConnection: close\r\nUser-Agent: HomeTV/0.1\r\n"
    );
    for (k, v) in headers {
        req.push_str(k);
        req.push_str(": ");
        req.push_str(v);
        req.push_str("\r\n");
    }
    if let Some(b) = body {
        req.push_str("Content-Type: application/json\r\n");
        req.push_str(&format!("Content-Length: {}\r\n", b.len()));
        req.push_str("\r\n");
        req.push_str(b);
    } else {
        req.push_str("\r\n");
    }

    stream.write_all(req.as_bytes()).map_err(|e| {
        HttpTransportError::Offline(format!("Errore invio richiesta a CasaOS: {e}"))
    })?;
    let _ = stream.flush();

    read_http_stream(stream)
}

fn escape_curl_config_value(raw: &str) -> Result<String, HttpTransportError> {
    ensure_no_control_chars(raw, "configurazione curl")?;
    let mut escaped = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '\\' => escaped.push_str("\\\\"),
            '"' => escaped.push_str("\\\""),
            c => escaped.push(c),
        }
    }
    Ok(escaped)
}

fn build_curl_stdin_config(
    url: &str,
    method: &str,
    headers: &[(&str, &str)],
    body: Option<&str>,
) -> Result<String, HttpTransportError> {
    let mut cfg = String::new();
    cfg.push_str(&format!("url = \"{}\"\n", escape_curl_config_value(url)?));
    cfg.push_str(&format!(
        "request = \"{}\"\n",
        escape_curl_config_value(method)?
    ));
    cfg.push_str("header = \"Accept: application/json\"\n");
    cfg.push_str("header = \"User-Agent: HomeTV/0.1\"\n");
    for (k, v) in headers {
        let header_line = format!("{k}: {v}");
        cfg.push_str(&format!(
            "header = \"{}\"\n",
            escape_curl_config_value(&header_line)?
        ));
    }
    if let Some(b) = body {
        cfg.push_str("header = \"Content-Type: application/json\"\n");
        cfg.push_str(&format!("data = \"{}\"\n", escape_curl_config_value(b)?));
    }
    Ok(cfg)
}

fn parse_curl_http_output(raw: &[u8]) -> Result<HttpResponse, HttpTransportError> {
    let mut offset = 0usize;
    let (status, _headers, body_slice) = loop {
        let slice = &raw[offset..];
        let (hdr_end, sep_len) = find_header_end(slice).ok_or_else(|| {
            HttpTransportError::Error("Risposta HTTPS dal server non valida.".to_string())
        })?;
        let (status, headers) = parse_status_and_headers(&slice[..hdr_end])?;
        let next_offset = offset + hdr_end + sep_len;
        if (100..200).contains(&status) {
            offset = next_offset;
            continue;
        }
        // Handle proxy CONNECT tunnel headers if present
        if status == 200
            && slice[..hdr_end]
                .windows("Connection established".len())
                .any(|w| w.eq_ignore_ascii_case(b"Connection established"))
        {
            if find_header_end(&raw[next_offset..]).is_some() {
                offset = next_offset;
                continue;
            }
        }
        break (status, headers, &raw[next_offset..]);
    };

    let body = if body_slice.len() > MAX_RESPONSE_BYTES {
        body_slice[..MAX_RESPONSE_BYTES].to_vec()
    } else {
        body_slice.to_vec()
    };

    Ok(HttpResponse { status, body })
}

fn read_bounded_vec(mut reader: impl Read, max_bytes: usize) -> Vec<u8> {
    let mut buf = Vec::with_capacity(1024);
    let _ = reader.by_ref().take(max_bytes as u64).read_to_end(&mut buf);
    let _ = std::io::copy(&mut reader, &mut std::io::sink());
    buf
}

fn send_https_via_curl(
    cfg: &ResolvedCasaConfig,
    method: &str,
    path: &str,
    headers: &[(&str, &str)],
    body: Option<&str>,
) -> Result<HttpResponse, HttpTransportError> {
    let Some(curl_bin) = find_in_path("curl") else {
        return Err(HttpTransportError::Error(
            "Connessione HTTPS richiesta ma 'curl' non è installato sul sistema.".to_string(),
        ));
    };

    let url = format!("{}{}", cfg.server_url(), path);
    let stdin_cfg = build_curl_stdin_config(&url, method, headers, body)?;

    let mut child = crate::system::system_command(curl_bin)
        .args(["-sS", "-i", "--http1.1", "--max-time", "4", "-K", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| HttpTransportError::Error(format!("Errore avvio curl HTTPS: {e}")))?;

    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(stdin_cfg.as_bytes());
    }

    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();
    let out_handle = std::thread::spawn(move || {
        stdout_pipe
            .map(|r| read_bounded_vec(r, MAX_RESPONSE_BYTES + 64 * 1024))
            .unwrap_or_default()
    });
    let err_handle = std::thread::spawn(move || {
        stderr_pipe
            .map(|r| read_bounded_vec(r, 8 * 1024))
            .unwrap_or_default()
    });

    let deadline = Instant::now() + CURL_TIMEOUT;
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break Some(st),
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    break None;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                break None;
            }
        }
    };

    let stdout = out_handle.join().unwrap_or_default();
    let stderr = err_handle.join().unwrap_or_default();
    let stderr_text = String::from_utf8_lossy(&stderr).trim().to_string();

    let Some(exit_status) = status else {
        return Err(HttpTransportError::Offline(
            "Timeout nella richiesta HTTPS verso CasaOS.".to_string(),
        ));
    };

    if !exit_status.success() {
        let code = exit_status.code().unwrap_or(-1);
        let stderr_lc = stderr_text.to_ascii_lowercase();
        let is_tls_error = matches!(code, 35 | 51 | 58 | 60 | 77 | 83 | 90 | 91)
            || stderr_lc.contains("ssl")
            || stderr_lc.contains("tls")
            || stderr_lc.contains("certificate");
        if is_tls_error {
            return Err(HttpTransportError::Error(format!(
                "Errore certificato TLS/HTTPS verso {}: verifica che il certificato del server sia valido oppure disattiva HTTPS per rete locale.",
                cfg.server_url()
            )));
        }
        if matches!(code, 6 | 7 | 28) {
            return Err(HttpTransportError::Offline(format!(
                "Server CasaOS {} non raggiungibile ({stderr_text}).",
                cfg.server_url()
            )));
        }
        return Err(HttpTransportError::Error(format!(
            "Errore richiesta HTTPS ({code}): {stderr_text}"
        )));
    }

    parse_curl_http_output(&stdout)
}

fn send_http_request(
    state: Option<&AppState>,
    cfg: &ResolvedCasaConfig,
    method: &str,
    path: &str,
    headers: &[(&str, &str)],
    body: Option<&str>,
) -> Result<HttpResponse, HttpTransportError> {
    if cfg.use_https {
        send_https_via_curl(cfg, method, path, headers, body)
    } else {
        send_http_plain(state, cfg, method, path, headers, body)
    }
}

fn extract_token_from_value(val: &serde_json::Value) -> Option<String> {
    let candidates = [
        val.pointer("/data/token/access_token"),
        val.pointer("/data/access_token"),
        val.pointer("/access_token"),
        val.pointer("/data/token"),
        val.pointer("/token"),
    ];
    for c in candidates.into_iter().flatten() {
        if let Some(s) = c.as_str() {
            let trimmed = s.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

fn perform_login(
    state: Option<&AppState>,
    cfg: &ResolvedCasaConfig,
) -> AuthResolution {
    if !cfg.token.is_empty() {
        return AuthResolution::Token(cfg.token.clone());
    }
    if cfg.username.is_empty() || cfg.password.is_empty() {
        return AuthResolution::NoCredentials;
    }

    if cfg.allow_token_cache {
        if let Some(st) = state {
            if let Some(cached) = st.get_cached_casa_token(&cfg.auth_key()) {
                return AuthResolution::Token(cached);
            }
        }
    }

    let payload = serde_json::json!({
        "username": cfg.username,
        "password": cfg.password,
    })
    .to_string();

    for endpoint in ["/v1/users/login", "/v2/users/login"] {
        match send_http_request(state, cfg, "POST", endpoint, &[], Some(&payload)) {
            Ok(resp) => {
                if resp.status == 404 || resp.status == 405 {
                    continue;
                }
                if resp.status == 401 || resp.status == 403 {
                    return AuthResolution::InvalidCredentials(
                        "Credenziali CasaOS non valide (username o password errati).".to_string(),
                    );
                }
                if (200..300).contains(&resp.status) {
                    if let Ok(json) = serde_json::from_slice::<serde_json::Value>(&resp.body) {
                        if let Some(tok) = extract_token_from_value(&json) {
                            if cfg.allow_token_cache {
                                if let Some(st) = state {
                                    st.set_cached_casa_token(cfg.auth_key(), tok.clone());
                                }
                            }
                            return AuthResolution::Token(tok);
                        }
                        if json.get("success").and_then(|v| v.as_u64()).unwrap_or(200) != 200 {
                            return AuthResolution::InvalidCredentials(
                                "Accesso CasaOS rifiutato: verifica username e password.".to_string(),
                            );
                        }
                    }
                }
                if resp.status == 400 {
                    return AuthResolution::InvalidCredentials(
                        "Credenziali CasaOS non accettate dal server.".to_string(),
                    );
                }
            }
            Err(e) => return AuthResolution::Transport(e),
        }
    }

    AuthResolution::InvalidCredentials(
        "Impossibile ottenere un token di accesso da CasaOS.".to_string(),
    )
}

enum AuthedHttpOutcome {
    Response(HttpResponse),
    Unauthenticated(String),
    Offline(String),
    Error(String),
}

fn authed_request(
    state: Option<&AppState>,
    cfg: &ResolvedCasaConfig,
    method: &str,
    path: &str,
    body: Option<&str>,
) -> AuthedHttpOutcome {
    let mut token_opt = match perform_login(state, cfg) {
        AuthResolution::Token(tok) => Some(tok),
        AuthResolution::NoCredentials => None,
        AuthResolution::InvalidCredentials(msg) => return AuthedHttpOutcome::Unauthenticated(msg),
        AuthResolution::Transport(HttpTransportError::Offline(msg)) => {
            return AuthedHttpOutcome::Offline(msg)
        }
        AuthResolution::Transport(HttpTransportError::Error(msg)) => {
            return AuthedHttpOutcome::Error(msg)
        }
    };

    let send_with_auth = |tok: Option<&str>, raw_mode: bool| -> Result<HttpResponse, HttpTransportError> {
        if let Some(t) = tok {
            let auth_val = if raw_mode {
                t.to_string()
            } else {
                format!("Bearer {t}")
            };
            let hdrs = [("Authorization", auth_val.as_str())];
            send_http_request(state, cfg, method, path, &hdrs, body)
        } else {
            send_http_request(state, cfg, method, path, &[], body)
        }
    };

    let mut resp = match send_with_auth(token_opt.as_deref(), false) {
        Ok(r) => r,
        Err(HttpTransportError::Offline(msg)) => return AuthedHttpOutcome::Offline(msg),
        Err(HttpTransportError::Error(msg)) => return AuthedHttpOutcome::Error(msg),
    };

    // Retry once with raw Authorization header on 401
    if resp.status == 401 && token_opt.is_some() {
        match send_with_auth(token_opt.as_deref(), true) {
            Ok(r) => resp = r,
            Err(HttpTransportError::Offline(msg)) => return AuthedHttpOutcome::Offline(msg),
            Err(HttpTransportError::Error(msg)) => return AuthedHttpOutcome::Error(msg),
        }
    }

    // If still 401 and username/password are configured, re-login once and retry
    if resp.status == 401
        && cfg.token.is_empty()
        && !cfg.username.is_empty()
        && !cfg.password.is_empty()
    {
        if cfg.allow_token_cache {
            if let Some(st) = state {
                st.invalidate_casa_token_cache();
            }
        }
        token_opt = match perform_login(state, cfg) {
            AuthResolution::Token(tok) => Some(tok),
            AuthResolution::NoCredentials => None,
            AuthResolution::InvalidCredentials(msg) => {
                return AuthedHttpOutcome::Unauthenticated(msg)
            }
            AuthResolution::Transport(HttpTransportError::Offline(msg)) => {
                return AuthedHttpOutcome::Offline(msg)
            }
            AuthResolution::Transport(HttpTransportError::Error(msg)) => {
                return AuthedHttpOutcome::Error(msg)
            }
        };

        if let Some(ref tok) = token_opt {
            match send_with_auth(Some(tok.as_str()), false) {
                Ok(r) => {
                    resp = r;
                    if resp.status == 401 {
                        if let Ok(r2) = send_with_auth(Some(tok.as_str()), true) {
                            resp = r2;
                        }
                    }
                }
                Err(HttpTransportError::Offline(msg)) => return AuthedHttpOutcome::Offline(msg),
                Err(HttpTransportError::Error(msg)) => return AuthedHttpOutcome::Error(msg),
            }
        }
    }

    if resp.status == 401 || resp.status == 403 {
        return AuthedHttpOutcome::Unauthenticated(
            "Autenticazione CasaOS richiesta o scaduta. Inserisci credenziali o token nelle Impostazioni."
                .to_string(),
        );
    }

    AuthedHttpOutcome::Response(resp)
}

fn value_as_string(val: &serde_json::Value) -> Option<String> {
    if let Some(s) = val.as_str() {
        let trimmed = s.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }
    if let Some(n) = val.as_u64() {
        return Some(n.to_string());
    }
    if let Some(n) = val.as_i64() {
        return Some(n.to_string());
    }
    None
}

fn extract_localized_title(val: &serde_json::Value) -> Option<String> {
    if let Some(s) = val.as_str() {
        let trimmed = s.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }
    if let Some(obj) = val.as_object() {
        for key in ["it_it", "it_IT", "en_us", "en_US", "en_gb", "en_GB", "custom"] {
            if let Some(s) = obj.get(key).and_then(|v| v.as_str()) {
                let trimmed = s.trim();
                if !trimmed.is_empty() {
                    return Some(trimmed.to_string());
                }
            }
        }
        for v in obj.values() {
            if let Some(s) = v.as_str() {
                let trimmed = s.trim();
                if !trimmed.is_empty() {
                    return Some(trimmed.to_string());
                }
            }
        }
    }
    None
}

fn value_as_u16(val: &serde_json::Value) -> Option<u16> {
    if let Some(n) = val.as_u64() {
        return u16::try_from(n).ok().filter(|&p| p > 0);
    }
    if let Some(s) = val.as_str() {
        return s.trim().parse::<u16>().ok().filter(|&p| p > 0);
    }
    None
}

fn value_as_u64(val: &serde_json::Value) -> Option<u64> {
    if let Some(n) = val.as_u64() {
        return Some(n);
    }
    if let Some(f) = val.as_f64() {
        if f.is_finite() && f >= 0.0 {
            return Some(f.round() as u64);
        }
    }
    if let Some(s) = val.as_str() {
        let trimmed = s.trim();
        if let Ok(n) = trimmed.parse::<u64>() {
            return Some(n);
        }
        if let Ok(f) = trimmed.parse::<f64>() {
            if f.is_finite() && f >= 0.0 {
                return Some(f.round() as u64);
            }
        }
    }
    None
}

fn value_as_f32(val: &serde_json::Value) -> Option<f32> {
    if let Some(f) = val.as_f64() {
        if f.is_finite() {
            return Some(((f * 10.0).round() / 10.0) as f32);
        }
    }
    if let Some(s) = val.as_str() {
        let cleaned = s.trim().trim_end_matches('%').trim();
        if let Ok(f) = cleaned.parse::<f64>() {
            if f.is_finite() {
                return Some(((f * 10.0).round() / 10.0) as f32);
            }
        }
    }
    None
}

fn normalize_app_status(raw: &str) -> String {
    let lc = raw.trim().to_ascii_lowercase();
    if lc.is_empty() {
        return "unknown".to_string();
    }
    if lc.contains("unhealthy") || lc.contains("degraded") || lc.contains("paused") {
        "degraded".to_string()
    } else if lc.starts_with("restarting") {
        "restarting".to_string()
    } else if lc == "running" || lc == "active" || lc.starts_with("up") || lc == "started" {
        "running".to_string()
    } else if lc == "stopped"
        || lc == "exited"
        || lc == "inactive"
        || lc == "dead"
        || lc == "created"
        || lc == "down"
        || lc == "off"
    {
        "stopped".to_string()
    } else {
        "unknown".to_string()
    }
}

fn parse_ports_from_obj(obj: &serde_json::Map<String, serde_json::Value>) -> Vec<CasaPortMapping> {
    let mut ports = Vec::new();
    let mut seen = HashSet::new();

    if let Some(arr) = obj.get("ports").and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(pobj) = item.as_object() {
                let host_port = pobj
                    .get("host_port")
                    .or_else(|| pobj.get("published"))
                    .or_else(|| pobj.get("host"))
                    .or_else(|| pobj.get("public"))
                    .or_else(|| pobj.get("comm"))
                    .and_then(value_as_u16);
                let container_port = pobj
                    .get("container_port")
                    .or_else(|| pobj.get("target"))
                    .or_else(|| pobj.get("container"))
                    .or_else(|| pobj.get("private"))
                    .and_then(value_as_u16);
                let protocol = pobj
                    .get("protocol")
                    .or_else(|| pobj.get("type"))
                    .and_then(|v| v.as_str())
                    .map(|s| {
                        let lc = s.trim().to_ascii_lowercase();
                        if lc == "udp" {
                            "udp".to_string()
                        } else {
                            "tcp".to_string()
                        }
                    })
                    .unwrap_or_else(|| "tcp".to_string());
                if host_port.is_some() || container_port.is_some() {
                    let key = (host_port, container_port, protocol.clone());
                    if seen.insert(key) {
                        ports.push(CasaPortMapping {
                            host_port,
                            container_port,
                            protocol,
                        });
                    }
                }
            } else if let Some(s) = item.as_str() {
                parse_port_string_into(s, &mut ports, &mut seen);
            }
        }
    }

    if let Some(pm) = obj.get("port_map").and_then(value_as_string) {
        parse_port_string_into(&pm, &mut ports, &mut seen);
    }
    if let Some(p) = obj.get("port").and_then(value_as_u16) {
        let key = (Some(p), Some(p), "tcp".to_string());
        if seen.insert(key) {
            ports.push(CasaPortMapping {
                host_port: Some(p),
                container_port: Some(p),
                protocol: "tcp".to_string(),
            });
        }
    }

    ports
}

fn parse_port_string_into(
    raw: &str,
    ports: &mut Vec<CasaPortMapping>,
    seen: &mut HashSet<(Option<u16>, Option<u16>, String)>,
) {
    for segment in raw.split(',') {
        let trimmed = segment.trim();
        if trimmed.is_empty() {
            continue;
        }
        let (addr_part, proto) = if let Some((a, p)) = trimmed.rsplit_once('/') {
            let proto = if p.trim().eq_ignore_ascii_case("udp") {
                "udp".to_string()
            } else {
                "tcp".to_string()
            };
            (a.trim(), proto)
        } else {
            (trimmed, "tcp".to_string())
        };

        let (host_port, container_port) = if let Some((left, right)) = addr_part.split_once("->") {
            let hp = left.rsplit(':').next().unwrap_or(left).trim().parse::<u16>().ok().filter(|&p| p > 0);
            let cp = right.trim().parse::<u16>().ok().filter(|&p| p > 0);
            (hp, cp)
        } else if let Some((left, right)) = addr_part.rsplit_once(':') {
            let hp = left.trim().parse::<u16>().ok().filter(|&p| p > 0);
            let cp = right.trim().parse::<u16>().ok().filter(|&p| p > 0);
            (hp.or(cp), cp)
        } else {
            let p = addr_part.parse::<u16>().ok().filter(|&p| p > 0);
            (p, p)
        };

        if host_port.is_some() || container_port.is_some() {
            let key = (host_port, container_port, proto.clone());
            if seen.insert(key) {
                ports.push(CasaPortMapping {
                    host_port,
                    container_port,
                    protocol: proto,
                });
            }
        }
    }
}

fn parse_app_object(
    fallback_id: Option<&str>,
    obj: &serde_json::Map<String, serde_json::Value>,
    default_is_compose: bool,
    cfg: &ResolvedCasaConfig,
) -> Option<CasaAppItem> {
    let store_info = obj.get("store_info").and_then(|v| v.as_object());
    let id = obj
        .get("id")
        .or_else(|| obj.get("name"))
        .or_else(|| obj.get("app_id"))
        .or_else(|| obj.get("container_id"))
        .and_then(value_as_string)
        .or_else(|| fallback_id.map(|s| s.trim().to_string()))
        .filter(|s| !s.is_empty())?;

    let name = obj
        .get("name")
        .or_else(|| obj.get("app_name"))
        .and_then(value_as_string)
        .unwrap_or_else(|| id.clone());

    let title = obj
        .get("title")
        .and_then(extract_localized_title)
        .or_else(|| {
            store_info
                .and_then(|si| si.get("title"))
                .and_then(extract_localized_title)
        })
        .unwrap_or_else(|| name.clone());

    let state_raw = obj
        .get("status")
        .or_else(|| obj.get("state"))
        .and_then(value_as_string)
        .unwrap_or_else(|| "unknown".to_string());
    let status = normalize_app_status(&state_raw);

    let image = obj
        .get("image")
        .and_then(value_as_string)
        .or_else(|| store_info.and_then(|si| si.get("image")).and_then(value_as_string));
    let icon = obj
        .get("icon")
        .and_then(value_as_string)
        .or_else(|| store_info.and_then(|si| si.get("icon")).and_then(value_as_string));

    let ports = parse_ports_from_obj(obj);
    let primary_port = ports
        .iter()
        .find_map(|p| p.host_port)
        .or_else(|| obj.get("port_map").and_then(value_as_u16))
        .or_else(|| store_info.and_then(|si| si.get("port_map")).and_then(value_as_u16));

    let explicit_scheme = obj
        .get("scheme")
        .or_else(|| obj.get("protocol"))
        .or_else(|| store_info.and_then(|si| si.get("scheme")))
        .and_then(value_as_string)
        .filter(|s| s.eq_ignore_ascii_case("http") || s.eq_ignore_ascii_case("https"))
        .unwrap_or_else(|| if cfg.use_https { "https" } else { "http" }.to_string());

    let index_path = obj
        .get("index")
        .or_else(|| store_info.and_then(|si| si.get("index")))
        .and_then(value_as_string)
        .unwrap_or_default();

    let web_url = obj
        .get("web_url")
        .and_then(value_as_string)
        .filter(|u| u.starts_with("http://") || u.starts_with("https://"))
        .or_else(|| {
            primary_port.map(|port| {
                let suffix = if index_path.is_empty() {
                    String::new()
                } else if index_path.starts_with('/') {
                    index_path
                } else {
                    format!("/{index_path}")
                };
                format!(
                    "{}://{}{}",
                    explicit_scheme.to_ascii_lowercase(),
                    format_host_port(&cfg.host, port),
                    suffix
                )
            })
        });

    let is_compose = obj
        .get("is_compose")
        .and_then(|v| v.as_bool())
        .unwrap_or_else(|| {
            obj.get("app_type")
                .and_then(|v| v.as_str())
                .map(|t| !t.eq_ignore_ascii_case("container"))
                .unwrap_or(default_is_compose)
        });

    let cpu_percent = obj
        .get("cpu")
        .or_else(|| obj.get("cpu_percent"))
        .and_then(value_as_f32);
    let memory_mb = obj
        .get("memory_mb")
        .or_else(|| obj.get("mem"))
        .or_else(|| obj.get("memory"))
        .and_then(value_as_u64)
        .map(|m| if m > 1_000_000 { m / (1024 * 1024) } else { m });

    let details = obj
        .get("tagline")
        .and_then(extract_localized_title)
        .or_else(|| obj.get("description").and_then(extract_localized_title))
        .or_else(|| image.clone());

    Some(CasaAppItem {
        id,
        name,
        title,
        status,
        state_raw,
        image,
        icon,
        port: primary_port,
        ports,
        web_url,
        is_compose,
        cpu_percent,
        memory_mb,
        details,
    })
}

pub(crate) fn parse_apps_payload(
    val: &serde_json::Value,
    default_is_compose: bool,
    cfg: &ResolvedCasaConfig,
) -> Vec<CasaAppItem> {
    let mut items = Vec::new();
    let container_node = val
        .get("data")
        .and_then(|d| d.get("list").or_else(|| d.get("apps")).or(Some(d)))
        .unwrap_or(val);

    if let Some(arr) = container_node.as_array() {
        for entry in arr {
            if let Some(obj) = entry.as_object() {
                if let Some(app) = parse_app_object(None, obj, default_is_compose, cfg) {
                    items.push(app);
                }
            }
        }
    } else if let Some(map) = container_node.as_object() {
        for (key, entry) in map {
            if let Some(obj) = entry.as_object() {
                if let Some(app) = parse_app_object(Some(key), obj, default_is_compose, cfg) {
                    items.push(app);
                }
            }
        }
    }

    items
}

fn parse_docker_ps_apps(stdout: &str, cfg: &ResolvedCasaConfig) -> Vec<CasaAppItem> {
    let mut items = Vec::new();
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
        let image = cols.get(1).map(|s| s.trim()).filter(|s| !s.is_empty()).map(str::to_string);
        let status_raw = cols.get(2).map(|s| s.trim()).unwrap_or("unknown").to_string();
        let ports_raw = cols.get(3).map(|s| s.trim()).unwrap_or("");

        let mut ports = Vec::new();
        let mut seen = HashSet::new();
        parse_port_string_into(ports_raw, &mut ports, &mut seen);
        let primary_port = ports.iter().find_map(|p| p.host_port);
        let web_url = primary_port.map(|port| {
            format!(
                "{}://{}",
                if cfg.use_https { "https" } else { "http" },
                format_host_port(&cfg.host, port)
            )
        });

        items.push(CasaAppItem {
            id: name.to_string(),
            name: name.to_string(),
            title: name.to_string(),
            status: normalize_app_status(&status_raw),
            state_raw: status_raw.clone(),
            image: image.clone(),
            icon: None,
            port: primary_port,
            ports,
            web_url,
            is_compose: false,
            cpu_percent: None,
            memory_mb: None,
            details: image,
        });
    }
    items
}

fn merge_docker_apps(apps: &mut Vec<CasaAppItem>, docker_apps: Vec<CasaAppItem>) {
    let mut existing_keys: HashMap<String, usize> = HashMap::new();
    for (idx, item) in apps.iter().enumerate() {
        existing_keys.insert(item.id.to_ascii_lowercase(), idx);
        existing_keys.insert(item.name.to_ascii_lowercase(), idx);
    }

    for d_app in docker_apps {
        let key_id = d_app.id.to_ascii_lowercase();
        let key_name = d_app.name.to_ascii_lowercase();
        if let Some(&idx) = existing_keys
            .get(&key_id)
            .or_else(|| existing_keys.get(&key_name))
        {
            if apps[idx].status == "unknown" {
                apps[idx].status = d_app.status;
                apps[idx].state_raw = d_app.state_raw;
            }
            if apps[idx].ports.is_empty() && !d_app.ports.is_empty() {
                apps[idx].ports = d_app.ports;
                apps[idx].port = apps[idx].port.or(d_app.port);
            }
            if apps[idx].image.is_none() {
                apps[idx].image = d_app.image;
            }
            if apps[idx].web_url.is_none() {
                apps[idx].web_url = d_app.web_url;
            }
        } else {
            let idx = apps.len();
            existing_keys.insert(key_id, idx);
            existing_keys.insert(key_name, idx);
            apps.push(d_app);
        }
    }
}

pub(crate) fn parse_disks_payload(val: &serde_json::Value) -> Vec<CasaDiskInfo> {
    let mut disks = Vec::new();
    let list_node = val
        .get("data")
        .and_then(|d| {
            d.as_array()
                .map(|_| d)
                .or_else(|| d.get("disks"))
                .or_else(|| d.get("list"))
        })
        .or_else(|| val.as_array().map(|_| val));

    let Some(arr) = list_node.and_then(|v| v.as_array()) else {
        return disks;
    };

    for (idx, item) in arr.iter().enumerate() {
        let Some(obj) = item.as_object() else {
            continue;
        };
        let mount_point = obj
            .get("mount_point")
            .or_else(|| obj.get("mountpoint"))
            .or_else(|| obj.get("path"))
            .and_then(value_as_string)
            .unwrap_or_else(|| "/".to_string());
        let name = obj
            .get("name")
            .or_else(|| obj.get("label"))
            .or_else(|| obj.get("drive_name"))
            .and_then(value_as_string)
            .unwrap_or_else(|| mount_point.clone());
        let id = obj
            .get("id")
            .or_else(|| obj.get("uuid"))
            .or_else(|| obj.get("path"))
            .and_then(value_as_string)
            .unwrap_or_else(|| format!("disk-{idx}"));

        let total_bytes = obj
            .get("total_bytes")
            .or_else(|| obj.get("size"))
            .or_else(|| obj.get("total"))
            .and_then(value_as_u64)
            .unwrap_or(0);
        let available_bytes = obj
            .get("available_bytes")
            .or_else(|| obj.get("avail"))
            .or_else(|| obj.get("free"))
            .and_then(value_as_u64)
            .unwrap_or(0);
        let used_bytes = obj
            .get("used_bytes")
            .or_else(|| obj.get("used"))
            .and_then(value_as_u64)
            .unwrap_or_else(|| total_bytes.saturating_sub(available_bytes));
        let final_avail = if available_bytes == 0 && total_bytes > used_bytes {
            total_bytes.saturating_sub(used_bytes)
        } else {
            available_bytes
        };

        let used_percent = if total_bytes > 0 {
            (((used_bytes as f64 / total_bytes as f64) * 100.0) * 10.0).round() as f32 / 10.0
        } else {
            obj.get("used_percent")
                .and_then(value_as_f32)
                .unwrap_or(0.0)
        };

        disks.push(CasaDiskInfo {
            id,
            name,
            mount_point,
            filesystem: obj
                .get("filesystem")
                .or_else(|| obj.get("fs_type"))
                .or_else(|| obj.get("type"))
                .and_then(value_as_string),
            total_bytes,
            used_bytes,
            available_bytes: final_avail,
            used_percent,
            health: obj
                .get("health")
                .or_else(|| obj.get("smart_status"))
                .and_then(value_as_string),
            model: obj.get("model").and_then(value_as_string),
        });
    }

    disks
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn parse_df_posix_output(stdout: &str) -> Vec<CasaDiskInfo> {
    let mut disks = Vec::new();
    let mut seen_mounts = HashSet::new();
    for line in stdout.lines().skip(1) {
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() < 6 {
            continue;
        }
        let fs = cols[0];
        if !fs.starts_with('/') {
            continue;
        }
        let total = cols[1].parse::<u64>().unwrap_or(0);
        let used = cols[2].parse::<u64>().unwrap_or(0);
        let avail = cols[3].parse::<u64>().unwrap_or(0);
        let mount = cols[5..].join(" ");
        if total == 0 || !seen_mounts.insert(mount.clone()) {
            continue;
        }
        let used_percent = (((used as f64 / total as f64) * 100.0) * 10.0).round() as f32 / 10.0;
        let name = if mount == "/" {
            "Sistema (/)".to_string()
        } else {
            mount
                .rsplit('/')
                .next()
                .filter(|s| !s.is_empty())
                .unwrap_or(&mount)
                .to_string()
        };
        disks.push(CasaDiskInfo {
            id: format!("df:{mount}"),
            name,
            mount_point: mount,
            filesystem: Some(fs.to_string()),
            total_bytes: total,
            used_bytes: used,
            available_bytes: avail,
            used_percent,
            health: None,
            model: None,
        });
    }
    disks
}

pub(crate) fn parse_network_interfaces_payload(val: &serde_json::Value) -> Vec<CasaNetInterface> {
    let mut ifaces = Vec::new();
    let node = val
        .get("data")
        .and_then(|d| {
            d.as_array()
                .map(|_| d)
                .or_else(|| d.get("interfaces"))
                .or_else(|| d.get("list"))
        })
        .or_else(|| val.as_array().map(|_| val));

    let Some(arr) = node.and_then(|v| v.as_array()) else {
        return ifaces;
    };

    for item in arr {
        let Some(obj) = item.as_object() else {
            continue;
        };
        let Some(name) = obj
            .get("name")
            .or_else(|| obj.get("interface"))
            .and_then(value_as_string)
        else {
            continue;
        };
        if name == "lo" {
            continue;
        }
        let state_raw = obj
            .get("state")
            .or_else(|| obj.get("status"))
            .and_then(value_as_string)
            .unwrap_or_else(|| "up".to_string());
        let lc = state_raw.to_ascii_lowercase();
        let state = if lc == "up" || lc == "connected" || lc == "running" {
            "up"
        } else if lc == "down" || lc == "disconnected" {
            "down"
        } else {
            "unknown"
        }
        .to_string();

        ifaces.push(CasaNetInterface {
            name,
            state,
            ipv4: obj
                .get("ipv4")
                .or_else(|| obj.get("ip"))
                .and_then(value_as_string),
            rx_bytes_per_sec: obj
                .get("rx_bytes_per_sec")
                .or_else(|| obj.get("rx"))
                .or_else(|| obj.get("bytes_recv"))
                .and_then(value_as_u64)
                .unwrap_or(0),
            tx_bytes_per_sec: obj
                .get("tx_bytes_per_sec")
                .or_else(|| obj.get("tx"))
                .or_else(|| obj.get("bytes_sent"))
                .and_then(value_as_u64)
                .unwrap_or(0),
        });
    }

    ifaces
}

pub(crate) fn parse_ports_payload(val: &serde_json::Value) -> Vec<CasaPortInfo> {
    let mut ports = Vec::new();
    let node = val
        .get("data")
        .and_then(|d| {
            d.as_array()
                .map(|_| d)
                .or_else(|| d.get("ports"))
                .or_else(|| d.get("list"))
        })
        .or_else(|| val.as_array().map(|_| val));

    let Some(arr) = node.and_then(|v| v.as_array()) else {
        return ports;
    };

    for item in arr {
        if let Some(port) = value_as_u16(item) {
            ports.push(CasaPortInfo {
                port,
                protocol: "tcp".to_string(),
                app_name: "CasaOS".to_string(),
                state: "open".to_string(),
            });
        } else if let Some(obj) = item.as_object() {
            let Some(port) = obj
                .get("port")
                .or_else(|| obj.get("host_port"))
                .and_then(value_as_u16)
            else {
                continue;
            };
            let protocol = obj
                .get("protocol")
                .or_else(|| obj.get("type"))
                .and_then(value_as_string)
                .map(|s| if s.eq_ignore_ascii_case("udp") { "udp" } else { "tcp" }.to_string())
                .unwrap_or_else(|| "tcp".to_string());
            let app_name = obj
                .get("app_name")
                .or_else(|| obj.get("service"))
                .or_else(|| obj.get("name"))
                .and_then(value_as_string)
                .unwrap_or_else(|| "CasaOS".to_string());
            let state = obj
                .get("state")
                .and_then(value_as_string)
                .map(|s| if s.eq_ignore_ascii_case("closed") { "closed" } else { "open" }.to_string())
                .unwrap_or_else(|| "open".to_string());
            ports.push(CasaPortInfo {
                port,
                protocol,
                app_name,
                state,
            });
        }
    }

    ports
}

fn aggregate_ports(
    explicit_ports: Vec<CasaPortInfo>,
    apps: &[CasaAppItem],
    casaos_port: u16,
) -> Vec<CasaPortInfo> {
    let mut result = Vec::new();
    let mut seen: HashSet<(u16, String)> = HashSet::new();

    if casaos_port > 0 && seen.insert((casaos_port, "tcp".to_string())) {
        result.push(CasaPortInfo {
            port: casaos_port,
            protocol: "tcp".to_string(),
            app_name: "CasaOS Web UI".to_string(),
            state: "open".to_string(),
        });
    }

    for app in apps {
        for mapping in &app.ports {
            if let Some(hp) = mapping.host_port {
                if seen.insert((hp, mapping.protocol.clone())) {
                    result.push(CasaPortInfo {
                        port: hp,
                        protocol: mapping.protocol.clone(),
                        app_name: app.title.clone(),
                        state: if app.status == "running" {
                            "open".to_string()
                        } else {
                            "closed".to_string()
                        },
                    });
                }
            }
        }
    }

    for p in explicit_ports {
        if seen.insert((p.port, p.protocol.clone())) {
            result.push(p);
        }
    }

    result.sort_by_key(|p| p.port);
    result
}

#[derive(Default)]
struct ParsedSysInfo {
    version: Option<String>,
    hostname: Option<String>,
    os: Option<String>,
    uptime_secs: Option<u64>,
    cpu_percent: Option<f32>,
    cpu_temp_c: Option<f32>,
    ram_used_mb: Option<u64>,
    ram_total_mb: Option<u64>,
    ram_percent: Option<f32>,
}

fn parse_sys_info_into(val: &serde_json::Value, out: &mut ParsedSysInfo) {
    let data = val.get("data").unwrap_or(val);
    let sys = data.get("sys").unwrap_or(data);

    out.version = out.version.take().or_else(|| {
        data.get("current_version")
            .or_else(|| data.get("version"))
            .or_else(|| sys.get("version"))
            .and_then(value_as_string)
    });
    out.hostname = out.hostname.take().or_else(|| {
        data.get("hostname")
            .or_else(|| sys.get("hostname"))
            .and_then(value_as_string)
    });
    out.os = out.os.take().or_else(|| {
        data.get("os")
            .or_else(|| sys.get("os"))
            .or_else(|| sys.get("platform"))
            .and_then(value_as_string)
    });
    out.uptime_secs = out.uptime_secs.take().or_else(|| {
        data.get("uptime")
            .or_else(|| sys.get("uptime"))
            .and_then(value_as_u64)
    });

    let cpu_node = data.get("cpu").unwrap_or(data);
    out.cpu_percent = out.cpu_percent.take().or_else(|| {
        cpu_node
            .get("percent")
            .or_else(|| data.get("cpu_percent"))
            .or_else(|| data.get("cpu_usage"))
            .and_then(value_as_f32)
    });
    out.cpu_temp_c = out.cpu_temp_c.take().or_else(|| {
        cpu_node
            .get("temperature")
            .or_else(|| data.get("cpu_temp"))
            .or_else(|| data.get("cpu_temp_c"))
            .and_then(value_as_f32)
    });

    let mem_node = data.get("mem").or_else(|| data.get("memory")).unwrap_or(data);
    let to_mb = |v: u64| if v > 1_000_000 { v / (1024 * 1024) } else { v };
    out.ram_total_mb = out.ram_total_mb.take().or_else(|| {
        mem_node
            .get("total")
            .or_else(|| data.get("ram_total_mb"))
            .and_then(value_as_u64)
            .map(to_mb)
    });
    out.ram_used_mb = out.ram_used_mb.take().or_else(|| {
        mem_node
            .get("used")
            .or_else(|| data.get("ram_used_mb"))
            .and_then(value_as_u64)
            .map(to_mb)
    });
    out.ram_percent = out.ram_percent.take().or_else(|| {
        mem_node
            .get("usedPercent")
            .or_else(|| mem_node.get("percent"))
            .or_else(|| data.get("ram_percent"))
            .and_then(value_as_f32)
    });
}

fn fetch_json_first_match(
    state: Option<&AppState>,
    cfg: &ResolvedCasaConfig,
    endpoints: &[&str],
) -> Result<Option<serde_json::Value>, (CasaConnectionStatus, String)> {
    for ep in endpoints {
        match authed_request(state, cfg, "GET", ep, None) {
            AuthedHttpOutcome::Response(resp) => {
                if resp.status == 404 || resp.status == 405 {
                    continue;
                }
                if (200..300).contains(&resp.status) {
                    if let Ok(json) = serde_json::from_slice::<serde_json::Value>(&resp.body) {
                        return Ok(Some(json));
                    }
                }
            }
            AuthedHttpOutcome::Unauthenticated(msg) => {
                return Err((CasaConnectionStatus::Unauthenticated, msg));
            }
            AuthedHttpOutcome::Offline(msg) => {
                return Err((CasaConnectionStatus::Offline, msg));
            }
            AuthedHttpOutcome::Error(msg) => {
                return Err((CasaConnectionStatus::Error, msg));
            }
        }
    }
    Ok(None)
}

fn parse_proc_net_interfaces_fallback(rx_tx_hint: Option<&SystemInsights>) -> Vec<CasaNetInterface> {
    #[cfg(target_os = "linux")]
    {
        if let Ok(content) = std::fs::read_to_string("/proc/net/dev") {
            let mut ifaces = Vec::new();
            let (total_rx, total_tx) = parse_proc_net_dev(&content);
            let _ = (total_rx, total_tx);
            for line in content.lines() {
                let Some((iface_raw, stats)) = line.split_once(':') else {
                    continue;
                };
                let name = iface_raw.trim();
                if name.is_empty() || name == "lo" {
                    continue;
                }
                let cols: Vec<u64> = stats
                    .split_whitespace()
                    .filter_map(|t| t.parse::<u64>().ok())
                    .collect();
                let active = cols.first().copied().unwrap_or(0) > 0 || cols.get(8).copied().unwrap_or(0) > 0;
                ifaces.push(CasaNetInterface {
                    name: name.to_string(),
                    state: if active { "up" } else { "unknown" }.to_string(),
                    ipv4: None,
                    rx_bytes_per_sec: rx_tx_hint.map(|i| i.net_rx_bytes_per_sec).unwrap_or(0),
                    tx_bytes_per_sec: rx_tx_hint.map(|i| i.net_tx_bytes_per_sec).unwrap_or(0),
                });
            }
            return ifaces;
        }
    }
    let _ = (rx_tx_hint, parse_proc_net_dev);
    Vec::new()
}

pub fn fetch_casaos_overview_blocking(
    state: Option<&AppState>,
    cfg: &ResolvedCasaConfig,
) -> CasaOverview {
    let started = Instant::now();
    let server_url = cfg.server_url();
    let is_local = is_local_host(&cfg.host);

    let local_insights = if is_local {
        state.map(|st| {
            let apps = {
                let _guard = st.apps_lock.lock().unwrap_or_else(|e| e.into_inner());
                load_or_init_apps(&st.apps_path).unwrap_or_default()
            };
            collect_system_insights_for_host(st, cfg.port, &cfg.host, &apps)
        })
    } else {
        None
    };

    // Step 1: Probe system info / auth gate
    let mut sys_info = ParsedSysInfo::default();
    match fetch_json_first_match(state, cfg, &["/v2/casaos/system/info", "/v1/sys/info"]) {
        Ok(Some(val)) => parse_sys_info_into(&val, &mut sys_info),
        Ok(None) => {}
        Err((status, msg)) => {
            return CasaOverview {
                connection_status: status,
                latency_ms: Some(started.elapsed().as_millis() as u64),
                server_url,
                casaos_version: None,
                hostname: local_insights.as_ref().map(|i| i.hostname.clone()),
                os: local_insights.as_ref().map(|i| i.os.clone()),
                uptime_secs: local_insights.as_ref().map(|i| i.uptime_secs),
                cpu_percent: local_insights.as_ref().map(|i| i.cpu_percent),
                cpu_temp_c: local_insights.as_ref().and_then(|i| i.cpu_temp_c),
                ram_used_mb: local_insights.as_ref().map(|i| i.ram_used_mb),
                ram_total_mb: local_insights.as_ref().map(|i| i.ram_total_mb),
                ram_percent: local_insights.as_ref().map(|i| i.ram_percent),
                apps: Vec::new(),
                services: local_insights
                    .as_ref()
                    .map(|i| i.services.clone())
                    .unwrap_or_default(),
                disks: Vec::new(),
                network: CasaNetworkInfo {
                    interfaces: Vec::new(),
                    ports: Vec::new(),
                },
                fetched_at_ms: now_ms(),
                error_message: Some(msg),
            };
        }
    }

    if sys_info.cpu_percent.is_none() || sys_info.ram_percent.is_none() {
        if let Ok(Some(util)) = fetch_json_first_match(state, cfg, &["/v1/sys/utilization"]) {
            parse_sys_info_into(&util, &mut sys_info);
        }
    }

    // Step 2: Fetch apps / containers
    let mut apps = Vec::new();
    let app_endpoints = [
        ("/v2/app_management/compose", true),
        ("/v2/app_management/web/appgrid", true),
        ("/v1/app/my", true),
        ("/v1/container", false),
    ];
    for (ep, is_compose) in app_endpoints {
        match fetch_json_first_match(state, cfg, &[ep]) {
            Ok(Some(val)) => {
                let parsed = parse_apps_payload(&val, is_compose, cfg);
                if !parsed.is_empty() {
                    apps = parsed;
                    break;
                }
            }
            Ok(None) => {}
            Err((status, msg)) => {
                return CasaOverview {
                    connection_status: status,
                    latency_ms: Some(started.elapsed().as_millis() as u64),
                    server_url,
                    casaos_version: sys_info.version,
                    hostname: sys_info.hostname,
                    os: sys_info.os,
                    uptime_secs: sys_info.uptime_secs,
                    cpu_percent: sys_info.cpu_percent,
                    cpu_temp_c: sys_info.cpu_temp_c,
                    ram_used_mb: sys_info.ram_used_mb,
                    ram_total_mb: sys_info.ram_total_mb,
                    ram_percent: sys_info.ram_percent,
                    apps: Vec::new(),
                    services: Vec::new(),
                    disks: Vec::new(),
                    network: CasaNetworkInfo {
                        interfaces: Vec::new(),
                        ports: Vec::new(),
                    },
                    fetched_at_ms: now_ms(),
                    error_message: Some(msg),
                };
            }
        }
    }

    if is_local && find_in_path("docker").is_some() {
        if let Some((true, stdout)) = run_command_with_timeout(
            "docker",
            &[
                "ps",
                "-a",
                "--format",
                "{{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}",
            ],
            LOCAL_CMD_TIMEOUT,
            MAX_LOCAL_CMD_BYTES,
        ) {
            let docker_apps = parse_docker_ps_apps(&stdout, cfg);
            merge_docker_apps(&mut apps, docker_apps);
        }
    }

    // Step 3: Fetch disks
    let mut disks = match fetch_json_first_match(
        state,
        cfg,
        &["/v2/disk/list", "/v1/disks", "/v1/storage/disks"],
    ) {
        Ok(Some(val)) => parse_disks_payload(&val),
        _ => Vec::new(),
    };
    if disks.is_empty() && is_local && cfg!(target_os = "linux") {
        if let Some((true, stdout)) = run_command_with_timeout(
            "df",
            &["-B1", "-P", "-x", "tmpfs", "-x", "devtmpfs", "-x", "squashfs"],
            LOCAL_CMD_TIMEOUT,
            MAX_LOCAL_CMD_BYTES,
        ) {
            disks = parse_df_posix_output(&stdout);
        }
    }

    // Step 4: Network & Ports
    let mut interfaces = match fetch_json_first_match(
        state,
        cfg,
        &["/v1/sys/net", "/v2/casaos/system/net"],
    ) {
        Ok(Some(val)) => parse_network_interfaces_payload(&val),
        _ => Vec::new(),
    };
    if interfaces.is_empty() && is_local {
        interfaces = parse_proc_net_interfaces_fallback(local_insights.as_ref());
    }

    let explicit_ports = match fetch_json_first_match(
        state,
        cfg,
        &["/v1/sys/port", "/v2/casaos/system/port"],
    ) {
        Ok(Some(val)) => parse_ports_payload(&val),
        _ => Vec::new(),
    };
    let ports = aggregate_ports(explicit_ports, &apps, cfg.port);

    // Step 5: Build services list
    let mut all_services: Vec<CasaServiceStatus> = apps
        .iter()
        .map(|app| CasaServiceStatus {
            id: format!("casaos-app:{}", app.id),
            name: app.title.clone(),
            status: match app.status.as_str() {
                "running" => "running",
                "restarting" | "degraded" => "degraded",
                _ => "stopped",
            }
            .to_string(),
            source: if app.is_compose { "casaos" } else { "docker" }.to_string(),
            port: app.port,
            details: app.details.clone(),
        })
        .collect();
    if let Some(ref insights) = local_insights {
        all_services.extend(insights.services.clone());
    }
    let services = dedupe_services(all_services);

    CasaOverview {
        connection_status: CasaConnectionStatus::Online,
        latency_ms: Some(started.elapsed().as_millis() as u64),
        server_url,
        casaos_version: sys_info.version,
        hostname: sys_info
            .hostname
            .or_else(|| local_insights.as_ref().map(|i| i.hostname.clone())),
        os: sys_info
            .os
            .or_else(|| local_insights.as_ref().map(|i| i.os.clone())),
        uptime_secs: sys_info
            .uptime_secs
            .or_else(|| local_insights.as_ref().map(|i| i.uptime_secs)),
        cpu_percent: sys_info
            .cpu_percent
            .or_else(|| local_insights.as_ref().map(|i| i.cpu_percent)),
        cpu_temp_c: sys_info
            .cpu_temp_c
            .or_else(|| local_insights.as_ref().and_then(|i| i.cpu_temp_c)),
        ram_used_mb: sys_info
            .ram_used_mb
            .or_else(|| local_insights.as_ref().map(|i| i.ram_used_mb)),
        ram_total_mb: sys_info
            .ram_total_mb
            .or_else(|| local_insights.as_ref().map(|i| i.ram_total_mb)),
        ram_percent: sys_info
            .ram_percent
            .or_else(|| local_insights.as_ref().map(|i| i.ram_percent)),
        apps,
        services,
        disks,
        network: CasaNetworkInfo { interfaces, ports },
        fetched_at_ms: now_ms(),
        error_message: None,
    }
}

pub fn test_casaos_connection_blocking(
    state: Option<&AppState>,
    cfg: &ResolvedCasaConfig,
) -> CasaConnectionTestResult {
    let started = Instant::now();
    let server_url = cfg.server_url();

    match fetch_json_first_match(state, cfg, &["/v2/casaos/system/info", "/v1/sys/info"]) {
        Ok(Some(val)) => {
            let mut info = ParsedSysInfo::default();
            parse_sys_info_into(&val, &mut info);
            let latency_ms = started.elapsed().as_millis() as u64;
            CasaConnectionTestResult {
                status: CasaConnectionStatus::Online,
                reachable: true,
                authenticated: true,
                latency_ms: Some(latency_ms),
                server_url,
                version: info.version,
                message: format!("Connesso a CasaOS ({latency_ms} ms)."),
            }
        }
        Ok(None) => {
            // System info endpoints returned 404; check app grid to verify reachability
            match fetch_json_first_match(
                state,
                cfg,
                &["/v2/app_management/compose", "/v1/app/my"],
            ) {
                Ok(Some(_)) => {
                    let latency_ms = started.elapsed().as_millis() as u64;
                    CasaConnectionTestResult {
                        status: CasaConnectionStatus::Online,
                        reachable: true,
                        authenticated: true,
                        latency_ms: Some(latency_ms),
                        server_url,
                        version: None,
                        message: format!("Server CasaOS raggiungibile ({latency_ms} ms)."),
                    }
                }
                Ok(None) => {
                    let latency_ms = started.elapsed().as_millis() as u64;
                    CasaConnectionTestResult {
                        status: CasaConnectionStatus::Error,
                        reachable: true,
                        authenticated: false,
                        latency_ms: Some(latency_ms),
                        server_url,
                        version: None,
                        message: "Host raggiungibile via HTTP, ma gli endpoint API CasaOS non sono stati trovati.".to_string(),
                    }
                }
                Err((CasaConnectionStatus::Unauthenticated, msg)) => CasaConnectionTestResult {
                    status: CasaConnectionStatus::Unauthenticated,
                    reachable: true,
                    authenticated: false,
                    latency_ms: Some(started.elapsed().as_millis() as u64),
                    server_url,
                    version: None,
                    message: msg,
                },
                Err((CasaConnectionStatus::Offline, msg)) => CasaConnectionTestResult {
                    status: CasaConnectionStatus::Offline,
                    reachable: false,
                    authenticated: false,
                    latency_ms: None,
                    server_url,
                    version: None,
                    message: msg,
                },
                Err((_, msg)) => CasaConnectionTestResult {
                    status: CasaConnectionStatus::Error,
                    reachable: false,
                    authenticated: false,
                    latency_ms: None,
                    server_url,
                    version: None,
                    message: msg,
                },
            }
        }
        Err((CasaConnectionStatus::Unauthenticated, msg)) => CasaConnectionTestResult {
            status: CasaConnectionStatus::Unauthenticated,
            reachable: true,
            authenticated: false,
            latency_ms: Some(started.elapsed().as_millis() as u64),
            server_url,
            version: None,
            message: msg,
        },
        Err((CasaConnectionStatus::Offline, msg)) => CasaConnectionTestResult {
            status: CasaConnectionStatus::Offline,
            reachable: false,
            authenticated: false,
            latency_ms: None,
            server_url,
            version: None,
            message: msg,
        },
        Err((_, msg)) => CasaConnectionTestResult {
            status: CasaConnectionStatus::Error,
            reachable: false,
            authenticated: false,
            latency_ms: None,
            server_url,
            version: None,
            message: msg,
        },
    }
}

pub fn validate_casa_app_id(raw: &str) -> Result<String, String> {
    let id = raw.trim();
    if id.is_empty() || id.len() > 128 {
        return Err("ID app CasaOS non valido.".to_string());
    }
    if id.contains("..") || id.contains('/') || id.contains('\\') {
        return Err("ID app CasaOS non può contenere percorsi relativi.".to_string());
    }
    if !id
        .chars()
        .next()
        .is_some_and(|c| c.is_ascii_alphanumeric())
    {
        return Err(
            "ID app CasaOS deve iniziare con un carattere alfanumerico ASCII.".to_string(),
        );
    }
    if !id
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
    {
        return Err(
            "ID app CasaOS contiene caratteri non consentiti (solo [a-zA-Z0-9._-]).".to_string(),
        );
    }
    Ok(id.to_string())
}

pub fn casaos_app_action_blocking(
    state: Option<&AppState>,
    cfg: &ResolvedCasaConfig,
    app_id: String,
    action: CasaAppAction,
    is_compose: Option<bool>,
) -> Result<CasaActionResult, String> {
    let clean_id = validate_casa_app_id(&app_id)?;
    let action_str = action.as_str().to_string();
    let new_status = action.resulting_status().to_string();

    let compose_path = format!("/v2/app_management/compose/{clean_id}/status");
    let compose_body = serde_json::json!({ "status": action_str }).to_string();
    let container_path = format!("/v1/container/{clean_id}/state");
    let container_body = serde_json::json!({ "state": action_str }).to_string();

    if is_compose != Some(false) {
        match authed_request(state, cfg, "PUT", &compose_path, Some(&compose_body)) {
            AuthedHttpOutcome::Response(resp) if (200..300).contains(&resp.status) => {
                if let Some(st) = state {
                    st.insights_cache.invalidate();
                    st.status_cache.invalidate();
                }
                return Ok(CasaActionResult {
                    success: true,
                    app_id: clean_id.clone(),
                    action: action_str.clone(),
                    new_status,
                    message: format!("Azione '{action_str}' completata per {clean_id}."),
                });
            }
            AuthedHttpOutcome::Response(resp) if resp.status == 404 || resp.status == 405 => {
                // Fallback to container endpoint
            }
            AuthedHttpOutcome::Response(resp) => {
                return Ok(CasaActionResult {
                    success: false,
                    app_id: clean_id,
                    action: action_str,
                    new_status: "unknown".to_string(),
                    message: format!(
                        "CasaOS ha rifiutato il comando (HTTP {}).",
                        resp.status
                    ),
                });
            }
            AuthedHttpOutcome::Unauthenticated(msg) => {
                return Ok(CasaActionResult {
                    success: false,
                    app_id: clean_id,
                    action: action_str,
                    new_status: "unknown".to_string(),
                    message: msg,
                });
            }
            AuthedHttpOutcome::Offline(msg) | AuthedHttpOutcome::Error(msg) => {
                return Ok(CasaActionResult {
                    success: false,
                    app_id: clean_id,
                    action: action_str,
                    new_status: "unknown".to_string(),
                    message: msg,
                });
            }
        }
    }

    // Try container endpoint
    let try_docker_cli = match authed_request(state, cfg, "PUT", &container_path, Some(&container_body)) {
        AuthedHttpOutcome::Response(resp) if (200..300).contains(&resp.status) => {
            if let Some(st) = state {
                st.insights_cache.invalidate();
                st.status_cache.invalidate();
            }
            return Ok(CasaActionResult {
                success: true,
                app_id: clean_id.clone(),
                action: action_str.clone(),
                new_status,
                message: format!("Azione '{action_str}' completata per {clean_id}."),
            });
        }
        AuthedHttpOutcome::Response(resp) if resp.status == 404 || resp.status == 405 => {
            is_local_host(&cfg.host)
        }
        AuthedHttpOutcome::Response(resp) => {
            return Ok(CasaActionResult {
                success: false,
                app_id: clean_id,
                action: action_str,
                new_status: "unknown".to_string(),
                message: format!("CasaOS ha restituito errore HTTP {}.", resp.status),
            });
        }
        AuthedHttpOutcome::Unauthenticated(msg) => {
            return Ok(CasaActionResult {
                success: false,
                app_id: clean_id,
                action: action_str,
                new_status: "unknown".to_string(),
                message: msg,
            });
        }
        AuthedHttpOutcome::Offline(msg) | AuthedHttpOutcome::Error(msg) => {
            return Ok(CasaActionResult {
                success: false,
                app_id: clean_id,
                action: action_str,
                new_status: "unknown".to_string(),
                message: msg,
            });
        }
    };

    if try_docker_cli && find_in_path("docker").is_some() {
        if let Some((ok, _out)) = run_command_with_timeout(
            "docker",
            &[action_str.as_str(), clean_id.as_str()],
            Duration::from_millis(4000),
            8 * 1024,
        ) {
            if ok {
                if let Some(st) = state {
                    st.insights_cache.invalidate();
                    st.status_cache.invalidate();
                }
                return Ok(CasaActionResult {
                    success: true,
                    app_id: clean_id.clone(),
                    action: action_str.clone(),
                    new_status,
                    message: format!("Container Docker '{clean_id}' aggiornato ({action_str})."),
                });
            }
        }
    }

    Ok(CasaActionResult {
        success: false,
        app_id: clean_id,
        action: action_str,
        new_status: "unknown".to_string(),
        message: "Endpoint di controllo app non supportato o container non trovato su CasaOS."
            .to_string(),
    })
}

pub fn launch_casaos_ui_for_window(window: Window, state: &AppState) -> Result<String, String> {
    let settings = {
        let _guard = state.settings_lock.lock().unwrap_or_else(|e| e.into_inner());
        load_or_init_settings(&state.settings_path)
    };
    let cfg = ResolvedCasaConfig::from_settings(&settings);
    let url = cfg.server_url();

    if let Some(browser) = state.kiosk_browser() {
        let entry = AppEntry {
            id: "casaos".to_string(),
            name: "CasaOS".to_string(),
            description: None,
            icon: "casaos".to_string(),
            app_type: AppType::KioskUrl,
            target: url.clone(),
            user_agent: None,
            accent: Some("#2496ED".to_string()),
            category: Some("Home Server".to_string()),
            source: Some("casaos".to_string()),
        };

        return launch_app_entry_with_exit(&entry, Some(browser), move |elapsed| {
            if elapsed >= Duration::from_millis(500) {
                let _ = window.set_focus();
            }
            let _ = window.emit(
                "hometv://app-exited",
                serde_json::json!({
                    "appId": "casaos",
                    "name": "CasaOS",
                    "elapsedMs": elapsed.as_millis() as u64,
                }),
            );
        });
    }

    let opener = if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    let Some(opener_path) = find_in_path(opener) else {
        return Err(
            "Nessun browser kiosk o comando di apertura URL ('xdg-open'/'open') trovato."
                .to_string(),
        );
    };

    crate::system::system_command(opener_path)
        .arg(&url)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Impossibile aprire la Web UI CasaOS ({url}): {e}"))?;

    Ok(format!("Apertura di CasaOS ({url})..."))
}

pub fn run_system_diagnostics_blocking(state: &AppState) -> Result<SystemDiagnostics, String> {
    let settings = {
        let _guard = state.settings_lock.lock().unwrap_or_else(|e| e.into_inner());
        load_or_init_settings(&state.settings_path)
    };
    let apps = {
        let _guard = state.apps_lock.lock().unwrap_or_else(|e| e.into_inner());
        load_or_init_apps(&state.apps_path)?
    };

    let visible_apps =
        apply_app_order_and_visibility(&apps, &settings.app_order, &settings.hidden_app_ids);
    let apps_count = apps.len();
    let visible_apps_count = visible_apps.len();
    let hidden_apps_count = apps_count.saturating_sub(visible_apps_count);

    let cfg = ResolvedCasaConfig::from_settings(&settings);
    let casaos_url = cfg.server_url();

    let insights = collect_system_insights_for_host(state, cfg.port, &cfg.host, &apps);
    let casa_test = test_casaos_connection_blocking(Some(state), &cfg);

    let browser_opt = state.kiosk_browser();
    let kiosk_browser_found = browser_opt.is_some();
    let kiosk_browser_path = browser_opt.map(|b| b.path.to_string_lossy().into_owned());
    let caps = state.capabilities();

    let config_dir = state
        .apps_path
        .parent()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_else(|| state.config_path_string());

    let mut checks = Vec::new();
    checks.push(DiagnosticCheck {
        id: "config".to_string(),
        label: "File di configurazione".to_string(),
        status: "ok".to_string(),
        detail: format!(
            "{apps_count} app configurate ({visible_apps_count} visibili, {hidden_apps_count} nascoste) in {config_dir}"
        ),
    });

    checks.push(DiagnosticCheck {
        id: "browser".to_string(),
        label: "Browser Kiosk".to_string(),
        status: if kiosk_browser_found { "ok" } else { "warn" }.to_string(),
        detail: kiosk_browser_path
            .clone()
            .unwrap_or_else(|| "Nessun Chromium/Firefox rilevato; verrà usato xdg-open.".to_string()),
    });

    checks.push(DiagnosticCheck {
        id: "installer".to_string(),
        label: "Gestione App Linux".to_string(),
        status: if caps.can_install_linux_apps {
            "ok"
        } else {
            "warn"
        }
        .to_string(),
        detail: caps.notes.clone(),
    });

    checks.push(DiagnosticCheck {
        id: "network".to_string(),
        label: "Connettività Rete".to_string(),
        status: if insights.network_online {
            "ok"
        } else {
            "warn"
        }
        .to_string(),
        detail: if insights.network_online {
            "Rete locale/Internet raggiungibile.".to_string()
        } else {
            "Nessuna risposta dai probe DNS esterni (modalità offline/LAN).".to_string()
        },
    });

    let casa_check_status = match casa_test.status {
        CasaConnectionStatus::Online => "ok",
        CasaConnectionStatus::Unauthenticated => "warn",
        CasaConnectionStatus::Offline | CasaConnectionStatus::Error => "error",
    }
    .to_string();
    checks.push(DiagnosticCheck {
        id: "casaos".to_string(),
        label: "Server CasaOS".to_string(),
        status: casa_check_status,
        detail: format!("{casaos_url} — {}", casa_test.message),
    });

    let temp_str = insights
        .cpu_temp_c
        .map(|t| format!(", Temp {t:.1}°C"))
        .unwrap_or_default();
    let resource_status = if insights.ram_percent >= 92.0 || insights.cpu_temp_c.unwrap_or(0.0) >= 88.0
    {
        "warn"
    } else {
        "ok"
    }
    .to_string();
    checks.push(DiagnosticCheck {
        id: "resources".to_string(),
        label: "Risorse Sistema".to_string(),
        status: resource_status,
        detail: format!(
            "CPU {:.1}% · RAM {:.1}% ({} / {} MB){temp_str}",
            insights.cpu_percent, insights.ram_percent, insights.ram_used_mb, insights.ram_total_mb
        ),
    });

    Ok(SystemDiagnostics {
        timestamp_ms: now_ms(),
        hostname: insights.hostname,
        os: insights.os,
        config_dir,
        apps_count,
        visible_apps_count,
        hidden_apps_count,
        kiosk_browser_found,
        kiosk_browser_path,
        installer_summary: caps.notes.clone(),
        network_online: insights.network_online,
        casaos_url,
        casaos_status: casa_test.status,
        casaos_latency_ms: casa_test.latency_ms,
        cpu_percent: insights.cpu_percent,
        ram_percent: insights.ram_percent,
        cpu_temp_c: insights.cpu_temp_c,
        checks,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::path::PathBuf;
    use std::sync::{Arc, Mutex};

    struct RecordedRequest {
        method: String,
        path: String,
        headers: HashMap<String, String>,
        body: String,
    }

    type MockResponder = Box<dyn Fn(&RecordedRequest) -> Vec<u8> + Send + Sync>;

    fn spawn_mock_http_server(responder: MockResponder) -> (u16, Arc<Mutex<Vec<RecordedRequest>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind ephemeral port");
        let port = listener.local_addr().unwrap().port();
        let recorded = Arc::new(Mutex::new(Vec::new()));
        let rec_clone = Arc::clone(&recorded);
        let responder = Arc::new(responder);

        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let rec = Arc::clone(&rec_clone);
                let resp_fn = Arc::clone(&responder);
                std::thread::spawn(move || {
                    let mut stream = stream;
                    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                    let mut buf = Vec::new();
                    let mut tmp = [0u8; 4096];
                    loop {
                        match stream.read(&mut tmp) {
                            Ok(0) => break,
                            Ok(n) => {
                                buf.extend_from_slice(&tmp[..n]);
                                if let Some((hdr_end, sep_len)) = find_header_end(&buf) {
                                    let hdr_text = String::from_utf8_lossy(&buf[..hdr_end]);
                                    let content_len = hdr_text
                                        .lines()
                                        .find_map(|l| {
                                            let (k, v) = l.split_once(':')?;
                                            if k.trim().eq_ignore_ascii_case("content-length") {
                                                v.trim().parse::<usize>().ok()
                                            } else {
                                                None
                                            }
                                        })
                                        .unwrap_or(0);
                                    if buf.len() >= hdr_end + sep_len + content_len {
                                        break;
                                    }
                                }
                            }
                            Err(_) => break,
                        }
                    }

                    if let Some((hdr_end, sep_len)) = find_header_end(&buf) {
                        let hdr_text = String::from_utf8_lossy(&buf[..hdr_end]);
                        let mut lines = hdr_text.lines();
                        let req_line = lines.next().unwrap_or("");
                        let mut parts = req_line.split_whitespace();
                        let method = parts.next().unwrap_or("").to_string();
                        let path = parts.next().unwrap_or("").to_string();
                        let mut headers = HashMap::new();
                        for line in lines {
                            if let Some((k, v)) = line.trim_end_matches('\r').split_once(':') {
                                headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
                            }
                        }
                        let body = String::from_utf8_lossy(&buf[hdr_end + sep_len..]).to_string();
                        let req = RecordedRequest {
                            method,
                            path,
                            headers,
                            body,
                        };
                        let bytes = resp_fn(&req);
                        rec.lock().unwrap().push(req);
                        let _ = stream.write_all(&bytes);
                        let _ = stream.flush();
                    }
                });
            }
        });

        (port, recorded)
    }

    fn http_json_response(status: &str, json_body: &str) -> Vec<u8> {
        format!(
            "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{json_body}",
            json_body.len()
        )
        .into_bytes()
    }

    struct TempStateGuard {
        dir: PathBuf,
        state: AppState,
    }

    impl std::ops::Deref for TempStateGuard {
        type Target = AppState;

        fn deref(&self) -> &Self::Target {
            &self.state
        }
    }

    impl Drop for TempStateGuard {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    fn temp_state(label: &str) -> TempStateGuard {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("hometv_casaos_{label}_{nanos}"));
        let state = AppState::new(dir.join("apps.json"));
        TempStateGuard { dir, state }
    }

    #[test]
    fn login_token_extraction_and_authenticated_app_listing_v2_and_v1() {
        let (port, recorded) = spawn_mock_http_server(Box::new(|req| {
            if req.method == "POST" && req.path == "/v1/users/login" {
                return http_json_response(
                    "200 OK",
                    r#"{"success":200,"data":{"token":{"access_token":"jwt-secret-token"}}}"#,
                );
            }
            let auth = req.headers.get("authorization").map(String::as_str).unwrap_or("");
            if auth != "Bearer jwt-secret-token" {
                return http_json_response("401 Unauthorized", r#"{"success":401}"#);
            }
            match req.path.as_str() {
                "/v2/casaos/system/info" => http_json_response(
                    "200 OK",
                    r#"{"data":{"version":"0.4.15","hostname":"casa-box","os":"Debian","uptime":7200,"cpu":{"percent":18.4,"temperature":47.2},"mem":{"total":8000,"used":2400,"usedPercent":30.0}}}"#,
                ),
                "/v2/app_management/compose" => http_json_response(
                    "200 OK",
                    r#"{"data":{"jellyfin":{"id":"jellyfin","title":{"it_it":"Jellyfin Media","en_us":"Jellyfin"},"status":"running","port_map":"8096","image":"jellyfin/jellyfin:latest"}}}"#,
                ),
                "/v2/disk/list" => http_json_response("200 OK", r#"{"data":[]}"#),
                _ => http_json_response("404 Not Found", "{}"),
            }
        }));

        let state = temp_state("v2_apps");
        let cfg = ResolvedCasaConfig {
            host: "127.0.0.1".to_string(),
            port,
            use_https: false,
            username: "admin".to_string(),
            password: "casaos-password".to_string(),
            token: String::new(),
            allow_token_cache: true,
        };

        let overview = fetch_casaos_overview_blocking(Some(&state), &cfg);
        assert_eq!(overview.connection_status, CasaConnectionStatus::Online);
        assert_eq!(overview.casaos_version.as_deref(), Some("0.4.15"));
        assert_eq!(overview.hostname.as_deref(), Some("casa-box"));
        assert_eq!(overview.apps.len(), 1);
        assert_eq!(overview.apps[0].id, "jellyfin");
        assert_eq!(overview.apps[0].title, "Jellyfin Media");
        assert_eq!(overview.apps[0].status, "running");
        assert_eq!(overview.apps[0].port, Some(8096));
        assert!(overview.apps[0].is_compose);

        // Second call should reuse cached token without re-calling /v1/users/login
        let login_count_before = recorded
            .lock()
            .unwrap()
            .iter()
            .filter(|r| r.path == "/v1/users/login")
            .count();
        assert_eq!(login_count_before, 1);

        let _ = fetch_casaos_overview_blocking(Some(&state), &cfg);
        let login_count_after = recorded
            .lock()
            .unwrap()
            .iter()
            .filter(|r| r.path == "/v1/users/login")
            .count();
        assert_eq!(login_count_after, 1);

        // Also test v1 app listing fallback
        let (v1_port, _) = spawn_mock_http_server(Box::new(|req| match req.path.as_str() {
            "/v2/casaos/system/info" => http_json_response("404 Not Found", "{}"),
            "/v1/sys/info" => http_json_response("200 OK", r#"{"data":{"version":"0.3.9"}}"#),
            "/v1/app/my" => http_json_response(
                "200 OK",
                r#"{"data":[{"id":"syncthing","name":"syncthing","title":"Syncthing","state":"exited","port_map":"8384"}]}"#,
            ),
            _ => http_json_response("404 Not Found", "{}"),
        }));
        let cfg_v1 = ResolvedCasaConfig {
            host: "127.0.0.1".to_string(),
            port: v1_port,
            use_https: false,
            username: String::new(),
            password: String::new(),
            token: "direct-tok".to_string(),
            allow_token_cache: false,
        };
        let v1_overview = fetch_casaos_overview_blocking(None, &cfg_v1);
        assert_eq!(v1_overview.connection_status, CasaConnectionStatus::Online);
        assert_eq!(v1_overview.casaos_version.as_deref(), Some("0.3.9"));
        assert!(v1_overview.apps.iter().any(|a| a.id == "syncthing" && a.status == "stopped"));
    }

    #[test]
    fn casaos_app_action_routes_compose_and_container_and_rejects_bad_ids() {
        let (port, recorded) = spawn_mock_http_server(Box::new(|req| {
            if req.method == "PUT" && req.path == "/v2/app_management/compose/jellyfin/status" {
                return http_json_response("200 OK", r#"{"success":200}"#);
            }
            if req.method == "PUT" && req.path == "/v1/container/redis-standalone/state" {
                return http_json_response("200 OK", r#"{"success":200}"#);
            }
            http_json_response("404 Not Found", "{}")
        }));

        let state = temp_state("actions");
        let cfg = ResolvedCasaConfig {
            host: "127.0.0.1".to_string(),
            port,
            use_https: false,
            username: String::new(),
            password: String::new(),
            token: "tok".to_string(),
            allow_token_cache: true,
        };

        // Invalid app_ids rejected
        assert!(casaos_app_action_blocking(
            Some(&state),
            &cfg,
            "../etc/passwd".to_string(),
            CasaAppAction::Start,
            Some(true),
        )
        .is_err());
        assert!(casaos_app_action_blocking(
            Some(&state),
            &cfg,
            "bad id".to_string(),
            CasaAppAction::Stop,
            Some(true),
        )
        .is_err());

        // Compose restart
        let res1 = casaos_app_action_blocking(
            Some(&state),
            &cfg,
            "jellyfin".to_string(),
            CasaAppAction::Restart,
            Some(true),
        )
        .unwrap();
        assert!(res1.success);
        assert_eq!(res1.new_status, "running");

        // Standalone container stop (is_compose = Some(false))
        let res2 = casaos_app_action_blocking(
            Some(&state),
            &cfg,
            "redis-standalone".to_string(),
            CasaAppAction::Stop,
            Some(false),
        )
        .unwrap();
        assert!(res2.success);
        assert_eq!(res2.new_status, "stopped");

        let reqs = recorded.lock().unwrap();
        assert!(reqs
            .iter()
            .any(|r| r.method == "PUT" && r.path == "/v2/app_management/compose/jellyfin/status" && r.body.contains("\"restart\"")));
        assert!(reqs
            .iter()
            .any(|r| r.method == "PUT" && r.path == "/v1/container/redis-standalone/state" && r.body.contains("\"stop\"")));
    }

    #[test]
    fn chunked_transfer_encoding_100_continue_and_disks_network_parsing() {
        let disks_json = r#"{"data":[{"id":"nvme0","name":"Archivio NVMe","mount_point":"/DATA","filesystem":"ext4","size":1000000000000,"used":250000000000,"avail":750000000000,"health":"healthy"}]}"#;
        let chunk_payload = format!(
            "HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nContent-Type: application/json\r\n\r\n{:x}\r\n{}\r\n0\r\n\r\n",
            disks_json.len(),
            disks_json
        );

        let (port, _) = spawn_mock_http_server(Box::new(move |req| match req.path.as_str() {
            "/v2/casaos/system/info" => http_json_response("200 OK", r#"{"data":{"version":"0.4.14"}}"#),
            "/v2/app_management/compose" => http_json_response(
                "200 OK",
                r#"{"data":[{"id":"immich","title":"Immich","status":"running","ports":[{"host_port":2283,"container_port":2283,"protocol":"tcp"}]}]}"#,
            ),
            "/v2/disk/list" => chunk_payload.as_bytes().to_vec(),
            "/v1/sys/net" => http_json_response(
                "200 OK",
                r#"{"data":[{"name":"eth0","state":"up","ipv4":"192.168.1.20","rx":1024,"tx":512}]}"#,
            ),
            "/v1/sys/port" => http_json_response(
                "200 OK",
                r#"{"data":[{"port":8080,"protocol":"tcp","app_name":"Proxy","state":"open"}]}"#,
            ),
            _ => http_json_response("404 Not Found", "{}"),
        }));

        let cfg = ResolvedCasaConfig {
            host: "127.0.0.1".to_string(),
            port,
            use_https: false,
            username: String::new(),
            password: String::new(),
            token: "tok".to_string(),
            allow_token_cache: false,
        };

        let overview = fetch_casaos_overview_blocking(None, &cfg);
        assert_eq!(overview.connection_status, CasaConnectionStatus::Online);
        assert_eq!(overview.disks.len(), 1);
        assert_eq!(overview.disks[0].name, "Archivio NVMe");
        assert_eq!(overview.disks[0].used_percent, 25.0);
        assert_eq!(overview.disks[0].health.as_deref(), Some("healthy"));

        assert_eq!(overview.network.interfaces.len(), 1);
        assert_eq!(overview.network.interfaces[0].name, "eth0");
        assert!(overview.network.ports.iter().any(|p| p.port == 2283 && p.app_name == "Immich"));
        assert!(overview.network.ports.iter().any(|p| p.port == 8080 && p.app_name == "Proxy"));
    }

    #[test]
    fn unauthorized_401_maps_to_unauthenticated_and_does_not_pollute_cache() {
        let (port, _) = spawn_mock_http_server(Box::new(|_| {
            http_json_response("401 Unauthorized", r#"{"success":401,"message":"unauthorized"}"#)
        }));

        let state = temp_state("unauth");
        let saved_key = CasaAuthKey {
            host: "10.0.0.5".to_string(),
            port: 80,
            use_https: false,
            username: "saved".to_string(),
            password: "pw".to_string(),
            token: String::new(),
        };
        state.set_cached_casa_token(saved_key.clone(), "saved-token".to_string());

        // Draft test against mock server must not touch saved_key cache
        let draft_cfg = ResolvedCasaConfig::from_input(CasaConnectionConfigInput {
            host: "127.0.0.1".to_string(),
            port,
            use_https: false,
            username: "bad".to_string(),
            password: "wrong".to_string(),
            token: String::new(),
        });
        let test_res = test_casaos_connection_blocking(Some(&state), &draft_cfg);
        assert_eq!(test_res.status, CasaConnectionStatus::Unauthenticated);
        assert!(test_res.reachable);
        assert!(!test_res.authenticated);
        assert_eq!(
            state.get_cached_casa_token(&saved_key).as_deref(),
            Some("saved-token")
        );

        let overview = fetch_casaos_overview_blocking(Some(&state), &draft_cfg);
        assert_eq!(overview.connection_status, CasaConnectionStatus::Unauthenticated);
        assert!(overview.error_message.is_some());
    }

    #[test]
    fn connection_refused_maps_to_offline_cleanly() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let closed_port = listener.local_addr().unwrap().port();
        drop(listener);

        let cfg = ResolvedCasaConfig {
            host: "127.0.0.1".to_string(),
            port: closed_port,
            use_https: false,
            username: String::new(),
            password: String::new(),
            token: String::new(),
            allow_token_cache: false,
        };

        let test_res = test_casaos_connection_blocking(None, &cfg);
        assert_eq!(test_res.status, CasaConnectionStatus::Offline);
        assert!(!test_res.reachable);

        let overview = fetch_casaos_overview_blocking(None, &cfg);
        assert_eq!(overview.connection_status, CasaConnectionStatus::Offline);
        assert!(overview.error_message.is_some());
    }

    #[test]
    fn malformed_and_partial_json_never_panics() {
        let (port, _) = spawn_mock_http_server(Box::new(|req| match req.path.as_str() {
            "/v2/casaos/system/info" => http_json_response("200 OK", "{not-json"),
            "/v1/sys/info" => http_json_response("200 OK", r#"{"data":{"uptime":"bad-num","cpu":{}}}"#),
            "/v2/app_management/compose" => http_json_response(
                "200 OK",
                r#"{"data":{"broken":123,"partial":{"title":{"en_us":"OnlyTitle"}}}}"#,
            ),
            "/v2/disk/list" => http_json_response("200 OK", r#"{"data":"unexpected-string"}"#),
            "/v1/sys/net" => http_json_response("200 OK", "null"),
            _ => http_json_response("200 OK", "{}"),
        }));

        let cfg = ResolvedCasaConfig {
            host: "127.0.0.1".to_string(),
            port,
            use_https: false,
            username: String::new(),
            password: String::new(),
            token: String::new(),
            allow_token_cache: false,
        };

        let overview = fetch_casaos_overview_blocking(None, &cfg);
        assert_eq!(overview.connection_status, CasaConnectionStatus::Online);
        assert_eq!(overview.apps.len(), 1);
        assert_eq!(overview.apps[0].id, "partial");
        assert_eq!(overview.apps[0].title, "OnlyTitle");
        assert_eq!(overview.apps[0].status, "unknown");
        assert!(parse_disks_payload(&serde_json::json!({"data": "unexpected-string"})).is_empty());
        if !cfg!(target_os = "linux") {
            assert!(overview.disks.is_empty());
        }

        // Also ensure curl config escaping rejects control chars and escapes quotes/backslashes
        let escaped_cfg = build_curl_stdin_config(
            "https://127.0.0.1:8443/v1/test",
            "POST",
            &[("Authorization", "Bearer \"a\\b\"")],
            Some(r#"{"k":"v"}"#),
        )
        .expect("escapes quotes");
        assert!(escaped_cfg.contains(r#"header = "Authorization: Bearer \"a\\b\"""#));
        assert!(build_curl_stdin_config(
            "https://127.0.0.1:8443/v1/test",
            "GET",
            &[("X-Evil", "bad\nheader")],
            None,
        )
        .is_err());

        // Ensure PathBuf import used cleanly if needed
        let _ = PathBuf::new();
    }

    #[test]
    fn curl_output_parser_handles_100_continue_lf_separators_and_ipv6_url() {
        let raw_lf = b"HTTP/1.1 100 Continue\n\nHTTP/1.1 200 OK\nContent-Type: application/json\n\n{\"ok\":true}";
        let parsed = parse_curl_http_output(raw_lf).expect("parses LF headers with 100 Continue");
        assert_eq!(parsed.status, 200);
        assert_eq!(String::from_utf8_lossy(&parsed.body), "{\"ok\":true}");

        let cfg_v6 = ResolvedCasaConfig::from_input(CasaConnectionConfigInput {
            host: "[::1]:8443".to_string(),
            port: 8443,
            use_https: true,
            username: String::new(),
            password: String::new(),
            token: String::new(),
        });
        assert_eq!(cfg_v6.server_url(), "https://[::1]:8443");
    }

    #[test]
    fn truncated_http_and_hanging_socket_map_cleanly_without_panic() {
        // 1. Truncated Content-Length body
        let listener_trunc = TcpListener::bind("127.0.0.1:0").unwrap();
        let port_trunc = listener_trunc.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for mut stream in listener_trunc.incoming().flatten() {
                let mut buf = [0u8; 1024];
                let _ = stream.read(&mut buf);
                let _ = stream.write_all(
                    b"HTTP/1.1 200 OK\r\nContent-Length: 500\r\nConnection: close\r\n\r\n{\"partial\":",
                );
                let _ = stream.flush();
            }
        });
        let cfg_trunc = ResolvedCasaConfig {
            host: "127.0.0.1".to_string(),
            port: port_trunc,
            use_https: false,
            username: String::new(),
            password: String::new(),
            token: String::new(),
            allow_token_cache: false,
        };
        let res_trunc = test_casaos_connection_blocking(None, &cfg_trunc);
        assert_eq!(res_trunc.status, CasaConnectionStatus::Error);
        assert!(!res_trunc.reachable);

        // 2. Truncated chunked body
        let listener_chunk = TcpListener::bind("127.0.0.1:0").unwrap();
        let port_chunk = listener_chunk.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for mut stream in listener_chunk.incoming().flatten() {
                let mut buf = [0u8; 1024];
                let _ = stream.read(&mut buf);
                let _ = stream.write_all(
                    b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n20\r\n{\"incomplete\":",
                );
                let _ = stream.flush();
            }
        });
        let cfg_chunk = ResolvedCasaConfig {
            port: port_chunk,
            ..cfg_trunc.clone()
        };
        let res_chunk = fetch_casaos_overview_blocking(None, &cfg_chunk);
        assert_eq!(res_chunk.connection_status, CasaConnectionStatus::Error);

        // 3. Slow/hanging socket (accepts TCP, never responds -> IO_TIMEOUT_MS -> Offline)
        let listener_hang = TcpListener::bind("127.0.0.1:0").unwrap();
        let port_hang = listener_hang.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for stream in listener_hang.incoming().flatten() {
                std::thread::spawn(move || {
                    let _keep_alive = stream;
                    std::thread::sleep(Duration::from_millis(IO_TIMEOUT_MS + 600));
                });
            }
        });
        let cfg_hang = ResolvedCasaConfig {
            port: port_hang,
            ..cfg_trunc
        };
        let res_hang = test_casaos_connection_blocking(None, &cfg_hang);
        assert_eq!(res_hang.status, CasaConnectionStatus::Offline);
        assert!(!res_hang.reachable);
    }

    #[test]
    fn auth_401_raw_retry_stale_cache_relogin_and_403_unauthenticated() {
        // 1. Server accepts raw token (without Bearer) after rejecting Bearer with 401
        let (port_raw, recorded_raw) = spawn_mock_http_server(Box::new(|req| {
            let auth = req.headers.get("authorization").map(String::as_str).unwrap_or("");
            if auth == "raw-only-tok" {
                if req.path == "/v2/casaos/system/info" {
                    return http_json_response("200 OK", r#"{"data":{"version":"0.4.15"}}"#);
                }
                return http_json_response("200 OK", r#"{"data":[]}"#);
            }
            http_json_response("401 Unauthorized", r#"{"success":401}"#)
        }));

        let cfg_raw = ResolvedCasaConfig {
            host: "127.0.0.1".to_string(),
            port: port_raw,
            use_https: false,
            username: String::new(),
            password: String::new(),
            token: "raw-only-tok".to_string(),
            allow_token_cache: false,
        };
        let res_raw = test_casaos_connection_blocking(None, &cfg_raw);
        assert_eq!(res_raw.status, CasaConnectionStatus::Online);
        assert!(res_raw.authenticated);
        let reqs_raw = recorded_raw.lock().unwrap();
        assert!(reqs_raw
            .iter()
            .any(|r| r.headers.get("authorization").map(String::as_str) == Some("Bearer raw-only-tok")));
        assert!(reqs_raw
            .iter()
            .any(|r| r.headers.get("authorization").map(String::as_str) == Some("raw-only-tok")));

        // 2. Stale cached token -> 401 -> invalidates cache -> re-login -> 200 OK
        let (port_relogin, recorded_relogin) = spawn_mock_http_server(Box::new(|req| {
            if req.method == "POST" && req.path == "/v1/users/login" {
                return http_json_response(
                    "200 OK",
                    r#"{"success":200,"data":{"access_token":"fresh-tok-999"}}"#,
                );
            }
            let auth = req.headers.get("authorization").map(String::as_str).unwrap_or("");
            if auth == "Bearer fresh-tok-999" {
                return http_json_response("200 OK", r#"{"data":{"version":"0.4.15"}}"#);
            }
            http_json_response("401 Unauthorized", r#"{"success":401}"#)
        }));

        let state = temp_state("stale_relogin");
        let cfg_relogin = ResolvedCasaConfig {
            host: "127.0.0.1".to_string(),
            port: port_relogin,
            use_https: false,
            username: "admin".to_string(),
            password: "secret".to_string(),
            token: String::new(),
            allow_token_cache: true,
        };
        state.set_cached_casa_token(cfg_relogin.auth_key(), "expired-tok".to_string());
        let res_relogin = test_casaos_connection_blocking(Some(&state), &cfg_relogin);
        assert_eq!(res_relogin.status, CasaConnectionStatus::Online);
        assert_eq!(
            state.get_cached_casa_token(&cfg_relogin.auth_key()).as_deref(),
            Some("fresh-tok-999")
        );
        assert!(recorded_relogin
            .lock()
            .unwrap()
            .iter()
            .any(|r| r.path == "/v1/users/login"));

        // 3. 403 Forbidden maps cleanly to Unauthenticated
        let (port_403, _) = spawn_mock_http_server(Box::new(|_| {
            http_json_response("403 Forbidden", r#"{"success":403}"#)
        }));
        let cfg_403 = ResolvedCasaConfig {
            port: port_403,
            ..cfg_raw
        };
        let res_403 = test_casaos_connection_blocking(None, &cfg_403);
        assert_eq!(res_403.status, CasaConnectionStatus::Unauthenticated);
        assert!(res_403.reachable);
        assert!(!res_403.authenticated);
    }

    #[test]
    fn ipv6_loopback_and_split_chunked_100_continue_work_end_to_end() {
        let Ok(v6_listener) = TcpListener::bind("[::1]:0") else {
            return;
        };
        let v6_port = v6_listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for mut stream in v6_listener.incoming().flatten() {
                let mut buf = [0u8; 4096];
                let n = stream.read(&mut buf).unwrap_or(0);
                let req_str = String::from_utf8_lossy(&buf[..n]);
                let first_line = req_str.lines().next().unwrap_or("");
                let mut parts = first_line.split_whitespace();
                let method = parts.next().unwrap_or("");
                let path = parts.next().unwrap_or("");

                if path == "/v2/casaos/system/info" {
                    let body = r#"{"data":{"version":"0.4.15"}}"#;
                    let _ = stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n");
                    let _ = stream.flush();
                    std::thread::sleep(Duration::from_millis(10));
                    let _ = stream.write_all(
                        b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nContent-Type: application/json\r\n\r\n",
                    );
                    let chunk = format!("{:X};ext=1\r\n{}\r\n0\r\n\r\n", body.len(), body);
                    let bytes = chunk.as_bytes();
                    let mid = bytes.len() / 2;
                    let _ = stream.write_all(&bytes[..mid]);
                    let _ = stream.flush();
                    std::thread::sleep(Duration::from_millis(10));
                    let _ = stream.write_all(&bytes[mid..]);
                    let _ = stream.flush();
                } else if path == "/v2/app_management/compose" {
                    let resp = http_json_response(
                        "200 OK",
                        r#"{"data":[{"id":"jellyfin","title":"Jellyfin","status":"running","port_map":"8096"}]}"#,
                    );
                    let _ = stream.write_all(&resp);
                } else if method == "PUT" && path == "/v2/app_management/compose/jellyfin/status" {
                    let resp = http_json_response("200 OK", r#"{"success":200}"#);
                    let _ = stream.write_all(&resp);
                } else {
                    let resp = http_json_response("404 Not Found", "{}");
                    let _ = stream.write_all(&resp);
                }
                let _ = stream.flush();
            }
        });

        let cfg = ResolvedCasaConfig::from_input(CasaConnectionConfigInput {
            host: format!("[::1]:{v6_port}"),
            port: v6_port,
            use_https: false,
            username: String::new(),
            password: String::new(),
            token: String::new(),
        });
        assert_eq!(cfg.server_url(), format!("http://[::1]:{v6_port}"));

        let overview = fetch_casaos_overview_blocking(None, &cfg);
        assert_eq!(overview.connection_status, CasaConnectionStatus::Online);
        assert_eq!(overview.casaos_version.as_deref(), Some("0.4.15"));
        assert_eq!(overview.apps.len(), 1);
        assert_eq!(
            overview.apps[0].web_url.as_deref(),
            Some("http://[::1]:8096")
        );

        let act = casaos_app_action_blocking(
            None,
            &cfg,
            "jellyfin".to_string(),
            CasaAppAction::Restart,
            Some(true),
        )
        .unwrap();
        assert!(act.success);
    }

    #[test]
    fn compose_404_falls_back_to_container_and_rejects_injection_ids() {
        let (port, recorded) = spawn_mock_http_server(Box::new(|req| {
            if req.method == "PUT" && req.path == "/v1/container/my-app/state" {
                return http_json_response("200 OK", r#"{"success":200}"#);
            }
            http_json_response("404 Not Found", "{}")
        }));

        let cfg = ResolvedCasaConfig {
            host: "127.0.0.1".to_string(),
            port,
            use_https: false,
            username: String::new(),
            password: String::new(),
            token: String::new(),
            allow_token_cache: false,
        };

        // When is_compose is None, tries compose (404) then falls back to container (200)
        let res = casaos_app_action_blocking(
            None,
            &cfg,
            "my-app".to_string(),
            CasaAppAction::Start,
            None,
        )
        .unwrap();
        assert!(res.success);

        let reqs = recorded.lock().unwrap();
        assert!(reqs
            .iter()
            .any(|r| r.path == "/v2/app_management/compose/my-app/status"));
        assert!(reqs
            .iter()
            .any(|r| r.path == "/v1/container/my-app/state"));

        // Additional injection and flag-smuggling attempts
        for bad in [
            "",
            "   ",
            ".",
            "-f",
            "--help",
            "a/b",
            "a\\b",
            "foo..bar",
            "app?force=1",
            "app#frag",
            "app%2fother",
            &"x".repeat(129),
        ] {
            assert!(
                validate_casa_app_id(bad).is_err(),
                "validate_casa_app_id should reject {bad:?}"
            );
            assert!(
                casaos_app_action_blocking(
                    None,
                    &cfg,
                    bad.to_string(),
                    CasaAppAction::Start,
                    None
                )
                .is_err(),
                "expected error for invalid app_id {bad:?}"
            );
        }
    }

    #[test]
    fn all_404_http_server_returns_error_reachable_not_online() {
        let (port, _) = spawn_mock_http_server(Box::new(|_| {
            http_json_response("404 Not Found", r#"{"error":"not found"}"#)
        }));

        let cfg = ResolvedCasaConfig {
            host: "127.0.0.1".to_string(),
            port,
            use_https: false,
            username: String::new(),
            password: String::new(),
            token: String::new(),
            allow_token_cache: false,
        };

        let res = test_casaos_connection_blocking(None, &cfg);
        assert_eq!(res.status, CasaConnectionStatus::Error);
        assert!(res.reachable);
        assert!(!res.authenticated);
        assert!(res.latency_ms.is_some());
        assert!(res.message.contains("HTTP"));
    }
}
