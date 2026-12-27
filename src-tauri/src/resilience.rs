use crate::system::find_in_path;
use crate::updater::resolve_appimage_target;
use serde::{Deserialize, Serialize};
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;

pub const LOCAL_CONTROL_PORT: u16 = 8766;

const OPENBOX_MARKER_START: &str = "<!-- HomeTV Global Shortcuts Start -->";
const OPENBOX_MARKER_END: &str = "<!-- HomeTV Global Shortcuts End -->";
const AUTOSTART_MARKER_START: &str = "# >>> HomeTV Auto-Restart Watchdog >>>";
const AUTOSTART_MARKER_END: &str = "# <<< HomeTV Auto-Restart Watchdog <<<";

const HOMETV_BOUND_KEYS: &[&str] = &[
    "W-h",
    "A-Home",
    "XF86HomePage",
    "W-c",
    "A-c",
    "F9",
    "W-Tab",
    "F10",
    "XF86AudioRaiseVolume",
    "C-A-Up",
    "XF86AudioLowerVolume",
    "C-A-Down",
    "XF86AudioMute",
    "C-A-m",
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DesktopIntegrationStatus {
    pub is_linux: bool,
    pub openbox_detected: bool,
    pub openbox_shortcuts_installed: bool,
    pub watchdog_installed: bool,
    pub autostart_configured: bool,
    pub has_wmctrl: bool,
    pub has_xdotool: bool,
    pub has_curl: bool,
    pub has_pactl: bool,
    pub has_amixer: bool,
    pub has_x11_display: bool,
    pub local_control_port: u16,
    pub watchdog_script_path: String,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DesktopIntegrationResult {
    pub ok: bool,
    pub status: DesktopIntegrationStatus,
    pub message: String,
}

fn home_dir() -> PathBuf {
    env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/tmp"))
}

pub fn hometv_runtime_dir() -> PathBuf {
    home_dir().join(".config").join("hometv")
}

pub fn watchdog_script_path() -> PathBuf {
    hometv_runtime_dir().join("hometv-watchdog.sh")
}

pub fn clean_exit_sentinel_path() -> PathBuf {
    hometv_runtime_dir().join(".clean-exit")
}

pub fn restart_sentinel_path() -> PathBuf {
    hometv_runtime_dir().join(".restart-pending")
}

pub fn openbox_config_dir() -> PathBuf {
    home_dir().join(".config").join("openbox")
}

pub fn openbox_rc_path() -> PathBuf {
    openbox_config_dir().join("rc.xml")
}

pub fn openbox_autostart_path() -> PathBuf {
    openbox_config_dir().join("autostart")
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn current_uid_string() -> String {
    #[cfg(target_os = "linux")]
    {
        if let Ok(status) = fs::read_to_string("/proc/self/status") {
            for line in status.lines() {
                if let Some(rest) = line.strip_prefix("Uid:") {
                    if let Some(ruid) = rest.split_whitespace().next() {
                        return ruid.to_string();
                    }
                }
            }
        }
    }
    env::var("UID")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "1000".to_string())
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn watchdog_lock_path() -> PathBuf {
    let runtime = env::var_os("XDG_RUNTIME_DIR")
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/tmp"));
    runtime.join(format!("hometv-watchdog-{}.lock", current_uid_string()))
}

/// Writes the clean-exit sentinel so an intentional shutdown/quit does not trigger watchdog respawn.
pub fn write_clean_exit_sentinel() {
    let dir = hometv_runtime_dir();
    let _ = fs::create_dir_all(&dir);
    let _ = fs::write(clean_exit_sentinel_path(), "clean\n");
}

/// Clears any stale clean-exit sentinel on startup so future crashes/Alt+F4 are respawned.
pub fn clear_clean_exit_sentinel() {
    let _ = fs::remove_file(clean_exit_sentinel_path());
}

/// Writes the pending-restart sentinel before self-update or RestartApp exits so the watchdog
/// respawns HomeTV instead of treating the exit as a permanent shutdown.
pub fn mark_restart_in_progress() -> Result<(), String> {
    let dir = hometv_runtime_dir();
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Impossibile creare {}: {e}", dir.display()))?;
    atomic_write_file(&restart_sentinel_path(), "restart\n")
}

/// Clears any pending-restart sentinel (used for rollback if restart spawn fails).
pub fn clear_restart_sentinel() {
    let _ = fs::remove_file(restart_sentinel_path());
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn is_watchdog_lock_active_in(lock_path: &Path, proc_root: &Path) -> bool {
    let Ok(raw_pid) = fs::read_to_string(lock_path) else {
        return false;
    };
    let Ok(pid) = raw_pid.trim().parse::<u32>() else {
        return false;
    };
    if pid == 0 {
        return false;
    }

    let pid_dir = proc_root.join(pid.to_string());
    if !pid_dir.exists() {
        return false;
    }

    // Ignore zombie processes
    if let Ok(stat) = fs::read_to_string(pid_dir.join("stat")) {
        if let Some(after_comm) = stat.rfind(')') {
            let state_char = stat[after_comm + 1..].trim_start().chars().next();
            if state_char == Some('Z') {
                return false;
            }
        }
    }

    let cmdline_path = pid_dir.join("cmdline");
    match fs::read(&cmdline_path) {
        Ok(bytes) if !bytes.is_empty() => {
            let cmdline = String::from_utf8_lossy(&bytes).replace('\0', " ");
            cmdline.contains("hometv-watchdog")
        }
        _ => false,
    }
}

pub fn is_watchdog_running() -> bool {
    #[cfg(target_os = "linux")]
    {
        is_watchdog_lock_active_in(&watchdog_lock_path(), Path::new("/proc"))
    }
    #[cfg(not(target_os = "linux"))]
    {
        false
    }
}

fn atomic_write_file(path: &Path, contents: &str) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| format!("Percorso senza directory padre: {}", path.display()))?;
    fs::create_dir_all(parent)
        .map_err(|e| format!("Impossibile creare {}: {e}", parent.display()))?;

    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("hometv");
    let tmp_path = parent.join(format!(".{file_name}.tmp.{}", std::process::id()));

    fs::write(&tmp_path, contents)
        .map_err(|e| format!("Impossibile scrivere file temporaneo {}: {e}", tmp_path.display()))?;

    if let Err(e) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!(
            "Impossibile aggiornare atomicamente {}: {e}",
            path.display()
        ));
    }
    Ok(())
}

