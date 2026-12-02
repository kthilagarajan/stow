import { useEffect, useState } from 'react'
import { ChevronRight, Trash2, Unlink } from 'lucide-react'
import type { RemoteMachine } from '@shared/remote/protocol'
import { remoteCriticalNote } from '@shared/remote/critical'
import { CriticalWarning } from '@/components/inspector/CriticalWarning'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import type { Remote } from '@/hooks/useRemote'
import { formatBytes, formatDate } from '@/lib/format'
import { binFor, OS_LABEL, statusLine } from '@/lib/remote'
import { verdicts } from '@/lib/verdicts'
import { entryTarget, placeTarget, type RemoteFocus, type RemoteTarget } from './focus'

// The details pane for Machines: how pairing works, one machine, or one row on a machine.
export function MachineDetails({
  remote,
  focus,
  onOpen,
  onTrash
}: {
  remote: Remote
  focus: RemoteFocus
  onOpen: (machineId: string) => void
  onTrash: (target: RemoteTarget) => void
}) {
  const machineId = focus.machineId ?? focus.picked
  const machine = remote.machines?.find((entry) => entry.id === machineId) ?? null
  if (!machine) return <HowItWorks />

  const view = remote.view(machine.id)
  const place = view.scan?.places.find((entry) => entry.id === focus.placeId) ?? null
  let target: RemoteTarget | null = null
  if (focus.machineId && focus.picked && view.scan) {
    if (place) {
      const entry = place.children.find((child) => child.path === focus.picked)
      if (entry) target = entryTarget(machine, place, entry)
    } else {
      const picked = view.scan.places.find((entry) => entry.path === focus.picked)
      if (picked) target = placeTarget(machine, picked)
    }
  }
  if (target) return <TargetDetails target={target} moving={view.moving.includes(target.path)} onTrash={() => target && onTrash(target)} />
  return <MachineCard machine={machine} remote={remote} opened={Boolean(focus.machineId)} onOpen={() => onOpen(machine.id)} />
}

function HowItWorks() {
  return (
    <Card className="h-full">
      <CardHeader>
        <h2 className="font-display text-lg tracking-tight">Pairing a machine</h2>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm leading-relaxed">
        <p>Works with Windows, Linux and other Macs. The machine needs Node.js 22 or later.</p>
        <ol className="text-mist flex list-decimal flex-col gap-2 pl-4">
          <li>Pick Pair a machine. Stow shows a code that works once, for ten minutes.</li>
          <li>On the other machine, run the command Stow shows. The agent pairs and keeps running in the background.</li>
          <li>The machine shows here, with whether it is online. Open it and scan.</li>
        </ol>
        <p className="text-mist">
          The agent only scans its catalog of caches and downloads, and only moves what you confirm here, to that machine’s own Bin. It refuses keys,
          system folders and anything its last scan did not offer.
        </p>
      </CardContent>
    </Card>
  )
}

function MachineCard({ machine, remote, opened, onOpen }: { machine: RemoteMachine; remote: Remote; opened: boolean; onOpen: () => void }) {
  const [confirming, setConfirming] = useState(false)
  useEffect(() => setConfirming(false), [machine.id])
  const scan = remote.view(machine.id).scan
  return (
    <Card className="h-full">
      <CardHeader>
        <h2 className="font-display text-lg leading-tight tracking-tight break-words">{machine.name}</h2>
        <p className="text-mist text-sm">{statusLine(machine)}</p>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 compact:gap-3">
        <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-mist">System</dt>
          <dd>{OS_LABEL[machine.os]}</dd>
          <dt className="text-mist">Paired</dt>
          <dd>{formatDate(machine.pairedAt)}</dd>
          <dt className="text-mist">Agent</dt>
          <dd className="font-mono text-xs leading-5">{machine.agentVersion}</dd>
          {scan?.freeBytes != null && (
            <>
              <dt className="text-mist">Free space</dt>
              <dd className="font-mono text-xs leading-5">
                {formatBytes(scan.freeBytes)}
                {scan.totalBytes ? ` of ${formatBytes(scan.totalBytes)}` : ''}
              </dd>
            </>
          )}
        </dl>
        {!opened && (
          <Button variant="outline" onClick={onOpen}>
            Open {machine.name}
            <ChevronRight aria-hidden />
          </Button>
        )}
        <Separator />
        {confirming ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm leading-relaxed">
              Forget {machine.name}? Its agent stops and removes the pairing. To add it again, pair it with a new code.
            </p>
            <div className="flex gap-2">
              <Button variant="outline" className="flex-1" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
              <Button variant="destructive" className="flex-1" onClick={() => remote.forget(machine.id)}>
                Forget
              </Button>
            </div>
          </div>
        ) : (
          <Button variant="ghost" className="text-coral hover:text-coral" onClick={() => setConfirming(true)}>
            <Unlink aria-hidden />
            Forget this machine
          </Button>
        )}
      </CardContent>
    </Card>
  )
}

function TargetDetails({ target, moving, onTrash }: { target: RemoteTarget; moving: boolean; onTrash: () => void }) {
  const note = remoteCriticalNote(target.path, target.machine.os)
  const style = verdicts[target.verdict]
  const allowed = target.trashable && (target.verdict === 'clear' || target.verdict === 'optional')
  const bin = binFor(target.machine.os)
  return (
    <Card className="h-full">
      <CardHeader>
        <Badge className={style.badge}>{style.label}</Badge>
        <h2 className="font-display text-lg leading-tight tracking-tight break-words">{target.title}</h2>
        <p className="font-mono text-sm">{formatBytes(target.bytes)}</p>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 compact:gap-3">
        <p className="text-sm leading-relaxed">{target.summary}</p>
        <div>
          <p className="text-mist text-[11px] font-semibold tracking-wide uppercase">On {target.machine.name}</p>
          <p className="mt-1 font-mono text-[11px] leading-relaxed break-all">{target.path}</p>
        </div>
        <CriticalWarning note={note} />
        {allowed ? (
          <>
            <Button variant="destructive" disabled={moving || !target.machine.online} onClick={onTrash}>
              <Trash2 aria-hidden />
              {moving ? 'Moving…' : `Move to ${bin}`}
            </Button>
            <p className="text-mist text-xs leading-relaxed">
              {target.machine.online
                ? `It goes to the ${bin} on ${target.machine.name}, where you can put it back.`
                : `${target.machine.name} is offline. Start its agent to move this.`}
            </p>
          </>
        ) : (
          <p className="text-mist text-sm leading-relaxed">
            {target.kind === 'place' && target.verdict !== 'keep'
              ? 'Look inside and pick what to move. Stow does not move this whole folder.'
              : 'Stow leaves this where it is.'}
          </p>
        )}
      </CardContent>
    </Card>
  )
}
