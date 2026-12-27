use crate::apps::{add_app_to_path, AppEntry, AppType, NewAppInput};
use crate::launcher::{find_terminal_emulator, quote_command_parts, split_command_line, wrap_terminal_command};
use crate::system::find_in_path;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct DesktopAppEntry {
    pub desktop_id: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub exec_cmd: String,
    pub icon: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub raw_icon: Option<String>,
    pub categories: Vec<String>,
    pub terminal: bool,
    pub already_added: bool,
    pub desktop_path: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct DesktopImportInput {
    pub desktop_id: String,
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    pub exec_cmd: String,
    pub icon: String,
    #[serde(default)]
    pub terminal: Option<bool>,
    #[serde(default)]
    pub accent: Option<String>,
}

pub fn xdg_desktop_dirs() -> Vec<PathBuf> {
    if let Ok(custom) = env::var("HOMETV_DESKTOP_DIRS") {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            return env::split_paths(trimmed)
                .filter(|p| !p.as_os_str().is_empty())
                .collect();
        }
    }

    let mut dirs = Vec::new();
    let home = env::var_os("HOME").map(PathBuf::from);

    if let Some(xdg_data_home) = env::var_os("XDG_DATA_HOME").filter(|v| !v.is_empty()) {
        dirs.push(PathBuf::from(xdg_data_home).join("applications"));
    } else if let Some(ref h) = home {
        dirs.push(h.join(".local/share/applications"));
    }

    if let Some(ref h) = home {
        dirs.push(h.join(".local/share/flatpak/exports/share/applications"));
    }

    if let Some(xdg_data_dirs) = env::var_os("XDG_DATA_DIRS").filter(|v| !v.is_empty()) {
        for base in env::split_paths(&xdg_data_dirs) {
            if !base.as_os_str().is_empty() {
                dirs.push(base.join("applications"));
            }
        }
    } else {
        dirs.push(PathBuf::from("/usr/local/share/applications"));
        dirs.push(PathBuf::from("/usr/share/applications"));
    }

    dirs.push(PathBuf::from("/var/lib/flatpak/exports/share/applications"));

    // Deduplicate while preserving XDG priority order
    let mut seen = HashSet::new();
    dirs.into_iter()
        .filter(|d| seen.insert(d.clone()))
        .collect()
}

pub fn sanitize_desktop_exec(raw_exec: &str) -> String {
    let mut unescaped = String::with_capacity(raw_exec.len());
    let mut chars = raw_exec.chars().peekable();

    while let Some(ch) = chars.next() {
        if ch == '%' {
            match chars.peek().copied() {
                Some('%') => {
                    chars.next();
                    unescaped.push('%');
                }
                Some(code)
                    if matches!(
                        code,
                        'f' | 'F' | 'u' | 'U' | 'd' | 'D' | 'n' | 'N' | 'i' | 'c' | 'k' | 'v' | 'm'
                    ) =>
                {
                    chars.next();
                }
                _ => unescaped.push('%'),
            }
        } else {
            unescaped.push(ch);
        }
    }

    let tokens: Vec<String> = split_command_line(&unescaped)
        .into_iter()
        .filter(|t| t != "@@u" && t != "@@")
        .collect();

    quote_command_parts(&tokens)
}

pub fn map_desktop_icon(raw_icon: Option<&str>, categories: &[String], terminal: bool) -> String {
    let icon_lc = raw_icon.unwrap_or("").trim().to_ascii_lowercase();

    if icon_lc.contains("jellyfin") {
        return "jellyfin".to_string();
    }
    if icon_lc.contains("youtube") {
        return "youtube".to_string();
    }
    if icon_lc.contains("casaos") {
        return "casaos".to_string();
    }
    if icon_lc.contains("kodi") || icon_lc.contains("plex") || icon_lc.contains("tv") {
        return "tv".to_string();
    }
    if icon_lc.contains("vlc") || icon_lc.contains("mpv") || icon_lc.contains("video") {
        return "film".to_string();
    }
    if icon_lc.contains("spotify")
        || icon_lc.contains("rhythmbox")
        || icon_lc.contains("audio")
        || icon_lc.contains("music")
    {
        return "music".to_string();
    }
    if icon_lc.contains("steam")
        || icon_lc.contains("retroarch")
        || icon_lc.contains("moonlight")
        || icon_lc.contains("lutris")
        || icon_lc.contains("game")
    {
        return "gamepad".to_string();
    }
    if icon_lc.contains("firefox")
        || icon_lc.contains("chromium")
        || icon_lc.contains("chrome")
        || icon_lc.contains("browser")
        || icon_lc.contains("web")
    {
        return "globe".to_string();
    }
    if icon_lc.contains("server") || icon_lc.contains("docker") {
        return "server".to_string();
    }
    if icon_lc.contains("terminal") || icon_lc.contains("console") {
        return "terminal".to_string();
    }

    let cats_lc: Vec<String> = categories.iter().map(|c| c.to_ascii_lowercase()).collect();
    if cats_lc.iter().any(|c| c == "game" || c == "emulator") {
        return "gamepad".to_string();
    }
    if cats_lc.iter().any(|c| c == "audio") {
        return "music".to_string();
    }
    if cats_lc.iter().any(|c| c == "video" || c == "audiovideo") {
        return "film".to_string();
    }
    if cats_lc.iter().any(|c| c == "webbrowser" || c == "network") {
        return "globe".to_string();
    }
    if terminal {
        return "terminal".to_string();
    }

    "terminal".to_string()
}

