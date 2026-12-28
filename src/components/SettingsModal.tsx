import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFocusTrap } from "../hooks/useFocusTrap";
import {
  autoDiscoverMediaServices,
  exportSettingsBackup,
  getDesktopIntegrationStatus,
  getJellyfinShelf,
  getMediaPipeline,
  importSettingsBackup,
  installDesktopIntegration,
  normalizeCasaosHost,
  quitHomeTv,
  runSystemDiagnostics,
  testCasaosConnection,
} from "../lib/tauri";
import { playUiSound } from "../lib/sound";
import { t } from "../lib/i18n";
import {
  AnimationIntensity,
  AppEntry,
  AppSettings,
  CasaConnectionConfigInput,
  CasaConnectionStatus,
  CasaConnectionTestResult,
  ClockStyle,
  DEFAULT_SETTINGS,
  DesktopIntegrationStatus,
  DiagnosticCheck,
  GlassQuality,
  GridColumnsMode,
  GridDensity,
  MediaDiscoveryResult,
  RemoteServerStatus,
  ScreensaverDateFormat,
  ScreensaverStyle,
  StartupStyle,
  SystemDiagnostics,
  UpdateInfo,
  UpdateProgressEvent,
  WALLPAPER_PRESETS,
} from "../types";
import { AppIcon } from "./AppIcon";
import { QrCode } from "./QrCode";

interface SettingsModalProps {
  isOpen: boolean;
  settings: AppSettings;
  configPath: string;
  onClose: () => void;
  onChange: (next: AppSettings) => void;
  onReplayStartup: () => void;
  onStartScreenSaver: () => void;
  panelRef?: React.RefObject<HTMLDivElement | null>;
  apps?: AppEntry[];
  onAppsRestored?: (apps: AppEntry[], settings: AppSettings) => void;
  onOpenCasaosScreen?: () => void;
  initialTab?: SettingsTab;
  updateInfo?: UpdateInfo | null;
  updateChecking?: boolean;
  updateInstalling?: boolean;
  updateProgress?: UpdateProgressEvent | null;
  updateError?: string | null;
  onCheckForUpdate?: () => void;
  onInstallUpdate?: () => void;
  remoteStatus?: RemoteServerStatus | null;
  onReplayOnboarding?: () => void;
  onRefreshJellyfin?: () => void;
}

export type SettingsTab =
  | "wallpaper"
  | "appearance"
  | "screensaver"
  | "casaos"
  | "system";

interface CasaosDraft {
  casaos_host: string;
  casaos_port: string;
  casaos_use_https: boolean;
  casaos_username: string;
  casaos_password: string;
  casaos_token: string;
}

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

const IDLE_MINUTE_OPTIONS = [1, 2, 5, 10, 15, 30, 60] as const;
const CASAOS_REFRESH_OPTIONS = [5, 15, 30, 60, 120] as const;
const TELEMETRY_INTERVAL_OPTIONS = [3, 5, 10, 30] as const;
const STATUS_POLL_INTERVAL_OPTIONS = [10, 20, 30, 60] as const;

function makeCasaosDraft(settings: AppSettings): CasaosDraft {
  return {
    casaos_host: settings.casaos_host,
    casaos_port: String(settings.casaos_port),
    casaos_use_https: settings.casaos_use_https,
    casaos_username: settings.casaos_username,
    casaos_password: settings.casaos_password,
    casaos_token: settings.casaos_token,
  };
}

function getOrderedAllApps(apps: AppEntry[], appOrder: string[]): AppEntry[] {
  if (appOrder.length === 0) return apps;
  const byId = new Map<string, AppEntry>();
  for (const app of apps) {
    byId.set(app.id, app);
  }
  const ordered: AppEntry[] = [];
  const placed = new Set<string>();
  for (const id of appOrder) {
    if (placed.has(id)) continue;
    const match = byId.get(id);
    if (match) {
      ordered.push(match);
      placed.add(id);
    }
  }
  for (const app of apps) {
    if (!placed.has(app.id)) {
      ordered.push(app);
    }
  }
  return ordered;
}

function connectionStatusBadge(status: CasaConnectionStatus): {
  label: string;
  classes: string;
  dot: string;
} {
  switch (status) {
    case "online":
      return {
        label: "Online",
        classes: "bg-emerald-500/20 border-emerald-400/40 text-emerald-100",
        dot: "bg-emerald-400",
      };
    case "unauthenticated":
      return {
        label: "Non autenticato",
        classes: "bg-amber-500/20 border-amber-300/40 text-amber-100",
        dot: "bg-amber-300",
      };
    case "offline":
      return {
        label: "Offline",
        classes: "bg-rose-500/20 border-rose-400/40 text-rose-100",
        dot: "bg-rose-400",
      };
    default:
      return {
        label: "Errore",
        classes: "bg-rose-500/20 border-rose-400/40 text-rose-100",
        dot: "bg-rose-400",
      };
  }
}

function diagnosticStatusBadge(status: DiagnosticCheck["status"]): {
  label: string;
  classes: string;
  dot: string;
} {
  switch (status) {
    case "ok":
      return {
        label: "OK",
        classes: "bg-emerald-500/20 border-emerald-400/35 text-emerald-100",
        dot: "bg-emerald-400",
      };
    case "warn":
      return {
        label: "Avviso",
        classes: "bg-amber-500/20 border-amber-300/35 text-amber-100",
        dot: "bg-amber-300",
      };
    default:
      return {
        label: "Errore",
        classes: "bg-rose-500/20 border-rose-400/35 text-rose-100",
        dot: "bg-rose-400",
      };
  }
}

function compressImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () =>
      reject(new Error("Impossibile leggere il file selezionato."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () =>
        reject(new Error("Il file selezionato non è un'immagine valida."));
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
    <div className="min-w-0">
      <div className="text-sm font-medium text-white">{label}</div>
      <div className="text-xs text-white/55 mt-0.5">{description}</div>
    </div>
    <button
      type="button"
      data-nav-item={!disabled ? "" : undefined}
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      aria-disabled={disabled}
      onClick={() => {
        if (!disabled) onToggle(!checked);
      }}
      className={`tv-pill-btn relative shrink-0 w-12 h-7 rounded-full border transition-opacity duration-200 cursor-pointer ${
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
  onStartScreenSaver,
  panelRef,
  apps = [],
  onAppsRestored,
  onOpenCasaosScreen,
  initialTab = "wallpaper",
  updateInfo = null,
  updateChecking = false,
  updateInstalling = false,
  updateProgress = null,
  updateError = null,
  onCheckForUpdate,
  onInstallUpdate,
  remoteStatus = null,
  onReplayOnboarding,
  onRefreshJellyfin,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [confirmUpdate, setConfirmUpdate] = useState(false);
  const [testingJellyfin, setTestingJellyfin] = useState(false);
  const [mediaPipelineTestMsg, setMediaPipelineTestMsg] = useState<
    string | null
  >(null);
  const [testingMediaPipeline, setTestingMediaPipeline] = useState(false);
  const [discoveringMedia, setDiscoveringMedia] = useState(false);
  const [discoveryResult, setDiscoveryResult] =
    useState<MediaDiscoveryResult | null>(null);
  const [showTxAuth, setShowTxAuth] = useState(
    () =>
      Boolean(
        settings.transmission_username.trim() || settings.transmission_password
      )
  );
  const [ramPresetApplied, setRamPresetApplied] = useState(false);
  const [desktopStatus, setDesktopStatus] =
    useState<DesktopIntegrationStatus | null>(null);
  const [desktopInstalling, setDesktopInstalling] = useState(false);
  const [desktopNotice, setDesktopNotice] = useState<string | null>(null);
  const [confirmQuit, setConfirmQuit] = useState(false);

  useEffect(() => {
    if (!isOpen || activeTab !== "system") return;
    setConfirmQuit(false);
    void getDesktopIntegrationStatus()
      .then(setDesktopStatus)
      .catch(() => {});
  }, [isOpen, activeTab]);
  const [urlInput, setUrlInput] = useState(
    settings.custom_wallpaper_url?.startsWith("http")
      ? settings.custom_wallpaper_url
      : ""
  );
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  // CasaOS draft state (never saved on every keystroke)
  const [casaosDraft, setCasaosDraft] = useState<CasaosDraft>(() =>
    makeCasaosDraft(settings)
  );
  const [casaosAppliedMsg, setCasaosAppliedMsg] = useState<string | null>(null);
  const [testingCasaos, setTestingCasaos] = useState(false);
  const [casaosTestResult, setCasaosTestResult] =
    useState<CasaConnectionTestResult | null>(null);

  // Backup state
  const [includeAppsInBackup, setIncludeAppsInBackup] = useState(true);
  const [includeCredsInBackup, setIncludeCredsInBackup] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [lastExportedJson, setLastExportedJson] = useState<string | null>(null);
  const [backupFeedback, setBackupFeedback] = useState<{
    message: string;
    isError?: boolean;
  } | null>(null);

  // Diagnostics state
  const [diagnosticsBusy, setDiagnosticsBusy] = useState(false);
  const [diagnosticsError, setDiagnosticsError] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState<SystemDiagnostics | null>(
    null
  );

  const fileInputRef = useRef<HTMLInputElement>(null);
  const backupFileInputRef = useRef<HTMLInputElement>(null);
  const internalPanelRef = useRef<HTMLDivElement>(null);
  const resolvedPanelRef = panelRef ?? internalPanelRef;

  const casaosDirtyRef = useRef(false);
  const casaosDraftRef = useRef(casaosDraft);
  casaosDraftRef.current = casaosDraft;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const wasOpenRef = useRef(false);

  useFocusTrap(isOpen, resolvedPanelRef);

  const buildCommittedCasaosPatch = useCallback(
    (
      draft: CasaosDraft,
      baseSettings: AppSettings
    ): {
      normalizedDraft: CasaosDraft;
      patch: Partial<AppSettings>;
      changed: boolean;
    } => {
      const normalizedHost = normalizeCasaosHost(draft.casaos_host);
      const trimmedPort = draft.casaos_port.trim();
      const parsedPort = Number(trimmedPort);
      const clampedPort =
        trimmedPort.length > 0 && Number.isFinite(parsedPort) && parsedPort >= 1
          ? Math.min(65535, Math.max(1, Math.round(parsedPort)))
          : baseSettings.casaos_port;
      const trimmedUser = draft.casaos_username.trim();
      const trimmedToken = draft.casaos_token.trim();
      const nextPassword = draft.casaos_password;
      const nextHttps = draft.casaos_use_https;

      const normalizedDraft: CasaosDraft = {
        casaos_host: normalizedHost,
        casaos_port: String(clampedPort),
        casaos_use_https: nextHttps,
        casaos_username: trimmedUser,
        casaos_password: nextPassword,
        casaos_token: trimmedToken,
      };

      const changed =
        normalizedHost !== baseSettings.casaos_host ||
        clampedPort !== baseSettings.casaos_port ||
        nextHttps !== baseSettings.casaos_use_https ||
        trimmedUser !== baseSettings.casaos_username ||
        nextPassword !== baseSettings.casaos_password ||
        trimmedToken !== baseSettings.casaos_token;

      return {
        normalizedDraft,
        patch: {
          casaos_host: normalizedHost,
          casaos_port: clampedPort,
          casaos_use_https: nextHttps,
          casaos_username: trimmedUser,
          casaos_password: nextPassword,
          casaos_token: trimmedToken,
        },
        changed,
      };
    },
    []
  );

  const commitCasaosDraft = useCallback(
    (overrideDraft?: Partial<CasaosDraft>): AppSettings => {
      const mergedDraft: CasaosDraft = {
        ...casaosDraftRef.current,
        ...overrideDraft,
      };
      const base = settingsRef.current;
      const { normalizedDraft, patch, changed } = buildCommittedCasaosPatch(
        mergedDraft,
        base
      );
      casaosDirtyRef.current = false;
      setCasaosDraft(normalizedDraft);
      if (changed) {
        const nextSettings: AppSettings = { ...base, ...patch };
        settingsRef.current = nextSettings;
        onChangeRef.current(nextSettings);
        return nextSettings;
      }
      return base;
    },
    [buildCommittedCasaosPatch]
  );

  useEffect(() => {
    return () => {
      if (casaosDirtyRef.current) {
        commitCasaosDraft();
      }
    };
  }, [commitCasaosDraft]);

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      setActiveTab(initialTab);
      setConfirmUpdate(false);
      setUploadError(null);
      setCasaosAppliedMsg(null);
      setCasaosTestResult(null);
      setBackupFeedback(null);
      setDiagnosticsError(null);
      setUrlInput(
        settings.custom_wallpaper_url?.startsWith("http")
          ? settings.custom_wallpaper_url
          : ""
      );
      setCasaosDraft(makeCasaosDraft(settings));
      casaosDirtyRef.current = false;
    } else if (!isOpen && wasOpenRef.current) {
      if (casaosDirtyRef.current) {
        commitCasaosDraft();
      }
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, settings, commitCasaosDraft]);

  useEffect(() => {
    if (!isOpen) return;
    setUrlInput(
      settings.custom_wallpaper_url?.startsWith("http")
        ? settings.custom_wallpaper_url
        : ""
    );
  }, [isOpen, settings.custom_wallpaper_url]);

  useEffect(() => {
    if (!isOpen || casaosDirtyRef.current) return;
    setCasaosDraft(makeCasaosDraft(settings));
  }, [
    isOpen,
    settings.casaos_host,
    settings.casaos_port,
    settings.casaos_use_https,
    settings.casaos_username,
    settings.casaos_password,
    settings.casaos_token,
  ]);

  const orderedApps = useMemo(
    () => getOrderedAllApps(apps, settings.app_order),
    [apps, settings.app_order]
  );
  const hiddenSet = useMemo(
    () => new Set(settings.hidden_app_ids),
    [settings.hidden_app_ids]
  );

  if (!isOpen) return null;

  const update = (patch: Partial<AppSettings>) => {
    const next = { ...settingsRef.current, ...patch };
    settingsRef.current = next;
    onChangeRef.current(next);
  };

  const handleCloseSafely = () => {
    if (casaosDirtyRef.current) {
      commitCasaosDraft();
    }
    onClose();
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
      setUploadError(
        "Inserisci un URL valido che inizi con http:// o https://"
      );
      return;
    }
    setUploadError(null);
    update({
      wallpaper_preset: "custom",
      custom_wallpaper_url: trimmed,
    });
  };

  const handleDraftFieldChange = (patch: Partial<CasaosDraft>) => {
    casaosDirtyRef.current = true;
    setCasaosAppliedMsg(null);
    setCasaosDraft((prev) => ({ ...prev, ...patch }));
  };

  const handleDraftPortChange = (raw: string) => {
    if (!/^\d*$/.test(raw)) return;
    handleDraftFieldChange({ casaos_port: raw });
  };

  const handleCasaosInputKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>
  ) => {
    if (e.key === "Enter") {
      e.preventDefault();
      commitCasaosDraft();
      setCasaosAppliedMsg("Configurazione CasaOS applicata.");
    }
  };

  const handleApplyCasaos = () => {
    commitCasaosDraft();
    setCasaosAppliedMsg("Configurazione CasaOS applicata e salvata.");
  };

  const handleTestCasaos = async () => {
    if (testingCasaos) return;
    const committed = commitCasaosDraft();
    const draftConfig: CasaConnectionConfigInput = {
      host: committed.casaos_host,
      port: committed.casaos_port,
      use_https: committed.casaos_use_https,
      username: committed.casaos_username,
      password: committed.casaos_password,
      token: committed.casaos_token,
    };

    setTestingCasaos(true);
    setCasaosAppliedMsg(null);
    try {
      const result = await testCasaosConnection(draftConfig);
      setCasaosTestResult(result);
    } catch (err) {
      setCasaosTestResult({
        status: "error",
        reachable: false,
        authenticated: false,
        server_url: `${committed.casaos_use_https ? "https" : "http"}://${committed.casaos_host}:${committed.casaos_port}`,
        message: String(err),
      });
    } finally {
      setTestingCasaos(false);
    }
  };

  const handleMoveApp = (appId: string, direction: "up" | "down") => {
    const ids = orderedApps.map((a) => a.id);
    const idx = ids.indexOf(appId);
    if (idx === -1) return;
    const targetIdx = direction === "up" ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= ids.length) return;
    const nextIds = [...ids];
    const [moved] = nextIds.splice(idx, 1);
    nextIds.splice(targetIdx, 0, moved);
    update({ app_order: nextIds });
  };

  const handleToggleAppVisibility = (appId: string) => {
    const nextHidden = hiddenSet.has(appId)
      ? settings.hidden_app_ids.filter((id) => id !== appId)
      : [...settings.hidden_app_ids, appId];
    update({ hidden_app_ids: nextHidden });
  };

  const handleResetAppOrderAndVisibility = () => {
    update({ app_order: [], hidden_app_ids: [] });
  };

  const handleExportBackup = async () => {
    if (backupBusy) return;
    const latest = casaosDirtyRef.current ? commitCasaosDraft() : settings;
    void latest;
    setBackupBusy(true);
    setBackupFeedback(null);
    try {
      const json = await exportSettingsBackup(
        includeAppsInBackup,
        includeCredsInBackup
      );
      setLastExportedJson(json);

      const blob = new Blob([json], { type: "application/json;charset=utf-8" });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = "hometv-settings-backup.json";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);

      setBackupFeedback({
        message: includeAppsInBackup
          ? "Backup esportato (hometv-settings-backup.json) con impostazioni e app."
          : "Backup impostazioni esportato (hometv-settings-backup.json).",
      });
    } catch (err) {
      setBackupFeedback({
        message: `Errore esportazione backup: ${String(err)}`,
        isError: true,
      });
    } finally {
      setBackupBusy(false);
    }
  };

  const handleCopyBackupJson = async () => {
    if (!lastExportedJson) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(lastExportedJson);
        setBackupFeedback({
          message: "JSON di backup copiato negli appunti.",
        });
      } else {
        setBackupFeedback({
          message: "Appunti non disponibili in questo ambiente.",
          isError: true,
        });
      }
    } catch (err) {
      setBackupFeedback({
        message: `Impossibile copiare negli appunti: ${String(err)}`,
        isError: true,
      });
    }
  };

  const handleImportBackupFile = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBackupBusy(true);
    setBackupFeedback(null);
    try {
      const rawJson = await file.text();
      const res = await importSettingsBackup(rawJson);
      casaosDirtyRef.current = false;
      setCasaosDraft(makeCasaosDraft(res.settings));
      settingsRef.current = res.settings;
      onChange(res.settings);
      onAppsRestored?.(res.apps, res.settings);
      setBackupFeedback({ message: res.message });
    } catch (err) {
      setBackupFeedback({
        message: `Errore importazione backup: ${String(err)}`,
        isError: true,
      });
    } finally {
      setBackupBusy(false);
      e.target.value = "";
    }
  };

  const handleRunDiagnostics = async () => {
    if (diagnosticsBusy) return;
    if (casaosDirtyRef.current) {
      commitCasaosDraft();
    }
    setDiagnosticsBusy(true);
    setDiagnosticsError(null);
    try {
      const report = await runSystemDiagnostics();
      setDiagnostics(report);
    } catch (err) {
      setDiagnosticsError(String(err));
    } finally {
      setDiagnosticsBusy(false);
    }
  };

  const handleResetDefaults = () => {
    casaosDirtyRef.current = false;
    setUrlInput("");
    setUploadError(null);
    setCasaosAppliedMsg(null);
    setCasaosTestResult(null);
    setCasaosDraft(makeCasaosDraft(DEFAULT_SETTINGS));
    const next = { ...DEFAULT_SETTINGS };
    settingsRef.current = next;
    onChange(next);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 sm:p-5 animate-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      onClick={handleCloseSafely}
    >
      <div
        ref={resolvedPanelRef}
        tabIndex={-1}
        className="animate-modal-in w-full max-w-6xl rounded-3xl bg-[#13161F] border border-white/15 shadow-[0_24px_64px_rgba(0,0,0,0.85)] text-white h-[88vh] max-h-[88vh] flex flex-col sm:flex-row overflow-hidden outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left Vertical Sidebar (Google TV / PS5 style) */}
        <aside className="w-full sm:w-56 lg:w-64 shrink-0 bg-[#0D1017] border-b sm:border-b-0 sm:border-r border-white/10 p-3.5 sm:p-4 flex flex-col justify-between gap-3">
          <div className="space-y-3 min-w-0">
            <div className="px-2 pt-1">
              <div className="text-[10px] font-semibold uppercase tracking-[0.2em] text-sky-300">
                Cinema Slate
              </div>
              <h2
                id="settings-modal-title"
                className="font-display text-lg font-semibold tracking-tight text-white mt-0.5"
              >
                {t(settings.language, "settings")}
              </h2>
            </div>

            <div
              role="tablist"
              aria-orientation="vertical"
              aria-label="Sezioni impostazioni"
              className="flex sm:flex-col gap-1.5 px-1.5 py-1 overflow-x-auto sm:overflow-visible tv-scroll"
            >
              {(
                [
                  { id: "wallpaper", label: t(settings.language, "tabWallpaper"), icon: "🖼" },
                  { id: "appearance", label: t(settings.language, "tabAppearance"), icon: "✦" },
                  { id: "screensaver", label: t(settings.language, "tabScreensaver"), icon: "◷" },
                  { id: "casaos", label: t(settings.language, "tabServices"), icon: "⚡" },
                  { id: "system", label: t(settings.language, "tabSystem"), icon: "⚙" },
                ] as const
              ).map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    role="tab"
                    type="button"
                    data-nav-item
                    data-nav-tab
                    aria-selected={active}
                    onClick={() => setActiveTab(tab.id)}
                    className={`tv-pill-btn flex items-center gap-2.5 w-auto sm:w-full py-2.5 px-3 rounded-xl text-xs sm:text-[13px] font-medium cursor-pointer whitespace-nowrap text-left shrink-0 ${
                      active
                        ? "tv-active-light shadow-sm"
                        : "text-white/75 hover:text-white hover:bg-white/[0.06]"
                    }`}
                  >
                    <span className="text-sm leading-none shrink-0" aria-hidden="true">
                      {tab.icon}
                    </span>
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="hidden sm:flex flex-col gap-2 pt-3 border-t border-white/10">
            <button
              type="button"
              data-nav-item
              onClick={handleResetDefaults}
              className="tv-pill-btn w-full py-2 px-3 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] text-xs text-white/70 hover:text-white text-left cursor-pointer whitespace-nowrap"
            >
              {t(settings.language, "resetDefaults")}
            </button>
            <button
              type="button"
              data-nav-item
              onClick={handleCloseSafely}
              className="tv-pill-btn tv-active-light w-full py-2 px-3 rounded-xl text-xs font-semibold text-center cursor-pointer whitespace-nowrap"
            >
              {t(settings.language, "doneEsc")}
            </button>
          </div>
        </aside>

        {/* Right Content Pane */}
        <div className="flex-1 min-w-0 flex flex-col overflow-hidden p-4 sm:p-6">
          <div className="flex items-center justify-between gap-4 pb-3.5 mb-3 border-b border-white/10 shrink-0">
            <div className="min-w-0">
              <div className="text-sm font-semibold text-white">
                {activeTab === "wallpaper"
                  ? "Sfondo & Tema Base"
                  : activeTab === "appearance"
                    ? "Aspetto, Zoom & Profilo 3 GB RAM"
                    : activeTab === "screensaver"
                      ? "Salvaschermo"
                      : activeTab === "casaos"
                        ? "Servizi & Media (Jellyfin · Transmission · Seerr · CasaOS)"
                        : "App, Aggiornamenti & Sistema"}
              </div>
              <p className="text-[11px] text-white/50 mt-0.5 truncate">
                {t(settings.language, "sidebarNavHint")}
              </p>
            </div>
            <button
              type="button"
              data-nav-item
              onClick={handleCloseSafely}
              aria-label="Chiudi impostazioni"
              className="tv-pill-btn w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer shrink-0"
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

          {/* Scrollable body with .tv-scrollport-pad so focus glows never clip */}
          <div className="flex-1 overflow-y-auto overflow-x-hidden tv-scroll tv-scrollport-pad px-2 -mx-2 py-1">
            <div
              key={activeTab}
              className="animate-tab-in space-y-5"
            >
              {/* TAB 1: SFONDO */}
              {activeTab === "wallpaper" && (
                <>
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-white/60 mb-3">
                      Sfondo Cinema Slate &amp; Preset Fotografici
                    </h3>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                      {WALLPAPER_PRESETS.map((preset) => {
                      const selected = settings.wallpaper_preset === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          data-nav-item
                          onClick={() =>
                            update({ wallpaper_preset: preset.id })
                          }
                          className={`tv-pill-btn group relative aspect-video rounded-2xl overflow-hidden text-left border cursor-pointer ${
                            selected
                              ? "border-white ring-2 ring-white/80"
                              : "border-white/15 hover:border-white/40"
                          }`}
                        >
                          <img
                            src={preset.imageSrc}
                            alt={preset.name}
                            onError={(e) => {
                              e.currentTarget.src = "/tokyo-bg.jpg";
                            }}
                            className="absolute inset-0 w-full h-full object-cover"
                            loading="lazy"
                            draggable={false}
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

                    {settings.custom_wallpaper_url && (
                      <button
                        type="button"
                        data-nav-item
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
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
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
                      data-nav-item
                      aria-disabled={uploading}
                      onClick={() => {
                        if (!uploading) fileInputRef.current?.click();
                      }}
                      className={`tv-pill-btn tv-active-light shrink-0 px-4 py-2 rounded-full text-xs font-semibold cursor-pointer whitespace-nowrap ${
                        uploading ? "opacity-50" : ""
                      }`}
                    >
                      {uploading ? "Caricamento..." : "Carica immagine"}
                    </button>
                  </div>

                  <form onSubmit={handleApplyUrl} className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="url"
                      data-nav-item
                      value={urlInput}
                      onChange={(e) => setUrlInput(e.target.value)}
                      placeholder="https://esempio.com/sfondo-4k.jpg"
                      className="flex-1 min-w-0 rounded-xl bg-black/40 border border-white/15 px-3.5 py-2 text-xs text-white placeholder:text-white/35 focus:outline-none focus:border-white/60 font-mono"
                    />
                    <button
                      type="submit"
                      data-nav-item
                      className="tv-pill-btn px-4 py-2 rounded-xl bg-white/12 hover:bg-white/20 border border-white/15 text-xs font-medium text-white cursor-pointer shrink-0 whitespace-nowrap"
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
                    data-nav-item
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

            {/* TAB 2: ASPETTO & MOTION */}
            {activeTab === "appearance" && (
              <>
                <div className="space-y-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-white/60">
                    Motion &amp; Prestazioni Hardware
                  </h3>
                  <ToggleRow
                    label="Animazioni interfaccia"
                    description="Abilita transizioni GPU fluide su schede, pannelli e salvaschermo"
                    checked={settings.animations_enabled}
                    onToggle={(v) => update({ animations_enabled: v })}
                  />

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3 px-4 rounded-2xl bg-white/[0.04] border border-white/10">
                    <div>
                      <div className="text-sm font-medium text-white">
                        Intensità animazioni
                      </div>
                      <div className="text-xs text-white/55">
                        Regola ampiezza e durata delle animazioni GPU
                      </div>
                    </div>
                    <div className="flex gap-1.5 shrink-0">
                      {(
                        [
                          { id: "full", label: "Completa" },
                          { id: "balanced", label: "Bilanciata" },
                          { id: "minimal", label: "Minimale" },
                        ] as { id: AnimationIntensity; label: string }[]
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          data-nav-item
                          onClick={() => update({ animation_intensity: opt.id })}
                          className={`tv-pill-btn px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer ${
                            settings.animation_intensity === opt.id
                              ? "tv-active-light"
                              : "bg-white/10 text-white/75 hover:text-white"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <ToggleRow
                    label="Modalità effetti ridotti — PC datati"
                    description="Disattiva blur GPU, ombre pesanti e aloni ambientali per PC Linux meno recenti"
                    checked={settings.reduced_effects}
                    onToggle={(v) => update({ reduced_effects: v })}
                  />

                  {/* Language Selector (English default / Italiano) */}
                  <div className="flex flex-wrap items-center justify-between gap-3 py-3 px-4 rounded-2xl bg-white/[0.04] border border-white/10">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-white">
                        {t(settings.language, "languageLabel")}
                      </div>
                      <div className="text-xs text-white/55">
                        {t(settings.language, "languageDesc")}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {(
                        [
                          { id: "en", label: "English" },
                          { id: "it", label: "Italiano" },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          data-nav-item
                          onClick={() => update({ language: opt.id })}
                          className={`tv-pill-btn px-3.5 py-1.5 rounded-xl text-xs font-semibold cursor-pointer whitespace-nowrap ${
                            settings.language === opt.id
                              ? "tv-active-light"
                              : "bg-white/10 text-white/75 hover:text-white"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-2xl bg-emerald-500/10 border border-emerald-400/30 p-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-emerald-100">
                        {t(settings.language, "ramProfileTitle")}
                      </div>
                      <div className="text-[11px] text-white/65 mt-0.5">
                        {t(settings.language, "ramProfileDesc")}
                      </div>
                    </div>
                    <button
                      type="button"
                      data-nav-item
                      onClick={() => {
                        update({
                          glass_quality: "performance",
                          animation_intensity: "balanced",
                          card_parallax_tilt: false,
                          startup_style: "minimal",
                          status_poll_interval_secs: 30,
                          casaos_refresh_interval_secs: 30,
                          ram_watchdog_enabled: true,
                          ram_watchdog_threshold: 80,
                        });
                        setRamPresetApplied(true);
                      }}
                      className="tv-pill-btn tv-active-light px-3.5 py-1.5 rounded-full text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {ramPresetApplied
                        ? t(settings.language, "applied")
                        : t(settings.language, "applyRamProfile")}
                    </button>
                  </div>

                  <ToggleRow
                    label="Parallax 3D e riflesso card"
                    description="Inclinazione prospettica e luce speculare sulle card selezionate"
                    checked={settings.card_parallax_tilt}
                    disabled={
                      !settings.animations_enabled || settings.reduced_effects
                    }
                    onToggle={(v) => update({ card_parallax_tilt: v })}
                  />

                  <ToggleRow
                    label="Transizione lancio app"
                    description="Zoom Apple tvOS all'apertura di un'app con ritorno fluido al launcher"
                    checked={settings.launch_transition}
                    disabled={!settings.animations_enabled}
                    onToggle={(v) => update({ launch_transition: v })}
                  />
                </div>

                {/* UI Zoom Control (v1.1) */}
                <div className="space-y-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-white/60">
                    Zoom Interfaccia (Scala TV)
                  </h3>
                  <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-medium text-white">
                          Scala globale HomeTV
                        </div>
                        <div className="text-xs text-white/55">
                          Adatta dimensioni di testi, icone e card alla distanza dal divano (Ctrl + / − / 0)
                        </div>
                      </div>
                      <span className="font-mono text-sm font-semibold text-sky-300 shrink-0">
                        {settings.ui_zoom}%
                      </span>
                    </div>
                    <input
                      type="range"
                      data-nav-item
                      min={75}
                      max={150}
                      step={5}
                      value={settings.ui_zoom}
                      onChange={(e) =>
                        update({ ui_zoom: Number(e.target.value) })
                      }
                      aria-label="Zoom interfaccia HomeTV"
                      className="w-full accent-sky-400 cursor-pointer"
                    />
                    <div className="flex flex-wrap gap-1.5">
                      {[85, 100, 115, 125, 140].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          data-nav-item
                          onClick={() => update({ ui_zoom: preset })}
                          className={`tv-pill-btn px-3 py-1 rounded-xl text-xs font-mono font-medium cursor-pointer ${
                            settings.ui_zoom === preset
                              ? "tv-active-light"
                              : "bg-white/10 text-white/75 hover:text-white"
                          }`}
                        >
                          {preset}%
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Liquid Glass Quality */}
                <div className="space-y-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-white/60">
                    Qualità Liquid Glass
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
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
                        data-nav-item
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

                {/* Grid Layout & Density */}
                <div className="space-y-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-white/60">
                    Griglia App &amp; Densità
                  </h3>

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3 px-4 rounded-2xl bg-white/[0.04] border border-white/10">
                    <div>
                      <div className="text-sm font-medium text-white">
                        Colonne griglia app
                      </div>
                      <div className="text-xs text-white/55">
                        Numero di card per riga sullo schermo TV
                      </div>
                    </div>
                    <div className="flex gap-1.5 shrink-0">
                      {(
                        [
                          { id: "auto", label: "Auto" },
                          { id: "3", label: "3" },
                          { id: "4", label: "4" },
                          { id: "5", label: "5" },
                        ] as { id: GridColumnsMode; label: string }[]
                      ).map((col) => (
                        <button
                          key={col.id}
                          type="button"
                          data-nav-item
                          onClick={() => update({ grid_columns: col.id })}
                          className={`tv-pill-btn px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer ${
                            settings.grid_columns === col.id
                              ? "tv-active-light"
                              : "bg-white/10 text-white/75 hover:text-white"
                          }`}
                        >
                          {col.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3 px-4 rounded-2xl bg-white/[0.04] border border-white/10">
                    <div>
                      <div className="text-sm font-medium text-white">
                        Densità griglia
                      </div>
                      <div className="text-xs text-white/55">
                        Spaziatura e dimensioni delle card nella home
                      </div>
                    </div>
                    <div className="flex gap-1.5 shrink-0">
                      {(
                        [
                          { id: "compact", label: "Compatta" },
                          { id: "comfortable", label: "Confortevole" },
                          { id: "large", label: "Ampia" },
                        ] as { id: GridDensity; label: string }[]
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          data-nav-item
                          onClick={() => update({ grid_density: opt.id })}
                          className={`tv-pill-btn px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer ${
                            settings.grid_density === opt.id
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
                  <div className="flex flex-wrap items-center justify-between gap-3 py-3 px-4 rounded-2xl bg-white/[0.04] border border-white/10">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-white">
                        Stile orologio
                      </div>
                      <div className="text-xs text-white/55">
                        Grande sullo sfondo (tvOS) o compatto nella barra in alto
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5 shrink-0">
                      {(
                        [
                          { id: "depth", label: "Grande (Hero)" },
                          { id: "compact", label: "Compatto" },
                        ] as { id: ClockStyle; label: string }[]
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          data-nav-item
                          onClick={() => update({ clock_style: opt.id })}
                          className={`tv-pill-btn px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer whitespace-nowrap ${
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

                {/* Accent & UI Visibility */}
                <div className="space-y-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-white/60">
                    Colore Accento &amp; Elementi Home
                  </h3>
                  <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-sm font-medium text-white">
                        Modalità colore accento
                      </span>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          data-nav-item
                          onClick={() => update({ accent_mode: "auto" })}
                          className={`tv-pill-btn px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer ${
                            settings.accent_mode === "auto"
                              ? "tv-active-light"
                              : "bg-white/10 text-white/75"
                          }`}
                        >
                          Auto (App)
                        </button>
                        <button
                          type="button"
                          data-nav-item
                          onClick={() => update({ accent_mode: "custom" })}
                          className={`tv-pill-btn px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer ${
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
                      <div className="flex items-center gap-2.5 pt-1 flex-wrap">
                        {ACCENT_SWATCHES.map((hex) => (
                          <button
                            key={hex}
                            type="button"
                            data-nav-item
                            onClick={() => update({ custom_accent: hex })}
                            style={{ backgroundColor: hex }}
                            aria-label={`Colore ${hex}`}
                            className={`tv-pill-btn w-7 h-7 rounded-full cursor-pointer ${
                              settings.custom_accent === hex
                                ? "scale-115 ring-2 ring-white ring-offset-2 ring-offset-[#111625]"
                                : "opacity-75 hover:opacity-100"
                            }`}
                          />
                        ))}
                      </div>
                    )}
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

            {/* TAB 3: SALVASCHERMO */}
            {activeTab === "screensaver" && (
              <>
                <div className="space-y-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-white/60">
                    Attivazione &amp; Inattività
                  </h3>
                  <ToggleRow
                    label="Salvaschermo automatico su inattività"
                    description="Attiva lo schermo intero Aerial quando non usi il launcher"
                    checked={settings.screensaver_enabled}
                    onToggle={(v) => update({ screensaver_enabled: v })}
                  />

                  <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <div className="text-sm font-medium text-white">
                          Attesa prima del salvaschermo
                        </div>
                        <div className="text-xs text-white/55">
                          Minuti di inattività (1–60m) prima dell'attivazione
                        </div>
                      </div>
                      <span className="text-xs font-mono px-2.5 py-1 rounded-full bg-white/10 text-white/90 self-start sm:self-center">
                        {settings.screensaver_idle_minutes} min
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {IDLE_MINUTE_OPTIONS.map((mins) => (
                        <button
                          key={mins}
                          type="button"
                          data-nav-item
                          onClick={() =>
                            update({ screensaver_idle_minutes: mins })
                          }
                          className={`tv-pill-btn px-2.5 py-1.5 rounded-xl text-xs font-medium cursor-pointer ${
                            settings.screensaver_idle_minutes === mins
                              ? "tv-active-light"
                              : "bg-white/10 text-white/75 hover:text-white"
                          }`}
                        >
                          {mins}m
                        </button>
                      ))}
                    </div>

                    <input
                      type="range"
                      data-nav-item
                      aria-label="Minuti attesa salvaschermo"
                      min={1}
                      max={60}
                      step={1}
                      value={settings.screensaver_idle_minutes}
                      onChange={(e) =>
                        update({
                          screensaver_idle_minutes: Number(e.target.value),
                        })
                      }
                      className="w-full accent-sky-400 cursor-pointer"
                    />
                  </div>
                </div>

                {/* Screensaver Visual Style */}
                <div className="space-y-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-white/60">
                    Stile Visivo Salvaschermo
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                    {(
                      [
                        {
                          id: "aerial",
                          title: "Aerial",
                          desc: "Layout cinematografico tvOS con orologio e dock inferiore",
                        },
                        {
                          id: "dynamic",
                          title: "Dinamico",
                          desc: "Sfondi in rotazione, aurora liquida animata e widget live",
                        },
                        {
                          id: "minimal",
                          title: "Minimale",
                          desc: "Focus su orologio OLED pulito con zero ingombri",
                        },
                        {
                          id: "dashboard",
                          title: "Dashboard",
                          desc: "HUD salotto con CPU, RAM, rete e servizi CasaOS",
                        },
                      ] as {
                        id: ScreensaverStyle;
                        title: string;
                        desc: string;
                      }[]
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        data-nav-item
                        onClick={() => update({ screensaver_style: opt.id })}
                        className={`tv-pill-btn text-left p-3.5 rounded-2xl border cursor-pointer ${
                          settings.screensaver_style === opt.id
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

                {/* Widgets & Date/Time Format */}
                <div className="space-y-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-white/60">
                    Widget &amp; Formato Data/Ora
                  </h3>
                  <ToggleRow
                    label="Mostra orologio e data"
                    description="Visualizza ora corrente e data nel salvaschermo"
                    checked={settings.screensaver_show_clock}
                    onToggle={(v) => update({ screensaver_show_clock: v })}
                  />
                  <ToggleRow
                    label="Mostra CPU, RAM e Rete nel salvaschermo"
                    description="Pannello live con prestazioni e temperatura del server"
                    checked={settings.screensaver_show_insights}
                    onToggle={(v) => update({ screensaver_show_insights: v })}
                  />
                  <ToggleRow
                    label="Mostra servizi CasaOS nel salvaschermo"
                    description="Elenco dei container Docker e servizi locali attivi"
                    checked={settings.screensaver_show_services}
                    onToggle={(v) => update({ screensaver_show_services: v })}
                  />

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3 px-4 rounded-2xl bg-white/[0.04] border border-white/10">
                    <div>
                      <div className="text-sm font-medium text-white">
                        Formato data
                      </div>
                      <div className="text-xs text-white/55">
                        Aspetto della data mostrata sotto l'orologio
                      </div>
                    </div>
                    <div className="flex gap-1.5 shrink-0">
                      {(
                        [
                          { id: "long", label: "Estesa" },
                          { id: "compact", label: "Compatta" },
                          { id: "numeric", label: "Numerica" },
                        ] as { id: ScreensaverDateFormat; label: string }[]
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          data-nav-item
                          onClick={() =>
                            update({ screensaver_date_format: opt.id })
                          }
                          className={`tv-pill-btn px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer ${
                            settings.screensaver_date_format === opt.id
                              ? "tv-active-light"
                              : "bg-white/10 text-white/75 hover:text-white"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <ToggleRow
                    label="Orologio in formato 24 ore"
                    description="Condiviso con barra superiore e schermata principale"
                    checked={settings.clock_24h}
                    onToggle={(v) => update({ clock_24h: v })}
                  />

                  <div className="flex justify-end pt-1">
                    <button
                      type="button"
                      data-nav-item
                      onClick={() => {
                        handleCloseSafely();
                        onStartScreenSaver();
                      }}
                      className="tv-pill-btn tv-active-light px-5 py-2 rounded-full text-xs font-semibold cursor-pointer"
                    >
                      Avvia Salvaschermo ora
                    </button>
                  </div>
                </div>
              </>
            )}

            {/* TAB 4: CASAOS */}
            {activeTab === "casaos" && (
              <>
                <div className="space-y-3">
                  {/* Connessione Rapida Media (Jellyfin · Transmission · Seerr) */}
                  <div className="rounded-2xl bg-white/[0.05] border border-white/15 p-4 space-y-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-sky-200">
                          Connessione Rapida · Jellyfin, Transmission &amp; Seerr
                        </h3>
                        <p className="text-[11px] text-white/60 mt-0.5">
                          Rileva automaticamente le porte locali (:8096, :9091, :5055) sul tuo server in 1 click.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          data-nav-item
                          aria-disabled={discoveringMedia}
                          onClick={async () => {
                            if (discoveringMedia) return;
                            setDiscoveringMedia(true);
                            setMediaPipelineTestMsg(null);
                            try {
                              const found = await autoDiscoverMediaServices();
                              setDiscoveryResult(found);
                              const patch: Partial<AppSettings> = {};
                              if (found.jellyfin.reachable) {
                                patch.jellyfin_enabled = true;
                                patch.jellyfin_url = found.jellyfin.url;
                              }
                              if (found.transmission.reachable) {
                                patch.transmission_enabled = true;
                                patch.transmission_url = found.transmission.url;
                                if (found.transmission.needs_auth) {
                                  setShowTxAuth(true);
                                }
                              }
                              if (found.seerr.reachable) {
                                patch.seerr_enabled = true;
                                patch.seerr_url = found.seerr.url;
                              }
                              if (Object.keys(patch).length > 0) {
                                update(patch);
                              }
                              onRefreshJellyfin?.();
                            } catch (err) {
                              setMediaPipelineTestMsg(String(err));
                            } finally {
                              setDiscoveringMedia(false);
                            }
                          }}
                          className="tv-pill-btn tv-active-light px-3.5 py-1.5 rounded-full text-xs font-semibold cursor-pointer whitespace-nowrap"
                        >
                          {discoveringMedia
                            ? "Scansione..."
                            : "⚡ Rileva Automaticamente"}
                        </button>
                        <button
                          type="button"
                          data-nav-item
                          aria-disabled={testingMediaPipeline || testingJellyfin}
                          onClick={async () => {
                            if (testingMediaPipeline || testingJellyfin) return;
                            setTestingMediaPipeline(true);
                            setTestingJellyfin(true);
                            setMediaPipelineTestMsg(null);
                            try {
                              const [pipe, jf] = await Promise.all([
                                getMediaPipeline(true),
                                getJellyfinShelf(true),
                              ]);
                              const parts = [
                                jf.connected
                                  ? "Jellyfin OK"
                                  : `Jellyfin: ${jf.error || "API Key opzionale"}`,
                                pipe.transmission.connected
                                  ? `Transmission OK (${pipe.transmission.torrents.length})`
                                  : `Transmission: ${pipe.transmission.error || "offline"}`,
                                pipe.seerr.connected
                                  ? `Seerr OK (${pipe.seerr.requests.length})`
                                  : `Seerr: ${pipe.seerr.error || "inserisci API Key"}`,
                              ];
                              setMediaPipelineTestMsg(parts.join(" · "));
                              onRefreshJellyfin?.();
                            } catch (err) {
                              setMediaPipelineTestMsg(String(err));
                            } finally {
                              setTestingMediaPipeline(false);
                              setTestingJellyfin(false);
                            }
                          }}
                          className="tv-pill-btn liquid-glass-pill px-3.5 py-1.5 rounded-full text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
                        >
                          {testingMediaPipeline ? "Verifica..." : "Testa Tutto"}
                        </button>
                      </div>
                    </div>

                    {discoveryResult && (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                        {[
                          { label: "Jellyfin", item: discoveryResult.jellyfin },
                          {
                            label: "Transmission",
                            item: discoveryResult.transmission,
                          },
                          { label: "Seerr", item: discoveryResult.seerr },
                        ].map(({ label, item }) => (
                          <div
                            key={label}
                            className={`rounded-xl px-3 py-2 border ${
                              item.reachable
                                ? "bg-emerald-500/12 border-emerald-400/35 text-emerald-100"
                                : "bg-white/[0.04] border-white/10 text-white/60"
                            }`}
                          >
                            <div className="font-semibold">{label}</div>
                            <div className="truncate opacity-85 mt-0.5">
                              {item.detail}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {mediaPipelineTestMsg && (
                      <div
                        role="status"
                        className="text-xs text-sky-100 bg-sky-500/15 border border-sky-400/30 rounded-xl px-3.5 py-2"
                      >
                        {mediaPipelineTestMsg}
                      </div>
                    )}

                    {/* 3 Clean Service Cards */}
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
                      {/* Jellyfin */}
                      <div className="rounded-2xl bg-black/30 border border-white/10 p-3.5 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-sky-200">
                            Jellyfin (:8096)
                          </span>
                          <button
                            type="button"
                            data-nav-item
                            onClick={() =>
                              update({
                                jellyfin_enabled: !settings.jellyfin_enabled,
                              })
                            }
                            className={`tv-pill-btn px-2.5 py-0.5 rounded-full text-[11px] font-semibold cursor-pointer ${
                              settings.jellyfin_enabled
                                ? "bg-sky-400/25 text-sky-100 border border-sky-300/40"
                                : "bg-white/10 text-white/60"
                            }`}
                          >
                            {settings.jellyfin_enabled ? "Attivo" : "Spento"}
                          </button>
                        </div>
                        <input
                          type="text"
                          data-nav-item
                          aria-label="URL Jellyfin"
                          value={settings.jellyfin_url}
                          onChange={(e) =>
                            update({ jellyfin_url: e.target.value })
                          }
                          placeholder="http://127.0.0.1:8096"
                          className="w-full rounded-xl bg-black/45 border border-white/15 px-3 py-1.5 text-xs font-mono text-white focus:outline-none focus:border-white/60"
                        />
                        <input
                          type="password"
                          data-nav-item
                          aria-label="API Key Jellyfin"
                          value={settings.jellyfin_api_key}
                          onChange={(e) =>
                            update({ jellyfin_api_key: e.target.value })
                          }
                          placeholder="API Key (opz. per Top Shelf)"
                          className="w-full rounded-xl bg-black/45 border border-white/15 px-3 py-1.5 text-xs font-mono text-white focus:outline-none focus:border-white/60"
                        />
                        <button
                          type="button"
                          data-nav-item
                          onClick={() =>
                            update({
                              jellyfin_tv_mode: !settings.jellyfin_tv_mode,
                            })
                          }
                          className={`tv-pill-btn w-full py-1.5 px-3 rounded-xl text-[11px] font-medium text-left cursor-pointer border ${
                            settings.jellyfin_tv_mode
                              ? "bg-sky-400/15 border-sky-300/35 text-sky-100"
                              : "bg-white/5 border-white/10 text-white/65"
                          }`}
                        >
                          Modalità TV (stile YouTube):{" "}
                          {settings.jellyfin_tv_mode ? "ON" : "OFF"}
                        </button>
                      </div>

                      {/* Transmission */}
                      <div className="rounded-2xl bg-black/30 border border-white/10 p-3.5 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-amber-200">
                            Transmission (:9091)
                          </span>
                          <button
                            type="button"
                            data-nav-item
                            onClick={() =>
                              update({
                                transmission_enabled:
                                  !settings.transmission_enabled,
                              })
                            }
                            className={`tv-pill-btn px-2.5 py-0.5 rounded-full text-[11px] font-semibold cursor-pointer ${
                              settings.transmission_enabled
                                ? "bg-amber-400/25 text-amber-100 border border-amber-300/40"
                                : "bg-white/10 text-white/60"
                            }`}
                          >
                            {settings.transmission_enabled
                              ? "Attivo"
                              : "Spento"}
                          </button>
                        </div>
                        <input
                          type="text"
                          data-nav-item
                          aria-label="URL Transmission"
                          value={settings.transmission_url}
                          onChange={(e) =>
                            update({ transmission_url: e.target.value })
                          }
                          placeholder="http://127.0.0.1:9091"
                          className="w-full rounded-xl bg-black/45 border border-white/15 px-3 py-1.5 text-xs font-mono text-white focus:outline-none focus:border-white/60"
                        />
                        <button
                          type="button"
                          data-nav-item
                          onClick={() => setShowTxAuth((v) => !v)}
                          className="tv-pill-btn w-full py-1.5 px-3 rounded-xl bg-white/5 border border-white/10 text-[11px] text-white/75 text-left cursor-pointer"
                        >
                          {showTxAuth
                            ? "▾ Nascondi login"
                            : "▸ Richiede utente/password?"}
                        </button>
                        {showTxAuth && (
                          <div className="grid grid-cols-2 gap-1.5">
                            <input
                              type="text"
                              data-nav-item
                              value={settings.transmission_username}
                              onChange={(e) =>
                                update({
                                  transmission_username: e.target.value,
                                })
                              }
                              placeholder="Utente"
                              className="w-full rounded-xl bg-black/45 border border-white/15 px-2.5 py-1.5 text-xs font-mono text-white focus:outline-none focus:border-white/60"
                            />
                            <input
                              type="password"
                              data-nav-item
                              value={settings.transmission_password}
                              onChange={(e) =>
                                update({
                                  transmission_password: e.target.value,
                                })
                              }
                              placeholder="Password"
                              className="w-full rounded-xl bg-black/45 border border-white/15 px-2.5 py-1.5 text-xs font-mono text-white focus:outline-none focus:border-white/60"
                            />
                          </div>
                        )}
                      </div>

                      {/* Seerr */}
                      <div className="rounded-2xl bg-black/30 border border-white/10 p-3.5 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-violet-200">
                            Seerr (:5055)
                          </span>
                          <button
                            type="button"
                            data-nav-item
                            onClick={() =>
                              update({ seerr_enabled: !settings.seerr_enabled })
                            }
                            className={`tv-pill-btn px-2.5 py-0.5 rounded-full text-[11px] font-semibold cursor-pointer ${
                              settings.seerr_enabled
                                ? "bg-violet-400/25 text-violet-100 border border-violet-300/40"
                                : "bg-white/10 text-white/60"
                            }`}
                          >
                            {settings.seerr_enabled ? "Attivo" : "Spento"}
                          </button>
                        </div>
                        <input
                          type="text"
                          data-nav-item
                          aria-label="URL Seerr"
                          value={settings.seerr_url}
                          onChange={(e) =>
                            update({ seerr_url: e.target.value })
                          }
                          placeholder="http://127.0.0.1:5055"
                          className="w-full rounded-xl bg-black/45 border border-white/15 px-3 py-1.5 text-xs font-mono text-white focus:outline-none focus:border-white/60"
                        />
                        <input
                          type="password"
                          data-nav-item
                          aria-label="API Key Seerr"
                          value={settings.seerr_api_key}
                          onChange={(e) =>
                            update({ seerr_api_key: e.target.value })
                          }
                          placeholder="API Key (Seerr → Generali)"
                          className="w-full rounded-xl bg-black/45 border border-white/15 px-3 py-1.5 text-xs font-mono text-white focus:outline-none focus:border-white/60"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <ToggleRow
                        label="Widget Home"
                        description="Transmission + Seerr in alto a destra"
                        checked={settings.show_media_widget}
                        onToggle={(v) => update({ show_media_widget: v })}
                      />
                      <ToggleRow
                        label="Salvaschermo"
                        description="Download e richieste su screensaver"
                        checked={settings.screensaver_show_media}
                        onToggle={(v) => update({ screensaver_show_media: v })}
                      />
                      <ToggleRow
                        label="Notifiche Live"
                        description="Toast globale anche sopra YouTube"
                        checked={settings.media_notifications_enabled}
                        onToggle={(v) =>
                          update({ media_notifications_enabled: v })
                        }
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-3 flex-wrap pt-1">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-white/60">
                      Connessione Server CasaOS
                    </h3>
                    {onOpenCasaosScreen && (
                      <button
                        type="button"
                        data-nav-item
                        onClick={() => {
                          handleCloseSafely();
                          onOpenCasaosScreen();
                        }}
                        className="tv-pill-btn liquid-glass-pill px-3.5 py-1.5 rounded-full text-xs font-medium text-white cursor-pointer"
                      >
                        Apri CasaOS Manager
                      </button>
                    )}
                  </div>

                  <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-4 space-y-3.5">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <label className="block sm:col-span-2">
                        <span className="text-xs font-medium text-white/75">
                          Host / Indirizzo IP
                        </span>
                        <input
                          type="text"
                          data-nav-item
                          aria-label="Host CasaOS"
                          value={casaosDraft.casaos_host}
                          onChange={(e) =>
                            handleDraftFieldChange({
                              casaos_host: e.target.value,
                            })
                          }
                          onBlur={() => commitCasaosDraft()}
                          onKeyDown={handleCasaosInputKeyDown}
                          placeholder="127.0.0.1 o casaos.local"
                          className="mt-1.5 w-full rounded-xl bg-black/40 border border-white/15 px-3.5 py-2 text-sm text-white placeholder:text-white/35 focus:outline-none focus:border-white/60 font-mono"
                        />
                      </label>

                      <label className="block">
                        <span className="text-xs font-medium text-white/75">
                          Porta (1–65535)
                        </span>
                        <input
                          type="text"
                          inputMode="numeric"
                          data-nav-item
                          aria-label="Porta CasaOS"
                          value={casaosDraft.casaos_port}
                          onChange={(e) =>
                            handleDraftPortChange(e.target.value)
                          }
                          onBlur={() => commitCasaosDraft()}
                          onKeyDown={handleCasaosInputKeyDown}
                          placeholder="80"
                          className="mt-1.5 w-full rounded-xl bg-black/40 border border-white/15 px-3.5 py-2 text-sm text-white text-center font-mono focus:outline-none focus:border-white/60"
                        />
                      </label>
                    </div>

                    <ToggleRow
                      label="Usa connessione HTTPS"
                      description="Attiva se CasaOS è esposto dietro reverse proxy TLS / HTTPS"
                      checked={casaosDraft.casaos_use_https}
                      onToggle={(nextHttps) => {
                        commitCasaosDraft({ casaos_use_https: nextHttps });
                      }}
                    />

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="block">
                        <span className="text-xs font-medium text-white/75">
                          Username CasaOS (opzionale)
                        </span>
                        <input
                          type="text"
                          data-nav-item
                          autoComplete="username"
                          value={casaosDraft.casaos_username}
                          onChange={(e) =>
                            handleDraftFieldChange({
                              casaos_username: e.target.value,
                            })
                          }
                          onBlur={() => commitCasaosDraft()}
                          onKeyDown={handleCasaosInputKeyDown}
                          placeholder="es. admin"
                          className="mt-1.5 w-full rounded-xl bg-black/40 border border-white/15 px-3.5 py-2 text-sm text-white placeholder:text-white/35 focus:outline-none focus:border-white/60"
                        />
                      </label>

                      <label className="block">
                        <span className="text-xs font-medium text-white/75">
                          Password CasaOS (opzionale)
                        </span>
                        <input
                          type="password"
                          data-nav-item
                          autoComplete="current-password"
                          value={casaosDraft.casaos_password}
                          onChange={(e) =>
                            handleDraftFieldChange({
                              casaos_password: e.target.value,
                            })
                          }
                          onBlur={() => commitCasaosDraft()}
                          onKeyDown={handleCasaosInputKeyDown}
                          placeholder="••••••••"
                          className="mt-1.5 w-full rounded-xl bg-black/40 border border-white/15 px-3.5 py-2 text-sm text-white placeholder:text-white/35 focus:outline-none focus:border-white/60"
                        />
                      </label>
                    </div>

                    <label className="block">
                      <span className="text-xs font-medium text-white/75">
                        Token API diretto (opzionale — ha priorità su username/password)
                      </span>
                      <input
                        type="password"
                        data-nav-item
                        value={casaosDraft.casaos_token}
                        onChange={(e) =>
                          handleDraftFieldChange({
                            casaos_token: e.target.value,
                          })
                        }
                        onBlur={() => commitCasaosDraft()}
                        onKeyDown={handleCasaosInputKeyDown}
                        placeholder="Bearer / Access token CasaOS"
                        className="mt-1.5 w-full rounded-xl bg-black/40 border border-white/15 px-3.5 py-2 text-xs text-white placeholder:text-white/35 focus:outline-none focus:border-white/60 font-mono"
                      />
                    </label>

                    <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
                      <span className="text-[11px] text-white/50">
                        Le modifiche vengono salvate su Invio, uscita dal campo o Applica.
                      </span>
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          data-nav-item
                          onClick={handleApplyCasaos}
                          className="tv-pill-btn px-4 py-2 rounded-full bg-white/12 hover:bg-white/20 border border-white/15 text-xs font-semibold text-white cursor-pointer"
                        >
                          Applica connessione
                        </button>
                        <button
                          type="button"
                          data-nav-item
                          aria-disabled={testingCasaos}
                          onClick={() => void handleTestCasaos()}
                          className={`tv-pill-btn tv-active-light px-4 py-2 rounded-full text-xs font-semibold cursor-pointer ${
                            testingCasaos ? "opacity-55" : ""
                          }`}
                        >
                          {testingCasaos ? "Test in corso..." : "Testa connessione"}
                        </button>
                      </div>
                    </div>

                    {casaosAppliedMsg && !casaosTestResult && (
                      <div
                        role="status"
                        className="text-xs text-sky-100 bg-sky-500/15 border border-sky-400/30 rounded-xl px-3.5 py-2"
                      >
                        {casaosAppliedMsg}
                      </div>
                    )}

                    {casaosTestResult && (
                      <div
                        role="status"
                        className="rounded-xl bg-black/40 border border-white/15 p-3.5 space-y-2"
                      >
                        {(() => {
                          const badge = connectionStatusBadge(
                            casaosTestResult.status
                          );
                          return (
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <div className="flex items-center gap-2">
                                <span
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-xs font-semibold ${badge.classes}`}
                                >
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full ${badge.dot}`}
                                  />
                                  {badge.label}
                                </span>
                                {casaosTestResult.version && (
                                  <span className="text-xs font-mono text-white/70">
                                    v{casaosTestResult.version}
                                  </span>
                                )}
                                {typeof casaosTestResult.latency_ms ===
                                  "number" && (
                                  <span className="text-xs font-mono text-sky-200">
                                    {casaosTestResult.latency_ms} ms
                                  </span>
                                )}
                              </div>
                              <span className="text-[11px] font-mono text-white/55 truncate">
                                {casaosTestResult.server_url}
                              </span>
                            </div>
                          );
                        })()}
                        <p className="text-xs text-white/85">
                          {casaosTestResult.message}
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                {/* Polling intervals */}
                <div className="space-y-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-white/60">
                    Frequenza Aggiornamenti
                  </h3>

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3 px-4 rounded-2xl bg-white/[0.04] border border-white/10">
                    <div>
                      <div className="text-sm font-medium text-white">
                        Aggiornamento CasaOS Manager
                      </div>
                      <div className="text-xs text-white/55">
                        Intervallo refresh container, dischi e rete (5–120s)
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5 shrink-0">
                      {CASAOS_REFRESH_OPTIONS.map((secs) => (
                        <button
                          key={secs}
                          type="button"
                          data-nav-item
                          onClick={() =>
                            update({ casaos_refresh_interval_secs: secs })
                          }
                          className={`tv-pill-btn px-2.5 py-1.5 rounded-xl text-xs font-medium cursor-pointer ${
                            settings.casaos_refresh_interval_secs === secs
                              ? "tv-active-light"
                              : "bg-white/10 text-white/75 hover:text-white"
                          }`}
                        >
                          {secs}s
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3 px-4 rounded-2xl bg-white/[0.04] border border-white/10">
                    <div>
                      <div className="text-sm font-medium text-white">
                        Aggiornamento telemetria (overlay)
                      </div>
                      <div className="text-xs text-white/55">
                        Intervallo CPU/RAM/Servizi mentre Centro di Controllo o Salvaschermo sono aperti
                      </div>
                    </div>
                    <div className="flex gap-1.5 shrink-0">
                      {TELEMETRY_INTERVAL_OPTIONS.map((secs) => (
                        <button
                          key={secs}
                          type="button"
                          data-nav-item
                          onClick={() =>
                            update({ telemetry_interval_secs: secs })
                          }
                          className={`tv-pill-btn px-2.5 py-1.5 rounded-xl text-xs font-medium cursor-pointer ${
                            settings.telemetry_interval_secs === secs
                              ? "tv-active-light"
                              : "bg-white/10 text-white/75 hover:text-white"
                          }`}
                        >
                          {secs}s
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3 px-4 rounded-2xl bg-white/[0.04] border border-white/10">
                    <div>
                      <div className="text-sm font-medium text-white">
                        Controllo stato Rete / CasaOS
                      </div>
                      <div className="text-xs text-white/55">
                        Frequenza controllo barra superiore in background
                      </div>
                    </div>
                    <div className="flex gap-1.5 shrink-0">
                      {STATUS_POLL_INTERVAL_OPTIONS.map((secs) => (
                        <button
                          key={secs}
                          type="button"
                          data-nav-item
                          onClick={() =>
                            update({ status_poll_interval_secs: secs })
                          }
                          className={`tv-pill-btn px-2.5 py-1.5 rounded-xl text-xs font-medium cursor-pointer ${
                            settings.status_poll_interval_secs === secs
                              ? "tv-active-light"
                              : "bg-white/10 text-white/75 hover:text-white"
                          }`}
                        >
                          {secs}s
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </>
            )}

            {/* TAB 5: APP & SISTEMA */}
            {activeTab === "system" && (
              <>
                {/* v1.1 Resilience (Alt+F4 / Crash Auto-Restart) & Global Openbox Shortcuts */}
                <div className="space-y-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-white/60">
                    Resilienza (Crash / Alt+F4) &amp; Shortcut Globali X11/Openbox
                  </h3>

                  <ToggleRow
                    label="Proteggi da chiusura accidentale (Alt+F4)"
                    description="Impedisce che Alt+F4 chiuda il launcher e ti riporta istantaneamente alla Home"
                    checked={settings.keep_alive_on_close}
                    onToggle={(v) => update({ keep_alive_on_close: v })}
                  />

                  <ToggleRow
                    label="Abilita shortcut globali (Openbox / Gamepad)"
                    description="Consente a HomeTV di ricevere scorciatoie globali (Super+H, Super+C, Super+Tab, F9/F10, volume) anche da app esterne"
                    checked={settings.global_shortcuts_enabled}
                    onToggle={(v) => update({ global_shortcuts_enabled: v })}
                  />

                  <div className="rounded-2xl bg-white/[0.04] border border-white/12 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold text-white">
                          Watchdog Auto-Restart &amp; Shortcut Globali Openbox
                        </div>
                        <div className="text-xs text-white/60 mt-0.5">
                          {desktopStatus?.summary ||
                            "Configura lo script di auto-riavvio su crash e le scorciatoie globali sopra YouTube, Jellyfin e app kiosk."}
                        </div>
                      </div>
                      <button
                        type="button"
                        data-nav-item
                        disabled={desktopInstalling}
                        onClick={async () => {
                          setDesktopInstalling(true);
                          setDesktopNotice(null);
                          try {
                            const res = await installDesktopIntegration();
                            setDesktopStatus(res.status);
                            setDesktopNotice(res.message);
                          } catch (err) {
                            setDesktopNotice(
                              err instanceof Error ? err.message : String(err)
                            );
                          } finally {
                            setDesktopInstalling(false);
                          }
                        }}
                        className="tv-pill-btn tv-active-light px-4 py-2 rounded-full text-xs font-semibold cursor-pointer shrink-0 whitespace-nowrap disabled:opacity-55"
                      >
                        {desktopInstalling
                          ? "Installazione..."
                          : desktopStatus?.openbox_shortcuts_installed &&
                              desktopStatus?.watchdog_installed
                            ? "Aggiorna integrazione Linux"
                            : "Installa Shortcut Globali & Watchdog"}
                      </button>
                    </div>

                    {desktopStatus && (() => {
                      const desktopCaps =
                        desktopStatus as DesktopIntegrationStatus & {
                          has_curl?: boolean;
                          has_pactl?: boolean;
                          has_amixer?: boolean;
                          has_x11_display?: boolean;
                        };
                      return (
                        <div className="flex flex-wrap gap-1.5 text-[11px]">
                          <span
                            className={`px-2.5 py-0.5 rounded-full border whitespace-nowrap ${
                              desktopStatus.watchdog_installed
                                ? "bg-emerald-500/15 border-emerald-400/35 text-emerald-100"
                                : "bg-white/8 border-white/15 text-white/65"
                            }`}
                          >
                            Watchdog:{" "}
                            {desktopStatus.watchdog_installed
                              ? "Attivo"
                              : "Non installato"}
                          </span>
                          <span
                            className={`px-2.5 py-0.5 rounded-full border whitespace-nowrap ${
                              desktopStatus.openbox_shortcuts_installed
                                ? "bg-emerald-500/15 border-emerald-400/35 text-emerald-100"
                                : "bg-white/8 border-white/15 text-white/65"
                            }`}
                          >
                            Openbox rc.xml:{" "}
                            {desktopStatus.openbox_shortcuts_installed
                              ? "Configurato"
                              : "Da installare"}
                          </span>
                          {typeof desktopCaps?.has_curl === "boolean" && (
                            <span
                              className={`px-2.5 py-0.5 rounded-full border whitespace-nowrap font-mono ${
                                desktopCaps.has_curl
                                  ? "bg-emerald-500/15 border-emerald-400/35 text-emerald-100"
                                  : "bg-amber-500/15 border-amber-400/35 text-amber-100"
                              }`}
                            >
                              curl: {desktopCaps.has_curl ? "OK" : "Mancante"}
                            </span>
                          )}
                          {typeof desktopCaps?.has_pactl === "boolean" && (
                            <span
                              className={`px-2.5 py-0.5 rounded-full border whitespace-nowrap font-mono ${
                                desktopCaps.has_pactl
                                  ? "bg-emerald-500/15 border-emerald-400/35 text-emerald-100"
                                  : "bg-white/8 border-white/15 text-white/65"
                              }`}
                            >
                              pactl: {desktopCaps.has_pactl ? "OK" : "Assente"}
                            </span>
                          )}
                          {typeof desktopCaps?.has_amixer === "boolean" && (
                            <span
                              className={`px-2.5 py-0.5 rounded-full border whitespace-nowrap font-mono ${
                                desktopCaps.has_amixer
                                  ? "bg-emerald-500/15 border-emerald-400/35 text-emerald-100"
                                  : "bg-white/8 border-white/15 text-white/65"
                              }`}
                            >
                              amixer: {desktopCaps.has_amixer ? "OK" : "Assente"}
                            </span>
                          )}
                          {typeof desktopCaps?.has_x11_display === "boolean" && (
                            <span
                              className={`px-2.5 py-0.5 rounded-full border whitespace-nowrap font-mono ${
                                desktopCaps.has_x11_display
                                  ? "bg-sky-500/15 border-sky-400/35 text-sky-100"
                                  : "bg-white/8 border-white/15 text-white/65"
                              }`}
                            >
                              X11: {desktopCaps.has_x11_display ? "Attivo" : "Assente"}
                            </span>
                          )}
                          <span className="px-2.5 py-0.5 rounded-full bg-white/8 border border-white/15 text-white/75 font-mono whitespace-nowrap">
                            Local IPC: 127.0.0.1:{desktopStatus.local_control_port}
                          </span>
                        </div>
                      );
                    })()}

                    {desktopNotice && (
                      <div className="text-xs text-sky-200 bg-sky-500/12 border border-sky-400/30 rounded-xl px-3 py-2">
                        {desktopNotice}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] text-white/70 pt-1">
                      <div className="rounded-xl bg-black/25 border border-white/8 px-3 py-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                        <span>Torna alla Home</span>
                        <kbd className="font-mono text-white/95 break-words">
                          Super+H · Alt+Home · Home
                        </kbd>
                      </div>
                      <div className="rounded-xl bg-black/25 border border-white/8 px-3 py-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                        <span>Centro Controllo Globale</span>
                        <kbd className="font-mono text-white/95 break-words">
                          Super+C · F9 · Guide
                        </kbd>
                      </div>
                      <div className="rounded-xl bg-black/25 border border-white/8 px-3 py-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                        <span>App Switcher Globale</span>
                        <kbd className="font-mono text-white/95 break-words">
                          Super+Tab · F10
                        </kbd>
                      </div>
                      <div className="rounded-xl bg-black/25 border border-white/8 px-3 py-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                        <span>Volume &amp; Muto</span>
                        <kbd className="font-mono text-white/95 break-words">
                          Vol± · Ctrl+Alt+↑/↓/M · LB/RB
                        </kbd>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-white/10 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-white/55">
                        Uscita intenzionale (disattiva il riavvio automatico del watchdog)
                      </span>
                      {!confirmQuit ? (
                        <button
                          type="button"
                          data-nav-item
                          onClick={() => setConfirmQuit(true)}
                          className="tv-pill-btn px-3.5 py-1.5 rounded-full bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/35 text-xs font-medium text-rose-100 cursor-pointer"
                        >
                          Esci da HomeTV
                        </button>
                      ) : (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            data-nav-item
                            onClick={() => setConfirmQuit(false)}
                            className="tv-pill-btn px-3 py-1.5 rounded-full bg-white/12 text-xs text-white/85 cursor-pointer"
                          >
                            Annulla
                          </button>
                          <button
                            type="button"
                            data-nav-item
                            onClick={() => void quitHomeTv()}
                            className="tv-pill-btn px-3.5 py-1.5 rounded-full bg-rose-500/35 border border-rose-300/60 text-xs font-semibold text-white cursor-pointer"
                          >
                            Conferma uscita
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* 0. Apple tvOS Software Update (GitHub Releases AppImage Self-Updater) */}
                <div className="space-y-2.5 pt-2 border-t border-white/10">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div>
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-white/60">
                        Aggiornamento Software
                      </h3>
                      <p className="text-[11px] text-white/50 mt-0.5">
                        Aggiorna automaticamente HomeTV dalle GitHub Releases mantenendo intatti apps.json e settings.json
                      </p>
                    </div>
                    <button
                      type="button"
                      data-nav-item
                      aria-disabled={updateChecking || updateInstalling}
                      onClick={() => {
                        if (updateChecking || updateInstalling) return;
                        setConfirmUpdate(false);
                        onCheckForUpdate?.();
                      }}
                      className={`tv-pill-btn liquid-glass-pill px-4 py-1.5 rounded-full text-xs font-semibold text-white cursor-pointer ${
                        updateChecking || updateInstalling ? "opacity-55" : ""
                      }`}
                    >
                      {updateChecking
                        ? "Controllo in corso..."
                        : "Controlla aggiornamenti"}
                    </button>
                  </div>

                  <div className="rounded-2xl bg-white/[0.04] border border-white/12 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-white">
                          Versione attuale: v
                          {updateInfo?.current_version || "1.4.1"}
                        </span>
                        {updateInfo && !updateInfo.update_available && (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-emerald-100 text-[11px] font-medium">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                            Aggiornato
                          </span>
                        )}
                        {updateInfo?.update_available && (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-sky-500/20 border border-sky-300/40 text-sky-100 text-[11px] font-semibold">
                            <span className="w-1.5 h-1.5 rounded-full bg-sky-300" />
                            Disponibile v{updateInfo.latest_version}
                          </span>
                        )}
                      </div>

                      {updateInfo?.target_path && (
                        <span className="font-mono text-[11px] text-white/50 truncate max-w-full sm:max-w-[18rem]">
                          {updateInfo.target_path}
                        </span>
                      )}
                    </div>

                    {updateInfo?.update_available && (
                      <div className="rounded-2xl bg-sky-500/10 border border-sky-300/25 p-3.5 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="text-sm font-semibold text-white">
                              {updateInfo.release_name ||
                                `HomeTV v${updateInfo.latest_version}`}
                            </div>
                            <div className="text-[11px] text-white/65 mt-0.5">
                              {updateInfo.asset_name
                                ? `${updateInfo.asset_name}${
                                    updateInfo.asset_size_bytes > 0
                                      ? ` · ${(updateInfo.asset_size_bytes / (1024 * 1024)).toFixed(1)} MB`
                                      : ""
                                  }`
                                : "Release GitHub disponibile"}
                            </div>
                          </div>

                          {!updateInstalling && updateInfo.can_self_update && (
                            <div className="flex items-center gap-2">
                              {!confirmUpdate ? (
                                <button
                                  type="button"
                                  data-nav-item
                                  onClick={() => setConfirmUpdate(true)}
                                  className="tv-pill-btn tv-active-light px-4 py-2 rounded-full text-xs font-semibold cursor-pointer"
                                >
                                  Aggiorna e riavvia
                                </button>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    data-nav-item
                                    onClick={() => setConfirmUpdate(false)}
                                    className="tv-pill-btn px-3 py-1.5 rounded-full bg-white/12 text-xs text-white/85 cursor-pointer"
                                  >
                                    Annulla
                                  </button>
                                  <button
                                    type="button"
                                    data-nav-item
                                    onClick={() => {
                                      setConfirmUpdate(false);
                                      onInstallUpdate?.();
                                    }}
                                    className="tv-pill-btn tv-active-light px-4 py-1.5 rounded-full text-xs font-semibold cursor-pointer"
                                  >
                                    Conferma e riavvia
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </div>

                        {updateInfo.release_notes && (
                          <p className="text-xs text-white/75 whitespace-pre-line line-clamp-4 leading-relaxed">
                            {updateInfo.release_notes}
                          </p>
                        )}

                        {!updateInfo.can_self_update &&
                          updateInfo.self_update_note && (
                            <p className="text-[11px] text-amber-200/90">
                              {updateInfo.self_update_note}
                            </p>
                          )}
                      </div>
                    )}

                    {(updateInstalling || updateProgress) && (
                      <div
                        role="status"
                        className="rounded-xl bg-black/40 border border-white/15 p-3 space-y-2"
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-white/90 font-medium">
                            {updateProgress?.message ||
                              "Aggiornamento in corso..."}
                          </span>
                          <span className="font-mono text-sky-200 tabular-nums">
                            {updateProgress?.percent ?? 0}%
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-white/12 overflow-hidden">
                          <div
                            className="h-full w-full rounded-full bg-gradient-to-r from-sky-400 via-cyan-300 to-indigo-300 origin-left transition-transform duration-300"
                            style={{
                              transform: `scaleX(${Math.max(
                                0.03,
                                (updateProgress?.percent ?? 0) / 100
                              )})`,
                            }}
                          />
                        </div>
                      </div>
                    )}

                    {updateError && (
                      <div
                        role="status"
                        className="text-xs text-rose-200 bg-rose-500/15 border border-rose-400/35 rounded-xl px-3.5 py-2"
                      >
                        {updateError}
                      </div>
                    )}

                    <ToggleRow
                      label="Controlla aggiornamenti all'avvio"
                      description="Verifica in modo leggero su GitHub Releases senza occupare RAM in background"
                      checked={settings.auto_check_updates}
                      onToggle={(v) => update({ auto_check_updates: v })}
                    />
                  </div>
                </div>

                {/* 1. App Reordering & Visibility */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div>
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-white/60">
                        Gestione App (Ordine &amp; Visibilità)
                      </h3>
                      <p className="text-[11px] text-white/50 mt-0.5">
                        Riordina o nascondi le app dalla schermata Home senza eliminarle da apps.json
                      </p>
                    </div>
                    {(settings.app_order.length > 0 ||
                      settings.hidden_app_ids.length > 0) && (
                      <button
                        type="button"
                        data-nav-item
                        onClick={handleResetAppOrderAndVisibility}
                        className="tv-pill-btn px-3 py-1 rounded-full bg-white/10 hover:bg-white/18 text-[11px] font-medium text-white/85 cursor-pointer"
                      >
                        Ripristina ordine e visibilità
                      </button>
                    )}
                  </div>

                  {orderedApps.length === 0 ? (
                    <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-4 text-xs text-white/60">
                      Nessuna app configurata al momento.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {orderedApps.map((app, idx) => {
                        const isHidden = hiddenSet.has(app.id);
                        const isFirst = idx === 0;
                        const isLast = idx === orderedApps.length - 1;
                        return (
                          <div
                            key={app.id}
                            className={`flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl border ${
                              isHidden
                                ? "bg-white/[0.02] border-white/10 opacity-65"
                                : "bg-white/[0.05] border-white/12"
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div
                                className="w-9 h-9 rounded-xl flex items-center justify-center border border-white/15 shrink-0"
                                style={{
                                  backgroundColor: `${app.accent || "#38BDF8"}28`,
                                }}
                              >
                                <AppIcon
                                  icon={app.icon}
                                  className="w-5 h-5 text-white"
                                />
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className="text-sm font-medium text-white truncate">
                                    {app.name}
                                  </span>
                                  {isHidden && (
                                    <span className="px-2 py-0.5 rounded-full bg-white/10 text-[10px] text-white/75">
                                      Nascosta
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] font-mono text-white/45 truncate">
                                  {app.target}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                data-nav-item
                                aria-label={`Sposta su ${app.name}`}
                                aria-disabled={isFirst}
                                onClick={() => {
                                  if (!isFirst) handleMoveApp(app.id, "up");
                                }}
                                className={`tv-pill-btn w-8 h-8 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center text-xs font-semibold text-white cursor-pointer ${
                                  isFirst ? "opacity-35" : "hover:bg-white/20"
                                }`}
                                title="Sposta su"
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                data-nav-item
                                aria-label={`Sposta giù ${app.name}`}
                                aria-disabled={isLast}
                                onClick={() => {
                                  if (!isLast) handleMoveApp(app.id, "down");
                                }}
                                className={`tv-pill-btn w-8 h-8 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center text-xs font-semibold text-white cursor-pointer ${
                                  isLast ? "opacity-35" : "hover:bg-white/20"
                                }`}
                                title="Sposta giù"
                              >
                                ↓
                              </button>
                              <button
                                type="button"
                                data-nav-item
                                onClick={() =>
                                  handleToggleAppVisibility(app.id)
                                }
                                className={`tv-pill-btn px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer border ${
                                  isHidden
                                    ? "bg-white/12 border-white/20 text-white/85 hover:bg-white/20"
                                    : "tv-active-light border-white"
                                }`}
                              >
                                {isHidden ? "Mostra" : "Nascondi"}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* 2. Backup Impostazioni */}
                <div className="space-y-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-white/60">
                    Backup Impostazioni (.json)
                  </h3>
                  <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <ToggleRow
                        label="Includi app"
                        description="Salva anche la lista apps.json nel file di backup"
                        checked={includeAppsInBackup}
                        onToggle={setIncludeAppsInBackup}
                      />
                      <ToggleRow
                        label="Includi credenziali"
                        description="Include password/token CasaOS (sconsigliato se condividi il file)"
                        checked={includeCredsInBackup}
                        onToggle={setIncludeCredsInBackup}
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 pt-1">
                      <button
                        type="button"
                        data-nav-item
                        aria-disabled={backupBusy}
                        onClick={() => void handleExportBackup()}
                        className={`tv-pill-btn tv-active-light px-4 py-2 rounded-full text-xs font-semibold cursor-pointer ${
                          backupBusy ? "opacity-55" : ""
                        }`}
                      >
                        Esporta backup (.json)
                      </button>

                      <input
                        ref={backupFileInputRef}
                        type="file"
                        accept=".json,application/json"
                        onChange={handleImportBackupFile}
                        className="hidden"
                      />
                      <button
                        type="button"
                        data-nav-item
                        aria-disabled={backupBusy}
                        onClick={() => {
                          if (!backupBusy) backupFileInputRef.current?.click();
                        }}
                        className={`tv-pill-btn px-4 py-2 rounded-full bg-white/12 hover:bg-white/20 border border-white/15 text-xs font-semibold text-white cursor-pointer ${
                          backupBusy ? "opacity-55" : ""
                        }`}
                      >
                        Importa backup (.json)
                      </button>

                      {lastExportedJson && (
                        <button
                          type="button"
                          data-nav-item
                          onClick={() => void handleCopyBackupJson()}
                          className="tv-pill-btn px-3.5 py-2 rounded-full bg-white/8 hover:bg-white/16 border border-white/12 text-xs font-medium text-white/85 cursor-pointer"
                        >
                          Copia JSON
                        </button>
                      )}
                    </div>

                    {backupFeedback && (
                      <div
                        role={backupFeedback.isError ? "alert" : "status"}
                        className={`text-xs rounded-xl px-3.5 py-2 border ${
                          backupFeedback.isError
                            ? "text-rose-200 bg-rose-500/20 border-rose-400/35"
                            : "text-emerald-100 bg-emerald-500/20 border-emerald-400/35"
                        }`}
                      >
                        {backupFeedback.message}
                      </div>
                    )}
                  </div>
                </div>

                {/* 3. Diagnostica Rapida */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-white/60">
                      Diagnostica Rapida Sistema &amp; CasaOS
                    </h3>
                    <button
                      type="button"
                      data-nav-item
                      aria-disabled={diagnosticsBusy}
                      onClick={() => void handleRunDiagnostics()}
                      className={`tv-pill-btn liquid-glass-pill px-4 py-1.5 rounded-full text-xs font-semibold text-white cursor-pointer ${
                        diagnosticsBusy ? "opacity-55" : ""
                      }`}
                    >
                      {diagnosticsBusy ? "Analisi..." : "Esegui diagnostica"}
                    </button>
                  </div>

                  {diagnosticsError && (
                    <div
                      role="alert"
                      className="text-xs text-rose-200 bg-rose-500/20 border border-rose-400/35 rounded-xl px-3.5 py-2.5"
                    >
                      {diagnosticsError}
                    </div>
                  )}

                  {diagnostics && (
                    <div className="rounded-2xl bg-white/[0.04] border border-white/12 p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-white/75">
                        <span>
                          <strong className="text-white">
                            {diagnostics.hostname}
                          </strong>{" "}
                          · {diagnostics.os}
                        </span>
                        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                          <span className="px-2 py-0.5 rounded-full bg-white/10">
                            CPU {diagnostics.cpu_percent.toFixed(1)}%
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-white/10">
                            RAM {diagnostics.ram_percent.toFixed(0)}%
                          </span>
                          {typeof diagnostics.cpu_temp_c === "number" && (
                            <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-100">
                              {diagnostics.cpu_temp_c.toFixed(1)}°C
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {diagnostics.checks.map((chk) => {
                          const badge = diagnosticStatusBadge(chk.status);
                          return (
                            <div
                              key={chk.id}
                              className="rounded-xl bg-black/35 border border-white/10 p-3 space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-semibold text-white">
                                  {chk.label}
                                </span>
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-semibold ${badge.classes}`}
                                >
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full ${badge.dot}`}
                                  />
                                  {badge.label}
                                </span>
                              </div>
                              <p className="text-[11px] text-white/65 leading-snug">
                                {chk.detail}
                              </p>
                            </div>
                          );
                        })}
                      </div>

                      <div className="text-[11px] font-mono text-white/50 truncate">
                        Pacchetti: {diagnostics.installer_summary} · CasaOS:{" "}
                        {diagnostics.casaos_url}
                      </div>
                    </div>
                  )}
                </div>

                {/* 4. Startup & Window */}
                <div className="space-y-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-white/60">
                    Animazione di avvio &amp; Finestra
                  </h3>
                  <ToggleRow
                    label="Animazione all'apertura"
                    description="Mostra la sequenza cinematica all'avvio di HomeTV"
                    checked={settings.startup_animation}
                    onToggle={(v) => update({ startup_animation: v })}
                  />

                  <div className="flex flex-wrap items-center justify-between gap-3 py-3 px-4 rounded-2xl bg-white/[0.04] border border-white/10">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-white">
                        Stile animazione avvio
                      </div>
                      <div className="text-xs text-white/55">
                        Mix Apple tvOS + Gemini Intelligence o versione breve minimale
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5 shrink-0">
                      {(
                        [
                          { id: "gemini_tvos", label: "tvOS × Gemini" },
                          { id: "minimal", label: "Minimale" },
                        ] as { id: StartupStyle; label: string }[]
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          data-nav-item
                          onClick={() => update({ startup_style: opt.id })}
                          className={`tv-pill-btn px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer whitespace-nowrap ${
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
                      data-nav-item
                      onClick={() => {
                        handleCloseSafely();
                        onReplayStartup();
                      }}
                      className="tv-pill-btn liquid-glass-pill px-4 py-2 rounded-full text-xs font-medium text-white cursor-pointer"
                    >
                      Rivedi animazione avvio
                    </button>
                  </div>

                  <ToggleRow
                    label="Avvia a schermo intero"
                    description="Apre automaticamente la finestra principale in modalità fullscreen"
                    checked={settings.start_fullscreen}
                    onToggle={(v) => update({ start_fullscreen: v })}
                  />

                  {/* 5. v1.0 Living Room Features: UI Sounds, RAM Watchdog, Jellyfin Shelf, LAN Remote */}
                  <div className="pt-2 space-y-2.5">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-white/60">
                      Suoni UI tvOS &amp; Watchdog RAM (~3 GB)
                    </h3>
                    <ToggleRow
                      label="Suoni UI discreti (tvOS)"
                      description="Feedback acustico sintetico a 0 KB su focus, selezione e lancio app"
                      checked={settings.ui_sounds_enabled}
                      onToggle={(v) => update({ ui_sounds_enabled: v })}
                    />

                    {settings.ui_sounds_enabled && (
                      <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 space-y-2">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="text-white/80 font-medium">
                            Volume suoni UI ({settings.ui_sounds_volume}%)
                          </span>
                          <button
                            type="button"
                            data-nav-item
                            onClick={() => playUiSound("select")}
                            className="tv-pill-btn px-3 py-1 rounded-full bg-white/12 text-[11px] font-medium text-white cursor-pointer"
                          >
                            Prova suono
                          </button>
                        </div>
                        <input
                          type="range"
                          data-nav-item
                          aria-label="Volume suoni UI"
                          min={5}
                          max={100}
                          step={5}
                          value={settings.ui_sounds_volume}
                          onChange={(e) =>
                            update({ ui_sounds_volume: Number(e.target.value) })
                          }
                          className="w-full accent-sky-400 cursor-pointer"
                        />
                      </div>
                    )}

                    <ToggleRow
                      label="Watchdog RAM critica"
                      description="Mostra un avviso discreto se la RAM supera la soglia, con accesso rapido a CasaOS ordinato per RAM"
                      checked={settings.ram_watchdog_enabled}
                      onToggle={(v) => update({ ram_watchdog_enabled: v })}
                    />

                    {settings.ram_watchdog_enabled && (
                      <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-white/80 font-medium">
                            Soglia avviso RAM
                          </span>
                          <span className="font-mono text-amber-200">
                            {settings.ram_watchdog_threshold}%
                          </span>
                        </div>
                        <input
                          type="range"
                          data-nav-item
                          aria-label="Soglia avviso RAM"
                          min={60}
                          max={95}
                          step={5}
                          value={settings.ram_watchdog_threshold}
                          onChange={(e) =>
                            update({
                              ram_watchdog_threshold: Number(e.target.value),
                            })
                          }
                          className="w-full accent-amber-400 cursor-pointer"
                        />
                      </div>
                    )}
                  </div>

                  {/* Smartphone LAN Web Remote */}
                  <div className="pt-2 space-y-2.5">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-white/60">
                      Telecomando Smartphone in LAN
                    </h3>
                    <ToggleRow
                      label="Attiva server Telecomando Web"
                      description="Controlla frecce, tastiera, volume e app dal telefono sulla stessa Wi-Fi"
                      checked={settings.remote_enabled}
                      onToggle={(v) => update({ remote_enabled: v })}
                    />
                    {settings.remote_enabled && (
                      <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-4 flex flex-col sm:flex-row items-center justify-between gap-4">
                        <div className="space-y-3 flex-1 min-w-0 w-full">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <label className="block">
                              <span className="text-xs font-medium text-white/75">
                                Porta LAN
                              </span>
                              <input
                                type="number"
                                data-nav-item
                                min={1024}
                                max={65535}
                                value={settings.remote_port}
                                onChange={(e) => {
                                  const v = Number(e.target.value);
                                  if (v >= 1024 && v <= 65535) {
                                    update({ remote_port: v });
                                  }
                                }}
                                className="mt-1.5 w-full rounded-xl bg-black/40 border border-white/15 px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-white/60"
                              />
                            </label>
                            <label className="block">
                              <span className="text-xs font-medium text-white/75">
                                PIN opzionale (4 cifre)
                              </span>
                              <input
                                type="text"
                                data-nav-item
                                maxLength={8}
                                value={settings.remote_pin}
                                onChange={(e) =>
                                  update({
                                    remote_pin: e.target.value.replace(/\D/g, ""),
                                  })
                                }
                                placeholder="es. 4821"
                                className="mt-1.5 w-full rounded-xl bg-black/40 border border-white/15 px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-white/60"
                              />
                            </label>
                          </div>
                          <div className="text-xs font-mono text-sky-200 break-all">
                            {remoteStatus?.url ||
                              `http://192.168.1.148:${settings.remote_port}${
                                settings.remote_pin
                                  ? `/?pin=${settings.remote_pin}`
                                  : ""
                              }`}
                          </div>
                        </div>
                        <QrCode
                          value={
                            remoteStatus?.url ||
                            `http://192.168.1.148:${settings.remote_port}${
                              settings.remote_pin
                                ? `/?pin=${settings.remote_pin}`
                                : ""
                            }`
                          }
                          size={120}
                        />
                      </div>
                    )}
                  </div>

                  {onReplayOnboarding && (
                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        data-nav-item
                        onClick={() => {
                          handleCloseSafely();
                          onReplayOnboarding();
                        }}
                        className="tv-pill-btn liquid-glass-pill px-4 py-2 rounded-full text-xs font-medium text-white cursor-pointer"
                      >
                        Rivedi Wizard di Benvenuto v1.0
                      </button>
                    </div>
                  )}

                  {configPath && (
                    <div className="py-3 px-4 rounded-2xl bg-black/30 border border-white/10 text-xs text-white/60 font-mono truncate">
                      Config: {configPath}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
        </div>
      </div>
    </div>
  );
};
