mod apps;
mod casaos;
mod catalog;
mod desktop;
mod hardware;
mod jellyfin;
mod launcher;
mod overlay;
mod remote;
mod resilience;
mod settings;
mod system;
mod telemetry;
mod updater;

use apps::{
    add_app_to_path, delete_app_from_path, load_or_init_apps, resolve_apps_path,
    save_apps_to_disk, AppEntry, NewAppInput,
};
use casaos::{
    casaos_app_action_blocking, fetch_casaos_overview_blocking, launch_casaos_ui_for_window,
    run_system_diagnostics_blocking, test_casaos_connection_blocking, CasaActionResult,
    CasaAppAction, CasaConnectionConfigInput, CasaConnectionTestResult, CasaOverview,
    ResolvedCasaConfig, SystemDiagnostics,
};
use catalog::{
    build_catalog_items, install_catalog_app_blocking, install_system_app_blocking,
    search_system_apps_blocking, CatalogItem, InstallCatalogInput, InstallResult,
    InstallSystemAppInput, SearchBackend, SystemSearchResponse,
};
use desktop::{
    discover_desktop_apps_in_dirs, import_desktop_app_to_path, xdg_desktop_dirs, DesktopAppEntry,
    DesktopImportInput,
};
use hardware::{
    get_audio_state_blocking, get_display_state_blocking, get_lan_info_blocking,
    get_now_playing_blocking, media_control_blocking, perform_power_action_blocking,
    set_audio_sink_blocking, set_audio_volume_blocking, set_display_state_blocking,
    toggle_audio_mute_blocking, AudioState, DisplayState, LanInfo, NowPlayingState, PowerAction,
    PowerActionResult,
};
use jellyfin::{fetch_jellyfin_shelf_blocking, JellyfinShelfData};
use launcher::launch_app_entry_tracked;
use overlay::{
    capture_active_external_window, close_running_app_blocking, compute_overlay_geometry,
    focus_running_app_blocking, restore_external_window_focus, spawn_linux_global_gamepad_watcher,
    spawn_local_control_server, GlobalActionEvent, OverlayKind, OverlayShowEvent, RunningAppEntry,
};
use remote::{is_launcher_only_action, RemoteServerStatus};
use resilience::{
    clear_clean_exit_sentinel, clear_restart_sentinel, get_desktop_integration_status_blocking,
    install_desktop_integration_blocking, write_clean_exit_sentinel, DesktopIntegrationResult,
    DesktopIntegrationStatus,
};
use settings::{
    build_settings_backup_json, load_or_init_settings, parse_settings_backup_json,
    save_settings_to_path, AppSettings, SettingsBackupImportResult,
};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;
use system::{probe_system_status_for_host, AppState, InstallerCapabilities, SystemStatus};
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Position, Size, State, WebviewUrl,
    WebviewWindowBuilder, Window,
};
use telemetry::{collect_system_insights_for_host, SystemInsights};
use updater::{
    check_for_update_blocking, install_update_blocking, UpdateInfo, UpdateInstallResult,
};

#[tauri::command]
async fn get_apps(state: State<'_, Arc<AppState>>) -> Result<Vec<AppEntry>, String> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = state.apps_lock.lock().unwrap_or_else(|e| e.into_inner());
        load_or_init_apps(&state.apps_path)
    })
    .await
    .map_err(|e| format!("Errore lettura app: {e}"))?
}

#[tauri::command]
async fn add_app(
    state: State<'_, Arc<AppState>>,
    new_app: NewAppInput,
) -> Result<Vec<AppEntry>, String> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || {
        let apps = {
            let _guard = state.apps_lock.lock().unwrap_or_else(|e| e.into_inner());
            let (apps, _) = add_app_to_path(&state.apps_path, new_app)?;
            apps
        };
        state.insights_cache.invalidate();
        Ok(apps)
    })
    .await
    .map_err(|e| format!("Errore aggiunta app: {e}"))?
}

#[tauri::command]
async fn delete_app(state: State<'_, Arc<AppState>>, id: String) -> Result<Vec<AppEntry>, String> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || {
        let apps = {
            let _guard = state.apps_lock.lock().unwrap_or_else(|e| e.into_inner());
            delete_app_from_path(&state.apps_path, &id)?
        };
        state.insights_cache.invalidate();
        Ok(apps)
    })
    .await
    .map_err(|e| format!("Errore rimozione app: {e}"))?
}

