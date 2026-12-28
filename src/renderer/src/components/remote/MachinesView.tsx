import type { MouseEvent, ReactNode } from 'react'
import { ChevronRight, Folder, RefreshCw, Settings2 } from 'lucide-react'
import type { RemoteMachine, RemotePlace, RemoteScan } from '@shared/remote/protocol'
import type { SegmentTotals } from '@shared/segments'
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
import { clearable, entryTarget, placeTarget, type RemoteFocus, type RemoteTarget } from './focus'
import { LiveDot, OsIcon } from './icons'

// The middle pane for a paired machine: its places, or what is inside one.
export function MachinePane({
  remote,
  machine,
  focus,
  compact,
  onFocus,
  onMenu
}: {
  remote: Remote
  machine: RemoteMachine
  focus: RemoteFocus
  compact: boolean
  onFocus: (focus: RemoteFocus) => void
  // `onOpen` is there when the row can be looked inside.
  onMenu: (event: MouseEvent, target: RemoteTarget, onOpen?: () => void) => void
}) {
  const view = remote.view(machine.id)
  const place = view.scan?.places.find((entry) => entry.id === focus.placeId) ?? null
  const title = place ? place.title : machine.name
  const crumbs: { label: string; onClick: () => void }[] = place
    ? [{ label: machine.name, onClick: () => onFocus({ machineId: machine.id, placeId: null, picked: null }) }]
    : []

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="px-4 pt-4 pb-3 compact:px-3 compact:pt-3 compact:pb-2">
        {place && (
          <nav aria-label="Machine" className="mb-3 flex flex-wrap items-center gap-1 compact:mb-2">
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
            {crumbs.length > 0 && <ChevronRight className="text-mist size-3.5 shrink-0" aria-hidden />}
            <span className="truncate text-sm font-semibold">{title}</span>
          </nav>
        )}
        <div className="flex items-end justify-between gap-3">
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
          {!place && !view.scan && (
            <button
              type="button"
              disabled={!machine.online || view.scanning}
              onClick={() => remote.scan(machine.id)}
              className={buttonVariants({ size: 'sm' })}
            >
              <RefreshCw className={view.scanning ? 'animate-spin motion-reduce:animate-none' : undefined} aria-hidden />
              {view.scanning ? 'Scanning…' : `Scan ${machine.name}`}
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
                  : `${machine.name} is offline. Start the agent on it with npx spaera-agent start.`}
          </p>
        )}
        {remote.link === 'unreachable' && <p className="text-coral mt-2 text-sm">Spaera cannot reach the relay. It keeps trying.</p>}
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
                      onMenu={(event) => {
                        onFocus({ ...focus, picked: entry.path })
                        onMenu(event, entryTarget(machine, place, entry))
                      }}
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
                    onMenu={(event) => {
                      onFocus({ ...focus, picked: entry.path })
                      onMenu(
                        event,
                        placeTarget(machine, entry),
                        entry.children.length > 0 ? () => onFocus({ machineId: machine.id, placeId: entry.id, picked: null }) : undefined
                      )
                    }}
                    actions={
                      entry.children.length > 0 ? (
                        <IconAction
                          label="Look inside"
                          icon={ChevronRight}
                          onClick={() => onFocus({ machineId: machine.id, placeId: entry.id, picked: null })}
                        />
                      ) : (
                        <span className="size-8" aria-hidden />
                      )
                    }
                  />
                ))}
              </ul>
            )}
            {view.scan && !place && (
              <p className="text-mist px-1 pt-3 text-xs leading-relaxed">
                Scanned as {OS_LABEL[view.scan.os]} at {view.scan.home}.
              </p>
            )}
          </div>
        </ScrollArea>
      </div>
    </div>
  )
}

