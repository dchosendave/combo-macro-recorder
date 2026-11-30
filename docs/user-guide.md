# User guide

Hamin Macro Recorder builds and runs potion and skill-key sequences. Real global hotkeys, recording, and injected input are Windows features.

## Start a combo

On first launch, open an existing JSON combo, create an untitled combo, or skip the welcome screen. The app opens on the **Skills** tab so you can add or record a combo right away; Potions, Hotkeys, and Settings follow it in the navigation bar. The Help button at the right of the navigation bar reopens a non-destructive feature guide at any time.

The header keeps Run/Stop visible and groups New, Open, Save, Save As, and recent files under **File**. An **Unsaved** badge means the editor differs from the last opened or saved version.

## Potions

In **Potions**:

1. Enable the potion channel.
2. Select any of Q, W, E, and R.
3. Optionally set a custom hold duration. Use whole milliseconds from 2 to 86400000.
4. Choose Loop or Repeat N.

## Skills

In **Skills**, the List view is editable right away. A combo can contain:

- KeyDown — press and hold a key.
- KeyUp — release a key.
- Delay — wait for a number of milliseconds.

The picker exposes letters, numbers, common keys, and F1–F12. Imported and previously saved punctuation, numpad keys, and F13–F24 remain supported internally.

Unsupported or empty keys block Run. A KeyDown without a later matching KeyUp shows a warning but remains runnable because intentional holds are valid.

The Skills editor is always available. **Run skills** only includes or excludes the configured channel from playback; turning it off never hides or deletes its steps.

### List and Timeline views

List view is the step editor. Timeline view is a read-only visualization of cumulative timing and proportional delay blocks; switch back to List view to add, select, reorder, or change steps.

- Click selects one step.
- Ctrl-click toggles individual steps.
- Shift-click selects a range from the selection anchor.
- Ctrl+A selects all steps.
- Delete removes selected steps.
- Ctrl+D duplicates the selected block.
- Ctrl+C, Ctrl+X, and Ctrl+V copy, cut, and paste steps inside the application.
- Ctrl+Up and Ctrl+Down move the selected block.

Drag anywhere on a row's non-interactive surface to reorder it. Inputs, key pickers, and action buttons remain reserved for editing. Dragging one row in a multi-selection moves the selected rows together.

List view uses a dense command grid with fixed Type, Value, and Actions columns. The header stays visible while the rows scroll; key and delay values remain editable inline. The compact **View** menu switches between List and Timeline and chooses text or icon step labels.

The compact selection bar opens an inspector where you can duplicate, copy, cut, paste, delete, enable/disable, or adjust selected delays. Pasted and duplicated steps receive new identities.

Timeline controls jump to the start, active step, or end; zoom in/out; or fit the whole cycle. **Follow** keeps the active playback step visible. Turn Follow off while inspecting another part of a running timeline. The green playhead marks the currently executing enabled step.

Disabled steps stay in the file and editor but are skipped during validation, duration calculation, and playback. Disabling a release may create the existing unmatched-KeyDown warning.

### Playback speed

Open **Playback** in the Skills toolbar to change speed, repeat mode, or repeat count. Drag the speed slider from 0.1× to 4× in 0.05× increments. The live readout and authored/effective cycle durations update as you drag; Reset returns to 1×. Playback scales copies of delay values sent to the runner and never rewrites saved step delays. Speed is locked during a run because that run keeps the value it started with.

### Recording

Record captures supported keyboard transitions system-wide. Before capture, the configurable countdown gives time to focus the game. Settings offers 3, 5, 10, or a custom 1–60 seconds. Escape, Cancel, or the emergency-stop shortcut cancels a pending countdown.

Stopping recording converts timestamp differences into Delay steps. Modifier keys such as Shift, Ctrl, and Alt are intentionally not recorded. Numpad keys and F1–F24 are recorded and replay as themselves. A very long recording stops capturing new presses after 20,000 events and shows a warning; every captured press keeps its release.

## Save and recovery

Save writes JSON atomically: the app syncs a sibling temporary file and replaces the primary file. Once a file already exists, its previous contents are retained as `<file>.bak`. Save does not validate those previous contents; the backup is not guaranteed to be valid if the primary was already damaged.

If opening the primary file fails and the backup is valid, the app offers recovery. Confirming recovery replaces the damaged primary while retaining a usable backup. Cancel leaves files unchanged.

## Hotkeys

The Hotkeys tab lists every combo in your combo folder, plus the open combo and any mapped combo stored elsewhere. If no folder is set, use **Choose combo folder**.

To map a combo, click **Set key** beside it and press a shortcut; it is assigned as Toggle when you release the key. Escape cancels. The X clears it. While setting a key, existing hotkeys do not start macros, and a taken key names its current owner. You can also use **Assign hotkey** in the Skills toolbar for the open combo; an untitled combo is saved first. A hotkey always runs the last saved version. Letters, digits, Space, and Enter without a modifier show a warning because Windows no longer passes them to the game while assigned.

