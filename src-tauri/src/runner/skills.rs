use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

#[cfg(test)]
use enigo::Key;
use serde::Deserialize;
use tauri::{AppHandle, Emitter, Runtime};

use super::injector::{parse_key, KeyInjector, KeyReleaseGuard};
use super::timing::{set_high_priority, sleep_precise_while, wait_while_paused};
use super::AppState;

#[derive(Deserialize, Clone)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum SkillStep {
    #[serde(rename = "keydown")]
    KeyDown { key: String },
    #[serde(rename = "keyup")]
    KeyUp { key: String },
    #[serde(rename = "delay")]
    Delay { ms: u64 },
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SkillConfig {
    pub(crate) hold_right_click: bool,
    pub(crate) steps: Vec<SkillStep>,
    pub(crate) repeat_mode: String,
    pub(crate) repeat_count: u64,
}

#[cfg(test)]
impl SkillConfig {
    pub(crate) fn for_test(
        steps: Vec<SkillStep>,
        hold_right_click: bool,
        repeat_mode: &str,
        repeat_count: u64,
    ) -> Self {
        SkillConfig {
            hold_right_click,
            steps,
            repeat_mode: repeat_mode.to_string(),
            repeat_count,
        }
    }
}

/// Shortest time one skills cycle may take. A step list with no (or only
/// zero-ms) delays would otherwise loop as fast as SendInput accepts on a
/// high-priority thread, flooding the game and starving the desktop.
pub(crate) const MIN_CYCLE: Duration = Duration::from_millis(10);

/// Skills loop: optionally holds right-click for the whole run, then executes the
/// step list (delay/keydown/keyup) each cycle. Caps `macro-activation` near 60 Hz
/// and emits `macro-finished` once when Repeat-N is reached.
///
/// All presses go through a [`KeyReleaseGuard`], whose `Drop` releases the
/// right-click and every step key on normal return, Repeat-N completion,
/// cancellation, or panic.
#[cfg(test)]
fn run_skills<R: Runtime>(
    config: SkillConfig,
    app: AppHandle<R>,
    running: Arc<AtomicBool>,
    session_id: u64,
    injector: &mut dyn KeyInjector,
) -> Result<(), String> {
    run_skills_gated(config, app, running, &AtomicBool::new(false), session_id, injector)
}

/// [`run_skills`] honoring a pause flag (focus lost in pause mode). A pause
/// releases right-click and every step key, waits, then restarts the
/// interrupted cycle from its first step so no KeyUp is ever orphaned. The
/// interrupted cycle is not counted toward Repeat-N.
fn run_skills_gated<R: Runtime>(
    config: SkillConfig,
    app: AppHandle<R>,
    running: Arc<AtomicBool>,
    paused: &AtomicBool,
    session_id: u64,
    injector: &mut dyn KeyInjector,
) -> Result<(), String> {
    set_high_priority();

    let mut cycle: u64 = 0;
    let mut last_progress = Instant::now() - Duration::from_millis(16);
    let mut last_activation = last_progress;
    let mut dirty = false;
    let mut right_click_held = false;
    let active = || running.load(Ordering::SeqCst) && !paused.load(Ordering::SeqCst);

    let mut guard = KeyReleaseGuard::new(injector);

    'run: while running.load(Ordering::SeqCst) {
        if paused.load(Ordering::SeqCst) {
            if dirty {
                guard.release_all()?;
                dirty = false;
                right_click_held = false;
            }
            wait_while_paused(&running, paused);
            continue;
        }
        let cycle_started = Instant::now();
        if config.hold_right_click && !right_click_held {
            guard.press_right_click()?;
            right_click_held = true;
            dirty = true;
        }
        for (step_index, step) in config.steps.iter().enumerate() {
            if !running.load(Ordering::SeqCst) {
                break 'run;
            }
            if paused.load(Ordering::SeqCst) {
                continue 'run;
            }
            // Progress is visual-only. Cap it near 60 Hz so zero-delay loops
            // cannot overwhelm the webview or affect injection timing.
            if last_progress.elapsed() >= Duration::from_millis(16) {
                let _ = app.emit(
                    "macro-step",
                    serde_json::json!({ "sessionId": session_id, "stepIndex": step_index }),
                );
                last_progress = Instant::now();
            }
            match step {
                SkillStep::Delay { ms } => {
                    sleep_precise_while(*ms, active);
                }
                SkillStep::KeyDown { key } => {
                    if let Some(key) = parse_key(key) {
                        guard.press(key)?;
                        dirty = true;
                    }
                }
                SkillStep::KeyUp { key } => {
                    if let Some(key) = parse_key(key) {
                        guard.release(key)?;
                    }
                }
            }
        }
        if !running.load(Ordering::SeqCst) { break; }
        if paused.load(Ordering::SeqCst) { continue; }
        cycle += 1;
        if last_activation.elapsed() >= Duration::from_millis(16) {
          let _ = app.emit(
            "macro-activation",
            serde_json::json!({ "sessionId": session_id, "channel": "skills", "cycle": cycle }),
          );
          last_activation = Instant::now();
        }

        if config.repeat_mode == "count" && cycle >= config.repeat_count.max(1) {
            drop(guard);
            if let Some(error) = injector.error() { return Err(error); }
            running.store(false, Ordering::SeqCst);
            let _ = app.emit(
                "macro-finished",
                serde_json::json!({ "sessionId": session_id, "channel": "skills", "cycle": cycle, "reason": "repeat-complete" }),
            );
            return Ok(());
        }
        if let Some(rest) = MIN_CYCLE.checked_sub(cycle_started.elapsed()) {
            sleep_precise_while(rest.as_micros().div_ceil(1000).max(1) as u64, active);
        }
    }
    // guard drops here: releases right-click then any key still held
    Ok(())
}

