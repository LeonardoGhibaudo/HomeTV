import React, { useEffect, useRef } from "react";
import { AppEntry } from "../types";
import { AppIcon } from "./AppIcon";

interface AppCardProps {
  app: AppEntry;
  isFocused: boolean;
  showLabel: boolean;
  accentOverride?: string;
  onFocus: () => void;
  onActivate: () => void;
  onDelete: (app: AppEntry) => void;
}

function getScrollBehavior(): ScrollBehavior {
  if (typeof window !== "undefined" && window.matchMedia) {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "auto"
      : "smooth";
  }
  return "smooth";
}

export const AppCard: React.FC<AppCardProps> = React.memo(
  ({
    app,
    isFocused,
    showLabel,
    accentOverride,
    onFocus,
    onActivate,
    onDelete,
  }) => {
    const cardRef = useRef<HTMLDivElement>(null);
    const accent = accentOverride || app.accent || "#38BDF8";

    useEffect(() => {
      if (isFocused && cardRef.current) {
        cardRef.current.scrollIntoView({
          behavior: getScrollBehavior(),
          block: "nearest",
          inline: "nearest",
        });
      }
    }, [isFocused]);

    return (
      <div ref={cardRef} className="flex flex-col items-center contain-card">
        {/* Outer lifting shell: NOT overflow-hidden so focus glow & shadow are never clipped */}
        <div
          role="button"
          tabIndex={0}
          aria-label={`Avvia ${app.name}`}
          aria-pressed={isFocused}
          onMouseEnter={onFocus}
          onFocus={onFocus}
          onClick={onActivate}
          style={{ "--card-glow": `${accent}88` } as React.CSSProperties}
          className={`tv-card-shell group aspect-video w-full cursor-pointer outline-none ${
            isFocused
              ? "tv-card-shell-focused z-10 opacity-100"
              : "opacity-90 hover:opacity-100"
          }`}
        >
          {/* Unclipped outer luminous focus ring + glow */}
          <div className="tv-card-focus-ring" aria-hidden="true" />

          {/* Inner clipped Liquid Glass surface */}
          <div
            style={{
              background: `linear-gradient(140deg, ${accent}38 0%, rgba(18, 23, 38, 0.58) 54%, rgba(10, 13, 22, 0.76) 100%)`,
            }}
            className="tv-card-surface relative w-full h-full rounded-[20px] overflow-hidden flex items-center justify-center p-5"
          >
            {/* Specular liquid glass diagonal sheen */}
            <div
              className={`pointer-events-none absolute inset-0 liquid-sheen transition-opacity duration-250 ${
                isFocused ? "opacity-100" : "opacity-45"
              }`}
              aria-hidden="true"
            />

            {/* Soft colored inner aura */}
            <div
              className={`pointer-events-none absolute -top-10 -left-10 w-40 h-40 rounded-full transition-opacity duration-300 ${
                isFocused ? "opacity-45" : "opacity-20"
              }`}
              style={{
                background: `radial-gradient(circle, ${accent} 0%, transparent 72%)`,
              }}
              aria-hidden="true"
            />

            {/* Subtle remove button in top-right corner */}
            <button
              type="button"
              title={`Rimuovi ${app.name}`}
              aria-label={`Rimuovi ${app.name}`}
              onClick={(e) => {
                e.stopPropagation();
                onDelete(app);
              }}
              className={`tv-pill-btn absolute top-2.5 right-2.5 z-20 w-7 h-7 rounded-full flex items-center justify-center bg-black/60 border border-white/20 text-white/85 hover:bg-rose-500/90 hover:text-white cursor-pointer ${
                isFocused
                  ? "opacity-80 hover:opacity-100"
                  : "opacity-0 group-hover:opacity-85"
              }`}
            >
              <svg viewBox="0 0 20 20" fill="none" className="w-3.5 h-3.5">
                <path
                  d="M6 6L14 14M14 6L6 14"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
            </button>

            {/* Center crisp artwork */}
            <div
              className={`relative z-10 flex items-center justify-center transition-transform duration-250 ${
                isFocused ? "scale-110" : "scale-100"
              }`}
            >
              <AppIcon
                icon={app.icon}
                className="w-14 h-14 lg:w-[4.25rem] lg:h-[4.25rem] text-white drop-shadow-[0_8px_20px_rgba(0,0,0,0.45)]"
              />
            </div>
          </div>
        </div>

        {/* Classic tvOS floating label underneath card */}
        {showLabel && (
          <span
            className={`mt-2.5 text-sm lg:text-[15px] font-medium tracking-tight truncate max-w-full px-2 transition-[transform,opacity] duration-200 ${
              isFocused
                ? "text-white opacity-100 translate-y-0.5 drop-shadow-[0_2px_10px_rgba(0,0,0,0.8)]"
                : "text-white opacity-60 translate-y-0"
            }`}
          >
            {app.name}
          </span>
        )}
      </div>
    );
  }
);

