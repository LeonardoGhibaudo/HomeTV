// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(target_os = "linux")]
    {
        if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER")
            .filter(|v| !v.is_empty())
            .is_none()
        {
            std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
        }
        if std::env::var_os("DISPLAY")
            .filter(|v| !v.is_empty())
            .is_none()
        {
            std::env::set_var("DISPLAY", ":0");
        }
        if std::env::var_os("XAUTHORITY")
            .filter(|v| !v.is_empty())
            .is_none()
        {
            if let Some(home) = std::env::var_os("HOME") {
                let xauth = std::path::PathBuf::from(home).join(".Xauthority");
                if xauth.is_file() {
                    std::env::set_var("XAUTHORITY", xauth);
                }
            }
        }
    }

    hometv_lib::run()
}
