use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use serde::Deserialize;
use tauri::{AppHandle, Emitter, Manager, Runtime};

use super::processes::{process_name_matches, running_processes};
use super::{reset_locked, AppState};

fn stop_if_current(state: &AppState, gen: u64) -> Option<u64> {
    let _guard = state.switch_lock.lock();
    if state.monitor_gen.load(Ordering::SeqCst) != gen { return None; }
    let session = state.active_session.load(Ordering::SeqCst);
    reset_locked(state);
    Some(session)
}

/// Flips the shared pause flag only while this monitor's run is current, so a
/// stale monitor can never pause (and thereby freeze) a newer run.
fn set_paused_if_current(state: &AppState, gen: u64, paused: bool) -> Option<u64> {
    let _guard = state.switch_lock.lock();
    if state.monitor_gen.load(Ordering::SeqCst) != gen { return None; }
    if state.paused.swap(paused, Ordering::SeqCst) == paused { return None; }
    Some(state.active_session.load(Ordering::SeqCst))
}

/// How often the focus monitor samples the foreground window. Foreground
/// queries are cheap user32 calls; sub-second reaction is plenty for a macro
/// tool, and polling keeps the monitor free of window-event plumbing.
const POLL_INTERVAL: Duration = Duration::from_millis(250);
/// A foreground loss must persist this long before the combo is stopped.
/// Absorbs transient steals (dialogs, notifications) without killing a run.
const GRACE_PERIOD: Duration = Duration::from_millis(750);
/// Pause mode reacts faster: pausing is free (the run resumes by itself), so
/// there is no reason to keep typing into the wrong window for a grace period.
const PAUSE_POLL_INTERVAL: Duration = Duration::from_millis(100);

/// Abstraction over foreground-window/process queries so the monitor's
/// decision logic is unit-testable without real OS calls. Production uses
/// [`WinForegroundProvider`]; tests use a scripted mock.
pub(crate) trait ForegroundProvider: Send + Sync {
    /// PID of the process owning the foreground window, or `None` when there
    /// is no foreground window (e.g. the desktop is showing).
    fn foreground_pid(&self) -> Option<u32>;
    /// Whether `pid` belongs to the process the user configured as the game.
    fn is_game_process(&self, pid: u32) -> bool;
}

/// Auto-stop-on-focus-loss config, carried by `start_combo`. `enabled` gates
/// the feature; `game_process` is the game's executable name (e.g.
/// `main.exe`), matched case-insensitively with an optional `.exe` suffix.
#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AutoStopConfig {
    pub enabled: bool,
    pub game_process: String,
    /// What happens when the game loses focus. Absent (older frontends) means
    /// the original stop behavior.
    #[serde(default)]
    pub on_focus_loss: FocusLossAction,
}

/// `stop` ends the run after a grace period; `pause` releases all input,
/// waits for the game to come back to the front, and resumes automatically.
/// Pause-mode runs also start paused until the game is first focused.
#[derive(Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum FocusLossAction {
    #[default]
    Stop,
    Pause,
}

impl AutoStopConfig {
    /// The feature only does anything when enabled AND a game process is set.
    pub fn active(&self) -> bool {
        self.enabled && !self.game_process.trim().is_empty()
    }
}

/// Timing knobs for the monitor loop; tests shrink them so grace-period
/// assertions run in milliseconds instead of seconds.
#[derive(Clone, Copy)]
pub(crate) struct MonitorTiming {
    pub poll_interval: Duration,
    pub grace: Duration,
}

impl Default for MonitorTiming {
    fn default() -> Self {
        Self {
            poll_interval: POLL_INTERVAL,
            grace: GRACE_PERIOD,
        }
    }
}

impl MonitorTiming {
    fn for_action(action: FocusLossAction) -> Self {
        match action {
            FocusLossAction::Stop => Self::default(),
            FocusLossAction::Pause => Self { poll_interval: PAUSE_POLL_INTERVAL, grace: Duration::ZERO },
        }
    }
}