AppCard.displayName = "AppCard";

interface AddAppCardProps {
  isFocused: boolean;
  showLabel: boolean;
  onFocus: () => void;
  onActivate: () => void;
}

export const AddAppCard: React.FC<AddAppCardProps> = React.memo(
  ({ isFocused, showLabel, onFocus, onActivate }) => {
    const cardRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
      if (isFocused && cardRef.current) {
        cardRef.current.scrollIntoView({
          behavior: getScrollBehavior(),
          block: "nearest",
          inline: "nearest",
        });
      }
    }, [isFocused]);

    return (
      <div ref={cardRef} className="flex flex-col items-center contain-card">
        <div
          role="button"
          tabIndex={0}
          aria-label="Aggiungi nuova applicazione"
          aria-pressed={isFocused}
          onMouseEnter={onFocus}
          onFocus={onFocus}
          onClick={onActivate}
          style={
            {
              "--card-glow": "rgba(255, 255, 255, 0.38)",
            } as React.CSSProperties
          }
          className={`tv-card-shell aspect-video w-full cursor-pointer outline-none ${
            isFocused
              ? "tv-card-shell-focused z-10 opacity-100"
              : "opacity-80 hover:opacity-100"
          }`}
        >
          <div className="tv-card-focus-ring" aria-hidden="true" />
          <div
            style={{
              background:
                "linear-gradient(140deg, rgba(255, 255, 255, 0.14) 0%, rgba(20, 24, 38, 0.48) 100%)",
            }}
            className="tv-card-surface relative w-full h-full rounded-[20px] overflow-hidden border-dashed flex items-center justify-center p-5"
          >
            <div
              className={`pointer-events-none absolute inset-0 liquid-sheen transition-opacity duration-250 ${
                isFocused ? "opacity-90" : "opacity-35"
              }`}
              aria-hidden="true"
            />
            <div
              className={`relative z-10 w-12 h-12 rounded-full bg-white/15 border border-white/30 flex items-center justify-center text-white shadow-inner transition-transform duration-250 ${
                isFocused ? "scale-110" : "scale-100"
              }`}
            >
              <svg viewBox="0 0 24 24" fill="none" className="w-6 h-6">
                <path
                  d="M12 5V19M5 12H19"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
              </svg>
            </div>
          </div>
        </div>

        {showLabel && (
          <span
            className={`mt-2.5 text-sm lg:text-[15px] font-medium tracking-tight transition-[transform,opacity] duration-200 ${
              isFocused
                ? "text-white opacity-100 translate-y-0.5 drop-shadow-[0_2px_10px_rgba(0,0,0,0.8)]"
                : "text-white opacity-55 translate-y-0"
            }`}
          >
            Aggiungi App
          </span>
        )}
      </div>
    );
  }
);

AddAppCard.displayName = "AddAppCard";
