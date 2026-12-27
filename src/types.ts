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
