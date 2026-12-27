import React from "react";
import { AppEntry, JellyfinMediaItem, JellyfinShelfData } from "../types";

interface TopShelfProps {
  selectedApp: AppEntry | null;
  isAddTileFocused: boolean;
  isZoneFocused: boolean;
  accentOverride?: string;
  animationsEnabled?: boolean;
  reducedEffects?: boolean;
  casaosOnline?: boolean;
  jellyfinShelf?: JellyfinShelfData | null;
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
    jellyfinShelf = null,
    onFocusZone,
    onLaunchSelected,
    onLaunchJellyfinItem,
    onOpenAddModal,
    onOpenCasaos,
  }) => {
    const entranceClass = animationsEnabled ? "animate-topshelf-in" : "";
    const titleShadowClass = reducedEffects
      ? ""
      : "drop-shadow-[0_6px_26px_rgba(0,0,0,0.58)]";
    const descShadowClass = reducedEffects
      ? ""
      : "drop-shadow-[0_2px_12px_rgba(0,0,0,0.62)]";

    if (isAddTileFocused || !selectedApp) {
      return (
        <section
          aria-label="Top Shelf"
          className="relative z-20 flex items-end px-6 sm:px-8 lg:px-14 pt-3 pb-4 h-[164px] sm:h-[188px] lg:h-[222px] xl:h-[244px] shrink-0"
        >
          <div key="add-tile-shelf" className={`max-w-xl ${entranceClass}`}>
            <div className="liquid-glass-pill inline-flex items-center gap-2 px-3 py-1 rounded-full text-[11px] font-medium tracking-wider uppercase text-white/95 mb-2 lg:mb-3">
              <span className="w-1.5 h-1.5 rounded-full bg-sky-300" />
              <span>Catalogo &amp; Store</span>
            </div>
            <h1
              className={`font-display text-3xl sm:text-4xl lg:text-[3.1rem] font-semibold tracking-[-0.03em] leading-[1.06] text-white ${titleShadowClass}`}
            >
              Aggiungi App
            </h1>
            <p
              className={`mt-1.5 lg:mt-2 text-xs sm:text-sm lg:text-base text-white/80 leading-relaxed line-clamp-2 ${descShadowClass}`}
            >
              Installa app Linux dallo Store, importa app{" "}
              <code className="text-white/95 bg-white/15 px-1.5 py-0.5 rounded-md text-xs">
                .desktop
              </code>{" "}
              o aggiungi una Web App in{" "}
              <code className="text-white/95 bg-white/15 px-1.5 py-0.5 rounded-md text-xs">
                apps.json
              </code>
              .
            </p>
            <div className="mt-3 lg:mt-4 flex flex-wrap items-center gap-3.5 py-1.5 -my-1.5 px-2 -mx-2">
              <button
                type="button"
                onFocus={() => onFocusZone?.()}
                onClick={onOpenAddModal}
                className={`tv-pill-btn tv-active-light px-5 lg:px-6 py-2 lg:py-2.5 rounded-full font-semibold text-xs sm:text-sm tracking-tight cursor-pointer ${
                  reducedEffects ? "" : "shadow-[0_10px_28px_rgba(0,0,0,0.45)]"
                } ${isZoneFocused ? "tv-pill-focused" : ""}`}
              >
                Apri Store &amp; Aggiungi
              </button>
              <span className="text-xs text-white/70">
                Premi Invio / Gamepad A
              </span>
            </div>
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
        className={`relative z-20 flex items-end px-6 sm:px-8 lg:px-14 pt-3 pb-4 shrink-0 ${
          jellyfinItems.length > 0
            ? "min-h-[210px] lg:min-h-[260px]"
            : "h-[164px] sm:h-[188px] lg:h-[222px] xl:h-[244px]"
        }`}
      >
        <div
          key={selectedApp.id}
          className={`${jellyfinItems.length > 0 ? "w-full max-w-4xl" : "max-w-2xl"} ${entranceClass}`}
        >
          <div className="flex flex-wrap items-center gap-2 mb-2 lg:mb-3">
            <span className="liquid-glass-pill inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-medium tracking-wider uppercase text-white">
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{
                  backgroundColor: accent,
                  boxShadow: reducedEffects ? undefined : `0 0 8px ${accent}`,
                }}
              />
              {isCasaosApp
                ? "Home Server"
                : selectedApp.type === "kiosk_url"
                  ? "Kiosk Web"
                  : "App Nativa"}
            </span>

            {selectedApp.category && (
              <span className="liquid-glass-pill inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-medium text-white/90">
                {selectedApp.category}
              </span>
            )}

            {isCasaosApp && casaosOnline !== undefined && (
              <span className="liquid-glass-pill inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium text-white/95">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    casaosOnline ? "bg-emerald-400" : "bg-amber-300"
                  }`}
                />
                {casaosOnline ? "Online" : "Non raggiungibile"}
              </span>
            )}

            {selectedApp.user_agent && (
              <span className="liquid-glass-pill inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-medium text-white/90">
                Smart TV UA
              </span>
            )}

            <span className="hidden sm:inline text-xs text-white/65 truncate max-w-[280px] font-mono">
              {selectedApp.target}
            </span>
          </div>

          <h1
            className={`font-display text-3xl sm:text-4xl lg:text-[3.2rem] font-semibold tracking-[-0.03em] leading-[1.04] text-white truncate ${titleShadowClass}`}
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
              className={`tv-pill-btn tv-active-light inline-flex items-center gap-2 px-5 lg:px-6 py-2 lg:py-2.5 rounded-full font-semibold text-xs sm:text-sm tracking-tight cursor-pointer ${
                reducedEffects ? "" : "shadow-[0_12px_30px_rgba(0,0,0,0.45)]"
              } ${isZoneFocused ? "tv-pill-focused" : ""}`}
            >
              <svg viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4">
                <path d="M6.3 3.7A1 1 0 0 0 5 4.6v10.8a1 1 0 0 0 1.5.86l9.2-5.4a1 1 0 0 0 0-1.72l-9.2-5.4a1 1 0 0 0-.2-.04Z" />
              </svg>
              Avvia
            </button>

            {isCasaosApp && onOpenCasaos && (
              <button
                type="button"
                onClick={onOpenCasaos}
                className="tv-pill-btn liquid-glass-pill inline-flex items-center gap-2 px-4 lg:px-5 py-2 lg:py-2.5 rounded-full font-medium text-xs sm:text-sm text-white/95 hover:text-white cursor-pointer"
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
                Gestisci Server
              </button>
            )}

            <span className="text-xs text-white/70">
              {isCasaosApp && onOpenCasaos
                ? "Invio: Apri Web UI · H: Gestisci Server · Canc: Rimuovi"
                : "Invio / Gamepad A: Avvia · Canc: Rimuovi"}
            </span>
          </div>

          {/* Dynamic Apple TV Jellyfin Shelf */}
          {jellyfinItems.length > 0 && (
            <div className="mt-3.5 pt-3 border-t border-white/12">
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="text-[10px] font-semibold uppercase tracking-[0.2em] text-sky-200/90">
                  {jellyfinShelf && jellyfinShelf.resume_items.length > 0
                    ? "Continua a guardare · Jellyfin"
                    : "Aggiunti di recente · Jellyfin"}
                </span>
              </div>
              <div className="flex items-stretch gap-3 overflow-x-auto tv-scroll pb-1.5 pr-4">
                {jellyfinItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onLaunchJellyfinItem?.(item)}
                    className="tv-pill-btn group relative w-40 sm:w-44 aspect-video rounded-2xl overflow-hidden border border-white/20 hover:border-white/80 text-left shrink-0 cursor-pointer bg-black/55"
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
                      <div className="text-[10px] text-white/75 truncate">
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
        </div>
      </section>
    );
  }
);

TopShelf.displayName = "TopShelf";
