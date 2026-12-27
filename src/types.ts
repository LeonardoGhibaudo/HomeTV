export type AppType = "kiosk_url" | "command";

export type AppSource = "preset" | "manual" | "store" | "desktop";

export interface AppEntry {
  id: string;
  name: string;
  description?: string;
  icon: string;
  type: AppType;
  target: string;
  user_agent?: string;
  accent?: string;
  category?: string;
  source?: string;
}

export interface NewAppInput {
  name: string;
  description?: string;
  icon: string;
  type: AppType;
  target: string;
  user_agent?: string;
  accent?: string;
  category?: string;
  source?: string;
}

export interface SystemStatus {
  network_online: boolean;
  casaos_online: boolean;
  config_path: string;
}

export interface InstallerCapabilities {
  os: string;
  has_flatpak: boolean;
  has_pkexec: boolean;
  system_pkg_manager: "apt" | "dnf" | "pacman" | null;
  can_install_linux_apps: boolean;
  notes: string;
}

export type CatalogKind = "web_preset" | "linux_app";

export interface CatalogItem {
  id: string;
  name: string;
  description: string;
  category: string;
  kind: CatalogKind;
  icon: string;
  accent: string;
  target: string;
  user_agent?: string;
  flatpak_id?: string;
  system_package?: string;
  already_in_launcher: boolean;
  flatpak_installed: boolean;
  system_installed: boolean;
}

export type SearchBackend = "auto" | "flatpak" | "system";

export interface SystemSearchResult {
  id: string;
  name: string;
  description: string;
  backend: "flatpak" | "apt" | "dnf" | "pacman";
  launch_command: string;
}

export interface SystemSearchResponse {
  results: SystemSearchResult[];
  backend_available: boolean;
  message?: string;
}

export type InstallMethod = "auto" | "flatpak" | "system" | "web_preset";

export interface InstallCatalogInput {
  catalog_id: string;
  method?: InstallMethod;
  custom_url?: string;
}

export interface InstallSystemAppInput {
  id: string;
  name: string;
  description?: string;
  backend: "flatpak" | "apt" | "dnf" | "pacman";
  launch_command?: string;
}

export interface InstallResult {
  apps: AppEntry[];
  added_app: AppEntry;
  message: string;
}

export interface DesktopAppEntry {
  desktop_id: string;
  name: string;
  description?: string;
  exec_cmd: string;
  icon: string;
  raw_icon?: string;
  categories: string[];
  terminal: boolean;
  already_added: boolean;
  desktop_path: string;
}

export interface DesktopImportInput {
  desktop_id: string;
  name: string;
  description?: string;
  exec_cmd: string;
  icon: string;
  terminal?: boolean;
  accent?: string;
}

export type AddModalTab = "store" | "desktop" | "manual";

export type WallpaperPresetId =
  | "tokyo"
  | "kyoto-neon"
  | "fuji-aurora"
  | "midnight-ocean"
  | "obsidian-prism"
  | "custom";

export type ClockStyle = "depth" | "compact";
export type GlassQuality = "ultra" | "balanced" | "performance";
export type AccentMode = "auto" | "custom";
export type GridColumnsMode = "auto" | "3" | "4" | "5";
export type StartupStyle = "gemini_tvos" | "minimal";

export interface AppSettings {
  wallpaper_preset: WallpaperPresetId;
  custom_wallpaper_url?: string;
  wallpaper_dim: number;
  show_clock: boolean;
  clock_depth_effect: boolean;
  clock_24h: boolean;
  clock_style: ClockStyle;
  glass_quality: GlassQuality;
  accent_mode: AccentMode;
  custom_accent: string;
  show_top_shelf: boolean;
  grid_columns: GridColumnsMode;
  show_card_labels: boolean;
  show_hints_bar: boolean;
  startup_animation: boolean;
  startup_style: StartupStyle;
  start_fullscreen: boolean;
  casaos_port: number;
}

