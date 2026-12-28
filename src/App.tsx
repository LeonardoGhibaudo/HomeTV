import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AddAppModal } from "./components/AddAppModal";
import { AddAppCard, AppCard } from "./components/AppCard";
import { AppSwitcher } from "./components/AppSwitcher";
import { CasaOSScreen } from "./components/CasaOSScreen";
import { ControlCenter } from "./components/ControlCenter";
import { DepthBackdrop } from "./components/DepthBackdrop";
import { GlobalVolumeHud } from "./components/GlobalVolumeHud";
import { HomeMediaWidget } from "./components/HomeMediaWidget";
import { LaunchTransition } from "./components/LaunchTransition";
import { MediaPipelineModal } from "./components/MediaPipelineModal";
import { OnboardingWizard } from "./components/OnboardingWizard";
import { ScreenSaver } from "./components/ScreenSaver";
import { SettingsModal, SettingsTab } from "./components/SettingsModal";
import { StartupSplash } from "./components/StartupSplash";
import { StatusBar } from "./components/StatusBar";
import { TopShelf } from "./components/TopShelf";
import { useIdleTimer } from "./hooks/useIdleTimer";
import { useNavigation } from "./hooks/useNavigation";
import {
  addApp,
  applyAppOrderAndVisibility,
  casaosAppAction,
  checkForUpdate,
  checkSystemStatus,
  closeRunningApp,
  deleteApp,
  focusRunningApp,
  getApps,
  getAudioState,
  getCasaosOverview,
  getJellyfinShelf,
  getMediaPipeline,
  getRecentApps,
  getRemoteStatus,
  getRunningApps,
  getSettings,
  getSystemInsights,
  installUpdate,
  isTauriRuntime,
  launchApp,
  launchCasaosUi,
  lowerOverlayWindow,
  recordRecentApp,
  removeRecentApp,
  saveSettings,
  setAudioVolume,
  syncRemoteServer,
  toggleAudioMute,
  toggleFullscreen,
} from "./lib/tauri";
import { configureUiSounds, playUiSound } from "./lib/sound";
import { t } from "./lib/i18n";
import {
  ActiveSurface,
  AddModalTab,
  AppEntry,
  AppSettings,
  AudioState,
  CasaAppAction,
  CasaAppItem,
  CasaOverview,
  DEFAULT_SETTINGS,
  FocusZone,
  GlobalActionEvent,
  GridColumnsMode,
  JellyfinMediaItem,
  JellyfinShelfData,
  LaunchTransitionState,
  MediaNotificationEvent,
  MediaPipelineSnapshot,
  NewAppInput,
  RecentAppEntry,
  RemoteCommandPayload,
  RemoteServerStatus,
  RunningAppEntry,
  SystemInsights,
  SystemStatus,
  UpdateInfo,
  UpdateProgressEvent,
} from "./types";

function computeAutoColumns(width: number): number {
  if (width >= 1280) return 4;
  if (width >= 640) return 3;
  return 2;
}

