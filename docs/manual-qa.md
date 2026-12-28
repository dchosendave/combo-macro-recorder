# Manual QA checklist

Use this checklist before a release or after changes to Windows integration, layout, timing, hotkeys, files, or security policy. Record OS version, display scaling, normal/elevated status, and build commit.

## Startup and files

- [ ] Open A, edit it, trigger profile B, then Save: verify A stays dirty and Save writes A while B remains unchanged.
- [ ] Alt+F4 and taskbar Close respect unsaved changes, as does the custom close button.
- [ ] Start Save/Open, then request New or another Open before completion; stale results must not change the current document.
- [ ] Fresh storage shows the welcome dialog once.
- [ ] Help can be reopened from the navigation bar without changing the current combo.
- [ ] New/Open/Save/Save As and recent files behave correctly.
- [ ] Unsaved changes prompt before destructive open/new/close actions.
- [ ] Editing shows the Unsaved badge; a successful save clears it and re-enables Save only after another edit.
- [ ] Second save creates a readable `.bak` containing the previous version.
- [ ] A damaged primary plus valid backup offers recovery; Cancel is non-destructive and Recover restores the primary.
- [ ] Auto-load succeeds for a valid last path and degrades safely for a missing/corrupt path.

## Potions and skills editor

- [ ] Minimum 700×560 window remains usable; resizing does not clip controls or card borders.
- [ ] The app shell never document-scrolls into blank space; only the macro list and intentionally overflowing tab content scroll.
- [ ] Flat tab layouts have no clipped dividers or unintended nested borders at minimum and default window sizes.
- [ ] Toasts appear as one small pill in the middle of the top bar; repeated saves show one "Saved", and the step list is never covered.
- [ ] Every Settings row shows its name and description on the left and its control on the right, vertically centered.
- [ ] Potions and Settings never show a horizontal scrollbar at minimum, default, or maximized window sizes.
- [ ] Each Q/W/E/R option toggles exactly once from either its card surface or the switch itself, including keyboard activation.
- [ ] Actions, inputs, menus, and dialogs use consistent soft rectangles; status badges, switches, and key chips remain pill-shaped.
- [ ] There is no Run skills switch; a combo with enabled KeyDown steps runs Skills, and one with no enabled steps runs Potions only. A file saved with Skills off now runs its steps.
- [ ] The dense List header remains visible while scrolling; Type, Value, and Actions columns stay aligned without clipping.
- [ ] The Skills list scrolls with the wheel, trackpad, and keyboard without showing a scrollbar track.
- [ ] The ⋯ menu switches KD/KU/DL and icon labels and keeps the choice after restart; Quick combo and Jitbit import open from it.
- [ ] Selecting a step swaps the add-step row for the selection bar without moving the list; ✕ or Escape restores it.
- [ ] Ctrl/Shift selection, Ctrl+A, Delete, Ctrl+D, block drag, and bulk delay operations work.
- [ ] Dragging from the row body reorders one or multiple selected steps; inputs, key pickers, and action buttons do not accidentally start a drag.
- [ ] Copy/cut/paste preserves order and assigns independent steps.
- [ ] Disabled steps appear muted, persist after reopen, and do not run.
- [ ] Disabling a matching KeyUp shows the unmatched-KeyDown warning.
- [ ] The Playback popover changes speed/repeat settings without resizing the editor; Reset returns to 1× and speed controls lock during a run.

## Recording

- [ ] Leave Skills during capture, return, and record again; no orphan capture remains.
- [ ] Emergency stop during the backend start acknowledgement prevents recording from becoming active afterward.
- [ ] 3/5/10/custom countdowns start at the configured duration; Off starts capture immediately.
- [ ] Escape, Cancel, and emergency stop cancel countdown without starting backend capture.
- [ ] Recording captures normal and rapid physical taps; follow [recorder-reliability.md](recorder-reliability.md).
- [ ] Stopping converts timestamps into correctly ordered Delay and key steps.
- [ ] Emergency stop during recording ends capture and leaves no stuck state.
- [ ] Recording numpad digits and F13–F24 replays the same keys (numpad, not top-row digits).
- [ ] Holding a key while recording starts does not add an orphan KeyUp step.

## Hotkeys and runner

