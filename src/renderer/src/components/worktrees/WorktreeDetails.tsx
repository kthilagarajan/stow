import type { ReactNode } from 'react'
import type { Worktree, WorktreeResult } from '@shared/types'
import { criticalNote } from '@shared/critical'
import { FolderSearch, Trash2, Eraser } from 'lucide-react'
import { ActionTile } from '@/components/common/ActionTile'
import { CriticalWarning } from '@/components/inspector/CriticalWarning'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { BIN } from '@/lib/bin'
import { formatBytes, formatDate } from '@/lib/format'
import { branchLabel, verdictFor } from './labels'

function baseName(filePath: string): string {
  return filePath.slice(filePath.lastIndexOf('/') + 1)
}

// What removing it does, in the words the dialog repeats.
export function removalLine(worktree: Worktree): string {
  const repo = worktree.repo ? baseName(worktree.repo) : 'its repository'
  if (worktree.state === 'missing')
    return `Only git’s note is left. Spaera runs git worktree prune in ${repo}, which also clears any other missing ones there. Nothing on disk changes.`
  if (worktree.state === 'orphan')
    return `Its repository is gone, so git cannot check it for unsaved work. Spaera moves the folder to the ${BIN}, so you can put it back.`
  const branch = worktree.branch ? `The branch ${worktree.branch} and its commits stay` : 'Its commits stay'
  return `Spaera moves the folder to the ${BIN}, then runs git worktree prune in ${repo} so git forgets it. ${branch} in the repository.`
}

function keepLine(worktree: Worktree): string {
  if (worktree.locked !== null) return 'Someone locked it, often a coding agent that is still using it. Unlock it with git worktree unlock, then check again.'
  if (worktree.changes > 0) return 'Commit or stash the changes, then check again. Spaera never removes work git cannot find anywhere else.'
  if (worktree.onlyHere) return 'Its commits are on no branch, so removing it would lose them. Make a branch for them, then check again.'
  return 'Spaera leaves it where it is.'
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-sm">
      <dt className="text-mist shrink-0">{label}</dt>
      <dd className="min-w-0 truncate text-right">{children}</dd>
    </div>
  )
}

// The details pane for a worktree: what git says about it, and what removing it does.
export function WorktreeDetails({
  worktree,
  removing,
  result,
  onRemove,
  onReveal
}: {
  worktree: Worktree | null
  removing: boolean
  result: WorktreeResult | undefined
  onRemove: () => void
  onReveal: () => void
}) {
  if (!worktree) {
    return (
      <Card className="h-full">
        <CardHeader>
          <h2 className="font-display text-lg tracking-tight">Details</h2>
        </CardHeader>
        <CardContent>
          <p className="text-mist text-sm leading-relaxed">Select a worktree to read what git says about it, and what Spaera will do with it.</p>
        </CardContent>
      </Card>
    )
  }

  const style = verdictFor(worktree)
  // The worktree note itself points here, so only other warnings are worth repeating.
  const note = criticalNote(worktree.path)
  const shown = note && note.title !== 'A git worktree' ? note : null
  const linked = worktree.state === 'linked'
  return (
    <Card className="h-full">
      <CardHeader>
        <div className="flex items-start justify-between gap-3">
          <h2 className="font-display min-w-0 pt-1 text-lg leading-tight tracking-tight break-all compact:text-base">{worktree.name}</h2>
          <Tooltip>
            <TooltipTrigger asChild>
              <Badge className={style.badge}>{style.label}</Badge>
            </TooltipTrigger>
            <TooltipContent>{style.hint}</TooltipContent>
          </Tooltip>
        </div>
        <p className="font-mono text-sm">{worktree.state === 'missing' ? 'Folder gone' : formatBytes(worktree.bytes)}</p>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 compact:gap-3">
        <p className="text-mist font-mono text-[11px] leading-relaxed break-all">{worktree.path}</p>
        <p className="text-sm leading-relaxed">{worktree.summary}</p>
        <dl className="flex flex-col gap-1.5">
          <Fact label="Repository">{worktree.repo ? baseName(worktree.repo) : 'Gone'}</Fact>
          {branchLabel(worktree) && <Fact label="Branch">{branchLabel(worktree)}</Fact>}
          {worktree.madeBy && <Fact label="Made by">{worktree.madeBy}</Fact>}
          {linked && <Fact label="Uncommitted">{worktree.changes === 0 ? 'Nothing' : `${worktree.changes} ${worktree.changes === 1 ? 'file' : 'files'}`}</Fact>}
          {linked && worktree.branch && (
            <Fact label="Not pushed">{worktree.unpushed === null ? 'No upstream branch' : worktree.unpushed === 0 ? 'Nothing' : `${worktree.unpushed} ${worktree.unpushed === 1 ? 'commit' : 'commits'}`}</Fact>
          )}
          {linked && <Fact label="Merged">{worktree.mergedInto ? `Into ${worktree.mergedInto}` : 'Not yet'}</Fact>}
          {worktree.committed !== null && <Fact label="Last commit">{formatDate(worktree.committed)}</Fact>}
        </dl>
        {worktree.state !== 'missing' && (
          <div className="grid auto-cols-fr grid-flow-col gap-2 compact:gap-1.5">
            <ActionTile icon={FolderSearch} label="Reveal" hint="Reveal in Finder" onClick={onReveal} />
          </div>
        )}
        <Separator />
        {worktree.removable ? (
          <>
            <p className="text-mist text-sm leading-relaxed">{removalLine(worktree)}</p>
            <Button variant="destructive" className="h-10 w-full compact:h-8" disabled={removing} onClick={onRemove}>
              {worktree.state === 'missing' ? <Eraser aria-hidden /> : <Trash2 aria-hidden />}
              {removing ? 'Removing…' : worktree.state === 'missing' ? 'Tidy git’s list' : `Move to ${BIN}`}
              {!removing && worktree.bytes > 0 && <span className="font-mono text-xs font-normal opacity-80">{formatBytes(worktree.bytes)}</span>}
            </Button>
          </>
        ) : (
          <p className="text-sm leading-relaxed">{keepLine(worktree)}</p>
        )}
        <CriticalWarning note={shown} />
        {result && !result.ok && (
          <p role="alert" className="text-coral text-sm leading-relaxed">
            {result.error}
          </p>
        )}
      </CardContent>
    </Card>
  )
}