pub fn build_watchdog_script(binary_path: &Path, sentinel_path: &Path) -> String {
    let bin = binary_path.to_string_lossy();
    let sentinel = sentinel_path.to_string_lossy();
    let restart_sentinel = sentinel_path
        .parent()
        .unwrap_or_else(|| Path::new("/tmp"))
        .join(".restart-pending");
    let restart_sentinel_str = restart_sentinel.to_string_lossy();
    format!(
        r#"#!/bin/sh
# HomeTV Auto-Restart Watchdog (generated by HomeTV)
# Keeps HomeTV alive on DISPLAY=:0 if it crashes or is closed with Alt+F4.

export DISPLAY="${{DISPLAY:-:0}}"
export XAUTHORITY="${{XAUTHORITY:-$HOME/.Xauthority}}"
export WEBKIT_DISABLE_DMABUF_RENDERER="${{WEBKIT_DISABLE_DMABUF_RENDERER:-1}}"

TARGET="{bin}"
SENTINEL="{sentinel}"
RESTART_SENTINEL="{restart_sentinel_str}"

# Prevent duplicate watchdog instances (verified via /proc cmdline to ignore recycled PIDs)
LOCKFILE="${{XDG_RUNTIME_DIR:-/tmp}}/hometv-watchdog-$(id -u).lock"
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

  # If HomeTV requested an intentional exit (PowerOff / Reboot / Explicit Quit), stop respawning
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
"#
    )
}

pub fn build_openbox_keybinds_xml(port: u16) -> String {
    format!(
        r#"    {OPENBOX_MARKER_START}
    <!-- Torna alla Home HomeTV da qualsiasi app -->
    <keybind key="W-h">
      <action name="Execute"><command>curl -fsS --max-time 1 -o /dev/null http://127.0.0.1:{port}/local/home</command></action>
    </keybind>
    <keybind key="A-Home">
      <action name="Execute"><command>curl -fsS --max-time 1 -o /dev/null http://127.0.0.1:{port}/local/home</command></action>
    </keybind>
    <keybind key="XF86HomePage">
      <action name="Execute"><command>curl -fsS --max-time 1 -o /dev/null http://127.0.0.1:{port}/local/home</command></action>
    </keybind>
    <!-- Centro di Controllo Globale (condiviso sopra YouTube/Jellyfin/ecc.) -->
    <keybind key="W-c">
      <action name="Execute"><command>curl -fsS --max-time 1 -o /dev/null http://127.0.0.1:{port}/local/control-center</command></action>
    </keybind>
    <keybind key="A-c">
      <action name="Execute"><command>curl -fsS --max-time 1 -o /dev/null http://127.0.0.1:{port}/local/control-center</command></action>
    </keybind>
    <keybind key="F9">
      <action name="Execute"><command>curl -fsS --max-time 1 -o /dev/null http://127.0.0.1:{port}/local/control-center</command></action>
    </keybind>
    <!-- App Switcher Globale -->
    <keybind key="W-Tab">
      <action name="Execute"><command>curl -fsS --max-time 1 -o /dev/null http://127.0.0.1:{port}/local/switcher</command></action>
    </keybind>
    <keybind key="F10">
      <action name="Execute"><command>curl -fsS --max-time 1 -o /dev/null http://127.0.0.1:{port}/local/switcher</command></action>
    </keybind>
    <!-- Volume Globale + Slider OSD -->
    <keybind key="XF86AudioRaiseVolume">
      <action name="Execute"><command>curl -fsS --max-time 1 -o /dev/null "http://127.0.0.1:{port}/local/volume?delta=5"</command></action>
    </keybind>
    <keybind key="C-A-Up">
      <action name="Execute"><command>curl -fsS --max-time 1 -o /dev/null "http://127.0.0.1:{port}/local/volume?delta=5"</command></action>
    </keybind>
    <keybind key="XF86AudioLowerVolume">
      <action name="Execute"><command>curl -fsS --max-time 1 -o /dev/null "http://127.0.0.1:{port}/local/volume?delta=-5"</command></action>
    </keybind>
    <keybind key="C-A-Down">
      <action name="Execute"><command>curl -fsS --max-time 1 -o /dev/null "http://127.0.0.1:{port}/local/volume?delta=-5"</command></action>
    </keybind>
    <keybind key="XF86AudioMute">
      <action name="Execute"><command>curl -fsS --max-time 1 -o /dev/null http://127.0.0.1:{port}/local/mute</command></action>
    </keybind>
    <keybind key="C-A-m">
      <action name="Execute"><command>curl -fsS --max-time 1 -o /dev/null http://127.0.0.1:{port}/local/mute</command></action>
    </keybind>
    {OPENBOX_MARKER_END}"#
    )
}

