use crate::system::system_curl;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::process::Stdio;
use std::sync::Mutex;
use std::time::{Duration, Instant};

pub const MEDIA_PIPELINE_CACHE_TTL: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TransmissionTorrent {
    pub id: u64,
    pub name: String,
    pub percent_done: u8, // 0..=100
    pub status: String,   // "downloading" | "seeding" | "paused" | "checking" | "queued"
    pub rate_download_bps: u64,
    pub rate_upload_bps: u64,
    pub eta_secs: i64,
    pub total_size_bytes: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TransmissionSummary {
    pub connected: bool,
    pub url: String,
    pub active_downloads: usize,
    pub seeding_count: usize,
    pub paused_count: usize,
    pub total_download_bps: u64,
    pub total_upload_bps: u64,
    pub alt_speed_enabled: bool,
    pub torrents: Vec<TransmissionTorrent>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SeerrRequestItem {
    pub id: u64,
    pub title: String,
    pub media_type: String, // "movie" | "tv"
    pub status_label: String, // "Disponibile" | "In elaborazione" | "Approvata" | "In attesa" | "Rifiutata"
    pub status_code: u8,      // 1=pending, 2=approved, 3=declined, 4=processing, 5=available
    pub requested_by: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SeerrSummary {
    pub connected: bool,
    pub url: String,
    pub pending_count: usize,
    pub available_count: usize,
    pub requests: Vec<SeerrRequestItem>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct MediaPipelineSnapshot {
    pub transmission: TransmissionSummary,
    pub seerr: SeerrSummary,
    pub fetched_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct MediaNotificationEvent {
    pub kind: String, // "download_complete" | "seerr_available"
    pub title: String,
    pub subtitle: String,
}

#[derive(Debug, Clone)]
pub struct MediaPipelineConfig {
    pub transmission_enabled: bool,
    pub transmission_url: String,
    pub transmission_username: String,
    pub transmission_password: String,
    pub seerr_enabled: bool,
    pub seerr_url: String,
    pub seerr_api_key: String,
}

pub struct MediaPipelineCache {
    ttl: Duration,
    cached: Mutex<Option<(Instant, MediaPipelineSnapshot)>>,
    transmission_session_id: Mutex<String>,
    seerr_title_cache: Mutex<HashMap<String, String>>,
    /// Tracks previously seen torrent progress (`id -> percent_done`) for completion notifications
    seen_torrents: Mutex<HashMap<u64, u8>>,
    /// Tracks previously seen Seerr request status (`id -> status_code`) for availability notifications
    seen_requests: Mutex<HashMap<u64, u8>>,
    initialized_diff: Mutex<bool>,
}

impl MediaPipelineCache {
    pub fn new(ttl: Duration) -> Self {
        Self {
            ttl,
            cached: Mutex::new(None),
            transmission_session_id: Mutex::new(String::new()),
            seerr_title_cache: Mutex::new(HashMap::new()),
            seen_torrents: Mutex::new(HashMap::new()),
            seen_requests: Mutex::new(HashMap::new()),
            initialized_diff: Mutex::new(false),
        }
    }

    pub fn invalidate(&self) {
        let mut guard = self.cached.lock().unwrap_or_else(|e| e.into_inner());
        *guard = None;
    }

    pub fn get_cached(&self) -> Option<MediaPipelineSnapshot> {
        let guard = self.cached.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((ts, snap)) = guard.as_ref() {
            if ts.elapsed() < self.ttl {
                return Some(snap.clone());
            }
        }
        None
    }

    pub fn store(&self, snap: &MediaPipelineSnapshot) {
        let mut guard = self.cached.lock().unwrap_or_else(|e| e.into_inner());
        *guard = Some((Instant::now(), snap.clone()));
    }

    /// Computes new completion/availability notifications by diffing against prior snapshots.
    /// The very first call seeds state without firing stale notifications.
    pub fn diff_notifications(&self, snap: &MediaPipelineSnapshot) -> Vec<MediaNotificationEvent> {
        let mut init_guard = self
            .initialized_diff
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let mut t_guard = self.seen_torrents.lock().unwrap_or_else(|e| e.into_inner());
        let mut r_guard = self.seen_requests.lock().unwrap_or_else(|e| e.into_inner());

        let mut events = Vec::new();
        let is_first = !*init_guard;

        if snap.transmission.connected {
            for t in &snap.transmission.torrents {
                if !is_first {
                    if let Some(&prev_pct) = t_guard.get(&t.id) {
                        if prev_pct < 100 && t.percent_done >= 100 {
                            events.push(MediaNotificationEvent {
                                kind: "download_complete".to_string(),
                                title: "Download completato".to_string(),
                                subtitle: t.name.clone(),
                            });
                        }
                    }
                }
                t_guard.insert(t.id, t.percent_done);
            }
        }

        if snap.seerr.connected {
            for r in &snap.seerr.requests {
                if !is_first {
                    if let Some(&prev_code) = r_guard.get(&r.id) {
                        if prev_code < 5 && r.status_code == 5 {
                            events.push(MediaNotificationEvent {
                                kind: "seerr_available".to_string(),
                                title: "Disponibile su Jellyfin".to_string(),
                                subtitle: r.title.clone(),
                            });
                        }
                    }
                }
                r_guard.insert(r.id, r.status_code);
            }
        }

        if snap.transmission.connected || snap.seerr.connected {
            *init_guard = true;
        }
        events
    }
}

pub fn normalize_service_url(raw: &str, default_url: &str) -> String {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty()
        || (!trimmed.starts_with("http://") && !trimmed.starts_with("https://"))
        || trimmed.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return default_url.to_string();
    }
    trimmed.to_string()
}

/// Extracts `X-Transmission-Session-Id` from an HTTP response header dump.
pub fn extract_transmission_session_id(raw_headers: &str) -> Option<String> {
    for line in raw_headers.lines() {
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("x-transmission-session-id") {
                let id = v.trim();
                if !id.is_empty() {
                    return Some(id.to_string());
                }
            }
        }
    }
    None
}

fn split_http_headers_and_body(raw: &str) -> (&str, &str) {
    if let Some((h, b)) = raw.rsplit_once("\r\n\r\n") {
        (h, b)
    } else if let Some((h, b)) = raw.rsplit_once("\n\n") {
        (h, b)
    } else {
        ("", raw)
    }
}

fn transmission_rpc_call(
    cache: &MediaPipelineCache,
    base_url: &str,
    username: &str,
    password: &str,
    payload: &Value,
) -> Result<Value, String> {
    let rpc_url = if base_url.ends_with("/transmission/rpc") {
        base_url.to_string()
    } else {
        format!("{base_url}/transmission/rpc")
    };
    let body_str = payload.to_string();

    for attempt in 0..2 {
        let session_id = cache
            .transmission_session_id
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();

        let mut cmd = system_curl();
        cmd.args([
            "-sS",
            "-i",
            "--connect-timeout",
            "3",
            "--max-time",
            "6",
            "-H",
            "Content-Type: application/json",
        ]);
        if !session_id.is_empty() {
            cmd.args(["-H", &format!("X-Transmission-Session-Id: {session_id}")]);
        }
        if !username.trim().is_empty() {
            cmd.args(["-u", &format!("{}:{}", username.trim(), password)]);
        }
        cmd.args(["-d", &body_str, &rpc_url]).stdin(Stdio::null());

        let out = cmd
            .output()
            .map_err(|e| format!("Impossibile contattare Transmission: {e}"))?;

        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr);
            return Err(format!("Transmission offline: {}", stderr.trim()));
        }

        let raw = String::from_utf8_lossy(&out.stdout);
        let (headers, body) = split_http_headers_and_body(&raw);
        let status_line = headers.lines().last().unwrap_or("");
        let is_409 = headers.lines().any(|l| l.contains(" 409 "));

        if is_409 && attempt == 0 {
            if let Some(new_sid) = extract_transmission_session_id(headers) {
                let mut guard = cache
                    .transmission_session_id
                    .lock()
                    .unwrap_or_else(|e| e.into_inner());
                *guard = new_sid;
                continue;
            }
        }

        if headers.lines().any(|l| l.contains(" 401 ")) {
            return Err(
                "Transmission richiede credenziali (configura username/password in Impostazioni)."
                    .to_string(),
            );
        }

        let parsed: Value = serde_json::from_str(body.trim()).map_err(|e| {
            format!(
                "Risposta Transmission non valida ({status_line}): {e}"
            )
        })?;
        return Ok(parsed);
    }

    Err("Handshake sessione Transmission fallito.".to_string())
}

pub fn parse_transmission_torrents(json: &Value) -> Vec<TransmissionTorrent> {
    let Some(arr) = json
        .pointer("/arguments/torrents")
        .and_then(|v| v.as_array())
    else {
        return Vec::new();
    };

    let mut out = Vec::with_capacity(arr.len());
    for item in arr {
        let id = item.get("id").and_then(|v| v.as_u64()).unwrap_or(0);
        let name = item
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("Torrent")
            .to_string();
        let pct_raw = item
            .get("percentDone")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0);
        let percent_done = (pct_raw * 100.0).round().clamp(0.0, 100.0) as u8;
        let status_num = item.get("status").and_then(|v| v.as_u64()).unwrap_or(0);
        let status = match status_num {
            0 => "paused",
            1 | 2 => "checking",
            3 => "queued",
            4 => "downloading",
            5 | 6 => "seeding",
            _ => "paused",
        }
        .to_string();
        let rate_download_bps = item
            .get("rateDownload")
            .and_then(|v| v.as_u64())
            .unwrap_or(0);
        let rate_upload_bps = item
            .get("rateUpload")
            .and_then(|v| v.as_u64())
            .unwrap_or(0);
        let eta_secs = item.get("eta").and_then(|v| v.as_i64()).unwrap_or(-1);
        let total_size_bytes = item
            .get("totalSize")
            .and_then(|v| v.as_u64())
            .unwrap_or(0);
        let error = item
            .get("errorString")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);

        out.push(TransmissionTorrent {
            id,
            name,
            percent_done,
            status,
            rate_download_bps,
            rate_upload_bps,
            eta_secs,
            total_size_bytes,
            error,
        });
    }

    // Sort active downloads first, then highest download speed, then recent IDs
    out.sort_by(|a, b| {
        let rank = |s: &str| match s {
            "downloading" => 0,
            "checking" | "queued" => 1,
            "seeding" => 2,
            _ => 3,
        };
        rank(&a.status)
            .cmp(&rank(&b.status))
            .then_with(|| b.rate_download_bps.cmp(&a.rate_download_bps))
            .then_with(|| b.id.cmp(&a.id))
    });
    out
}

