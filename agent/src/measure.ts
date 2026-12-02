// Measures folders on disk, counted like `du`: allocated blocks where the system reports them,
// each hard-linked file once, and symbolic links never followed.

import { lstat, opendir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { RemoteEntry } from '../../src/shared/remote/protocol'

export interface Budget {
  deadline: number
  files: number
  maxFiles: number
  // Hard-linked files already counted in this scan.
  seen: Set<string>
}

export function newBudget(ms: number, maxFiles = 2_000_000): Budget {
  return { deadline: Date.now() + ms, files: 0, maxFiles, seen: new Set() }
}

function spent(budget: Budget): boolean {
  return budget.files >= budget.maxFiles || Date.now() > budget.deadline
}

function sizeOf(stats: Awaited<ReturnType<typeof lstat>>, budget: Budget): number {
  if (!stats.isDirectory() && Number(stats.nlink) > 1) {
    const key = `${stats.dev}:${stats.ino}`
    if (budget.seen.has(key)) return 0
    budget.seen.add(key)
  }
  const blocks = Number(stats.blocks)
  return Number.isFinite(blocks) && blocks > 0 ? blocks * 512 : Number(stats.size)
}

export interface Measured {
  bytes: number
  partial: boolean
}

// Walks one folder tree with a small pool of workers, so a huge cache does not open thousands of handles.
export async function measureTree(root: string, budget: Budget, workers = 8): Promise<Measured> {
  let bytes = 0
  let partial = false
  const queue: string[] = [root]
  let active = 0

  async function visit(dir: string): Promise<void> {
    let handle
    try {
      handle = await opendir(dir)
    } catch {
      partial = true
      return
    }
    for await (const entry of handle) {
      if (spent(budget)) {
        partial = true
        break
      }
      budget.files++
      const full = join(dir, entry.name)
      try {
        const stats = await lstat(full)
        bytes += sizeOf(stats, budget)
        if (stats.isDirectory()) queue.push(full)
      } catch {
        partial = true
      }
    }
  }

  await new Promise<void>((resolve) => {
    const pump = () => {
      while (active < workers && queue.length > 0) {
        const next = queue.pop()!
        active++
        void visit(next).finally(() => {
          active--
          pump()
        })
      }
      if (active === 0 && queue.length === 0) resolve()
    }
    pump()
  })
  return { bytes, partial }
}

export interface MeasuredPlace extends Measured {
  exists: boolean
  children: RemoteEntry[]
}

// A place's size, and the largest things directly inside it.
export async function measurePlace(path: string, budget: Budget, keep = 12): Promise<MeasuredPlace> {
  let stats
  try {
    stats = await lstat(path)
  } catch {
    return { exists: false, bytes: 0, partial: false, children: [] }
  }
  if (stats.isSymbolicLink()) return { exists: false, bytes: 0, partial: false, children: [] }
  if (!stats.isDirectory()) return { exists: true, bytes: sizeOf(stats, budget), partial: false, children: [] }

  const children: RemoteEntry[] = []
  let bytes = 0
  let partial = false
  let handle
  try {
    handle = await opendir(path)
  } catch {
    return { exists: true, bytes: 0, partial: true, children: [] }
  }
  for await (const entry of handle) {
    if (spent(budget)) {
      partial = true
      break
    }
    const full = join(path, entry.name)
    try {
      const child = await lstat(full)
      if (child.isSymbolicLink()) continue
      if (child.isDirectory()) {
        const inner = await measureTree(full, budget)
        const total = sizeOf(child, budget) + inner.bytes
        bytes += total
        partial ||= inner.partial
        children.push({ name: basename(full), path: full, bytes: total, kind: 'folder' })
      } else {
        const size = sizeOf(child, budget)
        bytes += size
        children.push({ name: basename(full), path: full, bytes: size, kind: 'file' })
      }
    } catch {
      partial = true
    }
  }
  children.sort((a, b) => b.bytes - a.bytes)
  return { exists: true, bytes, partial, children: children.slice(0, keep) }
}
