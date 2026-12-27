import React, { useEffect, useMemo, useRef, useState } from "react";
import { useFocusTrap } from "../hooks/useFocusTrap";
import { getAppCatalog } from "../lib/tauri";
import {
  AppEntry,
  CasaServiceStatus,
  CatalogItem,
  RecentAppEntry,
  RunningAppEntry,
} from "../types";
import { AppIcon } from "./AppIcon";

export interface AppSwitcherProps {
  isOpen: boolean;
  apps: AppEntry[];
  recentApps: RecentAppEntry[];
  runningApps?: RunningAppEntry[];
  services: CasaServiceStatus[];
  onClose: () => void;
  onReturnHome?: () => void;
  onFocusRunningApp?: (entry: RunningAppEntry) => void;
  onCloseRunningApp?: (entry: RunningAppEntry) => void;
  onLaunchApp: (app: AppEntry) => void;
  onRemoveRecent: (appId: string) => void;
  onOpenStoreWithQuery: (query: string) => void;
}

function matchAppService(
  app: AppEntry,
  services: CasaServiceStatus[]
): CasaServiceStatus | null {
  const lowerId = app.id.toLowerCase();
  const lowerName = app.name.toLowerCase();

  let appPort: number | null = null;
  if (app.type === "kiosk_url") {
    try {
      const parsed = new URL(app.target);
      const isLocal =
        parsed.hostname === "localhost" ||
        parsed.hostname === "127.0.0.1" ||
        parsed.hostname === "::1";
      if (isLocal) {
        appPort = parsed.port
          ? Number(parsed.port)
          : parsed.protocol === "https:"
            ? 443
            : 80;
      }
    } catch {
      appPort = null;
    }
  }

  for (const svc of services) {
    if (svc.id.toLowerCase() === lowerId) return svc;
    if (appPort !== null && svc.port === appPort) return svc;
    const svcName = svc.name.toLowerCase();
    if (svcName === lowerName || svcName.includes(lowerName)) return svc;
  }

  return null;
}

function serviceBadgeLabel(status: CasaServiceStatus["status"]): {
  text: string;
  dot: string;
  pill: string;
} {
  if (status === "running") {
    return {
      text: "Attivo",
      dot: "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]",
      pill: "bg-emerald-500/15 border-emerald-400/35 text-emerald-100",
    };
  }
  if (status === "degraded") {
    return {
      text: "Locale",
      dot: "bg-amber-300",
      pill: "bg-amber-400/15 border-amber-300/35 text-amber-100",
    };
  }
  return {
    text: "Offline",
    dot: "bg-rose-400",
    pill: "bg-rose-500/15 border-rose-400/35 text-rose-100",
  };
}

