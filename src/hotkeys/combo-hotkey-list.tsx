import { useState } from "react"
import { FileJson, FolderOpen, X } from "lucide-react"
import { Button } from "@/shared/components/ui/button"
import { Input } from "@/shared/components/ui/input"
import { Kbd } from "@/shared/components/ui/kbd"
import { codeToLabel } from "@/shared/keycodes"
import type { useComboFiles } from "@/combo-file/use-combo-files"
import { findComboBinding, listComboRows } from "@/hotkeys/hotkey-mapping"
import { useShortcutCapture } from "@/hotkeys/use-shortcut-capture"
import type { HotkeyBinding } from "@/shared/types"

type ComboHotkeyListProps = {
  hotkeys: HotkeyBinding[]
  emergencyHotkey: string
  currentFilePath: string | null
  unavailablePaths: string[]
  onAssign: (path: string, shortcut: string) => void
  onUnassign: (path: string) => void
  folder: ReturnType<typeof useComboFiles>
}

const MODE_NOTE: Record<string, string> = { hold: "Hold", start: "Start only" }

/** Every combo with its shortcut: press Set key, then a key, and it is mapped. */
export function ComboHotkeyList({
  hotkeys, emergencyHotkey, currentFilePath, unavailablePaths, onAssign, onUnassign, folder,
}: ComboHotkeyListProps) {
  const [query, setQuery] = useState("")
  const { target, start, cancel } = useShortcutCapture({
    hotkeys,
    emergencyHotkey,
    ownerId: (path) => findComboBinding(hotkeys, path)?.id,
    onCapture: onAssign,
  })
  const rows = listComboRows(folder.comboFiles, hotkeys, currentFilePath)
  const visible = rows.filter((row) => row.name.toLowerCase().includes(query.trim().toLowerCase()))
  const emptyMessage = rows.length > 0
    ? "No combos match your search."
    : folder.error
      ? "This folder could not be read. Choose another one."
      : folder.comboDir
        ? "No combos in this folder yet. Save one from the Skills tab."
        : "Choose the folder where you keep your combos, then press a key for each one."

  return (
    <section className="shrink-0 rounded-lg border" aria-label="Combo hotkeys">
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <span className="text-sm font-semibold">Combos</span>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={folder.comboDir}>{folder.comboDir}</span>
        {(rows.length > 8 || query) && (
          <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search…" aria-label="Search combos" className="h-7 w-36" />
        )}
        <Button size="sm" variant={folder.comboDir ? "ghost" : "default"} className="h-7 shrink-0" onClick={() => { void folder.chooseComboDir() }}>
          <FolderOpen className="size-3.5" /> {folder.comboDir ? "Change folder" : "Choose combo folder"}
        </Button>
      </div>
      {visible.map((row) => {
        const binding = findComboBinding(hotkeys, row.path)
        const capturing = target === row.path
        const note = [
          !row.inFolder && folder.comboDir ? "Outside folder" : "",
          MODE_NOTE[binding?.mode ?? ""] ?? "",
        ].filter(Boolean).join(" · ")
        return (
          <div key={row.path} className="flex items-center gap-2 border-b px-3 py-1 last:border-b-0">
            <FileJson className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate" title={row.path}>{row.name}</span>
            {unavailablePaths.includes(binding?.comboPath ?? row.path)
              ? <span className="shrink-0 text-xs text-destructive">File unavailable</span>
              : note && <span className="shrink-0 text-xs text-muted-foreground">{note}</span>}
            <Button
              size="sm"
              variant="outline"
              className={`h-7 w-40 shrink-0 ${capturing ? "border-primary text-primary" : ""}`}
              aria-label={capturing ? `Cancel setting key for ${row.name}` : `Set key for ${row.name}`}
              onClick={() => capturing ? cancel() : start(row.path)}
            >
              {capturing ? "Press a key… (Esc)" : binding?.hotkey ? <Kbd>{codeToLabel(binding.hotkey)}</Kbd> : "Set key"}
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className={`size-7 shrink-0 ${binding?.hotkey ? "" : "invisible"}`}
              aria-label={`Clear key for ${row.name}`}
              title="Clear key"
              onClick={() => onUnassign(row.path)}
            >
              <X className="size-3.5" />
            </Button>
          </div>
        )
      })}
      {visible.length === 0 && <p className="px-3 py-3 text-xs text-muted-foreground">{emptyMessage}</p>}
    </section>
  )
}
