import { beforeEach, describe, expect, it, vi } from "vitest"
import { act, renderHook } from "@testing-library/react"
import { invokeMock, toastMock } from "@/test/tauri-utils"
import { CAPTURE_TAKEN_EVENT, isCapturingShortcut, useShortcutCapture } from "./use-shortcut-capture"
import type { HotkeyBinding } from "@/shared/types"

const HOTKEYS: HotkeyBinding[] = [{ id: "a", name: "a", hotkey: "F6", comboPath: "C:\\a.json", mode: "toggle" }]

function setup(owner?: string) {
  const onCapture = vi.fn()
  const hook = renderHook(() => useShortcutCapture({
    hotkeys: HOTKEYS, emergencyHotkey: "F9", ownerId: () => owner, onCapture,
  }))
  act(() => hook.result.current.start("target"))
  return { ...hook, onCapture }
}

const key = (type: "keydown" | "keyup", init: KeyboardEventInit) =>
  act(() => { window.dispatchEvent(new KeyboardEvent(type, { cancelable: true, ...init })) })

beforeEach(() => { invokeMock.mockResolvedValue(undefined) })

describe("useShortcutCapture", () => {
  it("commits on release with modifiers, ignoring modifier-only and repeated keys", () => {
    const { onCapture, result } = setup()
    key("keydown", { code: "ControlLeft", key: "Control", ctrlKey: true })
    key("keydown", { code: "F8", key: "F8", ctrlKey: true, repeat: true })
    key("keyup", { code: "F8", key: "F8", ctrlKey: true })
    expect(onCapture).not.toHaveBeenCalled()
    key("keydown", { code: "Digit1", key: "1", ctrlKey: true })
    expect(onCapture).not.toHaveBeenCalled()
    key("keyup", { code: "Digit1", key: "1" })
    expect(onCapture).toHaveBeenCalledExactlyOnceWith("target", "Control+Digit1")
    expect(result.current.target).toBeNull()
    expect(isCapturingShortcut()).toBe(false)
  })

  it("keeps app shortcuts such as Ctrl+S from running while capturing", () => {
    const { unmount } = setup()
    const appShortcut = vi.fn()
    window.addEventListener("keydown", appShortcut)
    key("keydown", { code: "KeyS", key: "s", ctrlKey: true })
    window.removeEventListener("keydown", appShortcut)
    expect(appShortcut).not.toHaveBeenCalled()
    unmount()
  })

  it("rejects the emergency shortcut and keeps capturing", () => {
    const { onCapture, result, unmount } = setup()
    key("keydown", { code: "F9", key: "F9" })
    key("keyup", { code: "F9", key: "F9" })
    expect(onCapture).not.toHaveBeenCalled()
    expect(toastMock.error).toHaveBeenCalledWith("Hotkey is reserved for emergency stop")
    expect(result.current.target).toBe("target")
    unmount()
    expect(isCapturingShortcut()).toBe(false)
  })

  it("reports a registered shortcut that Windows swallowed", () => {
    const { onCapture, unmount } = setup()
    act(() => { window.dispatchEvent(new CustomEvent(CAPTURE_TAKEN_EVENT, { detail: "a" })) })
    expect(onCapture).not.toHaveBeenCalled()
    expect(toastMock.error).toHaveBeenCalledWith("F6 is already used by a")
    unmount()
  })

  it("accepts the profile's own current shortcut", () => {
    const { onCapture } = setup("a")
    act(() => { window.dispatchEvent(new CustomEvent(CAPTURE_TAKEN_EVENT, { detail: "a" })) })
    expect(onCapture).toHaveBeenCalledWith("target", "F6")
  })

  it.each(["blur", "macro-emergency-stop"])("cancels on %s", (event) => {
    const { result } = setup()
    act(() => { window.dispatchEvent(new Event(event)) })
    expect(result.current.target).toBeNull()
  })

  it("cancels on Escape", () => {
    const { result, onCapture } = setup()
    key("keydown", { code: "Escape", key: "Escape" })
    expect(result.current.target).toBeNull()
    expect(onCapture).not.toHaveBeenCalled()
  })

  it("warns when a bare typing key is taken from the game", () => {
    const { onCapture } = setup()
    key("keydown", { code: "Digit1", key: "1" })
    key("keyup", { code: "Digit1", key: "1" })
    expect(onCapture).toHaveBeenCalledWith("target", "Digit1")
    expect(toastMock.warning).toHaveBeenCalledTimes(1)
  })
})
