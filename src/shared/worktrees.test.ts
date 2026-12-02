import assert from 'node:assert/strict'
import type { Worktree } from './types'
import { groupWorktrees, safeWorktrees, withoutGone } from './worktrees'

function row(path: string, repo: string | null, bytes: number, verdict: Worktree['verdict'] = 'optional', removable = true): Worktree {
  return {
    path,
    name: path.slice(path.lastIndexOf('/') + 1),
    repo,
    state: repo ? 'linked' : 'orphan',
    branch: null,
    head: null,
    bytes,
    changes: 0,
    unpushed: null,
    mergedInto: null,
    onlyHere: false,
    locked: null,
    madeBy: null,
    committed: null,
    verdict,
    summary: '',
    removable
  }
}

const rows = [
  row('/Users/alex/.claude/worktrees/notes/tidy', null, 900),
  row('/Users/alex/Code/ledger-hotfix', '/Users/alex/Code/ledger', 100, 'keep', false),
  row('/Users/alex/Projects/atlas/.claude/worktrees/fix', '/Users/alex/Projects/atlas', 400, 'clear'),
  row('/Users/alex/Projects/atlas-release', '/Users/alex/Projects/atlas', 300, 'clear'),
  row('/Users/alex/Code/ledger/.worktrees/old', '/Users/alex/Code/ledger', 0, 'clear')
]

const groups = groupWorktrees(rows)
assert.deepEqual(
  groups.map((group) => [group.name, group.bytes]),
  [
    ['atlas', 700],
    ['ledger', 100],
    ['Repository gone', 900]
  ]
)
assert.deepEqual(
  groups[0]?.worktrees.map((worktree) => worktree.name),
  ['fix', 'atlas-release']
)
assert.deepEqual(safeWorktrees(rows), { count: 3, bytes: 700 })
assert.deepEqual(
  withoutGone(rows, ['/Users/alex/Code/ledger-hotfix']).map((worktree) => worktree.name),
  ['tidy', 'fix', 'atlas-release', 'old']
)

console.log('worktrees ok')
