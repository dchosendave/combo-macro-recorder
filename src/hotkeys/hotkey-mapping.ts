import { codeToLabel, codeToShortcut } from "@/shared/keycodes"
import type { HotkeyBinding } from "@/shared/types"

const normalizePath = (path: string) => path.replace(/\//g, "\\").toLowerCase()

/** Windows paths are case-insensitive and may use either separator. */
export const sameComboPath = (a: string, b: string) => normalizePath(a) === normalizePath(b)

export const comboName = (path: string) => (path.split(/[\\/]/).pop() ?? path).replace(/\.json$/i, "")

const isDirect = (binding: HotkeyBinding) =>
  binding.mode !== "stop" && binding.mode !== "cycle" && !!binding.comboPath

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
  const index = hotkeys.findIndex((item) => item.id !== excludeId && item.hotkey && sameShortcut(item.hotkey, shortcut))
  if (index < 0) return null
  const owner = hotkeys[index]
  return `${codeToLabel(shortcut)} is already used by ${isDirect(owner) ? comboName(owner.comboPath) : `Hotkey ${index + 1}`}`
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
