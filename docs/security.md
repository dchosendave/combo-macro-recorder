# Security model

Hamin Macro Recorder is a local desktop application with powerful global-input behavior. Its principal risks are unintended file access, excessive WebView privileges, stuck injected keys, shortcut collisions, and Windows privilege boundaries.

## Trust boundaries

- React/WebView owns editable UI state and requests native operations through explicit Tauri commands/plugins.
- Rust owns filesystem operations, global shortcut registration, recording, process enumeration, runner state, and input injection.
- Combo and Jitbit files are untrusted local input. Parsers must reject unsupported versions/commands or degrade malformed optional fields safely.
- The target game is external and may run at a higher integrity level.

## Content Security Policy

`src-tauri/tauri.conf.json` defines an explicit CSP. It defaults resources to the application origin, permits Tauri IPC endpoints, local asset/data fonts and images, inline styles required by the UI stack, and the Vite development endpoint. It does not grant arbitrary remote script or network origins.

When adding a resource:

1. Prefer bundling it locally.
2. Add the narrowest directive only if required.
3. Never add `unsafe-eval` without a documented security review.
4. Exercise the packaged app and inspect CSP violations.

## Tauri capabilities

`src-tauri/capabilities/default.json` scopes permissions to the main window. Current needs are native dialogs and the window operations used by the title bar/compact mode. Global shortcuts are registered only by Rust (`set_hotkeys`), so the WebView holds no `global-shortcut:*` permission. The unused opener plugin and permission were removed.

Production builds suppress WebView reload (F5/Ctrl+R), print, find, history, and devtools shortcuts and the page context menu outside text fields (`src/app/webview-guards.ts`), so an accidental reload cannot discard edits or runner state.

New plugins require all of:

- A concrete user-facing need.
- Minimal capability permissions.
- Frontend usage and error handling.
- Contract/security documentation.
- Removal when no longer used.

## Files

- Paths originate from native dialogs, configured combo directories, recent paths, or explicit hotkey profiles.
- Custom Rust file commands reject relative paths and unexpected extensions: combo commands accept only `.json`, Jitbit import only `.mcr`/`.txt`, and directory listing only absolute directories. Reads are size-capped (4 MiB combos, 8 MiB Jitbit) before allocation, and oversized saves are refused. This is not a dialog-granted allowlist (any absolute `.json` path is still writable), but a compromised WebView can no longer read arbitrary binaries or configuration, or overwrite executables, through these commands.
- Save is atomic and retains a previous sibling backup.
- Recovery requires confirmation and uses the known primary/backup pair.
- Jitbit import accepts text only and rejects unsupported mixed commands rather than silently executing them.
- Combo JSON is data; it is never evaluated as script.

Do not broaden commands into arbitrary shell execution or URL opening. Resolve and validate destructive targets before changing filesystem behavior.

## Global input and cleanup

Runner channels own atomic running flags and joinable threads. `KeyReleaseGuard` releases known keys and right-click on normal completion, cancellation, and Rust panic unwinding. App exit calls `stop_all_inner`. A hard process kill cannot run cleanup, which is why an independently configurable emergency shortcut remains valuable during normal operation.

Recording polls keyboard state but intentionally ignores modifier keys. Recorded input remains in memory until converted into editable steps; the app does not transmit it.

The emergency shortcut stops both channels natively in the global-shortcut handler before the WebView is notified, so it works even when the UI is stalled. Recording cancellation still goes through the WebView. A single-instance guard prevents a second copy from registering competing shortcuts or injecting duplicate input. Recorder lifecycle cancellation and session-filtered runner events are covered by regression tests; physical Windows behavior still requires the [manual QA matrix](manual-qa.md).

## Elevation

Windows UIPI prevents a normal-integrity recorder from injecting into an elevated game. The supported response is to run the recorder at the same integrity level—not to bypass UIPI. `check_input_access` only reads token elevation (`PROCESS_QUERY_LIMITED_INFORMATION` + `TOKEN_QUERY`) to warn about the mismatch; it never changes privileges. Elevation increases impact, so keep file/plugin capabilities narrow.

## Dependency and release review

Before release:

- Review `package.json`, Cargo dependencies, Tauri plugins, and declared permissions for unused entries.
- Run frontend/Rust tests and a Tauri build.
- Complete packaged checks in [manual-qa.md](manual-qa.md).
- Confirm no secrets, telemetry, remote URLs, or unexpected network requests were introduced.
- Document any new trust boundary or permission here.

CI runs `npm audit --audit-level=high` and RustSec auditing. The repository is MIT licensed; public Windows distribution still requires a separately obtained code-signing certificate to avoid unsigned-installer warnings.
