# HomeTV

**Turn any old Linux PC running CasaOS into a sleek, ultra-lightweight Apple TV / Google TV living-room experience.**

HomeTV is a fullscreen Linux desktop launcher built with **Tauri v2, React, TypeScript, and Tailwind CSS**. It is engineered from the ground up for **minimal RAM and CPU usage** on older hardware, leaving your resources free for **CasaOS**, Docker containers, Jellyfin, and local media services running in the background.

---

## The Concept

Many home servers run on repurposed mini-PCs, old laptops, or quiet desktops plugged into a living-room TV via HDMI with Linux and **CasaOS**. Navigating a traditional desktop OS from the couch is clunky, while Electron-based launchers eat hundreds of megabytes of RAM before you even play a movie.

**HomeTV** solves both problems:
- **No Electron, Tiny Footprint**: Powered by **Tauri v2** (native system WebView) and a lean **Rust** backend compiled with `opt-level = "z"`, LTO, and just 3 core crates (`tauri`, `serde`, `serde_json`). The `.deb` package is under **2 MB**.
- **True 10-Foot Living-Room UI**: Launches directly into **fullscreen** with a cinematic **Apple tvOS × Gemini Intelligence** startup sequence, fully controllable via **Xbox / standard gamepads (Gamepad API)**, keyboard/remote, or mouse.
- **Apple tvOS Liquid Glass + Depth Effect**: Ships with a twilight **Tokyo Aerial** wallpaper featuring a pixel-aligned **Depth Effect clock** (numerals sit behind the illuminated Tokyo Tower spire), a floating **Top Shelf**, and 16:9 **Liquid Glass** app cards with strictly GPU-composited (`transform` & `opacity`) animations.
- **Expandable Like Google TV**: Comes pre-seeded with **Jellyfin**, **YouTube TV** (with a Smart TV User-Agent), and **CasaOS**, plus a built-in **App Store & Catalog**, automatic Linux **`.desktop` app importer**, and manual URL/command entry.
- **Deeply Customizable**: Includes a full **Settings** panel (`settings.json`) for wallpaper presets, custom local/URL wallpapers, Liquid Glass performance tiers, clock styles, grid density, accent themes, and startup animation preferences.

---

## Key Features

### Cinematic Startup & Fullscreen Boot
- Automatically opens in **fullscreen** (configurable in Settings).
- Features an **Apple tvOS × Gemini Intelligence** startup animation (iridescent orbiting prism aurora, Pixel-style perimeter glow, Liquid Glass emblem with diagonal specular sweep, and 4-point Gemini spark) — skippable anytime via keyboard, click, or gamepad, and automatically shortened when `prefers-reduced-motion` is enabled.

### Customizable Wallpapers & Depth Effect Clock
- **5 Real Photographic Presets**: *Tokyo Twilight* (aerial photo with Tokyo Tower Depth Effect), *Kyoto Neon Rain*, *Fuji Aurora*, *Midnight Pacific*, and *Obsidian Prism* — all bundled locally as lightweight compressed JPEGs in `public/`.
- **Custom Wallpaper**: Upload any local image from disk (automatically resized and compressed to keep RAM low) or paste any `http(s)://` image URL.
- **Tunable Readability**: Adjustable background dimmer slider, toggleable Depth Effect, 24h/12h clock format, and *Hero* vs *Compact* clock styles.

