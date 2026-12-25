import { useState } from "react"
import { FileJson, FolderOpen, Keyboard, X } from "lucide-react"
import { Badge } from "@/shared/components/ui/badge"
import { Button } from "@/shared/components/ui/button"
import { Input } from "@/shared/components/ui/input"
import { Kbd } from "@/shared/components/ui/kbd"
import { codeToLabel } from "@/shared/keycodes"
import type { useComboFiles } from "@/combo-file/use-combo-files"
import { bindingLabel, findComboBinding, listComboRows, listOtherBindings, sameComboPath } from "@/hotkeys/hotkey-mapping"
import { useShortcutCapture } from "@/hotkeys/use-shortcut-capture"
import type { HotkeyBinding } from "@/shared/types"

type ComboHotkeyListProps = {
  hotkeys: HotkeyBinding[]
  emergencyHotkey: string
  currentFilePath: string | null
  unavailablePaths: string[]
  busy: boolean
  onEdit: (path: string) => void
  onAssign: (path: string, shortcut: string) => void
  onUnassign: (path: string) => void
  onUpdateHotkey: (id: string, hotkey: string) => void
  folder: ReturnType<typeof useComboFiles>
}

type Row = {
  /** Capture target; prefixed so a path can never collide with a profile id. */
  key: string
  name: string
  title: string
  note: string
  unavailable: boolean
  binding?: HotkeyBinding
  isCombo: boolean
  /** Open in the editor right now. */
  editing: boolean
  /** Opens the combo in the editor; absent for rows that are not a combo. */
  edit?: () => void
  assign: (shortcut: string) => void
  clear: () => void
}

const MODE_NOTE: Record<string, string> = { hold: "Hold", start: "Start only" }

const otherNote = (binding: HotkeyBinding) =>
  binding.mode === "cycle"
    ? `${binding.comboPaths?.length ?? 0} combos`
    : binding.mode !== "stop" && binding.comboPath ? "Duplicate" : MODE_NOTE[binding.mode ?? ""] ?? ""

/** Every combo with its shortcut: press Set key, then a key, and it is mapped. */
export function ComboHotkeyList({
  hotkeys, emergencyHotkey, currentFilePath, unavailablePaths, busy, onEdit, onAssign, onUnassign, onUpdateHotkey, folder,
}: ComboHotkeyListProps) {
  const [query, setQuery] = useState("")

  const combos: Row[] = listComboRows(folder.comboFiles, hotkeys, currentFilePath).map((row) => {
    const binding = findComboBinding(hotkeys, row.path)
    return {
      key: `path:${row.path}`,
      name: row.name,
      title: row.path,
      note: [
        !row.inFolder && folder.comboDir ? "Outside folder" : "",
        MODE_NOTE[binding?.mode ?? ""] ?? "",
      ].filter(Boolean).join(" · "),
      unavailable: unavailablePaths.includes(binding?.comboPath ?? row.path),
      binding,
      isCombo: true,
      editing: !!currentFilePath && sameComboPath(currentFilePath, row.path),
      edit: () => onEdit(row.path),
      assign: (shortcut) => onAssign(row.path, shortcut),
      clear: () => onUnassign(row.path),
    }
  })
  const others: Row[] = listOtherBindings(hotkeys).map((binding) => ({
    key: `id:${binding.id}`,
    name: bindingLabel(binding),
    title: binding.mode === "cycle" ? (binding.comboPaths ?? []).join("\n") : binding.comboPath,
    note: otherNote(binding),
    unavailable: false,
    binding,
    isCombo: false,
    editing: false,
    assign: (shortcut) => onUpdateHotkey(binding.id, shortcut),
    clear: () => onUpdateHotkey(binding.id, ""),
  }))
  const rows = [...combos, ...others]
  const { target, start, cancel } = useShortcutCapture({
    hotkeys,
    emergencyHotkey,
    ownerId: (key) => rows.find((row) => row.key === key)?.binding?.id,
    onCapture: (key, shortcut) => rows.find((row) => row.key === key)?.assign(shortcut),
  })
  const search = query.trim().toLowerCase()
  const visible = rows.filter((row) => row.name.toLowerCase().includes(search))
  const emptyMessage = search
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
        <div className="flex min-w-0 flex-1">
          {folder.comboDir && (
            <code className="min-w-0 truncate rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground" title={folder.comboDir}>
              {folder.comboDir}
            </code>
          )}
        </div>
        {(combos.length > 8 || query) && (
          <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search…" aria-label="Search combos" className="h-7 w-36" />
        )}
        <Button size="sm" variant={folder.comboDir ? "ghost" : "default"} className="h-7 shrink-0" onClick={() => { void folder.chooseComboDir() }}>
          <FolderOpen className="size-3.5" /> {folder.comboDir ? "Change folder" : "Choose combo folder"}
        </Button>
      </div>
      {((search && visible.length === 0) || (!search && combos.length === 0)) && (
        <p className="border-b px-3 py-3 text-xs text-muted-foreground last:border-b-0">{emptyMessage}</p>
      )}
      {visible.map((row) => {
        const capturing = target === row.key
        const Icon = row.isCombo ? FileJson : Keyboard
        return (
          <div key={row.key} className="flex items-center gap-2 border-b px-3 py-1 last:border-b-0">
            <Icon className="size-3.5 shrink-0 text-muted-foreground" />
            <div className="flex min-w-0 flex-1 items-center gap-2">
              {row.edit ? (
                <button
                  type="button"
                  className="min-w-0 cursor-pointer truncate rounded-sm text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:no-underline"
                  title={`Edit ${row.title}`}
                  aria-label={`Edit ${row.name}`}
                  disabled={busy}
                  onClick={row.edit}
                >
                  {row.name}
                </button>
              ) : <span className="min-w-0 truncate" title={row.title}>{row.name}</span>}
              {row.editing && <Badge variant="secondary">Editing</Badge>}
            </div>
            {row.unavailable
              ? <span className="shrink-0 text-xs text-destructive">File unavailable</span>
              : row.note && <span className="shrink-0 text-xs text-muted-foreground">{row.note}</span>}
            <Button
              size="sm"
              variant="outline"
              className={`h-7 w-40 shrink-0 ${capturing ? "border-primary text-primary" : ""}`}
              aria-label={capturing ? `Cancel setting key for ${row.name}` : `Set key for ${row.name}`}
              onClick={() => capturing ? cancel() : start(row.key)}
            >
              {capturing ? "Press a key… (Esc)" : row.binding?.hotkey ? <Kbd>{codeToLabel(row.binding.hotkey)}</Kbd> : "Set key"}
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className={`size-7 shrink-0 ${row.binding?.hotkey ? "" : "invisible"}`}
              aria-label={`Clear key for ${row.name}`}
              title="Clear key"
              onClick={row.clear}
            >
              <X className="size-3.5" />
            </Button>
          </div>
        )
      })}
    </section>
  )
}
