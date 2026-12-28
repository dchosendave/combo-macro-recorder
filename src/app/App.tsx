import { useCallback, useEffect, useRef, useState } from "react"
import { getCurrentWindow } from "@tauri-apps/api/window"
import { toast } from "sonner"
import { useCloseGuard } from "@/app/use-close-guard"
import { AppHeader } from "@/app/app-header"
import { AppNavigation } from "@/app/app-sidebar"
import { TitleBar } from "@/app/title-bar"
import { HelpDialog } from "@/app/help-dialog"
import { KeysTab } from "@/potions/keys-tab"
import { SkillsTab } from "@/skills/skills-tab"
import { HotkeysTab } from "@/hotkeys/hotkeys-tab"
import { SettingsTab } from "@/settings/settings-tab"
import { CompactOverlay } from "@/runner/compact-overlay"
import { StartupDialog } from "@/combo-file/startup-dialog"
import { ConfirmDiscardDialog } from "@/combo-file/confirm-discard-dialog"
import { RecoverComboDialog } from "@/combo-file/recover-combo-dialog"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/shared/components/ui/alert-dialog"
import { useSettings } from "@/app/use-settings"
import { useWindowFit } from "@/app/use-window-fit"
import { useMacroRunner } from "@/runner/use-macro-runner"
import { toRunnerInputs } from "@/runner/runner-inputs"
import { describeRunBlocker } from "@/shared/run-validation"
import { useCompactMode } from "@/runner/use-compact-mode"
import { useComboFile } from "@/combo-file/use-combo-file"
import { useRecentFiles } from "@/combo-file/use-recent-files"
import { useComboFiles } from "@/combo-file/use-combo-files"
import { useFirstRun } from "@/app/use-first-run"
import { bindingLabel, comboName, sameComboPath } from "@/hotkeys/hotkey-mapping"
import { useGlobalHotkeys } from "@/hotkeys/use-global-hotkeys"
import { codeToLabel } from "@/shared/keycodes"
import { loadAlwaysOnTop } from "@/shared/persistence"
import type { AutoStopConfig, CurrentCombo, HotkeyBinding } from "@/shared/types"
import { BLOCKED_INPUT_MESSAGE, checkInputAccess } from "@/settings/use-input-access"
import "./App.css"

const AUTO_STOP_KEY = "combo-macro-auto-stop"
const EMERGENCY_HOTKEY_KEY = "combo-macro-emergency-hotkey"