#[tauri::command]
fn launch_app(
    window: Window,
    state: State<'_, Arc<AppState>>,
    entry: AppEntry,
) -> Result<String, String> {
    // Lower always-on-top so the newly launched or refocused app sits cleanly in front
    let _ = window.set_always_on_top(false);

    if let Some(existing) = state
        .running_apps
        .list()
        .into_iter()
        .find(|r| r.app_id == entry.id)
    {
        return focus_running_app_blocking(existing.pid, Some(&entry.name));
    }

    let app_id = entry.id.clone();
    let app_name = entry.name.clone();
    let app_icon = entry.icon.clone();
    let app_accent = entry.accent.clone();
    let registry = Arc::clone(&state.running_apps);
    let registry_on_exit = Arc::clone(&state.running_apps);

    let (pid, msg) = launch_app_entry_tracked(&entry, state.kiosk_browser(), move |pid, elapsed| {
        registry_on_exit.unregister(pid);
        if elapsed >= Duration::from_millis(500) {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
        let _ = window.emit(
            "hometv://app-exited",
            serde_json::json!({
                "appId": app_id,
                "name": app_name,
                "pid": pid,
                "elapsedMs": elapsed.as_millis() as u64,
            }),
        );
    })?;

    registry.register(pid, entry.id, entry.name, app_icon, app_accent);
    Ok(msg)
}

#[tauri::command]
async fn check_system_status(state: State<'_, Arc<AppState>>) -> Result<SystemStatus, String> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || {
        let config_path = state.config_path_string();
        let (casaos_host, casaos_port) = {
            let _guard = state.settings_lock.lock().unwrap_or_else(|e| e.into_inner());
            let s = load_or_init_settings(&state.settings_path);
            (s.casaos_host, s.casaos_port)
        };
        state.status_cache.get_or_refresh_with(|| {
            probe_system_status_for_host(Some(&state), config_path, &casaos_host, casaos_port)
        })
    })
    .await
    .map_err(|e| format!("Errore verifica stato sistema: {e}"))
}

#[tauri::command]
async fn get_system_insights(state: State<'_, Arc<AppState>>) -> Result<SystemInsights, String> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || {
        Ok(state.insights_cache.get_or_refresh_with(|| {
            let (casaos_host, casaos_port) = {
                let _guard = state.settings_lock.lock().unwrap_or_else(|e| e.into_inner());
                let s = load_or_init_settings(&state.settings_path);
                (s.casaos_host, s.casaos_port)
            };
            let apps = {
                let _guard = state.apps_lock.lock().unwrap_or_else(|e| e.into_inner());
                load_or_init_apps(&state.apps_path).unwrap_or_default()
            };
            collect_system_insights_for_host(&state, casaos_port, &casaos_host, &apps)
        }))
    })
    .await
    .map_err(|e| format!("Errore lettura telemetria sistema: {e}"))?
}

#[tauri::command]
async fn get_settings(state: State<'_, Arc<AppState>>) -> Result<AppSettings, String> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = state.settings_lock.lock().unwrap_or_else(|e| e.into_inner());
        load_or_init_settings(&state.settings_path)
    })
    .await
    .map_err(|e| format!("Errore caricamento impostazioni: {e}"))
}

#[tauri::command]
async fn save_settings(
    state: State<'_, Arc<AppState>>,
    settings: AppSettings,
) -> Result<AppSettings, String> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || {
        let saved = {
            let _guard = state.settings_lock.lock().unwrap_or_else(|e| e.into_inner());
            save_settings_to_path(&state.settings_path, settings)?
        };
        state.invalidate_all_caches();
        Ok(saved)
    })
    .await
    .map_err(|e| format!("Errore salvataggio impostazioni: {e}"))?
}

#[tauri::command]
async fn get_casaos_overview(state: State<'_, Arc<AppState>>) -> Result<CasaOverview, String> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || {
        let cfg = {
            let _guard = state.settings_lock.lock().unwrap_or_else(|e| e.into_inner());
            let s = load_or_init_settings(&state.settings_path);
            ResolvedCasaConfig::from_settings(&s)
        };
        fetch_casaos_overview_blocking(Some(&state), &cfg)
    })
    .await
    .map_err(|e| format!("Errore lettura CasaOS: {e}"))
}

#[tauri::command]
async fn test_casaos_connection(
    state: State<'_, Arc<AppState>>,
    config: Option<CasaConnectionConfigInput>,
) -> Result<CasaConnectionTestResult, String> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || {
        let cfg = match config {
            Some(input) => ResolvedCasaConfig::from_input(input),
            None => {
                let _guard = state.settings_lock.lock().unwrap_or_else(|e| e.into_inner());
                let s = load_or_init_settings(&state.settings_path);
                ResolvedCasaConfig::from_settings(&s)
            }
        };
        test_casaos_connection_blocking(Some(&state), &cfg)
    })
    .await
    .map_err(|e| format!("Errore test connessione CasaOS: {e}"))
}