- [ ] Set key on a combo row maps it as Toggle; releasing the key after assigning does not start the macro, and the next press does.
- [ ] While setting a key, pressing another combo's hotkey names its owner and starts nothing; Escape, switching windows, and emergency stop cancel.
- [ ] Clicking a combo name in Hotkeys opens it in Skills and the Editing badge follows it; with unsaved changes the discard prompt appears first, and Cancel keeps the edits.
- [ ] Set key on another combo opens it while staying on Hotkeys; with unsaved changes the open combo stays, a message names it, and the key is still set.
- [ ] Edit the open combo without saving and press its hotkey: the edits run and the Unsaved badge stays. Another combo's hotkey still runs its file.
- [ ] Assign hotkey in Skills works for a saved combo, saves an untitled combo first, and does nothing if that save is cancelled.
- [ ] The Hotkeys status is one small line; a combo without a key is not reported. The folder path shows as a monospace chip and truncates at 700 px.
- [ ] Older Stop, Cycle, editor, and duplicate hotkeys appear as extra rows, still run, and can be cleared.
- [ ] The compact bar names the running combo and its Stop key is one that really stops the run.
- [ ] Every skill row drags from its non-interactive surface; inputs and action buttons edit or activate without starting a drag.
- [ ] The game-process picker is wide enough to distinguish friendly names and executable names at the minimum window size.
- [ ] Release Hold before file loading/start acknowledgement completes; the macro must remain stopped.
- [ ] Switch profiles as focus auto-stop fires; an old monitor/event must not stop or hide the new run.
- [ ] Expand a running macro and Reset; backend and frontend both become stopped.
- [ ] Duplicate profile/emergency shortcuts are rejected.
- [ ] Hotkey health reports registration success/failure, conflicts, missing cycle assignments, and unavailable combo files.
- [ ] Toggle starts and stops.
- [ ] Hold starts on press and stops on release; releasing an old profile does not stop a newer profile.
- [ ] Start only ignores repeats; Stop only stops any current run.
- [ ] Cycle wraps and skips unavailable files with a warning.
- [ ] Edit an assigned combo file in a text editor; the next hotkey press runs the edited version. Deleting it reports a load error.
- [ ] A rejected profile switch (for example, a combo with a Q/W/E/R overlap) leaves the old profile running, and its hotkey still stops it.
- [ ] A skill combo with no delays repeats without lagging the desktop or game.
- [ ] Stopping a run while physically holding a key that is not in the combo does not release that key.
- [ ] Rapid start/stop/profile switching never mixes two combos.
- [ ] Repeat N stops at the requested count.
- [ ] Header stop outcomes correctly distinguish manual, emergency, Repeat complete, focus lost, profile switch, and start failure.
- [ ] Emergency stop stops both channels and recording.
- [ ] Emergency stop still stops playback while the editor window is busy (e.g. a native file dialog is open).
- [ ] Launching the app a second time focuses the first window; no second instance or duplicate hotkeys appear.
- [ ] The disabled Run button's tooltip names the reason (no channel, no potion key, invalid delay, shared Q/W/E/R key).

## Compact mode and visualization

- [ ] Stop immediately after Start and run very short Repeat-N combos; late compact entry must not leave a stopped overlay.
- [ ] Repeat enter/exit at 125%, 150%, and 200% scaling; the original physical window size must remain unchanged.
- [ ] Confirm compact mode in every configured corner and `auto`.
- [ ] Compact mode reports separate Potion and Skill cycle counts when either or both channels run.
- [ ] Compact bar is square-cornered and fully visible; it stays above other windows only when Always on top is on.
- [ ] Starting from a hotkey while minimized keeps the app minimized; restoring it shows the editor at its previous size.
- [ ] Expand Editor restores the window while playback continues.
- [ ] Active enabled step highlights and auto-scrolls in the step list.
- [ ] Stopping clears progress and restores position, size, resize constraints, corner style, and the saved always-on-top setting.

## Game integration

- [ ] Injected keys reach a normal game process.
- [ ] When the game is elevated, behavior is correct after elevating the recorder too.
- [ ] Hold-right-click releases on manual stop, Repeat-N, focus auto-stop, and normal app exit.
- [ ] Auto-stop sends nothing (Waiting for game) until the game has first been focused, ignores a transient loss, and stops after sustained loss.
- [ ] Pause & resume: pressing Run in the editor sends nothing until the game is focused; Alt+Tab away pauses within ~0.1 s with no stuck keys or right-click; returning resumes; header/compact bar show Waiting for game and elapsed time freezes.
- [ ] Pause & resume with a long skill delay or potion hold: switching away cuts the hold short and the cycle restarts cleanly on return.
- [ ] With the game elevated and the app not, Settings shows the administrator warning and Run shows a warning toast; running both elevated clears it.

## Packaged security/build

- [ ] `npm run tauri build` creates MSI and NSIS artifacts.
- [ ] Packaged app starts with the configured CSP and no console CSP violations during normal workflows.
- [ ] Dialog, global-shortcut, and window operations work with the declared capabilities.
- [ ] No workflow attempts external network access.
- [ ] F5, Ctrl+R, Ctrl+P, Ctrl+F, and right-click outside text fields do nothing in the packaged app; right-click in inputs still offers copy/paste.
- [ ] Opening a non-`.json` file through a crafted recent path or profile reports an error instead of reading it.
