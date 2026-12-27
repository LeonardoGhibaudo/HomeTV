import React, { useCallback, useEffect, useRef, useState } from "react";

interface StartupSplashProps {
  onBeginExit: () => void;
  onComplete: () => void;
}

const BOOT_DURATION_MS = 900;
const EXIT_DURATION_MS = 300;
const REDUCED_BOOT_MS = 80;
const REDUCED_EXIT_MS = 50;

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export const StartupSplash: React.FC<StartupSplashProps> = React.memo(
  ({ onBeginExit, onComplete }) => {
    const [exiting, setExiting] = useState(false);
    const exitedRef = useRef(false);
    const exitTimerRef = useRef<number | null>(null);
    const completeTimerRef = useRef<number | null>(null);

    const reduced = prefersReducedMotion();
    const exitDuration = reduced ? REDUCED_EXIT_MS : EXIT_DURATION_MS;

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

    // Scheduled auto-transition out of boot phase
    useEffect(() => {
      const bootMs = reduced ? REDUCED_BOOT_MS : BOOT_DURATION_MS;
      exitTimerRef.current = window.setTimeout(triggerExit, bootMs);
      return () => {
        if (exitTimerRef.current !== null) {
          window.clearTimeout(exitTimerRef.current);
        }
        if (completeTimerRef.current !== null) {
          window.clearTimeout(completeTimerRef.current);
        }
      };
    }, [reduced, triggerExit]);

    // Immediate non-blocking skip on user keyboard/pointer/gamepad input
    useEffect(() => {
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === "F11") return;
        triggerExit();
      };

      const handlePointerDown = () => {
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
            if (pad.buttons.some((btn) => btn?.pressed)) {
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
        className={`fixed inset-0 z-50 flex items-center justify-center bg-[#06080f]/94 contain-surface splash-overlay ${
          exiting
            ? "splash-overlay-exiting pointer-events-none"
            : "pointer-events-auto"
        }`}
      >
        {/* Subtle atmospheric radial glow behind emblem */}
        <div
          className="pointer-events-none absolute w-[36rem] h-[36rem] rounded-full opacity-55"
          style={{
            background:
              "radial-gradient(circle, rgba(56, 189, 248, 0.2) 0%, rgba(37, 99, 235, 0.08) 42%, transparent 72%)",
          }}
        />

        <div className="relative flex flex-col items-center text-center px-6">
          {/* Liquid Glass emblem ring */}
          <div className="animate-splash-ring relative w-24 h-24 rounded-[28px] liquid-glass-pill flex items-center justify-center overflow-hidden mb-6">
            {/* Specular diagonal sweep */}
            <div
              className="pointer-events-none absolute -inset-y-8 -left-10 w-16 bg-gradient-to-r from-transparent via-white/45 to-transparent animate-splash-sweep"
              aria-hidden="true"
            />
            <svg
              viewBox="0 0 64 64"
              fill="none"
              className="relative z-10 w-12 h-12 text-white"
              aria-hidden="true"
            >
              <rect
                x="8"
                y="14"
                width="48"
                height="32"
                rx="7"
                stroke="currentColor"
                strokeWidth="3.2"
              />
              <path
                d="M22 52H42M32 46V52"
                stroke="currentColor"
                strokeWidth="3.2"
                strokeLinecap="round"
              />
              <path d="M27.5 23.5L40 30L27.5 36.5V23.5Z" fill="currentColor" />
            </svg>
          </div>

          <div className="animate-splash-word flex flex-col items-center">
            <h1 className="font-display text-4xl sm:text-5xl font-semibold tracking-[-0.03em] text-white">
              HomeTV
            </h1>
            <p className="mt-2 text-xs font-medium uppercase tracking-[0.28em] text-white/60">
              HTPC Launcher
            </p>
          </div>
        </div>
      </div>
    );
  }
);

StartupSplash.displayName = "StartupSplash";
