import React, { useEffect, useState } from "react";

interface DepthBackdropProps {
  accentColor: string;
}

function formatClock(date: Date): string {
  return date.toLocaleTimeString("it-IT", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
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
  ({ accentColor }) => {
    const [now, setNow] = useState<Date>(() => new Date());

    useEffect(() => {
      // Low-power 15s tick to keep idle CPU near 0%
      const timer = window.setInterval(() => setNow(new Date()), 15000);
      return () => window.clearInterval(timer);
    }, []);

    return (
      <div
        className="pointer-events-none fixed inset-0 z-0 overflow-hidden select-none contain-surface"
        aria-hidden="true"
      >
        {/* Layer 1: Base Tokyo twilight aerial wallpaper */}
        <img
          src="/tokyo-bg.jpg"
          alt=""
          className="absolute inset-0 w-full h-full object-cover object-center"
          draggable={false}
        />

        {/* Subtle ambient atmospheric tint responding to focused app */}
        <div
          className="absolute inset-0 transition-opacity duration-500"
          style={{
            background: `radial-gradient(ellipse 62% 50% at 22% 28%, ${accentColor}28 0%, transparent 72%)`,
          }}
        />

        {/* Layer 2: Apple Depth Effect Clock mathematically centered on Tokyo Tower's spire (x = 70.8%) */}
        <div className="absolute top-[6.5%] left-[70.8%] -translate-x-1/2 flex flex-col items-center text-center whitespace-nowrap">
          <span className="text-[11px] sm:text-xs lg:text-sm font-medium uppercase tracking-[0.26em] text-white/75 drop-shadow-[0_2px_10px_rgba(0,0,0,0.45)] mb-1">
            {formatDate(now)}
          </span>
          <time
            className="depth-clock-digits text-[clamp(4.6rem,11vw,9.2rem)] font-semibold tracking-[-0.045em] leading-[0.92]"
            aria-label="Orologio"
          >
            {formatClock(now)}
          </time>
        </div>

        {/* Layer 3: Pixel-aligned Tokyo Tower foreground cutout slicing in front of the clock */}
        <img
          src="/tokyo-tower-fg.png"
          alt=""
          className="absolute inset-0 w-full h-full object-cover object-center"
          draggable={false}
        />

        {/* Layer 4: Cinematic tvOS readability gradients & atmospheric depth mesh */}
        <div
          className="absolute inset-0"
          style={{
            background: `
              radial-gradient(ellipse 65% 58% at 12% 36%, rgba(6, 9, 18, 0.58) 0%, transparent 72%),
              radial-gradient(ellipse 45% 35% at 88% 85%, rgba(16, 28, 56, 0.35) 0%, transparent 70%),
              linear-gradient(180deg, rgba(6, 9, 18, 0.24) 0%, rgba(6, 9, 18, 0.04) 30%, rgba(6, 9, 18, 0.44) 60%, rgba(5, 7, 13, 0.9) 100%)
            `,
          }}
        />
      </div>
    );
  }
);

DepthBackdrop.displayName = "DepthBackdrop";