### Authentic Apple tvOS Surfaces & Motion
- **Dynamic Jellyfin Top Shelf**: When Jellyfin is focused on the Home screen, the Top Shelf dynamically fetches **"Continue Watching"** (with episode codes & progress bars) and **"Recently Added"** items via a zero-crate Rust HTTP client with a 5-minute TTL cache — click any poster to jump straight into playback in kiosk mode.
- **Custom CasaOS Server Manager** (`H` / StatusBar pill / Control Center): Direct server-managed integration with the CasaOS API through a zero-crate Rust HTTP/HTTPS client (configurable host/IP, port, HTTPS, optional credentials/token). Lists and controls installed CasaOS/Docker apps & containers (**Start / Stop / Restart**), supports **Sort by RAM** to spot heavy containers instantly, displays system services, storage/disk health & usage, network interfaces & mapped ports, and provides quick launch into the CasaOS Web UI — with clean offline/unauthenticated fallbacks.
- **Cinematic App-Launch Transitions**: Launching an app triggers a smooth Apple tvOS card zoom/expansion transition (`LaunchTransition`) and automatically returns cleanly when the external app closes (`hometv://app-exited`) or regains focus.
- **3D Parallax & Specular Tilt**: Focused 16:9 Liquid Glass cards respond with subtle `requestAnimationFrame`-driven 3D parallax tilt and diagonal glass specular sheen, all strictly GPU-composited (`transform` & `opacity`).
- **Hardware-Ready Global Control Center** (`C` / `F9` / `Super+C` / Gamepad `Start` or `Guide`): Slide-over Apple tvOS Control Center that can be raised **globally over running apps (YouTube, Jellyfin, Kodi, etc.)** via Openbox shortcuts or the Xbox Guide button. Features **TV Audio controls** (PulseAudio `pactl` / ALSA `amixer` volume slider, mute, and HDMI/analog output sink switcher), **UI Zoom controls** (`75%–150%`), **Active App Return banner**, **LAN IP readout**, **Smartphone Web Remote toggle + QR Code**, **2-step safe Power Menu**, Liquid Glass tier switching, Screen Saver trigger, and live CPU/RAM/temp/services snapshot.
- **Global Volume HUD & Cross-App Shortcuts**: Instant floating Liquid Glass Volume slider & mute HUD triggered via media keys, `PageUp`/`PageDown`/`]`/`[`/`M`, `Ctrl+Alt+↑/↓/M`, or Gamepad `LB`/`RB` — works both inside HomeTV and globally over fullscreen kiosk apps via the loopback-only Local Control Server (`127.0.0.1:8766`).
- **Crash & `Alt+F4` Resilience (Auto-Restart Watchdog)**: Built-in `CloseRequested` guard prevents accidental `Alt+F4` exits (returning cleanly to Home), paired with a 1-click Linux **Auto-Restart Watchdog + Openbox Global Shortcuts** installer in Settings that automatically relaunches HomeTV within 1 second if it ever crashes or is killed.
- **Global Running Apps Switcher** (`/` · `F10` · `Super+Tab` · `Ctrl/Cmd+K` · Gamepad `X`): Tracks live launched apps with one-click **Resume window** (`wmctrl`/`xdotool`) and **Close (`SIGTERM`)**, alongside Recents, Return-to-Home, and instant search.
- **100% Universal Keyboard & Gamepad Menu Traversal + UI Zoom**: Every modal, tab, toggle, button, and range slider is navigable via Arrow keys / D-Pad / Left Stick (`←`/`→` adjusts focused sliders, `LB`/`RB` switches modal tabs, `Home`/`Alt+Home`/`Back` returns to Home), with persistent **UI Zoom (`75%–150%`, `Ctrl/Cmd + +/-/0`)** for any TV viewing distance.
- **Transmission (`:9091`) & Seerr / Jellyseerr (`:5055`) Media Pipeline (v1.4)**: Zero-crate Rust RPC/REST clients powering live active download progress & latest media requests on the **Screen Saver** (*Aerial*, *Dynamic*, *Dashboard*), a clickable **Home Screen Media Pipeline Widget**, a full **Media Pipeline Drawer** (Pause/Resume All, Turtle/Alt-Speed toggle), **Phone Remote** quick Transmission controls, and Store presets for Seerr (`:5055`) & Transmission (`:9091`).
- **Global Live Toast Notifications over All Apps (v1.4)**: Background watcher detects Transmission download completions and Seerr requests becoming **Available**, displaying a non-focus-stealing Liquid Glass Toast Overlay right over YouTube TV, Jellyfin, or any running app.
- **Jellyfin Forced TV Mode (v1.4)**: Launches Jellyfin like a native Smart TV app (auto-detecting `jellyfin-media-player --tv --fullscreen` if installed, or enforcing the Smart TV User-Agent for remote/gamepad navigation).
- **Single-Instance App Reuse & Working App Switcher (`WM_CLASS`, v1.4)**: Clicking an already-running app from Home or the App Switcher focuses its existing X11 window via `WM_CLASS` (`hometv-<app_id>`) instead of spawning duplicate Chromium processes on 3 GB RAM servers.
- **True Floating Overlays over YouTube & Jellyfin (v1.3–v1.4)**: Dedicated borderless, always-on-top Overlay WebView (`?window=overlay`) for **Control Center**, **App Switcher**, **Volume HUD**, and **Toast Notifications** — with persistent `ui_zoom` synchronization and reliable Phone Remote routing.
- **Smartphone Web Remote v1.3 (`:8765`)**: Opt-in zero-crate Rust HTTP/1.1 remote server with QR Code pairing, **live touch Volume Slider** (`0–100%`), **Audio Output Sink switcher**, **collapsible Virtual Touchpad / Mouse** (`xdotool` drag, tap-click, right-click, scroll), **Global Night Mode & Brightness (`xrandr`)**, **Now Playing (`playerctl`/MPRIS)** metadata & controls, and automatic external-app X11 forwarding (YouTube TV, Jellyfin, Kodi).
- **Global Night Mode, Brightness & Now Playing**: Adjust display brightness (`35%–100%`) and warm Night Mode gamma globally over all apps via `xrandr`, and control live playback (`playerctl`/MPRIS) from both the Floating Control Center Overlay and Phone Remote.
- **tvOS Synthetic UI Sounds & 4-Step Onboarding Wizard**: 0-KB Web Audio API acoustic feedback for focus, select, back, launch, and alerts (configurable volume & mute) plus a Liquid Glass first-run setup wizard (replayable anytime from Settings).
- **Low-RAM Watchdog (~3 GB Servers)**: Automatically monitors memory pressure and displays a discreet Liquid Glass alert banner when RAM exceeds the configured threshold (default 85%), with a one-click shortcut to open **CasaOS Manager sorted by RAM usage**.
- **App Switcher & Quick Search** (`/` / `F` / `Ctrl|Cmd+K` / Gamepad `X`): tvOS-style fast search and recent app switcher.
- **4-Style Idle Screen Saver** (`L` or automatic on idle): Choose between **Aerial** (classic tvOS), **Dynamic** (crossfading rotating photographic aerials, GPU-composited iridescent Liquid Prism aurora ribbons, ambient floating bokeh motes, kinetic breathing clock, and floating telemetry/services dock), **Minimal** (OLED-friendly tranquil clock), and **Dashboard** (living-room server HUD with live CPU/temp/RAM/network & CasaOS services). Preserves OLED pixel-shift drift and zero idle telemetry polling when closed.

