/**
 * Browser behaviors that make no sense in a desktop macro editor. Reload
 * (F5, Ctrl+R) would silently discard unsaved edits and runner UI state, and
 * print/find/history/devtools shortcuts expose WebView chrome. The default
 * context menu (Back/Reload/Inspect) is replaced by nothing except in text
 * fields, where cut/copy/paste stay available.
 */
const BLOCKED_PLAIN = new Set(["F5", "F7", "BrowserBack", "BrowserForward", "BrowserRefresh"])
const BLOCKED_CTRL = new Set(["r", "p", "f", "g", "j", "u", "h"])
const BLOCKED_CTRL_SHIFT = new Set(["r", "i", "j", "c", "p"])

type ShortcutLike = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">

export function isBrowserShortcut(event: ShortcutLike): boolean {
  const ctrl = event.ctrlKey || event.metaKey
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
  if (!ctrl && !event.altKey && BLOCKED_PLAIN.has(key)) return true
  if (event.altKey && !ctrl && (key === "ArrowLeft" || key === "ArrowRight")) return true
  if (ctrl && event.shiftKey && BLOCKED_CTRL_SHIFT.has(key)) return true
  if (ctrl && !event.shiftKey && !event.altKey && BLOCKED_CTRL.has(key)) return true
  return false
}

function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || target.closest("input, textarea, [contenteditable='true']") !== null
}

/** Installs the guards on `target`; returns a disposer. */
export function installWebviewGuards(target: Window = window): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (isBrowserShortcut(event)) event.preventDefault()
  }
  const onContextMenu = (event: MouseEvent) => {
    if (!isTextField(event.target)) event.preventDefault()
  }
  target.addEventListener("keydown", onKeyDown, true)
  target.addEventListener("contextmenu", onContextMenu)
  return () => {
    target.removeEventListener("keydown", onKeyDown, true)
    target.removeEventListener("contextmenu", onContextMenu)
  }
}
