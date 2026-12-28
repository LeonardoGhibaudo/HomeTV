use crate::apps::{
    add_app_to_path, validate_app_url, AppEntry, AppType, NewAppInput, SMART_TV_USER_AGENT,
};
use crate::system::{find_in_path, is_effective_root, AppState, InstallerCapabilities};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::io::Read;
use std::process::Stdio;

const MAX_OUTPUT_BYTES: u64 = 8 * 1024;
const MAX_SEARCH_RESULTS: usize = 20;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CatalogKind {
    WebPreset,
    LinuxApp,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct CatalogItem {
    pub id: String,
    pub name: String,
    pub description: String,
    pub category: String,
    pub kind: CatalogKind,
    pub icon: String,
    pub accent: String,
    pub target: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user_agent: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub flatpak_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub system_package: Option<String>,
    pub already_in_launcher: bool,
    pub flatpak_installed: bool,
    pub system_installed: bool,
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SearchBackend {
    Auto,
    Flatpak,
    System,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct SystemSearchResult {
    pub id: String,
    pub name: String,
    pub description: String,
    pub backend: String,
    pub launch_command: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct SystemSearchResponse {
    pub results: Vec<SystemSearchResult>,
    pub backend_available: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum InstallMethod {
    Auto,
    Flatpak,
    System,
    WebPreset,
}

#[derive(Debug, Clone, Deserialize)]
pub struct InstallCatalogInput {
    pub catalog_id: String,
    #[serde(default)]
    pub method: Option<InstallMethod>,
    #[serde(default)]
    pub custom_url: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct InstallSystemAppInput {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    pub backend: String,
    #[serde(default)]
    pub launch_command: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct InstallResult {
    pub apps: Vec<AppEntry>,
    pub added_app: AppEntry,
    pub message: String,
}

struct CatalogSeed {
    id: &'static str,
    name: &'static str,
    description: &'static str,
    category: &'static str,
    kind: CatalogKind,
    icon: &'static str,
    accent: &'static str,
    default_target: &'static str,
    user_agent: Option<&'static str>,
    flatpak_id: Option<&'static str>,
    system_package: Option<&'static str>,
    native_binary: Option<&'static str>,
}

const CURATED_CATALOG: &[CatalogSeed] = &[
    // TV Web App Presets
    CatalogSeed {
        id: "jellyfin",
        name: "Jellyfin",
        description: "Media server open-source per film, serie TV e musica sulla tua rete.",
        category: "Media",
        kind: CatalogKind::WebPreset,
        icon: "jellyfin",
        accent: "#00A4DC",
        default_target: "http://localhost:8096",
        user_agent: None,
        flatpak_id: None,
        system_package: None,
        native_binary: None,
    },
    CatalogSeed {
        id: "plex",
        name: "Plex",
        description: "Streaming personale della tua libreria Plex dal browser kiosk.",
        category: "Media",
        kind: CatalogKind::WebPreset,
        icon: "tv",
        accent: "#E5A00D",
        default_target: "http://localhost:32400",
        user_agent: None,
        flatpak_id: None,
        system_package: None,
        native_binary: None,
    },
    CatalogSeed {
        id: "emby",
        name: "Emby",
        description: "Client web TV per il tuo server multimediale Emby locale.",
        category: "Media",
        kind: CatalogKind::WebPreset,
        icon: "film",
        accent: "#52B54B",
        default_target: "http://localhost:8096",
        user_agent: None,
        flatpak_id: None,
        system_package: None,
        native_binary: None,
    },
    CatalogSeed {
        id: "youtube-tv",
        name: "YouTube TV",
        description: "Interfaccia Smart TV 10-foot ottimizzata per telecomando e controller.",
        category: "TV & Streaming",
        kind: CatalogKind::WebPreset,
        icon: "youtube",
        accent: "#FF2438",
        default_target: "https://www.youtube.com/tv",
        user_agent: Some(SMART_TV_USER_AGENT),
        flatpak_id: None,
        system_package: None,
        native_binary: None,
    },
    CatalogSeed {
        id: "twitch-tv",
        name: "Twitch TV",
        description: "Dirette streaming gaming e canali live in modalità schermo intero.",
        category: "TV & Streaming",
        kind: CatalogKind::WebPreset,
        icon: "tv",
        accent: "#9146FF",
        default_target: "https://www.twitch.tv",
        user_agent: None,
        flatpak_id: None,
        system_package: None,
        native_binary: None,
    },
    CatalogSeed {
        id: "casaos",
        name: "CasaOS",
        description: "Dashboard del tuo home server per app Docker, dischi e rete.",
        category: "Home Server",
        kind: CatalogKind::WebPreset,
        icon: "casaos",
        accent: "#2496ED",
        default_target: "http://localhost",
        user_agent: None,
        flatpak_id: None,
        system_package: None,
        native_binary: None,
    },
    CatalogSeed {
        id: "seerr",
        name: "Seerr / Jellyseerr",
        description: "Richiedi film e serie TV direttamente dal salotto sulla porta 5055.",
        category: "Media",
        kind: CatalogKind::WebPreset,
        icon: "film",
        accent: "#6366F1",
        default_target: "http://localhost:5055",
        user_agent: None,
        flatpak_id: None,
        system_package: None,
        native_binary: None,
    },
    CatalogSeed {
        id: "transmission",
        name: "Transmission",
        description: "Gestisci i download torrent attivi e la velocità sulla porta 9091.",
        category: "Home Server",
        kind: CatalogKind::WebPreset,
        icon: "server",
        accent: "#EF4444",
        default_target: "http://localhost:9091",
        user_agent: None,
        flatpak_id: None,
        system_package: None,
        native_binary: None,
    },
    CatalogSeed {
        id: "home-assistant",
        name: "Home Assistant",
        description: "Controllo domotica, luci, sensori e automazioni della casa.",
        category: "Home Server",
        kind: CatalogKind::WebPreset,
        icon: "server",
        accent: "#18BCF2",
        default_target: "http://localhost:8123",
        user_agent: None,
        flatpak_id: None,
        system_package: None,
        native_binary: None,
    },
    CatalogSeed {
        id: "immich",
        name: "Immich",
        description: "Galleria fotografica e backup video self-hosted ad alte prestazioni.",
        category: "Home Server",
        kind: CatalogKind::WebPreset,
        icon: "film",
        accent: "#4250AF",
        default_target: "http://localhost:2283",
        user_agent: None,
        flatpak_id: None,
        system_package: None,
        native_binary: None,
    },
    CatalogSeed {
        id: "navidrome",
        name: "Navidrome",
        description: "Streaming musicale self-hosted leggero compatibile Subsonic.",
        category: "Media",
        kind: CatalogKind::WebPreset,
        icon: "music",
        accent: "#0084FF",
        default_target: "http://localhost:4533",
        user_agent: None,
        flatpak_id: None,
        system_package: None,
        native_binary: None,
    },
    CatalogSeed {
        id: "nextcloud",
        name: "Nextcloud",
        description: "Cloud personale, file, foto e documenti sulla tua rete locale.",
        category: "Home Server",
        kind: CatalogKind::WebPreset,
        icon: "server",
        accent: "#0082C9",
        default_target: "http://localhost:8080",
        user_agent: None,
        flatpak_id: None,
        system_package: None,
        native_binary: None,
    },
    // Linux Native Apps
    CatalogSeed {
        id: "kodi",
        name: "Kodi",
        description: "Media center HTPC completo per telecomando, plugin TV e file locali.",
        category: "Media",
        kind: CatalogKind::LinuxApp,
        icon: "tv",
        accent: "#17B2E7",
        default_target: "kodi",
        user_agent: None,
        flatpak_id: Some("tv.kodi.Kodi"),
        system_package: Some("kodi"),
        native_binary: Some("kodi"),
    },
    CatalogSeed {
        id: "jellyfin-media-player",
        name: "Jellyfin Media Player",
        description: "Client nativo MPV per Jellyfin con accelerazione hardware su PC datati.",
        category: "Media",
        kind: CatalogKind::LinuxApp,
        icon: "jellyfin",
        accent: "#00A4DC",
        default_target: "jellyfinmediaplayer",
        user_agent: None,
        flatpak_id: Some("com.github.iwalton3.jellyfin-media-player"),
        system_package: Some("jellyfin-media-player"),
        native_binary: Some("jellyfinmediaplayer"),
    },
    CatalogSeed {
        id: "vlc",
        name: "VLC",
        description: "Lettore multimediale universale leggero per qualsiasi formato video/audio.",
        category: "Media",
        kind: CatalogKind::LinuxApp,
        icon: "film",
        accent: "#FF8800",
        default_target: "vlc",
        user_agent: None,
        flatpak_id: Some("org.videolan.VLC"),
        system_package: Some("vlc"),
        native_binary: Some("vlc"),
    },
    CatalogSeed {
        id: "mpv",
        name: "MPV",
        description: "Player video minimalista con bassissimo consumo di RAM e CPU.",
        category: "Media",
        kind: CatalogKind::LinuxApp,
        icon: "film",
        accent: "#8D4DE8",
        default_target: "mpv",
        user_agent: None,
        flatpak_id: Some("io.mpv.Mpv"),
        system_package: Some("mpv"),
        native_binary: Some("mpv"),
    },
    CatalogSeed {
        id: "moonlight",
        name: "Moonlight",
        description: "Streaming giochi dal PC principale al salotto a bassa latenza.",
        category: "Giochi",
        kind: CatalogKind::LinuxApp,
        icon: "gamepad",
        accent: "#3B82F6",
        default_target: "moonlight",
        user_agent: None,
        flatpak_id: Some("com.moonlight_stream.Moonlight"),
        system_package: Some("moonlight"),
        native_binary: Some("moonlight"),
    },
    CatalogSeed {
        id: "retroarch",
        name: "RetroArch",
        description: "Frontend di retrogaming e emulatori pronto per controller.",
        category: "Giochi",
        kind: CatalogKind::LinuxApp,
        icon: "gamepad",
        accent: "#E11D48",
        default_target: "retroarch",
        user_agent: None,
        flatpak_id: Some("org.libretro.RetroArch"),
        system_package: Some("retroarch"),
        native_binary: Some("retroarch"),
    },
    CatalogSeed {
        id: "steam",
        name: "Steam",
        description: "Piattaforma giochi PC con modalità Big Picture per TV.",
        category: "Giochi",
        kind: CatalogKind::LinuxApp,
        icon: "gamepad",
        accent: "#1B2838",
        default_target: "steam",
        user_agent: None,
        flatpak_id: Some("com.valvesoftware.Steam"),
        system_package: Some("steam"),
        native_binary: Some("steam"),
    },
    CatalogSeed {
        id: "spotify",
        name: "Spotify",
        description: "App desktop per ascoltare musica e podcast dal tuo sistema audio.",
        category: "Media",
        kind: CatalogKind::LinuxApp,
        icon: "music",
        accent: "#1DB954",
        default_target: "spotify",
        user_agent: None,
        flatpak_id: Some("com.spotify.Client"),
        system_package: None,
        native_binary: Some("spotify"),
    },
    CatalogSeed {
        id: "firefox",
        name: "Firefox",
        description: "Browser web completo utilizzabile anche in modalità kiosk TV.",
        category: "Utility",
        kind: CatalogKind::LinuxApp,
        icon: "globe",
        accent: "#FF7139",
        default_target: "firefox",
        user_agent: None,
        flatpak_id: Some("org.mozilla.firefox"),
        system_package: Some("firefox"),
        native_binary: Some("firefox"),
    },
    CatalogSeed {
        id: "qbittorrent",
        name: "qBittorrent",
        description: "Client BitTorrent leggero per gestire download direttamente dall'HTPC.",
        category: "Utility",
        kind: CatalogKind::LinuxApp,
        icon: "server",
        accent: "#2F67BA",
        default_target: "qbittorrent",
        user_agent: None,
        flatpak_id: Some("org.qbittorrent.qBittorrent"),
        system_package: Some("qbittorrent"),
        native_binary: Some("qbittorrent"),
    },
];

pub fn validate_search_query(query: &str) -> Result<String, String> {
    let trimmed = query.trim();
    let len = trimmed.chars().count();
    if !(2..=64).contains(&len) {
        return Err("La ricerca deve contenere tra 2 e 64 caratteri.".to_string());
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, ' ' | '.' | '_' | '-'))
    {
        return Err(
            "La ricerca può contenere solo lettere, numeri, spazi, '.', '_' e '-'.".to_string(),
        );
    }
    if trimmed.starts_with('-') || trimmed.split_whitespace().any(|tok| tok.starts_with('-')) {
        return Err("I termini di ricerca non possono iniziare con '-'.".to_string());
    }
    Ok(trimmed.to_string())
}

pub fn validate_flatpak_id(id: &str) -> Result<String, String> {
    let trimmed = id.trim();
    let len = trimmed.len();
    if !(3..=128).contains(&len) {
        return Err("ID Flatpak non valido (lunghezza non consentita).".to_string());
    }
    let mut chars = trimmed.chars();
    let Some(first) = chars.next() else {
        return Err("ID Flatpak vuoto.".to_string());
    };
    if !first.is_ascii_alphanumeric() {
        return Err("ID Flatpak non valido.".to_string());
    }
    if !chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-')) {
        return Err("ID Flatpak contiene caratteri non consentiti.".to_string());
    }
    if !trimmed.contains('.') || trimmed.contains("..") {
        return Err("ID Flatpak deve contenere almeno un '.' e nessun '..'.".to_string());
    }
    Ok(trimmed.to_string())
}

pub fn validate_pkg_name(pkg: &str) -> Result<String, String> {
    let trimmed = pkg.trim();
    let len = trimmed.len();
    if !(1..=128).contains(&len) {
        return Err("Nome pacchetto non valido.".to_string());
    }
    let mut chars = trimmed.chars();
    let Some(first) = chars.next() else {
        return Err("Nome pacchetto vuoto.".to_string());
    };
    if !(first.is_ascii_lowercase() || first.is_ascii_digit()) {
        return Err("Nome pacchetto deve iniziare con lettera minuscola o cifra.".to_string());
    }
    if !chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '+' | '-'))
    {
        return Err("Nome pacchetto contiene caratteri non validi.".to_string());
    }
    if trimmed.contains("..") {
        return Err("Nome pacchetto non può contenere '..'.".to_string());
    }
    Ok(trimmed.to_string())
}

pub fn validate_launch_command_token(cmd: &str) -> Result<String, String> {
    let trimmed = cmd.trim();
    let len = trimmed.len();
    if !(1..=128).contains(&len) {
        return Err("Comando di avvio non valido.".to_string());
    }
    if trimmed.contains("..")
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '/' | '-'))
    {
        return Err("Comando di avvio contiene caratteri non consentiti.".to_string());
    }
    Ok(trimmed.to_string())
}

pub fn build_install_command_args(
    backend: &str,
    pkg_or_id: &str,
    is_root: bool,
    has_pkexec: bool,
) -> Result<(String, Vec<String>), String> {
    match backend {
        "flatpak" => {
            let id = validate_flatpak_id(pkg_or_id)?;
            Ok((
                "flatpak".to_string(),
                vec![
                    "install".to_string(),
                    "-y".to_string(),
                    "--noninteractive".to_string(),
                    "flathub".to_string(),
                    id,
                ],
            ))
        }
        "apt" => {
            let pkg = validate_pkg_name(pkg_or_id)?;
            if is_root {
                Ok((
                    "env".to_string(),
                    vec![
                        "DEBIAN_FRONTEND=noninteractive".to_string(),
                        "apt-get".to_string(),
                        "install".to_string(),
                        "-y".to_string(),
                        pkg,
                    ],
                ))
            } else if has_pkexec {
                Ok((
                    "pkexec".to_string(),
                    vec![
                        "env".to_string(),
                        "DEBIAN_FRONTEND=noninteractive".to_string(),
                        "apt-get".to_string(),
                        "install".to_string(),
                        "-y".to_string(),
                        pkg,
                    ],
                ))
            } else {
                Err("Manca 'pkexec' per installare pacchetti via apt-get senza privilegi root."
                    .to_string())
            }
        }
        "dnf" => {
            let pkg = validate_pkg_name(pkg_or_id)?;
            if is_root {
                Ok((
                    "dnf".to_string(),
                    vec!["install".to_string(), "-y".to_string(), pkg],
                ))
            } else if has_pkexec {
                Ok((
                    "pkexec".to_string(),
                    vec!["dnf".to_string(), "install".to_string(), "-y".to_string(), pkg],
                ))
            } else {
                Err("Manca 'pkexec' per installare pacchetti via dnf senza privilegi root."
                    .to_string())
            }
        }
        "pacman" => {
            let pkg = validate_pkg_name(pkg_or_id)?;
            if is_root {
                Ok((
                    "pacman".to_string(),
                    vec!["-S".to_string(), "--noconfirm".to_string(), pkg],
                ))
            } else if has_pkexec {
                Ok((
                    "pkexec".to_string(),
                    vec![
                        "pacman".to_string(),
                        "-S".to_string(),
                        "--noconfirm".to_string(),
                        pkg,
                    ],
                ))
            } else {
                Err("Manca 'pkexec' per installare pacchetti via pacman senza privilegi root."
                    .to_string())
            }
        }
        other => Err(format!("Backend di installazione '{other}' non supportato.")),
    }
}

fn read_bounded(mut reader: impl Read) -> String {
    let mut buf = Vec::with_capacity(1024);
    let _ = reader.by_ref().take(MAX_OUTPUT_BYTES).read_to_end(&mut buf);
    // Drain remaining pipe data so child processes never receive SIGPIPE
    let _ = std::io::copy(&mut reader, &mut std::io::sink());
    String::from_utf8_lossy(&buf).trim().to_string()
}

fn run_bounded_command(program: &str, args: &[String]) -> Result<(bool, String, String), String> {
    let mut child = crate::system::system_command(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Impossibile eseguire '{program}': {e}"))?;

    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();

    let (stdout, stderr) = std::thread::scope(|s| {
        let h_out = s.spawn(|| stdout_pipe.map(read_bounded).unwrap_or_default());
        let h_err = s.spawn(|| stderr_pipe.map(read_bounded).unwrap_or_default());
        let out = h_out.join().unwrap_or_default();
        let err = h_err.join().unwrap_or_default();
        (out, err)
    });

    let status = child
        .wait()
        .map_err(|e| format!("Errore attesa processo '{program}': {e}"))?;

    Ok((status.success(), stdout, stderr))
}

fn list_installed_flatpak_ids(has_flatpak: bool) -> HashSet<String> {
    if !has_flatpak {
        return HashSet::new();
    }
    let args = vec![
        "list".to_string(),
        "--app".to_string(),
        "--columns=application".to_string(),
    ];
    let Ok((ok, stdout, _)) = run_bounded_command("flatpak", &args) else {
        return HashSet::new();
    };
    if !ok {
        return HashSet::new();
    }
    stdout
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && l.contains('.'))
        .map(str::to_string)
        .collect()
}

fn is_catalog_item_in_launcher(seed: &CatalogSeed, existing_apps: &[AppEntry]) -> bool {
    let prefix = format!("{}-", seed.id);
    existing_apps.iter().any(|app| {
        let app_id_lc = app.id.to_ascii_lowercase();
        let is_slug_collision = app_id_lc
            .strip_prefix(&prefix)
            .map(|suffix| !suffix.is_empty() && suffix.chars().all(|c| c.is_ascii_digit()))
            .unwrap_or(false);

        app.id.eq_ignore_ascii_case(seed.id)
            || is_slug_collision
            || app.name.eq_ignore_ascii_case(seed.name)
            || (seed.kind == CatalogKind::LinuxApp
                && seed
                    .flatpak_id
                    .map(|fid| app.target.contains(fid))
                    .unwrap_or(false))
    })
}

pub fn build_catalog_items(
    existing_apps: &[AppEntry],
    caps: &InstallerCapabilities,
) -> Vec<CatalogItem> {
    let installed_flatpaks = list_installed_flatpak_ids(caps.has_flatpak);

    CURATED_CATALOG
        .iter()
        .map(|seed| {
            let flatpak_installed = seed
                .flatpak_id
                .map(|fid| installed_flatpaks.contains(fid))
                .unwrap_or(false);

            let native_found = seed
                .native_binary
                .and_then(find_in_path)
                .map(|_| true)
                .unwrap_or(false);

            let system_installed = match seed.kind {
                CatalogKind::WebPreset => false,
                CatalogKind::LinuxApp => native_found || flatpak_installed,
            };

            let target = match seed.kind {
                CatalogKind::WebPreset => seed.default_target.to_string(),
                CatalogKind::LinuxApp => {
                    if !native_found && flatpak_installed {
                        if let Some(fid) = seed.flatpak_id {
                            format!("flatpak run {fid}")
                        } else {
                            seed.default_target.to_string()
                        }
                    } else {
                        seed.default_target.to_string()
                    }
                }
            };

            CatalogItem {
                id: seed.id.to_string(),
                name: seed.name.to_string(),
                description: seed.description.to_string(),
                category: seed.category.to_string(),
                kind: seed.kind,
                icon: seed.icon.to_string(),
                accent: seed.accent.to_string(),
                target,
                user_agent: seed.user_agent.map(str::to_string),
                flatpak_id: seed.flatpak_id.map(str::to_string),
                system_package: seed.system_package.map(str::to_string),
                already_in_launcher: is_catalog_item_in_launcher(seed, existing_apps),
                flatpak_installed,
                system_installed,
            }
        })
        .collect()
}

fn parse_flatpak_search_output(stdout: &str) -> Vec<SystemSearchResult> {
    let mut results = Vec::new();
    for line in stdout.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let cols: Vec<&str> = line.split('\t').map(str::trim).collect();
        if cols.len() < 3 {
            continue;
        }
        let name = cols[0];
        let description = cols[1];
        let app_id = cols[2];
        if validate_flatpak_id(app_id).is_err() || name.is_empty() {
            continue;
        }
        results.push(SystemSearchResult {
            id: app_id.to_string(),
            name: name.to_string(),
            description: description.to_string(),
            backend: "flatpak".to_string(),
            launch_command: format!("flatpak run {app_id}"),
        });
        if results.len() >= MAX_SEARCH_RESULTS {
            break;
        }
    }
    results
}

