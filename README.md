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
- **5 Built-in Presets**: *Tokyo Twilight* (real aerial photo with Tokyo Tower Depth Effect), *Kyoto Neon Rain*, *Fuji Aurora*, *Midnight Pacific*, and *Obsidian Minimal*.
- **Custom Wallpaper**: Upload any local image from disk (automatically resized and compressed to keep RAM low) or paste any `http(s)://` image URL.
- **Tunable Readability**: Adjustable background dimmer slider, toggleable Depth Effect, 24h/12h clock format, and *Hero* vs *Compact* clock styles.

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
| Navigate grid | `↑` `↓` `←` `→` | D-Pad / Left Stick |
| Launch / Select | `Enter` / `Space` | `A` |
| Back / Close modal | `Esc` | `B` |
| Open Store / Add App | `A` or `+` | `Y` |
| Open Settings | `S` | *(via Status Bar)* |
| Remove focused app | `Delete` / `Backspace` | *(via card `×`)* |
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

### Recommended Runtime Dependencies
To launch `kiosk_url` web apps in fullscreen kiosk mode, install Chromium (or Chrome, Brave, or Firefox):
```bash
sudo apt update && sudo apt install -y chromium
```
To install Linux apps directly from the built-in Store, `flatpak` is recommended (HomeTV also auto-detects `apt`, `dnf`, and `pacman`).

---

## Configuration Files

HomeTV stores its local configuration in your standard XDG config directory:
- **Apps list**: `~/.config/com.hometv.launcher/apps.json`
- **Settings**: `~/.config/com.hometv.launcher/settings.json`

See [`apps.example.json`](./apps.example.json) for a sample app list schema.

### Optional Environment Variables
- `HOMETV_APPS_FILE`: Custom file path for `apps.json` (`settings.json` is stored alongside it).
- `HOMETV_BROWSER`: Explicit browser binary or path for `kiosk_url` apps (e.g., `chromium`, `google-chrome`, `firefox`).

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
