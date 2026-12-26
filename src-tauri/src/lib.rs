//! Tauri shell for Household Finance.
//!
//! The shell only hosts the static web app in a WebView2 window. It exposes
//! no custom commands and no plugins in Phase 0, so the web content has no
//! native capabilities beyond what the browser engine itself provides.

pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("Household Finance could not start");
}
