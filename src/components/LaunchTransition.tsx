import React, { useMemo } from "react";
import { AnimationIntensity, AppSettings, LaunchTransitionState } from "../types";
import { AppIcon } from "./AppIcon";

interface LaunchTransitionProps {
  state: LaunchTransitionState;
  settings: AppSettings;
  reducedEffects?: boolean;
  animationIntensity?: AnimationIntensity;
  onDismiss: () => void;
}

export const LaunchTransition: React.FC<LaunchTransitionProps> = React.memo(
  ({ state, settings, reducedEffects, animationIntensity, onDismiss }) => {
    const { phase, app, originRect, error } = state;

    const effectiveReduced = reducedEffects ?? settings.reduced_effects;
    const effectiveMotion = !settings.animations_enabled
      ? "reduced"
      : (animationIntensity ?? settings.animation_intensity);
    const isMinimalOrReduced =
      effectiveMotion === "minimal" || effectiveMotion === "reduced";

    const originTransform = useMemo(() => {
      const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
      const vh = typeof window !== "undefined" ? window.innerHeight : 720;
      const rect = originRect ?? {
        left: vw / 2 - 160,
        top: vh / 2 - 90,
        width: 320,
        height: 180,
      };
      const dx = rect.left + rect.width / 2 - vw / 2;
      const dy = rect.top + rect.height / 2 - vh / 2;
      const sx = Math.max(0.12, rect.width / Math.max(1, vw));
      const sy = Math.max(0.12, rect.height / Math.max(1, vh));
      return { dx, dy, sx, sy };
    }, [originRect]);

    if (phase === "idle" || !app) {
      return null;
    }

    const accent =
      settings.accent_mode === "custom"
        ? settings.custom_accent
        : app.accent || "#38BDF8";

    const isPressing = phase === "pressing";
    const isReturning = phase === "returning";
    const isActiveExternal = phase === "active_external";
    const isAnimatingTransform = isPressing || phase === "expanding" || isReturning;

    const backdropOpacity = isReturning ? 0 : isPressing ? 0.45 : 0.88;

    let stageTransform = "translate3d(0, 0, 0) scale3d(1, 1, 1)";
    let stageOpacity = 1;

    if (isMinimalOrReduced) {
      stageOpacity = isReturning ? 0 : isPressing ? 0.85 : 1;
    } else if (isPressing) {
      stageTransform = `translate3d(${originTransform.dx}px, ${originTransform.dy}px, 0) scale3d(${(originTransform.sx * 0.96).toFixed(4)}, ${(originTransform.sy * 0.96).toFixed(4)}, 1)`;
      stageOpacity = 0.92;
    } else if (isReturning) {
      stageTransform = `translate3d(${(originTransform.dx * 0.25).toFixed(1)}px, ${(originTransform.dy * 0.25).toFixed(1)}px, 0) scale3d(0.94, 0.94, 1)`;
      stageOpacity = 0;
    }

    const transitionDuration = isMinimalOrReduced
      ? isPressing
        ? "40ms"
        : isReturning
          ? "100ms"
          : "110ms"
      : effectiveMotion === "balanced"
        ? isPressing
          ? "60ms"
          : isReturning
            ? "200ms"
            : "220ms"
        : isPressing
          ? "80ms"
          : isReturning
            ? "300ms"
            : "360ms";

    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Avvio di ${app.name}`}
        onClick={onDismiss}
        className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden select-none cursor-pointer"
      >
        {/* Dimming backdrop layer — strictly opacity */}
        <div
          className={`pointer-events-none absolute inset-0 bg-[#04060d] ${
            isAnimatingTransform ? "will-change-[opacity]" : ""
          }`}
          style={{
            opacity: backdropOpacity,
            transition: `opacity ${transitionDuration} var(--tv-ease)`,
          }}
          aria-hidden="true"
        />

        {/* Expanding Liquid Glass Launch Stage — strictly transform + opacity */}
        <div
          className={`relative w-full h-full flex flex-col items-center justify-center px-8 text-center ${
            isAnimatingTransform ? "will-change-[transform,opacity]" : ""
          }`}
          style={{
            transform: stageTransform,
            opacity: stageOpacity,
            transition: `transform ${transitionDuration} var(--tv-ease), opacity ${transitionDuration} var(--tv-ease)`,
          }}
        >
          {/* Ambient radial accent glow (suppressed in reducedEffects or minimal motion) */}
          {!effectiveReduced && !isMinimalOrReduced && (
            <div
              className="tv-ambient-bloom pointer-events-none absolute w-[min(34rem,80vmin)] h-[min(34rem,80vmin)] rounded-full opacity-55"
              style={{
                background: `radial-gradient(circle, ${accent}52 0%, ${accent}18 42%, transparent 72%)`,
              }}
              aria-hidden="true"
            />
          )}

          <div
            onClick={(e) => {
              e.stopPropagation();
              onDismiss();
            }}
            className="liquid-glass-modal relative z-10 flex flex-col items-center rounded-[2rem] px-7 py-7 sm:px-10 sm:py-9 max-w-[min(28rem,90vw)] w-full"
          >
            <div
              className={`w-20 h-20 sm:w-24 sm:h-24 rounded-[1.5rem] flex items-center justify-center border border-white/25 mb-5 ${
                effectiveReduced ? "" : "shadow-[0_12px_28px_rgba(0,0,0,0.48)]"
              }`}
              style={{
                background: effectiveReduced
                  ? `linear-gradient(140deg, ${accent}38 0%, rgba(18, 23, 38, 0.92) 60%, rgba(10, 13, 22, 0.98) 100%)`
                  : `linear-gradient(140deg, ${accent}50 0%, rgba(18, 23, 38, 0.72) 60%, rgba(10, 13, 22, 0.88) 100%)`,
              }}
            >
              <AppIcon
                icon={app.icon}
                className={`w-12 h-12 sm:w-14 sm:h-14 text-white ${
                  effectiveReduced
                    ? ""
                    : "drop-shadow-[0_4px_12px_rgba(0,0,0,0.4)]"
                }`}
              />
            </div>

            <h2 className="font-display text-3xl font-semibold tracking-tight text-white">
              {app.name}
            </h2>

            {error ? (
              <p className="mt-2.5 text-sm text-rose-200">{error}</p>
            ) : (
              <p className="mt-2.5 text-sm text-white/75">
                {isActiveExternal
                  ? "In esecuzione · Premi Esc / B per tornare"
                  : `Avvio di ${app.name}...`}
              </p>
            )}

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDismiss();
              }}
              className="tv-pill-btn liquid-glass-pill mt-6 px-5 py-2 rounded-full text-xs font-medium text-white/95 hover:text-white cursor-pointer"
            >
              Torna a HomeTV (Esc)
            </button>
          </div>
        </div>
      </div>
    );
  }
);

LaunchTransition.displayName = "LaunchTransition";
