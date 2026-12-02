import { useEffect, useRef, useState } from 'react'
import { remoteCriticalNote } from '@shared/remote/critical'
import { CriticalWarning } from '@/components/inspector/CriticalWarning'
import { buttonVariants } from '@/components/ui/button'
import { formatBytes } from '@/lib/format'
import { binFor } from '@/lib/remote'
import type { RemoteTarget } from './focus'

// Asks before anything on another machine moves to its Bin; a critical note needs a second yes,
// and the agent refuses critical things unless that yes comes with the request.
export function RemoteTrashDialog({
  target,
  onCancel,
  onConfirm
}: {
  target: RemoteTarget | null
  onCancel: () => void
  onConfirm: (confirmCritical: boolean) => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [understood, setUnderstood] = useState(false)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog || !target || dialog.open) return
    dialog.setAttribute('closedby', 'any')
    dialog.showModal()
    dialog.querySelector<HTMLButtonElement>('[value="cancel"]')?.focus()
  }, [target])

  useEffect(() => setUnderstood(false), [target])

  const note = target ? remoteCriticalNote(target.path, target.machine.os) : null
  const critical = note?.level === 'critical'
  const bin = target ? binFor(target.machine.os) : ''

  return (
    <dialog
      ref={ref}
      className="trash-dialog"
      aria-labelledby="remote-trash-title"
      onClose={(event) => {
        const value = event.currentTarget.returnValue
        event.currentTarget.returnValue = ''
        if (value === 'confirm') onConfirm(critical && understood)
        else onCancel()
      }}
    >
      {target && (
        <form method="dialog" className="p-6">
          <h2 id="remote-trash-title" className="font-display text-[1.35rem] leading-tight tracking-tight">
            Move “{target.title}” to the {bin} on {target.machine.name}?
          </h2>
          <p className="text-mist mt-3 text-sm leading-relaxed">
            {target.verdict === 'clear'
              ? `${target.summary} It stays in the ${bin} on that machine until someone empties it there.`
              : `${target.summary} This is not a cache. If it is the only copy, the ${bin} on ${target.machine.name} is the way back.`}
          </p>
          <CriticalWarning note={note} className="mt-3" />
          <p className="mt-3 flex items-baseline justify-between gap-3">
            <span className="min-w-0 font-mono text-[11px] leading-relaxed break-all">{target.path}</span>
            <span className="shrink-0 font-mono text-xs">{formatBytes(target.bytes)}</span>
          </p>
          {critical && (
            <label className="mt-4 flex items-start gap-2.5 text-sm leading-relaxed">
              <input
                type="checkbox"
                className="accent-coral mt-1 size-4 shrink-0"
                checked={understood}
                onChange={(event) => setUnderstood(event.currentTarget.checked)}
              />
              <span>I know what this is and want to move it anyway.</span>
            </label>
          )}
          <div className="mt-6 flex justify-end gap-2">
            <button value="cancel" className={buttonVariants({ variant: 'outline' })}>
              Cancel
            </button>
            <button value="confirm" disabled={critical && !understood} className={buttonVariants({ variant: 'destructive' })}>
              Move to {bin}
            </button>
          </div>
        </form>
      )}
    </dialog>
  )
}
