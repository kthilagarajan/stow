import { useEffect, useRef, useState } from 'react'
import { CalendarClock } from 'lucide-react'
import type { RemoteMachine } from '@shared/remote/protocol'
import { canClean } from '@shared/remote/plan'
import { BELOW_GB_CHOICES, describeRule, scheduledPicks, type CleanupRule, type CleanupRun } from '@shared/remote/schedule'
import { Skeleton } from '@/components/common/Skeletons'
import { Button } from '@/components/ui/button'
import type { Remote } from '@/hooks/useRemote'
import { formatBytes, formatDate } from '@/lib/format'
import { binFor } from '@/lib/remote'

function runLine(run: CleanupRun): string {
  const when = formatDate(run.at)
  if (run.skipped) return `${when} · skipped. ${run.skipped}`
  const why = run.reason === 'weekly' ? 'weekly' : 'low space'
  if (run.moved === 0) return `${when} · ${why} · nothing to move`
  return `${when} · ${why} · ${formatBytes(run.freedBytes)} from ${run.moved} ${run.moved === 1 ? 'thing' : 'things'}${run.failed ? `, ${run.failed} left` : ''}`
}

// Details pane › Scheduled cleanup: the rule its agent runs, what it would take now, and recent runs.
export function ScheduleSection({ machine, remote }: { machine: RemoteMachine; remote: Remote }) {
  const view = remote.view(machine.id)
  const saved = view.cleanup?.rule ?? null
  const [weekly, setWeekly] = useState(false)
  const [belowGb, setBelowGb] = useState<number | null>(null)
  const asked = useRef<string | null>(null)

  // Asks once each time the machine comes online without a schedule loaded.
  useEffect(() => {
    const key = `${machine.id}:${machine.online}`
    if (!machine.online || view.cleanup || asked.current === key) return
    asked.current = key
    remote.loadCleanup(machine.id)
  }, [machine.id, machine.online, view.cleanup, remote])

  useEffect(() => {
    setWeekly(saved?.weekly ?? false)
    setBelowGb(saved?.belowGb ?? null)
  }, [saved?.weekly, saved?.belowGb, machine.id])

  const allowed = remote.plan ? canClean(remote.plan) : false
  const draft: CleanupRule | null = weekly || belowGb !== null ? { weekly, belowGb } : null
  const changed = JSON.stringify(draft) !== JSON.stringify(saved)
  const picks = view.scan ? scheduledPicks(view.scan.places, machine.os) : null
  const bin = binFor(machine.os)

  return (
    <section aria-labelledby="schedule-title" className="flex flex-col gap-2.5">
      <h3 id="schedule-title" className="flex items-center gap-2 text-sm font-semibold tracking-tight">
        <CalendarClock aria-hidden className="text-harbor size-4" />
        Scheduled cleanup
      </h3>
      {!view.cleanup ? (
        machine.online ? (
          <Skeleton className="h-16 w-full" />
        ) : (
          <p className="text-mist text-xs leading-relaxed">Shown when {machine.name} is online.</p>
        )
      ) : (
        <>
          <p className="text-mist text-xs leading-relaxed">
            {describeRule(saved)}. It runs on {machine.name} even while this Mac is asleep, only takes what is safe to delete, and moves it to the {bin}.
          </p>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={weekly} disabled={!allowed} onChange={(event) => setWeekly(event.target.checked)} className="accent-harbor size-4" />
            Every week
          </label>
          <label className="flex items-center gap-2 text-sm">
            <span className="shrink-0">When free space is under</span>
            <select
              value={belowGb ?? ''}
              disabled={!allowed}
              onChange={(event) => setBelowGb(event.target.value ? Number(event.target.value) : null)}
              className="border-line bg-sheet focus-visible:outline-harbor h-7 rounded-md border px-1.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              <option value="">never</option>
              {BELOW_GB_CHOICES.map((gb) => (
                <option key={gb} value={gb}>
                  {gb} GB
                </option>
              ))}
            </select>
          </label>
          <p className="text-mist text-xs leading-relaxed">
            {picks === null
              ? 'Scan to see what it would move.'
              : picks.length === 0
                ? 'Right now there is nothing it would move.'
                : `Right now it would move ${picks.length} ${picks.length === 1 ? 'thing' : 'things'}, ${formatBytes(picks.reduce((sum, pick) => sum + pick.bytes, 0))}.`}
          </p>
          {!allowed && <p className="text-coral text-xs leading-relaxed">Scheduled cleanup needs Spaera Plus. Existing schedules pause until it is renewed.</p>}
          {changed && (
            <Button size="sm" disabled={!allowed || view.savingCleanup || !machine.online} onClick={() => remote.setSchedule(machine.id, draft)}>
              {view.savingCleanup ? 'Saving…' : draft ? 'Save schedule' : 'Turn off'}
            </Button>
          )}
          {view.cleanup.runs.length > 0 && (
            <ul className="text-mist flex flex-col gap-1 text-xs leading-relaxed">
              {view.cleanup.runs.slice(0, 3).map((run) => (
                <li key={run.at}>{runLine(run)}</li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
