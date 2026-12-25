import { useEffect, useMemo, useState, type ReactNode } from "react"
import { getCurrentWindow } from "@tauri-apps/api/window"
import { open } from "@tauri-apps/plugin-dialog"
import { FolderOpen, RefreshCw, ShieldAlert, X } from "lucide-react"
import { toast } from "sonner"
import { Label } from "@/shared/components/ui/label"
import { Switch } from "@/shared/components/ui/switch"
import { Button } from "@/shared/components/ui/button"
import { Kbd } from "@/shared/components/ui/kbd"
import { Input } from "@/shared/components/ui/input"
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/shared/components/ui/combobox"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/shared/components/ui/tooltip"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/components/ui/select"
import { useComboFiles } from "@/combo-file/use-combo-files"
import { useRunningProcesses } from "@/settings/use-running-processes"
import { BLOCKED_INPUT_MESSAGE, useInputAccess } from "@/settings/use-input-access"
import { codeToLabel, codeToShortcut } from "@/shared/keycodes"
import { bindingLabel } from "@/hotkeys/hotkey-mapping"
import { ALWAYS_ON_TOP_KEY, loadAlwaysOnTop } from "@/shared/persistence"
import type { AutoStopConfig, CompactCorner, HotkeyBinding } from "@/shared/types"
import { RECORD_COUNTDOWN_KEY, loadRecordCountdown } from "@/recorder/use-recorder"

const COMBO_DIR_KEY = "combo-macro-combo-dir"
const COUNTDOWN_PRESETS = ["0", "3", "5", "10"]
const CORNER_LABELS: Record<CompactCorner, string> = {
  auto: "Auto (nearest)",
  "top-right": "Top-right",
  "top-left": "Top-left",
  "bottom-right": "Bottom-right",
  "bottom-left": "Bottom-left",
}

type SettingsTabProps = {
  compactCorner: CompactCorner
  onSetCompactCorner: (corner: CompactCorner) => void
  autoStop: AutoStopConfig
  onSetAutoStop: (value: AutoStopConfig) => void
  emergencyHotkey: string
  onSetEmergencyHotkey: (value: string) => void
  profileHotkeys: HotkeyBinding[]
}

