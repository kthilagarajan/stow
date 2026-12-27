import { Settings2, Trash2 } from 'lucide-react'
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
import { ScheduleSection } from './ScheduleSection'
import { clearable, entryTarget, placeTarget, type RemoteFocus, type RemoteTarget } from './focus'

// The details pane while a paired machine shows: the machine itself, or the row picked on it.
export function MachineDetails({
  remote,
  focus,
  onManage,
  onTrash
}: {
  remote: Remote
  focus: RemoteFocus
  onManage: () => void
  onTrash: (target: RemoteTarget) => void
}) {
  const machine = remote.machines?.find((entry) => entry.id === focus.machineId) ?? null
  if (!machine) return null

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
  return <MachineCard machine={machine} remote={remote} onManage={onManage} />
}

function MachineCard({ machine, remote, onManage }: { machine: RemoteMachine; remote: Remote; onManage: () => void }) {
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
          {scan && (
            <>
              <dt className="text-mist">Safe to delete</dt>
              <dd className="font-mono text-xs leading-5">{formatBytes(clearable(scan.places))}</dd>
            </>
          )}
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
        <p className="text-mist text-sm leading-relaxed">
          {scan
            ? 'Select a row to see what it is and move it to this machine’s Bin.'
            : machine.online
              ? 'Scan to see what this machine is holding.'
              : 'Start the agent on this machine with npx spaera-agent start.'}
        </p>
        <Separator />
        <ScheduleSection machine={machine} remote={remote} />
        <Separator />
        <Button variant="ghost" onClick={onManage}>
          <Settings2 aria-hidden />
          Manage machines
        </Button>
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
              ? 'Look inside and pick what to move. Spaera does not move this whole folder.'
              : 'Spaera leaves this where it is.'}
          </p>
        )}
      </CardContent>
    </Card>
  )
}
