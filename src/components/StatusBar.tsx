import React, { useEffect, useState } from "react";
import { t } from "../lib/i18n";
import { FocusZone, SystemStatus, UiLanguage } from "../types";

interface StatusBarProps {
  status: SystemStatus;
  gamepadConnected: boolean;
  showCompactClock: boolean;
  clock24h: boolean;
  language?: UiLanguage;
  activeZone: FocusZone;
  topbarIndex: number;
  effectiveCssWidth?: number;
  onOpenSearch: () => void;
  onOpenCasaos?: () => void;
  onOpenStore: () => void;
  onOpenAdd?: () => void;
  onOpenSettings: () => void;
  onOpenControlCenter: () => void;
  onFocusTopbarItem: (idx: number) => void;
  showClock?: boolean;
  showTopShelf?: boolean;
  casaosOnline?: boolean;
  updateVersion?: string | null;
  onOpenUpdate?: () => void;
}

function splitCompactTime(
  date: Date,
  use24h: boolean
): { hours: string; minutes: string; period?: string } {
  const raw = date.toLocaleTimeString(use24h ? "it-IT" : "en-US", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: !use24h,
  });
  const [hm, period] = raw.split(" ");
  const [hours = "00", minutes = "00"] = hm.split(":");
  return { hours, minutes, period };
}