/** App-level preferences: always-on-top, startup auto-load, the combo files directory (shared with the top-bar file switcher), and the compact overlay corner. */
export function SettingsTab({ compactCorner, onSetCompactCorner, autoStop, onSetAutoStop, emergencyHotkey, onSetEmergencyHotkey, profileHotkeys }: SettingsTabProps) {
  const [capturingEmergency, setCapturingEmergency] = useState(false)
  const [recordCountdown, setRecordCountdown] = useState(() => String(loadRecordCountdown()))
  const countdownPreset = COUNTDOWN_PRESETS.includes(recordCountdown) ? recordCountdown : "custom"
  /** Presets may pick 0 (Off); a custom value is 1–60 seconds. */
  const updateRecordCountdown = (value: string, min = 1) => {
    const seconds = String(Math.min(60, Math.max(min, Math.round(Number(value)) || 0)))
    setRecordCountdown(seconds)
    localStorage.setItem(RECORD_COUNTDOWN_KEY, seconds)
  }
  const [alwaysOnTop, setAlwaysOnTop] = useState(loadAlwaysOnTop)
  const [autoLoad, setAutoLoad] = useState(() => {
    return localStorage.getItem("combo-macro-auto-load") !== "false"
  })
  const [comboDir, setComboDir] = useState(() => {
    return localStorage.getItem(COMBO_DIR_KEY) ?? ""
  })
  const { refreshComboFiles } = useComboFiles()
  const { processes, loading, refresh } = useRunningProcesses()
  const { access, refresh: refreshAccess } = useInputAccess(autoStop.gameProcess)

  useEffect(() => {
    if (!capturingEmergency) return
    const capture = (event: KeyboardEvent) => {
      event.preventDefault()
      if (event.key === "Escape") {
        setCapturingEmergency(false)
        return
      }
      if (["ControlLeft", "ControlRight", "AltLeft", "AltRight", "ShiftLeft", "ShiftRight", "MetaLeft", "MetaRight"].includes(event.code)) return
      const parts: string[] = []
      if (event.ctrlKey) parts.push("Control")
      if (event.altKey) parts.push("Alt")
      if (event.shiftKey) parts.push("Shift")
      if (event.metaKey) parts.push("Meta")
      parts.push(event.code)
      const shortcut = parts.join("+")
      const duplicate = profileHotkeys.find((profile) => codeToShortcut(profile.hotkey).toLowerCase() === codeToShortcut(shortcut).toLowerCase())
      if (duplicate) {
        toast.error(`Hotkey already used by ${bindingLabel(duplicate)}`)
        return
      }
      onSetEmergencyHotkey(shortcut)
      setCapturingEmergency(false)
    }
    window.addEventListener("keydown", capture)
    return () => window.removeEventListener("keydown", capture)
  }, [capturingEmergency, onSetEmergencyHotkey, profileHotkeys])

  // Search matches the exe name, window title, or friendly name — users type
  // what they recognize, not necessarily the file name.
  const [processQuery, setProcessQuery] = useState("")
  const filteredProcesses = useMemo(() => {
    const q = processQuery.trim().toLowerCase()
    if (!q) return undefined
    return processes
      .filter((p) =>
        [p.name, p.title, p.friendly].some((field) => field?.toLowerCase().includes(q)),
      )
      .map((p) => p.name)
  }, [processQuery, processes])

  const toggleAlwaysOnTop = async (v: boolean) => {
    try {
      await getCurrentWindow().setAlwaysOnTop(v)
      setAlwaysOnTop(v)
      localStorage.setItem(ALWAYS_ON_TOP_KEY, String(v))
    } catch (error) {
      toast.error(`Always on top failed: ${error}`)
    }
  }

  const toggleAutoLoad = (v: boolean) => {
    setAutoLoad(v)
    localStorage.setItem("combo-macro-auto-load", String(v))
  }

  const handleSetComboDir = async () => {
    const selected = await open({ directory: true, multiple: false })
    if (selected) {
      setComboDir(selected as string)
      localStorage.setItem(COMBO_DIR_KEY, selected as string)
      await refreshComboFiles()
    }
  }

  const focusLossNote = autoStop.onFocusLoss === "pause"
    ? "Pauses when you switch away, resumes when you return."
    : "Stops if another window stays in front for about a second."
  const countdownNote = recordCountdown === "0"
    ? "Starts at once. Click the game to switch; Alt+Tab records a Tab step."
    : "Time to switch to the game window."

  return (
    <div className="grid h-full min-h-0 min-w-0 grid-cols-2 content-start overflow-x-hidden overflow-y-auto p-2 text-[13px] [&_label]:text-[13px]">
      <section className="flex min-w-0 flex-col gap-3 pr-4">
        <SectionTitle>Window &amp; files</SectionTitle>
        <SettingRow id="always-on-top" label="Always on top" description="Keep the app above other windows.">
          <Switch id="always-on-top" checked={alwaysOnTop} onCheckedChange={toggleAlwaysOnTop} />
        </SettingRow>
        <SettingRow id="auto-load-last" label="Auto-load last combo" description="Reopen the last combo on startup.">
          <Switch id="auto-load-last" checked={autoLoad} onCheckedChange={toggleAutoLoad} />
        </SettingRow>
        <SettingRow
          label="Combo folder"
          description={comboDir
            ? <code className="block truncate rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground" title={comboDir}>{comboDir}</code>
            : "Not set"}
        >
          <div className="flex items-center gap-1">
            <IconButton label="Choose folder" onClick={handleSetComboDir}><FolderOpen className="size-3.5" /></IconButton>
            {comboDir && <IconButton label="Refresh file list" onClick={() => refreshComboFiles()}><RefreshCw className="size-3.5" /></IconButton>}
          </div>
        </SettingRow>
        <SettingRow label="Snap compact bar to" description="Corner the compact bar moves to.">
          <Select value={compactCorner} onValueChange={(v) => onSetCompactCorner(v as CompactCorner)}>
            <SelectTrigger size="sm" className="w-[150px]" aria-label="Snap compact to">
              <SelectValue>{(value: CompactCorner) => CORNER_LABELS[value] ?? value}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">Auto (nearest)</SelectItem>
              <SelectItem value="top-right">Top-right</SelectItem>
              <SelectItem value="top-left">Top-left</SelectItem>
              <SelectItem value="bottom-right">Bottom-right</SelectItem>
              <SelectItem value="bottom-left">Bottom-left</SelectItem>
            </SelectContent>
          </Select>
        </SettingRow>

        <SectionTitle divided>Recording</SectionTitle>
        <SettingRow label="Recording countdown" description={countdownNote}>
          <div className="flex items-center gap-1.5">
            {countdownPreset === "custom" && (
              <div className="flex items-center gap-1">
                <Input
                  type="number"
                  min={1}
                  max={60}
                  value={recordCountdown}
                  onChange={(event) => updateRecordCountdown(event.target.value)}
                  className="h-8 w-14"
                  aria-label="Custom recording countdown seconds"
                />
                <span className="text-xs text-muted-foreground">sec</span>
              </div>
            )}
            <Select value={countdownPreset} onValueChange={(value) => {
              if (!value) return
              if (value !== "custom") updateRecordCountdown(value, 0)
              else if (COUNTDOWN_PRESETS.includes(recordCountdown)) updateRecordCountdown("4")
            }}>
              <SelectTrigger size="sm" className="w-28" aria-label="Recording countdown">
                <SelectValue>{(value: string) => value === "custom" ? "Custom" : value === "0" ? "Off" : `${value} sec`}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="0">Off</SelectItem>
                <SelectItem value="3">3 sec</SelectItem>
                <SelectItem value="5">5 sec</SelectItem>
                <SelectItem value="10">10 sec</SelectItem>
                <SelectItem value="custom">Custom</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </SettingRow>
      </section>

      <section className="flex min-w-0 flex-col gap-3 border-l pl-4">
        <SectionTitle>Automation</SectionTitle>
        <SettingRow
          id="auto-stop"
          label="Guard game focus"
          description={autoStop.enabled && !autoStop.gameProcess.trim()
            ? <span className="text-amber-700 dark:text-amber-400">Pick the game process below to turn it on.</span>
            : "Never send keys to other windows."}
        >
          <Switch id="auto-stop" checked={autoStop.enabled} onCheckedChange={(v) => onSetAutoStop({ ...autoStop, enabled: v })} />
        </SettingRow>
        <SettingRow label="When focus is lost" description={focusLossNote} disabled={!autoStop.enabled}>
          <Select
            value={autoStop.onFocusLoss}
            onValueChange={(v) => onSetAutoStop({ ...autoStop, onFocusLoss: v === "pause" ? "pause" : "stop" })}
            disabled={!autoStop.enabled}
          >
            <SelectTrigger size="sm" className="w-[150px]" aria-label="When focus is lost">
              <SelectValue>{(value: string) => value === "pause" ? "Pause & resume" : "Stop macro"}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="stop">Stop macro</SelectItem>
              <SelectItem value="pause">Pause &amp; resume</SelectItem>
            </SelectContent>
          </Select>
        </SettingRow>

        <div className="flex flex-col gap-1.5">
          <RowText id="game-process" label="Game process" description="The game that must stay in front during playback." />
          <Combobox
            value={autoStop.gameProcess}
            filteredItems={filteredProcesses}
            onValueChange={(v) => onSetAutoStop({ ...autoStop, gameProcess: v ?? "" })}
            onInputValueChange={(v) => {
              setProcessQuery(v)
              onSetAutoStop({ ...autoStop, gameProcess: v })
            }}
            onOpenChange={(open) => {
              if (open) {
                setProcessQuery("")
                refresh()
              } else {
                void refreshAccess()
              }
            }}
            itemToStringLabel={(v) => v}
          >
            <ComboboxInput
              id="game-process"
              placeholder="Pick a process…"
              showClear
              className="w-full text-[13px]"
            />
            <ComboboxContent className="w-[360px] max-w-[calc(100vw-32px)] rounded-xl">
              <ComboboxList>
                {loading || processes.length === 0 ? (
                  <ComboboxEmpty>{loading ? "Loading processes…" : "No processes found"}</ComboboxEmpty>
                ) : (
                  <>
                    {processes.map((p) => {
                      const primary = p.friendly ?? p.title ?? p.name
                      return (
                        <ComboboxItem key={p.pid} value={p.name} className="flex-col items-start gap-0.5 rounded-lg py-2 text-[13px]">
                          <span className="w-full truncate">{primary}</span>
                          {primary !== p.name && (
                            <span className="w-full truncate text-[11px] font-normal text-muted-foreground">
                              {p.name}
                            </span>
                          )}
                        </ComboboxItem>
                      )
                    })}
                    <ComboboxEmpty>No matching processes</ComboboxEmpty>
                  </>
                )}
              </ComboboxList>
            </ComboboxContent>
          </Combobox>
          {access?.blocked ? (
            <p role="alert" className="flex items-start gap-1.5 rounded-md border border-destructive/40 bg-destructive/10 p-2 text-[11px] leading-4 text-destructive">
              <ShieldAlert className="mt-px size-3.5 shrink-0" />
              {BLOCKED_INPUT_MESSAGE}
            </p>
          ) : (
            <p className="flex items-center gap-1.5 text-[11px] leading-4 text-muted-foreground">
              <span>Running as {access?.appElevated ? "administrator" : "standard user"}</span>
              {autoStop.gameProcess.trim() && access && !access.gameRunning && <span>· game not running</span>}
              <Button size="xs" variant="ghost" className="ml-auto h-5 px-1.5 text-[11px]" onClick={() => { void refreshAccess() }}>Check</Button>
            </p>
          )}
        </div>
      </section>

      <section className="col-span-2 mt-4 flex flex-col gap-3 border-t pt-3">
        <SectionTitle>Safety</SectionTitle>
        <SettingRow label="Emergency stop" description="Stops macros and active recording.">
          <div className="flex items-center gap-1">
            {emergencyHotkey && (
              <Button size="icon" variant="ghost" className="size-7" aria-label="Clear emergency hotkey" onClick={() => onSetEmergencyHotkey("")}>
                <X className="size-3.5" />
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={() => setCapturingEmergency(true)}>
              {capturingEmergency ? "Press a key…" : emergencyHotkey ? <Kbd>{codeToLabel(emergencyHotkey)}</Kbd> : "Set hotkey"}
            </Button>
          </div>
        </SettingRow>
      </section>
    </div>
  )
}

function SectionTitle({ children, divided = false }: { children: ReactNode; divided?: boolean }) {
  return <h2 className={`text-[13px] font-semibold ${divided ? "mt-1 border-t pt-3" : ""}`}>{children}</h2>
}

/** Name with a one-line explanation underneath; every setting uses this. */
function RowText({ id, label, description }: { id?: string; label: string; description?: ReactNode }) {
  return (
    <div className="min-w-0">
      <Label htmlFor={id} className="font-normal">{label}</Label>
      {description && <div className="mt-0.5 text-[11px] leading-4 text-muted-foreground">{description}</div>}
    </div>
  )
}

/** Text on the left, control on the right, vertically centered. */
function SettingRow({ id, label, description, disabled = false, children }: {
  id?: string
  label: string
  description?: ReactNode
  disabled?: boolean
  children: ReactNode
}) {
  return (
    <div className={`flex min-h-9 items-center justify-between gap-4 ${disabled ? "opacity-60" : ""}`}>
      <RowText id={id} label={label} description={description} />
      <div className="shrink-0">{children}</div>
    </div>
  )
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button size="icon" variant="outline" className="size-7" aria-label={label} onClick={onClick}>{children}</Button>} />
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