#[tauri::command]
async fn casaos_app_action(
    state: State<'_, Arc<AppState>>,
    app_id: String,
    action: CasaAppAction,
    is_compose: Option<bool>,
) -> Result<CasaActionResult, String> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || {
        let cfg = {
            let _guard = state.settings_lock.lock().unwrap_or_else(|e| e.into_inner());
            let s = load_or_init_settings(&state.settings_path);
            ResolvedCasaConfig::from_settings(&s)
        };
        casaos_app_action_blocking(Some(&state), &cfg, app_id, action, is_compose)
    })
    .await
    .map_err(|e| format!("Errore comando CasaOS: {e}"))?
}

#[tauri::command]
fn launch_casaos_ui(
    window: Window,
    state: State<'_, Arc<AppState>>,
) -> Result<String, String> {
    launch_casaos_ui_for_window(window, &state)
}

#[tauri::command]
async fn export_settings_backup(
    state: State<'_, Arc<AppState>>,
    include_apps: Option<bool>,
    include_credentials: Option<bool>,
) -> Result<String, String> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || {
        let include_apps = include_apps.unwrap_or(true);
        let include_credentials = include_credentials.unwrap_or(false);
        let apps_opt = if include_apps {
            let _apps_guard = state.apps_lock.lock().unwrap_or_else(|e| e.into_inner());
            Some(load_or_init_apps(&state.apps_path)?)
        } else {
            None
        };
        let settings = {
            let _settings_guard = state.settings_lock.lock().unwrap_or_else(|e| e.into_inner());
            load_or_init_settings(&state.settings_path)
        };
        build_settings_backup_json(&settings, apps_opt.as_deref(), include_credentials)
    })
    .await
    .map_err(|e| format!("Errore esportazione backup: {e}"))?
}

#[tauri::command]
async fn import_settings_backup(
    state: State<'_, Arc<AppState>>,
    raw_json: String,
) -> Result<SettingsBackupImportResult, String> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || {
        let result = {
            let _apps_guard = state.apps_lock.lock().unwrap_or_else(|e| e.into_inner());
            let _settings_guard = state.settings_lock.lock().unwrap_or_else(|e| e.into_inner());
            let existing_settings = load_or_init_settings(&state.settings_path);
            let (clean_settings, imported_apps_opt) =
                parse_settings_backup_json(&raw_json, &existing_settings)?;
            let saved_settings = save_settings_to_path(&state.settings_path, clean_settings)?;

            let (apps, apps_restored) = match imported_apps_opt {
                Some(validated_apps) => {
                    save_apps_to_disk(&state.apps_path, &validated_apps)?;
                    (validated_apps, true)
                }
                None => (load_or_init_apps(&state.apps_path)?, false),
            };

            let message = if apps_restored {
                format!(
                    "Backup importato: impostazioni e {} app ripristinate.",
                    apps.len()
                )
            } else {
                "Backup impostazioni importato correttamente.".to_string()
            };

            SettingsBackupImportResult {
                settings: saved_settings,
                apps,
                apps_restored,
                message,
            }
        };

        state.invalidate_all_caches();
        Ok(result)
    })
    .await
    .map_err(|e| format!("Errore importazione backup: {e}"))?
}

#[tauri::command]
async fn run_system_diagnostics(
    state: State<'_, Arc<AppState>>,
) -> Result<SystemDiagnostics, String> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || run_system_diagnostics_blocking(&state))
        .await
        .map_err(|e| format!("Errore esecuzione diagnostica: {e}"))?
}

#[tauri::command]
fn toggle_fullscreen(window: Window) -> Result<bool, String> {
    let current = window
        .is_fullscreen()
        .map_err(|e| format!("Impossibile leggere stato fullscreen: {e}"))?;
    let next = !current;
    window
        .set_fullscreen(next)
        .map_err(|e| format!("Impossibile cambiare fullscreen: {e}"))?;
    Ok(next)
}

#[tauri::command]
fn get_installer_capabilities(state: State<'_, Arc<AppState>>) -> InstallerCapabilities {
    state.capabilities().clone()
}

#[tauri::command]
async fn get_app_catalog(state: State<'_, Arc<AppState>>) -> Result<Vec<CatalogItem>, String> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || {
        let existing = {
            let _guard = state.apps_lock.lock().unwrap_or_else(|e| e.into_inner());
            load_or_init_apps(&state.apps_path)?
        };
        let caps = state.capabilities().clone();
        Ok(build_catalog_items(&existing, &caps))
    })
    .await
    .map_err(|e| format!("Errore caricamento catalogo: {e}"))?
}

