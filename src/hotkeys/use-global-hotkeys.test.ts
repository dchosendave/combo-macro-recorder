import { describe, it, expect, vi, beforeEach } from "vitest"
import type { MutableRefObject } from "react"
import { act, renderHook } from "@testing-library/react"
import { invokeMock, toastMock, fireTauriEvent } from "@/test/tauri-utils"
import { useGlobalHotkeys } from "./use-global-hotkeys"
import { CAPTURE_TAKEN_EVENT, useShortcutCapture } from "./use-shortcut-capture"
import { codeToShortcut } from "@/shared/keycodes"
import { exportComboToString } from "@/combo-file/combo-io"
import { toRunnerInputs } from "@/runner/runner-inputs"
import type { CurrentCombo, HotkeyBinding } from "@/shared/types"

const COMBO_PATH = "C:\\combos\\a.json"
const COMBO_PATH_2 = "C:\\combos\\b.json"

const PROFILE_P1: HotkeyBinding = { id: "p1", name: "P1", hotkey: "Control+F5", comboPath: COMBO_PATH }
const PROFILE_P2: HotkeyBinding = { id: "p2", name: "P2", hotkey: "F6", comboPath: "" }

function combo(potionKey: string): CurrentCombo {
  return {
    potions: {
      enabled: true,
      keys: { q: potionKey === "q", w: false, e: false, r: false },
      customDelay: false,
      delayMs: "2",
      repeatMode: "loop",
      repeatCount: "1",
    },
    skills: {
      enabled: false,
      holdRightClick: false,
      steps: [],
      labelStyle: "abbreviation",
      repeatMode: "loop",
      repeatCount: "1",
    },
  }
}

const COMBO_1 = combo("q")
const COMBO_2 = combo("w")

type Deferred = { resolve: (value: string) => void; promise: Promise<string> }

const fireHotkey = (hotkeyId: string, state: "pressed" | "released" = "pressed") =>
  fireTauriEvent("macro-hotkey", { hotkeyId, state })

function deferredReads(): { reads: Deferred[]; mock: (cmd: string) => Promise<unknown> } {
  const reads: Deferred[] = []
  const mock = (cmd: string): Promise<unknown> => {
    if (cmd === "read_file") {
      let resolve!: (value: string) => void
      const promise = new Promise<string>((res) => {
        resolve = res
      })
      reads.push({ resolve, promise })
      return promise
    }
    return Promise.resolve(undefined)
  }
  return { reads, mock }
}

function renderHotkeys(initial?: Partial<Parameters<typeof useGlobalHotkeys>[0]>) {
  const ref: MutableRefObject<string | null> = { current: null }
  const spies = {
    toggleRunning: vi.fn(),
    startCurrentCombo: vi.fn().mockResolvedValue(true),
    startCombo: vi.fn(),
    stopAll: vi.fn(),
    applyCombo: vi.fn(),
  }
  // Mutate `props` between `rerender()` calls to simulate prop changes (the
  // render callback captures this object).
  const props = {
    hotkeys: [PROFILE_P1, PROFILE_P2],
    emergencyHotkey: "",
    onEmergencyStop: vi.fn(),
    ...spies,
    runningProfileIdRef: ref,
    ...initial,
  }
  const utils = renderHook(() => useGlobalHotkeys(props))
  return { ...utils, ...spies, ref, props }
}

beforeEach(() => {
  invokeMock.mockResolvedValue(undefined)
})

