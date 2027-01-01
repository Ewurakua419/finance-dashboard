//! Tauri shell for Household Finance.
//!
//! The shell only hosts the static web app in a WebView2 window. It exposes
//! no commands and no plugins, so the web content has no native capabilities
//! beyond what the browser engine itself provides.
//!
//! WebView2 doesn't ask the page before its window closes, so unsaved changes
//! would be lost without a word. The shell asks the page instead: it runs one
//! fixed line of script and closes only if the answer isn't `false`.

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{Manager, WindowEvent};

/// Anything but `false` closes: a page that never loaded has nothing to lose.
const ASK: &str = "window.householdFinanceCanClose ? window.householdFinanceCanClose() : true";

/// True while the question is on screen, so a second click doesn't ask twice.
static ASKING: AtomicBool = AtomicBool::new(false);

pub fn run() {
    tauri::Builder::default()
        .on_window_event(|window, event| {
            let WindowEvent::CloseRequested { api, .. } = event else {
                return;
            };
            let Some(page) = window.get_webview_window(window.label()) else {
                return;
            };
            api.prevent_close();
            if ASKING.swap(true, Ordering::SeqCst) {
                return;
            }
            let closing = page.clone();
            let asked = page.eval_with_callback(ASK, move |answer| {
                ASKING.store(false, Ordering::SeqCst);
                if answer.trim() != "false" {
                    let _ = closing.destroy();
                }
            });
            if asked.is_err() {
                let _ = page.destroy();
            }
        })
        .run(tauri::generate_context!())
        .expect("Household Finance could not start");
}
