//! Detects the Windows integrity mismatch (UIPI) that silently blocks input:
//! a standard-user recorder cannot inject keys into a game running as
//! administrator. The app never tries to bypass this — it only tells the user
//! to run both at the same level.

use serde::Serialize;

use super::processes::{process_name_matches, running_processes};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InputAccess {
    /// This process runs elevated (as administrator).
    pub app_elevated: bool,
    /// A process matching the configured game name is running.
    pub game_running: bool,
    /// `Some(true)` when the game is elevated or its token is unreadable from
    /// this integrity level (which itself implies a higher level or a
    /// protected process); `None` when unknown or not running.
    pub game_elevated: Option<bool>,
    /// Injected input will be dropped by Windows (game above the app).
    pub blocked: bool,
}

pub(crate) fn classify(app_elevated: bool, game: Option<Option<bool>>) -> InputAccess {
    let game_running = game.is_some();
    let game_elevated = game.flatten();
    InputAccess {
        app_elevated,
        game_running,
        game_elevated,
        blocked: !app_elevated && game_elevated == Some(true),
    }
}

/// Checks the app against the first running process named `game_process`.
pub(crate) fn input_access(game_process: &str) -> InputAccess {
    let app_elevated = current_process_elevated();
    let game = if game_process.trim().is_empty() {
        None
    } else {
        running_processes()
            .into_iter()
            .find(|p| process_name_matches(game_process, &p.name))
            .map(|p| process_elevated(p.pid))
    };
    classify(app_elevated, game)
}

#[cfg(target_os = "windows")]
fn token_elevated(process: windows_sys::Win32::Foundation::HANDLE) -> Result<bool, u32> {
    use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, HANDLE};
    use windows_sys::Win32::Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY};
    use windows_sys::Win32::System::Threading::OpenProcessToken;

    let mut token: HANDLE = std::ptr::null_mut();
    // SAFETY: `process` is a valid process handle owned by the caller and
    // `token` is a valid out pointer.
    if unsafe { OpenProcessToken(process, TOKEN_QUERY, &mut token) } == 0 {
        return Err(unsafe { GetLastError() });
    }
    let mut elevation = TOKEN_ELEVATION { TokenIsElevated: 0 };
    let mut written = 0u32;
    // SAFETY: the buffer is a properly sized TOKEN_ELEVATION and the token
    // handle is closed exactly once below.
    let ok = unsafe {
        GetTokenInformation(
            token,
            TokenElevation,
            &mut elevation as *mut TOKEN_ELEVATION as *mut core::ffi::c_void,
            std::mem::size_of::<TOKEN_ELEVATION>() as u32,
            &mut written,
        )
    };
    let error = if ok == 0 { Some(unsafe { GetLastError() }) } else { None };
    unsafe { CloseHandle(token) };
    match error {
        Some(error) => Err(error),
        None => Ok(elevation.TokenIsElevated != 0),
    }
}

#[cfg(target_os = "windows")]
fn current_process_elevated() -> bool {
    use windows_sys::Win32::System::Threading::GetCurrentProcess;
    // SAFETY: the pseudo-handle from GetCurrentProcess needs no closing.
    token_elevated(unsafe { GetCurrentProcess() }).unwrap_or(false)
}

#[cfg(target_os = "windows")]
fn process_elevated(pid: u32) -> Option<bool> {
    use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, ERROR_ACCESS_DENIED};
    use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};

    // SAFETY: plain query-only open; the handle is closed below.
    let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if process.is_null() {
        return (unsafe { GetLastError() } == ERROR_ACCESS_DENIED).then_some(true);
    }
    let result = token_elevated(process);
    unsafe { CloseHandle(process) };
    match result {
        Ok(elevated) => Some(elevated),
        Err(ERROR_ACCESS_DENIED) => Some(true),
        Err(_) => None,
    }
}

#[cfg(not(target_os = "windows"))]
fn current_process_elevated() -> bool {
    false
}

#[cfg(not(target_os = "windows"))]
fn process_elevated(_pid: u32) -> Option<bool> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_higher_integrity_game_blocks_input() {
        assert!(classify(false, Some(Some(true))).blocked);
        assert!(!classify(true, Some(Some(true))).blocked);
        assert!(!classify(false, Some(Some(false))).blocked);
        assert!(!classify(false, Some(None)).blocked, "unknown is not reported as blocked");
        let missing = classify(false, None);
        assert!(!missing.game_running && !missing.blocked && missing.game_elevated.is_none());
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn reads_the_current_process_without_failing() {
        let access = input_access(&format!("{}", std::env::current_exe().unwrap().file_name().unwrap().to_string_lossy()));
        assert!(access.game_running, "the test binary itself is running");
        assert_eq!(access.game_elevated, Some(access.app_elevated));
        assert!(!access.blocked);
        assert!(!input_access("").game_running);
    }
}
