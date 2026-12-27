import React, { useEffect, useState } from "react";
import { AppSettings, WALLPAPER_PRESETS } from "../types";

interface DepthBackdropProps {
  accentColor: string;
  settings: AppSettings;
}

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
  ({ accentColor, settings }) => {
    const [now, setNow] = useState<Date>(() => new Date());

    useEffect(() => {
      // Low-power 15s tick to keep idle CPU near 0%
      const timer = window.setInterval(() => setNow(new Date()), 15000);
      return () => window.clearInterval(timer);
    }, []);

    const isTokyo = settings.wallpaper_preset === "tokyo";
    const isCustom =
      settings.wallpaper_preset === "custom" &&
      Boolean(settings.custom_wallpaper_url);
    const activePreset = WALLPAPER_PRESETS.find(
      (p) => p.id === settings.wallpaper_preset
    );

    const showHeroClock =
      settings.show_clock && settings.clock_style === "depth";
    const enableDepthCutout =
      isTokyo && showHeroClock && settings.clock_depth_effect;

    const dimOpacity = Math.min(0.8, Math.max(0, settings.wallpaper_dim / 100));

    return (
      <div
        className="pointer-events-none fixed inset-0 z-0 overflow-hidden select-none"
        aria-hidden="true"
      >
        {/* Layer 1: Selected Wallpaper (Tokyo Photo, Custom Image, or Preset Gradient) */}
        {isTokyo ? (
          <img
            src="/tokyo-bg.jpg"
            alt=""
            className="absolute inset-0 w-full h-full object-cover object-center"
            draggable={false}
          />
        ) : isCustom ? (
          <img
            src={settings.custom_wallpaper_url}
            alt=""
            className="absolute inset-0 w-full h-full object-cover object-center"
            draggable={false}
          />
        ) : (
          <div
            className="absolute inset-0"
            style={{
              background:
                activePreset?.preview || WALLPAPER_PRESETS[0].preview,
            }}
          />
        )}

        {/* Subtle ambient atmospheric tint responding to focused app or custom accent */}
        <div
          className="absolute inset-0 transition-opacity duration-500"
          style={{
            background: `radial-gradient(ellipse 62% 50% at 20% 26%, ${accentColor}26 0%, transparent 72%)`,
          }}
        />

        {/* Layer 2: Apple Depth Effect Hero Clock (hidden on narrow <1024px windows to avoid pill collisions) */}
        {showHeroClock && (
          <div
            className={`hidden lg:flex absolute top-[6%] flex-col whitespace-nowrap ${
              isTokyo
                ? "left-[70.8%] -translate-x-1/2 items-center text-center"
                : "right-10 lg:right-14 items-end text-right"
            }`}
          >
            <span className="text-[11px] sm:text-xs lg:text-sm font-medium uppercase tracking-[0.26em] text-white/75 drop-shadow-[0_2px_10px_rgba(0,0,0,0.45)] mb-1">
              {formatDate(now)}
            </span>
            <time
              className="depth-clock-digits text-[clamp(4.2rem,9.8vw,8.6rem)] font-semibold tracking-[-0.045em] leading-[0.92]"
              aria-label="Orologio"
            >
              {formatClock(now, settings.clock_24h)}
            </time>
          </div>
        )}

        {/* Layer 3: Pixel-aligned Tokyo Tower foreground cutout slicing in front of the clock */}
        {enableDepthCutout && (
          <img
            src="/tokyo-tower-fg.png"
            alt=""
            className="absolute inset-0 w-full h-full object-cover object-center"
            draggable={false}
          />
        )}

        {/* Layer 4: User-tunable readability scrim + cinematic tvOS bottom depth */}
        <div
          className="absolute inset-0"
          style={{
            background: `
              rgba(5, 7, 13, ${dimOpacity * 0.45})
            `,
          }}
        />
        <div
          className="absolute inset-0"
          style={{
            background: `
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
