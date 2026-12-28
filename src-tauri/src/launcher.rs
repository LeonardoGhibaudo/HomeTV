use crate::apps::{validate_app_url, AppEntry, AppType, SMART_TV_USER_AGENT};
use crate::system::find_in_path;
use std::env;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const REAPER_STACK_SIZE_BYTES: usize = 64 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BrowserKind {
    Chromium,
    Firefox,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BrowserBinary {
    pub kind: BrowserKind,
    pub path: PathBuf,
}

pub fn infer_browser_kind(path: &Path) -> BrowserKind {
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if name.contains("firefox") {
        BrowserKind::Firefox
    } else {
        BrowserKind::Chromium
    }
}

pub fn find_kiosk_browser() -> Option<BrowserBinary> {
    if let Ok(custom) = env::var("HOMETV_BROWSER") {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            let p = PathBuf::from(trimmed);
            if p.is_file() {
                return Some(BrowserBinary {
                    kind: infer_browser_kind(&p),
                    path: p,
                });
            }
            if let Some(found) = find_in_path(trimmed) {
                return Some(BrowserBinary {
                    kind: infer_browser_kind(&found),
                    path: found,
                });
            }
        }
    }

    #[cfg(target_os = "linux")]
    {
        let chromium_candidates = [
            "chromium",
            "chromium-browser",
            "google-chrome-stable",
            "google-chrome",
            "brave-browser",
            "microsoft-edge",
        ];
        for bin in chromium_candidates {
            if let Some(path) = find_in_path(bin) {
                return Some(BrowserBinary {
                    kind: BrowserKind::Chromium,
                    path,
                });
            }
        }

        let firefox_candidates = ["firefox", "firefox-esr"];
        for bin in firefox_candidates {
            if let Some(path) = find_in_path(bin) {
                return Some(BrowserBinary {
                    kind: BrowserKind::Firefox,
                    path,
                });
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        let mac_chromium = [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Chromium.app/Contents/MacOS/Chromium",
            "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        ];
        for p in mac_chromium {
            let path = PathBuf::from(p);
            if path.is_file() {
                return Some(BrowserBinary {
                    kind: BrowserKind::Chromium,
                    path,
                });
            }
        }

        let mac_firefox = "/Applications/Firefox.app/Contents/MacOS/firefox";
        let ff_path = PathBuf::from(mac_firefox);
        if ff_path.is_file() {
            return Some(BrowserBinary {
                kind: BrowserKind::Firefox,
                path: ff_path,
            });
        }
    }

    None
}

pub fn sanitize_profile_id(app_id: &str) -> String {
    let mut out = String::with_capacity(app_id.len().min(48));
    let mut prev_dash = false;
    for ch in app_id.trim().chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' {
            out.push(ch.to_ascii_lowercase());
            prev_dash = false;
        } else if ch == '-' || ch.is_whitespace() || !ch.is_ascii_alphanumeric() {
            if !out.is_empty() && !prev_dash {
                out.push('-');
                prev_dash = true;
            }
        }
        if out.len() >= 48 {
            break;
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "app".to_string()
    } else {
        trimmed
    }
}

pub fn kiosk_profile_dir(app_id: &str) -> PathBuf {
    let base_cache = env::var_os("XDG_CACHE_HOME")
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            env::var_os("HOME")
                .filter(|s| !s.is_empty())
                .map(|h| PathBuf::from(h).join(".cache"))
        })
        .unwrap_or_else(env::temp_dir);

    base_cache
        .join("hometv")
        .join("profiles")
        .join(sanitize_profile_id(app_id))
}

pub fn build_kiosk_browser_args_for_app(
    kind: BrowserKind,
    url: &str,
    user_agent: Option<&str>,
    app_id: Option<&str>,
) -> Vec<String> {
    match kind {
        BrowserKind::Chromium => {
            let mut args = vec![
                "--kiosk".to_string(),
                format!("--app={url}"),
                "--start-fullscreen".to_string(),
                "--no-first-run".to_string(),
                "--no-default-browser-check".to_string(),
                "--disable-infobars".to_string(),
                "--disable-sync".to_string(),
                "--disable-background-networking".to_string(),
                "--disable-extensions".to_string(),
                "--disable-component-update".to_string(),
                "--disable-features=TranslateUI".to_string(),
                "--no-pings".to_string(),
                "--renderer-process-limit=2".to_string(),
                "--process-per-site".to_string(),
                "--js-flags=--max-old-space-size=384".to_string(),
                "--disable-dev-shm-usage".to_string(),
            ];
            if let Some(id) = app_id.map(str::trim).filter(|s| !s.is_empty()) {
                let sanitized = sanitize_profile_id(id);
                let profile_dir = kiosk_profile_dir(id);
                args.push(format!("--class=hometv-{sanitized}"));
                args.push(format!("--user-data-dir={}", profile_dir.to_string_lossy()));
            }
            if let Some(ua) = user_agent.map(str::trim).filter(|s| !s.is_empty()) {
                args.push(format!("--user-agent={ua}"));
            }
            args
        }
        BrowserKind::Firefox => vec!["--kiosk".to_string(), url.to_string()],
    }
}