function resolveColumns(mode: GridColumnsMode, width: number): number {
  const requestedCols =
    mode === "3"
      ? 3
      : mode === "4"
        ? 4
        : mode === "5"
          ? 5
          : computeAutoColumns(width);
  if (width < 640) return 2;
  if (width < 1024) return Math.min(3, requestedCols);
  return requestedCols;
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function findCardRect(
  appId: string
): LaunchTransitionState["originRect"] {
  if (typeof document === "undefined") return null;
  const escaped =
    typeof CSS !== "undefined" && typeof CSS.escape === "function"
      ? CSS.escape(appId)
      : appId.replace(/"/g, '\\"');
  const el = document.querySelector<HTMLElement>(
    `[data-app-card-id="${escaped}"]`
  );
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  return {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
  };
}

type SplashPhase = "booting" | "exiting" | "done";

const INITIAL_LAUNCH_STATE: LaunchTransitionState = {
  phase: "idle",
  app: null,
  originRect: null,
  error: null,
};

export const App: React.FC = () => {
  const [apps, setApps] = useState<AppEntry[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [focusedIndex, setFocusedIndex] = useState(0);
  const [focusZone, setFocusZone] = useState<FocusZone>("grid");
  const [topbarIndex, setTopbarIndex] = useState(0);
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== "undefined" ? window.innerWidth : 1280
  );

  const [splashPhase, setSplashPhase] = useState<SplashPhase>("booting");
  const [splashKey, setSplashKey] = useState(0);

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [modalInitialTab, setModalInitialTab] = useState<AddModalTab>("store");
  const [modalInitialSearchQuery, setModalInitialSearchQuery] = useState("");
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isCasaosOpen, setIsCasaosOpen] = useState(false);
  const [isMediaModalOpen, setIsMediaModalOpen] = useState(false);
  const [isControlCenterOpen, setIsControlCenterOpen] = useState(false);
  const [mediaPipeline, setMediaPipeline] =
    useState<MediaPipelineSnapshot | null>(null);
  const [mediaPipelineLoading, setMediaPipelineLoading] = useState(false);
  const [isSwitcherOpen, setIsSwitcherOpen] = useState(false);
  const [isScreenSaverOpen, setIsScreenSaverOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] =
    useState<SettingsTab>("wallpaper");
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [updateChecking, setUpdateChecking] = useState(false);

  // v1.1 Global Volume HUD, Zoom notice & Running Apps state
  const [globalAudio, setGlobalAudio] = useState<AudioState | null>(null);
  const [volumeHudVisible, setVolumeHudVisible] = useState(false);
  const [zoomNotice, setZoomNotice] = useState<number | null>(null);
  const [runningApps, setRunningApps] = useState<RunningAppEntry[]>([]);
  const volumeHudTimerRef = useRef<number | null>(null);
  const zoomNoticeTimerRef = useRef<number | null>(null);
  const [updateInstalling, setUpdateInstalling] = useState(false);
  const [updateProgress, setUpdateProgress] =
    useState<UpdateProgressEvent | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [jellyfinShelf, setJellyfinShelf] = useState<JellyfinShelfData | null>(
    null
  );
  const [remoteStatus, setRemoteStatus] = useState<RemoteServerStatus | null>(
    null
  );
  const [isOnboardingOpen, setIsOnboardingOpen] = useState(false);
  const [casaosSortByRam, setCasaosSortByRam] = useState(false);
  const [ramWarning, setRamWarning] = useState<{
    percent: number;
    usedMb: number;
    totalMb: number;
  } | null>(null);
  const lastRamWarnAtRef = useRef(0);

  const [casaosOverview, setCasaosOverview] = useState<CasaOverview | null>(
    null
  );
  const [casaosLoading, setCasaosLoading] = useState(false);
  const [casaosActionInFlight, setCasaosActionInFlight] = useState<
    Record<string, CasaAppAction | undefined>
  >({});

  const [recentApps, setRecentApps] = useState<RecentAppEntry[]>(() =>
    getRecentApps()
  );
  const [insights, setInsights] = useState<SystemInsights | null>(null);
  const [insightsLoading, setInsightsLoading] = useState(false);
  const [launchState, setLaunchState] =
    useState<LaunchTransitionState>(INITIAL_LAUNCH_STATE);

  const [status, setStatus] = useState<SystemStatus>({
    network_online: true,
    casaos_online: false,
    config_path: "",
  });
  const [toast, setToast] = useState<{
    message: string;
    isError?: boolean;
  } | null>(null);

  const modalOverlayRef = useRef<HTMLDivElement>(null);
  const casaosOverlayRef = useRef<HTMLDivElement>(null);
  const switcherOverlayRef = useRef<HTMLDivElement>(null);
  const controlCenterOverlayRef = useRef<HTMLDivElement>(null);
  const isCasaosOpenRef = useRef(isCasaosOpen);
  isCasaosOpenRef.current = isCasaosOpen;

  const launchPressTimerRef = useRef<number | null>(null);
  const launchInvokeTimerRef = useRef<number | null>(null);
  const launchExpandTimerRef = useRef<number | null>(null);
  const launchSettleTimerRef = useRef<number | null>(null);
  const launchReturnTimerRef = useRef<number | null>(null);
  const windowBlurredRef = useRef(false);
  const returningStartedRef = useRef(false);
  const launchSeqRef = useRef(0);

  const showToast = useCallback((message: string, isError = false) => {
    setToast({ message, isError });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(id);
  }, [toast]);

  useEffect(() => {
    let rafId: number | null = null;
    const onResize = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        setViewportWidth(window.innerWidth);
      });
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, []);

  // Keep focusZone valid if Top Shelf is toggled off
  useEffect(() => {
    if (!settings.show_top_shelf && focusZone === "topshelf") {
      setFocusZone("grid");
    }
  }, [settings.show_top_shelf, focusZone]);

  // Load apps and settings on mount
  useEffect(() => {
    let active = true;
    const appsPromise = getApps()
      .then((list) => {
        if (active) setApps(list);
      })
      .catch((err) => showToast(`Errore caricamento apps.json: ${err}`, true));

    const settingsPromise = getSettings()
      .then((loaded) => {
        if (!active) return;
        setSettings(loaded);
        if (!loaded.startup_animation) {
          setSplashPhase("done");
        }
        if (!loaded.onboarding_completed) {
          setIsOnboardingOpen(true);
        }
      })
      .catch(() => {});

    Promise.allSettled([appsPromise, settingsPromise]).finally(() => {
      if (active) setLoading(false);
    });

    return () => {
      active = false;
    };
  }, [showToast]);

  const visibleApps = useMemo(
    () =>
      applyAppOrderAndVisibility(
        apps,
        settings.app_order,
        settings.hidden_app_ids
      ),
    [apps, settings.app_order, settings.hidden_app_ids]
  );

  // Clamp focusedIndex whenever visibleApps.length changes so hiding apps never strands focus out-of-bounds
  useEffect(() => {
    setFocusedIndex((prev) => Math.max(0, Math.min(prev, visibleApps.length)));
  }, [visibleApps.length]);

  const refreshInsights = useCallback(async () => {
    setInsightsLoading(true);
    try {
      const next = await getSystemInsights();
      setInsights(next);
    } catch {
      // Non-fatal telemetry error
    } finally {
      setInsightsLoading(false);
    }
  }, []);

  const refreshCasaosOverview = useCallback(async () => {
    setCasaosLoading(true);
    try {
      const next = await getCasaosOverview();
      setCasaosOverview(next);
    } catch (err) {
      showToast(`Errore caricamento CasaOS: ${String(err)}`, true);
    } finally {
      setCasaosLoading(false);
    }
  }, [showToast]);

  // Visibility-aware background SystemStatus polling
  useEffect(() => {
    let active = true;
    let timerId: number | null = null;
    const intervalMs = Math.max(5, settings.status_poll_interval_secs) * 1000;

    const pollStatus = () => {
      if (!active || document.visibilityState !== "visible") return;
      checkSystemStatus()
        .then((res) => {
          if (active) setStatus(res);
        })
        .catch(() => {});
    };

    const startPolling = () => {
      if (timerId !== null) window.clearInterval(timerId);
      if (document.visibilityState !== "visible") {
        timerId = null;
        return;
      }
      pollStatus();
      timerId = window.setInterval(pollStatus, intervalMs);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState !== "visible") {
        if (timerId !== null) {
          window.clearInterval(timerId);
          timerId = null;
        }
      } else {
        startPolling();
      }
    };

    startPolling();
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      active = false;
      if (timerId !== null) window.clearInterval(timerId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [
    settings.status_poll_interval_secs,
    settings.casaos_host,
    settings.casaos_port,
    settings.casaos_use_https,
  ]);

  // Visibility-aware CasaOS overview polling ONLY while CasaOSScreen is open
  useEffect(() => {
    if (!isCasaosOpen) {
      return;
    }

    let active = true;
    let timerId: number | null = null;
    const intervalMs =
      Math.max(5, settings.casaos_refresh_interval_secs) * 1000;

    const pollCasaos = () => {
      if (!active || document.visibilityState !== "visible") return;
      setCasaosLoading(true);
      getCasaosOverview()
        .then((next) => {
          if (active) setCasaosOverview(next);
        })
        .catch(() => {})
        .finally(() => {
          if (active) setCasaosLoading(false);
        });
    };

    const startPolling = () => {
      if (timerId !== null) window.clearInterval(timerId);
      if (document.visibilityState !== "visible") {
        timerId = null;
        return;
      }
      pollCasaos();
      timerId = window.setInterval(pollCasaos, intervalMs);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState !== "visible") {
        if (timerId !== null) {
          window.clearInterval(timerId);
          timerId = null;
        }
      } else {
        startPolling();
      }
    };

    startPolling();
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      active = false;
      if (timerId !== null) window.clearInterval(timerId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [
    isCasaosOpen,
    settings.casaos_refresh_interval_secs,
    settings.casaos_host,
    settings.casaos_port,
    settings.casaos_use_https,
    settings.casaos_username,
    settings.casaos_password,
    settings.casaos_token,
  ]);

  // Visibility-aware SystemInsights telemetry polling ONLY while ControlCenter or ScreenSaver is open
  useEffect(() => {
    if (!isControlCenterOpen && !isScreenSaverOpen) {
      return;
    }

    let active = true;
    let timerId: number | null = null;
    const intervalMs = Math.max(2, settings.telemetry_interval_secs) * 1000;

    const pollTelemetry = () => {
      if (!active || document.hidden) return;
      void refreshInsights();
    };

    const startPolling = () => {
      if (timerId !== null) window.clearInterval(timerId);
      if (document.hidden) {
        timerId = null;
        return;
      }
      pollTelemetry();
      timerId = window.setInterval(pollTelemetry, intervalMs);
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        if (timerId !== null) {
          window.clearInterval(timerId);
          timerId = null;
        }
      } else {
        startPolling();
      }
    };

    startPolling();
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      active = false;
      if (timerId !== null) window.clearInterval(timerId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [
    isControlCenterOpen,
    isScreenSaverOpen,
    settings.telemetry_interval_secs,
    refreshInsights,
  ]);

  const refreshMediaPipeline = useCallback(async (force = false) => {
    setMediaPipelineLoading(true);
    try {
      const next = await getMediaPipeline(force);
      setMediaPipeline(next);
    } catch {
      // Non-fatal media pipeline error
    } finally {
      setMediaPipelineLoading(false);
    }
  }, []);

  // Visibility-aware light polling for Transmission (:9091) & Seerr (:5055)
  useEffect(() => {
    const enabled = settings.transmission_enabled || settings.seerr_enabled;
    const needed =
      enabled &&
      (settings.show_media_widget || isMediaModalOpen || isScreenSaverOpen);
    if (!needed) {
      if (!enabled) setMediaPipeline(null);
      return;
    }

    let active = true;
    let timerId: number | null = null;
    const intervalMs = isMediaModalOpen ? 8000 : 18000;

    const poll = () => {
      if (!active || document.hidden) return;
      void refreshMediaPipeline(false);
    };

    const startPolling = () => {
      if (timerId !== null) window.clearInterval(timerId);
      if (document.hidden) {
        timerId = null;
        return;
      }
      poll();
      timerId = window.setInterval(poll, intervalMs);
    };

    const onVis = () => {
      if (document.hidden) {
        if (timerId !== null) {
          window.clearInterval(timerId);
          timerId = null;
        }
      } else {
        startPolling();
      }
    };

    startPolling();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      active = false;
      if (timerId !== null) window.clearInterval(timerId);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [
    settings.transmission_enabled,
    settings.seerr_enabled,
    settings.show_media_widget,
    settings.transmission_url,
    settings.seerr_url,
    settings.seerr_api_key,
    isMediaModalOpen,
    isScreenSaverOpen,
    refreshMediaPipeline,
  ]);

  // Listen to background Transmission / Seerr notifications & instant Phone Remote pipeline updates
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlistenNotif: (() => void) | null = null;
    let unlistenSnap: (() => void) | null = null;
    let cancelled = false;
    import("@tauri-apps/api/event")
      .then(async ({ listen }) => {
        const u1 = await listen<MediaNotificationEvent>(
          "hometv://media-notification",
          (ev) => {
            if (cancelled) return;
            const p = ev.payload;
            showToast(`${p.title} · ${p.subtitle}`);
            playUiSound("select");
            void refreshMediaPipeline(true);
          }
        );
        const u2 = await listen<MediaPipelineSnapshot>(
          "hometv://media-pipeline-updated",
          (ev) => {
            if (cancelled) return;
            setMediaPipeline(ev.payload);
          }
        );
        if (cancelled) {
          u1();
          u2();
        } else {
          unlistenNotif = u1;
          unlistenSnap = u2;
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      unlistenNotif?.();
      unlistenSnap?.();
    };
  }, [showToast, refreshMediaPipeline]);

  // One-shot telemetry fetch when AppSwitcher opens (zero idle polling)
  useEffect(() => {
    if (isSwitcherOpen) {
      void refreshInsights();
    }
  }, [isSwitcherOpen, refreshInsights]);

  const clearLaunchTimers = useCallback(() => {
    if (launchPressTimerRef.current !== null) {
      window.clearTimeout(launchPressTimerRef.current);
      launchPressTimerRef.current = null;
    }
    if (launchInvokeTimerRef.current !== null) {
      window.clearTimeout(launchInvokeTimerRef.current);
      launchInvokeTimerRef.current = null;
    }
    if (launchExpandTimerRef.current !== null) {
      window.clearTimeout(launchExpandTimerRef.current);
      launchExpandTimerRef.current = null;
    }
    if (launchSettleTimerRef.current !== null) {
      window.clearTimeout(launchSettleTimerRef.current);
      launchSettleTimerRef.current = null;
    }
    if (launchReturnTimerRef.current !== null) {
      window.clearTimeout(launchReturnTimerRef.current);
      launchReturnTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => clearLaunchTimers();
  }, [clearLaunchTimers]);

  const startReturnTransition = useCallback(() => {
    if (returningStartedRef.current) return;
    returningStartedRef.current = true;

    if (launchPressTimerRef.current !== null) {
      window.clearTimeout(launchPressTimerRef.current);
      launchPressTimerRef.current = null;
    }
    if (launchInvokeTimerRef.current !== null) {
      window.clearTimeout(launchInvokeTimerRef.current);
      launchInvokeTimerRef.current = null;
    }
    if (launchExpandTimerRef.current !== null) {
      window.clearTimeout(launchExpandTimerRef.current);
      launchExpandTimerRef.current = null;
    }
    if (launchSettleTimerRef.current !== null) {
      window.clearTimeout(launchSettleTimerRef.current);
      launchSettleTimerRef.current = null;
    }

    setLaunchState((prev) =>
      prev.phase === "idle" ? prev : { ...prev, phase: "returning" }
    );

    launchReturnTimerRef.current = window.setTimeout(() => {
      launchReturnTimerRef.current = null;
      setLaunchState(INITIAL_LAUNCH_STATE);
    }, 300);
  }, []);

  const dismissLaunchTransition = useCallback(() => {
    if (launchState.phase === "idle") return;
    if (launchState.phase === "pressing") {
      launchSeqRef.current += 1;
      clearLaunchTimers();
      setLaunchState(INITIAL_LAUNCH_STATE);
      return;
    }
    startReturnTransition();
  }, [launchState.phase, clearLaunchTimers, startReturnTransition]);

  // Recovery listeners during active_external launch phase
  useEffect(() => {
    if (launchState.phase !== "active_external" || !launchState.app) {
      return;
    }

    const activeAppId = launchState.app.id;

    const onWindowBlur = () => {
      windowBlurredRef.current = true;
    };

    const onWindowFocus = () => {
      if (windowBlurredRef.current) {
        startReturnTransition();
      }
    };

    window.addEventListener("blur", onWindowBlur);
    window.addEventListener("focus", onWindowFocus);

    // Safety settle timer if the launched app didn't steal focus (e.g. browser preview tab)
    launchSettleTimerRef.current = window.setTimeout(() => {
      launchSettleTimerRef.current = null;
      if (!windowBlurredRef.current) {
        startReturnTransition();
      }
    }, 1300);

    let disposed = false;
    let unlistenFn: (() => void) | null = null;

    if (isTauriRuntime()) {
      import("@tauri-apps/api/event")
        .then(({ listen }) =>
          listen<{ appId?: string }>("hometv://app-exited", (event) => {
            if (disposed) return;
            if (!event.payload?.appId || event.payload.appId === activeAppId) {
              startReturnTransition();
            }
          })
        )
        .then((unlisten) => {
          if (disposed) {
            unlisten();
          } else {
            unlistenFn = unlisten;
          }
        })
        .catch(() => {});
    }

    return () => {
      disposed = true;
      window.removeEventListener("blur", onWindowBlur);
      window.removeEventListener("focus", onWindowFocus);
      if (launchSettleTimerRef.current !== null) {
        window.clearTimeout(launchSettleTimerRef.current);
        launchSettleTimerRef.current = null;
      }
      if (unlistenFn) {
        unlistenFn();
      }
    };
  }, [launchState.phase, launchState.app, startReturnTransition]);

  // Centralized surface priority stack (covers both booting & exiting splash phases)
  const activeSurface: ActiveSurface =
    splashPhase !== "done"
      ? "splash"
      : isScreenSaverOpen
        ? "screensaver"
        : launchState.phase !== "idle"
          ? "launch"
          : isAddModalOpen ||
              isSettingsOpen ||
              isOnboardingOpen ||
              isMediaModalOpen
            ? "modal"
            : isCasaosOpen
              ? "casaos"
              : isSwitcherOpen
                ? "switcher"
                : isControlCenterOpen
                  ? "control_center"
                  : "launcher";

  const activeOverlayRef =
    activeSurface === "modal"
      ? modalOverlayRef
      : activeSurface === "casaos"
        ? casaosOverlayRef
        : activeSurface === "switcher"
          ? switcherOverlayRef
          : activeSurface === "control_center"
            ? controlCenterOverlayRef
            : undefined;

  const { resetIdle } = useIdleTimer({
    enabled:
      settings.screensaver_enabled &&
      activeSurface === "launcher" &&
      !loading,
    idleMinutes: settings.screensaver_idle_minutes,
    onIdle: () => {
      setIsControlCenterOpen(false);
      setIsSwitcherOpen(false);
      setIsCasaosOpen(false);
      setIsScreenSaverOpen(true);
    },
  });

  const handleDismissScreenSaver = useCallback(() => {
    setIsScreenSaverOpen(false);
    resetIdle();
  }, [resetIdle]);

  const handleSettingsChange = useCallback(
    async (next: AppSettings) => {
      const casaosChanged =
        next.casaos_port !== settings.casaos_port ||
        next.casaos_host !== settings.casaos_host ||
        next.casaos_use_https !== settings.casaos_use_https ||
        next.casaos_username !== settings.casaos_username ||
        next.casaos_password !== settings.casaos_password ||
        next.casaos_token !== settings.casaos_token;
      setSettings(next);
      try {
        const saved = await saveSettings(next);
        setSettings(saved);
        if (casaosChanged) {
          void checkSystemStatus().then(setStatus).catch(() => {});
          if (isControlCenterOpen || isScreenSaverOpen || isSwitcherOpen) {
            void refreshInsights();
          }
          if (isCasaosOpenRef.current) {
            void refreshCasaosOverview();
          }
        }
      } catch (err) {
        showToast(`Errore salvataggio impostazioni: ${err}`, true);
      }
    },
    [
      settings.casaos_port,
      settings.casaos_host,
      settings.casaos_use_https,
      settings.casaos_username,
      settings.casaos_password,
      settings.casaos_token,
      isControlCenterOpen,
      isScreenSaverOpen,
      isSwitcherOpen,
      refreshInsights,
      refreshCasaosOverview,
      showToast,
    ]
  );

  const handleAppsRestored = useCallback(
    (restoredApps: AppEntry[], restoredSettings: AppSettings) => {
      setApps(restoredApps);
      setSettings(restoredSettings);
      const nextVisible = applyAppOrderAndVisibility(
        restoredApps,
        restoredSettings.app_order,
        restoredSettings.hidden_app_ids
      );
      setFocusedIndex((prev) => Math.max(0, Math.min(prev, nextVisible.length)));
    },
    []
  );

  const handleReplayStartup = useCallback(() => {
    setIsSettingsOpen(false);
    setIsCasaosOpen(false);
    setIsControlCenterOpen(false);
    setIsSwitcherOpen(false);
    setSplashKey((k) => k + 1);
    setSplashPhase("booting");
  }, []);

  const openModalOnTab = useCallback((tab: AddModalTab, query = "") => {
    setIsSettingsOpen(false);
    setIsCasaosOpen(false);
    setIsControlCenterOpen(false);
    setIsSwitcherOpen(false);
    setModalInitialTab(tab);
    setModalInitialSearchQuery(query);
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

  const handleOpenStoreWithQuery = useCallback(
    (query: string) => {
      openModalOnTab("store", query);
    },
    [openModalOnTab]
  );

  const handleOpenSettings = useCallback(() => {
    setIsAddModalOpen(false);
    setIsCasaosOpen(false);
    setIsControlCenterOpen(false);
    setIsSwitcherOpen(false);
    setSettingsInitialTab("wallpaper");
    setIsSettingsOpen(true);
  }, []);

  const handleOpenUpdateSettings = useCallback(() => {
    setIsAddModalOpen(false);
    setIsCasaosOpen(false);
    setIsControlCenterOpen(false);
    setIsSwitcherOpen(false);
    setSettingsInitialTab("system");
    setIsSettingsOpen(true);
  }, []);

  const handleOpenServicesSettings = useCallback(() => {
    setIsAddModalOpen(false);
    setIsCasaosOpen(false);
    setIsControlCenterOpen(false);
    setIsSwitcherOpen(false);
    setIsMediaModalOpen(false);
    setSettingsInitialTab("casaos");
    setIsSettingsOpen(true);
  }, []);

  const handleCheckForUpdate = useCallback(
    async (force = true, notifyIfCurrent = false) => {
      if (updateChecking || updateInstalling) return;
      setUpdateChecking(true);
      setUpdateError(null);
      try {
        const info = await checkForUpdate(force);
        setUpdateInfo(info);
        if (info.update_available) {
          showToast(
            `Aggiornamento HomeTV v${info.latest_version} disponibile nelle Impostazioni`
          );
        } else if (notifyIfCurrent) {
          showToast(`HomeTV è già aggiornato (v${info.current_version})`);
        }
      } catch (err) {
        const msg = String(err);
        setUpdateError(msg);
        if (notifyIfCurrent) {
          showToast(msg, true);
        }
      } finally {
        setUpdateChecking(false);
      }
    },
    [updateChecking, updateInstalling, showToast]
  );

  const handleInstallUpdate = useCallback(async () => {
    if (updateInstalling) return;
    setUpdateInstalling(true);
    setUpdateError(null);
    setUpdateProgress({
      stage: "downloading",
      downloaded_bytes: 0,
      total_bytes: updateInfo?.asset_size_bytes ?? 0,
      percent: 0,
      message: "Avvio download aggiornamento...",
    });
    try {
      const res = await installUpdate();
      showToast(res.message);
    } catch (err) {
      const msg = String(err);
      setUpdateError(msg);
      setUpdateProgress(null);
      setUpdateInstalling(false);
      showToast(msg, true);
    }
  }, [updateInstalling, updateInfo?.asset_size_bytes, showToast]);

  // Listen to Tauri updater progress events (zero overhead outside Tauri)
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | null = null;
    let active = true;
    import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<UpdateProgressEvent>("hometv://update-progress", (ev) => {
          if (!active) return;
          setUpdateProgress(ev.payload);
          if (ev.payload.stage === "error") {
            setUpdateError(ev.payload.message);
            setUpdateInstalling(false);
          }
        })
      )
      .then((fn) => {
        if (active) {
          unlisten = fn;
        } else {
          fn();
        }
      })
      .catch(() => {});
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  // Lightweight startup update check (delayed 4.5s off boot path + every 6h)
  useEffect(() => {
    if (!settings.auto_check_updates) return;
    const startupTimer = window.setTimeout(() => {
      void handleCheckForUpdate(false, false);
    }, 4500);
    const periodicTimer = window.setInterval(
      () => {
        void handleCheckForUpdate(false, false);
      },
      6 * 60 * 60 * 1000
    );
    return () => {
      window.clearTimeout(startupTimer);
      window.clearInterval(periodicTimer);
    };
  }, [settings.auto_check_updates]);

  const handleOpenCasaos = useCallback((sortByRam = false) => {
    setIsAddModalOpen(false);
    setIsSettingsOpen(false);
    setIsControlCenterOpen(false);
    setIsSwitcherOpen(false);
    setCasaosSortByRam(sortByRam);
    setIsCasaosOpen(true);
  }, []);

  // Configure zero-asset Web Audio tvOS sounds whenever settings change
  useEffect(() => {
    configureUiSounds(settings.ui_sounds_enabled, settings.ui_sounds_volume);
  }, [settings.ui_sounds_enabled, settings.ui_sounds_volume]);

  // Subtle tvOS focus sound on navigation changes
  const firstFocusMountRef = useRef(true);
  useEffect(() => {
    if (firstFocusMountRef.current) {
      firstFocusMountRef.current = false;
      return;
    }
    if (splashPhase === "done") {
      playUiSound("focus");
    }
  }, [focusedIndex, topbarIndex, focusZone, splashPhase]);

  // Sync LAN Smartphone Remote server whenever remote settings change
  useEffect(() => {
    syncRemoteServer()
      .then(setRemoteStatus)
      .catch(() => {
        void getRemoteStatus().then(setRemoteStatus).catch(() => {});
      });
  }, [settings.remote_enabled, settings.remote_port, settings.remote_pin]);

  // Lazy-fetch Dynamic Jellyfin Top Shelf only when Jellyfin is enabled
  const refreshJellyfinShelf = useCallback(
    (force = false) => {
      if (!settings.jellyfin_enabled) {
        setJellyfinShelf(null);
        return;
      }
      void getJellyfinShelf(force)
        .then(setJellyfinShelf)
        .catch(() => {});
    },
    [
      settings.jellyfin_enabled,
      settings.jellyfin_url,
      settings.jellyfin_api_key,
      settings.jellyfin_user_id,
    ]
  );

  useEffect(() => {
    refreshJellyfinShelf(false);
  }, [refreshJellyfinShelf]);

  // Low-RAM Watchdog (~3 GB PC protection): checks insights passively with 5-min cooldown
  useEffect(() => {
    if (!settings.ram_watchdog_enabled || !insights) {
      setRamWarning(null);
      return;
    }
    if (insights.ram_percent >= settings.ram_watchdog_threshold) {
      const now = Date.now();
      if (now - lastRamWarnAtRef.current > 5 * 60 * 1000) {
        lastRamWarnAtRef.current = now;
        playUiSound("alert");
      }
      setRamWarning({
        percent: Math.round(insights.ram_percent),
        usedMb: insights.ram_used_mb,
        totalMb: insights.ram_total_mb,
      });
    } else if (insights.ram_percent < settings.ram_watchdog_threshold - 5) {
      setRamWarning(null);
    }
  }, [
    insights,
    settings.ram_watchdog_enabled,
    settings.ram_watchdog_threshold,
  ]);

  const handleLaunchJellyfinItem = useCallback(
    (item: JellyfinMediaItem) => {
      playUiSound("launch");
      const entry: AppEntry = {
        id: `jellyfin-${item.id}`,
        name: item.title,
        description: item.subtitle,
        icon: "jellyfin",
        type: "kiosk_url",
        target: item.play_url,
        accent: "#00A4DC",
      };
      void launchApp(entry)
        .then((msg) => showToast(msg))
        .catch((err) => showToast(String(err), true));
    },
    [showToast]
  );

  const handleCloseCasaos = useCallback(() => {
    setIsCasaosOpen(false);
  }, []);

  const handleOpenSearch = useCallback(() => {
    setIsAddModalOpen(false);
    setIsSettingsOpen(false);
    setIsCasaosOpen(false);
    setIsControlCenterOpen(false);
    setIsSwitcherOpen(true);
  }, []);

  const handleOpenControlCenter = useCallback(() => {
    setIsAddModalOpen(false);
    setIsSettingsOpen(false);
    setIsCasaosOpen(false);
    setIsSwitcherOpen(false);
    setIsControlCenterOpen(true);
  }, []);

  const handleOpenScreenSaver = useCallback(() => {
    setIsAddModalOpen(false);
    setIsSettingsOpen(false);
    setIsCasaosOpen(false);
    setIsControlCenterOpen(false);
    setIsSwitcherOpen(false);
    setIsScreenSaverOpen(true);
  }, []);

  const handleCasaosAppAction = useCallback(
    async (app: CasaAppItem, action: CasaAppAction) => {
      if (casaosActionInFlight[app.id]) return;
      setCasaosActionInFlight((prev) => ({ ...prev, [app.id]: action }));
      try {
        const res = await casaosAppAction(app.id, action, app.is_compose);
        showToast(res.message, !res.success);
        await Promise.allSettled([
          refreshCasaosOverview(),
          checkSystemStatus().then(setStatus),
          refreshInsights(),
        ]);
      } catch (err) {
        showToast(String(err), true);
      } finally {
        setCasaosActionInFlight((prev) => {
          const next = { ...prev };
          delete next[app.id];
          return next;
        });
      }
    },
    [
      casaosActionInFlight,
      refreshCasaosOverview,
      refreshInsights,
      showToast,
    ]
  );

  const handleLaunchCasaosUi = useCallback(async () => {
    try {
      const msg = await launchCasaosUi();
      showToast(msg);
    } catch (err) {
      showToast(String(err), true);
    }
  }, [showToast]);

  const effectiveCssWidth = useMemo(
    () => Math.round(viewportWidth / ((settings.ui_zoom || 100) / 100)),
    [viewportWidth, settings.ui_zoom]
  );
  const columns = resolveColumns(settings.grid_columns, effectiveCssWidth);
  const totalItems = visibleApps.length + 1;
  const isAddTileFocused = focusedIndex === visibleApps.length;
  const selectedApp = !isAddTileFocused
    ? visibleApps[focusedIndex] ?? null
    : null;

  const handleLaunch = useCallback(
    async (entry: AppEntry) => {
      setRecentApps(recordRecentApp(entry.id));

      const useTransition =
        settings.animations_enabled &&
        settings.launch_transition &&
        !prefersReducedMotion();

      if (!useTransition) {
        try {
          const msg = await launchApp(entry);
          showToast(msg);
        } catch (err) {
          showToast(String(err), true);
        }
        return;
      }

      if (launchState.phase !== "idle") return;

      clearLaunchTimers();
      launchSeqRef.current += 1;
      const seq = launchSeqRef.current;
      windowBlurredRef.current = false;
      returningStartedRef.current = false;

      const originRect = findCardRect(entry.id);
      setLaunchState({
        phase: "pressing",
        app: entry,
        originRect,
        error: null,
      });

      let launchFinished = false;
      let launchFailed = false;
      let expandFinished = false;

      const tryEnterActiveExternal = () => {
        if (launchSeqRef.current !== seq) return;
        if (!expandFinished || !launchFinished || launchFailed) return;
        setLaunchState((prev) =>
          prev.phase === "expanding"
            ? { ...prev, phase: "active_external" }
            : prev
        );
      };

      launchPressTimerRef.current = window.setTimeout(() => {
        launchPressTimerRef.current = null;
        if (launchSeqRef.current !== seq) return;

        setLaunchState((prev) =>
          prev.phase === "pressing" ? { ...prev, phase: "expanding" } : prev
        );

        launchExpandTimerRef.current = window.setTimeout(() => {
          launchExpandTimerRef.current = null;
          expandFinished = true;
          tryEnterActiveExternal();
        }, 360);

        launchInvokeTimerRef.current = window.setTimeout(() => {
          launchInvokeTimerRef.current = null;
          if (launchSeqRef.current !== seq) return;

          launchApp(entry)
            .then((msg) => {
              if (launchSeqRef.current !== seq) return;
              launchFinished = true;
              showToast(msg);
              tryEnterActiveExternal();
            })
            .catch((err) => {
              if (launchSeqRef.current !== seq) return;
              launchFinished = true;
              launchFailed = true;
              const errMsg = String(err);
              showToast(errMsg, true);
              setLaunchState((prev) => ({ ...prev, error: errMsg }));
              window.setTimeout(() => {
                if (launchSeqRef.current === seq) {
                  startReturnTransition();
                }
              }, 420);
            });
        }, 180);
      }, 80);
    },
    [
      settings.animations_enabled,
      settings.launch_transition,
      launchState.phase,
      clearLaunchTimers,
      startReturnTransition,
      showToast,
    ]
  );

  const handleDelete = useCallback(
    async (entry: AppEntry) => {
      try {
        const updated = await deleteApp(entry.id);
        setApps(updated);
        setRecentApps(removeRecentApp(entry.id));
        const nextVisible = applyAppOrderAndVisibility(
          updated,
          settings.app_order,
          settings.hidden_app_ids
        );
        setFocusedIndex((prev) => Math.min(prev, nextVisible.length));
        showToast(`Rimossa '${entry.name}' da apps.json`);
      } catch (err) {
        showToast(String(err), true);
      }
    },
    [settings.app_order, settings.hidden_app_ids, showToast]
  );

  const handleAddAppManual = useCallback(
    async (input: NewAppInput) => {
      const updated = await addApp(input);
      setApps(updated);
      const nextVisible = applyAppOrderAndVisibility(
        updated,
        settings.app_order,
        settings.hidden_app_ids
      );
      setFocusedIndex(Math.max(0, nextVisible.length - 1));
      setFocusZone("grid");
      showToast(`Aggiunta '${input.name}' a apps.json`);
    },
    [settings.app_order, settings.hidden_app_ids, showToast]
  );

  const handleAppsSynced = useCallback(
    (updated: AppEntry[], message: string, focusLast = false) => {
      setApps(updated);
      if (focusLast && updated.length > 0) {
        const nextVisible = applyAppOrderAndVisibility(
          updated,
          settings.app_order,
          settings.hidden_app_ids
        );
        setFocusedIndex(Math.max(0, nextVisible.length - 1));
        setFocusZone("grid");
      }
      showToast(message);
    },
    [settings.app_order, settings.hidden_app_ids, showToast]
  );

  const handleRemoveRecent = useCallback((appId: string) => {
    setRecentApps(removeRecentApp(appId));
  }, []);

  const handleActivateGrid = useCallback(() => {
    if (isAddTileFocused) {
      handleOpenDefaultAdd();
      return;
    }
    if (selectedApp) {
      void handleLaunch(selectedApp);
    }
  }, [isAddTileFocused, selectedApp, handleLaunch, handleOpenDefaultAdd]);

  const handleActivateTopbar = useCallback(
    (index: number) => {
      switch (index) {
        case 0:
          handleOpenSearch();
          break;
        case 1:
          handleOpenCasaos();
          break;
        case 2:
          handleOpenStore();
          break;
        case 3:
          handleOpenSettings();
          break;
        case 4:
          handleOpenControlCenter();
          break;
      }
    },
    [
      handleOpenSearch,
      handleOpenCasaos,
      handleOpenStore,
      handleOpenSettings,
      handleOpenControlCenter,
    ]
  );

  const handleEscape = useCallback(() => {
    if (launchState.phase !== "idle") {
      dismissLaunchTransition();
    } else if (isSettingsOpen) {
      setIsSettingsOpen(false);
    } else if (isMediaModalOpen) {
      setIsMediaModalOpen(false);
    } else if (isAddModalOpen) {
      setIsAddModalOpen(false);
      setModalInitialSearchQuery("");
    } else if (isCasaosOpen) {
      setIsCasaosOpen(false);
    } else if (isSwitcherOpen) {
      setIsSwitcherOpen(false);
    } else if (isControlCenterOpen) {
      setIsControlCenterOpen(false);
    } else {
      setFocusZone("grid");
      if (focusedIndex !== 0) {
        setFocusedIndex(0);
      }
    }
  }, [
    launchState.phase,
    dismissLaunchTransition,
    isSettingsOpen,
    isMediaModalOpen,
    isAddModalOpen,
    isCasaosOpen,
    isSwitcherOpen,
    isControlCenterOpen,
    focusedIndex,
  ]);

  const handleDeleteFocused = useCallback(() => {
    if (focusZone === "grid" && selectedApp) {
      void handleDelete(selectedApp);
    }
  }, [focusZone, selectedApp, handleDelete]);

  const handleToggleFullscreen = useCallback(() => {
    toggleFullscreen().catch(() => {});
  }, []);

  // Apply persistent UI Zoom (75%..150%) cleanly to root rem scale
  useEffect(() => {
    if (typeof document === "undefined") return;
    const zoom = Math.min(150, Math.max(75, settings.ui_zoom || 100));
    document.documentElement.style.fontSize = `${(zoom / 100) * 16}px`;
    return () => {
      document.documentElement.style.fontSize = "";
    };
  }, [settings.ui_zoom]);

  const refreshRunningApps = useCallback(() => {
    void getRunningApps()
      .then(setRunningApps)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (isControlCenterOpen || isSwitcherOpen) {
      refreshRunningApps();
    }
  }, [isControlCenterOpen, isSwitcherOpen, refreshRunningApps]);

  const scheduleHideVolumeHud = useCallback(() => {
    if (volumeHudTimerRef.current !== null) {
      window.clearTimeout(volumeHudTimerRef.current);
    }
    volumeHudTimerRef.current = window.setTimeout(() => {
      volumeHudTimerRef.current = null;
      setVolumeHudVisible(false);
    }, 2800);
  }, []);

  const showVolumeHud = useCallback(
    (audioState: AudioState) => {
      setGlobalAudio(audioState);
      setVolumeHudVisible(true);
      scheduleHideVolumeHud();
    },
    [scheduleHideVolumeHud]
  );

  const handleVolumeDelta = useCallback(
    (delta: number) => {
      void (async () => {
        try {
          const current = globalAudio ?? (await getAudioState());
          const target = Math.min(
            100,
            Math.max(0, current.volume_percent + delta)
          );
          const next = await setAudioVolume(target);
          showVolumeHud(next);
          playUiSound("focus");
        } catch {
          // ignore on hosts without audio backend
        }
      })();
    },
    [globalAudio, showVolumeHud]
  );

  const handleSetVolume = useCallback(
    (percent: number) => {
      void setAudioVolume(percent)
        .then((next) => showVolumeHud(next))
        .catch(() => {});
    },
    [showVolumeHud]
  );

  const handleToggleMute = useCallback(() => {
    void toggleAudioMute()
      .then((next) => {
        showVolumeHud(next);
        playUiSound("select");
      })
      .catch(() => {});
  }, [showVolumeHud]);

  const handleZoomDelta = useCallback(
    (delta: number | "reset") => {
      const nextZoom =
        delta === "reset"
          ? 100
          : Math.min(150, Math.max(75, (settings.ui_zoom || 100) + delta));
      if (nextZoom === settings.ui_zoom && delta !== "reset") return;
      void handleSettingsChange({ ...settings, ui_zoom: nextZoom });
      setZoomNotice(nextZoom);
      if (zoomNoticeTimerRef.current !== null) {
        window.clearTimeout(zoomNoticeTimerRef.current);
      }
      zoomNoticeTimerRef.current = window.setTimeout(() => {
        zoomNoticeTimerRef.current = null;
        setZoomNotice(null);
      }, 1800);
      playUiSound("focus");
    },
    [settings, handleSettingsChange]
  );

  const handleReturnHome = useCallback(() => {
    setIsSettingsOpen(false);
    setIsMediaModalOpen(false);
    setIsAddModalOpen(false);
    setModalInitialSearchQuery("");
    setIsCasaosOpen(false);
    setIsSwitcherOpen(false);
    setIsControlCenterOpen(false);
    setIsScreenSaverOpen(false);
    setFocusZone("grid");
    setFocusedIndex(0);
    playUiSound("back");
  }, []);

  const handleFocusRunningApp = useCallback(
    (entry: RunningAppEntry) => {
      setIsControlCenterOpen(false);
      setIsSwitcherOpen(false);
      setVolumeHudVisible(false);
      void focusRunningApp(entry.pid, entry.name, entry.app_id)
        .then((msg) => showToast(msg))
        .catch((err) => showToast(String(err), true));
    },
    [showToast]
  );

  const handleCloseRunningApp = useCallback(
    (entry: RunningAppEntry) => {
      void closeRunningApp(entry.pid)
        .then((msg) => {
          showToast(msg);
          refreshRunningApps();
        })
        .catch((err) => showToast(String(err), true));
    },
    [showToast, refreshRunningApps]
  );

  // Listen for LAN Smartphone Web Remote commands
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | null = null;
    let active = true;
    import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<RemoteCommandPayload>("hometv://remote-command", (ev) => {
          if (!active) return;
          const { action, value } = ev.payload;
          const fireKey = (key: string) =>
            window.dispatchEvent(
              new KeyboardEvent("keydown", { key, bubbles: true })
            );
          const syncVolumeHudFromHost = (sound: "focus" | "select") => {
            void getAudioState()
              .then((next) => {
                showVolumeHud(next);
                playUiSound(sound);
              })
              .catch(() => {});
          };
          switch (action) {
            case "nav_up":
              fireKey("ArrowUp");
              break;
            case "nav_down":
              fireKey("ArrowDown");
              break;
            case "nav_left":
              fireKey("ArrowLeft");
              break;
            case "nav_right":
              fireKey("ArrowRight");
              break;
            case "select": {
              playUiSound("select");
              const activeEl = document.activeElement as HTMLElement | null;
              if (
                activeEl &&
                activeEl !== document.body &&
                (activeEl.tagName === "BUTTON" ||
                  activeEl.getAttribute("role") === "tab" ||
                  activeEl.hasAttribute("data-nav-item"))
              ) {
                activeEl.click();
              } else {
                fireKey("Enter");
              }
              break;
            }
            case "back":
              playUiSound("back");
              fireKey("Escape");
              break;
            case "play_pause":
              fireKey(" ");
              break;
            case "volume_up":
            case "volume_down":
              syncVolumeHudFromHost("focus");
              break;
            case "volume_mute":
              syncVolumeHudFromHost("select");
              break;
            case "home":
              playUiSound("back");
              setIsSettingsOpen(false);
              setIsAddModalOpen(false);
              setIsCasaosOpen(false);
              setIsControlCenterOpen(false);
              setIsSwitcherOpen(false);
              setIsScreenSaverOpen(false);
              setFocusZone("grid");
              setFocusedIndex(0);
              break;
            case "open_casaos":
              handleOpenCasaos(false);
              break;
            case "open_screensaver":
              setIsScreenSaverOpen(true);
              break;
            case "open_control_center":
              setIsControlCenterOpen(true);
              break;
            case "open_search":
              setIsSwitcherOpen(true);
              break;
            case "open_settings":
              handleOpenSettings();
              break;
            case "type_text":
              if (
                value &&
                document.activeElement instanceof HTMLInputElement
              ) {
                const input = document.activeElement;
                const setter = Object.getOwnPropertyDescriptor(
                  window.HTMLInputElement.prototype,
                  "value"
                )?.set;
                setter?.call(input, value);
                input.dispatchEvent(new Event("input", { bubbles: true }));
              }
              break;
            case "launch_app":
              if (value) {
                const targetApp = apps.find((a) => a.id === value);
                if (targetApp) {
                  void handleLaunch(targetApp);
                }
              }
              break;
          }
        })
      )
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      })
      .catch(() => {});
    return () => {
      active = false;
      unlisten?.();
    };
  }, [apps, handleLaunch, handleOpenCasaos, handleOpenSettings, showVolumeHud]);

  // Listen for global actions (Openbox shortcuts, Linux gamepad Guide button, Alt+F4 close guard)
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | null = null;
    let cancelled = false;

    import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<GlobalActionEvent>("hometv://global-action", (event) => {
          if (cancelled) return;
          const payload = event.payload;
          refreshRunningApps();
          switch (payload.action) {
            case "home":
              handleReturnHome();
              if (payload.source === "close_guard") {
                showToast(
                  "HomeTV protetto da chiusura accidentale (Alt+F4) · Usa Impostazioni per uscire"
                );
              }
              break;
            case "control_center":
              setIsSettingsOpen(false);
              setIsAddModalOpen(false);
              setIsCasaosOpen(false);
              setIsSwitcherOpen(false);
              setIsScreenSaverOpen(false);
              setIsControlCenterOpen(true);
              playUiSound("select");
              break;
            case "switcher":
              setIsSettingsOpen(false);
              setIsAddModalOpen(false);
              setIsCasaosOpen(false);
              setIsControlCenterOpen(false);
              setIsScreenSaverOpen(false);
              setIsSwitcherOpen(true);
              playUiSound("select");
              break;
            case "volume":
            case "mute":
              if (payload.audio) {
                showVolumeHud(payload.audio);
              } else {
                void getAudioState().then(showVolumeHud).catch(() => {});
              }
              break;
          }
        })
      )
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [handleReturnHome, refreshRunningApps, showToast, showVolumeHud]);

  const handleSplashBeginExit = useCallback(() => {
    setSplashPhase("exiting");
  }, []);

  const handleSplashComplete = useCallback(() => {
    setSplashPhase("done");
  }, []);

  const { gamepadConnected } = useNavigation({
    itemCount: totalItems,
    columns,
    hasTopShelf: settings.show_top_shelf,
    topbarCount: 5,
    focusedIndex,
    setFocusedIndex,
    focusZone,
    setFocusZone,
    topbarIndex,
    setTopbarIndex,
    activeSurface,
    activeOverlayRef,
    casaosRef: casaosOverlayRef,
    onActivateGrid: handleActivateGrid,
    onActivateTopbar: handleActivateTopbar,
    onActivateTopShelf: handleActivateGrid,
    onEscape: handleEscape,
    onOpenAdd: handleOpenDefaultAdd,
    onOpenSearch: handleOpenSearch,
    onOpenCasaos: handleOpenCasaos,
    onCloseCasaos: handleCloseCasaos,
    onOpenControlCenter: handleOpenControlCenter,
    onOpenSettings: handleOpenSettings,
    onOpenScreenSaver: handleOpenScreenSaver,
    onReturnHome: handleReturnHome,
    onVolumeDelta: handleVolumeDelta,
    onToggleMute: handleToggleMute,
    onZoomDelta: handleZoomDelta,
    onDeleteFocused: handleDeleteFocused,
    onToggleFullscreen: handleToggleFullscreen,
    onDismissScreenSaver: handleDismissScreenSaver,
    onGamepadActivity: resetIdle,
  });

  const handleOpenCasaosDefault = useCallback(() => {
    handleOpenCasaos(false);
  }, [handleOpenCasaos]);

  const handleFocusTopbarItem = useCallback((idx: number) => {
    setFocusZone("topbar");
    setTopbarIndex(idx);
  }, []);

  const handleFocusTopShelf = useCallback(() => {
    setFocusZone("topshelf");
  }, []);

  const handleFocusGridIndex = useCallback((index: number) => {
    setFocusZone("grid");
    setFocusedIndex(index);
  }, []);

  const handleActivateGridApp = useCallback(
    (entry: AppEntry) => {
      void handleLaunch(entry);
    },
    [handleLaunch]
  );

  const handleDeleteGridApp = useCallback(
    (entry: AppEntry) => {
      void handleDelete(entry);
    },
    [handleDelete]
  );

  const handleOpenControlCenterFromHud = useCallback(() => {
    setVolumeHudVisible(false);
    handleOpenControlCenter();
  }, [handleOpenControlCenter]);

  const accentOverride =
    settings.accent_mode === "custom" ? settings.custom_accent : undefined;
  const ambientAccent = accentOverride || selectedApp?.accent || "#38BDF8";

  const isLaunchingScaleDown =
    settings.animations_enabled &&
    settings.launch_transition &&
    (launchState.phase === "expanding" ||
      launchState.phase === "active_external");

  const hasModalOrDrawer =
    isControlCenterOpen ||
    isSwitcherOpen ||
    isCasaosOpen ||
    isAddModalOpen ||
    isSettingsOpen ||
    isMediaModalOpen ||
    (isOnboardingOpen && splashPhase === "done") ||
    isScreenSaverOpen;

  const isOnlyControlCenterDrawer =
    isControlCenterOpen &&
    !isSwitcherOpen &&
    !isCasaosOpen &&
    !isAddModalOpen &&
    !isSettingsOpen &&
    !isMediaModalOpen &&
    !(isOnboardingOpen && splashPhase === "done") &&
    !isScreenSaverOpen;

  const showTopRightMediaWidget = Boolean(
    settings.show_media_widget &&
      (settings.transmission_enabled || settings.seerr_enabled)
  );

  const showDockedRamWarning = Boolean(
    ramWarning && !isCasaosOpen && !isScreenSaverOpen && splashPhase === "done"
  );
  const showDockedToast = Boolean(toast && !hasModalOrDrawer);

  return (
    <div
      data-glass={
        settings.reduced_effects ? "performance" : settings.glass_quality
      }
      data-motion={
        !settings.animations_enabled ? "reduced" : settings.animation_intensity
      }
      data-effects={settings.reduced_effects ? "reduced" : "normal"}
      data-density={settings.grid_density}
      className="relative h-screen w-screen flex flex-col overflow-hidden text-white"
    >
      {/* Customizable Wallpaper + Clock Depth Effect Layer */}
      <DepthBackdrop
        accentColor={ambientAccent}
        settings={settings}
        effectiveCssWidth={effectiveCssWidth}
        reducedEffects={settings.reduced_effects}
        animationIntensity={settings.animation_intensity}
        hideHeroClock={showTopRightMediaWidget}
      />

      {/* Main Launcher Shell (scales gently during LaunchTransition) */}
      <div
        className={`relative z-10 flex-1 flex flex-col min-h-0 transition-[transform,opacity] duration-300 ${
          launchState.phase !== "idle" ? "will-change-[transform,opacity]" : ""
        }`}
        style={{
          transform: isLaunchingScaleDown
            ? "scale3d(0.95, 0.95, 1)"
            : "scale3d(1, 1, 1)",
          opacity: isLaunchingScaleDown ? 0.3 : 1,
        }}
      >
        {/* Top Liquid Glass Status Capsule & 5-Pill Navigation */}
        <StatusBar
          status={status}
          gamepadConnected={gamepadConnected}
          effectiveCssWidth={effectiveCssWidth}
          showCompactClock={
            settings.show_clock &&
            (settings.clock_style === "compact" || showTopRightMediaWidget)
          }
          showClock={settings.show_clock}
          showTopShelf={settings.show_top_shelf}
          clock24h={settings.clock_24h}
          language={settings.language}
          casaosOnline={status.casaos_online}
          updateVersion={
            updateInfo?.update_available ? updateInfo.latest_version : null
          }
          onOpenUpdate={handleOpenUpdateSettings}
          activeZone={focusZone}
          topbarIndex={topbarIndex}
          onOpenSearch={handleOpenSearch}
          onOpenCasaos={handleOpenCasaosDefault}
          onOpenStore={handleOpenStore}
          onOpenAdd={handleOpenManualAdd}
          onOpenSettings={handleOpenSettings}
          onOpenControlCenter={handleOpenControlCenter}
          onFocusTopbarItem={handleFocusTopbarItem}
        />

        {/* Top Shelf: Selected App Highlight + Top-Right Expanded Transmission & Seerr Widget */}
        {settings.show_top_shelf && (
          <TopShelf
            selectedApp={selectedApp}
            isAddTileFocused={isAddTileFocused}
            isZoneFocused={focusZone === "topshelf"}
            accentOverride={accentOverride}
            animationsEnabled={settings.animations_enabled}
            reducedEffects={settings.reduced_effects}
            casaosOnline={status.casaos_online}
            language={settings.language}
            jellyfinShelf={jellyfinShelf}
            rightWidget={
              showTopRightMediaWidget ? (
                <HomeMediaWidget
                  snapshot={mediaPipeline}
                  transmissionEnabled={settings.transmission_enabled}
                  seerrEnabled={settings.seerr_enabled}
                  language={settings.language}
                  onRefresh={() => void refreshMediaPipeline(true)}
                  onOpenFullModal={() => {
                    playUiSound("select");
                    setIsMediaModalOpen(true);
                    void refreshMediaPipeline(true);
                  }}
                  onOpenConnectSetup={handleOpenServicesSettings}
                  onNotify={showToast}
                />
              ) : null
            }
            onFocusZone={handleFocusTopShelf}
            onLaunchSelected={handleActivateGrid}
            onLaunchJellyfinItem={handleLaunchJellyfinItem}
            onOpenAddModal={handleOpenDefaultAdd}
            onOpenCasaos={handleOpenCasaosDefault}
          />
        )}

        {/* Bottom Grid of 16:9 Liquid Glass Cards */}
        <main
          aria-label="Applicazioni"
          className={`relative z-20 flex-1 overflow-y-auto tv-scroll tv-grid-scrollport ${
            settings.show_top_shelf ? "pt-6" : "pt-8"
          }`}
        >
          <div
            className="grid tv-grid"
            style={{
              gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
            }}
          >
            {visibleApps.map((app, index) => (
              <AppCard
                key={app.id}
                app={app}
                index={index}
                isFocused={focusZone === "grid" && focusedIndex === index}
                showLabel={settings.show_card_labels}
                accentOverride={accentOverride}
                animationsEnabled={settings.animations_enabled}
                animationIntensity={settings.animation_intensity}
                reducedEffects={settings.reduced_effects}
                parallaxTilt={settings.card_parallax_tilt}
                onFocusIndex={handleFocusGridIndex}
                onActivateApp={handleActivateGridApp}
                onDelete={handleDeleteGridApp}
              />
            ))}

            <AddAppCard
              index={visibleApps.length}
              isFocused={focusZone === "grid" && isAddTileFocused}
              showLabel={settings.show_card_labels}
              label={t(settings.language, "addApp")}
              animationsEnabled={settings.animations_enabled}
              animationIntensity={settings.animation_intensity}
              reducedEffects={settings.reduced_effects}
              onFocusIndex={handleFocusGridIndex}
              onActivate={handleOpenDefaultAdd}
            />
          </div>
        </main>

        {/* Docked Non-Overlapping Alert & Toast Strip (shrinks <main> above it) */}
        {(showDockedToast || showDockedRamWarning) && (
          <div
            className={`relative z-20 shrink-0 px-6 sm:px-8 lg:px-14 pt-1 pb-1 flex flex-wrap items-center gap-3 ${
              showDockedToast && showDockedRamWarning
                ? "justify-between"
                : showDockedToast
                  ? "justify-center"
                  : "justify-end"
            }`}
          >
            {showDockedToast && toast && (
              <div
                role="status"
                className={`liquid-glass-pill py-1.5 px-4 rounded-full text-xs font-medium animate-shelf-in max-w-full truncate ${
                  toast.isError
                    ? "text-rose-200 border-rose-400/45"
                    : "text-white"
                }`}
              >
                {toast.message}
              </div>
            )}

            {showDockedRamWarning && ramWarning && (
              <div
                role="alert"
                className="liquid-glass-pill px-4 py-1.5 rounded-2xl border-amber-300/45 flex items-center gap-3 animate-shelf-in shrink-0"
              >
                <span className="w-2 h-2 rounded-full bg-amber-300 shadow-[0_0_8px_rgba(252,211,77,0.9)] shrink-0" />
                <div className="text-xs">
                  <span className="font-semibold text-amber-100">
                    RAM elevata ({ramWarning.percent}%)
                  </span>
                  <span className="text-white/70 ml-1.5 font-mono">
                    {(ramWarning.usedMb / 1024).toFixed(1)}/
                    {(ramWarning.totalMb / 1024).toFixed(1)} GB
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleOpenCasaos(true)}
                  className="tv-pill-btn tv-active-light px-3 py-1 rounded-full text-[11px] font-semibold cursor-pointer"
                >
                  Gestisci RAM
                </button>
                <button
                  type="button"
                  aria-label="Chiudi avviso RAM"
                  onClick={() => setRamWarning(null)}
                  className="text-white/60 hover:text-white text-xs px-1 cursor-pointer"
                >
                  ×
                </button>
              </div>
            )}
          </div>
        )}

        {/* Subtle Simplified Bottom Hints */}
        {settings.show_hints_bar && (
          <footer className="relative z-20 flex items-center justify-between gap-3 px-6 sm:px-8 lg:px-14 py-2 text-[11px] text-white/50 whitespace-nowrap overflow-hidden bg-gradient-to-t from-[#0b0d12]/95 via-[#0b0d12]/70 to-transparent">
            <div className="flex items-center gap-x-4 min-w-0 overflow-hidden">
              <span className="shrink-0">{t(settings.language, "navHint")}</span>
              <span className="shrink-0">{t(settings.language, "launchHint")}</span>
              <span className="shrink-0">{t(settings.language, "controlHint")}</span>
              <span className="shrink-0">{t(settings.language, "switcherHint")}</span>
              <span className="shrink-0">{t(settings.language, "settingsHint")}</span>
            </div>
            <span className="shrink-0">Zoom {settings.ui_zoom}% · F11</span>
          </footer>
        )}
      </div>

      {/* Collapsible Apple tvOS Control Center Drawer */}
      {isControlCenterOpen && (
        <div ref={controlCenterOverlayRef}>
          <ControlCenter
            isOpen={isControlCenterOpen}
            settings={settings}
            status={status}
            insights={insights}
            insightsLoading={insightsLoading}
            remoteStatus={remoteStatus}
            runningApps={runningApps}
            onClose={() => {
              setIsControlCenterOpen(false);
              void lowerOverlayWindow();
            }}
            onReturnHome={handleReturnHome}
            onFocusRunningApp={handleFocusRunningApp}
            onRefreshInsights={() => void refreshInsights()}
            onToggleFullscreen={handleToggleFullscreen}
            onOpenScreenSaver={handleOpenScreenSaver}
            onOpenSwitcher={handleOpenSearch}
            onOpenSettings={handleOpenSettings}
            onOpenCasaos={() => handleOpenCasaos(false)}
            onChangeSettings={(next) => void handleSettingsChange(next)}
            onNotify={showToast}
          />
        </div>
      )}

      {/* tvOS App Switcher & Quick Search */}
      {isSwitcherOpen && (
        <div ref={switcherOverlayRef}>
          <AppSwitcher
            isOpen={isSwitcherOpen}
            apps={visibleApps}
            recentApps={recentApps}
            runningApps={runningApps}
            services={insights?.services ?? []}
            onClose={() => {
              setIsSwitcherOpen(false);
              void lowerOverlayWindow();
            }}
            onReturnHome={handleReturnHome}
            onFocusRunningApp={handleFocusRunningApp}
            onCloseRunningApp={handleCloseRunningApp}
            onLaunchApp={(app) => void handleLaunch(app)}
            onRemoveRecent={handleRemoveRecent}
            onOpenStoreWithQuery={handleOpenStoreWithQuery}
          />
        </div>
      )}

      {/* Custom Server-Managed CasaOS Screen */}
      {isCasaosOpen && (
        <CasaOSScreen
          isOpen={isCasaosOpen}
          isTopSurface={activeSurface === "casaos"}
          initialSortByRam={casaosSortByRam}
          panelRef={casaosOverlayRef}
          settings={settings}
          overview={casaosOverview}
          loading={casaosLoading}
          actionInFlight={casaosActionInFlight}
          onRefresh={() => void refreshCasaosOverview()}
          onAction={handleCasaosAppAction}
          onLaunchWebUi={() => void handleLaunchCasaosUi()}
          onOpenSettings={handleOpenSettings}
          onClose={handleCloseCasaos}
        />
      )}

      {/* Unified Store / .desktop Importer / Manual Add Modal, Settings Modal, Media Pipeline & Onboarding */}
      {(isAddModalOpen ||
        isSettingsOpen ||
        isMediaModalOpen ||
        (isOnboardingOpen && splashPhase === "done")) && (
        <div ref={modalOverlayRef}>
          <MediaPipelineModal
            isOpen={isMediaModalOpen}
            snapshot={mediaPipeline}
            loading={mediaPipelineLoading}
            onRefresh={() => void refreshMediaPipeline(true)}
            onClose={() => setIsMediaModalOpen(false)}
            onNotify={showToast}
          />
          <AddAppModal
            isOpen={isAddModalOpen}
            initialTab={modalInitialTab}
            initialSearchQuery={modalInitialSearchQuery}
            existingApps={apps}
            onClose={() => {
              setIsAddModalOpen(false);
              setModalInitialSearchQuery("");
            }}
            onSubmitManual={handleAddAppManual}
            onAppsSynced={handleAppsSynced}
          />

          <SettingsModal
            isOpen={isSettingsOpen}
            initialTab={settingsInitialTab}
            settings={settings}
            configPath={status.config_path}
            apps={apps}
            updateInfo={updateInfo}
            updateChecking={updateChecking}
            updateInstalling={updateInstalling}
            updateProgress={updateProgress}
            updateError={updateError}
            onCheckForUpdate={() => void handleCheckForUpdate(true, true)}
            onInstallUpdate={() => void handleInstallUpdate()}
            remoteStatus={remoteStatus}
            onReplayOnboarding={() => setIsOnboardingOpen(true)}
            onRefreshJellyfin={() => refreshJellyfinShelf(true)}
            onClose={() => setIsSettingsOpen(false)}
            onChange={(next) => void handleSettingsChange(next)}
            onAppsRestored={handleAppsRestored}
            onOpenCasaosScreen={() => handleOpenCasaos(false)}
            onReplayStartup={handleReplayStartup}
            onStartScreenSaver={handleOpenScreenSaver}
          />

          <OnboardingWizard
            isOpen={isOnboardingOpen && splashPhase === "done"}
            settings={settings}
            remoteStatus={remoteStatus}
            onChangeSettings={(next) => void handleSettingsChange(next)}
            onComplete={() => {
              setIsOnboardingOpen(false);
              void handleSettingsChange({
                ...settings,
                onboarding_completed: true,
              });
            }}
          />
        </div>
      )}

      {/* Cinematic Apple tvOS App Launch Transition */}
      <LaunchTransition
        state={launchState}
        settings={settings}
        reducedEffects={settings.reduced_effects}
        animationIntensity={settings.animation_intensity}
        onDismiss={dismissLaunchTransition}
      />

      {/* Fullscreen Aerial Idle Screen Saver */}
      <ScreenSaver
        isOpen={isScreenSaverOpen}
        settings={settings}
        status={status}
        insights={insights}
        mediaPipeline={mediaPipeline}
        showMedia={settings.screensaver_show_media}
        onExit={handleDismissScreenSaver}
      />

      {/* Apple tvOS × Gemini Intelligence Startup Splash */}
      {splashPhase !== "done" && (
        <StartupSplash
          key={splashKey}
          styleVariant={settings.startup_style}
          reducedEffects={settings.reduced_effects}
          animationIntensity={settings.animation_intensity}
          onBeginExit={handleSplashBeginExit}
          onComplete={handleSplashComplete}
        />
      )}

      {/* Global Volume & Zoom Floating Liquid Glass HUD */}
      <GlobalVolumeHud
        visible={
          volumeHudVisible && !isControlCenterOpen && splashPhase === "done"
        }
        audio={globalAudio}
        zoomNotice={zoomNotice}
        activeRunningApp={runningApps[0] ?? null}
        onChangeVolume={handleSetVolume}
        onToggleMute={handleToggleMute}
        onOpenControlCenter={handleOpenControlCenterFromHud}
        onReturnToApp={
          runningApps[0]
            ? () => handleFocusRunningApp(runningApps[0])
            : undefined
        }
        onKeepAlive={scheduleHideVolumeHud}
      />

      {/* Liquid Glass Toast (z-[60] in outer backdrop margin when a modal/drawer/screensaver is open) */}
      {toast && hasModalOrDrawer && (
        <div
          role="status"
          className={`fixed z-[60] liquid-glass-pill rounded-full text-xs leading-tight font-medium animate-shelf-in truncate ${
            isOnlyControlCenterDrawer
              ? "bottom-[16px] left-6 sm:left-8 max-w-[calc(100vw-29.5rem)] py-1.5 px-4"
              : "bottom-[8px] left-1/2 -translate-x-1/2 max-w-[92vw] py-1 px-4"
          } ${
            toast.isError ? "text-rose-200 border-rose-400/45" : "text-white"
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
};

export default App;