/// Spawns the skills loop on a dedicated thread. The caller is responsible for
/// stopping the channel beforehand (see `start_combo`).
pub(crate) fn spawn_skills<R: Runtime>(
    config: SkillConfig,
    app: &AppHandle<R>,
    state: &AppState,
    session_id: u64,
) -> Result<(), String> {
    if config.steps.is_empty() {
        return Ok(());
    }
    let mut injector = (state.injector_factory)();
    if let Some(error) = injector.error() { return Err(error); }
    let running = state.skills.running.clone();
    running.store(true, Ordering::SeqCst);
    let paused = state.paused.clone();

    let app = app.clone();
    let handle = thread::spawn(move || super::run_worker(&app, &running, session_id, "skills", &mut *injector,
        |injector| run_skills_gated(config, app.clone(), running.clone(), &paused, session_id, injector)));

    *state.skills.handle.lock() = Some(handle);
    Ok(())
}

#[cfg(test)]
#[cfg(target_os = "windows")]
mod tests {
    use std::sync::atomic::AtomicBool;
    use std::sync::Arc;

    use tauri::Listener;

    use super::*;
    use crate::runner::injector::test_utils::{InjectedEvent, MockInjector};

    fn app_handle() -> tauri::AppHandle<tauri::test::MockRuntime> {
        tauri::test::mock_builder()
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap()
            .handle()
            .clone()
    }

    #[test]
    fn recorded_special_keys_round_trip_through_the_loop() {
        // Regression: the recorder emits "Space"/"F1"/"PageUp"… and these used
        // to be truncated to their first character ('S'/'F'/'P') before injection.
        let mut injector = MockInjector::default();
        let running = Arc::new(AtomicBool::new(true));

        run_skills(
            SkillConfig::for_test(
                vec![
                    SkillStep::KeyDown {
                        key: "Space".into(),
                    },
                    SkillStep::KeyUp {
                        key: "Space".into(),
                    },
                    SkillStep::KeyDown { key: "F1".into() },
                    SkillStep::KeyUp { key: "F1".into() },
                ],
                false,
                "count",
                1,
            ),
            app_handle(),
            running.clone(),
            1,
            &mut injector,
        ).unwrap();

        assert_eq!(
            injector.log().lock().clone(),
            vec![
                InjectedEvent::Press(Key::Space),
                InjectedEvent::Release(Key::Space),
                InjectedEvent::Press(Key::F1),
                InjectedEvent::Release(Key::F1),
                // nothing is still held, so cleanup sends no stray key-ups
            ]
        );
    }

