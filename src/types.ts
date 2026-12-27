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
export type ScreensaverStyle = "aerial" | "dynamic" | "minimal" | "dashboard";
export type ScreensaverDateFormat = "long" | "compact" | "numeric";
export type AnimationIntensity = "full" | "balanced" | "minimal";
export type GridDensity = "compact" | "comfortable" | "large";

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
  casaos_host: string;
  casaos_use_https: boolean;
  casaos_username: string;
  casaos_password: string;
  casaos_token: string;
  casaos_refresh_interval_secs: number;
  animations_enabled: boolean;
  animation_intensity: AnimationIntensity;
  reduced_effects: boolean;
  grid_density: GridDensity;
  card_parallax_tilt: boolean;
  launch_transition: boolean;
  screensaver_enabled: boolean;
  screensaver_idle_minutes: number;
  screensaver_style: ScreensaverStyle;
  screensaver_show_clock: boolean;
  screensaver_date_format: ScreensaverDateFormat;
  screensaver_show_insights: boolean;
  screensaver_show_services: boolean;
  telemetry_interval_secs: number;
  status_poll_interval_secs: number;
  app_order: string[];
  hidden_app_ids: string[];
  auto_check_updates: boolean;
  jellyfin_enabled: boolean;
  jellyfin_url: string;
  jellyfin_api_key: string;
  jellyfin_user_id: string;
  remote_enabled: boolean;
  remote_port: number;
  remote_pin: string;
  ui_sounds_enabled: boolean;
  ui_sounds_volume: number;
  onboarding_completed: boolean;
  ram_watchdog_enabled: boolean;
  ram_watchdog_threshold: number;
  ui_zoom: number;
  keep_alive_on_close: boolean;
  global_shortcuts_enabled: boolean;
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
  casaos_host: "127.0.0.1",
  casaos_use_https: false,
  casaos_username: "",
  casaos_password: "",
  casaos_token: "",
  casaos_refresh_interval_secs: 15,
  animations_enabled: true,
  animation_intensity: "full",
  reduced_effects: false,
  grid_density: "comfortable",
  card_parallax_tilt: true,
  launch_transition: true,
  screensaver_enabled: true,
  screensaver_idle_minutes: 5,
  screensaver_style: "aerial",
  screensaver_show_clock: true,
  screensaver_date_format: "long",
  screensaver_show_insights: true,
  screensaver_show_services: true,
  telemetry_interval_secs: 5,
  status_poll_interval_secs: 20,
  app_order: [],
  hidden_app_ids: [],
  auto_check_updates: true,
  jellyfin_enabled: true,
  jellyfin_url: "http://127.0.0.1:8096",
  jellyfin_api_key: "",
  jellyfin_user_id: "",
  remote_enabled: false,
  remote_port: 8765,
  remote_pin: "",
  ui_sounds_enabled: true,
  ui_sounds_volume: 45,
  onboarding_completed: false,
  ram_watchdog_enabled: true,
  ram_watchdog_threshold: 85,
  ui_zoom: 100,
  keep_alive_on_close: true,
  global_shortcuts_enabled: true,
};

export interface WallpaperPresetMeta {
  id: Exclude<WallpaperPresetId, "custom">;
  name: string;
  subtitle: string;
  preview: string;
  imageSrc: string;
  depthFgSrc?: string;
  supportsDepth: boolean;
}

export const WALLPAPER_PRESETS: WallpaperPresetMeta[] = [
  {
    id: "tokyo",
    name: "Tokyo Twilight",
    subtitle: "Aerial photo · Depth Effect",
    preview: "url('/tokyo-bg.jpg') center/cover no-repeat",
    imageSrc: "/tokyo-bg.jpg",
    depthFgSrc: "/tokyo-tower-fg.png",
    supportsDepth: true,
  },
  {
    id: "kyoto-neon",
    name: "Kyoto Neon Rain",
    subtitle: "Lantern alley · Night rain",
    preview: "url('/wallpapers/kyoto-neon.jpg') center/cover no-repeat",
    imageSrc: "/wallpapers/kyoto-neon.jpg",
    supportsDepth: false,
  },
  {
    id: "fuji-aurora",
    name: "Fuji Aurora",
    subtitle: "Mt. Fuji · Aurora borealis",
    preview: "url('/wallpapers/fuji-aurora.jpg') center/cover no-repeat",
    imageSrc: "/wallpapers/fuji-aurora.jpg",
    supportsDepth: false,
  },
  {
    id: "midnight-ocean",
    name: "Midnight Pacific",
    subtitle: "Pacific cliffs · Moonlight",
    preview: "url('/wallpapers/midnight-ocean.jpg') center/cover no-repeat",
    imageSrc: "/wallpapers/midnight-ocean.jpg",
    supportsDepth: false,
  },
  {
    id: "obsidian-prism",
    name: "Obsidian Minimal",
    subtitle: "Volcanic basalt · OLED dark",
    preview: "url('/wallpapers/obsidian-prism.jpg') center/cover no-repeat",
    imageSrc: "/wallpapers/obsidian-prism.jpg",
    supportsDepth: false,
  },
];

