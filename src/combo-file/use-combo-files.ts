import { useCallback, useEffect, useState } from "react"
import { invoke } from "@tauri-apps/api/core"
import { open } from "@tauri-apps/plugin-dialog"

export type ComboFileEntry = { name: string; path: string }

const COMBO_DIR_KEY = "combo-macro-combo-dir"

/** Lists `.json` combo files from the user's combo directory (`combo-macro-combo-dir`, set in the Hotkeys or Settings tab). Loads on mount and via `refreshComboFiles`; an unset or missing directory yields an empty list. */
export function useComboFiles() {
  const [comboDir, setComboDir] = useState(() => localStorage.getItem(COMBO_DIR_KEY) ?? "")
  const [error, setError] = useState(false)
  const [comboFiles, setComboFiles] = useState<ComboFileEntry[]>([])
  const refreshComboFiles = useCallback(async () => {
    const dir = localStorage.getItem(COMBO_DIR_KEY)
    setComboDir(dir ?? "")
    setError(false)
    if (!dir) {
      setComboFiles([])
      return
    }
    try {
      const files = await invoke<ComboFileEntry[]>("list_combo_files", { path: dir })
      setComboFiles(files)
    } catch {
      setError(true)
      setComboFiles([])
    }
  }, [])
  useEffect(() => {
    refreshComboFiles()
  }, [refreshComboFiles])
  const chooseComboDir = useCallback(async () => {
    const selected = await open({ directory: true, multiple: false })
    if (typeof selected !== "string") return
    localStorage.setItem(COMBO_DIR_KEY, selected)
    await refreshComboFiles()
  }, [refreshComboFiles])
  return { comboDir, comboFiles, error, refreshComboFiles, chooseComboDir }
}
