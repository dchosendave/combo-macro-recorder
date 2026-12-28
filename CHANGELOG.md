# Changelog

All notable changes to Hamin Macro Recorder are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## Unreleased

### Changed

- Timeline view is now a consistently read-only playback visualization; all step creation and editing stays in List view.
- Releases are now prepared through an automated Release Please PR, with synchronized app versions, full CI verification, and Windows installers uploaded to a draft GitHub release.

### Added

- Pause & resume focus guard: runs wait for the game window before sending any key, pause instantly (releasing held keys and right-click) when another window comes to the front, and resume when the game returns. Choose Stop or Pause & resume in Settings → Automation.
- Administrator mismatch warning: Settings and Run warn when the selected game runs elevated and this app does not, since Windows silently blocks the keys.
- The disabled Run button explains why nothing can run, including Q/W/E/R keys shared by Potions and Skills.
- Launching the app again focuses the existing window instead of starting a competing second instance.
- First-run tutorial: the startup dialog now shows a 4-step "How it works" summary and appears only until dismissed (once), while the Skills tab (no combo file open) and Hotkeys tab (only the default binding) show contextual hints pointing at the next step.

### Fixed

- Emergency stop now halts playback natively, even while the editor is busy or unresponsive.
- Select menus show readable labels (for example "Top-right", "Start only", and combo file names) instead of raw values or full paths.
- Save As adds a missing `.json` extension.
- Remove the bundle-size warning by splitting vendor code into separate chunks.

### Security

- File commands accept only absolute paths with the expected extension (`.json` combos, `.mcr`/`.txt` Jitbit macros) and cap file size; recordings cap their event count.
- Remove unused WebView `global-shortcut` permissions; shortcuts are registered by Rust only.
- Disable WebView reload, print, find, devtools shortcuts, and the browser context menu in production builds.

- Report Potion and Skill cycles separately in compact mode instead of combining two independent counters.
- Load all tabs with the desktop app so the first tab switch no longer flashes a loading state.
- Present skill steps in a dense command grid with a sticky header and inline values while preserving selection and drag behavior.
- Consolidate Skills layout and step-label choices into one compact View menu.
- Hide the Skills list scrollbar while retaining wheel, trackpad, and keyboard scrolling.
- Keep the Skills editor visible when its channel is excluded from playback; the switch now controls execution only.
- Show hotkeys as sequentially numbered rows in one flat, divided list with always-visible shortcut, mode, combo, and status fields.
- Prevent the Potions and Settings tabs from showing spurious horizontal scrollbars.
- Let Q/W/E/R potion switches and their surrounding cards both toggle reliably without duplicate activation.
- Cancel pending Hold/recording starts, protect dirty documents across profile playback and native close, and serialize file operations.
- Reconcile runner sessions, focus stops, injection failures, Reset, and compact window restoration.
- Validate numeric inputs and overlapping channel keys, normalize preferences, roll back hotkey registration, and preserve numpad shortcuts.
- Validate Jitbit rows and UTF-16 input, report skipped keys, and recognize uppercase JSON file extensions.

- Combo-file settings saved while a hotkey preload read was still in flight could be reverted to the pre-save state on the next hotkey press (e.g. the "hold right mouse button" toggle coming back on after save/run/stop). A cache generation guard now re-reads instead of caching stale snapshots.

### Added

- Auto-stop on focus loss: when enabled (Settings → Auto-stop), the macro stops shortly after you switch away from the game window; a toast explains why. The game process is set from a searchable picker that shows friendly names (exe version resource / window title) plus the file name, or typed by hand.
- New Settings tab: Always on top, auto-load on startup, combo files directory, and compact-overlay corner moved out of Hotkeys, which now only manages hotkey bindings.
- The current file name in the top bar is now a dropdown listing every `.json` combo in the combo directory (the one configured in the Hotkeys tab); picking one opens it through the normal unsaved-changes flow.
- Compact desktop layout: static top navigation replaces the collapsible sidebar, file actions share one menu, and the window defaults to 860x620 with a 700x560 minimum.
- Flat, denser tabs: Skills prioritizes the step list and moves playback controls into a popover; Potions uses one QWER row; Hotkeys uses complete profile forms; Settings uses divided two-column sections and a wider process picker.
- Consistent desktop styling: content typography is normalized, general controls use soft rectangles, and pill shapes are reserved for status, switches, and key chips.
- Recent Combos dropdown (History button in the header) listing the last 8 opened/saved combo files, with click-to-reopen through the normal unsaved-changes flow and stale entries dropped on failed reads.
- Comprehensive automated test suite: frontend pure logic + all hooks (vitest + jsdom + `@testing-library/react`, 181 tests) and backend gaps (56 Rust tests, including the hotkey diff/rollback, channel stop semantics, and error paths).
- CI workflow (`.github/workflows/test.yml`) running `npm test` + `cargo test` on `windows-latest` for every push/PR.
- Document usage in the README (features, quick start, combo file format, troubleshooting).

### Fixed

- Combo file import degrading malformed `potions`/`skills` fields to defaults instead of leaking garbage or crashing.
- `set_hotkeys` partially mutating registered shortcuts when a registration failed; it now re-registers removed keys (best-effort rollback) and returns the error without changing state.