describe("useGlobalHotkeys", () => {
  it("stops a hold released before startup acknowledgement", async () => {
    const deferred = Promise.withResolvers<boolean>()
    const startCurrentCombo = vi.fn(() => deferred.promise)
    const { stopAll, ref } = renderHotkeys({ hotkeys: [{ ...PROFILE_P2, mode: "hold" }], startCurrentCombo })
    let press!: Promise<void>
    await act(async () => { press = fireHotkey("p2") })
    await act(async () => { await fireHotkey("p2", "released") })
    await act(async () => { deferred.resolve(true); await press })
    expect(stopAll).toHaveBeenCalledTimes(1)
    expect(ref.current).toBeNull()
  })

  it("cancels a hold released during file loading", async () => {
    const { reads, mock } = deferredReads()
    invokeMock.mockImplementation(mock)
    const { startCombo, ref } = renderHotkeys({ hotkeys: [{ ...PROFILE_P1, mode: "hold" }] })
    let press!: Promise<void>
    await act(async () => { press = fireHotkey("p1") })
    await act(async () => { await fireHotkey("p1", "released") })
    await act(async () => {
      for (const read of reads) read.resolve(exportComboToString(COMBO_1))
      await press
    })
    expect(startCombo).not.toHaveBeenCalled()
    expect(ref.current).toBeNull()
  })

  it("a live-combo toggle cancels an older file load", async () => {
    const { reads, mock } = deferredReads()
    invokeMock.mockImplementation(mock)
    const { startCombo, toggleRunning } = renderHotkeys()
    let press!: Promise<void>
    await act(async () => { press = fireHotkey("p1") })
    await act(async () => { await fireHotkey("p2") })
    await act(async () => { for (const read of reads) read.resolve(exportComboToString(COMBO_1)); await press })
    expect(startCombo).not.toHaveBeenCalled()
    expect(toggleRunning).toHaveBeenCalledTimes(1)
  })
  const setHotkeysCalls = () =>
    invokeMock.mock.calls.filter(([cmd]) => cmd === "set_hotkeys")

  it("registers shortcuts (debounced) with codeToShortcut applied", async () => {
    vi.useFakeTimers()
    const { rerender, props } = renderHotkeys()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50)
    })
    expect(setHotkeysCalls()).toHaveLength(1)
    expect(invokeMock).toHaveBeenCalledWith("set_hotkeys", {
      hotkeys: [
        { shortcut: codeToShortcut("Control+F5"), hotkeyId: "p1" },
        { shortcut: codeToShortcut("F6"), hotkeyId: "p2" },
      ],
    })

    // Rapid re-render with changed hotkeys → still exactly one registration
    // (the previous debounce timer was cleared).
    invokeMock.mockClear()
    props.hotkeys = [PROFILE_P2]
    rerender()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50)
    })
    expect(setHotkeysCalls()).toHaveLength(1)
    expect(invokeMock).toHaveBeenCalledWith("set_hotkeys", {
      hotkeys: [{ shortcut: "F6", hotkeyId: "p2" }],
    })
  })

  it("registers and handles an opt-in emergency shortcut", async () => {
    vi.useFakeTimers()
    const onEmergencyStop = vi.fn()
    renderHotkeys({ emergencyHotkey: "Control+Shift+F12", onEmergencyStop })
    await act(async () => { await vi.advanceTimersByTimeAsync(50) })

    expect(invokeMock).toHaveBeenCalledWith("set_hotkeys", {
      hotkeys: expect.arrayContaining([
        { shortcut: "Control+Shift+F12", hotkeyId: "__emergency_stop__" },
      ]),
    })

    await act(async () => {
      await fireHotkey("__emergency_stop__")
    })
    expect(onEmergencyStop).toHaveBeenCalledTimes(1)
  })

  it("warns when set_hotkeys rejects", async () => {
    vi.useFakeTimers()
    renderHotkeys()
    invokeMock.mockImplementation((cmd) =>
      cmd === "set_hotkeys" ? Promise.reject(new Error("denied")) : Promise.resolve(undefined),
    )
    await act(async () => {
      vi.advanceTimersByTime(50)
    })
    expect(toastMock.warning).toHaveBeenCalledWith("Failed to register global hotkeys")
  })

  it("preloads combo files on mount and caches the parsed content", async () => {
    invokeMock.mockImplementation((cmd) =>
      cmd === "read_file" ? Promise.resolve(exportComboToString(COMBO_1)) : Promise.resolve(undefined),
    )
    renderHotkeys()
    await act(async () => {})
    expect(invokeMock).toHaveBeenCalledWith("read_file", { path: COMBO_PATH })
  })

  it("toggles the live combo for profiles without a combo path", async () => {
    const { toggleRunning } = renderHotkeys()
    invokeMock.mockClear()
    await act(async () => {
      await fireHotkey("p2")
    })
    expect(toggleRunning).toHaveBeenCalledTimes(1)
    expect(invokeMock).not.toHaveBeenCalledWith("read_file", expect.anything())
  })

  it("starts a saved profile without replacing editor contents", async () => {
    const { applyCombo, startCombo, ref } = renderHotkeys()
    invokeMock.mockImplementation((cmd) =>
      cmd === "read_file" ? Promise.resolve(exportComboToString(COMBO_1)) : Promise.resolve(undefined),
    )
    await act(async () => {})
    await act(async () => {
      await fireHotkey("p1")
    })
    expect(applyCombo).not.toHaveBeenCalled()
    expect(ref.current).toBe("p1")
    expect(startCombo).toHaveBeenCalledWith(toRunnerInputs(COMBO_1))
  })

  it("stops the running profile instead of re-loading it", async () => {
    const { stopAll, ref } = renderHotkeys()
    invokeMock.mockImplementation((cmd) =>
      cmd === "read_file" ? Promise.resolve(exportComboToString(COMBO_1)) : Promise.resolve(undefined),
    )
    await act(async () => {})
    ref.current = "p1"
    invokeMock.mockClear()

    await act(async () => {
      await fireHotkey("p1")
    })
    expect(stopAll).toHaveBeenCalledTimes(1)
    expect(ref.current).toBeNull()
    expect(invokeMock).not.toHaveBeenCalledWith("read_file", expect.anything())
  })

  it("hold mode starts on press and stops that profile on release", async () => {
    const profile = { ...PROFILE_P2, mode: "hold" as const }
    const { startCurrentCombo, stopAll, ref } = renderHotkeys({ hotkeys: [profile] })

    await act(async () => { await fireHotkey("p2") })
    expect(startCurrentCombo).toHaveBeenCalledTimes(1)
    expect(ref.current).toBe("p2")

    await act(async () => { await fireHotkey("p2", "released") })
    expect(stopAll).toHaveBeenCalledTimes(1)
    expect(ref.current).toBeNull()
  })

  it("start-only ignores repeated presses while its profile is active", async () => {
    const profile = { ...PROFILE_P2, mode: "start" as const }
    const { startCurrentCombo } = renderHotkeys({ hotkeys: [profile] })
    await act(async () => { await fireHotkey("p2"); await fireHotkey("p2") })
    expect(startCurrentCombo).toHaveBeenCalledTimes(1)
  })

  it("stop-only stops any active profile without loading its combo", async () => {
    const profile = { ...PROFILE_P1, mode: "stop" as const }
    const { stopAll, startCombo, ref } = renderHotkeys({ hotkeys: [profile] })
    ref.current = "another-profile"
    invokeMock.mockClear()

    await act(async () => { await fireHotkey("p1") })
    expect(stopAll).toHaveBeenCalledTimes(1)
    expect(startCombo).not.toHaveBeenCalled()
    expect(invokeMock).not.toHaveBeenCalledWith("read_file", expect.anything())
    expect(ref.current).toBeNull()
  })

  it("cycle mode starts ordered combos and wraps to the beginning", async () => {
    const profile = { ...PROFILE_P1, mode: "cycle" as const, comboPaths: [COMBO_PATH, COMBO_PATH_2] }
    invokeMock.mockImplementation((cmd, args) => {
      if (cmd !== "read_file") return Promise.resolve(undefined)
      return Promise.resolve(exportComboToString((args as { path: string }).path === COMBO_PATH ? COMBO_1 : COMBO_2))
    })
    const { applyCombo, startCombo } = renderHotkeys({ hotkeys: [profile] })
    await act(async () => {})

    await act(async () => { await fireHotkey("p1"); await fireHotkey("p1"); await fireHotkey("p1") })

    expect(applyCombo).not.toHaveBeenCalled()
    expect(startCombo.mock.calls.map(([value]) => value)).toEqual([COMBO_1, COMBO_2, COMBO_1].map(toRunnerInputs))
    expect(startCombo).toHaveBeenCalledTimes(3)
  })

  it("cycle mode skips an unavailable combo", async () => {
    const profile = { ...PROFILE_P1, mode: "cycle" as const, comboPaths: [COMBO_PATH, COMBO_PATH_2] }
    invokeMock.mockImplementation((cmd, args) => {
      if (cmd !== "read_file") return Promise.resolve(undefined)
      return (args as { path: string }).path === COMBO_PATH
        ? Promise.reject(new Error("missing"))
        : Promise.resolve(exportComboToString(COMBO_2))
    })
    const { startCombo } = renderHotkeys({ hotkeys: [profile] })
    await act(async () => {})
    await act(async () => { await fireHotkey("p1") })

    expect(startCombo).toHaveBeenCalledWith(toRunnerInputs(COMBO_2))
    expect(toastMock.warning).toHaveBeenCalledWith("Skipped 1 unavailable combo")
  })

  it("last press wins when loads race", async () => {
    const { reads, mock } = deferredReads()
    invokeMock.mockImplementation(mock)

    const { applyCombo, startCombo } = renderHotkeys()
    await act(async () => {})
    // The mount preload consumed the first read.
    expect(reads.length).toBe(1)

    // Press 1 starts a slow load; press 2 (fast load) supersedes it.
    const press1 = fireHotkey("p1")
    expect(reads.length).toBe(2)
    const press2 = fireHotkey("p1")
    expect(reads.length).toBe(3)

    await act(async () => {
      reads[2].resolve(exportComboToString(COMBO_2))
      await press2
    })
    expect(startCombo).toHaveBeenCalledTimes(1)
    expect(startCombo).toHaveBeenCalledWith(toRunnerInputs(COMBO_2))
    expect(applyCombo).not.toHaveBeenCalled()

    // The stale press-1 load resolves later and must be discarded.
    await act(async () => {
      reads[1].resolve(exportComboToString(COMBO_1))
      await press1
    })
    expect(startCombo).toHaveBeenCalledTimes(1)
    expect(applyCombo).not.toHaveBeenCalled()

    await act(async () => {
      reads[0].resolve(exportComboToString(COMBO_1))
    })
  })

  it("serves subsequent presses from the cache without re-reading", async () => {
    invokeMock.mockImplementation((cmd) =>
      cmd === "read_file" ? Promise.resolve(exportComboToString(COMBO_1)) : Promise.resolve(undefined),
    )
    const { applyCombo, startCombo } = renderHotkeys()
    await act(async () => {})
    invokeMock.mockClear()

    await act(async () => {
      await fireHotkey("p1")
    })
    expect(invokeMock).not.toHaveBeenCalledWith("read_file", expect.anything())
    expect(applyCombo).not.toHaveBeenCalled()
    expect(startCombo).toHaveBeenCalledTimes(1)
  })

  it("clearCachedCombo forces the next press to re-read", async () => {
    invokeMock.mockImplementation((cmd) =>
      cmd === "read_file" ? Promise.resolve(exportComboToString(COMBO_1)) : Promise.resolve(undefined),
    )
    const { result, startCombo, ref } = renderHotkeys()
    await act(async () => {})
    await act(async () => {
      await fireHotkey("p1")
    })

    // Press 1 marked the profile running; reset so the next press loads again.
    ref.current = null
    invokeMock.mockClear()
    act(() => result.current.clearCachedCombo(COMBO_PATH))
    await act(async () => {
      await fireHotkey("p1")
    })
    expect(invokeMock).toHaveBeenCalledWith("read_file", { path: COMBO_PATH })
    expect(startCombo).toHaveBeenCalledTimes(2)
  })

  it("a stale preload resolving after a save never poisons the cache", async () => {
    // The file had hold-right-click ON; the user saved it OFF while the mount
    // preload read was still in flight.
    const stale: CurrentCombo = {
      ...COMBO_1,
      skills: {
        ...COMBO_1.skills,
        enabled: true,
        holdRightClick: true,
        steps: [{ id: "s1", type: "keydown", key: "1" }],
      },
    }
    const fresh: CurrentCombo = { ...stale, skills: { ...stale.skills, holdRightClick: false } }

    const { promise, resolve } = Promise.withResolvers<string>()
    let reads = 0
    invokeMock.mockImplementation((cmd) => {
      if (cmd === "read_file") {
        reads += 1
        // First read = the mount preload, held open; later reads are fresh.
        return reads === 1 ? promise : Promise.resolve(exportComboToString(fresh))
      }
      return Promise.resolve(undefined)
    })

    const { result, startCombo } = renderHotkeys()
    await act(async () => {}) // let the preload start its read

    // A save lands while the preload read is in flight → cache invalidated.
    act(() => result.current.clearCachedCombo(COMBO_PATH))

    // The preload's stale read resolves afterwards.
    await act(async () => {
      resolve(exportComboToString(stale))
    })

    // The press must apply the FRESH combo — never the stale preload snapshot.
    await act(async () => {
      await fireHotkey("p1")
    })
    expect(startCombo).toHaveBeenCalledWith(toRunnerInputs(fresh))
    expect(startCombo).not.toHaveBeenCalledWith(toRunnerInputs(stale))
  })

  it("re-reads a cached combo whose file changed outside the app", async () => {
    let stamp = "1:10"
    let content = exportComboToString(COMBO_1)
    invokeMock.mockImplementation((cmd) => {
      if (cmd === "combo_file_stamp") return Promise.resolve(stamp)
      if (cmd === "read_file") return Promise.resolve(content)
      return Promise.resolve(undefined)
    })
    const { startCombo, ref } = renderHotkeys()
    await act(async () => {}) // preload caches COMBO_1 with stamp 1:10

    await act(async () => { await fireHotkey("p1") })
    expect(startCombo).toHaveBeenLastCalledWith(toRunnerInputs(COMBO_1))

    ref.current = null
    stamp = "2:12"
    content = exportComboToString(COMBO_2)
    await act(async () => { await fireHotkey("p1") })
    expect(startCombo).toHaveBeenLastCalledWith(toRunnerInputs(COMBO_2))
  })

  it("does not run a cached combo whose file was deleted", async () => {
    let exists = true
    invokeMock.mockImplementation((cmd) => {
      if (cmd === "combo_file_stamp") return exists ? Promise.resolve("1:10") : Promise.reject(new Error("missing"))
      if (cmd === "read_file") return exists ? Promise.resolve(exportComboToString(COMBO_1)) : Promise.reject(new Error("missing"))
      return Promise.resolve(undefined)
    })
    const { startCombo } = renderHotkeys()
    await act(async () => {})
    exists = false
    await act(async () => { await fireHotkey("p1") })
    expect(startCombo).not.toHaveBeenCalled()
    expect(toastMock.error).toHaveBeenCalledWith("Failed to load P1")
  })

  it("keeps the running profile when a switch is rejected", async () => {
    invokeMock.mockImplementation((cmd) =>
      cmd === "read_file" ? Promise.resolve(exportComboToString(COMBO_1)) : Promise.resolve(undefined),
    )
    const { startCombo, ref } = renderHotkeys()
    startCombo.mockResolvedValue(false)
    await act(async () => {})
    ref.current = "other"

    await act(async () => { await fireHotkey("p1") })
    expect(startCombo).toHaveBeenCalledTimes(1)
    expect(ref.current).toBe("other")
  })

  it("restores the running profile when a start-mode switch fails to load", async () => {
    const profile = { ...PROFILE_P1, mode: "start" as const }
    invokeMock.mockImplementation((cmd) =>
      cmd === "read_file" ? Promise.reject(new Error("missing")) : Promise.resolve(undefined),
    )
    const { ref } = renderHotkeys({ hotkeys: [profile] })
    await act(async () => {})
    ref.current = "other"

    await act(async () => { await fireHotkey("p1") })
    expect(ref.current).toBe("other")
  })

  it("does not run a registered hotkey while a shortcut is being captured", async () => {
    const { toggleRunning } = renderHotkeys()
    await act(async () => {})
    const taken = vi.fn()
    window.addEventListener(CAPTURE_TAKEN_EVENT, taken)
    const capture = renderHook(() => useShortcutCapture({
      hotkeys: [PROFILE_P2], emergencyHotkey: "", ownerId: () => undefined, onCapture: vi.fn(),
    }))
    act(() => capture.result.current.start("x"))
    await act(async () => { await fireHotkey("p2") })
    expect(taken).toHaveBeenCalledTimes(1)
    expect(toggleRunning).not.toHaveBeenCalled()

    capture.unmount()
    window.removeEventListener(CAPTURE_TAKEN_EVENT, taken)
    await act(async () => { await fireHotkey("p2") })
    expect(toggleRunning).toHaveBeenCalledTimes(1)
  })

  it("reports a load failure with the profile name", async () => {
    renderHotkeys()
    invokeMock.mockImplementation((cmd) =>
      cmd === "read_file" ? Promise.reject(new Error("missing")) : Promise.resolve(undefined),
    )
    await act(async () => {})
    await act(async () => {
      await fireHotkey("p1")
    })
    expect(toastMock.error).toHaveBeenCalledWith("Failed to load P1")
  })
})
