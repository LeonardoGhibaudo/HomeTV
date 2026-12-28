import React, { useEffect, useState } from "react";
import { t } from "../lib/i18n";
import { transmissionAction } from "../lib/tauri";
import { MediaPipelineSnapshot, UiLanguage } from "../types";

interface HomeMediaWidgetProps {
  snapshot: MediaPipelineSnapshot | null;
  transmissionEnabled: boolean;
  seerrEnabled: boolean;
  language?: UiLanguage;
  onRefresh: () => void;
  onOpenFullModal: () => void;
  onOpenConnectSetup: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

function formatSpeed(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return "0 KB/s";
  const kb = bps / 1024;
  if (kb < 1024) return `${kb.toFixed(0)} KB/s`;
  return `${(kb / 1024).toFixed(1)} MB/s`;
}

function seerrBadgeClass(code: number): string {
  if (code === 5) return "bg-emerald-500/20 text-emerald-200 border-emerald-400/35";
  if (code === 4) return "bg-sky-500/20 text-sky-200 border-sky-400/35";
  return "bg-amber-500/20 text-amber-200 border-amber-400/35";
}

export const HomeMediaWidget: React.FC<HomeMediaWidgetProps> = React.memo(
  ({
    snapshot,
    transmissionEnabled,
    seerrEnabled,
    language = "en",
    onRefresh,
    onOpenFullModal,
    onOpenConnectSetup,
    onNotify,
  }) => {
    const [busyAction, setBusyAction] = useState<string | null>(null);
    const [optimisticPaused, setOptimisticPaused] = useState<boolean | null>(
      null
    );

    // Clear optimistic override once a fresh snapshot arrives
    useEffect(() => {
      setOptimisticPaused(null);
    }, [snapshot?.fetched_at_ms]);

    if (!transmissionEnabled && !seerrEnabled) return null;

    const tx = snapshot?.transmission;
    const seerr = snapshot?.seerr;
    const txConnected = Boolean(tx?.connected);
    const seerrConnected = Boolean(seerr?.connected);

    const hasTorrents = (tx?.torrents.length ?? 0) > 0;
    const isAllPaused =
      optimisticPaused !== null
        ? optimisticPaused
        : txConnected &&
          hasTorrents &&
          (tx?.active_downloads ?? 0) === 0 &&
          (tx?.paused_count ?? 0) > 0;

    const runAction = async (
      action: "pause_all" | "resume_all" | "toggle_alt_speed" | "pause" | "resume",
      torrentId?: number
    ) => {
      if (busyAction) return;
      setBusyAction(action);
      if (action === "pause_all") setOptimisticPaused(true);
      if (action === "resume_all") setOptimisticPaused(false);
      try {
        const msg = await transmissionAction(action, torrentId);
        onNotify(msg);
        // Wait briefly for transmission-daemon to commit state, then refresh
        window.setTimeout(() => onRefresh(), 350);
      } catch (err) {
        setOptimisticPaused(null);
        onNotify(String(err), true);
      } finally {
        setBusyAction(null);
      }
    };

    return (
      <div
        data-home-media-widget=""
        aria-label="Transmission & Seerr Widget"
        className="rounded-2xl bg-[#13161F] p-3.5 w-full lg:w-[29rem] xl:w-[33rem] shrink-0 border border-white/12 shadow-[0_12px_30px_rgba(0,0,0,0.55)]"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {/* LEFT: Transmission (:9091) */}
          {transmissionEnabled && (
            <div className="min-w-0 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      !txConnected
                        ? "bg-white/35"
                        : isAllPaused
                          ? "bg-rose-400"
                          : "bg-amber-400"
                    }`}
                  />
                  <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-amber-100 truncate">
                    Transmission
                  </span>
                </div>
                {txConnected ? (
                  isAllPaused ? (
                    <span className="px-1.5 py-0.5 rounded-md bg-rose-500/20 border border-rose-400/35 text-[10px] font-semibold text-rose-200 shrink-0">
                      {t(language, "paused")}
                    </span>
                  ) : (
                    <span className="font-mono text-[11px] text-emerald-200 shrink-0">
                      ↓ {formatSpeed(tx?.total_download_bps ?? 0)}
                    </span>
                  )
                ) : (
                  <span className="text-[10px] text-white/50 shrink-0">
                    :9091
                  </span>
                )}
              </div>

              {txConnected ? (
                <>
                  <div className="space-y-1.5 min-h-[3.5rem]">
                    {tx && tx.torrents.length > 0 ? (
                      tx.torrents.slice(0, 2).map((item) => {
                        const paused =
                          optimisticPaused !== null
                            ? optimisticPaused
                            : item.status === "paused";
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() =>
                              void runAction(
                                paused ? "resume" : "pause",
                                item.id
                              )
                            }
                            title={
                              paused
                                ? `${t(language, "resume")} ${item.name}`
                                : `${t(language, "pause")} ${item.name}`
                            }
                            className="w-full text-left rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 px-2.5 py-1.5 cursor-pointer transition-colors"
                          >
                            <div className="flex items-center justify-between gap-1.5 text-[11px]">
                              <span className="text-white/95 truncate font-medium">
                                {item.name}
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {paused && (
                                  <span className="px-1 py-0.2 rounded bg-rose-500/25 text-rose-200 text-[9px] font-semibold uppercase">
                                    {t(language, "paused")}
                                  </span>
                                )}
                                <span className="font-mono text-[10px] text-white/75">
                                  {item.percent_done}%
                                </span>
                              </div>
                            </div>
                            <div className="mt-1 h-1 rounded-full bg-white/12 overflow-hidden">
                              <div
                                className={`h-full w-full rounded-full origin-left ${
                                  paused
                                    ? "bg-rose-400/70"
                                    : "bg-gradient-to-r from-amber-400 to-emerald-400"
                                }`}
                                style={{
                                  transform: `scaleX(${Math.max(
                                    0.03,
                                    Math.min(1, item.percent_done / 100)
                                  )})`,
                                }}
                              />
                            </div>
                          </button>
                        );
                      })
                    ) : (
                      <div className="rounded-xl bg-white/[0.04] border border-white/10 px-2.5 py-3 text-[11px] text-white/55">
                        {t(language, "noActiveDownloads")}
                      </div>
                    )}
                  </div>

                  {/* Explicit Pause + Resume + Turtle + Details controls */}
                  <div className="flex items-center gap-1 pt-0.5">
                    <button
                      type="button"
                      onClick={() => void runAction("pause_all")}
                      aria-disabled={Boolean(busyAction)}
                      className={`tv-pill-btn px-2 py-1 rounded-lg text-[10px] font-semibold cursor-pointer whitespace-nowrap ${
                        isAllPaused
                          ? "bg-rose-500/25 border border-rose-400/45 text-rose-100"
                          : "bg-white/10 hover:bg-white/20 text-white"
                      }`}
                    >
                      ⏸ {t(language, "pause")}
                    </button>
                    <button
                      type="button"
                      onClick={() => void runAction("resume_all")}
                      aria-disabled={Boolean(busyAction)}
                      className={`tv-pill-btn px-2 py-1 rounded-lg text-[10px] font-semibold cursor-pointer whitespace-nowrap ${
                        !isAllPaused && hasTorrents
                          ? "bg-emerald-500/20 border border-emerald-400/40 text-emerald-100"
                          : "bg-white/10 hover:bg-white/20 text-white"
                      }`}
                    >
                      ▶ {t(language, "resume")}
                    </button>
                    <button
                      type="button"
                      onClick={() => void runAction("toggle_alt_speed")}
                      aria-disabled={Boolean(busyAction)}
                      title="Alt Speed (Turtle)"
                      className={`tv-pill-btn px-1.5 py-1 rounded-lg text-[10px] font-medium cursor-pointer whitespace-nowrap ${
                        tx?.alt_speed_enabled
                          ? "bg-amber-400/30 border border-amber-300/50 text-amber-100"
                          : "bg-white/10 hover:bg-white/20 text-white/85"
                      }`}
                    >
                      🐢
                    </button>
                    <button
                      type="button"
                      onClick={onOpenFullModal}
                      className="tv-pill-btn ml-auto px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[10px] font-medium text-white/90 cursor-pointer whitespace-nowrap"
                    >
                      {t(language, "details")}
                    </button>
                  </div>
                </>
              ) : (
                <div className="flex-1 flex flex-col justify-between gap-2 rounded-xl bg-white/[0.04] border border-white/10 p-2.5">
                  <p className="text-[11px] text-white/60 leading-snug">
                    {t(language, "txOffline")}
                  </p>
                  <button
                    type="button"
                    onClick={onOpenConnectSetup}
                    className="tv-pill-btn self-start px-3 py-1 rounded-full bg-white/14 hover:bg-white/24 text-[11px] font-semibold text-white cursor-pointer whitespace-nowrap"
                  >
                    {t(language, "connect")}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* RIGHT: Seerr (:5055) */}
          {seerrEnabled && (
            <div className="min-w-0 flex flex-col justify-between gap-2 sm:border-l sm:border-white/10 sm:pl-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      seerrConnected ? "bg-violet-400" : "bg-white/35"
                    }`}
                  />
                  <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-violet-200 truncate">
                    Seerr
                  </span>
                </div>
                {seerrConnected ? (
                  <span className="font-mono text-[10px] text-white/65 shrink-0">
                    {seerr?.available_count ?? 0} {t(language, "ready")}
                  </span>
                ) : (
                  <span className="text-[10px] text-white/50 shrink-0">
                    :5055
                  </span>
                )}
              </div>

              {seerrConnected ? (
                <>
                  <div className="space-y-1.5 min-h-[3.5rem]">
                    {seerr && seerr.requests.length > 0 ? (
                      seerr.requests.slice(0, 2).map((req) => (
                        <div
                          key={req.id}
                          className="rounded-xl bg-white/[0.05] border border-white/10 px-2.5 py-1.5 flex items-center justify-between gap-2"
                        >
                          <span className="text-[11px] text-white/95 truncate font-medium">
                            {req.title}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded-full border text-[9px] font-semibold shrink-0 ${seerrBadgeClass(
                              req.status_code
                            )}`}
                          >
                            {req.status_label}
                          </span>
                        </div>
                      ))
                    ) : (
                      <div className="rounded-xl bg-white/[0.04] border border-white/10 px-2.5 py-3 text-[11px] text-white/55">
                        {t(language, "noRecentRequests")}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-1.5 pt-0.5">
                    <span className="text-[10px] text-white/50 truncate">
                      {seerr?.pending_count ?? 0} {t(language, "pending")}
                    </span>
                    <button
                      type="button"
                      onClick={onOpenFullModal}
                      className="tv-pill-btn px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[10px] font-medium text-white/90 cursor-pointer whitespace-nowrap"
                    >
                      {t(language, "all")}
                    </button>
                  </div>
                </>
              ) : (
                <div className="flex-1 flex flex-col justify-between gap-2 rounded-xl bg-white/[0.04] border border-white/10 p-2.5">
                  <p className="text-[11px] text-white/60 leading-snug">
                    {t(language, "seerrOffline")}
                  </p>
                  <button
                    type="button"
                    onClick={onOpenConnectSetup}
                    className="tv-pill-btn self-start px-3 py-1 rounded-full bg-white/14 hover:bg-white/24 text-[11px] font-semibold text-white cursor-pointer whitespace-nowrap"
                  >
                    {t(language, "connect")}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }
);

HomeMediaWidget.displayName = "HomeMediaWidget";
