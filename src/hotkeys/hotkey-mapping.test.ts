import { describe, expect, it } from "vitest"
import {
  assignComboHotkey, findComboBinding, isBareTypingKey, listComboRows, shortcutConflict, unassignComboHotkey,
} from "./hotkey-mapping"
import type { HotkeyBinding } from "@/shared/types"

const A = "C:\\combos\\a.json"
const B = "C:\\combos\\b.json"
const live: HotkeyBinding = { id: "live", name: "Untitled", hotkey: "F5", comboPath: "", mode: "toggle" }
const hold: HotkeyBinding = { id: "hold", name: "a", hotkey: "F6", comboPath: A, mode: "hold" }

describe("hotkey mapping", () => {
  it("assigns a new combo as a Toggle profile without touching the live-editor hotkey", () => {
    const next = assignComboHotkey([live], A, "F7")
    expect(next[0]).toBe(live)
    expect(next[1]).toMatchObject({ name: "a", hotkey: "F7", comboPath: A, mode: "toggle" })
  })

  it("re-keys an existing profile and keeps its mode, ignoring path case and separators", () => {
    const next = assignComboHotkey([live, hold], "c:/COMBOS/A.json", "F8")
    expect(next).toEqual([live, { ...hold, hotkey: "F8" }])
  })

  it("never treats Stop or Cycle profiles as a combo's own hotkey", () => {
    const others: HotkeyBinding[] = [{ ...hold, mode: "stop" }, { ...hold, id: "c", mode: "cycle" }]
    expect(findComboBinding(others, A)).toBeUndefined()
    expect(assignComboHotkey(others, A, "F8")).toHaveLength(3)
  })

  it("prefers the profile that has a shortcut", () => {
    expect(findComboBinding([{ ...hold, id: "unset", hotkey: "" }, hold], A)?.id).toBe("hold")
  })

  it("clearing removes a Toggle mapping but keeps customized and last profiles", () => {
    const toggle: HotkeyBinding = { ...hold, id: "t", mode: "toggle" }
    expect(unassignComboHotkey([live, toggle], A)).toEqual([live])
    expect(unassignComboHotkey([live, hold], A)).toEqual([live, { ...hold, hotkey: "" }])
    expect(unassignComboHotkey([toggle], A)).toEqual([{ ...toggle, hotkey: "" }])
    expect(unassignComboHotkey([live], A)).toEqual([live])
  })

  it("names the owner of a taken shortcut and allows a profile its own", () => {
    expect(shortcutConflict([live, hold], "", "F6")).toBe("F6 is already used by a")
    expect(shortcutConflict([live, hold], "", "F5")).toBe("F5 is already used by Hotkey 1")
    expect(shortcutConflict([live, hold], "", "F6", "hold")).toBeNull()
    expect(shortcutConflict([live], "F9", "F9")).toBe("Hotkey is reserved for emergency stop")
    expect(shortcutConflict([{ ...live, hotkey: "" }], "", "F9")).toBeNull()
  })

  it("flags only unmodified typing keys", () => {
    expect(["KeyQ", "Digit1", "Space"].every(isBareTypingKey)).toBe(true)
    expect(["F5", "Control+Digit1", "Numpad1"].some(isBareTypingKey)).toBe(false)
  })

  it("lists folder combos, then the open and mapped combos elsewhere, without duplicates", () => {
    const rows = listComboRows([{ name: "a.json", path: A }], [live, hold, { ...hold, comboPath: B }], "D:\\new.json")
    expect(rows.map((row) => [row.name, row.inFolder])).toEqual([["a", true], ["new", false], ["b", false]])
  })
})