fn fetch_transmission_summary(
    cache: &MediaPipelineCache,
    cfg: &MediaPipelineConfig,
) -> TransmissionSummary {
    let url = normalize_service_url(&cfg.transmission_url, "http://127.0.0.1:9091");
    if !cfg.transmission_enabled {
        return TransmissionSummary {
            connected: false,
            url,
            active_downloads: 0,
            seeding_count: 0,
            paused_count: 0,
            total_download_bps: 0,
            total_upload_bps: 0,
            alt_speed_enabled: false,
            torrents: Vec::new(),
            error: None,
        };
    }

    let get_req = serde_json::json!({
        "method": "torrent-get",
        "arguments": {
            "fields": ["id", "name", "percentDone", "status", "rateDownload", "rateUpload", "eta", "totalSize", "errorString"]
        }
    });

    match transmission_rpc_call(
        cache,
        &url,
        &cfg.transmission_username,
        &cfg.transmission_password,
        &get_req,
    ) {
        Ok(val) => {
            let torrents = parse_transmission_torrents(&val);
            let active_downloads = torrents
                .iter()
                .filter(|t| t.status == "downloading" || t.status == "checking")
                .count();
            let seeding_count = torrents.iter().filter(|t| t.status == "seeding").count();
            let paused_count = torrents.iter().filter(|t| t.status == "paused").count();
            let total_download_bps: u64 = torrents.iter().map(|t| t.rate_download_bps).sum();
            let total_upload_bps: u64 = torrents.iter().map(|t| t.rate_upload_bps).sum();

            let sess_req = serde_json::json!({
                "method": "session-get",
                "arguments": { "fields": ["alt-speed-enabled"] }
            });
            let alt_speed_enabled = transmission_rpc_call(
                cache,
                &url,
                &cfg.transmission_username,
                &cfg.transmission_password,
                &sess_req,
            )
            .ok()
            .and_then(|v| v.pointer("/arguments/alt-speed-enabled").and_then(|b| b.as_bool()))
            .unwrap_or(false);

            TransmissionSummary {
                connected: true,
                url,
                active_downloads,
                seeding_count,
                paused_count,
                total_download_bps,
                total_upload_bps,
                alt_speed_enabled,
                torrents: torrents.into_iter().take(12).collect(),
                error: None,
            }
        }
        Err(err) => TransmissionSummary {
            connected: false,
            url,
            active_downloads: 0,
            seeding_count: 0,
            paused_count: 0,
            total_download_bps: 0,
            total_upload_bps: 0,
            alt_speed_enabled: false,
            torrents: Vec::new(),
            error: Some(err),
        },
    }
}

