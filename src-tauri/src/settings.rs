use crate::apps::{validate_apps_list, AppEntry};
use crate::jellyfin::normalize_jellyfin_base_url;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::net::Ipv6Addr;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_CUSTOM_WALLPAPER_LEN: usize = 6 * 1024 * 1024; // 6 MB cap for data URLs
const MAX_BACKUP_JSON_BYTES: usize = 8 * 1024 * 1024; // 8 MiB cap for settings backup import
const DEFAULT_CASAOS_HOST: &str = "127.0.0.1";

fn default_true() -> bool {
    true
}

fn default_wallpaper_preset() -> String {
    "slate".to_string()
}

fn default_wallpaper_dim() -> u8 {
    32
}

fn default_clock_style() -> String {
    "depth".to_string()
}

fn default_glass_quality() -> String {
    "performance".to_string()
}

fn default_accent_mode() -> String {
    "auto".to_string()
}

fn default_custom_accent() -> String {
    "#38BDF8".to_string()
}

fn default_grid_columns() -> String {
    "auto".to_string()
}

fn default_startup_style() -> String {
    "minimal".to_string()
}

fn default_casaos_port() -> u16 {
    80
}

fn default_screensaver_idle_minutes() -> u16 {
    5
}

fn default_telemetry_interval_secs() -> u16 {
    5
}

fn default_status_poll_interval_secs() -> u16 {
    30
}

fn default_false() -> bool {
    false
}

fn default_empty_string() -> String {
    String::new()
}

fn default_casaos_host() -> String {
    DEFAULT_CASAOS_HOST.to_string()
}

fn default_casaos_refresh_interval_secs() -> u16 {
    30
}

fn default_screensaver_style() -> String {
    "aerial".to_string()
}

fn default_screensaver_date_format() -> String {
    "long".to_string()
}

fn default_animation_intensity() -> String {
    "balanced".to_string()
}

fn default_grid_density() -> String {
    "comfortable".to_string()
}

fn default_empty_vec() -> Vec<String> {
    Vec::new()
}

fn default_jellyfin_url() -> String {
    "http://127.0.0.1:8096".to_string()
}

fn default_remote_port() -> u16 {
    8765
}

fn default_ui_sounds_volume() -> u8 {
    45
}

fn default_ram_watchdog_threshold() -> u8 {
    80
}

fn default_ui_zoom() -> u16 {
    100
}

fn default_transmission_url() -> String {
    "http://127.0.0.1:9091".to_string()
}

fn default_seerr_url() -> String {
    "http://127.0.0.1:5055".to_string()
}

