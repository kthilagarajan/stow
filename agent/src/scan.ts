import { statfs } from 'node:fs/promises'
import type { Offer } from '../../src/shared/remote/guard'
import { offerKey } from '../../src/shared/remote/guard'
import type { RemoteOs, RemotePlace, RemoteScan } from '../../src/shared/remote/protocol'
import { catalog } from './catalog'
import { measurePlace, newBudget } from './measure'

// A whole scan gets a few minutes; a place that runs out of time is marked partial rather than dropped.
const SCAN_MS = 4 * 60 * 1000

export interface ScanOutcome {
  scan: RemoteScan
  // Exactly what this scan offered for the Bin. A trash request may name nothing else.
  offers: Map<string, Offer>
}

export async function scan(os: RemoteOs, home: string, env: { LOCALAPPDATA?: string }): Promise<ScanOutcome> {
  const budget = newBudget(SCAN_MS)
  const places: RemotePlace[] = []
  const offers = new Map<string, Offer>()
  for (const spec of catalog(os, home, env)) {
    const measured = await measurePlace(spec.path, budget)
    if (!measured.exists) continue
    places.push({ ...spec, bytes: measured.bytes, partial: measured.partial, children: measured.children })
    if (spec.trashable) offers.set(offerKey(spec.path, os), { path: spec.path, verdict: spec.verdict, trashable: true })
    if (spec.childrenTrashable) {
      for (const child of measured.children) offers.set(offerKey(child.path, os), { path: child.path, verdict: spec.verdict, trashable: true })
    }
  }
  places.sort((a, b) => b.bytes - a.bytes)
  let freeBytes: number | null = null
  let totalBytes: number | null = null
  try {
    const disk = await statfs(home)
    freeBytes = Number(disk.bavail) * Number(disk.bsize)
    totalBytes = Number(disk.blocks) * Number(disk.bsize)
  } catch {
    // Some systems do not report it; the app just leaves the line out.
  }
  return { scan: { scannedAt: Date.now(), home, os, places, freeBytes, totalBytes }, offers }
}
