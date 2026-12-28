import { invoke } from "@tauri-apps/api/core";
import {
  AppEntry,
  AppSettings,
  AudioState,
  CasaActionResult,
  CasaAppAction,
  CasaAppItem,
  CasaConnectionConfigInput,
  CasaConnectionStatus,
  CasaConnectionTestResult,
  CasaDiskInfo,
  CasaNetInterface,
  CasaOverview,
  CasaPortInfo,
  CasaServiceStatus,
  CatalogItem,
  DEFAULT_PRESETS,
  DEFAULT_SETTINGS,
  DesktopAppEntry,
  DesktopImportInput,
  DesktopIntegrationResult,
  DesktopIntegrationStatus,
  DiagnosticCheck,
  DisplayState,
  InstallCatalogInput,
  InstallerCapabilities,
  InstallResult,
  InstallSystemAppInput,
  JellyfinShelfData,
  LanInfo,
  MediaDiscoveryResult,
  MediaPipelineSnapshot,
  NewAppInput,
  NowPlayingState,
  OverlayShowEvent,
  PowerAction,
  PowerActionResult,
  RecentAppEntry,
  RemoteServerStatus,
  RunningAppEntry,
  SearchBackend,
  SettingsBackup,
  SettingsBackupImportResult,
  SMART_TV_USER_AGENT,
  SystemDiagnostics,
  SystemInsights,
  SystemSearchResponse,
  SystemStatus,
  UpdateInfo,
  UpdateInstallResult,
} from "../types";

const STORAGE_KEY = "hometv_apps_fallback";
const SETTINGS_STORAGE_KEY = "hometv_settings_fallback";
const RECENT_APPS_STORAGE_KEY = "hometv_recent_apps";
const CASAOS_MOCK_APPS_KEY = "hometv_casaos_mock_apps_v1";
const PREVIEW_MOCKS_STORAGE_KEY = "hometv_preview_mocks";
const MAX_RECENT_APPS = 8;
const MAX_BACKUP_BYTES = 8 * 1024 * 1024;
const MAX_CUSTOM_WALLPAPER_LEN = 6 * 1024 * 1024;

export interface PreviewMockOverrides {
  ramPercent?: number;
  ramUsedMb?: number;
  ramTotalMb?: number;
  updateVersion?: string | null;
  gamepadConnected?: boolean;
  gamepadName?: string;
  desktopIntegration?: Partial<DesktopIntegrationStatus>;
  runningApps?: RunningAppEntry[];
}

export function getPreviewMockOverrides(): PreviewMockOverrides {
  if (typeof window === "undefined" || isTauriRuntime()) {
    return {};
  }

  const out: PreviewMockOverrides = {};
  try {
    const raw = localStorage.getItem(PREVIEW_MOCKS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PreviewMockOverrides;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        if (typeof parsed.ramPercent === "number" && Number.isFinite(parsed.ramPercent)) {
          out.ramPercent = parsed.ramPercent;
        }
        if (typeof parsed.ramUsedMb === "number" && Number.isFinite(parsed.ramUsedMb)) {
          out.ramUsedMb = parsed.ramUsedMb;
        }
        if (typeof parsed.ramTotalMb === "number" && Number.isFinite(parsed.ramTotalMb)) {
          out.ramTotalMb = parsed.ramTotalMb;
        }
        if (parsed.updateVersion === null || typeof parsed.updateVersion === "string") {
          out.updateVersion = parsed.updateVersion;
        }
        if (typeof parsed.gamepadConnected === "boolean") {
          out.gamepadConnected = parsed.gamepadConnected;
        }
        if (typeof parsed.gamepadName === "string") {
          out.gamepadName = parsed.gamepadName;
        }
        if (
          parsed.desktopIntegration &&
          typeof parsed.desktopIntegration === "object" &&
          !Array.isArray(parsed.desktopIntegration)
        ) {
          out.desktopIntegration = parsed.desktopIntegration;
        }
        if (Array.isArray(parsed.runningApps)) {
          out.runningApps = parsed.runningApps;
        }
      }
    }
  } catch {
    // Ignore malformed localStorage preview overrides
  }

  try {
    const params = new URLSearchParams(window.location.search);
    const mockAll = params.get("mockAll") || params.get("previewMocks");
    if (mockAll === "1" || mockAll === "true") {
      if (out.ramPercent === undefined) out.ramPercent = 91;
      if (out.ramTotalMb === undefined) out.ramTotalMb = 3072;
      if (out.updateVersion === undefined) out.updateVersion = "1.2.0";
      if (out.gamepadConnected === undefined) out.gamepadConnected = true;
    }

    const mockRam = params.get("mockRam");
    if (mockRam !== null) {
      const parsedRam = Number(mockRam);
      if (Number.isFinite(parsedRam) && parsedRam >= 0 && parsedRam <= 100) {
        out.ramPercent = parsedRam;
      }
    } else if (params.get("mockRamWarning") === "1") {
      out.ramPercent = 91;
      if (out.ramTotalMb === undefined) out.ramTotalMb = 3072;
    }

    const mockUpdate = params.get("mockUpdate");
    if (mockUpdate !== null) {
      out.updateVersion =
        mockUpdate === "none" || mockUpdate === "0" || mockUpdate === "false"
          ? null
          : mockUpdate;
    }

    const mockGamepad = params.get("mockGamepad");
    if (mockGamepad !== null) {
      if (mockGamepad === "0" || mockGamepad === "false") {
        out.gamepadConnected = false;
      } else {
        out.gamepadConnected = true;
        if (mockGamepad !== "1" && mockGamepad !== "true" && mockGamepad.trim()) {
          out.gamepadName = mockGamepad.trim();
        }
      }
    }

    const mockRunning = params.get("mockRunningApps");
    if (mockRunning === "none" || mockRunning === "empty") {
      out.runningApps = [];
    }

    const mockDesktop = params.get("mockDesktopStatus");
    if (mockDesktop === "missing") {
      out.desktopIntegration = {
        ...out.desktopIntegration,
        openbox_shortcuts_installed: false,
        watchdog_installed: false,
        autostart_configured: false,
        has_wmctrl: false,
        has_xdotool: false,
        has_curl: false,
        has_pactl: false,
        has_amixer: false,
        has_x11_display: false,
      };
    } else if (mockDesktop === "installed") {
      out.desktopIntegration = {
        ...out.desktopIntegration,
        openbox_shortcuts_installed: true,
        watchdog_installed: true,
        autostart_configured: true,
        has_wmctrl: true,
        has_xdotool: true,
        has_curl: true,
        has_pactl: true,
        has_amixer: true,
        has_x11_display: true,
      };
    }
  } catch {
    // Ignore URLSearchParams errors
  }

  return out;
}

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
  const settings = readFallbackSettings();
  const mode = determineMockConnectionMode(
    settings.casaos_host,
    settings.casaos_token
  );
  return {
    network_online: navigator.onLine,
    casaos_online: navigator.onLine && mode !== "offline",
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

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.round(value)));
}

function asBool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function dedupeStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function isValidIpv4(ip: string): boolean {
  const parts = ip.split(".");
  if (parts.length !== 4) return false;
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return false;
    if (Number(part) > 255) return false;
  }
  return true;
}

function isValidIpv6(addr: string): boolean {
  if (!addr.includes(":") || addr.includes(":::")) return false;
  const doubleColonParts = addr.split("::");
  if (doubleColonParts.length > 2) return false;

  const isHexGroup = (g: string) => /^[0-9a-fA-F]{1,4}$/.test(g);

  if (doubleColonParts.length === 2) {
    const leftGroups =
      doubleColonParts[0] === "" ? [] : doubleColonParts[0].split(":");
    const rightGroups =
      doubleColonParts[1] === "" ? [] : doubleColonParts[1].split(":");

    for (const g of leftGroups) {
      if (!isHexGroup(g)) return false;
    }

    let rightGroupCount = 0;
    for (let i = 0; i < rightGroups.length; i += 1) {
      const g = rightGroups[i];
      if (i === rightGroups.length - 1 && g.includes(".")) {
        if (!isValidIpv4(g)) return false;
        rightGroupCount += 2;
      } else {
        if (!isHexGroup(g)) return false;
        rightGroupCount += 1;
      }
    }

    return leftGroups.length + rightGroupCount < 8;
  }

  const groups = addr.split(":");
  let totalGroups = 0;
  for (let i = 0; i < groups.length; i += 1) {
    const g = groups[i];
    if (i === groups.length - 1 && g.includes(".")) {
      if (!isValidIpv4(g)) return false;
      totalGroups += 2;
    } else {
      if (!isHexGroup(g)) return false;
      totalGroups += 1;
    }
  }
  return totalGroups === 8;
}

function isValidIpv6OrZone(candidate: string): boolean {
  const pctIdx = candidate.indexOf("%");
  if (pctIdx !== -1) {
    const zone = candidate.slice(pctIdx + 1);
    if (!zone) return false;
  }
  const ipPart = pctIdx !== -1 ? candidate.slice(0, pctIdx) : candidate;
  return isValidIpv6(ipPart);
}

