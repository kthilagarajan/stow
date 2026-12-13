import { useState } from 'react'
import { Plus, Unlink } from 'lucide-react'
import type { RemoteMachine } from '@shared/remote/protocol'
import { Skeleton } from '@/components/common/Skeletons'
import { buttonVariants } from '@/components/ui/button'
import type { Remote } from '@/hooks/useRemote'
import { statusLine } from '@/lib/remote'
import { cn } from '@/lib/utils'
import { canPair } from '@shared/remote/plan'
import { LiveDot, OsIcon } from './icons'
import { PlusPanel } from './PlusPanel'

// Settings › Machines: the paired machines with their status, pairing a new one, and forgetting one.
export function MachinesSettings({ remote, onPair }: { remote: Remote; onPair: () => void }) {
  return (
    <div className="flex flex-col gap-3">
      <PlusPanel remote={remote} />
      {remote.link === 'unreachable' && <p className="text-coral text-xs">Stow cannot reach the relay. It keeps trying.</p>}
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
              note="Stow cannot check this machine’s key, so it sends it nothing. Forget it and pair it again."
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
      <p className="text-mist text-xs leading-relaxed">
        Each machine runs a small agent that starts at login. It only scans caches, downloads and build leftovers, and only moves what you confirm here, to
        its own Bin. What Stow and the agent say to each other is sealed, so the relay in between cannot read it.
      </p>
    </div>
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
