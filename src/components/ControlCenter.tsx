import React, { useEffect, useRef, useState } from "react";
import { useFocusTrap } from "../hooks/useFocusTrap";
import {
  getAudioState,
  getDisplayState,
  getLanInfo,
  getNowPlaying,
  mediaControl,
  performPowerAction,
  setAudioSink,
  setAudioVolume,
  setDisplayState,
  toggleAudioMute,
} from "../lib/tauri";
import {
  AppSettings,
  AudioState,
  CasaServiceStatus,
  DisplayState,
  GlassQuality,
  LanInfo,
  NowPlayingState,
  PowerAction,
  RemoteServerStatus,
  RunningAppEntry,
  SystemInsights,
  SystemStatus,
} from "../types";
import { QrCode } from "./QrCode";

export interface ControlCenterProps {
  isOpen: boolean;
  settings: AppSettings;
  status: SystemStatus;
  insights: SystemInsights | null;
  insightsLoading: boolean;
  remoteStatus?: RemoteServerStatus | null;
  runningApps?: RunningAppEntry[];
  onClose: () => void;
  onReturnHome?: () => void;
  onFocusRunningApp?: (entry: RunningAppEntry) => void;
  onRefreshInsights: () => void;
  onToggleFullscreen: () => void;
  onOpenScreenSaver: () => void;
  onOpenSwitcher: () => void;
  onOpenSettings: () => void;
  onOpenCasaos?: () => void;
  onChangeSettings: (next: AppSettings) => void;
  onNotify?: (message: string, isError?: boolean) => void;
}

const GLASS_ORDER: GlassQuality[] = ["ultra", "balanced", "performance"];

function glassLabel(quality: GlassQuality): string {
  switch (quality) {
    case "ultra":
      return "Ultra";
    case "balanced":
      return "Bilanciata";
    case "performance":
      return "Performance";
  }
}

function formatClock(date: Date, use24h: boolean): string {
  return date.toLocaleTimeString(use24h ? "it-IT" : "en-US", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: !use24h,
  });
}

function formatBytesPerSec(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB/s";
  if (bytes < 1024) return `${Math.round(bytes)} B/s`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB/s`;
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB/s`;
}

function formatRamGb(mb: number): string {
  if (!Number.isFinite(mb) || mb <= 0) return "0.0 GB";
  return `${(mb / 1024).toFixed(1)} GB`;
}