#[allow(dead_code)]
pub fn build_kiosk_browser_args(
    kind: BrowserKind,
    url: &str,
    user_agent: Option<&str>,
) -> Vec<String> {
    build_kiosk_browser_args_for_app(kind, url, user_agent, None)
}

/// Minimal quote-aware argument tokenizer to avoid shell injection while supporting flags and quoted paths.
pub fn split_command_line(input: &str) -> Vec<String> {
    let mut parts = Vec::new();
    let mut current = String::new();
    let mut in_single = false;
    let mut in_double = false;
    let mut escaped = false;

    for ch in input.chars() {
        if escaped {
            current.push(ch);
            escaped = false;
            continue;
        }
        match ch {
            '\\' if !in_single => escaped = true,
            '\'' if !in_double => in_single = !in_single,
            '"' if !in_single => in_double = !in_double,
            c if c.is_whitespace() && !in_single && !in_double => {
                if !current.is_empty() {
                    parts.push(std::mem::take(&mut current));
                }
            }
            c => current.push(c),
        }
    }
    if !current.is_empty() {
        parts.push(current);
    }
    parts
}

pub fn quote_command_parts(parts: &[String]) -> String {
    parts
        .iter()
        .map(|part| {
            if part.is_empty()
                || part
                    .chars()
                    .any(|c| c.is_whitespace() || matches!(c, '"' | '\'' | '\\'))
            {
                let escaped = part.replace('\\', "\\\\").replace('"', "\\\"");
                format!("\"{escaped}\"")
            } else {
                part.clone()
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn find_terminal_emulator() -> Option<PathBuf> {
    let candidates = [
        "x-terminal-emulator",
        "gnome-terminal",
        "konsole",
        "xfce4-terminal",
        "alacritty",
        "kitty",
        "xterm",
    ];
    for bin in candidates {
        if let Some(path) = find_in_path(bin) {
            return Some(path);
        }
    }
    None
}

pub fn wrap_terminal_command(terminal_bin: &Path, exec_cmd: &str) -> Result<String, String> {
    let parts = split_command_line(exec_cmd);
    if parts.is_empty() {
        return Err("Comando terminale vuoto.".to_string());
    }
    let term_name = terminal_bin
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("");
    let flag = match term_name {
        "gnome-terminal" => "--",
        "xfce4-terminal" => "-x",
        _ => "-e",
    };

    let mut wrapped = Vec::with_capacity(parts.len() + 2);
    wrapped.push(terminal_bin.to_string_lossy().into_owned());
    wrapped.push(flag.to_string());
    wrapped.extend(parts);
    Ok(quote_command_parts(&wrapped))
}

fn spawn_and_reap_with_exit<F>(mut cmd: Command, on_exit: Option<F>) -> Result<u32, String>
where
    F: FnOnce(u32, Duration) + Send + 'static,
{
    let started_at = Instant::now();
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Impossibile avviare il processo: {e}"))?;
    let pid = child.id();

    let mut builder = std::thread::Builder::new().name("hometv-reaper".to_string());
    if on_exit.is_none() {
        builder = builder.stack_size(REAPER_STACK_SIZE_BYTES);
    }

    let _ = builder.spawn(move || {
        let _ = child.wait();
        if let Some(cb) = on_exit {
            cb(pid, started_at.elapsed());
        }
    });

    Ok(pid)
}

/// Resolves Jellyfin TV Mode:
/// 1) If `jellyfin-media-player` is installed on Linux, launches it natively in `--tv --fullscreen` mode.
/// 2) Otherwise enforces Smart TV User-Agent so Jellyfin Web enters its native 10-foot TV UI (just like YouTube TV).
pub fn prepare_entry_for_launch(entry: &AppEntry, jellyfin_tv_mode: bool) -> AppEntry {
    if !jellyfin_tv_mode {
        return entry.clone();
    }
    let is_jellyfin = entry.id.eq_ignore_ascii_case("jellyfin")
        || entry.target.contains(":8096");
    if !is_jellyfin || entry.app_type != AppType::KioskUrl {
        return entry.clone();
    }

    if let Some(jmp_bin) = find_in_path("jellyfin-media-player") {
        let mut native = entry.clone();
        native.app_type = AppType::Command;
        native.target = format!("{} --tv --fullscreen", jmp_bin.to_string_lossy());
        return native;
    }

    let mut tv_web = entry.clone();
    if tv_web
        .user_agent
        .as_deref()
        .map(str::trim)
        .unwrap_or("")
        .is_empty()
    {
        tv_web.user_agent = Some(SMART_TV_USER_AGENT.to_string());
    }
    tv_web
}

fn launch_app_entry_inner<F>(
    entry: &AppEntry,
    browser: Option<&BrowserBinary>,
    on_exit: Option<F>,
) -> Result<(u32, String), String>
where
    F: FnOnce(u32, Duration) + Send + 'static,
{
    match entry.app_type {
        AppType::KioskUrl => {
            let valid_url = validate_app_url(&entry.target)?;
            let browser = browser.ok_or_else(|| {
                "Nessun browser Chromium/Chrome o Firefox trovato. Installa 'chromium' o 'firefox', oppure imposta HOMETV_BROWSER."
                    .to_string()
            })?;

            let args = build_kiosk_browser_args_for_app(
                browser.kind,
                &valid_url,
                entry.user_agent.as_deref(),
                Some(&entry.id),
            );
            let mut cmd = crate::system::system_command(&browser.path);
            cmd.args(&args);

            let pid = spawn_and_reap_with_exit(cmd, on_exit).map_err(|e| {
                format!("Impossibile avviare il browser ({}): {e}", browser.path.display())
            })?;

            Ok((pid, format!("Avvio di {} in modalità kiosk...", entry.name)))
        }
        AppType::Command => {
            let parts = split_command_line(&entry.target);
            let Some((program, args)) = parts.split_first() else {
                return Err("Comando vuoto.".to_string());
            };

            let mut cmd = crate::system::system_command(program);
            cmd.args(args);
            let pid = spawn_and_reap_with_exit(cmd, on_exit)
                .map_err(|e| format!("Impossibile eseguire '{program}': {e}"))?;

            Ok((pid, format!("Avvio di {}...", entry.name)))
        }
    }
}

#[allow(dead_code)]
pub fn launch_app_entry(entry: &AppEntry, browser: Option<&BrowserBinary>) -> Result<String, String> {
    launch_app_entry_inner(entry, browser, None::<fn(u32, Duration)>).map(|(_, msg)| msg)
}

#[allow(dead_code)]
pub fn launch_app_entry_with_exit<F>(
    entry: &AppEntry,
    browser: Option<&BrowserBinary>,
    on_exit: F,
) -> Result<String, String>
where
    F: FnOnce(Duration) + Send + 'static,
{
    launch_app_entry_inner(entry, browser, Some(move |_pid, elapsed| on_exit(elapsed)))
        .map(|(_, msg)| msg)
}

pub fn launch_app_entry_tracked<F>(
    entry: &AppEntry,
    browser: Option<&BrowserBinary>,
    on_exit: F,
) -> Result<(u32, String), String>
where
    F: FnOnce(u32, Duration) + Send + 'static,
{
    launch_app_entry_inner(entry, browser, Some(on_exit))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn split_command_line_handles_quotes_escapes_and_flags() {
        assert_eq!(
            split_command_line(r#""/usr/bin/my app" --flag='hello world' --opt=1 path\ with\ space"#),
            vec![
                "/usr/bin/my app",
                "--flag=hello world",
                "--opt=1",
                "path with space"
            ]
        );
        assert!(split_command_line("   ").is_empty());
    }

    #[test]
    fn build_kiosk_browser_args_branches_chromium_vs_firefox() {
        let chromium_args = build_kiosk_browser_args(
            BrowserKind::Chromium,
            "https://www.youtube.com/tv",
            Some("SmartTV-UA"),
        );
        assert!(chromium_args.contains(&"--kiosk".to_string()));
        assert!(chromium_args.contains(&"--app=https://www.youtube.com/tv".to_string()));
        assert!(chromium_args.contains(&"--renderer-process-limit=2".to_string()));
        assert!(chromium_args.contains(&"--disable-extensions".to_string()));
        assert!(chromium_args.contains(&"--no-pings".to_string()));
        assert!(chromium_args.contains(&"--user-agent=SmartTV-UA".to_string()));

        let firefox_args = build_kiosk_browser_args(
            BrowserKind::Firefox,
            "http://localhost:8096",
            Some("Ignored-UA"),
        );
        assert_eq!(
            firefox_args,
            vec!["--kiosk".to_string(), "http://localhost:8096".to_string()]
        );
    }

    #[test]
    fn build_kiosk_browser_args_for_app_isolates_chromium_class_and_profile() {
        let args = build_kiosk_browser_args_for_app(
            BrowserKind::Chromium,
            "https://www.youtube.com/tv",
            Some("SmartTV-UA"),
            Some("YouTube TV!@#"),
        );
        assert!(args.contains(&"--class=hometv-youtube-tv".to_string()));
        assert!(args.iter().any(|a| {
            a.starts_with("--user-data-dir=")
                && a.replace('\\', "/").ends_with("/hometv/profiles/youtube-tv")
        }));
        assert!(args.contains(&"--user-agent=SmartTV-UA".to_string()));

        // None app_id preserves 3-arg compatibility without --class/--user-data-dir
        let no_app = build_kiosk_browser_args_for_app(
            BrowserKind::Chromium,
            "https://www.youtube.com/tv",
            None,
            None,
        );
        assert!(!no_app.iter().any(|a| a.starts_with("--class=")));
        assert!(!no_app.iter().any(|a| a.starts_with("--user-data-dir=")));

        // Firefox stays --kiosk <url>
        let ff = build_kiosk_browser_args_for_app(
            BrowserKind::Firefox,
            "http://localhost:8096",
            None,
            Some("jellyfin"),
        );
        assert_eq!(
            ff,
            vec!["--kiosk".to_string(), "http://localhost:8096".to_string()]
        );
    }

    #[test]
    fn infer_browser_kind_detects_firefox_and_chromium() {
        assert_eq!(
            infer_browser_kind(Path::new("/usr/bin/firefox-esr")),
            BrowserKind::Firefox
        );
        assert_eq!(
            infer_browser_kind(Path::new("/Applications/Firefox.app/Contents/MacOS/firefox")),
            BrowserKind::Firefox
        );
        assert_eq!(
            infer_browser_kind(Path::new("/usr/bin/chromium")),
            BrowserKind::Chromium
        );
    }

    #[test]
    fn wrap_terminal_command_roundtrips_through_split_command_line() {
        let wrapped = wrap_terminal_command(Path::new("/usr/bin/xterm"), "htop -d 10").unwrap();
        let parts = split_command_line(&wrapped);
        assert_eq!(parts, vec!["/usr/bin/xterm", "-e", "htop", "-d", "10"]);

        let gnome_wrapped =
            wrap_terminal_command(Path::new("/usr/bin/gnome-terminal"), "\"my cmd\" --verbose")
                .unwrap();
        let gnome_parts = split_command_line(&gnome_wrapped);
        assert_eq!(
            gnome_parts,
            vec!["/usr/bin/gnome-terminal", "--", "my cmd", "--verbose"]
        );

        let xfce_wrapped =
            wrap_terminal_command(Path::new("/usr/bin/xfce4-terminal"), "htop -d 5").unwrap();
        let xfce_parts = split_command_line(&xfce_wrapped);
        assert_eq!(
            xfce_parts,
            vec!["/usr/bin/xfce4-terminal", "-x", "htop", "-d", "5"]
        );
    }

    #[cfg(unix)]
    #[test]
    fn launch_app_entry_with_exit_fires_callback_on_process_exit() {
        let entry = AppEntry {
            id: "true-cmd".to_string(),
            name: "True".to_string(),
            description: None,
            icon: "terminal".to_string(),
            app_type: AppType::Command,
            target: "true".to_string(),
            user_agent: None,
            accent: None,
            category: None,
            source: None,
        };
        let (tx, rx) = std::sync::mpsc::channel();
        let msg = launch_app_entry_with_exit(&entry, None, move |elapsed| {
            let _ = tx.send(elapsed);
        })
        .expect("true command spawns");
        assert!(msg.contains("True"));
        let elapsed = rx
            .recv_timeout(Duration::from_secs(2))
            .expect("exit callback should fire");
        assert!(elapsed < Duration::from_secs(2));
    }
}