### Expanded Settings & Management Utilities (`settings.json`)
- **5-Tab Settings Panel** (`S`): *Wallpaper*, *Appearance* (Liquid Glass tiers, animation intensity, reduced-effects mode for vintage GPUs, grid density & columns), *Screensaver* (4 styles, widgets, date/time format, idle minutes), *CasaOS* (host/port/HTTPS/credentials/token, live connection test, refresh intervals), and *Apps & System* (**one-click GitHub Releases `.AppImage` self-updater**, tvOS UI sounds, Low-RAM Watchdog threshold, Dynamic Jellyfin Top Shelf config + connection test, Smartphone LAN Remote + QR preview, replayable v1.0 Onboarding Wizard, reorder/hide apps without deleting them, JSON settings/apps backup export & import with automatic credential/API-key/PIN redaction, and one-click diagnostics).

### Lightweight Self-Updater (Linux `.AppImage`)
- Checks GitHub Releases (`LeonardoGhibaudo/HomeTV`) once shortly after startup (configurable via `auto_check_updates`) and displays a discreet Apple TV-style update pill in the Status Bar and Settings when a newer release is available.
- Streams the `.AppImage` directly to `<target>.new` via `curl` (~3 MB RAM footprint — never buffers the 80 MB binary in heap), verifies the Linux ELF header and exact byte size, sets `chmod +x` (`0755`), atomically replaces the active `.AppImage` (leaving `apps.json` and `settings.json` untouched), and cleanly restarts on the active `DISPLAY` (default `:0`).