fn is_already_added(
    desktop_id: &str,
    name: &str,
    exec_cmd: &str,
    existing_apps: &[AppEntry],
) -> bool {
    let exec_trimmed = exec_cmd.trim();
    existing_apps.iter().any(|app| {
        app.target.trim() == exec_trimmed
            || app.name.eq_ignore_ascii_case(name)
            || app.id.eq_ignore_ascii_case(desktop_id)
    })
}

pub fn parse_desktop_content(
    content: &str,
    desktop_id: &str,
    desktop_path: &Path,
    existing_apps: &[AppEntry],
) -> Option<DesktopAppEntry> {
    parse_desktop_content_with_try_exec(content, desktop_id, desktop_path, existing_apps, |bin| {
        let p = Path::new(bin);
        p.is_file() || find_in_path(bin).is_some()
    })
}

pub fn parse_desktop_content_with_try_exec<F>(
    content: &str,
    desktop_id: &str,
    desktop_path: &Path,
    existing_apps: &[AppEntry],
    try_exec_exists: F,
) -> Option<DesktopAppEntry>
where
    F: Fn(&str) -> bool,
{
    let mut in_desktop_entry = false;
    let mut entry_type: Option<String> = None;
    let mut no_display = false;
    let mut hidden = false;
    let mut terminal = false;

    let mut name: Option<String> = None;
    let mut localized_name: Option<String> = None;
    let mut comment: Option<String> = None;
    let mut localized_comment: Option<String> = None;
    let mut generic_name: Option<String> = None;
    let mut exec_raw: Option<String> = None;
    let mut try_exec: Option<String> = None;
    let mut raw_icon: Option<String> = None;
    let mut categories_raw: Option<String> = None;

    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            in_desktop_entry = line == "[Desktop Entry]";
            continue;
        }
        if !in_desktop_entry {
            continue;
        }

        let Some((key, val)) = line.split_once('=') else {
            continue;
        };
        let key = key.trim();
        let val = val.trim();

        match key {
            "Type" => entry_type = Some(val.to_string()),
            "NoDisplay" => no_display = val.eq_ignore_ascii_case("true"),
            "Hidden" => hidden = val.eq_ignore_ascii_case("true"),
            "Terminal" => terminal = val.eq_ignore_ascii_case("true"),
            "Name" => name = Some(val.to_string()),
            k if k.starts_with("Name[") && k.ends_with(']') => {
                if localized_name.is_none() && !val.is_empty() {
                    localized_name = Some(val.to_string());
                }
            }
            "Comment" => comment = Some(val.to_string()),
            k if k.starts_with("Comment[") && k.ends_with(']') => {
                if localized_comment.is_none() && !val.is_empty() {
                    localized_comment = Some(val.to_string());
                }
            }
            "GenericName" => generic_name = Some(val.to_string()),
            "Exec" => exec_raw = Some(val.to_string()),
            "TryExec" => try_exec = Some(val.to_string()),
            "Icon" => {
                if !val.is_empty() {
                    raw_icon = Some(val.to_string());
                }
            }
            "Categories" => categories_raw = Some(val.to_string()),
            _ => {}
        }
    }

    if entry_type.as_deref() != Some("Application") || no_display || hidden {
        return None;
    }

    if let Some(te) = try_exec.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if !try_exec_exists(te) {
            return None;
        }
    }

    let final_name = name
        .or(localized_name)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())?;

    let exec_cmd = exec_raw
        .as_deref()
        .map(sanitize_desktop_exec)
        .filter(|s| !s.is_empty())?;

    let description = comment
        .or(localized_comment)
        .or(generic_name)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let categories: Vec<String> = categories_raw
        .unwrap_or_default()
        .split(';')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect();

    let icon = map_desktop_icon(raw_icon.as_deref(), &categories, terminal);
    let already_added = is_already_added(desktop_id, &final_name, &exec_cmd, existing_apps);

    Some(DesktopAppEntry {
        desktop_id: desktop_id.to_string(),
        name: final_name,
        description,
        exec_cmd,
        icon,
        raw_icon,
        categories,
        terminal,
        already_added,
        desktop_path: desktop_path.to_string_lossy().into_owned(),
    })
}

