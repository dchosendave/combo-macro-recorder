mod elevation;
mod focus;
mod injector;
mod potions;
mod processes;
mod skills;
mod timing;

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;

use parking_lot::Mutex;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Runtime, State};

use focus::spawn_focus_monitor;
pub use focus::AutoStopConfig;
use injector::{EnigoInjector, KeyInjector};
use potions::{spawn_potions, PotionConfig};
pub(crate) use elevation::{input_access, InputAccess};
pub(crate) use processes::{dedupe_for_picker, running_processes_with_details, ProcessInfo};
use skills::{spawn_skills, SkillConfig};

pub use timing::init_timing;
pub(crate) const MAX_DELAY: u64 = 86_400_000;

fn validate_configs(potions: Option<&PotionConfig>, skills: Option<&SkillConfig>) -> Result<(), String> {
    let repeat = |mode: &str, count: u64| {
        if !matches!(mode, "loop" | "count") || !(1..=999_999).contains(&count) {
            Err("Repeat mode/count is invalid".to_string())
        } else { Ok(()) }
    };
    if let Some(p) = potions {
        repeat(&p.repeat_mode, p.repeat_count)?;
        if !(2..=MAX_DELAY).contains(&p.delay_ms) || potions::enabled_potion_keys(&p.keys).is_empty() {
            return Err("Potions require a selected key and a delay from 2 to 86400000 ms".into());
        }
    }
    if let Some(s) = skills {
        repeat(&s.repeat_mode, s.repeat_count)?;
        if !s.steps.iter().any(|step| matches!(step, skills::SkillStep::KeyDown { .. })) {
            return Err("Skills require a keydown step".into());
        }
        for step in &s.steps {
            match step {
                skills::SkillStep::Delay { ms } if *ms > MAX_DELAY => return Err("Skill delay exceeds one day".into()),
                skills::SkillStep::KeyDown { key } | skills::SkillStep::KeyUp { key } => {
                    if injector::parse_key(key).is_none() { return Err(format!("Unsupported key: {key}")); }
                    if potions.is_some_and(|p| potions::enabled_potion_keys(&p.keys).iter().any(|ch| key.trim().eq_ignore_ascii_case(&ch.to_string()))) {
                        return Err(format!("Key {key} is used by both potions and skills; disable one channel or remove the overlap"));
                    }
                }
                _ => {}
            }
        }
    }
    Ok(())
}

/// Creates the key injector used by a spawned channel. Tests swap in a mock
/// factory so no real keys are ever sent.
pub(crate) type InjectorFactory = Arc<dyn Fn() -> Box<dyn KeyInjector> + Send + Sync>;

pub(crate) fn run_worker<R: Runtime>(
    app: &AppHandle<R>, running: &AtomicBool, session_id: u64, channel: &str,
    injector: &mut dyn KeyInjector,
    operation: impl FnOnce(&mut dyn KeyInjector) -> Result<(), String>,
) {
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| operation(injector)))
        .unwrap_or_else(|_| Err("Input worker panicked".into()));
    running.store(false, Ordering::SeqCst);
    if let Some(error) = result.err().or_else(|| injector.error()) {
        let _ = app.emit("macro-finished", serde_json::json!({
            "sessionId": session_id, "channel": channel, "cycle": 0,
            "reason": "injection-failure", "error": error,
        }));
    }
}

#[derive(Default)]
pub(crate) struct ChannelState {
    pub(crate) running: Arc<AtomicBool>,
    pub(crate) handle: Mutex<Option<JoinHandle<()>>>,
}

pub struct AppState {
    pub potions: ChannelState,
    pub skills: ChannelState,
    /// Serializes stop/start so a rapid combo switch can never interleave and
    /// leave one combo's potions running alongside another's skills.
    pub switch_lock: Mutex<()>,
    pub(crate) injector_factory: InjectorFactory,
    /// Bumped by every `start_combo`. A focus monitor captures the value at
    /// spawn and exits when it changes, so a monitor from a stopped combo can
    /// never stop the next one.
    pub(crate) monitor_gen: AtomicU64,
    /// Backend-issued identity of the current run. Zero means fully stopped.
    pub(crate) active_session: AtomicU64,
    /// Shared by both channels of the current run. Set by the focus monitor
    /// in pause mode; loops release held input and wait while it is true.
    pub(crate) paused: Arc<AtomicBool>,
    session_gen: AtomicU64,
}