pub fn default_openbox_rc_xml(port: u16) -> String {
    let keybinds = build_openbox_keybinds_xml(port);
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<openbox_config xmlns="http://openbox.org/3.4/rc" xmlns:xi="http://www.w3.org/2001/XInclude">
  <resistance>
    <strength>10</strength>
    <screen_edge_strength>20</screen_edge_strength>
  </resistance>
  <focus>
    <focusNew>yes</focusNew>
    <followMouse>no</followMouse>
    <focusLast>yes</focusLast>
    <underMouse>no</underMouse>
    <focusDelay>200</focusDelay>
    <raiseOnFocus>no</raiseOnFocus>
  </focus>
  <placement>
    <policy>Smart</policy>
    <center>yes</center>
    <monitor>Primary</monitor>
    <primaryMonitor>1</primaryMonitor>
  </placement>
  <theme>
    <name>Clearlooks</name>
    <titleLayout>NLIMC</titleLayout>
    <keepBorder>no</keepBorder>
    <animateIconify>no</animateIconify>
    <font place="ActiveWindow">
      <name>sans</name>
      <size>10</size>
      <weight>bold</weight>
      <slant>normal</slant>
    </font>
    <font place="InactiveWindow">
      <name>sans</name>
      <size>10</size>
      <weight>normal</weight>
      <slant>normal</slant>
    </font>
  </theme>
  <desktops>
    <number>1</number>
    <firstdesk>1</firstdesk>
    <names>
      <name>TV</name>
    </names>
    <popupTime>0</popupTime>
  </desktops>
  <resize>
    <drawContents>yes</drawContents>
    <popupShow>Nonpixel</popupShow>
    <popupPosition>Center</popupPosition>
  </resize>
  <margins>
    <top>0</top>
    <bottom>0</bottom>
    <left>0</left>
    <right>0</right>
  </margins>
  <dock>
    <position>TopLeft</position>
    <floatingX>0</floatingX>
    <floatingY>0</floatingY>
    <noStrut>no</noStrut>
    <stacking>Above</stacking>
    <direction>Vertical</direction>
    <autoHide>no</autoHide>
    <hideDelay>300</hideDelay>
    <showDelay>300</showDelay>
    <moveButton>Middle</moveButton>
  </dock>
  <keyboard>
    <chainQuitKey>C-g</chainQuitKey>
    <keybind key="A-F4">
      <action name="Close"/>
    </keybind>
    <keybind key="A-Tab">
      <action name="NextWindow">
        <finalactions>
          <action name="Focus"/>
          <action name="Raise"/>
          <action name="Unshade"/>
        </finalactions>
      </action>
    </keybind>
{keybinds}
  </keyboard>
  <mouse>
    <dragThreshold>1</dragThreshold>
    <doubleClickTime>500</doubleClickTime>
    <screenEdgeWarpTime>0</screenEdgeWarpTime>
    <context name="Frame">
      <mousebind button="A-Left" action="Press">
        <action name="Focus"/>
        <action name="Raise"/>
      </mousebind>
      <mousebind button="A-Left" action="Drag">
        <action name="Move"/>
      </mousebind>
    </context>
    <context name="Root">
      <mousebind button="Right" action="Press">
        <action name="ShowMenu">
          <menu>root-menu</menu>
        </action>
      </mousebind>
    </context>
  </mouse>
  <applications>
    <application name="hometv*">
      <decor>no</decor>
      <maximized>true</maximized>
      <fullscreen>true</fullscreen>
    </application>
    <application class="Hometv*">
      <decor>no</decor>
      <maximized>true</maximized>
      <fullscreen>true</fullscreen>
    </application>
  </applications>
</openbox_config>
"#
    )
}

fn find_tag_end(xml: &str, start: usize) -> Option<usize> {
    let bytes = xml.as_bytes();
    let mut i = start;
    let mut quote: Option<u8> = None;
    while i < bytes.len() {
        let b = bytes[i];
        if b >= 0x80 {
            let ch_len = xml[i..].chars().next().map(|c| c.len_utf8()).unwrap_or(1);
            i += ch_len;
            continue;
        }
        if let Some(q) = quote {
            if b == q {
                quote = None;
            }
        } else {
            match b {
                b'"' | b'\'' => quote = Some(b),
                b'>' => return Some(i),
                _ => {}
            }
        }
        i += 1;
    }
    None
}

fn extract_attr_value<'a>(tag: &'a str, attr_name: &str) -> Option<&'a str> {
    let bytes = tag.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'"' || bytes[i] == b'\'' {
            let q = bytes[i];
            i += 1;
            while i < bytes.len() && bytes[i] != q {
                if bytes[i] >= 0x80 {
                    i += tag[i..].chars().next().map(|c| c.len_utf8()).unwrap_or(1);
                } else {
                    i += 1;
                }
            }
            if i < bytes.len() {
                i += 1;
            }
            continue;
        }
        if bytes[i] >= 0x80 {
            i += tag[i..].chars().next().map(|c| c.len_utf8()).unwrap_or(1);
            continue;
        }
        if tag[i..].starts_with(attr_name) {
            let prev_ok = i == 0 || bytes[i - 1].is_ascii_whitespace();
            let after_name = i + attr_name.len();
            if prev_ok && after_name < bytes.len() {
                let rest = &tag[after_name..];
                let trimmed = rest.trim_start();
                if let Some(after_eq) = trimmed.strip_prefix('=') {
                    let after_eq = after_eq.trim_start();
                    let quote_char = after_eq.chars().next()?;
                    if quote_char == '"' || quote_char == '\'' {
                        let inner = &after_eq[1..];
                        if let Some(end_q) = inner.find(quote_char) {
                            return Some(&inner[..end_q]);
                        }
                    }
                }
            }
        }
        i += 1;
    }
    None
}

fn is_tag_boundary(xml: &str, idx: usize) -> bool {
    match xml.as_bytes().get(idx) {
        Some(b) => b.is_ascii_whitespace() || *b == b'>' || *b == b'/',
        None => true,
    }
}