## [1.2.2](https://github.com/dchosendave/combo-macro-recorder/compare/v1.2.1...v1.2.2) (2026-12-28)


### Bug Fixes

* run unsaved edits when a hotkey starts the open combo ([#13](https://github.com/dchosendave/combo-macro-recorder/issues/13)) ([4bd534e](https://github.com/dchosendave/combo-macro-recorder/commit/4bd534e67242bf67f62222f0d535dd293427bec0))

## [1.2.1](https://github.com/dchosendave/combo-macro-recorder/compare/v1.2.0...v1.2.1) (2026-12-25)


### Bug Fixes

* let the close button close the window ([#11](https://github.com/dchosendave/combo-macro-recorder/issues/11)) ([61741db](https://github.com/dchosendave/combo-macro-recorder/commit/61741dbdbd6451be0ac94bd15a7b9be15a814b7c))

## [1.2.0](https://github.com/dchosendave/combo-macro-recorder/compare/v1.1.0...v1.2.0) (2026-12-25)


### Features

* simplify hotkey mapping and combo editing, fix input reliability ([#8](https://github.com/dchosendave/combo-macro-recorder/issues/8)) ([ad1a3b1](https://github.com/dchosendave/combo-macro-recorder/commit/ad1a3b1866fc051a63756f32bf3b07ba3d2afc3f))

## [1.1.0](https://github.com/dchosendave/combo-macro-recorder/compare/v1.0.13...v1.1.0) (2026-09-27)


### Features

* **compact-mode:** separate count for potions and skills ([01cc56f](https://github.com/dchosendave/combo-macro-recorder/commit/01cc56f2675685df0ae8ec2a514df35870d06274))
* improve UI density and runtime reliability ([#6](https://github.com/dchosendave/combo-macro-recorder/issues/6)) ([7ddacf8](https://github.com/dchosendave/combo-macro-recorder/commit/7ddacf8303ed1551148090cc103b4b0ae96b7aad))

## [1.0.13](https://github.com/dchosendave/combo-macro-recorder/compare/v1.0.12...v1.0.13) (2026-08-22)


### Bug Fixes

* **ci:** synchronize cargo lockfile in release prs ([f70a0e0](https://github.com/dchosendave/combo-macro-recorder/commit/f70a0e0ad9b77b0451a3b32483240918a11df0db))
* **ci:** synchronize cargo lockfile in release prs ([25a6aa6](https://github.com/dchosendave/combo-macro-recorder/commit/25a6aa67039399bb1ae3c208757bb8b275e92673))
* **ui:** make timeline view readonly ([c6b4cb9](https://github.com/dchosendave/combo-macro-recorder/commit/c6b4cb9e16b671a0c6d91190569fc62e351efc6b))
* **ui:** make timeline view readonly ([af7df07](https://github.com/dchosendave/combo-macro-recorder/commit/af7df07176b488892ad80b284da16c5740171c4c))

## [1.0.12](https://github.com/dchosendave/combo-macro-recorder/compare/v1.0.11...v1.0.12) (2026-08-22)


### Bug Fixes

* **ci:** automate and harden releases ([a6d7fe8](https://github.com/dchosendave/combo-macro-recorder/commit/a6d7fe82b56694dbdf5754b079be75cec57e4aa9))

## [1.0.7] - 2026-07-23

### Fixed

- Global hotkeys not triggering their combo reliably.

## [1.0.6] - 2026-07-22

### Fixed

- Jitbit macro import producing incorrect steps.

## [1.0.5] - 2026-07-18

### Changed

- UI/UX polish, including improved dark and light theme handling.

## [1.0.4] - 2026-07-18

### Added

- Live keyboard recording (capture keystrokes into the skill step list).
- Select-all / delete-all actions with confirmation dialog.

### Changed

- Internal source restructure (feature folders, kebab-case file names).

## [1.0.3] - 2026-07-18

### Fixed

- Release tags aligned with release names.

## [1.0.2] - 2026-07-18

### Added

- GitHub Actions workflow that builds the app and uploads a draft release on new `v*` tags.

## [1.0.0 / 1.0.1] - 2026-07-10 to 2026-07-18 (untagged)

Core app. This section is reconstructed from commit history and is approximate.

### Added

- Potion key macro (auto-press Q/W/E/R) with configurable delay and repeat counts.
- Skill combo builder with keydown/keyup/delay steps, scroll/drag reordering, and repeat-N mode.
- Multiple global hotkey profiles, each bound to a combo file (hotkey auto-naming).
- Combo files: new/open/save, auto-open the last saved combo on startup.
- Jitbit-compatible key timing and delays.
- Borderless window with custom title bar and final app branding.

### Changed

- Loop timing reworked (stable delays, no drift, immediate stop).
- Repeat counts match Jitbit/Razer Macro timing behavior.

<!--
Maintenance: Release Please maintains release sections and version bumps.
Merging its release PR creates the tag and draft release; the release workflow
builds and uploads installers. See docs/development-workflow.md for the normal
release path and emergency version-bump fallback.
-->