fn parse_apt_search_output(stdout: &str) -> Vec<SystemSearchResult> {
    let mut results = Vec::new();
    for line in stdout.lines() {
        let Some((pkg, desc)) = line.split_once(" - ") else {
            continue;
        };
        let pkg = pkg.trim();
        if validate_pkg_name(pkg).is_err() {
            continue;
        }
        results.push(SystemSearchResult {
            id: pkg.to_string(),
            name: pkg.to_string(),
            description: desc.trim().to_string(),
            backend: "apt".to_string(),
            launch_command: pkg.to_string(),
        });
        if results.len() >= MAX_SEARCH_RESULTS {
            break;
        }
    }
    results
}

fn parse_dnf_search_output(stdout: &str) -> Vec<SystemSearchResult> {
    let mut results = Vec::new();
    for line in stdout.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('=') {
            continue;
        }
        let Some((pkg_arch, desc)) = trimmed.split_once(" : ") else {
            continue;
        };
        let pkg = pkg_arch.split('.').next().unwrap_or("").trim();
        if validate_pkg_name(pkg).is_err() {
            continue;
        }
        results.push(SystemSearchResult {
            id: pkg.to_string(),
            name: pkg.to_string(),
            description: desc.trim().to_string(),
            backend: "dnf".to_string(),
            launch_command: pkg.to_string(),
        });
        if results.len() >= MAX_SEARCH_RESULTS {
            break;
        }
    }
    results
}

