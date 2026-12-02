import { useEffect, useRef, useState } from 'react'
import type { Worktree } from '@shared/types'
import { criticalNote } from '@shared/critical'
import { CriticalWarning } from '@/components/inspector/CriticalWarning'
import { removalLine } from '@/components/worktrees/WorktreeDetails'
import { buttonVariants } from '@/components/ui/button'
import { BIN } from '@/lib/bin'
import { formatBytes } from '@/lib/format'

export function RemoveWorktreeDialog({ worktree, onCancel, onConfirm }: { worktree: Worktree | null; onCancel: () => void; onConfirm: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [understood, setUnderstood] = useState(false)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog || !worktree || dialog.open) return
    dialog.setAttribute('closedby', 'any')
    dialog.showModal()
    dialog.querySelector<HTMLButtonElement>('[value="cancel"]')?.focus()
  }, [worktree])

  useEffect(() => setUnderstood(false), [worktree])

  const note = worktree ? criticalNote(worktree.path) : null
  const critical = note?.level === 'critical'
  const missing = worktree?.state === 'missing'
  return (
    <dialog
      ref={ref}
      className="trash-dialog"
      aria-labelledby="remove-worktree-title"
      onClose={(event) => {
        const value = event.currentTarget.returnValue
        event.currentTarget.returnValue = ''
        if (value === 'confirm') onConfirm()
        else onCancel()
      }}
    >
      {worktree && (
        <form method="dialog" className="p-6">
          <h2 id="remove-worktree-title" className="font-display text-[1.35rem] leading-tight tracking-tight">
            {missing ? 'Tidy git’s list of worktrees?' : `Move the worktree “${worktree.name}” to the ${BIN}?`}
          </h2>
          <p className="text-mist mt-3 text-sm leading-relaxed">{removalLine(worktree)}</p>
          {!missing && (
            <p className="text-mist mt-2 text-sm leading-relaxed">
              Putting it back from the {BIN} returns the files, but git will no longer list it as a worktree.
            </p>
          )}
          {note && note.title !== 'A git worktree' && <CriticalWarning note={note} className="mt-3" />}
          <p className="mt-3 font-mono text-[11px] leading-relaxed break-all">
            {worktree.path}
            {worktree.bytes > 0 && <span className="text-mist"> · {formatBytes(worktree.bytes)}</span>}
          </p>
          {critical && (
            <label className="mt-4 flex items-start gap-2.5 text-sm leading-relaxed">
              <input type="checkbox" className="accent-coral mt-1 size-4 shrink-0" checked={understood} onChange={(event) => setUnderstood(event.currentTarget.checked)} />
              <span>I know what this is and want to move it anyway.</span>
            </label>
          )}
          <div className="mt-6 flex justify-end gap-2">
            <button value="cancel" className={buttonVariants({ variant: 'outline' })}>
              Cancel
            </button>
            <button value="confirm" disabled={critical && !understood} className={buttonVariants({ variant: 'destructive' })}>
              {missing ? 'Tidy up' : `Move to ${BIN}`}
            </button>
          </div>
        </form>
      )}
    </dialog>
  )
}
