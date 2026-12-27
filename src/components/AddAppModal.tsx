import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFocusTrap } from "../hooks/useFocusTrap";
import {
  discoverDesktopApps,
  getAppCatalog,
  getInstallerCapabilities,
  importDesktopApp,
  installCatalogApp,
  installSystemApp,
  searchSystemApps,
} from "../lib/tauri";
import {
  AddModalTab,
  AppEntry,
  AppType,
  CatalogItem,
  DesktopAppEntry,
  InstallerCapabilities,
  NewAppInput,
  SearchBackend,
  SMART_TV_USER_AGENT,
  SystemSearchResult,
} from "../types";
import { AppIcon, BUILTIN_ICONS } from "./AppIcon";

interface AddAppModalProps {
  isOpen: boolean;
  initialTab?: AddModalTab;
  initialSearchQuery?: string;
  existingApps?: AppEntry[];
  onClose: () => void;
  onSubmitManual: (app: NewAppInput) => Promise<void>;
  onAppsSynced: (apps: AppEntry[], message: string, focusLast?: boolean) => void;
}

const ACCENT_SWATCHES = [
  "#00A4DC",
  "#FF2438",
  "#2496ED",
  "#8B5CF6",
  "#10B981",
  "#F59E0B",
  "#EC4899",
];

const STORE_CATEGORIES = [
  "Tutti",
  "TV & Streaming",
  "Media",
  "Home Server",
  "Linux Apps",
] as const;

type StoreCategory = (typeof STORE_CATEGORIES)[number];