fn parse_pacman_search_output(stdout: &str) -> Vec<SystemSearchResult> {
    let mut results = Vec::new();
    let mut lines = stdout.lines().peekable();
    while let Some(line) = lines.next() {
        if line.starts_with(' ') || line.starts_with('\t') || line.trim().is_empty() {
            continue;
        }
        let header = line.trim();
        let Some(after_slash) = header.split_once('/').map(|(_, r)| r) else {
            continue;
        };
        let pkg = after_slash.split_whitespace().next().unwrap_or("").trim();
        if validate_pkg_name(pkg).is_err() {
            continue;
        }
        let desc = lines
            .peek()
            .filter(|l| l.starts_with(' ') || l.starts_with('\t'))
            .map(|l| l.trim().to_string())
            .unwrap_or_default();
        results.push(SystemSearchResult {
            id: pkg.to_string(),
            name: pkg.to_string(),
            description: desc,
            backend: "pacman".to_string(),
            launch_command: pkg.to_string(),
        });
        if results.len() >= MAX_SEARCH_RESULTS {
            break;
        }
    }
    results
}

fn search_flatpak_only(query: &str) -> Result<Vec<SystemSearchResult>, String> {
    let args = vec![
        "search".to_string(),
        "--columns=name,description,application".to_string(),
        query.to_string(),
    ];
    let (ok, stdout, stderr) = run_bounded_command("flatpak", &args)?;
    if !ok {
        return Err(if stderr.is_empty() {
            "Ricerca Flatpak non riuscita.".to_string()
        } else {
            stderr
        });
    }
    Ok(parse_flatpak_search_output(&stdout))
}

