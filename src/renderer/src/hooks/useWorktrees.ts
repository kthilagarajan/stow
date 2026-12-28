import { useRef, useState } from 'react'
import { withoutGone } from '@shared/worktrees'
import type { WorktreeReport, WorktreeResult } from '@shared/types'
import { CHECK_AGAIN_MS } from '@/lib/pace'

// Git worktrees: what the last search found, and how each removal went. Nothing is searched until the view first opens.
export function useWorktrees() {
  const [report, setReport] = useState<WorktreeReport | null>(null)
  const [checking, setChecking] = useState(false)
  const [removing, setRemoving] = useState<string | null>(null)
  const [results, setResults] = useState<Record<string, WorktreeResult>>({})

  const checkedAt = useRef(0)

  // Opening the view shows what the last check found. Checking runs other programs, so it is not repeated each time.
  function checkIfOld(): void {
    if (Date.now() - checkedAt.current > CHECK_AGAIN_MS) void check()
  }

  async function check(): Promise<void> {
    if (!window.stow || checking) return
    checkedAt.current = Date.now()
    setChecking(true)
    try {
      setReport(await window.stow.worktrees())
      setResults({})
    } finally {
      setChecking(false)
    }
  }

  // Resolves to the bytes that moved to the Bin once the row is gone, or null when it stayed.
  async function remove(filePath: string): Promise<number | null> {
    if (!window.stow || removing) return null
    setRemoving(filePath)
    try {
      const result = await window.stow.removeWorktree(filePath)
      setResults((existing) => ({ ...existing, [filePath]: result }))
      if (result.ok) setReport((existing) => (existing ? { ...existing, worktrees: withoutGone(existing.worktrees, result.gone) } : existing))
      return result.ok ? result.bytes : null
    } finally {
      setRemoving(null)
    }
  }

  return { report, checking, removing, results, check, checkIfOld, remove }
}
