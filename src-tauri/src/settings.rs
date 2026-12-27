use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

const MAX_CUSTOM_WALLPAPER_LEN: usize = 6 * 1024 * 1024; // 6 MB cap for data URLs

fn default_true() -> bool {
    true
}

fn default_wallpaper_preset() -> String {
    "tokyo".to_string()
}

fn default_wallpaper_dim() -> u8 {
    32
}

fn default_clock_style() -> String {
    "depth".to_string()
}

fn default_glass_quality() -> String {
    "ultra".to_string()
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
    "gemini_tvos".to_string()
}

fn default_casaos_port() -> u16 {
    80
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
        }
    }
}

pub fn resolve_settings_path(apps_path: &Path) -> PathBuf {
    apps_path
        .parent()
        .map(|dir| dir.join("settings.json"))
        .unwrap_or_else(|| PathBuf::from("settings.json"))
}

pub fn sanitize_settings(mut settings: AppSettings) -> Result<AppSettings, String> {
    settings.wallpaper_dim = settings.wallpaper_dim.min(80);

    if settings.casaos_port == 0 {
        settings.casaos_port = 80;
    }

    if !matches!(
        settings.wallpaper_preset.as_str(),
        "tokyo" | "kyoto-neon" | "fuji-aurora" | "midnight-ocean" | "obsidian-prism" | "custom"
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
        assert_eq!(loaded.wallpaper_preset, "tokyo");
        assert!(loaded.startup_animation);
        let _ = fs::remove_file(&path);
    }
}
