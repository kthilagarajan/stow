import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Check, ChevronDown, HardDrive, LayoutGrid, Plus, Settings2 } from 'lucide-react'
import type { RemoteMachine } from '@shared/remote/protocol'
import type { VolumeInfo } from '@shared/types'
import { Skeleton } from '@/components/common/Skeletons'
import type { Remote } from '@/hooks/useRemote'
import { formatBytes } from '@/lib/format'
import { statusLine } from '@/lib/remote'
import { cn } from '@/lib/utils'
import { LiveDot, OsIcon } from './icons'

// The header's disk pill, which with Machines on also picks the machine the window shows.
export function MachineSwitcher({
  remote,
  volume,
  selected,
  onSelect,
  onPair,
  onManage,
  onOverview
}: {
  remote: Remote
  volume: VolumeInfo | null
  // The paired machine showing, or null for this Mac.
  selected: RemoteMachine | null
  onSelect: (machineId: string | null) => void
  onPair: () => void
  onManage: () => void
  onOverview: () => void
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const scan = selected ? remote.view(selected.id).scan : null

  useEffect(() => {
    if (!open) return
    menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"], [role^="menuitem"]')?.focus()
    const away = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [open])

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'Escape') {
      setOpen(false)
      root.current?.querySelector<HTMLButtonElement>('button')?.focus()
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const items = [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]') ?? [])]
    const at = items.indexOf(document.activeElement as HTMLButtonElement)
    items[(at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus()
  }

  function pick(run: () => void): void {
    setOpen(false)
    run()
  }

  const free = selected
    ? scan?.freeBytes != null
      ? `${formatBytes(scan.freeBytes)} free${scan.totalBytes ? ` of ${formatBytes(scan.totalBytes)}` : ''}`
      : selected.online
        ? 'Online'
        : 'Offline'
    : volume
      ? `${formatBytes(volume.freeBytes)} free of ${formatBytes(volume.totalBytes)}`
      : null

  return (
    <div ref={root} className="relative" onKeyDown={onKeyDown}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Showing ${selected ? selected.name : 'this Mac'}. Switch machine`}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          'border-line/70 bg-sheet/70 hover:bg-raised flex h-8 items-center gap-2 rounded-lg border px-3 transition-colors compact:h-7 compact:px-2.5',
          'focus-visible:outline-harbor focus-visible:outline-2 focus-visible:outline-offset-2',
          open && 'bg-raised'
        )}
      >
        {selected ? <OsIcon os={selected.os} className="size-4" /> : <HardDrive className="text-harbor size-4" aria-hidden />}
        <span className="max-w-44 truncate text-sm font-semibold tracking-tight">{selected ? selected.name : (volume?.name ?? 'Macintosh HD')}</span>
        {selected && <LiveDot live={selected.online} />}
        {free ? <span className="fade-in text-mist font-mono text-[11px]">{free}</span> : <Skeleton className="h-3 w-32" />}
        <ChevronDown className={cn('text-mist size-3.5 transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <div
          ref={menu}
          role="menu"
          aria-label="Machines"
          className="fade-in bg-sheet border-line/70 absolute top-full right-0 z-50 mt-1.5 w-80 rounded-xl border p-1.5 shadow-[0_16px_48px_rgb(var(--shadow)/0.22)]"
        >
          <MenuItem checked={!selected} onClick={() => pick(() => onSelect(null))}>
            <HardDrive className="text-harbor size-4 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">This Mac</span>
              <span className="text-mist block truncate text-xs">{volume ? `${volume.name} · ${formatBytes(volume.freeBytes)} free` : 'Macintosh HD'}</span>
            </span>
          </MenuItem>
          <p className="text-mist px-2.5 pt-2.5 pb-1 text-[11px] font-semibold tracking-wide uppercase">Paired machines</p>
          {!remote.configured && <p className="text-coral px-2.5 pb-1 text-xs">This build has no relay address. Set VITE_STOW_RELAY_URL.</p>}
          {remote.link === 'unreachable' && <p className="text-coral px-2.5 pb-1 text-xs">Spaera cannot reach the relay. It keeps trying.</p>}
          {!remote.machines ? (
            <div className="px-2.5 py-1.5">
              <Skeleton className="h-4 w-40" />
            </div>
          ) : remote.machines.length === 0 ? (
            <p className="text-mist px-2.5 pb-1.5 text-xs leading-relaxed">None yet. Pair a Windows, Linux or Mac machine to clean it from here.</p>
          ) : (
            remote.machines.map((machine) => (
              <MenuItem key={machine.id} checked={selected?.id === machine.id} onClick={() => pick(() => onSelect(machine.id))}>
                <span className="relative shrink-0">
                  <OsIcon os={machine.os} className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="truncate text-sm font-semibold">{machine.name}</span>
                    <LiveDot live={machine.online} />
                  </span>
                  <span className="text-mist block truncate text-xs">{statusLine(machine)}</span>
                </span>
              </MenuItem>
            ))
          )}
          <div className="border-line/70 mt-1.5 border-t pt-1.5">
            {Boolean(remote.machines?.length) && (
              <MenuAction onClick={() => pick(onOverview)}>
                <LayoutGrid className="size-4" aria-hidden />
                All machines…
              </MenuAction>
            )}
            <MenuAction onClick={() => pick(onPair)} disabled={remote.link !== 'connected'}>
              <Plus className="size-4" aria-hidden />
              Pair a machine…
            </MenuAction>
            <MenuAction onClick={() => pick(onManage)}>
              <Settings2 className="size-4" aria-hidden />
              Manage machines…
            </MenuAction>
          </div>
        </div>
      )}
    </div>
  )
}

function MenuItem({ checked, onClick, children }: { checked: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={checked}
      onClick={onClick}
      className="hover:bg-fog/80 focus-visible:bg-fog/80 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left outline-none"
    >
      {children}
      <Check className={cn('text-harbor size-4 shrink-0', !checked && 'invisible')} aria-hidden />
    </button>
  )
}

function MenuAction({ onClick, disabled, children }: { onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      className="text-ink hover:bg-fog/80 focus-visible:bg-fog/80 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-sm outline-none disabled:opacity-40"
    >
      {children}
    </button>
  )
}
