import { invoke } from "@tauri-apps/api/core";
import {
  AppEntry,
  AppSettings,
  CatalogItem,
  DEFAULT_PRESETS,
  DEFAULT_SETTINGS,
  DesktopAppEntry,
  DesktopImportInput,
  InstallCatalogInput,
  InstallerCapabilities,
  InstallResult,
  InstallSystemAppInput,
  NewAppInput,
  SearchBackend,
  SMART_TV_USER_AGENT,
  SystemSearchResponse,
  SystemStatus,
} from "../types";

const STORAGE_KEY = "hometv_apps_fallback";
const SETTINGS_STORAGE_KEY = "hometv_settings_fallback";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function readFallbackApps(): AppEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(DEFAULT_PRESETS));
      return DEFAULT_PRESETS;
    }
    const parsed = JSON.parse(raw) as AppEntry[];
    if (!Array.isArray(parsed) || parsed.length === 0) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(DEFAULT_PRESETS));
      return DEFAULT_PRESETS;
    }
    return parsed;
  } catch {
    return DEFAULT_PRESETS;
  }
}

function writeFallbackApps(apps: AppEntry[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(apps));
}

function slugifyId(name: string, existing: AppEntry[]): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "app";
  if (!existing.some((a) => a.id === base)) {
    return base;
  }
  let counter = 2;
  while (existing.some((a) => a.id === `${base}-${counter}`)) {
    counter += 1;
  }
  return `${base}-${counter}`;
}

function validatePreviewHttpUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) {
    throw new Error("Inserisci un URL valido.");
  }
  if (/[\s\u0000-\u001f]/.test(trimmed)) {
    throw new Error("L'URL non può contenere spazi o caratteri di controllo.");
  }
  if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) {
    throw new Error("L'URL deve iniziare con http:// o https://");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Inserisci un URL HTTP/HTTPS valido con hostname.");
  }
  if (
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    !parsed.hostname ||
    parsed.hostname.trim().length === 0
  ) {
    throw new Error("Inserisci un URL HTTP/HTTPS valido con hostname.");
  }
  return trimmed;
}

const PREVIEW_CATALOG: Omit<
  CatalogItem,
  "already_in_launcher" | "flatpak_installed" | "system_installed"
