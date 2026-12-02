import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReadyEntry, ReadyPlan } from '@shared/ready'
import type { TrashTarget } from '@shared/types'
import { criticalNote } from '@shared/critical'
import { buttonVariants } from '@/components/ui/button'
import { BIN } from '@/lib/bin'
import { formatBytes } from '@/lib/format'
import { verdicts } from '@/lib/verdicts'
import { cn } from '@/lib/utils'

// Everything the last scan says can go, in one list. Safe rows start ticked; optional rows wait for you.
export function ReadyDialog({ plan, open, onCancel, onConfirm }: { plan: ReadyPlan; open: boolean; onCancel: () => void; onConfirm: (targets: TrashTarget[]) => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [ticked, setTicked] = useState<Set<string>>(new Set())

  useEffect(() => {
    if (!open) return
    setTicked(new Set(plan.safe.filter((entry) => !needsCare(entry)).map((entry) => entry.path)))
    const dialog = ref.current
    if (!dialog || dialog.open) return
    dialog.setAttribute('closedby', 'any')
    dialog.showModal()
    dialog.querySelector<HTMLButtonElement>('[value="cancel"]')?.focus()
  }, [open])

  const all = useMemo(() => [...plan.safe, ...plan.optional], [plan])
  const picked = all.filter((entry) => ticked.has(entry.path))
  const bytes = picked.reduce((sum, entry) => sum + entry.bytes, 0)

  function toggle(entry: ReadyEntry, on: boolean): void {
    setTicked((current) => {
      const next = new Set(current)
      if (on) next.add(entry.path)
      else next.delete(entry.path)
      return next
    })
  }

  return (
    <dialog
      ref={ref}
      className="trash-dialog ready-dialog"
      aria-labelledby="ready-title"
      onClose={(event) => {
        const value = event.currentTarget.returnValue
        event.currentTarget.returnValue = ''
        if (value === 'confirm' && picked.length > 0) onConfirm(picked.map(({ path, title, verdict, summary, bytes }) => ({ path, title, verdict, summary, bytes })))
        else onCancel()
      }}
    >
      {open && (
        <form method="dialog" className="flex max-h-[min(640px,calc(100vh-64px))] flex-col p-6">
          <h2 id="ready-title" className="font-display text-[1.35rem] leading-tight tracking-tight">
            Ready to free
          </h2>
          <p className="text-mist mt-2 text-sm leading-relaxed">
            From the last scan. Safe rows are ticked because apps rebuild them. Optional rows are yours to decide. Everything goes to the {BIN}, so you can put it back.
          </p>
          <div className="-mx-2 mt-4 min-h-0 flex-1 overflow-y-auto px-2">
            <Section title={verdicts.clear.label} entries={plan.safe} ticked={ticked} onToggle={toggle} />
            <Section title={`${verdicts.optional.label} · have a look first`} entries={plan.optional} ticked={ticked} onToggle={toggle} />
          </div>
          <div className="border-line/70 mt-4 flex items-center justify-between gap-3 border-t pt-4">
            <span className="text-mist font-mono text-xs">{picked.length > 0 ? `${picked.length} picked · ${formatBytes(bytes)}` : 'Nothing picked'}</span>
            <div className="flex gap-2">
              <button value="cancel" className={buttonVariants({ variant: 'outline' })}>
                Cancel
              </button>
              <button value="confirm" disabled={picked.length === 0} className={buttonVariants({ variant: 'destructive' })}>
                Move to {BIN}
              </button>
            </div>
          </div>
        </form>
      )}
    </dialog>
  )
}

// Things that hurt to lose are never ticked from here. Their own row asks for a second yes.
function needsCare(entry: ReadyEntry): boolean {
  return criticalNote(entry.path)?.level === 'critical'
}

function Section({ title, entries, ticked, onToggle }: { title: string; entries: ReadyEntry[]; ticked: Set<string>; onToggle: (entry: ReadyEntry, on: boolean) => void }) {
  if (entries.length === 0) return null
  return (
    <section className="mb-4 last:mb-0">
      <h3 className="text-mist mb-1.5 text-[11px] font-semibold tracking-[0.08em] uppercase">{title}</h3>
      <ul className="flex flex-col gap-1">
        {entries.map((entry) => {
          const care = needsCare(entry)
          return (
            <li key={entry.path}>
              <label className={cn('hover:bg-fog/60 flex items-center gap-3 rounded-xl px-2 py-1.5', care ? 'cursor-default opacity-70' : 'cursor-pointer')}>
                <input
                  type="checkbox"
                  className="accent-harbor size-4 shrink-0"
                  checked={ticked.has(entry.path)}
                  disabled={care}
                  onChange={(event) => onToggle(entry, event.currentTarget.checked)}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2">
                    <span className="truncate text-sm font-semibold">{entry.title}</span>
                    {entry.label !== entry.title && <span className="text-mist shrink-0 truncate text-xs">{entry.label}</span>}
                  </span>
                  <span className="text-mist block truncate text-xs">{care ? 'Needs care. Move it from its own row.' : entry.summary}</span>
                </span>
                <span className="shrink-0 font-mono text-xs">{formatBytes(entry.bytes)}</span>
              </label>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
