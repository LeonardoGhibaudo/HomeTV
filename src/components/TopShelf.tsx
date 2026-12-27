import React from "react";
import { AppEntry } from "../types";

interface TopShelfProps {
  selectedApp: AppEntry | null;
  isAddTileFocused: boolean;
  accentOverride?: string;
  onLaunchSelected: () => void;
  onOpenAddModal: () => void;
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
    accentOverride,
    onLaunchSelected,
    onOpenAddModal,
  }) => {
    if (isAddTileFocused || !selectedApp) {
      return (
        <section
          aria-label="Top Shelf"
          className="relative z-20 flex items-end px-10 lg:px-14 pt-6 pb-5 min-h-[205px] lg:min-h-[240px]"
        >
          <div key="add-tile-shelf" className="max-w-xl animate-shelf-in">
            <div className="liquid-glass-pill inline-flex items-center gap-2 px-3 py-1 rounded-full text-[11px] font-medium tracking-wider uppercase text-white/95 mb-3">
              <span>Catalogo &amp; Store</span>
            </div>
            <h1 className="font-display text-4xl lg:text-[3.15rem] font-semibold tracking-[-0.03em] leading-[1.06] text-white drop-shadow-[0_6px_24px_rgba(0,0,0,0.55)]">
              Aggiungi App
            </h1>
            <p className="mt-2.5 text-sm lg:text-base text-white/80 leading-relaxed drop-shadow-[0_2px_12px_rgba(0,0,0,0.6)]">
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
            <div className="mt-4 flex items-center gap-3.5">
              <button
                type="button"
                onClick={onOpenAddModal}
                className="tv-pill-btn tv-active-light px-6 py-2.5 rounded-full font-semibold text-sm tracking-tight shadow-[0_10px_28px_rgba(0,0,0,0.45)] cursor-pointer"
              >
                Apri Store &amp; Aggiungi
              </button>
              <span className="text-xs text-white/65 drop-shadow">
                Premi Invio o A
              </span>
            </div>
          </div>
        </section>
      );
    }

    const accent = accentOverride || selectedApp.accent || "#38BDF8";

    return (
      <section
        aria-label="Top Shelf"
        className="relative z-20 flex items-end px-10 lg:px-14 pt-6 pb-5 min-h-[205px] lg:min-h-[240px]"
      >
        <div key={selectedApp.id} className="max-w-xl animate-shelf-in">
          <div className="flex flex-wrap items-center gap-2 mb-3">
            <span className="liquid-glass-pill inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-medium tracking-wider uppercase text-white">
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{
                  backgroundColor: accent,
                  boxShadow: `0 0 8px ${accent}`,
                }}
              />
              {selectedApp.type === "kiosk_url" ? "Kiosk Web" : "App Nativa"}
            </span>

            {selectedApp.category && (
              <span className="liquid-glass-pill inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-medium text-white/90">
                {selectedApp.category}
              </span>
            )}

            {selectedApp.user_agent && (
              <span className="liquid-glass-pill inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-medium text-white/90">
                Smart TV UA
              </span>
            )}

            <span className="text-xs text-white/60 truncate max-w-[260px] font-mono drop-shadow">
              {selectedApp.target}
            </span>
          </div>

          <h1 className="font-display text-4xl lg:text-[3.25rem] font-semibold tracking-[-0.03em] leading-[1.04] text-white drop-shadow-[0_6px_28px_rgba(0,0,0,0.6)]">
            {selectedApp.name}
          </h1>

          <p className="mt-2.5 text-sm lg:text-base text-white/80 leading-relaxed drop-shadow-[0_2px_14px_rgba(0,0,0,0.65)]">
            {getFallbackDescription(selectedApp)}
          </p>

          <div className="mt-4 flex items-center gap-4">
            <button
              type="button"
              onClick={onLaunchSelected}
              className="tv-pill-btn tv-active-light inline-flex items-center gap-2 px-6 py-2.5 rounded-full font-semibold text-sm tracking-tight shadow-[0_12px_30px_rgba(0,0,0,0.45)] cursor-pointer"
            >
              <svg viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4">
                <path d="M6.3 3.7A1 1 0 0 0 5 4.6v10.8a1 1 0 0 0 1.5.86l9.2-5.4a1 1 0 0 0 0-1.72l-9.2-5.4a1 1 0 0 0-.2-.04Z" />
              </svg>
              Avvia
            </button>

            <span className="text-xs text-white/65 drop-shadow">
              Invio / A per aprire · Canc per rimuovere
            </span>
          </div>
        </div>
      </section>
    );
  }
);

TopShelf.displayName = "TopShelf";