#[tauri::command]
async fn search_system_apps(
    state: State<'_, Arc<AppState>>,
    query: String,
    backend: Option<SearchBackend>,
) -> Result<SystemSearchResponse, String> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || {
        let caps = state.capabilities();
        search_system_apps_blocking(&query, backend.unwrap_or(SearchBackend::Auto), caps)
    })
    .await
    .map_err(|e| format!("Errore ricerca pacchetti: {e}"))?
}

#[tauri::command]
async fn install_catalog_app(
    state: State<'_, Arc<AppState>>,
    input: InstallCatalogInput,
) -> Result<InstallResult, String> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || {
        let res = install_catalog_app_blocking(&state, input)?;
        state.insights_cache.invalidate();
        Ok(res)
    })
    .await
    .map_err(|e| format!("Errore installazione dal catalogo: {e}"))?
}

#[tauri::command]
async fn install_system_app(
    state: State<'_, Arc<AppState>>,
    input: InstallSystemAppInput,
) -> Result<InstallResult, String> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || {
        let res = install_system_app_blocking(&state, input)?;
        state.insights_cache.invalidate();
        Ok(res)
    })
    .await
    .map_err(|e| format!("Errore installazione pacchetto: {e}"))?
}

#[tauri::command]
async fn discover_desktop_apps(
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<DesktopAppEntry>, String> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || {
        let existing = {
            let _guard = state.apps_lock.lock().unwrap_or_else(|e| e.into_inner());
            load_or_init_apps(&state.apps_path)?
        };
        let dirs = xdg_desktop_dirs();
        Ok(discover_desktop_apps_in_dirs(&dirs, &existing))
    })
    .await
    .map_err(|e| format!("Errore scansione .desktop: {e}"))?
}

#[tauri::command]
async fn import_desktop_app(
    state: State<'_, Arc<AppState>>,
    input: DesktopImportInput,
) -> Result<Vec<AppEntry>, String> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || {
        let apps = {
            let _guard = state.apps_lock.lock().unwrap_or_else(|e| e.into_inner());
            import_desktop_app_to_path(&state.apps_path, input)?
        };
        state.insights_cache.invalidate();
        Ok(apps)
    })
    .await
    .map_err(|e| format!("Errore importazione app desktop: {e}"))?
}

#[tauri::command]
async fn check_for_update(
    state: State<'_, Arc<AppState>>,
    force: Option<bool>,
) -> Result<UpdateInfo, String> {
    let cache = Arc::clone(&state.update_cache);
    let force = force.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || check_for_update_blocking(&cache, force))
        .await
        .map_err(|e| format!("Errore controllo aggiornamenti: {e}"))?
}

#[tauri::command]
async fn install_update(
    app: AppHandle,
    window: Window,
    state: State<'_, Arc<AppState>>,
) -> Result<UpdateInstallResult, String> {
    let cache = Arc::clone(&state.update_cache);
    let win_for_events = window.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        install_update_blocking(&cache, move |progress| {
            let _ = win_for_events.emit("hometv://update-progress", progress);
        })
    })
    .await
    .map_err(|e| format!("Errore installazione aggiornamento: {e}"))??;

    // Exit cleanly shortly after returning so the detached restarter / watchdog launches the new AppImage on DISPLAY=:0
    if result.restarting {
        state.allow_exit.store(true, Ordering::SeqCst);
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(350));
            app.exit(0);
        });
    }

    Ok(result)
}

#[tauri::command]
async fn get_audio_state() -> Result<AudioState, String> {
    tauri::async_runtime::spawn_blocking(get_audio_state_blocking)
        .await
        .map_err(|e| format!("Errore lettura stato audio: {e}"))
}

#[tauri::command]
async fn set_audio_volume(percent: u8) -> Result<AudioState, String> {
    tauri::async_runtime::spawn_blocking(move || set_audio_volume_blocking(percent))
        .await
        .map_err(|e| format!("Errore impostazione volume: {e}"))?
}

#[tauri::command]
async fn toggle_audio_mute() -> Result<AudioState, String> {
    tauri::async_runtime::spawn_blocking(toggle_audio_mute_blocking)
        .await
        .map_err(|e| format!("Errore toggle muto: {e}"))?
}

