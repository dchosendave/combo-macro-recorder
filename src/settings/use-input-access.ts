import { useCallback, useEffect, useRef, useState } from "react"
import { invoke } from "@tauri-apps/api/core"

/** Mirrors Rust `InputAccess`: whether Windows (UIPI) will drop injected input. */
export type InputAccess = {
  appElevated: boolean
  gameRunning: boolean
  /** `true` when the game is (or is likely) elevated; `null` when unknown. */
  gameElevated: boolean | null
  blocked: boolean
}

export const BLOCKED_INPUT_MESSAGE =
  "The game runs as administrator, so Windows blocks keys from this app. Restart Hamin Macro Recorder as administrator."

/** One-shot query; resolves `null` when the check itself fails. */
export async function checkInputAccess(gameProcess: string): Promise<InputAccess | null> {
  try {
    return await invoke<InputAccess>("check_input_access", { gameProcess })
  } catch {
    return null
  }
}

/**
 * Checks the configured game's integrity level against this app's. Re-checks
 * (debounced) when the process name changes and on `refresh`, e.g. after the
 * user launches the game.
 */
export function useInputAccess(gameProcess: string) {
  const [access, setAccess] = useState<InputAccess | null>(null)
  const seq = useRef(0)

  const refresh = useCallback(async () => {
    const request = ++seq.current
    const result = await checkInputAccess(gameProcess)
    if (request === seq.current) setAccess(result)
  }, [gameProcess])

  useEffect(() => {
    const timer = setTimeout(() => { void refresh() }, 250)
    return () => clearTimeout(timer)
  }, [refresh])

  return { access, refresh }
}
