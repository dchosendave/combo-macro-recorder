use enigo::{Button, Direction, Enigo, Key, Keyboard, Mouse, Settings};

/// Abstraction over the OS input injection so the runner loops can be unit
/// tested without sending real keys. Production uses [`EnigoInjector`]; tests
/// use a recording mock.
pub(crate) trait KeyInjector: Send {
    fn press(&mut self, key: Key);
    fn release(&mut self, key: Key);
    fn press_right_click(&mut self);
    fn release_right_click(&mut self);
    fn error(&self) -> Option<String> { None }
}

/// Maps a step key string to an injectable enigo key.
///
/// Single characters inject as `Key::Unicode` (SendInput `KEYEVENTF_UNICODE`,
/// the proven path for letters/digits). Named tokens — the vocabulary emitted
/// by the recorder's `vk_to_readable`, plus common aliases — map to real VK
/// keys, so a recorded `Space`/`F1`/`PageUp` replays as itself instead of its
/// first letter. Unknown tokens return `None` and the step is skipped.
pub(crate) fn parse_key(raw: &str) -> Option<Key> {
    let s = raw.trim();
    let mut chars = s.chars();
    let first = chars.next()?;
    if chars.next().is_none() {
        return Some(Key::Unicode(first));
    }

    let upper = s.to_ascii_uppercase();
    match upper.as_str() {
        "SPACE" => Some(Key::Space),
        "ENTER" => Some(Key::Return),
        "ESCAPE" | "ESC" => Some(Key::Escape),
        "TAB" => Some(Key::Tab),
        "BACKSPACE" => Some(Key::Backspace),
        "DELETE" | "DEL" => Some(Key::Delete),
        "INSERT" => Some(Key::Insert),
        "HOME" => Some(Key::Home),
        "END" => Some(Key::End),
        "PAGEUP" | "PGUP" => Some(Key::PageUp),
        "PAGEDOWN" | "PGDN" => Some(Key::PageDown),
        "LEFT" => Some(Key::LeftArrow),
        "RIGHT" => Some(Key::RightArrow),
        "UP" => Some(Key::UpArrow),
        "DOWN" => Some(Key::DownArrow),
        _ => {
            if let Some(digits) = upper.strip_prefix('F') {
                if let Ok(n) = digits.parse::<u8>() {
                    if (1..=24).contains(&n) {
                        return Some(F_KEYS[(n - 1) as usize]);
                    }
                }
            }
            if let Some(digits) = upper.strip_prefix("NUM") {
                if let Ok(n) = digits.parse::<u8>() {
                    if n <= 9 {
                        return Some(NUM_KEYS[n as usize]);
                    }
                }
            }
            None
        }
    }
}

const F_KEYS: [Key; 24] = [
    Key::F1,
    Key::F2,
    Key::F3,
    Key::F4,
    Key::F5,
    Key::F6,
    Key::F7,
    Key::F8,
    Key::F9,
    Key::F10,
    Key::F11,
    Key::F12,
    Key::F13,
    Key::F14,
    Key::F15,
    Key::F16,
    Key::F17,
    Key::F18,
    Key::F19,
    Key::F20,
    Key::F21,
    Key::F22,
    Key::F23,
    Key::F24,
];

// enigo's `Key::Num0..9` are the top-row digit keys (VK_0..VK_9); the
// numpad keys the recorder and picker call `Num0..9` are `Key::Numpad0..9`.
const NUM_KEYS: [Key; 10] = [
    Key::Numpad0,
    Key::Numpad1,
    Key::Numpad2,
    Key::Numpad3,
    Key::Numpad4,
    Key::Numpad5,
    Key::Numpad6,
    Key::Numpad7,
    Key::Numpad8,
    Key::Numpad9,
];

/// Tracks what this run is holding and releases it when dropped. The runner
/// loops press/release through the guard, so a normal return, a Repeat-N
/// finish, a cancellation, and a panic (unwinding runs destructors) all
/// release held input exactly once. Only keys this run pressed and has not yet
/// released are released, so cleanup never sends stray key-ups for keys the
/// user may be holding physically. Right-click is released first.
pub(crate) struct KeyReleaseGuard<'a> {
    injector: &'a mut dyn KeyInjector,
    held: Vec<Key>,
    right_click_held: bool,
}

impl<'a> KeyReleaseGuard<'a> {
    pub(crate) fn new(injector: &'a mut dyn KeyInjector) -> Self {
        KeyReleaseGuard { injector, held: Vec::new(), right_click_held: false }
    }

    pub(crate) fn press(&mut self, key: Key) -> Result<(), String> {
        self.injector.press(key);
        if !self.held.contains(&key) { self.held.push(key); }
        self.injector.error().map_or(Ok(()), Err)
    }