pub fn parse_desktop_file(path: &Path, existing_apps: &[AppEntry]) -> Option<DesktopAppEntry> {
    let desktop_id = path.file_stem()?.to_str()?.to_string();
    let content = fs::read_to_string(path).ok()?;
    parse_desktop_content(&content, &desktop_id, path, existing_apps)
}

pub fn discover_desktop_apps_in_dirs(
    dirs: &[PathBuf],
    existing_apps: &[AppEntry],
) -> Vec<DesktopAppEntry> {
    let mut seen_ids = HashSet::new();
    let mut results = Vec::new();

    for dir in dirs {
        let Ok(entries) = fs::read_dir(dir) else {
            continue;
        };

        let mut files: Vec<PathBuf> = entries
            .filter_map(|res| res.ok().map(|e| e.path()))
            .filter(|p| p.extension().and_then(|e| e.to_str()) == Some("desktop"))
            .collect();
        files.sort();

        for path in files {
            let Some(desktop_id) = path.file_stem().and_then(|s| s.to_str()).map(str::to_string)
            else {
                continue;
            };
            if !seen_ids.insert(desktop_id.clone()) {
                continue;
            }
            if let Some(entry) = parse_desktop_file(&path, existing_apps) {
                results.push(entry);
            }
        }
    }

    results.sort_by(|a, b| {
        a.name
            .to_ascii_lowercase()
            .cmp(&b.name.to_ascii_lowercase())
            .then_with(|| a.desktop_id.cmp(&b.desktop_id))
    });

    results
}

