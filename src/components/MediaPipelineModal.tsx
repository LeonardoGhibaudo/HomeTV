import React, { useRef, useState } from "react";
import { useFocusTrap } from "../hooks/useFocusTrap";
import { transmissionAction } from "../lib/tauri";
import { MediaPipelineSnapshot } from "../types";

export interface MediaPipelineModalProps {
  isOpen: boolean;
  snapshot: MediaPipelineSnapshot | null;
  loading: boolean;
  onRefresh: () => void;
  onClose: () => void;
  onNotify?: (message: string, isError?: boolean) => void;
}

function formatSpeed(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return "0 KB/s";
  const kb = bps / 1024;
  if (kb < 1024) return `${kb.toFixed(0)} KB/s`;
  return `${(kb / 1024).toFixed(1)} MB/s`;
}

function formatEta(secs: number): string {
  if (!Number.isFinite(secs) || secs < 0) return "—";
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  return `${h}h ${mins % 60}m`;
}

function seerrBadgeClass(code: number): string {
  if (code === 5)
    return "bg-emerald-500/20 border-emerald-400/40 text-emerald-100";
  if (code === 4) return "bg-sky-500/20 border-sky-400/40 text-sky-100";
  if (code === 3) return "bg-rose-500/20 border-rose-400/40 text-rose-100";
  return "bg-amber-400/20 border-amber-300/40 text-amber-100";
}