// The sidebar while a paired machine shows: the machine, live or not, and its places.
export function RemoteNav({
  remote,
  machine,
  focus,
  onFocus,
  onManage
}: {
  remote: Remote
  machine: RemoteMachine
  focus: RemoteFocus
  onFocus: (focus: RemoteFocus) => void
  onManage: () => void
}) {
  const view = remote.view(machine.id)
  return (
    <nav aria-label={machine.name} className="flex h-full min-h-0 flex-col rounded-2xl px-2 pb-3 compact:px-1 compact:pb-1">
      <div className="bg-sheet/70 mb-2 flex items-center gap-3 rounded-xl px-3 py-2.5 compact:py-2">
        <OsIcon os={machine.os} className="size-6" />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2">
            <span className="truncate text-sm font-semibold tracking-tight">{machine.name}</span>
            <LiveDot live={machine.online} />
          </p>
          <p className="text-mist truncate text-xs">{machine.online ? `Live · ${OS_LABEL[machine.os]}` : statusLine(machine)}</p>
        </div>
      </div>
      <div className="-mx-2 min-h-0 flex-1 overflow-y-auto px-2">
        <ul className="flex flex-col gap-1 compact:gap-0.5">
          <li>
            <PlaceButton
              selected={!focus.placeId}
              onClick={() => onFocus({ machineId: machine.id, placeId: null, picked: null })}
              color="var(--harbor)"
              label="Everything"
            >
              {view.scan ? formatBytes(view.scan.places.reduce((sum, place) => sum + place.bytes, 0)) : null}
            </PlaceButton>
          </li>
          {view.scanning && !view.scan && (
            <li className="px-2.5 py-2">
              <RowSkeletons compact count={4} label={`Scanning ${machine.name}`} />
            </li>
          )}
          {view.scan?.places.map((place) => (
            <li key={place.id}>
              <PlaceButton
                selected={focus.placeId === place.id}
                onClick={() => onFocus({ machineId: machine.id, placeId: place.id, picked: null })}
                color={verdicts[place.verdict].bin}
                label={place.title}
              >
                {formatBytes(place.bytes)}
              </PlaceButton>
            </li>
          ))}
        </ul>
        {!view.scan && !view.scanning && (
          <p className="text-mist px-2.5 pt-2 text-xs leading-relaxed">Scan {machine.name} to list its caches, downloads and build leftovers here.</p>
        )}
      </div>
      <div className="mt-auto pt-4 compact:pt-2">
        <button
          type="button"
          onClick={onManage}
          className="text-mist hover:text-ink hover:bg-raised/60 focus-visible:outline-harbor flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-sm focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <Settings2 className="size-4" aria-hidden />
          Manage machines
        </button>
        <p className="text-mist/70 px-2.5 pt-2 text-[11px]">Agent {machine.agentVersion}</p>
      </div>
    </nav>
  )
}

function PlaceButton({
  selected,
  onClick,
  color,
  label,
  children
}: {
  selected: boolean
  onClick: () => void
  color: string
  label: string
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        'flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-[background-color,transform] duration-200 active:scale-[0.98] compact:gap-2 compact:rounded-lg compact:py-1',
        'focus-visible:outline-harbor focus-visible:outline-2 focus-visible:outline-offset-2',
        selected ? 'bg-raised' : 'hover:bg-raised/60'
      )}
    >
      <span
        className="grid size-6 shrink-0 place-items-center rounded-md"
        style={{ background: `color-mix(in srgb, ${color} 14%, transparent)`, color }}
        aria-hidden
      >
        <Folder className="size-3.5" />
      </span>
      <span className="min-w-0 flex-1 truncate text-sm font-semibold tracking-tight">{label}</span>
      {children && <span className="text-mist font-mono text-[11px]">{children}</span>}
    </button>
  )
}

// The storage bar for a paired machine, from its last scan.
export function remoteTotals(scan: RemoteScan): SegmentTotals {
  const sum = (verdict: RemotePlace['verdict']) => scan.places.filter((place) => place.verdict === verdict).reduce((total, place) => total + place.bytes, 0)
  const clear = sum('clear')
  const optional = sum('optional')
  const keep = sum('keep')
  const used = scan.totalBytes != null && scan.freeBytes != null ? scan.totalBytes - scan.freeBytes : clear + optional + keep
  return { mandatory: 0, keep, optional, clear, other: Math.max(0, used - clear - optional - keep), free: scan.freeBytes ?? 0 }
}