impl Default for AppState {
    fn default() -> Self {
        AppState {
            potions: ChannelState::default(),
            skills: ChannelState::default(),
            switch_lock: Mutex::new(()),
            injector_factory: Arc::new(|| Box::new(EnigoInjector::new())),
            monitor_gen: AtomicU64::new(0),
            active_session: AtomicU64::new(0),
            paused: Arc::new(AtomicBool::new(false)),
            session_gen: AtomicU64::new(0),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunnerStatus {
    session_id: u64,
    potions_running: bool,
    skills_running: bool,
    /// True while a pause-mode run waits for the game window to be focused.
    paused: bool,
}

fn runner_status(state: &AppState) -> RunnerStatus {
    let potions_running = state.potions.running.load(Ordering::SeqCst);
    let skills_running = state.skills.running.load(Ordering::SeqCst);
    RunnerStatus {
        session_id: state.active_session.load(Ordering::SeqCst),
        potions_running,
        skills_running,
        paused: (potions_running || skills_running) && state.paused.load(Ordering::SeqCst),
    }
}

pub(crate) fn stop_channel(state: &ChannelState) {
    state.running.store(false, Ordering::SeqCst);
    if let Some(handle) = state.handle.lock().take() {
        let _ = handle.join();
    }
}

/// Stops both channels without taking the lock — callers must hold
/// `switch_lock` (see `stop_all_inner` and the focus monitor).
pub(crate) fn stop_all_locked(potions: &ChannelState, skills: &ChannelState) {
    stop_channel(potions);
    stop_channel(skills);
}

/// Stops everything and clears run identity. Callers must hold `switch_lock`.
fn reset_locked(state: &AppState) {
    stop_all_locked(&state.potions, &state.skills);
    state.paused.store(false, Ordering::SeqCst);
    state.active_session.store(0, Ordering::SeqCst);
    state.monitor_gen.fetch_add(1, Ordering::SeqCst);
}

/// Atomically stops both channels and starts whichever channels are provided.
/// A `None` channel is left stopped. Held under `switch_lock` so concurrent
/// switches are serialized.
#[tauri::command]
pub fn start_combo(
    auto_stop: Option<AutoStopConfig>,
    potions: Option<PotionConfig>,
    skills: Option<SkillConfig>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<RunnerStatus, String> {
    validate_configs(potions.as_ref(), skills.as_ref())?;
    start_combo_inner(auto_stop, potions, skills, &app, &state)
}

/// Testable core of `start_combo` — generic over the Tauri runtime so tests can
/// pass a mock `AppHandle`.
pub(crate) fn start_combo_inner<R: Runtime>(
    auto_stop: Option<AutoStopConfig>,
    potions: Option<PotionConfig>,
    skills: Option<SkillConfig>,
    app: &AppHandle<R>,
    state: &AppState,
) -> Result<RunnerStatus, String> {
    let _guard = state.switch_lock.lock();

    stop_channel(&state.potions);
    stop_channel(&state.skills);

    // A guarded run (stop or pause mode) starts paused: nothing is injected
    // until the monitor has seen the game in front, so pressing Run inside
    // this window (or starting from a hotkey while another app is focused)
    // never types into it.
    let auto_stop = auto_stop.filter(|c| c.active());
    let wait_for_game = auto_stop.is_some() && (potions.is_some() || skills.is_some());
    state.paused.store(wait_for_game, Ordering::SeqCst);

    let has_channels = potions.is_some() || skills.is_some();
    if has_channels {
        let session_id = state.session_gen.fetch_add(1, Ordering::SeqCst) + 1;
        state.active_session.store(session_id, Ordering::SeqCst);
    } else {
        state.active_session.store(0, Ordering::SeqCst);
    }

    if let Some(config) = potions {
        if let Err(error) = spawn_potions(config, app, state) {
            state.paused.store(false, Ordering::SeqCst);
            state.active_session.store(0, Ordering::SeqCst);
            return Err(error);
        }
    }
    if let Some(config) = skills {
        let session_id = state.active_session.load(Ordering::SeqCst);
        if let Err(error) = spawn_skills(config, app, state, session_id) {
            stop_all_locked(&state.potions, &state.skills);
            state.paused.store(false, Ordering::SeqCst);
            state.active_session.store(0, Ordering::SeqCst);
            return Err(error);
        }
    }

    // Invalidate any monitor from a previous combo, then guard this one.
    let gen = state.monitor_gen.fetch_add(1, Ordering::SeqCst) + 1;
    if let Some(config) = auto_stop.filter(|_| has_channels) {
        spawn_focus_monitor(config, gen, app);
    }
    Ok(runner_status(state))
}

#[tauri::command]
pub fn stop_all(state: State<'_, AppState>) -> RunnerStatus {
    let _guard = state.switch_lock.lock();
    reset_locked(&state);
    runner_status(&state)
}

#[tauri::command]
pub fn get_runner_status(state: State<'_, AppState>) -> RunnerStatus {
    let _guard = state.switch_lock.lock();
    runner_status(&state)
}

/// Testable core of `stop_all`.
pub(crate) fn stop_all_inner(state: &AppState) {
    let _guard = state.switch_lock.lock();
    reset_locked(state);
}

#[cfg(test)]
#[cfg(target_os = "windows")]
mod tests {
    use std::time::{Duration, Instant};

    use super::*;
    use crate::runner::injector::test_utils::{InjectedEvent, MockInjector};
    use enigo::Key;
    use potions::PotionConfig;
    use skills::{SkillConfig, SkillStep};
    use tauri::{Listener, Manager};

    const POTION_CHARS: [char; 4] = ['q', 'w', 'e', 'r'];

    #[test]
    fn validates_delay_repeat_keys_and_channel_overlap() {
        let mut potion = PotionConfig::for_test(true, false, false, false, 2, "loop", 1);
        let mut skill = skill_config(false, "count", 1);
        assert!(validate_configs(Some(&potion), Some(&skill)).is_ok());
        potion.delay_ms = u64::MAX;
        assert!(validate_configs(Some(&potion), None).is_err());
        potion.delay_ms = 2;
        skill.repeat_mode = "typo".into();
        assert!(validate_configs(None, Some(&skill)).is_err());
        skill.repeat_mode = "count".into();
        skill.steps = vec![SkillStep::KeyDown { key: "Q".into() }];
        assert!(validate_configs(Some(&potion), Some(&skill)).is_err());
        skill.steps = vec![SkillStep::KeyDown { key: "not-a-key".into() }];
        assert!(validate_configs(None, Some(&skill)).is_err());
        skill.steps = vec![SkillStep::KeyDown { key: "A".into() }, SkillStep::Delay { ms: MAX_DELAY + 1 }];
        assert!(validate_configs(None, Some(&skill)).is_err());
        assert!(serde_json::from_value::<PotionConfig>(serde_json::json!({
            "keys": {"q": true, "w": false, "e": false, "r": false},
            "delayMs": 2, "repeatMode": "count", "repeatCount": 1.5
        })).is_err());
    }

    #[test]
    fn worker_errors_and_panics_clear_state_and_emit_session_failure() {
        let app = build_app(AppState::default());
        let failures = Arc::new(Mutex::new(Vec::new()));
        let received = failures.clone();
        app.listen("macro-finished", move |event| {
            received.lock().push(serde_json::from_str::<serde_json::Value>(event.payload()).unwrap());
        });
        for panic in [false, true] {
            let running = AtomicBool::new(true);
            let mut injector = MockInjector::default();
            let log = injector.log();
            run_worker(app.handle(), &running, 7, "skills", &mut injector, |injector| {
                let mut release = injector::KeyReleaseGuard::new(injector);
                release.press(Key::Unicode('a')).unwrap();
                if panic { panic!("test worker panic"); }
                Err("test injection error".into())
            });
            assert!(!running.load(Ordering::SeqCst));
            assert_eq!(log.lock().last(), Some(&InjectedEvent::Release(Key::Unicode('a'))));
        }
        assert_eq!(failures.lock().len(), 2);
        for failure in failures.lock().iter() {
            assert_eq!(failure["sessionId"], 7);
            assert_eq!(failure["reason"], "injection-failure");
        }
    }

    fn build_app(state: AppState) -> tauri::App<tauri::test::MockRuntime> {
        tauri::test::mock_builder()
            .manage(state)
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap()
    }

    fn mock_app_with_factory(state: &mut AppState) -> Arc<Mutex<Vec<InjectedEvent>>> {
        let (mock, log) = MockInjector::new_shared();
        let shared = mock.log();
        state.injector_factory = Arc::new(move || Box::new(MockInjector::with_log(shared.clone())));
        log
    }

    fn skill_config(hold_right_click: bool, repeat_mode: &str, repeat_count: u64) -> SkillConfig {
        SkillConfig::for_test(
            vec![
                SkillStep::KeyDown { key: "b".into() },
                SkillStep::Delay { ms: 0 },
                SkillStep::KeyUp { key: "b".into() },
            ],
            hold_right_click,
            repeat_mode,
            repeat_count,
        )
    }

    /// Polls until both channel flags reach the expected state (spawned threads
    /// aren't joined by the caller, so we wait on the observable flag).
    fn wait_channel_idle(state: &AppState, potions_running: bool, skills_running: bool) {
        let start = Instant::now();
        loop {
            let p = state.potions.running.load(Ordering::SeqCst);
            let s = state.skills.running.load(Ordering::SeqCst);
            if p == potions_running && s == skills_running {
                return;
            }
            assert!(
                start.elapsed() < Duration::from_secs(5),
                "timed out waiting for potions={potions_running} skills={skills_running}"
            );
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    #[test]
    fn start_combo_runs_only_enabled_channels() {
        let mut state = AppState::default();
        let log = mock_app_with_factory(&mut state);

        let app = build_app(state);
        let handle = app.handle().clone();

        // potions: single count with zero delay → runs and finishes quickly
        start_combo_inner(
            None,
            Some(PotionConfig::for_test(
                true, false, false, false, 0, "count", 1,
            )),
            None,
            &handle,
            &app.state::<AppState>(),
        ).unwrap();

        let state = app.state::<AppState>();
        wait_channel_idle(&state, false, false);

        let events = log.lock();
        assert!(
            events.contains(&InjectedEvent::Press(Key::Unicode('q'))),
            "potions channel should have injected"
        );
        assert!(
            !events.contains(&InjectedEvent::Press(Key::Unicode('w'))),
            "disabled key must not be injected"
        );
    }

    #[test]
    fn switching_combo_never_interleaves_channels() {
        let mut state = AppState::default();
        let log = mock_app_with_factory(&mut state);

        let app = build_app(state);
        let handle = app.handle().clone();

        // Start an infinite potions loop (long delay → stays alive while we switch).
        start_combo_inner(
            None,
            Some(PotionConfig::for_test(
                true, true, true, true, 100, "loop", 1,
            )),
            None,
            &handle,
            &app.state::<AppState>(),
        ).unwrap();

        // Wait until the potions loop has injected at least one press.
        let start = Instant::now();
        loop {
            if log
                .lock()
                .iter()
                .any(|e| matches!(e, InjectedEvent::Press(_)))
            {
                break;
            }
            assert!(
                start.elapsed() < Duration::from_secs(5),
                "potions loop never started"
            );
            std::thread::sleep(Duration::from_millis(5));
        }

        // Switch to skills (count 1 → finishes). Must stop potions first.
        start_combo_inner(
            None,
            None,
            Some(skill_config(true, "count", 1)),
            &handle,
            &app.state::<AppState>(),
        ).unwrap();

        let state = app.state::<AppState>();
        wait_channel_idle(&state, false, false);

        let events = log.lock().clone();
        let first_skill = events
            .iter()
            .position(|e| matches!(e, InjectedEvent::PressRightClick))
            .expect("skills channel should press right-click");

        // Nothing from the skills channel before the switch…
        assert!(
            events[..first_skill].iter().all(|e| !matches!(
                e,
                InjectedEvent::Press(Key::Unicode('b')) | InjectedEvent::Release(Key::Unicode('b'))
            )),
            "skills events must not appear before potions is stopped"
        );
        // …and nothing from the potions channel after it.
        assert!(
            events[first_skill..].iter().all(|e| !matches!(
                e,
                InjectedEvent::Press(Key::Unicode(c)) | InjectedEvent::Release(Key::Unicode(c))
                    if POTION_CHARS.contains(&c)
            )),
            "potions events must not continue after the switch"
        );
    }

    #[test]
    fn start_combo_with_no_channels_is_a_noop() {
        let app = build_app(AppState::default());
        let handle = app.handle().clone();

        start_combo_inner(None, None, None, &handle, &app.state::<AppState>()).unwrap();

        let state = app.state::<AppState>();
        assert!(!state.potions.running.load(Ordering::SeqCst));
        assert!(!state.skills.running.load(Ordering::SeqCst));
    }

    #[test]
    fn stop_all_stops_both_channels() {
        let mut state = AppState::default();
        let _log = mock_app_with_factory(&mut state);

        let app = build_app(state);
        let handle = app.handle().clone();

        start_combo_inner(
            None,
            Some(PotionConfig::for_test(
                true, true, true, true, 100, "loop", 1,
            )),
            Some(skill_config(false, "loop", 1)),
            &handle,
            &app.state::<AppState>(),
        ).unwrap();

        let state = app.state::<AppState>();
        assert!(state.potions.running.load(Ordering::SeqCst));
        assert!(state.skills.running.load(Ordering::SeqCst));

        stop_all_inner(&app.state::<AppState>());

        let state = app.state::<AppState>();
        assert!(!state.potions.running.load(Ordering::SeqCst));
        assert!(!state.skills.running.load(Ordering::SeqCst));
        // The join consumed both thread handles — no leaked threads.
        assert!(state.potions.handle.lock().is_none());
        assert!(state.skills.handle.lock().is_none());
    }

    #[test]
    fn stop_all_is_idempotent() {
        let mut state = AppState::default();
        let _log = mock_app_with_factory(&mut state);

        let app = build_app(state);
        let handle = app.handle().clone();

        start_combo_inner(
            None,
            Some(PotionConfig::for_test(
                true, true, true, true, 100, "loop", 1,
            )),
            Some(skill_config(false, "loop", 1)),
            &handle,
            &app.state::<AppState>(),
        ).unwrap();

        stop_all_inner(&app.state::<AppState>());
        stop_all_inner(&app.state::<AppState>());

        let state = app.state::<AppState>();
        assert!(!state.potions.running.load(Ordering::SeqCst));
        assert!(!state.skills.running.load(Ordering::SeqCst));
        assert!(state.potions.handle.lock().is_none());
        assert!(state.skills.handle.lock().is_none());
    }

    #[test]
    fn no_activation_events_after_stop() {
        use std::sync::atomic::AtomicUsize;

        let mut state = AppState::default();
        let _log = mock_app_with_factory(&mut state);

        let app = build_app(state);
        let handle = app.handle().clone();

        let count = Arc::new(AtomicUsize::new(0));
        let count_clone = count.clone();
        let _unlisten = handle.listen("macro-activation", move |_| {
            count_clone.fetch_add(1, Ordering::SeqCst);
        });

        // Zero delay → cycles run at full speed; the first activation (cycle 10)
        // arrives in microseconds.
        start_combo_inner(
            None,
            Some(PotionConfig::for_test(true, true, true, true, 0, "loop", 1)),
            None,
            &handle,
            &app.state::<AppState>(),
        ).unwrap();

        let start = Instant::now();
        while count.load(Ordering::SeqCst) == 0 {
            assert!(
                start.elapsed() < Duration::from_secs(5),
                "timed out waiting for the first activation"
            );
            std::thread::sleep(Duration::from_millis(5));
        }

        stop_all_inner(&app.state::<AppState>());

        // The channel thread is joined by stop — nothing can emit afterwards.
        let after_stop = count.load(Ordering::SeqCst);
        std::thread::sleep(Duration::from_millis(100));
        assert_eq!(
            count.load(Ordering::SeqCst),
            after_stop,
            "no activation events may be emitted after stop_all"
        );
    }
}
