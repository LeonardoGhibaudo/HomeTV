mod apps;
mod catalog;
mod desktop;
mod launcher;
mod settings;
mod system;

use apps::{add_app_to_path, delete_app_from_path, load_or_init_apps, resolve_apps_path, AppEntry, NewAppInput};
use catalog::{
    build_catalog_items, install_catalog_app_blocking, install_system_app_blocking,
    search_system_apps_blocking, CatalogItem, InstallCatalogInput, InstallResult,
    InstallSystemAppInput, SearchBackend, SystemSearchResponse,
};
use desktop::{
    discover_desktop_apps_in_dirs, import_desktop_app_to_path, xdg_desktop_dirs, DesktopAppEntry,
    DesktopImportInput,
};
use launcher::launch_app_entry;
use settings::{load_or_init_settings, save_settings_to_path, AppSettings};
use std::sync::Arc;
use system::{probe_system_status, AppState, InstallerCapabilities, SystemStatus};
use tauri::{Manager, State, Window};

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
        let _guard = state.apps_lock.lock().unwrap_or_else(|e| e.into_inner());
        let (apps, _) = add_app_to_path(&state.apps_path, new_app)?;
        Ok(apps)
    })
    .await
    .map_err(|e| format!("Errore aggiunta app: {e}"))?
}

#[tauri::command]
async fn delete_app(state: State<'_, Arc<AppState>>, id: String) -> Result<Vec<AppEntry>, String> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = state.apps_lock.lock().unwrap_or_else(|e| e.into_inner());
        delete_app_from_path(&state.apps_path, &id)
    })
    .await
    .map_err(|e| format!("Errore rimozione app: {e}"))?
}

#[tauri::command]
fn launch_app(state: State<'_, Arc<AppState>>, entry: AppEntry) -> Result<String, String> {
    launch_app_entry(&entry, state.kiosk_browser())
}

#[tauri::command]
async fn check_system_status(state: State<'_, Arc<AppState>>) -> Result<SystemStatus, String> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || {
        let config_path = state.config_path_string();
        let casaos_port = {
            let _guard = state.settings_lock.lock().unwrap_or_else(|e| e.into_inner());
            load_or_init_settings(&state.settings_path).casaos_port
        };
        state
            .status_cache
            .get_or_refresh_with(|| probe_system_status(config_path, casaos_port))
    })
    .await
    .map_err(|e| format!("Errore verifica stato sistema: {e}"))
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
        let _guard = state.settings_lock.lock().unwrap_or_else(|e| e.into_inner());
        save_settings_to_path(&state.settings_path, settings)
    })
    .await
    .map_err(|e| format!("Errore salvataggio impostazioni: {e}"))?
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
    tauri::async_runtime::spawn_blocking(move || install_catalog_app_blocking(&state, input))
        .await
        .map_err(|e| format!("Errore installazione dal catalogo: {e}"))?
}

#[tauri::command]
async fn install_system_app(
    state: State<'_, Arc<AppState>>,
    input: InstallSystemAppInput,
) -> Result<InstallResult, String> {
    let state = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || install_system_app_blocking(&state, input))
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
        let _guard = state.apps_lock.lock().unwrap_or_else(|e| e.into_inner());
        import_desktop_app_to_path(&state.apps_path, input)
    })
    .await
    .map_err(|e| format!("Errore importazione app desktop: {e}"))?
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
            toggle_fullscreen,
            get_installer_capabilities,
            get_app_catalog,
            search_system_apps,
            install_catalog_app,
            install_system_app,
            discover_desktop_apps,
            import_desktop_app,
            get_settings,
            save_settings
        ])
        .run(tauri::generate_context!())
        .expect("error while running HomeTV");
}