### Liquid Glass & Low-RAM Performance Modes
- **3 Liquid Glass Quality Tiers**: *Ultra Glass* (full blur & saturation), *Balanced* (lighter blur for older integrated GPUs), and *Performance* (zero `backdrop-filter` blur for maximum frame rate on vintage hardware).
- **Custom Layout**: Choose auto or fixed grid columns (`3`, `4`, `5`), toggle Top Shelf, card labels, bottom hints bar, and auto vs fixed accent color.
- **Optimized Rust Backend**:
  - Concurrent TCP probes with a 300ms timeout and 10-second TTL cache for **Network** and **CasaOS** status (customizable CasaOS port).
  - Low-RAM Chromium kiosk launch flags (`--kiosk --app=... --renderer-process-limit=2 --disable-extensions --disable-sync --disable-background-networking`) with automatic Firefox `--kiosk` fallback.
  - Background child-process reaper to prevent zombie processes.

### Built-in App Store & `.desktop` Importer
- **Catalog & Store**: 20 curated apps across TV Web App presets (Jellyfin, Plex, Emby, YouTube TV, Twitch, CasaOS, Home Assistant, Immich, Navidrome, Nextcloud) and native Linux apps (Kodi, Jellyfin Media Player, VLC, MPV, Moonlight, RetroArch, Steam, Spotify, Firefox, qBittorrent) installable via `flatpak`, `apt`, `dnf`, or `pacman`.
- **Linux `.desktop` Importer**: Scans XDG application directories so you can add already-installed Linux software to your TV grid in one click.
- **Manual Entry**: Add any `kiosk_url` (with optional Smart TV User-Agent) or native Linux `command`.

---

## Controls

| Action | Keyboard / Remote | Xbox / Gamepad |
| --- | --- | --- |
| Navigate 3 zones & all modals/sliders | `↑` `↓` `←` `→` | D-Pad / Left Stick |
| Launch / Select / Toggle | `Enter` / `Space` | `A` |
| Back / Close overlay or modal | `Esc` | `B` |
| Return to Home (global & in-app) | `Home` · `Alt+Home` · `Super+H` | `Back` / `Guide` |
| Open Global Control Center (over any app) | `C` · `F9` · `Super+C` | `Start` / `Guide` |
| Open Global App Switcher / Search | `/` · `F10` · `Super+Tab` · `Ctrl/Cmd+K` | `X` |
| Volume Up / Down / Mute (global HUD) | `Vol±` · `PageUp`/`PageDown` · `]`/`[` · `M` · `Ctrl+Alt+↑/↓/M` | `LB` / `RB` (Home) |
| Switch Modal Tabs | `←` `→` on tabs | `LB` / `RB` |
| UI Zoom In / Out / Reset (75%–150%) | `Ctrl/Cmd + +` · `-` · `0` | *(via Control Center / Settings)* |
| Open CasaOS Manager | `H` | *(via Top Bar / Control Center)* |
| Open Store / Add App | `A` or `+` | `Y` |
| Open Settings | `S` | *(via Top Bar / Control Center)* |
| Trigger Idle Screen Saver | `L` | *(via Control Center)* |
| Remove focused app | `Delete` | *(via card `×`)* |
| Toggle Fullscreen | `F11` | — |

*(Gamepad polling only activates when a controller is connected — 0% idle CPU overhead otherwise.)*

---

## Installation on Linux

Download the latest Linux release from the **[Releases](../../releases)** page:

### Option 1 — `.deb` Package (Recommended for Debian / Ubuntu / CasaOS)
```bash
sudo apt install ./HomeTV_*_amd64.deb
```

### Option 2 — `.AppImage` (Universal Linux)
```bash
chmod +x HomeTV_*_amd64.AppImage
./HomeTV_*_amd64.AppImage
```

### Option 3 — `.rpm` Package (Fedora / RHEL)
```bash
sudo dnf install ./HomeTV-*.x86_64.rpm
```

