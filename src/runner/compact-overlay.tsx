import { Button } from "@/shared/components/ui/button"
import { Kbd } from "@/shared/components/ui/kbd"
import { formatElapsed } from "@/shared/format"
import { Maximize2 } from "lucide-react"

type CompactOverlayProps = {
  elapsed: number
  potionsCycles: number
  skillsCycles: number
  potionsActive: boolean
  skillsActive: boolean
  paused?: boolean
  hotkey: string
  profileName: string | null
  onStop: () => void
  onExpand: () => void
}

export function CompactOverlay({
  elapsed,
  potionsCycles,
  skillsCycles,
  potionsActive,
  skillsActive,
  paused = false,
  hotkey,
  profileName,
  onStop,
  onExpand,
}: CompactOverlayProps) {
  return (
    <div className="flex h-screen items-center gap-3 overflow-hidden whitespace-nowrap px-3">
      <div className="flex items-center gap-2">
        <span className="relative flex size-2.5" aria-hidden>
          {!paused && <span className="absolute inline-flex size-full animate-ping rounded-full bg-green-400 opacity-75" />}
          <span className={`relative inline-flex size-2.5 rounded-full ${paused ? "bg-amber-500" : "bg-green-500"}`} />
        </span>
        <span className="text-sm font-medium tabular-nums transition-opacity" aria-live="polite">
          {formatElapsed(elapsed)}
        </span>
        {paused && <span className="text-xs font-medium text-amber-600 dark:text-amber-400">Waiting for game</span>}
        {profileName && (
          <span className="max-w-28 truncate text-xs text-muted-foreground" title={profileName}>· {profileName}</span>
        )}
      </div>

      <div className="flex items-center gap-1.5">
        <span
          className={`size-1.5 rounded-full transition-colors duration-300 ${potionsActive ? "bg-green-400" : "bg-muted-foreground/50"}`}
        />
        <span className="text-xs text-muted-foreground">Potions {potionsCycles}</span>
        <span
          className={`size-1.5 rounded-full transition-colors duration-300 ${skillsActive ? "bg-green-400" : "bg-muted-foreground/50"}`}
        />
        <span className="text-xs text-muted-foreground">Skills {skillsCycles}</span>
      </div>

      <div className="flex-1" />

      <Button variant="ghost" size="icon-xs" onClick={onExpand} aria-label="Expand editor">
        <Maximize2 className="size-3.5" />
      </Button>

      <Button
        variant="destructive"
        size="xs"
        onClick={onStop}
        className="gap-1.5"
      >
        STOP
        {hotkey && <Kbd>{hotkey}</Kbd>}
      </Button>
    </div>
  )
}