>[] = [
  // TV Web App Presets
  {
    id: "jellyfin",
    name: "Jellyfin",
    description:
      "Media server open-source per film, serie TV, foto e musica locale.",
    category: "Media",
    kind: "web_preset",
    icon: "jellyfin",
    accent: "#00A4DC",
    target: "http://localhost:8096",
  },
  {
    id: "plex",
    name: "Plex",
    description:
      "Client web TV per accedere alla tua libreria multimediale Plex in rete locale.",
    category: "Media",
    kind: "web_preset",
    icon: "film",
    accent: "#E5A00D",
    target: "http://localhost:32400",
  },
  {
    id: "emby",
    name: "Emby",
    description:
      "Interfaccia web Emby per streaming domestico su TV e proiettori.",
    category: "Media",
    kind: "web_preset",
    icon: "tv",
    accent: "#52B54B",
    target: "http://localhost:8096",
  },
  {
    id: "youtube-tv",
    name: "YouTube TV",
    description:
      "Interfaccia Smart TV ottimizzata per telecomando, tastiera e controller.",
    category: "TV & Streaming",
    kind: "web_preset",
    icon: "youtube",
    accent: "#FF2438",
    target: "https://www.youtube.com/tv",
    user_agent: SMART_TV_USER_AGENT,
  },
  {
    id: "twitch-tv",
    name: "Twitch",
    description: "Dirette streaming, esports e canali live a schermo intero.",
    category: "TV & Streaming",
    kind: "web_preset",
    icon: "tv",
    accent: "#9146FF",
    target: "https://www.twitch.tv",
  },
  {
    id: "casaos",
    name: "CasaOS",
    description:
      "Dashboard del tuo home server per gestire container Docker e storage.",
    category: "Home Server",
    kind: "web_preset",
    icon: "casaos",
    accent: "#2496ED",
    target: "http://localhost",
  },
  {
    id: "home-assistant",
    name: "Home Assistant",
    description:
      "Domotica locale, luci, sensori e automazioni della casa sulla TV.",
    category: "Home Server",
    kind: "web_preset",
    icon: "server",
    accent: "#18BCF2",
    target: "http://localhost:8123",
  },
  {
    id: "immich",
    name: "Immich",
    description:
      "Galleria foto e video self-hosted ad alte prestazioni per la famiglia.",
    category: "Media",
    kind: "web_preset",
    icon: "film",
    accent: "#4250AF",
    target: "http://localhost:2283",
  },
  {
    id: "navidrome",
    name: "Navidrome",
    description:
      "Server musicale personale compatibile Subsonic leggero e veloce.",
    category: "Media",
    kind: "web_preset",
    icon: "music",
    accent: "#EC4899",
    target: "http://localhost:4533",
  },
  {
    id: "nextcloud",
    name: "Nextcloud",
    description:
      "Cloud privato domestico per file, calendario, note e documenti.",
    category: "Home Server",
    kind: "web_preset",
    icon: "globe",
    accent: "#0082C9",
    target: "http://localhost:8080",
  },
  // Linux Native Apps
  {
    id: "kodi",
    name: "Kodi",
    description:
      "Media center HTPC completo per video, musica, IPTV e add-on locali.",
    category: "Media",
    kind: "linux_app",
    icon: "tv",
    accent: "#17B2E7",
    target: "kodi",
    flatpak_id: "tv.kodi.Kodi",
    system_package: "kodi",
  },
  {
    id: "jellyfin-media-player",
    name: "Jellyfin Media Player",
    description:
      "Client nativo con decodifica hardware MPV per riproduzione 4K fluida.",
    category: "Media",
    kind: "linux_app",
    icon: "jellyfin",
    accent: "#00A4DC",
    target: "jellyfin-media-player",
    flatpak_id: "com.github.iwalton3.jellyfin-media-player",
  },
  {
    id: "vlc",
    name: "VLC Media Player",
    description:
      "Lettore multimediale universale per file locali, dischi e flussi di rete.",
    category: "Media",
    kind: "linux_app",
    icon: "film",
    accent: "#FF8800",
    target: "vlc",
    flatpak_id: "org.videolan.VLC",
    system_package: "vlc",
  },
  {
    id: "mpv",
    name: "MPV Player",
    description:
      "Lettore video minimalista e leggerissimo ideale per PC con poca RAM.",
    category: "Media",
    kind: "linux_app",
    icon: "film",
    accent: "#8B5CF6",
    target: "mpv",
    flatpak_id: "io.mpv.Mpv",
    system_package: "mpv",
  },
  {
    id: "moonlight",
    name: "Moonlight",
    description:
      "Streaming di giochi dal tuo PC principale al salotto a bassa latenza.",
    category: "Giochi",
    kind: "linux_app",
    icon: "gamepad",
    accent: "#38BDF8",
    target: "moonlight",
    flatpak_id: "com.moonlight_stream.Moonlight",
  },
  {
    id: "retroarch",
    name: "RetroArch",
    description:
      "Frontend multi-console con supporto controller pronto per il salotto.",
    category: "Giochi",
    kind: "linux_app",
    icon: "gamepad",
    accent: "#10B981",
    target: "retroarch",
    flatpak_id: "org.libretro.RetroArch",
    system_package: "retroarch",
  },
  {
    id: "steam",
    name: "Steam",
    description:
      "Libreria giochi PC e modalità Big Picture per telecomando/gamepad.",
    category: "Giochi",
    kind: "linux_app",
    icon: "gamepad",
    accent: "#1B2838",
    target: "steam",
    flatpak_id: "com.valvesoftware.Steam",
    system_package: "steam",
  },
  {
    id: "spotify",
    name: "Spotify",
    description:
      "Streaming musicale e podcast controllabile dal divano via Connect.",
    category: "TV & Streaming",
    kind: "linux_app",
    icon: "music",
    accent: "#1DB954",
    target: "flatpak run com.spotify.Client",
    flatpak_id: "com.spotify.Client",
  },
  {
    id: "firefox",
    name: "Firefox",
    description:
      "Browser web indipendente per navigare e aprire portali streaming.",
    category: "Utility",
    kind: "linux_app",
    icon: "globe",
    accent: "#FF7139",
    target: "firefox",
    flatpak_id: "org.mozilla.firefox",
    system_package: "firefox",
  },
  {
    id: "qbittorrent",
    name: "qBittorrent",
    description:
      "Client BitTorrent leggero per gestire i download sul tuo home server.",
    category: "Home Server",
    kind: "linux_app",
    icon: "server",
    accent: "#2F67BA",
    target: "qbittorrent",
    flatpak_id: "org.qbittorrent.qBittorrent",
    system_package: "qbittorrent",
  },
];

