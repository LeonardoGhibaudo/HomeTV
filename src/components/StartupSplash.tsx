import React, { useCallback, useEffect, useRef, useState } from "react";
import { AnimationIntensity, StartupStyle } from "../types";

interface StartupSplashProps {
  styleVariant?: StartupStyle;
  reducedEffects?: boolean;
  animationIntensity?: AnimationIntensity;
  onBeginExit: () => void;
  onComplete: () => void;
}

const GEMINI_BOOT_MS = 2550;
const MINIMAL_BOOT_MS = 1400;
const BALANCED_GEMINI_BOOT_MS = 1650;
const BALANCED_MINIMAL_BOOT_MS = 950;
const EXIT_DURATION_MS = 540;
const BALANCED_EXIT_MS = 320;
const REDUCED_BOOT_MS = 100;
const REDUCED_EXIT_MS = 60;
const SKIP_ARM_DELAY_MS = 160;

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export const StartupSplash: React.FC<StartupSplashProps> = React.memo(
  ({
    styleVariant = "gemini_tvos",
    reducedEffects = false,
    animationIntensity = "full",
    onBeginExit,
    onComplete,
  }) => {
    const [exiting, setExiting] = useState(false);
    const exitedRef = useRef(false);
    const armedRef = useRef(false);
    const exitTimerRef = useRef<number | null>(null);
    const completeTimerRef = useRef<number | null>(null);

    const reducedMotion =
      prefersReducedMotion() || animationIntensity === "minimal";
    const isBalanced = !reducedMotion && animationIntensity === "balanced";
    const isGemini = styleVariant === "gemini_tvos";
    const exitDuration = reducedMotion
      ? REDUCED_EXIT_MS
      : isBalanced
        ? BALANCED_EXIT_MS
        : EXIT_DURATION_MS;

    const triggerExit = useCallback(() => {
      if (exitedRef.current) return;
      exitedRef.current = true;
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
      setExiting(true);
      onBeginExit();
      completeTimerRef.current = window.setTimeout(() => {
        onComplete();
      }, exitDuration);
    }, [exitDuration, onBeginExit, onComplete]);

    useEffect(() => {
      const bootMs = reducedMotion
        ? REDUCED_BOOT_MS
        : isBalanced
          ? isGemini
            ? BALANCED_GEMINI_BOOT_MS
            : BALANCED_MINIMAL_BOOT_MS
          : isGemini
            ? GEMINI_BOOT_MS
            : MINIMAL_BOOT_MS;

      const armTimer = window.setTimeout(() => {
        armedRef.current = true;
      }, SKIP_ARM_DELAY_MS);

      exitTimerRef.current = window.setTimeout(triggerExit, bootMs);

      return () => {
        window.clearTimeout(armTimer);
        if (exitTimerRef.current !== null) {
          window.clearTimeout(exitTimerRef.current);
        }
        if (completeTimerRef.current !== null) {
          window.clearTimeout(completeTimerRef.current);
        }
      };
    }, [isGemini, isBalanced, reducedMotion, triggerExit]);

    // Immediate non-blocking skip on user keyboard/pointer/gamepad input
    useEffect(() => {
      const handleKeyDown = (e: KeyboardEvent) => {
        if (!armedRef.current || e.key === "F11") return;
        triggerExit();
      };

      const handlePointerDown = () => {
        if (!armedRef.current) return;
        triggerExit();
      };

      window.addEventListener("keydown", handleKeyDown);
      window.addEventListener("pointerdown", handlePointerDown);

      let rafId: number | null = null;
      const checkGamepadPress = () => {
        if (exitedRef.current) return;
        const pads = navigator.getGamepads?.();
        if (pads) {
          for (const pad of pads) {
            if (!pad || !pad.connected) continue;
            if (armedRef.current && pad.buttons.some((btn) => btn?.pressed)) {
              triggerExit();
              return;
            }
          }
          if (Array.from(pads).some((p) => p?.connected)) {
            rafId = requestAnimationFrame(checkGamepadPress);
          }
        }
      };

      const onPadConnected = () => {
        if (!exitedRef.current && rafId === null) {
          rafId = requestAnimationFrame(checkGamepadPress);
        }
      };

      window.addEventListener("gamepadconnected", onPadConnected);
      checkGamepadPress();

      return () => {
        window.removeEventListener("keydown", handleKeyDown);
        window.removeEventListener("pointerdown", handlePointerDown);
        window.removeEventListener("gamepadconnected", onPadConnected);
        if (rafId !== null) cancelAnimationFrame(rafId);
      };
    }, [triggerExit]);

    return (
      <div
        role="presentation"
        aria-hidden={exiting}
        className={`fixed inset-0 z-50 flex items-center justify-center bg-[#04060d] splash-overlay ${
          exiting
            ? "splash-overlay-exiting pointer-events-none"
            : "pointer-events-auto"
        }`}
      >
        {/* Pixel / Gemini Intelligence luminous perimeter edge halo (suppressed in reducedEffects) */}
        {isGemini && !reducedEffects && (
          <div
            className="pointer-events-none absolute inset-0 animate-gemini-edge"
            style={{
              boxShadow:
                "inset 0 0 48px 6px rgba(66, 133, 244, 0.28), inset 0 0 110px 14px rgba(155, 114, 203, 0.2)",
            }}
            aria-hidden="true"
          />
        )}

        {/* Iridescent Gemini Intelligence orbiting prism aurora (suppressed in reducedEffects) */}
        {!reducedEffects && (
          <div
            className="tv-ambient-bloom pointer-events-none absolute w-[min(44rem,85vmin)] h-[min(44rem,85vmin)] rounded-full animate-gemini-orbit"
            style={{
              background: isGemini
                ? "conic-gradient(from 40deg, rgba(66,133,244,0.34), rgba(36,193,224,0.32), rgba(155,114,203,0.34), rgba(217,101,112,0.28), rgba(66,133,244,0.34))"
                : "radial-gradient(circle, rgba(56,189,248,0.22) 0%, rgba(37,99,235,0.08) 45%, transparent 72%)",
              maskImage:
                "radial-gradient(circle, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.5) 42%, transparent 72%)",
              WebkitMaskImage:
                "radial-gradient(circle, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.5) 42%, transparent 72%)",
            }}
            aria-hidden="true"
          />
        )}

        {/* Center tvOS Liquid Glass emblem + Gemini spark */}
        <div className="relative z-10 flex flex-col items-center text-center px-6">
          <div className="animate-splash-ring relative mb-6 sm:mb-7">
            {/* Soft iridescent halo directly behind the glass tile (suppressed via .splash-halo + prop in reducedEffects) */}
            {isGemini && !reducedEffects && (
              <div
                className="splash-halo pointer-events-none absolute -inset-3 rounded-[34px] opacity-65"
                style={{
                  background:
                    "linear-gradient(135deg, rgba(66,133,244,0.52), rgba(36,193,224,0.4), rgba(155,114,203,0.48), rgba(217,101,112,0.4))",
                }}
                aria-hidden="true"
              />
            )}

            <div className="relative w-24 h-24 sm:w-28 sm:h-28 rounded-[28px] sm:rounded-[32px] liquid-glass-pill flex items-center justify-center overflow-hidden">
              {/* Specular diagonal refraction sweep */}
              {!reducedEffects && !reducedMotion && (
                <div
                  className="pointer-events-none absolute -inset-y-10 -left-14 w-20 bg-gradient-to-r from-transparent via-white/55 to-transparent animate-splash-sweep"
                  aria-hidden="true"
                />
              )}

              <svg
                viewBox="0 0 64 64"
                fill="none"
                className={`relative z-10 w-12 h-12 sm:w-14 sm:h-14 text-white ${
                  reducedEffects
                    ? ""
                    : "drop-shadow-[0_4px_12px_rgba(0,0,0,0.38)]"
                }`}
                aria-hidden="true"
              >
                <rect
                  x="8"
                  y="14"
                  width="48"
                  height="32"
                  rx="8"
                  stroke="currentColor"
                  strokeWidth="3.2"
                />
                <path
                  d="M22 52H42M32 46V52"
                  stroke="currentColor"
                  strokeWidth="3.2"
                  strokeLinecap="round"
                />
                <path
                  d="M27.5 23.5L40 30L27.5 36.5V23.5Z"
                  fill="currentColor"
                />
              </svg>
            </div>

            {/* Gemini 4-point intelligence spark accent */}
            {isGemini && (
              <svg
                viewBox="0 0 32 32"
                fill="none"
                className={`animate-gemini-spark absolute -top-3 -right-3 w-9 h-9 ${
                  reducedEffects
                    ? ""
                    : "drop-shadow-[0_0_16px_rgba(125,211,252,0.95)]"
                }`}
                aria-hidden="true"
              >
                <defs>
                  <linearGradient
                    id="geminiSparkGrad"
                    x1="2"
                    y1="2"
                    x2="30"
                    y2="30"
                    gradientUnits="userSpaceOnUse"
                  >
                    <stop offset="0%" stopColor="#60A5FA" />
                    <stop offset="48%" stopColor="#A78BFA" />
                    <stop offset="100%" stopColor="#F472B6" />
                  </linearGradient>
                </defs>
                <path
                  d="M16 2C16.9 10.6 21.4 15.1 30 16C21.4 16.9 16.9 21.4 16 30C15.1 21.4 10.6 16.9 2 16C10.6 15.1 15.1 10.6 16 2Z"
                  fill="url(#geminiSparkGrad)"
                />
              </svg>
            )}
          </div>

          <div className="animate-splash-word flex flex-col items-center">
            <h1
              className={`font-display text-[clamp(2.5rem,5vw,3.75rem)] font-semibold tracking-[-0.035em] text-white ${
                reducedEffects
                  ? ""
                  : "drop-shadow-[0_4px_18px_rgba(0,0,0,0.48)]"
              }`}
            >
              HomeTV
            </h1>
          </div>

          <p className="animate-splash-sub mt-2.5 text-xs sm:text-[13px] font-medium uppercase tracking-[0.32em] text-white/65">
            Living Room OS
          </p>

          {/* Subtle iridescent progress ribbon */}
          <div className="mt-8 w-44 h-[3px] rounded-full bg-white/12 overflow-hidden">
            <div
              className="h-full w-full rounded-full animate-splash-bar"
              style={{
                background: isGemini
                  ? "linear-gradient(90deg, #4285F4 0%, #24C1E0 35%, #9B72CB 70%, #D96570 100%)"
                  : "linear-gradient(90deg, rgba(255,255,255,0.6), #ffffff)",
              }}
            />
          </div>

          <span className="animate-splash-sub mt-5 text-[11px] text-white/40 tracking-wide">
            Premi qualsiasi tasto per saltare
          </span>
        </div>
      </div>
    );
  }
);

StartupSplash.displayName = "StartupSplash";