#[tauri::command]
async fn set_audio_sink(sink_name: String) -> Result<AudioState, String> {
    tauri::async_runtime::spawn_blocking(move || set_audio_sink_blocking(&sink_name))
        .await
        .map_err(|e| format!("Errore cambio uscita audio: {e}"))?
}

#[tauri::command]
async fn perform_power_action(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    action: PowerAction,
) -> Result<PowerActionResult, String> {
    let result = tauri::async_runtime::spawn_blocking(move || perform_power_action_blocking(action))
        .await
        .map_err(|e| format!("Errore comando alimentazione: {e}"))??;

    if result.exiting_app {
        state.allow_exit.store(true, Ordering::SeqCst);
        if !matches!(action, PowerAction::RestartApp) {
            write_clean_exit_sentinel();
        }
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(350));
            app.exit(0);
        });
    }

    Ok(result)
}

#[tauri::command]
fn get_running_apps(state: State<'_, Arc<AppState>>) -> Vec<RunningAppEntry> {
    state.running_apps.list()
}

#[tauri::command]
async fn focus_running_app(
    window: Window,
    pid: u32,
    app_name: Option<String>,
) -> Result<String, String> {
    let _ = window.set_always_on_top(false);
    tauri::async_runtime::spawn_blocking(move || {
        focus_running_app_blocking(pid, app_name.as_deref())
    })
    .await
    .map_err(|e| format!("Errore cambio finestra: {e}"))?
}

#[tauri::command]
async fn close_running_app(
    state: State<'_, Arc<AppState>>,
    pid: u32,
) -> Result<String, String> {
    let registry = Arc::clone(&state.running_apps);
    tauri::async_runtime::spawn_blocking(move || close_running_app_blocking(&registry, pid))
        .await
        .map_err(|e| format!("Errore chiusura app: {e}"))?
}

#[tauri::command]
async fn lower_overlay_window(
    window: Window,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let _ = window.set_always_on_top(false);
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || {
        let running = state.running_apps.list();
        let last_ext = {
            let mut guard = state
                .last_external_window
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            guard.take()
        };
        if !running.is_empty() {
            let restored = last_ext
                .as_deref()
                .map(restore_external_window_focus)
                .unwrap_or(false);
            if !restored {
                if let Some(latest) = running.first() {
                    let _ = focus_running_app_blocking(latest.pid, Some(&latest.name));
                }
            }
        }
    })
    .await
    .map_err(|e| format!("Errore ripristino finestra attiva: {e}"))?;
    Ok(())
}

#[tauri::command]
async fn get_desktop_integration_status() -> Result<DesktopIntegrationStatus, String> {
    tauri::async_runtime::spawn_blocking(get_desktop_integration_status_blocking)
        .await
        .map_err(|e| format!("Errore controllo integrazione Linux: {e}"))
}

#[tauri::command]
async fn install_desktop_integration() -> Result<DesktopIntegrationResult, String> {
    tauri::async_runtime::spawn_blocking(install_desktop_integration_blocking)
        .await
        .map_err(|e| format!("Errore installazione integrazione Linux: {e}"))?
}

#[tauri::command]
fn quit_hometv(app: AppHandle, state: State<'_, Arc<AppState>>) -> Result<(), String> {
    state.allow_exit.store(true, Ordering::SeqCst);
    write_clean_exit_sentinel();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(120));
        app.exit(0);
    });
    Ok(())
}

#[tauri::command]
async fn get_lan_info() -> Result<LanInfo, String> {
    tauri::async_runtime::spawn_blocking(get_lan_info_blocking)
        .await
        .map_err(|e| format!("Errore lettura IP LAN: {e}"))
}

#[tauri::command]
async fn get_jellyfin_shelf(
    state: State<'_, Arc<AppState>>,
    force: Option<bool>,
) -> Result<JellyfinShelfData, String> {
    let state = Arc::clone(&state);
    let force = force.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        let s = {
            let _guard = state.settings_lock.lock().unwrap_or_else(|e| e.into_inner());
            load_or_init_settings(&state.settings_path)
        };
        if !s.jellyfin_enabled {
            return JellyfinShelfData {
                connected: false,
                server_url: s.jellyfin_url,
                resume_items: Vec::new(),
                latest_items: Vec::new(),
                error: None,
            };
        }
        fetch_jellyfin_shelf_blocking(
            &state.jellyfin_cache,
            &s.jellyfin_url,
            &s.jellyfin_api_key,
            &s.jellyfin_user_id,
            force,
        )
    })
    .await
    .map_err(|e| format!("Errore caricamento Top Shelf Jellyfin: {e}"))
}

