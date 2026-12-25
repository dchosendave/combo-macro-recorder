import { AlertCircle, CheckCircle2, LoaderCircle } from "lucide-react"
import { useComboFiles } from "@/combo-file/use-combo-files"
import { ComboHotkeyList } from "@/hotkeys/combo-hotkey-list"
import { describeHotkeyIssues } from "@/hotkeys/hotkey-mapping"
import type { HotkeyRegistrationStatus } from "@/hotkeys/use-global-hotkeys"
import type { HotkeyBinding } from "@/shared/types"

type HotkeysTabProps = {
  hotkeys: HotkeyBinding[]
  emergencyHotkey: string
  registrationStatus?: HotkeyRegistrationStatus
  registrationError?: string | null
  unavailablePaths?: string[]
  currentFilePath: string | null
  /** A file operation is in flight, so another combo cannot be opened yet. */
  busy: boolean
  onEditCombo: (path: string) => void
  onAssignCombo: (path: string, shortcut: string) => void
  onUnassignCombo: (path: string) => void
  onUpdateHotkey: (id: string, hotkey: string) => void
}

export function HotkeysTab({
  hotkeys,
  emergencyHotkey,
  registrationStatus = "idle",
  registrationError = null,
  unavailablePaths = [],
  currentFilePath,
  busy,
  onEditCombo,
  onAssignCombo,
  onUnassignCombo,
  onUpdateHotkey,
}: HotkeysTabProps) {
  const folder = useComboFiles()
  const issues = describeHotkeyIssues(hotkeys, emergencyHotkey, unavailablePaths)
  const pending = registrationStatus === "pending"
  const failed = registrationStatus === "error"
  const message = pending
    ? "Registering hotkeys…"
    : failed
      ? registrationError ?? "Windows rejected one or more shortcuts."
      : issues.length > 0
        ? issues.join(" · ")
        : "Hotkeys ready"
  const warn = !pending && (failed || issues.length > 0)
  const Icon = pending ? LoaderCircle : warn ? AlertCircle : CheckCircle2

  return (
    <div className="flex h-full min-h-0 flex-col gap-1.5 overflow-hidden p-2 text-[13px] [&_button]:text-[13px] [&_input]:text-[13px]">
      <div
        role="status"
        title={message}
        className={`flex shrink-0 items-center gap-1.5 px-1 text-xs ${warn ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"}`}
      >
        <Icon className={`size-3.5 shrink-0 ${pending ? "animate-spin" : ""}`} />
        <span className="min-w-0 truncate">{message}</span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <ComboHotkeyList
          hotkeys={hotkeys}
          emergencyHotkey={emergencyHotkey}
          currentFilePath={currentFilePath}
          unavailablePaths={unavailablePaths}
          busy={busy}
          onEdit={onEditCombo}
          onAssign={onAssignCombo}
          onUnassign={onUnassignCombo}
          onUpdateHotkey={onUpdateHotkey}
          folder={folder}
        />
      </div>
    </div>
  )
}
