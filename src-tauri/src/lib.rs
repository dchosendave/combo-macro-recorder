mod commands;
mod runner;

use commands::files::{
    combo_file_stamp, list_combo_files, read_backup_file, read_file, read_jitbit_file, restore_backup_file, save_file,
};
use commands::hotkeys::{set_hotkeys, HotkeyState};
use commands::processes::{check_input_access, list_processes};
use commands::recorder::{start_recording, stop_recording};
use commands::window::set_hard_corners;
use runner::{get_runner_status, init_timing, start_combo, stop_all, stop_all_inner, AppState};
use tauri::{Emitter, Manager, RunEvent};

/// Hotkey id the frontend registers for the emergency-stop shortcut.
const EMERGENCY_STOP_ID: &str = "__emergency_stop__";

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    init_timing();

    let app = tauri::Builder::default()
        // Two instances would fight over the same global shortcuts and could
        // inject the same keys twice; a second launch focuses the first.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    let state = app.try_state::<HotkeyState>();
                    if let Some(state) = state {
                        let mappings = state.mappings.lock();
                        let key = shortcut.to_string();
                        if let Some(hotkey_id) = mappings.get(&key) {
                            let pressed = event.state()
                                == tauri_plugin_global_shortcut::ShortcutState::Pressed;
                            // The emergency stop must not depend on the WebView
                            // being responsive: stop every channel natively
                            // first, then let the UI run its own cleanup.
                            if pressed && hotkey_id == EMERGENCY_STOP_ID {
                                let handle = app.clone();
                                std::thread::spawn(move || {
                                    stop_all_inner(&handle.state::<AppState>());
                                });
                            }
                            let key_state = if pressed { "pressed" } else { "released" };
                            let _ = app.emit(
                                "macro-hotkey",
                                serde_json::json!({ "hotkeyId": hotkey_id, "state": key_state }),
                            );
                        }
                    }
                })
                .build(),
        )
        .manage(AppState::default())
        .manage(HotkeyState::default())
        .invoke_handler(tauri::generate_handler![
            start_combo,
            stop_all,
            get_runner_status,
            save_file,
            read_file,
            combo_file_stamp,
            read_backup_file,
            restore_backup_file,
            read_jitbit_file,
            set_hotkeys,
            start_recording,
            stop_recording,
            list_combo_files,
            set_hard_corners,
            list_processes,
            check_input_access,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    // On exit, stop both channels so every held key is released before the
    // process dies — Windows does not auto-release SendInput-injected keys
    // when the injecting process exits. The loops poll `running` every ≤1ms
    // and release via their KeyReleaseGuard, so joining is fast.
    app.run(|app_handle, event| {
        if let RunEvent::ExitRequested { .. } = event {
            stop_all_inner(&app_handle.state::<AppState>());
        }
    });
}
