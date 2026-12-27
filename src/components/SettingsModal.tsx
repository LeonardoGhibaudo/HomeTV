import React, { useEffect, useRef, useState } from "react";
import {
  AppSettings,
  ClockStyle,
  DEFAULT_SETTINGS,
  GlassQuality,
  GridColumnsMode,
  StartupStyle,
  WALLPAPER_PRESETS,
} from "../types";

interface SettingsModalProps {
  isOpen: boolean;
  settings: AppSettings;
  configPath: string;
  onClose: () => void;
  onChange: (next: AppSettings) => void;
  onReplayStartup: () => void;
}

type SettingsTab = "wallpaper" | "appearance" | "system";

const ACCENT_SWATCHES = [
  "#38BDF8",
  "#4285F4",
  "#9B72CB",
  "#F43F5E",
  "#10B981",
  "#F59E0B",
  "#EC4899",
  "#E2E8F0",
];

function compressImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Impossibile leggere il file selezionato."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Il file selezionato non è un'immagine valida."));
      img.onload = () => {
        const maxWidth = 1920;
        const maxHeight = 1080;
        let { width, height } = img;
        const scale = Math.min(1, maxWidth / width, maxHeight / height);
        width = Math.max(1, Math.round(width * scale));
        height = Math.max(1, Math.round(height * scale));

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("Impossibile elaborare l'immagine."));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", 0.86));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

interface ToggleRowProps {
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onToggle: (next: boolean) => void;
}