pub fn transmission_action_blocking(
    cache: &MediaPipelineCache,
    cfg: &MediaPipelineConfig,
    action: &str,
    torrent_id: Option<u64>,
) -> Result<String, String> {
    let url = normalize_service_url(&cfg.transmission_url, "http://127.0.0.1:9091");
    let payload = match action {
        "pause_all" => serde_json::json!({ "method": "torrent-stop" }),
        "resume_all" => serde_json::json!({ "method": "torrent-start" }),
        "pause" => {
            let id = torrent_id.ok_or_else(|| "ID torrent mancante.".to_string())?;
            serde_json::json!({ "method": "torrent-stop", "arguments": { "ids": [id] } })
        }
        "resume" => {
            let id = torrent_id.ok_or_else(|| "ID torrent mancante.".to_string())?;
            serde_json::json!({ "method": "torrent-start", "arguments": { "ids": [id] } })
        }
        "toggle_alt_speed" => {
            let cur = transmission_rpc_call(
                cache,
                &url,
                &cfg.transmission_username,
                &cfg.transmission_password,
                &serde_json::json!({
                    "method": "session-get",
                    "arguments": { "fields": ["alt-speed-enabled"] }
                }),
            )
            .ok()
            .and_then(|v| v.pointer("/arguments/alt-speed-enabled").and_then(|b| b.as_bool()))
            .unwrap_or(false);
            serde_json::json!({
                "method": "session-set",
                "arguments": { "alt-speed-enabled": !cur }
            })
        }
        _ => return Err(format!("Azione Transmission non supportata: {action}")),
    };

    transmission_rpc_call(
        cache,
        &url,
        &cfg.transmission_username,
        &cfg.transmission_password,
        &payload,
    )?;
    cache.invalidate();

    let msg = match action {
        "pause_all" => "Tutti i download Transmission messi in pausa.",
        "resume_all" => "Tutti i download Transmission ripresi.",
        "pause" => "Download messo in pausa.",
        "resume" => "Download ripreso.",
        "toggle_alt_speed" => "Modalità velocità ridotta Transmission aggiornata.",
        _ => "Comando eseguito.",
    };
    Ok(msg.to_string())
}

