import React from "react";
import { AudioState, RunningAppEntry } from "../types";

export interface GlobalVolumeHudProps {
  visible: boolean;
  audio: AudioState | null;
  zoomNotice: number | null;
  activeRunningApp: RunningAppEntry | null;
  onChangeVolume: (percent: number) => void;
  onToggleMute: () => void;
  onOpenControlCenter: () => void;
  onReturnToApp?: () => void;
  onKeepAlive: () => void;
}

export const GlobalVolumeHud: React.FC<GlobalVolumeHudProps> = React.memo(
  ({
    visible,
    audio,
    zoomNotice,
    activeRunningApp,
    onChangeVolume,
    onToggleMute,
    onOpenControlCenter,
    onReturnToApp,
    onKeepAlive,
  }) => {
    if (!visible && zoomNotice === null) return null;

    const vol = Math.min(100, Math.max(0, audio?.volume_percent ?? 0));
    const muted = Boolean(audio?.muted);
    const activeSinkLabel =
      audio?.sinks.find((s) => s.is_default || s.name === audio.active_sink)
        ?.label ?? "Audio TV";

    return (
      <div
        className="fixed top-5 left-1/2 -translate-x-1/2 z-[90] pointer-events-none flex flex-col items-center gap-2"
        aria-live="polite"
      >
        {visible && audio && (
          <div
            onMouseEnter={onKeepAlive}
            onPointerDown={onKeepAlive}
            className="pointer-events-auto tv-glass-hud rounded-full px-4 py-2.5 max-w-[94vw] w-max flex items-center gap-3 shadow-[0_24px_64px_rgba(0,0,0,0.68),inset_0_1px_1.5px_rgba(255,255,255,0.38)] border border-white/25 backdrop-blur-2xl"
          >
            <button
              type="button"
              onClick={() => {
                onKeepAlive();
                onToggleMute();
              }}
              aria-label={muted ? "Riattiva audio" : "Disattiva audio"}
              className={`w-9 h-9 rounded-full flex items-center justify-center transition-transform active:scale-95 cursor-pointer border shrink-0 ${
                muted
                  ? "bg-rose-500/25 border-rose-400/50 text-rose-100"
                  : "bg-white/15 border-white/25 text-white hover:bg-white/25"
              }`}
            >
              {muted || vol === 0 ? (
                <svg
                  className="w-4.5 h-4.5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                  <line x1="23" y1="9" x2="17" y2="15" />
                  <line x1="17" y1="9" x2="23" y2="15" />
                </svg>
              ) : (
                <svg
                  className="w-4.5 h-4.5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                  <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                  <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                </svg>
              )}
            </button>

            <div className="flex flex-col w-[150px] sm:w-[190px] shrink-0">
              <div className="flex items-center justify-between text-[11px] font-medium text-white/80 mb-1 gap-2">
                <span className="truncate">{activeSinkLabel}</span>
                <span className="font-mono font-semibold text-white shrink-0">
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
                  onKeepAlive();
                  onChangeVolume(Number(e.target.value));
                }}
                aria-label="Volume TV globale"
                className="w-full h-1.5 accent-white cursor-pointer"
              />
            </div>

            <button
              type="button"
              onClick={() => {
                onKeepAlive();
                onOpenControlCenter();
              }}
              className="px-3 py-1.5 rounded-full text-[11px] font-semibold bg-white/12 hover:bg-white/22 border border-white/20 text-white/95 cursor-pointer shrink-0 whitespace-nowrap"
              title="Apri Centro di Controllo (C / F9)"
            >
              Controllo
            </button>

            {activeRunningApp && onReturnToApp && (
              <button
                type="button"
                onClick={onReturnToApp}
                className="px-3 py-1.5 rounded-full text-[11px] font-semibold bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-100 cursor-pointer shrink-0 whitespace-nowrap max-w-[170px] truncate"
              >
                Torna a {activeRunningApp.name}
              </button>
            )}
          </div>
        )}

        {zoomNotice !== null && (
          <div className="pointer-events-none tv-glass-hud rounded-full px-4 py-1.5 text-xs font-semibold text-white border border-white/25 shadow-[0_16px_40px_rgba(0,0,0,0.6)]">
            Zoom interfaccia: <span className="font-mono text-sky-300">{zoomNotice}%</span>
          </div>
        )}
      </div>
    );
  }
);