fn search_system_pkg_only(pkg_mgr: &str, query: &str) -> Result<Vec<SystemSearchResult>, String> {
    match pkg_mgr {
        "apt" => {
            let (ok, stdout, stderr) = run_bounded_command(
                "apt-cache",
                &["search".to_string(), query.to_string()],
            )?;
            if !ok {
                return Err(if stderr.is_empty() {
                    "apt-cache search non riuscito.".to_string()
                } else {
                    stderr
                });
            }
            Ok(parse_apt_search_output(&stdout))
        }
        "dnf" => {
            let (ok, stdout, stderr) =
                run_bounded_command("dnf", &["search".to_string(), query.to_string()])?;
            if !ok {
                return Err(if stderr.is_empty() {
                    "dnf search non riuscito.".to_string()
                } else {
                    stderr
                });
            }
            Ok(parse_dnf_search_output(&stdout))
        }
        "pacman" => {
            let (ok, stdout, stderr) =
                run_bounded_command("pacman", &["-Ss".to_string(), query.to_string()])?;
            if !ok {
                return Err(if stderr.is_empty() {
                    "pacman -Ss non riuscito.".to_string()
                } else {
                    stderr
                });
            }
            Ok(parse_pacman_search_output(&stdout))
        }
        other => Err(format!("Gestore pacchetti '{other}' non supportato.")),
    }
}

