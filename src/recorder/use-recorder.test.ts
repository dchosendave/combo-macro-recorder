import { describe, it, expect, beforeEach, vi } from "vitest"
import { act, renderHook } from "@testing-library/react"
import { invokeMock, toastMock } from "@/test/tauri-utils"
import { RECORD_COUNTDOWN_KEY, loadRecordCountdown, useRecorder } from "./use-recorder"
import type { RecordedEvent } from "./events-to-steps"
import type { SkillStep } from "@/shared/types"

/** Strips generated ids so assertions pin the observable step shape only. */
function stripIds(steps: SkillStep[]) {
  return steps.map((s) =>
    s.type === "delay" ? { type: s.type, ms: s.ms } : { type: s.type, key: s.key },
  )
}

const EVENTS: RecordedEvent[] = [
  { timestampMs: 0, key: "A", action: "keydown" },
  { timestampMs: 120, key: "B", action: "keyup" },
]

beforeEach(() => {
  invokeMock.mockResolvedValue(undefined)
})

describe("useRecorder", () => {
  it("stops native capture on unmount", async () => {
    const hook = renderHook(() => useRecorder(0))
    await act(async () => { await hook.result.current.startRecording() })
    await act(async () => { hook.unmount() })
    expect(invokeMock).toHaveBeenCalledWith("stop_recording")
  })

  it("cancels a pending native start and ignores duplicate starts", async () => {
    const deferred = Promise.withResolvers<void>()
    invokeMock.mockImplementation((command) => command === "start_recording" ? deferred.promise : Promise.resolve({ events: [], truncated: false }))
    const { result } = renderHook(() => useRecorder(0))
    let start!: Promise<void>
    await act(async () => { start = result.current.startRecording(); void result.current.startRecording() })
    await act(async () => { window.dispatchEvent(new Event("macro-emergency-stop")) })
    await act(async () => { deferred.resolve(); await start })
    expect(result.current.isRecording).toBe(false)
    expect(invokeMock.mock.calls.filter(([command]) => command === "start_recording")).toHaveLength(1)
    expect(invokeMock).toHaveBeenCalledWith("stop_recording")
  })
  it("startRecording invokes start_recording and flips isRecording", async () => {
    const { result } = renderHook(() => useRecorder(0))

    await act(async () => {
      await result.current.startRecording()
    })

    expect(invokeMock).toHaveBeenCalledWith("start_recording")
    expect(result.current.isRecording).toBe(true)
    expect(toastMock.info).toHaveBeenCalledWith("Recording... press your combo, then click Stop")
  })

  it("startRecording reports failure and stays stopped when invoke rejects", async () => {
    const { result } = renderHook(() => useRecorder(0))
    invokeMock.mockRejectedValueOnce(new Error("boom"))

    await act(async () => {
      await result.current.startRecording()
    })

    expect(result.current.isRecording).toBe(false)
    expect(toastMock.error).toHaveBeenCalledWith("Failed to start recording: Error: boom")
  })

  it("stopRecording converts recorded events into steps", async () => {
    const { result } = renderHook(() => useRecorder(0))
    invokeMock.mockResolvedValueOnce({ events: EVENTS, truncated: false } as never)

    let steps: SkillStep[] | null = null
    await act(async () => {
      steps = await result.current.stopRecording()
    })

    expect(invokeMock).toHaveBeenCalledWith("stop_recording")
    expect(steps).not.toBeNull()
    expect(stripIds(steps!)).toEqual([
      { type: "keydown", key: "A" },
      { type: "delay", ms: "120" },
      { type: "keyup", key: "B" },
    ])
    expect(toastMock.success).toHaveBeenCalledWith("Recorded 3 steps")
    expect(result.current.isRecording).toBe(false)
  })

  it("stopRecording warns when the native event cap truncated the capture", async () => {
    const { result } = renderHook(() => useRecorder(0))
    invokeMock.mockResolvedValueOnce({ events: EVENTS, truncated: true } as never)

    let steps: SkillStep[] | null = null
    await act(async () => {
      steps = await result.current.stopRecording()
    })

    expect(steps).not.toBeNull()
    expect(toastMock.warning).toHaveBeenCalledWith("Recording hit the event limit; later key presses were not captured")
  })

  it("stopRecording with no events returns null and warns", async () => {
    const { result } = renderHook(() => useRecorder(0))
    invokeMock.mockResolvedValueOnce({ events: [], truncated: false } as never)

    let steps: SkillStep[] | null = null
    await act(async () => {
      steps = await result.current.stopRecording()
    })

    expect(steps).toBeNull()
    expect(toastMock.error).toHaveBeenCalledWith("No keys recorded")
    expect(result.current.isRecording).toBe(false)
  })

  it("stopRecording reports failure and returns null when invoke rejects", async () => {
    const { result } = renderHook(() => useRecorder(0))
    invokeMock.mockRejectedValueOnce(new Error("boom"))

    let steps: SkillStep[] | null = null
    await act(async () => {
      steps = await result.current.stopRecording()
    })

    expect(steps).toBeNull()
    expect(toastMock.error).toHaveBeenCalledWith("Failed to stop recording: Error: boom")
    expect(result.current.isRecording).toBe(false)
  })

  it("cancels an active recording on emergency stop", async () => {
    const { result } = renderHook(() => useRecorder(0))
    await act(async () => { await result.current.startRecording() })
    invokeMock.mockClear()

    await act(async () => { window.dispatchEvent(new Event("macro-emergency-stop")) })

    expect(result.current.isRecording).toBe(false)
    expect(invokeMock).toHaveBeenCalledWith("stop_recording")
  })

  it("starts immediately when the saved countdown is Off", async () => {
    localStorage.setItem(RECORD_COUNTDOWN_KEY, "0")
    expect(loadRecordCountdown()).toBe(0)
    const { result } = renderHook(() => useRecorder())
    await act(async () => { await result.current.startRecording() })
    expect(result.current.countdown).toBeNull()
    expect(invokeMock).toHaveBeenCalledWith("start_recording")
    for (const [saved, seconds] of [["-4", 0], ["99", 60], ["junk", 3]] as const) {
      localStorage.setItem(RECORD_COUNTDOWN_KEY, saved)
      expect(loadRecordCountdown()).toBe(seconds)
    }
    localStorage.removeItem(RECORD_COUNTDOWN_KEY)
    expect(loadRecordCountdown()).toBe(3)
  })

  it("counts down before invoking the backend and can be cancelled", async () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useRecorder(3))

    let start!: Promise<void>
    act(() => { start = result.current.startRecording() })
    expect(result.current.countdown).toBe(3)
    expect(invokeMock).not.toHaveBeenCalledWith("start_recording")

    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(result.current.countdown).toBe(2)
    act(() => result.current.cancelCountdown())
    await act(async () => { await start })

    expect(result.current.countdown).toBeNull()
    expect(result.current.isRecording).toBe(false)
    expect(invokeMock).not.toHaveBeenCalledWith("start_recording")
  })
})
