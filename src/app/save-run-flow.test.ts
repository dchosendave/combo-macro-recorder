import { describe, it, expect, vi, beforeEach } from "vitest"
import { act, renderHook } from "@testing-library/react"
import { invokeMock, fireTauriEvent } from "@/test/tauri-utils"
import { exportComboToString } from "@/combo-file/combo-io"
import { defaultPotionConfig, defaultSkillConfig } from "@/shared/defaults"
import type { CurrentCombo, HotkeyBinding } from "@/shared/types"
import { useSettings } from "./use-settings"
import { sameComboPath } from "@/hotkeys/hotkey-mapping"
import { toRunnerInputs } from "@/runner/runner-inputs"
import { useComboFile } from "@/combo-file/use-combo-file"
import { useGlobalHotkeys } from "@/hotkeys/use-global-hotkeys"

const PATH = "C:\\combos\\a.json"
const AUTO_LOAD_KEY = "combo-macro-auto-load"
const LAST_PATH_KEY = "combo-macro-last-path"
const PROFILE: HotkeyBinding = { id: "p1", name: "P1", hotkey: "Control+F5", comboPath: PATH }

function comboWithHold(holdRightClick: boolean): CurrentCombo {
  return {
    potions: defaultPotionConfig(),
    skills: {
      ...defaultSkillConfig(),
      enabled: true,
      holdRightClick,
      steps: [{ id: "s1", type: "keydown", key: "1" }],
    },
  }
}

/** Wires the app's settings + combo-file + hotkey hooks together, with `onSave` invalidating the hotkey cache exactly as App.tsx does. */
function useAppFlow(profile = PROFILE, startCombo = vi.fn()) {
  const settings = useSettings()
  const runningProfileIdRef = { current: null as string | null }
  const unsavedRef = { current: (_path: string): CurrentCombo | null => null }
  const { clearCachedCombo } = useGlobalHotkeys({
    hotkeys: [profile],
    emergencyHotkey: "",
    onEmergencyStop: vi.fn(),
    toggleRunning: vi.fn(),
    startCurrentCombo: vi.fn(),
    startCombo,
    stopAll: vi.fn(),
    runningProfileIdRef,
    getUnsavedCombo: (path) => unsavedRef.current(path),
  })
  const comboFile = useComboFile({
    getCombo: () => settings.buildSettings().current,
    applyCombo: settings.applyCombo,
    onSave: (path) => clearCachedCombo(path),
  })
  unsavedRef.current = (path) =>
    comboFile.isDirty && comboFile.currentFilePath && sameComboPath(comboFile.currentFilePath, path)
      ? settings.buildSettings().current
      : null
  return { settings, comboFile }
}

/** Stateful disk mock: `read_file` serves the current disk content, `save_file` replaces it. */
function diskMock() {
  let disk = exportComboToString(comboWithHold(true))
  const mock = (cmd: string, args: unknown = {}) => {
    if (cmd === "read_file") return Promise.resolve(disk)
    if (cmd === "save_file" && typeof args === "object" && args !== null && "content" in args) {
      disk = String(args.content)
      return Promise.resolve(undefined)
    }
    return Promise.resolve(undefined)
  }
  return { mock, disk: () => disk }
}

beforeEach(() => {
  vi.useFakeTimers()
  invokeMock.mockResolvedValue(undefined)
})