fn remove_conflicting_keybinds(xml: &str) -> String {
    let mut out = String::with_capacity(xml.len());
    let mut i = 0;
    let bytes = xml.as_bytes();

    while i < bytes.len() {
        if xml[i..].starts_with("<!--") {
            if let Some(end_c) = xml[i + 4..].find("-->") {
                let end = i + 4 + end_c + 3;
                out.push_str(&xml[i..end]);
                i = end;
                continue;
            } else {
                out.push_str(&xml[i..]);
                break;
            }
        }

        if xml[i..].starts_with("<keybind") && is_tag_boundary(xml, i + "<keybind".len()) {
            if let Some(tag_end) = find_tag_end(xml, i) {
                let open_tag = &xml[i..=tag_end];
                let is_self_closing = xml[..tag_end].trim_end().ends_with('/');
                let key_val = extract_attr_value(open_tag, "key");
                if key_val.is_some_and(|k| HOMETV_BOUND_KEYS.contains(&k)) {
                    let block_end = if is_self_closing {
                        tag_end + 1
                    } else {
                        let mut depth = 1usize;
                        let mut j = tag_end + 1;
                        let mut found_end = None;
                        while j < bytes.len() {
                            if xml[j..].starts_with("<!--") {
                                if let Some(ec) = xml[j + 4..].find("-->") {
                                    j = j + 4 + ec + 3;
                                    continue;
                                }
                                break;
                            }
                            if xml[j..].starts_with("<keybind")
                                && is_tag_boundary(xml, j + "<keybind".len())
                            {
                                if let Some(inner_end) = find_tag_end(xml, j) {
                                    if !xml[..inner_end].trim_end().ends_with('/') {
                                        depth += 1;
                                    }
                                    j = inner_end + 1;
                                    continue;
                                }
                            } else if xml[j..].starts_with("</keybind") {
                                if let Some(close_end) = find_tag_end(xml, j) {
                                    depth = depth.saturating_sub(1);
                                    j = close_end + 1;
                                    if depth == 0 {
                                        found_end = Some(j);
                                        break;
                                    }
                                    continue;
                                }
                            }
                            let ch_len = if bytes[j] < 0x80 {
                                1
                            } else {
                                xml[j..].chars().next().map(|c| c.len_utf8()).unwrap_or(1)
                            };
                            j += ch_len;
                        }
                        found_end.unwrap_or(tag_end + 1)
                    };

                    // Strip leading spaces/tabs on the removed block's line and a single trailing newline
                    while out.ends_with(' ') || out.ends_with('\t') {
                        out.pop();
                    }
                    i = block_end;
                    if xml[i..].starts_with("\r\n") {
                        i += 2;
                    } else if xml[i..].starts_with('\n') {
                        i += 1;
                    }
                    continue;
                }
            }
        }

        let ch_len = xml[i..].chars().next().map(|c| c.len_utf8()).unwrap_or(1);
        out.push_str(&xml[i..i + ch_len]);
        i += ch_len;
    }

    out
}

fn expand_self_closing_keyboard(xml: &str) -> String {
    let mut out = String::with_capacity(xml.len() + 32);
    let mut i = 0;
    let bytes = xml.as_bytes();

    while i < bytes.len() {
        if xml[i..].starts_with("<!--") {
            if let Some(end_c) = xml[i + 4..].find("-->") {
                let end = i + 4 + end_c + 3;
                out.push_str(&xml[i..end]);
                i = end;
                continue;
            }
        }

        if xml[i..].starts_with("<keyboard") && is_tag_boundary(xml, i + "<keyboard".len()) {
            if let Some(tag_end) = find_tag_end(xml, i) {
                if xml[..tag_end].trim_end().ends_with('/') {
                    let open_body = xml[i..tag_end].trim_end();
                    let open_without_slash = open_body.strip_suffix('/').unwrap_or(open_body).trim_end();
                    out.push_str(open_without_slash);
                    out.push_str(">\n  </keyboard>");
                    i = tag_end + 1;
                    continue;
                }
            }
        }

        let ch_len = xml[i..].chars().next().map(|c| c.len_utf8()).unwrap_or(1);
        out.push_str(&xml[i..i + ch_len]);
        i += ch_len;
    }

    out
}

fn find_outside_comments(xml: &str, needle: &str) -> Option<usize> {
    let mut i = 0;
    while i < xml.len() {
        if xml[i..].starts_with("<!--") {
            if let Some(end_c) = xml[i + 4..].find("-->") {
                i = i + 4 + end_c + 3;
                continue;
            }
            return None;
        }
        if xml[i..].starts_with(needle) {
            return Some(i);
        }
        let ch_len = xml[i..].chars().next().map(|c| c.len_utf8()).unwrap_or(1);
        i += ch_len;
    }
    None
}

fn is_valid_xml_entity(rest: &str) -> bool {
    if rest.starts_with("amp;")
        || rest.starts_with("lt;")
        || rest.starts_with("gt;")
        || rest.starts_with("quot;")
        || rest.starts_with("apos;")
    {
        return true;
    }
    if let Some(num_part) = rest.strip_prefix('#') {
        if let Some(semi) = num_part.find(';') {
            let digits = &num_part[..semi];
            if let Some(hex) = digits.strip_prefix('x').or_else(|| digits.strip_prefix('X')) {
                return !hex.is_empty() && hex.bytes().all(|b| b.is_ascii_hexdigit());
            }
            return !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit());
        }
    }
    false
}

