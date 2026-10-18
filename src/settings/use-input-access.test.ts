import { describe, it, expect, beforeEach, vi } from "vitest"
import { act, renderHook } from "@testing-library/react"
import { invokeMock } from "@/test/tauri-utils"
import { checkInputAccess, useInputAccess } from "./use-input-access"

const BLOCKED = { appElevated: false, gameRunning: true, gameElevated: true, blocked: true }

beforeEach(() => {
  invokeMock.mockResolvedValue(undefined)
})

describe("useInputAccess", () => {
  it("checks the configured game after a short debounce", async () => {
    vi.useFakeTimers()
    invokeMock.mockResolvedValue(BLOCKED)
    const { result } = renderHook(() => useInputAccess("main.exe"))
    expect(invokeMock).not.toHaveBeenCalled()
    await act(async () => { await vi.advanceTimersByTimeAsync(300) })
    expect(invokeMock).toHaveBeenCalledWith("check_input_access", { gameProcess: "main.exe" })
    expect(result.current.access).toEqual(BLOCKED)
  })

  it("ignores a stale result that resolves after a newer refresh", async () => {
    const first = Promise.withResolvers<unknown>()
    invokeMock.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ ...BLOCKED, blocked: false })
    const { result } = renderHook(() => useInputAccess("main.exe"))
    let stale!: Promise<void>
    act(() => { stale = result.current.refresh() })
    await act(async () => { await result.current.refresh() })
    await act(async () => { first.resolve(BLOCKED); await stale })
    expect(result.current.access?.blocked).toBe(false)
  })

  it("reports null when the native check fails", async () => {
    invokeMock.mockRejectedValueOnce(new Error("nope"))
    await expect(checkInputAccess("main.exe")).resolves.toBeNull()
  })
})
