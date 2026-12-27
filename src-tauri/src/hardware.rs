use crate::updater::{resolve_appimage_target, spawn_detached_restart};
use serde::{Deserialize, Serialize};
use std::env;
use std::net::UdpSocket;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};

static DISPLAY_BRIGHTNESS_CACHE: AtomicU8 = AtomicU8::new(100);
static DISPLAY_NIGHT_MODE_CACHE: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DisplayState {
    pub available: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output: Option<String>,
    pub brightness_percent: u8,
    pub night_mode: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct NowPlayingState {
    pub available: bool,
    pub playing: bool,
    pub status: String,
    pub title: String,
    pub artist: String,
    pub player: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AudioSink {
    pub name: String,
    pub label: String,
    pub is_default: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AudioState {
    pub available: bool,
    pub backend: String, // "pactl" | "amixer" | "none"
    pub volume_percent: u8,
    pub muted: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_sink: Option<String>,
    pub sinks: Vec<AudioSink>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PowerAction {
    RestartApp,
    Suspend,
    Reboot,
    PowerOff,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PowerActionResult {
    pub ok: bool,
    pub action: PowerAction,
    pub exiting_app: bool,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct LanInfo {
    pub ip: String,
    pub hostname: String,
}

fn run_cmd_stdout(bin: &str, args: &[&str]) -> Option<(bool, String)> {
    let out = crate::system::system_command(bin)
        .args(args)
        .stdin(Stdio::null())
        .output()
        .ok()?;
    let stdout = String::from_utf8_lossy(&out.stdout).into_owned();
    Some((out.status.success(), stdout))
}

fn prettify_sink_label(raw_name: &str) -> String {
    let lower = raw_name.to_ascii_lowercase();
    if lower.contains("hdmi") {
        "HDMI / TV".to_string()
    } else if lower.contains("bluez") || lower.contains("bluetooth") {
        "Bluetooth".to_string()
    } else if lower.contains("usb") {
        "Audio USB".to_string()
    } else if lower.contains("analog") {
        "Uscita Analogica".to_string()
    } else if lower.contains("iec958") || lower.contains("spdif") {
        "Ottico / SPDIF".to_string()
    } else {
        raw_name
            .rsplit('.')
            .next()
            .unwrap_or(raw_name)
            .replace(['_', '-'], " ")
    }
}

pub fn parse_pactl_volume(output: &str) -> Option<u8> {
    // Example: "Volume: front-left: 49152 /  75% / -7.50 dB,   front-right: 49152 /  75% / -7.50 dB"
    for token in output.split_whitespace() {
        if let Some(num_str) = token.strip_suffix('%') {
            if let Ok(v) = num_str.parse::<u16>() {
                return Some(v.min(150) as u8);
            }
        }
    }
    None
}

pub fn parse_pactl_mute(output: &str) -> bool {
    output.to_ascii_lowercase().contains("yes")
}

pub fn parse_pactl_short_sinks(output: &str, default_sink: Option<&str>) -> Vec<AudioSink> {
    let mut sinks = Vec::new();
    for line in output.lines() {
        let mut cols = line.split('\t');
        let _id = cols.next();
        let Some(name) = cols.next().map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        let is_default = default_sink.map(|d| d == name).unwrap_or(false);
        sinks.push(AudioSink {
            name: name.to_string(),
            label: prettify_sink_label(name),
            is_default,
        });
    }
    if !sinks.is_empty() && !sinks.iter().any(|s| s.is_default) {
        sinks[0].is_default = true;
    }
    sinks
}

pub fn parse_amixer_output(output: &str) -> Option<(u8, bool)> {
    // Example: "  Front Left: Playback 48 [75%] [on]" or "[off]"
    let mut volume = None;
    let mut muted = false;
    for line in output.lines() {
        if let Some(pct_start) = line.find('[') {
            for seg in line[pct_start..].split('[') {
                if let Some(end) = seg.find(']') {
                    let inner = &seg[..end];
                    if let Some(num_str) = inner.strip_suffix('%') {
                        if let Ok(v) = num_str.parse::<u16>() {
                            volume = Some(v.min(100) as u8);
                        }
                    } else if inner.eq_ignore_ascii_case("off") {
                        muted = true;
                    }
                }
            }
            if volume.is_some() {
                break;
            }
        }
    }
    volume.map(|v| (v, muted))
}

pub fn get_audio_state_blocking() -> AudioState {
    // Prefer PulseAudio / PipeWire via pactl
    if let Some((true, vol_out)) = run_cmd_stdout("pactl", &["get-sink-volume", "@DEFAULT_SINK@"]) {
        let volume_percent = parse_pactl_volume(&vol_out).unwrap_or(50);
        let muted = run_cmd_stdout("pactl", &["get-sink-mute", "@DEFAULT_SINK@"])
            .map(|(_, s)| parse_pactl_mute(&s))
            .unwrap_or(false);
        let default_sink = run_cmd_stdout("pactl", &["get-default-sink"])
            .filter(|(ok, _)| *ok)
            .map(|(_, s)| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let sinks = run_cmd_stdout("pactl", &["list", "short", "sinks"])
            .filter(|(ok, _)| *ok)
            .map(|(_, s)| parse_pactl_short_sinks(&s, default_sink.as_deref()))
            .unwrap_or_default();

        return AudioState {
            available: true,
            backend: "pactl".to_string(),
            volume_percent,
            muted,
            active_sink: default_sink.or_else(|| sinks.first().map(|s| s.name.clone())),
            sinks,
        };
    }

    // Fallback to ALSA amixer
    if let Some((true, out)) = run_cmd_stdout("amixer", &["sget", "Master"]) {
        if let Some((volume_percent, muted)) = parse_amixer_output(&out) {
            return AudioState {
                available: true,
                backend: "amixer".to_string(),
                volume_percent,
                muted,
                active_sink: Some("Master".to_string()),
                sinks: vec![AudioSink {
                    name: "Master".to_string(),
                    label: "ALSA Master".to_string(),
                    is_default: true,
                }],
            };
        }
    }

    AudioState {
        available: false,
        backend: "none".to_string(),
        volume_percent: 50,
        muted: false,
        active_sink: None,
        sinks: Vec::new(),
    }
}

pub fn set_audio_volume_blocking(percent: u8) -> Result<AudioState, String> {
    let clamped_pa = percent.min(150);
    let pct_arg = format!("{clamped_pa}%");
    if let Some((true, _)) = run_cmd_stdout("pactl", &["set-sink-volume", "@DEFAULT_SINK@", &pct_arg])
    {
        return Ok(get_audio_state_blocking());
    }

    let clamped_alsa = percent.min(100);
    let alsa_arg = format!("{clamped_alsa}%");
    if let Some((true, _)) = run_cmd_stdout("amixer", &["sset", "Master", &alsa_arg]) {
        return Ok(get_audio_state_blocking());
    }

    Err("Nessun backend audio (PulseAudio/ALSA) disponibile su questo sistema.".to_string())
}

pub fn toggle_audio_mute_blocking() -> Result<AudioState, String> {
    if let Some((true, _)) = run_cmd_stdout("pactl", &["set-sink-mute", "@DEFAULT_SINK@", "toggle"])
    {
        return Ok(get_audio_state_blocking());
    }
    if let Some((true, _)) = run_cmd_stdout("amixer", &["sset", "Master", "toggle"]) {
        return Ok(get_audio_state_blocking());
    }
    Err("Nessun backend audio (PulseAudio/ALSA) disponibile su questo sistema.".to_string())
}

pub fn set_audio_sink_blocking(sink_name: &str) -> Result<AudioState, String> {
    let clean = sink_name.trim();
    if clean.is_empty()
        || clean.len() > 256
        || clean
            .chars()
            .any(|c| c.is_whitespace() || c.is_control() || c == ';' || c == '&' || c == '|')
    {
        return Err("Nome uscita audio non valido.".to_string());
    }
    if let Some((true, _)) = run_cmd_stdout("pactl", &["set-default-sink", clean]) {
        return Ok(get_audio_state_blocking());
    }
    Err("Impossibile cambiare uscita audio (richiede PulseAudio/PipeWire pactl).".to_string())
}

pub fn perform_power_action_blocking(action: PowerAction) -> Result<PowerActionResult, String> {
    match action {
        PowerAction::RestartApp => {
            let (target_opt, note) = resolve_appimage_target();
            let target = target_opt
                .or_else(|| env::current_exe().ok())
                .ok_or_else(|| {
                    note.unwrap_or_else(|| "Impossibile rilevare l'eseguibile di HomeTV.".to_string())
                })?;
            crate::resilience::mark_restart_in_progress()?;
            if let Err(err) = spawn_detached_restart(&target) {
                crate::resilience::clear_restart_sentinel();
                return Err(err);
            }
            Ok(PowerActionResult {
                ok: true,
                action: PowerAction::RestartApp,
                exiting_app: true,
                message: "Riavvio di HomeTV in corso...".to_string(),
            })
        }
        PowerAction::Suspend | PowerAction::Reboot | PowerAction::PowerOff => {
            let (verb, label) = match action {
                PowerAction::Suspend => ("suspend", "Sospensione del server in corso..."),
                PowerAction::Reboot => ("reboot", "Riavvio del server in corso..."),
                PowerAction::PowerOff => ("poweroff", "Spegnimento del server in corso..."),
                PowerAction::RestartApp => unreachable!(),
            };

            #[cfg(not(target_os = "linux"))]
            {
                let _ = (verb, label);
                return Err(
                    "I comandi di alimentazione (spegni/riavvia/sospendi) sono attivi sull'host Linux."
                        .to_string(),
                );
            }

            #[cfg(target_os = "linux")]
            {
                let direct_ok = crate::system::system_command("systemctl")
                    .arg(verb)
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status()
                    .map(|s| s.success())
                    .unwrap_or(false);

                if direct_ok {
                    return Ok(PowerActionResult {
                        ok: true,
                        action,
                        exiting_app: matches!(action, PowerAction::Reboot | PowerAction::PowerOff),
                        message: label.to_string(),
                    });
                }

                let sudo_ok = crate::system::system_command("sudo")
                    .args(["-n", "systemctl", verb])
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status()
                    .map(|s| s.success())
                    .unwrap_or(false);

                if sudo_ok {
                    return Ok(PowerActionResult {
                        ok: true,
                        action,
                        exiting_app: matches!(action, PowerAction::Reboot | PowerAction::PowerOff),
                        message: label.to_string(),
                    });
                }

                Err(format!(
                    "Permessi insufficienti per 'systemctl {verb}'. Aggiungi NOPASSWD per systemctl in /etc/sudoers.d/hometv-power."
                ))
            }
        }
    }
}

/// Zero-packet UDP routing table trick to detect the active LAN IPv4 address instantaneously.
pub fn detect_lan_ipv4() -> String {
    if let Ok(socket) = UdpSocket::bind("0.0.0.0:0") {
        if socket.connect("1.1.1.1:80").is_ok() || socket.connect("192.168.1.1:80").is_ok() {
            if let Ok(addr) = socket.local_addr() {
                let ip = addr.ip().to_string();
                if !ip.starts_with("127.") && ip != "0.0.0.0" {
                    return ip;
                }
            }
        }
    }
    if let Some((true, out)) = run_cmd_stdout("hostname", &["-I"]) {
        if let Some(first) = out
            .split_whitespace()
            .find(|s| s.contains('.') && !s.starts_with("127."))
        {
            return first.to_string();
        }
    }
    "127.0.0.1".to_string()
}

pub fn get_lan_info_blocking() -> LanInfo {
    let ip = detect_lan_ipv4();
    let hostname = run_cmd_stdout("hostname", &[])
        .filter(|(ok, _)| *ok)
        .map(|(_, s)| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "hometv".to_string());
    LanInfo { ip, hostname }
}

/// Parses `xrandr --query` stdout and returns the first connected output name (preferring `primary`).
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn parse_xrandr_connected_output(stdout: &str) -> Option<String> {
    let mut first_connected: Option<String> = None;
    for line in stdout.lines() {
        let mut parts = line.split_whitespace();
        let Some(name) = parts.next() else {
            continue;
        };
        let Some(state) = parts.next() else {
            continue;
        };
        if state != "connected" {
            continue;
        }
        if !name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        {
            continue;
        }
        if parts.next() == Some("primary") {
            return Some(name.to_string());
        }
        if first_connected.is_none() {
            first_connected = Some(name.to_string());
        }
    }
    first_connected
}

/// Builds shell-free `xrandr` arguments for brightness (35%..100%) and optional warm Night Mode gamma.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn build_xrandr_args(output: &str, brightness_percent: u8, night_mode: bool) -> Vec<String> {
    let clamped = brightness_percent.clamp(35, 100);
    let brightness_val = format!("{:.2}", f64::from(clamped) / 100.0);
    let gamma_val = if night_mode {
        "1.0:0.88:0.72"
    } else {
        "1.0:1.0:1.0"
    };
    vec![
        "--output".to_string(),
        output.to_string(),
        "--brightness".to_string(),
        brightness_val,
        "--gamma".to_string(),
        gamma_val.to_string(),
    ]
}

fn detect_xrandr_output() -> Option<String> {
    #[cfg(not(target_os = "linux"))]
    {
        return None;
    }

    #[cfg(target_os = "linux")]
    {
        let display = env::var("DISPLAY")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .unwrap_or_else(|| ":0".to_string());
        let out = crate::system::system_command("xrandr")
            .env("DISPLAY", &display)
            .arg("--query")
            .stdin(Stdio::null())
            .output()
            .ok()?;
        if !out.status.success() {
            return None;
        }
        parse_xrandr_connected_output(&String::from_utf8_lossy(&out.stdout))
    }
}

pub fn get_display_state_blocking() -> DisplayState {
    let output = detect_xrandr_output();
    DisplayState {
        available: output.is_some(),
        output,
        brightness_percent: DISPLAY_BRIGHTNESS_CACHE.load(Ordering::SeqCst),
        night_mode: DISPLAY_NIGHT_MODE_CACHE.load(Ordering::SeqCst),
    }
}

pub fn set_display_state_blocking(
    brightness_percent: u8,
    night_mode: bool,
) -> Result<DisplayState, String> {
    let clamped = brightness_percent.clamp(35, 100);
    DISPLAY_BRIGHTNESS_CACHE.store(clamped, Ordering::SeqCst);
    DISPLAY_NIGHT_MODE_CACHE.store(night_mode, Ordering::SeqCst);

    #[cfg(not(target_os = "linux"))]
    {
        return Ok(DisplayState {
            available: false,
            output: None,
            brightness_percent: clamped,
            night_mode,
        });
    }

    #[cfg(target_os = "linux")]
    {
        let Some(output) = detect_xrandr_output() else {
            return Err(
                "Nessuna uscita video X11 rilevata (verifica che 'xrandr' / 'x11-xserver-utils' sia installato)."
                    .to_string(),
            );
        };
        let display = env::var("DISPLAY")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .unwrap_or_else(|| ":0".to_string());
        let args = build_xrandr_args(&output, clamped, night_mode);
        let status = crate::system::system_command("xrandr")
            .env("DISPLAY", &display)
            .args(&args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map_err(|e| format!("Errore esecuzione xrandr: {e}"))?;
        if !status.success() {
            return Err("xrandr non ha potuto applicare luminosità/Modalità Notte.".to_string());
        }
        Ok(DisplayState {
            available: true,
            output: Some(output),
            brightness_percent: clamped,
            night_mode,
        })
    }
}

/// Parses tab-separated `playerctl metadata --format '{{status}}\t{{playerName}}\t{{title}}\t{{artist}}'` output.
pub fn parse_playerctl_metadata(stdout: &str) -> Option<NowPlayingState> {
    let line = stdout.lines().find(|l| !l.trim().is_empty())?;
    let parts: Vec<&str> = line.split('\t').collect();
    if parts.len() < 3 {
        return None;
    }
    let status = parts[0].trim();
    let player = parts[1].trim();
    let title = parts[2].trim();
    let artist = parts.get(3).map(|s| s.trim()).unwrap_or("");
    if title.is_empty() && player.is_empty() {
        return None;
    }
    let playing = status.eq_ignore_ascii_case("playing");
    Some(NowPlayingState {
        available: true,
        playing,
        status: status.to_string(),
        title: if title.is_empty() {
            player.to_string()
        } else {
            title.to_string()
        },
        artist: artist.to_string(),
        player: player.to_string(),
    })
}

pub fn get_now_playing_blocking() -> NowPlayingState {
    if let Some((true, out)) = run_cmd_stdout(
        "playerctl",
        &[
            "metadata",
            "--format",
            "{{status}}\t{{playerName}}\t{{title}}\t{{artist}}",
        ],
    ) {
        if let Some(parsed) = parse_playerctl_metadata(&out) {
            return parsed;
        }
    }
    NowPlayingState {
        available: false,
        playing: false,
        status: "Stopped".to_string(),
        title: String::new(),
        artist: String::new(),
        player: String::new(),
    }
}

pub fn media_control_blocking(action: &str) -> Result<NowPlayingState, String> {
    let verb = match action {
        "play_pause" => "play-pause",
        "next" | "media_next" => "next",
        "previous" | "prev" | "media_prev" => "previous",
        _ => return Err(format!("Comando media non supportato: {action}")),
    };

    let ok = run_cmd_stdout("playerctl", &[verb])
        .map(|(s, _)| s)
        .unwrap_or(false);

    if !ok {
        // Fallback to xdotool media key on Linux when playerctl/MPRIS is unavailable
        #[cfg(target_os = "linux")]
        {
            let xkey = match verb {
                "play-pause" => "XF86AudioPlay",
                "next" => "XF86AudioNext",
                _ => "XF86AudioPrev",
            };
            let display = env::var("DISPLAY")
                .ok()
                .filter(|v| !v.trim().is_empty())
                .unwrap_or_else(|| ":0".to_string());
            let _ = crate::system::system_command("xdotool")
                .env("DISPLAY", &display)
                .args(["key", "--clearmodifiers", xkey])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }
    }

    Ok(get_now_playing_blocking())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_pactl_volume_mute_and_sinks() {
        let vol = "Volume: front-left: 49152 /  75% / -7.50 dB,   front-right: 49152 /  75% / -7.50 dB";
        assert_eq!(parse_pactl_volume(vol), Some(75));
        assert!(parse_pactl_mute("Mute: yes\n"));
        assert!(!parse_pactl_mute("Mute: no\n"));

        let sinks_raw = "0\talsa_output.pci-0000_00_1f.3.hdmi-stereo\tmodule-alsa-card.c\ts16le 2ch 48000Hz\tRUNNING\n1\talsa_output.pci-0000_00_1f.3.analog-stereo\tmodule-alsa-card.c\ts16le 2ch 48000Hz\tIDLE\n";
        let sinks = parse_pactl_short_sinks(
            sinks_raw,
            Some("alsa_output.pci-0000_00_1f.3.hdmi-stereo"),
        );
        assert_eq!(sinks.len(), 2);
        assert_eq!(sinks[0].label, "HDMI / TV");
        assert!(sinks[0].is_default);
        assert_eq!(sinks[1].label, "Uscita Analogica");
        assert!(!sinks[1].is_default);
    }

    #[test]
    fn parse_amixer_handles_volume_and_mute() {
        let on_out = "Simple mixer control 'Master',0\n  Front Left: Playback 48 [75%] [on]\n";
        assert_eq!(parse_amixer_output(on_out), Some((75, false)));

        let off_out = "Simple mixer control 'Master',0\n  Mono: Playback 20 [32%] [off]\n";
        assert_eq!(parse_amixer_output(off_out), Some((32, true)));
    }

    #[test]
    fn set_audio_sink_rejects_shell_metacharacters() {
        assert!(set_audio_sink_blocking("bad; rm -rf /").is_err());
        assert!(set_audio_sink_blocking("   ").is_err());
    }

    #[test]
    fn parse_xrandr_output_and_build_args_work() {
        let sample = "Screen 0: minimum 320 x 200, current 1920 x 1080\nVGA-1 disconnected\nHDMI-1 connected primary 1920x1080+0+0\nDP-1 connected 1280x720+0+0\n";
        assert_eq!(
            parse_xrandr_connected_output(sample).as_deref(),
            Some("HDMI-1")
        );

        let night_args = build_xrandr_args("HDMI-1", 65, true);
        assert_eq!(
            night_args,
            vec!["--output", "HDMI-1", "--brightness", "0.65", "--gamma", "1.0:0.88:0.72"]
        );

        // Clamps low brightness to 35%
        let clamped_args = build_xrandr_args("HDMI-1", 10, false);
        assert_eq!(clamped_args[3], "0.35");
        assert_eq!(clamped_args[5], "1.0:1.0:1.0");
    }

    #[test]
    fn parse_playerctl_metadata_parses_playing_and_paused() {
        let sample = "Playing\tchromium\tLo-Fi Beats to Relax\tLofi Girl\n";
        let np = parse_playerctl_metadata(sample).expect("parses");
        assert!(np.available);
        assert!(np.playing);
        assert_eq!(np.player, "chromium");
        assert_eq!(np.title, "Lo-Fi Beats to Relax");
        assert_eq!(np.artist, "Lofi Girl");

        assert!(parse_playerctl_metadata("").is_none());
    }
}