pub fn search_system_apps_blocking(
    query: &str,
    backend: SearchBackend,
    caps: &InstallerCapabilities,
) -> Result<SystemSearchResponse, String> {
    let valid_query = validate_search_query(query)?;

    if caps.os != "linux" || (!caps.has_flatpak && caps.system_pkg_manager.is_none()) {
        return Ok(SystemSearchResponse {
            results: Vec::new(),
            backend_available: false,
            message: Some(caps.notes.clone()),
        });
    }

    match backend {
        SearchBackend::Flatpak => {
            if !caps.has_flatpak {
                return Ok(SystemSearchResponse {
                    results: Vec::new(),
                    backend_available: false,
                    message: Some("Flatpak non è installato su questo sistema.".to_string()),
                });
            }
            match search_flatpak_only(&valid_query) {
                Ok(results) => Ok(SystemSearchResponse {
                    results,
                    backend_available: true,
                    message: None,
                }),
                Err(err) => Ok(SystemSearchResponse {
                    results: Vec::new(),
                    backend_available: true,
                    message: Some(err),
                }),
            }
        }
        SearchBackend::System => {
            let Some(pkg_mgr) = caps.system_pkg_manager.as_deref() else {
                return Ok(SystemSearchResponse {
                    results: Vec::new(),
                    backend_available: false,
                    message: Some(
                        "Nessun gestore pacchetti di sistema (apt/dnf/pacman) rilevato."
                            .to_string(),
                    ),
                });
            };
            match search_system_pkg_only(pkg_mgr, &valid_query) {
                Ok(results) => Ok(SystemSearchResponse {
                    results,
                    backend_available: true,
                    message: None,
                }),
                Err(err) => Ok(SystemSearchResponse {
                    results: Vec::new(),
                    backend_available: true,
                    message: Some(err),
                }),
            }
        }
        SearchBackend::Auto => {
            let mut combined = Vec::new();
            let mut notes = Vec::new();

            if caps.has_flatpak {
                match search_flatpak_only(&valid_query) {
                    Ok(mut fp_res) => combined.append(&mut fp_res),
                    Err(err) => notes.push(err),
                }
            }

            if combined.len() < MAX_SEARCH_RESULTS {
                if let Some(pkg_mgr) = caps.system_pkg_manager.as_deref() {
                    match search_system_pkg_only(pkg_mgr, &valid_query) {
                        Ok(sys_res) => {
                            let remaining = MAX_SEARCH_RESULTS - combined.len();
                            combined.extend(sys_res.into_iter().take(remaining));
                        }
                        Err(err) => notes.push(err),
                    }
                }
            }

            let message = if combined.is_empty() && !notes.is_empty() {
                Some(notes.join(" | "))
            } else {
                None
            };

            Ok(SystemSearchResponse {
                results: combined,
                backend_available: true,
                message,
            })
        }
    }
}

