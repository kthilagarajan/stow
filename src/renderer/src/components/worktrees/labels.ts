import type { Verdict, Worktree } from '@shared/types'
import { verdicts } from '@/lib/verdicts'

// Worktree verdicts use the shelf colours with words that fit a checkout.
export const worktreeVerdict: Record<Exclude<Verdict, 'mandatory'>, { label: string; hint: string }> = {
  clear: { label: 'Safe to remove', hint: 'Clean, and its work is already merged. Or the folder is gone and only git’s note is left.' },
  optional: { label: 'Your call', hint: 'Clean, so nothing is lost: the branch and its commits stay in the repository. It is not merged yet.' },
  keep: { label: 'Keep', hint: 'Holds work git cannot find anywhere else, or is locked. Spaera leaves it where it is.' }
}

export function verdictFor(worktree: Worktree): { label: string; hint: string; color: string; badge: string } {
  const verdict = worktree.verdict === 'mandatory' ? 'keep' : worktree.verdict
  return { ...worktreeVerdict[verdict], color: verdicts[verdict].bin, badge: verdicts[verdict].badge }
}

export function branchLabel(worktree: Worktree): string | undefined {
  if (worktree.branch) return worktree.branch
  if (worktree.state === 'linked') return worktree.head ? `detached at ${worktree.head}` : 'detached'
  return undefined
}
