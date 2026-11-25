#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // 独立的 WebView2 数据目录：避免与其他应用/残留实例共用同一 profile 而被锁（0x800700AA）
    if std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").is_none() {
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            let dir = std::path::Path::new(&local).join("MochiPomodoro").join("WebView2");
            let _ = std::fs::create_dir_all(&dir);
            std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", dir);
        }
    }
    mochi_pomodoro_lib::run()
}