describe("save → run → reload flow", () => {
  it("a saved holdRightClick=false survives auto-load, save, and a hotkey run", async () => {
    const { mock, disk } = diskMock()
    invokeMock.mockImplementation(mock)
    localStorage.setItem(AUTO_LOAD_KEY, "true")
    localStorage.setItem(LAST_PATH_KEY, PATH)

    const { result } = renderHook(() => useAppFlow())

    // Startup auto-loads the file → tabs show holdRightClick ON.
    await act(async () => {
      await result.current.comboFile.tryAutoLoad()
    })
    expect(result.current.settings.holdRightClick).toBe(true)

    // User disables it and saves.
    act(() => result.current.settings.setHoldRightClick(false))
    await act(async () => {
      await result.current.comboFile.saveFile()
    })
    expect(JSON.parse(disk()).skills.holdRightClick).toBe(false)

    // Hotkey press loads the file and reflects it in the tabs — must be OFF.
    await act(async () => {
      await fireTauriEvent("macro-hotkey", { hotkeyId: "p1", state: "pressed" })
    })
    expect(result.current.settings.holdRightClick).toBe(false)
  })
})

 it("keeps dirty file A and its save target while profile B executes", async () => {
  const pathB = "C:\\combos\\b.json"
  const profileB = { ...PROFILE, comboPath: pathB }
  const files = new Map([[PATH, exportComboToString(comboWithHold(true))], [pathB, exportComboToString(comboWithHold(true))]])
  invokeMock.mockImplementation(async (command, args) => {
    const input = args as { path: string; content: string }
    if (command === "read_file") return files.get(input.path)
    if (command === "save_file") files.set(input.path, input.content)
  })
  localStorage.setItem(LAST_PATH_KEY, PATH)
  const { result } = renderHook(() => useAppFlow(profileB))
  await act(async () => { await result.current.comboFile.tryAutoLoad() })
  act(() => result.current.settings.setHoldRightClick(false))
  expect(result.current.comboFile.isDirty).toBe(true)
  await act(async () => { await fireTauriEvent("macro-hotkey", { hotkeyId: "p1", state: "pressed" }) })
  expect(result.current.settings.holdRightClick).toBe(false)
  expect(result.current.comboFile.currentFilePath).toBe(PATH)
  expect(result.current.comboFile.isDirty).toBe(true)
  await act(async () => { await result.current.comboFile.saveFile() })
  expect(JSON.parse(files.get(PATH)!).skills.holdRightClick).toBe(false)
  expect(JSON.parse(files.get(pathB)!).skills.holdRightClick).toBe(true)
})

it("a hotkey runs the open combo's unsaved edits, and the file again once they are discarded", async () => {
  const { mock, disk } = diskMock()
  invokeMock.mockImplementation(mock)
  localStorage.setItem(LAST_PATH_KEY, PATH)
  const startCombo = vi.fn()
  const { result } = renderHook(() => useAppFlow(PROFILE, startCombo))
  await act(async () => { await result.current.comboFile.tryAutoLoad() })
  const press = () => act(async () => { await fireTauriEvent("macro-hotkey", { hotkeyId: "p1", state: "pressed" }) })

  act(() => result.current.settings.setHoldRightClick(false))
  await press()
  expect(startCombo).toHaveBeenLastCalledWith(toRunnerInputs(comboWithHold(false)))
  expect(JSON.parse(disk()).skills.holdRightClick).toBe(true)
  expect(result.current.comboFile.isDirty).toBe(true)

  // A second Toggle press would stop the run, so end it first.
  act(() => { window.dispatchEvent(new Event("macro-stop-requested")) })
  await act(async () => { await result.current.comboFile.openPath(PATH) })
  await press()
  expect(startCombo).toHaveBeenCalledTimes(2)
  expect(startCombo).toHaveBeenLastCalledWith(toRunnerInputs(comboWithHold(true)))
})

it("a hotkey for another combo ignores the editor's unsaved edits", async () => {
  const { mock } = diskMock()
  invokeMock.mockImplementation(mock)
  localStorage.setItem(LAST_PATH_KEY, PATH)
  const startCombo = vi.fn()
  const { result } = renderHook(() => useAppFlow({ ...PROFILE, comboPath: "C:\\combos\\b.json" }, startCombo))
  await act(async () => { await result.current.comboFile.tryAutoLoad() })
  act(() => result.current.settings.setHoldRightClick(false))
  await act(async () => { await fireTauriEvent("macro-hotkey", { hotkeyId: "p1", state: "pressed" }) })
  expect(startCombo).toHaveBeenLastCalledWith(toRunnerInputs(comboWithHold(true)))
})