#[tauri::command]
async fn get_remote_status(state: State<'_, Arc<AppState>>) -> Result<RemoteServerStatus, String> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || {
        let s = {
            let _guard = state.settings_lock.lock().unwrap_or_else(|e| e.into_inner());
            load_or_init_settings(&state.settings_path)
        };
        state.remote_manager.status(s.remote_port, &s.remote_pin)
    })
    .await
    .map_err(|e| format!("Errore stato telecomando LAN: {e}"))
}

#[tauri::command]
async fn get_display_state() -> Result<DisplayState, String> {
    tauri::async_runtime::spawn_blocking(get_display_state_blocking)
        .await
        .map_err(|e| format!("Errore lettura stato display: {e}"))
}

#[tauri::command]
async fn set_display_state(
    brightness_percent: u8,
    night_mode: bool,
) -> Result<DisplayState, String> {
    tauri::async_runtime::spawn_blocking(move || {
        set_display_state_blocking(brightness_percent, night_mode)
    })
    .await
    .map_err(|e| format!("Errore impostazione display: {e}"))?
}

#[tauri::command]
async fn get_now_playing() -> Result<NowPlayingState, String> {
    tauri::async_runtime::spawn_blocking(get_now_playing_blocking)
        .await
        .map_err(|e| format!("Errore lettura Now Playing: {e}"))
}

#[tauri::command]
async fn media_control(action: String) -> Result<NowPlayingState, String> {
    tauri::async_runtime::spawn_blocking(move || media_control_blocking(&action))
        .await
        .map_err(|e| format!("Errore controllo media: {e}"))?
}

#[tauri::command]
fn hide_overlay_window(app: AppHandle, state: State<'_, Arc<AppState>>) -> Result<(), String> {
    if let Some(ov) = app.get_webview_window("overlay") {
        let _ = ov.set_always_on_top(false);
        let _ = ov.hide();
    }
    let last_ext = {
        let mut guard = state
            .last_external_window
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        guard.take()
    };
    if let Some(wid) = last_ext {
        std::thread::spawn(move || {
            let _ = restore_external_window_focus(&wid);
        });
    }
    Ok(())
}

#[tauri::command]
fn show_main_home(app: AppHandle) -> Result<(), String> {
    if let Some(ov) = app.get_webview_window("overlay") {
        let _ = ov.set_always_on_top(false);
        let _ = ov.hide();
    }
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.unminimize();
        let _ = main.show();
        let _ = main.set_always_on_top(false);
        let _ = main.set_focus();
        let _ = main.emit(
            "hometv://global-action",
            GlobalActionEvent {
                action: "home".to_string(),
                audio: None,
                source: Some("overlay".to_string()),
            },
        );
    }
    Ok(())
}

