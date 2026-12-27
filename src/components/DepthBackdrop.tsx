import React, { useEffect, useRef, useState } from "react";
import { AnimationIntensity, AppSettings, WALLPAPER_PRESETS } from "../types";

interface DepthBackdropProps {
  accentColor: string;
  settings: AppSettings;
  reducedEffects?: boolean;
  animationIntensity?: AnimationIntensity;
}

const FALLBACK_WALLPAPER_SRC = "/tokyo-bg.jpg";

function formatClock(date: Date, use24h: boolean): string {
  return date.toLocaleTimeString(use24h ? "it-IT" : "en-US", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: !use24h,
  });
}

function formatDate(date: Date): string {
  return date.toLocaleDateString("it-IT", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}

export const DepthBackdrop: React.FC<DepthBackdropProps> = React.memo(
  ({ accentColor, settings, reducedEffects, animationIntensity }) => {
    const [now, setNow] = useState<Date>(() => new Date());
    const [viewportWidth, setViewportWidth] = useState<number>(() =>
      typeof window !== "undefined" ? window.innerWidth : 1280
    );
    const [failedSrc, setFailedSrc] = useState<string | null>(null);
    const [fgFailed, setFgFailed] = useState(false);

    const effectiveReduced = reducedEffects ?? settings.reduced_effects;
    const effectiveMotion = !settings.animations_enabled
      ? "reduced"
      : (animationIntensity ?? settings.animation_intensity);
    const disableCrossfade =
      effectiveReduced ||
      effectiveMotion === "reduced" ||
      effectiveMotion === "minimal";

    // Dual-layer GPU opacity crossfade for ambient radial accent tint
    const [accentLayers, setAccentLayers] = useState<{
      a: string;
      b: string;
      active: "a" | "b";
    }>({
      a: accentColor,
      b: accentColor,
      active: "a",
    });
    const lastAccentRef = useRef(accentColor);

    useEffect(() => {
      if (effectiveReduced) return;
      if (accentColor === lastAccentRef.current) return;
      lastAccentRef.current = accentColor;
      setAccentLayers((prev) =>
        prev.active === "a"
          ? { ...prev, b: accentColor, active: "b" }
          : { ...prev, a: accentColor, active: "a" }
      );
    }, [accentColor, effectiveReduced]);

    useEffect(() => {
      // Low-power 15s tick to keep idle CPU near 0%
      const timer = window.setInterval(() => setNow(new Date()), 15000);
      return () => window.clearInterval(timer);
    }, []);

    useEffect(() => {
      const onResize = () => setViewportWidth(window.innerWidth);
      window.addEventListener("resize", onResize);
      return () => window.removeEventListener("resize", onResize);
    }, []);

    const isTokyo = settings.wallpaper_preset === "tokyo";
    const isCustom =
      settings.wallpaper_preset === "custom" &&
      Boolean(settings.custom_wallpaper_url);
    const activePreset =
      WALLPAPER_PRESETS.find((p) => p.id === settings.wallpaper_preset) ??
      WALLPAPER_PRESETS[0];

    const primarySrc = isCustom
      ? settings.custom_wallpaper_url || FALLBACK_WALLPAPER_SRC
      : activePreset.imageSrc;
    const resolvedSrc =
      failedSrc === primarySrc ? FALLBACK_WALLPAPER_SRC : primarySrc;

    useEffect(() => {
      setFailedSrc(null);
      setFgFailed(false);
    }, [primarySrc]);

    const showHeroClock =
      settings.show_clock &&
      settings.clock_style === "depth" &&
      settings.show_top_shelf &&
      viewportWidth >= 1024;
    const enableDepthCutout =
      isTokyo &&
      showHeroClock &&
      settings.clock_depth_effect &&
      Boolean(activePreset.depthFgSrc) &&
      !fgFailed;

    const dimOpacity = Math.min(0.8, Math.max(0, settings.wallpaper_dim / 100));

    return (
      <div
        className="pointer-events-none fixed inset-0 z-0 overflow-hidden select-none bg-[#06080f]"
        aria-hidden="true"
      >
        {/* Layer 1: Real local photographic preset or custom wallpaper <img> */}
        <img
          src={resolvedSrc}
          alt=""
          onError={() => {
            if (resolvedSrc !== FALLBACK_WALLPAPER_SRC) {
              setFailedSrc(primarySrc);
            }
          }}
          className="absolute inset-0 w-full h-full object-cover object-center"
          draggable={false}
        />

        {/* GPU-composited dual-layer crossfading ambient atmospheric tint (suppressed in reducedEffects) */}
        {!effectiveReduced && (
          <>
            <div
              className={`tv-ambient-bloom absolute inset-0 ${
                disableCrossfade
                  ? ""
                  : "transition-opacity duration-500 will-change-[opacity]"
              } ${accentLayers.active === "a" ? "opacity-100" : "opacity-0"}`}
              style={{
                background: `radial-gradient(ellipse 62% 50% at 20% 26%, ${accentLayers.a}26 0%, transparent 72%)`,
              }}
            />
            <div
              className={`tv-ambient-bloom absolute inset-0 ${
                disableCrossfade
                  ? ""
                  : "transition-opacity duration-500 will-change-[opacity]"
              } ${accentLayers.active === "b" ? "opacity-100" : "opacity-0"}`}
              style={{
                background: `radial-gradient(ellipse 62% 50% at 20% 26%, ${accentLayers.b}26 0%, transparent 72%)`,
              }}
            />
          </>
        )}

        {/* Layer 2: Apple Depth Effect Hero Clock (safely below StatusBar, hidden <1024px or when TopShelf hidden) */}
        {showHeroClock && (
          <div
            className={`flex absolute flex-col whitespace-nowrap ${
              isTokyo
                ? "top-[10.5%] lg:top-[8.5%] left-[70.8%] -translate-x-1/2 items-center text-center"
                : "top-16 lg:top-20 right-10 lg:right-14 items-end text-right"
            }`}
          >
            <span
              className={`text-[11px] sm:text-xs lg:text-sm font-medium uppercase tracking-[0.26em] text-white/80 mb-1 ${
                effectiveReduced ? "" : "drop-shadow-[0_2px_10px_rgba(0,0,0,0.45)]"
              }`}
            >
              {formatDate(now)}
            </span>
            <time
              className="depth-clock-digits text-[clamp(3.2rem,7.6vw,7.2rem)] font-semibold tracking-[-0.045em] leading-[0.92]"
              style={effectiveReduced ? { filter: "none" } : undefined}
              aria-label="Orologio"
            >
              {formatClock(now, settings.clock_24h)}
            </time>
          </div>
        )}

        {/* Layer 3: Pixel-aligned Tokyo Tower foreground cutout slicing in front of the clock */}
        {enableDepthCutout && activePreset.depthFgSrc && (
          <img
            src={activePreset.depthFgSrc}
            alt=""
            onError={() => setFgFailed(true)}
            className="absolute inset-0 w-full h-full object-cover object-center"
            draggable={false}
          />
        )}

        {/* Layer 4: User-tunable readability scrim + cinematic tvOS bottom depth */}
        <div
          className="absolute inset-0"
          style={{
            background: `rgba(5, 7, 13, ${dimOpacity * 0.45})`,
          }}
        />
        <div
          className="absolute inset-0"
          style={{
            background: effectiveReduced
              ? "linear-gradient(180deg, rgba(6, 9, 18, 0.25) 0%, rgba(6, 9, 18, 0.14) 30%, rgba(6, 9, 18, 0.5) 62%, rgba(5, 7, 13, 0.92) 100%)"
              : `
                radial-gradient(ellipse 64% 56% at 12% 34%, rgba(6, 9, 18, 0.56) 0%, transparent 72%),
                linear-gradient(180deg, rgba(6, 9, 18, 0.22) 0%, rgba(6, 9, 18, 0.04) 28%, rgba(6, 9, 18, 0.42) 58%, rgba(5, 7, 13, 0.9) 100%)
              `,
          }}
        />
      </div>
    );
  }
);

DepthBackdrop.displayName = "DepthBackdrop";
