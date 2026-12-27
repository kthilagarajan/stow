import { blockedByLeftAlone } from './alone'
import { isTrashPath } from './items'
import type { StorageItem, TrashTarget } from './types'

export interface ReadyEntry extends TrashTarget {
  bytes: number
  // The catalog's friendlier label, shown beside the name on disk.
  label: string
}

export interface ReadyPlan {
  // Safe to delete: ticked to start with.
  safe: ReadyEntry[]
  // Optional: listed, never ticked for you.
  optional: ReadyEntry[]
  safeBytes: number
  optionalBytes: number
}

function name(filePath: string, fallback: string): string {
  return filePath.split('/').filter(Boolean).at(-1) ?? fallback
}

function inside(filePath: string, root: string): boolean {
  return filePath === root || filePath.startsWith(`${root}/`)
}

// What one scan says can go: whole rows Spaera may move, or the movable rows inside the ones it may not.
// Nothing left alone, nothing already in the Bin, nothing listed twice, and Large files (which sit inside the rest) are left out.
export function readyToFree(items: StorageItem[], leftAlone: readonly string[] = []): ReadyPlan {
  const found: ReadyEntry[] = []
  for (const item of items) {
    if (item.shadow || item.id === 'trash' || isTrashPath(item.path)) continue
    if (item.verdict !== 'clear' && item.verdict !== 'optional') continue
    if (item.trashable && item.path) {
      found.push({ path: item.path, title: name(item.path, item.title), label: item.title, verdict: item.verdict, summary: item.summary, bytes: item.bytes })
      continue
    }
    for (const child of item.children) {
      if (!child.trashable || (child.verdict !== 'clear' && child.verdict !== 'optional') || isTrashPath(child.path)) continue
      found.push({ path: child.path, title: child.name, label: item.title, verdict: child.verdict, summary: child.summary, bytes: child.bytes })
    }
  }
  const kept: ReadyEntry[] = []
  for (const entry of [...found].sort((a, b) => a.path.length - b.path.length)) {
    if (entry.bytes <= 0 || blockedByLeftAlone(entry.path, leftAlone)) continue
    if (kept.some((other) => inside(entry.path, other.path))) continue
    kept.push(entry)
  }
  kept.sort((a, b) => b.bytes - a.bytes)
  const safe = kept.filter((entry) => entry.verdict === 'clear')
  const optional = kept.filter((entry) => entry.verdict === 'optional')
  const total = (list: ReadyEntry[]) => list.reduce((sum, entry) => sum + entry.bytes, 0)
  return { safe, optional, safeBytes: total(safe), optionalBytes: total(optional) }
}
