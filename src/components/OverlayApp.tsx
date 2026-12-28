import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  closeRunningApp,
  focusRunningApp,
  getApps,
  getAudioState,
  getDisplayState,
  getNowPlaying,
  getOverlayState,
  getRunningApps,
  getSettings,
  hideOverlayWindow,
  isTauriRuntime,
  launchApp,
  mediaControl,
  performPowerAction,
  setAudioSink,
  setAudioVolume,
  setDisplayState,
  showMainHome,
  toggleAudioMute,
} from "../lib/tauri";
import {
  AppEntry,
  AudioState,
  DisplayState,
  NowPlayingState,
  OverlayKind,
  OverlayShowEvent,
  PowerAction,
  RemoteCommandPayload,
  RunningAppEntry,
} from "../types";
import { AppIcon } from "./AppIcon";

type OverlayDir = "up" | "down" | "left" | "right";

function getOverlayItems(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      '[data-nav-item], button:not([disabled]), input[type="range"]:not([disabled])'
    )
  ).filter((el) => el.getClientRects().length > 0 && !(el as HTMLButtonElement).disabled);
}

function stepOverlayRange(el: HTMLInputElement, sign: -1 | 1): void {
  const min = Number(el.min === "" ? 0 : el.min);
  const max = Number(el.max === "" ? 100 : el.max);
  const step = Number(el.step === "" || el.step === "any" ? 1 : el.step) || 1;
  const current = Number(el.value);
  const next = Math.min(max, Math.max(min, current + sign * step));
  if (next === current) return;
  const nativeSetter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value"
  )?.set;
  if (nativeSetter) nativeSetter.call(el, String(next));
  else el.value = String(next);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function moveOverlayNav(root: HTMLElement | null, dir: OverlayDir): void {
  const items = getOverlayItems(root);
  if (items.length === 0) return;

  const activeEl = document.activeElement as HTMLElement | null;
  if (
    activeEl instanceof HTMLInputElement &&
    activeEl.type === "range" &&
    (dir === "left" || dir === "right")
  ) {
    stepOverlayRange(activeEl, dir === "right" ? 1 : -1);
    return;
  }

  const currentIdx = activeEl ? items.indexOf(activeEl) : -1;
  if (currentIdx === -1) {
    items[0].focus({ preventScroll: false });
    items[0].scrollIntoView({ block: "nearest", inline: "nearest" });
    return;
  }

  const cur = items[currentIdx].getBoundingClientRect();
  const cx = cur.left + cur.width / 2;
  const cy = cur.top + cur.height / 2;

  let best: HTMLElement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (let i = 0; i < items.length; i += 1) {
    if (i === currentIdx) continue;
    const r = items[i].getBoundingClientRect();
    const dx = r.left + r.width / 2 - cx;
    const dy = r.top + r.height / 2 - cy;

    let ok = false;
    let primary = 0;
    let secondary = 0;
    if (dir === "left") {
      ok = dx < -6;
      primary = -dx;
      secondary = Math.abs(dy);
    } else if (dir === "right") {
      ok = dx > 6;
      primary = dx;
      secondary = Math.abs(dy);
    } else if (dir === "up") {
      ok = dy < -6;
      primary = -dy;
      secondary = Math.abs(dx);
    } else {
      ok = dy > 6;
      primary = dy;
      secondary = Math.abs(dx);
    }
    if (!ok) continue;
    const score = primary + secondary * 2.25;
    if (score < bestScore) {
      bestScore = score;
      best = items[i];
    }
  }

  const target =
    best ??
    items[
      (currentIdx + (dir === "down" || dir === "right" ? 1 : -1) + items.length) %
        items.length
    ];
  target.focus({ preventScroll: false });
  target.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function initialModeFromQuery(): OverlayKind {
  if (typeof window === "undefined") return "control_center";
  const m = new URLSearchParams(window.location.search).get("mode");
  if (
    m === "switcher" ||
    m === "volume_hud" ||
    m === "control_center" ||
    m === "toast"
  ) {
    return m;
  }
  return "control_center";
}

export const OverlayApp: React.FC = () => {
  const [mode, setMode] = useState<OverlayKind>(initialModeFromQuery);
  const [audio, setAudio] = useState<AudioState | null>(null);
  const [display, setDisplay] = useState<DisplayState | null>(null);
  const [nowPlaying, setNowPlaying] = useState<NowPlayingState | null>(null);
  const [runningApps, setRunningApps] = useState<RunningAppEntry[]>([]);
  const [apps, setApps] = useState<AppEntry[]>([]);
  const [pendingPower, setPendingPower] = useState<PowerAction | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [uiZoom, setUiZoom] = useState<number>(100);
  const [toastTitle, setToastTitle] = useState<string>("HomeTV");
  const [toastBody, setToastBody] = useState<string>("");
  const [toastAccent, setToastAccent] = useState<string>("#38BDF8");
  const hideTimerRef = useRef<number | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  // Apply persistent UI zoom to overlay root rem scale so overlay matches main window
  useEffect(() => {
    const clamped = Math.min(150, Math.max(75, uiZoom || 100));
    document.documentElement.style.fontSize = `${(clamped / 100) * 16}px`;
    return () => {
      document.documentElement.style.fontSize = "";
    };
  }, [uiZoom]);

  // Transparent root so ARGB compositors (picom) show live YouTube/Jellyfin behind rounded corners
  useEffect(() => {
    document.documentElement.style.background = "transparent";
    document.body.style.background = "transparent";
    document.body.style.overflow = "hidden";
    return () => {
      document.documentElement.style.background = "";
      document.body.style.background = "";
      document.body.style.overflow = "";
    };
  }, []);

  const refreshData = useCallback((targetMode: OverlayKind) => {
    if (targetMode === "toast") return;
    void getAudioState().then(setAudio).catch(() => {});
    if (targetMode === "control_center") {
      void getDisplayState().then(setDisplay).catch(() => {});
      void getNowPlaying().then(setNowPlaying).catch(() => {});
      void getRunningApps().then(setRunningApps).catch(() => {});
    } else if (targetMode === "switcher") {
      void getRunningApps().then(setRunningApps).catch(() => {});
      void getApps().then(setApps).catch(() => {});
    }
  }, []);

  useEffect(() => {
    refreshData(mode);
  }, [mode, refreshData]);

  // Auto-hide Volume HUD (2.6s) or Toast (4.5s) of inactivity
  const scheduleAutoHide = useCallback((delayMs: number) => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
    }
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null;
      void hideOverlayWindow();
    }, delayMs);
  }, []);

  const scheduleVolumeAutoHide = useCallback(() => {
    scheduleAutoHide(2600);
  }, [scheduleAutoHide]);

  // Hydrate initial zoom and active overlay state on mount (prevents first-open race)
  useEffect(() => {
    void getSettings()
      .then((s) => {
        if (s.ui_zoom) setUiZoom(s.ui_zoom);
      })
      .catch(() => {});

    if (!isTauriRuntime()) return;
    void getOverlayState()
      .then((state) => {
        if (!state) return;
        setMode(state.kind);
        if (state.ui_zoom) setUiZoom(state.ui_zoom);
        if (state.audio) setAudio(state.audio);
        if (state.toast_title) setToastTitle(state.toast_title);
        if (state.toast_subtitle) setToastBody(state.toast_subtitle);
        if (state.toast_kind) {
          setToastAccent(
            state.toast_kind === "seerr_available" ? "#A78BFA" : "#34D399"
          );
        }
        if (state.kind === "volume_hud") {
          scheduleAutoHide(2600);
        } else if (state.kind === "toast") {
          scheduleAutoHide(4500);
        }
      })
      .catch(() => {});
  }, [scheduleAutoHide]);

  // Listen to Rust `hometv://overlay-show` events when the floating window is raised
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | null = null;
    let cancelled = false;

    import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<OverlayShowEvent>("hometv://overlay-show", (event) => {
          if (cancelled) return;
          const payload = event.payload;
          setMode(payload.kind);
          setPendingPower(null);
          setNotice(null);
          if (payload.ui_zoom) {
            setUiZoom(payload.ui_zoom);
          }
          if (payload.audio) {
            setAudio(payload.audio);
          }
          if (payload.kind === "toast") {
            setToastTitle(payload.toast_title || "HomeTV");
            setToastBody(payload.toast_subtitle || "");
            setToastAccent(
              payload.toast_kind === "seerr_available" ? "#A78BFA" : "#34D399"
            );
            scheduleAutoHide(4500);
            return;
          }
          refreshData(payload.kind);
          if (payload.kind === "volume_hud") {
            scheduleAutoHide(2600);
          } else if (hideTimerRef.current !== null) {
            window.clearTimeout(hideTimerRef.current);
            hideTimerRef.current = null;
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
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
      }
    };
  }, [refreshData, scheduleAutoHide]);

  // Auto-focus first navigable item whenever overlay mode opens/switches
  useEffect(() => {
    if (mode === "volume_hud" || mode === "toast") return;
    const t = window.setTimeout(() => {
      const items = getOverlayItems(rootRef.current);
      if (items.length > 0 && !rootRef.current?.contains(document.activeElement)) {
        items[0].focus({ preventScroll: true });
      }
    }, 40);
    return () => window.clearTimeout(t);
  }, [mode, runningApps.length, apps.length]);

  // Full keyboard navigation (Arrows, Enter, Escape, Home) inside OverlayApp
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        void hideOverlayWindow();
      } else if (e.key === "Home") {
        e.preventDefault();
        void showMainHome();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        moveOverlayNav(rootRef.current, "up");
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        moveOverlayNav(rootRef.current, "down");
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        moveOverlayNav(rootRef.current, "left");
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        moveOverlayNav(rootRef.current, "right");
      } else if (e.key === "Enter" || e.key === " ") {
        const active = document.activeElement as HTMLElement | null;
        if (active && rootRef.current?.contains(active) && active.tagName === "BUTTON") {
          e.preventDefault();
          active.click();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Listen to Phone Web Remote commands (`hometv://remote-command`) when overlay is open
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | null = null;
    let cancelled = false;

    import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<RemoteCommandPayload>("hometv://remote-command", (event) => {
          if (cancelled) return;
          switch (event.payload.action) {
            case "nav_up":
              moveOverlayNav(rootRef.current, "up");
              break;
            case "nav_down":
              moveOverlayNav(rootRef.current, "down");
              break;
            case "nav_left":
              moveOverlayNav(rootRef.current, "left");
              break;
            case "nav_right":
              moveOverlayNav(rootRef.current, "right");
              break;
            case "select": {
              const active = document.activeElement as HTMLElement | null;
              if (active && rootRef.current?.contains(active)) {
                active.click();
              } else {
                const items = getOverlayItems(rootRef.current);
                if (items.length > 0) {
                  items[0].focus();
                  items[0].click();
                }
              }
              break;
            }
            case "back":
              void hideOverlayWindow();
              break;
            case "home":
              void showMainHome();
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
  }, []);

  const vol = Math.min(100, Math.max(0, audio?.volume_percent ?? 0));
  const muted = Boolean(audio?.muted);

  if (mode === "toast") {
    return (
      <div className="w-screen h-screen flex items-center justify-center p-2 bg-transparent">
        <div
          role="status"
          onClick={() => void hideOverlayWindow()}
          className="tv-glass-hud w-full rounded-2xl px-4 py-3 flex items-center gap-3.5 border border-white/25 shadow-[0_18px_48px_rgba(0,0,0,0.72)] cursor-pointer"
        >
          <span
            className="w-3 h-3 rounded-full shrink-0"
            style={{
              backgroundColor: toastAccent,
              boxShadow: `0 0 12px ${toastAccent}`,
            }}
          />
          <div className="flex-1 min-w-0">
            <div className="text-xs font-semibold text-white truncate">
              {toastTitle}
            </div>
            {toastBody && (
              <div className="text-[11px] text-white/75 truncate mt-0.5">
                {toastBody}
              </div>
            )}
          </div>
          <span className="text-[10px] uppercase tracking-wider text-white/50 shrink-0">
            HomeTV
          </span>
        </div>
      </div>
    );
  }

  if (mode === "volume_hud") {
    const activeSink =
      audio?.sinks.find((s) => s.is_default || s.name === audio.active_sink)
        ?.label ?? "Audio TV";
    return (
      <div className="w-screen h-screen flex items-center justify-center p-2 bg-transparent">
        <div
          onMouseEnter={scheduleVolumeAutoHide}
          className="tv-glass-hud w-full rounded-full px-4 py-2.5 flex items-center gap-3.5 border border-white/25 shadow-[0_18px_48px_rgba(0,0,0,0.72)]"
        >
          <button
            type="button"
            onClick={() => {
              scheduleVolumeAutoHide();
              void toggleAudioMute().then(setAudio).catch(() => {});
            }}
            className={`w-10 h-10 rounded-full flex items-center justify-center border shrink-0 cursor-pointer ${
              muted
                ? "bg-rose-500/25 border-rose-400/50 text-rose-100"
                : "bg-white/15 border-white/25 text-white"
            }`}
            aria-label="Muto"
          >
            {muted || vol === 0 ? "🔇" : "🔊"}
          </button>
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between text-xs text-white/80 mb-1">
              <span className="truncate font-medium">{activeSink}</span>
              <span className="font-mono font-bold text-white">
                {muted ? "Muto" : `${vol}%`}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={2}
              value={muted ? 0 : vol}
              onChange={(e) => {
                scheduleVolumeAutoHide();
                void setAudioVolume(Number(e.target.value))
                  .then(setAudio)
                  .catch(() => {});
              }}
              aria-label="Volume TV overlay"
              className="w-full h-1.5 accent-sky-400 cursor-pointer"
            />
          </div>
          <button
            type="button"
            onClick={() => setMode("control_center")}
            className="px-3 py-1.5 rounded-full text-xs font-semibold bg-white/12 hover:bg-white/22 border border-white/20 text-white cursor-pointer shrink-0"
          >
            Controllo
          </button>
        </div>
      </div>
    );
  }

  if (mode === "switcher") {
    return (
      <div ref={rootRef} className="w-screen h-screen p-3 bg-transparent">
        <div
          role="dialog"
          aria-label="App Switcher Overlay"
          className="liquid-glass-modal w-full h-full rounded-[26px] p-5 flex flex-col gap-4 border border-white/20 text-white overflow-hidden"
        >
          <div className="flex items-center justify-between gap-3 shrink-0">
            <div>
              <div className="text-[11px] uppercase tracking-[0.18em] text-sky-300 font-semibold">
                Overlay Globale · App Switcher
              </div>
              <h1 className="font-display text-xl font-semibold text-white">
                Passa tra le App o torna alla Home
              </h1>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                data-nav-item=""
                onClick={() => void showMainHome()}
                className="tv-pill-btn liquid-glass-pill px-3.5 py-2 rounded-full text-xs font-semibold text-sky-200 border-sky-400/40 cursor-pointer"
              >
                ⌂ Home
              </button>
              <button
                type="button"
                data-nav-item=""
                onClick={() => void hideOverlayWindow()}
                className="tv-pill-btn liquid-glass-pill px-3.5 py-2 rounded-full text-xs font-medium text-white/90 cursor-pointer"
              >
                Esc · Riprendi
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto tv-scroll space-y-5 pr-1">
            {runningApps.length > 0 && (
              <section>
                <div className="flex items-center gap-2 mb-2.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-400" />
                  <h2 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-emerald-200">
                    In esecuzione ({runningApps.length})
                  </h2>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {runningApps.map((r) => (
                    <div
                      key={r.pid}
                      className="rounded-2xl border border-emerald-400/35 bg-emerald-500/10 p-2.5 flex items-center justify-between gap-2"
                    >
                      <button
                        type="button"
                        data-nav-item=""
                        onClick={() => {
                          void focusRunningApp(r.pid, r.name, r.app_id);
                          void hideOverlayWindow();
                        }}
                        className="tv-pill-btn flex-1 min-w-0 flex items-center gap-3 text-left p-1 rounded-xl cursor-pointer"
                      >
                        <div
                          className="w-9 h-9 rounded-xl flex items-center justify-center border border-white/20 shrink-0"
                          style={{
                            backgroundColor: `${r.accent || "#38BDF8"}30`,
                          }}
                        >
                          <AppIcon icon={r.icon} className="w-5 h-5 text-white" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-white truncate">
                            {r.name}
                          </div>
                          <div className="text-[11px] text-emerald-200/80">
                            Riprendi finestra
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        data-nav-item=""
                        aria-label={`Chiudi ${r.name}`}
                        onClick={() =>
                          void closeRunningApp(r.pid).then(() =>
                            getRunningApps().then(setRunningApps)
                          )
                        }
                        className="tv-pill-btn w-8 h-8 rounded-full bg-rose-500/20 hover:bg-rose-500/40 border border-rose-400/40 text-rose-100 text-xs font-bold cursor-pointer shrink-0"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            )}

            <section>
              <h2 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-white/55 mb-2.5">
                Avvio rapido
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
                {apps.slice(0, 8).map((app) => (
                  <button
                    key={app.id}
                    type="button"
                    data-nav-item=""
                    onClick={() => {
                      void launchApp(app);
                      void hideOverlayWindow();
                    }}
                    className="tv-pill-btn rounded-2xl border border-white/15 bg-white/[0.06] hover:bg-white/[0.12] p-3 flex items-center gap-3 text-left cursor-pointer"
                  >
                    <div
                      className="w-9 h-9 rounded-xl flex items-center justify-center border border-white/20 shrink-0"
                      style={{
                        backgroundColor: `${app.accent || "#38BDF8"}30`,
                      }}
                    >
                      <AppIcon icon={app.icon} className="w-5 h-5 text-white" />
                    </div>
                    <span className="text-sm font-medium text-white truncate">
                      {app.name}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          </div>
        </div>
      </div>
    );
  }

  // Default: Floating Control Center Overlay (Right-docked over YouTube/Jellyfin)
  const brightness = display?.brightness_percent ?? 100;
  const nightMode = Boolean(display?.night_mode);

  return (
    <div ref={rootRef} className="w-screen h-screen p-2.5 bg-transparent">
      <aside
        role="dialog"
        aria-label="Centro di Controllo Overlay"
        className="liquid-glass-modal w-full h-full rounded-[26px] p-4 sm:p-5 flex flex-col gap-4 border border-white/20 text-white overflow-hidden"
      >
        <div className="flex items-center justify-between gap-2 shrink-0">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-sky-300">
              Overlay Live
            </div>
            <h1 className="font-display text-lg font-semibold text-white">
              Centro di Controllo
            </h1>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-nav-item=""
              onClick={() => void showMainHome()}
              className="tv-pill-btn liquid-glass-pill px-3 py-1.5 rounded-full text-xs font-semibold text-sky-200 border-sky-400/35 cursor-pointer"
            >
              ⌂ Home
            </button>
            <button
              type="button"
              data-nav-item=""
              onClick={() => void hideOverlayWindow()}
              className="tv-pill-btn liquid-glass-pill px-3 py-1.5 rounded-full text-xs font-medium text-white/90 cursor-pointer"
            >
              Esc
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto tv-scroll space-y-3.5 pr-1">
          {/* Active App Return */}
          {runningApps.length > 0 && (
            <div className="rounded-2xl bg-emerald-500/12 border border-emerald-400/35 p-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[10px] uppercase tracking-[0.16em] text-emerald-200 font-semibold">
                  In riproduzione sotto
                </div>
                <div className="text-sm font-semibold text-white truncate">
                  {runningApps[0].name}
                </div>
              </div>
              <button
                type="button"
                data-nav-item=""
                onClick={() => void hideOverlayWindow()}
                className="tv-pill-btn px-3 py-1.5 rounded-full text-xs font-semibold bg-emerald-500/25 border border-emerald-300/45 text-emerald-50 cursor-pointer shrink-0"
              >
                Riprendi
              </button>
            </div>
          )}

          {/* Now Playing (MPRIS / playerctl) */}
          {nowPlaying?.available && (
            <div className="rounded-2xl bg-white/[0.06] border border-white/15 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] uppercase tracking-[0.18em] text-sky-300 font-semibold">
                  {nowPlaying.playing ? "▶ In riproduzione" : "⏸ In pausa"} ·{" "}
                  {nowPlaying.player || "Media"}
                </span>
              </div>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-white truncate">
                  {nowPlaying.title}
                </div>
                {nowPlaying.artist && (
                  <div className="text-xs text-white/60 truncate">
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
                  className="tv-pill-btn py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold cursor-pointer"
                >
                  ⏮ Prec
                </button>
                <button
                  type="button"
                  data-nav-item=""
                  onClick={() =>
                    void mediaControl("play_pause").then(setNowPlaying).catch(() => {})
                  }
                  className="tv-pill-btn tv-active-light py-2 rounded-xl text-xs font-semibold cursor-pointer"
                >
                  {nowPlaying.playing ? "⏸ Pausa" : "▶ Play"}
                </button>
                <button
                  type="button"
                  data-nav-item=""
                  onClick={() =>
                    void mediaControl("next").then(setNowPlaying).catch(() => {})
                  }
                  className="tv-pill-btn py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold cursor-pointer"
                >
                  ⏭ Succ
                </button>
              </div>
            </div>
          )}

          {/* Audio TV */}
          <div className="rounded-2xl bg-white/[0.06] border border-white/15 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] uppercase tracking-[0.16em] text-white/60 font-semibold">
                Audio TV
              </span>
              <span className="font-mono text-xs font-bold text-white">
                {muted ? "Muto" : `${vol}%`}
              </span>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                data-nav-item=""
                onClick={() =>
                  void toggleAudioMute().then(setAudio).catch(() => {})
                }
                className={`tv-pill-btn px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer shrink-0 ${
                  muted
                    ? "bg-rose-500/25 border-rose-400/50 text-rose-100"
                    : "bg-white/12 border-white/20 text-white"
                }`}
              >
                {muted ? "Muto" : "Audio"}
              </button>
              <input
                type="range"
                data-nav-item=""
                min={0}
                max={100}
                step={2}
                value={muted ? 0 : vol}
                onChange={(e) =>
                  void setAudioVolume(Number(e.target.value))
                    .then(setAudio)
                    .catch(() => {})
                }
                aria-label="Volume TV"
                className="flex-1 accent-sky-400 cursor-pointer"
              />
            </div>
            {audio && audio.sinks.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {audio.sinks.map((s) => (
                  <button
                    key={s.name}
                    type="button"
                    data-nav-item=""
                    onClick={() =>
                      void setAudioSink(s.name).then(setAudio).catch(() => {})
                    }
                    className={`tv-pill-btn px-2.5 py-1 rounded-full text-[11px] font-medium cursor-pointer ${
                      s.is_default
                        ? "tv-active-light"
                        : "bg-white/10 text-white/80 hover:bg-white/20"
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Global Night Mode & Brightness (xrandr) */}
          <div className="rounded-2xl bg-white/[0.06] border border-white/15 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] uppercase tracking-[0.16em] text-white/60 font-semibold">
                Luminosità · {brightness}%
              </span>
              <button
                type="button"
                data-nav-item=""
                onClick={() =>
                  void setDisplayState(brightness, !nightMode)
                    .then(setDisplay)
                    .catch((e) => setNotice(String(e)))
                }
                className={`tv-pill-btn px-3 py-1 rounded-full text-[11px] font-semibold border cursor-pointer ${
                  nightMode
                    ? "bg-amber-400/25 border-amber-300/50 text-amber-100"
                    : "bg-white/10 border-white/15 text-white/80"
                }`}
              >
                🌙 Notte: {nightMode ? "On" : "Off"}
              </button>
            </div>
            <input
              type="range"
              data-nav-item=""
              min={35}
              max={100}
              step={5}
              value={brightness}
              onChange={(e) =>
                void setDisplayState(Number(e.target.value), nightMode)
                  .then(setDisplay)
                  .catch((err) => setNotice(String(err)))
              }
              aria-label="Luminosità schermo globale"
              className="w-full accent-amber-300 cursor-pointer"
            />
          </div>

          {/* Quick Switcher & Power */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              data-nav-item=""
              onClick={() => setMode("switcher")}
              className="tv-pill-btn py-2.5 px-3 rounded-2xl bg-white/10 hover:bg-white/18 border border-white/15 text-xs font-semibold cursor-pointer"
            >
              ⇄ App Switcher
            </button>
            <button
              type="button"
              data-nav-item=""
              onClick={() => setPendingPower("suspend")}
              className="tv-pill-btn py-2.5 px-3 rounded-2xl bg-white/10 hover:bg-white/18 border border-white/15 text-xs font-semibold cursor-pointer"
            >
              ⏾ Sospendi PC
            </button>
          </div>

          {pendingPower && (
            <div className="rounded-2xl bg-rose-500/15 border border-rose-400/40 p-3 flex items-center justify-between gap-2">
              <span className="text-xs text-rose-100 font-medium">
                Confermi Sospendi PC?
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-nav-item=""
                  onClick={() => setPendingPower(null)}
                  className="px-2.5 py-1 rounded-full bg-white/12 text-xs text-white cursor-pointer"
                >
                  Annulla
                </button>
                <button
                  type="button"
                  data-nav-item=""
                  onClick={() =>
                    void performPowerAction(pendingPower)
                      .then((r) => setNotice(r.message))
                      .catch((e) => setNotice(String(e)))
                  }
                  className="px-2.5 py-1 rounded-full bg-rose-500/40 text-xs font-semibold text-white cursor-pointer"
                >
                  Conferma
                </button>
              </div>
            </div>
          )}

          {notice && (
            <div className="text-xs text-sky-200 bg-sky-500/15 border border-sky-400/30 rounded-xl px-3 py-2">
              {notice}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};
