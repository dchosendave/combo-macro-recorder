import { useState, useEffect } from "react"
import { open } from "@tauri-apps/plugin-dialog"
import { AlertCircle, ArrowUp, ArrowDown, CheckCircle2, FileJson, LoaderCircle, Pencil, Plus, Trash2 } from "lucide-react"
import { Button } from "@/shared/components/ui/button"
import { Kbd } from "@/shared/components/ui/kbd"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/components/ui/select"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/shared/components/ui/tooltip"
import { codeToLabel, codeToShortcut } from "@/shared/keycodes"
import { useComboFiles } from "@/combo-file/use-combo-files"
import { toast } from "sonner"
import type { HotkeyBinding, HotkeyMode } from "@/shared/types"
import type { HotkeyRegistrationStatus } from "@/hotkeys/use-global-hotkeys"
import { Alert, AlertDescription, AlertTitle } from "@/shared/components/ui/alert"
import { Badge } from "@/shared/components/ui/badge"

const MODE_LABELS: Record<HotkeyMode, string> = {
  toggle: "Toggle",
  hold: "Hold",
  start: "Start only",
  stop: "Stop only",
  cycle: "Cycle combos",
}

type HotkeysTabProps = {
  hotkeys: HotkeyBinding[]
  emergencyHotkey: string
  registrationStatus?: HotkeyRegistrationStatus
  registrationError?: string | null
  unavailablePaths?: string[]
  onAddHotkey: () => void
  onDeleteHotkey: (id: string) => void
  onUpdateHotkey: (id: string, hotkey: string) => void
  onUpdatePath: (id: string, path: string) => void
  onUpdateMode: (id: string, mode: HotkeyMode) => void
  onUpdateCyclePaths: (id: string, paths: string[]) => void
  onMoveHotkeyUp: (id: string) => void
  onMoveHotkeyDown: (id: string) => void
}

