import { codeToLabel, codeToShortcut } from "@/shared/keycodes"
import type { HotkeyBinding } from "@/shared/types"

const normalizePath = (path: string) => path.replace(/\//g, "\\").toLowerCase()

/** Windows paths are case-insensitive and may use either separator. */
export const sameComboPath = (a: string, b: string) => normalizePath(a) === normalizePath(b)

export const comboName = (path: string) => (path.split(/[\\/]/).pop() ?? path).replace(/\.json$/i, "")

const isDirect = (binding: HotkeyBinding) =>
  binding.mode !== "stop" && binding.mode !== "cycle" && !!binding.comboPath

/** What a profile does, in words; profiles have no user-visible number. */
export function bindingLabel(binding: HotkeyBinding): string {
  if (binding.mode === "stop") return "Stop macro"
  if (binding.mode === "cycle") return "Cycle combos"
  return binding.comboPath ? comboName(binding.comboPath) : "Combo open in editor"
}

/** The profile that runs this combo directly (not Stop/Cycle); one with a shortcut wins. */
export function findComboBinding(hotkeys: HotkeyBinding[], path: string): HotkeyBinding | undefined {
  const matches = hotkeys.filter((binding) => isDirect(binding) && sameComboPath(binding.comboPath, path))
  return matches.find((binding) => binding.hotkey) ?? matches[0]
}

const sameShortcut = (a: string, b: string) => codeToShortcut(a).toLowerCase() === codeToShortcut(b).toLowerCase()

/** Why `shortcut` cannot be used by `excludeId`'s profile, or `null` when it is free. */
export function shortcutConflict(
  hotkeys: HotkeyBinding[],
  emergencyHotkey: string,
  shortcut: string,
  excludeId?: string,
): string | null {
  if (emergencyHotkey && sameShortcut(emergencyHotkey, shortcut)) return "Hotkey is reserved for emergency stop"
  const owner = hotkeys.find((item) => item.id !== excludeId && item.hotkey && sameShortcut(item.hotkey, shortcut))
  return owner ? `${codeToLabel(shortcut)} is already used by ${bindingLabel(owner)}` : null
}

/** Keys games use and macros inject; a global shortcut on one takes it from the game. */
export const isBareTypingKey = (shortcut: string) => /^(Key[A-Z]|Digit\d|Space|Enter)$/.test(shortcut)

/** Changes the combo's existing shortcut (keeping its mode), or adds a Toggle profile for it. */
export function assignComboHotkey(hotkeys: HotkeyBinding[], path: string, shortcut: string): HotkeyBinding[] {
  const existing = findComboBinding(hotkeys, path)
  if (existing) return hotkeys.map((item) => item === existing ? { ...item, hotkey: shortcut } : item)
  return [...hotkeys, {
    id: crypto.randomUUID(),
    name: comboName(path),
    hotkey: shortcut,
    comboPath: path,
    mode: "toggle",
    comboPaths: [],
  }]
}

/** Removes a plain Toggle mapping; customized profiles (and the last one) only lose their shortcut. */
export function unassignComboHotkey(hotkeys: HotkeyBinding[], path: string): HotkeyBinding[] {
  const existing = findComboBinding(hotkeys, path)
  if (!existing) return hotkeys
  if ((existing.mode ?? "toggle") === "toggle" && hotkeys.length > 1) return hotkeys.filter((item) => item !== existing)
  return hotkeys.map((item) => item === existing ? { ...item, hotkey: "" } : item)
}

export type ComboRow = { path: string; name: string; inFolder: boolean }

/** Folder combos first, then the open combo and mapped combos stored elsewhere. */
export function listComboRows(
  files: { name: string; path: string }[],
  hotkeys: HotkeyBinding[],
  currentPath: string | null,
): ComboRow[] {
  const rows: ComboRow[] = []
  const add = (path: string, inFolder: boolean) => {
    if (!rows.some((row) => sameComboPath(row.path, path))) rows.push({ path, name: comboName(path), inFolder })
  }
  for (const file of files) add(file.path, true)
  if (currentPath) add(currentPath, false)
  for (const item of hotkeys) if (isDirect(item)) add(item.comboPath, false)
  return rows
}

/**
 * Profiles that no combo row shows: Stop, Cycle, the live-editor hotkey, and
 * extra shortcuts for one combo. They are still registered with Windows, so
 * they must stay visible and clearable.
 */
export function listOtherBindings(hotkeys: HotkeyBinding[]): HotkeyBinding[] {
  return hotkeys.filter((item) => isDirect(item)
    ? item.hotkey !== "" && findComboBinding(hotkeys, item.comboPath) !== item
    : item.hotkey !== "" || item.mode === "stop" || item.mode === "cycle"
      || item === hotkeys.find((other) => !isDirect(other) && other.mode !== "stop" && other.mode !== "cycle"))
}

/** Problems with hotkeys that have a shortcut; a combo without one is simply unmapped. */
export function describeHotkeyIssues(
  hotkeys: HotkeyBinding[],
  emergencyHotkey: string,
  unavailablePaths: string[],
): string[] {
  const mapped = hotkeys.filter((item) => item.hotkey)
  return mapped.flatMap((item, index) => {
    const label = bindingLabel(item)
    if (emergencyHotkey && sameShortcut(item.hotkey, emergencyHotkey)) return [`${label}: key is used by emergency stop`]
    if (mapped.slice(0, index).some((other) => sameShortcut(other.hotkey, item.hotkey))) return [`${label}: duplicate key`]
    if (item.mode === "cycle") {
      const paths = item.comboPaths ?? []
      if (paths.length === 0) return [`${label}: no combos to cycle`]
      return paths.some((path) => unavailablePaths.includes(path)) ? [`${label}: a file is unavailable`] : []
    }
    return isDirect(item) && unavailablePaths.includes(item.comboPath) ? [`${label}: file unavailable`] : []
  })
}
