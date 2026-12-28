# Integration contracts

This file owns cross-boundary contracts. When a payload changes, update the emitter/caller, receiver, mocks, tests, and this document together. JSON fields are camelCase unless noted.

## Tauri commands

All commands are registered in `src-tauri/src/lib.rs`.

| Command | Arguments | Return | Frontend owner |
| --- | --- | --- | --- |
| `start_combo` | `{autoStop, potions, skills}`; channels may be `null` | `RunnerStatus` | `runner/use-macro-runner.ts` |
| `stop_all` | none | `RunnerStatus` | `runner/use-macro-runner.ts` |
| `get_runner_status` | none | `RunnerStatus` | `runner/use-macro-runner.ts` |
| `save_file` | `{path, content}` | `()` | `combo-file/use-combo-file.ts` |
| `read_file` | `{path}` | UTF-8 string | combo file hooks/hotkey cache |
| `combo_file_stamp` | `{path}` | string (`"<mtimeNanos>:<size>"`, opaque) | hotkey cache freshness check |
| `read_backup_file` | `{path}` | UTF-8 string | recovery flow |
| `restore_backup_file` | `{path}` | `()` | recovery flow |
| `read_jitbit_file` | `{path}` | decoded string | Skills import |
| `list_combo_files` | `{path}` | `{name,path}[]` | combo directory picker |
| `set_hotkeys` | `{hotkeys: {shortcut,hotkeyId}[]}` | `()` | `hotkeys/use-global-hotkeys.ts` |
| `start_recording` | none | `()` | `recorder/use-recorder.ts` |
| `stop_recording` | none | `RecordingResult` | `recorder/use-recorder.ts` |
| `set_hard_corners` | `{enabled}` | `()` | compact mode |
| `list_processes` | none | `ProcessInfo[]` | Settings process picker |
| `check_input_access` | `{gameProcess}` | `InputAccess` | `settings/use-input-access.ts` (Settings warning, run-start warning) |

`RunnerStatus` is `{sessionId, potionsRunning, skillsRunning, paused}`. `paused` is true only while a guarded run (focus guard on, either action) waits for the game window; it is false whenever nothing runs. Explicit `stop_all` clears the session to zero. Repeat completion clears channel flags but currently retains the last session ID, so use the channel flags to determine whether anything is running. A start with at least one supplied channel receives a monotonically increasing backend-issued session ID.

`InputAccess` is `{appElevated, gameRunning, gameElevated: boolean|null, blocked}`. `gameElevated` is `true` when the game token is elevated or unreadable from this integrity level, `null` when unknown or not running; `blocked` means `gameElevated && !appElevated`.

`autoStop` is `{enabled, gameProcess, onFocusLoss}` where `onFocusLoss` is `"stop"` or `"pause"`. Rust treats an absent `onFocusLoss` as `"stop"`.

File commands accept only absolute paths. Combo commands (`save_file`, `read_file`, `combo_file_stamp`, `read_backup_file`, `restore_backup_file`) require a `.json` extension (case-insensitive) and a maximum of 4 MiB; `read_jitbit_file` requires `.mcr` or `.txt` and a maximum of 8 MiB. Violations return an error string without touching the file. Recording keeps at most 20,000 events; past the cap new presses are dropped but releases of recorded presses are kept.

`RecordingResult` is `{events: RecordedEvent[], truncated: boolean}`; `truncated` means the event cap dropped presses. `RecordedEvent` is `{timestampMs, key, action}`, where action is `keydown` or `keyup` and timestamps are monotonic milliseconds from recording start. A KeyUp is recorded only for a key whose KeyDown was recorded.

## Events

| Event | Direction | Payload | Semantics |
| --- | --- | --- | --- |
| `macro-hotkey` | Rust → UI | `{hotkeyId,state: "pressed"\|"released"}` | One per registered shortcut transition |
| `macro-activation` | Rust → UI | `{sessionId,channel,cycle}` | Potion events every 10 cycles; skills capped near 60 Hz |
| `macro-step` | Rust → UI | `{sessionId,stepIndex}` | Enabled skill-step index, capped near 60 Hz |
| `macro-finished` | Rust → UI | `{sessionId,channel,cycle,reason:"repeat-complete"\|"injection-failure",error?}` | Channel completion or worker failure |
| `macro-auto-stopped` | Rust → UI | `{sessionId,reason:"focus-lost"}` | Focus monitor stopped both channels |
| `macro-paused` | Rust → UI | `{sessionId,paused}` | Guarded-run focus transition: the first game sighting in stop mode, every transition in pause mode; channels keep running but inject nothing while paused |
| `macro-stop-requested` | UI DOM event | no payload | Immediately cancels pending profile loads and ownership on every stop intent |
| `hotkey-capture-taken` | UI DOM event | profile id (`detail`) | A registered shortcut was pressed while capturing a key; it is reported instead of run. Emergency stop is unaffected |
| `macro-emergency-stop` | UI DOM event | no payload | Cancels recording/countdown after emergency stop |

