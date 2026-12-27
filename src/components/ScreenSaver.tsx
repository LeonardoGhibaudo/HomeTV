import React, { useEffect, useRef, useState } from "react";
import {
  AnimationIntensity,
  AppSettings,
  CasaServiceStatus,
  DEFAULT_SETTINGS,
  ScreensaverDateFormat,
  ScreensaverStyle,
  SystemInsights,
  SystemStatus,
  WALLPAPER_PRESETS,
} from "../types";

export interface ScreenSaverProps {
  isOpen: boolean;
  settings?: AppSettings;
  status?: SystemStatus;
  systemStatus?: SystemStatus;
  insights: SystemInsights | null;
  wallpaperUrl?: string;
  screensaverStyle?: ScreensaverStyle;
  showClock?: boolean;
  showInsights?: boolean;
  showServices?: boolean;
  dateFormat?: ScreensaverDateFormat;
  clock24h?: boolean;
  reducedEffects?: boolean;
  animationIntensity?: AnimationIntensity;
  animationsEnabled?: boolean;
  onExit: () => void;
}

const FALLBACK_WALLPAPER_SRC = "/tokyo-bg.jpg";
const ARMING_DELAY_MS = 350;
const POINTER_WAKE_DELTA_PX = 14;

const DRIFT_OFFSETS: readonly { x: number; y: number }[] = [
  { x: 0, y: 0 },
  { x: 5, y: -4 },
  { x: -4, y: 5 },
  { x: 4, y: 4 },
  { x: -5, y: -3 },
];

const DYNAMIC_CYCLE_INTERVAL_MS = 24000;

const AMBIENT_MOTES: readonly {
  left: string;
  top: string;
  size: number;
  duration: string;
  delay: string;
  color: string;
}[] = [
  { left: "12%", top: "74%", size: 8, duration: "18s", delay: "0s", color: "rgba(96, 165, 250, 0.72)" },
  { left: "26%", top: "62%", size: 6, duration: "22s", delay: "-5s", color: "rgba(167, 139, 250, 0.65)" },
  { left: "41%", top: "82%", size: 10, duration: "25s", delay: "-11s", color: "rgba(36, 193, 224, 0.65)" },
  { left: "58%", top: "68%", size: 7, duration: "19s", delay: "-3s", color: "rgba(244, 114, 182, 0.62)" },
  { left: "72%", top: "78%", size: 9, duration: "24s", delay: "-14s", color: "rgba(56, 189, 248, 0.7)" },
  { left: "84%", top: "64%", size: 6, duration: "20s", delay: "-8s", color: "rgba(196, 181, 253, 0.65)" },
  { left: "19%", top: "48%", size: 5, duration: "27s", delay: "-16s", color: "rgba(125, 211, 252, 0.55)" },
  { left: "66%", top: "44%", size: 5, duration: "23s", delay: "-9s", color: "rgba(249, 168, 212, 0.55)" },
];

function splitClockParts(date: Date, use24h: boolean): {
  hours: string;
  minutes: string;
  period?: string;
} {
  const formatted = formatClock(date, use24h);
  const [timePart, period] = formatted.split(" ");
  const [hours = "00", minutes = "00"] = timePart.split(":");
  return { hours, minutes, period };
}

function formatClock(date: Date, use24h: boolean): string {
  return date.toLocaleTimeString(use24h ? "it-IT" : "en-US", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: !use24h,
  });
}