fn default_language() -> String {
    "en".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AppSettings {
    #[serde(default = "default_wallpaper_preset")]
    pub wallpaper_preset: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub custom_wallpaper_url: Option<String>,
    #[serde(default = "default_wallpaper_dim")]
    pub wallpaper_dim: u8,

    #[serde(default = "default_true")]
    pub show_clock: bool,
    #[serde(default = "default_true")]
    pub clock_depth_effect: bool,
    #[serde(default = "default_true")]
    pub clock_24h: bool,
    #[serde(default = "default_clock_style")]
    pub clock_style: String,

    #[serde(default = "default_glass_quality")]
    pub glass_quality: String,
    #[serde(default = "default_accent_mode")]
    pub accent_mode: String,
    #[serde(default = "default_custom_accent")]
    pub custom_accent: String,
    #[serde(default = "default_true")]
    pub show_top_shelf: bool,
    #[serde(default = "default_grid_columns")]
    pub grid_columns: String,
    #[serde(default = "default_true")]
    pub show_card_labels: bool,
    #[serde(default = "default_true")]
    pub show_hints_bar: bool,

    #[serde(default = "default_true")]
    pub startup_animation: bool,
    #[serde(default = "default_startup_style")]
    pub startup_style: String,
    #[serde(default = "default_true")]
    pub start_fullscreen: bool,
    #[serde(default = "default_casaos_port")]
    pub casaos_port: u16,

    #[serde(default = "default_true")]
    pub animations_enabled: bool,
    #[serde(default = "default_false")]
    pub card_parallax_tilt: bool,
    #[serde(default = "default_true")]
    pub launch_transition: bool,
    #[serde(default = "default_true")]
    pub screensaver_enabled: bool,
    #[serde(default = "default_screensaver_idle_minutes")]
    pub screensaver_idle_minutes: u16,
    #[serde(default = "default_true")]
    pub screensaver_show_insights: bool,
    #[serde(default = "default_true")]
    pub screensaver_show_services: bool,
    #[serde(default = "default_telemetry_interval_secs")]
    pub telemetry_interval_secs: u16,
    #[serde(default = "default_status_poll_interval_secs")]
    pub status_poll_interval_secs: u16,

    #[serde(default = "default_casaos_host")]
    pub casaos_host: String,
    #[serde(default = "default_false")]
    pub casaos_use_https: bool,
    #[serde(default = "default_empty_string")]
    pub casaos_username: String,
    #[serde(default = "default_empty_string")]
    pub casaos_password: String,
    #[serde(default = "default_empty_string")]
    pub casaos_token: String,
    #[serde(default = "default_casaos_refresh_interval_secs")]
    pub casaos_refresh_interval_secs: u16,

    #[serde(default = "default_screensaver_style")]
    pub screensaver_style: String,
    #[serde(default = "default_true")]
    pub screensaver_show_clock: bool,
    #[serde(default = "default_screensaver_date_format")]
    pub screensaver_date_format: String,

    #[serde(default = "default_animation_intensity")]
    pub animation_intensity: String,
    #[serde(default = "default_false")]
    pub reduced_effects: bool,
    #[serde(default = "default_grid_density")]
    pub grid_density: String,

    #[serde(default = "default_empty_vec")]
    pub app_order: Vec<String>,
    #[serde(default = "default_empty_vec")]
    pub hidden_app_ids: Vec<String>,
    #[serde(default = "default_true")]
    pub auto_check_updates: bool,

    #[serde(default = "default_true")]
    pub jellyfin_enabled: bool,
    #[serde(default = "default_jellyfin_url")]
    pub jellyfin_url: String,
    #[serde(default = "default_empty_string")]
    pub jellyfin_api_key: String,
    #[serde(default = "default_empty_string")]
    pub jellyfin_user_id: String,

    #[serde(default = "default_false")]
    pub remote_enabled: bool,
    #[serde(default = "default_remote_port")]
    pub remote_port: u16,
    #[serde(default = "default_empty_string")]
    pub remote_pin: String,

    #[serde(default = "default_true")]
    pub ui_sounds_enabled: bool,
    #[serde(default = "default_ui_sounds_volume")]
    pub ui_sounds_volume: u8,
    #[serde(default = "default_true")]
    pub onboarding_completed: bool,

    #[serde(default = "default_true")]
    pub ram_watchdog_enabled: bool,
    #[serde(default = "default_ram_watchdog_threshold")]
    pub ram_watchdog_threshold: u8,

    // v1.1 Living Room OS: UI Zoom, Crash/Alt+F4 Keep-Alive & Global Shortcuts
    #[serde(default = "default_ui_zoom")]
    pub ui_zoom: u16,
    #[serde(default = "default_true")]
    pub keep_alive_on_close: bool,
    #[serde(default = "default_true")]
    pub global_shortcuts_enabled: bool,

    // v1.4 Media Pipeline (Transmission :9091 + Seerr :5055) & Jellyfin TV Mode
    #[serde(default = "default_true")]
    pub transmission_enabled: bool,
    #[serde(default = "default_transmission_url")]
    pub transmission_url: String,
    #[serde(default = "default_empty_string")]
    pub transmission_username: String,
    #[serde(default = "default_empty_string")]
    pub transmission_password: String,

    #[serde(default = "default_true")]
    pub seerr_enabled: bool,
    #[serde(default = "default_seerr_url")]
    pub seerr_url: String,
    #[serde(default = "default_empty_string")]
    pub seerr_api_key: String,

    #[serde(default = "default_true")]
    pub show_media_widget: bool,
    #[serde(default = "default_true")]
    pub screensaver_show_media: bool,
    #[serde(default = "default_true")]
    pub media_notifications_enabled: bool,
    #[serde(default = "default_true")]
    pub jellyfin_tv_mode: bool,
    #[serde(default = "default_language")]
    pub language: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SettingsBackup {
    pub schema_version: u32,
    pub exported_at_ms: u64,
    pub settings: AppSettings,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub apps: Option<Vec<AppEntry>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SettingsBackupImportResult {
    pub settings: AppSettings,
    pub apps: Vec<AppEntry>,
    pub apps_restored: bool,
    pub message: String,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            wallpaper_preset: default_wallpaper_preset(),
            custom_wallpaper_url: None,
            wallpaper_dim: default_wallpaper_dim(),
            show_clock: true,
            clock_depth_effect: true,
            clock_24h: true,
            clock_style: default_clock_style(),
            glass_quality: default_glass_quality(),
            accent_mode: default_accent_mode(),
            custom_accent: default_custom_accent(),
            show_top_shelf: true,
            grid_columns: default_grid_columns(),
            show_card_labels: true,
            show_hints_bar: true,
            startup_animation: true,
            startup_style: default_startup_style(),
            start_fullscreen: true,
            casaos_port: default_casaos_port(),
            animations_enabled: true,
            card_parallax_tilt: true,
            launch_transition: true,
            screensaver_enabled: true,
            screensaver_idle_minutes: default_screensaver_idle_minutes(),
            screensaver_show_insights: true,
            screensaver_show_services: true,
            telemetry_interval_secs: default_telemetry_interval_secs(),
            status_poll_interval_secs: default_status_poll_interval_secs(),
            casaos_host: default_casaos_host(),
            casaos_use_https: false,
            casaos_username: String::new(),
            casaos_password: String::new(),
            casaos_token: String::new(),
            casaos_refresh_interval_secs: default_casaos_refresh_interval_secs(),
            screensaver_style: default_screensaver_style(),
            screensaver_show_clock: true,
            screensaver_date_format: default_screensaver_date_format(),
            animation_intensity: default_animation_intensity(),
            reduced_effects: false,
            grid_density: default_grid_density(),
            app_order: Vec::new(),
            hidden_app_ids: Vec::new(),
            auto_check_updates: true,
            jellyfin_enabled: true,
            jellyfin_url: default_jellyfin_url(),
            jellyfin_api_key: String::new(),
            jellyfin_user_id: String::new(),
            remote_enabled: false,
            remote_port: default_remote_port(),
            remote_pin: String::new(),
            ui_sounds_enabled: true,
            ui_sounds_volume: default_ui_sounds_volume(),
            onboarding_completed: false,
            ram_watchdog_enabled: true,
            ram_watchdog_threshold: default_ram_watchdog_threshold(),
            ui_zoom: default_ui_zoom(),
            keep_alive_on_close: true,
            global_shortcuts_enabled: true,
            transmission_enabled: true,
            transmission_url: default_transmission_url(),
            transmission_username: String::new(),
            transmission_password: String::new(),
            seerr_enabled: true,
            seerr_url: default_seerr_url(),
            seerr_api_key: String::new(),
            show_media_widget: true,
            screensaver_show_media: true,
            media_notifications_enabled: true,
            jellyfin_tv_mode: true,
            language: default_language(),
        }
    }
}

fn is_valid_ipv6_or_zone(candidate: &str) -> bool {
    let ip_part = candidate.split('%').next().unwrap_or("");
    ip_part.parse::<Ipv6Addr>().is_ok()
}

pub fn normalize_casaos_host(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed
            .chars()
            .any(|c| c.is_whitespace() || c.is_control() || c == '"' || c == '\'' || c == '\\')
    {
        return DEFAULT_CASAOS_HOST.to_string();
    }

    let without_scheme = if trimmed.len() >= 7 && trimmed[..7].eq_ignore_ascii_case("http://") {
        &trimmed[7..]
    } else if trimmed.len() >= 8 && trimmed[..8].eq_ignore_ascii_case("https://") {
        &trimmed[8..]
    } else {
        trimmed
    };

    let authority = without_scheme
        .split(['/', '?', '#'])
        .next()
        .unwrap_or("");
    if authority.is_empty() || authority.contains('@') {
        return DEFAULT_CASAOS_HOST.to_string();
    }

    let host_candidate = if let Some(after_open) = authority.strip_prefix('[') {
        let Some((inner, after_close)) = after_open.split_once(']') else {
            return DEFAULT_CASAOS_HOST.to_string();
        };
        if !after_close.is_empty() {
            let Some(port_str) = after_close.strip_prefix(':') else {
                return DEFAULT_CASAOS_HOST.to_string();
            };
            if port_str.is_empty()
                || !port_str.chars().all(|c| c.is_ascii_digit())
                || port_str.parse::<u16>().is_err()
            {
                return DEFAULT_CASAOS_HOST.to_string();
            }
        }
        if inner.is_empty() || !is_valid_ipv6_or_zone(inner) {
            return DEFAULT_CASAOS_HOST.to_string();
        }
        return inner.to_string();
    } else if is_valid_ipv6_or_zone(authority) {
        return authority.to_string();
    } else if let Some((h, p)) = authority.rsplit_once(':') {
        if h.contains(':') || h.is_empty() {
            return DEFAULT_CASAOS_HOST.to_string();
        }
        if !p.is_empty() && (!p.chars().all(|c| c.is_ascii_digit()) || p.parse::<u16>().is_err()) {
            return DEFAULT_CASAOS_HOST.to_string();
        }
        h
    } else {
        authority
    };

    if host_candidate.is_empty()
        || host_candidate.len() > 253
        || host_candidate.contains(['[', ']', ':'])
        || host_candidate.starts_with('.')
        || host_candidate == ".."
    {
        return DEFAULT_CASAOS_HOST.to_string();
    }

    host_candidate.to_string()
}

pub fn format_host_port(host: &str, port: u16) -> String {
    let clean = normalize_casaos_host(host);
    if clean.contains(':') {
        format!("[{clean}]:{port}")
    } else {
        format!("{clean}:{port}")
    }
}

fn dedupe_clean_ids(ids: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::with_capacity(ids.len());
    for raw in ids {
        let id = raw.trim();
        if id.is_empty() || id.len() > 128 || id.chars().any(|c| c.is_whitespace() || c.is_control())
        {
            continue;
        }
        let owned = id.to_string();
        if seen.insert(owned.clone()) {
            out.push(owned);
        }
    }
    out
}

pub fn resolve_settings_path(apps_path: &Path) -> PathBuf {
    apps_path
        .parent()
        .map(|dir| dir.join("settings.json"))
        .unwrap_or_else(|| PathBuf::from("settings.json"))
}

pub fn sanitize_settings(mut settings: AppSettings) -> Result<AppSettings, String> {
    settings.wallpaper_dim = settings.wallpaper_dim.min(80);
    settings.screensaver_idle_minutes = settings.screensaver_idle_minutes.clamp(1, 60);
    settings.telemetry_interval_secs = settings.telemetry_interval_secs.clamp(2, 60);
    settings.status_poll_interval_secs = settings.status_poll_interval_secs.clamp(5, 120);
    settings.casaos_refresh_interval_secs = settings.casaos_refresh_interval_secs.clamp(5, 120);

    if settings.casaos_port == 0 {
        settings.casaos_port = 80;
    }

    settings.casaos_host = normalize_casaos_host(&settings.casaos_host);
    settings.casaos_username = settings.casaos_username.trim().to_string();
    settings.casaos_token = settings.casaos_token.trim().to_string();

    settings.jellyfin_url = normalize_jellyfin_base_url(&settings.jellyfin_url);
    settings.jellyfin_api_key = settings.jellyfin_api_key.trim().to_string();
    settings.jellyfin_user_id = settings.jellyfin_user_id.trim().to_string();

    if settings.remote_port < 1024 {
        settings.remote_port = default_remote_port();
    }
    settings.remote_pin = settings
        .remote_pin
        .chars()
        .filter(|c| c.is_ascii_digit())
        .take(8)
        .collect();

    settings.ui_sounds_volume = settings.ui_sounds_volume.min(100);
    settings.ram_watchdog_threshold = settings.ram_watchdog_threshold.clamp(60, 95);
    settings.ui_zoom = settings.ui_zoom.clamp(75, 150);

    settings.transmission_url = crate::media_pipeline::normalize_service_url(
        &settings.transmission_url,
        "http://127.0.0.1:9091",
    );
    settings.transmission_username = settings.transmission_username.trim().to_string();
    settings.seerr_url = crate::media_pipeline::normalize_service_url(
        &settings.seerr_url,
        "http://127.0.0.1:5055",
    );
    settings.seerr_api_key = settings.seerr_api_key.trim().to_string();

    if !matches!(
        settings.screensaver_style.as_str(),
        "aerial" | "dynamic" | "minimal" | "dashboard"
    ) {
        settings.screensaver_style = default_screensaver_style();
    }

    if !matches!(
        settings.screensaver_date_format.as_str(),
        "long" | "compact" | "numeric"
    ) {
        settings.screensaver_date_format = default_screensaver_date_format();
    }

    if !matches!(
        settings.animation_intensity.as_str(),
        "full" | "balanced" | "minimal"
    ) {
        settings.animation_intensity = default_animation_intensity();
    }

    if !matches!(
        settings.grid_density.as_str(),
        "compact" | "comfortable" | "large"
    ) {
        settings.grid_density = default_grid_density();
    }

    settings.app_order = dedupe_clean_ids(settings.app_order);
    settings.hidden_app_ids = dedupe_clean_ids(settings.hidden_app_ids);

    if !matches!(
        settings.wallpaper_preset.as_str(),
        "slate"
            | "tokyo"
            | "kyoto-neon"
            | "fuji-aurora"
            | "midnight-ocean"
            | "obsidian-prism"
            | "custom"
    ) {
        settings.wallpaper_preset = default_wallpaper_preset();
    }

    if !matches!(settings.clock_style.as_str(), "depth" | "compact") {
        settings.clock_style = default_clock_style();
    }

    if !matches!(
        settings.glass_quality.as_str(),
        "ultra" | "balanced" | "performance"
    ) {
        settings.glass_quality = default_glass_quality();
    }

    if !matches!(settings.accent_mode.as_str(), "auto" | "custom") {
        settings.accent_mode = default_accent_mode();
    }

    if !matches!(settings.grid_columns.as_str(), "auto" | "3" | "4" | "5") {
        settings.grid_columns = default_grid_columns();
    }

    if !matches!(settings.startup_style.as_str(), "gemini_tvos" | "minimal") {
        settings.startup_style = default_startup_style();
    }

    if let Some(raw_url) = settings.custom_wallpaper_url.take() {
        let trimmed = raw_url.trim().to_string();
        if !trimmed.is_empty() {
            if trimmed.len() > MAX_CUSTOM_WALLPAPER_LEN {
                return Err(
                    "Custom wallpaper image is too large (max 6 MB). Try a smaller or compressed image."
                        .to_string(),
                );
            }
            let valid_prefix = trimmed.starts_with("https://")
                || trimmed.starts_with("http://")
                || trimmed.starts_with("data:image/");
            if !valid_prefix {
                return Err(
                    "Custom wallpaper must be an http(s):// URL or an uploaded image file."
                        .to_string(),
                );
            }
            settings.custom_wallpaper_url = Some(trimmed);
        }
    }

    if !matches!(settings.language.as_str(), "en" | "it") {
        settings.language = default_language();
    }

    Ok(settings)
}

pub fn save_settings_to_path(path: &Path, settings: AppSettings) -> Result<AppSettings, String> {
    let clean = sanitize_settings(settings)?;
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create settings directory: {e}"))?;
        }
    }

    let serialized = serde_json::to_string_pretty(&clean)
        .map_err(|e| format!("Failed to serialize settings.json: {e}"))?;

    let tmp_path = path.with_extension("json.tmp");
    fs::write(&tmp_path, &serialized)
        .map_err(|e| format!("Failed to write temporary settings file: {e}"))?;
    fs::rename(&tmp_path, path)
        .map_err(|e| format!("Failed to atomically save settings.json: {e}"))?;

    Ok(clean)
}

