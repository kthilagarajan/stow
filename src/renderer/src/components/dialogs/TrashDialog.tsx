import { useEffect, useRef, useState } from 'react'
import type { TrashTarget } from '@shared/types'
import { buttonVariants } from '@/components/ui/button'
import { formatBytes } from '@/lib/format'
import { BIN } from '@/lib/bin'
import { criticalNote } from '@shared/critical'
import { CriticalWarning } from '@/components/inspector/CriticalWarning'

export function TrashDialog({
  targets,
  onCancel,
  onConfirm,
  asker
}: {
  targets: TrashTarget[] | null
  onCancel: () => void
  onConfirm: () => void
  // Set when Claude asked for this move: who asked, and the reason Claude gave, shown as its words.
  asker?: { name: string; reason: string }
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const open = Boolean(targets && targets.length > 0)
  const [understood, setUnderstood] = useState(false)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog || !open || dialog.open) return
    dialog.setAttribute('closedby', 'any')
    dialog.showModal()
    dialog.querySelector<HTMLButtonElement>('[value="cancel"]')?.focus()
  }, [open, targets])

  // A request can be withdrawn while the dialog shows, for example when Claude stops waiting.
  useEffect(() => {
    const dialog = ref.current
    if (dialog && !open && dialog.open) dialog.close()
  }, [open])

  useEffect(() => setUnderstood(false), [targets])

  const many = (targets?.length ?? 0) > 1
  const cautious = targets?.some((target) => target.verdict !== 'clear') ?? false
  // Keep is only offered for things inside a folder the person opened themselves, which Spaera cannot vouch for.
  const unknown = targets?.some((target) => target.verdict === 'keep') ?? false
  const shown = targets?.slice(0, 8) ?? []
  const extra = (targets?.length ?? 0) - shown.length
  const notes = (targets ?? []).map((target) => ({ target, note: criticalNote(target.path) }))
  const critical = notes.filter((entry) => entry.note?.level === 'critical')
  const single = notes.length === 1 ? notes[0]?.note ?? null : null
  const blocked = critical.length > 0 && !understood
  const bytes = targets?.reduce((sum, target) => sum + (target.bytes ?? 0), 0) ?? 0

  return (
    <dialog
      ref={ref}
      className="trash-dialog"
      aria-labelledby="trash-title"
      onClose={(event) => {
        const value = event.currentTarget.returnValue
        event.currentTarget.returnValue = ''
        if (value === 'confirm') onConfirm()
        else onCancel()
      }}
    >
      {targets && targets.length > 0 && (
        <form method="dialog" className="p-6">
          {asker && (
            <p className="text-harbor mb-2 text-[11px] font-semibold tracking-[0.08em] uppercase">{asker.name} asks</p>
          )}
          <h2 id="trash-title" className="font-display text-[1.35rem] leading-tight tracking-tight">
            {many ? `Move ${targets.length} items to the ${BIN}?` : `Move “${targets[0]?.title}” to the ${BIN}?`}
          </h2>
          {many ? (
            <p className="text-mist mt-3 text-sm leading-relaxed">
              {cautious
                ? `Some of these are not caches. If one of them is the only copy, the ${BIN} is the way back.`
                : `They stay in the ${BIN} until you empty it or put them back. Apps rebuild caches.`}
            </p>
          ) : null}
          {asker && asker.reason && (
            <blockquote className="border-line bg-fog/50 mt-3 rounded-xl border px-3 py-2.5 text-sm leading-relaxed">
              <span className="text-mist block text-xs">{asker.name} says</span>
              {asker.reason}
            </blockquote>
          )}
          {unknown && (
            <p role="alert" className="border-coral/30 bg-coral/10 text-coral mt-3 rounded-xl border px-3 py-2.5 text-sm leading-relaxed">
              {many ? 'Spaera does not recognise some of these.' : 'Spaera does not recognise this.'} No app will rebuild {many ? 'them' : 'it'}, and
              it could be your only copy. Check it in Finder first. Until you empty the {BIN}, you can put {many ? 'them' : 'it'} back.
            </p>
          )}
          {single && <CriticalWarning note={single} className="mt-3" />}
          {many && critical.length > 0 && (
            <CriticalWarning
              note={{
                level: 'critical',
                title: critical.length === 1 ? `${critical[0]?.target.title} needs care` : `${critical.length} of these need care`,
                message: critical.map((entry) => `${entry.target.title}: ${entry.note?.message}`).join(' ')
              }}
              className="mt-3"
            />
          )}
          {many ? (
            <ul className="mt-4 flex flex-col gap-1.5">
              {shown.map((target) => (
                <li key={target.path} className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="min-w-0 truncate font-semibold">{target.title}</span>
                  {target.bytes !== undefined && <span className="shrink-0 font-mono text-xs">{formatBytes(target.bytes)}</span>}
                </li>
              ))}
              {extra > 0 && <li className="text-mist text-sm">and {extra} more</li>}
              {bytes > 0 && <li className="text-mist pt-1 font-mono text-xs">{formatBytes(bytes)} together</li>}
            </ul>
          ) : (
            <>
              <p className="text-mist mt-3 text-sm leading-relaxed">
                {targets[0]?.verdict === 'clear'
                  ? `${targets[0].summary} It stays in the ${BIN} until you empty it or put it back.`
                  : `${targets[0]?.summary} This is not a cache. If this is the only copy, the ${BIN} is the way back.`}
              </p>
              <p className="mt-3 font-mono text-[11px] leading-relaxed break-all">{targets[0]?.path}</p>
            </>
          )}
          {critical.length > 0 && (
            <label className="mt-4 flex items-start gap-2.5 text-sm leading-relaxed">
              <input
                type="checkbox"
                className="accent-coral mt-1 size-4 shrink-0"
                checked={understood}
                onChange={(event) => setUnderstood(event.currentTarget.checked)}
              />
              <span>I know what {critical.length === 1 ? 'this is' : 'these are'} and want to move {critical.length === 1 ? 'it' : 'them'} anyway.</span>
            </label>
          )}
          <div className="mt-6 flex justify-end gap-2">
            <button value="cancel" className={buttonVariants({ variant: 'outline' })}>
              Cancel
            </button>
            <button value="confirm" disabled={blocked} className={buttonVariants({ variant: 'destructive' })}>
              Move to {BIN}
            </button>
          </div>
        </form>
      )}
    </dialog>
  )
}
