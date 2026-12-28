import type { MouseEvent } from 'react'
import type { Worktree } from '@shared/types'
import { groupWorktrees, safeWorktrees } from '@shared/worktrees'
import { FolderX, GitBranch, RefreshCw, Unlink } from 'lucide-react'
import { ListRow } from '@/components/common/ListRow'
import { RowSkeletons } from '@/components/common/Skeletons'
import { ScrollArea } from '@/components/ui/scroll-area'
import { buttonVariants } from '@/components/ui/button'
import { formatBytes } from '@/lib/format'
import { branchLabel, verdictFor } from './labels'

function RowIcon({ worktree }: { worktree: Worktree }) {
  const Icon = worktree.state === 'missing' ? FolderX : worktree.state === 'orphan' ? Unlink : GitBranch
  return <Icon className="text-harbor size-5 shrink-0" aria-hidden />
}

// The middle pane for git worktrees: every extra checkout found on this Mac, grouped by repository.
export function WorktreesView({
  worktrees,
  git,
  checking,
  selectedPath,
  compact,
  onSelect,
  onMenu,
  onCheck
}: {
  worktrees: Worktree[] | null
  git: boolean
  checking: boolean
  selectedPath: string | null
  compact: boolean
  onSelect: (filePath: string | null) => void
  onMenu: (event: MouseEvent, worktree: Worktree) => void
  onCheck: () => void
}) {
  const groups = worktrees ? groupWorktrees(worktrees) : []
  const safe = worktrees ? safeWorktrees(worktrees) : null
  let index = 0

  return (
    <>
      <div className="px-4 pt-4 pb-3 compact:px-3 compact:pt-3 compact:pb-2">
        <div className="flex items-end justify-between gap-3">
          <h1 className="font-display text-[1.65rem] leading-none tracking-tight compact:text-xl">Git worktrees</h1>
          <button type="button" disabled={checking} onClick={onCheck} className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
            <RefreshCw className={checking ? 'animate-spin motion-reduce:animate-none' : undefined} aria-hidden />
            {checking ? 'Looking…' : 'Check again'}
          </button>
        </div>
        {!compact && (
          <p className="text-mist mt-2 text-sm leading-relaxed">
            Extra checkouts of a repository, made with git worktree or by coding agents like Claude Code, Cursor and Codex. Each one holds a full copy of
            the project, often with its own dependencies. Spaera checks each with git and only removes clean ones.
          </p>
        )}
        {safe && safe.count > 0 && (
          <p className="bg-coral/10 text-coral mt-3 rounded-xl px-3 py-2 text-sm compact:mt-2 compact:rounded-lg compact:py-1.5">
            <span className="font-semibold">
              {safe.count} clean, merged {safe.count === 1 ? 'worktree holds' : 'worktrees hold'} {formatBytes(safe.bytes)}.
            </span>{' '}
            Their work is already in the main branch.
          </p>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        <ScrollArea className="h-full">
          <div className="px-3 pb-4 compact:px-2 compact:pb-2">
            {!worktrees ? (
              <RowSkeletons compact={compact} count={5} label="Looking for git worktrees" />
            ) : (
              <>
                {!git && (
                  <p className="text-mist px-1 pb-3 text-sm leading-relaxed">
                    Git is not installed, so Spaera can only find leftovers whose repository is gone. Install the Command Line Tools with xcode-select
                    --install to see the rest.
                  </p>
                )}
                {worktrees.length === 0 && (
                  <p className="text-mist px-1 py-6 text-center text-sm">No worktrees in your home folder. Every repository has just its main checkout.</p>
                )}
                <div className="flex flex-col gap-4 compact:gap-2">
                  {groups.map((group) => (
                    <section key={group.repo ?? 'gone'} aria-label={group.name}>
                      <div className="flex items-baseline justify-between gap-3 px-1 pb-1.5 compact:pb-1">
                        <span className="flex min-w-0 items-baseline gap-2">
                          <span className="shrink-0 text-sm font-semibold tracking-tight">{group.name}</span>
                          <span className="text-mist truncate font-mono text-[11px]">
                            {group.repo ?? 'Their repository was deleted or moved'}
                          </span>
                        </span>
                        <span className="text-mist shrink-0 font-mono text-[11px]">
                          {group.worktrees.length} · {formatBytes(group.bytes)}
                        </span>
                      </div>
                      <ul className="flex flex-col gap-1.5 compact:gap-0.5">
                        {group.worktrees.map((worktree) => (
                          <ListRow
                            key={worktree.path}
                            index={index++}
                            title={worktree.name}
                            tag={branchLabel(worktree) === worktree.name ? undefined : branchLabel(worktree)}
                            bytes={worktree.bytes}
                            pending={checking}
                            summary={worktree.madeBy ? `${worktree.madeBy} · ${worktree.summary}` : worktree.summary}
                            color={verdictFor(worktree).color}
                            icon={<RowIcon worktree={worktree} />}
                            selected={worktree.path === selectedPath}
                            compact={compact}
                            onClick={() => onSelect(worktree.path === selectedPath ? null : worktree.path)}
                            onMenu={(event) => onMenu(event, worktree)}
                          />
                        ))}
                      </ul>
                    </section>
                  ))}
                </div>
              </>
            )}
          </div>
        </ScrollArea>
      </div>
    </>
  )
}