/// Validates structural XML 1.0 well-formedness and Openbox 3.4 `rc.xml` rules before writing.
pub fn validate_openbox_xml(xml: &str) -> Result<(), String> {
    if xml.trim().is_empty() {
        return Err("File rc.xml vuoto.".to_string());
    }

    let mut stack: Vec<String> = Vec::new();
    let mut root_tag: Option<String> = None;
    let mut keyboard_count: usize = 0;
    let mut keybind_has_child: Vec<bool> = Vec::new();
    let mut i = 0usize;
    let bytes = xml.as_bytes();

    while i < bytes.len() {
        if xml[i..].starts_with("<!--") {
            let body_start = i + 4;
            let Some(rel_end) = xml[body_start..].find("-->") else {
                return Err("Commento XML non chiuso ('<!--' senza '-->').".to_string());
            };
            let body = &xml[body_start..body_start + rel_end];
            if body.contains("--") {
                return Err("Commento XML non valido: contiene '--' al suo interno.".to_string());
            }
            i = body_start + rel_end + 3;
            continue;
        }

        if xml[i..].starts_with("<?") {
            let Some(rel_end) = xml[i + 2..].find("?>") else {
                return Err("Istruzione di elaborazione XML '<?...?>' non chiusa.".to_string());
            };
            i = i + 2 + rel_end + 2;
            continue;
        }

        if xml[i..].starts_with("<![CDATA[") {
            let Some(rel_end) = xml[i + 9..].find("]]>") else {
                return Err("Sezione CDATA XML non chiusa.".to_string());
            };
            i = i + 9 + rel_end + 3;
            continue;
        }

        if bytes[i] == b'&' {
            if !is_valid_xml_entity(&xml[i + 1..]) {
                return Err(
                    "Riferimento entità XML non valido ('&' non escapato, es. '2>&1').".to_string(),
                );
            }
            i += 1;
            continue;
        }

        if bytes[i] == b'<' {
            let Some(tag_end) = find_tag_end(xml, i) else {
                return Err("Tag XML non chiuso ('<' senza '>').".to_string());
            };
            let raw_tag = &xml[i + 1..tag_end];
            if raw_tag.contains('<') {
                return Err("Carattere '<' non escapato all'interno di un tag XML.".to_string());
            }

            // Check any '&' inside attributes too
            let raw_bytes = raw_tag.as_bytes();
            let mut k = 0;
            while k < raw_bytes.len() {
                if raw_bytes[k] == b'&' && !is_valid_xml_entity(&raw_tag[k + 1..]) {
                    return Err(
                        "Carattere '&' non escapato in attributo XML.".to_string(),
                    );
                }
                let ch_len = if raw_bytes[k] < 0x80 {
                    1
                } else {
                    raw_tag[k..].chars().next().map(|c| c.len_utf8()).unwrap_or(1)
                };
                k += ch_len;
            }

            let trimmed = raw_tag.trim();
            if trimmed.is_empty() {
                return Err("Tag XML vuoto '<>'.".to_string());
            }

            if let Some(close_name_raw) = trimmed.strip_prefix('/') {
                let close_name = close_name_raw.trim();
                let Some(expected) = stack.pop() else {
                    return Err(format!("Tag di chiusura imprevisto '</{close_name}>'."));
                };
                if expected != close_name {
                    return Err(format!(
                        "Tag XML non bilanciati: atteso '</{expected}>', trovato '</{close_name}>'."
                    ));
                }
                if close_name == "keybind" {
                    let has_child = keybind_has_child.pop().unwrap_or(false);
                    if !has_child {
                        return Err(
                            "Elemento <keybind> privo di <action> o sotto-keybind.".to_string(),
                        );
                    }
                }
            } else {
                let self_closing = trimmed.ends_with('/');
                let name_slice = trimmed
                    .split(|c: char| c.is_whitespace() || c == '/')
                    .next()
                    .unwrap_or("");
                if name_slice.is_empty() {
                    return Err("Nome tag XML mancante.".to_string());
                }

                if stack.is_empty() {
                    if root_tag.is_some() {
                        return Err(format!(
                            "Più elementi radice XML rilevati ('<{name_slice}>')."
                        ));
                    }
                    root_tag = Some(name_slice.to_string());
                }

                if name_slice == "execute" {
                    return Err(
                        "Tag <execute> deprecato non consentito in Openbox 3.4+ (usa <command>)."
                            .to_string(),
                    );
                }
                if name_slice == "keyboard" {
                    keyboard_count += 1;
                    if keyboard_count > 1 {
                        return Err(
                            "Trovate più sezioni <keyboard> in rc.xml.".to_string(),
                        );
                    }
                }
                if name_slice == "keybind" {
                    let full_open = &xml[i..=tag_end];
                    let has_key = extract_attr_value(full_open, "key")
                        .is_some_and(|v| !v.trim().is_empty());
                    if !has_key {
                        return Err("Elemento <keybind> privo di attributo key=\"...\".".to_string());
                    }
                    if let Some(last) = keybind_has_child.last_mut() {
                        *last = true;
                    }
                    if self_closing {
                        return Err("Elemento <keybind/> vuoto non valido senza <action>.".to_string());
                    }
                    keybind_has_child.push(false);
                }
                if name_slice == "action" {
                    let full_open = &xml[i..=tag_end];
                    let has_name = extract_attr_value(full_open, "name")
                        .is_some_and(|v| !v.trim().is_empty());
                    if !has_name {
                        return Err("Elemento <action> privo di attributo name=\"...\".".to_string());
                    }
                    if let Some(last) = keybind_has_child.last_mut() {
                        *last = true;
                    }
                }

                if !self_closing {
                    stack.push(name_slice.to_string());
                }
            }

            i = tag_end + 1;
            continue;
        }

        let ch_len = xml[i..].chars().next().map(|c| c.len_utf8()).unwrap_or(1);
        i += ch_len;
    }

    if let Some(unclosed) = stack.pop() {
        return Err(format!("Tag XML '<{unclosed}>' non chiuso."));
    }
    if root_tag.as_deref() != Some("openbox_config") {
        return Err("Elemento radice XML deve essere <openbox_config>.".to_string());
    }
    if keyboard_count != 1 {
        return Err(format!(
            "rc.xml deve contenere esattamente una sezione <keyboard> (trovate {keyboard_count})."
        ));
    }

    Ok(())
}

/// Idempotently injects or updates the HomeTV keybinds block inside an Openbox rc.xml document.
pub fn inject_openbox_keybinds(existing_xml: &str, port: u16) -> Result<String, String> {
    let block = build_openbox_keybinds_xml(port);

    if let (Some(start), Some(end)) = (
        existing_xml.find(OPENBOX_MARKER_START),
        existing_xml.find(OPENBOX_MARKER_END),
    ) {
        if end >= start {
            let after_end = end + OPENBOX_MARKER_END.len();
            let before = existing_xml[..start].trim_end_matches([' ', '\t']);
            let after = &existing_xml[after_end..];
            let mut combined = String::with_capacity(existing_xml.len() + 128);
            combined.push_str(before);
            combined.push_str(after);

            let cleaned = remove_conflicting_keybinds(&combined);
            let expanded = expand_self_closing_keyboard(&cleaned);

            // Re-insert cleanly before </keyboard> so position remains valid even after conflict cleanup
            if let Some(close_kb) = find_outside_comments(&expanded, "</keyboard>") {
                let mut out = String::with_capacity(expanded.len() + block.len() + 4);
                out.push_str(&expanded[..close_kb]);
                if !out.ends_with('\n') {
                    out.push('\n');
                }
                out.push_str(&block);
                out.push('\n');
                out.push_str(&expanded[close_kb..]);
                return Ok(out);
            }
        }
    }

    let cleaned = remove_conflicting_keybinds(existing_xml);
    let expanded = expand_self_closing_keyboard(&cleaned);

    if let Some(close_kb) = find_outside_comments(&expanded, "</keyboard>") {
        let mut out = String::with_capacity(expanded.len() + block.len() + 4);
        out.push_str(&expanded[..close_kb]);
        if !out.ends_with('\n') {
            out.push('\n');
        }
        out.push_str(&block);
        out.push('\n');
        out.push_str(&expanded[close_kb..]);
        return Ok(out);
    }

    if let Some(close_root) = find_outside_comments(&expanded, "</openbox_config>") {
        let mut out = String::with_capacity(expanded.len() + block.len() + 64);
        out.push_str(&expanded[..close_root]);
        if !out.ends_with('\n') {
            out.push('\n');
        }
        out.push_str("  <keyboard>\n");
        out.push_str(&block);
        out.push_str("\n  </keyboard>\n");
        out.push_str(&expanded[close_root..]);
        return Ok(out);
    }

    Err("File rc.xml non valido: tag </keyboard> o </openbox_config> non trovato.".to_string())
}