    #[test]
    fn unknown_step_keys_are_skipped_but_do_not_break_the_loop() {
        let mut injector = MockInjector::default();
        let running = Arc::new(AtomicBool::new(true));

        run_skills(
            SkillConfig::for_test(
                vec![
                    SkillStep::KeyDown {
                        key: "VK_999".into(),
                    },
                    SkillStep::Delay { ms: 0 },
                    SkillStep::KeyDown { key: "1".into() },
                    SkillStep::KeyUp { key: "1".into() },
                ],
                false,
                "count",
                1,
            ),
            app_handle(),
            running.clone(),
            1,
            &mut injector,
        ).unwrap();

        assert_eq!(
            injector.log().lock().clone(),
            vec![
                InjectedEvent::Press(Key::Unicode('1')),
                InjectedEvent::Release(Key::Unicode('1')),
            ],
            "unparseable keys must be ignored and parseable ones must still run"
        );
    }

    #[test]
    fn skill_step_deserializes_from_frontend_json() {
        let down: SkillStep = serde_json::from_str(r#"{"type":"keydown","key":"1"}"#).unwrap();
        assert!(matches!(down, SkillStep::KeyDown { key } if key == "1"));

        let up: SkillStep = serde_json::from_str(r#"{"type":"keyup","key":"x"}"#).unwrap();
        assert!(matches!(up, SkillStep::KeyUp { key } if key == "x"));

        // The frontend sends ms as a number here (toRunnerInputs converts);
        // strings are rejected by serde for the tagged enum.
        let delay_num: SkillStep = serde_json::from_str(r#"{"type":"delay","ms":120}"#).unwrap();
        assert!(matches!(delay_num, SkillStep::Delay { ms } if ms == 120));

        assert!(
            serde_json::from_str::<SkillStep>(r#"{"type":"delay","ms":"120"}"#).is_err(),
            "string ms must not deserialize into the u64 delay"
        );
    }

    #[test]
    fn runs_steps_in_order_with_right_click_hold_and_cleanup() {
        let mut injector = MockInjector::default();
        let running = Arc::new(AtomicBool::new(true));

        run_skills(
            SkillConfig::for_test(
                vec![
                    SkillStep::KeyDown { key: "1".into() },
                    SkillStep::Delay { ms: 0 },
                    SkillStep::KeyUp { key: "1".into() },
                    SkillStep::KeyDown { key: "2".into() },
                ],
                true,
                "count",
                1,
            ),
            app_handle(),
            running.clone(),
            1,
            &mut injector,
        ).unwrap();

        assert_eq!(
            injector.log().lock().clone(),
            vec![
                InjectedEvent::PressRightClick,
                InjectedEvent::Press(Key::Unicode('1')),
                InjectedEvent::Release(Key::Unicode('1')),
                InjectedEvent::Press(Key::Unicode('2')),
                // cleanup: right-click, then only the key still held
                InjectedEvent::ReleaseRightClick,
                InjectedEvent::Release(Key::Unicode('2')),
            ]
        );
        assert!(!running.load(Ordering::SeqCst));
    }

    #[test]
    fn cancelled_loop_releases_right_click_and_all_step_keys() {
        let mut injector = MockInjector::default();
        let log = injector.log();
        let running = Arc::new(AtomicBool::new(true));
        let running_clone = running.clone();

        let handle = std::thread::spawn(move || {
            run_skills(
                SkillConfig::for_test(
                    vec![
                        SkillStep::KeyDown { key: "1".into() },
                        SkillStep::Delay { ms: 100 },
                        SkillStep::KeyUp { key: "1".into() },
                    ],
                    true,
                    "loop",
                    1,
                ),
                app_handle(),
                running_clone,
                1,
                &mut injector,
            )
        });

        std::thread::sleep(std::time::Duration::from_millis(30));
        running.store(false, Ordering::SeqCst);
        handle.join().unwrap().unwrap();

        let events = log.lock().clone();
        assert_eq!(
            events.last().unwrap(),
            &InjectedEvent::Release(Key::Unicode('1')),
            "cleanup must release the held step key last"
        );
        assert!(
            events.contains(&InjectedEvent::ReleaseRightClick),
            "held right-click must be released on cancellation"
        );
    }

    #[test]
    fn zero_delay_cycles_are_throttled_to_the_minimum_cycle() {
        let mut injector = MockInjector::default();
        let running = Arc::new(AtomicBool::new(true));
        let started = Instant::now();
        run_skills(
            SkillConfig::for_test(
                vec![SkillStep::KeyDown { key: "1".into() }, SkillStep::KeyUp { key: "1".into() }],
                false,
                "count",
                5,
            ),
            app_handle(),
            running,
            1,
            &mut injector,
        ).unwrap();
        // Four inter-cycle gaps of at least MIN_CYCLE each (the last cycle
        // finishes without waiting).
        assert!(started.elapsed() >= MIN_CYCLE * 4 - Duration::from_millis(2), "took {:?}", started.elapsed());
        assert_eq!(injector.log().lock().len(), 10);
    }

    #[test]
    fn activation_events_are_throttled() {
        let started = Instant::now();
        let handle = app_handle();
        let count = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let count_clone = count.clone();
        let _unlisten = handle.listen("macro-activation", move |_| {
            count_clone.fetch_add(1, Ordering::SeqCst);
        });

        let mut injector = MockInjector::default();
        let running = Arc::new(AtomicBool::new(true));

        run_skills(
            SkillConfig::for_test(
                vec![
                    SkillStep::KeyDown { key: "1".into() },
                    SkillStep::Delay { ms: 0 },
                    SkillStep::KeyUp { key: "1".into() },
                ],
                false,
                "count",
                5,
            ),
            handle,
            running.clone(),
            1,
            &mut injector,
        ).unwrap();

        let emitted = count.load(Ordering::SeqCst);
        assert!(emitted >= 1);
        assert!(emitted <= 1 + started.elapsed().as_millis() as usize / 16,
            "activation frequency must stay bounded even if the test is descheduled");
    }

    #[test]
    fn empty_steps_are_not_spawned() {
        let state = AppState::default();
        let app = app_handle();

        spawn_skills(
            SkillConfig::for_test(vec![], false, "loop", 1),
            &app,
            &state,
            1,
        ).unwrap();

        assert!(
            state.skills.handle.lock().is_none(),
            "empty skill combos must not spawn a thread"
        );
        assert!(!state.skills.running.load(Ordering::SeqCst));
    }

    #[test]
    fn pause_releases_everything_and_restarts_the_cycle() {
        let mut injector = MockInjector::default();
        let log = injector.log();
        let running = Arc::new(AtomicBool::new(true));
        let paused = Arc::new(AtomicBool::new(false));
        let (running_clone, paused_clone) = (running.clone(), paused.clone());

        let handle = std::thread::spawn(move || {
            run_skills_gated(
                SkillConfig::for_test(
                    vec![
                        SkillStep::KeyDown { key: "1".into() },
                        SkillStep::Delay { ms: 2000 },
                        SkillStep::KeyUp { key: "1".into() },
                    ],
                    true,
                    "count",
                    1,
                ),
                app_handle(),
                running_clone,
                &paused_clone,
                1,
                &mut injector,
            )
        });

        let wait_for = |len: usize| {
            let deadline = Instant::now() + Duration::from_secs(5);
            while log.lock().len() < len {
                assert!(Instant::now() < deadline, "timed out waiting for {len} events");
                std::thread::sleep(Duration::from_millis(2));
            }
        };
        wait_for(2); // right-click + key 1 held during the long delay
        paused.store(true, Ordering::SeqCst);
        wait_for(4); // pause cuts the delay and releases everything held
        std::thread::sleep(Duration::from_millis(30)); // nothing more while paused
        assert_eq!(
            log.lock().clone(),
            vec![
                InjectedEvent::PressRightClick,
                InjectedEvent::Press(Key::Unicode('1')),
                InjectedEvent::ReleaseRightClick,
                InjectedEvent::Release(Key::Unicode('1')),
            ]
        );
        paused.store(false, Ordering::SeqCst);
        wait_for(6); // resume restarts from step 0 with right-click re-held
        assert_eq!(
            log.lock()[4..6].to_vec(),
            vec![InjectedEvent::PressRightClick, InjectedEvent::Press(Key::Unicode('1'))]
        );
        running.store(false, Ordering::SeqCst);
        handle.join().unwrap().unwrap();
    }
}
