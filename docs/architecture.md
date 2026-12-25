# Architecture — Hamin Macro Recorder

Tauri 2 app: React 19 + TypeScript frontend (`src/`), Rust backend (`src-tauri/`).
The frontend holds all editable state (settings, hotkeys, combo files) and talks to
the backend through Tauri commands; the backend owns the two macro loops and injects
keys with [enigo](https://github.com/enigo-rs/enigo) (Win32 `SendInput` on Windows).

This document explains ownership and flow. Exact command/event/storage contracts live
in [`contracts.md`](contracts.md); persisted JSON semantics live in
[`combo-file-format.md`](combo-file-format.md).

```mermaid
flowchart LR
    UI[React UI\nsrc/] -->|invoke| CMD[Tauri commands\nsrc-tauri/src/commands]
    CMD --> UI
    CMD --> RUN[Runner\nsrc-tauri/src/runner]
    RUN -->|enigo / SendInput| OS[OS input]
    GH[global_shortcut plugin] -->|macro-hotkey event| UI
    RUN -->|activation / step / finished events| UI
```

## Component map

| Concern | Frontend | Backend |
|---|---|---|
| App shell, tabs, header | `src/app/` | — |
| Editable settings (potions/skills/hotkeys) | `src/{potions,skills,hotkeys}/use-*-settings.ts` | — |
| Combo files (open/save/new/auto-load) | `src/combo-file/` | `src-tauri/src/commands/files.rs` |
| Global hotkey wiring | `src/hotkeys/use-global-hotkeys.ts` | `src-tauri/src/commands/hotkeys.rs` |
| Start/stop + progress UI | `src/runner/use-macro-runner.ts` | `src-tauri/src/runner/` |
| Recording | `src/recorder/` (`use-recorder.ts` + `events-to-steps.ts`) | `src-tauri/src/commands/recorder.rs` |
| Compact overlay | `src/runner/use-compact-mode.ts` | — (window API) |

All Tauri commands are registered in `src-tauri/src/lib.rs`.

## Desktop UI shell

The normal editor window defaults to `860×620` logical pixels with a `700×560`
minimum. `useWindowFit` applies that compact size at startup while clamping it to
the current monitor work area. `html`, `body`, and `#root` are height-locked so the
document itself cannot scroll into blank space; individual editors and settings
areas own any required overflow.

The shell uses three fixed horizontal layers above the active tab: the custom
title bar, the file/run toolbar, and one static navigation row for Skills,
Potions, Hotkeys, and Settings. The app opens on Skills so users can start
building a combo immediately. There is no collapsible sidebar. Tab content is
flat rather than wrapped in page-level cards; borders are reserved for editable
or selectable regions such as the skill-step list and hotkey profiles.

Skills gives its remaining height to the step list. List view uses 28 px grid
rows with a sticky Type/Value/Actions header and inline editors; selection,
dragging, validation, and playback state are expressed as row highlights.
Layout and step-label choices share a View popover. Playback speed and repeat
settings live in a separate toolbar popover, and only the step list scrolls. Hotkeys
lists combos with a one-click Set key (`combo-hotkey-list.tsx`, pure rules in
`hotkey-mapping.ts`); profiles without a combo row are
listed after the combos so every registered shortcut stays visible. `use-shortcut-capture.ts`
is shared with the Skills toolbar button and commits on key release. Settings uses two columns separated
by dividers, followed by a full-width Safety section; its process picker displays
friendly/window names above executable names.

Shape semantics are applied centrally in `App.css` through component `data-slot`
attributes: actions and inputs use 6 px corners, menus/popovers 10 px, and dialogs
12 px. Pills are reserved for status, switches, and keyboard chips.

## Flow diagrams

### Hotkey press pipeline

```mermaid
sequenceDiagram
    participant OS as Game (focused)
    participant GH as global_shortcut plugin
    participant RS as lib.rs handler
    participant FE as useGlobalHotkeys
    participant CMD as start_combo (Rust)
    participant RUN as Runner channels

    OS->>GH: user presses hotkey
    GH->>RS: ShortcutState::Pressed
    RS->>RS: lookup hotkey_id in HotkeyState.mappings
    RS->>FE: emit "macro-hotkey" (hotkey id + pressed/released)

    alt profile has no combo file
        FE->>FE: toggleRunning() → current UI combo
    else profile already running
        FE->>CMD: stop_all
    else switch to another profile
        FE->>FE: ++seq token (last press wins)
        FE->>FE: comboCacheRef lookup (preloaded) or read_file + parse
        FE->>FE: token check, derive execution inputs (editor unchanged)
        FE->>CMD: start_combo(potions, skills)
        CMD->>RUN: switch_lock → stop both channels → spawn enabled
        RUN->>OS: enigo key press/release per loop
        RUN-->>FE: macro-activation / macro-finished events
    end
```

### Start/stop pipeline

```mermaid
sequenceDiagram
    participant FE as Frontend
    participant CMD as Rust commands
    participant RUN as Runner channels
    participant MON as Focus monitor
    participant OS as Game

    FE->>CMD: start_combo(potions|null, skills|null, autoStop|null)
    CMD->>RUN: acquire switch_lock
    RUN->>RUN: stop_channel(potions) + stop_channel(skills)
    RUN->>RUN: spawn enabled channels (potions/skills loops)
    RUN->>RUN: bump monitor_gen; spawn focus monitor (if autoStop active)
    loop each cycle
        RUN->>OS: SendInput press → sleep_precise(delay) → release
        RUN-->>FE: macro-activation {sessionId, channel, cycle}
        opt repeat mode = count and count reached
            RUN-->>FE: macro-finished {sessionId, channel, cycle, reason: repeat-complete}
            RUN->>RUN: running = false, release keys, thread exits
        end
    end
    loop every 250ms while channels run
        MON->>OS: GetForegroundWindow → owning PID
        alt first game sighting
            MON->>RUN: paused = false (run started paused)
            MON-->>FE: macro-paused {sessionId, paused: false}
        alt game focused (after first sighting)
            MON->>MON: reset grace timer
        alt game not focused for > 750ms grace
            MON->>RUN: stop_all_inner (both channels)
            MON-->>FE: macro-auto-stopped {sessionId, reason: "focus-lost"}
            MON->>MON: thread exits
        end
    end
    FE->>CMD: stop_all (hotkey toggle / on-screen STOP)
    CMD->>RUN: acquire switch_lock → running = false, join threads
    RUN->>OS: release all held keys + right-click
```

Key property: `start_combo`/`stop_all` run under `switch_lock`
(`src-tauri/src/runner/mod.rs`) and **stop both channels before starting**, so a
rapid stop/start can never interleave (e.g. potions of combo A running alongside
skills of combo B).

Hotkey combo cache (`useGlobalHotkeys`): parsed combos are cached per path
(preloaded at mount / when the profile path set changes) with the file's
`combo_file_stamp`. Each press compares the stamp and re-reads only a changed
file, so external edits are picked up and a deleted file fails instead of running
from memory. A rejected switch restores the previously running profile instead
of clearing it, because Rust validates before stopping the old run.
`clearCachedCombo` (wired to the file-save flow) deletes the entry and bumps a
cache generation counter; in-flight reads retry until the generation is stable.
Recovery also invalidates the cache. Saved profiles execute without changing the
editor document, its dirty baseline, or its save path.

## Tauri commands

Args/returns are JSON-serialized camelCase (serde `rename_all = "camelCase"`).

| Command | Args | Returns | Purpose |
|---|---|---|---|
| `start_combo` | `potions: PotionConfig \| null`, `skills: SkillConfig \| null`, `autoStop: AutoStopConfig \| null` | `RunnerStatus` | Atomically stop both channels, start the provided ones, and return authoritative session/channel state |
| `stop_all` | — | `RunnerStatus` | Stop both channels under `switch_lock` and return authoritative state |
| `get_runner_status` | — | `RunnerStatus` | Reconcile frontend state with Rust on mount |
| `save_file` | `path`, `content` | `()` | Atomically replace combo JSON and retain the previous contents as `.bak` |
| `read_file` | `path` | `string` | Read combo JSON (`fs::read_to_string`) |
| `combo_file_stamp` | `path` | `string` | Metadata-only change marker (mtime + size) used to revalidate the hotkey combo cache |
| `read_backup_file` | `path` | `string` | Read the sibling recovery copy |
| `restore_backup_file` | `path` | `()` | Atomically restore the recovery copy without rotating the damaged primary |
| `read_jitbit_file` | `path` | `string` | Read `.mcr` text (UTF-8, UTF-16 BOM fallback) |
| `list_combo_files` | `path` (dir) | `{name, path}[]` | List `.json` files in a directory, case-insensitive sorted (used by the Hotkeys tab file picker) |
| `set_hotkeys` | `hotkeys: {shortcut, hotkeyId}[]` | `()` | Validate canonical duplicates, diff-register shortcuts, and roll back additions/removals on failure; report rollback errors |
| `start_recording` | — | `()` | Start the key-polling thread |
| `stop_recording` | — | `{events: {timestampMs, key, action}[], truncated}` | Stop polling, return recorded events and whether the event cap dropped presses |
| `set_hard_corners` | `enabled: bool` | `()` | Toggle Windows 11 DWM corner rounding on the calling window (`true` = square). No-op off-Windows; used by compact mode |
| `check_input_access` | `gameProcess` | `{appElevated, gameRunning, gameElevated, blocked}` | Detect the UIPI mismatch (elevated game, standard app) that silently drops injected input (`runner/elevation.rs`) |
| `list_processes` | — | `{pid, name, title?, friendly?}[]` | Snapshot of running processes for the Settings → Auto-stop picker: deduped by exe name (case-insensitive), sorted, with the first visible window title and a version-resource friendly name (`FileDescription` → `ProductName`) per process. Empty off-Windows |

`PotionConfig`/`SkillConfig` are the backend shapes (`src-tauri/src/runner/potions.rs`,
`skills.rs`); the frontend builds them with `toRunnerInputs` (`src/runner/runner-inputs.ts`).

## Event bus

| Event | Direction | Payload | Frequency |
|---|---|---|---|
| `macro-hotkey` | Rust → frontend | `{hotkeyId, state: "pressed"\|"released"}` | once per global-hotkey transition |
| `macro-activation` | Rust → frontend | `{sessionId, channel: "potions"\|"skills", cycle, keys?}` | potions: every **10** cycles (throttled); skills: capped near 60 Hz |
| `macro-step` | Rust → frontend | `{sessionId, stepIndex}` | skills progress, capped near 60 Hz |
| `macro-finished` | Rust → frontend | `{sessionId, channel, cycle, reason: "repeat-complete"\|"injection-failure", error?}` | channel completion or worker failure |
| `macro-auto-stopped` | Rust → frontend | `{sessionId, reason: "focus-lost"}` | once, when the focus monitor stops a run |
| `macro-paused` | Rust → frontend | `{sessionId, paused}` | each pause-mode focus transition |

`macro-finished` does **not** fire for manual stops; the
frontend resets running state on `stop_all` itself. `macro-auto-stopped` fires only
for the focus monitor's stop; the frontend mirrors both channels down, runs the same
teardown as a manual stop (exit compact, clear profile ref), and toasts the reason.

## Frontend state & persistence

- `useSettings` (`src/app/use-settings.ts`) composes three sub-hooks: `usePotionSettings`,
  `useSkillSettings`, `useHotkeySettings`. It exposes `applyCombo` (load a combo into
  the tabs), `buildSettings` (current state snapshot), and `reset`.
- **Hotkeys persist to `localStorage`, combos persist to files.** The combo editor's
  dirty state is string-equality against the baseline JSON snapshot taken at open/new/save
  (`src/combo-file/use-combo-file.ts`). `lastSavedAt` is session-only feedback set after
  the atomic save command resolves; opening or creating a file clears it.
- `useComboFile` also handles the Ctrl+S shortcut, unsaved-changes confirm dialogs, and
  auto-load of the last combo on startup (`combo-macro-auto-load` flag).
- Hotkey registration is debounced 50 ms and persistence 300 ms to avoid jank during edits.

### localStorage keys

| Key | Purpose |
|---|---|
| `combo-macro-settings` | v3 `{version, hotkeys: HotkeyBinding[]}` (debounced save) |
| `combo-macro-last-path` | Last opened/saved combo path (auto-load target) |
| `combo-macro-auto-load` | `"false"` disables auto-loading the last combo on startup |
| `combo-macro-combo-dir` | Combo folder used by the Hotkeys tab file picker |
| `combo-macro-always-on-top` | `"true"` keeps the editor and compact bar always on top |
| `combo-macro-compact-corner` | Compact overlay corner: `auto`/`top-right`/`top-left`/`bottom-right`/`bottom-left` |
| `combo-macro-recent-files` | `string[]` of recently opened/saved combo paths, most recent first, capped at 8 |
| `combo-macro-auto-stop` | Auto-stop config `{enabled: boolean, gameProcess: string}` (Settings → Auto-stop) |
| `combo-macro-emergency-hotkey` | Optional emergency-stop shortcut; absent means unset |
| `combo-macro-record-countdown` | Recording countdown seconds (`0` = off, up to `60`, default `3`) |

### Reliability and editor additions

- `start_combo`, `stop_all`, and `get_runner_status` expose authoritative runner
  state with a backend-issued session id. Frontend commands are serialized, and
  compact mode begins only after Rust confirms startup.
- Combo saves use a synced sibling temporary file and atomic replacement. The
  previous version is retained as `<path>.bak`; `read_backup_file` and
  `restore_backup_file` power the explicit recovery dialog.
- Hotkey profiles support `toggle`, `hold`, `start`, `stop`, and `cycle` modes.
  Cycle mode owns an ordered `comboPaths` list and keeps its next index in memory.
- The shared key vocabulary covers printable characters, navigation keys,
  F1–F24, and numpad keys. Unsupported keys block running; unmatched KeyDown
  steps remain runnable with a warning.
- The step list supports multi-selection, ordered copy/cut/paste, disabled
  steps, bulk delay editing, and session-safe playback progress. The former
  read-only Timeline view was removed; a stale `combo-macro-skill-editor-view`
  key is ignored.

## Combo file format

Combos are versioned JSON files (open/save via the file dialogs):

```json
{
  "version": 4,
  "potions": { "enabled": true, "keys": { "q": true, "w": true, "e": false, "r": false },
               "customDelay": true, "delayMs": "150", "repeatMode": "count", "repeatCount": "5" },
  "skills": { "enabled": true, "holdRightClick": false, "labelStyle": "abbreviation",
              "repeatMode": "loop", "repeatCount": "1",
              "steps": [ { "type": "keydown", "key": "1" },
                         { "type": "delay", "ms": "120" },
                         { "type": "keyup", "key": "1" } ] }
}
```

- `version: 2` and `version: 3` files are accepted too; import **merges parsed values over defaults**, so
  missing/unknown fields degrade gracefully. Malformed `potions`/`skills` values
  (string, number, `null`) also degrade to defaults via `asRecord` — they can never
  crash or leak spread garbage. Older/unknown versions throw
  (`src/combo-file/combo-io.ts`).
- `delayMs`, `repeatCount`, and step `ms` are strings in the file (input-friendly);
  the backend receives numbers via `toRunnerInputs`.
- `SkillStep.id` is a frontend-only React key (uuid), never serialized to the backend.
- Skill steps may have `disabled: true`; disabled steps remain editable but are omitted from validation and runner inputs.
- `skills.playbackSpeed` is clamped to `0.1–4`; runner inputs scale delay copies while saved source delays remain unchanged.

### Validation single source (do not duplicate!)

"Can this channel run?" and the delay/repeat clamps are derived in exactly one
place: `derivePotionRun` / `deriveSkillRun` in `src/shared/run-validation.ts`.
Both the live tabs (`usePotionSettings` / `useSkillSettings`) and the
file-loaded path (`toRunnerInputs` in `src/runner/runner-inputs.ts`, a thin
facade over the same functions) call it, so a file-loaded combo behaves
identically to one edited in the tabs.

Rules: enabled channels require supported keys and finite whole-number delays/counts.
Potion delays are 2-86400000 ms; effective skill delays are 0-86400000 ms.
Skills require an enabled KeyDown. Disabled steps are omitted. Rust validates
the command before switching and rejects overlapping channel keys. See
[`contracts.md`](contracts.md) for the authoritative bounds.

**Never re-implement these rules elsewhere — import the derivations.**

## Runner internals (`src-tauri/src/runner/`)

- `AppState` holds two `ChannelState`s (potions, skills): a `running: AtomicBool` + thread
  handle. Stop = flip flag + `join()`; exit always releases held keys.
- Both loops run at `THREAD_PRIORITY_HIGHEST` and use `sleep_precise` (`timing.rs`):
  Windows waitable timer (`CreateWaitableTimerExW`) with a 1 ms cancellation poll,
  falling back to a spin loop if the timer can't be created. `init_timing` calls
  `timeBeginPeriod(1)` once at startup. (See the `sleep_precise` doc comment for the
  history: it replaced a drift-prone `thread::sleep(1)`/spin approach.)
- **Potions loop** (`potions.rs`): per cycle, press each enabled key in `q → w → e → r`
  order, wait `delayMs`, release. Emits `macro-activation` every 10 cycles (throttle).
- **Skills loop** (`skills.rs`): optionally holds right-click for the whole run, then
  executes the step list (`delay`/`keydown`/`keyup`). Emits `macro-activation` at no more than about 60 Hz.
  Each cycle lasts at least `MIN_CYCLE` (10 ms) so a step list without delays cannot
  flood SendInput from a high-priority thread ([ADR 0007](decisions/0007-fail-closed-runs.md)).
- Repeat-N mode emits `macro-finished` with `reason: "repeat-complete"` and stops the channel when the count is reached.
- Skills emit session-tagged `macro-step` progress at no more than about 60 Hz. The editor ignores other sessions and highlights the corresponding enabled source step.
- **Focus monitor** (`focus.rs`): when `autoStop` is active, `start_combo_inner` sets the
  shared `paused` flag (in both stop and pause mode) and spawns a
  monitor thread that polls `GetForegroundWindow()` every 250 ms and compares the owning
  PID against the configured game process name (`CreateToolhelp32Snapshot`). Nothing is
  injected until the game is first seen focused; that sighting clears `paused` and emits
  `macro-paused {paused: false}`. Once the game has been seen focused, a foreground loss persisting past the 750 ms grace
  period stops both channels (`stop_all_inner`) and emits `macro-auto-stopped`
  `{sessionId, reason: "focus-lost"}`. The monitor is self-terminating — it exits when the channels
  stop — and captures `monitor_gen` (bumped by every `start_combo`). The generation is
  checked again under the switch lock before stopping, so a stale monitor cannot stop a newer combo.
  A sample with no foreground window resets the grace timer. The provider is abstracted behind `ForegroundProvider` (like
  `InjectorFactory`), so tests script the foreground with a mock. Windows-only; no-op
  fallback elsewhere.
- **Pause mode** (`autoStop.onFocusLoss = "pause"`): like stop mode, the run starts
  paused until the monitor (polling every 100 ms, no grace period) sees the game focused. Any other
  foreground process sets the flag again. Flag changes happen under `switch_lock` with a
  generation check (`set_paused_if_current`), so a stale monitor cannot freeze a newer
  run, and each transition emits `macro-paused`. Loops check the flag before every key
  and cut holds/delays short via `sleep_precise_while`; on pause they call
  `KeyReleaseGuard::release_all`, wait, and restart the interrupted cycle (uncounted).
  Stop always clears the flag. See [ADR 0006](decisions/0006-pause-on-focus-loss.md).
- **Emergency stop** is handled natively first: the global-shortcut handler in `lib.rs`
  calls `stop_all_inner` on a worker thread for the `__emergency_stop__` id, then emits
  `macro-hotkey` so the UI cancels recording and runs its normal teardown.
- **Single instance**: `tauri-plugin-single-instance` focuses the running window instead
  of starting a second process that would contend for the same shortcuts and keys.
- **Process enumeration** (`processes.rs`) is shared by the monitor's game matching and
  the Settings picker (`list_processes`), with two cost tiers: `running_processes()`
  (names only, `CreateToolhelp32Snapshot`) is what the monitor polls at 4 Hz;
  `running_processes_with_details()` additionally attaches the first visible window title
  per PID (`EnumWindows`) and a friendly name read from each exe's version resource
  (`GetFileVersionInfoW`/`VerQueryValueW`, `FileDescription` → `ProductName`) — disk I/O,
  so it runs only when the picker opens. `dedupe_for_picker` collapses same-name
  instances (the monitor matches by name, not PID) and sorts; `process_name_matches`
  ignores case and a trailing `.exe`.
- Key injection: `parse_key` (`src-tauri/src/runner/injector.rs`) maps each step
  key string to an `enigo::Key`. Single characters inject as `Key::Unicode`
  (SendInput `KEYEVENTF_UNICODE` — the proven path for letters/digits); named
  tokens (`Space`, `Enter`, `F1`–`F24`, `Num0`–`Num9`, `PageUp`, arrows, … —
  the vocabulary emitted by the recorder's `vk_to_readable`) map to real VK
  keys so recorded special keys replay as themselves. `Num0`–`Num9` are numpad
  keys and map to enigo's `Key::Numpad0`–`Numpad9`; enigo's `Key::Num0`–`Num9`
  are the top-row digits. Unknown tokens are
  rejected at the command boundary. Jitbit import (`src/skills/parsers.ts`) accepts the same tokens.
- Key release: both loops press/release through a `KeyReleaseGuard`
  (`injector.rs`) that tracks what the run currently holds. Its `Drop` releases
  the right-click and every still-held key (never keys the run did not press, so
  physically held keys are not disturbed) on normal return, Repeat-N completion, cancellation, **or panic** (unwinding
  runs destructors). `lib.rs` also stops both channels on `RunEvent::ExitRequested`,
  since Windows does not auto-release SendInput-injected keys when the
  injecting process dies. Hard-killing the process (task manager) is the one
  path cleanup can't cover.

## Recording (`src-tauri/src/commands/recorder.rs`)

- A high-priority thread scans the filtered supported virtual-key vocabulary with
  `GetAsyncKeyState`, then requests a 1 ms sleep between scans. It edge-detects
  transitions system-wide. Scheduler timing means the requested sleep does not
  guarantee 1 ms capture precision.
- Modifier keys (Shift/Ctrl/Alt) are intentionally skipped (`should_track`). F1–F24
  (`0x70`–`0x87`) are tracked.
- At most 20,000 events are kept. Past the cap new presses are dropped but releases
  of recorded presses are kept, so no recorded key stays down; `stop_recording`
  reports `truncated` and the UI warns. A release without a recorded press (a key
  held when recording started) is ignored.
- Timestamps are milliseconds elapsed since recording start, assigned per poll batch.
- `useRecorder` (`src/recorder/use-recorder.ts`) stops the recording and converts the
  events into the step list; the conversion (`eventsToSteps` + the `RecordedEvent`
  type) lives in `src/recorder/events-to-steps.ts` — a delay step is inserted before
  each event whose timestamp delta is > 0.
- `docs/recorder-reliability.md` contains the ignored Windows CPU probe and physical-key capture matrix used before changing the polling architecture.

## Jitbit import (`src/skills/parsers.ts`)

- The Skills tab's "Import from Jitbit" button opens a native file picker
  (`.mcr` filter); the file is read by the `read_jitbit_file` command
  (UTF-8, with UTF-16 BOM fallback) and parsed by `parseJitbitFile`.
- Line format: `DELAY : N` and `Keyboard : KEY : KeyDown|KeyUp` (case-insensitive).
- Key normalization: `D0–D9` → bare digit (top-row vs numpad); single
  alphanumeric passes through; named tokens (`Space`, `F1`, `Num0`, `PageUp`,
  arrows, … — same vocabulary as the backend `parse_key`) pass through as
  uppercase; anything else is skipped.
- **Strict row validation**: `parseJitbitFile` requires every row to be a
  keyboard row. Mouse rows (movements/clicks with x/y coordinates), text
  typing, or any unknown command reject the **entire file** with the
  offending line number + text — a mixed macro can never be partially
  imported. Unsupported key tokens on `Keyboard` rows (e.g. modifiers) are
  reported in an import warning.
- **Tolerated exception**: a single `Mouse : … : RightButtonDown : …` row is
  stripped when it is the very first or very last non-blank row (Jitbit
  records the game-focus click / attack hold there). In the middle, or more
  than once, the file is rejected — real mouse interaction must not be
  silently dropped.
- `parseCombo` (manual entry) converts comma-separated keys + delays into
  keydowns (with inter-key delays), a delay before the keyups, reverse-order keyups,
  and a final rest delay.

## Compact mode (`src/runner/use-compact-mode.ts`)

- While a combo runs, the window resizes to 500×38 logical px outer size (~30px
  client area; min-size constraints cleared) and parks in the chosen screen corner.
- `auto` corner = the corner matching the window center relative to the work-area center.
- Transitions are serialized. Exit and partial-entry failure restore the previous physical size, position, and min-size constraints, including at mixed DPI. Topmost state always comes from the saved setting, in the bar and after restore. Entry is skipped while minimized because the window reports placeholder geometry.
- Entering compact mode calls `set_hard_corners(true)` (square corners for the
  bar — Win11 DWM rounds undecorated windows by default); exiting restores the
  system default rounding. Both are fire-and-forget: cosmetic only.

## Testing

Frontend (`npm test`, vitest + jsdom + `@testing-library/react`): pure logic and
hooks are unit-tested; tab components stay manual QA. Infrastructure:

- `vitest.config.ts` — jsdom environment, `@/` alias, `src/test/setup.ts` as the
  global setup file.
- `src/test/setup.ts` — mocks `@tauri-apps/api/*`, `@tauri-apps/plugin-dialog`, and
  `sonner` (the toast mock is callable), rebinds `localStorage` to the jsdom window
  storage (Node ≥ 22's experimental global shadows it), clears storage + mocks + timers
  between tests.
- `src/test/tauri-utils.ts` — `invokeMock`/`listenMock`/`toastMock` accessors and
  `fireTauriEvent(event, payload)`, which dispatches to the handler registered by
  `listen` with the real `Event<T>` shape (`{ payload }`).
- Hook suites must set `invokeMock.mockResolvedValue(undefined)` in `beforeEach`
  (hooks chain `.catch` on `invoke` results) and wrap async flows in
  `await act(async () => { ... })`.

Contracts the suite pins (keep them green when refactoring):

- `src/shared/run-validation.test.ts` — the can-run rules AND the exact
  frontend→Rust wire shapes (`toRunnerInputs` JSON literals; the accept side is
  pinned by Rust's `skill_step_deserializes_from_frontend_json`).
- `src/hotkeys/use-global-hotkeys.test.ts` — the seq/last-press-wins race, the
  combo cache, and the running-profile stop path of `useGlobalHotkeys`.
- `src-tauri/src/commands/hotkeys.rs` — `diff_hotkeys`/`apply_hotkey_diff`
  (rollback on register failure). OS-level `RegisterHotKey` integration is
  deliberately untested (headless CI, hotkey collisions).
- `src-tauri/src/runner/` — channel stop semantics (`stop_all` idempotent, no
  activation events after stop), `KeyReleaseGuard` cleanup incl. panic unwinding,
  `fallback_spin` timing. Recorder `poll_thread` (real `GetAsyncKeyState` input)
  is not unit-testable — its pure helpers are.

## Windows / platform constraints

- Key injection and global hotkeys work **only on Windows** (enigo `SendInput`,
  `RegisterHotKey`); on Wayland/Linux they're OS-blocked (README has details).
- If the target game runs **elevated**, the app must run as administrator too — UIPI
  silently blocks input injection otherwise. Global hotkeys not reaching a game are
  almost always this.
- The Rust lib crate is named `combo_macro_recorder_lib` — the `_lib` suffix is a
  required Windows cargo workaround, don't rename it.
- Rust test binaries crash at load with `0xc0000139` unless they get the
  Common-Controls v6 manifest (`comctl32!TaskDialogIndirect` only exists in the
  WinSxS v6 copy). `src-tauri/build.rs` embeds it into every artifact; the app
  binary gets the same manifest from tauri-build. See tauri-apps/tauri#13419.

## Lifecycle safeguards

Recording commands are serialized across hook mounts; unmount and emergency cancellation stop pending or active capture. File operations use a synchronous busy guard so New/Open/Save/recovery cannot interleave. Native close requests protect dirty documents and wait for file operations. Reset awaits the shared runner stop before clearing settings. Stored always-on-top is applied at startup. Runner events are session-filtered, completion before acknowledgement is retained, and counters reset for each session. Injector errors and worker panics clear channel flags and report failures while key-release guards still run.