fn ensure_and_show_overlay_window(
    handle: &AppHandle,
    kind: OverlayKind,
    audio: Option<AudioState>,
) {
    let state = handle.state::<Arc<AppState>>();
    if let Some(ext_wid) = capture_active_external_window(std::process::id()) {
        let mut guard = state
            .last_external_window
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        *guard = Some(ext_wid);
    }

    let (screen_w, screen_h) = handle
        .get_webview_window("main")
        .and_then(|m| m.current_monitor().ok().flatten())
        .map(|mon| {
            let sz = mon.size();
            let sf = mon.scale_factor().max(1.0);
            ((sz.width as f64 / sf) as u32, (sz.height as f64 / sf) as u32)
        })
        .unwrap_or((1920, 1080));

    let (x, y, w, h) = compute_overlay_geometry(kind, screen_w, screen_h);

    let ov = match handle.get_webview_window("overlay") {
        Some(existing) => existing,
        None => {
            let url = WebviewUrl::App("index.html?window=overlay".into());
            match WebviewWindowBuilder::new(handle, "overlay", url)
                .title("HomeTV Overlay")
                .decorations(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .transparent(true)
                .resizable(false)
                .visible(false)
                .inner_size(f64::from(w), f64::from(h))
                .position(f64::from(x), f64::from(y))
                .build()
            {
                Ok(created) => created,
                Err(_) => return,
            }
        }
    };

    let _ = ov.set_size(Size::Logical(LogicalSize::new(f64::from(w), f64::from(h))));
    let _ = ov.set_position(Position::Logical(LogicalPosition::new(
        f64::from(x),
        f64::from(y),
    )));
    let _ = ov.set_always_on_top(true);
    let _ = ov.show();
    if kind != OverlayKind::VolumeHud {
        let _ = ov.set_focus();
    }
    let _ = ov.emit("hometv://overlay-show", OverlayShowEvent { kind, audio });
}

fn sync_remote_for_handle(
    handle: &AppHandle,
    state: &Arc<AppState>,
    s: &AppSettings,
) -> RemoteServerStatus {
    let apps_path = state.apps_path.clone();
    let focus_handle = handle.clone();
    let focus_state = Arc::clone(state);
    let cmd_handle = handle.clone();
    let cmd_state = Arc::clone(state);
    state.remote_manager.sync(
        s.remote_enabled,
        s.remote_port,
        s.remote_pin.clone(),
        apps_path,
        move || {
            if focus_state.launcher_focused.load(Ordering::SeqCst) {
                return true;
            }
            let main_focused = focus_handle
                .get_webview_window("main")
                .and_then(|w| w.is_focused().ok())
                .unwrap_or(false);
            let overlay_visible_or_focused = focus_handle
                .get_webview_window("overlay")
                .map(|w| w.is_visible().unwrap_or(false) || w.is_focused().unwrap_or(false))
                .unwrap_or(false);
            main_focused || overlay_visible_or_focused
        },
        move |cmd| {
            let main_focused = cmd_state.launcher_focused.load(Ordering::SeqCst);
            let overlay_win = cmd_handle.get_webview_window("overlay");
            let overlay_active = overlay_win
                .as_ref()
                .map(|w| w.is_visible().unwrap_or(false))
                .unwrap_or(false);

            if !main_focused && cmd.action == "open_control_center" {
                ensure_and_show_overlay_window(&cmd_handle, OverlayKind::ControlCenter, None);
                return;
            }
            if !main_focused && cmd.action == "open_search" {
                ensure_and_show_overlay_window(&cmd_handle, OverlayKind::Switcher, None);
                return;
            }
            // If the floating overlay window is currently open, route D-Pad/Select/Back commands directly to it
            if overlay_active && !is_launcher_only_action(&cmd.action) {
                if let Some(ov) = overlay_win {
                    let _ = ov.emit("hometv://remote-command", cmd);
                    return;
                }
            }
            if let Some(win) = cmd_handle.get_webview_window("main") {
                if is_launcher_only_action(&cmd.action) {
                    if let Some(ov) = cmd_handle.get_webview_window("overlay") {
                        let _ = ov.set_always_on_top(false);
                        let _ = ov.hide();
                    }
                    if let Some(ext_wid) = capture_active_external_window(std::process::id()) {
                        let mut guard = cmd_state
                            .last_external_window
                            .lock()
                            .unwrap_or_else(|e| e.into_inner());
                        *guard = Some(ext_wid);
                    }
                    let _ = win.unminimize();
                    let _ = win.show();
                    let _ = win.set_always_on_top(true);
                    let _ = win.set_focus();
                }
                let _ = win.emit("hometv://remote-command", cmd);
            }
        },
    )
}

#[tauri::command]
async fn sync_remote_server(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<RemoteServerStatus, String> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || {
        let s = {
            let _guard = state.settings_lock.lock().unwrap_or_else(|e| e.into_inner());
            load_or_init_settings(&state.settings_path)
        };
        sync_remote_for_handle(&app, &state, &s)
    })
    .await
    .map_err(|e| format!("Errore avvio telecomando LAN: {e}"))
}

