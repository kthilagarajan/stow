// Scheduled cleanup on a paired machine. The rule lives on the machine and its agent runs it, so it
// works while this Mac is asleep. It only ever takes what a scan marks safe to delete and may move,
// leaves anything critical alone, and moves it to that machine's own Bin.

import { remoteCriticalNote } from './critical'
import type { RemoteOs, RemotePlace } from './protocol'

export interface CleanupRule {
  // Once a week.
  weekly: boolean
  // Also whenever free space drops under this many GB (at most once a day). Null for never.
  belowGb: number | null
}

export interface CleanupRun {
  at: number
  reason: 'weekly' | 'low-space'
  moved: number
  failed: number
  freedBytes: number
  // Set when the run did not happen, such as when Spaera Plus had ended.
  skipped?: string
}

export interface CleanupState {
  rule: CleanupRule | null
  runs: CleanupRun[]
}

export const BELOW_GB_CHOICES = [5, 10, 20, 50] as const
export const MAX_RUNS_KEPT = 20
const DAY_MS = 24 * 60 * 60 * 1000
const GB = 1_000_000_000

export function validRule(value: unknown): CleanupRule | null {
  if (!value || typeof value !== 'object') return null
  const rule = value as Record<string, unknown>
  if (typeof rule.weekly !== 'boolean') return null
  const below = rule.belowGb
  if (below !== null && !(typeof below === 'number' && Number.isInteger(below) && below >= 1 && below <= 1000)) return null
  if (!rule.weekly && below === null) return null
  return { weekly: rule.weekly, belowGb: below as number | null }
}

// Whether a run is due now, and why. A run that happened (or was skipped) counts as the last run.
export function cleanupDue(rule: CleanupRule | null, lastRunAt: number | null, freeBytes: number | null, now: number): CleanupRun['reason'] | null {
  if (!rule) return null
  const since = lastRunAt === null ? Number.POSITIVE_INFINITY : now - lastRunAt
  if (rule.belowGb !== null && freeBytes !== null && freeBytes < rule.belowGb * GB && since >= DAY_MS) return 'low-space'
  if (rule.weekly && since >= 7 * DAY_MS) return 'weekly'
  return null
}

export interface Pick {
  path: string
  bytes: number
}

// What a scheduled run takes from a scan: places marked safe to delete that may move whole, or the
// things inside the ones that may only be emptied, never anything critical.
export function scheduledPicks(places: RemotePlace[], os: RemoteOs): Pick[] {
  const picks: Pick[] = []
  for (const place of places) {
    if (place.verdict !== 'clear') continue
    const candidates = place.trashable ? [{ path: place.path, bytes: place.bytes }] : place.childrenTrashable ? place.children : []
    for (const candidate of candidates) {
      if (remoteCriticalNote(candidate.path, os)) continue
      picks.push({ path: candidate.path, bytes: candidate.bytes })
    }
  }
  return picks
}

export function describeRule(rule: CleanupRule | null): string {
  if (!rule) return 'Off'
  const parts = [rule.weekly ? 'every week' : null, rule.belowGb !== null ? `when free space is under ${rule.belowGb} GB` : null].filter(Boolean)
  const text = parts.join(', and ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}