export const AppSwitcher: React.FC<AppSwitcherProps> = React.memo(
  ({
    isOpen,
    apps,
    recentApps,
    runningApps = [],
    services,
    onClose,
    onReturnHome,
    onFocusRunningApp,
    onCloseRunningApp,
    onLaunchApp,
    onRemoveRecent,
    onOpenStoreWithQuery,
  }) => {
    const panelRef = useRef<HTMLDivElement>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);

    const [query, setQuery] = useState("");
    const [catalog, setCatalog] = useState<CatalogItem[]>([]);
    const [catalogLoading, setCatalogLoading] = useState(false);

    useFocusTrap(isOpen, panelRef, searchInputRef);

    useEffect(() => {
      if (!isOpen) return;
      setQuery("");
      let cancelled = false;
      setCatalogLoading(true);
      getAppCatalog()
        .then((items) => {
          if (!cancelled) {
            setCatalog(items);
          }
        })
        .catch(() => {
          if (!cancelled) setCatalog([]);
        })
        .finally(() => {
          if (!cancelled) setCatalogLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }, [isOpen]);

    const appById = useMemo(() => {
      const map = new Map<string, AppEntry>();
      for (const app of apps) {
        map.set(app.id, app);
      }
      return map;
    }, [apps]);

    const recentResolved = useMemo(() => {
      const items: { entry: RecentAppEntry; app: AppEntry }[] = [];
      for (const recent of recentApps) {
        const app = appById.get(recent.appId);
        if (app) {
          items.push({ entry: recent, app });
        }
      }
      return items;
    }, [recentApps, appById]);

    const normalizedQuery = query.trim().toLowerCase();

    const filteredInstalled = useMemo(() => {
      if (!normalizedQuery) return apps;
      return apps.filter((app) => {
        const haystack = [
          app.name,
          app.description ?? "",
          app.category ?? "",
          app.target,
        ]
          .join(" ")
          .toLowerCase();
        return haystack.includes(normalizedQuery);
      });
    }, [apps, normalizedQuery]);

    const filteredCatalog = useMemo(() => {
      const uninstalled = catalog.filter((item) => !item.already_in_launcher);
      if (!normalizedQuery) {
        return uninstalled.slice(0, 6);
      }
      return uninstalled
        .filter((item) => {
          const haystack = [
            item.name,
            item.description,
            item.category,
            item.target,
          ]
            .join(" ")
            .toLowerCase();
          return haystack.includes(normalizedQuery);
        })
        .slice(0, 8);
    }, [catalog, normalizedQuery]);

    if (!isOpen) return null;

    const handleLaunchAndClose = (app: AppEntry) => {
      onLaunchApp(app);
      onClose();
    };

    const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter" && normalizedQuery.length > 0) {
        e.preventDefault();
        if (filteredInstalled.length > 0) {
          handleLaunchAndClose(filteredInstalled[0]);
        } else {
          onClose();
          onOpenStoreWithQuery(query.trim());
        }
      }
    };

    return (
      <div
        className="fixed inset-0 z-43 flex items-start justify-center pt-10 sm:pt-14 px-4 sm:px-8 pb-8 bg-black/68 animate-modal-backdrop"
        onClick={onClose}
      >
        <div
          ref={panelRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label="App Switcher e Ricerca Rapida"
          onClick={(e) => e.stopPropagation()}
          className="liquid-glass-modal w-full max-w-4xl max-h-[84vh] rounded-[28px] p-5 sm:p-6 flex flex-col gap-5 overflow-hidden animate-modal-in outline-none"
        >
          {/* Search Input Header */}
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-3 shrink-0">
            <div className="relative flex-1 min-w-0 w-full">
              <svg
                viewBox="0 0 20 20"
                fill="none"
                className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 w-4.5 h-4.5 text-white/55"
                aria-hidden="true"
              >
                <circle
                  cx="8.8"
                  cy="8.8"
                  r="5.2"
                  stroke="currentColor"
                  strokeWidth="1.7"
                />
                <path
                  d="M12.7 12.7L16.8 16.8"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                />
              </svg>
              <input
                ref={searchInputRef}
                data-nav-item=""
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder="Cerca tra le app installate o scopri nuovi servizi dallo Store..."
                aria-label="Cerca app e servizi"
                className="w-full pl-11 pr-4 py-3 rounded-2xl bg-white/[0.08] border border-white/20 text-sm sm:text-base text-white placeholder:text-white/45 focus:outline-none focus:border-white/75"
              />
            </div>

            {onReturnHome && (
              <button
                type="button"
                data-nav-item=""
                aria-label="Torna alla Home"
                onClick={onReturnHome}
                className="tv-pill-btn liquid-glass-pill px-3.5 py-2.5 rounded-full text-xs font-semibold text-sky-200 border-sky-400/35 hover:text-white cursor-pointer shrink-0 whitespace-nowrap"
              >
                ⌂ Home
              </button>
            )}

            <button
              type="button"
              data-nav-item=""
              aria-label="Chiudi App Switcher"
              onClick={onClose}
              className="tv-pill-btn liquid-glass-pill px-3.5 py-2.5 rounded-full text-xs font-medium text-white/85 hover:text-white cursor-pointer shrink-0 whitespace-nowrap"
            >
              Esc / Chiudi
            </button>
          </div>

          {/* Scrollable Switcher & Results Body with .tv-scrollport-pad */}
          <div className="flex-1 overflow-y-auto overflow-x-hidden tv-scroll tv-scrollport-pad px-2.5 -mx-2.5 py-2 flex flex-col gap-6">
            {/* Live Running Apps Strip (Global Switcher) */}
            {runningApps.length > 0 && (
              <section aria-label="App in esecuzione">
                <div className="flex items-center justify-between mb-2.5">
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.95)]" />
                    <h2 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-emerald-200/90">
                      App in esecuzione ({runningApps.length})
                    </h2>
                  </div>
                  <span className="text-[11px] text-white/45">
                    Invio: Riprendi finestra · ×: Chiudi app
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                  {runningApps.map((running) => {
                    const accent = running.accent || "#38BDF8";
                    return (
                      <div
                        key={`running-${running.pid}`}
                        className="relative rounded-2xl border border-emerald-400/35 bg-emerald-500/[0.08] flex items-center justify-between gap-2 p-2.5"
                      >
                        <button
                          type="button"
                          data-nav-item=""
                          onClick={() => onFocusRunningApp?.(running)}
                          className="tv-pill-btn flex-1 min-w-0 flex items-center gap-3 text-left rounded-xl p-1.5 cursor-pointer"
                        >
                          <div
                            className="w-10 h-10 rounded-xl flex items-center justify-center border border-white/25 shrink-0"
                            style={{ backgroundColor: `${accent}36` }}
                          >
                            <AppIcon
                              icon={running.icon}
                              className="w-6 h-6 text-white"
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-semibold text-white truncate">
                              {running.name}
                            </div>
                            <div className="text-[11px] text-emerald-200/85 truncate">
                              Attiva · Riprendi
                            </div>
                          </div>
                        </button>
                        {onCloseRunningApp && (
                          <button
                            type="button"
                            data-nav-item=""
                            aria-label={`Chiudi ${running.name}`}
                            onClick={() => onCloseRunningApp(running)}
                            className="tv-pill-btn w-8 h-8 rounded-full bg-rose-500/20 hover:bg-rose-500/40 border border-rose-400/40 text-rose-100 text-xs font-bold flex items-center justify-center cursor-pointer shrink-0"
                            title="Chiudi processo"
                          >
                            ×
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Recenti & Attivi Strip */}
            {recentResolved.length > 0 && (
              <section aria-label="Recenti e Attivi">
                <div className="flex items-center justify-between mb-2.5">
                  <h2 className="text-[11px] font-medium uppercase tracking-[0.18em] text-white/55">
                    Recenti &amp; Attivi
                  </h2>
                  <span className="text-[11px] text-white/40">
                    Invio: Passa · Canc / ×: Rimuovi
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                  {recentResolved.map(({ app }) => {
                    const accent = app.accent || "#38BDF8";
                    const matchedService = matchAppService(app, services);
                    const badge = matchedService
                      ? serviceBadgeLabel(matchedService.status)
                      : null;

                    return (
                      <div
                        key={`recent-${app.id}`}
                        className="relative group rounded-2xl border border-white/15 bg-white/[0.06]"
                      >
                        <button
                          type="button"
                          data-nav-item=""
                          aria-label={`Passa a ${app.name}`}
                          onClick={() => handleLaunchAndClose(app)}
                          onKeyDown={(e) => {
                            if (e.key === "Delete") {
                              e.preventDefault();
                              onRemoveRecent(app.id);
                            }
                          }}
                          style={{
                            background: `linear-gradient(140deg, ${accent}2E 0%, rgba(16, 20, 34, 0.72) 100%)`,
                          }}
                          className="tv-pill-btn w-full p-3.5 pr-9 flex flex-col items-start gap-2.5 text-left cursor-pointer rounded-2xl"
                        >
                          <div className="flex items-center gap-2.5 w-full min-w-0">
                            <div
                              className="w-10 h-10 rounded-xl flex items-center justify-center border border-white/20 shrink-0"
                              style={{ backgroundColor: `${accent}30` }}
                            >
                              <AppIcon
                                icon={app.icon}
                                className="w-6 h-6 text-white"
                              />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="text-sm font-medium text-white truncate">
                                {app.name}
                              </div>
                              <div className="text-[11px] text-white/55 truncate">
                                {app.category ||
                                  (app.type === "kiosk_url"
                                    ? "Web App"
                                    : "Nativa")}
                              </div>
                            </div>
                          </div>

                          {badge && (
                            <span
                              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[10px] font-medium max-w-full truncate ${badge.pill}`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full shrink-0 ${badge.dot}`}
                              />
                              <span className="truncate">
                                {badge.text}
                                {matchedService?.port
                                  ? ` :${matchedService.port}`
                                  : ""}
                              </span>
                            </span>
                          )}
                        </button>

                        <button
                          type="button"
                          data-nav-item=""
                          aria-label={`Rimuovi ${app.name} dai recenti`}
                          title={`Rimuovi ${app.name} dai recenti`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onRemoveRecent(app.id);
                          }}
                          className="tv-pill-btn absolute top-2 right-2 w-6 h-6 rounded-full bg-black/55 border border-white/20 flex items-center justify-center text-white/75 hover:bg-rose-500/85 hover:text-white cursor-pointer"
                        >
                          <svg
                            viewBox="0 0 16 16"
                            fill="none"
                            className="w-3 h-3"
                          >
                            <path
                              d="M4.5 4.5L11.5 11.5M11.5 4.5L4.5 11.5"
                              stroke="currentColor"
                              strokeWidth="1.8"
                              strokeLinecap="round"
                            />
                          </svg>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Installed Apps Search Results */}
            <section aria-label="App nel launcher">
              <div className="flex items-center justify-between mb-2.5">
                <h2 className="text-[11px] font-medium uppercase tracking-[0.18em] text-white/55">
                  {normalizedQuery
                    ? `App installate (${filteredInstalled.length})`
                    : `Tutte le App (${filteredInstalled.length})`}
                </h2>
              </div>

              {filteredInstalled.length === 0 ? (
                <div className="rounded-2xl bg-white/[0.04] border border-white/10 px-4 py-5 text-sm text-white/60 flex items-center justify-between gap-3 flex-wrap">
                  <span>
                    Nessuna app installata corrisponde a &ldquo;{query.trim()}
                    &rdquo;.
                  </span>
                  {query.trim().length > 0 && (
                    <button
                      type="button"
                      data-nav-item=""
                      onClick={() => {
                        onClose();
                        onOpenStoreWithQuery(query.trim());
                      }}
                      className="tv-pill-btn tv-active-light px-4 py-1.5 rounded-full text-xs font-semibold cursor-pointer"
                    >
                      Cerca nello Store
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {filteredInstalled.map((app) => {
                    const accent = app.accent || "#38BDF8";
                    const matchedService = matchAppService(app, services);
                    const badge = matchedService
                      ? serviceBadgeLabel(matchedService.status)
                      : null;

                    return (
                      <button
                        key={app.id}
                        type="button"
                        data-nav-item=""
                        onClick={() => handleLaunchAndClose(app)}
                        className="tv-pill-btn flex items-center gap-3 p-3 rounded-2xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/12 text-left cursor-pointer"
                      >
                        <div
                          className="w-11 h-11 rounded-xl flex items-center justify-center border border-white/20 shrink-0"
                          style={{
                            background: `linear-gradient(135deg, ${accent}42, rgba(14,18,30,0.78))`,
                          }}
                        >
                          <AppIcon
                            icon={app.icon}
                            className="w-6 h-6 text-white"
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-medium text-white truncate">
                              {app.name}
                            </span>
                            {badge && (
                              <span
                                className={`w-2 h-2 rounded-full shrink-0 ${badge.dot}`}
                                title={`${badge.text}${
                                  matchedService?.port
                                    ? ` :${matchedService.port}`
                                    : ""
                                }`}
                              />
                            )}
                          </div>
                          <div className="text-[11px] text-white/55 truncate">
                            {app.description || app.target}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Uninstalled Store Catalog Suggestions */}
            {(catalogLoading || filteredCatalog.length > 0) && (
              <section aria-label="Suggerimenti dallo Store">
                <div className="flex items-center justify-between mb-2.5">
                  <h2 className="text-[11px] font-medium uppercase tracking-[0.18em] text-white/55">
                    Disponibili nello Store
                  </h2>
                  {catalogLoading && (
                    <span className="text-[11px] text-white/45">
                      Caricamento catalogo...
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {filteredCatalog.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 p-3 rounded-2xl bg-white/[0.04] border border-white/10"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div
                          className="w-10 h-10 rounded-xl flex items-center justify-center border border-white/15 shrink-0"
                          style={{ backgroundColor: `${item.accent}28` }}
                        >
                          <AppIcon
                            icon={item.icon}
                            className="w-5.5 h-5.5 text-white"
                          />
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-white truncate">
                            {item.name}
                          </div>
                          <div className="text-[11px] text-white/50 truncate">
                            {item.category} · {item.description}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        data-nav-item=""
                        onClick={() => {
                          onClose();
                          onOpenStoreWithQuery(
                            query.trim().length > 0 ? query.trim() : item.name
                          );
                        }}
                        className="tv-pill-btn liquid-glass-pill px-3 py-1.5 rounded-full text-xs font-medium text-white whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Aggiungi nello Store
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>
      </div>
    );
  }
);

AppSwitcher.displayName = "AppSwitcher";
