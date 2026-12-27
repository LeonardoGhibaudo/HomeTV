#!/bin/sh
# HomeTV Auto-Restart Watchdog
# Keeps HomeTV alive on DISPLAY=:0 if it crashes or is closed with Alt+F4.

export DISPLAY="${DISPLAY:-:0}"
export XAUTHORITY="${XAUTHORITY:-$HOME/.Xauthority}"
export WEBKIT_DISABLE_DMABUF_RENDERER="${WEBKIT_DISABLE_DMABUF_RENDERER:-1}"

RUNTIME_DIR="${HOME}/.config/hometv"
TARGET="${1:-${HOMETV_APPIMAGE_PATH:-$HOME/launcher.AppImage}}"
SENTINEL="${RUNTIME_DIR}/.clean-exit"
RESTART_SENTINEL="${RUNTIME_DIR}/.restart-pending"

# Prevent duplicate watchdog instances (verified via /proc cmdline to ignore recycled PIDs)
LOCKFILE="${XDG_RUNTIME_DIR:-/tmp}/hometv-watchdog-$(id -u).lock"
if [ -f "$LOCKFILE" ]; then
  OLD_PID="$(cat "$LOCKFILE" 2>/dev/null)"
  if [ -n "$OLD_PID" ] && kill -0 "$OLD_PID" 2>/dev/null; then
    if [ -r "/proc/$OLD_PID/cmdline" ]; then
      if tr '\0' ' ' < "/proc/$OLD_PID/cmdline" 2>/dev/null | grep -q "hometv-watchdog"; then
        exit 0
      fi
    else
      exit 0
    fi
  fi
fi
echo $$ > "$LOCKFILE"
trap 'rm -f "$LOCKFILE"' EXIT INT TERM

BACKOFF=1
while true; do
  if [ -f "$SENTINEL" ] && [ ! -f "$RESTART_SENTINEL" ]; then
    rm -f "$SENTINEL"
    exit 0
  fi

  # Dual-instance guard: wait if HomeTV is already alive on 127.0.0.1:8766
  if command -v curl >/dev/null 2>&1 && curl -fsS --max-time 1 "http://127.0.0.1:8766/local/ping" >/dev/null 2>&1; then
    sleep 2
    continue
  fi

  rm -f "$SENTINEL" "$RESTART_SENTINEL"
  if [ -x "$TARGET" ]; then
    START_TS="$(date +%s 2>/dev/null || echo 0)"
    "$TARGET"
    END_TS="$(date +%s 2>/dev/null || echo 0)"
  else
    sleep 3
    continue
  fi

  # Self-update or RestartApp requested: relaunch cleanly without exiting watchdog
  if [ -f "$RESTART_SENTINEL" ]; then
    rm -f "$RESTART_SENTINEL" "$SENTINEL"
    BACKOFF=1
    sleep 1
    continue
  fi

  # Intentional exit (PowerOff / Reboot / Explicit Quit): stop respawning
  if [ -f "$SENTINEL" ]; then
    rm -f "$SENTINEL"
    exit 0
  fi

  # Crash or Alt+F4: reset backoff after >=5s uptime, otherwise back off (2s -> 5s -> 10s)
  UPTIME=$((END_TS - START_TS))
  if [ "$UPTIME" -ge 5 ]; then
    BACKOFF=1
    sleep 1
  else
    sleep "$BACKOFF"
    if [ "$BACKOFF" -lt 2 ]; then
      BACKOFF=2
    elif [ "$BACKOFF" -lt 5 ]; then
      BACKOFF=5
    else
      BACKOFF=10
    fi
  fi
done