/// Spawns the focus monitor for a freshly started combo. The monitor is
/// self-terminating: it exits when the channels stop or when a newer combo
/// invalidates it via `monitor_gen`, so no handle needs to be stored.
pub(crate) fn spawn_focus_monitor<R: Runtime>(
    config: AutoStopConfig,
    gen: u64,
    app: &AppHandle<R>,
) {
    #[cfg(target_os = "windows")]
    let provider: Arc<dyn ForegroundProvider> = Arc::new(WinForegroundProvider::new(
        config.game_process.trim().to_string(),
    ));
    #[cfg(not(target_os = "windows"))]
    let provider: Arc<dyn ForegroundProvider> = Arc::new(NoopForegroundProvider);

    let action = config.on_focus_loss;
    let _handle = spawn_focus_monitor_with(MonitorTiming::for_action(action), action, provider, gen, app);
}

/// Testable core of the monitor. Polls the provider. A guarded run starts
/// paused (see `start_combo_inner`); the first game sighting resumes it with
/// `macro-paused {paused: false}`. Once the game has been observed focused, a foreground loss persisting past the grace
/// period stops both channels and emits `macro-auto-stopped {reason:
/// "focus-lost"}`. Exits without acting if the channels are already stopped or
/// if `gen` no longer matches `state.monitor_gen` (a newer combo started).
///
/// In pause mode the monitor instead toggles the shared pause flag: any other
/// foreground process pauses the run, the game returning resumes it, and each
/// transition emits `macro-paused {sessionId, paused}`. The run starts paused
/// (see `start_combo_inner`), so the first game sighting is also a resume.
pub(crate) fn spawn_focus_monitor_with<R: Runtime>(
    timing: MonitorTiming,
    action: FocusLossAction,
    provider: Arc<dyn ForegroundProvider>,
    gen: u64,
    app: &AppHandle<R>,
) -> thread::JoinHandle<()> {
    let app = app.clone();
    thread::spawn(move || {
        let mut game_seen = false;
        let mut lost_since: Option<Instant> = None;

        loop {
            let state = app.state::<AppState>();
            if !state.potions.running.load(Ordering::SeqCst)
                && !state.skills.running.load(Ordering::SeqCst)
            {
                return; // combo stopped normally — nothing left to guard
            }
            if state.monitor_gen.load(Ordering::SeqCst) != gen {
                return; // a newer combo superseded this monitor
            }

            if action == FocusLossAction::Pause {
                // No foreground window (desktop) keeps the current state.
                let focused = provider.foreground_pid().map(|pid| provider.is_game_process(pid));
                if let Some(focused) = focused {
                    if let Some(session_id) = set_paused_if_current(&state, gen, !focused) {
                        let _ = app.emit(
                            "macro-paused",
                            serde_json::json!({ "sessionId": session_id, "paused": !focused }),
                        );
                    }
                }
                thread::sleep(timing.poll_interval);
                continue;
            }

            match provider.foreground_pid() {
                Some(pid) if provider.is_game_process(pid) => {
                    if !game_seen {
                        // The run started paused; the first sighting releases it.
                        if let Some(session_id) = set_paused_if_current(&state, gen, false) {
                            let _ = app.emit(
                                "macro-paused",
                                serde_json::json!({ "sessionId": session_id, "paused": false }),
                            );
                        }
                    }
                    game_seen = true;
                    lost_since = None;
                }
                Some(_) if game_seen => match lost_since {
                    None => lost_since = Some(Instant::now()),
                    Some(since) if since.elapsed() >= timing.grace => {
                        if let Some(session_id) = stop_if_current(&state, gen) {
                          let _ = app.emit(
                            "macro-auto-stopped",
                            serde_json::json!({ "sessionId": session_id, "reason": "focus-lost" }),
                          );
                        }
                        return;
                    }
                    Some(_) => {}
                },
                // Game not yet seen (the run stays paused), or no foreground
                // window (desktop) — keep the current state.
                _ => lost_since = None,
            }

            thread::sleep(timing.poll_interval);
        }
    })
}

#[cfg(target_os = "windows")]
pub(crate) struct WinForegroundProvider {
    game_process: String,
    /// Last classified foreground PID. The foreground rarely changes between
    /// polls, so this skips a full process snapshot on almost every sample.
    /// Entries expire so a recycled PID cannot be misclassified for long.
    cache: parking_lot::Mutex<Option<(u32, bool, Instant)>>,
}

#[cfg(target_os = "windows")]
const PID_CACHE_TTL: Duration = Duration::from_secs(5);

