use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{AppHandle, Manager};

static TMP_FILE_COUNTER: AtomicU64 = AtomicU64::new(0);

pub const SMART_TV_USER_AGENT: &str =
    "Mozilla/5.0 (SMART-TV; LINUX; Tizen 7.0) AppleWebKit/537.36 (KHTML, like Gecko) 94.0.4606.31/7.0 TV Safari/537.36";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AppType {
    KioskUrl,
    Command,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AppEntry {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub icon: String,
    #[serde(rename = "type")]
    pub app_type: AppType,
    pub target: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub user_agent: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub accent: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub category: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct NewAppInput {
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    pub icon: String,
    #[serde(rename = "type")]
    pub app_type: AppType,
    pub target: String,
    #[serde(default)]
    pub user_agent: Option<String>,
    #[serde(default)]
    pub accent: Option<String>,
    #[serde(default)]
    pub category: Option<String>,
    #[serde(default)]
    pub source: Option<String>,
}

pub fn default_presets() -> Vec<AppEntry> {
    vec![
        AppEntry {
            id: "jellyfin".to_string(),
            name: "Jellyfin".to_string(),
            description: Some(
                "La tua libreria locale di film, serie TV e musica in modalità TV 10-foot."
                    .to_string(),
            ),
            icon: "jellyfin".to_string(),
            app_type: AppType::KioskUrl,
            target: "http://localhost:8096".to_string(),
            user_agent: Some(SMART_TV_USER_AGENT.to_string()),
            accent: Some("#00A4DC".to_string()),
            category: Some("Media".to_string()),
            source: Some("preset".to_string()),
        },
        AppEntry {
            id: "youtube-tv".to_string(),
            name: "YouTube TV".to_string(),
            description: Some(
                "Interfaccia Smart TV ottimizzata per telecomando e controller.".to_string(),
            ),
            icon: "youtube".to_string(),
            app_type: AppType::KioskUrl,
            target: "https://www.youtube.com/tv".to_string(),
            user_agent: Some(SMART_TV_USER_AGENT.to_string()),
            accent: Some("#FF2438".to_string()),
            category: Some("TV & Streaming".to_string()),
            source: Some("preset".to_string()),
        },
        AppEntry {
            id: "casaos".to_string(),
            name: "CasaOS".to_string(),
            description: Some(
                "Pannello di controllo del server domestico, Docker e archiviazione.".to_string(),
            ),
            icon: "casaos".to_string(),
            app_type: AppType::KioskUrl,
            target: "http://localhost".to_string(),
            user_agent: None,
            accent: Some("#2496ED".to_string()),
            category: Some("Home Server".to_string()),
            source: Some("preset".to_string()),
        },
    ]
}

pub fn resolve_apps_path(app: &AppHandle) -> Result<PathBuf, String> {
    if let Ok(custom) = env::var("HOMETV_APPS_FILE") {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            let path = PathBuf::from(trimmed);
            if let Some(parent) = path.parent() {
                if !parent.as_os_str().is_empty() {
                    fs::create_dir_all(parent)
                        .map_err(|e| format!("Impossibile creare la cartella config: {e}"))?;
                }
            }
            return Ok(path);
        }
    }

    let config_dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Impossibile determinare la cartella di configurazione: {e}"))?;

    fs::create_dir_all(&config_dir)
        .map_err(|e| format!("Impossibile creare la cartella config: {e}"))?;

    Ok(config_dir.join("apps.json"))
}

pub fn save_apps_to_disk(path: &Path, apps: &[AppEntry]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Impossibile creare la cartella config: {e}"))?;
        }
    }

    let serialized = serde_json::to_string_pretty(apps)
        .map_err(|e| format!("Errore nella serializzazione di apps.json: {e}"))?;

    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("apps.json");
    let seq = TMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed);
    let tmp_path = path.with_file_name(format!("{file_name}.{}.{}.tmp", std::process::id(), seq));

    if let Err(e) = fs::write(&tmp_path, serialized) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("Errore nella scrittura temporanea di apps.json: {e}"));
    }

    if let Err(e) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("Errore nel salvataggio atomico di apps.json: {e}"));
    }

    Ok(())
}

pub fn load_or_init_apps(path: &Path) -> Result<Vec<AppEntry>, String> {
    if !path.exists() {
        let presets = default_presets();
        save_apps_to_disk(path, &presets)?;
        return Ok(presets);
    }

    let content =
        fs::read_to_string(path).map_err(|e| format!("Errore nella lettura di apps.json: {e}"))?;

    if content.trim().is_empty() {
        let presets = default_presets();
        save_apps_to_disk(path, &presets)?;
        return Ok(presets);
    }

    serde_json::from_str::<Vec<AppEntry>>(&content)
        .map_err(|e| format!("Formato JSON non valido in apps.json: {e}"))
}

