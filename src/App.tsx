import React, { useCallback, useEffect, useState } from "react";
import { AddAppModal } from "./components/AddAppModal";
import { AddAppCard, AppCard } from "./components/AppCard";
import { DepthBackdrop } from "./components/DepthBackdrop";
import { SettingsModal } from "./components/SettingsModal";
import { StartupSplash } from "./components/StartupSplash";
import { StatusBar } from "./components/StatusBar";
import { TopShelf } from "./components/TopShelf";
import { useNavigation } from "./hooks/useNavigation";
import {
  addApp,
  checkSystemStatus,
  deleteApp,
  getApps,
  getSettings,
  launchApp,
  saveSettings,
  toggleFullscreen,
} from "./lib/tauri";
import {
  AddModalTab,
  AppEntry,
  AppSettings,
  DEFAULT_SETTINGS,
  GridColumnsMode,
  NewAppInput,
  SystemStatus,
} from "./types";

function computeAutoColumns(width: number): number {
  if (width >= 1280) return 4;
  if (width >= 768) return 3;
  return 2;
}

function resolveColumns(mode: GridColumnsMode, width: number): number {
  if (mode === "3") return 3;
  if (mode === "4") return 4;
  if (mode === "5") return 5;
  return computeAutoColumns(width);
}

function gridClassForMode(mode: GridColumnsMode): string {
  switch (mode) {
    case "3":
      return "grid-cols-2 md:grid-cols-3";
    case "4":
      return "grid-cols-2 md:grid-cols-3 lg:grid-cols-4";
    case "5":
      return "grid-cols-2 md:grid-cols-3 lg:grid-cols-5";
    default:
      return "grid-cols-2 md:grid-cols-3 xl:grid-cols-4";
  }
}

type SplashPhase = "booting" | "exiting" | "done";