export const DEFAULT_SETTINGS: AppSettings = {
  wallpaper_preset: "tokyo",
  custom_wallpaper_url: undefined,
  wallpaper_dim: 32,
  show_clock: true,
  clock_depth_effect: true,
  clock_24h: true,
  clock_style: "depth",
  glass_quality: "ultra",
  accent_mode: "auto",
  custom_accent: "#38BDF8",
  show_top_shelf: true,
  grid_columns: "auto",
  show_card_labels: true,
  show_hints_bar: true,
  startup_animation: true,
  startup_style: "gemini_tvos",
  start_fullscreen: true,
  casaos_port: 80,
};

export interface WallpaperPresetMeta {
  id: Exclude<WallpaperPresetId, "custom">;
  name: string;
  subtitle: string;
  preview: string;
  supportsDepth: boolean;
}

export const WALLPAPER_PRESETS: WallpaperPresetMeta[] = [
  {
    id: "tokyo",
    name: "Tokyo Twilight",
    subtitle: "Aerial photo · Depth Effect",
    preview: "url('/tokyo-bg.jpg') center/cover no-repeat",
    supportsDepth: true,
  },
  {
    id: "kyoto-neon",
    name: "Kyoto Neon Rain",
    subtitle: "Warm crimson & indigo mist",
    preview:
      "radial-gradient(ellipse 70% 60% at 75% 22%, rgba(244,63,94,0.52), transparent 62%), radial-gradient(ellipse 65% 55% at 20% 75%, rgba(99,102,241,0.45), transparent 64%), linear-gradient(160deg, #0b0716 0%, #170d26 52%, #070912 100%)",
    supportsDepth: false,
  },
  {
    id: "fuji-aurora",
    name: "Fuji Aurora",
    subtitle: "Gemini cyan & violet glow",
    preview:
      "radial-gradient(ellipse 75% 52% at 68% 18%, rgba(36,193,224,0.48), transparent 60%), radial-gradient(ellipse 60% 50% at 28% 34%, rgba(155,114,203,0.46), transparent 64%), linear-gradient(175deg, #050d1a 0%, #0b132b 52%, #05070e 100%)",
    supportsDepth: false,
  },
  {
    id: "midnight-ocean",
    name: "Midnight Pacific",
    subtitle: "Deep slate & sapphire",
    preview:
      "radial-gradient(ellipse 75% 55% at 80% 15%, rgba(56,189,248,0.36), transparent 64%), radial-gradient(ellipse 65% 50% at 15% 80%, rgba(14,116,144,0.38), transparent 62%), linear-gradient(180deg, #040b14 0%, #081829 55%, #03070e 100%)",
    supportsDepth: false,
  },
  {
    id: "obsidian-prism",
    name: "Obsidian Minimal",
    subtitle: "Ultra-dark · OLED friendly",
    preview:
      "radial-gradient(ellipse 65% 45% at 50% 0%, rgba(148,163,184,0.2), transparent 62%), linear-gradient(180deg, #0a0c12 0%, #05060a 65%, #020306 100%)",
    supportsDepth: false,
  },
];

export const SMART_TV_USER_AGENT =
  "Mozilla/5.0 (SMART-TV; LINUX; Tizen 7.0) AppleWebKit/537.36 (KHTML, like Gecko) 94.0.4606.31/7.0 TV Safari/537.36";

export const DEFAULT_PRESETS: AppEntry[] = [
  {
    id: "jellyfin",
    name: "Jellyfin",
    description:
      "La tua libreria locale di film, serie TV e musica senza limiti.",
    icon: "jellyfin",
    type: "kiosk_url",
    target: "http://localhost:8096",
    accent: "#00A4DC",
    category: "Media",
    source: "preset",
  },
  {
    id: "youtube-tv",
    name: "YouTube TV",
    description: "Interfaccia Smart TV ottimizzata per telecomando e controller.",
    icon: "youtube",
    type: "kiosk_url",
    target: "https://www.youtube.com/tv",
    user_agent: SMART_TV_USER_AGENT,
    accent: "#FF2438",
    category: "TV & Streaming",
    source: "preset",
  },
  {
    id: "casaos",
    name: "CasaOS",
    description:
      "Pannello di controllo del server domestico, Docker e archiviazione.",
    icon: "casaos",
    type: "kiosk_url",
    target: "http://localhost",
    accent: "#2496ED",
    category: "Home Server",
    source: "preset",
  },
];
