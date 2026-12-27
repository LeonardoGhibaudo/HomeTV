#!/usr/bin/env bash
# Idempotent setup script for HomeTV on a minimal Debian Netinst TV server
# Stack: Xorg + Openbox + xinit + WebKitGTK 4.1 + FUSE (AppImage) + X11 remote tools + audio

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEMPLATE_RC="${SCRIPT_DIR}/openbox-rc.template.xml"
TEMPLATE_WD="${SCRIPT_DIR}/hometv-watchdog.sh"

DRY_RUN=0
WITH_POWER_SUDOERS=0
WITH_COMPOSITOR=0
TARGET_USER="${SUDO_USER:-${USER:-poro}}"
APPIMAGE_PATH=""

usage() {
  cat <<'EOF'
Usage: setup-debian.sh [OPTIONS]

Idempotent minimal Debian Netinst installer & configurator for HomeTV.

Options:
  --dry-run             Show planned packages and file changes without modifying the system
  --user <name>         Target Linux user account (default: $SUDO_USER or $USER or poro)
  --appimage <path>     Path to HomeTV AppImage (default: /home/<user>/launcher.AppImage)
  --with-power-sudoers  Install /etc/sudoers.d/hometv-power for passwordless reboot/poweroff/suspend
  --with-compositor     Also install lightweight picom (~8 MB RAM) for ARGB transparent overlays on Openbox
  -h, --help            Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    --user)
      [[ $# -ge 2 ]] || { echo "Error: --user requires a value" >&2; exit 1; }
      TARGET_USER="$2"
      shift 2
      ;;
    --appimage)
      [[ $# -ge 2 ]] || { echo "Error: --appimage requires a value" >&2; exit 1; }
      APPIMAGE_PATH="$2"
      shift 2
      ;;
    --with-power-sudoers)
      WITH_POWER_SUDOERS=1
      shift
      ;;
    --with-compositor)
      WITH_COMPOSITOR=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

resolve_user_home() {
  local user="$1"
  local home_dir=""
  if command -v getent >/dev/null 2>&1; then
    home_dir="$(getent passwd "$user" 2>/dev/null | cut -d: -f6 || true)"
  fi
  if [[ -z "$home_dir" ]]; then
    if [[ "$user" == "${USER:-}" && -n "${HOME:-}" ]]; then
      home_dir="$HOME"
    else
      home_dir="/home/${user}"
    fi
  fi
  printf '%s' "$home_dir"
}

TARGET_HOME="$(resolve_user_home "$TARGET_USER")"
if [[ -z "$APPIMAGE_PATH" ]]; then
  APPIMAGE_PATH="${TARGET_HOME}/launcher.AppImage"
fi

log() {
  printf '[hometv-setup] %s\n' "$*"
}

run_cmd() {
  if [[ "$DRY_RUN" -eq 1 ]]; then
    printf '[dry-run] %s\n' "$*"
  else
    "$@"
  fi
}

run_as_root() {
  if [[ "$DRY_RUN" -eq 1 ]]; then
    printf '[dry-run] (root) %s\n' "$*"
  elif [[ "$(id -u)" -eq 0 ]]; then
    "$@"
  elif command -v sudo >/dev/null 2>&1; then
    sudo "$@"
  else
    echo "Error: root privileges or sudo required to run: $*" >&2
    exit 1
  fi
}

detect_fuse_package() {
  if command -v apt-cache >/dev/null 2>&1; then
    if apt-cache show libfuse2t64 >/dev/null 2>&1; then
      printf 'libfuse2t64'
      return
    fi
    if apt-cache show libfuse2 >/dev/null 2>&1; then
      printf 'libfuse2'
      return
    fi
  fi
  # Debian 13+ / Trixie defaults to libfuse2t64; Bookworm/Bullseye use libfuse2
  printf 'libfuse2t64'
}

detect_audio_package() {
  if command -v apt-cache >/dev/null 2>&1; then
    if apt-cache show pulseaudio-utils >/dev/null 2>&1; then
      printf 'pulseaudio-utils'
      return
    fi
    if apt-cache show alsa-utils >/dev/null 2>&1; then
      printf 'alsa-utils'
      return
    fi
  fi
  printf 'pulseaudio-utils'
}

detect_browser_package() {
  if command -v apt-cache >/dev/null 2>&1; then
    if apt-cache show chromium >/dev/null 2>&1; then
      printf 'chromium'
      return
    fi
    if apt-cache show firefox-esr >/dev/null 2>&1; then
      printf 'firefox-esr'
      return
    fi
  fi
  printf 'chromium'
}

if [[ "$DRY_RUN" -eq 0 ]]; then
  if ! command -v apt-get >/dev/null 2>&1; then
    echo "Error: apt-get not found. This script targets Debian / Debian-based systems." >&2
    exit 1
  fi
  run_as_root apt-get update
fi

FUSE_PKG="$(detect_fuse_package)"
AUDIO_PKG="$(detect_audio_package)"
BROWSER_PKG="$(detect_browser_package)"

PACKAGES=(
  xorg
  openbox
  xinit
  libwebkit2gtk-4.1-0
  "$FUSE_PKG"
  curl
  xdotool
  wmctrl
  playerctl
  x11-xserver-utils
  "$AUDIO_PKG"
  alsa-utils
  "$BROWSER_PKG"
  fonts-dejavu-core
)

if [[ "$WITH_COMPOSITOR" -eq 1 ]]; then
  PACKAGES+=(picom)
fi

# Deduplicate PACKAGES in case AUDIO_PKG == alsa-utils
DEDUP_PACKAGES=()
for pkg in "${PACKAGES[@]}"; do
  seen=0
  for existing in "${DEDUP_PACKAGES[@]:-}"; do
    if [[ "$existing" == "$pkg" ]]; then
      seen=1
      break
    fi
  done
  if [[ "$seen" -eq 0 ]]; then
    DEDUP_PACKAGES+=("$pkg")
  fi
done

log "Target user: ${TARGET_USER} (home: ${TARGET_HOME})"
log "AppImage path: ${APPIMAGE_PATH}"
log "Debian packages (${#DEDUP_PACKAGES[@]}): ${DEDUP_PACKAGES[*]}"

if [[ "$DRY_RUN" -eq 1 ]]; then
  log "Dry-run mode enabled: skipping apt-get and filesystem writes."
else
  DEBIAN_FRONTEND=noninteractive run_as_root apt-get install -y --no-install-recommends "${DEDUP_PACKAGES[@]}"
fi

HOMETV_DIR="${TARGET_HOME}/.config/hometv"
OPENBOX_DIR="${TARGET_HOME}/.config/openbox"
XINITRC_PATH="${TARGET_HOME}/.xinitrc"
RC_PATH="${OPENBOX_DIR}/rc.xml"
AUTOSTART_PATH="${OPENBOX_DIR}/autostart"
WATCHDOG_PATH="${HOMETV_DIR}/hometv-watchdog.sh"

write_user_file() {
  local dest="$1"
  local mode="$2"
  local content="$3"
  local tmp_file
  if [[ "$DRY_RUN" -eq 1 ]]; then
    printf '[dry-run] write %s (mode %s, %d bytes)\n' "$dest" "$mode" "${#content}"
    return
  fi
  mkdir -p "$(dirname "$dest")"
  tmp_file="$(mktemp "$(dirname "$dest")/.hometv.tmp.XXXXXX")"
  printf '%s' "$content" > "$tmp_file"
  chmod "$mode" "$tmp_file"
  if [[ "$(id -u)" -eq 0 && "$TARGET_USER" != "root" ]] && id "$TARGET_USER" >/dev/null 2>&1; then
    chown "$TARGET_USER":"$TARGET_USER" "$tmp_file"
  fi
  mv "$tmp_file" "$dest"
}

# 1. Watchdog script
if [[ -f "$TEMPLATE_WD" ]]; then
  TARGET_LINE="TARGET=\"\${1:-\${HOMETV_APPIMAGE_PATH:-${APPIMAGE_PATH}}}\""
  WD_CONTENT="$(HOMETV_TARGET_LINE="$TARGET_LINE" awk '
    /^TARGET=/ { print ENVIRON["HOMETV_TARGET_LINE"]; next }
    { print }
  ' "$TEMPLATE_WD")"
  GENERATED_TARGET_LINE="$(printf '%s\n' "$WD_CONTENT" | grep -m1 '^TARGET=' || true)"
  if [[ -z "$GENERATED_TARGET_LINE" || "$GENERATED_TARGET_LINE" == *'\'* ]]; then
    echo "Error: invalid generated watchdog TARGET line: ${GENERATED_TARGET_LINE}" >&2
    exit 1
  fi
  if command -v sh >/dev/null 2>&1; then
    if ! printf '%s\n' "$WD_CONTENT" | sh -n; then
      echo "Error: generated watchdog script failed sh -n syntax check" >&2
      exit 1
    fi
  fi
else
  echo "Error: missing template ${TEMPLATE_WD}" >&2
  exit 1
fi
write_user_file "$WATCHDOG_PATH" "0755" "${WD_CONTENT}"$'\n'

# 2. ~/.xinitrc
XINITRC_CONTENT="#!/bin/sh
# Minimal Xorg + Openbox TV session for HomeTV
export DISPLAY=\"\${DISPLAY:-:0}\"
export WEBKIT_DISABLE_DMABUF_RENDERER=\"\${WEBKIT_DISABLE_DMABUF_RENDERER:-1}\"
exec openbox-session
"
if [[ -f "$XINITRC_PATH" && "$DRY_RUN" -eq 0 ]]; then
  if ! grep -q "openbox-session" "$XINITRC_PATH"; then
    cp -n "$XINITRC_PATH" "${XINITRC_PATH}.hometv.bak" || true
    write_user_file "$XINITRC_PATH" "0755" "$XINITRC_CONTENT"
  else
    log "~/.xinitrc already starts openbox-session (preserved)."
  fi
else
  write_user_file "$XINITRC_PATH" "0755" "$XINITRC_CONTENT"
fi

# 3. ~/.config/openbox/rc.xml
if [[ ! -f "$TEMPLATE_RC" ]]; then
  echo "Error: missing template ${TEMPLATE_RC}" >&2
  exit 1
fi

if [[ "$DRY_RUN" -eq 1 ]]; then
  log "[dry-run] configure Openbox rc.xml at ${RC_PATH} from ${TEMPLATE_RC}"
else
  mkdir -p "$OPENBOX_DIR"
  if [[ -f "$RC_PATH" ]]; then
    cp -n "$RC_PATH" "${RC_PATH}.hometv.bak" || true
  fi
  if command -v xmllint >/dev/null 2>&1; then
    xmllint --noout "$TEMPLATE_RC"
  fi
  RC_CONTENT="$(cat "$TEMPLATE_RC")"
  write_user_file "$RC_PATH" "0644" "${RC_CONTENT}"$'\n'
fi

# 4. ~/.config/openbox/autostart (idempotent marker block)
AUTOSTART_START="# >>> HomeTV Auto-Restart Watchdog >>>"
AUTOSTART_END="# <<< HomeTV Auto-Restart Watchdog <<<"
AUTOSTART_BLOCK="${AUTOSTART_START}
\"${WATCHDOG_PATH}\" &
${AUTOSTART_END}"

if [[ "$DRY_RUN" -eq 1 ]]; then
  log "[dry-run] ensure xset DPMS off + HomeTV watchdog block in ${AUTOSTART_PATH}"
else
  EXISTING_AUTOSTART=""
  if [[ -f "$AUTOSTART_PATH" ]]; then
    cp -n "$AUTOSTART_PATH" "${AUTOSTART_PATH}.hometv.bak" || true
    EXISTING_AUTOSTART="$(cat "$AUTOSTART_PATH")"
  fi

  NEW_AUTOSTART=""
  if grep -qF "$AUTOSTART_START" <<<"$EXISTING_AUTOSTART" && grep -qF "$AUTOSTART_END" <<<"$EXISTING_AUTOSTART"; then
    NEW_AUTOSTART="$(awk -v start="$AUTOSTART_START" -v end="$AUTOSTART_END" -v block="$AUTOSTART_BLOCK" '
      BEGIN { skipping = 0 }
      index($0, start) { print block; skipping = 1; next }
      index($0, end) { skipping = 0; next }
      !skipping { print }
    ' <<<"$EXISTING_AUTOSTART")"
  else
    NEW_AUTOSTART="$EXISTING_AUTOSTART"
    if ! grep -q "xset s off" <<<"$NEW_AUTOSTART"; then
      NEW_AUTOSTART="${NEW_AUTOSTART}
xset s off -dpms &
xset s noblank &"
    fi
    NEW_AUTOSTART="${NEW_AUTOSTART}

${AUTOSTART_BLOCK}
"
  fi
  # Ensure leading blank lines are tidy
  NEW_AUTOSTART="$(printf '%s\n' "$NEW_AUTOSTART" | sed '/./,$!d')"
  write_user_file "$AUTOSTART_PATH" "0644" "${NEW_AUTOSTART}"$'\n'
fi

# 5. Optional passwordless power sudoers rule
if [[ "$WITH_POWER_SUDOERS" -eq 1 ]]; then
  SUDOERS_FILE="/etc/sudoers.d/hometv-power"
  SUDOERS_LINE="${TARGET_USER} ALL=(ALL) NOPASSWD: /bin/systemctl poweroff, /bin/systemctl reboot, /bin/systemctl suspend, /usr/bin/systemctl poweroff, /usr/bin/systemctl reboot, /usr/bin/systemctl suspend"
  if [[ "$DRY_RUN" -eq 1 ]]; then
    printf '[dry-run] (root) write %s (0440): %s\n' "$SUDOERS_FILE" "$SUDOERS_LINE"
  else
    TMP_SUDO="$(mktemp)"
    printf '%s\n' "$SUDOERS_LINE" > "$TMP_SUDO"
    chmod 0440 "$TMP_SUDO"
    if command -v visudo >/dev/null 2>&1; then
      visudo -cf "$TMP_SUDO"
    fi
    run_as_root install -m 0440 "$TMP_SUDO" "$SUDOERS_FILE"
    rm -f "$TMP_SUDO"
  fi
fi

if [[ "$DRY_RUN" -eq 0 && "$(id -u)" -eq 0 && "$TARGET_USER" != "root" ]] && id "$TARGET_USER" >/dev/null 2>&1; then
  chown -R "${TARGET_USER}:${TARGET_USER}" "$HOMETV_DIR" "$OPENBOX_DIR"
fi

log "HomeTV Debian setup complete."
log "Start Xorg + Openbox + HomeTV with: startx (as ${TARGET_USER})"