export const AddAppModal: React.FC<AddAppModalProps> = ({
  isOpen,
  initialTab = "store",
  initialSearchQuery,
  existingApps = [],
  onClose,
  onSubmitManual,
  onAppsSynced,
}) => {
  const [activeTab, setActiveTab] = useState<AddModalTab>(initialTab);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Store & Catalog state
  const [capabilities, setCapabilities] =
    useState<InstallerCapabilities | null>(null);
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [storeCategory, setStoreCategory] = useState<StoreCategory>("Tutti");
  const [storeQuery, setStoreQuery] = useState("");
  const [customUrls, setCustomUrls] = useState<Record<string, string>>({});
  const [busyCatalogId, setBusyCatalogId] = useState<string | null>(null);

  // System package search state
  const [sysQuery, setSysQuery] = useState("");
  const [sysBackend, setSysBackend] = useState<SearchBackend>("auto");
  const [sysSearching, setSysSearching] = useState(false);
  const [sysResults, setSysResults] = useState<SystemSearchResult[]>([]);
  const [sysMessage, setSysMessage] = useState<string | null>(null);
  const [busySystemId, setBusySystemId] = useState<string | null>(null);

  // .desktop Importer state
  const [desktopApps, setDesktopApps] = useState<DesktopAppEntry[]>([]);
  const [desktopLoading, setDesktopLoading] = useState(false);
  const [desktopFilter, setDesktopFilter] = useState("");
  const [showTerminalApps, setShowTerminalApps] = useState(false);
  const [busyDesktopId, setBusyDesktopId] = useState<string | null>(null);

  // Manual tab state
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [type, setType] = useState<AppType>("kiosk_url");
  const [target, setTarget] = useState("");
  const [icon, setIcon] = useState("tv");
  const [customIcon, setCustomIcon] = useState("");
  const [userAgent, setUserAgent] = useState("");
  const [accent, setAccent] = useState(ACCENT_SWATCHES[0]);
  const [submittingManual, setSubmittingManual] = useState(false);

  const modalPanelRef = useRef<HTMLDivElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const storeSearchRef = useRef<HTMLInputElement>(null);
  const desktopSearchRef = useRef<HTMLInputElement>(null);

  const loadStoreData = useCallback(async () => {
    setCatalogLoading(true);
    try {
      const [caps, items] = await Promise.all([
        getInstallerCapabilities(),
        getAppCatalog(),
      ]);
      setCapabilities(caps);
      setCatalog(items);
    } catch (err) {
      setError(String(err));
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  const loadDesktopData = useCallback(async () => {
    setDesktopLoading(true);
    try {
      const list = await discoverDesktopApps();
      setDesktopApps(list);
    } catch (err) {
      setError(String(err));
    } finally {
      setDesktopLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setActiveTab(initialTab);
    setStoreQuery(initialSearchQuery ?? "");
    setError(null);
    setStatusMessage(null);
  }, [isOpen, initialTab, initialSearchQuery]);

  useEffect(() => {
    if (!isOpen) return;
    if (activeTab === "store") {
      void loadStoreData();
      window.setTimeout(() => storeSearchRef.current?.focus(), 40);
    } else if (activeTab === "desktop") {
      void loadDesktopData();
      window.setTimeout(() => desktopSearchRef.current?.focus(), 40);
    } else if (activeTab === "manual") {
      window.setTimeout(() => nameInputRef.current?.focus(), 40);
    }
  }, [isOpen, activeTab, loadStoreData, loadDesktopData]);

  // Shared focus trap + focus restoration on close
  useFocusTrap(isOpen, modalPanelRef);

  const filteredCatalog = useMemo(() => {
    const q = storeQuery.trim().toLowerCase();
    return catalog.filter((item) => {
      if (storeCategory === "Linux Apps") {
        if (item.kind !== "linux_app") return false;
      } else if (storeCategory !== "Tutti") {
        if (item.category !== storeCategory) return false;
      }

      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.target.toLowerCase().includes(q)
      );
    });
  }, [catalog, storeCategory, storeQuery]);

  const desktopAppsWithStatus = useMemo(() => {
    return desktopApps.map((desktop) => {
      const execLower = desktop.exec_cmd.trim().toLowerCase();
      const nameLower = desktop.name.trim().toLowerCase();
      const idLower = desktop.desktop_id.trim().toLowerCase();
      const alreadyAdded = existingApps.some(
        (a) =>
          a.target.trim().toLowerCase() === execLower ||
          a.name.trim().toLowerCase() === nameLower ||
          a.id.toLowerCase() === idLower ||
          a.id.toLowerCase().startsWith(`${idLower}-`)
      );
      return {
        ...desktop,
        already_added: alreadyAdded,
      };
    });
  }, [desktopApps, existingApps]);

  const filteredDesktopApps = useMemo(() => {
    const q = desktopFilter.trim().toLowerCase();
    return desktopAppsWithStatus.filter((app) => {
      if (!showTerminalApps && app.terminal) return false;
      if (!q) return true;
      return (
        app.name.toLowerCase().includes(q) ||
        (app.description?.toLowerCase().includes(q) ?? false) ||
        app.desktop_id.toLowerCase().includes(q) ||
        app.exec_cmd.toLowerCase().includes(q)
      );
    });
  }, [desktopAppsWithStatus, desktopFilter, showTerminalApps]);

  if (!isOpen) return null;

  const handleInstallCatalog = async (item: CatalogItem) => {
    if (item.already_in_launcher || busyCatalogId === item.id) return;
    setBusyCatalogId(item.id);
    setError(null);
    setStatusMessage(null);
    try {
      const customUrl =
        item.kind === "web_preset"
          ? (customUrls[item.id] ?? item.target).trim()
          : undefined;
      const res = await installCatalogApp({
        catalog_id: item.id,
        method: item.kind === "web_preset" ? "web_preset" : "auto",
        custom_url: customUrl,
      });
      onAppsSynced(res.apps, res.message, true);
      setStatusMessage(res.message);
      setCatalog((prev) =>
        prev.map((c) =>
          c.id === item.id ? { ...c, already_in_launcher: true } : c
        )
      );
    } catch (err) {
      setError(String(err));
    } finally {
      setBusyCatalogId(null);
    }
  };

  const handleSystemSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sysSearching) return;
    const trimmed = sysQuery.trim();
    if (trimmed.length < 2) {
      setError("Inserisci almeno 2 caratteri per cercare pacchetti di sistema.");
      return;
    }
    setSysSearching(true);
    setError(null);
    setSysMessage(null);
    try {
      const res = await searchSystemApps(trimmed, sysBackend);
      setSysResults(res.results);
      if (res.message) {
        setSysMessage(res.message);
      } else if (res.results.length === 0) {
        setSysMessage(`Nessun pacchetto trovato per "${trimmed}".`);
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setSysSearching(false);
    }
  };

  const handleInstallSystem = async (pkg: SystemSearchResult) => {
    if (busySystemId === pkg.id) return;
    setBusySystemId(pkg.id);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await installSystemApp({
        id: pkg.id,
        name: pkg.name,
        description: pkg.description,
        backend: pkg.backend,
        launch_command: pkg.launch_command,
      });
      onAppsSynced(res.apps, res.message, true);
      setStatusMessage(res.message);
    } catch (err) {
      setError(String(err));
    } finally {
      setBusySystemId(null);
    }
  };

  const handleImportDesktop = async (app: DesktopAppEntry) => {
    if (app.already_added || busyDesktopId === app.desktop_id) return;
    setBusyDesktopId(app.desktop_id);
    setError(null);
    setStatusMessage(null);
    try {
      const updated = await importDesktopApp({
        desktop_id: app.desktop_id,
        name: app.name,
        description: app.description,
        exec_cmd: app.exec_cmd,
        icon: app.icon,
        terminal: app.terminal,
      });
      const msg = `Importata '${app.name}' nel launcher.`;
      onAppsSynced(updated, msg, true);
      setStatusMessage(msg);
      setDesktopApps((prev) =>
        prev.map((d) =>
          d.desktop_id === app.desktop_id ? { ...d, already_added: true } : d
        )
      );
    } catch (err) {
      setError(String(err));
    } finally {
      setBusyDesktopId(null);
    }
  };

  const resetManualForm = () => {
    setName("");
    setDescription("");
    setType("kiosk_url");
    setTarget("");
    setIcon("tv");
    setCustomIcon("");
    setUserAgent("");
    setAccent(ACCENT_SWATCHES[0]);
    setError(null);
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingManual) return;
    if (!name.trim()) {
      setError("Inserisci un nome per l'app.");
      return;
    }
    if (!target.trim()) {
      setError(
        type === "kiosk_url"
          ? "Inserisci un URL valido (es. http://localhost:8096)."
          : "Inserisci un comando Linux (es. jellyfin-media-player)."
      );
      return;
    }

    setSubmittingManual(true);
    setError(null);
    try {
      await onSubmitManual({
        name: name.trim(),
        description: description.trim() || undefined,
        type,
        target: target.trim(),
        icon: customIcon.trim() || icon,
        user_agent:
          type === "kiosk_url" && userAgent.trim()
            ? userAgent.trim()
            : undefined,
        accent,
        source: "manual",
      });
      resetManualForm();
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setSubmittingManual(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 sm:p-6 animate-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-app-title"
      onClick={onClose}
    >
      <div
        ref={modalPanelRef}
        tabIndex={-1}
        className="liquid-glass-modal animate-modal-in w-full max-w-4xl rounded-[28px] p-5 sm:p-7 text-white max-h-[90vh] flex flex-col overflow-hidden outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-4 mb-4 shrink-0">
          <div className="min-w-0">
            <h2
              id="add-app-title"
              className="font-display text-2xl font-semibold tracking-tight text-white"
            >
              Aggiungi &amp; Installa App
            </h2>
            <p className="text-xs text-white/60 mt-0.5">
              Catalogo Home Server, importazione app Linux (.desktop) o comando manuale
            </p>
          </div>
          <button
            type="button"
            data-nav-item
            onClick={onClose}
            aria-label="Chiudi"
            className="tv-pill-btn w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer shrink-0"
          >
            <svg viewBox="0 0 20 20" fill="none" className="w-4 h-4">
              <path
                d="M5 5L15 15M15 5L5 15"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>

        {/* 3-Tab Switcher */}
        <div
          role="tablist"
          aria-label="Modalità aggiunta app"
          className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 p-1.5 rounded-2xl bg-black/45 border border-white/12 mb-4 shrink-0"
        >
          {(
            [
              { id: "store", label: "Catalogo & Store" },
              { id: "desktop", label: "App Linux (.desktop)" },
              { id: "manual", label: "Manuale" },
            ] as const
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                data-nav-item
                aria-selected={active}
                onClick={() => {
                  setError(null);
                  setStatusMessage(null);
                  setActiveTab(tab.id);
                }}
                className={`tv-pill-btn flex-1 min-w-fit py-2 px-3 rounded-xl text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap text-center ${
                  active
                    ? "tv-active-light shadow-sm"
                    : "text-white/75 hover:text-white bg-transparent"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Feedback Banners */}
        {error && (
          <div
            role="alert"
            className="mb-3 shrink-0 text-xs text-rose-200 bg-rose-500/20 border border-rose-400/35 rounded-xl px-3.5 py-2.5"
          >
            {error}
          </div>
        )}
        {statusMessage && !error && (
          <div
            role="status"
            className="mb-3 shrink-0 text-xs text-emerald-100 bg-emerald-500/20 border border-emerald-400/35 rounded-xl px-3.5 py-2.5"
          >
            {statusMessage}
          </div>
        )}

        {/* Tab Body with .tv-scrollport-pad */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden tv-scroll tv-scrollport-pad px-2.5 -mx-2.5 py-1.5">
          <div
            key={activeTab}
            className="animate-tab-in space-y-5"
          >
          {activeTab === "store" && (
            <>
              {/* Installer Capabilities Notice */}
              {capabilities && !capabilities.can_install_linux_apps && (
                <div className="rounded-2xl bg-sky-500/12 border border-sky-400/25 px-4 py-3 text-xs text-sky-100 flex items-start gap-3">
                  <span className="mt-0.5 w-2 h-2 rounded-full bg-sky-400 shrink-0" />
                  <div>
                    <p className="font-medium text-white">
                      Web Preset TV subito disponibili · Installazione pacchetti Linux su host Linux
                    </p>
                    <p className="text-sky-100/80 mt-0.5">
                      {capabilities.notes}
                    </p>
                  </div>
                </div>
              )}

              {/* Search + Category Pills */}
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <input
                    ref={storeSearchRef}
                    data-nav-item
                    type="text"
                    value={storeQuery}
                    onChange={(e) => setStoreQuery(e.target.value)}
                    placeholder="Filtra catalogo (es. Jellyfin, Plex, Kodi, Home Assistant...)"
                    className="flex-1 min-w-0 rounded-xl bg-black/45 border border-white/15 px-3.5 py-2.5 text-sm text-white placeholder:text-white/35 focus:outline-none focus:border-white/60"
                  />
                  <button
                    type="button"
                    data-nav-item
                    onClick={() => void loadStoreData()}
                    className="tv-pill-btn px-4 py-2.5 rounded-xl bg-white/10 border border-white/15 text-xs font-medium text-white hover:bg-white/15 cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    Aggiorna
                  </button>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  {STORE_CATEGORIES.map((cat) => {
                    const selected = storeCategory === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        data-nav-item
                        onClick={() => setStoreCategory(cat)}
                        className={`tv-pill-btn px-3.5 py-1.5 rounded-full text-xs font-medium cursor-pointer border whitespace-nowrap ${
                          selected
                            ? "tv-active-light border-white"
                            : "bg-white/8 border-white/14 text-white/80 hover:text-white"
                        }`}
                      >
                        {cat}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Curated Catalog Grid */}
              {catalogLoading ? (
                <div className="py-10 text-center text-sm text-white/60">
                  Caricamento catalogo app...
                </div>
              ) : filteredCatalog.length === 0 ? (
                <div className="py-8 text-center text-sm text-white/60 rounded-2xl bg-black/25 border border-white/10">
                  Nessuna app trovata nel catalogo per questo filtro.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {filteredCatalog.map((item) => {
                    const isBusy = busyCatalogId === item.id;
                    const isWeb = item.kind === "web_preset";
                    const urlValue = customUrls[item.id] ?? item.target;
                    const readyLinux =
                      !isWeb &&
                      (item.system_installed || item.flatpak_installed);

                    return (
                      <div
                        key={item.id}
                        className="rounded-2xl bg-black/35 border border-white/12 p-4 flex flex-col justify-between gap-3"
                      >
                        <div className="flex items-start gap-3.5">
                          <div
                            className="w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 border border-white/15"
                            style={{
                              background: `linear-gradient(140deg, ${item.accent}42 0%, rgba(12, 15, 24, 0.8) 100%)`,
                            }}
                          >
                            <AppIcon
                              icon={item.icon}
                              className="w-7 h-7 text-white"
                            />
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h3 className="font-semibold text-sm text-white truncate">
                                {item.name}
                              </h3>
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-white/10 text-white/80">
                                {item.category}
                              </span>
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-white/10 text-sky-200">
                                {isWeb
                                  ? "Web TV"
                                  : readyLinux
                                    ? "Già installata"
                                    : "Linux App"}
                              </span>
                            </div>
                            <p className="text-xs text-white/65 mt-1 leading-relaxed">
                              {item.description}
                            </p>
                          </div>
                        </div>

                        {isWeb ? (
                          <div className="flex items-center gap-2 pt-1">
                            <input
                              type="text"
                              data-nav-item
                              aria-label={`URL per ${item.name}`}
                              value={urlValue}
                              onChange={(e) =>
                                setCustomUrls((prev) => ({
                                  ...prev,
                                  [item.id]: e.target.value,
                                }))
                              }
                              className="flex-1 min-w-0 rounded-xl bg-black/45 border border-white/15 px-3 py-1.5 text-xs font-mono text-white placeholder:text-white/35 focus:outline-none focus:border-white/60"
                            />
                            <button
                              type="button"
                              data-nav-item
                              aria-disabled={item.already_in_launcher || isBusy}
                              aria-busy={isBusy}
                              onClick={() => {
                                if (!item.already_in_launcher && !isBusy) {
                                  void handleInstallCatalog(item);
                                }
                              }}
                              className={`tv-pill-btn px-3.5 py-1.5 rounded-full text-xs font-semibold shrink-0 cursor-pointer ${
                                item.already_in_launcher || isBusy
                                  ? "opacity-50"
                                  : ""
                              } ${
                                item.already_in_launcher
                                  ? "bg-white/12 text-white/75"
                                  : "tv-active-light"
                              }`}
                            >
                              {isBusy
                                ? "Aggiunta..."
                                : item.already_in_launcher
                                  ? "Nel launcher"
                                  : "Aggiungi"}
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center justify-between gap-2 pt-1">
                            <span className="text-[11px] font-mono text-white/50 truncate">
                              {item.flatpak_id || item.target}
                            </span>
                            <button
                              type="button"
                              data-nav-item
                              aria-disabled={item.already_in_launcher || isBusy}
                              aria-busy={isBusy}
                              onClick={() => {
                                if (!item.already_in_launcher && !isBusy) {
                                  void handleInstallCatalog(item);
                                }
                              }}
                              className={`tv-pill-btn px-3.5 py-1.5 rounded-full text-xs font-semibold shrink-0 cursor-pointer ${
                                item.already_in_launcher || isBusy
                                  ? "opacity-50"
                                  : ""
                              } ${
                                item.already_in_launcher
                                  ? "bg-white/12 text-white/75"
                                  : "tv-active-light"
                              }`}
                            >
                              {isBusy
                                ? "Installazione..."
                                : item.already_in_launcher
                                  ? "Nel launcher"
                                  : readyLinux
                                    ? "Aggiungi"
                                    : "Installa e Aggiungi"}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Live System / Flathub Package Search */}
              <div className="rounded-2xl bg-black/30 border border-white/12 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      Cerca su sistema / Flathub
                    </h3>
                    <p className="text-xs text-white/55">
                      Cerca pacchetti reali tramite Flatpak o gestore pacchetti di sistema (apt / dnf / pacman)
                    </p>
                  </div>
                </div>

                <form
                  onSubmit={handleSystemSearch}
                  className="flex flex-col sm:flex-row gap-2.5"
                >
                  <input
                    type="text"
                    data-nav-item
                    value={sysQuery}
                    onChange={(e) => setSysQuery(e.target.value)}
                    placeholder="Es. celluloid, kodi, moonlight, lutris..."
                    className="flex-1 min-w-0 rounded-xl bg-black/45 border border-white/15 px-3.5 py-2 text-sm text-white placeholder:text-white/35 focus:outline-none focus:border-white/60"
                  />
                  <select
                    aria-label="Backend ricerca pacchetti"
                    data-nav-item
                    value={sysBackend}
                    onChange={(e) =>
                      setSysBackend(e.target.value as SearchBackend)
                    }
                    className="rounded-xl bg-[#0e1322] border border-white/15 px-3 py-2 text-xs text-white focus:outline-none focus:border-white/60 shrink-0"
                  >
                    <option value="auto" className="bg-[#0e1322] text-white">
                      Auto
                    </option>
                    <option value="flatpak" className="bg-[#0e1322] text-white">
                      Flatpak
                    </option>
                    <option value="system" className="bg-[#0e1322] text-white">
                      Sistema
                    </option>
                  </select>
                  <button
                    type="submit"
                    data-nav-item
                    aria-disabled={sysSearching}
                    aria-busy={sysSearching}
                    className={`tv-pill-btn tv-active-light px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer shrink-0 whitespace-nowrap ${
                      sysSearching ? "opacity-50" : ""
                    }`}
                  >
                    {sysSearching ? "Ricerca..." : "Cerca"}
                  </button>
                </form>

                {sysMessage && (
                  <p className="text-xs text-white/70 bg-white/6 border border-white/10 rounded-xl px-3 py-2">
                    {sysMessage}
                  </p>
                )}

                {sysResults.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                    {sysResults.map((pkg) => {
                      const busy = busySystemId === pkg.id;
                      return (
                        <div
                          key={`${pkg.backend}-${pkg.id}`}
                          className="rounded-xl bg-black/40 border border-white/12 p-3 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-medium text-white truncate">
                                {pkg.name}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-white/10 text-[10px] uppercase text-sky-200">
                                {pkg.backend}
                              </span>
                            </div>
                            <p className="text-xs text-white/55 truncate mt-0.5">
                              {pkg.description || pkg.id}
                            </p>
                          </div>
                          <button
                            type="button"
                            data-nav-item
                            aria-disabled={busy}
                            aria-busy={busy}
                            onClick={() => {
                              if (!busy) void handleInstallSystem(pkg);
                            }}
                            className={`tv-pill-btn tv-active-light px-3 py-1.5 rounded-full text-xs font-semibold shrink-0 cursor-pointer ${
                              busy ? "opacity-50" : ""
                            }`}
                          >
                            {busy ? "Installo..." : "Installa"}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}

          {activeTab === "desktop" && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <input
                  ref={desktopSearchRef}
                  data-nav-item
                  type="text"
                  value={desktopFilter}
                  onChange={(e) => setDesktopFilter(e.target.value)}
                  placeholder="Filtra app installate (.desktop)..."
                  className="flex-1 min-w-0 rounded-xl bg-black/45 border border-white/15 px-3.5 py-2.5 text-sm text-white placeholder:text-white/35 focus:outline-none focus:border-white/60"
                />

                <div className="flex items-center flex-wrap gap-3 shrink-0">
                  <label className="inline-flex items-center gap-2 text-xs text-white/75 cursor-pointer whitespace-nowrap">
                    <input
                      type="checkbox"
                      data-nav-item
                      checked={showTerminalApps}
                      onChange={(e) => setShowTerminalApps(e.target.checked)}
                      className="rounded border-white/30 bg-black/40"
                    />
                    Mostra app da terminale
                  </label>

                  <button
                    type="button"
                    data-nav-item
                    onClick={() => void loadDesktopData()}
                    className="tv-pill-btn px-3.5 py-2 rounded-xl bg-white/10 border border-white/15 text-xs font-medium text-white hover:bg-white/15 cursor-pointer whitespace-nowrap"
                  >
                    Ricarica
                  </button>
                </div>
              </div>

              {desktopLoading ? (
                <div className="py-12 text-center text-sm text-white/60">
                  Scansione file .desktop locali in corso...
                </div>
              ) : filteredDesktopApps.length === 0 ? (
                <div className="rounded-2xl bg-black/30 border border-white/12 p-6 text-center space-y-2">
                  <p className="text-sm font-medium text-white">
                    Nessuna applicazione .desktop trovata
                  </p>
                  <p className="text-xs text-white/60 max-w-md mx-auto">
                    {capabilities && capabilities.os !== "linux"
                      ? "La scoperta automatica dei file .desktop è attiva sull'host Linux (/usr/share/applications, ~/.local/share/applications, Flatpak exports). In anteprima browser o su macOS puoi usare il Catalogo Web Preset o la scheda Manuale."
                      : "Nessun file .desktop corrispondente trovato nelle directory XDG configurate."}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {filteredDesktopApps.map((app) => {
                    const busy = busyDesktopId === app.desktop_id;
                    return (
                      <div
                        key={app.desktop_id}
                        className="rounded-2xl bg-black/35 border border-white/12 p-3.5 flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-11 h-11 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center shrink-0">
                            <AppIcon
                              icon={app.icon}
                              className="w-6 h-6 text-white"
                            />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <h3 className="text-sm font-semibold text-white truncate">
                                {app.name}
                              </h3>
                              {app.terminal && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-400/20 text-[10px] text-amber-200">
                                  Terminale
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-white/60 truncate">
                              {app.description || app.exec_cmd}
                            </p>
                            <p className="text-[10px] font-mono text-white/40 truncate">
                              {app.desktop_id}.desktop
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          data-nav-item
                          aria-disabled={app.already_added || busy}
                          aria-busy={busy}
                          onClick={() => {
                            if (!app.already_added && !busy) {
                              void handleImportDesktop(app);
                            }
                          }}
                          className={`tv-pill-btn px-3.5 py-1.5 rounded-full text-xs font-semibold shrink-0 cursor-pointer ${
                            app.already_added || busy ? "opacity-50" : ""
                          } ${
                            app.already_added
                              ? "bg-white/12 text-white/75"
                              : "tv-active-light"
                          }`}
                        >
                          {busy
                            ? "Importo..."
                            : app.already_added
                              ? "Nel launcher"
                              : "Importa"}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === "manual" && (
            <form onSubmit={handleManualSubmit} className="space-y-4">
              {/* Type segmented control */}
              <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-black/35 border border-white/10">
                <button
                  type="button"
                  data-nav-item
                  onClick={() => setType("kiosk_url")}
                  className={`tv-pill-btn py-2 rounded-lg text-sm font-semibold cursor-pointer ${
                    type === "kiosk_url"
                      ? "tv-active-light shadow-sm"
                      : "text-white/75 hover:text-white"
                  }`}
                >
                  Kiosk URL (Web)
                </button>
                <button
                  type="button"
                  data-nav-item
                  onClick={() => setType("command")}
                  className={`tv-pill-btn py-2 rounded-lg text-sm font-semibold cursor-pointer ${
                    type === "command"
                      ? "tv-active-light shadow-sm"
                      : "text-white/75 hover:text-white"
                  }`}
                >
                  Comando Linux
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block">
                  <span className="text-xs font-medium text-white/75">
                    Nome *
                  </span>
                  <input
                    ref={nameInputRef}
                    data-nav-item
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={
                      type === "kiosk_url" ? "es. Plex" : "es. Kodi"
                    }
                    className="mt-1.5 w-full rounded-xl bg-black/40 border border-white/15 px-3.5 py-2.5 text-sm text-white placeholder:text-white/30 focus:outline-none focus:border-white/60"
                  />
                </label>

                <label className="block">
                  <span className="text-xs font-medium text-white/75">
                    {type === "kiosk_url"
                      ? "URL Target *"
                      : "Comando / Eseguibile *"}
                  </span>
                  <input
                    data-nav-item
                    type="text"
                    value={target}
                    onChange={(e) => setTarget(e.target.value)}
                    placeholder={
                      type === "kiosk_url"
                        ? "http://localhost:32400"
                        : "jellyfin-media-player --fullscreen"
                    }
                    className="mt-1.5 w-full rounded-xl bg-black/40 border border-white/15 px-3.5 py-2.5 text-sm text-white placeholder:text-white/30 focus:outline-none focus:border-white/60 font-mono"
                  />
                </label>
              </div>

              <label className="block">
                <span className="text-xs font-medium text-white/75">
                  Descrizione breve (opzionale)
                </span>
                <input
                  data-nav-item
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Mostrata nella riga Top Shelf quando selezionata"
                  className="mt-1.5 w-full rounded-xl bg-black/40 border border-white/15 px-3.5 py-2.5 text-sm text-white placeholder:text-white/30 focus:outline-none focus:border-white/60"
                />
              </label>

              {type === "kiosk_url" && (
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-white/75">
                      User-Agent (opzionale)
                    </span>
                    <button
                      type="button"
                      data-nav-item
                      onClick={() => setUserAgent(SMART_TV_USER_AGENT)}
                      className="text-[11px] font-medium text-sky-300 hover:text-sky-200 cursor-pointer"
                    >
                      Usa preset Smart TV
                    </button>
                  </div>
                  <input
                    data-nav-item
                    type="text"
                    value={userAgent}
                    onChange={(e) => setUserAgent(e.target.value)}
                    placeholder="Lascia vuoto per il browser predefinito"
                    className="mt-1.5 w-full rounded-xl bg-black/40 border border-white/15 px-3.5 py-2 text-xs text-white placeholder:text-white/30 focus:outline-none focus:border-white/60 font-mono"
                  />
                </div>
              )}

              {/* Icon picker */}
              <div>
                <span className="text-xs font-medium text-white/75 block mb-2">
                  Icona
                </span>
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                  {BUILTIN_ICONS.map((item) => {
                    const selected = !customIcon.trim() && icon === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        data-nav-item
                        onClick={() => {
                          setIcon(item.key);
                          setCustomIcon("");
                        }}
                        className={`tv-pill-btn flex flex-col items-center gap-1 p-2 rounded-xl border cursor-pointer ${
                          selected
                            ? "bg-white/18 border-white/85 text-white"
                            : "bg-black/30 border-white/10 text-white/65 hover:text-white"
                        }`}
                      >
                        <AppIcon icon={item.key} className="w-6 h-6" />
                        <span className="text-[10px] truncate w-full text-center">
                          {item.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <input
                  data-nav-item
                  type="text"
                  value={customIcon}
                  onChange={(e) => setCustomIcon(e.target.value)}
                  placeholder="Oppure inserisci un URL immagine (https://...) o una emoji"
                  className="mt-2 w-full rounded-xl bg-black/40 border border-white/15 px-3.5 py-2 text-xs text-white placeholder:text-white/30 focus:outline-none focus:border-white/60"
                />
              </div>

              {/* Accent color picker */}
              <div>
                <span className="text-xs font-medium text-white/75 block mb-2">
                  Colore accento
                </span>
                <div className="flex items-center gap-2.5">
                  {ACCENT_SWATCHES.map((swatch) => (
                    <button
                      key={swatch}
                      type="button"
                      data-nav-item
                      aria-label={`Colore ${swatch}`}
                      onClick={() => setAccent(swatch)}
                      style={{ backgroundColor: swatch }}
                      className={`w-7 h-7 rounded-full transition-[transform,opacity] duration-150 cursor-pointer ${
                        accent === swatch
                          ? "scale-115 opacity-100 ring-2 ring-white ring-offset-2 ring-offset-[#12151f]"
                          : "opacity-75 hover:opacity-100"
                      }`}
                    />
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  data-nav-item
                  onClick={onClose}
                  className="tv-pill-btn px-4 py-2 rounded-full text-sm font-medium text-white/80 hover:text-white bg-white/8 hover:bg-white/15 cursor-pointer whitespace-nowrap"
                >
                  Annulla (Esc)
                </button>
                <button
                  type="submit"
                  data-nav-item
                  aria-disabled={submittingManual}
                  aria-busy={submittingManual}
                  className={`tv-pill-btn tv-active-light px-5 py-2 rounded-full text-sm font-semibold cursor-pointer whitespace-nowrap ${
                    submittingManual ? "opacity-50" : ""
                  }`}
                >
                  {submittingManual ? "Salvataggio..." : "Salva App"}
                </button>
              </div>
            </form>
          )}
          </div>
        </div>
      </div>
    </div>
  );
};