#[cfg(target_os = "windows")]
impl WinForegroundProvider {
    pub(crate) fn new(game_process: String) -> Self {
        Self {
            game_process: game_process.trim().to_lowercase(),
            cache: parking_lot::Mutex::new(None),
        }
    }
}

#[cfg(target_os = "windows")]
impl ForegroundProvider for WinForegroundProvider {
    fn foreground_pid(&self) -> Option<u32> {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            GetForegroundWindow, GetWindowThreadProcessId,
        };

        let hwnd = unsafe { GetForegroundWindow() };
        if hwnd.is_null() {
            return None;
        }
        let mut pid: u32 = 0;
        unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
        (pid != 0).then_some(pid)
    }

    fn is_game_process(&self, pid: u32) -> bool {
        let mut cache = self.cache.lock();
        if let Some((cached_pid, is_game, at)) = *cache {
            if cached_pid == pid && at.elapsed() < PID_CACHE_TTL {
                return is_game;
            }
        }
        let is_game = running_processes()
            .into_iter()
            .find(|p| p.pid == pid)
            .map(|p| process_name_matches(&self.game_process, &p.name))
            .unwrap_or(false);
        *cache = Some((pid, is_game, Instant::now()));
        is_game
    }
}

/// Non-Windows fallback: no foreground window is ever reported, so the monitor
/// never stops a combo (the feature is Windows-only).
#[cfg(not(target_os = "windows"))]
pub(crate) struct NoopForegroundProvider;

#[cfg(not(target_os = "windows"))]
impl ForegroundProvider for NoopForegroundProvider {
    fn foreground_pid(&self) -> Option<u32> {
        None
    }

    fn is_game_process(&self, _pid: u32) -> bool {
        false
    }
}

#[cfg(test)]
#[cfg(target_os = "windows")]
mod tests {
    use crate::runner::stop_all_inner;
    use std::collections::HashSet;
    use std::time::Duration;

    use parking_lot::Mutex;
    use tauri::{Listener, Manager};

    use super::*;
    use crate::runner::injector::test_utils::MockInjector;
    use crate::runner::potions::PotionConfig;
    use crate::runner::start_combo_inner;

    #[test]
    fn stop_rechecks_generation_after_waiting_for_switch_lock() {
        let state = Arc::new(AppState::default());
        state.monitor_gen.store(1, Ordering::SeqCst);
        state.active_session.store(1, Ordering::SeqCst);
        state.potions.running.store(true, Ordering::SeqCst);
        let guard = state.switch_lock.lock();
        let other = state.clone();
        let (ready, waiting) = std::sync::mpsc::channel();
        let stop = thread::spawn(move || {
            ready.send(()).unwrap();
            stop_if_current(&other, 1)
        });
        waiting.recv().unwrap();
        state.monitor_gen.store(2, Ordering::SeqCst);
        state.active_session.store(2, Ordering::SeqCst);
        drop(guard);
        assert_eq!(stop.join().unwrap(), None);
        assert!(state.potions.running.load(Ordering::SeqCst));
        assert_eq!(state.active_session.load(Ordering::SeqCst), 2);
    }

    /// Scripted provider: the test sets the foreground PID and the set of
    /// "game" PIDs, then flips them to simulate the user leaving/returning.
    #[derive(Default)]
    struct MockProvider {
        foreground: Mutex<Option<u32>>,
        game_pids: Mutex<HashSet<u32>>,
        /// Monitor samples classified as game / not game. Tests wait on these
        /// instead of sleeping, so a loaded CI machine cannot skip a sample.
        game_samples: std::sync::atomic::AtomicUsize,
        away_samples: std::sync::atomic::AtomicUsize,
    }

    fn wait_for_count(counter: &std::sync::atomic::AtomicUsize, above: usize) {
        let deadline = Instant::now() + Duration::from_secs(5);
        while counter.load(Ordering::SeqCst) <= above {
            assert!(Instant::now() < deadline, "monitor never sampled the expected foreground");
            std::thread::sleep(Duration::from_millis(1));
        }
    }

    impl MockProvider {
        /// Blocks until the monitor has seen the game in front.
        fn wait_game_seen(&self) {
            wait_for_count(&self.game_samples, self.game_samples.load(Ordering::SeqCst));
        }

