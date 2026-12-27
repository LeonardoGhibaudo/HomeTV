import React, { useCallback, useMemo, useRef, useState } from "react";
import { useFocusTrap } from "../hooks/useFocusTrap";
import {
  AppSettings,
  CasaAppAction,
  CasaAppItem,
  CasaConnectionStatus,
  CasaDiskInfo,
  CasaNetInterface,
  CasaOverview,
  CasaPortInfo,
  CasaServiceStatus,
} from "../types";
import { AppIcon } from "./AppIcon";

export type CasaOSTab = "all" | "apps" | "services" | "storage" | "network";

export interface CasaOSScreenProps {
  isOpen: boolean;
  isTopSurface?: boolean;
  initialSortByRam?: boolean;
  panelRef?: React.RefObject<HTMLDivElement | null>;
  settings: AppSettings;
  overview: CasaOverview | null;
  loading: boolean;
  actionInFlight: Record<string, CasaAppAction | undefined>;
  onRefresh: () => void;
  onAction: (app: CasaAppItem, action: CasaAppAction) => Promise<void> | void;
  onLaunchWebUi: () => void;
  onOpenSettings: () => void;
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value >= 100 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

function formatBytesPerSec(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB/s";
  if (bytes < 1024) return `${Math.round(bytes)} B/s`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB/s`;
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB/s`;
}

function formatRamMb(mb: number): string {
  if (!Number.isFinite(mb) || mb <= 0) return "0 MB";
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  return `${Math.round(mb)} MB`;
}

function formatUptime(secs?: number): string {
  if (typeof secs !== "number" || !Number.isFinite(secs) || secs <= 0) {
    return "—";
  }
  const days = Math.floor(secs / 86400);
  const hours = Math.floor((secs % 86400) / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  if (days > 0) return `${days}g ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

function connectionMeta(status?: CasaConnectionStatus): {
  label: string;
  dot: string;
  pill: string;
} {
  switch (status) {
    case "online":
      return {
        label: "Online",
        dot: "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]",
        pill: "border-emerald-300/35 bg-emerald-400/15 text-emerald-100",
      };
    case "unauthenticated":
      return {
        label: "Non autenticato",
        dot: "bg-amber-300 shadow-[0_0_8px_rgba(252,211,77,0.85)]",
        pill: "border-amber-300/35 bg-amber-400/15 text-amber-100",
      };
    case "error":
      return {
        label: "Errore",
        dot: "bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.85)]",
        pill: "border-rose-300/35 bg-rose-400/15 text-rose-100",
      };
    default:
      return {
        label: "Offline",
        dot: "bg-rose-400",
        pill: "border-rose-300/30 bg-rose-400/12 text-rose-100",
      };
  }
}

function appStatusMeta(status: string): {
  label: string;
  dot: string;
  badge: string;
} {
  switch (status.toLowerCase()) {
    case "running":
      return {
        label: "In esecuzione",
        dot: "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]",
        badge: "bg-emerald-400/15 border-emerald-300/30 text-emerald-100",
      };
    case "restarting":
      return {
        label: "Riavvio",
        dot: "bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.85)]",
        badge: "bg-sky-400/15 border-sky-300/30 text-sky-100",
      };
    case "degraded":
      return {
        label: "Degradato",
        dot: "bg-amber-300 shadow-[0_0_8px_rgba(252,211,77,0.85)]",
        badge: "bg-amber-400/15 border-amber-300/30 text-amber-100",
      };
    case "stopped":
      return {
        label: "Fermato",
        dot: "bg-rose-400/85",
        badge: "bg-white/10 border-white/20 text-white/75",
      };
    default:
      return {
        label: status || "Sconosciuto",
        dot: "bg-white/45",
        badge: "bg-white/10 border-white/20 text-white/75",
      };
  }
}

function serviceStatusMeta(status: CasaServiceStatus["status"]): {
  label: string;
  dot: string;
  badge: string;
} {
  switch (status) {
    case "running":
      return {
        label: "Online",
        dot: "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]",
        badge: "bg-emerald-400/15 border-emerald-300/25 text-emerald-100",
      };
    case "degraded":
      return {
        label: "Locale",
        dot: "bg-amber-300 shadow-[0_0_8px_rgba(252,211,77,0.8)]",
        badge: "bg-amber-400/15 border-amber-300/25 text-amber-100",
      };
    default:
      return {
        label: "Offline",
        dot: "bg-rose-400",
        badge: "bg-rose-400/15 border-rose-300/25 text-rose-100",
      };
  }
}

function interfaceOnline(state: string): boolean {
  const s = state.toLowerCase();
  return s === "up" || s === "online" || s === "active";
}

function buildFallbackUrl(settings: AppSettings): string {
  const scheme = settings.casaos_use_https ? "https" : "http";
  const host = settings.casaos_host.trim() || "127.0.0.1";
  const formattedHost = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  const defaultPort = settings.casaos_use_https ? 443 : 80;
  return settings.casaos_port === defaultPort
    ? `${scheme}://${formattedHost}`
    : `${scheme}://${formattedHost}:${settings.casaos_port}`;
}

export const CasaOSScreen: React.FC<CasaOSScreenProps> = React.memo(
  ({
    isOpen,
    isTopSurface = true,
    initialSortByRam = false,
    panelRef,
    settings,
    overview,
    loading,
    actionInFlight,
    onRefresh,
    onAction,
    onLaunchWebUi,
    onOpenSettings,
    onClose,
  }) => {
    const localPanelRef = useRef<HTMLDivElement | null>(null);
    const [activeTab, setActiveTab] = useState<CasaOSTab>("all");
    const [sortByRam, setSortByRam] = useState<boolean>(initialSortByRam);

    React.useEffect(() => {
      if (isOpen) {
        setSortByRam(initialSortByRam);
      }
    }, [isOpen, initialSortByRam]);

    const setMergedRef = useCallback(
      (el: HTMLDivElement | null) => {
        localPanelRef.current = el;
        if (panelRef) {
          panelRef.current = el;
        }
      },
      [panelRef]
    );

    useFocusTrap(isOpen && isTopSurface, localPanelRef);

    const rawApps = overview?.apps ?? [];
    const apps = useMemo(() => {
      if (!sortByRam) return rawApps;
      return [...rawApps].sort(
        (a, b) => (b.memory_mb ?? -1) - (a.memory_mb ?? -1)
      );
    }, [rawApps, sortByRam]);
    const services = overview?.services ?? [];
    const disks = overview?.disks ?? [];
    const interfaces = overview?.network.interfaces ?? [];
    const ports = overview?.network.ports ?? [];

    const runningAppsCount = useMemo(
      () => apps.filter((a) => a.status.toLowerCase() === "running").length,
      [apps]
    );

    if (!isOpen) return null;

    const connStatus: CasaConnectionStatus =
      overview?.connection_status ?? (loading ? "online" : "offline");
    const connBadge = connectionMeta(
      overview ? overview.connection_status : undefined
    );
    const serverUrl = overview?.server_url || buildFallbackUrl(settings);

    const cpuPercent =
      typeof overview?.cpu_percent === "number"
        ? Math.min(100, Math.max(0, overview.cpu_percent))
        : null;
    const ramPercent =
      typeof overview?.ram_percent === "number"
        ? Math.min(100, Math.max(0, overview.ram_percent))
        : null;

    const showTelemetry =
      overview !== null &&
      (cpuPercent !== null ||
        ramPercent !== null ||
        overview.uptime_secs !== undefined ||
        overview.connection_status === "online");

    const showAppsSection = activeTab === "all" || activeTab === "apps";
    const showServicesSection = activeTab === "all" || activeTab === "services";
    const showStorageSection = activeTab === "all" || activeTab === "storage";
    const showNetworkSection = activeTab === "all" || activeTab === "network";

    const tabs: { id: CasaOSTab; label: string; count?: number }[] = [
      { id: "all", label: "Tutte" },
      { id: "apps", label: "App & Container", count: apps.length },
      { id: "services", label: "Servizi", count: services.length },
      { id: "storage", label: "Archiviazione", count: disks.length },
      {
        id: "network",
        label: "Rete & Porte",
        count: interfaces.length + ports.length,
      },
    ];

    const renderFallbackBanner = () => {
      if (!overview) return null;
      if (overview.connection_status === "online") return null;

      const isOffline = overview.connection_status === "offline";
      const isUnauth = overview.connection_status === "unauthenticated";

      return (
        <section
          aria-label="Stato connessione CasaOS"
          className="rounded-3xl border border-white/15 bg-white/[0.06] p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
        >
          <div className="flex items-start gap-4 min-w-0">
            <div
              className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 border ${
                isUnauth
                  ? "bg-amber-400/15 border-amber-300/35 text-amber-200"
                  : "bg-rose-400/15 border-rose-300/35 text-rose-200"
              }`}
            >
              {isUnauth ? (
                <svg viewBox="0 0 24 24" fill="none" className="w-6 h-6">
                  <rect
                    x="4.5"
                    y="10.5"
                    width="15"
                    height="9.5"
                    rx="2.5"
                    stroke="currentColor"
                    strokeWidth="1.8"
                  />
                  <path
                    d="M8 10.5V7.8a4 4 0 1 1 8 0v2.7"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                  />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" fill="none" className="w-6 h-6">
                  <path
                    d="M4 9.5a12.2 12.2 0 0 1 16 0M7.5 13a7.4 7.4 0 0 1 9 0M12 17.5h.01"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                  />
                  <path
                    d="M4 4l16 16"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                  />
                </svg>
              )}
            </div>

            <div className="min-w-0">
              <h2 className="font-display text-lg font-semibold text-white">
                {isOffline
                  ? "Server CasaOS non raggiungibile"
                  : isUnauth
                    ? "Autenticazione CasaOS richiesta"
                    : "Errore comunicazione CasaOS"}
              </h2>
              <p className="mt-1 text-sm text-white/75 leading-relaxed">
                {isOffline ? (
                  <>
                    Impossibile contattare CasaOS all&apos;indirizzo{" "}
                    <span className="font-mono text-white/95">{serverUrl}</span>.
                    Verifica che il PC/server sia acceso, che il servizio CasaOS
                    sia avviato o che host e porta siano corretti.
                  </>
                ) : isUnauth ? (
                  <>
                    Il server CasaOS su{" "}
                    <span className="font-mono text-white/95">{serverUrl}</span>{" "}
                    richiede l&apos;accesso oppure il token/le credenziali salvate
                    sono scaduti.
                  </>
                ) : (
                  overview.error_message ||
                  `Risposta non valida dal server CasaOS (${serverUrl}).`
                )}
              </p>
              {overview.error_message && (isOffline || isUnauth) && (
                <p className="mt-1.5 text-xs font-mono text-white/55 truncate">
                  Dettaglio: {overview.error_message}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              data-nav-item=""
              aria-disabled={loading}
              aria-busy={loading}
              onClick={() => {
                if (loading) return;
                onRefresh();
              }}
              className={`tv-pill-btn liquid-glass-pill px-4 py-2 rounded-full text-xs font-semibold text-white cursor-pointer ${
                loading ? "opacity-65" : ""
              }`}
            >
              {loading ? "Verifica..." : "Riprova"}
            </button>
            <button
              type="button"
              data-nav-item=""
              onClick={onOpenSettings}
              className="tv-pill-btn tv-active-light px-4 py-2 rounded-full text-xs font-semibold cursor-pointer"
            >
              {isUnauth ? "Apri Impostazioni CasaOS" : "Configura connessione"}
            </button>
          </div>
        </section>
      );
    };

    const renderAppsSection = () => (
      <section aria-label="App e Container CasaOS" className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h3 className="text-xs font-medium uppercase tracking-[0.18em] text-white/60">
            App &amp; Container Docker
          </h3>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              data-nav-item=""
              onClick={() => setSortByRam((prev) => !prev)}
              className={`tv-pill-btn px-3 py-1 rounded-full text-[11px] font-semibold border cursor-pointer ${
                sortByRam
                  ? "tv-active-light border-white"
                  : "bg-white/8 border-white/15 text-white/80 hover:text-white"
              }`}
            >
              {sortByRam ? "Ordinati per RAM ↓" : "Ordina per RAM"}
            </button>
            <span className="text-xs text-white/55">
              {runningAppsCount}/{apps.length} in esecuzione
            </span>
          </div>
        </div>

        {apps.length === 0 ? (
          <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-6 text-center text-sm text-white/60">
            {connStatus === "online"
              ? "Nessuna app o container Docker rilevato su questo server CasaOS."
              : "Elenco app non disponibile finché il server CasaOS non è raggiungibile e autenticato."}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {apps.map((app) => {
              const meta = appStatusMeta(app.status);
              const inFlight = actionInFlight[app.id];
              const isBusy = Boolean(inFlight);
              const isRunning = app.status.toLowerCase() === "running";

              return (
                <article
                  key={app.id}
                  className="rounded-[22px] bg-white/[0.06] border border-white/14 p-4 flex flex-col justify-between gap-3.5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-11 h-11 rounded-2xl bg-white/10 border border-white/15 flex items-center justify-center text-white shrink-0 overflow-hidden p-1.5">
                        <AppIcon
                          icon={app.icon || (app.is_compose ? "casaos" : "server")}
                          className="w-8 h-8"
                        />
                      </div>
                      <div className="min-w-0">
                        <h4 className="font-display text-base font-semibold text-white truncate">
                          {app.title || app.name}
                        </h4>
                        <p className="text-xs font-mono text-white/50 truncate">
                          {app.image || app.name}
                        </p>
                      </div>
                    </div>

                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border shrink-0 ${meta.badge}`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${meta.dot}`} />
                      {meta.label}
                    </span>
                  </div>

                  {/* Metadata: Ports, Web URL, CPU/RAM */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="px-2 py-0.5 rounded-md bg-white/8 border border-white/10 text-white/70">
                      {app.is_compose ? "Compose" : "Container"}
                    </span>
                    {app.port && (
                      <span className="px-2 py-0.5 rounded-md bg-sky-400/12 border border-sky-300/25 font-mono text-sky-100">
                        :{app.port}
                      </span>
                    )}
                    {app.ports
                      .filter(
                        (p) =>
                          p.host_port !== undefined && p.host_port !== app.port
                      )
                      .slice(0, 3)
                      .map((p, idx) => (
                        <span
                          key={`${app.id}-p-${idx}`}
                          className="px-2 py-0.5 rounded-md bg-white/8 border border-white/10 font-mono text-white/70"
                        >
                          :{p.host_port}/{p.protocol}
                        </span>
                      ))}
                    {typeof app.cpu_percent === "number" && (
                      <span className="px-2 py-0.5 rounded-md bg-white/8 border border-white/10 font-mono text-white/75">
                        CPU {app.cpu_percent.toFixed(1)}%
                      </span>
                    )}
                    {typeof app.memory_mb === "number" && (
                      <span className="px-2 py-0.5 rounded-md bg-white/8 border border-white/10 font-mono text-white/75">
                        {formatRamMb(app.memory_mb)}
                      </span>
                    )}
                    {app.web_url && (
                      <span
                        className="px-2 py-0.5 rounded-md bg-emerald-400/10 border border-emerald-300/20 text-emerald-100 truncate max-w-[11rem]"
                        title={app.web_url}
                      >
                        Web UI
                      </span>
                    )}
                  </div>

                  {/* Start / Stop / Restart controls — NEVER use HTML disabled while busy */}
                  <div className="flex items-center gap-2 pt-1 border-t border-white/10">
                    <button
                      type="button"
                      data-nav-item=""
                      aria-label={`${isRunning ? "Ferma" : "Avvia"} ${app.title || app.name}`}
                      aria-disabled={isBusy}
                      aria-busy={isBusy}
                      onClick={() => {
                        if (isBusy) return;
                        void onAction(app, isRunning ? "stop" : "start");
                      }}
                      className={`tv-pill-btn flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${
                        isRunning
                          ? "border-rose-300/35 bg-rose-400/15 hover:bg-rose-400/25 text-rose-100"
                          : "border-emerald-300/35 bg-emerald-400/15 hover:bg-emerald-400/25 text-emerald-100"
                      } ${isBusy ? "opacity-60" : ""}`}
                    >
                      {inFlight === "start" || inFlight === "stop" ? (
                        <span
                          aria-hidden="true"
                          className={`w-3 h-3 rounded-full border-2 border-t-transparent animate-spin ${
                            inFlight === "stop"
                              ? "border-rose-200"
                              : "border-emerald-200"
                          }`}
                        />
                      ) : null}
                      <span>
                        {inFlight === "start"
                          ? "Avvio..."
                          : inFlight === "stop"
                            ? "Arresto..."
                            : isRunning
                              ? "Ferma"
                              : "Avvia"}
                      </span>
                    </button>

                    <button
                      type="button"
                      data-nav-item=""
                      aria-disabled={isBusy}
                      aria-busy={inFlight === "restart"}
                      onClick={() => {
                        if (isBusy) return;
                        void onAction(app, "restart");
                      }}
                      className={`tv-pill-btn flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border border-white/20 bg-white/[0.08] hover:bg-white/[0.15] text-white cursor-pointer ${
                        isBusy ? "opacity-60" : ""
                      }`}
                    >
                      {inFlight === "restart" ? (
                        <span className="w-3 h-3 rounded-full border-2 border-white border-t-transparent animate-spin" />
                      ) : null}
                      <span>
                        {inFlight === "restart" ? "Riavvio..." : "Riavvia"}
                      </span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    );

    const renderServicesSection = () => (
      <section aria-label="Servizi CasaOS" className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-medium uppercase tracking-[0.18em] text-white/60">
            Servizi di Sistema &amp; Gateway
          </h3>
          <span className="text-xs text-white/55">{services.length} rilevati</span>
        </div>

        {services.length === 0 ? (
          <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-5 text-sm text-white/55">
            Nessun servizio rilevato.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {services.map((svc) => {
              const badge = serviceStatusMeta(svc.status);
              return (
                <div
                  key={svc.id}
                  className="rounded-2xl bg-white/[0.05] border border-white/12 px-4 py-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${badge.dot}`} />
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-white truncate">
                        {svc.name}
                      </div>
                      <div className="text-xs text-white/55 truncate">
                        {svc.details || svc.source}
                        {svc.port ? ` · :${svc.port}` : ""}
                      </div>
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-medium border shrink-0 ${badge.badge}`}
                  >
                    {badge.label}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>
    );

    const renderStorageSection = () => (
      <section aria-label="Archiviazione e Dischi" className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-medium uppercase tracking-[0.18em] text-white/60">
            Archiviazione &amp; Dischi
          </h3>
          <span className="text-xs text-white/55">{disks.length} volumi</span>
        </div>

        {disks.length === 0 ? (
          <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-5 text-sm text-white/55">
            Nessun disco o volume segnalato da CasaOS.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {disks.map((disk: CasaDiskInfo) => {
              const pct = Math.min(100, Math.max(0, disk.used_percent));
              const isHigh = pct >= 88;
              return (
                <div
                  key={disk.id}
                  className="rounded-2xl bg-white/[0.05] border border-white/12 p-4 flex flex-col gap-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-white truncate">
                        {disk.name || disk.mount_point}
                      </div>
                      <div className="text-xs font-mono text-white/55 truncate">
                        {disk.mount_point}
                        {disk.filesystem ? ` · ${disk.filesystem}` : ""}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {disk.model && (
                        <span className="px-2 py-0.5 rounded-md bg-white/8 border border-white/10 text-[10px] text-white/70 max-w-[140px] truncate">
                          {disk.model}
                        </span>
                      )}
                      {disk.health && (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                            disk.health.toLowerCase().includes("ok") ||
                            disk.health.toLowerCase().includes("healthy") ||
                            disk.health.toLowerCase().includes("good")
                              ? "bg-emerald-400/15 border-emerald-300/25 text-emerald-100"
                              : "bg-amber-400/15 border-amber-300/25 text-amber-100"
                          }`}
                        >
                          {disk.health}
                        </span>
                      )}
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <span className="text-white/70 font-mono">
                        Usati {formatBytes(disk.used_bytes)} /{" "}
                        {formatBytes(disk.total_bytes)}
                      </span>
                      <span className="font-mono font-semibold tabular-nums text-white">
                        {pct.toFixed(0)}% · Liberi{" "}
                        {formatBytes(disk.available_bytes)}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className={`h-full w-full rounded-full origin-left transition-transform duration-300 ${
                          isHigh
                            ? "bg-gradient-to-r from-amber-400 to-rose-400"
                            : "bg-gradient-to-r from-sky-400 to-emerald-300"
                        }`}
                        style={{
                          transform: `scaleX(${Math.max(0.02, pct / 100)})`,
                        }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    );

    const renderNetworkSection = () => (
      <section aria-label="Rete e Porte Attive" className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-medium uppercase tracking-[0.18em] text-white/60">
            Rete &amp; Porte Mappate
          </h3>
          <span className="text-xs text-white/55">
            {interfaces.length} interfacce · {ports.length} porte
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
          {/* Interfaces */}
          <div className="lg:col-span-5 rounded-2xl bg-white/[0.05] border border-white/12 p-4 flex flex-col gap-2.5">
            <div className="text-[11px] uppercase tracking-[0.14em] text-white/50">
              Interfacce di Rete
            </div>
            {interfaces.length === 0 ? (
              <p className="text-xs text-white/55 py-2">
                Nessuna interfaccia segnalata.
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {interfaces.map((iface: CasaNetInterface) => {
                  const isUp = interfaceOnline(iface.state);
                  return (
                    <div
                      key={iface.name}
                      className="rounded-xl bg-white/[0.04] border border-white/10 px-3 py-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className={`w-2 h-2 rounded-full ${
                              isUp ? "bg-emerald-400" : "bg-rose-400"
                            }`}
                          />
                          <span className="text-xs font-semibold font-mono text-white truncate">
                            {iface.name}
                          </span>
                          <span className="text-[10px] uppercase text-white/55">
                            {isUp ? "Attiva" : iface.state}
                          </span>
                        </div>
                        {iface.ipv4 && (
                          <div className="mt-0.5 text-[11px] font-mono text-sky-200/90">
                            {iface.ipv4}
                          </div>
                        )}
                      </div>

                      <div className="text-right text-[11px] font-mono tabular-nums shrink-0">
                        <div className="text-emerald-200">
                          RX {formatBytesPerSec(iface.rx_bytes_per_sec)}
                        </div>
                        <div className="text-sky-200">
                          TX {formatBytesPerSec(iface.tx_bytes_per_sec)}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Ports Table */}
          <div className="lg:col-span-7 rounded-2xl bg-white/[0.05] border border-white/12 p-4 flex flex-col gap-2.5">
            <div className="text-[11px] uppercase tracking-[0.14em] text-white/50">
              Porte Attive &amp; Container
            </div>
            {ports.length === 0 ? (
              <p className="text-xs text-white/55 py-2">
                Nessuna porta mappata rilevata.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="text-[10px] uppercase tracking-wider text-white/45 border-b border-white/10">
                      <th className="pb-2 pr-3 font-medium">Porta</th>
                      <th className="pb-2 pr-3 font-medium">Protocollo</th>
                      <th className="pb-2 pr-3 font-medium">Applicazione</th>
                      <th className="pb-2 font-medium text-right">Stato</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/8">
                    {ports.slice(0, 24).map((p: CasaPortInfo, idx) => (
                      <tr key={`${p.port}-${p.protocol}-${idx}`}>
                        <td className="py-2 pr-3 font-mono font-semibold text-sky-200">
                          :{p.port}
                        </td>
                        <td className="py-2 pr-3 font-mono uppercase text-white/70">
                          {p.protocol}
                        </td>
                        <td className="py-2 pr-3 text-white/90 truncate max-w-[12.5rem]">
                          {p.app_name}
                        </td>
                        <td className="py-2 text-right">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium border ${
                              p.state.toLowerCase() === "open"
                                ? "bg-emerald-400/15 border-emerald-300/25 text-emerald-100"
                                : "bg-white/10 border-white/15 text-white/65"
                            }`}
                          >
                            {p.state.toLowerCase() === "open"
                              ? "Aperta"
                              : "Chiusa"}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </section>
    );

    return (
      <div
        className="fixed inset-0 z-40 flex items-center justify-center p-3 sm:p-6 lg:p-8 bg-[#04060d]/82 animate-modal-backdrop"
        onClick={onClose}
      >
        <section
          ref={setMergedRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label="Gestione Server CasaOS"
          onClick={(e) => e.stopPropagation()}
          className="liquid-glass-modal w-full max-w-[min(78rem,94vw)] h-full max-h-[90vh] rounded-[28px] p-5 sm:p-7 flex flex-col gap-4 overflow-hidden outline-none animate-modal-panel"
        >
          {/* Header */}
          <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 pb-3 border-b border-white/10 shrink-0">
            <div className="flex items-center gap-3.5 min-w-0 flex-1">
              <div className="w-11 h-11 rounded-2xl bg-sky-500/20 border border-sky-300/35 flex items-center justify-center shrink-0 p-1.5">
                <AppIcon icon="casaos" className="w-8 h-8" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="font-display text-xl sm:text-2xl font-semibold text-white tracking-tight">
                    Gestione CasaOS
                  </h1>
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border whitespace-nowrap ${connBadge.pill}`}
                  >
                    <span className={`w-2 h-2 rounded-full ${connBadge.dot}`} />
                    <span>{connBadge.label}</span>
                    {typeof overview?.latency_ms === "number" && (
                      <span className="font-mono text-[11px] opacity-85">
                        · {overview.latency_ms} ms
                      </span>
                    )}
                  </span>
                  {overview?.casaos_version && (
                    <span className="px-2 py-0.5 rounded-full bg-white/10 border border-white/15 text-[11px] font-mono text-white/80 whitespace-nowrap">
                      v{overview.casaos_version}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-white/60 truncate font-mono">
                  {overview?.hostname ? `${overview.hostname} · ` : ""}
                  {serverUrl}
                  {overview?.os ? ` · ${overview.os}` : ""}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 tv-scrollport-pad shrink-0">
              <button
                type="button"
                data-nav-item=""
                aria-disabled={loading}
                aria-busy={loading}
                onClick={() => {
                  if (loading) return;
                  onRefresh();
                }}
                className={`tv-pill-btn liquid-glass-pill inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-medium text-white cursor-pointer whitespace-nowrap shrink-0 ${
                  loading ? "opacity-70" : ""
                }`}
              >
                <svg
                  viewBox="0 0 20 20"
                  fill="none"
                  className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
                >
                  <path
                    d="M16 10a6 6 0 1 1-1.76-4.24M16 4.5v3.75h-3.75"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                <span>{loading ? "Aggiorno..." : "Aggiorna"}</span>
              </button>

              <button
                type="button"
                data-nav-item=""
                onClick={onLaunchWebUi}
                className="tv-pill-btn liquid-glass-pill inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-medium text-sky-100 cursor-pointer whitespace-nowrap shrink-0"
              >
                <svg viewBox="0 0 16 16" fill="none" className="w-3.5 h-3.5">
                  <path
                    d="M6.5 3.5H3.5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-3M9.5 2.5h4v4M13.5 2.5L7.5 8.5"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                <span>Apri Web UI CasaOS</span>
              </button>

              <button
                type="button"
                data-nav-item=""
                onClick={onOpenSettings}
                className="tv-pill-btn liquid-glass-pill inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-medium text-white/90 hover:text-white cursor-pointer whitespace-nowrap shrink-0"
              >
                <span>Impostazioni CasaOS</span>
              </button>

              <button
                type="button"
                data-nav-item=""
                aria-label="Chiudi schermo CasaOS"
                onClick={onClose}
                className="tv-pill-btn liquid-glass-pill px-3.5 py-2 rounded-full text-xs font-medium text-white/90 hover:text-white cursor-pointer whitespace-nowrap shrink-0"
              >
                Chiudi (Esc)
              </button>
            </div>
          </header>

          {/* Filter Tabs */}
          <nav
            aria-label="Sezioni CasaOS"
            className="flex items-center flex-wrap gap-2 tv-scrollport-pad shrink-0"
          >
            {tabs.map((tab) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-nav-item=""
                  aria-pressed={selected}
                  onClick={() => setActiveTab(tab.id)}
                  className={`tv-pill-btn px-3.5 py-1.5 rounded-full text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                    selected
                      ? "tv-active-light"
                      : "liquid-glass-pill text-white/85 hover:text-white"
                  }`}
                >
                  <span>{tab.label}</span>
                  {typeof tab.count === "number" && (
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
                        selected
                          ? "bg-black/15 text-black"
                          : "bg-white/15 text-white/85"
                      }`}
                    >
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Scrollable Content with px-3 -mx-3 py-2 so .tv-pill-btn focus glows never clip */}
          <div className="flex-1 overflow-y-auto overflow-x-hidden tv-scroll tv-scrollport-pad flex flex-col gap-5 px-3 -mx-3 py-2">
            {loading && !overview ? (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 py-2">
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <div
                    key={i}
                    className="h-36 rounded-3xl bg-white/[0.05] border border-white/10 p-4 flex flex-col justify-between animate-pulse"
                  >
                    <div className="h-4 w-1/2 rounded bg-white/10" />
                    <div className="h-3 w-3/4 rounded bg-white/10" />
                    <div className="h-7 w-full rounded-xl bg-white/10" />
                  </div>
                ))}
              </div>
            ) : (
              <>
                {renderFallbackBanner()}

                {/* System Telemetry Strip */}
                {showTelemetry && (
                  <section
                    aria-label="Telemetria server CasaOS"
                    className="grid grid-cols-2 sm:grid-cols-4 gap-3"
                  >
                    <div className="rounded-2xl bg-white/[0.05] border border-white/12 p-3.5">
                      <div className="text-[11px] uppercase tracking-wider text-white/55">
                        CPU
                      </div>
                      <div className="mt-1 flex items-baseline justify-between gap-2">
                        <span className="font-display text-xl font-semibold tabular-nums text-white">
                          {cpuPercent !== null ? `${cpuPercent.toFixed(1)}%` : "—"}
                        </span>
                        {typeof overview?.cpu_temp_c === "number" && (
                          <span className="text-xs font-mono text-amber-200">
                            {overview.cpu_temp_c.toFixed(1)} °C
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="rounded-2xl bg-white/[0.05] border border-white/12 p-3.5">
                      <div className="text-[11px] uppercase tracking-wider text-white/55">
                        RAM
                      </div>
                      <div className="mt-1 flex items-baseline justify-between gap-2">
                        <span className="font-display text-xl font-semibold tabular-nums text-white">
                          {ramPercent !== null ? `${ramPercent.toFixed(0)}%` : "—"}
                        </span>
                        {typeof overview?.ram_used_mb === "number" &&
                          typeof overview?.ram_total_mb === "number" && (
                            <span className="text-[11px] font-mono text-white/65 truncate">
                              {formatRamMb(overview.ram_used_mb)} /{" "}
                              {formatRamMb(overview.ram_total_mb)}
                            </span>
                          )}
                      </div>
                    </div>

                    <div className="rounded-2xl bg-white/[0.05] border border-white/12 p-3.5">
                      <div className="text-[11px] uppercase tracking-wider text-white/55">
                        Uptime
                      </div>
                      <div className="mt-1 font-display text-xl font-semibold tabular-nums text-white">
                        {formatUptime(overview?.uptime_secs)}
                      </div>
                    </div>

                    <div className="rounded-2xl bg-white/[0.05] border border-white/12 p-3.5">
                      <div className="text-[11px] uppercase tracking-wider text-white/55">
                        Endpoint
                      </div>
                      <div
                        className="mt-1 text-xs sm:text-sm font-mono text-sky-200 truncate"
                        title={serverUrl}
                      >
                        {serverUrl}
                      </div>
                    </div>
                  </section>
                )}

                {showAppsSection && renderAppsSection()}
                {showServicesSection && renderServicesSection()}
                {showStorageSection && renderStorageSection()}
                {showNetworkSection && renderNetworkSection()}
              </>
            )}
          </div>
        </section>
      </div>
    );
  }
);

CasaOSScreen.displayName = "CasaOSScreen";