function App() {
  const settings = useSettings()
  const { compactMode, compactCorner, setCompactCorner, enterCompact, exitCompact } = useCompactMode()
  useWindowFit()
  useEffect(() => {
    void getCurrentWindow().setAlwaysOnTop(loadAlwaysOnTop())
      .catch((error) => toast.error(`Always on top failed: ${error}`))
  }, [])

  const runningProfileIdRef = useRef<string | null>(null)
  const [emergencyHotkey, setEmergencyHotkey] = useState(
    () => localStorage.getItem(EMERGENCY_HOTKEY_KEY) ?? "",
  )
  const updateEmergencyHotkey = useCallback((value: string) => {
    setEmergencyHotkey(value)
    if (value) localStorage.setItem(EMERGENCY_HOTKEY_KEY, value)
    else localStorage.removeItem(EMERGENCY_HOTKEY_KEY)
  }, [])

  // Auto-stop-on-focus-loss is an app-level pref (like always-on-top), owned
  // here so the runner hook and the Settings tab share one source.
  const [autoStop, setAutoStopState] = useState<AutoStopConfig>(() => {
    try {
      const saved = localStorage.getItem(AUTO_STOP_KEY)
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<AutoStopConfig> | null
        return {
          enabled: !!parsed?.enabled,
          gameProcess: typeof parsed?.gameProcess === "string" ? parsed.gameProcess : "",
          onFocusLoss: parsed?.onFocusLoss === "pause" ? "pause" : "stop",
        }
      }
    } catch {
      // corrupted value — fall through to the default
    }
    return { enabled: false, gameProcess: "", onFocusLoss: "stop" }
  })

  const setAutoStop = useCallback((value: AutoStopConfig) => {
    setAutoStopState(value)
    localStorage.setItem(AUTO_STOP_KEY, JSON.stringify(value))
  }, [])

  // Windows silently drops input aimed at an elevated game; say so at the
  // moment it matters instead of letting a run look healthy but do nothing.
  const autoStopRef = useRef(autoStop)
  autoStopRef.current = autoStop
  const handleStart = useCallback(() => {
    enterCompact()
    const game = autoStopRef.current.gameProcess.trim()
    if (!game) return
    void checkInputAccess(game).then((access) => {
      if (access?.blocked) toast.warning(BLOCKED_INPUT_MESSAGE, { duration: 10000 })
    })
  }, [enterCompact])

  const handleStop = useCallback(() => {
    exitCompact()
    runningProfileIdRef.current = null
  }, [exitCompact])

  const {
    anyRunning,
    paused,
    potionsRunning,
    skillsRunning,
    elapsed,
    potionsCycles,
    skillsCycles,
    activeSkillStepIndex,
    lastStopReason,
    toggleRunning,
    startCombo,
    stopAll,
  } = useMacroRunner({
    potionsCanRun: settings.potionsCanRun,
    potionsConfig: settings.potionsConfig,
    skillsCanRun: settings.skillsCanRun,
    skillsConfig: settings.skillsConfig,
    autoStop,
    onStart: handleStart,
    onStop: handleStop,
  })

  const getCombo = useCallback(
    () => settings.buildSettings().current,
    [settings.buildSettings],
  )

  // Filled in below: the hotkey hook is created before the combo-file hook.
  const getUnsavedComboRef = useRef<(path: string) => CurrentCombo | null>(() => null)

  const { clearCachedCombo, registrationStatus, registrationError, unavailablePaths } = useGlobalHotkeys({
    hotkeys: settings.hotkeys,
    emergencyHotkey,
    onEmergencyStop: () => {
      void stopAll("emergency")
      window.dispatchEvent(new Event("macro-emergency-stop"))
    },
    toggleRunning,
    startCurrentCombo: () => startCombo(toRunnerInputs(getCombo())),
    startCombo,
    stopAll,
    runningProfileIdRef,
    getUnsavedCombo: (path) => getUnsavedComboRef.current(path),
  })

  const { recentFiles, addRecent, removeRecent, clearRecent } = useRecentFiles()
  const { comboFiles, refreshComboFiles } = useComboFiles()

  const {
    currentFilePath,
    openFile,
    saveFile,
    saveFileAs,
    newCombo,
    isDirty,
    isProcessing,
    lastSavedAt,
    pendingAction,
    pendingRecovery,
    requestOpen,
    requestNew,
    requestOpenPath,
    followPath,
    confirmDiscard,
    cancelDiscard,
    confirmRecovery,
    cancelRecovery,
    tryAutoLoad,
  } = useComboFile({
    getCombo,
    applyCombo: settings.applyCombo,
    onOpened: addRecent,
    onOpenFailed: removeRecent,
    onSave: (path) => {
      clearCachedCombo(path)
      addRecent(path)
    },
  })

  getUnsavedComboRef.current = (path) =>
    isDirty && currentFilePath && sameComboPath(currentFilePath, path) ? getCombo() : null

  const { isFirstRun, markTutorialSeen } = useFirstRun()
  const [showStartup, setShowStartup] = useState(isFirstRun)
  const { showCloseConfirm, requestClose: handleRequestClose, confirmClose: handleCloseConfirm, cancelClose: handleCloseCancel } = useCloseGuard(isDirty, isProcessing)
  const [showHelp, setShowHelp] = useState(false)
  const [startupChecked, setStartupChecked] = useState(false)

  useEffect(() => {
    if (startupChecked) return
    setStartupChecked(true)
    ;(async () => {
      const loaded = await tryAutoLoad()
      if (loaded) {
        setShowStartup(false)
        markTutorialSeen()
      }
    })()
  }, [tryAutoLoad, startupChecked, markTutorialSeen])

  const runningProfile = settings.hotkeys.find((profile) => profile.id === runningProfileIdRef.current)
  const runningProfileName = runningProfile ? bindingLabel(runningProfile) : null

  // Only a key that really stops this run: the running Toggle profile's, the
  // live-editor Toggle's for a run started from the editor, or emergency stop.
  const isToggle = (profile?: HotkeyBinding) => !!profile && (profile.mode ?? "toggle") === "toggle"
  const stopHotkey = (isToggle(runningProfile) ? runningProfile?.hotkey : "")
    || settings.hotkeys.find((profile) => isToggle(profile) && !profile.comboPath && profile.hotkey)?.hotkey
    || settings.hotkeys.find((profile) => profile.mode === "stop" && profile.hotkey)?.hotkey
    || emergencyHotkey

  const handleStartupOpen = useCallback(async () => {
    const ok = await openFile()
    if (ok) {
      setShowStartup(false)
      markTutorialSeen()
    }
  }, [openFile, markTutorialSeen])

  const handleOpenRecent = useCallback((path: string) => {
    requestOpenPath(path)
  }, [requestOpenPath])

  const handleStartupNew = useCallback(() => {
    newCombo()
    setShowStartup(false)
    markTutorialSeen()
  }, [newCombo, markTutorialSeen])

  const handleStartupSkip = useCallback(() => {
    setShowStartup(false)
    markTutorialSeen()
  }, [markTutorialSeen])

  const handleReset = useCallback(async () => {
    if (isProcessing || !await stopAll()) return
    window.dispatchEvent(new Event("macro-emergency-stop"))
    settings.reset()
    newCombo()
  }, [settings, stopAll, newCombo, isProcessing])

  const [activeTab, setActiveTab] = useState<"combo" | "profiles" | "settings">("combo")
  const [innerTab, setInnerTab] = useState<"potions" | "skills">("skills")

  // Any discard prompt then appears over the unsaved steps it is about.
  const handleEditCombo = useCallback((path: string) => {
    setActiveTab("combo")
    setInnerTab("skills")
    if (!currentFilePath || !sameComboPath(currentFilePath, path)) requestOpenPath(path)
  }, [currentFilePath, requestOpenPath])

  // The combo just put on a hotkey becomes the one being edited, so changes
  // meant for it are not saved into whichever file happened to be open.
  const handleAssignCombo = useCallback((path: string, shortcut: string) => {
    settings.assignComboHotkey(path, shortcut)
    if (followPath(path)) return
    const editing = currentFilePath ? comboName(currentFilePath) : "an untitled combo"
    toast.info(`Key set. You are still editing ${editing}, which has unsaved changes.`)
  }, [settings.assignComboHotkey, followPath, currentFilePath])

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Tab") {
      e.preventDefault()
      const ORDER = ["combo", "profiles", "settings"] as const
      setActiveTab((prev) => {
        const idx = ORDER.indexOf(prev as (typeof ORDER)[number])
        const dir = e.shiftKey ? -1 : 1
        return ORDER[(idx + dir + ORDER.length) % ORDER.length]
      })
    }
  }, [])

  if (compactMode) {
    return (
      <CompactOverlay
        elapsed={elapsed}
        potionsCycles={potionsCycles}
        skillsCycles={skillsCycles}
        potionsActive={potionsRunning}
        skillsActive={skillsRunning}
        paused={paused}
        hotkey={stopHotkey ? codeToLabel(stopHotkey) : ""}
        profileName={runningProfileName}
        onStop={() => { void stopAll() }}
        onExpand={() => { void exitCompact() }}
      />
    )
  }

  return (
    <div className="flex h-full flex-col overflow-hidden" onKeyDown={handleKeyDown}>
      <TitleBar onRequestClose={handleRequestClose} />
      <AppHeader
        running={anyRunning}
        paused={paused}
        elapsed={elapsed}
        fileName={currentFilePath}
        isDirty={isDirty}
        isProcessing={isProcessing}
        lastSavedAt={lastSavedAt}
        canRun={settings.canRun}
        runBlocker={describeRunBlocker(settings)}
        compactMode={compactMode}
        lastStopReason={lastStopReason}
        onToggleRunning={toggleRunning}
        onReset={handleReset}
        onOpen={requestOpen}
        onNew={requestNew}
        onSave={saveFile}
        onSaveAs={saveFileAs}
        recentFiles={recentFiles}
        onOpenRecent={handleOpenRecent}
        onClearRecent={clearRecent}
        comboFiles={comboFiles}
        onRequestComboFiles={refreshComboFiles}
        onSelectComboFile={requestOpenPath}
      />
      <AppNavigation
          activeTab={activeTab}
          innerTab={innerTab}
          onSelectTab={setActiveTab}
          onSelectInnerTab={(tab) => {
            setActiveTab("combo")
            setInnerTab(tab)
          }}
          onOpenHelp={() => setShowHelp(true)}
        />
      <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden p-2.5 animate-in fade-in-0 duration-200">
          {activeTab === "combo" ? (
            innerTab === "potions" ? (
              <KeysTab
                autoPotions={settings.potionsEnabled}
                setAutoPotions={settings.setPotionsEnabled}
                keys={settings.potionKeys}
                togglePotionKey={settings.togglePotionKey}
                customDelay={settings.customDelay}
                setCustomDelayEnabled={settings.setCustomDelayEnabled}
                delayMs={settings.delayMs}
                setDelayMs={settings.setDelayMs}
                delayError={settings.potionsDelayError}
                repeatMode={settings.potionsRepeatMode}
                setRepeatMode={settings.setPotionsRepeatMode}
                repeatCount={settings.potionsRepeatCount}
                setRepeatCount={settings.setPotionsRepeatCount}
                repeatError={settings.potionsRepeatError}
              />
            ) : (
              <SkillsTab
                steps={settings.skillSteps}
                onSetSteps={settings.setSkillSteps}
                onAddKeydown={settings.addSkillKeydown}
                onAddKeyup={settings.addSkillKeyup}
                onAddDelay={settings.addSkillDelay}
                onRemoveStep={settings.removeSkillStep}
                onMoveStepUp={settings.moveSkillStepUp}
                onMoveStepDown={settings.moveSkillStepDown}
                onDuplicateStep={settings.duplicateSkillStep}
                onUpdateStep={settings.updateSkillStep}
                labelStyle={settings.labelStyle}
                setLabelStyle={settings.setLabelStyle}
                holdRightClick={settings.holdRightClick}
                setHoldRightClick={settings.setHoldRightClick}
                repeatMode={settings.skillsRepeatMode}
                setRepeatMode={settings.setSkillsRepeatMode}
                repeatCount={settings.skillsRepeatCount}
                setRepeatCount={settings.setSkillsRepeatCount}
                playbackSpeed={settings.playbackSpeed}
                setPlaybackSpeed={settings.setPlaybackSpeed}
                repeatError={settings.skillsRepeatError}
                keyError={settings.skillsKeyError}
                delayError={settings.skillsDelayError}
                unmatchedKeydowns={settings.unmatchedKeydowns}
                onUndo={settings.undoSteps}
                onRedo={settings.redoSteps}
                canUndo={settings.canUndoSteps}
                canRedo={settings.canRedoSteps}
                onRecordedSteps={settings.onRecordedSteps}
                hasComboFile={currentFilePath !== null}
                activeRunStepIndex={runningProfileIdRef.current ? null : activeSkillStepIndex}
                runnerActive={anyRunning}
                assignHotkey={{
                  path: currentFilePath,
                  busy: isProcessing,
                  hotkeys: settings.hotkeys,
                  emergencyHotkey,
                  onSave: saveFile,
                  onAssign: settings.assignComboHotkey,
                  onUnassign: settings.unassignComboHotkey,
                }}
              />
            )
          ) : activeTab === "profiles" ? (
            <HotkeysTab
              hotkeys={settings.hotkeys}
              emergencyHotkey={emergencyHotkey}
              registrationStatus={registrationStatus}
              registrationError={registrationError}
              unavailablePaths={unavailablePaths}
              currentFilePath={currentFilePath}
              busy={isProcessing}
              onEditCombo={handleEditCombo}
              onAssignCombo={handleAssignCombo}
              onUnassignCombo={settings.unassignComboHotkey}
              onUpdateHotkey={settings.updateHotkeyBinding}
            />
          ) : (
            <SettingsTab
              compactCorner={compactCorner}
              onSetCompactCorner={setCompactCorner}
              autoStop={autoStop}
              onSetAutoStop={setAutoStop}
              emergencyHotkey={emergencyHotkey}
              onSetEmergencyHotkey={updateEmergencyHotkey}
              profileHotkeys={settings.hotkeys}
            />
          )}
      </main>

    <StartupDialog
      open={showStartup}
      onOpen={handleStartupOpen}
      onNew={handleStartupNew}
      onSkip={handleStartupSkip}
    />

    <ConfirmDiscardDialog
      open={pendingAction !== null}
      onConfirm={confirmDiscard}
      onCancel={cancelDiscard}
    />

    <HelpDialog open={showHelp} onOpenChange={setShowHelp} />

    <RecoverComboDialog
      open={pendingRecovery !== null}
      onRecover={() => { void confirmRecovery() }}
      onCancel={cancelRecovery}
    />

    <AlertDialog open={showCloseConfirm}>
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>Unsaved changes</AlertDialogTitle>
          <AlertDialogDescription>
            You have unsaved changes. Close without saving?
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={handleCloseCancel}>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={handleCloseConfirm}>
            Discard &amp; Close
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    </div>
  )
}

export default App