export type FocusZone = "topbar" | "topshelf" | "grid";

export type ActiveSurface =
  | "splash"
  | "screensaver"
  | "launch"
  | "modal"
  | "casaos"
  | "switcher"
  | "control_center"
  | "launcher";

export type LaunchTransitionPhase =
  | "idle"
  | "pressing"
  | "expanding"
  | "active_external"
  | "returning";

export interface LaunchTransitionState {
  phase: LaunchTransitionPhase;
  app: AppEntry | null;
  originRect: { left: number; top: number; width: number; height: number } | null;
  error: string | null;
}

export interface CasaServiceStatus {
  id: string;
  name: string;
  status: "running" | "stopped" | "degraded";
  source: "casaos" | "docker" | "systemd" | "port";
  port?: number;
  details?: string;
}

export interface SystemInsights {
  cpu_percent: number;
  cpu_temp_c?: number;
  load_1m: number;
  cpu_cores: number;
  ram_used_mb: number;
  ram_total_mb: number;
  ram_percent: number;
  net_rx_bytes_per_sec: number;
  net_tx_bytes_per_sec: number;
  uptime_secs: number;
  hostname: string;
  os: string;
  network_online: boolean;
  casaos_online: boolean;
  services: CasaServiceStatus[];
  source: string;
}

export type CasaConnectionStatus =
  | "online"
  | "offline"
  | "unauthenticated"
  | "error";

export type CasaAppAction = "start" | "stop" | "restart";

export interface CasaPortMapping {
  host_port?: number;
  container_port?: number;
  protocol: string;
}

export interface CasaAppItem {
  id: string;
  name: string;
  title: string;
  status: string;
  state_raw: string;
  image?: string;
  icon?: string;
  port?: number;
  ports: CasaPortMapping[];
  web_url?: string;
  is_compose: boolean;
  cpu_percent?: number;
  memory_mb?: number;
  details?: string;
}

export interface CasaDiskInfo {
  id: string;
  name: string;
  mount_point: string;
  filesystem?: string;
  total_bytes: number;
  used_bytes: number;
  available_bytes: number;
  used_percent: number;
  health?: string;
  model?: string;
}

export interface CasaNetInterface {
  name: string;
  state: string;
  ipv4?: string;
  rx_bytes_per_sec: number;
  tx_bytes_per_sec: number;
}

export interface CasaPortInfo {
  port: number;
  protocol: string;
  app_name: string;
  state: string;
}

export interface CasaNetworkInfo {
  interfaces: CasaNetInterface[];
  ports: CasaPortInfo[];
}

export interface CasaOverview {
  connection_status: CasaConnectionStatus;
  latency_ms?: number;
  server_url: string;
  casaos_version?: string;
  hostname?: string;
  os?: string;
  uptime_secs?: number;
  cpu_percent?: number;
  cpu_temp_c?: number;
  ram_used_mb?: number;
  ram_total_mb?: number;
  ram_percent?: number;
  apps: CasaAppItem[];
  services: CasaServiceStatus[];
  disks: CasaDiskInfo[];
  network: CasaNetworkInfo;
  fetched_at_ms: number;
  error_message?: string;
}

export interface CasaConnectionConfigInput {
  host: string;
  port: number;
  use_https?: boolean;
  username?: string;
  password?: string;
  token?: string;
}

export interface CasaConnectionTestResult {
  status: CasaConnectionStatus;
  reachable: boolean;
  authenticated: boolean;
  latency_ms?: number;
  server_url: string;
  version?: string;
  message: string;
}

export interface CasaActionResult {
  success: boolean;
  app_id: string;
  action: string;
  new_status: string;
  message: string;
}