function formatUptime(secs: number): string {
  if (!Number.isFinite(secs) || secs <= 0) return "—";
  const days = Math.floor(secs / 86400);
  const hours = Math.floor((secs % 86400) / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  if (days > 0) return `${days}g ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

function serviceDotClass(status: CasaServiceStatus["status"]): string {
  switch (status) {
    case "running":
      return "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]";
    case "degraded":
      return "bg-amber-300 shadow-[0_0_8px_rgba(252,211,77,0.75)]";
    default:
      return "bg-rose-400/80";
  }
}

export const ControlCenter: React.FC<ControlCenterProps> = React.memo(
  ({
    isOpen,
    settings,
    status,
    insights,
    insightsLoading,
    remoteStatus = null,
    runningApps = [],
    onClose,
    onReturnHome,
    onFocusRunningApp,
    onRefreshInsights,
    onToggleFullscreen,
    onOpenScreenSaver,
    onOpenSwitcher,
    onOpenSettings,
    onOpenCasaos,
    onChangeSettings,
    onNotify,
  }) => {
    const drawerRef = useRef<HTMLDivElement>(null);
    const [now, setNow] = useState<Date>(() => new Date());
    const [isFullscreen, setIsFullscreen] = useState<boolean>(() =>
      typeof document !== "undefined" ? Boolean(document.fullscreenElement) : false
    );
    const [audio, setAudio] = useState<AudioState | null>(null);
    const [display, setDisplay] = useState<DisplayState | null>(null);
    const [nowPlaying, setNowPlaying] = useState<NowPlayingState | null>(null);
    const [lanInfo, setLanInfo] = useState<LanInfo | null>(null);
    const [showRemoteQr, setShowRemoteQr] = useState(false);
    const [pendingPower, setPendingPower] = useState<PowerAction | null>(null);
    const [powerBusy, setPowerBusy] = useState(false);

    useFocusTrap(isOpen, drawerRef);

    useEffect(() => {
      if (!isOpen) {
        setPendingPower(null);
        return;
      }
      setNow(new Date());
      setIsFullscreen(Boolean(document.fullscreenElement));
      void getAudioState().then(setAudio).catch(() => {});
      void getDisplayState().then(setDisplay).catch(() => {});
      void getNowPlaying().then(setNowPlaying).catch(() => {});
      void getLanInfo().then(setLanInfo).catch(() => {});
      const clockTimer = window.setInterval(() => setNow(new Date()), 15000);
      const onFsChange = () =>
        setIsFullscreen(Boolean(document.fullscreenElement));
      document.addEventListener("fullscreenchange", onFsChange);
      return () => {
        window.clearInterval(clockTimer);
        document.removeEventListener("fullscreenchange", onFsChange);
      };
    }, [isOpen]);

    if (!isOpen) return null;

    const networkOnline = insights?.network_online ?? status.network_online;
    const casaosOnline = insights?.casaos_online ?? status.casaos_online;
    const cpuPercent = Math.min(100, Math.max(0, insights?.cpu_percent ?? 0));
    const ramPercent = Math.min(100, Math.max(0, insights?.ram_percent ?? 0));
    const cpuTempC = insights?.cpu_temp_c;
    const topServices = (insights?.services ?? []).slice(0, 6);

    const handleCycleGlass = () => {
      const idx = GLASS_ORDER.indexOf(settings.glass_quality);
      const next = GLASS_ORDER[(idx + 1) % GLASS_ORDER.length];
      onChangeSettings({ ...settings, glass_quality: next });
    };

    const handleToggleFs = () => {
      onToggleFullscreen();
      window.setTimeout(() => {
        setIsFullscreen(Boolean(document.fullscreenElement));
      }, 120);
    };

    const handleVolumeStep = async (delta: number) => {
      const base = audio?.volume_percent ?? 50;
      const next = Math.max(0, Math.min(150, base + delta));
      try {
        const updated = await setAudioVolume(next);
        setAudio(updated);
      } catch (err) {
        onNotify?.(String(err), true);
      }
    };

    const handleMuteToggle = async () => {
      try {
        const updated = await toggleAudioMute();
        setAudio(updated);
      } catch (err) {
        onNotify?.(String(err), true);
      }
    };

    const handleSinkChange = async (sinkName: string) => {
      try {
        const updated = await setAudioSink(sinkName);
        setAudio(updated);
        onNotify?.("Uscita audio aggiornata");
      } catch (err) {
        onNotify?.(String(err), true);
      }
    };

    const handleExecutePower = async (action: PowerAction) => {
      if (powerBusy) return;
      setPowerBusy(true);
      try {
        const res = await performPowerAction(action);
        setPendingPower(null);
        onNotify?.(res.message, !res.ok);
      } catch (err) {
        setPendingPower(null);
        onNotify?.(String(err), true);
      } finally {
        setPowerBusy(false);
      }
    };

    const remoteUrl =
      remoteStatus?.url ||
      `http://${lanInfo?.ip || "192.168.1.148"}:${settings.remote_port}${
        settings.remote_pin ? `/?pin=${settings.remote_pin}` : ""
      }`;

    return (
      <div
        className="fixed inset-0 z-42 flex justify-end bg-black/55 animate-modal-backdrop"
        onClick={onClose}
      >
        <aside
          ref={drawerRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label="Centro di Controllo"
          onClick={(e) => e.stopPropagation()}
          className="liquid-glass-modal w-[26rem] sm:w-[28rem] max-w-[92vw] h-full rounded-l-[28px] border-r-0 p-5 sm:p-6 flex flex-col overflow-hidden animate-drawer-in outline-none"
        >
          <div className="flex-1 overflow-y-auto overflow-x-hidden tv-scroll tv-scrollport-pad px-2.5 -mx-2.5 py-1.5 flex flex-col gap-5">
            {/* Header: Clock, Hostname/OS Badge, Close */}
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <time className="font-display text-3xl font-semibold tabular-nums tracking-tight text-white">
                    {formatClock(now, settings.clock_24h)}
                  </time>
                  <span className="liquid-glass-pill px-2.5 py-0.5 rounded-full text-[11px] font-medium text-white/85 max-w-full truncate">
                    {insights?.hostname || "HomeTV"} · {insights?.os || "linux"}
                  </span>
                </div>
                <p className="mt-1 text-xs text-white/55 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 leading-snug">
                  <span>
                    Centro di Controllo · Uptime{" "}
                    {insights ? formatUptime(insights.uptime_secs) : "—"}
                  </span>
                  {lanInfo?.ip && (
                    <span className="whitespace-nowrap">· {lanInfo.ip}</span>
                  )}
                </p>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {onReturnHome && (
                  <button
                    type="button"
                    data-nav-item=""
                    aria-label="Torna alla Home"
                    onClick={onReturnHome}
                    className="tv-pill-btn liquid-glass-pill px-2.5 py-1.5 rounded-full text-xs font-semibold text-sky-200 border-sky-400/35 hover:text-white cursor-pointer whitespace-nowrap"
                  >
                    ⌂ Home
                  </button>
                )}
                <button
                  type="button"
                  data-nav-item=""
                  aria-label="Chiudi Centro di Controllo"
                  onClick={onClose}
                  className="tv-pill-btn liquid-glass-pill px-3 py-1.5 rounded-full text-xs font-medium text-white/85 hover:text-white cursor-pointer whitespace-nowrap"
                >
                  Esc
                </button>
              </div>
            </div>

            {/* Active Running App Banner (Global Overlay Return-to-App) */}
            {runningApps.length > 0 && onFocusRunningApp && (
              <div className="rounded-2xl bg-emerald-500/12 border border-emerald-400/35 p-3 flex items-center justify-between gap-2.5">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-emerald-200 truncate">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                    <span className="truncate">App attiva · Controllo Globale</span>
                  </div>
                  <div className="text-sm font-semibold text-white truncate mt-0.5">
                    {runningApps[0].name}
                  </div>
                </div>
                <button
                  type="button"
                  data-nav-item=""
                  onClick={() => onFocusRunningApp(runningApps[0])}
                  className="tv-pill-btn px-3 py-1.5 rounded-full text-xs font-semibold bg-emerald-500/25 hover:bg-emerald-500/35 border border-emerald-300/45 text-emerald-50 cursor-pointer shrink-0 whitespace-nowrap"
                >
                  Riprendi
                </button>
              </div>
            )}

            {/* Quick UI Zoom Pill */}
            <div className="rounded-2xl bg-white/[0.05] border border-white/12 px-3.5 py-2.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white">Zoom Interfaccia</div>
                <div className="text-[10px] text-white/50">Ctrl + / - / 0</div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  data-nav-item=""
                  aria-label="Riduci zoom interfaccia"
                  onClick={() =>
                    onChangeSettings({
                      ...settings,
                      ui_zoom: Math.max(75, settings.ui_zoom - 5),
                    })
                  }
                  className="tv-pill-btn w-7 h-7 rounded-full bg-white/12 hover:bg-white/22 text-white text-xs font-bold cursor-pointer"
                >
                  −
                </button>
                <button
                  type="button"
                  data-nav-item=""
                  aria-label="Reimposta zoom al 100%"
                  onClick={() =>
                    onChangeSettings({ ...settings, ui_zoom: 100 })
                  }
                  className="tv-pill-btn px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/20 text-xs font-mono font-semibold text-white cursor-pointer"
                >
                  {settings.ui_zoom}%
                </button>
                <button
                  type="button"
                  data-nav-item=""
                  aria-label="Aumenta zoom interfaccia"
                  onClick={() =>
                    onChangeSettings({
                      ...settings,
                      ui_zoom: Math.min(150, settings.ui_zoom + 5),
                    })
                  }
                  className="tv-pill-btn w-7 h-7 rounded-full bg-white/12 hover:bg-white/22 text-white text-xs font-bold cursor-pointer"
                >
                  +
                </button>
              </div>
            </div>

            {/* v1.3 Now Playing (MPRIS / playerctl) */}
            {nowPlaying?.available && (
              <div className="rounded-2xl bg-white/[0.05] border border-white/12 p-3.5 space-y-2.5">
                <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-sky-300">
                  {nowPlaying.playing ? "▶ In riproduzione" : "⏸ In pausa"} ·{" "}
                  {nowPlaying.player || "Media"}
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white truncate">
                    {nowPlaying.title}
                  </div>
                  {nowPlaying.artist && (
                    <div className="text-xs text-white/55 truncate">
                      {nowPlaying.artist}
                    </div>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    data-nav-item=""
                    onClick={() =>
                      void mediaControl("previous").then(setNowPlaying).catch(() => {})
                    }
                    className="tv-pill-btn py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer"
                  >
                    ⏮ Prec
                  </button>
                  <button
                    type="button"
                    data-nav-item=""
                    onClick={() =>
                      void mediaControl("play_pause").then(setNowPlaying).catch(() => {})
                    }
                    className="tv-pill-btn tv-active-light py-1.5 rounded-xl text-xs font-semibold cursor-pointer"
                  >
                    {nowPlaying.playing ? "⏸ Pausa" : "▶ Play"}
                  </button>
                  <button
                    type="button"
                    data-nav-item=""
                    onClick={() =>
                      void mediaControl("next").then(setNowPlaying).catch(() => {})
                    }
                    className="tv-pill-btn py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer"
                  >
                    ⏭ Succ
                  </button>
                </div>
              </div>
            )}

            {/* v1.3 Global Night Mode & Brightness (xrandr) */}
            <div className="rounded-2xl bg-white/[0.05] border border-white/12 px-3.5 py-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-white">
                    Luminosità Globale · {display?.brightness_percent ?? 100}%
                  </div>
                  <div className="text-[10px] text-white/50">
                    xrandr · attivo anche su YouTube e Jellyfin
                  </div>
                </div>
                <button
                  type="button"
                  data-nav-item=""
                  onClick={() =>
                    void setDisplayState(
                      display?.brightness_percent ?? 100,
                      !(display?.night_mode ?? false)
                    )
                      .then(setDisplay)
                      .catch((err) => onNotify?.(String(err), true))
                  }
                  className={`tv-pill-btn px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer shrink-0 ${
                    display?.night_mode
                      ? "bg-amber-400/25 border-amber-300/50 text-amber-100"
                      : "bg-white/10 border-white/15 text-white/80"
                  }`}
                >
                  🌙 Notte: {display?.night_mode ? "On" : "Off"}
                </button>
              </div>
              <input
                type="range"
                data-nav-item=""
                min={35}
                max={100}
                step={5}
                value={display?.brightness_percent ?? 100}
                onChange={(e) =>
                  void setDisplayState(
                    Number(e.target.value),
                    Boolean(display?.night_mode)
                  )
                    .then(setDisplay)
                    .catch((err) => onNotify?.(String(err), true))
                }
                aria-label="Luminosità schermo globale"
                className="w-full accent-amber-300 cursor-pointer"
              />
            </div>

            {/* Quick Control Tiles */}
            <section aria-label="Controlli rapidi">
              <div className="text-[11px] font-medium uppercase tracking-[0.18em] text-white/50 mb-2.5">
                Controlli Rapidi
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                {/* 0. Server CasaOS (Dedicated full-width tile) */}
                <button
                  type="button"
                  data-nav-item=""
                  onClick={() => {
                    if (onOpenCasaos) {
                      onOpenCasaos();
                    } else {
                      onRefreshInsights();
                    }
                  }}
                  className="tv-pill-btn col-span-2 flex items-center justify-between gap-3 flex-wrap sm:flex-nowrap p-3.5 rounded-2xl bg-sky-500/12 hover:bg-sky-500/18 border border-sky-300/25 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <span className="w-9 h-9 rounded-xl bg-sky-400/20 border border-sky-300/35 flex items-center justify-center text-sky-200 shrink-0">
                      <svg viewBox="0 0 20 20" fill="none" className="w-4.5 h-4.5">
                        <rect
                          x="3"
                          y="3.5"
                          width="14"
                          height="5"
                          rx="1.5"
                          stroke="currentColor"
                          strokeWidth="1.6"
                        />
                        <rect
                          x="3"
                          y="11.5"
                          width="14"
                          height="5"
                          rx="1.5"
                          stroke="currentColor"
                          strokeWidth="1.6"
                        />
                        <circle cx="6" cy="6" r="0.9" fill="currentColor" />
                        <circle cx="6" cy="14" r="0.9" fill="currentColor" />
                      </svg>
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-white">
                          Server CasaOS
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                            casaosOnline
                              ? "bg-emerald-500/20 border-emerald-400/35 text-emerald-100"
                              : "bg-amber-400/15 border-amber-300/35 text-amber-100"
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              casaosOnline ? "bg-emerald-400" : "bg-amber-300"
                            }`}
                          />
                          {casaosOnline ? "Online" : "Offline"}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-white/60 truncate mt-0.5">
                        {settings.casaos_use_https ? "https" : "http"}://
                        {settings.casaos_host}:{settings.casaos_port}
                      </div>
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-full bg-white/12 text-[11px] font-medium text-white shrink-0 whitespace-nowrap">
                    Gestisci →
                  </span>
                </button>

                {/* 1. Schermo intero */}
                <button
                  type="button"
                  data-nav-item=""
                  onClick={handleToggleFs}
                  className="tv-pill-btn min-w-0 w-full flex flex-col items-start justify-between gap-2 p-3.5 rounded-2xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/15 text-left cursor-pointer"
                >
                  <div className="flex items-center justify-between w-full">
                    <span className="w-8 h-8 rounded-xl bg-sky-400/20 border border-sky-300/30 flex items-center justify-center text-sky-200">
                      <svg viewBox="0 0 20 20" fill="none" className="w-4 h-4">
                        <path
                          d="M3.5 7.5V3.5H7.5M12.5 3.5H16.5V7.5M16.5 12.5V16.5H12.5M7.5 16.5H3.5V12.5"
                          stroke="currentColor"
                          strokeWidth="1.7"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </span>
                    <span
                      className={`w-2 h-2 rounded-full ${
                        isFullscreen ? "bg-emerald-400" : "bg-white/30"
                      }`}
                    />
                  </div>
                  <div className="min-w-0 w-full">
                    <div className="text-sm font-medium text-white leading-snug">
                      Schermo intero
                    </div>
                    <div className="text-[11px] text-white/55 truncate">
                      {isFullscreen ? "Attivo (F11)" : "Finestra"}
                    </div>
                  </div>
                </button>

                {/* 2. Salvaschermo */}
                <button
                  type="button"
                  data-nav-item=""
                  onClick={onOpenScreenSaver}
                  className="tv-pill-btn min-w-0 w-full flex flex-col items-start justify-between gap-2 p-3.5 rounded-2xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/15 text-left cursor-pointer"
                >
                  <span className="w-8 h-8 rounded-xl bg-indigo-400/20 border border-indigo-300/30 flex items-center justify-center text-indigo-200">
                    <svg viewBox="0 0 20 20" fill="none" className="w-4 h-4">
                      <path
                        d="M15.8 11.9A6 6 0 0 1 8.1 4.2a6.2 6.2 0 1 0 7.7 7.7Z"
                        stroke="currentColor"
                        strokeWidth="1.7"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </span>
                  <div className="min-w-0 w-full">
                    <div className="text-sm font-medium text-white leading-snug">
                      Salvaschermo
                    </div>
                    <div className="text-[11px] text-white/55 truncate">
                      Aerial &amp; Live HUD
                    </div>
                  </div>
                </button>

                {/* 3. Cerca / Switcher */}
                <button
                  type="button"
                  data-nav-item=""
                  onClick={onOpenSwitcher}
                  className="tv-pill-btn min-w-0 w-full flex flex-col items-start justify-between gap-2 p-3.5 rounded-2xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/15 text-left cursor-pointer"
                >
                  <span className="w-8 h-8 rounded-xl bg-cyan-400/20 border border-cyan-300/30 flex items-center justify-center text-cyan-200">
                    <svg viewBox="0 0 20 20" fill="none" className="w-4 h-4">
                      <circle
                        cx="8.8"
                        cy="8.8"
                        r="5"
                        stroke="currentColor"
                        strokeWidth="1.7"
                      />
                      <path
                        d="M12.6 12.6L16.5 16.5"
                        stroke="currentColor"
                        strokeWidth="1.7"
                        strokeLinecap="round"
                      />
                    </svg>
                  </span>
                  <div className="min-w-0 w-full">
                    <div className="text-sm font-medium text-white leading-snug">
                      Cerca / Switcher
                    </div>
                    <div className="text-[11px] text-white/55 truncate">
                      Recenti &amp; Catalogo
                    </div>
                  </div>
                </button>

                {/* 4. Impostazioni */}
                <button
                  type="button"
                  data-nav-item=""
                  onClick={onOpenSettings}
                  className="tv-pill-btn min-w-0 w-full flex flex-col items-start justify-between gap-2 p-3.5 rounded-2xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/15 text-left cursor-pointer"
                >
                  <span className="w-8 h-8 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center text-white">
                    <svg viewBox="0 0 20 20" fill="none" className="w-4 h-4">
                      <circle
                        cx="10"
                        cy="10"
                        r="2.8"
                        stroke="currentColor"
                        strokeWidth="1.7"
                      />
                      <path
                        d="M10 2.5V4.4M10 15.6V17.5M2.5 10H4.4M15.6 10H17.5M4.7 4.7L6.05 6.05M13.95 13.95L15.3 15.3M15.3 4.7L13.95 6.05M6.05 13.95L4.7 15.3"
                        stroke="currentColor"
                        strokeWidth="1.7"
                        strokeLinecap="round"
                      />
                    </svg>
                  </span>
                  <div className="min-w-0 w-full">
                    <div className="text-sm font-medium text-white leading-snug">
                      Impostazioni
                    </div>
                    <div className="text-[11px] text-white/55 truncate">
                      Sfondo, Glass &amp; TV
                    </div>
                  </div>
                </button>

                {/* 5. Qualità Glass */}
                <button
                  type="button"
                  data-nav-item=""
                  onClick={handleCycleGlass}
                  className="tv-pill-btn min-w-0 w-full flex flex-col items-start justify-between gap-2 p-3.5 rounded-2xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/15 text-left cursor-pointer"
                >
                  <span className="w-8 h-8 rounded-xl bg-violet-400/20 border border-violet-300/30 flex items-center justify-center text-violet-200">
                    <svg viewBox="0 0 20 20" fill="none" className="w-4 h-4">
                      <rect
                        x="3.5"
                        y="3.5"
                        width="13"
                        height="13"
                        rx="3.5"
                        stroke="currentColor"
                        strokeWidth="1.7"
                      />
                      <path
                        d="M6.5 13.5L13.5 6.5"
                        stroke="currentColor"
                        strokeWidth="1.7"
                        strokeLinecap="round"
                      />
                    </svg>
                  </span>
                  <div className="min-w-0 w-full">
                    <div className="text-sm font-medium text-white leading-snug">
                      Qualità Glass
                    </div>
                    <div className="text-[11px] text-sky-200 font-medium truncate">
                      {glassLabel(settings.glass_quality)}
                    </div>
                  </div>
                </button>

                {/* 6. Aggiorna CasaOS */}
                <button
                  type="button"
                  data-nav-item=""
                  onClick={onRefreshInsights}
                  className="tv-pill-btn min-w-0 w-full flex flex-col items-start justify-between gap-2 p-3.5 rounded-2xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/15 text-left cursor-pointer"
                >
                  <span className="w-8 h-8 rounded-xl bg-emerald-400/20 border border-emerald-300/30 flex items-center justify-center text-emerald-200">
                    <svg
                      viewBox="0 0 20 20"
                      fill="none"
                      className={`w-4 h-4 ${
                        insightsLoading ? "animate-spin" : ""
                      }`}
                    >
                      <path
                        d="M16 10a6 6 0 1 1-1.76-4.24M16 4.5v3.75h-3.75"
                        stroke="currentColor"
                        strokeWidth="1.7"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </span>
                  <div className="min-w-0 w-full">
                    <div className="text-sm font-medium text-white leading-snug">
                      Aggiorna CasaOS
                    </div>
                    <div className="text-[11px] text-white/55 truncate">
                      {insightsLoading ? "Aggiornamento..." : "Rileva servizi"}
                    </div>
                  </div>
                </button>
              </div>
            </section>

            {/* Audio Hardware Controls (PulseAudio / ALSA) */}
            <section
              aria-label="Audio e Uscita"
              className="rounded-2xl bg-white/[0.05] border border-white/12 p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium uppercase tracking-[0.18em] text-white/55">
                  Audio TV
                </span>
                <span className="text-xs font-mono text-white/85 tabular-nums">
                  {audio?.available
                    ? audio.muted
                      ? "Muto"
                      : `${audio.volume_percent}%`
                    : "Non rilevato"}
                </span>
              </div>

              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  data-nav-item=""
                  aria-label="Muto"
                  onClick={() => void handleMuteToggle()}
                  className={`tv-pill-btn px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer shrink-0 whitespace-nowrap ${
                    audio?.muted
                      ? "bg-rose-500/30 border border-rose-300/45 text-rose-100"
                      : "bg-white/10 border border-white/15 text-white"
                  }`}
                >
                  {audio?.muted ? "Muto" : "🔊"}
                </button>
                <button
                  type="button"
                  data-nav-item=""
                  aria-label="Abbassa volume"
                  onClick={() => void handleVolumeStep(-5)}
                  className="tv-pill-btn w-8 h-8 rounded-xl bg-white/10 border border-white/15 text-sm font-bold text-white cursor-pointer shrink-0"
                >
                  −
                </button>
                <input
                  type="range"
                  data-nav-item=""
                  aria-label="Volume audio"
                  min={0}
                  max={100}
                  value={Math.min(100, audio?.volume_percent ?? 50)}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setAudio((prev) =>
                      prev ? { ...prev, volume_percent: val, muted: false } : prev
                    );
                  }}
                  onMouseUp={(e) =>
                    void setAudioVolume(
                      Number((e.target as HTMLInputElement).value)
                    ).then(setAudio).catch(() => {})
                  }
                  onTouchEnd={(e) =>
                    void setAudioVolume(
                      Number((e.target as HTMLInputElement).value)
                    ).then(setAudio).catch(() => {})
                  }
                  className="flex-1 min-w-0 w-full accent-sky-400 cursor-pointer"
                />
                <button
                  type="button"
                  data-nav-item=""
                  aria-label="Alza volume"
                  onClick={() => void handleVolumeStep(5)}
                  className="tv-pill-btn w-8 h-8 rounded-xl bg-white/10 border border-white/15 text-sm font-bold text-white cursor-pointer shrink-0"
                >
                  +
                </button>
              </div>

              {audio && audio.sinks.length > 1 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {audio.sinks.map((sink) => (
                    <button
                      key={sink.name}
                      type="button"
                      data-nav-item=""
                      onClick={() => void handleSinkChange(sink.name)}
                      className={`tv-pill-btn max-w-full truncate text-left px-2.5 py-1 rounded-full text-[11px] font-medium cursor-pointer border ${
                        sink.is_default
                          ? "tv-active-light border-white"
                          : "bg-white/8 border-white/15 text-white/80 hover:text-white"
                      }`}
                    >
                      {sink.label}
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* Smartphone LAN Web Remote & QR Code */}
            <section
              aria-label="Telecomando Smartphone"
              className="rounded-2xl bg-white/[0.05] border border-white/12 p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-medium uppercase tracking-[0.18em] text-white/55">
                    Telecomando Smartphone
                  </div>
                  <div className="text-[11px] font-mono text-white/60 mt-0.5 truncate max-w-full">
                    {settings.remote_enabled ? remoteUrl : "Disattivato"}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    data-nav-item=""
                    onClick={() =>
                      onChangeSettings({
                        ...settings,
                        remote_enabled: !settings.remote_enabled,
                      })
                    }
                    className={`tv-pill-btn px-3 py-1 rounded-full text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                      settings.remote_enabled
                        ? "tv-active-light"
                        : "bg-white/10 text-white/80 border border-white/15"
                    }`}
                  >
                    {settings.remote_enabled ? "Attivo" : "Attiva"}
                  </button>
                  {settings.remote_enabled && (
                    <button
                      type="button"
                      data-nav-item=""
                      onClick={() => setShowRemoteQr((v) => !v)}
                      className="tv-pill-btn px-2.5 py-1 rounded-full bg-white/10 border border-white/15 text-[11px] font-medium text-white cursor-pointer whitespace-nowrap"
                    >
                      {showRemoteQr ? "Nascondi QR" : "QR"}
                    </button>
                  )}
                </div>
              </div>

              {settings.remote_enabled && showRemoteQr && (
                <div className="flex flex-col items-center gap-2 pt-2">
                  <QrCode value={remoteUrl} size={144} />
                  <span className="text-[11px] text-white/65 text-center">
                    Scansiona dal telefono sulla stessa rete Wi-Fi
                  </span>
                </div>
              )}
            </section>

            {/* Power & Server Controls (2-step safe confirm) */}
            <section
              aria-label="Alimentazione"
              className="rounded-2xl bg-white/[0.05] border border-white/12 p-4 space-y-3"
            >
              <div className="text-[11px] font-medium uppercase tracking-[0.18em] text-white/55">
                Alimentazione Server
              </div>

              {!pendingPower ? (
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: "restart_app", label: "Riavvia HomeTV" },
                      { id: "suspend", label: "Sospendi PC" },
                      { id: "reboot", label: "Riavvia PC" },
                      { id: "power_off", label: "Spegni PC" },
                    ] as { id: PowerAction; label: string }[]
                  ).map((btn) => (
                    <button
                      key={btn.id}
                      type="button"
                      data-nav-item=""
                      onClick={() => setPendingPower(btn.id)}
                      className={`tv-pill-btn px-3 py-2 rounded-xl text-xs font-semibold border cursor-pointer ${
                        btn.id === "power_off"
                          ? "bg-rose-500/12 border-rose-400/30 text-rose-100 hover:bg-rose-500/22"
                          : "bg-white/[0.07] border-white/14 text-white/90 hover:bg-white/[0.14]"
                      }`}
                    >
                      {btn.label}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="rounded-xl bg-rose-500/12 border border-rose-400/35 p-3 space-y-2.5">
                  <div className="text-xs font-medium text-white">
                    Confermi di voler eseguire:{" "}
                    <span className="font-semibold text-rose-200">
                      {pendingPower === "restart_app"
                        ? "Riavvia HomeTV"
                        : pendingPower === "suspend"
                          ? "Sospendi PC"
                          : pendingPower === "reboot"
                            ? "Riavvia PC"
                            : "Spegni PC"}
                    </span>
                    ?
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      data-nav-item=""
                      onClick={() => setPendingPower(null)}
                      className="tv-pill-btn px-3 py-1.5 rounded-full bg-white/12 text-xs text-white cursor-pointer"
                    >
                      Annulla
                    </button>
                    <button
                      type="button"
                      data-nav-item=""
                      aria-disabled={powerBusy}
                      onClick={() => void handleExecutePower(pendingPower)}
                      className="tv-pill-btn tv-active-light px-4 py-1.5 rounded-full text-xs font-semibold cursor-pointer"
                    >
                      {powerBusy ? "Esecuzione..." : "Conferma"}
                    </button>
                  </div>
                </div>
              )}
            </section>

            {/* Live System & CasaOS Card */}
            <section
              aria-label="Sistema e CasaOS"
              className="rounded-2xl bg-white/[0.05] border border-white/12 p-4 flex flex-col gap-4"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[11px] font-medium uppercase tracking-[0.18em] text-white/55">
                  Sistema &amp; CasaOS
                </span>
                <div className="flex items-center gap-2.5 text-xs flex-wrap">
                  <span className="inline-flex items-center gap-1.5 text-white/85">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        networkOnline
                          ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]"
                          : "bg-rose-400"
                      }`}
                    />
                    Rete
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-white/85">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        casaosOnline
                          ? "bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.85)]"
                          : "bg-amber-300/80"
                      }`}
                    />
                    CasaOS :{settings.casaos_port}
                  </span>
                  {typeof cpuTempC === "number" && (
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[11px] font-mono tabular-nums ${
                        cpuTempC >= 80
                          ? "bg-rose-500/20 border-rose-400/40 text-rose-100"
                          : cpuTempC >= 68
                            ? "bg-amber-500/20 border-amber-300/35 text-amber-100"
                            : "bg-white/10 border-white/15 text-sky-100"
                      }`}
                      title="Temperatura CPU"
                    >
                      {cpuTempC.toFixed(1)}°C
                    </span>
                  )}
                </div>
              </div>

              {/* CPU Metric */}
              <div>
                <div className="flex items-center justify-between text-xs mb-1.5 gap-2 flex-wrap">
                  <span className="text-white/75">
                    CPU{" "}
                    {insights
                      ? `(${insights.cpu_cores} core · load ${insights.load_1m.toFixed(2)})`
                      : ""}
                  </span>
                  <span className="font-mono font-semibold tabular-nums text-white">
                    {insights ? `${cpuPercent.toFixed(1)}%` : "—"}
                    {typeof cpuTempC === "number"
                      ? ` · ${cpuTempC.toFixed(1)}°C`
                      : ""}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full w-full rounded-full bg-gradient-to-r from-sky-400 to-cyan-300 origin-left transition-transform duration-300"
                    style={{
                      transform: `scaleX(${Math.max(0.02, cpuPercent / 100)})`,
                    }}
                  />
                </div>
              </div>

              {/* RAM Metric */}
              <div>
                <div className="flex items-center justify-between text-xs mb-1.5 gap-2 flex-wrap">
                  <span className="text-white/75">Memoria RAM</span>
                  <span className="font-mono font-semibold tabular-nums text-white">
                    {insights
                      ? `${formatRamGb(insights.ram_used_mb)} / ${formatRamGb(insights.ram_total_mb)} (${ramPercent.toFixed(0)}%)`
                      : "—"}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full w-full rounded-full bg-gradient-to-r from-violet-400 to-sky-400 origin-left transition-transform duration-300"
                    style={{
                      transform: `scaleX(${Math.max(0.02, ramPercent / 100)})`,
                    }}
                  />
                </div>
              </div>

              {/* Network RX / TX */}
              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <div className="rounded-xl bg-white/[0.04] border border-white/10 px-3 py-2">
                  <div className="text-[10px] uppercase tracking-wider text-white/50">
                    Download (RX)
                  </div>
                  <div className="mt-0.5 text-xs font-mono font-semibold tabular-nums text-emerald-200">
                    {insights
                      ? formatBytesPerSec(insights.net_rx_bytes_per_sec)
                      : "—"}
                  </div>
                </div>
                <div className="rounded-xl bg-white/[0.04] border border-white/10 px-3 py-2">
                  <div className="text-[10px] uppercase tracking-wider text-white/50">
                    Upload (TX)
                  </div>
                  <div className="mt-0.5 text-xs font-mono font-semibold tabular-nums text-sky-200">
                    {insights
                      ? formatBytesPerSec(insights.net_tx_bytes_per_sec)
                      : "—"}
                  </div>
                </div>
              </div>

              {/* Top Active CasaOS & Local Services */}
              <div className="pt-1 border-t border-white/10">
                <div className="flex items-center justify-between text-[11px] uppercase tracking-[0.14em] text-white/50 mb-2">
                  <span>Servizi CasaOS &amp; Locali</span>
                  <span>{insights?.services.length ?? 0}</span>
                </div>

                {topServices.length === 0 ? (
                  <p className="text-xs text-white/50 py-1">
                    {insightsLoading
                      ? "Scansione servizi in corso..."
                      : "Nessun servizio locale attivo rilevato."}
                  </p>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    {topServices.map((svc) => (
                      <div
                        key={svc.id}
                        className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-white/[0.04] border border-white/10"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${serviceDotClass(
                              svc.status
                            )}`}
                          />
                          <span className="text-xs font-medium text-white truncate">
                            {svc.name}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {svc.port && (
                            <span className="text-[11px] font-mono text-white/60">
                              :{svc.port}
                            </span>
                          )}
                          <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-white/10 text-white/75">
                            {svc.source}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          </div>
        </aside>
      </div>
    );
  }
);

ControlCenter.displayName = "ControlCenter";
