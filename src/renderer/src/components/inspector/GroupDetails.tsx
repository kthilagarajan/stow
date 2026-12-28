import type { MouseEvent } from 'react'
import { ShieldAlert, Trash2, TriangleAlert, X } from 'lucide-react'
import { criticalNote } from '@shared/critical'
import { FileIcon } from '@/components/common/FileIcon'
import { IconAction } from '@/components/common/ListRow'
import { Skeleton } from '@/components/common/Skeletons'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { useFileIcons } from '@/hooks/useFileIcons'
import type { PickedGroup, PickedRow } from '@/hooks/useSelection'
import { BIN } from '@/lib/bin'
import { formatBytes } from '@/lib/format'
import { cn } from '@/lib/utils'
import { verdictOrder, verdicts } from '@/lib/verdicts'

function sum(rows: PickedRow[]): number {
  return rows.reduce((total, row) => total + row.bytes, 0)
}

// The details pane while several rows are picked: what they are, what they add up to, and one move for all of them.
export function GroupDetails({
  group,
  busyPath,
  actionError,
  onTrash,
  onMenu
}: {
  group: PickedGroup
  busyPath: string | null
  actionError: string | null
  onTrash: (rows: PickedRow[]) => void
  onMenu: (event: MouseEvent, row: PickedRow, onDrop: () => void) => void
}) {
  const rows = [...group.rows].sort((a, b) => b.bytes - a.bytes)
  const icons = useFileIcons(rows.map((row) => row.path))
  const bytes = sum(rows)
  const measuring = rows.some((row) => row.measuring)
  const busy = rows.some((row) => row.path === busyPath)
  const kinds = verdictOrder
    .map((verdict) => ({ verdict, rows: rows.filter((row) => row.verdict === verdict) }))
    .filter((entry) => entry.rows.length > 0)

  return (
    <Card className="h-full">
      <CardHeader>
        <div className="flex items-start justify-between gap-3">
          <h2 className="font-display text-lg leading-tight tracking-tight compact:text-base" aria-live="polite">
            {rows.length} items selected
          </h2>
          <Button variant="ghost" size="sm" className="text-mist hover:text-ink -mt-1 -mr-1.5" onClick={group.clear} title="Clear selection (Esc)">
            Clear
          </Button>
        </div>
        <p className="font-mono text-sm">
          {formatBytes(bytes)} together{measuring && ' so far'}
        </p>
      </CardHeader>
      <CardContent className="mt-4 flex flex-col gap-4 compact:mt-3 compact:gap-3">
        <ul className="flex flex-col gap-1.5" aria-label="What is selected">
          {kinds.map((entry) => (
            <li key={entry.verdict} className="flex items-center justify-between gap-3 text-xs">
              <Badge className={verdicts[entry.verdict].badge}>{verdicts[entry.verdict].label}</Badge>
              <span className="text-mist font-mono">
                {entry.rows.length === 1 ? '1 item' : `${entry.rows.length} items`}, {formatBytes(sum(entry.rows))}
              </span>
            </li>
          ))}
        </ul>
        {/* Above the list, so it stays in reach however many rows are picked. */}
        <Button variant="destructive" className="h-10 w-full compact:h-8" disabled={busy} onClick={() => onTrash(rows)}>
          <Trash2 aria-hidden />
          {busy ? 'Moving…' : `Move ${rows.length} items to ${BIN}`}
        </Button>
        {actionError && <p className="text-coral text-sm leading-relaxed">{actionError}</p>}
        <Separator />
        <ul className="flex flex-col gap-2 compact:gap-1" aria-label="Selected items">
          {rows.map((row) => (
            <GroupRow key={row.key} row={row} icon={icons[row.path]} busy={busy} onDrop={() => group.drop(row.key)} onMenu={(event) => onMenu(event, row, () => group.drop(row.key))} />
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}

function GroupRow({ row, icon, busy, onDrop, onMenu }: { row: PickedRow; icon: ReturnType<typeof useFileIcons>[string]; busy: boolean; onDrop: () => void; onMenu: (event: MouseEvent) => void }) {
  const note = criticalNote(row.path)
  const critical = note?.level === 'critical'
  const NoteIcon = critical ? ShieldAlert : TriangleAlert
  return (
    <li className="bg-fog/80 flex items-center gap-2 rounded-xl py-1.5 pr-1.5 pl-3 compact:rounded-lg compact:py-1 compact:pl-2.5" title={row.path} onContextMenu={onMenu}>
      <FileIcon src={icon} kind={row.kind} className="size-7 compact:size-6" />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 truncate text-sm font-semibold">{row.title}</span>
          {row.measuring && row.bytes === 0 ? (
            <Skeleton className="h-3 w-12 shrink-0" />
          ) : (
            <span className="shrink-0 font-mono text-xs">{formatBytes(row.bytes)}</span>
          )}
        </span>
        {note && (
          <span className={cn('mt-0.5 flex items-center gap-1 text-xs', critical ? 'text-coral' : 'text-amber-ink')} title={note.message}>
            <NoteIcon className="size-3 shrink-0" aria-hidden />
            <span className="truncate">{note.title}</span>
          </span>
        )}
      </span>
      <IconAction label={`Take ${row.title} out of the selection`} icon={X} disabled={busy} onClick={onDrop} />
    </li>
  )
}
