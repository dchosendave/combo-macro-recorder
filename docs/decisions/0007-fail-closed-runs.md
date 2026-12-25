# 0007 - Fail-closed runs and a minimum skill cycle

Date: 2026-11-25. Status: accepted.

## Context

Three runner behaviors could send input the user did not intend:

- With the focus guard in stop mode, a run injected keys into whatever window was in front until the game had been focused once, including the editor itself.
- A skill step list with no (or only zero-ms) delays looped as fast as `SendInput` accepted, on a `THREAD_PRIORITY_HIGHEST` thread. That floods the game and can make the desktop unresponsive.
- `KeyReleaseGuard` released every key that appeared in the combo on cleanup and pause, including keys the run never pressed. Those stray key-ups could cancel keys the user was physically holding.

## Decision

- Every guarded run starts paused, in stop mode as well as pause mode. The monitor clears the flag on the first game sighting and emits `macro-paused {paused: false}`. Stop mode keeps its grace-period stop after that.
- A skills cycle lasts at least `MIN_CYCLE` (10 ms). Cycles that already take longer are unaffected, and saved delays are unchanged.
- `KeyReleaseGuard` tracks what the run currently holds and releases only that.

## Consequences

A stop-mode run started away from the game now shows Waiting for game instead of typing. A skill combo without delays repeats at most 100 times per second. Cleanup no longer sends key-ups for keys that are already up, so the injected sequence is exactly the authored one plus releases of interrupted holds. No combo format or preference changes are needed.