pub fn load_or_init_settings(path: &Path) -> AppSettings {
    if !path.exists() {
        let defaults = AppSettings::default();
        let _ = save_settings_to_path(path, defaults.clone());
        return defaults;
    }

    match fs::read_to_string(path) {
        Ok(content) if !content.trim().is_empty() => {
            serde_json::from_str::<AppSettings>(&content)
                .ok()
                .and_then(|s| sanitize_settings(s).ok())
                .unwrap_or_default()
        }
        _ => AppSettings::default(),
    }
}

pub fn build_settings_backup_json(
    settings: &AppSettings,
    apps_opt: Option<&[AppEntry]>,
    include_credentials: bool,
) -> Result<String, String> {
    let mut export_settings = sanitize_settings(settings.clone())?;
    if !include_credentials {
        export_settings.casaos_password.clear();
        export_settings.casaos_token.clear();
        export_settings.jellyfin_api_key.clear();
        export_settings.remote_pin.clear();
        export_settings.transmission_password.clear();
        export_settings.seerr_api_key.clear();
    }

    let exported_at_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;

    let backup = SettingsBackup {
        schema_version: 1,
        exported_at_ms,
        settings: export_settings,
        apps: apps_opt.map(|apps| apps.to_vec()),
    };

    serde_json::to_string_pretty(&backup)
        .map_err(|e| format!("Errore nella serializzazione del backup: {e}"))
}

