use crate::system::system_curl;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::process::Stdio;
use std::sync::Mutex;
use std::time::{Duration, Instant};

pub const JELLYFIN_CACHE_TTL: Duration = Duration::from_secs(300); // 5 min TTL

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct JellyfinMediaItem {
    pub id: String,
    pub title: String,
    pub subtitle: String,
    pub media_type: String, // "Movie" | "Episode" | "Series" | "Other"
    pub progress_percent: u8,
    pub image_url: String,
    pub play_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct JellyfinShelfData {
    pub connected: bool,
    pub server_url: String,
    pub resume_items: Vec<JellyfinMediaItem>,
    pub latest_items: Vec<JellyfinMediaItem>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

pub struct JellyfinShelfCache {
    ttl: Duration,
    inner: Mutex<Option<(Instant, String, JellyfinShelfData)>>,
}

impl JellyfinShelfCache {
    pub fn new(ttl: Duration) -> Self {
        Self {
            ttl,
            inner: Mutex::new(None),
        }
    }

    #[allow(dead_code)]
    pub fn invalidate(&self) {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        *guard = None;
    }

    pub fn get_if_fresh(&self, key: &str) -> Option<JellyfinShelfData> {
        let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((ts, cached_key, data)) = guard.as_ref() {
            if cached_key == key && ts.elapsed() < self.ttl {
                return Some(data.clone());
            }
        }
        None
    }

    pub fn store(&self, key: String, data: JellyfinShelfData) {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        *guard = Some((Instant::now(), key, data));
    }
}

pub fn normalize_jellyfin_base_url(raw: &str) -> String {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty()
        || (!trimmed.starts_with("http://") && !trimmed.starts_with("https://"))
        || trimmed.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return "http://127.0.0.1:8096".to_string();
    }
    trimmed.to_string()
}

fn curl_jellyfin_json(url: &str, api_key: &str) -> Result<Value, String> {
    let mut cmd = system_curl();
    cmd.args([
        "-fsSL",
        "--connect-timeout",
        "4",
        "--max-time",
        "8",
        "-H",
        "Accept: application/json",
    ]);
    if !api_key.trim().is_empty() {
        cmd.args(["-H", &format!("X-Emby-Token: {}", api_key.trim())]);
    }
    cmd.arg(url).stdin(Stdio::null());

    let out = cmd
        .output()
        .map_err(|e| format!("Impossibile contattare Jellyfin con curl: {e}"))?;

    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        return Err(format!("Jellyfin API errore: {}", stderr.trim()));
    }

    serde_json::from_slice::<Value>(&out.stdout)
        .map_err(|e| format!("Risposta JSON Jellyfin non valida: {e}"))
}

pub fn parse_jellyfin_items(
    raw: &Value,
    base_url: &str,
    api_key: &str,
) -> Vec<JellyfinMediaItem> {
    let array = raw
        .get("Items")
        .and_then(|v| v.as_array())
        .or_else(|| raw.as_array());

    let Some(items) = array else {
        return Vec::new();
    };

    let mut out = Vec::with_capacity(items.len());
    for item in items.iter().take(8) {
        let Some(id) = item.get("Id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) else {
            continue;
        };
        let media_type = item
            .get("Type")
            .and_then(|v| v.as_str())
            .unwrap_or("Other")
            .to_string();
        let name = item
            .get("Name")
            .and_then(|v| v.as_str())
            .unwrap_or("Senza titolo")
            .trim()
            .to_string();

        let (title, subtitle) = if media_type == "Episode" {
            let series = item
                .get("SeriesName")
                .and_then(|v| v.as_str())
                .unwrap_or(&name);
            let season = item
                .get("ParentIndexNumber")
                .and_then(|v| v.as_u64());
            let episode = item.get("IndexNumber").and_then(|v| v.as_u64());
            let ep_code = match (season, episode) {
                (Some(s), Some(e)) => format!("S{s:02}E{e:02} · {name}"),
                (None, Some(e)) => format!("Ep. {e} · {name}"),
                _ => name.clone(),
            };
            (series.to_string(), ep_code)
        } else {
            let year = item
                .get("ProductionYear")
                .and_then(|v| v.as_u64())
                .map(|y| y.to_string())
                .unwrap_or_else(|| media_type.clone());
            (name, year)
        };

        let runtime_ticks = item
            .get("RunTimeTicks")
            .and_then(|v| v.as_u64())
            .unwrap_or(0);
        let pos_ticks = item
            .get("UserData")
            .and_then(|u| u.get("PlaybackPositionTicks"))
            .and_then(|v| v.as_u64())
            .unwrap_or(0);

        let progress_percent = if runtime_ticks > 0 && pos_ticks > 0 {
            ((pos_ticks.saturating_mul(100)) / runtime_ticks).min(99) as u8
        } else {
            0
        };

        // Prefer Series backdrop/primary for episodes if available, else item primary/backdrop
        let img_id = if media_type == "Episode" {
            item.get("SeriesId")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or(id)
        } else {
            id
        };
        let has_backdrop = item
            .get("BackdropImageTags")
            .and_then(|v| v.as_array())
            .map(|a| !a.is_empty())
            .unwrap_or(false);
        let img_kind = if has_backdrop { "Backdrop/0" } else { "Primary" };

        let image_url = if api_key.trim().is_empty() {
            format!("{base_url}/Items/{img_id}/Images/{img_kind}?maxWidth=560&quality=82")
        } else {
            format!(
                "{base_url}/Items/{img_id}/Images/{img_kind}?maxWidth=560&quality=82&api_key={}",
                api_key.trim()
            )
        };
        let play_url = format!("{base_url}/web/index.html#!/details?id={id}");

        out.push(JellyfinMediaItem {
            id: id.to_string(),
            title,
            subtitle,
            media_type,
            progress_percent,
            image_url,
            play_url,
        });
    }
    out
}

