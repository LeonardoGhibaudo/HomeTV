import React, { useCallback, useEffect, useRef } from "react";
import { getInputModality, setInputModality } from "../hooks/useNavigation";
import { AnimationIntensity, AppEntry } from "../types";
import { AppIcon } from "./AppIcon";

interface AppCardProps {
  app: AppEntry;
  index?: number;
  isFocused: boolean;
  showLabel: boolean;
  accentOverride?: string;
  animationsEnabled?: boolean;
  animationIntensity?: AnimationIntensity;
  reducedEffects?: boolean;
  parallaxTilt?: boolean;
  onFocus?: () => void;
  onFocusIndex?: (index: number) => void;
  onActivate?: () => void;
  onActivateApp?: (app: AppEntry) => void;
  onDelete: (app: AppEntry) => void;
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function getScrollBehavior(
  animationsEnabled: boolean,
  animationIntensity: AnimationIntensity
): ScrollBehavior {
  if (
    !animationsEnabled ||
    animationIntensity === "minimal" ||
    prefersReducedMotion()
  ) {
    return "auto";
  }
  return "smooth";
}

function resetTiltVars(el: HTMLElement | null): void {
  if (!el) return;
  el.style.setProperty("--tilt-x", "0deg");
  el.style.setProperty("--tilt-y", "0deg");
  el.style.setProperty("--icon-tx", "0px");
  el.style.setProperty("--icon-ty", "0px");
  el.style.setProperty("--sheen-tx", "0%");
  el.style.setProperty("--sheen-ty", "0%");
}

export const AppCard: React.FC<AppCardProps> = React.memo(
  ({
    app,
    index = 0,
    isFocused,
    showLabel,
    accentOverride,
    animationsEnabled = true,
    animationIntensity = "full",
    reducedEffects = false,
    parallaxTilt = true,
    onFocus,
    onFocusIndex,
    onActivate,
    onActivateApp,
    onDelete,
  }) => {
    const cardRef = useRef<HTMLDivElement>(null);
    const shellRef = useRef<HTMLDivElement>(null);
    const rafRef = useRef<number | null>(null);
    const impulseTimerRef = useRef<number | null>(null);
    const lastPointerPosRef = useRef<{ x: number; y: number } | null>(null);
    const prevFocusedRef = useRef(false);

    const accent = accentOverride || app.accent || "#38BDF8";
    const isMinimalMotion =
      !animationsEnabled ||
      animationIntensity === "minimal" ||
      prefersReducedMotion();
    const tiltActive = !isMinimalMotion && parallaxTilt && !reducedEffects;

    useEffect(() => {
      if (isFocused && cardRef.current) {
        cardRef.current.scrollIntoView({
          behavior: getScrollBehavior(animationsEnabled, animationIntensity),
          block: "nearest",
          inline: "nearest",
        });
      }
    }, [isFocused, animationsEnabled, animationIntensity]);

    // Brief directional GPU tilt impulse on keyboard/gamepad focus entry; reset on blur
    useEffect(() => {
      const wasFocused = prevFocusedRef.current;
      prevFocusedRef.current = isFocused;

      if (!isFocused) {
        if (rafRef.current !== null) {
          cancelAnimationFrame(rafRef.current);
          rafRef.current = null;
        }
        if (impulseTimerRef.current !== null) {
          window.clearTimeout(impulseTimerRef.current);
          impulseTimerRef.current = null;
        }
        resetTiltVars(shellRef.current);
        return;
      }

      if (!wasFocused && tiltActive && getInputModality() === "key") {
        const shell = shellRef.current;
        if (shell) {
          const factor = animationIntensity === "balanced" ? 0.65 : 1;
          shell.style.setProperty("--tilt-x", `${(-2.2 * factor).toFixed(2)}deg`);
          shell.style.setProperty("--tilt-y", `${(2.6 * factor).toFixed(2)}deg`);
          shell.style.setProperty("--icon-tx", `${(-3 * factor).toFixed(2)}px`);
          shell.style.setProperty("--icon-ty", `${(-2 * factor).toFixed(2)}px`);
          shell.style.setProperty("--sheen-tx", `${(-6 * factor).toFixed(2)}%`);
          shell.style.setProperty("--sheen-ty", `${(-4 * factor).toFixed(2)}%`);
          impulseTimerRef.current = window.setTimeout(() => {
            impulseTimerRef.current = null;
            resetTiltVars(shellRef.current);
          }, 95);
        }
      }
    }, [isFocused, tiltActive, animationIntensity]);

    useEffect(() => {
      if (!tiltActive) {
        resetTiltVars(shellRef.current);
      }
    }, [tiltActive]);

    useEffect(() => {
      return () => {
        if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
        if (impulseTimerRef.current !== null) {
          window.clearTimeout(impulseTimerRef.current);
        }
      };
    }, []);

    const triggerFocus = useCallback(() => {
      if (onFocusIndex) {
        onFocusIndex(index);
      } else {
        onFocus?.();
      }
    }, [index, onFocus, onFocusIndex]);

    const triggerActivate = useCallback(() => {
      if (onActivateApp) {
        onActivateApp(app);
      } else {
        onActivate?.();
      }
    }, [app, onActivate, onActivateApp]);

    const handlePointerMove = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        const prev = lastPointerPosRef.current;
        if (prev) {
          const dx = e.clientX - prev.x;
          const dy = e.clientY - prev.y;
          if (dx * dx + dy * dy > 16) {
            setInputModality("pointer");
            if (!isFocused) {
              triggerFocus();
            }
            lastPointerPosRef.current = { x: e.clientX, y: e.clientY };
          }
        } else {
          lastPointerPosRef.current = { x: e.clientX, y: e.clientY };
        }

        if (!tiltActive) return;
        const shell = shellRef.current;
        if (!shell) return;

        const rect = shell.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;

        const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
        const clampedX = Math.max(-1, Math.min(1, nx));
        const clampedY = Math.max(-1, Math.min(1, ny));

        if (rafRef.current !== null) {
          cancelAnimationFrame(rafRef.current);
        }
        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = null;
          const target = shellRef.current;
          if (!target) return;
          const factor = animationIntensity === "balanced" ? 0.65 : 1;
          target.style.setProperty(
            "--tilt-x",
            `${(-clampedY * 5.2 * factor).toFixed(2)}deg`
          );
          target.style.setProperty(
            "--tilt-y",
            `${(clampedX * 5.5 * factor).toFixed(2)}deg`
          );
          target.style.setProperty(
            "--icon-tx",
            `${(clampedX * 5.5 * factor).toFixed(2)}px`
          );
          target.style.setProperty(
            "--icon-ty",
            `${(clampedY * 4.2 * factor).toFixed(2)}px`
          );
          target.style.setProperty(
            "--sheen-tx",
            `${(clampedX * 14 * factor).toFixed(2)}%`
          );
          target.style.setProperty(
            "--sheen-ty",
            `${(clampedY * 10 * factor).toFixed(2)}%`
          );
        });
      },
      [isFocused, triggerFocus, tiltActive, animationIntensity]
    );

    const handlePointerLeave = useCallback(() => {
      lastPointerPosRef.current = null;
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      resetTiltVars(shellRef.current);
    }, []);

    return (
      <div
        ref={cardRef}
        data-app-card-id={app.id}
        className="flex flex-col items-center contain-card scroll-mt-6 scroll-mb-8"
      >
        {/* Outer lifting shell: sibling main button + delete button (zero nested interactive elements) */}
        <div
          ref={shellRef}
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
          style={{ "--card-glow": `${accent}88` } as React.CSSProperties}
          className={`tv-card-shell group aspect-video w-full ${
            isFocused
              ? "tv-card-shell-focused z-10 opacity-100"
              : "opacity-90 hover:opacity-100"
          }`}
        >
          <div className="tv-card-tilt-layer relative w-full h-full">
            {/* Unclipped outer luminous focus ring + glow */}
            <div className="tv-card-focus-ring" aria-hidden="true" />

            {/* Sibling primary activation button */}
            <button
              type="button"
              aria-label={`Avvia ${app.name}`}
              aria-pressed={isFocused}
              onFocus={triggerFocus}
              onClick={triggerActivate}
              style={{
                background: reducedEffects
                  ? `linear-gradient(140deg, ${accent}2e 0%, rgba(18, 23, 38, 0.9) 62%, rgba(10, 13, 22, 0.96) 100%)`
                  : `linear-gradient(140deg, ${accent}38 0%, rgba(18, 23, 38, 0.58) 54%, rgba(10, 13, 22, 0.76) 100%)`,
              }}
              className="tv-card-surface relative w-full h-full overflow-hidden flex items-center justify-center cursor-pointer outline-none"
            >
              {/* Specular liquid glass diagonal sheen */}
              {!reducedEffects && (
                <div
                  className={`pointer-events-none absolute -inset-4 liquid-sheen tv-card-sheen-layer ${
                    isFocused ? "opacity-100" : "opacity-45"
                  }`}
                  aria-hidden="true"
                />
              )}

              {/* Soft colored inner aura (suppressed in reducedEffects) */}
              {!reducedEffects && (
                <div
                  className={`tv-ambient-bloom pointer-events-none absolute -top-10 -left-10 w-40 h-40 rounded-full transition-opacity duration-300 ${
                    isFocused ? "opacity-45" : "opacity-20"
                  }`}
                  style={{
                    background: `radial-gradient(circle, ${accent} 0%, transparent 72%)`,
                  }}
                  aria-hidden="true"
                />
              )}

              {/* Center crisp artwork with depth parallax */}
              <div className="relative z-10 flex items-center justify-center tv-card-icon-layer">
                <AppIcon
                  icon={app.icon}
                  className={`tv-card-icon-svg text-white ${
                    reducedEffects
                      ? ""
                      : "drop-shadow-[0_4px_12px_rgba(0,0,0,0.4)]"
                  }`}
                />
              </div>
            </button>

            {/* Sibling remove button in top-right corner */}
            <button
              type="button"
              title={`Rimuovi ${app.name}`}
              aria-label={`Rimuovi ${app.name}`}
              onClick={(e) => {
                e.stopPropagation();
                onDelete(app);
              }}
              className={`tv-pill-btn absolute top-2.5 right-2.5 z-30 w-7 h-7 rounded-full flex items-center justify-center bg-black/65 border border-white/25 text-white/85 hover:bg-rose-500/90 hover:text-white cursor-pointer ${
                isFocused
                  ? "opacity-85 hover:opacity-100"
                  : "opacity-0 group-hover:opacity-85 focus-visible:opacity-100"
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
          </div>
        </div>

        {/* Classic tvOS floating label underneath card */}
        {showLabel && (
          <span
            className={`tv-card-label font-medium tracking-tight truncate max-w-full px-2 ${
              isFocused
                ? `text-white opacity-100 ${
                    isMinimalMotion ? "translate-y-0" : "translate-y-0.5"
                  } ${reducedEffects ? "" : "drop-shadow-[0_2px_6px_rgba(0,0,0,0.7)]"}`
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
  index?: number;
  isFocused: boolean;
  showLabel: boolean;
  animationsEnabled?: boolean;
  animationIntensity?: AnimationIntensity;
  reducedEffects?: boolean;
  onFocus?: () => void;
  onFocusIndex?: (index: number) => void;
  onActivate: () => void;
}

export const AddAppCard: React.FC<AddAppCardProps> = React.memo(
  ({
    index,
    isFocused,
    showLabel,
    animationsEnabled = true,
    animationIntensity = "full",
    reducedEffects = false,
    onFocus,
    onFocusIndex,
    onActivate,
  }) => {
    const cardRef = useRef<HTMLDivElement>(null);
    const lastPointerPosRef = useRef<{ x: number; y: number } | null>(null);
    const isMinimalMotion =
      !animationsEnabled ||
      animationIntensity === "minimal" ||
      prefersReducedMotion();

    useEffect(() => {
      if (isFocused && cardRef.current) {
        cardRef.current.scrollIntoView({
          behavior: getScrollBehavior(animationsEnabled, animationIntensity),
          block: "nearest",
          inline: "nearest",
        });
      }
    }, [isFocused, animationsEnabled, animationIntensity]);

    const triggerFocus = useCallback(() => {
      if (onFocusIndex && typeof index === "number") {
        onFocusIndex(index);
      } else {
        onFocus?.();
      }
    }, [index, onFocus, onFocusIndex]);

    const handlePointerMove = useCallback(
      (e: React.PointerEvent<HTMLButtonElement>) => {
        const prev = lastPointerPosRef.current;
        if (prev) {
          const dx = e.clientX - prev.x;
          const dy = e.clientY - prev.y;
          if (dx * dx + dy * dy > 16) {
            setInputModality("pointer");
            if (!isFocused) {
              triggerFocus();
            }
            lastPointerPosRef.current = { x: e.clientX, y: e.clientY };
          }
        } else {
          lastPointerPosRef.current = { x: e.clientX, y: e.clientY };
        }
      },
      [isFocused, triggerFocus]
    );

    return (
      <div
        ref={cardRef}
        data-app-card-id="__add__"
        className="flex flex-col items-center contain-card scroll-mt-6 scroll-mb-8"
      >
        <div
          style={
            {
              "--card-glow": "rgba(255, 255, 255, 0.38)",
            } as React.CSSProperties
          }
          className={`tv-card-shell aspect-video w-full ${
            isFocused
              ? "tv-card-shell-focused z-10 opacity-100"
              : "opacity-80 hover:opacity-100"
          }`}
        >
          <div className="tv-card-focus-ring" aria-hidden="true" />
          <button
            type="button"
            aria-label="Aggiungi nuova applicazione"
            aria-pressed={isFocused}
            onPointerMove={handlePointerMove}
            onPointerLeave={() => {
              lastPointerPosRef.current = null;
            }}
            onFocus={triggerFocus}
            onClick={onActivate}
            style={{
              background: reducedEffects
                ? "linear-gradient(140deg, rgba(255, 255, 255, 0.12) 0%, rgba(16, 20, 32, 0.92) 100%)"
                : "linear-gradient(140deg, rgba(255, 255, 255, 0.14) 0%, rgba(20, 24, 38, 0.48) 100%)",
            }}
            className="tv-card-surface relative w-full h-full overflow-hidden border-dashed flex items-center justify-center cursor-pointer outline-none"
          >
            {!reducedEffects && (
              <div
                className={`pointer-events-none absolute inset-0 liquid-sheen transition-opacity duration-200 ${
                  isFocused ? "opacity-90" : "opacity-35"
                }`}
                aria-hidden="true"
              />
            )}
            <div
              className={`relative z-10 w-12 h-12 rounded-full bg-white/15 border border-white/30 flex items-center justify-center text-white transition-transform duration-200 ${
                isFocused && !isMinimalMotion ? "scale-110" : "scale-100"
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
          </button>
        </div>

        {showLabel && (
          <span
            className={`tv-card-label font-medium tracking-tight ${
              isFocused
                ? `text-white opacity-100 ${
                    isMinimalMotion ? "translate-y-0" : "translate-y-0.5"
                  } ${reducedEffects ? "" : "drop-shadow-[0_2px_6px_rgba(0,0,0,0.7)]"}`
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