pub fn parse_settings_backup_json(
    raw_json: &str,
    existing_settings: &AppSettings,
) -> Result<(AppSettings, Option<Vec<AppEntry>>), String> {
    if raw_json.len() > MAX_BACKUP_JSON_BYTES {
        return Err("Il file di backup supera la dimensione massima di 8 MB.".to_string());
    }

    let trimmed = raw_json.trim();
    if trimmed.is_empty() {
        return Err("Il contenuto del backup JSON è vuoto.".to_string());
    }

    let value: serde_json::Value = serde_json::from_str(trimmed)
        .map_err(|e| format!("JSON di backup non valido: {e}"))?;

    let obj = value
        .as_object()
        .ok_or_else(|| "Il backup deve essere un oggetto JSON valido.".to_string())?;

    let (mut imported_settings, imported_apps) = if obj.contains_key("settings") {
        let backup: SettingsBackup = serde_json::from_value(value)
            .map_err(|e| format!("Struttura backup non valida: {e}"))?;
        if backup.schema_version == 0 || backup.schema_version > 1 {
            return Err(format!(
                "Versione backup {} non supportata.",
                backup.schema_version
            ));
        }
        (backup.settings, backup.apps)
    } else if obj.contains_key("schema_version") {
        return Err("Backup non valido: sezione 'settings' mancante.".to_string());
    } else {
        let raw_settings: AppSettings = serde_json::from_value(value)
            .map_err(|e| format!("Impostazioni JSON non valide: {e}"))?;
        (raw_settings, None)
    };

    if imported_settings.casaos_password.is_empty() && !existing_settings.casaos_password.is_empty()
    {
        imported_settings.casaos_password = existing_settings.casaos_password.clone();
    }
    if imported_settings.casaos_token.trim().is_empty() && !existing_settings.casaos_token.is_empty()
    {
        imported_settings.casaos_token = existing_settings.casaos_token.clone();
    }

    let clean_settings = sanitize_settings(imported_settings)?;
    let validated_apps = match imported_apps {
        Some(apps) => Some(validate_apps_list(apps)?),
        None => None,
    };

    Ok((clean_settings, validated_apps))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn unique_temp_path(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!("hometv_settings_test_{name}_{nanos}.json"))
    }

    #[test]
    fn load_or_init_creates_defaults_and_roundtrips() {
        let path = unique_temp_path("roundtrip");
        let loaded = load_or_init_settings(&path);
        assert_eq!(loaded, AppSettings::default());
        assert!(path.exists());

        let mut custom = loaded;
        custom.wallpaper_preset = "custom".to_string();
        custom.custom_wallpaper_url = Some("https://example.com/wall.jpg".to_string());
        custom.wallpaper_dim = 95; // should clamp to 80
        custom.glass_quality = "performance".to_string();
        custom.casaos_port = 81;

        let saved = save_settings_to_path(&path, custom).unwrap();
        assert_eq!(saved.wallpaper_dim, 80);
        assert_eq!(saved.casaos_port, 81);
        assert_eq!(saved.glass_quality, "performance");

        let reloaded = load_or_init_settings(&path);
        assert_eq!(reloaded, saved);

        let _ = fs::remove_file(&path);
    }

    #[test]
    fn sanitize_rejects_unsafe_wallpaper_scheme() {
        let mut s = AppSettings::default();
        s.custom_wallpaper_url = Some("javascript:alert(1)".to_string());
        assert!(sanitize_settings(s).is_err());
    }

    #[test]
    fn partial_json_fills_missing_fields_with_defaults() {
        let path = unique_temp_path("partial");
        fs::write(&path, r#"{"clock_24h": false, "grid_columns": "5"}"#).unwrap();
        let loaded = load_or_init_settings(&path);
        assert!(!loaded.clock_24h);
        assert_eq!(loaded.grid_columns, "5");
        assert_eq!(loaded.wallpaper_preset, "slate");
        assert!(loaded.startup_animation);
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn legacy_settings_json_migrates_with_new_defaults() {
        let legacy_json = r##"{
            "wallpaper_preset": "kyoto-neon",
            "wallpaper_dim": 45,
            "show_clock": true,
            "clock_depth_effect": false,
            "clock_24h": false,
            "clock_style": "compact",
            "glass_quality": "balanced",
            "accent_mode": "custom",
            "custom_accent": "#FF5500",
            "show_top_shelf": false,
            "grid_columns": "4",
            "show_card_labels": false,
            "show_hints_bar": true,
            "startup_animation": false,
            "startup_style": "minimal",
            "start_fullscreen": false,
            "casaos_port": 8088
        }"##;

        let parsed: AppSettings = serde_json::from_str(legacy_json).expect("legacy JSON parses");
        let sanitized = sanitize_settings(parsed).expect("sanitizes");
        assert_eq!(sanitized.wallpaper_preset, "kyoto-neon");
        assert_eq!(sanitized.casaos_port, 8088);
        assert!(sanitized.animations_enabled);
        assert!(!sanitized.card_parallax_tilt);
        assert!(sanitized.launch_transition);
        assert!(sanitized.screensaver_enabled);
        assert_eq!(sanitized.screensaver_idle_minutes, 5);
        assert!(sanitized.screensaver_show_insights);
        assert!(sanitized.screensaver_show_services);
        assert_eq!(sanitized.telemetry_interval_secs, 5);
        assert_eq!(sanitized.status_poll_interval_secs, 30);
    }

    #[test]
    fn sanitize_clamps_screensaver_and_polling_intervals() {
        let mut low = AppSettings::default();
        low.screensaver_idle_minutes = 0;
        low.telemetry_interval_secs = 1;
        low.status_poll_interval_secs = 2;
        low.casaos_port = 0;
        let low_clean = sanitize_settings(low).unwrap();
        assert_eq!(low_clean.screensaver_idle_minutes, 1);
        assert_eq!(low_clean.telemetry_interval_secs, 2);
        assert_eq!(low_clean.status_poll_interval_secs, 5);
        assert_eq!(low_clean.casaos_port, 80);

        let mut high = AppSettings::default();
        high.screensaver_idle_minutes = 200;
        high.telemetry_interval_secs = 500;
        high.status_poll_interval_secs = 999;
        let high_clean = sanitize_settings(high).unwrap();
        assert_eq!(high_clean.screensaver_idle_minutes, 60);
        assert_eq!(high_clean.telemetry_interval_secs, 60);
        assert_eq!(high_clean.status_poll_interval_secs, 120);
    }

    #[test]
    fn legacy_settings_json_defaults_new_r1_r2_r3_fields() {
        let legacy_json = r##"{"wallpaper_preset": "fuji-aurora", "casaos_port": 8080}"##;
        let parsed: AppSettings = serde_json::from_str(legacy_json).expect("parses legacy");
        let clean = sanitize_settings(parsed).expect("sanitizes");
        assert_eq!(clean.casaos_host, "127.0.0.1");
        assert!(!clean.casaos_use_https);
        assert_eq!(clean.casaos_username, "");
        assert_eq!(clean.casaos_password, "");
        assert_eq!(clean.casaos_token, "");
        assert_eq!(clean.casaos_refresh_interval_secs, 30);
        assert_eq!(clean.screensaver_style, "aerial");
        assert!(clean.screensaver_show_clock);
        assert_eq!(clean.screensaver_date_format, "long");
        assert_eq!(clean.animation_intensity, "balanced");
        assert!(!clean.reduced_effects);
        assert_eq!(clean.grid_density, "comfortable");
        assert!(clean.app_order.is_empty());
        assert!(clean.hidden_app_ids.is_empty());
    }

    #[test]
    fn normalize_casaos_host_and_format_host_port_handle_ipv4_hostname_and_ipv6() {
        assert_eq!(normalize_casaos_host("  192.168.1.50:8080  "), "192.168.1.50");
        assert_eq!(
            normalize_casaos_host("https://casaos.local:8443/v1/apps"),
            "casaos.local"
        );
        assert_eq!(normalize_casaos_host("::1"), "::1");
        assert_eq!(normalize_casaos_host("[::1]"), "::1");
        assert_eq!(normalize_casaos_host("[::1]:8080"), "::1");
        assert_eq!(normalize_casaos_host("http://[::1]:8080/ui"), "::1");
        assert_eq!(normalize_casaos_host("2001:db8::1"), "2001:db8::1");
        assert_eq!(normalize_casaos_host(""), "127.0.0.1");
        assert_eq!(normalize_casaos_host("bad host\n"), "127.0.0.1");
        assert_eq!(normalize_casaos_host("http://\"evil\""), "127.0.0.1");

        assert_eq!(format_host_port("::1", 80), "[::1]:80");
        assert_eq!(format_host_port("[::1]", 8080), "[::1]:8080");
        assert_eq!(format_host_port("192.168.1.10", 80), "192.168.1.10:80");

        // Corrupt host in sanitize_settings falls back non-destructively without Err
        let mut s = AppSettings::default();
        s.casaos_host = "bad host with spaces".to_string();
        s.grid_columns = "5".to_string();
        let clean = sanitize_settings(s).expect("non-destructive fallback");
        assert_eq!(clean.casaos_host, "127.0.0.1");
        assert_eq!(clean.grid_columns, "5");
    }

    #[test]
    fn sanitize_settings_dedupes_app_ids_and_clamps_new_enums() {
        let mut dynamic_ok = AppSettings::default();
        dynamic_ok.screensaver_style = "dynamic".to_string();
        assert_eq!(
            sanitize_settings(dynamic_ok).unwrap().screensaver_style,
            "dynamic"
        );

        let mut s = AppSettings::default();
        s.casaos_refresh_interval_secs = 2;
        s.screensaver_style = "invalid".to_string();
        s.screensaver_date_format = "invalid".to_string();
        s.animation_intensity = "invalid".to_string();
        s.grid_density = "invalid".to_string();
        s.app_order = vec![
            " casaos ".to_string(),
            "".to_string(),
            "casaos".to_string(),
            "bad\nid".to_string(),
            "jellyfin".to_string(),
        ];
        s.hidden_app_ids = vec!["youtube-tv".to_string(), "youtube-tv".to_string()];

        let clean = sanitize_settings(s).unwrap();
        assert_eq!(clean.casaos_refresh_interval_secs, 5);
        assert_eq!(clean.screensaver_style, "aerial");
        assert_eq!(clean.screensaver_date_format, "long");
        assert_eq!(clean.animation_intensity, "balanced");
        assert_eq!(clean.grid_density, "comfortable");
        assert_eq!(clean.app_order, vec!["casaos", "jellyfin"]);
        assert_eq!(clean.hidden_app_ids, vec!["youtube-tv"]);
    }

    #[test]
    fn settings_backup_export_import_roundtrips_and_protects_credentials() {
        use crate::apps::default_presets;

        let mut s = AppSettings::default();
        s.casaos_host = "192.168.1.99".to_string();
        s.casaos_username = "admin".to_string();
        s.casaos_password = "super-secret-password".to_string();
        s.casaos_token = "tok-123".to_string();
        s.screensaver_style = "dashboard".to_string();
        s.reduced_effects = true;
        s.app_order = vec!["casaos".to_string(), "jellyfin".to_string()];

        let presets = default_presets();

        // Redacted export scrubs password and token
        let redacted_json =
            build_settings_backup_json(&s, Some(&presets), false).expect("export redacted");
        assert!(!redacted_json.contains("super-secret-password"));
        assert!(!redacted_json.contains("tok-123"));

        // Importing redacted backup preserves existing credentials
        let (restored_settings, restored_apps) =
            parse_settings_backup_json(&redacted_json, &s).expect("import redacted");
        assert_eq!(restored_settings.casaos_password, "super-secret-password");
        assert_eq!(restored_settings.casaos_token, "tok-123");
        assert_eq!(restored_settings.screensaver_style, "dashboard");
        assert!(restored_settings.reduced_effects);
        assert_eq!(restored_apps.expect("apps restored").len(), 3);

        // Unredacted export retains password and token
        let full_json = build_settings_backup_json(&s, None, true).expect("export full");
        assert!(full_json.contains("super-secret-password"));
        assert!(full_json.contains("tok-123"));
        let (restored_full, no_apps) =
            parse_settings_backup_json(&full_json, &AppSettings::default()).expect("import full");
        assert_eq!(restored_full.casaos_password, "super-secret-password");
        assert_eq!(restored_full.casaos_token, "tok-123");
        assert!(no_apps.is_none());

        // Raw AppSettings JSON object also imports cleanly
        let raw_settings_json = r#"{"casaos_host": "[::1]:8080", "grid_density": "compact"}"#;
        let (raw_imported, raw_apps) =
            parse_settings_backup_json(raw_settings_json, &s).expect("import raw settings");
        assert_eq!(raw_imported.casaos_host, "::1");
        assert_eq!(raw_imported.grid_density, "compact");
        assert_eq!(raw_imported.casaos_password, "super-secret-password");
        assert!(raw_apps.is_none());
    }

    #[test]
    fn settings_backup_import_rejects_oversize_invalid_json_and_unsafe_apps() {
        let existing = AppSettings::default();

        // Oversize > 8 MiB
        let huge = " ".repeat(8 * 1024 * 1024 + 10);
        assert!(parse_settings_backup_json(&huge, &existing).is_err());

        // Empty / invalid JSON / non-object
        assert!(parse_settings_backup_json("   ", &existing).is_err());
        assert!(parse_settings_backup_json("{not valid json", &existing).is_err());
        assert!(parse_settings_backup_json("[1, 2, 3]", &existing).is_err());

        // Unsupported schema version
        let bad_ver = r#"{"schema_version": 99, "exported_at_ms": 1, "settings": {}}"#;
        assert!(parse_settings_backup_json(bad_ver, &existing).is_err());

        // Unsafe javascript: app URL inside backup
        let unsafe_app_backup = serde_json::json!({
            "schema_version": 1,
            "exported_at_ms": 1,
            "settings": {},
            "apps": [{
                "id": "xss",
                "name": "Bad",
                "icon": "globe",
                "type": "kiosk_url",
                "target": "javascript:alert(1)"
            }]
        })
        .to_string();
        assert!(parse_settings_backup_json(&unsafe_app_backup, &existing).is_err());
    }

    #[test]
    fn v1_settings_migration_clamping_and_credential_scrubbing() {
        // Legacy JSON without v1.0 fields migrates with onboarding_completed = true
        let legacy: AppSettings = serde_json::from_str(r#"{"casaos_port": 80}"#).unwrap();
        let clean_legacy = sanitize_settings(legacy).unwrap();
        assert!(clean_legacy.onboarding_completed);
        assert!(clean_legacy.jellyfin_enabled);
        assert_eq!(clean_legacy.jellyfin_url, "http://127.0.0.1:8096");
        assert!(!clean_legacy.remote_enabled);
        assert_eq!(clean_legacy.remote_port, 8765);
        assert!(clean_legacy.ui_sounds_enabled);
        assert_eq!(clean_legacy.ui_sounds_volume, 45);
        assert!(clean_legacy.ram_watchdog_enabled);
        assert_eq!(clean_legacy.ram_watchdog_threshold, 80);

        // Fresh default has onboarding_completed = false
        assert!(!AppSettings::default().onboarding_completed);

        // Sanitization clamps ports, volume, threshold, and strips non-digits from PIN
        let mut s = AppSettings::default();
        s.remote_port = 80; // privileged port -> falls back to 8765
        s.remote_pin = "12ab34!56789".to_string(); // digits only, max 8
        s.ui_sounds_volume = 250; // clamps to 100
        s.ram_watchdog_threshold = 40; // clamps to 60
        s.jellyfin_api_key = "  jf-secret-key  ".to_string();
        let clean = sanitize_settings(s).unwrap();
        assert_eq!(clean.remote_port, 8765);
        assert_eq!(clean.remote_pin, "12345678");
        assert_eq!(clean.ui_sounds_volume, 100);
        assert_eq!(clean.ram_watchdog_threshold, 60);
        assert_eq!(clean.jellyfin_api_key, "jf-secret-key");

        // Redacted backup scrubs jellyfin_api_key and remote_pin
        let redacted = build_settings_backup_json(&clean, None, false).unwrap();
        assert!(!redacted.contains("jf-secret-key"));
        assert!(!redacted.contains("12345678"));

        // v1.1 fields: ui_zoom clamped 75..=150, keep_alive_on_close & global_shortcuts_enabled default true
        assert_eq!(clean_legacy.ui_zoom, 100);
        assert!(clean_legacy.keep_alive_on_close);
        assert!(clean_legacy.global_shortcuts_enabled);

        let mut z = AppSettings::default();
        z.ui_zoom = 250;
        assert_eq!(sanitize_settings(z).unwrap().ui_zoom, 150);
        let mut z_low = AppSettings::default();
        z_low.ui_zoom = 20;
        assert_eq!(sanitize_settings(z_low).unwrap().ui_zoom, 75);
    }
}
