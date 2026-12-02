import type { CSSProperties } from 'react'
import { ChevronRight, Laptop, Monitor, MonitorSmartphone, Plus, RefreshCw, Server } from 'lucide-react'
import type { RemoteMachine, RemoteOs } from '@shared/remote/protocol'
import { FileIcon } from '@/components/common/FileIcon'
import { IconAction, ListRow } from '@/components/common/ListRow'
import { RowSkeletons } from '@/components/common/Skeletons'
import { buttonVariants } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import type { Remote } from '@/hooks/useRemote'
import { formatBytes, formatScannedAt } from '@/lib/format'
import { OS_LABEL, statusLine } from '@/lib/remote'
import { verdicts } from '@/lib/verdicts'
import { cn } from '@/lib/utils'
import { clearable, NO_FOCUS, type RemoteFocus } from './focus'

const OS_ICON: Record<RemoteOs, typeof Laptop> = { mac: Laptop, windows: Monitor, linux: Server }

export function OsIcon({ os, className }: { os: RemoteOs; className?: string }) {
  const Icon = OS_ICON[os] ?? MonitorSmartphone
  return <Icon className={cn('text-harbor size-5 shrink-0', className)} aria-hidden />
}

// The middle pane for Machines: the paired machines, or one machine's places, or what is inside a place.
export function MachinesView({
  remote,
  focus,
  compact,
  onFocus,
  onPair
}: {
  remote: Remote
  focus: RemoteFocus
  compact: boolean
  onFocus: (focus: RemoteFocus) => void
  onPair: () => void
}) {
  const machine = remote.machines?.find((entry) => entry.id === focus.machineId) ?? null
  if (machine) return <MachinePane remote={remote} machine={machine} focus={focus} compact={compact} onFocus={onFocus} />

  const machines = remote.machines
  return (
    <>
      <div className="px-4 pt-4 pb-3 compact:px-3 compact:pt-3 compact:pb-2">
        <div className="flex items-end justify-between gap-3">
          <h1 className="font-display text-[1.65rem] leading-none tracking-tight compact:text-xl">Machines</h1>
          <button type="button" onClick={onPair} disabled={remote.link !== 'connected'} className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
            <Plus aria-hidden />
            Pair a machine
          </button>
        </div>
        {!compact && (
          <p className="text-mist mt-2 text-sm leading-relaxed">
            Scan and clean your other computers from here. Each one runs a small agent. Nothing moves until you confirm it in Stow, and it goes to that
            machine’s own Bin.
          </p>
        )}
        <LinkNote remote={remote} />
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        <ScrollArea className="h-full">
          <div className="px-3 pb-4 compact:px-2 compact:pb-2">
            {!machines ? (
              <RowSkeletons compact={compact} count={3} label="Loading your machines" />
            ) : machines.length === 0 ? (
              <p className="text-mist px-1 py-6 text-center text-sm leading-relaxed">No machines yet. Pair one to see it here.</p>
            ) : (
              <ul className="flex flex-col gap-1.5 compact:gap-0.5">
                {machines.map((entry, index) => (
                  <MachineRow
                    key={entry.id}
                    machine={entry}
                    index={index}
                    compact={compact}
                    selected={focus.picked === entry.id}
                    bytes={(() => {
                      const scan = remote.views[entry.id]?.scan
                      return scan ? clearable(scan.places) : null
                    })()}
                    onClick={() => onFocus({ ...NO_FOCUS, picked: focus.picked === entry.id ? null : entry.id })}
                    onOpen={() => onFocus({ machineId: entry.id, placeId: null, picked: null })}
                  />
                ))}
              </ul>
            )}
          </div>
        </ScrollArea>
      </div>
    </>
  )
}

function LinkNote({ remote }: { remote: Remote }) {
  if (!remote.configured) return <p className="text-coral mt-2 text-sm">This build has no relay address. Set VITE_STOW_RELAY_URL.</p>
  if (remote.link === 'unreachable') return <p className="text-coral mt-2 text-sm">Stow cannot reach the relay. It keeps trying.</p>
  if (remote.notice) return <p className="text-coral mt-2 text-sm">{remote.notice}</p>
  return null
}

