import { MAX_DELAY, MAX_REPEAT, MIN_DELAY, MIN_REPEAT } from "@/shared/defaults"
import type { PotionConfig, PotionKey, RepeatMode, SkillConfig } from "@/shared/types"
import { analyzeSkillSteps, normalizeSkillKey } from "@/shared/skill-keys"

/**
 * Run-config derivation — the single source of truth for "can this channel
 * run?" and for the delay/repeat clamps sent to the backend.
 *
 * Used by BOTH the live tabs (`usePotionSettings`/`useSkillSettings`) and the
 * file-loaded path (`toRunnerInputs`), so a combo opened from a file behaves
 * identically to one edited in the tabs. Do not re-implement these rules
 * anywhere else — import the derivations.
 */

export type PotionsRunConfig = {
  keys: Record<PotionKey, boolean>
  delayMs: number
  repeatMode: RepeatMode
  repeatCount: number
}

export type SkillStepRunConfig =
  | { type: "keydown" | "keyup"; key: string }
  | { type: "delay"; ms: number }

export type SkillsRunConfig = {
  holdRightClick: boolean
  steps: SkillStepRunConfig[]
  repeatMode: RepeatMode
  repeatCount: number
}

export type PotionRunDerivation = {
  canRun: boolean
  delayError: boolean
  repeatError: boolean
  config: PotionsRunConfig
}

export type SkillRunDerivation = {
  canRun: boolean
  delayError: boolean
  repeatError: boolean
  keyError: boolean
  unmatchedKeydowns: string[]
  config: SkillsRunConfig
}

export function normalizePlaybackSpeed(value: string | undefined): number {
  const speed = Number(value)
  return Number.isFinite(speed) ? Math.min(4, Math.max(0.1, speed)) : 1
}

/**
 * Derives potions run eligibility + backend config.
 * Rules: runs if `enabled && any key &&` no delay error (`customDelay &&
 * delayMs < MIN_DELAY`) `&&` no repeat error. Invalid delays fall back to
 * `MIN_DELAY`; repeat counts clamp to `[MIN_REPEAT, MAX_REPEAT]`.
 */
export function derivePotionRun(p: PotionConfig): PotionRunDerivation {
  const delay = p.customDelay && p.delayMs.trim() !== "" ? Number(p.delayMs) : MIN_DELAY
  const delayError = !Number.isSafeInteger(delay) || delay < MIN_DELAY || delay > MAX_DELAY
  const repeatError =
    p.repeatMode === "count" &&
    (!Number.isSafeInteger(Number(p.repeatCount)) || Number(p.repeatCount) < MIN_REPEAT)
  const anyPotionKeyEnabled = Object.values(p.keys).some(Boolean)

  const config: PotionsRunConfig = {
    keys: p.keys,
    delayMs: delayError ? MIN_DELAY : delay,
    repeatMode: p.repeatMode,
    repeatCount: repeatError || !Number.isSafeInteger(Number(p.repeatCount)) ? MIN_REPEAT : Math.min(MAX_REPEAT, Math.max(MIN_REPEAT, Number(p.repeatCount))),
  }

  return {
    canRun: p.enabled && anyPotionKeyEnabled && !delayError && !repeatError,
    delayError,
    repeatError,
    config,
  }
}

/**
 * Derives skills run eligibility + backend config.
 * Rules: runs if `enabled && ≥1 keydown step &&` no repeat error.
 * Delay steps clamp to ≥0 ms; repeat counts clamp to `[MIN_REPEAT, MAX_REPEAT]`.
 */
