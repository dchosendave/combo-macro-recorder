use crate::runner::{dedupe_for_picker, input_access, running_processes_with_details, InputAccess, ProcessInfo};

/// Snapshot of running processes for the Settings → Auto-stop picker: deduped
/// by executable name (case-insensitive), sorted, with the first visible window
/// title and a version-resource friendly name per process. Empty on non-Windows.
#[tauri::command]
pub fn list_processes() -> Vec<ProcessInfo> {
    dedupe_for_picker(running_processes_with_details())
}

/// Reports whether Windows will drop injected input because the configured
/// game runs at a higher integrity level (as administrator) than this app.
#[tauri::command]
pub fn check_input_access(game_process: String) -> InputAccess {
    input_access(&game_process)
}