### Minimal Debian Netinst + Openbox TV Setup (Automated)
For headless or minimal Debian Netinst HTPCs running **Xorg + Openbox + xinit + CasaOS** (~3 GB RAM), use the idempotent setup script in [`scripts/setup-debian.sh`](./scripts/setup-debian.sh):
```bash
# Preview all packages and files without modifying the system
bash scripts/setup-debian.sh --dry-run --user poro --appimage /home/poro/launcher.AppImage

# Install minimal runtime deps + Openbox rc.xml + autostart + watchdog + .xinitrc
sudo bash scripts/setup-debian.sh --user poro --appimage /home/poro/launcher.AppImage --with-power-sudoers
```
What `setup-debian.sh` installs and configures:
- **Runtime packages**: `xorg`, `openbox`, `xinit`, `libwebkit2gtk-4.1-0`, `libfuse2t64` (or `libfuse2` on Debian 12), `curl`, `xdotool`, `wmctrl`, `pulseaudio-utils` / `alsa-utils`, `chromium` (or `firefox-esr`), and `fonts-dejavu-core`.
- **X11 & WebKitGTK environment**: `~/.xinitrc` sets `DISPLAY=:0` and `WEBKIT_DISABLE_DMABUF_RENDERER=1` before launching `exec openbox-session`.
- **Openbox `rc.xml` & Global Shortcuts**: Installs [`scripts/openbox-rc.template.xml`](./scripts/openbox-rc.template.xml) (and Settings → *Installa Shortcut Globali & Watchdog* validates XML structure, removes conflicting default keybinds such as `C-A-Up`/`C-A-Down`, and preserves `.hometv.bak` backups).
- **Auto-Restart Watchdog**: Installs [`scripts/hometv-watchdog.sh`](./scripts/hometv-watchdog.sh) into `~/.config/hometv/hometv-watchdog.sh` with `/proc`-verified lockfile, dual-instance guard against `127.0.0.1:8766/local/ping`, `.restart-pending` coordination during self-updates/restarts, `.clean-exit` handling on shutdown, and crash-loop backoff (`1s → 2s → 5s → 10s`).

### Recommended Runtime Dependencies & External App Remote Control
To launch `kiosk_url` web apps (such as YouTube TV with isolated `--class` and `--user-data-dir` profiles) and forward **Smartphone Web Remote** D-Pad/Select/Back/Play/Text commands to active external windows on `DISPLAY=:0`, install:
```bash
sudo apt update && sudo apt install -y chromium curl xdotool wmctrl pulseaudio-utils alsa-utils
```
To install Linux apps directly from the built-in Store, `flatpak` is recommended (HomeTV also auto-detects `apt`, `dnf`, and `pacman`).

### Optional: Passwordless Power Controls on Headless Debian + Openbox
If your HTPC runs minimal Xorg + Openbox without a desktop session manager (polkit), allow your user to run `systemctl poweroff/reboot/suspend` from the Control Center Power Menu without a password prompt:
```bash
echo "$USER ALL=(ALL) NOPASSWD: /bin/systemctl poweroff, /bin/systemctl reboot, /bin/systemctl suspend, /usr/bin/systemctl poweroff, /usr/bin/systemctl reboot, /usr/bin/systemctl suspend" | sudo tee /etc/sudoers.d/hometv-power
sudo chmod 0440 /etc/sudoers.d/hometv-power
```

---

## Configuration Files

HomeTV stores its local configuration in your standard XDG config directory:
- **Apps list**: `~/.config/com.hometv.launcher/apps.json`
- **Settings**: `~/.config/com.hometv.launcher/settings.json`

See [`apps.example.json`](./apps.example.json) for a sample app list schema.

### Optional Environment Variables
- `HOMETV_APPS_FILE`: Custom file path for `apps.json` (`settings.json` is stored alongside it).
- `HOMETV_BROWSER`: Explicit browser binary or path for `kiosk_url` apps (e.g., `chromium`, `google-chrome`, `firefox`).
- `HOMETV_APPIMAGE_PATH`: Explicit path to the `.AppImage` replaced by the self-updater (defaults to `$APPIMAGE`, `$HOME/launcher.AppImage`, or `/home/poro/launcher.AppImage`).
- `HOMETV_UPDATE_REPO`: Override the `owner/repo` slug checked for GitHub Releases (defaults to `LeonardoGhibaudo/HomeTV`).

---

## Building from Source

### Linux System Dependencies (Debian / Ubuntu)
```bash
sudo apt update
sudo apt install -y libwebkit2gtk-4.1-dev build-essential curl wget file \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
```

### Development, Tests & Release Build
```bash
# Install frontend dependencies
npm install

# Run in development mode
npm run tauri dev

# Run frontend production build and Rust unit tests
npm run build
cargo test --manifest-path src-tauri/Cargo.toml

# Build Linux release bundles (.AppImage, .deb, .rpm)
npm run tauri build
```

---

## License

Licensed under the [MIT License](./LICENSE).