**Advanced** holds every hotkey with its full settings. Each has a shortcut, run mode, and combo-file assignment:

- **Toggle** — start when stopped; stop when running.
- **Hold** — run while the shortcut is held; releasing stops only that profile’s run.
- **Start only** — starts but never stops.
- **Stop only** — stops the current macro.
- **Cycle** — advances through an ordered list of combo files and wraps.

Cycle mode skips unavailable files and warns. Under Advanced, hotkeys appear in one flat, divided list rather than separate cards; rows are numbered `Hotkey 1`, `Hotkey 2`, and so on, and show readiness, shortcut, run mode, and combo assignment without requiring selection. Shortcut editing checks profile and emergency-stop conflicts. The Hotkeys page reports registration progress/failure, conflicts, unavailable assigned files, and each profile's readiness. New profiles start without a shortcut. Numpad shortcuts remain distinct from top-row digits. Saved combos are re-read when their file changes, so edits made outside the app apply on the next press; a deleted file reports a load error. If a switch is rejected, the running profile keeps running and its hotkey still stops it.

## Running and stopping

Run validates the enabled channels and waits for backend confirmation. The window then enters a compact always-on-top bar, which reports potion and skill cycles separately because the channels run independently. Use its Expand Editor button to keep playback running while viewing the active List or Timeline step. Progress highlighting is visual-only and does not alter playback timing.

Stop from the compact bar, the configured hotkey mode, the main header, or the optional emergency-stop shortcut. Emergency stop is intentionally unset until configured in Settings. Once set, it stops playback natively even if the editor window is busy or unresponsive.

When nothing can run, hover the disabled Run button to see why (for example, no channel enabled, no potion key selected, an invalid delay, or a Q/W/E/R key used by both Potions and Skills).

After stopping, the header identifies the last outcome: manual, emergency, Repeat complete, focus lost, profile switched, start failed, or injection failed.

**Guard game focus** (Settings → Automation) watches a selected game process so keys are not typed into other windows. Choose what happens when the game loses focus:

- **Stop macro**: the run sends nothing until the game is focused (the header shows Waiting for game). After that, another window staying in front for about a second stops both channels.
- **Pause & resume**: the run starts paused and sends nothing until the game is in front, pauses within about 0.1 s when you switch away (releasing every held key and right-click), and resumes automatically when you return. An interrupted skill cycle restarts from its first step and is not counted toward Repeat N. The header and compact bar show **Waiting for game** while paused, and elapsed time excludes paused time.

In both modes, a moment with no foreground window (for example, showing the desktop) changes nothing.

If the selected game runs as administrator while this app does not, Windows silently blocks the injected keys. Settings shows a warning under the game picker, and starting a run shows the same warning.

Saved profiles run independently of the editor: triggering B while editing A leaves A's edits and save target intact. Playback highlighting applies only to runs started from the current editor. Hold release cancels pending startup as well as active playback. Leaving Skills cancels recording; emergency stop also cancels pending recorder startup.

New/Open/Save/recovery cannot overlap. Native close (including Alt+F4) asks before discarding edits and waits while a file operation is active. Reset stops the runner before clearing settings. Always-on-top is restored at application startup.

Repeat counts must be whole numbers; delays must be finite whole milliseconds, with a maximum effective delay of one day. A skill cycle always takes at least 10 ms, so a step list without delays repeats at most 100 times per second. Concurrent potion and skill channels cannot use the same Q/W/E/R keys; remove the overlap before starting. Jitbit import rejects malformed delay rows and warns about unsupported keyboard tokens.

## Settings

Settings contains:

- Compact-overlay corner.
- Auto-load last combo.
- Always on top.
- Recording countdown.
- Emergency-stop shortcut.
- Guard game focus, its game process, and the focus-loss action (stop or pause & resume).
- Combo directory used by file pickers.

Settings are grouped into flat **Window & files**, **Automation**, and **Safety** sections separated by dividers. The game-process picker is searchable and shows the recognizable application or window title above its executable name.

## Troubleshooting

- If injected keys do not reach an elevated game, run the recorder as administrator too. Windows UIPI blocks a lower-privilege process from injecting into a higher-privilege process. Settings → Automation reports whether the app runs as administrator and warns when the selected game is elevated.
- Launching the app a second time focuses the existing window instead of starting another instance, because two instances would compete for the same shortcuts and keys.
- Combo files must be `.json` files under 4 MB; Jitbit imports must be `.mcr` or `.txt` files under 8 MB. Save As adds `.json` when the name has no extension.
- If a hotkey fails to register, check profile and emergency-shortcut conflicts and shortcuts owned by other applications.
- If recording misses physical taps, use the procedure in [recorder-reliability.md](recorder-reliability.md) before changing polling behavior.
- On Wayland/Linux, global shortcuts and synthetic input may be blocked by the operating system. Validate real behavior on Windows.