fn seerr_curl_json(url: &str, api_key: &str) -> Result<Value, String> {
    let mut cmd = system_curl();
    cmd.args([
        "-fsSL",
        "--connect-timeout",
        "3",
        "--max-time",
        "6",
        "-H",
        "Accept: application/json",
    ]);
    if !api_key.trim().is_empty() {
        cmd.args(["-H", &format!("X-Api-Key: {}", api_key.trim())]);
    }
    cmd.arg(url).stdin(Stdio::null());

    let out = cmd
        .output()
        .map_err(|e| format!("Impossibile contattare Seerr: {e}"))?;

    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        return Err(format!("Seerr errore: {}", stderr.trim()));
    }

    serde_json::from_slice(&out.stdout)
        .map_err(|e| format!("Risposta JSON Seerr non valida: {e}"))
}

pub fn map_seerr_status(req_status: u64, media_status: u64) -> (u8, &'static str) {
    // Jellyseerr/Overseerr media.status: 5 = Available, 4 = Partially Available, 3 = Processing
    if media_status == 5 {
        return (5, "Disponibile");
    }
    if media_status == 4 || media_status == 3 {
        return (4, "In elaborazione");
    }
    match req_status {
        1 => (1, "In attesa"),
        2 => (2, "Approvata"),
        3 => (3, "Rifiutata"),
        _ => (2, "Approvata"),
    }
}