export function deriveSkillRun(s: SkillConfig): SkillRunDerivation {
  const repeatError =
    s.repeatMode === "count" &&
    (!Number.isSafeInteger(Number(s.repeatCount)) || Number(s.repeatCount) < MIN_REPEAT)
  const enabledSteps = s.steps.filter((step) => !step.disabled)
  const playbackSpeed = normalizePlaybackSpeed(s.playbackSpeed)
  const analysis = analyzeSkillSteps(enabledSteps)
  const keyError = analysis.invalidStepIds.length > 0
  const delayError = enabledSteps.some((step) => step.type === "delay" &&
    (!Number.isSafeInteger(Number(step.ms)) || Number(step.ms) < 0 || Math.round(Number(step.ms) / playbackSpeed) > MAX_DELAY))

  const config: SkillsRunConfig = {
    holdRightClick: s.holdRightClick,
    steps: enabledSteps.map((step) =>
      step.type === "delay"
        ? { type: "delay" as const, ms: Number.isSafeInteger(Number(step.ms)) ? Math.min(MAX_DELAY, Math.round(Math.max(0, Number(step.ms)) / playbackSpeed)) : 0 }
        : { type: step.type, key: normalizeSkillKey(step.key) ?? step.key.trim() },
    ),
    repeatMode: s.repeatMode,
    repeatCount: repeatError || !Number.isSafeInteger(Number(s.repeatCount)) ? MIN_REPEAT : Math.min(MAX_REPEAT, Math.max(MIN_REPEAT, Number(s.repeatCount))),
  }

  return {
    canRun: s.enabled && enabledSteps.some((step) => step.type === "keydown") && !repeatError && !keyError && !delayError,
    delayError,
    repeatError,
    keyError,
    unmatchedKeydowns: analysis.unmatchedKeydowns,
    config,
  }
}

/**
 * Potion keys that the skill steps also press. Rust rejects such a start
 * (two channels would fight over one key); surfacing it here lets the editor
 * explain the problem before Run instead of after.
 */
export function findChannelKeyOverlap(potions: PotionsRunConfig, skills: SkillsRunConfig): string[] {
  const potionKeys = (Object.keys(potions.keys) as PotionKey[]).filter((key) => potions.keys[key])
  const skillKeys = new Set(
    skills.steps.flatMap((step) => step.type === "delay" ? [] : [step.key.trim().toLowerCase()]),
  )
  return potionKeys.filter((key) => skillKeys.has(key)).map((key) => key.toUpperCase())
}

export type RunBlockerInput = {
  potionsEnabled: boolean
  potionsCanRun: boolean
  potionsDelayError: boolean
  potionsRepeatError: boolean
  potionsConfig: PotionsRunConfig
  skillsEnabled: boolean
  skillsCanRun: boolean
  skillsKeyError: boolean
  skillsDelayError: boolean
  skillsRepeatError: boolean
  skillsConfig: SkillsRunConfig
}

/** Human-readable reason the editor's Run would fail, or `null` when it can run. */
export function describeRunBlocker(s: RunBlockerInput): string | null {
  if (s.potionsCanRun && s.skillsCanRun) {
    const overlap = findChannelKeyOverlap(s.potionsConfig, s.skillsConfig)
    if (overlap.length > 0) {
      return `${overlap.join(", ")} ${overlap.length === 1 ? "is" : "are"} used by both Potions and Skills — remove the overlap or disable one channel`
    }
  }
  if (s.potionsCanRun || s.skillsCanRun) return null
  if (!s.potionsEnabled && !s.skillsEnabled) return "Turn on Potions or Skills to run"
  if (s.potionsEnabled) {
    if (!Object.values(s.potionsConfig.keys).some(Boolean)) return "Potions: select at least one key"
    if (s.potionsDelayError) return `Potions: hold delay must be ${MIN_DELAY}–${MAX_DELAY} ms`
    if (s.potionsRepeatError) return `Potions: repeat count must be ${MIN_REPEAT}–${MAX_REPEAT}`
  }
  if (s.skillsEnabled) {
    if (s.skillsKeyError) return "Skills: a step has a missing or unsupported key"
    if (s.skillsDelayError) return "Skills: a delay is invalid or longer than one day"
    if (s.skillsRepeatError) return `Skills: repeat count must be ${MIN_REPEAT}–${MAX_REPEAT}`
    return "Skills: add at least one enabled KeyDown step"
  }
  return "Nothing to run"
}