pub fn slugify_id(name: &str, existing: &[AppEntry]) -> String {
    let base: String = name
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect::<String>()
        .split('-')
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("-");

    let base = if base.is_empty() {
        "app".to_string()
    } else {
        base
    };

    if !existing.iter().any(|a| a.id == base) {
        return base;
    }

    let mut idx = 2;
    loop {
        let candidate = format!("{base}-{idx}");
        if !existing.iter().any(|a| a.id == candidate) {
            return candidate;
        }
        idx += 1;
    }
}

pub fn validate_app_url(url: &str) -> Result<String, String> {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return Err("L'URL non può essere vuoto.".to_string());
    }
    if trimmed.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("L'URL non può contenere spazi o caratteri di controllo.".to_string());
    }

    let rest = if let Some(r) = trimmed.strip_prefix("http://") {
        r
    } else if let Some(r) = trimmed.strip_prefix("https://") {
        r
    } else {
        return Err("L'URL deve iniziare con http:// o https://.".to_string());
    };

    let host_part = rest.split(['/', '?', '#']).next().unwrap_or("");
    if host_part.is_empty() {
        return Err("L'URL deve includere un host valido.".to_string());
    }

    Ok(trimmed.to_string())
}

pub fn add_app_to_path(path: &Path, new_app: NewAppInput) -> Result<(Vec<AppEntry>, AppEntry), String> {
    let name = new_app.name.trim().to_string();
    let raw_target = new_app.target.trim().to_string();

    if name.is_empty() {
        return Err("Il nome dell'app non può essere vuoto.".to_string());
    }
    if raw_target.is_empty() {
        return Err("Il target (URL o comando) non può essere vuoto.".to_string());
    }

    let target = match new_app.app_type {
        AppType::KioskUrl => validate_app_url(&raw_target)?,
        AppType::Command => {
            if raw_target.chars().any(|c| c.is_control()) {
                return Err("Il comando contiene caratteri di controllo non validi.".to_string());
            }
            raw_target
        }
    };

    let mut apps = load_or_init_apps(path)?;
    let id = slugify_id(&name, &apps);

    let description = new_app
        .description
        .map(|d| d.trim().to_string())
        .filter(|d| !d.is_empty());

    let user_agent = new_app
        .user_agent
        .map(|ua| ua.trim().to_string())
        .filter(|ua| !ua.is_empty());

    let accent = new_app
        .accent
        .map(|a| a.trim().to_string())
        .filter(|a| !a.is_empty());

    let category = new_app
        .category
        .map(|c| c.trim().to_string())
        .filter(|c| !c.is_empty());

    let source = new_app
        .source
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| Some("manual".to_string()));

    let icon = if new_app.icon.trim().is_empty() {
        match new_app.app_type {
            AppType::KioskUrl => "globe".to_string(),
            AppType::Command => "terminal".to_string(),
        }
    } else {
        new_app.icon.trim().to_string()
    };

    let added = AppEntry {
        id,
        name,
        description,
        icon,
        app_type: new_app.app_type,
        target,
        user_agent,
        accent,
        category,
        source,
    };

    apps.push(added.clone());
    save_apps_to_disk(path, &apps)?;
    Ok((apps, added))
}

pub fn delete_app_from_path(path: &Path, id: &str) -> Result<Vec<AppEntry>, String> {
    let mut apps = load_or_init_apps(path)?;
    let original_len = apps.len();
    apps.retain(|a| a.id != id);

    if apps.len() == original_len {
        return Err(format!("App '{id}' non trovata."));
    }

    save_apps_to_disk(path, &apps)?;
    Ok(apps)
}

pub fn apply_app_order_and_visibility(
    apps: &[AppEntry],
    app_order: &[String],
    hidden_app_ids: &[String],
) -> Vec<AppEntry> {
    let hidden: HashSet<&str> = hidden_app_ids
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect();

    let mut added: HashSet<String> = HashSet::with_capacity(apps.len());
    let mut ordered: Vec<AppEntry> = Vec::with_capacity(apps.len());

    for raw_id in app_order {
        let id = raw_id.trim();
        if id.is_empty() || hidden.contains(id) || added.contains(id) {
            continue;
        }
        if let Some(app) = apps.iter().find(|a| a.id == id) {
            added.insert(app.id.clone());
            ordered.push(app.clone());
        }
    }

    for app in apps {
        if hidden.contains(app.id.as_str()) || added.contains(&app.id) {
            continue;
        }
        added.insert(app.id.clone());
        ordered.push(app.clone());
    }

    ordered
}