function formatDate(date: Date, format: ScreensaverDateFormat): string {
  switch (format) {
    case "compact":
      return date.toLocaleDateString("it-IT", {
        weekday: "short",
        day: "numeric",
        month: "short",
      });
    case "numeric":
      return date.toLocaleDateString("it-IT", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      });
    default:
      return date.toLocaleDateString("it-IT", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      });
  }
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
  if (days > 0) return `${days}g ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

function serviceBadge(status: CasaServiceStatus["status"]): {
  label: string;
  dot: string;
  text: string;
} {
  switch (status) {
    case "running":
      return {
        label: "Attivo",
        dot: "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]",
        text: "text-emerald-200",
      };
    case "degraded":
      return {
        label: "Locale",
        dot: "bg-amber-300 shadow-[0_0_8px_rgba(252,211,77,0.8)]",
        text: "text-amber-200",
      };
    default:
      return {
        label: "Fermo",
        dot: "bg-rose-400",
        text: "text-rose-200",
      };
  }
}

export const ScreenSaver: React.FC<ScreenSaverProps> = React.memo(
  ({
    isOpen,
    settings,
    status,
    systemStatus,
    insights,
    wallpaperUrl,
    screensaverStyle,
    showClock,
    showInsights,
    showServices,
    dateFormat,
    clock24h,
    reducedEffects,
    animationIntensity,
    animationsEnabled,
    onExit,
  }) => {
    const [now, setNow] = useState<Date>(() => new Date());
    const [driftIndex, setDriftIndex] = useState(0);
    const [dynamicSlideIndex, setDynamicSlideIndex] = useState(0);
    const [failedSrc, setFailedSrc] = useState<string | null>(null);

    const armedRef = useRef(false);
    const exitedRef = useRef(false);
    const lastPointerRef = useRef<{ x: number; y: number } | null>(null);
    const onExitRef = useRef(onExit);
    onExitRef.current = onExit;

    const effectiveSettings = settings ?? DEFAULT_SETTINGS;
    const effectiveStatus = status ??
      systemStatus ?? {
        network_online: true,
        casaos_online: false,
        config_path: "",
      };

    const resolvedStyle: ScreensaverStyle =
      screensaverStyle ?? effectiveSettings.screensaver_style ?? "aerial";
    const resolvedShowClock =
      showClock ?? effectiveSettings.screensaver_show_clock ?? true;
    const resolvedShowInsights =
      showInsights ?? effectiveSettings.screensaver_show_insights ?? true;
    const resolvedShowServices =
      showServices ?? effectiveSettings.screensaver_show_services ?? true;
    const resolvedDateFormat: ScreensaverDateFormat =
      dateFormat ?? effectiveSettings.screensaver_date_format ?? "long";
    const resolvedClock24h = clock24h ?? effectiveSettings.clock_24h ?? true;
    const resolvedAnimationsEnabled =
      animationsEnabled ?? effectiveSettings.animations_enabled ?? true;
    const resolvedReducedEffects =
      reducedEffects ?? effectiveSettings.reduced_effects ?? false;
    const resolvedIntensity: AnimationIntensity =
      animationIntensity ?? effectiveSettings.animation_intensity ?? "full";

    const driftEnabled =
      resolvedAnimationsEnabled && resolvedIntensity !== "minimal";
    const kenBurnsEnabled =
      resolvedAnimationsEnabled &&
      !resolvedReducedEffects &&
      resolvedIntensity !== "minimal";

    const isCustom =
      effectiveSettings.wallpaper_preset === "custom" &&
      Boolean(effectiveSettings.custom_wallpaper_url);
    const activePresetIndex = Math.max(
      0,
      WALLPAPER_PRESETS.findIndex(
        (p) => p.id === effectiveSettings.wallpaper_preset
      )
    );
    const activePreset = WALLPAPER_PRESETS[activePresetIndex] ?? WALLPAPER_PRESETS[0];
    const isDynamic = resolvedStyle === "dynamic";
    const dynamicCycleActive =
      isOpen && isDynamic && !isCustom && !wallpaperUrl && resolvedAnimationsEnabled;
    const displayedPreset =
      isDynamic && !isCustom && !wallpaperUrl
        ? WALLPAPER_PRESETS[dynamicSlideIndex % WALLPAPER_PRESETS.length]
        : activePreset;

    const primarySrc =
      wallpaperUrl ||
      (isCustom
        ? effectiveSettings.custom_wallpaper_url || FALLBACK_WALLPAPER_SRC
        : displayedPreset.imageSrc);
    const resolvedSrc =
      failedSrc === primarySrc ? FALLBACK_WALLPAPER_SRC : primarySrc;

    useEffect(() => {
      if (isOpen) {
        setDynamicSlideIndex(activePresetIndex);
      }
    }, [isOpen, activePresetIndex]);

    useEffect(() => {
      if (!dynamicCycleActive) return;
      const cycleTimer = window.setInterval(() => {
        setDynamicSlideIndex((prev) => (prev + 1) % WALLPAPER_PRESETS.length);
      }, DYNAMIC_CYCLE_INTERVAL_MS);
      return () => window.clearInterval(cycleTimer);
    }, [dynamicCycleActive]);

    useEffect(() => {
      setFailedSrc(null);
    }, [primarySrc]);

    // Clock & subtle OLED pixel-shift drift while open
    useEffect(() => {
      if (!isOpen) return;
      setNow(new Date());
      const clockTimer = window.setInterval(() => setNow(new Date()), 5000);
      const driftTimer = driftEnabled
        ? window.setInterval(() => {
            setDriftIndex((prev) => (prev + 1) % DRIFT_OFFSETS.length);
          }, 45000)
        : null;
      return () => {
        window.clearInterval(clockTimer);
        if (driftTimer !== null) {
          window.clearInterval(driftTimer);
        }
      };
    }, [isOpen, driftEnabled]);

    // Arming delay + capture-phase input dismissal so wakeup events never leak to grid
    useEffect(() => {
      if (!isOpen) return;
      armedRef.current = false;
      exitedRef.current = false;
      lastPointerRef.current = null;

      const armTimer = window.setTimeout(() => {
        armedRef.current = true;
      }, ARMING_DELAY_MS);

      const installClickSuppressor = () => {
        let cleanupTimer: number | undefined;
        const suppressNextClick = (clickEvent: MouseEvent) => {
          clickEvent.preventDefault();
          clickEvent.stopPropagation();
          if (cleanupTimer !== undefined) {
            window.clearTimeout(cleanupTimer);
          }
        };
        window.addEventListener("click", suppressNextClick, {
          capture: true,
          once: true,
        });
        cleanupTimer = window.setTimeout(() => {
          window.removeEventListener("click", suppressNextClick, {
            capture: true,
          });
        }, 400);
      };

      const triggerExit = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        if (exitedRef.current) return;
        exitedRef.current = true;
        if (e.type === "pointerdown") {
          installClickSuppressor();
        }
        onExitRef.current();
      };

      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === "F11") return;
        if (!armedRef.current) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        triggerExit(e);
      };

      const onPointerDown = (e: PointerEvent) => {
        if (!armedRef.current) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        triggerExit(e);
      };

      const onPointerMove = (e: PointerEvent) => {
        if (!armedRef.current) return;
        const prev = lastPointerRef.current;
        if (!prev) {
          lastPointerRef.current = { x: e.clientX, y: e.clientY };
          return;
        }
        const dx = e.clientX - prev.x;
        const dy = e.clientY - prev.y;
        if (
          dx * dx + dy * dy >
          POINTER_WAKE_DELTA_PX * POINTER_WAKE_DELTA_PX
        ) {
          triggerExit(e);
        }
      };

      window.addEventListener("keydown", onKeyDown, { capture: true });
      window.addEventListener("pointerdown", onPointerDown, { capture: true });
      window.addEventListener("pointermove", onPointerMove, { capture: true });

      return () => {
        window.clearTimeout(armTimer);
        window.removeEventListener("keydown", onKeyDown, { capture: true });
        window.removeEventListener("pointerdown", onPointerDown, {
          capture: true,
        });
        window.removeEventListener("pointermove", onPointerMove, {
          capture: true,
        });
      };
    }, [isOpen]);

    if (!isOpen) return null;

    const drift = driftEnabled ? DRIFT_OFFSETS[driftIndex] : { x: 0, y: 0 };

    const networkOnline =
      insights?.network_online ?? effectiveStatus.network_online;
    const casaosOnline =
      insights?.casaos_online ?? effectiveStatus.casaos_online;
    const cpuPercent = Math.min(100, Math.max(0, insights?.cpu_percent ?? 0));
    const ramPercent = Math.min(100, Math.max(0, insights?.ram_percent ?? 0));
    const services = (insights?.services ?? []).slice(
      0,
      resolvedStyle === "dashboard" ? 10 : 8
    );

    const formattedTime = formatClock(now, resolvedClock24h);
    const formattedDate = formatDate(now, resolvedDateFormat);

    const statusPill = (
      <div className="liquid-glass-pill inline-flex items-center gap-3 px-4 py-2 rounded-full text-xs text-white/90">
        <span className="font-display font-semibold tracking-[0.14em] uppercase">
          {insights?.hostname || "HomeTV"}
        </span>
        <span className="w-px h-3.5 bg-white/20" aria-hidden="true" />
        <span className="inline-flex items-center gap-1.5">
          <span
            className={`w-2 h-2 rounded-full ${
              networkOnline
                ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]"
                : "bg-rose-400"
            }`}
          />
          Rete
        </span>
        <span className="w-px h-3.5 bg-white/20" aria-hidden="true" />
        <span className="inline-flex items-center gap-1.5">
          <span
            className={`w-2 h-2 rounded-full ${
              casaosOnline
                ? "bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.9)]"
                : "bg-amber-300/80"
            }`}
          />
          CasaOS
        </span>
      </div>
    );

    const insightsCard = (
      <section
        aria-label="Performance Live"
        className={`liquid-glass-modal rounded-[24px] p-5 flex flex-col justify-between gap-4 ${
          resolvedShowServices ? "lg:col-span-6" : ""
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium uppercase tracking-[0.2em] text-white/60">
            Performance Sistema
          </span>
          <div className="flex items-center gap-3 text-xs font-mono text-white/75">
            {typeof insights?.cpu_temp_c === "number" && (
              <span className="text-amber-200">
                {insights.cpu_temp_c.toFixed(1)} °C
              </span>
            )}
            <span>
              Uptime {insights ? formatUptime(insights.uptime_secs) : "—"}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* CPU */}
          <div className="rounded-2xl bg-white/[0.05] border border-white/10 p-3.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs text-white/70">CPU</span>
              <span className="font-display text-2xl font-semibold tabular-nums text-white">
                {insights ? `${cpuPercent.toFixed(1)}%` : "—"}
              </span>
            </div>
            <div className="mt-2 h-1.5 rounded-full bg-white/12 overflow-hidden">
              <div
                className="h-full w-full rounded-full bg-gradient-to-r from-sky-400 to-cyan-300 origin-left transition-transform duration-300 will-change-transform"
                style={{
                  transform: `scaleX(${Math.max(0.02, cpuPercent / 100)})`,
                }}
              />
            </div>
            <div className="mt-2 text-[11px] font-mono text-white/55">
              {insights
                ? `Load ${insights.load_1m.toFixed(2)} · ${insights.cpu_cores} core`
                : "Caricamento..."}
            </div>
          </div>

          {/* RAM */}
          <div className="rounded-2xl bg-white/[0.05] border border-white/10 p-3.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs text-white/70">RAM</span>
              <span className="font-display text-2xl font-semibold tabular-nums text-white">
                {insights ? `${ramPercent.toFixed(0)}%` : "—"}
              </span>
            </div>
            <div className="mt-2 h-1.5 rounded-full bg-white/12 overflow-hidden">
              <div
                className="h-full w-full rounded-full bg-gradient-to-r from-violet-400 to-sky-400 origin-left transition-transform duration-300 will-change-transform"
                style={{
                  transform: `scaleX(${Math.max(0.02, ramPercent / 100)})`,
                }}
              />
            </div>
            <div className="mt-2 text-[11px] font-mono text-white/55">
              {insights
                ? `${formatRamGb(insights.ram_used_mb)} / ${formatRamGb(insights.ram_total_mb)}`
                : "Caricamento..."}
            </div>
          </div>
        </div>

        {/* Network Throughput */}
        <div className="flex items-center justify-between gap-3 rounded-2xl bg-white/[0.05] border border-white/10 px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2">
            <span
              className={`w-2 h-2 rounded-full ${
                networkOnline ? "bg-emerald-400" : "bg-rose-400"
              }`}
            />
            <span className="text-white/75">
              {networkOnline ? "Rete Online" : "Rete Offline"}
            </span>
          </div>
          <div className="flex items-center gap-4 font-mono tabular-nums">
            <span className="text-emerald-200">
              RX{" "}
              {insights
                ? formatBytesPerSec(insights.net_rx_bytes_per_sec)
                : "—"}
            </span>
            <span className="text-sky-200">
              TX{" "}
              {insights
                ? formatBytesPerSec(insights.net_tx_bytes_per_sec)
                : "—"}
            </span>
          </div>
        </div>
      </section>
    );

    const servicesCard = (
      <section
        aria-label="Servizi CasaOS Attivi"
        className={`liquid-glass-modal rounded-[24px] p-5 flex flex-col gap-3 ${
          resolvedShowInsights ? "lg:col-span-6" : ""
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium uppercase tracking-[0.2em] text-white/60">
            Servizi CasaOS &amp; Home Server
          </span>
          <span className="text-xs text-white/65">
            {casaosOnline
              ? `Gateway :${effectiveSettings.casaos_port} attivo`
              : `Porta :${effectiveSettings.casaos_port}`}
          </span>
        </div>

        {services.length === 0 ? (
          <div className="flex-1 flex items-center justify-center py-6 text-xs text-white/55">
            Nessun servizio CasaOS o container attivo rilevato.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {services.map((svc) => {
              const badge = serviceBadge(svc.status);
              return (
                <div
                  key={svc.id}
                  className="flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-2xl bg-white/[0.05] border border-white/10"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${badge.dot}`}
                    />
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-medium text-white truncate">
                        {svc.name}
                      </div>
                      <div className="text-[10px] text-white/50 truncate">
                        <span className={badge.text}>{badge.label}</span>
                        {svc.port ? ` · :${svc.port}` : ""}
                      </div>
                    </div>
                  </div>
                  <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-md bg-white/10 text-white/75 shrink-0">
                    {svc.source}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>
    );

    const scrimBackground =
      resolvedStyle === "minimal"
        ? `linear-gradient(180deg, rgba(2, 4, 10, 0.45) 0%, rgba(2, 4, 10, 0.38) 45%, rgba(2, 4, 10, 0.88) 100%)`
        : resolvedStyle === "dashboard"
          ? `linear-gradient(180deg, rgba(4, 6, 14, 0.68) 0%, rgba(4, 6, 14, 0.56) 45%, rgba(3, 5, 11, 0.9) 100%)`
          : resolvedStyle === "dynamic"
            ? `
                radial-gradient(ellipse 80% 60% at 18% 22%, rgba(8, 12, 28, 0.44) 0%, transparent 72%),
                linear-gradient(180deg, rgba(4, 6, 16, 0.34) 0%, rgba(4, 6, 16, 0.14) 38%, rgba(4, 7, 16, 0.78) 100%)
              `
            : `
                radial-gradient(ellipse 70% 55% at 22% 28%, rgba(4, 7, 15, 0.45) 0%, transparent 72%),
                linear-gradient(180deg, rgba(4, 6, 14, 0.36) 0%, rgba(4, 6, 14, 0.16) 42%, rgba(3, 5, 11, 0.82) 100%)
              `;

    const clockParts = splitClockParts(now, resolvedClock24h);
    const dynamicMotionActive =
      isDynamic &&
      resolvedAnimationsEnabled &&
      !resolvedReducedEffects &&
      resolvedIntensity !== "minimal";

    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Salvaschermo ${resolvedStyle}`}
        data-screensaver-style={resolvedStyle}
        className="fixed inset-0 z-50 overflow-hidden select-none bg-[#04060d] text-white animate-modal-backdrop"
      >
        {/* Aerial Wallpaper(s) with smooth GPU crossfade in Dynamic mode + slow Ken Burns motion */}
        {isDynamic && !isCustom && !wallpaperUrl ? (
          WALLPAPER_PRESETS.map((preset, idx) => {
            const isCurrent =
              idx === dynamicSlideIndex % WALLPAPER_PRESETS.length;
            return (
              <img
                key={preset.id}
                src={preset.imageSrc}
                alt=""
                draggable={false}
                className={`absolute inset-0 w-full h-full object-cover object-center transition-opacity duration-[1800ms] ease-in-out ${
                  isCurrent ? "opacity-100" : "opacity-0"
                } ${kenBurnsEnabled && isCurrent ? "animate-screensaver-kenburns" : ""}`}
              />
            );
          })
        ) : (
          <img
            src={resolvedSrc}
            alt=""
            onError={() => {
              if (resolvedSrc !== FALLBACK_WALLPAPER_SRC) {
                setFailedSrc(primarySrc);
              }
            }}
            draggable={false}
            className={`absolute inset-0 w-full h-full object-cover object-center ${
              kenBurnsEnabled ? "animate-screensaver-kenburns" : ""
            }`}
          />
        )}

        {/* Dynamic Style: Orbiting Liquid Prism Aurora Ribbons & Ambient Floating Motes */}
        {dynamicMotionActive && (
          <div
            className="pointer-events-none absolute inset-0 overflow-hidden"
            aria-hidden="true"
          >
            <div
              className="absolute -top-1/4 -left-1/4 w-[78vw] h-[78vw] max-w-[1100px] max-h-[1100px] rounded-full animate-dynamic-aurora-a"
              style={{
                background:
                  "conic-gradient(from 40deg, rgba(66,133,244,0.32), rgba(36,193,224,0.28), rgba(155,114,203,0.32), rgba(217,101,112,0.22), rgba(66,133,244,0.32))",
                maskImage:
                  "radial-gradient(circle, rgba(0,0,0,0.85) 0%, rgba(0,0,0,0.36) 44%, transparent 72%)",
                WebkitMaskImage:
                  "radial-gradient(circle, rgba(0,0,0,0.85) 0%, rgba(0,0,0,0.36) 44%, transparent 72%)",
              }}
            />
            <div
              className="absolute -bottom-1/3 -right-1/4 w-[74vw] h-[74vw] max-w-[1040px] max-h-[1040px] rounded-full animate-dynamic-aurora-b"
              style={{
                background:
                  "conic-gradient(from 190deg, rgba(56,189,248,0.28), rgba(167,139,250,0.3), rgba(244,114,182,0.24), rgba(52,211,153,0.22), rgba(56,189,248,0.28))",
                maskImage:
                  "radial-gradient(circle, rgba(0,0,0,0.8) 0%, rgba(0,0,0,0.32) 42%, transparent 70%)",
                WebkitMaskImage:
                  "radial-gradient(circle, rgba(0,0,0,0.8) 0%, rgba(0,0,0,0.32) 42%, transparent 70%)",
              }}
            />
            {AMBIENT_MOTES.map((mote, idx) => (
              <span
                key={idx}
                className="absolute rounded-full animate-dynamic-mote"
                style={{
                  left: mote.left,
                  top: mote.top,
                  width: `${mote.size}px`,
                  height: `${mote.size}px`,
                  backgroundColor: mote.color,
                  boxShadow: `0 0 ${mote.size * 2.5}px ${mote.color}`,
                  animationDuration: mote.duration,
                  animationDelay: mote.delay,
                }}
              />
            ))}
          </div>
        )}

        {/* Dark Legibility Gradient Scrim */}
        <div
          className="pointer-events-none absolute inset-0"
          style={{ background: scrimBackground }}
          aria-hidden="true"
        />

        {/* Foreground Content with subtle OLED pixel-protection drift */}
        <div
          className="relative z-10 h-full w-full flex flex-col justify-between px-8 sm:px-12 lg:px-16 py-10 sm:py-12 transition-transform duration-[2400ms] ease-out will-change-transform"
          style={{
            transform: `translate3d(${drift.x}px, ${drift.y}px, 0)`,
          }}
        >
          {/* STYLE 1: AERIAL */}
          {resolvedStyle === "aerial" && (
            <>
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                <div>
                  {resolvedShowClock && (
                    <>
                      <p className="text-xs sm:text-sm font-medium uppercase tracking-[0.28em] text-white/75 drop-shadow-[0_2px_10px_rgba(0,0,0,0.65)] mb-2">
                        {formattedDate}
                      </p>
                      <time
                        aria-label="Orologio Salvaschermo"
                        className="depth-clock-digits block text-[clamp(4.2rem,9.5vw,8.6rem)] font-semibold tracking-[-0.045em] leading-[0.9] tabular-nums"
                      >
                        {formattedTime}
                      </time>
                    </>
                  )}
                </div>

                <div className="self-start">{statusPill}</div>
              </div>

              <div className="flex flex-col gap-4">
                {(resolvedShowInsights || resolvedShowServices) && (
                  <div
                    className={`grid gap-4 lg:gap-5 ${
                      resolvedShowInsights && resolvedShowServices
                        ? "grid-cols-1 lg:grid-cols-12"
                        : "grid-cols-1"
                    }`}
                  >
                    {resolvedShowInsights && insightsCard}
                    {resolvedShowServices && servicesCard}
                  </div>
                )}

                <div className="flex items-center justify-between text-[11px] text-white/45 px-1">
                  <span>
                    {activePreset.name} · Premi un tasto o muovi il puntatore
                    per tornare a HomeTV
                  </span>
                  <span>HomeTV Aerial</span>
                </div>
              </div>
            </>
          )}

          {/* STYLE 4: DYNAMIC (Animated Aurora Live + Rotating Aerials + Floating Telemetry Dock) */}
          {resolvedStyle === "dynamic" && (
            <>
              {/* Top Bar: Scene badge + Live Host/CasaOS pill */}
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="liquid-glass-pill inline-flex items-center gap-2.5 px-4 py-2 rounded-full text-xs text-white/90">
                  <span className="w-2 h-2 rounded-full bg-sky-300 shadow-[0_0_10px_rgba(125,211,252,0.95)]" />
                  <span className="font-display font-semibold tracking-wide text-white">
                    {isCustom ? "Sfondo Personalizzato" : displayedPreset.name}
                  </span>
                  <span className="text-white/40">·</span>
                  <span className="text-white/65">
                    {isCustom ? "Dinamico" : displayedPreset.subtitle}
                  </span>
                </div>

                <div className="flex items-center gap-2.5 flex-wrap">
                  {typeof insights?.cpu_temp_c === "number" && (
                    <span className="liquid-glass-pill px-3.5 py-2 rounded-full text-xs font-mono text-amber-200">
                      {insights.cpu_temp_c.toFixed(1)} °C
                    </span>
                  )}
                  {statusPill}
                </div>
              </div>

              {/* Centerpiece: Kinetic Sculptural Clock + Iridescent Shimmer Ribbon */}
              <div className="my-auto flex flex-col items-start max-w-2xl py-4">
                {resolvedShowClock && (
                  <>
                    <p className="text-xs sm:text-sm font-medium uppercase tracking-[0.3em] text-white/80 drop-shadow-[0_2px_12px_rgba(0,0,0,0.65)] mb-2">
                      {formattedDate}
                    </p>
                    <time
                      aria-label="Orologio Salvaschermo"
                      className="depth-clock-digits inline-flex items-baseline text-[clamp(4.8rem,11.5vw,10rem)] font-semibold tracking-[-0.045em] leading-[0.9] tabular-nums"
                    >
                      <span>{clockParts.hours}</span>
                      <span
                        className={`mx-1 ${
                          dynamicMotionActive ? "animate-dynamic-colon" : ""
                        }`}
                      >
                        :
                      </span>
                      <span>{clockParts.minutes}</span>
                      {clockParts.period && (
                        <span className="ml-3 text-[0.26em] font-medium tracking-[0.14em] uppercase text-white/75">
                          {clockParts.period}
                        </span>
                      )}
                    </time>
                    {/* Animated Gemini/Liquid iridescent accent bar */}
                    <div className="mt-5 w-48 h-[3px] rounded-full bg-white/15 overflow-hidden">
                      <div
                        className={`h-full w-3/4 rounded-full ${
                          dynamicMotionActive ? "animate-dynamic-ribbon" : ""
                        }`}
                        style={{
                          background:
                            "linear-gradient(90deg, #4285F4 0%, #24C1E0 35%, #9B72CB 70%, #D96570 100%)",
                        }}
                      />
                    </div>
                  </>
                )}
              </div>

              {/* Bottom Floating Dynamic Telemetry & Services Dock */}
              <div className="flex flex-col gap-3">
                {(resolvedShowInsights || resolvedShowServices) && (
                  <div className="liquid-glass-modal rounded-[26px] p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    {resolvedShowInsights && (
                      <div className="flex flex-wrap items-center gap-4 sm:gap-6">
                        {/* CPU pill meter */}
                        <div className="min-w-[125px]">
                          <div className="flex items-baseline justify-between gap-2 text-xs">
                            <span className="uppercase tracking-[0.16em] text-white/55 text-[10px]">
                              CPU
                            </span>
                            <span className="font-display text-lg font-semibold tabular-nums text-white">
                              {insights ? `${cpuPercent.toFixed(1)}%` : "—"}
                            </span>
                          </div>
                          <div className="mt-1.5 h-1.5 rounded-full bg-white/12 overflow-hidden">
                            <div
                              className="h-full w-full rounded-full bg-gradient-to-r from-sky-400 via-cyan-300 to-indigo-300 origin-left transition-transform duration-500 will-change-transform"
                              style={{
                                transform: `scaleX(${Math.max(0.03, cpuPercent / 100)})`,
                              }}
                            />
                          </div>
                        </div>

                        {/* RAM pill meter */}
                        <div className="min-w-[140px]">
                          <div className="flex items-baseline justify-between gap-2 text-xs">
                            <span className="uppercase tracking-[0.16em] text-white/55 text-[10px]">
                              RAM
                            </span>
                            <span className="font-display text-lg font-semibold tabular-nums text-white">
                              {insights ? `${ramPercent.toFixed(0)}%` : "—"}
                            </span>
                          </div>
                          <div className="mt-1.5 h-1.5 rounded-full bg-white/12 overflow-hidden">
                            <div
                              className="h-full w-full rounded-full bg-gradient-to-r from-violet-400 via-fuchsia-400 to-sky-400 origin-left transition-transform duration-500 will-change-transform"
                              style={{
                                transform: `scaleX(${Math.max(0.03, ramPercent / 100)})`,
                              }}
                            />
                          </div>
                        </div>

                        {/* Live RX/TX badge */}
                        <div className="flex items-center gap-3 px-3.5 py-2 rounded-2xl bg-white/[0.06] border border-white/10 text-xs font-mono tabular-nums">
                          <span className="text-emerald-200">
                            ↓{" "}
                            {insights
                              ? formatBytesPerSec(insights.net_rx_bytes_per_sec)
                              : "—"}
                          </span>
                          <span className="w-px h-3 bg-white/15" aria-hidden="true" />
                          <span className="text-sky-200">
                            ↑{" "}
                            {insights
                              ? formatBytesPerSec(insights.net_tx_bytes_per_sec)
                              : "—"}
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Floating CasaOS service pills */}
                    {resolvedShowServices && (
                      <div className="flex items-center gap-2 flex-wrap lg:justify-end">
                        {services.length === 0 ? (
                          <span className="text-xs text-white/55">
                            CasaOS :{effectiveSettings.casaos_port} · in attesa servizi
                          </span>
                        ) : (
                          services.slice(0, 6).map((svc) => {
                            const badge = serviceBadge(svc.status);
                            return (
                              <span
                                key={svc.id}
                                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/[0.07] border border-white/12 text-xs text-white/90"
                              >
                                <span
                                  className={`w-2 h-2 rounded-full shrink-0 ${badge.dot}`}
                                />
                                <span className="font-medium truncate max-w-[120px]">
                                  {svc.name}
                                </span>
                                {svc.port && (
                                  <span className="font-mono text-[10px] text-white/55">
                                    :{svc.port}
                                  </span>
                                )}
                              </span>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Bottom subtle hints + wallpaper slide indicator */}
                <div className="flex items-center justify-between text-[11px] text-white/45 px-1">
                  <span>
                    Modalità Dinamica · Premi un tasto o muovi il puntatore per
                    tornare a HomeTV
                  </span>
                  {!isCustom && !wallpaperUrl ? (
                    <div
                      className="flex items-center gap-1.5"
                      aria-label="Sfondo in riproduzione"
                    >
                      {WALLPAPER_PRESETS.map((preset, idx) => {
                        const active =
                          idx === dynamicSlideIndex % WALLPAPER_PRESETS.length;
                        return (
                          <span
                            key={preset.id}
                            className={`h-1.5 rounded-full transition-opacity duration-300 ${
                              active
                                ? "w-5 bg-white opacity-95"
                                : "w-1.5 bg-white/45 opacity-55"
                            }`}
                          />
                        );
                      })}
                    </div>
                  ) : (
                    <span>HomeTV Dynamic</span>
                  )}
                </div>
              </div>
            </>
          )}

          {/* STYLE 2: MINIMAL (OLED-conscious tranquil lower-third / centered) */}
          {resolvedStyle === "minimal" && (
            <>
              <div className="flex items-center justify-between gap-4">
                <div className="inline-flex items-center gap-2.5 px-3 py-1 rounded-full bg-black/30 border border-white/10 text-[11px] text-white/75">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      networkOnline ? "bg-emerald-400" : "bg-rose-400"
                    }`}
                  />
                  <span>{insights?.hostname || "HomeTV"}</span>
                  <span className="text-white/35">·</span>
                  <span className={casaosOnline ? "text-sky-200" : "text-white/55"}>
                    {casaosOnline ? "CasaOS attivo" : "CasaOS offline"}
                  </span>
                </div>

                {(resolvedShowInsights || resolvedShowServices) && insights && (
                  <div className="inline-flex items-center gap-3 px-3.5 py-1 rounded-full bg-black/30 border border-white/10 text-[11px] font-mono text-white/75">
                    {resolvedShowInsights && (
                      <>
                        <span>CPU {cpuPercent.toFixed(0)}%</span>
                        <span>RAM {ramPercent.toFixed(0)}%</span>
                        {typeof insights.cpu_temp_c === "number" && (
                          <span className="text-amber-200">
                            {insights.cpu_temp_c.toFixed(0)}°C
                          </span>
                        )}
                      </>
                    )}
                    {resolvedShowServices && (
                      <span>{services.length} servizi</span>
                    )}
                  </div>
                )}
              </div>

              <div className="my-auto flex flex-col items-center text-center">
                {resolvedShowClock && (
                  <>
                    <time
                      aria-label="Orologio Salvaschermo"
                      className="depth-clock-digits block text-[clamp(5rem,12vw,10.5rem)] font-semibold tracking-[-0.045em] leading-[0.9] tabular-nums"
                    >
                      {formattedTime}
                    </time>
                    <p className="mt-4 text-sm sm:text-base font-medium uppercase tracking-[0.28em] text-white/70">
                      {formattedDate}
                    </p>
                  </>
                )}
              </div>

              <div className="flex items-center justify-between text-[11px] text-white/40 px-1">
                <span>Modalità Minimale · Premi un tasto per tornare</span>
                <span>HomeTV</span>
              </div>
            </>
          )}

          {/* STYLE 3: DASHBOARD (Living-room Server HUD) */}
          {resolvedStyle === "dashboard" && (
            <>
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-white/12">
                <div className="flex items-baseline gap-5 flex-wrap">
                  {resolvedShowClock ? (
                    <>
                      <time
                        aria-label="Orologio Salvaschermo"
                        className="depth-clock-digits text-[clamp(3.2rem,6vw,5.2rem)] font-semibold tracking-[-0.04em] leading-none tabular-nums"
                      >
                        {formattedTime}
                      </time>
                      <div>
                        <p className="text-xs sm:text-sm font-medium uppercase tracking-[0.22em] text-white/80">
                          {formattedDate}
                        </p>
                        <p className="text-xs font-mono text-white/55 mt-1">
                          {insights?.hostname || "HomeTV"} ·{" "}
                          {insights?.os || "linux"} · Uptime{" "}
                          {insights ? formatUptime(insights.uptime_secs) : "—"}
                        </p>
                      </div>
                    </>
                  ) : (
                    <div>
                      <p className="font-display text-2xl font-semibold text-white">
                        {insights?.hostname || "HomeTV Server HUD"}
                      </p>
                      <p className="text-xs font-mono text-white/60 mt-0.5">
                        Uptime{" "}
                        {insights ? formatUptime(insights.uptime_secs) : "—"}
                      </p>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2.5 flex-wrap self-start md:self-center">
                  {typeof insights?.cpu_temp_c === "number" && (
                    <span className="liquid-glass-pill px-3.5 py-2 rounded-full text-xs font-mono text-amber-200">
                      Temp {insights.cpu_temp_c.toFixed(1)} °C
                    </span>
                  )}
                  {statusPill}
                </div>
              </div>

              <div className="flex-1 flex flex-col justify-center py-4">
                {resolvedShowInsights || resolvedShowServices ? (
                  <div
                    className={`grid gap-5 ${
                      resolvedShowInsights && resolvedShowServices
                        ? "grid-cols-1 lg:grid-cols-12"
                        : "grid-cols-1"
                    }`}
                  >
                    {resolvedShowInsights && insightsCard}
                    {resolvedShowServices && servicesCard}
                  </div>
                ) : (
                  <div className="liquid-glass-modal rounded-3xl p-8 text-center max-w-lg mx-auto">
                    <p className="font-display text-lg font-medium text-white">
                      Server HUD attivo
                    </p>
                    <p className="mt-1 text-xs text-white/60">
                      Abilita i widget Risorse o Servizi dalle Impostazioni
                      Salvaschermo per visualizzare i pannelli in tempo reale.
                    </p>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between text-[11px] text-white/45 px-1">
                <span>
                  Dashboard Server · Premi un tasto o muovi il puntatore per
                  tornare a HomeTV
                </span>
                <span>HomeTV HUD</span>
              </div>
            </>
          )}
        </div>
      </div>
    );
  }
);

ScreenSaver.displayName = "ScreenSaver";
