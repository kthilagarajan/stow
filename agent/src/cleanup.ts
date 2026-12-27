// Scheduled cleanup on this machine: the rule Spaera set, and a record of recent runs. A run scans,
// takes only what `scheduledPicks` allows, and moves each thing through the same guard as a request
// from Spaera, to this machine's Bin.

import { readFile, writeFile } from 'node:fs/promises'
import { statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { offerKey, remoteTrashDecision } from '../../src/shared/remote/guard'
import type { RemoteOs } from '../../src/shared/remote/protocol'
import { MAX_RUNS_KEPT, scheduledPicks, validRule, type CleanupRun, type CleanupState } from '../../src/shared/remote/schedule'
import { configDir } from './config'
import { scan } from './scan'
import { moveToBin } from './trash'

interface Saved extends CleanupState {
  lastRunAt: number | null
}

const file = () => join(configDir(), 'cleanup.json')

export async function readCleanup(): Promise<Saved> {
  try {
    const parsed = JSON.parse(await readFile(file(), 'utf8')) as Partial<Saved>
    const runs = Array.isArray(parsed.runs) ? parsed.runs.slice(0, MAX_RUNS_KEPT) : []
    return { rule: validRule(parsed.rule), runs, lastRunAt: typeof parsed.lastRunAt === 'number' ? parsed.lastRunAt : null }
  } catch {
    return { rule: null, runs: [], lastRunAt: null }
  }
}

export async function writeCleanup(saved: Saved): Promise<void> {
  await writeFile(file(), `${JSON.stringify(saved, null, 2)}\n`, { mode: 0o600 })
}

export function publicState(saved: Saved): CleanupState {
  return { rule: saved.rule, runs: saved.runs }
}

export async function recordRun(saved: Saved, run: CleanupRun): Promise<Saved> {
  const next = { ...saved, lastRunAt: run.at, runs: [run, ...saved.runs].slice(0, MAX_RUNS_KEPT) }
  await writeCleanup(next)
  return next
}

export async function diskSpace(home: string): Promise<{ freeBytes: number | null; totalBytes: number | null }> {
  try {
    const disk = await statfs(home)
    return { freeBytes: Number(disk.bavail) * Number(disk.bsize), totalBytes: Number(disk.blocks) * Number(disk.bsize) }
  } catch {
    return { freeBytes: null, totalBytes: null }
  }
}

export async function runCleanup(os: RemoteOs, home: string, reason: CleanupRun['reason'], log: (line: string) => void): Promise<CleanupRun> {
  const outcome = await scan(os, home, { LOCALAPPDATA: process.env.LOCALAPPDATA })
  const run: CleanupRun = { at: Date.now(), reason, moved: 0, failed: 0, freedBytes: 0 }
  for (const pick of scheduledPicks(outcome.scan.places, os)) {
    const decision = remoteTrashDecision(pick.path, os, home, outcome.offers, false)
    if (!decision.ok) {
      run.failed++
      continue
    }
    try {
      await moveToBin(pick.path, os, home)
      outcome.offers.delete(offerKey(pick.path, os))
      run.moved++
      run.freedBytes += pick.bytes
    } catch (error) {
      run.failed++
      log(`Scheduled cleanup could not move ${pick.path}: ${(error as Error).message}`)
    }
  }
  log(`Scheduled cleanup (${reason}): moved ${run.moved}, ${run.failed} failed.`)
  return run
}
