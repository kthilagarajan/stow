import type { Worktree } from './types'

export interface WorktreeGroup {
  // The repository's main folder, or null for leftovers whose repository is gone.
  repo: string | null
  // The repository folder's name exactly as it is on disk.
  name: string
  bytes: number
  worktrees: Worktree[]
}

function baseName(filePath: string): string {
  const trimmed = filePath.replace(/\/+$/, '')
  return trimmed.slice(trimmed.lastIndexOf('/') + 1)
}

// One group per repository, biggest first, with leftovers that belong to none at the end.
export function groupWorktrees(worktrees: Worktree[]): WorktreeGroup[] {
  const groups = new Map<string, WorktreeGroup>()
  for (const worktree of worktrees) {
    const id = worktree.repo ?? ''
    const group = groups.get(id) ?? { repo: worktree.repo, name: worktree.repo ? baseName(worktree.repo) : 'Repository gone', bytes: 0, worktrees: [] }
    group.bytes += worktree.bytes
    group.worktrees.push(worktree)
    groups.set(id, group)
  }
  for (const group of groups.values()) group.worktrees.sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name))
  return [...groups.values()].sort((a, b) => Number(a.repo === null) - Number(b.repo === null) || b.bytes - a.bytes)
}

// What the clean, merged worktrees hold: the part Spaera calls safe.
export function safeWorktrees(worktrees: Worktree[]): { count: number; bytes: number } {
  const safe = worktrees.filter((worktree) => worktree.removable && worktree.verdict === 'clear')
  return { count: safe.length, bytes: safe.reduce((sum, worktree) => sum + worktree.bytes, 0) }
}

// Drops rows a removal made disappear.
export function withoutGone(worktrees: Worktree[], gone: string[]): Worktree[] {
  const set = new Set(gone)
  return worktrees.filter((worktree) => !set.has(worktree.path))
}
