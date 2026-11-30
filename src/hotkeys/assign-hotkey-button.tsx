import { Keyboard, X } from "lucide-react"
import { Button } from "@/shared/components/ui/button"
import { Kbd } from "@/shared/components/ui/kbd"
import { codeToLabel } from "@/shared/keycodes"
import { findComboBinding } from "@/hotkeys/hotkey-mapping"
import { useShortcutCapture } from "@/hotkeys/use-shortcut-capture"
import type { HotkeyBinding } from "@/shared/types"

export type AssignHotkeyProps = {
  path: string | null
  isDirty: boolean
  busy: boolean
  hotkeys: HotkeyBinding[]
  emergencyHotkey: string
  /** Saves the combo; resolves to its path, or `null` when cancelled or failed. */
  onSave: () => Promise<string | null>
  onAssign: (path: string, shortcut: string) => void
  onUnassign: (path: string) => void
}

/** Maps a shortcut to the open combo. An untitled combo is saved first, because hotkeys run files. */
export function AssignHotkeyButton({ path, isDirty, busy, hotkeys, emergencyHotkey, onSave, onAssign, onUnassign }: AssignHotkeyProps) {
  const { target, start, cancel } = useShortcutCapture({
    hotkeys,
    emergencyHotkey,
    ownerId: (file) => findComboBinding(hotkeys, file)?.id,
    onCapture: onAssign,
  })
  const binding = path ? findComboBinding(hotkeys, path) : undefined
  const handleClick = async () => {
    if (target !== null) {
      cancel()
      return
    }
    const file = path ?? await onSave()
    if (file) start(file)
  }
  const title = !path
    ? "Save this combo and give it a hotkey"
    : isDirty
      ? "The hotkey runs the last saved version. Save to include your changes."
      : "Set the hotkey that runs this combo"

  return (
    <div className="flex items-center">
      <Button
        size="sm"
        variant="outline"
        title={title}
        disabled={busy}
        className={`h-7 gap-1.5 text-xs ${target !== null ? "border-primary text-primary" : ""}`}
        onClick={() => { void handleClick() }}
      >
        <Keyboard className="size-3.5" />
        {target !== null
          ? "Press a key… (Esc)"
          : binding?.hotkey
            ? <Kbd>{codeToLabel(binding.hotkey)}</Kbd>
            : path ? "Assign hotkey" : "Save & assign hotkey"}
      </Button>
      {path && binding?.hotkey && target === null && (
        <Button size="icon" variant="ghost" className="size-7" aria-label="Clear hotkey" title="Clear hotkey" onClick={() => onUnassign(path)}>
          <X className="size-3.5" />
        </Button>
      )}
    </div>
  )
}