The editor maps `macro-step.stepIndex` over enabled steps, not the original array. It displays progress only when the event session equals current `RunnerStatus.sessionId`. Progress is advisory and must never control injection.

All runner events carry session IDs. Listeners are ready before startup; completion received before the start response remains authoritative. Delayed mount status cannot overwrite a newer command. Failed commands reconcile backend status without hiding an existing run.

## Runner input wire shapes

`derivePotionRun` and `deriveSkillRun` in `src/shared/run-validation.ts` are the sole conversion boundary. The Rust backend receives numbers, not input strings:

```ts
type PotionsRunConfig = {
  keys: Record<"q" | "w" | "e" | "r", boolean>
  delayMs: number
  repeatMode: "loop" | "count"
  repeatCount: number
}

type SkillsRunConfig = {
  holdRightClick: boolean
  steps: Array<
    | { type: "keydown" | "keyup"; key: string }
    | { type: "delay"; ms: number }
  >
  repeatMode: "loop" | "count"
  repeatCount: number
}
```

Disabled steps are removed before analysis and conversion. Playback speed scales converted delay copies. IDs and `disabled` never cross into the runner.

## Validation invariants

- Potion delay: finite whole milliseconds, 2-86400000.
- Skill delays: nonnegative whole milliseconds; effective delay after speed scaling cannot exceed 86400000.
- Concurrent channels must not share Q/W/E/R keys; native validation rejects overlap.
- Repeat count: 1–999999.
- Playback speed: clamped to 0.1–4×.
- Skills require at least one enabled KeyDown.
- Empty/unsupported enabled key steps block running.
- Enabled KeyDown without a later enabled KeyUp warns but does not block.
- Live editor and file-loaded hotkey runs must both use the shared derivations.
- A hotkey whose combo is open with unsaved edits runs the editor's version; any other combo runs from its file. Unsaved edits never enter the hotkey cache.

Shared conversion rejects malformed numeric inputs; Rust validates supported keys, counts, delay bounds, and channel overlap before replacing an existing run. Injector initialization failures reject startup; worker errors and panics clear the affected channel and emit `injection-failure`.

## localStorage

| Key | Value |
| --- | --- |
| `combo-macro-settings` | v3 hotkey persistence object |
| `combo-macro-last-path` | last successfully opened/saved path |
| `combo-macro-auto-load` | `"false"` disables automatic last-file loading |
| `combo-macro-combo-dir` | directory used to list combo JSON files |
| `combo-macro-always-on-top` | boolean string |
| `combo-macro-compact-corner` | `auto`, `top-right`, `top-left`, `bottom-right`, or `bottom-left` |
| `combo-macro-recent-files` | JSON string array, maximum eight |
| `combo-macro-auto-stop` | `{enabled,gameProcess,onFocusLoss}`; missing or unknown `onFocusLoss` loads as `"stop"` |
| `combo-macro-emergency-hotkey` | optional shortcut; absence means unset |
| `combo-macro-record-countdown` | integer seconds from 0–60 (0 = off), default 3 |
| `combo-macro-tutorial-seen` | `"1"` after dismissing the welcome dialog |

Hotkey preferences normalize field types, repair duplicate/missing IDs, filter cycle paths, and retain a fallback binding. Recent paths are filtered, deduplicated, and capped. New profiles start unbound; canonical duplicate shortcuts are rejected before native registration. Registration changes are serialized and roll back successful additions and removals on failure; rollback errors are surfaced.

## Coordinated-change checklist

- Command: Rust implementation and registration, invoke caller, mocks, hook test, command table.
- Event: emitter, listener, payload type, event test, cleanup/unlisten, event table.
- Runner wire type: shared derivation, exact-shape test, Rust serde type/test.
- Storage: loader fallback, writer, reset/migration behavior, persistence tests, storage table.
- Skill key: picker visibility, internal normalization, recorder name, Jitbit parser, Rust injector.