    pub(crate) fn release(&mut self, key: Key) -> Result<(), String> {
        self.injector.release(key);
        self.held.retain(|held| *held != key);
        self.injector.error().map_or(Ok(()), Err)
    }

    pub(crate) fn press_right_click(&mut self) -> Result<(), String> {
        self.injector.press_right_click();
        self.right_click_held = true;
        self.injector.error().map_or(Ok(()), Err)
    }

    /// Releases right-click and every held key without dropping the guard,
    /// used when a run pauses mid-cycle so nothing stays held while the game
    /// is in the background.
    pub(crate) fn release_all(&mut self) -> Result<(), String> {
        self.release_everything();
        self.injector.error().map_or(Ok(()), Err)
    }

    fn release_everything(&mut self) {
        if std::mem::take(&mut self.right_click_held) {
            self.injector.release_right_click();
        }
        for key in std::mem::take(&mut self.held) {
            self.injector.release(key);
        }
    }
}

impl Drop for KeyReleaseGuard<'_> {
    fn drop(&mut self) {
        self.release_everything();
    }
}

/// Retains the first error while still attempting every cleanup release.
pub(crate) struct EnigoInjector { enigo: Option<Enigo>, error: Option<String> }

impl EnigoInjector {
    pub(crate) fn new() -> Self {
        match Enigo::new(&Settings::default()) {
            Ok(enigo) => Self { enigo: Some(enigo), error: None },
            Err(error) => Self { enigo: None, error: Some(error.to_string()) },
        }
    }
}

impl KeyInjector for EnigoInjector {
    fn press(&mut self, key: Key) {
        if let Some(enigo) = self.enigo.as_mut() {
            if let Err(error) = enigo.key(key, Direction::Press) { self.error.get_or_insert(error.to_string()); }
        }
    }

    fn release(&mut self, key: Key) {
        if let Some(enigo) = self.enigo.as_mut() {
            if let Err(error) = enigo.key(key, Direction::Release) { self.error.get_or_insert(error.to_string()); }
        }
    }

    fn press_right_click(&mut self) {
        if let Some(enigo) = self.enigo.as_mut() {
            if let Err(error) = enigo.button(Button::Right, Direction::Press) { self.error.get_or_insert(error.to_string()); }
        }
    }

    fn release_right_click(&mut self) {
        if let Some(enigo) = self.enigo.as_mut() {
            if let Err(error) = enigo.button(Button::Right, Direction::Release) { self.error.get_or_insert(error.to_string()); }
        }
    }
    fn error(&self) -> Option<String> { self.error.clone() }
}

#[cfg(test)]
mod tests {
    use super::test_utils::{InjectedEvent, MockInjector};
    use super::*;

    #[test]
    fn parse_key_single_chars_are_unicode() {
        assert_eq!(parse_key("q"), Some(Key::Unicode('q')));
        assert_eq!(parse_key("5"), Some(Key::Unicode('5')));
        assert_eq!(parse_key(";"), Some(Key::Unicode(';')));
        assert_eq!(parse_key(""), None);
        assert_eq!(parse_key("   "), None);
    }

    #[test]
    fn parse_key_maps_recorder_tokens_to_vk_keys() {
        assert_eq!(parse_key("Space"), Some(Key::Space));
        assert_eq!(parse_key("Enter"), Some(Key::Return));
        assert_eq!(parse_key("Escape"), Some(Key::Escape));
        assert_eq!(parse_key("Tab"), Some(Key::Tab));
        assert_eq!(parse_key("Backspace"), Some(Key::Backspace));
        assert_eq!(parse_key("Delete"), Some(Key::Delete));
        assert_eq!(parse_key("Insert"), Some(Key::Insert));
        assert_eq!(parse_key("Home"), Some(Key::Home));
        assert_eq!(parse_key("End"), Some(Key::End));
        assert_eq!(parse_key("PageUp"), Some(Key::PageUp));
        assert_eq!(parse_key("PageDown"), Some(Key::PageDown));
        assert_eq!(parse_key("Left"), Some(Key::LeftArrow));
        assert_eq!(parse_key("Right"), Some(Key::RightArrow));
        assert_eq!(parse_key("Up"), Some(Key::UpArrow));
        assert_eq!(parse_key("Down"), Some(Key::DownArrow));
        assert_eq!(parse_key("F1"), Some(Key::F1));
        assert_eq!(parse_key("F12"), Some(Key::F12));
        assert_eq!(parse_key("F24"), Some(Key::F24));
        assert_eq!(parse_key("Num0"), Some(Key::Numpad0));
        assert_eq!(parse_key("Num9"), Some(Key::Numpad9));
        // Top-row digits stay distinct from the numpad.
        assert_eq!(parse_key("0"), Some(Key::Unicode('0')));
    }