export const App: React.FC = () => {
  const [apps, setApps] = useState<AppEntry[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [focusedIndex, setFocusedIndex] = useState(0);
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== "undefined" ? window.innerWidth : 1280
  );
  const [splashPhase, setSplashPhase] = useState<SplashPhase>("booting");
  const [splashKey, setSplashKey] = useState(0);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [modalInitialTab, setModalInitialTab] = useState<AddModalTab>("store");
  const [status, setStatus] = useState<SystemStatus>({
    network_online: true,
    casaos_online: false,
    config_path: "",
  });
  const [toast, setToast] = useState<{
    message: string;
    isError?: boolean;
  } | null>(null);

  const showToast = useCallback((message: string, isError = false) => {
    setToast({ message, isError });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(id);
  }, [toast]);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Load apps and settings on mount
  useEffect(() => {
    getApps()
      .then((list) => setApps(list))
      .catch((err) => showToast(`Errore caricamento apps.json: ${err}`, true));

    getSettings()
      .then((loaded) => {
        setSettings(loaded);
        if (!loaded.startup_animation) {
          setSplashPhase("done");
        }
      })
      .catch(() => {});
  }, [showToast]);

  // Keyboard shortcut 'S' to open Settings when no modal is open
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isAddModalOpen || isSettingsOpen || splashPhase === "booting") return;
      if (e.key === "s" || e.key === "S") {
        e.preventDefault();
        setIsSettingsOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isAddModalOpen, isSettingsOpen, splashPhase]);

  useEffect(() => {
    let active = true;
    const pollStatus = () => {
      checkSystemStatus()
        .then((res) => {
          if (active) setStatus(res);
        })
        .catch(() => {});
    };
    pollStatus();
    const timer = window.setInterval(pollStatus, 20000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [settings.casaos_port]);

  const handleSettingsChange = useCallback(
    (next: AppSettings) => {
      setSettings(next);
      saveSettings(next).catch((err) =>
        showToast(`Errore salvataggio impostazioni: ${err}`, true)
      );
    },
    [showToast]
  );

  const handleReplayStartup = useCallback(() => {
    setSplashKey((k) => k + 1);
    setSplashPhase("booting");
  }, []);

  const openModalOnTab = useCallback((tab: AddModalTab) => {
    setIsSettingsOpen(false);
    setModalInitialTab(tab);
    setIsAddModalOpen(true);
  }, []);

  const handleOpenStore = useCallback(() => {
    openModalOnTab("store");
  }, [openModalOnTab]);

  const handleOpenManualAdd = useCallback(() => {
    openModalOnTab("manual");
  }, [openModalOnTab]);

  const handleOpenDefaultAdd = useCallback(() => {
    openModalOnTab("store");
  }, [openModalOnTab]);

  const handleOpenSettings = useCallback(() => {
    setIsAddModalOpen(false);
    setIsSettingsOpen(true);
  }, []);

  const columns = resolveColumns(settings.grid_columns, viewportWidth);
  const totalItems = apps.length + 1;
  const isAddTileFocused = focusedIndex === apps.length;
  const selectedApp = !isAddTileFocused ? apps[focusedIndex] ?? null : null;

  const handleLaunch = useCallback(
    async (entry: AppEntry) => {
      try {
        const msg = await launchApp(entry);
        showToast(msg);
      } catch (err) {
        showToast(String(err), true);
      }
    },
    [showToast]
  );

  const handleDelete = useCallback(
    async (entry: AppEntry) => {
      try {
        const updated = await deleteApp(entry.id);
        setApps(updated);
        setFocusedIndex((prev) => Math.min(prev, updated.length));
        showToast(`Rimossa '${entry.name}' da apps.json`);
      } catch (err) {
        showToast(String(err), true);
      }
    },
    [showToast]
  );

  const handleAddAppManual = useCallback(
    async (input: NewAppInput) => {
      const updated = await addApp(input);
      setApps(updated);
      setFocusedIndex(Math.max(0, updated.length - 1));
      showToast(`Aggiunta '${input.name}' a apps.json`);
    },
    [showToast]
  );

  const handleAppsSynced = useCallback(
    (updated: AppEntry[], message: string, focusLast = false) => {
      setApps(updated);
      if (focusLast && updated.length > 0) {
        setFocusedIndex(updated.length - 1);
      }
      showToast(message);
    },
    [showToast]
  );

  const handleActivate = useCallback(() => {
    if (isAddTileFocused) {
      handleOpenDefaultAdd();
      return;
    }
    if (selectedApp) {
      void handleLaunch(selectedApp);
    }
  }, [isAddTileFocused, selectedApp, handleLaunch, handleOpenDefaultAdd]);

  const handleEscape = useCallback(() => {
    if (isSettingsOpen) {
      setIsSettingsOpen(false);
    } else if (isAddModalOpen) {
      setIsAddModalOpen(false);
    } else if (focusedIndex !== 0) {
      setFocusedIndex(0);
    }
  }, [isSettingsOpen, isAddModalOpen, focusedIndex]);

  const handleDeleteFocused = useCallback(() => {
    if (selectedApp) {
      void handleDelete(selectedApp);
    }
  }, [selectedApp, handleDelete]);

  const handleToggleFullscreen = useCallback(() => {
    toggleFullscreen().catch(() => {});
  }, []);

  const handleSplashBeginExit = useCallback(() => {
    setSplashPhase("exiting");
  }, []);

  const handleSplashComplete = useCallback(() => {
    setSplashPhase("done");
  }, []);

  const { gamepadConnected } = useNavigation({
    itemCount: totalItems,
    columns,
    focusedIndex,
    setFocusedIndex,
    isModalOpen: isAddModalOpen || isSettingsOpen,
    isSplashBlocking: splashPhase === "booting",
    onActivate: handleActivate,
    onEscape: handleEscape,
    onOpenAdd: handleOpenDefaultAdd,
    onDeleteFocused: handleDeleteFocused,
    onToggleFullscreen: handleToggleFullscreen,
  });

  const accentOverride =
    settings.accent_mode === "custom" ? settings.custom_accent : undefined;
  const ambientAccent =
    accentOverride || selectedApp?.accent || "#38BDF8";

  return (
    <div
      data-glass={settings.glass_quality}
      className="relative h-screen w-screen flex flex-col overflow-hidden text-white"
    >
      {/* Customizable Wallpaper + Clock Depth Effect Layer */}
      <DepthBackdrop accentColor={ambientAccent} settings={settings} />

      {/* Top Liquid Glass Status Capsule */}
      <StatusBar
        status={status}
        gamepadConnected={gamepadConnected}
        showCompactClock={
          settings.show_clock && settings.clock_style === "compact"
        }
        clock24h={settings.clock_24h}
        onOpenStore={handleOpenStore}
        onOpenAdd={handleOpenManualAdd}
        onOpenSettings={handleOpenSettings}
      />

      {/* Top Shelf: Selected App Highlight */}
      {settings.show_top_shelf && (
        <TopShelf
          selectedApp={selectedApp}
          isAddTileFocused={isAddTileFocused}
          accentOverride={accentOverride}
          onLaunchSelected={handleActivate}
          onOpenAddModal={handleOpenDefaultAdd}
        />
      )}

      {/* Bottom Grid of 16:9 Liquid Glass Cards (generous top/side padding so focus glow never clips) */}
      <main
        aria-label="Applicazioni"
        className={`relative z-20 flex-1 overflow-y-auto tv-scroll px-10 lg:px-14 pb-12 ${
          settings.show_top_shelf ? "pt-6" : "pt-14"
        }`}
      >
        <div
          className={`grid ${gridClassForMode(settings.grid_columns)} gap-6 lg:gap-7`}
        >
          {apps.map((app, index) => (
            <AppCard
              key={app.id}
              app={app}
              isFocused={focusedIndex === index}
              showLabel={settings.show_card_labels}
              accentOverride={accentOverride}
              onFocus={() => setFocusedIndex(index)}
              onActivate={() => void handleLaunch(app)}
              onDelete={(entry) => void handleDelete(entry)}
            />
          ))}

          <AddAppCard
            isFocused={isAddTileFocused}
            showLabel={settings.show_card_labels}
            onFocus={() => setFocusedIndex(apps.length)}
            onActivate={handleOpenDefaultAdd}
          />
        </div>
      </main>

      {/* Subtle Bottom Hints */}
      {settings.show_hints_bar && (
        <footer className="relative z-20 flex items-center justify-between px-10 lg:px-14 py-2.5 text-[11px] text-white/55">
          <div className="flex items-center gap-4 flex-wrap">
            <span>↑↓←→ / Stick: Naviga</span>
            <span>Invio / A: Avvia</span>
            <span>Esc / B: Indietro</span>
            <span>A / Y: Store</span>
            <span>S: Impostazioni</span>
          </div>
          <span>F11: Schermo intero</span>
        </footer>
      )}

      {/* Liquid Glass Toast */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-12 left-1/2 -translate-x-1/2 z-40 liquid-glass-pill px-5 py-2.5 rounded-full text-sm font-medium animate-shelf-in ${
            toast.isError ? "text-rose-200 border-rose-400/45" : "text-white"
          }`}
        >
          {toast.message}
        </div>
      )}

      {/* Unified Store / .desktop Importer / Manual Add Modal */}
      <AddAppModal
        isOpen={isAddModalOpen}
        initialTab={modalInitialTab}
        existingApps={apps}
        onClose={() => setIsAddModalOpen(false)}
        onSubmitManual={handleAddAppManual}
        onAppsSynced={handleAppsSynced}
      />

      {/* Customizable Settings Modal */}
      <SettingsModal
        isOpen={isSettingsOpen}
        settings={settings}
        configPath={status.config_path}
        onClose={() => setIsSettingsOpen(false)}
        onChange={handleSettingsChange}
        onReplayStartup={handleReplayStartup}
      />

      {/* Apple tvOS × Gemini Intelligence Startup Splash */}
      {splashPhase !== "done" && (
        <StartupSplash
          key={splashKey}
          styleVariant={settings.startup_style}
          onBeginExit={handleSplashBeginExit}
          onComplete={handleSplashComplete}
        />
      )}
    </div>
  );
};

export default App;