        /// Switches away until the monitor notices, then returns to the game
        /// and waits until that is noticed too.
        fn blink_away(&self) {
            let away = self.away_samples.load(Ordering::SeqCst);
            self.set_foreground(Some(1));
            wait_for_count(&self.away_samples, away);
            let game = self.game_samples.load(Ordering::SeqCst);
            self.set_foreground(Some(42));
            wait_for_count(&self.game_samples, game);
        }

        fn set_foreground(&self, pid: Option<u32>) {
            *self.foreground.lock() = pid;
        }

        fn set_game(&self, pids: impl IntoIterator<Item = u32>) {
            *self.game_pids.lock() = pids.into_iter().collect();
        }
    }

    impl ForegroundProvider for MockProvider {
        fn foreground_pid(&self) -> Option<u32> {
            *self.foreground.lock()
        }

        fn is_game_process(&self, pid: u32) -> bool {
            let is_game = self.game_pids.lock().contains(&pid);
            let counter = if is_game { &self.game_samples } else { &self.away_samples };
            counter.fetch_add(1, Ordering::SeqCst);
            is_game
        }
    }

    fn fast_timing() -> MonitorTiming {
        MonitorTiming {
            poll_interval: Duration::from_millis(5),
            // Windows `thread::sleep` granularity is ~15.6ms without a high-res
            // timer, so sub-grace windows must leave a comfortable margin.
            grace: Duration::from_millis(60),
        }
    }

    fn build_app(state: AppState) -> tauri::App<tauri::test::MockRuntime> {
        tauri::test::mock_builder()
            .manage(state)
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap()
    }

    /// Starts a long-running potions loop (mock injector, no real keys) so the
    /// monitor has channels to guard.
    fn start_looping_combo(app: &tauri::App<tauri::test::MockRuntime>) {
        let handle = app.handle().clone();
        start_combo_inner(
            None, // no auto-stop monitor — tests spawn their own
            Some(PotionConfig::for_test(
                true, true, true, true, 100, "loop", 1,
            )),
            None,
            &handle,
            &app.state::<AppState>(),
        ).unwrap();
    }

    fn running(state: &AppState) -> bool {
        state.potions.running.load(Ordering::SeqCst) || state.skills.running.load(Ordering::SeqCst)
    }