function MachineRow({
  machine,
  index,
  compact,
  selected,
  bytes,
  onClick,
  onOpen
}: {
  machine: RemoteMachine
  index: number
  compact: boolean
  selected: boolean
  bytes: number | null
  onClick: () => void
  onOpen: () => void
}) {
  return (
    <li
      className={cn(
        'group rise flex items-center transition-[background-color,box-shadow] duration-200 has-[>button:focus-visible]:ring-2 has-[>button:focus-visible]:ring-harbor/40',
        compact ? 'rounded-lg' : 'rounded-xl',
        selected ? 'bg-raised shadow-[0_4px_16px_rgba(21,32,51,0.10)] ring-1 ring-harbor/20' : 'bg-fog/35 hover:bg-fog/80'
      )}
      style={{ '--i': index } as CSSProperties}
    >
      <button
        type="button"
        aria-pressed={selected}
        onClick={onClick}
        onDoubleClick={onOpen}
        className={cn('flex min-w-0 flex-1 items-center gap-3 pr-2 pl-3 text-left outline-none select-none', compact ? 'rounded-lg py-1.5' : 'rounded-xl py-2.5')}
      >
        <span className="relative">
          <OsIcon os={machine.os} className={compact ? 'size-4' : undefined} />
          <span
            className={cn('ring-sheet absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2', machine.online ? 'bg-kelp' : 'bg-mist/60')}
            aria-hidden
          />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-baseline gap-2 leading-tight">
            <span className={cn('truncate font-semibold tracking-tight', compact && 'text-sm', selected && 'text-harbor')}>{machine.name}</span>
            {compact && <span className="text-mist shrink-0 text-xs">{machine.online ? 'Online' : 'Offline'}</span>}
          </span>
          {!compact && <span className="text-mist block truncate text-sm leading-snug">{statusLine(machine)}</span>}
        </span>
        {bytes !== null && (
          <span className={cn('shrink-0 text-right font-mono', compact ? 'text-xs' : 'text-sm')}>
            {formatBytes(bytes)}
            {!compact && <span className="text-mist block font-sans text-[11px]">safe to delete</span>}
          </span>
        )}
      </button>
      <span className="flex shrink-0 items-center gap-0.5 pr-1.5">
        <IconAction label={`Open ${machine.name}`} icon={ChevronRight} onClick={onOpen} />
      </span>
    </li>
  )
}