/// Idempotently injects or updates the HomeTV watchdog autostart entry in ~/.config/openbox/autostart.
pub fn inject_openbox_autostart(existing: &str, watchdog_path: &Path) -> String {
    let block = format!(
        "{AUTOSTART_MARKER_START}\n\"{}\" &\n{AUTOSTART_MARKER_END}",
        watchdog_path.to_string_lossy()
    );

    if let (Some(start), Some(end)) = (
        existing.find(AUTOSTART_MARKER_START),
        existing.find(AUTOSTART_MARKER_END),
    ) {
        if end >= start {
            let after_end = end + AUTOSTART_MARKER_END.len();
            let mut out = String::with_capacity(existing.len() + 64);
            out.push_str(&existing[..start]);
            out.push_str(&block);
            out.push_str(&existing[after_end..]);
            return out;
        }
    }

    // Comment out direct launcher.AppImage lines to avoid launching two instances
    let mut out = String::with_capacity(existing.len() + block.len() + 32);
    for line in existing.lines() {
        let trimmed = line.trim();
        if !trimmed.starts_with('#') && trimmed.contains("launcher.AppImage") {
            out.push_str("# (gestito da HomeTV Watchdog) ");
            out.push_str(line);
            out.push('\n');
        } else {
            out.push_str(line);
            out.push('\n');
        }
    }
    if !out.is_empty() && !out.ends_with("\n\n") {
        out.push('\n');
    }
    out.push_str(&block);
    out.push('\n');
    out
}

pub fn get_desktop_integration_status_blocking() -> DesktopIntegrationStatus {
    let is_linux = cfg!(target_os = "linux");
    let openbox_detected = is_linux
        && (find_in_path("openbox").is_some()
            || openbox_config_dir().exists()
            || Path::new("/etc/xdg/openbox/rc.xml").exists());
    let has_wmctrl = find_in_path("wmctrl").is_some();
    let has_xdotool = find_in_path("xdotool").is_some();
    let has_curl = find_in_path("curl").is_some();
    let has_pactl = find_in_path("pactl").is_some();
    let has_amixer = find_in_path("amixer").is_some();
    let has_x11_display = is_linux
        && (env::var("DISPLAY")
            .map(|d| !d.trim().is_empty())
            .unwrap_or(false)
            || Path::new("/tmp/.X11-unix/X0").exists());

    let rc_path = openbox_rc_path();
    let openbox_shortcuts_installed = fs::read_to_string(&rc_path)
        .map(|c| c.contains(OPENBOX_MARKER_START))
        .unwrap_or(false);

    let wd_path = watchdog_script_path();
    let watchdog_installed = wd_path.is_file();

    let autostart_path = openbox_autostart_path();
    let autostart_configured = fs::read_to_string(&autostart_path)
        .map(|c| c.contains(AUTOSTART_MARKER_START))
        .unwrap_or(false);

    let summary = if !is_linux {
        "Host non Linux: le shortcut globali Openbox e il watchdog auto-restart si attivano automaticamente sul server Debian/Linux.".to_string()
    } else if openbox_shortcuts_installed && watchdog_installed {
        "Shortcut globali Openbox e Watchdog auto-restart attivi e pronti.".to_string()
    } else if openbox_detected {
        "Openbox rilevato: premi 'Installa Shortcut Globali & Watchdog' per abilitare scorciatoie sopra le app e auto-riavvio su crash/Alt+F4.".to_string()
    } else {
        "Server locale shortcut attivo su 127.0.0.1:8766 (Openbox non rilevato).".to_string()
    };

    DesktopIntegrationStatus {
        is_linux,
        openbox_detected,
        openbox_shortcuts_installed,
        watchdog_installed,
        autostart_configured,
        has_wmctrl,
        has_xdotool,
        has_curl,
        has_pactl,
        has_amixer,
        has_x11_display,
        local_control_port: LOCAL_CONTROL_PORT,
        watchdog_script_path: wd_path.to_string_lossy().into_owned(),
        summary,
    }
}