#[allow(dead_code)]
pub fn prune_stale_app_ids(ids: &[String], apps: &[AppEntry]) -> Vec<String> {
    let valid_ids: HashSet<&str> = apps.iter().map(|a| a.id.as_str()).collect();
    let mut seen: HashSet<String> = HashSet::new();
    let mut pruned = Vec::new();

    for raw_id in ids {
        let id = raw_id.trim();
        if id.is_empty() || !valid_ids.contains(id) {
            continue;
        }
        let owned = id.to_string();
        if seen.insert(owned.clone()) {
            pruned.push(owned);
        }
    }

    pruned
}

pub fn validate_apps_list(apps: Vec<AppEntry>) -> Result<Vec<AppEntry>, String> {
    if apps.is_empty() {
        return Err("La lista delle app nel backup non può essere vuota.".to_string());
    }

    let mut seen_ids = HashSet::new();
    let mut validated = Vec::with_capacity(apps.len());

    for entry in apps {
        let id = entry.id.trim().to_string();
        if id.is_empty()
            || id.len() > 128
            || id.chars().any(|c| c.is_whitespace() || c.is_control())
        {
            return Err("ID app non valido nel backup.".to_string());
        }

        let name = entry.name.trim().to_string();
        if name.is_empty() || name.chars().any(|c| c.is_control()) {
            return Err(format!("Nome non valido per l'app '{id}'."));
        }

        let raw_target = entry.target.trim().to_string();
        if raw_target.is_empty() {
            return Err(format!("Target vuoto per l'app '{id}'."));
        }

        let target = match entry.app_type {
            AppType::KioskUrl => validate_app_url(&raw_target)
                .map_err(|e| format!("URL non valido per l'app '{id}': {e}"))?,
            AppType::Command => {
                if raw_target.chars().any(|c| c.is_control()) {
                    return Err(format!(
                        "Il comando per l'app '{id}' contiene caratteri di controllo non validi."
                    ));
                }
                raw_target
            }
        };

        let icon = {
            let trimmed = entry.icon.trim();
            if trimmed.is_empty() {
                match entry.app_type {
                    AppType::KioskUrl => "globe".to_string(),
                    AppType::Command => "terminal".to_string(),
                }
            } else {
                trimmed.to_string()
            }
        };

        if !seen_ids.insert(id.clone()) {
            continue;
        }

        let clean_opt = |opt: Option<String>| {
            opt.map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        };

        validated.push(AppEntry {
            id,
            name,
            description: clean_opt(entry.description),
            icon,
            app_type: entry.app_type,
            target,
            user_agent: clean_opt(entry.user_agent),
            accent: clean_opt(entry.accent),
            category: clean_opt(entry.category),
            source: clean_opt(entry.source),
        });
    }

    if validated.is_empty() {
        return Err("La lista delle app nel backup non può essere vuota.".to_string());
    }

    Ok(validated)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = env::temp_dir().join(format!(
            "hometv_apps_test_{label}_{}_{}",
            std::process::id(),
            nanos
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn load_or_init_apps_seeds_missing_and_empty_files_and_roundtrips() {
        let dir = make_temp_dir("seed");
        let file_path = dir.join("apps.json");

        // Missing file -> seeds default presets
        let seeded = load_or_init_apps(&file_path).expect("should seed missing file");
        assert_eq!(seeded.len(), 3);
        assert_eq!(seeded[0].id, "jellyfin");
        assert!(file_path.exists());
        assert!(!dir.join("apps.json.tmp").exists());

        // Empty file -> re-seeds defaults
        fs::write(&file_path, "   \n ").unwrap();
        let reseeded = load_or_init_apps(&file_path).expect("should seed empty file");
        assert_eq!(reseeded.len(), 3);

        // Round-trip via add and delete
        let (after_add, added) = add_app_to_path(
            &file_path,
            NewAppInput {
                name: "Plex Media".to_string(),
                description: Some("Media server".to_string()),
                icon: "tv".to_string(),
                app_type: AppType::KioskUrl,
                target: "http://192.168.1.50:32400".to_string(),
                user_agent: None,
                accent: Some("#E5A00D".to_string()),
                category: Some("Media".to_string()),
                source: Some("store".to_string()),
            },
        )
        .expect("should add app");
        assert_eq!(after_add.len(), 4);
        assert_eq!(added.id, "plex-media");

        let reloaded = load_or_init_apps(&file_path).expect("should reload JSON");
        assert_eq!(reloaded, after_add);

        let after_del = delete_app_from_path(&file_path, "plex-media").expect("should delete app");
        assert_eq!(after_del.len(), 3);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn deserializes_legacy_apps_json_without_category_or_source() {
        let legacy_json = r##"[
          {
            "id": "jellyfin",
            "name": "Jellyfin",
            "description": "Legacy entry",
            "icon": "jellyfin",
            "type": "kiosk_url",
            "target": "http://localhost:8096",
            "accent": "#00A4DC"
          }
        ]"##;

        let parsed: Vec<AppEntry> = serde_json::from_str(legacy_json).expect("legacy JSON parses");
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].category, None);
        assert_eq!(parsed[0].source, None);
    }

    #[test]
    fn slugify_id_deduplicates_collisions() {
        let existing = default_presets();
        assert_eq!(slugify_id("Jellyfin", &existing), "jellyfin-2");

        let mut with_second = existing.clone();
        with_second.push(AppEntry {
            id: "jellyfin-2".to_string(),
            name: "Jellyfin 2".to_string(),
            description: None,
            icon: "jellyfin".to_string(),
            app_type: AppType::KioskUrl,
            target: "http://localhost:8097".to_string(),
            user_agent: None,
            accent: None,
            category: None,
            source: None,
        });
        assert_eq!(slugify_id("Jellyfin!", &with_second), "jellyfin-3");
        assert_eq!(slugify_id("   ", &with_second), "app");
    }

    #[test]
    fn validate_app_url_accepts_http_https_and_rejects_unsafe_inputs() {
        assert_eq!(
            validate_app_url("  https://www.youtube.com/tv  ").unwrap(),
            "https://www.youtube.com/tv"
        );
        assert_eq!(
            validate_app_url("http://192.168.1.20:8096").unwrap(),
            "http://192.168.1.20:8096"
        );

        assert!(validate_app_url("").is_err());
        assert!(validate_app_url("   ").is_err());
        assert!(validate_app_url("file:///etc/passwd").is_err());
        assert!(validate_app_url("javascript:alert(1)").is_err());
        assert!(validate_app_url("http://localhost:8096/bad url").is_err());
        assert!(validate_app_url("https://example.com/\nfoo").is_err());
        assert!(validate_app_url("https://").is_err());
    }

    #[test]
    fn concurrent_load_or_init_apps_on_missing_path_does_not_race() {
        let dir = make_temp_dir("concurrent_seed");
        let file_path = dir.join("apps.json");

        std::thread::scope(|s| {
            let mut handles = Vec::new();
            for _ in 0..8 {
                let p = file_path.clone();
                handles.push(s.spawn(move || load_or_init_apps(&p)));
            }
            for h in handles {
                let apps = h.join().expect("thread joined").expect("seed succeeded");
                assert_eq!(apps.len(), 3);
                assert_eq!(apps[0].id, "jellyfin");
            }
        });

        let reloaded = load_or_init_apps(&file_path).expect("final file valid JSON");
        assert_eq!(reloaded.len(), 3);

        // No leftover .tmp files
        let leftover_tmp = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .any(|e| e.file_name().to_string_lossy().ends_with(".tmp"));
        assert!(!leftover_tmp);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn apply_app_order_and_visibility_orders_hides_and_appends_remaining() {
        let presets = default_presets(); // jellyfin, youtube-tv, casaos
        let order = vec![
            "unknown-id".to_string(),
            "casaos".to_string(),
            "casaos".to_string(),
            "jellyfin".to_string(),
        ];
        let hidden = vec!["youtube-tv".to_string()];

        let result = apply_app_order_and_visibility(&presets, &order, &hidden);
        let ids: Vec<&str> = result.iter().map(|a| a.id.as_str()).collect();
        assert_eq!(ids, vec!["casaos", "jellyfin"]);

        // App not listed in order still appends in original apps.json order
        let result_all_visible = apply_app_order_and_visibility(&presets, &["casaos".to_string()], &[]);
        let ids_all: Vec<&str> = result_all_visible.iter().map(|a| a.id.as_str()).collect();
        assert_eq!(ids_all, vec!["casaos", "jellyfin", "youtube-tv"]);
    }

    #[test]
    fn prune_stale_app_ids_removes_unknown_and_duplicates() {
        let presets = default_presets();
        let ids = vec![
            "ghost".to_string(),
            "casaos".to_string(),
            "casaos".to_string(),
            "jellyfin".to_string(),
            "".to_string(),
        ];
        assert_eq!(prune_stale_app_ids(&ids, &presets), vec!["casaos", "jellyfin"]);
    }

    #[test]
    fn validate_apps_list_rejects_empty_invalid_schemes_and_deduplicates() {
        assert!(validate_apps_list(vec![]).is_err());

        let mut bad_url = default_presets();
        bad_url[0].target = "javascript:alert(1)".to_string();
        assert!(validate_apps_list(bad_url).is_err());

        let mut bad_cmd = default_presets();
        bad_cmd[0].app_type = AppType::Command;
        bad_cmd[0].target = "echo\nhi".to_string();
        assert!(validate_apps_list(bad_cmd).is_err());

        let mut dup = default_presets();
        let mut clone = dup[0].clone();
        clone.name = "Jellyfin Duplicate".to_string();
        dup.push(clone);
        let cleaned = validate_apps_list(dup).expect("validates and deduplicates");
        assert_eq!(cleaned.len(), 3);
        assert_eq!(cleaned[0].name, "Jellyfin");
    }
}