fn format_install_failure(backend: &str, stderr: &str, stdout: &str) -> String {
    let detail = if !stderr.is_empty() {
        stderr
    } else if !stdout.is_empty() {
        stdout
    } else {
        "comando terminato con errore."
    };

    if backend == "flatpak" {
        let lower = detail.to_ascii_lowercase();
        if lower.contains("flathub")
            && (lower.contains("not found")
                || lower.contains("no remote")
                || lower.contains("remote"))
        {
            return format!(
                "Installazione Flatpak fallita ({detail}). Configura il remote Flathub con: flatpak remote-add --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo"
            );
        }
    }

    format!("Installazione {backend} fallita: {detail}")
}

pub fn install_catalog_app_blocking(
    state: &AppState,
    input: InstallCatalogInput,
) -> Result<InstallResult, String> {
    let seed = CURATED_CATALOG
        .iter()
        .find(|s| s.id == input.catalog_id.trim())
        .ok_or_else(|| format!("Voce catalogo '{}' non trovata.", input.catalog_id))?;

    let caps = state.capabilities();

    match seed.kind {
        CatalogKind::WebPreset => {
            let raw_url = input
                .custom_url
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(seed.default_target);
            let valid_url = validate_app_url(raw_url)?;

            let _guard = state.apps_lock.lock().unwrap_or_else(|e| e.into_inner());
            let (apps, added_app) = add_app_to_path(
                &state.apps_path,
                NewAppInput {
                    name: seed.name.to_string(),
                    description: Some(seed.description.to_string()),
                    icon: seed.icon.to_string(),
                    app_type: AppType::KioskUrl,
                    target: valid_url,
                    user_agent: seed.user_agent.map(str::to_string),
                    accent: Some(seed.accent.to_string()),
                    category: Some(seed.category.to_string()),
                    source: Some("store".to_string()),
                },
            )?;

            Ok(InstallResult {
                apps,
                added_app,
                message: format!("{} aggiunto al launcher!", seed.name),
            })
        }
        CatalogKind::LinuxApp => {
            let installed_flatpaks = list_installed_flatpak_ids(caps.has_flatpak);
            let flatpak_installed = seed
                .flatpak_id
                .map(|fid| installed_flatpaks.contains(fid))
                .unwrap_or(false);
            let native_installed = seed
                .native_binary
                .and_then(find_in_path)
                .map(|_| true)
                .unwrap_or(false);

            let method = input.method.unwrap_or(InstallMethod::Auto);
            let launch_target = match method {
                InstallMethod::WebPreset => {
                    return Err("Metodo 'web_preset' non valido per un'app Linux.".to_string());
                }
                InstallMethod::Flatpak => {
                    let fid = seed.flatpak_id.ok_or_else(|| {
                        format!("{} non dispone di un pacchetto Flatpak nel catalogo.", seed.name)
                    })?;
                    if !flatpak_installed {
                        if caps.os != "linux" || !caps.has_flatpak {
                            return Err(format!(
                                "Flatpak non disponibile su questo host ({}). {}",
                                caps.os, caps.notes
                            ));
                        }
                        let (prog, args) =
                            build_install_command_args("flatpak", fid, is_effective_root(), caps.has_pkexec)?;
                        let (ok, stdout, stderr) = run_bounded_command(&prog, &args)?;
                        if !ok {
                            return Err(format_install_failure("flatpak", &stderr, &stdout));
                        }
                    }
                    format!("flatpak run {fid}")
                }
                InstallMethod::System => {
                    let pkg = seed.system_package.ok_or_else(|| {
                        format!(
                            "{} non ha un pacchetto di sistema configurato; usa Flatpak.",
                            seed.name
                        )
                    })?;
                    if !native_installed {
                        if caps.os != "linux" {
                            return Err(format!(
                                "Installazione pacchetti non disponibile su {}. {}",
                                caps.os, caps.notes
                            ));
                        }
                        let pkg_mgr = caps.system_pkg_manager.as_deref().ok_or_else(|| {
                            "Nessun gestore pacchetti di sistema (apt/dnf/pacman) rilevato."
                                .to_string()
                        })?;
                        let (prog, args) = build_install_command_args(
                            pkg_mgr,
                            pkg,
                            is_effective_root(),
                            caps.has_pkexec,
                        )?;
                        let (ok, stdout, stderr) = run_bounded_command(&prog, &args)?;
                        if !ok {
                            return Err(format_install_failure(pkg_mgr, &stderr, &stdout));
                        }
                    }
                    seed.default_target.to_string()
                }
                InstallMethod::Auto => {
                    if native_installed {
                        seed.default_target.to_string()
                    } else if flatpak_installed {
                        if let Some(fid) = seed.flatpak_id {
                            format!("flatpak run {fid}")
                        } else {
                            seed.default_target.to_string()
                        }
                    } else if caps.os == "linux" && caps.has_flatpak && seed.flatpak_id.is_some() {
                        let fid = seed.flatpak_id.unwrap();
                        let (prog, args) =
                            build_install_command_args("flatpak", fid, is_effective_root(), caps.has_pkexec)?;
                        let (ok, stdout, stderr) = run_bounded_command(&prog, &args)?;
                        if !ok {
                            return Err(format_install_failure("flatpak", &stderr, &stdout));
                        }
                        format!("flatpak run {fid}")
                    } else if caps.os == "linux"
                        && caps.system_pkg_manager.is_some()
                        && (caps.has_pkexec || is_effective_root())
                        && seed.system_package.is_some()
                    {
                        let pkg_mgr = caps.system_pkg_manager.as_deref().unwrap();
                        let pkg = seed.system_package.unwrap();
                        let (prog, args) = build_install_command_args(
                            pkg_mgr,
                            pkg,
                            is_effective_root(),
                            caps.has_pkexec,
                        )?;
                        let (ok, stdout, stderr) = run_bounded_command(&prog, &args)?;
                        if !ok {
                            return Err(format_install_failure(pkg_mgr, &stderr, &stdout));
                        }
                        seed.default_target.to_string()
                    } else {
                        return Err(format!(
                            "Impossibile installare {} automaticamente: {}",
                            seed.name, caps.notes
                        ));
                    }
                }
            };

            let _guard = state.apps_lock.lock().unwrap_or_else(|e| e.into_inner());
            let (apps, added_app) = add_app_to_path(
                &state.apps_path,
                NewAppInput {
                    name: seed.name.to_string(),
                    description: Some(seed.description.to_string()),
                    icon: seed.icon.to_string(),
                    app_type: AppType::Command,
                    target: launch_target,
                    user_agent: None,
                    accent: Some(seed.accent.to_string()),
                    category: Some(seed.category.to_string()),
                    source: Some("store".to_string()),
                },
            )?;

            Ok(InstallResult {
                apps,
                added_app,
                message: format!("{} installato e aggiunto al launcher!", seed.name),
            })
        }
    }
}