fn dispatch_global_action(handle: &AppHandle, ev: GlobalActionEvent) {
    let state = handle.state::<Arc<AppState>>();
    let global_shortcuts_enabled = {
        let _guard = state.settings_lock.lock().unwrap_or_else(|e| e.into_inner());
        load_or_init_settings(&state.settings_path).global_shortcuts_enabled
    };
    if !global_shortcuts_enabled {
        return;
    }

    let main_focused = state.launcher_focused.load(Ordering::SeqCst);

    // When an external app (YouTube, Jellyfin, Kodi) is active, show the dedicated floating overlay
    // directly over the video instead of covering the screen with the fullscreen Home launcher.
    if !main_focused {
        match ev.action.as_str() {
            "control_center" => {
                ensure_and_show_overlay_window(handle, OverlayKind::ControlCenter, ev.audio);
                return;
            }
            "switcher" => {
                ensure_and_show_overlay_window(handle, OverlayKind::Switcher, ev.audio);
                return;
            }
            "volume" | "mute" => {
                ensure_and_show_overlay_window(handle, OverlayKind::VolumeHud, ev.audio);
                return;
            }
            _ => {}
        }
    }

    if ev.action == "home" {
        if let Some(ov) = handle.get_webview_window("overlay") {
            let _ = ov.set_always_on_top(false);
            let _ = ov.hide();
        }
    }

    if let Some(win) = handle.get_webview_window("main") {
        let should_raise = matches!(
            ev.action.as_str(),
            "home" | "control_center" | "switcher"
        );
        if should_raise {
            if let Some(ext_wid) = capture_active_external_window(std::process::id()) {
                let mut guard = state
                    .last_external_window
                    .lock()
                    .unwrap_or_else(|e| e.into_inner());
                *guard = Some(ext_wid);
            }
            let _ = win.unminimize();
            let _ = win.show();
            let _ = win.set_always_on_top(true);
            let _ = win.set_focus();
        }
        let _ = win.emit("hometv://global-action", ev);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    clear_clean_exit_sentinel();
    clear_restart_sentinel();

    tauri::Builder::default()
        .setup(|app| {
            let apps_path = resolve_apps_path(app.handle())?;
            let state = Arc::new(AppState::new(apps_path));
            let initial_settings = {
                let _guard = state.settings_lock.lock().unwrap_or_else(|e| e.into_inner());
                load_or_init_settings(&state.settings_path)
            };

            // Always-on loopback-only local control server (127.0.0.1:8766) for global Openbox shortcuts
            {
                let handle = app.handle().clone();
                spawn_local_control_server(move |ev| {
                    dispatch_global_action(&handle, ev);
                });
            }

            // Linux global gamepad Guide/Home combo watcher (works even over Chromium/YouTube/Jellyfin)
            {
                let handle = app.handle().clone();
                spawn_linux_global_gamepad_watcher(move |ev| {
                    dispatch_global_action(&handle, ev);
                });
            }

            if initial_settings.remote_enabled {
                let _ = sync_remote_for_handle(app.handle(), &state, &initial_settings);
            }
            let state_for_win = Arc::clone(&state);
            app.manage(state);

            if let Some(win) = app.get_webview_window("main") {
                if initial_settings.start_fullscreen && !win.is_fullscreen().unwrap_or(false) {
                    let _ = win.set_fullscreen(true);
                } else if !initial_settings.start_fullscreen && win.is_fullscreen().unwrap_or(false)
                {
                    let _ = win.set_fullscreen(false);
                }
                let _ = win.set_focus();
                state_for_win
                    .launcher_focused
                    .store(win.is_focused().unwrap_or(false), Ordering::SeqCst);
            }

            Ok(())
        })
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::Focused(focused) => {
                if window.label() == "main" {
                    let state = window.state::<Arc<AppState>>();
                    state.launcher_focused.store(*focused, Ordering::SeqCst);
                }
            }
            tauri::WindowEvent::CloseRequested { api, .. } => {
                if window.label() == "overlay" {
                    api.prevent_close();
                    let _ = window.set_always_on_top(false);
                    let _ = window.hide();
                    return;
                }
                let state = window.state::<Arc<AppState>>();
                if !state.allow_exit.load(Ordering::SeqCst) {
                    let keep_alive = {
                        let _guard = state.settings_lock.lock().unwrap_or_else(|e| e.into_inner());
                        load_or_init_settings(&state.settings_path).keep_alive_on_close
                    };
                    if keep_alive {
                        api.prevent_close();
                        let _ = window.unminimize();
                        let _ = window.show();
                        let _ = window.set_focus();
                        let _ = window.emit(
                            "hometv://global-action",
                            GlobalActionEvent {
                                action: "home".to_string(),
                                audio: None,
                                source: Some("close_guard".to_string()),
                            },
                        );
                    }
                }
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            get_apps,
            add_app,
            delete_app,
            launch_app,
            check_system_status,
            get_system_insights,
            toggle_fullscreen,
            get_installer_capabilities,
            get_app_catalog,
            search_system_apps,
            install_catalog_app,
            install_system_app,
            discover_desktop_apps,
            import_desktop_app,
            get_settings,
            save_settings,
            get_casaos_overview,
            test_casaos_connection,
            casaos_app_action,
            launch_casaos_ui,
            export_settings_backup,
            import_settings_backup,
            run_system_diagnostics,
            check_for_update,
            install_update,
            get_audio_state,
            set_audio_volume,
            toggle_audio_mute,
            set_audio_sink,
            perform_power_action,
            get_lan_info,
            get_jellyfin_shelf,
            get_remote_status,
            sync_remote_server,
            get_running_apps,
            focus_running_app,
            close_running_app,
            lower_overlay_window,
            get_desktop_integration_status,
            install_desktop_integration,
            quit_hometv,
            get_display_state,
            set_display_state,
            get_now_playing,
            media_control,
            hide_overlay_window,
            show_main_home
        ])
        .run(tauri::generate_context!())
        .expect("error while running HomeTV");
}
