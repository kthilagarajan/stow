import { useState } from 'react'
import { Plus, Unlink } from 'lucide-react'
import type { RemoteMachine } from '@shared/remote/protocol'
import { Skeleton } from '@/components/common/Skeletons'
import { buttonVariants } from '@/components/ui/button'
import { useMachineAlertLevel } from '@/hooks/useMachineAlerts'
import type { Remote } from '@/hooks/useRemote'
import { statusLine } from '@/lib/remote'
import { cn } from '@/lib/utils'
import { ALERT_GB_CHOICES } from '@shared/remote/alerts'
import { canPair, canScan } from '@shared/remote/plan'
import { LiveDot, OsIcon } from './icons'
import { PlusPanel } from './PlusPanel'

// Settings › Machines: the paired machines with their status, pairing a new one, and forgetting one.
export function MachinesSettings({ remote, onPair }: { remote: Remote; onPair: () => void }) {
  return (
    <div className="flex flex-col gap-3">
      <PlusPanel remote={remote} />
      {remote.link === 'unreachable' && <p className="text-coral text-xs">Spaera cannot reach the relay. It keeps trying.</p>}
      {!remote.machines ? (
        <Skeleton className="h-10 w-full" />
      ) : remote.machines.length === 0 && remote.unverified.length === 0 ? (
        <p className="text-mist text-xs leading-relaxed">
          No machines yet. Pair a Windows, Linux or Mac machine and pick it from the switcher at the top right to scan and clean it. It needs Node.js 22 or
          later.
        </p>
      ) : (
        <ul className="border-line/60 divide-line/60 divide-y rounded-lg border">
          {remote.machines.map((machine) => (
            <MachineLine key={machine.id} machine={machine} onForget={() => remote.forget(machine.id)} />
          ))}
          {remote.unverified.map((machine) => (
            <MachineLine
              key={machine.id}
              machine={machine}
              note="Spaera cannot check this machine’s key, so it sends it nothing. Forget it and pair it again."
              onForget={() => remote.forget(machine.id)}
            />
          ))}
        </ul>
      )}
      <div>
        <button
          type="button"
          onClick={onPair}
          disabled={remote.link !== 'connected' || !remote.plan || !canPair(remote.plan, (remote.machines?.length ?? 0) + remote.unverified.length)}
          className={buttonVariants({ variant: 'outline', size: 'sm' })}
        >
          <Plus aria-hidden />
          Pair a machine
        </button>
      </div>
      {remote.plan && remote.plan.tier !== 'free' && <AlertLevel disabled={!canScan(remote.plan)} />}
      <p className="text-mist text-xs leading-relaxed">
        Each machine runs a small agent that starts at login. It only scans caches, downloads and build leftovers, and moves to its own Bin only what you
        confirm here, or what is safe to delete when a schedule you set comes due. What Spaera and the agent say to each other is sealed, so the relay in
        between cannot read it.
      </p>
    </div>
  )
}

function AlertLevel({ disabled }: { disabled: boolean }) {
  const [level, setLevel] = useMachineAlertLevel()
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="shrink-0">Note when a machine runs low</span>
      <select
        value={level}
        disabled={disabled}
        onChange={(event) => setLevel(Number(event.target.value))}
        className="border-line bg-sheet focus-visible:outline-harbor h-7 rounded-md border px-1.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        {ALERT_GB_CHOICES.map((gb) => (
          <option key={gb} value={gb}>
            {gb === 0 ? 'Off' : `Under ${gb} GB free`}
          </option>
        ))}
      </select>
    </label>
  )
}

function MachineLine({ machine, note, onForget }: { machine: RemoteMachine; note?: string; onForget: () => void }) {
  const [confirming, setConfirming] = useState(false)
  return (
    <li className="flex items-center gap-2.5 px-3 py-2">
      <OsIcon os={machine.os} className="size-4" />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2">
          <span className="truncate text-sm font-semibold tracking-tight">{machine.name}</span>
          <LiveDot live={machine.online} />
        </p>
        <p className={cn('truncate text-xs', note && !confirming ? 'text-coral' : 'text-mist')} title={note}>
          {confirming ? 'Its agent stops and removes the pairing.' : (note ?? statusLine(machine))}
        </p>
      </div>
      {confirming ? (
        <span className="flex shrink-0 gap-1">
          <button type="button" onClick={() => setConfirming(false)} className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
            Cancel
          </button>
          <button type="button" onClick={onForget} className={buttonVariants({ variant: 'destructive', size: 'sm' })}>
            Forget
          </button>
        </span>
      ) : (
        <button
          type="button"
          aria-label={`Forget ${machine.name}`}
          onClick={() => setConfirming(true)}
          className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'text-coral hover:text-coral shrink-0')}
        >
          <Unlink aria-hidden />
          Forget
        </button>
      )}
    </li>
  )
}