    /// Polls until the channels stop, or fails after a timeout.
    fn wait_stopped(state: &AppState) {
        let deadline = Instant::now() + Duration::from_secs(5);
        while running(state) {
            assert!(Instant::now() < deadline, "channels never stopped");
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    #[test]
    fn never_stops_before_the_game_has_been_focused() {
        let mut state = AppState::default();
        let (mock, _log) = MockInjector::new_shared();
        state.injector_factory = Arc::new(move || Box::new(MockInjector::with_log(mock.log())));

        let app = build_app(state);
        let handle = app.handle().clone();
        let state = app.state::<AppState>();
        start_looping_combo(&app);

        let provider = Arc::new(MockProvider::default());
        provider.set_game([42]);
        provider.set_foreground(Some(1)); // something else in front, game never seen
        let gen = state.monitor_gen.load(Ordering::SeqCst);
        let _monitor = spawn_focus_monitor_with(fast_timing(), FocusLossAction::Stop, provider, gen, &handle);

        std::thread::sleep(Duration::from_millis(200)); // ≫ grace
        assert!(
            running(&state),
            "must not stop before the game was ever focused"
        );
        stop_all_inner(&state);
    }

    #[test]
    fn stops_after_sustained_focus_loss() {
        let mut state = AppState::default();
        let (mock, _log) = MockInjector::new_shared();
        state.injector_factory = Arc::new(move || Box::new(MockInjector::with_log(mock.log())));

        let app = build_app(state);
        let handle = app.handle().clone();
        let state = app.state::<AppState>();
        start_looping_combo(&app);

        let auto_stopped = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let flag = auto_stopped.clone();
        let _unlisten = handle.listen("macro-auto-stopped", move |_| {
            flag.store(true, Ordering::SeqCst);
        });

        let provider = Arc::new(MockProvider::default());
        provider.set_game([42]);
        provider.set_foreground(Some(42)); // in the game
        let gen = state.monitor_gen.load(Ordering::SeqCst);
        let _monitor = spawn_focus_monitor_with(fast_timing(), FocusLossAction::Stop, provider.clone(), gen, &handle);

        provider.wait_game_seen();
        provider.set_foreground(Some(1)); // alt-tab away

        wait_stopped(&state);
        // The monitor emits AFTER joining the channel threads, so the event may
        // land a moment after the channels report stopped — poll for it.
        let deadline = Instant::now() + Duration::from_secs(5);
        while !auto_stopped.load(Ordering::SeqCst) {
            assert!(
                Instant::now() < deadline,
                "macro-auto-stopped must be emitted"
            );
            std::thread::sleep(Duration::from_millis(5));
        }
        // The join consumed both thread handles — no leaked threads.
        assert!(state.potions.handle.lock().is_none());
        assert!(state.skills.handle.lock().is_none());
    }

    #[test]
    fn transient_focus_loss_under_grace_does_not_stop() {
        let mut state = AppState::default();
        let (mock, _log) = MockInjector::new_shared();
        state.injector_factory = Arc::new(move || Box::new(MockInjector::with_log(mock.log())));

        let app = build_app(state);
        let handle = app.handle().clone();
        let state = app.state::<AppState>();
        start_looping_combo(&app);

        let provider = Arc::new(MockProvider::default());
        provider.set_game([42]);
        provider.set_foreground(Some(42));
        let gen = state.monitor_gen.load(Ordering::SeqCst);
        let _monitor = spawn_focus_monitor_with(fast_timing(), FocusLossAction::Stop, provider.clone(), gen, &handle);

        provider.wait_game_seen();

        // Flicker: leave for one sample (< grace), come back, repeat.
        for _ in 0..3 {
            provider.blink_away();
        }
        std::thread::sleep(Duration::from_millis(100));
        assert!(running(&state), "transient steals must not stop the combo");
        stop_all_inner(&state);
    }

    #[test]
    fn returns_focus_to_the_game_resets_the_grace_timer() {
        let mut state = AppState::default();
        let (mock, _log) = MockInjector::new_shared();
        state.injector_factory = Arc::new(move || Box::new(MockInjector::with_log(mock.log())));

        let app = build_app(state);
        let handle = app.handle().clone();
        let state = app.state::<AppState>();
        start_looping_combo(&app);

        let provider = Arc::new(MockProvider::default());
        provider.set_game([42]);
        provider.set_foreground(Some(42));
        let gen = state.monitor_gen.load(Ordering::SeqCst);
        // A wide grace keeps each absence clearly below it even when the test
        // thread is descheduled on a busy machine.
        let timing = MonitorTiming { poll_interval: Duration::from_millis(5), grace: Duration::from_millis(400) };
        let _monitor = spawn_focus_monitor_with(timing, FocusLossAction::Stop, provider.clone(), gen, &handle);

        provider.wait_game_seen();

        // Leave for 2 sub-grace absences separated by a return. If the grace
        // timer accumulated instead of resetting on each return, the total
        // away time would exceed grace and the combo would stop.
        for _ in 0..2 {
            let away = provider.away_samples.load(Ordering::SeqCst);
            provider.set_foreground(Some(1));
            wait_for_count(&provider.away_samples, away);
            std::thread::sleep(Duration::from_millis(250));
            let game = provider.game_samples.load(Ordering::SeqCst);
            provider.set_foreground(Some(42));
            wait_for_count(&provider.game_samples, game);
        }
        std::thread::sleep(Duration::from_millis(100));

        assert!(
            running(&state),
            "returning to the game must reset the grace timer"
        );
        stop_all_inner(&state);
    }

    #[test]
    fn exits_when_the_combo_stops_normally() {
        let mut state = AppState::default();
        let (mock, _log) = MockInjector::new_shared();
        state.injector_factory = Arc::new(move || Box::new(MockInjector::with_log(mock.log())));

        let app = build_app(state);
        let handle = app.handle().clone();
        let state = app.state::<AppState>();
        start_looping_combo(&app);

        let provider = Arc::new(MockProvider::default());
        provider.set_game([42]);
        provider.set_foreground(Some(1)); // non-game — but must not matter
        let gen = state.monitor_gen.load(Ordering::SeqCst);
        let monitor = spawn_focus_monitor_with(fast_timing(), FocusLossAction::Stop, provider, gen, &handle);

        stop_all_inner(&state);
        // A monitor guarding a stopped combo must exit on its own, promptly.
        monitor.join().expect("monitor thread must exit after stop");
    }

    #[test]
    fn stale_monitor_cannot_stop_a_newer_combo() {
        let mut state = AppState::default();
        let (mock, _log) = MockInjector::new_shared();
        state.injector_factory = Arc::new(move || Box::new(MockInjector::with_log(mock.log())));

        let app = build_app(state);
        let handle = app.handle().clone();
        let state = app.state::<AppState>();
        start_looping_combo(&app);

        // Old monitor sees the game, then the foreground leaves it.
        let provider = Arc::new(MockProvider::default());
        provider.set_game([42]);
        provider.set_foreground(Some(42));
        let gen = state.monitor_gen.load(Ordering::SeqCst);
        let _old_monitor = spawn_focus_monitor_with(fast_timing(), FocusLossAction::Stop, provider.clone(), gen, &handle);
        provider.wait_game_seen();

        // A new combo starts → gen bumps → the old monitor is invalidated.
        state.monitor_gen.fetch_add(1, Ordering::SeqCst);
        provider.set_foreground(Some(1));

        std::thread::sleep(Duration::from_millis(200)); // ≫ grace
        assert!(running(&state), "stale monitor must not stop the new combo");
        stop_all_inner(&state);
    }

    #[test]
    fn no_desktop_foreground_does_not_stop() {
        let mut state = AppState::default();
        let (mock, _log) = MockInjector::new_shared();
        state.injector_factory = Arc::new(move || Box::new(MockInjector::with_log(mock.log())));

        let app = build_app(state);
        let handle = app.handle().clone();
        let state = app.state::<AppState>();
        start_looping_combo(&app);

        let provider = Arc::new(MockProvider::default());
        provider.set_game([42]);
        provider.set_foreground(Some(42));
        let gen = state.monitor_gen.load(Ordering::SeqCst);
        let _monitor = spawn_focus_monitor_with(fast_timing(), FocusLossAction::Stop, provider.clone(), gen, &handle);
        provider.wait_game_seen();

        provider.set_foreground(None); // desktop showing (Win+D)
        std::thread::sleep(Duration::from_millis(200));

        assert!(
            running(&state),
            "no foreground window must not count as focus loss"
        );
        stop_all_inner(&state);
    }

    fn pause_config() -> AutoStopConfig {
        AutoStopConfig { enabled: true, game_process: "main.exe".into(), on_focus_loss: FocusLossAction::Pause }
    }

    #[test]
    fn auto_stop_config_defaults_to_stop_for_older_frontends() {
        let config: AutoStopConfig = serde_json::from_str(r#"{"enabled":true,"gameProcess":"main.exe"}"#).unwrap();
        assert_eq!(config.on_focus_loss, FocusLossAction::Stop);
        let config: AutoStopConfig =
            serde_json::from_str(r#"{"enabled":true,"gameProcess":"main.exe","onFocusLoss":"pause"}"#).unwrap();
        assert_eq!(config.on_focus_loss, FocusLossAction::Pause);
    }

    #[test]
    fn pause_mode_waits_for_the_game_then_pauses_and_resumes_without_stopping() {
        let mut state = AppState::default();
        let (mock, log) = MockInjector::new_shared();
        state.injector_factory = Arc::new(move || Box::new(MockInjector::with_log(mock.log())));

        let app = build_app(state);
        let handle = app.handle().clone();
        let state = app.state::<AppState>();
        let events = Arc::new(Mutex::new(Vec::new()));
        let received = events.clone();
        let _unlisten = handle.listen("macro-paused", move |event| {
            received.lock().push(serde_json::from_str::<serde_json::Value>(event.payload()).unwrap()["paused"].as_bool().unwrap());
        });

        // The real monitor is spawned by start_combo_inner; its OS provider
        // never sees "main.exe" focused in CI, so the run must stay paused.
        let status = start_combo_inner(
            Some(pause_config()),
            Some(PotionConfig::for_test(true, false, false, false, 2, "loop", 1)),
            None,
            &handle,
            &state,
        ).unwrap();
        assert!(status.paused, "pause-mode runs start paused until the game is focused");
        std::thread::sleep(Duration::from_millis(80));
        assert!(running(&state));
        assert!(log.lock().is_empty(), "nothing may be injected before the game is focused");

        // Drive a scripted monitor for the same generation (invalidate the
        // real one first so it cannot fight the script).
        let gen = state.monitor_gen.fetch_add(1, Ordering::SeqCst) + 1;
        let provider = Arc::new(MockProvider::default());
        provider.set_game([42]);
        provider.set_foreground(Some(42));
        let _monitor = spawn_focus_monitor_with(fast_timing(), FocusLossAction::Pause, provider.clone(), gen, &handle);

        let deadline = Instant::now() + Duration::from_secs(5);
        while log.lock().is_empty() {
            assert!(Instant::now() < deadline, "focusing the game must resume injection");
            std::thread::sleep(Duration::from_millis(5));
        }
        provider.set_foreground(Some(1));
        let deadline = Instant::now() + Duration::from_secs(5);
        while !state.paused.load(Ordering::SeqCst) {
            assert!(Instant::now() < deadline, "losing focus must pause");
            std::thread::sleep(Duration::from_millis(5));
        }
        std::thread::sleep(Duration::from_millis(100)); // let the loop release and park
        let paused_len = log.lock().len();
        std::thread::sleep(Duration::from_millis(60));
        assert_eq!(log.lock().len(), paused_len, "no input while paused");
        assert!(running(&state), "pause mode never stops the run");

        provider.set_foreground(Some(42));
        let deadline = Instant::now() + Duration::from_secs(5);
        while log.lock().len() == paused_len {
            assert!(Instant::now() < deadline, "returning to the game must resume");
            std::thread::sleep(Duration::from_millis(5));
        }
        // The monitor emits right after flipping the flag, so the channel can
        // inject before the event lands; wait for it explicitly.
        let deadline = Instant::now() + Duration::from_secs(5);
        while events.lock().len() < 3 {
            assert!(Instant::now() < deadline, "every transition must emit macro-paused");
            std::thread::sleep(Duration::from_millis(5));
        }
        stop_all_inner(&state);
        assert!(!state.paused.load(Ordering::SeqCst), "stop clears the pause flag");
        assert_eq!(&events.lock()[..3], &[false, true, false]);
    }

    #[test]
    fn stop_mode_injects_nothing_until_the_game_is_first_focused() {
        let mut state = AppState::default();
        let (mock, log) = MockInjector::new_shared();
        state.injector_factory = Arc::new(move || Box::new(MockInjector::with_log(mock.log())));

        let app = build_app(state);
        let handle = app.handle().clone();
        let state = app.state::<AppState>();
        let stop_config = AutoStopConfig { on_focus_loss: FocusLossAction::Stop, ..pause_config() };
        let status = start_combo_inner(
            Some(stop_config),
            Some(PotionConfig::for_test(true, false, false, false, 2, "loop", 1)),
            None,
            &handle,
            &state,
        ).unwrap();
        assert!(status.paused, "stop-mode runs also wait for the game");
        std::thread::sleep(Duration::from_millis(80));
        assert!(running(&state));
        assert!(log.lock().is_empty(), "nothing may be typed into another window");

        let gen = state.monitor_gen.fetch_add(1, Ordering::SeqCst) + 1;
        let provider = Arc::new(MockProvider::default());
        provider.set_game([42]);
        provider.set_foreground(Some(42));
        let _monitor = spawn_focus_monitor_with(fast_timing(), FocusLossAction::Stop, provider, gen, &handle);
        let deadline = Instant::now() + Duration::from_secs(5);
        while log.lock().is_empty() {
            assert!(Instant::now() < deadline, "the first game sighting must start injection");
            std::thread::sleep(Duration::from_millis(5));
        }
        assert!(!state.paused.load(Ordering::SeqCst));
        stop_all_inner(&state);
    }

    #[test]
    fn stale_monitor_cannot_pause_a_newer_run() {
        let state = AppState::default();
        state.monitor_gen.store(3, Ordering::SeqCst);
        assert_eq!(set_paused_if_current(&state, 2, true), None);
        assert!(!state.paused.load(Ordering::SeqCst));
        state.active_session.store(9, Ordering::SeqCst);
        assert_eq!(set_paused_if_current(&state, 3, true), Some(9));
        assert_eq!(set_paused_if_current(&state, 3, true), None, "no event without a transition");
    }
}