export async function getApps(): Promise<AppEntry[]> {
  if (isTauriRuntime()) {
    return invoke<AppEntry[]>("get_apps");
  }
  return readFallbackApps();
}

export async function addApp(newApp: NewAppInput): Promise<AppEntry[]> {
  if (isTauriRuntime()) {
    return invoke<AppEntry[]>("add_app", { newApp });
  }
  const current = readFallbackApps();
  const target =
    newApp.type === "kiosk_url"
      ? validatePreviewHttpUrl(newApp.target)
      : newApp.target.trim();
  if (!target) {
    throw new Error("Inserisci un target valido.");
  }
  const updated: AppEntry[] = [
    ...current,
    {
      ...newApp,
      target,
      id: slugifyId(newApp.name, current),
      source: newApp.source ?? "manual",
    },
  ];
  writeFallbackApps(updated);
  return updated;
}

export async function deleteApp(id: string): Promise<AppEntry[]> {
  if (isTauriRuntime()) {
    return invoke<AppEntry[]>("delete_app", { id });
  }
  const updated = readFallbackApps().filter((a) => a.id !== id);
  writeFallbackApps(updated);
  return updated;
}

export async function launchApp(entry: AppEntry): Promise<string> {
  if (isTauriRuntime()) {
    return invoke<string>("launch_app", { entry });
  }
  if (entry.type === "kiosk_url") {
    window.open(entry.target, "_blank", "noopener,noreferrer");
    return `Anteprima browser: apertura di ${entry.name}`;
  }
  return `Modalità anteprima: comando '${entry.target}' eseguibile in Tauri.`;
}

export async function checkSystemStatus(): Promise<SystemStatus> {
  if (isTauriRuntime()) {
    return invoke<SystemStatus>("check_system_status");
  }
  return {
    network_online: navigator.onLine,
    casaos_online: false,
    config_path: "~/.config/com.hometv.launcher/apps.json",
  };
}

export async function toggleFullscreen(): Promise<boolean> {
  if (isTauriRuntime()) {
    return invoke<boolean>("toggle_fullscreen");
  }
  if (!document.fullscreenElement) {
    await document.documentElement.requestFullscreen?.();
    return true;
  }
  await document.exitFullscreen?.();
  return false;
}

export async function getInstallerCapabilities(): Promise<InstallerCapabilities> {
  if (isTauriRuntime()) {
    return invoke<InstallerCapabilities>("get_installer_capabilities");
  }
  return {
    os: "browser-preview",
    has_flatpak: false,
    has_pkexec: false,
    system_pkg_manager: null,
    can_install_linux_apps: false,
    notes:
      "Anteprima browser: installazione pacchetti Linux disponibile nell'app desktop Tauri su Linux.",
  };
}

