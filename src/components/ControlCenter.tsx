import React, { useEffect, useRef, useState } from "react";
import { useFocusTrap } from "../hooks/useFocusTrap";
import {
  AppSettings,
  CasaServiceStatus,
  GlassQuality,
  SystemInsights,
  SystemStatus,
} from "../types";

export interface ControlCenterProps {
  isOpen: boolean;
  settings: AppSettings;
  status: SystemStatus;
  insights: SystemInsights | null;
  insightsLoading: boolean;
  onClose: () => void;
  onRefreshInsights: () => void;
  onToggleFullscreen: () => void;
  onOpenScreenSaver: () => void;
  onOpenSwitcher: () => void;
  onOpenSettings: () => void;
  onOpenCasaos?: () => void;
  onChangeSettings: (next: AppSettings) => void;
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
    onClose,
    onRefreshInsights,
    onToggleFullscreen,
    onOpenScreenSaver,
    onOpenSwitcher,
    onOpenSettings,
    onOpenCasaos,
    onChangeSettings,
  }) => {
    const drawerRef = useRef<HTMLDivElement>(null);
    const [now, setNow] = useState<Date>(() => new Date());
    const [isFullscreen, setIsFullscreen] = useState<boolean>(() =>
      typeof document !== "undefined" ? Boolean(document.fullscreenElement) : false
    );

    useFocusTrap(isOpen, drawerRef);

    useEffect(() => {
      if (!isOpen) return;
      setNow(new Date());
      setIsFullscreen(Boolean(document.fullscreenElement));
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
          className="liquid-glass-modal w-[390px] sm:w-[430px] max-w-[92vw] h-full rounded-l-[28px] border-r-0 p-5 sm:p-6 flex flex-col overflow-hidden animate-drawer-in outline-none"
        >
          <div className="flex-1 overflow-y-auto tv-scroll tv-scrollport-pad px-2.5 -mx-2.5 py-1.5 flex flex-col gap-5">
            {/* Header: Clock, Hostname/OS Badge, Close */}
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <time className="font-display text-3xl font-semibold tabular-nums tracking-tight text-white">
                    {formatClock(now, settings.clock_24h)}
                  </time>
                  <span className="liquid-glass-pill px-2.5 py-0.5 rounded-full text-[11px] font-medium text-white/85">
                    {insights?.hostname || "HomeTV"} · {insights?.os || "linux"}
                  </span>
                </div>
                <p className="mt-1 text-xs text-white/55">
                  Centro di Controllo · Uptime{" "}
                  {insights ? formatUptime(insights.uptime_secs) : "—"}
                </p>
              </div>

              <button
                type="button"
                data-nav-item=""
                aria-label="Chiudi Centro di Controllo"
                onClick={onClose}
                className="tv-pill-btn liquid-glass-pill px-3 py-1.5 rounded-full text-xs font-medium text-white/85 hover:text-white cursor-pointer shrink-0"
              >
                Esc / Chiudi
              </button>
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
                  className="tv-pill-btn col-span-2 flex items-center justify-between gap-3 p-3.5 rounded-2xl bg-sky-500/12 hover:bg-sky-500/18 border border-sky-300/25 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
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
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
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
                  <span className="px-2.5 py-1 rounded-full bg-white/12 text-[11px] font-medium text-white shrink-0">
                    Gestisci →
                  </span>
                </button>

                {/* 1. Schermo intero */}
                <button
                  type="button"
                  data-nav-item=""
                  onClick={handleToggleFs}
                  className="tv-pill-btn flex flex-col items-start justify-between gap-2 p-3.5 rounded-2xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/15 text-left cursor-pointer"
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
                  <div>
                    <div className="text-sm font-medium text-white">
                      Schermo intero
                    </div>
                    <div className="text-[11px] text-white/55">
                      {isFullscreen ? "Attivo (F11)" : "Finestra"}
                    </div>
                  </div>
                </button>

                {/* 2. Salvaschermo */}
                <button
                  type="button"
                  data-nav-item=""
                  onClick={onOpenScreenSaver}
                  className="tv-pill-btn flex flex-col items-start justify-between gap-2 p-3.5 rounded-2xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/15 text-left cursor-pointer"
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
                  <div>
                    <div className="text-sm font-medium text-white">
                      Salvaschermo
                    </div>
                    <div className="text-[11px] text-white/55">
                      Aerial &amp; Live HUD
                    </div>
                  </div>
                </button>

                {/* 3. Cerca / Switcher */}
                <button
                  type="button"
                  data-nav-item=""
                  onClick={onOpenSwitcher}
                  className="tv-pill-btn flex flex-col items-start justify-between gap-2 p-3.5 rounded-2xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/15 text-left cursor-pointer"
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
                  <div>
                    <div className="text-sm font-medium text-white">
                      Cerca / Switcher
                    </div>
                    <div className="text-[11px] text-white/55">
                      Recenti &amp; Catalogo
                    </div>
                  </div>
                </button>

                {/* 4. Impostazioni */}
                <button
                  type="button"
                  data-nav-item=""
                  onClick={onOpenSettings}
                  className="tv-pill-btn flex flex-col items-start justify-between gap-2 p-3.5 rounded-2xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/15 text-left cursor-pointer"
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
                  <div>
                    <div className="text-sm font-medium text-white">
                      Impostazioni
                    </div>
                    <div className="text-[11px] text-white/55">
                      Sfondo, Glass &amp; TV
                    </div>
                  </div>
                </button>

                {/* 5. Qualità Glass */}
                <button
                  type="button"
                  data-nav-item=""
                  onClick={handleCycleGlass}
                  className="tv-pill-btn flex flex-col items-start justify-between gap-2 p-3.5 rounded-2xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/15 text-left cursor-pointer"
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
                  <div>
                    <div className="text-sm font-medium text-white">
                      Qualità Glass
                    </div>
                    <div className="text-[11px] text-sky-200 font-medium">
                      {glassLabel(settings.glass_quality)}
                    </div>
                  </div>
                </button>

                {/* 6. Aggiorna CasaOS */}
                <button
                  type="button"
                  data-nav-item=""
                  onClick={onRefreshInsights}
                  className="tv-pill-btn flex flex-col items-start justify-between gap-2 p-3.5 rounded-2xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/15 text-left cursor-pointer"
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
                  <div>
                    <div className="text-sm font-medium text-white">
                      Aggiorna CasaOS
                    </div>
                    <div className="text-[11px] text-white/55">
                      {insightsLoading ? "Aggiornamento..." : "Rileva servizi"}
                    </div>
                  </div>
                </button>
              </div>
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
                <div className="flex items-center justify-between text-xs mb-1.5 gap-2">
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
                    className="h-full w-full rounded-full bg-gradient-to-r from-sky-400 to-cyan-300 origin-left transition-transform duration-300 will-change-transform"
                    style={{
                      transform: `scaleX(${Math.max(0.02, cpuPercent / 100)})`,
                    }}
                  />
                </div>
              </div>

              {/* RAM Metric */}
              <div>
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className="text-white/75">Memoria RAM</span>
                  <span className="font-mono font-semibold tabular-nums text-white">
                    {insights
                      ? `${formatRamGb(insights.ram_used_mb)} / ${formatRamGb(insights.ram_total_mb)} (${ramPercent.toFixed(0)}%)`
                      : "—"}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full w-full rounded-full bg-gradient-to-r from-violet-400 to-sky-400 origin-left transition-transform duration-300 will-change-transform"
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
