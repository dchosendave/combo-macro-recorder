# 0006 - Pause on focus loss

Date: 2026-10-19. Status: accepted.

## Context

The focus guard could only stop a run after a 750 ms grace period. Users who briefly switch away (chat, browser, voice app) had to restart manually, and during the grace period keys were typed into the other window. Starting from the editor's Run button also typed keys into the editor until the user switched to the game.

## Decision

Add `autoStop.onFocusLoss: "stop" | "pause"`. When the field is absent, Rust uses `stop`, which preserves older stored preferences and frontends. In pause mode:

- One shared `AppState.paused` flag is set before channels spawn, so a run injects nothing until the game is first focused.
- The monitor polls every 100 ms with no grace period and flips the flag under `switch_lock` with a generation check. Each transition emits `macro-paused`.
- Loops check the flag before each key and cut holds and delays short. They then release every guarded key and right-click, and restart the interrupted cycle from step 0 without counting it.
- `RunnerStatus` carries `paused`. Elapsed time excludes paused time.

The combo file format is unchanged. The action is an app preference stored under the existing `combo-macro-auto-stop` key.

## Consequences

Pausing never leaves keys held and never orphans a KeyUp. The cost is replaying the start of an interrupted skill cycle. Count-mode runs still complete exactly N full cycles. A brief focus steal causes a short pause instead of keystrokes in the wrong window. Stop mode keeps its grace-period behavior unchanged.