export interface SettingsBackup {
  schema_version: number;
  exported_at_ms: number;
  settings: AppSettings;
  apps?: AppEntry[];
}

export interface SettingsBackupImportResult {
  settings: AppSettings;
  apps: AppEntry[];
  apps_restored: boolean;
  message: string;
}

export interface DiagnosticCheck {
  id: string;
  label: string;
  status: "ok" | "warn" | "error";
  detail: string;
}

export interface SystemDiagnostics {
  timestamp_ms: number;
  hostname: string;
  os: string;
  config_dir: string;
  apps_count: number;
  visible_apps_count: number;
  hidden_apps_count: number;
  kiosk_browser_found: boolean;
  kiosk_browser_path?: string;
  installer_summary: string;
  network_online: boolean;
  casaos_url: string;
  casaos_status: CasaConnectionStatus;
  casaos_latency_ms?: number;
  cpu_percent: number;
  ram_percent: number;
  cpu_temp_c?: number;
  checks: DiagnosticCheck[];
}

export interface RecentAppEntry {
  appId: string;
  launchedAt: number;
}

export interface UpdateInfo {
  current_version: string;
  latest_version: string;
  update_available: boolean;
  release_name: string;
  release_notes: string;
  release_url: string;
  published_at?: string;
  asset_name?: string;
  download_url?: string;
  asset_size_bytes: number;
  can_self_update: boolean;
  target_path?: string;
  self_update_note?: string;
}

export interface UpdateProgressEvent {
  stage: "downloading" | "verifying" | "replacing" | "restarting" | "error";
  downloaded_bytes: number;
  total_bytes: number;
  percent: number;
  message: string;
}

export interface UpdateInstallResult {
  installed_version: string;
  target_path: string;
  restarting: boolean;
  message: string;
}

export interface AudioSink {
  name: string;
  label: string;
  is_default: boolean;
}

export interface AudioState {
  available: boolean;
  backend: string;
  volume_percent: number;
  muted: boolean;
  active_sink?: string;
  sinks: AudioSink[];
}

export type PowerAction = "restart_app" | "suspend" | "reboot" | "power_off";

export interface PowerActionResult {
  ok: boolean;
  action: PowerAction;
  exiting_app: boolean;
  message: string;
}

export interface LanInfo {
  ip: string;
  hostname: string;
}

export interface JellyfinMediaItem {
  id: string;
  title: string;
  subtitle: string;
  media_type: string;
  progress_percent: number;
  image_url: string;
  play_url: string;
}

export interface JellyfinShelfData {
  connected: boolean;
  server_url: string;
  resume_items: JellyfinMediaItem[];
  latest_items: JellyfinMediaItem[];
  error?: string;
}

export interface RemoteServerStatus {
  running: boolean;
  port: number;
  lan_ip: string;
  url: string;
  pin_required: boolean;
  error?: string;
}

export interface RemoteCommandPayload {
  action: string;
  value?: string;
}

export interface RunningAppEntry {
  pid: number;
  app_id: string;
  name: string;
  icon: string;
  accent?: string;
  started_at_ms: number;
}

export interface GlobalActionEvent {
  action: "home" | "control_center" | "switcher" | "volume" | "mute" | string;
  audio?: AudioState;
  source?: string;
}

export interface DesktopIntegrationStatus {
  is_linux: boolean;
  openbox_detected: boolean;
  openbox_shortcuts_installed: boolean;
  watchdog_installed: boolean;
  autostart_configured: boolean;
  has_wmctrl: boolean;
  has_xdotool: boolean;
  has_curl?: boolean;
  has_pactl?: boolean;
  has_amixer?: boolean;
  has_x11_display?: boolean;
  local_control_port: number;
  watchdog_script_path: string;
  summary: string;
}

export interface DesktopIntegrationResult {
  ok: boolean;
  status: DesktopIntegrationStatus;
  message: string;
}

export interface DisplayState {
  available: boolean;
  output?: string;
  brightness_percent: number;
  night_mode: boolean;
}

export interface NowPlayingState {
  available: boolean;
  playing: boolean;
  status: string;
  title: string;
  artist: string;
  player: string;
}

export type OverlayKind = "control_center" | "switcher" | "volume_hud";

export interface OverlayShowEvent {
  kind: OverlayKind;
  audio?: AudioState;
}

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