function formatModularDate(date: Date, lang: UiLanguage): string {
  return date.toLocaleDateString(lang === "it" ? "it-IT" : "en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function greetingKeyForHour(hour: number) {
  if (hour >= 5 && hour < 12) return "goodMorning" as const;
  if (hour >= 12 && hour < 18) return "goodAfternoon" as const;
  if (hour >= 18 && hour < 22) return "goodEvening" as const;
  return "goodNight" as const;
}

export const StatusBar: React.FC<StatusBarProps> = React.memo(
  ({
    status,
    gamepadConnected,
    showCompactClock,
    clock24h,
    language = "en",
    activeZone,
    topbarIndex,
    effectiveCssWidth,
    onOpenSearch,
    onOpenCasaos,
    onOpenStore,
    onOpenSettings,
    onOpenControlCenter,
    onFocusTopbarItem,
    showClock,
    showTopShelf,
    casaosOnline,
    updateVersion,
    onOpenUpdate,
  }) => {
    const [now, setNow] = useState<Date>(() => new Date());
    const [pulseIdx, setPulseIdx] = useState(0);
    const cssWidth =
      effectiveCssWidth ??
      (typeof window !== "undefined" ? window.innerWidth : 1280);

    const effectiveCompactClock =
      showClock === undefined
        ? showCompactClock
        : showClock &&
          (showCompactClock || showTopShelf === false || cssWidth < 1024);

    useEffect(() => {
      if (!effectiveCompactClock) return;
      setNow(new Date());
      const timer = window.setInterval(() => setNow(new Date()), 15000);
      const rot = window.setInterval(
        () => setPulseIdx((p) => (p + 1) % 3),
        10000
      );
      return () => {
        window.clearInterval(timer);
        window.clearInterval(rot);
      };
    }, [effectiveCompactClock]);

    const isCasaosOnline = casaosOnline ?? status.casaos_online;

    const isFocused = (idx: number) =>
      activeZone === "topbar" && topbarIndex === idx;

    const pillClass = (idx: number) =>
      `liquid-glass-pill tv-pill-btn inline-flex items-center gap-1.5 px-2.5 lg:px-3 py-1.5 rounded-full text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 ${
        isFocused(idx)
          ? "tv-pill-focused tv-active-light"
          : "text-white/95 hover:text-white"
      }`;

    return (
      <header className="relative z-20 flex flex-wrap items-center justify-between gap-2 lg:gap-3 px-6 sm:px-8 lg:px-14 pt-4 lg:pt-5 pb-1">
        {/* Left: Apple tvOS Status Capsule + 6 Interactive Navigation Pills (py-3 -my-2 px-3 -mx-3 prevents focus glow clipping) */}
        <div
          role="toolbar"
          aria-label="Barra di stato e azioni"
          className={`flex items-center ${
            cssWidth >= 1360 ? "flex-nowrap" : "flex-wrap"
          } gap-1.5 lg:gap-2 min-w-0 py-3 -my-2 px-3 -mx-3`}
        >
          <div
            className="liquid-glass-pill inline-flex items-center gap-2 lg:gap-2.5 px-3 lg:px-3.5 py-1.5 rounded-full text-xs text-white/90 whitespace-nowrap shrink-0"
            title={`Configurazione: ${status.config_path}`}
          >
            <span className="font-display font-semibold tracking-[0.16em] uppercase text-white">
              HomeTV
            </span>

            <span className="w-px h-3.5 bg-white/20" aria-hidden="true" />

            <span
              className="inline-flex items-center gap-1.5"
              title={status.network_online ? "Rete online" : "Rete offline"}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  status.network_online ? "bg-emerald-400" : "bg-rose-400"
                }`}
              />
              <span
                className={`w-2 h-2 rounded-full ${
                  isCasaosOnline ? "bg-sky-400" : "bg-amber-300/85"
                }`}
                title={isCasaosOnline ? "CasaOS online" : "CasaOS offline"}
              />
            </span>
          </div>

          {/* 0: Cerca / App Switcher */}
          <button
            type="button"
            data-topbar-index={0}
            aria-label="Cerca e App Switcher"
            title="Cerca app e recenti (/ o Pad X)"
            onFocus={() => onFocusTopbarItem(0)}
            onClick={() => {
              onFocusTopbarItem(0);
              onOpenSearch();
            }}
            className={pillClass(0)}
          >
            <svg viewBox="0 0 16 16" fill="none" className="w-3.5 h-3.5">
              <circle
                cx="7"
                cy="7"
                r="4.5"
                stroke="currentColor"
                strokeWidth="1.6"
              />
              <path
                d="M10.5 10.5L13.5 13.5"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
            <span>{t(language, "search")}</span>
          </button>

          {/* 1: CasaOS Server Manager */}
          <button
            type="button"
            data-topbar-index={1}
            aria-label="CasaOS"
            title="Gestione server CasaOS (H)"
            onFocus={() => onFocusTopbarItem(1)}
            onClick={() => {
              onFocusTopbarItem(1);
              onOpenCasaos?.();
            }}
            className={pillClass(1)}
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                isCasaosOnline
                  ? isFocused(1)
                    ? "bg-sky-600"
                    : "bg-sky-400"
                  : isFocused(1)
                    ? "bg-amber-600"
                    : "bg-amber-300"
              }`}
              aria-hidden="true"
            />
            <svg viewBox="0 0 16 16" fill="none" className="w-3.5 h-3.5">
              <rect
                x="2.25"
                y="2.75"
                width="11.5"
                height="4.25"
                rx="1.25"
                stroke="currentColor"
                strokeWidth="1.45"
              />
              <rect
                x="2.25"
                y="9"
                width="11.5"
                height="4.25"
                rx="1.25"
                stroke="currentColor"
                strokeWidth="1.45"
              />
              <circle cx="4.75" cy="4.85" r="0.75" fill="currentColor" />
              <circle cx="4.75" cy="11.15" r="0.75" fill="currentColor" />
            </svg>
            <span>CasaOS</span>
          </button>

          {/* 2: Store & Aggiungi */}
          <button
            type="button"
            data-topbar-index={2}
            aria-label="Store"
            title="Apri Store & Aggiungi App (A o +)"
            onFocus={() => onFocusTopbarItem(2)}
            onClick={() => {
              onFocusTopbarItem(2);
              onOpenStore();
            }}
            className={pillClass(2)}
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
            <span>{t(language, "appStore")}</span>
          </button>

          {/* 3: Impostazioni */}
          <button
            type="button"
            data-topbar-index={3}
            aria-label="Impostazioni"
            title="Impostazioni HomeTV (S)"
            onFocus={() => onFocusTopbarItem(3)}
            onClick={() => {
              onFocusTopbarItem(3);
              onOpenSettings();
            }}
            className={pillClass(3)}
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
            <span className="hidden sm:inline">{t(language, "settings")}</span>
            {updateVersion && (
              <span
                className="w-2 h-2 rounded-full bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.95)]"
                aria-hidden="true"
              />
            )}
          </button>

          {/* 4: Centro di Controllo */}
          <button
            type="button"
            data-topbar-index={4}
            aria-label="Centro di Controllo"
            title="Centro di Controllo (C o Pad Start)"
            onFocus={() => onFocusTopbarItem(4)}
            onClick={() => {
              onFocusTopbarItem(4);
              onOpenControlCenter();
            }}
            className={pillClass(4)}
          >
            <svg viewBox="0 0 16 16" fill="none" className="w-3.5 h-3.5">
              <path
                d="M2.5 5H13.5M2.5 11H13.5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
              <circle cx="5.5" cy="5" r="1.6" fill="currentColor" />
              <circle cx="10.5" cy="11" r="1.6" fill="currentColor" />
            </svg>
            <span>{t(language, "control")}</span>
          </button>

          {updateVersion && onOpenUpdate && (
            <button
              type="button"
              onClick={onOpenUpdate}
              title={`Aggiornamento HomeTV v${updateVersion} disponibile`}
              className="liquid-glass-pill tv-pill-btn inline-flex items-center gap-1.5 px-2.5 lg:px-3 py-1.5 rounded-full text-[0.6875rem] font-semibold text-sky-100 border-sky-300/40 cursor-pointer whitespace-nowrap shrink-0"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-sky-300 shadow-[0_0_8px_rgba(125,211,252,0.95)] shrink-0" />
              <span>
                {cssWidth >= 1150
                  ? `Aggiornamento v${updateVersion}`
                  : `v${updateVersion}`}
              </span>
            </button>
          )}

          {gamepadConnected && (
            <span
              title="Controller Xbox connesso"
              aria-label="Controller Xbox connesso"
              className="liquid-glass-pill hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-[0.6875rem] font-medium text-emerald-100 whitespace-nowrap shrink-0"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
              <svg
                viewBox="0 0 20 20"
                fill="none"
                className="w-3.5 h-3.5 text-emerald-200 shrink-0"
                aria-hidden="true"
              >
                <path
                  d="M5.2 6.5H14.8C16.5 6.5 17.6 8 17.3 9.7L16.5 13.7C16.3 14.7 15.2 15.3 14.3 14.9L12.1 13.7H7.9L5.7 14.9C4.8 15.3 3.7 14.7 3.5 13.7L2.7 9.7C2.4 8 3.5 6.5 5.2 6.5Z"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                />
                <circle cx="13.4" cy="9.4" r="0.8" fill="currentColor" />
                <circle cx="14.9" cy="10.7" r="0.8" fill="currentColor" />
              </svg>
              <span>
                {cssWidth >= 1440
                  ? t(language, "xboxPad")
                  : t(language, "pad")}
              </span>
            </span>
          )}
        </div>

        {/* Right: Modular Dynamic Clock + Rotating Ambient Status Pill */}
        {effectiveCompactClock ? (
          <time className="liquid-glass-pill inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full whitespace-nowrap shrink-0">
            {cssWidth >= 1200 && (
              <>
                <span className="text-[11px] font-medium text-white/65">
                  {pulseIdx === 0
                    ? t(language, greetingKeyForHour(now.getHours()))
                    : pulseIdx === 1
                      ? isCasaosOnline
                        ? t(language, "serverOnline")
                        : t(language, "serverOffline")
                      : t(language, "ramMode")}
                </span>
                <span className="w-px h-3 bg-white/15" aria-hidden="true" />
              </>
            )}
            <span className="text-[11px] font-medium uppercase tracking-wider text-white/60">
              {formatModularDate(now, language)}
            </span>
            <span className="font-display text-sm font-bold tabular-nums text-white tracking-tight">
              {splitCompactTime(now, clock24h).hours}
              <span className="animate-dynamic-colon mx-[1px]">:</span>
              {splitCompactTime(now, clock24h).minutes}
              {splitCompactTime(now, clock24h).period
                ? ` ${splitCompactTime(now, clock24h).period}`
                : ""}
            </span>
          </time>
        ) : (
          <div aria-hidden="true" className="shrink-0" />
        )}
      </header>
    );
  }
);

StatusBar.displayName = "StatusBar";
