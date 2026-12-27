mod apps;
mod casaos;
mod catalog;
mod desktop;
mod hardware;
mod jellyfin;
mod launcher;
mod remote;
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
    get_audio_state_blocking, get_lan_info_blocking, perform_power_action_blocking,
    set_audio_sink_blocking, set_audio_volume_blocking, toggle_audio_mute_blocking, AudioState,
    LanInfo, PowerAction, PowerActionResult,
};
use jellyfin::{fetch_jellyfin_shelf_blocking, JellyfinShelfData};
use launcher::launch_app_entry_with_exit;
use remote::RemoteServerStatus;
use settings::{
    build_settings_backup_json, load_or_init_settings, parse_settings_backup_json,
    save_settings_to_path, AppSettings, SettingsBackupImportResult,
};
use std::sync::Arc;
use std::time::Duration;
use system::{probe_system_status_for_host, AppState, InstallerCapabilities, SystemStatus};
use tauri::{AppHandle, Emitter, Manager, State, Window};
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
    let app_id = entry.id.clone();
    let app_name = entry.name.clone();
    launch_app_entry_with_exit(&entry, state.kiosk_browser(), move |elapsed| {
        if elapsed >= Duration::from_millis(500) {
            let _ = window.set_focus();
        }
        let _ = window.emit(
            "hometv://app-exited",
            serde_json::json!({
                "appId": app_id,
                "name": app_name,
                "elapsedMs": elapsed.as_millis() as u64,
            }),
        );
    })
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

    // Exit cleanly shortly after returning so the detached restarter launches the new AppImage on DISPLAY=:0
    if result.restarting {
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
    action: PowerAction,
) -> Result<PowerActionResult, String> {
    let result = tauri::async_runtime::spawn_blocking(move || perform_power_action_blocking(action))
        .await
        .map_err(|e| format!("Errore comando alimentazione: {e}"))??;

    if result.exiting_app {
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(350));
            app.exit(0);
        });
    }

    Ok(result)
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
        let apps_path = state.apps_path.clone();
        let app_handle = app.clone();
        state
            .remote_manager
            .sync(s.remote_enabled, s.remote_port, s.remote_pin, apps_path, move |cmd| {
                if let Some(win) = app_handle.get_webview_window("main") {
                    let _ = win.emit("hometv://remote-command", cmd);
                }
            })
    })
    .await
    .map_err(|e| format!("Errore avvio telecomando LAN: {e}"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let apps_path = resolve_apps_path(app.handle())?;
            let state = Arc::new(AppState::new(apps_path));
            let initial_settings = {
                let _guard = state.settings_lock.lock().unwrap_or_else(|e| e.into_inner());
                load_or_init_settings(&state.settings_path)
            };
            if initial_settings.remote_enabled {
                let apps_path_clone = state.apps_path.clone();
                let handle = app.handle().clone();
                let _ = state.remote_manager.sync(
                    true,
                    initial_settings.remote_port,
                    initial_settings.remote_pin.clone(),
                    apps_path_clone,
                    move |cmd| {
                        if let Some(win) = handle.get_webview_window("main") {
                            let _ = win.emit("hometv://remote-command", cmd);
                        }
                    },
                );
            }
            app.manage(state);

            if let Some(win) = app.get_webview_window("main") {
                if initial_settings.start_fullscreen && !win.is_fullscreen().unwrap_or(false) {
                    let _ = win.set_fullscreen(true);
                } else if !initial_settings.start_fullscreen && win.is_fullscreen().unwrap_or(false)
                {
                    let _ = win.set_fullscreen(false);
                }
                let _ = win.set_focus();
            }

            Ok(())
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
            sync_remote_server
        ])
        .run(tauri::generate_context!())
        .expect("error while running HomeTV");
}