pub fn parse_seerr_requests_with_resolver<F>(
    json: &Value,
    mut resolve_title: F,
) -> Vec<SeerrRequestItem>
where
    F: FnMut(&str, u64) -> Option<String>,
{
    let Some(arr) = json.get("results").and_then(|v| v.as_array()) else {
        return Vec::new();
    };

    let mut out = Vec::with_capacity(arr.len());
    for item in arr.iter().take(8) {
        let id = item.get("id").and_then(|v| v.as_u64()).unwrap_or(0);
        let media = item.get("media");
        let media_type = item
            .get("type")
            .and_then(|v| v.as_str())
            .or_else(|| media.and_then(|m| m.get("mediaType")).and_then(|v| v.as_str()))
            .unwrap_or("movie")
            .to_string();
        let tmdb_id = media
            .and_then(|m| m.get("tmdbId"))
            .and_then(|v| v.as_u64())
            .unwrap_or(0);
        let req_status = item.get("status").and_then(|v| v.as_u64()).unwrap_or(1);
        let media_status = media
            .and_then(|m| m.get("status"))
            .and_then(|v| v.as_u64())
            .unwrap_or(0);
        let (status_code, status_label) = map_seerr_status(req_status, media_status);

        let inline_title = media
            .and_then(|m| {
                m.get("title")
                    .or_else(|| m.get("name"))
                    .and_then(|v| v.as_str())
            })
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);

        let title = inline_title
            .or_else(|| {
                if tmdb_id > 0 {
                    resolve_title(&media_type, tmdb_id)
                } else {
                    None
                }
            })
            .unwrap_or_else(|| {
                if media_type == "tv" {
                    format!("Serie TV #{tmdb_id}")
                } else {
                    format!("Film #{tmdb_id}")
                }
            });

        let requested_by = item
            .pointer("/requestedBy/displayName")
            .or_else(|| item.pointer("/requestedBy/username"))
            .or_else(|| item.pointer("/requestedBy/jellyfinUsername"))
            .and_then(|v| v.as_str())
            .unwrap_or("Utente")
            .to_string();

        let created_at = item
            .get("createdAt")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();

        out.push(SeerrRequestItem {
            id,
            title,
            media_type,
            status_label: status_label.to_string(),
            status_code,
            requested_by,
            created_at,
        });
    }
    out
}

fn fetch_seerr_summary(cache: &MediaPipelineCache, cfg: &MediaPipelineConfig) -> SeerrSummary {
    let url = normalize_service_url(&cfg.seerr_url, "http://127.0.0.1:5055");
    if !cfg.seerr_enabled {
        return SeerrSummary {
            connected: false,
            url,
            pending_count: 0,
            available_count: 0,
            requests: Vec::new(),
            error: None,
        };
    }

    let endpoint = format!("{url}/api/v1/request?take=6&sort=added");
    match seerr_curl_json(&endpoint, &cfg.seerr_api_key) {
        Ok(val) => {
            let requests = parse_seerr_requests_with_resolver(&val, |mtype, tmdb_id| {
                let key = format!("{mtype}:{tmdb_id}");
                if let Some(cached_title) = cache
                    .seerr_title_cache
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .get(&key)
                    .cloned()
                {
                    return Some(cached_title);
                }
                let detail_path = if mtype == "tv" { "tv" } else { "movie" };
                let detail_url = format!("{url}/api/v1/{detail_path}/{tmdb_id}");
                let resolved = seerr_curl_json(&detail_url, &cfg.seerr_api_key)
                    .ok()
                    .and_then(|d| {
                        d.get("title")
                            .or_else(|| d.get("name"))
                            .and_then(|v| v.as_str())
                            .map(str::to_string)
                    });
                if let Some(ref t) = resolved {
                    let mut guard = cache
                        .seerr_title_cache
                        .lock()
                        .unwrap_or_else(|e| e.into_inner());
                    if guard.len() > 256 {
                        guard.clear();
                    }
                    guard.insert(key, t.clone());
                }
                resolved
            });

            let pending_count = requests.iter().filter(|r| r.status_code < 5 && r.status_code != 3).count();
            let available_count = requests.iter().filter(|r| r.status_code == 5).count();

            SeerrSummary {
                connected: true,
                url,
                pending_count,
                available_count,
                requests,
                error: None,
            }
        }
        Err(err) => SeerrSummary {
            connected: false,
            url,
            pending_count: 0,
            available_count: 0,
            requests: Vec::new(),
            error: Some(err),
        },
    }
}