function normalizeCasaosPort(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_SETTINGS.casaos_port;
  }
  const rounded = Math.round(value);
  if (rounded <= 0) {
    return DEFAULT_SETTINGS.casaos_port;
  }
  return Math.min(65535, rounded);
}

export function normalizeCasaosHost(raw: unknown): string {
  if (typeof raw !== "string") {
    return DEFAULT_SETTINGS.casaos_host;
  }
  const trimmed = raw.trim();
  if (!trimmed || /[\s\u0000-\u001f\u007f"'\\]/.test(trimmed)) {
    return DEFAULT_SETTINGS.casaos_host;
  }

  // Strip accidental http:// or https:// scheme (case-insensitive)
  const lower = trimmed.toLowerCase();
  const withoutScheme = lower.startsWith("http://")
    ? trimmed.slice(7)
    : lower.startsWith("https://")
      ? trimmed.slice(8)
      : trimmed;

  // Extract authority before /, ?, #
  const authority = withoutScheme.split(/[/?#]/, 1)[0] ?? "";
  if (!authority || authority.includes("@")) {
    return DEFAULT_SETTINGS.casaos_host;
  }

  let hostCandidate: string;
  if (authority.startsWith("[")) {
    const closeIdx = authority.indexOf("]");
    if (closeIdx === -1) {
      return DEFAULT_SETTINGS.casaos_host;
    }
    const inner = authority.slice(1, closeIdx);
    const afterClose = authority.slice(closeIdx + 1);
    if (afterClose.length > 0) {
      if (!afterClose.startsWith(":")) {
        return DEFAULT_SETTINGS.casaos_host;
      }
      const portStr = afterClose.slice(1);
      if (
        portStr.length === 0 ||
        !/^\d+$/.test(portStr) ||
        Number(portStr) > 65535
      ) {
        return DEFAULT_SETTINGS.casaos_host;
      }
    }
    if (!inner || !isValidIpv6OrZone(inner)) {
      return DEFAULT_SETTINGS.casaos_host;
    }
    return inner;
  } else if (isValidIpv6OrZone(authority)) {
    return authority;
  } else {
    const lastColon = authority.lastIndexOf(":");
    if (lastColon !== -1) {
      const h = authority.slice(0, lastColon);
      const p = authority.slice(lastColon + 1);
      if (!h || h.includes(":")) {
        return DEFAULT_SETTINGS.casaos_host;
      }
      if (p.length > 0 && (!/^\d+$/.test(p) || Number(p) > 65535)) {
        return DEFAULT_SETTINGS.casaos_host;
      }
      hostCandidate = h;
    } else {
      hostCandidate = authority;
    }
  }

  if (
    !hostCandidate ||
    hostCandidate.length > 253 ||
    /[\[\]:]/.test(hostCandidate) ||
    hostCandidate.startsWith(".") ||
    hostCandidate === ".."
  ) {
    return DEFAULT_SETTINGS.casaos_host;
  }

  return hostCandidate;
}

export function formatHostPort(host: string, port: number): string {
  const normalized = normalizeCasaosHost(host);
  const safePort = normalizeCasaosPort(port);
  return normalized.includes(":")
    ? `[${normalized}]:${safePort}`
    : `${normalized}:${safePort}`;
}

function buildCasaosServerUrl(
  host: string,
  port: number,
  useHttps: boolean
): string {
  const scheme = useHttps ? "https" : "http";
  const normalized = normalizeCasaosHost(host);
  const safePort = normalizeCasaosPort(port);
  const defaultPort = useHttps ? 443 : 80;
  if (safePort === defaultPort) {
    return normalized.includes(":")
      ? `${scheme}://[${normalized}]`
      : `${scheme}://${normalized}`;
  }
  return `${scheme}://${formatHostPort(normalized, safePort)}`;
}

export function applyAppOrderAndVisibility(
  apps: AppEntry[],
  appOrder: string[],
  hiddenAppIds: string[]
): AppEntry[] {
  const hiddenSet = new Set(hiddenAppIds);
  const visibleApps = apps.filter((app) => !hiddenSet.has(app.id));
  if (appOrder.length === 0) {
    return visibleApps;
  }
  const byId = new Map<string, AppEntry>();
  for (const app of visibleApps) {
    byId.set(app.id, app);
  }
  const ordered: AppEntry[] = [];
  const placed = new Set<string>();
  for (const id of appOrder) {
    if (placed.has(id)) continue;
    const match = byId.get(id);
    if (match) {
      ordered.push(match);
      placed.add(id);
    }
  }
  for (const app of visibleApps) {
    if (!placed.has(app.id)) {
      ordered.push(app);
    }
  }
  return ordered;
}

export function sanitizeSettings(raw: Partial<AppSettings>): AppSettings {
  const merged = { ...DEFAULT_SETTINGS, ...raw };
  const validPresets = new Set([
    "slate",
    "tokyo",
    "kyoto-neon",
    "fuji-aurora",
    "midnight-ocean",
    "obsidian-prism",
    "custom",
  ]);
  const validClockStyles = new Set(["depth", "compact"]);
  const validGlass = new Set(["ultra", "balanced", "performance"]);
  const validAccentModes = new Set(["auto", "custom"]);
  const validGridCols = new Set(["auto", "3", "4", "5"]);
  const validStartupStyles = new Set(["gemini_tvos", "minimal"]);
  const validScreensaverStyles = new Set([
    "aerial",
    "dynamic",
    "minimal",
    "dashboard",
  ]);
  const validDateFormats = new Set(["long", "compact", "numeric"]);
  const validAnimationIntensity = new Set(["full", "balanced", "minimal"]);
  const validGridDensity = new Set(["compact", "comfortable", "large"]);

  const wallpaper_preset = validPresets.has(merged.wallpaper_preset)
    ? merged.wallpaper_preset
    : DEFAULT_SETTINGS.wallpaper_preset;

  const rawCustomWallpaper =
    typeof merged.custom_wallpaper_url === "string"
      ? merged.custom_wallpaper_url.trim()
      : "";
  const isSafeWallpaperUrl =
    rawCustomWallpaper.length > 0 &&
    rawCustomWallpaper.length <= MAX_CUSTOM_WALLPAPER_LEN &&
    (rawCustomWallpaper.startsWith("https://") ||
      rawCustomWallpaper.startsWith("http://") ||
      rawCustomWallpaper.startsWith("data:image/"));
  const custom_wallpaper_url = isSafeWallpaperUrl
    ? rawCustomWallpaper
    : undefined;

  return {
    wallpaper_preset:
      wallpaper_preset === "custom" && !custom_wallpaper_url
        ? DEFAULT_SETTINGS.wallpaper_preset
        : wallpaper_preset,
    custom_wallpaper_url,
    wallpaper_dim: clampInt(
      merged.wallpaper_dim,
      0,
      80,
      DEFAULT_SETTINGS.wallpaper_dim
    ),
    show_clock: asBool(merged.show_clock, DEFAULT_SETTINGS.show_clock),
    clock_depth_effect: asBool(
      merged.clock_depth_effect,
      DEFAULT_SETTINGS.clock_depth_effect
    ),
    clock_24h: asBool(merged.clock_24h, DEFAULT_SETTINGS.clock_24h),
    clock_style: validClockStyles.has(merged.clock_style)
      ? merged.clock_style
      : DEFAULT_SETTINGS.clock_style,
    glass_quality: validGlass.has(merged.glass_quality)
      ? merged.glass_quality
      : DEFAULT_SETTINGS.glass_quality,
    accent_mode: validAccentModes.has(merged.accent_mode)
      ? merged.accent_mode
      : DEFAULT_SETTINGS.accent_mode,
    custom_accent:
      typeof merged.custom_accent === "string" &&
      /^#[0-9a-fA-F]{6}$/.test(merged.custom_accent.trim())
        ? merged.custom_accent.trim()
        : DEFAULT_SETTINGS.custom_accent,
    show_top_shelf: asBool(
      merged.show_top_shelf,
      DEFAULT_SETTINGS.show_top_shelf
    ),
    grid_columns: validGridCols.has(merged.grid_columns)
      ? merged.grid_columns
      : DEFAULT_SETTINGS.grid_columns,
    show_card_labels: asBool(
      merged.show_card_labels,
      DEFAULT_SETTINGS.show_card_labels
    ),
    show_hints_bar: asBool(
      merged.show_hints_bar,
      DEFAULT_SETTINGS.show_hints_bar
    ),
    startup_animation: asBool(
      merged.startup_animation,
      DEFAULT_SETTINGS.startup_animation
    ),
    startup_style: validStartupStyles.has(merged.startup_style)
      ? merged.startup_style
      : DEFAULT_SETTINGS.startup_style,
    start_fullscreen: asBool(
      merged.start_fullscreen,
      DEFAULT_SETTINGS.start_fullscreen
    ),
    casaos_port: normalizeCasaosPort(merged.casaos_port),
    casaos_host: normalizeCasaosHost(merged.casaos_host),
    casaos_use_https: asBool(
      merged.casaos_use_https,
      DEFAULT_SETTINGS.casaos_use_https
    ),
    casaos_username:
      typeof merged.casaos_username === "string"
        ? merged.casaos_username.trim()
        : DEFAULT_SETTINGS.casaos_username,
    casaos_password:
      typeof merged.casaos_password === "string"
        ? merged.casaos_password
        : DEFAULT_SETTINGS.casaos_password,
    casaos_token:
      typeof merged.casaos_token === "string"
        ? merged.casaos_token.trim()
        : DEFAULT_SETTINGS.casaos_token,
    casaos_refresh_interval_secs: clampInt(
      merged.casaos_refresh_interval_secs,
      5,
      120,
      DEFAULT_SETTINGS.casaos_refresh_interval_secs
    ),
    animations_enabled: asBool(
      merged.animations_enabled,
      DEFAULT_SETTINGS.animations_enabled
    ),
    animation_intensity: validAnimationIntensity.has(merged.animation_intensity)
      ? merged.animation_intensity
      : DEFAULT_SETTINGS.animation_intensity,
    reduced_effects: asBool(
      merged.reduced_effects,
      DEFAULT_SETTINGS.reduced_effects
    ),
    grid_density: validGridDensity.has(merged.grid_density)
      ? merged.grid_density
      : DEFAULT_SETTINGS.grid_density,
    card_parallax_tilt: asBool(
      merged.card_parallax_tilt,
      DEFAULT_SETTINGS.card_parallax_tilt
    ),
    launch_transition: asBool(
      merged.launch_transition,
      DEFAULT_SETTINGS.launch_transition
    ),
    screensaver_enabled: asBool(
      merged.screensaver_enabled,
      DEFAULT_SETTINGS.screensaver_enabled
    ),
    screensaver_idle_minutes: clampInt(
      merged.screensaver_idle_minutes,
      1,
      60,
      DEFAULT_SETTINGS.screensaver_idle_minutes
    ),
    screensaver_style: validScreensaverStyles.has(merged.screensaver_style)
      ? merged.screensaver_style
      : DEFAULT_SETTINGS.screensaver_style,
    screensaver_show_clock: asBool(
      merged.screensaver_show_clock,
      DEFAULT_SETTINGS.screensaver_show_clock
    ),
    screensaver_date_format: validDateFormats.has(merged.screensaver_date_format)
      ? merged.screensaver_date_format
      : DEFAULT_SETTINGS.screensaver_date_format,
    screensaver_show_insights: asBool(
      merged.screensaver_show_insights,
      DEFAULT_SETTINGS.screensaver_show_insights
    ),
    screensaver_show_services: asBool(
      merged.screensaver_show_services,
      DEFAULT_SETTINGS.screensaver_show_services
    ),
    telemetry_interval_secs: clampInt(
      merged.telemetry_interval_secs,
      2,
      60,
      DEFAULT_SETTINGS.telemetry_interval_secs
    ),
    status_poll_interval_secs: clampInt(
      merged.status_poll_interval_secs,
      5,
      120,
      DEFAULT_SETTINGS.status_poll_interval_secs
    ),
    app_order: dedupeStringArray(merged.app_order),
    hidden_app_ids: dedupeStringArray(merged.hidden_app_ids),
    auto_check_updates: asBool(
      merged.auto_check_updates,
      DEFAULT_SETTINGS.auto_check_updates
    ),
    jellyfin_enabled: asBool(
      merged.jellyfin_enabled,
      DEFAULT_SETTINGS.jellyfin_enabled
    ),
    jellyfin_url:
      typeof merged.jellyfin_url === "string" &&
      (merged.jellyfin_url.trim().startsWith("http://") ||
        merged.jellyfin_url.trim().startsWith("https://"))
        ? merged.jellyfin_url.trim().replace(/\/+$/, "")
        : DEFAULT_SETTINGS.jellyfin_url,
    jellyfin_api_key:
      typeof merged.jellyfin_api_key === "string"
        ? merged.jellyfin_api_key.trim()
        : "",
    jellyfin_user_id:
      typeof merged.jellyfin_user_id === "string"
        ? merged.jellyfin_user_id.trim()
        : "",
    remote_enabled: asBool(
      merged.remote_enabled,
      DEFAULT_SETTINGS.remote_enabled
    ),
    remote_port: clampInt(
      merged.remote_port,
      1024,
      65535,
      DEFAULT_SETTINGS.remote_port
    ),
    remote_pin:
      typeof merged.remote_pin === "string"
        ? merged.remote_pin.replace(/\D/g, "").slice(0, 8)
        : "",
    ui_sounds_enabled: asBool(
      merged.ui_sounds_enabled,
      DEFAULT_SETTINGS.ui_sounds_enabled
    ),
    ui_sounds_volume: clampInt(
      merged.ui_sounds_volume,
      0,
      100,
      DEFAULT_SETTINGS.ui_sounds_volume
    ),
    onboarding_completed: asBool(merged.onboarding_completed, true),
    ram_watchdog_enabled: asBool(
      merged.ram_watchdog_enabled,
      DEFAULT_SETTINGS.ram_watchdog_enabled
    ),
    ram_watchdog_threshold: clampInt(
      merged.ram_watchdog_threshold,
      60,
      95,
      DEFAULT_SETTINGS.ram_watchdog_threshold
    ),
    ui_zoom: clampInt(merged.ui_zoom, 75, 150, DEFAULT_SETTINGS.ui_zoom),
    keep_alive_on_close: asBool(
      merged.keep_alive_on_close,
      DEFAULT_SETTINGS.keep_alive_on_close
    ),
    global_shortcuts_enabled: asBool(
      merged.global_shortcuts_enabled,
      DEFAULT_SETTINGS.global_shortcuts_enabled
    ),
    transmission_enabled: asBool(
      merged.transmission_enabled,
      DEFAULT_SETTINGS.transmission_enabled
    ),
    transmission_url:
      typeof merged.transmission_url === "string" &&
      merged.transmission_url.trim().length > 0
        ? merged.transmission_url.trim()
        : DEFAULT_SETTINGS.transmission_url,
    transmission_username:
      typeof merged.transmission_username === "string"
        ? merged.transmission_username.trim()
        : "",
    transmission_password:
      typeof merged.transmission_password === "string"
        ? merged.transmission_password
        : "",
    seerr_enabled: asBool(merged.seerr_enabled, DEFAULT_SETTINGS.seerr_enabled),
    seerr_url:
      typeof merged.seerr_url === "string" && merged.seerr_url.trim().length > 0
        ? merged.seerr_url.trim()
        : DEFAULT_SETTINGS.seerr_url,
    seerr_api_key:
      typeof merged.seerr_api_key === "string"
        ? merged.seerr_api_key.trim()
        : "",
    show_media_widget: asBool(
      merged.show_media_widget,
      DEFAULT_SETTINGS.show_media_widget
    ),
    screensaver_show_media: asBool(
      merged.screensaver_show_media,
      DEFAULT_SETTINGS.screensaver_show_media
    ),
    media_notifications_enabled: asBool(
      merged.media_notifications_enabled,
      DEFAULT_SETTINGS.media_notifications_enabled
    ),
    jellyfin_tv_mode: asBool(
      merged.jellyfin_tv_mode,
      DEFAULT_SETTINGS.jellyfin_tv_mode
    ),
    language: merged.language === "it" ? "it" : "en",
  };
}

function readFallbackSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    if (!parsed || typeof parsed !== "object") {
      return { ...DEFAULT_SETTINGS };
    }
    return sanitizeSettings(parsed);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function getSettings(): Promise<AppSettings> {
  if (isTauriRuntime()) {
    return invoke<AppSettings>("get_settings");
  }
  return readFallbackSettings();
}

export async function saveSettings(settings: AppSettings): Promise<AppSettings> {
  if (isTauriRuntime()) {
    return invoke<AppSettings>("save_settings", { settings });
  }
  const sanitized = sanitizeSettings(settings);
  localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(sanitized));
  return sanitized;
}

function determineMockConnectionMode(
  host: string,
  token?: string
): CasaConnectionStatus {
  const lowerHost = normalizeCasaosHost(host).toLowerCase();
  if (lowerHost.includes("offline") || lowerHost.includes("192.0.2.")) {
    return "offline";
  }
  if (
    lowerHost.includes("unauth") ||
    (typeof token === "string" && token.trim().toLowerCase() === "invalid")
  ) {
    return "unauthenticated";
  }
  return "online";
}

function getDefaultMockCasaosApps(serverUrl: string): CasaAppItem[] {
  let baseHostname = "127.0.0.1";
  let scheme = "http";
  try {
    const parsed = new URL(serverUrl);
    baseHostname = parsed.hostname;
    scheme = parsed.protocol.replace(":", "") || "http";
  } catch {
    // Keep default
  }
  const hostForUrl = baseHostname.includes(":")
    ? `[${baseHostname}]`
    : baseHostname;

  return [
    {
      id: "jellyfin",
      name: "jellyfin",
      title: "Jellyfin",
      status: "running",
      state_raw: "Up 3 days",
      image: "linuxserver/jellyfin:latest",
      icon: "jellyfin",
      port: 8096,
      ports: [
        { host_port: 8096, container_port: 8096, protocol: "tcp" },
        { host_port: 7359, container_port: 7359, protocol: "udp" },
      ],
      web_url: `${scheme}://${hostForUrl}:8096`,
      is_compose: true,
      cpu_percent: 4.2,
      memory_mb: 612,
      details: "Media server DLNA & transcodifica hardware",
    },
    {
      id: "nextcloud",
      name: "nextcloud",
      title: "Nextcloud",
      status: "running",
      state_raw: "Up 3 days",
      image: "linuxserver/nextcloud:latest",
      icon: "globe",
      port: 8080,
      ports: [{ host_port: 8080, container_port: 80, protocol: "tcp" }],
      web_url: `${scheme}://${hostForUrl}:8080`,
      is_compose: true,
      cpu_percent: 2.1,
      memory_mb: 438,
      details: "Cloud domestico e sincronizzazione file",
    },
    {
      id: "immich",
      name: "immich",
      title: "Immich",
      status: "running",
      state_raw: "Up 18 hours",
      image: "ghcr.io/immich-app/immich-server:release",
      icon: "film",
      port: 2283,
      ports: [{ host_port: 2283, container_port: 2283, protocol: "tcp" }],
      web_url: `${scheme}://${hostForUrl}:2283`,
      is_compose: true,
      cpu_percent: 6.4,
      memory_mb: 890,
      details: "Galleria foto & backup famiglia",
    },
    {
      id: "navidrome",
      name: "navidrome",
      title: "Navidrome",
      status: "stopped",
      state_raw: "Exited (0) 2 hours ago",
      image: "deluan/navidrome:latest",
      icon: "music",
      port: 4533,
      ports: [{ host_port: 4533, container_port: 4533, protocol: "tcp" }],
      web_url: `${scheme}://${hostForUrl}:4533`,
      is_compose: true,
      cpu_percent: 0,
      memory_mb: 0,
      details: "Streaming musicale Subsonic leggero",
    },
    {
      id: "adguard-home",
      name: "adguard-home",
      title: "AdGuard Home",
      status: "running",
      state_raw: "Up 6 days",
      image: "adguard/adguardhome:latest",
      icon: "server",
      port: 3000,
      ports: [
        { host_port: 3000, container_port: 3000, protocol: "tcp" },
        { host_port: 53, container_port: 53, protocol: "udp" },
      ],
      web_url: `${scheme}://${hostForUrl}:3000`,
      is_compose: false,
      cpu_percent: 0.9,
      memory_mb: 94,
      details: "DNS locale e blocco annunci di rete",
    },
  ];
}

function readMockCasaosApps(serverUrl: string): CasaAppItem[] {
  try {
    const raw = localStorage.getItem(CASAOS_MOCK_APPS_KEY);
    if (!raw) {
      const defaults = getDefaultMockCasaosApps(serverUrl);
      localStorage.setItem(CASAOS_MOCK_APPS_KEY, JSON.stringify(defaults));
      return defaults;
    }
    const parsed = JSON.parse(raw) as CasaAppItem[];
    if (!Array.isArray(parsed) || parsed.length === 0) {
      const defaults = getDefaultMockCasaosApps(serverUrl);
      localStorage.setItem(CASAOS_MOCK_APPS_KEY, JSON.stringify(defaults));
      return defaults;
    }
    return parsed;
  } catch {
    return getDefaultMockCasaosApps(serverUrl);
  }
}

function writeMockCasaosApps(items: CasaAppItem[]): void {
  try {
    localStorage.setItem(CASAOS_MOCK_APPS_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors in browser preview
  }
}

export async function getSystemInsights(): Promise<SystemInsights> {
  if (isTauriRuntime()) {
    return invoke<SystemInsights>("get_system_insights");
  }

  const online = typeof navigator !== "undefined" ? navigator.onLine : true;
  const cores =
    typeof navigator !== "undefined" &&
    typeof navigator.hardwareConcurrency === "number" &&
    navigator.hardwareConcurrency > 0
      ? navigator.hardwareConcurrency
      : 4;
  const deviceMemoryGb =
    typeof navigator !== "undefined" &&
    "deviceMemory" in navigator &&
    typeof (navigator as Navigator & { deviceMemory?: number }).deviceMemory ===
      "number" &&
    ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 0) > 0
      ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory!
      : 8;

  const apps = readFallbackApps();
  const settings = readFallbackSettings();
  const mockMode = determineMockConnectionMode(
    settings.casaos_host,
    settings.casaos_token
  );
  const casaosOnline = online && mockMode === "online";

  const mockOverrides = getPreviewMockOverrides();
  const ramTotalMb =
    typeof mockOverrides.ramTotalMb === "number"
      ? mockOverrides.ramTotalMb
      : Math.round(deviceMemoryGb * 1024);
  const ramPercent =
    typeof mockOverrides.ramPercent === "number"
      ? Number(mockOverrides.ramPercent.toFixed(1))
      : Number(
          (
            (Math.min(Math.max(512, ramTotalMb - 512), 1536 + apps.length * 160) /
              ramTotalMb) *
            100
          ).toFixed(1)
        );
  const ramUsedMb =
    typeof mockOverrides.ramUsedMb === "number"
      ? mockOverrides.ramUsedMb
      : typeof mockOverrides.ramPercent === "number"
        ? Math.round((ramPercent / 100) * ramTotalMb)
        : Math.min(Math.max(512, ramTotalMb - 512), 1536 + apps.length * 160);
  const cpuPercent = Number((6.4 + Math.min(28, apps.length * 1.8)).toFixed(1));
  const cpuTempC = Number((43.5 + Math.min(18, apps.length * 0.7)).toFixed(1));
  const load1m = Number((0.24 + apps.length * 0.06).toFixed(2));

  const services: CasaServiceStatus[] = [];
  const seenPorts = new Set<number>();

  for (const app of apps) {
    if (app.type !== "kiosk_url") continue;
    try {
      const parsed = new URL(app.target);
      const isLocal =
        parsed.hostname === "localhost" ||
        parsed.hostname === "127.0.0.1" ||
        parsed.hostname === "::1";
      if (!isLocal) continue;
      const port = parsed.port
        ? Number(parsed.port)
        : parsed.protocol === "https:"
          ? 443
          : 80;
      if (!Number.isFinite(port) || seenPorts.has(port)) continue;
      seenPorts.add(port);
      const isCasa = app.id === "casaos" || port === settings.casaos_port;
      services.push({
        id: app.id,
        name: app.name,
        status: isCasa
          ? casaosOnline
            ? "running"
            : "degraded"
          : online
            ? "running"
            : "stopped",
        source: isCasa ? "casaos" : "port",
        port,
        details: isCasa
          ? casaosOnline
            ? "Anteprima browser · gateway CasaOS attivo"
            : "Anteprima browser · porta CasaOS simulata"
          : `${app.category || "Servizio locale"} · anteprima browser`,
      });
    } catch {
      // Ignore malformed URLs in fallback preview
    }
  }

  if (!seenPorts.has(settings.casaos_port)) {
    services.unshift({
      id: "casaos-gateway",
      name: "CasaOS",
      status: casaosOnline ? "running" : "degraded",
      source: "casaos",
      port: settings.casaos_port,
      details: casaosOnline
        ? "Anteprima browser · gateway CasaOS attivo"
        : "Anteprima browser · rilevamento live attivo su Linux",
    });
  }

  const uptimeSecs =
    typeof performance !== "undefined"
      ? 14400 + Math.floor(performance.now() / 1000)
      : 14400;

  return {
    cpu_percent: cpuPercent,
    cpu_temp_c: cpuTempC,
    load_1m: load1m,
    cpu_cores: cores,
    ram_used_mb: ramUsedMb,
    ram_total_mb: ramTotalMb,
    ram_percent: ramPercent,
    net_rx_bytes_per_sec: online ? 118400 + apps.length * 4096 : 0,
    net_tx_bytes_per_sec: online ? 26200 + apps.length * 1024 : 0,
    uptime_secs: uptimeSecs,
    hostname:
      typeof window !== "undefined" && window.location.hostname
        ? window.location.hostname
        : "hometv-preview",
    os: "browser-preview",
    network_online: online,
    casaos_online: casaosOnline,
    services,
    source: "browser-preview",
  };
}

export async function getCasaosOverview(): Promise<CasaOverview> {
  if (isTauriRuntime()) {
    return invoke<CasaOverview>("get_casaos_overview");
  }

  const settings = readFallbackSettings();
  const serverUrl = buildCasaosServerUrl(
    settings.casaos_host,
    settings.casaos_port,
    settings.casaos_use_https
  );
  const mode = determineMockConnectionMode(
    settings.casaos_host,
    settings.casaos_token
  );
  const fetchedAt = Date.now();

  if (mode === "offline") {
    return {
      connection_status: "offline",
      server_url: serverUrl,
      apps: [],
      services: [],
      disks: [],
      network: { interfaces: [], ports: [] },
      fetched_at_ms: fetchedAt,
      error_message: `Server CasaOS non raggiungibile su ${serverUrl}. Verifica indirizzo IP, porta o stato del servizio.`,
    };
  }

  if (mode === "unauthenticated") {
    return {
      connection_status: "unauthenticated",
      latency_ms: 14,
      server_url: serverUrl,
      casaos_version: "0.4.14",
      apps: [],
      services: [],
      disks: [],
      network: { interfaces: [], ports: [] },
      fetched_at_ms: fetchedAt,
      error_message:
        "Autenticazione CasaOS richiesta o credenziali non valide. Aggiorna utente/password o token nelle Impostazioni.",
    };
  }

  const insights = await getSystemInsights();
  const apps = readMockCasaosApps(serverUrl);

  const services: CasaServiceStatus[] = [
    {
      id: "casaos-gateway",
      name: "casaos-gateway",
      status: "running",
      source: "casaos",
      port: settings.casaos_port,
      details: "Gateway API & Web UI attivo",
    },
    {
      id: "docker",
      name: "dockerd",
      status: "running",
      source: "systemd",
      details: `${apps.filter((a) => a.status === "running").length}/${apps.length} container attivi`,
    },
    ...apps.map((app) => ({
      id: `svc-${app.id}`,
      name: app.title,
      status: (app.status === "running" ? "running" : "stopped") as
        | "running"
        | "stopped",
      source: "docker" as const,
      port: app.port,
      details: app.state_raw,
    })),
  ];

  const disks: CasaDiskInfo[] = [
    {
      id: "disk-nvme0n1p2",
      name: "Sistema (NVMe)",
      mount_point: "/",
      filesystem: "ext4",
      total_bytes: 256 * 1024 ** 3,
      used_bytes: 74 * 1024 ** 3,
      available_bytes: 182 * 1024 ** 3,
      used_percent: 28.9,
      health: "Sano",
      model: "Samsung SSD 980 256GB",
    },
    {
      id: "disk-sda1",
      name: "Media Vault (SATA)",
      mount_point: "/DATA",
      filesystem: "ext4",
      total_bytes: 4000 * 1024 ** 3,
      used_bytes: 2580 * 1024 ** 3,
      available_bytes: 1420 * 1024 ** 3,
      used_percent: 64.5,
      health: "Sano",
      model: "WD Red Plus 4TB",
    },
  ];

  const interfaces: CasaNetInterface[] = [
    {
      name: "eth0",
      state: "up",
      ipv4:
        settings.casaos_host === "127.0.0.1" ||
        settings.casaos_host === "localhost"
          ? "192.168.1.50"
          : settings.casaos_host,
      rx_bytes_per_sec: insights.net_rx_bytes_per_sec,
      tx_bytes_per_sec: insights.net_tx_bytes_per_sec,
    },
    {
      name: "docker0",
      state: "up",
      ipv4: "172.17.0.1",
      rx_bytes_per_sec: 14200,
      tx_bytes_per_sec: 8600,
    },
  ];

  const ports: CasaPortInfo[] = [
    {
      port: settings.casaos_port,
      protocol: "tcp",
      app_name: "CasaOS",
      state: "open",
    },
  ];
  for (const app of apps) {
    for (const mapping of app.ports) {
      if (!mapping.host_port) continue;
      ports.push({
        port: mapping.host_port,
        protocol: mapping.protocol,
        app_name: app.title,
        state: app.status === "running" ? "open" : "closed",
      });
    }
  }

  return {
    connection_status: "online",
    latency_ms: 8,
    server_url: serverUrl,
    casaos_version: "0.4.14",
    hostname: "casaos-livingroom",
    os: "Debian GNU/Linux 12 (CasaOS)",
    uptime_secs: insights.uptime_secs,
    cpu_percent: insights.cpu_percent,
    cpu_temp_c: insights.cpu_temp_c,
    ram_used_mb: insights.ram_used_mb,
    ram_total_mb: insights.ram_total_mb,
    ram_percent: insights.ram_percent,
    apps,
    services,
    disks,
    network: { interfaces, ports },
    fetched_at_ms: fetchedAt,
  };
}

export async function testCasaosConnection(
  config?: CasaConnectionConfigInput
): Promise<CasaConnectionTestResult> {
  if (isTauriRuntime()) {
    return invoke<CasaConnectionTestResult>("test_casaos_connection", {
      config,
    });
  }

  const saved = readFallbackSettings();
  const host = config ? normalizeCasaosHost(config.host) : saved.casaos_host;
  const port = config
    ? clampInt(config.port, 1, 65535, saved.casaos_port)
    : saved.casaos_port;
  const useHttps = config?.use_https ?? saved.casaos_use_https;
  const token = config?.token ?? saved.casaos_token;
  const serverUrl = buildCasaosServerUrl(host, port, useHttps);
  const mode = determineMockConnectionMode(host, token);

  if (mode === "offline") {
    return {
      status: "offline",
      reachable: false,
      authenticated: false,
      server_url: serverUrl,
      message: `Impossibile contattare CasaOS su ${serverUrl} (host non raggiungibile).`,
    };
  }

  if (mode === "unauthenticated") {
    return {
      status: "unauthenticated",
      reachable: true,
      authenticated: false,
      latency_ms: 12,
      server_url: serverUrl,
      version: "0.4.14",
      message:
        "Server raggiungibile ma autenticazione rifiutata: controlla username/password o token.",
    };
  }

  return {
    status: "online",
    reachable: true,
    authenticated: true,
    latency_ms: 7,
    server_url: serverUrl,
    version: "0.4.14",
    message: `Connessione riuscita a CasaOS 0.4.14 su ${serverUrl}.`,
  };
}

export async function casaosAppAction(
  appId: string,
  action: CasaAppAction,
  isCompose?: boolean
): Promise<CasaActionResult> {
  if (isTauriRuntime()) {
    return invoke<CasaActionResult>("casaos_app_action", {
      appId,
      action,
      isCompose,
    });
  }

  const trimmedId = appId.trim();
  if (!trimmedId) {
    return {
      success: false,
      app_id: appId,
      action,
      new_status: "unknown",
      message: "ID applicazione non valido.",
    };
  }

  const settings = readFallbackSettings();
  const serverUrl = buildCasaosServerUrl(
    settings.casaos_host,
    settings.casaos_port,
    settings.casaos_use_https
  );
  const mode = determineMockConnectionMode(
    settings.casaos_host,
    settings.casaos_token
  );

  if (mode === "offline") {
    return {
      success: false,
      app_id: trimmedId,
      action,
      new_status: "unknown",
      message: "CasaOS è offline: impossibile eseguire l'azione sul container.",
    };
  }

  if (mode === "unauthenticated") {
    return {
      success: false,
      app_id: trimmedId,
      action,
      new_status: "unknown",
      message: "Autenticazione CasaOS non valida: aggiorna le credenziali.",
    };
  }

  const apps = readMockCasaosApps(serverUrl);
  const idx = apps.findIndex((a) => a.id === trimmedId);
  if (idx === -1) {
    return {
      success: false,
      app_id: trimmedId,
      action,
      new_status: "unknown",
      message: `Container '${trimmedId}' non trovato.`,
    };
  }

  const nextStatus = action === "stop" ? "stopped" : "running";
  const nextStateRaw =
    action === "stop"
      ? "Exited (0) just now"
      : action === "restart"
        ? "Up 1 second (restarted)"
        : "Up 1 minute";

  const target = apps[idx];
  const updatedApp: CasaAppItem = {
    ...target,
    status: nextStatus,
    state_raw: nextStateRaw,
    cpu_percent:
      nextStatus === "stopped"
        ? 0
        : target.cpu_percent && target.cpu_percent > 0
          ? target.cpu_percent
          : 2.4,
    memory_mb:
      nextStatus === "stopped"
        ? 0
        : target.memory_mb && target.memory_mb > 0
          ? target.memory_mb
          : 256,
  };

  const nextApps = [...apps];
  nextApps[idx] = updatedApp;
  writeMockCasaosApps(nextApps);

  const actionLabel =
    action === "start"
      ? "avviato"
      : action === "stop"
        ? "arrestato"
        : "riavviato";

  return {
    success: true,
    app_id: trimmedId,
    action,
    new_status: nextStatus,
    message: `Container '${updatedApp.title}' ${actionLabel} con successo.`,
  };
}

export async function launchCasaosUi(): Promise<string> {
  if (isTauriRuntime()) {
    return invoke<string>("launch_casaos_ui");
  }

  const settings = readFallbackSettings();
  const url = buildCasaosServerUrl(
    settings.casaos_host,
    settings.casaos_port,
    settings.casaos_use_https
  );
  window.open(url, "_blank", "noopener,noreferrer");
  return `Anteprima browser: apertura Web UI CasaOS (${url})`;
}

export async function exportSettingsBackup(
  includeApps = true,
  includeCredentials = false
): Promise<string> {
  if (isTauriRuntime()) {
    return invoke<string>("export_settings_backup", {
      includeApps,
      includeCredentials,
    });
  }

  const current = readFallbackSettings();
  const exportedSettings: AppSettings = includeCredentials
    ? current
    : {
        ...current,
        casaos_password: "",
        casaos_token: "",
      };

  const backup: SettingsBackup = {
    schema_version: 1,
    exported_at_ms: Date.now(),
    settings: exportedSettings,
    ...(includeApps ? { apps: readFallbackApps() } : {}),
  };

  return JSON.stringify(backup, null, 2);
}

export async function importSettingsBackup(
  rawJson: string
): Promise<SettingsBackupImportResult> {
  if (isTauriRuntime()) {
    return invoke<SettingsBackupImportResult>("import_settings_backup", {
      rawJson,
    });
  }

  const trimmed = rawJson.trim();
  if (!trimmed) {
    throw new Error("Il file di backup è vuoto.");
  }
  if (new TextEncoder().encode(trimmed).length > MAX_BACKUP_BYTES) {
    throw new Error("Il file di backup supera la dimensione massima di 8 MiB.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error("JSON di backup non valido.");
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Formato backup non riconosciuto.");
  }

  const obj = parsed as Record<string, unknown>;
  const hasValidSettingsObj =
    "settings" in obj &&
    typeof obj.settings === "object" &&
    obj.settings !== null &&
    !Array.isArray(obj.settings);

  if ("schema_version" in obj && !hasValidSettingsObj) {
    throw new Error("Backup non valido: sezione 'settings' mancante.");
  }
  if ("settings" in obj && !hasValidSettingsObj) {
    throw new Error("Struttura backup non valida.");
  }

  const isEnvelope = hasValidSettingsObj;

  if (isEnvelope && "schema_version" in obj) {
    if (obj.schema_version !== 1) {
      throw new Error(
        `Versione schema backup non supportata: ${String(obj.schema_version)}`
      );
    }
  }

  const rawSettings = (
    isEnvelope ? obj.settings : obj
  ) as Partial<AppSettings>;
  const existingSettings = readFallbackSettings();
  const sanitized = sanitizeSettings(rawSettings);

  // Preserve existing credentials when imported values are empty
  const mergedSettings: AppSettings = {
    ...sanitized,
    casaos_password:
      sanitized.casaos_password.length > 0
        ? sanitized.casaos_password
        : existingSettings.casaos_password,
    casaos_token:
      sanitized.casaos_token.length > 0
        ? sanitized.casaos_token
        : existingSettings.casaos_token,
  };

  let appsToUse = readFallbackApps();
  let appsRestored = false;

  if (isEnvelope && obj.apps !== undefined && obj.apps !== null) {
    if (!Array.isArray(obj.apps) || obj.apps.length === 0) {
      throw new Error("La lista app nel backup non è valida o è vuota.");
    }
    const seenIds = new Set<string>();
    const validatedApps: AppEntry[] = [];
    for (const item of obj.apps) {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        throw new Error("Voce app non valida nel backup.");
      }
      const candidate = item as Partial<AppEntry>;
      const id = typeof candidate.id === "string" ? candidate.id.trim() : "";
      const name =
        typeof candidate.name === "string" ? candidate.name.trim() : "";
      const target =
        typeof candidate.target === "string" ? candidate.target.trim() : "";
      const type = candidate.type;
      if (!id || !name || !target || (type !== "kiosk_url" && type !== "command")) {
        throw new Error(
          `App non valida nel backup: '${name || id || "sconosciuta"}'.`
        );
      }
      if (type === "kiosk_url") {
        validatePreviewHttpUrl(target);
      }
      if (seenIds.has(id)) continue;
      seenIds.add(id);
      validatedApps.push({
        id,
        name,
        description:
          typeof candidate.description === "string"
            ? candidate.description
            : undefined,
        icon:
          typeof candidate.icon === "string" && candidate.icon.trim()
            ? candidate.icon.trim()
            : "globe",
        type,
        target,
        user_agent:
          typeof candidate.user_agent === "string"
            ? candidate.user_agent
            : undefined,
        accent:
          typeof candidate.accent === "string" ? candidate.accent : undefined,
        category:
          typeof candidate.category === "string"
            ? candidate.category
            : undefined,
        source:
          typeof candidate.source === "string" ? candidate.source : "backup",
      });
    }
    if (validatedApps.length === 0) {
      throw new Error("Nessuna app valida trovata nel backup.");
    }
    appsToUse = validatedApps;
    appsRestored = true;
    writeFallbackApps(appsToUse);
  }

  localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(mergedSettings));

  return {
    settings: mergedSettings,
    apps: appsToUse,
    apps_restored: appsRestored,
    message: appsRestored
      ? `Ripristinate impostazioni e ${appsToUse.length} app dal backup.`
      : "Impostazioni ripristinate dal backup con successo.",
  };
}

export async function runSystemDiagnostics(): Promise<SystemDiagnostics> {
  if (isTauriRuntime()) {
    return invoke<SystemDiagnostics>("run_system_diagnostics");
  }

  const settings = readFallbackSettings();
  const apps = readFallbackApps();
  const visibleApps = applyAppOrderAndVisibility(
    apps,
    settings.app_order,
    settings.hidden_app_ids
  );
  const insights = await getSystemInsights();
  const test = await testCasaosConnection();
  const casaosUrl = buildCasaosServerUrl(
    settings.casaos_host,
    settings.casaos_port,
    settings.casaos_use_https
  );

  const checks: DiagnosticCheck[] = [
    {
      id: "config",
      label: "Configurazione locale",
      status: "ok",
      detail: `${apps.length} app salvate (${visibleApps.length} visibili, ${
        apps.length - visibleApps.length
      } nascoste)`,
    },
    {
      id: "browser",
      label: "Browser Kiosk",
      status: "warn",
      detail:
        "Anteprima browser: rilevamento Chromium/Firefox attivo nell'app desktop Linux",
    },
    {
      id: "network",
      label: "Connettività di rete",
      status: insights.network_online ? "ok" : "error",
      detail: insights.network_online
        ? "Interfaccia di rete attiva"
        : "Nessuna connessione di rete rilevata",
    },
    {
      id: "casaos",
      label: "Server CasaOS",
      status:
        test.status === "online"
          ? "ok"
          : test.status === "unauthenticated"
            ? "warn"
            : "error",
      detail: test.message,
    },
    {
      id: "resources",
      label: "Risorse hardware",
      status: insights.ram_percent > 88 ? "warn" : "ok",
      detail: `CPU ${insights.cpu_percent.toFixed(1)}% · RAM ${insights.ram_percent.toFixed(
        0
      )}%${
        typeof insights.cpu_temp_c === "number"
          ? ` · Temp ${insights.cpu_temp_c.toFixed(1)}°C`
          : ""
      }`,
    },
  ];

  return {
    timestamp_ms: Date.now(),
    hostname: insights.hostname,
    os: insights.os,
    config_dir: "~/.config/com.hometv.launcher",
    apps_count: apps.length,
    visible_apps_count: visibleApps.length,
    hidden_apps_count: apps.length - visibleApps.length,
    kiosk_browser_found: false,
    installer_summary: "Anteprima browser (Flatpak/APT disponibili su Linux)",
    network_online: insights.network_online,
    casaos_url: casaosUrl,
    casaos_status: test.status,
    casaos_latency_ms: test.latency_ms,
    cpu_percent: insights.cpu_percent,
    ram_percent: insights.ram_percent,
    cpu_temp_c: insights.cpu_temp_c,
    checks,
  };
}

function writeRecentApps(entries: RecentAppEntry[]): void {
  try {
    localStorage.setItem(RECENT_APPS_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function getRecentApps(): RecentAppEntry[] {
  try {
    const raw = localStorage.getItem(RECENT_APPS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const valid: RecentAppEntry[] = [];
    for (const item of parsed) {
      if (
        item &&
        typeof item === "object" &&
        typeof item.appId === "string" &&
        item.appId.trim().length > 0 &&
        typeof item.launchedAt === "number" &&
        Number.isFinite(item.launchedAt) &&
        !seen.has(item.appId)
      ) {
        seen.add(item.appId);
        valid.push({ appId: item.appId, launchedAt: item.launchedAt });
      }
    }
    return valid
      .sort((a, b) => b.launchedAt - a.launchedAt)
      .slice(0, MAX_RECENT_APPS);
  } catch {
    return [];
  }
}

export function recordRecentApp(appId: string): RecentAppEntry[] {
  const id = appId.trim();
  if (!id) return getRecentApps();
  const existing = getRecentApps().filter((entry) => entry.appId !== id);
  const next: RecentAppEntry[] = [
    { appId: id, launchedAt: Date.now() },
    ...existing,
  ].slice(0, MAX_RECENT_APPS);
  writeRecentApps(next);
  return next;
}

export function removeRecentApp(appId: string): RecentAppEntry[] {
  const next = getRecentApps().filter((entry) => entry.appId !== appId);
  writeRecentApps(next);
  return next;
}

export async function checkForUpdate(force = false): Promise<UpdateInfo> {
  if (isTauriRuntime()) {
    return invoke<UpdateInfo>("check_for_update", { force });
  }
  const currentVersion = "1.4.0";
  const mockOverrides = getPreviewMockOverrides();
  if (mockOverrides.updateVersion !== undefined) {
    const mockedLatest = mockOverrides.updateVersion || currentVersion;
    const updateAvailable =
      Boolean(mockOverrides.updateVersion) && mockedLatest !== currentVersion;
    return {
      current_version: currentVersion,
      latest_version: mockedLatest,
      update_available: updateAvailable,
      release_name: `HomeTV v${mockedLatest}`,
      release_notes:
        "Anteprima mock aggiornamento per verifica UI 1080p.",
      release_url:
        "https://github.com/LeonardoGhibaudo/HomeTV/releases/latest",
      asset_name: `HomeTV_${mockedLatest}_amd64.AppImage`,
      asset_size_bytes: 28 * 1024 * 1024,
      can_self_update: false,
      target_path: "/home/poro/launcher.AppImage",
      self_update_note:
        "Anteprima browser: l'auto-aggiornamento .AppImage è attivo sull'host Linux.",
    };
  }
  const res = await fetch(
    "https://api.github.com/repos/LeonardoGhibaudo/HomeTV/releases/latest",
    {
      headers: { Accept: "application/vnd.github+json" },
    }
  );
  if (!res.ok) {
    throw new Error(`Controllo GitHub fallito (HTTP ${res.status}).`);
  }
  const data = (await res.json()) as {
    tag_name?: string;
    name?: string;
    body?: string;
    html_url?: string;
    published_at?: string;
    assets?: { name: string; browser_download_url: string; size: number }[];
  };
  const latest = (data.tag_name || currentVersion).replace(/^v/i, "");
  const asset = data.assets?.find((a) =>
    a.name.toLowerCase().endsWith(".appimage")
  );
  return {
    current_version: currentVersion,
    latest_version: latest,
    update_available: latest !== currentVersion,
    release_name: data.name || data.tag_name || `v${latest}`,
    release_notes: (data.body || "").slice(0, 2400),
    release_url:
      data.html_url ||
      "https://github.com/LeonardoGhibaudo/HomeTV/releases/latest",
    published_at: data.published_at,
    asset_name: asset?.name,
    download_url: asset?.browser_download_url,
    asset_size_bytes: asset?.size ?? 0,
    can_self_update: false,
    target_path: "/home/poro/launcher.AppImage",
    self_update_note:
      "Anteprima browser: l'auto-aggiornamento .AppImage è attivo sull'host Linux.",
  };
}

export async function installUpdate(): Promise<UpdateInstallResult> {
  if (isTauriRuntime()) {
    return invoke<UpdateInstallResult>("install_update");
  }
  throw new Error(
    "Anteprima browser: esegui HomeTV come .AppImage su Linux per installare l'aggiornamento automaticamente."
  );
}

let previewAudioState: AudioState = {
  available: true,
  backend: "preview",
  volume_percent: 68,
  muted: false,
  active_sink: "hdmi-tv",
  sinks: [
    { name: "hdmi-tv", label: "HDMI / TV", is_default: true },
    { name: "analog-out", label: "Uscita Analogica", is_default: false },
  ],
};

export async function getAudioState(): Promise<AudioState> {
  if (isTauriRuntime()) {
    return invoke<AudioState>("get_audio_state");
  }
  return {
    ...previewAudioState,
    sinks: previewAudioState.sinks.map((s) => ({ ...s })),
  };
}

export async function setAudioVolume(percent: number): Promise<AudioState> {
  if (isTauriRuntime()) {
    return invoke<AudioState>("set_audio_volume", {
      percent: Math.round(percent),
    });
  }
  previewAudioState = {
    ...previewAudioState,
    volume_percent: Math.max(0, Math.min(150, Math.round(percent))),
    muted: false,
  };
  return getAudioState();
}

export async function toggleAudioMute(): Promise<AudioState> {
  if (isTauriRuntime()) {
    return invoke<AudioState>("toggle_audio_mute");
  }
  previewAudioState = {
    ...previewAudioState,
    muted: !previewAudioState.muted,
  };
  return getAudioState();
}

export async function setAudioSink(sinkName: string): Promise<AudioState> {
  if (isTauriRuntime()) {
    return invoke<AudioState>("set_audio_sink", { sinkName });
  }
  previewAudioState = {
    ...previewAudioState,
    active_sink: sinkName,
    sinks: previewAudioState.sinks.map((s) => ({
      ...s,
      is_default: s.name === sinkName,
    })),
  };
  return getAudioState();
}

export async function performPowerAction(
  action: PowerAction
): Promise<PowerActionResult> {
  if (isTauriRuntime()) {
    return invoke<PowerActionResult>("perform_power_action", { action });
  }
  return {
    ok: true,
    action,
    exiting_app: false,
    message: `Anteprima browser: comando '${action}' pronto su host Linux.`,
  };
}

export async function getLanInfo(): Promise<LanInfo> {
  if (isTauriRuntime()) {
    return invoke<LanInfo>("get_lan_info");
  }
  return { ip: "192.168.1.148", hostname: "casaos-livingroom" };
}

export async function getJellyfinShelf(
  force = false
): Promise<JellyfinShelfData> {
  if (isTauriRuntime()) {
    return invoke<JellyfinShelfData>("get_jellyfin_shelf", { force });
  }
  const s = readFallbackSettings();
  if (!s.jellyfin_enabled) {
    return {
      connected: false,
      server_url: s.jellyfin_url,
      resume_items: [],
      latest_items: [],
    };
  }
  return {
    connected: true,
    server_url: s.jellyfin_url,
    resume_items: [
      {
        id: "preview-1",
        title: "Blade Runner 2049",
        subtitle: "2017 · 48m rimasti",
        media_type: "Movie",
        progress_percent: 64,
        image_url: "/wallpapers/kyoto-neon.jpg",
        play_url: `${s.jellyfin_url}/web/index.html`,
      },
      {
        id: "preview-2",
        title: "Severance",
        subtitle: "S02E04 · Woe's Hollow",
        media_type: "Episode",
        progress_percent: 38,
        image_url: "/wallpapers/fuji-aurora.jpg",
        play_url: `${s.jellyfin_url}/web/index.html`,
      },
      {
        id: "preview-3",
        title: "Interstellar",
        subtitle: "2014 · 1h 12m rimasti",
        media_type: "Movie",
        progress_percent: 45,
        image_url: "/wallpapers/midnight-ocean.jpg",
        play_url: `${s.jellyfin_url}/web/index.html`,
      },
    ],
    latest_items: [
      {
        id: "preview-4",
        title: "Shōgun",
        subtitle: "S01E01 · Anjin",
        media_type: "Episode",
        progress_percent: 0,
        image_url: "/tokyo-bg.jpg",
        play_url: `${s.jellyfin_url}/web/index.html`,
      },
    ],
  };
}

export async function getRemoteStatus(): Promise<RemoteServerStatus> {
  if (isTauriRuntime()) {
    return invoke<RemoteServerStatus>("get_remote_status");
  }
  const s = readFallbackSettings();
  const ip = "192.168.1.148";
  const pin = s.remote_pin.trim();
  return {
    running: s.remote_enabled,
    port: s.remote_port,
    lan_ip: ip,
    url: pin
      ? `http://${ip}:${s.remote_port}/?pin=${pin}`
      : `http://${ip}:${s.remote_port}`,
    pin_required: Boolean(pin),
  };
}

export async function syncRemoteServer(): Promise<RemoteServerStatus> {
  if (isTauriRuntime()) {
    return invoke<RemoteServerStatus>("sync_remote_server");
  }
  return getRemoteStatus();
}

let previewRunningApps: RunningAppEntry[] = [
  {
    pid: 4120,
    app_id: "youtube-tv",
    name: "YouTube TV",
    icon: "youtube",
    accent: "#FF2438",
    started_at_ms: Date.now() - 1000 * 60 * 14,
  },
  {
    pid: 4388,
    app_id: "jellyfin",
    name: "Jellyfin",
    icon: "jellyfin",
    accent: "#00A4DC",
    started_at_ms: Date.now() - 1000 * 60 * 42,
  },
];

let previewIntegrationInstalled = false;

export async function getRunningApps(): Promise<RunningAppEntry[]> {
  if (isTauriRuntime()) {
    return invoke<RunningAppEntry[]>("get_running_apps");
  }
  const mockOverrides = getPreviewMockOverrides();
  if (Array.isArray(mockOverrides.runningApps)) {
    return [...mockOverrides.runningApps];
  }
  return [...previewRunningApps];
}

export async function focusRunningApp(
  pid: number,
  appName?: string,
  appId?: string
): Promise<string> {
  if (isTauriRuntime()) {
    return invoke<string>("focus_running_app", { pid, appId, appName });
  }
  return `Anteprima: ritorno a ${appName || `PID ${pid}`}`;
}

export async function closeRunningApp(pid: number): Promise<string> {
  if (isTauriRuntime()) {
    return invoke<string>("close_running_app", { pid });
  }
  previewRunningApps = previewRunningApps.filter((a) => a.pid !== pid);
  return "Applicazione chiusa.";
}

export async function lowerOverlayWindow(): Promise<void> {
  if (isTauriRuntime()) {
    await invoke<void>("lower_overlay_window");
  }
}

export async function getDesktopIntegrationStatus(): Promise<DesktopIntegrationStatus> {
  if (isTauriRuntime()) {
    return invoke<DesktopIntegrationStatus>("get_desktop_integration_status");
  }
  const mockOverrides = getPreviewMockOverrides();
  const base: DesktopIntegrationStatus = {
    is_linux: true,
    openbox_detected: true,
    openbox_shortcuts_installed: previewIntegrationInstalled,
    watchdog_installed: previewIntegrationInstalled,
    autostart_configured: previewIntegrationInstalled,
    has_wmctrl: true,
    has_xdotool: true,
    has_curl: true,
    has_pactl: true,
    has_amixer: true,
    has_x11_display: true,
    local_control_port: 8766,
    watchdog_script_path: "/home/poro/.config/hometv/hometv-watchdog.sh",
    summary: previewIntegrationInstalled
      ? "Shortcut globali Openbox e Watchdog auto-restart attivi e pronti."
      : "Openbox rilevato: premi 'Installa Shortcut Globali & Watchdog' per abilitare scorciatoie sopra le app e auto-riavvio su crash/Alt+F4.",
  };
  return {
    ...base,
    ...(mockOverrides.desktopIntegration ?? {}),
  };
}

export async function installDesktopIntegration(): Promise<DesktopIntegrationResult> {
  if (isTauriRuntime()) {
    return invoke<DesktopIntegrationResult>("install_desktop_integration");
  }
  previewIntegrationInstalled = true;
  const status = await getDesktopIntegrationStatus();
  return {
    ok: true,
    status,
    message:
      "Watchdog auto-restart installato · Shortcut globali Openbox configurate e ricaricate.",
  };
}

export async function quitHomeTv(): Promise<void> {
  if (isTauriRuntime()) {
    await invoke<void>("quit_hometv");
  }
}

let previewDisplayState: DisplayState = {
  available: true,
  output: "HDMI-1",
  brightness_percent: 100,
  night_mode: false,
};

let previewNowPlaying: NowPlayingState = {
  available: true,
  playing: true,
  status: "Playing",
  title: "Blade Runner 2049 — Official Ambient Mix",
  artist: "YouTube TV · Chromium",
  player: "chromium",
};

export async function getDisplayState(): Promise<DisplayState> {
  if (isTauriRuntime()) {
    return invoke<DisplayState>("get_display_state");
  }
  return { ...previewDisplayState };
}

export async function setDisplayState(
  brightnessPercent: number,
  nightMode: boolean
): Promise<DisplayState> {
  if (isTauriRuntime()) {
    return invoke<DisplayState>("set_display_state", {
      brightnessPercent: Math.round(brightnessPercent),
      nightMode,
    });
  }
  previewDisplayState = {
    ...previewDisplayState,
    brightness_percent: Math.max(35, Math.min(100, Math.round(brightnessPercent))),
    night_mode: nightMode,
  };
  return { ...previewDisplayState };
}

export async function getNowPlaying(): Promise<NowPlayingState> {
  if (isTauriRuntime()) {
    return invoke<NowPlayingState>("get_now_playing");
  }
  return { ...previewNowPlaying };
}

export async function mediaControl(action: string): Promise<NowPlayingState> {
  if (isTauriRuntime()) {
    return invoke<NowPlayingState>("media_control", { action });
  }
  if (action === "play_pause") {
    previewNowPlaying = {
      ...previewNowPlaying,
      playing: !previewNowPlaying.playing,
      status: previewNowPlaying.playing ? "Paused" : "Playing",
    };
  }
  return { ...previewNowPlaying };
}

export async function hideOverlayWindow(): Promise<void> {
  if (isTauriRuntime()) {
    await invoke<void>("hide_overlay_window");
  }
}

export async function showMainHome(): Promise<void> {
  if (isTauriRuntime()) {
    await invoke<void>("show_main_home");
  }
}

let previewAltSpeed = false;
let previewPausedAll = false;

export async function getMediaPipeline(
  force = false
): Promise<MediaPipelineSnapshot> {
  if (isTauriRuntime()) {
    return invoke<MediaPipelineSnapshot>("get_media_pipeline", { force });
  }
  const s = readFallbackSettings();
  return {
    transmission: {
      connected: s.transmission_enabled,
      url: s.transmission_url,
      active_downloads: previewPausedAll ? 0 : 1,
      seeding_count: 1,
      paused_count: previewPausedAll ? 2 : 0,
      total_download_bps: previewPausedAll ? 0 : previewAltSpeed ? 1_200_000 : 8_400_000,
      total_upload_bps: 320_000,
      alt_speed_enabled: previewAltSpeed,
      torrents: s.transmission_enabled
        ? [
            {
              id: 1,
              name: "Dune.Part.Two.2024.2160p.WEB-DL",
              percent_done: 68,
              status: previewPausedAll ? "paused" : "downloading",
              rate_download_bps: previewPausedAll ? 0 : previewAltSpeed ? 1_200_000 : 8_400_000,
              rate_upload_bps: 180_000,
              eta_secs: 420,
              total_size_bytes: 9_600_000_000,
            },
            {
              id: 2,
              name: "Severance.S02E05.1080p",
              percent_done: 100,
              status: previewPausedAll ? "paused" : "seeding",
              rate_download_bps: 0,
              rate_upload_bps: 140_000,
              eta_secs: -1,
              total_size_bytes: 2_100_000_000,
            },
          ]
        : [],
    },
    seerr: {
      connected: s.seerr_enabled,
      url: s.seerr_url,
      pending_count: 1,
      available_count: 2,
      requests: s.seerr_enabled
        ? [
            {
              id: 101,
              title: "Dune: Part Two",
              media_type: "movie",
              status_label: "In elaborazione",
              status_code: 4,
              requested_by: "Leonardo",
              created_at: new Date().toISOString(),
            },
            {
              id: 102,
              title: "Severance",
              media_type: "tv",
              status_label: "Disponibile",
              status_code: 5,
              requested_by: "Leonardo",
              created_at: new Date().toISOString(),
            },
            {
              id: 103,
              title: "Interstellar",
              media_type: "movie",
              status_label: "Disponibile",
              status_code: 5,
              requested_by: "poro",
              created_at: new Date().toISOString(),
            },
          ]
        : [],
    },
    fetched_at_ms: Date.now(),
  };
}

export async function transmissionAction(
  action: "pause_all" | "resume_all" | "toggle_alt_speed" | "pause" | "resume",
  torrentId?: number
): Promise<string> {
  if (isTauriRuntime()) {
    return invoke<string>("transmission_action", { action, torrentId });
  }
  if (action === "pause_all" || action === "pause") previewPausedAll = true;
  if (action === "resume_all" || action === "resume") previewPausedAll = false;
  if (action === "toggle_alt_speed") previewAltSpeed = !previewAltSpeed;
  return "Comando Transmission eseguito (anteprima).";
}

export async function getOverlayState(): Promise<OverlayShowEvent | null> {
  if (isTauriRuntime()) {
    return invoke<OverlayShowEvent>("get_overlay_state");
  }
  return null;
}

export async function autoDiscoverMediaServices(): Promise<MediaDiscoveryResult> {
  if (isTauriRuntime()) {
    return invoke<MediaDiscoveryResult>("auto_discover_media_services");
  }
  return {
    jellyfin: {
      reachable: true,
      url: "http://127.0.0.1:8096",
      needs_auth: false,
      detail: "Trovato: Jellyfin HomeTV (:8096)",
    },
    transmission: {
      reachable: true,
      url: "http://127.0.0.1:9091",
      needs_auth: false,
      detail: "Pronto su http://127.0.0.1:9091 (nessun login richiesto)",
    },
    seerr: {
      reachable: true,
      url: "http://127.0.0.1:5055",
      needs_auth: true,
      detail: "Seerr v2.1.0 pronto (:5055)",
    },
  };
}

export async function showGlobalToast(
  title: string,
  subtitle: string,
  kind?: string
): Promise<void> {
  if (isTauriRuntime()) {
    await invoke<void>("show_global_toast", { title, subtitle, kind });
  }
}