const ToggleRow: React.FC<ToggleRowProps> = ({
  label,
  description,
  checked,
  disabled,
  onToggle,
}) => (
  <div
    className={`flex items-center justify-between gap-4 py-3 px-4 rounded-2xl bg-white/[0.04] border border-white/10 ${
      disabled ? "opacity-45 pointer-events-none" : ""
    }`}
  >
    <div>
      <div className="text-sm font-medium text-white">{label}</div>
      <div className="text-xs text-white/55 mt-0.5">{description}</div>
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onToggle(!checked)}
      className={`relative shrink-0 w-12 h-7 rounded-full border transition-opacity duration-200 cursor-pointer ${
        checked
          ? "bg-sky-400/90 border-sky-300/80"
          : "bg-white/15 border-white/20"
      }`}
    >
      <span
        className={`block w-5 h-5 rounded-full bg-white shadow-md transition-transform duration-200 ${
          checked ? "translate-x-[23px]" : "translate-x-[3px]"
        }`}
      />
    </button>
  </div>
);

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  settings,
  configPath,
  onClose,
  onChange,
  onReplayStartup,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>("wallpaper");
  const [urlInput, setUrlInput] = useState(
    settings.custom_wallpaper_url?.startsWith("http")
      ? settings.custom_wallpaper_url
      : ""
  );
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen) {
      setUploadError(null);
      if (settings.custom_wallpaper_url?.startsWith("http")) {
        setUrlInput(settings.custom_wallpaper_url);
      }
    }
  }, [isOpen, settings.custom_wallpaper_url]);

  if (!isOpen) return null;

  const update = (patch: Partial<AppSettings>) => {
    onChange({ ...settings, ...patch });
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setUploadError(null);
    try {
      const dataUrl = await compressImageToDataUrl(file);
      update({
        wallpaper_preset: "custom",
        custom_wallpaper_url: dataUrl,
      });
    } catch (err) {
      setUploadError(String(err));
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  const handleApplyUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) {
      setUploadError("Inserisci un URL valido che inizi con http:// o https://");
      return;
    }
    setUploadError(null);
    update({
      wallpaper_preset: "custom",
      custom_wallpaper_url: trimmed,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md p-6 animate-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        className="liquid-glass-modal animate-modal-panel w-full max-w-3xl rounded-[28px] p-7 text-white max-h-[88vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 pb-5 border-b border-white/10">
          <div>
            <h2
              id="settings-modal-title"
              className="font-display text-2xl font-semibold tracking-tight text-white"
            >
              Impostazioni HomeTV
            </h2>
            <p className="text-xs text-white/55 mt-0.5">
              Personalizza sfondi, Liquid Glass, orologio, animazioni e sistema
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi impostazioni"
            className="tv-pill-btn w-9 h-9 rounded-full bg-white/12 hover:bg-white/22 flex items-center justify-center text-white cursor-pointer"
          >
            <svg viewBox="0 0 20 20" fill="none" className="w-4 h-4">
              <path
                d="M5 5L15 15M15 5L5 15"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>

        {/* Tab switcher */}
        <div className="grid grid-cols-3 gap-2 p-1 rounded-2xl bg-black/35 border border-white/10 my-5 shrink-0">
          {(
            [
              { id: "wallpaper", label: "Sfondo" },
              { id: "appearance", label: "Aspetto & UI" },
              { id: "system", label: "Avvio & Sistema" },
            ] as const
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`tv-pill-btn py-2 rounded-xl text-sm font-medium cursor-pointer ${
                  active
                    ? "tv-active-light shadow-sm"
                    : "text-white/70 hover:text-white"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto tv-scroll pr-1 space-y-5">
          {activeTab === "wallpaper" && (
            <>
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-white/60 mb-3">
                  Preset inclusi
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {WALLPAPER_PRESETS.map((preset) => {
                    const selected = settings.wallpaper_preset === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => update({ wallpaper_preset: preset.id })}
                        className={`tv-pill-btn group relative aspect-video rounded-2xl overflow-hidden text-left border cursor-pointer ${
                          selected
                            ? "border-white ring-2 ring-white/80"
                            : "border-white/15 hover:border-white/40"
                        }`}
                      >
                        <div
                          className="absolute inset-0"
                          style={{ background: preset.preview }}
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

                  {/* Custom wallpaper tile preview if set */}
                  {settings.custom_wallpaper_url && (
                    <button
                      type="button"
                      onClick={() => update({ wallpaper_preset: "custom" })}
                      className={`tv-pill-btn relative aspect-video rounded-2xl overflow-hidden text-left border cursor-pointer ${
                        settings.wallpaper_preset === "custom"
                          ? "border-white ring-2 ring-white/80"
                          : "border-white/15 hover:border-white/40"
                      }`}
                    >
                      <img
                        src={settings.custom_wallpaper_url}
                        alt="Sfondo personalizzato"
                        className="absolute inset-0 w-full h-full object-cover"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
                      <div className="relative z-10 h-full flex flex-col justify-end p-3">
                        <span className="text-xs font-semibold text-white">
                          Personalizzato
                        </span>
                        <span className="text-[10px] text-white/70">
                          Immagine utente
                        </span>
                      </div>
                      {settings.wallpaper_preset === "custom" && (
                        <span className="absolute top-2 right-2 z-10 px-2 py-0.5 rounded-full bg-white text-black text-[10px] font-semibold">
                          Attivo
                        </span>
                      )}
                    </button>
                  )}
                </div>
              </div>

              {/* Custom Wallpaper Upload & URL */}
              <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium text-white">
                      Sfondo personalizzato
                    </div>
                    <div className="text-xs text-white/55">
                      Carica un'immagine dal PC (compressa automaticamente per poca RAM) o incolla un URL
                    </div>
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    className="tv-pill-btn tv-active-light shrink-0 px-4 py-2 rounded-full text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {uploading ? "Caricamento..." : "Carica immagine"}
                  </button>
                </div>

                <form onSubmit={handleApplyUrl} className="flex gap-2">
                  <input
                    type="url"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    placeholder="https://esempio.com/sfondo-4k.jpg"
                    className="flex-1 rounded-xl bg-black/40 border border-white/15 px-3.5 py-2 text-xs text-white placeholder:text-white/35 focus:outline-none focus:border-white/60 font-mono"
                  />
                  <button
                    type="submit"
                    className="tv-pill-btn px-4 py-2 rounded-xl bg-white/12 hover:bg-white/20 border border-white/15 text-xs font-medium text-white cursor-pointer"
                  >
                    Applica URL
                  </button>
                </form>

                {uploadError && (
                  <p className="text-xs text-rose-300 bg-rose-500/15 border border-rose-400/30 rounded-xl px-3 py-2">
                    {uploadError}
                  </p>
                )}
              </div>

              {/* Dimmer slider */}
              <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm font-medium text-white">
                    Oscuramento sfondo (leggibilità)
                  </span>
                  <span className="text-xs font-mono text-white/75">
                    {settings.wallpaper_dim}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={80}
                  step={2}
                  value={settings.wallpaper_dim}
                  onChange={(e) =>
                    update({ wallpaper_dim: Number(e.target.value) })
                  }
                  className="w-full accent-sky-400 cursor-pointer"
                />
              </div>
            </>
          )}

          {activeTab === "appearance" && (
            <>
              {/* Clock controls */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-white/60">
                  Orologio &amp; Depth Effect
                </h3>
                <ToggleRow
                  label="Mostra orologio"
                  description="Visualizza data e ora sullo sfondo o nella barra superiore"
                  checked={settings.show_clock}
                  onToggle={(v) => update({ show_clock: v })}
                />
                <ToggleRow
                  label="Depth Effect (Tokyo Tower)"
                  description="Posiziona l'orologio dietro la cuspide della Tokyo Tower"
                  checked={settings.clock_depth_effect}
                  disabled={
                    !settings.show_clock ||
                    settings.wallpaper_preset !== "tokyo" ||
                    settings.clock_style !== "depth"
                  }
                  onToggle={(v) => update({ clock_depth_effect: v })}
                />
                <ToggleRow
                  label="Formato 24 ore"
                  description="Usa il formato 24h (es. 21:30) invece di AM/PM"
                  checked={settings.clock_24h}
                  disabled={!settings.show_clock}
                  onToggle={(v) => update({ clock_24h: v })}
                />
                <div className="flex items-center justify-between gap-4 py-3 px-4 rounded-2xl bg-white/[0.04] border border-white/10">
                  <div>
                    <div className="text-sm font-medium text-white">
                      Stile orologio
                    </div>
                    <div className="text-xs text-white/55">
                      Grande sullo sfondo (tvOS) o compatto nella barra in alto
                    </div>
                  </div>
                  <div className="flex gap-1.5">
                    {(
                      [
                        { id: "depth", label: "Grande (Hero)" },
                        { id: "compact", label: "Compatto" },
                      ] as { id: ClockStyle; label: string }[]
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => update({ clock_style: opt.id })}
                        className={`px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer ${
                          settings.clock_style === opt.id
                            ? "tv-active-light"
                            : "bg-white/10 text-white/75 hover:text-white"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Liquid Glass Quality */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-white/60">
                  Qualità Liquid Glass &amp; Prestazioni
                </h3>
                <div className="grid grid-cols-3 gap-2.5">
                  {(
                    [
                      {
                        id: "ultra",
                        title: "Ultra Glass",
                        desc: "Sfocatura e saturazione complete",
                      },
                      {
                        id: "balanced",
                        title: "Bilanciato",
                        desc: "Blur leggero per GPU integrate",
                      },
                      {
                        id: "performance",
                        title: "Performance",
                        desc: "Zero blur · massima fluidità",
                      },
                    ] as { id: GlassQuality; title: string; desc: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => update({ glass_quality: opt.id })}
                      className={`tv-pill-btn text-left p-3.5 rounded-2xl border cursor-pointer ${
                        settings.glass_quality === opt.id
                          ? "bg-white/16 border-white/85"
                          : "bg-white/[0.04] border-white/10 hover:border-white/30"
                      }`}
                    >
                      <div className="text-sm font-semibold text-white">
                        {opt.title}
                      </div>
                      <div className="text-[11px] text-white/60 mt-0.5">
                        {opt.desc}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Accent & Layout */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-white/60">
                  Colore Accento &amp; Layout
                </h3>
                <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm font-medium text-white">
                      Modalità colore accento
                    </span>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => update({ accent_mode: "auto" })}
                        className={`px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer ${
                          settings.accent_mode === "auto"
                            ? "tv-active-light"
                            : "bg-white/10 text-white/75"
                        }`}
                      >
                        Auto (App)
                      </button>
                      <button
                        type="button"
                        onClick={() => update({ accent_mode: "custom" })}
                        className={`px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer ${
                          settings.accent_mode === "custom"
                            ? "tv-active-light"
                            : "bg-white/10 text-white/75"
                        }`}
                      >
                        Fisso
                      </button>
                    </div>
                  </div>
                  {settings.accent_mode === "custom" && (
                    <div className="flex items-center gap-2.5 pt-1">
                      {ACCENT_SWATCHES.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => update({ custom_accent: hex })}
                          style={{ backgroundColor: hex }}
                          aria-label={`Colore ${hex}`}
                          className={`w-7 h-7 rounded-full cursor-pointer transition-transform ${
                            settings.custom_accent === hex
                              ? "scale-115 ring-2 ring-white ring-offset-2 ring-offset-[#111625]"
                              : "opacity-75 hover:opacity-100"
                          }`}
                        />
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between gap-4 py-3 px-4 rounded-2xl bg-white/[0.04] border border-white/10">
                  <div>
                    <div className="text-sm font-medium text-white">
                      Colonne griglia app
                    </div>
                    <div className="text-xs text-white/55">
                      Numero di card per riga sullo schermo TV
                    </div>
                  </div>
                  <div className="flex gap-1.5">
                    {(["auto", "3", "4", "5"] as GridColumnsMode[]).map(
                      (col) => (
                        <button
                          key={col}
                          type="button"
                          onClick={() => update({ grid_columns: col })}
                          className={`px-3 py-1.5 rounded-xl text-xs font-medium uppercase cursor-pointer ${
                            settings.grid_columns === col
                              ? "tv-active-light"
                              : "bg-white/10 text-white/75 hover:text-white"
                          }`}
                        >
                          {col}
                        </button>
                      )
                    )}
                  </div>
                </div>

                <ToggleRow
                  label="Mostra Top Shelf"
                  description="Area superiore con titolo, descrizione e pulsante Avvia dell'app selezionata"
                  checked={settings.show_top_shelf}
                  onToggle={(v) => update({ show_top_shelf: v })}
                />
                <ToggleRow
                  label="Mostra nomi sotto le card"
                  description="Etichette testuali flottanti sotto ogni card 16:9"
                  checked={settings.show_card_labels}
                  onToggle={(v) => update({ show_card_labels: v })}
                />
                <ToggleRow
                  label="Mostra barra comandi in basso"
                  description="Suggerimenti rapidi per tastiera e controller Xbox"
                  checked={settings.show_hints_bar}
                  onToggle={(v) => update({ show_hints_bar: v })}
                />
              </div>
            </>
          )}

          {activeTab === "system" && (
            <>
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-white/60">
                  Animazione di avvio
                </h3>
                <ToggleRow
                  label="Animazione all'apertura"
                  description="Mostra la sequenza cinematica all'avvio di HomeTV"
                  checked={settings.startup_animation}
                  onToggle={(v) => update({ startup_animation: v })}
                />

                <div className="flex items-center justify-between gap-4 py-3 px-4 rounded-2xl bg-white/[0.04] border border-white/10">
                  <div>
                    <div className="text-sm font-medium text-white">
                      Stile animazione avvio
                    </div>
                    <div className="text-xs text-white/55">
                      Mix Apple tvOS + Gemini Intelligence o versione breve minimale
                    </div>
                  </div>
                  <div className="flex gap-1.5">
                    {(
                      [
                        { id: "gemini_tvos", label: "tvOS × Gemini" },
                        { id: "minimal", label: "Minimale" },
                      ] as { id: StartupStyle; label: string }[]
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => update({ startup_style: opt.id })}
                        className={`px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer ${
                          settings.startup_style === opt.id
                            ? "tv-active-light"
                            : "bg-white/10 text-white/75 hover:text-white"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onReplayStartup();
                    }}
                    className="tv-pill-btn liquid-glass-pill px-4 py-2 rounded-full text-xs font-medium text-white cursor-pointer"
                  >
                    Riproduci animazione di avvio ora
                  </button>
                </div>
              </div>

              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-white/60">
                  Sistema &amp; Home Server
                </h3>
                <ToggleRow
                  label="Avvia a schermo intero"
                  description="Apre automaticamente la finestra principale in modalità fullscreen"
                  checked={settings.start_fullscreen}
                  onToggle={(v) => update({ start_fullscreen: v })}
                />

                <div className="flex items-center justify-between gap-4 py-3 px-4 rounded-2xl bg-white/[0.04] border border-white/10">
                  <div>
                    <div className="text-sm font-medium text-white">
                      Porta stato CasaOS
                    </div>
                    <div className="text-xs text-white/55">
                      Porta locale su 127.0.0.1 controllata per l'indicatore CasaOS (default 80)
                    </div>
                  </div>
                  <input
                    type="number"
                    min={1}
                    max={65535}
                    value={settings.casaos_port}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (val >= 1 && val <= 65535) {
                        update({ casaos_port: val });
                      }
                    }}
                    className="w-24 rounded-xl bg-black/40 border border-white/15 px-3 py-1.5 text-sm text-white text-center font-mono focus:outline-none focus:border-white/60"
                  />
                </div>

                {configPath && (
                  <div className="py-3 px-4 rounded-2xl bg-black/30 border border-white/10 text-xs text-white/60 font-mono truncate">
                    Config: {configPath}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 pt-4 mt-4 border-t border-white/10 shrink-0">
          <button
            type="button"
            onClick={() => onChange({ ...DEFAULT_SETTINGS })}
            className="text-xs text-white/55 hover:text-white cursor-pointer"
          >
            Ripristina predefiniti
          </button>
          <button
            type="button"
            onClick={onClose}
            className="tv-pill-btn tv-active-light px-6 py-2 rounded-full text-sm font-semibold cursor-pointer"
          >
            Fatto (Esc)
          </button>
        </div>
      </div>
    </div>
  );
};