pub fn install_system_app_blocking(
    state: &AppState,
    input: InstallSystemAppInput,
) -> Result<InstallResult, String> {
    let caps = state.capabilities();
    if caps.os != "linux" {
        return Err(format!(
            "Installazione pacchetti non disponibile su {}: {}",
            caps.os, caps.notes
        ));
    }

    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err("Il nome dell'applicazione non può essere vuoto.".to_string());
    }

    let backend = input.backend.trim();
    let launch_target = match backend {
        "flatpak" => {
            if !caps.has_flatpak {
                return Err("Flatpak non è disponibile su questo host.".to_string());
            }
            let fid = validate_flatpak_id(&input.id)?;
            let (prog, args) =
                build_install_command_args("flatpak", &fid, is_effective_root(), caps.has_pkexec)?;
            let (ok, stdout, stderr) = run_bounded_command(&prog, &args)?;
            if !ok {
                return Err(format_install_failure("flatpak", &stderr, &stdout));
            }
            format!("flatpak run {fid}")
        }
        "apt" | "dnf" | "pacman" => {
            let pkg = validate_pkg_name(&input.id)?;
            let cmd_token = match input
                .launch_command
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                Some(raw) => validate_launch_command_token(raw)?,
                None => pkg.clone(),
            };

            let (prog, args) =
                build_install_command_args(backend, &pkg, is_effective_root(), caps.has_pkexec)?;
            let (ok, stdout, stderr) = run_bounded_command(&prog, &args)?;
            if !ok {
                return Err(format_install_failure(backend, &stderr, &stdout));
            }
            cmd_token
        }
        other => return Err(format!("Backend '{other}' non supportato.")),
    };

    let _guard = state.apps_lock.lock().unwrap_or_else(|e| e.into_inner());
    let (apps, added_app) = add_app_to_path(
        &state.apps_path,
        NewAppInput {
            name: name.clone(),
            description: input.description,
            icon: "terminal".to_string(),
            app_type: AppType::Command,
            target: launch_target,
            user_agent: None,
            accent: Some("#38BDF8".to_string()),
            category: Some("Linux Apps".to_string()),
            source: Some("store".to_string()),
        },
    )?;

    Ok(InstallResult {
        apps,
        added_app,
        message: format!("{name} installato e aggiunto al launcher!"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::system::build_installer_capabilities;
    use std::env;
    use std::fs;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_apps_path(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = env::temp_dir().join(format!(
            "hometv_catalog_test_{label}_{}_{}",
            std::process::id(),
            nanos
        ));
        fs::create_dir_all(&dir).unwrap();
        dir.join("apps.json")
    }

    #[test]
    fn validate_flatpak_id_and_pkg_name_reject_shell_metacharacters() {
        assert_eq!(validate_flatpak_id("org.videolan.VLC").unwrap(), "org.videolan.VLC");
        assert_eq!(
            validate_flatpak_id("com.github.iwalton3.jellyfin-media-player").unwrap(),
            "com.github.iwalton3.jellyfin-media-player"
        );
        assert!(validate_flatpak_id("vlc").is_err()); // missing '.'
        assert!(validate_flatpak_id("org.foo..bar").is_err());
        assert!(validate_flatpak_id("org.foo.bar; rm -rf /").is_err());
        assert!(validate_flatpak_id("$(whoami).app").is_err());

        assert_eq!(validate_pkg_name("vlc").unwrap(), "vlc");
        assert_eq!(validate_pkg_name("jellyfin-media-player").unwrap(), "jellyfin-media-player");
        assert_eq!(validate_pkg_name("g++").unwrap(), "g++");
        assert!(validate_pkg_name("VLC").is_err()); // uppercase rejected
        assert!(validate_pkg_name("vlc && id").is_err());
        assert!(validate_pkg_name("vlc|cat").is_err());
        assert!(validate_pkg_name("foo..bar").is_err());
    }

    #[test]
    fn validate_search_query_and_launch_token_enforce_bounds() {
        assert_eq!(validate_search_query("  kodi media_1-2.0 ").unwrap(), "kodi media_1-2.0");
        assert!(validate_search_query("a").is_err());
        assert!(validate_search_query(&"a".repeat(65)).is_err());
        assert!(validate_search_query("kodi;ls").is_err());
        assert!(validate_search_query("kodi$(id)").is_err());
        assert!(validate_search_query("--version").is_err());
        assert!(validate_search_query("-c evil.conf foo").is_err());
        assert!(validate_search_query("foo --bar").is_err());

        assert_eq!(validate_launch_command_token("vlc").unwrap(), "vlc");
        assert_eq!(
            validate_launch_command_token("/usr/bin/kodi").unwrap(),
            "/usr/bin/kodi"
        );
        assert!(validate_launch_command_token("vlc --kiosk; id").is_err());
        assert!(validate_launch_command_token("../evil").is_err());
    }

    #[test]
    fn build_install_command_args_produces_exact_shell_free_argv() {
        assert_eq!(
            build_install_command_args("flatpak", "tv.kodi.Kodi", false, false).unwrap(),
            (
                "flatpak".to_string(),
                vec![
                    "install".to_string(),
                    "-y".to_string(),
                    "--noninteractive".to_string(),
                    "flathub".to_string(),
                    "tv.kodi.Kodi".to_string(),
                ]
            )
        );

        assert_eq!(
            build_install_command_args("apt", "vlc", false, true).unwrap(),
            (
                "pkexec".to_string(),
                vec![
                    "env".to_string(),
                    "DEBIAN_FRONTEND=noninteractive".to_string(),
                    "apt-get".to_string(),
                    "install".to_string(),
                    "-y".to_string(),
                    "vlc".to_string(),
                ]
            )
        );

        assert_eq!(
            build_install_command_args("dnf", "mpv", false, true).unwrap(),
            (
                "pkexec".to_string(),
                vec![
                    "dnf".to_string(),
                    "install".to_string(),
                    "-y".to_string(),
                    "mpv".to_string(),
                ]
            )
        );

        assert_eq!(
            build_install_command_args("pacman", "kodi", true, false).unwrap(),
            (
                "pacman".to_string(),
                vec![
                    "-S".to_string(),
                    "--noconfirm".to_string(),
                    "kodi".to_string(),
                ]
            )
        );

        // Missing pkexec without root must error cleanly
        assert!(build_install_command_args("apt", "vlc", false, false).is_err());
    }

    #[test]
    fn install_catalog_app_handles_web_preset_and_graceful_unavailable_linux_host() {
        let apps_path = make_temp_apps_path("install");
        let state = AppState::new(apps_path.clone());
        let _ = state.capabilities_cache.set(build_installer_capabilities(
            "macos", false, false, false, None,
        ));

        // Web preset succeeds even on macOS without Linux package managers
        let res = install_catalog_app_blocking(
            &state,
            InstallCatalogInput {
                catalog_id: "home-assistant".to_string(),
                method: Some(InstallMethod::WebPreset),
                custom_url: Some("http://192.168.1.40:8123".to_string()),
            },
        )
        .expect("web preset install succeeds");
        assert_eq!(res.added_app.target, "http://192.168.1.40:8123");
        assert_eq!(res.added_app.source.as_deref(), Some("store"));

        // Invalid custom URL fails cleanly
        let bad_url = install_catalog_app_blocking(
            &state,
            InstallCatalogInput {
                catalog_id: "plex".to_string(),
                method: None,
                custom_url: Some("file:///etc/passwd".to_string()),
            },
        );
        assert!(bad_url.is_err());

        // Linux app fails gracefully when host lacks tools / non-Linux
        let linux_err = install_catalog_app_blocking(
            &state,
            InstallCatalogInput {
                catalog_id: "kodi".to_string(),
                method: Some(InstallMethod::Flatpak),
                custom_url: None,
            },
        );
        assert!(linux_err.is_err());

        let _ = fs::remove_dir_all(apps_path.parent().unwrap());
    }

    #[test]
    fn parse_search_outputs_extract_valid_entries_only() {
        let fp = parse_flatpak_search_output(
            "Kodi\tUltimate entertainment center\ttv.kodi.Kodi\nBad\tEvil\tno_dot\n",
        );
        assert_eq!(fp.len(), 1);
        assert_eq!(fp[0].id, "tv.kodi.Kodi");
        assert_eq!(fp[0].launch_command, "flatpak run tv.kodi.Kodi");

        let apt = parse_apt_search_output("vlc - multimedia player and streamer\nINVALID - bad\n");
        assert_eq!(apt.len(), 1);
        assert_eq!(apt[0].id, "vlc");
        assert_eq!(apt[0].backend, "apt");

        let dnf = parse_dnf_search_output("==== Name Exactly Matched: mpv ====\nmpv.x86_64 : Movie player playing most video formats\n");
        assert_eq!(dnf.len(), 1);
        assert_eq!(dnf[0].id, "mpv");
        assert_eq!(dnf[0].backend, "dnf");

        let pacman = parse_pacman_search_output("extra/kodi 21.0-1\n    A software media player and entertainment hub\n");
        assert_eq!(pacman.len(), 1);
        assert_eq!(pacman[0].id, "kodi");
        assert_eq!(pacman[0].backend, "pacman");
        assert_eq!(
            pacman[0].description,
            "A software media player and entertainment hub"
        );
    }

    #[test]
    fn search_and_install_system_app_gracefully_handle_unavailable_host() {
        let caps = build_installer_capabilities("macos", false, false, false, None);
        let search_resp =
            search_system_apps_blocking("kodi", SearchBackend::Auto, &caps).expect("ok");
        assert!(!search_resp.backend_available);
        assert!(search_resp.results.is_empty());

        let apps_path = make_temp_apps_path("sys_err");
        let state = AppState::new(apps_path.clone());
        let _ = state.capabilities_cache.set(caps);
        let err = install_system_app_blocking(
            &state,
            InstallSystemAppInput {
                id: "tv.kodi.Kodi".to_string(),
                name: "Kodi".to_string(),
                description: None,
                backend: "flatpak".to_string(),
                launch_command: None,
            },
        );
        assert!(err.is_err());

        let _ = fs::remove_dir_all(apps_path.parent().unwrap());
    }

    #[test]
    fn emby_is_not_marked_in_launcher_when_only_jellyfin_is_present() {
        let caps = build_installer_capabilities("macos", false, false, false, None);
        let items = build_catalog_items(&crate::apps::default_presets(), &caps);

        let jellyfin = items.iter().find(|i| i.id == "jellyfin").unwrap();
        let emby = items.iter().find(|i| i.id == "emby").unwrap();
        let jmp = items.iter().find(|i| i.id == "jellyfin-media-player").unwrap();

        assert!(jellyfin.already_in_launcher);
        assert!(!emby.already_in_launcher);
        assert!(!jmp.already_in_launcher);
    }

    #[test]
    fn run_bounded_command_drains_large_output_without_sigpipe() {
        let (ok, stdout, stderr) = run_bounded_command(
            "awk",
            &["BEGIN { for (i=0; i<65536; i++) printf \"a\" }".to_string()],
        )
        .expect("awk executes");

        assert!(ok, "process must exit 0 without SIGPIPE (stderr={stderr})");
        assert!(stderr.is_empty());
        assert_eq!(stdout.len(), MAX_OUTPUT_BYTES as usize);
        assert!(stdout.bytes().all(|b| b == b'a'));
    }
}
