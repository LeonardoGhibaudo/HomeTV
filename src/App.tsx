import React, { useCallback, useEffect, useState } from "react";
import { AddAppModal } from "./components/AddAppModal";
import { AddAppCard, AppCard } from "./components/AppCard";
import { DepthBackdrop } from "./components/DepthBackdrop";
import { StartupSplash } from "./components/StartupSplash";
import { StatusBar } from "./components/StatusBar";
import { TopShelf } from "./components/TopShelf";
import { useNavigation } from "./hooks/useNavigation";
import {
  addApp,
  checkSystemStatus,
  deleteApp,
  getApps,
  launchApp,
  toggleFullscreen,
} from "./lib/tauri";
import { AddModalTab, AppEntry, NewAppInput, SystemStatus } from "./types";

function computeColumns(width: number): number {
  if (width >= 1280) return 4;
  if (width >= 768) return 3;
  return 2;
}

type SplashPhase = "booting" | "exiting" | "done";

export const App: React.FC = () => {
  const [apps, setApps] = useState<AppEntry[]>([]);
  const [focusedIndex, setFocusedIndex] = useState(0);
  const [columns, setColumns] = useState<number>(() =>
    typeof window !== "undefined" ? computeColumns(window.innerWidth) : 4
  );
  const [splashPhase, setSplashPhase] = useState<SplashPhase>("booting");
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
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
    const onResize = () => setColumns(computeColumns(window.innerWidth));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    getApps()
      .then((list) => setApps(list))
      .catch((err) => showToast(`Errore caricamento apps.json: ${err}`, true));
  }, [showToast]);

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
  }, []);

  const openModalOnTab = useCallback((tab: AddModalTab) => {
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
    if (isAddModalOpen) {
      setIsAddModalOpen(false);
    } else if (focusedIndex !== 0) {
      setFocusedIndex(0);
    }
  }, [isAddModalOpen, focusedIndex]);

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
    isModalOpen: isAddModalOpen,
    isSplashBlocking: splashPhase === "booting",
    onActivate: handleActivate,
    onEscape: handleEscape,
    onOpenAdd: handleOpenDefaultAdd,
    onDeleteFocused: handleDeleteFocused,
    onToggleFullscreen: handleToggleFullscreen,
  });

  const ambientAccent = selectedApp?.accent || "#38BDF8";

  return (
    <div className="relative h-screen w-screen flex flex-col overflow-hidden text-white">
      {/* Tokyo Aerial Wallpaper + Clock Depth Effect Layer */}
      <DepthBackdrop accentColor={ambientAccent} />

      {/* Top Liquid Glass Status Capsule */}
      <StatusBar
        status={status}
        gamepadConnected={gamepadConnected}
        onOpenStore={handleOpenStore}
        onOpenAdd={handleOpenManualAdd}
      />

      {/* Top Shelf: Selected App Highlight (left-aligned, leaving Tokyo Tower + Clock open) */}
      <TopShelf
        selectedApp={selectedApp}
        isAddTileFocused={isAddTileFocused}
        onLaunchSelected={handleActivate}
        onOpenAddModal={handleOpenDefaultAdd}
      />

      {/* Bottom Grid of 16:9 Liquid Glass Cards */}
      <main
        aria-label="Applicazioni"
        className="relative z-20 flex-1 overflow-y-auto tv-scroll px-10 lg:px-14 pt-5 pb-10"
      >
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-6 lg:gap-7">
          {apps.map((app, index) => (
            <AppCard
              key={app.id}
              app={app}
              isFocused={focusedIndex === index}
              onFocus={() => setFocusedIndex(index)}
              onActivate={() => void handleLaunch(app)}
              onDelete={(entry) => void handleDelete(entry)}
            />
          ))}

          <AddAppCard
            isFocused={isAddTileFocused}
            onFocus={() => setFocusedIndex(apps.length)}
            onActivate={handleOpenDefaultAdd}
          />
        </div>
      </main>

      {/* Subtle Bottom Hints */}
      <footer className="relative z-20 flex items-center justify-between px-10 lg:px-14 py-3 text-[11px] text-white/55">
        <div className="flex items-center gap-4">
          <span>↑↓←→ / Stick: Naviga</span>
          <span>Invio / A: Avvia</span>
          <span>Esc / B: Indietro</span>
          <span>A / Y: Store &amp; Aggiungi App</span>
        </div>
        <span>F11: Schermo intero</span>
      </footer>

      {/* Liquid Glass Toast */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-14 left-1/2 -translate-x-1/2 z-40 liquid-glass-pill px-5 py-2.5 rounded-full text-sm font-medium animate-shelf-in ${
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

      {/* Non-Blocking Liquid Glass Startup Splash */}
      {splashPhase !== "done" && (
        <StartupSplash
          onBeginExit={handleSplashBeginExit}
          onComplete={handleSplashComplete}
        />
      )}
    </div>
  );
};

export default App;