pub fn install_desktop_integration_blocking() -> Result<DesktopIntegrationResult, String> {
    if !cfg!(target_os = "linux") {
        let status = get_desktop_integration_status_blocking();
        return Ok(DesktopIntegrationResult {
            ok: false,
            status,
            message: "L'integrazione Openbox e Watchdog è disponibile solo su Linux.".to_string(),
        });
    }

    let runtime_dir = hometv_runtime_dir();
    fs::create_dir_all(&runtime_dir)
        .map_err(|e| format!("Impossibile creare {}: {e}", runtime_dir.display()))?;

    let (target_opt, _) = resolve_appimage_target();
    let binary_path = target_opt
        .or_else(|| env::current_exe().ok())
        .unwrap_or_else(|| PathBuf::from("/home/poro/launcher.AppImage"));

    let wd_path = watchdog_script_path();
    let wd_content = build_watchdog_script(&binary_path, &clean_exit_sentinel_path());
    atomic_write_file(&wd_path, &wd_content)?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&wd_path, fs::Permissions::from_mode(0o755));
    }

    let mut notes = vec!["Watchdog auto-restart installato".to_string()];

    // Configure Openbox rc.xml and autostart if Openbox is present
    let ob_dir = openbox_config_dir();
    if find_in_path("openbox").is_some()
        || ob_dir.exists()
        || Path::new("/etc/xdg/openbox/rc.xml").exists()
    {
        fs::create_dir_all(&ob_dir)
            .map_err(|e| format!("Impossibile creare {}: {e}", ob_dir.display()))?;

        let rc_path = openbox_rc_path();
        let updated_xml = if rc_path.is_file() {
            let raw = fs::read_to_string(&rc_path)
                .map_err(|e| format!("Impossibile leggere rc.xml: {e}"))?;
            let backup_path = rc_path.with_extension("xml.hometv.bak");
            if !backup_path.exists() {
                let _ = fs::write(&backup_path, &raw);
            }
            inject_openbox_keybinds(&raw, LOCAL_CONTROL_PORT)?
        } else if Path::new("/etc/xdg/openbox/rc.xml").is_file() {
            let raw = fs::read_to_string("/etc/xdg/openbox/rc.xml")
                .map_err(|e| format!("Impossibile leggere /etc/xdg/openbox/rc.xml: {e}"))?;
            inject_openbox_keybinds(&raw, LOCAL_CONTROL_PORT)?
        } else {
            default_openbox_rc_xml(LOCAL_CONTROL_PORT)
        };

        validate_openbox_xml(&updated_xml)?;
        atomic_write_file(&rc_path, &updated_xml)?;

        let autostart_path = openbox_autostart_path();
        let existing_autostart = fs::read_to_string(&autostart_path).unwrap_or_default();
        if autostart_path.is_file() {
            let bak = autostart_path.with_extension("hometv.bak");
            if !bak.exists() {
                let _ = fs::write(&bak, &existing_autostart);
            }
        }
        let updated_autostart = inject_openbox_autostart(&existing_autostart, &wd_path);
        atomic_write_file(&autostart_path, &updated_autostart)?;

        match crate::system::system_command("openbox")
            .arg("--reconfigure")
            .stdin(Stdio::null())
            .output()
        {
            Ok(output) if output.status.success() => {
                notes.push("Shortcut globali Openbox configurate e ricaricate".to_string());
            }
            Ok(output) => {
                let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
                if stderr.is_empty() {
                    notes.push(format!(
                        "Shortcut globali Openbox salvate (openbox --reconfigure: {})",
                        output.status
                    ));
                } else {
                    notes.push(format!(
                        "Shortcut globali Openbox salvate (openbox --reconfigure: {stderr})"
                    ));
                }
            }
            Err(e) => {
                notes.push(format!(
                    "Shortcut globali Openbox salvate (openbox --reconfigure non eseguito: {e})"
                ));
            }
        }
    }

    let status = get_desktop_integration_status_blocking();
    Ok(DesktopIntegrationResult {
        ok: true,
        status,
        message: format!("{}.", notes.join(" · ")),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn unique_temp_dir(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = env::temp_dir().join(format!("hometv_resilience_test_{name}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn inject_openbox_keybinds_is_idempotent_and_valid_xml() {
        let base = r#"<?xml version="1.0" encoding="UTF-8"?>
<openbox_config xmlns="http://openbox.org/3.4/rc">
  <keyboard>
    <keybind key="A-F4"><action name="Close"/></keybind>
  </keyboard>
</openbox_config>
"#;
        let first = inject_openbox_keybinds(base, 8766).expect("first inject");
        validate_openbox_xml(&first).expect("valid xml after first inject");
        assert!(first.contains(OPENBOX_MARKER_START));
        assert!(first.contains("http://127.0.0.1:8766/local/home"));
        assert!(first.contains("http://127.0.0.1:8766/local/control-center"));
        assert!(first.contains("http://127.0.0.1:8766/local/switcher"));
        assert!(first.contains("http://127.0.0.1:8766/local/volume?delta=5"));
        assert!(!first.contains("2>&1"));
        assert!(!first.contains("&1"));

        // Second run must update in place without duplicating markers
        let second = inject_openbox_keybinds(&first, 8766).expect("second inject");
        validate_openbox_xml(&second).expect("valid xml after second inject");
        assert_eq!(second.matches(OPENBOX_MARKER_START).count(), 1);
        assert_eq!(second.matches(OPENBOX_MARKER_END).count(), 1);
    }

    #[test]
    fn inject_openbox_keybinds_expands_self_closing_keyboard_and_removes_multiline_conflicts() {
        let self_closing = r#"<?xml version="1.0" encoding="UTF-8"?>
<openbox_config xmlns="http://openbox.org/3.4/rc">
  <keyboard />
</openbox_config>
"#;
        let expanded = inject_openbox_keybinds(self_closing, 8766).expect("self-closing keyboard");
        validate_openbox_xml(&expanded).expect("valid xml from self-closing keyboard");
        assert_eq!(expanded.matches("<keyboard>").count(), 1);
        assert_eq!(expanded.matches("</keyboard>").count(), 1);

        let with_conflicts = r#"<?xml version="1.0" encoding="UTF-8"?>
<openbox_config xmlns="http://openbox.org/3.4/rc">
  <keyboard>
    <keybind key="A-F4">
      <action name="Close"/>
    </keybind>
    <keybind key="C-A-Up">
      <action name="GoToDesktop">
        <to>up</to>
      </action>
    </keybind>
    <keybind key="C-A-Down">
      <action name="GoToDesktop">
        <to>down</to>
      </action>
    </keybind>
    <keybind key="W-Tab">
      <action name="NextWindow"/>
    </keybind>
  </keyboard>
</openbox_config>
"#;
        let deduped = inject_openbox_keybinds(with_conflicts, 8766).expect("dedup conflicts");
        validate_openbox_xml(&deduped).expect("valid xml after conflict removal");
        assert!(deduped.contains("key=\"A-F4\""));
        assert!(!deduped.contains("GoToDesktop"));
        assert_eq!(deduped.matches("key=\"C-A-Up\"").count(), 1);
        assert_eq!(deduped.matches("key=\"C-A-Down\"").count(), 1);
        assert_eq!(deduped.matches("key=\"W-Tab\"").count(), 1);
    }

    #[test]
    fn validate_openbox_xml_rejects_malformed_entities_and_bad_structure() {
        let valid_default = default_openbox_rc_xml(8766);
        validate_openbox_xml(&valid_default).expect("default rc.xml must be valid");

        let bad_amp = r#"<?xml version="1.0"?>
<openbox_config><keyboard>
  <keybind key="W-h"><action name="Execute"><command>sh -c 'curl 2>&1'</command></action></keybind>
</keyboard></openbox_config>"#;
        assert!(validate_openbox_xml(bad_amp).is_err());

        let bad_comment = r#"<?xml version="1.0"?>
<openbox_config><!-- inner -- bad --><keyboard></keyboard></openbox_config>"#;
        assert!(validate_openbox_xml(bad_comment).is_err());

        let dup_keyboard = r#"<?xml version="1.0"?>
<openbox_config><keyboard></keyboard><keyboard></keyboard></openbox_config>"#;
        assert!(validate_openbox_xml(dup_keyboard).is_err());

        let unclosed = r#"<?xml version="1.0"?>
<openbox_config><keyboard></openbox_config>"#;
        assert!(validate_openbox_xml(unclosed).is_err());
    }

    #[test]
    fn inject_openbox_autostart_comments_raw_launcher_and_is_idempotent() {
        let existing = "xset s off -dpms &\nxset s noblank &\n/home/poro/launcher.AppImage &\n";
        let wd = Path::new("/home/poro/.config/hometv/hometv-watchdog.sh");
        let first = inject_openbox_autostart(existing, wd);
        assert!(first.contains("# (gestito da HomeTV Watchdog) /home/poro/launcher.AppImage &"));
        assert!(first.contains(AUTOSTART_MARKER_START));
        assert!(first.contains("\"/home/poro/.config/hometv/hometv-watchdog.sh\" &"));

        let second = inject_openbox_autostart(&first, wd);
        assert_eq!(second.matches(AUTOSTART_MARKER_START).count(), 1);
    }

    #[test]
    fn build_watchdog_script_contains_target_sentinel_restart_backoff_and_lock_checks() {
        let script = build_watchdog_script(
            Path::new("/home/poro/launcher.AppImage"),
            Path::new("/home/poro/.config/hometv/.clean-exit"),
        );
        assert!(script.contains("TARGET=\"/home/poro/launcher.AppImage\""));
        assert!(script.contains("SENTINEL=\"/home/poro/.config/hometv/.clean-exit\""));
        assert!(script.contains("RESTART_SENTINEL=\"/home/poro/.config/hometv/.restart-pending\""));
        assert!(script.contains("sleep 1"));
        assert!(script.contains("WEBKIT_DISABLE_DMABUF_RENDERER"));
        assert!(script.contains("XAUTHORITY"));
        assert!(script.contains("127.0.0.1:8766/local/ping"));
        assert!(script.contains("/proc/$OLD_PID/cmdline"));
        assert!(script.contains("BACKOFF="));

        // Ensure .restart-pending check appears before .clean-exit check
        let restart_pos = script.find("if [ -f \"$RESTART_SENTINEL\" ]").unwrap();
        let clean_pos = script.find("if [ -f \"$SENTINEL\" ]; then").unwrap();
        assert!(restart_pos < clean_pos);
    }

    #[test]
    fn watchdog_lock_verification_distinguishes_real_watchdog_vs_recycled_or_zombie_pid() {
        let dir = unique_temp_dir("wd_lock");
        let proc_root = dir.join("proc");
        let lock = dir.join("hometv-watchdog-1000.lock");

        // Live watchdog process
        let pid_dir = proc_root.join("4242");
        fs::create_dir_all(&pid_dir).unwrap();
        fs::write(pid_dir.join("cmdline"), b"/bin/sh\0/home/poro/.config/hometv/hometv-watchdog.sh\0").unwrap();
        fs::write(pid_dir.join("stat"), "4242 (hometv-watchdog) S 1 4242 4242 0 -1 0").unwrap();
        fs::write(&lock, "4242\n").unwrap();
        assert!(is_watchdog_lock_active_in(&lock, &proc_root));

        // Recycled PID running an unrelated process
        fs::write(pid_dir.join("cmdline"), b"/usr/bin/python3\0-m\0http.server\0").unwrap();
        assert!(!is_watchdog_lock_active_in(&lock, &proc_root));

        // Zombie watchdog process must be treated as inactive
        fs::write(pid_dir.join("cmdline"), b"/bin/sh\0hometv-watchdog.sh\0").unwrap();
        fs::write(pid_dir.join("stat"), "4242 (hometv-watchdog) Z 1 4242 4242 0 -1 0").unwrap();
        assert!(!is_watchdog_lock_active_in(&lock, &proc_root));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn openbox_xml_parser_handles_utf8_comments_and_non_ascii_attributes() {
        // Conflicting <keybind key="C-A-Up"> containing UTF-8 comments and UTF-8 body text,
        // plus <keybind café="1" key="W-h"> and a preserved <keybind café="1" key="A-F5">.
        let xml_with_utf8 = r#"<?xml version="1.0" encoding="UTF-8"?>
<openbox_config xmlns="http://openbox.org/3.4/rc">
  <keyboard>
    <!-- Scorciatoie TV: Più o meno volume -->
    <keybind key="C-A-Up">
      <!-- Più volume -->
      <action name="Execute"><command>echo "Più volume"</command></action>
    </keybind>
    <keybind café="1" key="W-h">
      <action name="ShowMenu"><menu>root-menu</menu></action>
    </keybind>
    <keybind café="1" label="Più" key="A-F5">
      <action name="Reconfigure"/>
    </keybind>
  </keyboard>
</openbox_config>
"#;
        validate_openbox_xml(xml_with_utf8).expect("utf8 xml must validate");

        let updated = inject_openbox_keybinds(xml_with_utf8, 8766)
            .expect("inject_openbox_keybinds must not panic on utf8");
        validate_openbox_xml(&updated).expect("updated utf8 xml must validate");

        // Conflicting C-A-Up and W-h blocks must be replaced, while A-F5 with café="1" is preserved
        assert!(!updated.contains("echo \"Più volume\""));
        assert!(!updated.contains("<menu>root-menu</menu>"));
        assert!(updated.contains("key=\"A-F5\""));
        assert!(updated.contains("café=\"1\""));
        assert_eq!(updated.matches("key=\"C-A-Up\"").count(), 1);
        assert_eq!(updated.matches("key=\"W-h\"").count(), 1);
    }
}
