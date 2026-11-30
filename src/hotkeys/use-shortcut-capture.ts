import { useCallback, useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { isBareTypingKey, shortcutConflict } from "@/hotkeys/hotkey-mapping"
import type { HotkeyBinding } from "@/shared/types"

/** Detail: id of the registered profile whose shortcut was pressed while capturing. */
export const CAPTURE_TAKEN_EVENT = "hotkey-capture-taken"

let activeCaptures = 0
/** While a shortcut is being captured, registered hotkeys must not start macros. */
export const isCapturingShortcut = () => activeCaptures > 0

type CaptureArgs = {
  hotkeys: HotkeyBinding[]
  emergencyHotkey: string
  /** Profile being edited, so its own shortcut is not reported as a conflict. */
  ownerId: (target: string) => string | undefined
  onCapture: (target: string, shortcut: string) => void
}

const MODIFIER_CODE = /^(Control|Alt|Shift|Meta)(Left|Right)$/

/**
 * Captures one shortcut for `target` (a combo path or profile id). It commits on
 * key release: registering a key that is still held would let its auto-repeat
 * start the macro immediately.
 */
export function useShortcutCapture(args: CaptureArgs) {
  const [target, setTarget] = useState<string | null>(null)
  const argsRef = useRef(args)
  argsRef.current = args
  const cancel = useCallback(() => setTarget(null), [])

  useEffect(() => {
    if (target === null) return
    activeCaptures += 1
    let pending: { code: string; shortcut: string } | null = null

    const accept = (shortcut: string) => {
      const { hotkeys, emergencyHotkey, ownerId, onCapture } = argsRef.current
      const conflict = shortcutConflict(hotkeys, emergencyHotkey, shortcut, ownerId(target))
      if (conflict) {
        toast.error(conflict)
        return
      }
      onCapture(target, shortcut)
      if (isBareTypingKey(shortcut)) {
        toast.warning("This key no longer reaches the game while assigned. Consider an F-key or a Ctrl combination.")
      }
      setTarget(null)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      // Keep app shortcuts such as Ctrl+S from also running.
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.repeat || MODIFIER_CODE.test(event.code)) return
      if (event.key === "Escape") {
        setTarget(null)
        return
      }
      const modifiers = [
        event.ctrlKey && "Control", event.altKey && "Alt", event.shiftKey && "Shift", event.metaKey && "Meta",
      ].filter(Boolean)
      pending = { code: event.code, shortcut: [...modifiers, event.code].join("+") }
    }
    const onKeyUp = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopImmediatePropagation()
      if (!pending || event.code !== pending.code) return
      const { shortcut } = pending
      pending = null
      accept(shortcut)
    }
    // Windows swallows registered shortcuts, so these arrive as hotkey events.
    const onTaken = (event: Event) => {
      const owner = argsRef.current.hotkeys.find((item) => item.id === (event as CustomEvent<string>).detail)
      if (owner) accept(owner.hotkey)
    }
    window.addEventListener("keydown", onKeyDown, true)
    window.addEventListener("keyup", onKeyUp, true)
    window.addEventListener("blur", cancel)
    window.addEventListener("macro-emergency-stop", cancel)
    window.addEventListener(CAPTURE_TAKEN_EVENT, onTaken)
    return () => {
      activeCaptures -= 1
      window.removeEventListener("keydown", onKeyDown, true)
      window.removeEventListener("keyup", onKeyUp, true)
      window.removeEventListener("blur", cancel)
      window.removeEventListener("macro-emergency-stop", cancel)
      window.removeEventListener(CAPTURE_TAKEN_EVENT, onTaken)
    }
  }, [target, cancel])

  return { target, start: setTarget as (target: string) => void, cancel }
}