pub fn fetch_media_pipeline_blocking(
    cache: &MediaPipelineCache,
    cfg: &MediaPipelineConfig,
    force: bool,
) -> MediaPipelineSnapshot {
    if !force {
        if let Some(cached) = cache.get_cached() {
            return cached;
        }
    }

    let (transmission, seerr) = std::thread::scope(|s| {
        let t_handle = s.spawn(|| fetch_transmission_summary(cache, cfg));
        let sr_handle = s.spawn(|| fetch_seerr_summary(cache, cfg));
        (
            t_handle.join().unwrap_or_else(|_| TransmissionSummary {
                connected: false,
                url: cfg.transmission_url.clone(),
                active_downloads: 0,
                seeding_count: 0,
                paused_count: 0,
                total_download_bps: 0,
                total_upload_bps: 0,
                alt_speed_enabled: false,
                torrents: Vec::new(),
                error: Some("Errore thread Transmission".to_string()),
            }),
            sr_handle.join().unwrap_or_else(|_| SeerrSummary {
                connected: false,
                url: cfg.seerr_url.clone(),
                pending_count: 0,
                available_count: 0,
                requests: Vec::new(),
                error: Some("Errore thread Seerr".to_string()),
            }),
        )
    });

    let fetched_at_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;

    let snap = MediaPipelineSnapshot {
        transmission,
        seerr,
        fetched_at_ms,
    };
    cache.store(&snap);
    snap
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiscoveredService {
    pub reachable: bool,
    pub url: String,
    pub needs_auth: bool,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaDiscoveryResult {
    pub jellyfin: DiscoveredService,
    pub transmission: DiscoveredService,
    pub seerr: DiscoveredService,
}

fn candidate_hosts(casaos_host: &str) -> Vec<String> {
    let mut hosts = Vec::new();
    let trimmed = casaos_host.trim();
    if !trimmed.is_empty() && trimmed != "127.0.0.1" && trimmed != "localhost" {
        hosts.push(trimmed.to_string());
    }
    hosts.push("127.0.0.1".to_string());
    hosts
}

fn tcp_port_open(host: &str, port: u16, timeout: Duration) -> bool {
    use std::net::{TcpStream, ToSocketAddrs};
    let addr_str = if host.contains(':') && !host.starts_with('[') {
        format!("[{host}]:{port}")
    } else {
        format!("{host}:{port}")
    };
    if let Ok(mut addrs) = addr_str.to_socket_addrs() {
        if let Some(addr) = addrs.next() {
            return TcpStream::connect_timeout(&addr, timeout).is_ok();
        }
    }
    false
}

fn probe_http_status(url: &str, method: &str) -> Option<(u16, String)> {
    let mut cmd = system_curl();
    cmd.arg("-sS")
        .arg("-m")
        .arg("2")
        .arg("--connect-timeout")
        .arg("1")
        .arg("-X")
        .arg(method)
        .arg("-w")
        .arg("\n__STATUS__:%{http_code}")
        .arg(url);
    let out = cmd.output().ok()?;
    let raw = String::from_utf8_lossy(&out.stdout);
    let (body, code_str) = raw.rsplit_once("\n__STATUS__:")?;
    let code = code_str.trim().parse::<u16>().ok()?;
    Some((code, body.to_string()))
}

pub fn auto_discover_media_services_blocking(casaos_host: &str) -> MediaDiscoveryResult {
    let hosts = candidate_hosts(casaos_host);
    let timeout = Duration::from_millis(450);

    std::thread::scope(|s| {
        let jf_h = s.spawn(|| {
            for host in &hosts {
                if tcp_port_open(host, 8096, timeout) {
                    let base = format!("http://{host}:8096");
                    let detail = probe_http_status(&format!("{base}/System/Info/Public"), "GET")
                        .and_then(|(code, body)| {
                            if code == 200 {
                                serde_json::from_str::<serde_json::Value>(&body)
                                    .ok()
                                    .and_then(|v| {
                                        v.get("ServerName")
                                            .and_then(|n| n.as_str())
                                            .map(|n| format!("Trovato: {n} (:8096)"))
                                    })
                            } else {
                                None
                            }
                        })
                        .unwrap_or_else(|| format!("Raggiungibile su {base}"));
                    return DiscoveredService {
                        reachable: true,
                        url: base,
                        needs_auth: false,
                        detail,
                    };
                }
            }
            DiscoveredService {
                reachable: false,
                url: "http://127.0.0.1:8096".to_string(),
                needs_auth: false,
                detail: "Non rilevato su porta 8096".to_string(),
            }
        });

        let tx_h = s.spawn(|| {
            for host in &hosts {
                if tcp_port_open(host, 9091, timeout) {
                    let base = format!("http://{host}:9091");
                    let (needs_auth, detail) =
                        match probe_http_status(&format!("{base}/transmission/rpc"), "POST") {
                            Some((401, _)) => (
                                true,
                                format!("Rilevato su {base} · Richiede utente/password"),
                            ),
                            Some((409, _)) | Some((200, _)) => (
                                false,
                                format!("Pronto su {base} (nessun login richiesto)"),
                            ),
                            _ => (false, format!("Raggiungibile su {base}")),
                        };
                    return DiscoveredService {
                        reachable: true,
                        url: base,
                        needs_auth,
                        detail,
                    };
                }
            }
            DiscoveredService {
                reachable: false,
                url: "http://127.0.0.1:9091".to_string(),
                needs_auth: false,
                detail: "Non rilevato su porta 9091".to_string(),
            }
        });

        let sr_h = s.spawn(|| {
            for host in &hosts {
                if tcp_port_open(host, 5055, timeout) {
                    let base = format!("http://{host}:5055");
                    let detail = probe_http_status(&format!("{base}/api/v1/status"), "GET")
                        .and_then(|(code, body)| {
                            if code == 200 {
                                serde_json::from_str::<serde_json::Value>(&body)
                                    .ok()
                                    .and_then(|v| {
                                        v.get("version")
                                            .and_then(|n| n.as_str())
                                            .map(|ver| format!("Seerr v{ver} pronto (:5055)"))
                                    })
                            } else {
                                None
                            }
                        })
                        .unwrap_or_else(|| format!("Raggiungibile su {base} (inserisci API Key)"));
                    return DiscoveredService {
                        reachable: true,
                        url: base,
                        needs_auth: true,
                        detail,
                    };
                }
            }
            DiscoveredService {
                reachable: false,
                url: "http://127.0.0.1:5055".to_string(),
                needs_auth: true,
                detail: "Non rilevato su porta 5055".to_string(),
            }
        });

        MediaDiscoveryResult {
            jellyfin: jf_h.join().unwrap_or_else(|_| DiscoveredService {
                reachable: false,
                url: "http://127.0.0.1:8096".to_string(),
                needs_auth: false,
                detail: "Errore scansione".to_string(),
            }),
            transmission: tx_h.join().unwrap_or_else(|_| DiscoveredService {
                reachable: false,
                url: "http://127.0.0.1:9091".to_string(),
                needs_auth: false,
                detail: "Errore scansione".to_string(),
            }),
            seerr: sr_h.join().unwrap_or_else(|_| DiscoveredService {
                reachable: false,
                url: "http://127.0.0.1:5055".to_string(),
                needs_auth: true,
                detail: "Errore scansione".to_string(),
            }),
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extract_transmission_session_id_parses_409_header() {
        let headers = "HTTP/1.1 409 Conflict\r\nServer: Transmission\r\nX-Transmission-Session-Id: abc123XYZ\r\n";
        assert_eq!(
            extract_transmission_session_id(headers).as_deref(),
            Some("abc123XYZ")
        );
        assert!(extract_transmission_session_id("HTTP/1.1 200 OK\r\n").is_none());
    }

    #[test]
    fn parse_transmission_torrents_sorts_downloading_first() {
        let payload = serde_json::json!({
            "arguments": {
                "torrents": [
                    { "id": 1, "name": "Old Movie", "percentDone": 1.0, "status": 6, "rateDownload": 0, "rateUpload": 500, "eta": -1, "totalSize": 1000 },
                    { "id": 2, "name": "Dune Part Two", "percentDone": 0.642, "status": 4, "rateDownload": 8500000, "rateUpload": 12000, "eta": 240, "totalSize": 9000000000u64 }
                ]
            }
        });
        let list = parse_transmission_torrents(&payload);
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].name, "Dune Part Two");
        assert_eq!(list[0].status, "downloading");
        assert_eq!(list[0].percent_done, 64);
        assert_eq!(list[1].status, "seeding");
        assert_eq!(list[1].percent_done, 100);
    }

    #[test]
    fn parse_seerr_requests_maps_statuses_and_resolves_titles() {
        let payload = serde_json::json!({
            "results": [
                {
                    "id": 10,
                    "type": "movie",
                    "status": 2,
                    "createdAt": "2026-12-28T10:00:00Z",
                    "media": { "tmdbId": 693134, "mediaType": "movie", "status": 5 },
                    "requestedBy": { "displayName": "Leonardo" }
                },
                {
                    "id": 11,
                    "type": "tv",
                    "status": 1,
                    "createdAt": "2026-12-28T11:00:00Z",
                    "media": { "tmdbId": 95396, "mediaType": "tv", "status": 3 },
                    "requestedBy": { "username": "poro" }
                }
            ]
        });
        let items = parse_seerr_requests_with_resolver(&payload, |_ty, id| match id {
            693134 => Some("Dune: Part Two".to_string()),
            95396 => Some("Severance".to_string()),
            _ => None,
        });
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].title, "Dune: Part Two");
        assert_eq!(items[0].status_code, 5);
        assert_eq!(items[0].status_label, "Disponibile");
        assert_eq!(items[1].title, "Severance");
        assert_eq!(items[1].status_code, 4);
        assert_eq!(items[1].status_label, "In elaborazione");
    }

    #[test]
    fn diff_notifications_emits_only_on_completion_and_availability_transitions() {
        let cache = MediaPipelineCache::new(Duration::from_secs(10));
        let snap1 = MediaPipelineSnapshot {
            transmission: TransmissionSummary {
                connected: true,
                url: "http://127.0.0.1:9091".to_string(),
                active_downloads: 1,
                seeding_count: 0,
                paused_count: 0,
                total_download_bps: 5_000_000,
                total_upload_bps: 0,
                alt_speed_enabled: false,
                torrents: vec![TransmissionTorrent {
                    id: 7,
                    name: "Interstellar 4K".to_string(),
                    percent_done: 82,
                    status: "downloading".to_string(),
                    rate_download_bps: 5_000_000,
                    rate_upload_bps: 0,
                    eta_secs: 60,
                    total_size_bytes: 1000,
                    error: None,
                }],
                error: None,
            },
            seerr: SeerrSummary {
                connected: true,
                url: "http://127.0.0.1:5055".to_string(),
                pending_count: 1,
                available_count: 0,
                requests: vec![SeerrRequestItem {
                    id: 21,
                    title: "Severance".to_string(),
                    media_type: "tv".to_string(),
                    status_label: "In elaborazione".to_string(),
                    status_code: 4,
                    requested_by: "Leonardo".to_string(),
                    created_at: String::new(),
                }],
                error: None,
            },
            fetched_at_ms: 1,
        };

        // First call seeds baseline without spamming notifications
        assert!(cache.diff_notifications(&snap1).is_empty());

        // Second call with completion + availability emits 2 notifications
        let mut snap2 = snap1.clone();
        snap2.transmission.torrents[0].percent_done = 100;
        snap2.seerr.requests[0].status_code = 5;
        let events = cache.diff_notifications(&snap2);
        assert_eq!(events.len(), 2);
        assert_eq!(events[0].kind, "download_complete");
        assert_eq!(events[1].kind, "seerr_available");

        // Third identical call emits nothing
        assert!(cache.diff_notifications(&snap2).is_empty());
    }
}