    #[test]
    fn parse_key_is_case_insensitive_for_tokens() {
        assert_eq!(parse_key("space"), Some(Key::Space));
        assert_eq!(parse_key("ENTER"), Some(Key::Return));
        assert_eq!(parse_key("f5"), Some(Key::F5));
        assert_eq!(parse_key("num3"), Some(Key::Numpad3));
        assert_eq!(parse_key("pagedown"), Some(Key::PageDown));
    }

    #[test]
    fn parse_key_rejects_unknown_tokens() {
        assert_eq!(parse_key("VK_999"), None);
        assert_eq!(parse_key("XYZ"), None);
        assert_eq!(parse_key("F0"), None);
        assert_eq!(parse_key("F25"), None);
        assert_eq!(parse_key("Num10"), None);
        assert_eq!(
            parse_key("Shift"),
            None,
            "modifiers are intentionally unsupported"
        );
    }

    #[test]
    fn key_release_guard_drop_releases_only_held_input() {
        let mut injector = MockInjector::default();
        let log = injector.log();
        {
            let mut guard = KeyReleaseGuard::new(&mut injector);
            guard.press_right_click().unwrap();
            guard.press(Key::Unicode('a')).unwrap();
            guard.press(Key::Space).unwrap();
            guard.press(Key::Unicode('b')).unwrap();
            guard.release(Key::Unicode('b')).unwrap();
        }
        assert_eq!(
            log.lock().clone(),
            vec![
                InjectedEvent::PressRightClick,
                InjectedEvent::Press(Key::Unicode('a')),
                InjectedEvent::Press(Key::Space),
                InjectedEvent::Press(Key::Unicode('b')),
                InjectedEvent::Release(Key::Unicode('b')),
                InjectedEvent::ReleaseRightClick,
                InjectedEvent::Release(Key::Unicode('a')),
                InjectedEvent::Release(Key::Space),
            ]
        );
    }

    #[test]
    fn key_release_guard_sends_nothing_when_nothing_is_held() {
        let mut injector = MockInjector::default();
        let log = injector.log();
        {
            let mut guard = KeyReleaseGuard::new(&mut injector);
            guard.press(Key::Unicode('q')).unwrap();
            guard.release(Key::Unicode('q')).unwrap();
            guard.release_all().unwrap();
        }
        assert_eq!(
            log.lock().clone(),
            vec![InjectedEvent::Press(Key::Unicode('q')), InjectedEvent::Release(Key::Unicode('q'))]
        );
    }

    #[test]
    fn key_release_guard_releases_keys_on_panic() {
        let mut injector = MockInjector::default();
        let log = injector.log();

        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let mut guard = KeyReleaseGuard::new(&mut injector);
            guard.press(Key::Unicode('q')).unwrap();
            panic!("boom");
        }));

        assert!(result.is_err(), "the inner panic must propagate");
        // Drop ran during unwind, releasing the held key.
        assert_eq!(
            log.lock().clone(),
            vec![InjectedEvent::Press(Key::Unicode('q')), InjectedEvent::Release(Key::Unicode('q'))]
        );
    }
}

#[cfg(test)]
pub(crate) mod test_utils {
    use std::sync::Arc;

    use super::KeyInjector;
    use enigo::Key;
    use parking_lot::Mutex;

    #[derive(Debug, Clone, PartialEq, Eq)]
    pub(crate) enum InjectedEvent {
        Press(Key),
        Release(Key),
        PressRightClick,
        ReleaseRightClick,
    }

    /// Records every injected action into a shared log so tests can assert on
    /// the exact event sequence. Clone the shared `Arc` into a factory to use
    /// it across multiple spawned channels.
    #[derive(Default)]
    pub(crate) struct MockInjector {
        events: Arc<Mutex<Vec<InjectedEvent>>>,
    }

    impl MockInjector {
        pub(crate) fn new_shared() -> (Self, Arc<Mutex<Vec<InjectedEvent>>>) {
            let log = Arc::new(Mutex::new(Vec::new()));
            (
                MockInjector {
                    events: log.clone(),
                },
                log,
            )
        }

        /// Builds an injector that appends to a shared log — used by factories
        /// so multiple spawned channels can be asserted on as one sequence.
        pub(crate) fn with_log(log: Arc<Mutex<Vec<InjectedEvent>>>) -> Self {
            MockInjector { events: log }
        }

        pub(crate) fn log(&self) -> Arc<Mutex<Vec<InjectedEvent>>> {
            self.events.clone()
        }
    }

    impl KeyInjector for MockInjector {
        fn press(&mut self, key: Key) {
            self.events.lock().push(InjectedEvent::Press(key));
        }

        fn release(&mut self, key: Key) {
            self.events.lock().push(InjectedEvent::Release(key));
        }

        fn press_right_click(&mut self) {
            self.events.lock().push(InjectedEvent::PressRightClick);
        }

        fn release_right_click(&mut self) {
            self.events.lock().push(InjectedEvent::ReleaseRightClick);
        }
    }
}
