import { useEffect, useRef, type ReactNode } from 'react'
import { CalendarClock, HardDrive } from 'lucide-react'
import { DEFAULT_ALERT_GB } from '@shared/remote/alerts'
import type { RemoteMachine } from '@shared/remote/protocol'
import { scheduledPicks } from '@shared/remote/schedule'
import type { VolumeInfo } from '@shared/types'
import { buttonVariants } from '@/components/ui/button'
import { useMachineAlertLevel } from '@/hooks/useMachineAlerts'
import type { Remote } from '@/hooks/useRemote'
import { formatBytes, formatDate } from '@/lib/format'
import { statusLine } from '@/lib/remote'
import { cn } from '@/lib/utils'
import { LiveDot, OsIcon } from './icons'

const GB = 1024 ** 3

interface Space {
  free: number
  total: number | null
  at: number
}

// The newest free-space reading for a machine: its last scan or its last report, whichever is later.
function spaceOf(machine: RemoteMachine, remote: Remote): Space | null {
  const scan = remote.view(machine.id).scan
  const fromScan = scan?.freeBytes != null ? { free: scan.freeBytes, total: scan.totalBytes, at: scan.scannedAt } : null
  const fromReport = machine.freeBytes != null ? { free: machine.freeBytes, total: machine.totalBytes, at: machine.reportedAt ?? 0 } : null
  if (!fromScan) return fromReport
  if (!fromReport) return fromScan
  return fromReport.at > fromScan.at ? fromReport : fromScan
}

// All machines at a glance: free space, what is safe to free, and which clean themselves. Picking one shows it.
export function FleetDialog({
  open,
  remote,
  volume,
  readyBytes,
  onPick,
  onClose
}: {
  open: boolean
  remote: Remote
  volume: VolumeInfo | null
  // Safe to delete on this Mac, from its last scan.
  readyBytes: number | null
  onPick: (machineId: string | null) => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [level] = useMachineAlertLevel()
  const low = (level || DEFAULT_ALERT_GB) * GB

  useEffect(() => {
    const dialog = ref.current
    if (!dialog || !open || dialog.open) return
    dialog.setAttribute('closedby', 'any')
    dialog.showModal()
  }, [open])

  function pick(machineId: string | null): void {
    ref.current?.close()
    onPick(machineId)
  }

  const machines = remote.machines ?? []
  const spaces = machines.map((machine) => spaceOf(machine, remote))
  const safe = machines.map((machine) => {
    const scan = remote.view(machine.id).scan
    return scan ? scheduledPicks(scan.places, machine.os).reduce((sum, place) => sum + place.bytes, 0) : null
  })
  const freeAll = (volume?.freeBytes ?? 0) + spaces.reduce((sum, space) => sum + (space?.free ?? 0), 0)
  const safeAll = (readyBytes ?? 0) + safe.reduce<number>((sum, bytes) => sum + (bytes ?? 0), 0)
  const lowCount = spaces.filter((space) => space && space.free < low).length + (volume && volume.freeBytes < low ? 1 : 0)

  return (
    <dialog
      ref={ref}
      className="trash-dialog fleet-dialog"
      aria-labelledby="fleet-title"
      onClose={(event) => {
        event.currentTarget.returnValue = ''
        onClose()
      }}
    >
      {open && (
        <form method="dialog" className="p-6">
          <h2 id="fleet-title" className="font-display text-[1.35rem] leading-tight tracking-tight">
            All machines
          </h2>
          <p className="text-mist mt-2 text-sm leading-relaxed">
            {machines.length + 1} machines with {formatBytes(freeAll)} free between them
            {safeAll > 0 ? `, and ${formatBytes(safeAll)} safe to free in what was last scanned` : ''}.
            {lowCount > 0 ? ` ${lowCount === 1 ? 'One is' : `${lowCount} are`} low on space.` : ''}
          </p>
          <ul className="-mx-1 mt-4 grid max-h-[min(60vh,520px)] grid-cols-2 gap-2.5 overflow-y-auto p-1">
            <Card
              icon={<HardDrive className="text-harbor size-5 shrink-0" aria-hidden />}
              name="This Mac"
              line={volume?.name ?? 'Macintosh HD'}
              live
              space={volume ? { free: volume.freeBytes, total: volume.totalBytes, at: Date.now() } : null}
              safe={readyBytes}
              low={low}
              onClick={() => pick(null)}
            />
            {machines.map((machine, index) => (
              <Card
                key={machine.id}
                icon={<OsIcon os={machine.os} />}
                name={machine.name}
                line={statusLine(machine)}
                live={machine.online}
                space={spaces[index]}
                safe={safe[index]}
                scheduled={machine.scheduled}
                low={low}
                onClick={() => pick(machine.id)}
              />
            ))}
          </ul>
          {machines.length === 0 && (
            <p className="text-mist mt-3 text-xs leading-relaxed">Pair a Windows, Linux or Mac machine and it shows here with its free space and what is safe to free.</p>
          )}
          <div className="mt-6 flex justify-end">
            <button value="close" className={buttonVariants({ variant: 'outline' })}>
              Close
            </button>
          </div>
        </form>
      )}
    </dialog>
  )
}

function Card({
  icon,
  name,
  line,
  live,
  space,
  safe,
  scheduled,
  low,
  onClick
}: {
  icon: ReactNode
  name: string
  line: string
  live: boolean
  space: Space | null
  safe: number | null
  scheduled?: boolean
  low: number
  onClick: () => void
}) {
  const used = space?.total ? Math.min(100, Math.max(0, ((space.total - space.free) / space.total) * 100)) : null
  const isLow = space ? space.free < low : false
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className="border-line/70 hover:bg-raised focus-visible:outline-harbor flex h-full w-full flex-col gap-2 rounded-xl border p-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        <span className="flex items-center gap-2">
          {icon}
          <span className="min-w-0 flex-1 truncate text-sm font-semibold tracking-tight">{name}</span>
          <LiveDot live={live} />
        </span>
        <span className="text-mist truncate text-xs">{line}</span>
        <span className="bg-line relative h-1.5 w-full overflow-hidden rounded-full" aria-hidden>
          {used != null && <span className={cn('absolute inset-y-0 left-0 rounded-full', isLow ? 'bg-coral' : 'bg-harbor')} style={{ width: `${used}%` }} />}
        </span>
        <span className={cn('font-mono text-[11px]', isLow ? 'text-coral' : 'text-mist')}>
          {space
            ? `${formatBytes(space.free)} free${space.total ? ` of ${formatBytes(space.total)}` : ''}${isLow ? ' · low' : ''}`
            : 'No reading yet'}
        </span>
        <span className="text-mist flex items-center gap-3 text-xs">
          <span>{safe == null ? 'Not scanned yet' : safe > 0 ? `${formatBytes(safe)} safe to free` : 'Nothing safe to free'}</span>
          {scheduled && (
            <span className="text-kelp ml-auto flex items-center gap-1" title="Scheduled cleanup is on">
              <CalendarClock className="size-3.5" aria-hidden />
              Scheduled
            </span>
          )}
        </span>
        {space && space.at > 0 && Date.now() - space.at > 60 * 60 * 1000 && (
          <span className="text-mist/80 text-[11px]">As of {formatDate(space.at).replace(/^Today at /, '').replace(/^Yesterday/, 'yesterday')}</span>
        )}
      </button>
    </li>
  )
}