export const MediaPipelineModal: React.FC<MediaPipelineModalProps> = React.memo(
  ({ isOpen, snapshot, loading, onRefresh, onClose, onNotify }) => {
    const panelRef = useRef<HTMLDivElement>(null);
    const [busy, setBusy] = useState(false);

    useFocusTrap(isOpen, panelRef);

    if (!isOpen) return null;

    const tr = snapshot?.transmission;
    const sr = snapshot?.seerr;

    const runTr = async (
      action: "pause_all" | "resume_all" | "toggle_alt_speed" | "pause" | "resume",
      id?: number
    ) => {
      setBusy(true);
      try {
        const msg = await transmissionAction(action, id);
        onNotify?.(msg);
        onRefresh();
      } catch (err) {
        onNotify?.(String(err), true);
      } finally {
        setBusy(false);
      }
    };

    return (
      <div
        className="fixed inset-0 z-44 flex items-center justify-center p-4 sm:p-8 bg-black/68 animate-modal-backdrop"
        onClick={onClose}
      >
        <div
          ref={panelRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label="Download Transmission e Richieste Seerr"
          onClick={(e) => e.stopPropagation()}
          className="liquid-glass-modal w-full max-w-4xl max-h-[86vh] rounded-[28px] p-5 sm:p-6 flex flex-col gap-5 text-white overflow-hidden animate-modal-in outline-none"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-3 shrink-0">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-sky-300">
                Media Pipeline · Seerr → Transmission → Jellyfin
              </div>
              <h2 className="font-display text-2xl font-semibold text-white mt-0.5">
                Download &amp; Richieste
              </h2>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                data-nav-item=""
                disabled={loading}
                onClick={onRefresh}
                className="tv-pill-btn liquid-glass-pill px-3.5 py-2 rounded-full text-xs font-medium text-white/90 cursor-pointer disabled:opacity-50"
              >
                {loading ? "Aggiorno..." : "Aggiorna"}
              </button>
              <button
                type="button"
                data-nav-item=""
                onClick={onClose}
                className="tv-pill-btn liquid-glass-pill px-3.5 py-2 rounded-full text-xs font-medium text-white/90 cursor-pointer"
              >
                Esc / Chiudi
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto tv-scroll grid grid-cols-1 lg:grid-cols-2 gap-5 pr-1">
            {/* Left: Transmission (:9091) */}
            <section className="rounded-2xl bg-white/[0.04] border border-white/12 p-4 flex flex-col gap-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-white">
                    Transmission (9091)
                  </h3>
                  <p className="text-[11px] text-white/55 font-mono">
                    {tr?.connected
                      ? `↓ ${formatSpeed(tr.total_download_bps)} · ↑ ${formatSpeed(tr.total_upload_bps)}`
                      : tr?.error || "Non connesso"}
                  </p>
                </div>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold border ${
                    tr?.connected
                      ? "bg-emerald-500/15 border-emerald-400/35 text-emerald-100"
                      : "bg-rose-500/15 border-rose-400/35 text-rose-100"
                  }`}
                >
                  {tr?.connected ? "Online" : "Offline"}
                </span>
              </div>

              {tr?.connected && (
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    data-nav-item=""
                    disabled={busy}
                    onClick={() => void runTr("pause_all")}
                    className="tv-pill-btn px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-medium cursor-pointer"
                  >
                    ⏸ Pausa tutti
                  </button>
                  <button
                    type="button"
                    data-nav-item=""
                    disabled={busy}
                    onClick={() => void runTr("resume_all")}
                    className="tv-pill-btn px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-medium cursor-pointer"
                  >
                    ▶ Riprendi tutti
                  </button>
                  <button
                    type="button"
                    data-nav-item=""
                    disabled={busy}
                    onClick={() => void runTr("toggle_alt_speed")}
                    className={`tv-pill-btn px-3 py-1.5 rounded-full border text-xs font-semibold cursor-pointer ${
                      tr.alt_speed_enabled
                        ? "bg-amber-400/25 border-amber-300/50 text-amber-100"
                        : "bg-white/10 border-white/15 text-white/80"
                    }`}
                  >
                    🐢 Limite: {tr.alt_speed_enabled ? "On" : "Off"}
                  </button>
                </div>
              )}

              <div className="space-y-2.5">
                {tr && tr.torrents.length > 0 ? (
                  tr.torrents.slice(0, 6).map((t) => {
                    const isPaused = t.status === "paused";
                    return (
                      <div
                        key={t.id}
                        className="rounded-xl bg-black/30 border border-white/10 p-3 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold text-white truncate">
                              {t.name}
                            </div>
                            <div className="text-[11px] text-white/55 font-mono mt-0.5">
                              {t.percent_done}% · {t.status}
                              {t.rate_download_bps > 0
                                ? ` · ↓ ${formatSpeed(t.rate_download_bps)}`
                                : ""}
                              {t.eta_secs > 0 ? ` · ETA ${formatEta(t.eta_secs)}` : ""}
                            </div>
                          </div>
                          <button
                            type="button"
                            data-nav-item=""
                            disabled={busy}
                            onClick={() =>
                              void runTr(isPaused ? "resume" : "pause", t.id)
                            }
                            className="tv-pill-btn px-2.5 py-1 rounded-full bg-white/12 hover:bg-white/22 text-[11px] font-semibold cursor-pointer shrink-0"
                          >
                            {isPaused ? "▶" : "⏸"}
                          </button>
                        </div>
                        <div className="h-1.5 rounded-full bg-white/12 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              t.percent_done >= 100
                                ? "bg-emerald-400"
                                : isPaused
                                  ? "bg-amber-300/75"
                                  : "bg-sky-400"
                            }`}
                            style={{ width: `${t.percent_done}%` }}
                          />
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <div className="text-xs text-white/50 py-4 text-center">
                    Nessun torrent attivo su Transmission.
                  </div>
                )}
              </div>
            </section>

            {/* Right: Seerr / Jellyseerr (:5055) */}
            <section className="rounded-2xl bg-white/[0.04] border border-white/12 p-4 flex flex-col gap-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-white">
                    Seerr / Jellyseerr (5055)
                  </h3>
                  <p className="text-[11px] text-white/55">
                    {sr?.connected
                      ? `${sr.requests.length} richieste recenti`
                      : sr?.error || "Configura API Key in Impostazioni"}
                  </p>
                </div>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold border ${
                    sr?.connected
                      ? "bg-emerald-500/15 border-emerald-400/35 text-emerald-100"
                      : "bg-rose-500/15 border-rose-400/35 text-rose-100"
                  }`}
                >
                  {sr?.connected ? "Online" : "Offline"}
                </span>
              </div>

              <div className="space-y-2">
                {sr && sr.requests.length > 0 ? (
                  sr.requests.map((r) => (
                    <div
                      key={r.id}
                      className="rounded-xl bg-black/30 border border-white/10 px-3 py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-white truncate">
                          {r.title}
                        </div>
                        <div className="text-[11px] text-white/55 truncate mt-0.5">
                          {r.media_type === "tv" ? "Serie TV" : "Film"} ·{" "}
                          {r.requested_by}
                        </div>
                      </div>
                      <span
                        className={`px-2.5 py-1 rounded-full text-[10px] font-semibold border shrink-0 ${seerrBadgeClass(
                          r.status_code
                        )}`}
                      >
                        {r.status_label}
                      </span>
                    </div>
                  ))
                ) : (
                  <div className="text-xs text-white/50 py-4 text-center">
                    Nessuna richiesta recente trovata su Seerr.
                  </div>
                )}
              </div>
            </section>
          </div>
        </div>
      </div>
    );
  }
);