pub fn import_desktop_app_to_path(
    apps_path: &Path,
    input: DesktopImportInput,
) -> Result<Vec<AppEntry>, String> {
    let desktop_id = input.desktop_id.trim();
    let name = input.name.trim().to_string();
    let raw_exec = input.exec_cmd.trim().to_string();

    if desktop_id.is_empty() {
        return Err("L'identificativo desktop_id non può essere vuoto.".to_string());
    }
    if name.is_empty() {
        return Err("Il nome dell'app desktop non può essere vuoto.".to_string());
    }
    if raw_exec.is_empty() {
        return Err("Il comando Exec dell'app desktop è vuoto.".to_string());
    }
    if raw_exec.chars().any(|c| c.is_control()) {
        return Err("Il comando Exec contiene caratteri di controllo non validi.".to_string());
    }

    let target = if input.terminal.unwrap_or(false) {
        let term = find_terminal_emulator().ok_or_else(|| {
            "Nessun emulatore di terminale trovato (es. xterm, gnome-terminal, alacritty) per avviare questa app."
                .to_string()
        })?;
        wrap_terminal_command(&term, &raw_exec)?
    } else {
        raw_exec
    };

    let (apps, _) = add_app_to_path(
        apps_path,
        NewAppInput {
            name,
            description: input.description,
            icon: input.icon,
            app_type: AppType::Command,
            target,
            user_agent: None,
            accent: input.accent,
            category: Some("Linux Apps".to_string()),
            source: Some("desktop".to_string()),
        },
    )?;

    Ok(apps)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::apps::default_presets;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = env::temp_dir().join(format!(
            "hometv_desktop_test_{label}_{}_{}",
            std::process::id(),
            nanos
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn parse_desktop_content_handles_sections_localization_field_codes_and_flatpak() {
        let content = r#"
[Desktop Entry]
Type=Application
Name=VLC Media Player
Name[it]=Lettore multimediale VLC
Comment=Read, capture, broadcast your multimedia streams
Comment[it]=Leggi i tuoi flussi multimediali
Exec=/usr/bin/flatpak run --branch=stable --command=vlc --file-forwarding org.videolan.VLC @@u %U @@ --rate=100%%
Icon=vlc
Categories=AudioVideo;Player;
Terminal=false

[Desktop Action OpenAudio]
Name=Play Audio Only
Exec=vlc --no-video %F
"#;

        let parsed = parse_desktop_content_with_try_exec(
            content,
            "org.videolan.VLC",
            Path::new("/usr/share/applications/org.videolan.VLC.desktop"),
            &[],
            |_| true,
        )
        .expect("should parse valid desktop entry");

        // Must NOT be overwritten by Name[it], Comment[it], or [Desktop Action OpenAudio]
        assert_eq!(parsed.name, "VLC Media Player");
        assert_eq!(
            parsed.description.as_deref(),
            Some("Read, capture, broadcast your multimedia streams")
        );
        assert_eq!(
            parsed.exec_cmd,
            "/usr/bin/flatpak run --branch=stable --command=vlc --file-forwarding org.videolan.VLC --rate=100%"
        );
        assert_eq!(parsed.icon, "film");
        assert!(!parsed.terminal);
    }

    #[test]
    fn parse_desktop_content_skips_hidden_nodisplay_non_application_and_missing_try_exec() {
        let base = Path::new("/tmp/test.desktop");

        let no_display = "[Desktop Entry]\nType=Application\nName=Foo\nExec=foo\nNoDisplay=true\n";
        assert!(parse_desktop_content_with_try_exec(no_display, "foo", base, &[], |_| true).is_none());

        let hidden = "[Desktop Entry]\nType=Application\nName=Foo\nExec=foo\nHidden=true\n";
        assert!(parse_desktop_content_with_try_exec(hidden, "foo", base, &[], |_| true).is_none());

        let link_type = "[Desktop Entry]\nType=Link\nName=Docs\nURL=https://example.com\n";
        assert!(parse_desktop_content_with_try_exec(link_type, "docs", base, &[], |_| true).is_none());

        let missing_try_exec =
            "[Desktop Entry]\nType=Application\nName=Missing\nTryExec=/no/such/bin\nExec=missing\n";
        assert!(
            parse_desktop_content_with_try_exec(missing_try_exec, "missing", base, &[], |_| false)
                .is_none()
        );
    }

    #[test]
    fn discover_desktop_apps_in_dirs_deduplicates_priority_and_marks_already_added() {
        let root = make_temp_dir("discover");
        let high_prio = root.join("local_apps");
        let low_prio = root.join("usr_apps");
        fs::create_dir_all(&high_prio).unwrap();
        fs::create_dir_all(&low_prio).unwrap();

        // Override in high_prio should win over low_prio for same desktop_id "kodi"
        fs::write(
            high_prio.join("kodi.desktop"),
            "[Desktop Entry]\nType=Application\nName=Kodi Custom\nExec=kodi --standalone %U\nIcon=kodi\nCategories=AudioVideo;\n",
        )
        .unwrap();
        fs::write(
            low_prio.join("kodi.desktop"),
            "[Desktop Entry]\nType=Application\nName=Kodi System\nExec=kodi\nIcon=kodi\n",
        )
        .unwrap();

        // Existing app match test
        fs::write(
            low_prio.join("jellyfin-desktop.desktop"),
            "[Desktop Entry]\nType=Application\nName=Jellyfin\nExec=jellyfin-desktop\nIcon=jellyfin\n",
        )
        .unwrap();

        // Hidden app should be skipped
        fs::write(
            low_prio.join("secret.desktop"),
            "[Desktop Entry]\nType=Application\nName=Secret\nExec=secret\nNoDisplay=true\n",
        )
        .unwrap();

        let existing = default_presets();
        let discovered = discover_desktop_apps_in_dirs(&[high_prio, low_prio], &existing);

        assert_eq!(discovered.len(), 2);
        assert_eq!(discovered[0].desktop_id, "jellyfin-desktop");
        assert!(discovered[0].already_added);
        assert_eq!(discovered[1].desktop_id, "kodi");
        assert_eq!(discovered[1].name, "Kodi Custom");
        assert_eq!(discovered[1].exec_cmd, "kodi --standalone");
        assert!(!discovered[1].already_added);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn localized_fallback_and_import_desktop_app_to_path_work() {
        let root = make_temp_dir("import");
        let apps_path = root.join("apps.json");

        // Localized fallback when base Name is absent, plus quoted path with spaces
        let content = "[Desktop Entry]\nType=Application\nName[it]=App Locale\nExec=\"/opt/My App/run\" %f\nIcon=gamepad\n";
        let parsed = parse_desktop_content_with_try_exec(
            content,
            "my-app",
            Path::new("/usr/share/applications/my-app.desktop"),
            &[],
            |_| true,
        )
        .expect("localized fallback parses");
        assert_eq!(parsed.name, "App Locale");
        assert_eq!(parsed.exec_cmd, "\"/opt/My App/run\"");

        let apps = import_desktop_app_to_path(
            &apps_path,
            DesktopImportInput {
                desktop_id: parsed.desktop_id,
                name: parsed.name,
                description: parsed.description,
                exec_cmd: parsed.exec_cmd,
                icon: parsed.icon,
                terminal: Some(false),
                accent: Some("#3B82F6".to_string()),
            },
        )
        .expect("desktop import succeeds");
        let imported = apps.last().unwrap();
        assert_eq!(imported.source.as_deref(), Some("desktop"));
        assert_eq!(imported.app_type, AppType::Command);
        assert_eq!(imported.target, "\"/opt/My App/run\"");

        let _ = fs::remove_dir_all(&root);
    }
}