export function HotkeysTab({
  hotkeys,
  emergencyHotkey,
  registrationStatus = "idle",
  registrationError = null,
  unavailablePaths = [],
  onAddHotkey,
  onDeleteHotkey,
  onUpdateHotkey,
  onUpdatePath,
  onUpdateMode,
  onUpdateCyclePaths,
  onMoveHotkeyUp,
  onMoveHotkeyDown,
}: HotkeysTabProps) {
  const [capturingId, setCapturingId] = useState<string | null>(null)
  const { comboFiles } = useComboFiles()
  const duplicateShortcuts = new Set(
    hotkeys.filter((profile, index) => profile.hotkey && hotkeys.findIndex((item) => item.hotkey === profile.hotkey) !== index).map((profile) => profile.hotkey),
  )
  const profileIssue = (binding: HotkeyBinding) => {
    if (!binding.hotkey) return "Shortcut unset"
    if (duplicateShortcuts.has(binding.hotkey)) return "Duplicate shortcut"
    if (emergencyHotkey && binding.hotkey === emergencyHotkey) return "Conflicts with emergency stop"
    const mode = binding.mode ?? "toggle"
    if (mode === "cycle") {
      const paths = binding.comboPaths ?? []
      if (paths.length === 0) return "No cycle combos"
      if (paths.some((path) => unavailablePaths.includes(path))) return "Combo unavailable"
    } else if (mode !== "stop" && binding.comboPath && unavailablePaths.includes(binding.comboPath)) {
      return "Combo unavailable"
    }
    return null
  }
  const issueCount = hotkeys.filter((binding) => profileIssue(binding)).length

  useEffect(() => {
    if (!capturingId) return

    const handler = (e: KeyboardEvent) => {
      e.preventDefault()
      if (e.key === "Escape") {
        setCapturingId(null)
        return
      }
      if (["ControlLeft", "ControlRight", "AltLeft", "AltRight", "ShiftLeft", "ShiftRight", "MetaLeft", "MetaRight"].includes(e.code)) {
        return
      }
      const parts: string[] = []
      if (e.ctrlKey) parts.push("Control")
      if (e.altKey) parts.push("Alt")
      if (e.shiftKey) parts.push("Shift")
      if (e.metaKey) parts.push("Meta")
      parts.push(e.code)
      const combo = parts.join("+")
      if (emergencyHotkey && codeToShortcut(combo).toLowerCase() === codeToShortcut(emergencyHotkey).toLowerCase()) {
        toast.error("Hotkey is reserved for emergency stop")
        return
      }
      const dup = hotkeys.find((h) => h.id !== capturingId && codeToShortcut(h.hotkey).toLowerCase() === codeToShortcut(combo).toLowerCase())
      if (dup) {
        toast.error(`Hotkey already used by Hotkey ${hotkeys.indexOf(dup) + 1}`)
        return
      }
      onUpdateHotkey(capturingId, combo)
      setCapturingId(null)
    }

    window.addEventListener("keydown", handler)
    return () => window.removeEventListener("keydown", handler)
  }, [capturingId, onUpdateHotkey, hotkeys, emergencyHotkey])

  const handleBrowse = async (bindingId: string) => {
    const path = await open({
      filters: [{ name: "JSON", extensions: ["json"] }],
      multiple: false,
    })
    if (path) {
      onUpdatePath(bindingId, path as string)
    }
  }

  const addCyclePath = (binding: HotkeyBinding, path: string) => {
    const paths = binding.comboPaths ?? []
    if (!paths.includes(path)) onUpdateCyclePaths(binding.id, [...paths, path])
  }

  const handleBrowseCycle = async (binding: HotkeyBinding) => {
    const path = await open({ filters: [{ name: "JSON", extensions: ["json"] }], multiple: false })
    if (path) addCyclePath(binding, path as string)
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 overflow-hidden p-2 text-[13px] [&_button]:text-[13px] [&_input]:text-[13px] [&_label]:text-[13px]">
        <Alert className={`shrink-0 py-2 ${registrationStatus === "error" || issueCount > 0 ? "border-amber-500/40 bg-amber-500/5" : "border-emerald-500/30 bg-emerald-500/5"}`}>
          {registrationStatus === "pending" ? <LoaderCircle className="animate-spin" /> : registrationStatus === "error" || issueCount > 0 ? <AlertCircle /> : <CheckCircle2 />}
          <AlertTitle>
            {registrationStatus === "pending"
              ? "Registering hotkeys"
              : registrationStatus === "error"
                ? "Global registration failed"
                : issueCount > 0
                  ? `${issueCount} profile ${issueCount === 1 ? "issue" : "issues"}`
                  : "Hotkeys ready"}
          </AlertTitle>
          <AlertDescription>
            {registrationStatus === "error"
              ? registrationError ?? "Windows rejected one or more shortcuts."
              : issueCount > 0
                ? "Review the status shown on each profile."
                : "Configured shortcuts are registered with Windows."}
          </AlertDescription>
        </Alert>
        <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border">
          {hotkeys.map((binding, index) => {
            const issue = profileIssue(binding)
            return (
            <div
              key={binding.id}
              className="flex flex-col gap-2 border-b px-3 py-2 last:border-b-0"
            >
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-sm font-semibold">Hotkey {index + 1}</span>
                <Badge variant={issue ? "destructive" : "outline"} className="shrink-0 text-[10px]">
                  {issue ?? "Ready"}
                </Badge>
              </div>

              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-3">
                <div className="flex min-w-0 flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">Shortcut</span>

                {capturingId === binding.id ? (
                  <Button type="button" size="sm" variant="outline" className="h-8 justify-between border-primary text-primary" onClick={() => setCapturingId(null)}>
                    <span className="animate-pulse">Press a shortcut…</span>
                    <span className="text-xs">Cancel</span>
                  </Button>
                ) : (
                  <Button type="button" size="sm" variant="outline" className="h-8 justify-between" onClick={() => setCapturingId(binding.id)}>
                    {binding.hotkey ? <Kbd>{codeToLabel(binding.hotkey)}</Kbd> : <span className="text-muted-foreground">Not set</span>}
                    <Pencil className="size-3 text-muted-foreground" />
                  </Button>
                )}
                </div>

                <div className="flex min-w-0 flex-col gap-1">
                <span className="text-xs font-medium text-muted-foreground">Run mode</span>
                <Select
                  value={binding.mode ?? "toggle"}
                  onValueChange={(mode) => mode && onUpdateMode(binding.id, mode as HotkeyMode)}
                >
                  <SelectTrigger size="sm" className="h-8 w-full border-border bg-background text-[13px]" aria-label="Run mode">
                    <SelectValue>{(value: HotkeyMode) => MODE_LABELS[value] ?? value}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="toggle">Toggle</SelectItem>
                    <SelectItem value="hold">Hold</SelectItem>
                    <SelectItem value="start">Start only</SelectItem>
                    <SelectItem value="stop">Stop only</SelectItem>
                    <SelectItem value="cycle">Cycle combos</SelectItem>
                  </SelectContent>
                </Select>
                </div>

                <div className="flex h-8 items-center gap-0.5 shrink-0">
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          size="icon"
                          variant="ghost"
                          className="size-6"
                          disabled={hotkeys.indexOf(binding) === 0}
                          aria-label="Move hotkey up"
                          onClick={(e) => {
                            e.stopPropagation()
                            onMoveHotkeyUp(binding.id)
                          }}
                        >
                          <ArrowUp className="size-3" />
                        </Button>
                      }
                    />
                    <TooltipContent>Move up</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          size="icon"
                          variant="ghost"
                          className="size-6"
                          disabled={hotkeys.indexOf(binding) === hotkeys.length - 1}
                          aria-label="Move hotkey down"
                          onClick={(e) => {
                            e.stopPropagation()
                            onMoveHotkeyDown(binding.id)
                          }}
                        >
                          <ArrowDown className="size-3" />
                        </Button>
                      }
                    />
                    <TooltipContent>Move down</TooltipContent>
                  </Tooltip>
                  {hotkeys.length > 1 && (
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            size="icon"
                            variant="ghost"
                            className="size-6"
                            aria-label="Delete hotkey"
                            onClick={(e) => {
                              e.stopPropagation()
                              onDeleteHotkey(binding.id)
                            }}
                          >
                            <Trash2 className="size-3" />
                          </Button>
                        }
                      />
                      <TooltipContent>Delete hotkey</TooltipContent>
                    </Tooltip>
                  )}
                </div>
              </div>

              {/* Row 2: File path + Browse / Dropdown */}
              {(binding.mode ?? "toggle") === "cycle" ? (
                <div className="flex flex-col gap-1.5 pl-0.5" onClick={(event) => event.stopPropagation()}>
                  <span className="text-xs font-medium text-muted-foreground">Combo sequence</span>
                  {(binding.comboPaths ?? []).map((path, index, paths) => (
                    <div key={path} className="flex items-center gap-1 rounded-md bg-muted/50 px-1.5 py-1">
                      <FileJson className="size-3 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate text-xs" title={path}>{path.split(/[\\/]/).pop()}</span>
                      <Button size="icon" variant="ghost" className="size-5" disabled={index === 0} aria-label="Move combo up" onClick={() => {
                        const next = [...paths]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; onUpdateCyclePaths(binding.id, next)
                      }}><ArrowUp className="size-3" /></Button>
                      <Button size="icon" variant="ghost" className="size-5" disabled={index === paths.length - 1} aria-label="Move combo down" onClick={() => {
                        const next = [...paths]; [next[index], next[index + 1]] = [next[index + 1], next[index]]; onUpdateCyclePaths(binding.id, next)
                      }}><ArrowDown className="size-3" /></Button>
                      <Button size="icon" variant="ghost" className="size-5" aria-label="Remove combo" onClick={() => onUpdateCyclePaths(binding.id, paths.filter((_, itemIndex) => itemIndex !== index))}>
                        <Trash2 className="size-3" />
                      </Button>
                    </div>
                  ))}
                  <div className="flex items-center gap-1.5">
                    {comboFiles.length > 0 && (
                      <Select value="" onValueChange={(path) => path && addCyclePath(binding, path)}>
                        <SelectTrigger size="sm" className="h-8 flex-1 border-border bg-background text-[13px]"><SelectValue placeholder="Add combo…" /></SelectTrigger>
                        <SelectContent>{comboFiles.map((file) => <SelectItem key={file.path} value={file.path}>{file.name}</SelectItem>)}</SelectContent>
                      </Select>
                    )}
                    <Button size="sm" variant="outline" className="h-7" onClick={() => handleBrowseCycle(binding)}>Browse…</Button>
                  </div>
                  {(binding.comboPaths ?? []).length === 0 && <p className="text-xs text-muted-foreground">Add at least one combo.</p>}
                </div>
              ) : (binding.mode ?? "toggle") !== "stop" ? (
              <div className="flex min-w-0 flex-col gap-1">
                <span className="text-xs font-medium text-muted-foreground">Combo file</span>
                <div className="flex items-center gap-2">
                <FileJson className="size-3.5 shrink-0 text-muted-foreground" />
                {comboFiles.length > 0 ? (
                  <>
                    <Select
                      value={binding.comboPath ?? ""}
                      onValueChange={(path) => path && onUpdatePath(binding.id, path)}
                    >
                      <SelectTrigger className="h-8 flex-1 min-w-0 border-border bg-background text-[13px]">
                        <SelectValue>{(value: string) => value ? value.split(/[\\/]/).pop() : <span className="text-muted-foreground">Select a combo...</span>}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {comboFiles.map((file) => (
                          <SelectItem key={file.path} value={file.path}>
                            {file.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            size="icon"
                            variant="outline"
                            className="size-6 shrink-0"
                            aria-label="Browse for combo file"
                            onClick={(e) => {
                              e.stopPropagation()
                              handleBrowse(binding.id)
                            }}
                          >
                            <Plus className="size-3.5" />
                          </Button>
                        }
                      />
                      <TooltipContent>Browse...</TooltipContent>
                    </Tooltip>
                  </>
                ) : binding.comboPath ? (
                  <>
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <span className="flex-1 min-w-0 text-xs text-muted-foreground truncate block">
                            {binding.comboPath}
                          </span>
                        }
                      />
                      <TooltipContent className="max-w-[400px] break-all">
                        {binding.comboPath}
                      </TooltipContent>
                    </Tooltip>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={(e) => {
                        e.stopPropagation()
                        handleBrowse(binding.id)
                      }}
                    >
                      Change…
                    </Button>
                  </>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    className="flex-1"
                    onClick={(e) => {
                      e.stopPropagation()
                      handleBrowse(binding.id)
                    }}
                  >
                    Browse…
                  </Button>
                )}
                </div>
              </div>
              ) : (
                <div className="rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">This shortcut stops whichever macro is active; no combo file is needed.</div>
              )}
            </div>
            )
          })}
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={onAddHotkey}
          className="gap-1.5"
        >
          <Plus className="size-3.5" />
          Add Hotkey
        </Button>

        {hotkeys.length === 1 && !hotkeys[0].comboPath && (
          <p className="text-xs text-muted-foreground">
            Pick a combo file, then press the hotkey in-game to start.
          </p>
        )}
    </div>
  )
}
