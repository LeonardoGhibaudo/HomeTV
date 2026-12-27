import React, { useRef, useState } from "react";
import { useFocusTrap } from "../hooks/useFocusTrap";
import { playUiSound } from "../lib/sound";
import {
  AppSettings,
  RemoteServerStatus,
  WALLPAPER_PRESETS,
} from "../types";
import { QrCode } from "./QrCode";

interface OnboardingWizardProps {
  isOpen: boolean;
  settings: AppSettings;
  remoteStatus: RemoteServerStatus | null;
  onChangeSettings: (next: AppSettings) => void;
  onComplete: () => void;
}

const TOTAL_STEPS = 4;

export const OnboardingWizard: React.FC<OnboardingWizardProps> = React.memo(
  ({ isOpen, settings, remoteStatus, onChangeSettings, onComplete }) => {
    const [step, setStep] = useState(0);
    const panelRef = useRef<HTMLDivElement>(null);

    useFocusTrap(isOpen, panelRef);

    if (!isOpen) return null;

    const update = (patch: Partial<AppSettings>) => {
      onChangeSettings({ ...settings, ...patch });
    };

    const handleNext = () => {
      playUiSound("select");
      if (step < TOTAL_STEPS - 1) {
        setStep((s) => s + 1);
      } else {
        onComplete();
      }
    };

    const handlePrev = () => {
      playUiSound("back");
      setStep((s) => Math.max(0, s - 1));
    };

    const handleSkip = () => {
      playUiSound("back");
      onComplete();
    };

    const remoteUrl =
      remoteStatus?.url ||
      `http://192.168.1.148:${settings.remote_port}${
        settings.remote_pin ? `/?pin=${settings.remote_pin}` : ""
      }`;

    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Configurazione iniziale HomeTV v1.0"
        className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-8 bg-[#04060d]/88 animate-modal-backdrop"
      >
        <div
          ref={panelRef}
          tabIndex={-1}
          className="liquid-glass-modal animate-modal-panel w-full max-w-[min(46rem,92vw)] rounded-[32px] p-5 sm:p-7 text-white outline-none flex flex-col gap-5 max-h-[90vh] overflow-y-auto overflow-x-hidden tv-scroll"
        >
          {/* Progress header */}
          <div className="flex items-center justify-between gap-3">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 border border-white/15 text-[11px] font-semibold uppercase tracking-[0.18em] text-sky-200 whitespace-nowrap">
              <span>HomeTV v1.0</span>
              <span className="text-white/40">·</span>
              <span>
                Passo {step + 1} / {TOTAL_STEPS}
              </span>
            </div>

            <button
              type="button"
              data-nav-item=""
              onClick={handleSkip}
              className="tv-pill-btn text-xs text-white/60 hover:text-white px-3 py-1 rounded-full cursor-pointer whitespace-nowrap shrink-0"
            >
              Salta (Esc)
            </button>
          </div>

          {/* Step dots */}
          <div className="flex items-center gap-2" aria-hidden="true">
            {Array.from({ length: TOTAL_STEPS }).map((_, idx) => (
              <div
                key={idx}
                className={`h-1 flex-1 rounded-full transition-opacity duration-300 ${
                  idx <= step ? "bg-white opacity-95" : "bg-white/20 opacity-60"
                }`}
              />
            ))}
          </div>

          {/* Step 1: Welcome & Core Preferences */}
          {step === 0 && (
            <div className="space-y-4 animate-tab-in">
              <div>
                <h2 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-white">
                  Benvenuto in HomeTV
                </h2>
                <p className="mt-2 text-sm sm:text-base text-white/75 leading-relaxed">
                  Il tuo home server Linux con CasaOS, trasformato in un launcher
                  Apple tvOS leggero per il salotto. Configura le preferenze
                  essenziali in pochi secondi.
                </p>
              </div>

              <div className="space-y-2.5 pt-1">
                <button
                  type="button"
                  data-nav-item=""
                  onClick={() =>
                    update({ start_fullscreen: !settings.start_fullscreen })
                  }
                  className="tv-pill-btn w-full flex items-center justify-between gap-4 px-4 py-3.5 rounded-2xl bg-white/[0.06] border border-white/12 text-left cursor-pointer"
                >
                  <div>
                    <div className="text-sm font-semibold text-white">
                      Avvio automatico a schermo intero
                    </div>
                    <div className="text-xs text-white/55">
                      Ideale per TV collegata via HDMI con Openbox
                    </div>
                  </div>
                  <span
                    className={`px-3 py-1 rounded-full text-xs font-semibold ${
                      settings.start_fullscreen
                        ? "tv-active-light"
                        : "bg-white/12 text-white/75"
                    }`}
                  >
                    {settings.start_fullscreen ? "Attivo" : "Off"}
                  </span>
                </button>

                <button
                  type="button"
                  data-nav-item=""
                  onClick={() =>
                    update({ ui_sounds_enabled: !settings.ui_sounds_enabled })
                  }
                  className="tv-pill-btn w-full flex items-center justify-between gap-4 px-4 py-3.5 rounded-2xl bg-white/[0.06] border border-white/12 text-left cursor-pointer"
                >
                  <div>
                    <div className="text-sm font-semibold text-white">
                      Suoni UI discreti in stile tvOS
                    </div>
                    <div className="text-xs text-white/55">
                      Feedback acustico sintetico (0 KB di file audio) su navigazione e selezione
                    </div>
                  </div>
                  <span
                    className={`px-3 py-1 rounded-full text-xs font-semibold ${
                      settings.ui_sounds_enabled
                        ? "tv-active-light"
                        : "bg-white/12 text-white/75"
                    }`}
                  >
                    {settings.ui_sounds_enabled ? "Attivi" : "Off"}
                  </span>
                </button>

                <button
                  type="button"
                  data-nav-item=""
                  onClick={() =>
                    update({
                      ram_watchdog_enabled: !settings.ram_watchdog_enabled,
                    })
                  }
                  className="tv-pill-btn w-full flex items-center justify-between gap-4 px-4 py-3.5 rounded-2xl bg-white/[0.06] border border-white/12 text-left cursor-pointer"
                >
                  <div>
                    <div className="text-sm font-semibold text-white">
                      Watchdog RAM critica (soglia {settings.ram_watchdog_threshold}%)
                    </div>
                    <div className="text-xs text-white/55">
                      Avvisa discretamente se i 3 GB di RAM si saturano, con accesso rapido a CasaOS
                    </div>
                  </div>
                  <span
                    className={`px-3 py-1 rounded-full text-xs font-semibold ${
                      settings.ram_watchdog_enabled
                        ? "tv-active-light"
                        : "bg-white/12 text-white/75"
                    }`}
                  >
                    {settings.ram_watchdog_enabled ? "Attivo" : "Off"}
                  </span>
                </button>
              </div>
            </div>
          )}

          {/* Step 2: Choose Wallpaper */}
          {step === 1 && (
            <div className="space-y-4 animate-tab-in">
              <div>
                <h2 className="font-display text-2xl sm:text-3xl font-semibold text-white">
                  Scegli lo Sfondo Aerial
                </h2>
                <p className="mt-1.5 text-sm text-white/70">
                  Puoi cambiarlo in qualsiasi momento o caricare una tua foto
                  dalle Impostazioni.
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {WALLPAPER_PRESETS.map((preset) => {
                  const selected = settings.wallpaper_preset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      data-nav-item=""
                      onClick={() => {
                        playUiSound("focus");
                        update({ wallpaper_preset: preset.id });
                      }}
                      className={`tv-pill-btn relative aspect-video rounded-2xl overflow-hidden text-left border cursor-pointer ${
                        selected
                          ? "border-white ring-2 ring-white/85"
                          : "border-white/18 hover:border-white/45"
                      }`}
                    >
                      <img
                        src={preset.imageSrc}
                        alt={preset.name}
                        className="absolute inset-0 w-full h-full object-cover"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
                      <div className="relative z-10 h-full flex flex-col justify-end p-3">
                        <span className="text-xs font-semibold text-white">
                          {preset.name}
                        </span>
                        <span className="text-[10px] text-white/70 truncate">
                          {preset.subtitle}
                        </span>
                      </div>
                      {selected && (
                        <span className="absolute top-2 right-2 z-10 px-2 py-0.5 rounded-full bg-white text-black text-[10px] font-semibold">
                          Attivo
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Step 3: CasaOS & Jellyfin Quick Connect */}
          {step === 2 && (
            <div className="space-y-4 animate-tab-in">
              <div>
                <h2 className="font-display text-2xl sm:text-3xl font-semibold text-white">
                  CasaOS &amp; Top Shelf Jellyfin
                </h2>
                <p className="mt-1.5 text-sm text-white/70">
                  Opzionale: collega CasaOS e la tua API Key Jellyfin per
                  mostrare &quot;Continua a guardare&quot; direttamente nella Top Shelf.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <label className="block">
                  <span className="text-xs font-medium text-white/75">
                    Host CasaOS
                  </span>
                  <input
                    type="text"
                    data-nav-item=""
                    value={settings.casaos_host}
                    onChange={(e) => update({ casaos_host: e.target.value })}
                    placeholder="127.0.0.1"
                    className="mt-1.5 w-full rounded-xl bg-black/45 border border-white/15 px-3.5 py-2.5 text-sm font-mono text-white focus:outline-none focus:border-white/60"
                  />
                </label>

                <label className="block">
                  <span className="text-xs font-medium text-white/75">
                    URL Server Jellyfin
                  </span>
                  <input
                    type="text"
                    data-nav-item=""
                    value={settings.jellyfin_url}
                    onChange={(e) => update({ jellyfin_url: e.target.value })}
                    placeholder="http://127.0.0.1:8096"
                    className="mt-1.5 w-full rounded-xl bg-black/45 border border-white/15 px-3.5 py-2.5 text-sm font-mono text-white focus:outline-none focus:border-white/60"
                  />
                </label>
              </div>

              <label className="block">
                <span className="text-xs font-medium text-white/75">
                  Jellyfin API Key (opzionale — Dashboard Jellyfin → Chiavi API)
                </span>
                <input
                  type="password"
                  data-nav-item=""
                  value={settings.jellyfin_api_key}
                  onChange={(e) => update({ jellyfin_api_key: e.target.value })}
                  placeholder="Lascia vuoto per configurare più tardi"
                  className="mt-1.5 w-full rounded-xl bg-black/45 border border-white/15 px-3.5 py-2.5 text-sm font-mono text-white placeholder:text-white/35 focus:outline-none focus:border-white/60"
                />
              </label>
            </div>
          )}

          {/* Step 4: Smartphone Web Remote + Ready */}
          {step === 3 && (
            <div className="space-y-4 animate-tab-in">
              <div>
                <h2 className="font-display text-2xl sm:text-3xl font-semibold text-white">
                  Telecomando da Smartphone
                </h2>
                <p className="mt-1.5 text-sm text-white/70">
                  Controlla HomeTV dal telefono sulla stessa Wi-Fi (frecce,
                  tastiera, volume e avvio app) senza installare alcuna app.
                </p>
              </div>

              <div className="rounded-2xl bg-white/[0.05] border border-white/12 p-4 flex flex-col sm:flex-row items-center justify-between gap-5">
                <div className="space-y-3 flex-1 min-w-0 w-full">
                  <button
                    type="button"
                    data-nav-item=""
                    onClick={() =>
                      update({ remote_enabled: !settings.remote_enabled })
                    }
                    className={`tv-pill-btn px-4 py-2 rounded-full text-xs font-semibold cursor-pointer whitespace-nowrap ${
                      settings.remote_enabled
                        ? "tv-active-light"
                        : "bg-white/12 text-white border border-white/20"
                    }`}
                  >
                    {settings.remote_enabled
                      ? "Telecomando LAN: Attivo"
                      : "Attiva Telecomando LAN"}
                  </button>

                  <div className="text-xs text-white/70 font-mono break-all">
                    {remoteUrl}
                  </div>
                  <p className="text-[11px] text-white/50 leading-relaxed">
                    Puoi impostare un PIN a 4 cifre e cambiare la porta in
                    Impostazioni → App &amp; Sistema o aprirlo dal Centro di
                    Controllo (tasto C).
                  </p>
                </div>

                {settings.remote_enabled && (
                  <div className="shrink-0">
                    <QrCode value={remoteUrl} size={136} />
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Footer actions */}
          <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/10">
            <div>
              {step > 0 && (
                <button
                  type="button"
                  data-nav-item=""
                  onClick={handlePrev}
                  className="tv-pill-btn px-5 py-2.5 rounded-full bg-white/10 hover:bg-white/18 text-sm font-medium text-white cursor-pointer whitespace-nowrap"
                >
                  Indietro
                </button>
              )}
            </div>

            <button
              type="button"
              data-nav-item=""
              onClick={handleNext}
              className="tv-pill-btn tv-active-light px-7 py-2.5 rounded-full text-sm font-semibold cursor-pointer whitespace-nowrap"
            >
              {step < TOTAL_STEPS - 1 ? "Continua" : "Inizia con HomeTV"}
            </button>
          </div>
        </div>
      </div>
    );
  }
);

OnboardingWizard.displayName = "OnboardingWizard";
