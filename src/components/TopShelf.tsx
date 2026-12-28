import React from "react";
import { t } from "../lib/i18n";
import { AppEntry, JellyfinMediaItem, JellyfinShelfData, UiLanguage } from "../types";

interface TopShelfProps {
  selectedApp: AppEntry | null;
  isAddTileFocused: boolean;
  isZoneFocused: boolean;
  accentOverride?: string;
  animationsEnabled?: boolean;
  reducedEffects?: boolean;
  casaosOnline?: boolean;
  language?: UiLanguage;
  jellyfinShelf?: JellyfinShelfData | null;
  rightWidget?: React.ReactNode;
  onFocusZone?: () => void;
  onLaunchSelected: () => void;
  onLaunchJellyfinItem?: (item: JellyfinMediaItem) => void;
  onOpenAddModal: () => void;
  onOpenCasaos?: () => void;
}

function getFallbackDescription(app: AppEntry): string {
  if (app.description && app.description.trim().length > 0) {
    return app.description;
  }
  return app.type === "kiosk_url"
    ? `Apre ${app.target} in modalità schermo intero.`
    : `Esegue il comando nativo Linux: ${app.target}`;
}

export const TopShelf: React.FC<TopShelfProps> = React.memo(
  ({
    selectedApp,
    isAddTileFocused,
    isZoneFocused,
    accentOverride,
    animationsEnabled = true,
    reducedEffects = false,
    casaosOnline,
    language = "en",
    jellyfinShelf = null,
    rightWidget = null,
    onFocusZone,
    onLaunchSelected,
    onLaunchJellyfinItem,
    onOpenAddModal,
    onOpenCasaos,
  }) => {
    const entranceClass = animationsEnabled ? "animate-topshelf-in" : "";
    const titleShadowClass = reducedEffects
      ? ""
      : "drop-shadow-[0_4px_18px_rgba(0,0,0,0.52)]";
    const descShadowClass = reducedEffects
      ? ""
      : "drop-shadow-[0_2px_10px_rgba(0,0,0,0.55)]";

    if (isAddTileFocused || !selectedApp) {
      return (
        <section
          aria-label="Top Shelf"
          className="relative z-20 flex flex-col justify-end px-6 sm:px-8 lg:px-14 pt-3 pb-4 min-h-[10rem] lg:min-h-[12.5rem] shrink-0"
        >
          <div className="w-full flex flex-col lg:flex-row lg:items-end justify-between gap-4">
            <div key="add-tile-shelf" className={`max-w-xl min-w-0 ${entranceClass}`}>
              <div className="liquid-glass-pill inline-flex items-center gap-2 px-3 py-1 rounded-full text-[0.6875rem] font-medium tracking-wider uppercase text-white/95 mb-2 lg:mb-2.5">
                <span className="w-1.5 h-1.5 rounded-full bg-sky-300" />
                <span>{t(language, "catalogStore")}</span>
              </div>
              <h1
                className={`font-display text-2xl sm:text-3xl lg:text-[2.75rem] xl:text-[3rem] font-semibold tracking-[-0.03em] leading-[1.1] pb-0.5 text-white ${titleShadowClass}`}
              >
                {t(language, "addApp")}
              </h1>
              <p
                className={`mt-1.5 lg:mt-2 text-xs sm:text-sm lg:text-base text-white/80 leading-relaxed line-clamp-2 ${descShadowClass}`}
              >
                {t(language, "addAppDesc")}
              </p>
              <div className="mt-3 lg:mt-4 flex flex-wrap items-center gap-3.5 py-1.5 -my-1.5 px-2 -mx-2">
                <button
                  type="button"
                  onFocus={() => onFocusZone?.()}
                  onClick={onOpenAddModal}
                  className={`tv-pill-btn tv-active-light px-5 lg:px-6 py-2 lg:py-2.5 rounded-full font-semibold text-xs sm:text-sm tracking-tight cursor-pointer whitespace-nowrap shrink-0 ${
                    reducedEffects ? "" : "shadow-[0_8px_22px_rgba(0,0,0,0.42)]"
                  } ${isZoneFocused ? "tv-pill-focused" : ""}`}
                >
                  {t(language, "openStoreAdd")}
                </button>
                <span className="text-xs text-white/70">
                  {t(language, "pressEnterAdd")}
                </span>
              </div>
            </div>
            {rightWidget}
          </div>
        </section>
      );
    }

    const accent = accentOverride || selectedApp.accent || "#38BDF8";
    const isCasaosApp =
      selectedApp.id === "casaos" ||
      selectedApp.name.toLowerCase().includes("casaos");
    const isJellyfinApp =
      selectedApp.id.toLowerCase() === "jellyfin" ||
      selectedApp.icon.toLowerCase() === "jellyfin" ||
      selectedApp.name.toLowerCase().includes("jellyfin");

    const jellyfinItems =
      isJellyfinApp && jellyfinShelf?.connected
        ? [
            ...jellyfinShelf.resume_items,
            ...jellyfinShelf.latest_items.filter(
              (l) => !jellyfinShelf.resume_items.some((r) => r.id === l.id)
            ),
          ].slice(0, 5)
        : [];

    return (
      <section
        aria-label="Top Shelf"
        className={`relative z-20 flex flex-col justify-end px-6 sm:px-8 lg:px-14 pt-3 pb-4 shrink-0 ${
          jellyfinItems.length > 0
            ? "min-h-[13rem] lg:min-h-[16rem]"
            : "min-h-[10rem] lg:min-h-[12.5rem]"
        }`}
      >
        <div className="w-full flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div
          key={selectedApp.id}
          className={`max-w-2xl min-w-0 ${entranceClass}`}
        >
          <div className="flex flex-wrap items-center gap-2 mb-2 lg:mb-2.5">
            <span className="liquid-glass-pill inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[0.6875rem] font-medium tracking-wider uppercase text-white whitespace-nowrap shrink-0">
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{
                  backgroundColor: accent,
                  boxShadow: reducedEffects ? undefined : `0 0 8px ${accent}`,
                }}
              />
              {isCasaosApp
                ? t(language, "homeServer")
                : selectedApp.type === "kiosk_url"
                  ? t(language, "kioskWeb")
                  : t(language, "nativeApp")}
            </span>

            {selectedApp.category && (
              <span className="liquid-glass-pill inline-flex items-center px-2.5 py-1 rounded-full text-[0.6875rem] font-medium text-white/90 whitespace-nowrap shrink-0">
                {selectedApp.category}
              </span>
            )}

            {isCasaosApp && casaosOnline !== undefined && (
              <span className="liquid-glass-pill inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[0.6875rem] font-medium text-white/95 whitespace-nowrap shrink-0">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    casaosOnline ? "bg-emerald-400" : "bg-amber-300"
                  }`}
                />
                {casaosOnline ? "Online" : "Non raggiungibile"}
              </span>
            )}

            {selectedApp.user_agent && (
              <span className="liquid-glass-pill inline-flex items-center px-2.5 py-1 rounded-full text-[0.6875rem] font-medium text-white/90 whitespace-nowrap shrink-0">
                Smart TV UA
              </span>
            )}

            <span className="hidden sm:inline text-xs text-white/65 truncate max-w-[16rem] font-mono">
              {selectedApp.target}
            </span>
          </div>

          <h1
            className={`font-display text-2xl sm:text-3xl lg:text-[2.75rem] xl:text-[3rem] font-semibold tracking-[-0.03em] leading-[1.1] pb-0.5 text-white truncate ${titleShadowClass}`}
          >
            {selectedApp.name}
          </h1>

          <p
            className={`mt-1.5 lg:mt-2 text-xs sm:text-sm lg:text-base text-white/80 leading-relaxed line-clamp-2 max-w-xl ${descShadowClass}`}
          >
            {getFallbackDescription(selectedApp)}
          </p>

          <div className="mt-3 lg:mt-4 flex flex-wrap items-center gap-3.5 py-1.5 -my-1.5 px-2 -mx-2">
            <button
              type="button"
              onFocus={() => onFocusZone?.()}
              onClick={onLaunchSelected}
              className={`tv-pill-btn tv-active-light inline-flex items-center gap-2 px-5 lg:px-6 py-2 lg:py-2.5 rounded-full font-semibold text-xs sm:text-sm tracking-tight cursor-pointer whitespace-nowrap shrink-0 ${
                reducedEffects ? "" : "shadow-[0_8px_22px_rgba(0,0,0,0.42)]"
              } ${isZoneFocused ? "tv-pill-focused" : ""}`}
            >
              <svg viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4">
                <path d="M6.3 3.7A1 1 0 0 0 5 4.6v10.8a1 1 0 0 0 1.5.86l9.2-5.4a1 1 0 0 0 0-1.72l-9.2-5.4a1 1 0 0 0-.2-.04Z" />
              </svg>
              {t(language, "launch")}
            </button>

            {isCasaosApp && onOpenCasaos && (
              <button
                type="button"
                onClick={onOpenCasaos}
                className="tv-pill-btn liquid-glass-pill inline-flex items-center gap-2 px-4 lg:px-5 py-2 lg:py-2.5 rounded-full font-medium text-xs sm:text-sm text-white/95 hover:text-white cursor-pointer whitespace-nowrap shrink-0"
              >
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
                {t(language, "manageServer")}
              </button>
            )}

            <span className="text-xs text-white/70">
              {isCasaosApp && onOpenCasaos
                ? t(language, "hintLaunchCasaos")
                : t(language, "hintLaunchDefault")}
            </span>
          </div>
        </div>
        {rightWidget}
        </div>

        {/* Dynamic Apple TV Jellyfin Shelf */}
        {jellyfinItems.length > 0 && (
          <div
            key={`${selectedApp.id}-jf`}
            className={`mt-3.5 pt-3 border-t border-white/12 w-full max-w-4xl ${entranceClass}`}
          >
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-[0.625rem] font-semibold uppercase tracking-[0.2em] text-sky-200/90">
                {jellyfinShelf && jellyfinShelf.resume_items.length > 0
                  ? t(language, "continueWatchingJf")
                  : t(language, "recentlyAddedJf")}
              </span>
            </div>
            <div className="flex items-stretch gap-3 overflow-x-auto tv-scroll pb-1.5 pr-4">
              {jellyfinItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onLaunchJellyfinItem?.(item)}
                  className="tv-pill-btn group relative w-36 sm:w-40 lg:w-44 aspect-video rounded-2xl overflow-hidden border border-white/20 hover:border-white/80 text-left shrink-0 cursor-pointer bg-black/55"
                >
                  <img
                    src={item.image_url}
                    alt={item.title}
                    loading="lazy"
                    className="absolute inset-0 w-full h-full object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/30 to-transparent" />
                  <div className="relative z-10 h-full flex flex-col justify-end p-2.5">
                    <div className="text-xs font-semibold text-white truncate">
                      {item.title}
                    </div>
                    <div className="text-[0.625rem] text-white/75 truncate">
                      {item.subtitle}
                    </div>
                    {item.progress_percent > 0 && (
                      <div className="mt-1.5 h-1 rounded-full bg-white/25 overflow-hidden">
                        <div
                          className="h-full w-full rounded-full bg-sky-400 origin-left"
                          style={{
                            transform: `scaleX(${Math.max(
                              0.04,
                              item.progress_percent / 100
                            )})`,
                          }}
                        />
                      </div>
                    )}
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </section>
    );
  }
);

TopShelf.displayName = "TopShelf";
