import React, { useEffect, useState } from "react";
import { SystemStatus } from "../types";

interface StatusBarProps {
  status: SystemStatus;
  gamepadConnected: boolean;
  showCompactClock: boolean;
  clock24h: boolean;
  onOpenStore: () => void;
  onOpenAdd: () => void;
  onOpenSettings: () => void;
}

function formatCompactTime(date: Date, use24h: boolean): string {
  return date.toLocaleTimeString(use24h ? "it-IT" : "en-US", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: !use24h,
  });
}

export const StatusBar: React.FC<StatusBarProps> = React.memo(
  ({
    status,
    gamepadConnected,
    showCompactClock,
    clock24h,
    onOpenStore,
    onOpenAdd,
    onOpenSettings,
  }) => {
    const [now, setNow] = useState<Date>(() => new Date());

    useEffect(() => {
      if (!showCompactClock) return;
      const timer = window.setInterval(() => setNow(new Date()), 15000);
      return () => window.clearInterval(timer);
    }, [showCompactClock]);

    return (
      <header className="relative z-20 flex items-center justify-between px-10 lg:px-14 pt-6 pb-1">
        {/* Left: Apple tvOS Liquid Glass Control Pill */}
        <div className="flex items-center gap-2.5 flex-wrap">
          <div
            className="liquid-glass-pill inline-flex items-center gap-3 px-4 py-1.5 rounded-full text-xs text-white/90"
            title={`Configurazione: ${status.config_path}`}
          >
            <span className="font-display font-semibold tracking-[0.16em] uppercase text-white/95">
              HomeTV
            </span>

            <span className="w-px h-3.5 bg-white/20" aria-hidden="true" />

            <span className="inline-flex items-center gap-1.5">
              <span
                className={`w-2 h-2 rounded-full ${
                  status.network_online
                    ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]"
                    : "bg-rose-400"
                }`}
              />
              <span className="text-white/85">Rete</span>
            </span>

            <span className="w-px h-3.5 bg-white/20" aria-hidden="true" />

            <span className="inline-flex items-center gap-1.5">
              <span
                className={`w-2 h-2 rounded-full ${
                  status.casaos_online
                    ? "bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.85)]"
                    : "bg-amber-300/80"
                }`}
              />
              <span className="text-white/85">CasaOS</span>
            </span>
          </div>

          <button
            type="button"
            onClick={onOpenStore}
            title="Apri Catalogo & Store App"
            className="liquid-glass-pill tv-pill-btn inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium text-white cursor-pointer"
          >
            <svg viewBox="0 0 16 16" fill="none" className="w-3.5 h-3.5">
              <path
                d="M2.5 5.25H13.5L12.75 12.75C12.68 13.45 12.1 14 11.4 14H4.6C3.9 14 3.32 13.45 3.25 12.75L2.5 5.25Z"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
              <path
                d="M5.5 5.25V4C5.5 2.62 6.62 1.5 8 1.5C9.38 1.5 10.5 2.62 10.5 4V5.25"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
            <span>Store</span>
          </button>

          <button
            type="button"
            onClick={onOpenAdd}
            title="Aggiungi nuova app (A o +)"
            className="liquid-glass-pill tv-pill-btn inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium text-white cursor-pointer"
          >
            <svg viewBox="0 0 16 16" fill="none" className="w-3.5 h-3.5">
              <path
                d="M8 3.25V12.75M3.25 8H12.75"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
              />
            </svg>
            <span>Aggiungi</span>
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            title="Impostazioni HomeTV (S)"
            aria-label="Impostazioni"
            className="liquid-glass-pill tv-pill-btn inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium text-white cursor-pointer"
          >
            <svg viewBox="0 0 20 20" fill="none" className="w-3.5 h-3.5">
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
            <span>Impostazioni</span>
          </button>

          {gamepadConnected && (
            <span className="liquid-glass-pill inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-medium text-emerald-100">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
              Controller Xbox
            </span>
          )}
        </div>

        {/* Right: compact clock only when user chooses compact clock mode */}
        {showCompactClock ? (
          <time className="liquid-glass-pill px-4 py-1.5 rounded-full text-sm font-semibold tabular-nums text-white">
            {formatCompactTime(now, clock24h)}
          </time>
        ) : (
          <div aria-hidden="true" />
        )}
      </header>
    );
  }
);

StatusBar.displayName = "StatusBar";