pub fn fetch_jellyfin_shelf_blocking(
    cache: &JellyfinShelfCache,
    raw_url: &str,
    api_key: &str,
    configured_user_id: &str,
    force: bool,
) -> JellyfinShelfData {
    let base_url = normalize_jellyfin_base_url(raw_url);
    let key = format!("{base_url}|{configured_user_id}|{}", api_key.len());

    if !force {
        if let Some(cached) = cache.get_if_fresh(&key) {
            return cached;
        }
    }

    if api_key.trim().is_empty() {
        return JellyfinShelfData {
            connected: false,
            server_url: base_url,
            resume_items: Vec::new(),
            latest_items: Vec::new(),
            error: Some(
                "Inserisci una API Key Jellyfin nelle Impostazioni per attivare 'Continua a guardare'."
                    .to_string(),
            ),
        };
    }

    // Resolve user ID if not configured
    let user_id = if !configured_user_id.trim().is_empty() {
        configured_user_id.trim().to_string()
    } else {
        match curl_jellyfin_json(&format!("{base_url}/Users"), api_key) {
            Ok(val) => val
                .as_array()
                .and_then(|arr| arr.first())
                .and_then(|u| u.get("Id"))
                .and_then(|id| id.as_str())
                .map(str::to_string)
                .unwrap_or_default(),
            Err(err) => {
                let data = JellyfinShelfData {
                    connected: false,
                    server_url: base_url,
                    resume_items: Vec::new(),
                    latest_items: Vec::new(),
                    error: Some(err),
                };
                cache.store(key, data.clone());
                return data;
            }
        }
    };

    if user_id.is_empty() {
        let data = JellyfinShelfData {
            connected: false,
            server_url: base_url,
            resume_items: Vec::new(),
            latest_items: Vec::new(),
            error: Some("Nessun utente Jellyfin trovato con questa API Key.".to_string()),
        };
        cache.store(key, data.clone());
        return data;
    }

    let resume_url = format!(
        "{base_url}/Users/{user_id}/Items/Resume?Limit=8&Recursive=true&MediaTypes=Video"
    );
    let latest_url = format!("{base_url}/Users/{user_id}/Items/Latest?Limit=8");

    let resume_items = curl_jellyfin_json(&resume_url, api_key)
        .map(|v| parse_jellyfin_items(&v, &base_url, api_key))
        .unwrap_or_default();

    let latest_items = curl_jellyfin_json(&latest_url, api_key)
        .map(|v| parse_jellyfin_items(&v, &base_url, api_key))
        .unwrap_or_default();

    let data = JellyfinShelfData {
        connected: true,
        server_url: base_url,
        resume_items,
        latest_items,
        error: None,
    };
    cache.store(key, data.clone());
    data
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_jellyfin_resume_and_latest_items_computes_progress_and_episode_code() {
        let raw = serde_json::json!({
            "Items": [
                {
                    "Id": "ep-42",
                    "Name": "Ozymandias",
                    "SeriesName": "Breaking Bad",
                    "SeriesId": "series-1",
                    "Type": "Episode",
                    "ParentIndexNumber": 5,
                    "IndexNumber": 14,
                    "RunTimeTicks": 28000000000u64,
                    "UserData": { "PlaybackPositionTicks": 14000000000u64 },
                    "BackdropImageTags": ["abc"]
                },
                {
                    "Id": "mov-7",
                    "Name": "Dune: Part Two",
                    "Type": "Movie",
                    "ProductionYear": 2024,
                    "RunTimeTicks": 1000u64,
                    "UserData": { "PlaybackPositionTicks": 250u64 }
                }
            ]
        });

        let items = parse_jellyfin_items(&raw, "http://127.0.0.1:8096", "secret-key");
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].title, "Breaking Bad");
        assert_eq!(items[0].subtitle, "S05E14 · Ozymandias");
        assert_eq!(items[0].progress_percent, 50);
        assert!(items[0].image_url.contains("/Items/series-1/Images/Backdrop/0"));
        assert!(items[0].play_url.ends_with("#!/details?id=ep-42"));

        assert_eq!(items[1].title, "Dune: Part Two");
        assert_eq!(items[1].subtitle, "2024");
        assert_eq!(items[1].progress_percent, 25);
        assert!(items[1].image_url.contains("/Items/mov-7/Images/Primary"));
    }

    #[test]
    fn normalize_jellyfin_url_rejects_invalid_schemes() {
        assert_eq!(
            normalize_jellyfin_base_url("http://192.168.1.148:8096/"),
            "http://192.168.1.148:8096"
        );
        assert_eq!(
            normalize_jellyfin_base_url("javascript:alert(1)"),
            "http://127.0.0.1:8096"
        );
    }
}