export async function getAppCatalog(): Promise<CatalogItem[]> {
  if (isTauriRuntime()) {
    return invoke<CatalogItem[]>("get_app_catalog");
  }
  const installed = readFallbackApps();
  return PREVIEW_CATALOG.map((item) => {
    const alreadyInLauncher = installed.some((app) => {
      if (
        app.id === item.id ||
        (app.id.startsWith(`${item.id}-`) &&
          /^\d+$/.test(app.id.slice(item.id.length + 1))) ||
        app.name.toLowerCase() === item.name.toLowerCase()
      ) {
        return true;
      }
      if (item.kind === "linux_app" && item.flatpak_id) {
        const flatpakCmd = `flatpak run ${item.flatpak_id}`.toLowerCase();
        if (app.target.trim().toLowerCase() === flatpakCmd) {
          return true;
        }
      }
      return false;
    });
    return {
      ...item,
      already_in_launcher: alreadyInLauncher,
      flatpak_installed: false,
      system_installed: false,
    };
  });
}

export async function searchSystemApps(
  query: string,
  backend?: SearchBackend
): Promise<SystemSearchResponse> {
  if (isTauriRuntime()) {
    return invoke<SystemSearchResponse>("search_system_apps", {
      query,
      backend,
    });
  }
  return {
    results: [],
    backend_available: false,
    message:
      "Ricerca pacchetti di sistema disponibile su Linux in modalità desktop.",
  };
}

export async function installCatalogApp(
  input: InstallCatalogInput
): Promise<InstallResult> {
  if (isTauriRuntime()) {
    return invoke<InstallResult>("install_catalog_app", { input });
  }
  const item = PREVIEW_CATALOG.find((c) => c.id === input.catalog_id);
  if (!item) {
    throw new Error(`App '${input.catalog_id}' non trovata nel catalogo.`);
  }
  if (item.kind !== "web_preset") {
    throw new Error(
      `Anteprima browser: l'installazione di '${item.name}' richiede l'app desktop HomeTV su Linux (Flatpak o gestore pacchetti).`
    );
  }
  const target = validatePreviewHttpUrl(input.custom_url || item.target);
  const current = readFallbackApps();
  const addedApp: AppEntry = {
    id: slugifyId(item.name, current),
    name: item.name,
    description: item.description,
    icon: item.icon,
    type: "kiosk_url",
    target,
    user_agent: item.user_agent,
    accent: item.accent,
    category: item.category,
    source: "store",
  };
  const apps = [...current, addedApp];
  writeFallbackApps(apps);
  return {
    apps,
    added_app: addedApp,
    message: `Aggiunta '${item.name}' al launcher.`,
  };
}

export async function installSystemApp(
  input: InstallSystemAppInput
): Promise<InstallResult> {
  if (isTauriRuntime()) {
    return invoke<InstallResult>("install_system_app", { input });
  }
  throw new Error(
    `Anteprima browser: l'installazione di '${input.name}' richiede l'app desktop HomeTV su Linux.`
  );
}

export async function discoverDesktopApps(): Promise<DesktopAppEntry[]> {
  if (isTauriRuntime()) {
    return invoke<DesktopAppEntry[]>("discover_desktop_apps");
  }
  return [];
}

export async function importDesktopApp(
  input: DesktopImportInput
): Promise<AppEntry[]> {
  if (isTauriRuntime()) {
    return invoke<AppEntry[]>("import_desktop_app", { input });
  }
  const current = readFallbackApps();
  const added: AppEntry = {
    id: slugifyId(input.name, current),
    name: input.name,
    description: input.description,
    icon: input.icon || "terminal",
    type: "command",
    target: input.exec_cmd,
    accent: input.accent || "#38BDF8",
    category: "Linux Apps",
    source: "desktop",
  };
  const updated = [...current, added];
  writeFallbackApps(updated);
  return updated;
}

export async function getSettings(): Promise<AppSettings> {
  if (isTauriRuntime()) {
    return invoke<AppSettings>("get_settings");
  }
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<AppSettings>) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export async function saveSettings(settings: AppSettings): Promise<AppSettings> {
  if (isTauriRuntime()) {
    return invoke<AppSettings>("save_settings", { settings });
  }
  localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  return settings;
}