function MachinePane({
  remote,
  machine,
  focus,
  compact,
  onFocus
}: {
  remote: Remote
  machine: RemoteMachine
  focus: RemoteFocus
  compact: boolean
  onFocus: (focus: RemoteFocus) => void
}) {
  const view = remote.view(machine.id)
  const place = view.scan?.places.find((entry) => entry.id === focus.placeId) ?? null
  const title = place ? place.title : machine.name
  const crumbs: { label: string; onClick: () => void }[] = [{ label: 'Machines', onClick: () => onFocus(NO_FOCUS) }]
  if (place) crumbs.push({ label: machine.name, onClick: () => onFocus({ machineId: machine.id, placeId: null, picked: null }) })

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="px-4 pt-4 pb-3 compact:px-3 compact:pt-3 compact:pb-2">
        <nav aria-label="Machine" className="flex flex-wrap items-center gap-1">
          {crumbs.map((crumb, index) => (
            <span key={crumb.label} className="flex min-w-0 items-center gap-1">
              {index > 0 && <ChevronRight className="text-mist size-3.5 shrink-0" aria-hidden />}
              <button
                type="button"
                onClick={crumb.onClick}
                className="text-mist hover:text-ink max-w-40 truncate rounded-md px-1.5 py-0.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-harbor"
              >
                {crumb.label}
              </button>
            </span>
          ))}
          <ChevronRight className="text-mist size-3.5 shrink-0" aria-hidden />
          <span className="truncate text-sm font-semibold">{title}</span>
        </nav>
        <div className="mt-3 flex items-end justify-between gap-3 compact:mt-2">
          <div className="flex min-w-0 items-center gap-3">
            {place ? <FileIcon kind="folder" className="size-10 compact:size-8" /> : <OsIcon os={machine.os} className="size-9 compact:size-7" />}
            <div className="min-w-0">
              <h1 className="font-display truncate text-[1.65rem] leading-none tracking-tight compact:text-xl">{title}</h1>
              <p className="text-mist mt-1 font-mono text-xs">
                {place
                  ? formatBytes(place.bytes)
                  : view.scan
                    ? `${formatBytes(clearable(view.scan.places))} safe to delete${view.scan.freeBytes !== null ? ` · ${formatBytes(view.scan.freeBytes)} free` : ''}`
                    : statusLine(machine)}
              </p>
            </div>
          </div>
          {!place && (
            <button
              type="button"
              disabled={!machine.online || view.scanning}
              onClick={() => remote.scan(machine.id)}
              className={buttonVariants({ variant: view.scan ? 'ghost' : 'default', size: 'sm' })}
            >
              <RefreshCw className={view.scanning ? 'animate-spin motion-reduce:animate-none' : undefined} aria-hidden />
              {view.scanning ? 'Scanning…' : view.scan ? 'Scan again' : 'Scan'}
            </button>
          )}
        </div>
        {!compact && (
          <p className="text-mist mt-2 text-sm leading-relaxed">
            {place
              ? place.summary
              : view.scan
                ? `${formatScannedAt(view.scan.scannedAt)}. Caches, downloads and build leftovers on ${machine.name}, largest first.`
                : machine.online
                  ? `Scan ${machine.name} to see its caches, downloads and build leftovers.`
                  : `${machine.name} is offline. Start the agent on it with npx stow-agent start.`}
          </p>
        )}
        {place?.partial && <p className="text-mist mt-2 text-xs leading-relaxed">Measuring stopped early here, so this size may be low.</p>}
        {view.error && (
          <p role="alert" className="text-coral mt-2 text-sm leading-relaxed">
            {view.error}
          </p>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        <ScrollArea className="h-full">
          <div className="px-3 pb-4 compact:px-2 compact:pb-2">
            {view.scanning && !view.scan ? (
              <RowSkeletons compact={compact} count={6} label={`Scanning ${machine.name}`} />
            ) : !view.scan ? null : place ? (
              place.children.length === 0 ? (
                <p className="text-mist px-1 py-8 text-sm">This folder is empty.</p>
              ) : (
                <ul className="flex flex-col gap-1.5 compact:gap-0.5">
                  {place.children.map((entry, index) => (
                    <ListRow
                      key={entry.path}
                      index={index}
                      title={entry.name}
                      bytes={entry.bytes}
                      pending={view.moving.includes(entry.path)}
                      summary={entry.kind === 'file' ? 'A file.' : place.childrenTrashable ? place.summary : 'A folder inside this one.'}
                      color={place.childrenTrashable ? verdicts[place.verdict].bin : verdicts.keep.bin}
                      icon={<FileIcon kind={entry.kind} className={compact ? 'size-6' : undefined} />}
                      selected={focus.picked === entry.path}
                      compact={compact}
                      onClick={() => onFocus({ ...focus, picked: focus.picked === entry.path ? null : entry.path })}
                    />
                  ))}
                </ul>
              )
            ) : (
              <ul className="flex flex-col gap-1.5 compact:gap-0.5">
                {view.scan.places.map((entry, index) => (
                  <ListRow
                    key={entry.id}
                    index={index}
                    title={entry.title}
                    bytes={entry.bytes}
                    pending={view.moving.includes(entry.path)}
                    summary={entry.summary}
                    color={verdicts[entry.verdict].bin}
                    icon={<FileIcon kind="folder" className={compact ? 'size-6' : undefined} />}
                    selected={focus.picked === entry.path}
                    compact={compact}
                    onClick={() => onFocus({ ...focus, picked: focus.picked === entry.path ? null : entry.path })}
                    actions={
                      entry.children.length > 0 ? (
                        <IconAction label="Look inside" icon={ChevronRight} onClick={() => onFocus({ machineId: machine.id, placeId: entry.id, picked: null })} />
                      ) : (
                        <span className="size-8" aria-hidden />
                      )
                    }
                  />
                ))}
              </ul>
            )}
            {view.scan && !place && (
              <p className="text-mist px-1 pt-3 text-xs leading-relaxed">Scanned as {OS_LABEL[view.scan.os]} at {view.scan.home}.</p>
            )}
          </div>
        </ScrollArea>
      </div>
    </div>
  )
}
