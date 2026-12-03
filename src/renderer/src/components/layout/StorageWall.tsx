import type { SegmentTotals } from '@shared/segments'
import type { ShelfId } from '@/lib/verdicts'
import { verdicts } from '@/lib/verdicts'
import { formatBytes } from '@/lib/format'
import { cn } from '@/lib/utils'

interface Piece {
  id: string
  label: string
  bytes: number
  color: string
  ink: string
  shelf: ShelfId | null
  striped?: boolean
}

function piecesFrom(totals: SegmentTotals): Piece[] {
  return [
    { id: 'clear', label: verdicts.clear.label, bytes: totals.clear, color: verdicts.clear.bin, ink: verdicts.clear.ink, shelf: 'clear' },
    { id: 'optional', label: verdicts.optional.label, bytes: totals.optional, color: verdicts.optional.bin, ink: verdicts.optional.ink, shelf: 'optional' },
    { id: 'keep', label: verdicts.keep.label, bytes: totals.keep, color: verdicts.keep.bin, ink: verdicts.keep.ink, shelf: 'keep' },
    { id: 'mandatory', label: verdicts.mandatory.label, bytes: totals.mandatory, color: verdicts.mandatory.bin, ink: verdicts.mandatory.ink, shelf: 'mandatory' },
    { id: 'other', label: 'Not sorted', bytes: totals.other, color: '#8EA0B5', ink: '#152033', shelf: 'other' },
    { id: 'free', label: 'Free', bytes: totals.free, color: 'transparent', ink: 'var(--ink)', shelf: null, striped: true }
  ]
}

export function StorageWall({
  totals,
  active,
  onSelect,
  ready,
  compact = false
}: {
  totals: SegmentTotals
  active: ShelfId
  onSelect: (shelf: ShelfId) => void
  ready: boolean
  // A thin line with a legend underneath instead of the tall labelled wall.
  compact?: boolean
}) {
  if (!ready) {
    return compact ? (
      <div aria-hidden>
        <div className="skeleton h-2 rounded-full" />
        <div className="skeleton mt-2 h-3.5 w-2/3 rounded-md" />
      </div>
    ) : (
      <div aria-hidden className="skeleton h-[92px] rounded-[22px]" />
    )
  }

  const pieces = piecesFrom(totals).filter((piece) => piece.bytes > 0 || piece.id === 'free')
  const span = pieces.reduce((sum, piece) => sum + piece.bytes, 0) || 1

  if (compact) return <StorageLine pieces={pieces} active={active} onSelect={onSelect} />

  return (
    <div>
      <div className="bg-well flex h-[92px] gap-1 rounded-[22px] p-1.5" role="group" aria-label="How this disk is divided">
        {pieces.map((piece) => {
          const wide = piece.bytes / span > 0.11
          const className = cn(
            'bin-segment flex min-w-3 flex-col justify-end overflow-hidden rounded-2xl px-3 py-2 text-left',
            piece.striped && 'bin-free',
            piece.shelf && active === piece.shelf && 'ring-ink ring-2 ring-offset-2 ring-offset-well'
          )
          const style = {
            flexGrow: Math.max(piece.bytes, 1),
            flexBasis: 0,
            background: piece.striped ? undefined : piece.color,
            color: piece.ink
          }
          const label = (
            <span className={cn('min-w-0', !wide && 'sr-only')}>
              <span className="block truncate text-[11px] font-semibold tracking-tight">{piece.label}</span>
              <span className="font-mono text-sm leading-none">{formatBytes(piece.bytes)}</span>
            </span>
          )
          if (!piece.shelf) {
            return (
              <div key={piece.id} className={className} style={style} aria-label={`${piece.label}, ${formatBytes(piece.bytes)}`}>
                {label}
              </div>
            )
          }
          return (
            <button
              key={piece.id}
              type="button"
              className={className}
              style={style}
              aria-pressed={active === piece.shelf}
              aria-label={`${piece.label}, ${formatBytes(piece.bytes)}`}
              onClick={() => onSelect(piece.shelf as ShelfId)}
            >
              {label}
            </button>
          )
        })}
      </div>
    </div>
  )
}

// Compact layout: the disk as a thin line, with each colour named in a legend below it.
// Legend entries for shelves are buttons, so the line stays a way to pick a shelf.
function StorageLine({ pieces, active, onSelect }: { pieces: Piece[]; active: ShelfId; onSelect: (shelf: ShelfId) => void }) {
  return (
    <div>
      <div className="bg-well flex h-2 gap-0.5 overflow-hidden rounded-full" role="img" aria-label="How this disk is divided">
        {pieces.map((piece) => (
          <span
            key={piece.id}
            className={cn('bin-segment min-w-1 first:rounded-l-full last:rounded-r-full', piece.striped && 'bin-free', piece.shelf && active === piece.shelf && 'brightness-110')}
            style={{ flexGrow: Math.max(piece.bytes, 1), flexBasis: 0, background: piece.striped ? undefined : piece.color, boxShadow: 'none' }}
          />
        ))}
      </div>
      <ul className="mt-2.5 -ml-1.5 flex flex-wrap items-center gap-x-1 gap-y-0.5" aria-label="Legend">
        {pieces.map((piece) => {
          const content = (
            <>
              <span
                aria-hidden
                className={cn('size-2.5 shrink-0 rounded-full', piece.striped && 'bin-free border-line border')}
                style={{ background: piece.striped ? undefined : piece.color }}
              />
              <span className="text-xs font-medium tracking-tight">{piece.label}</span>
              <span className="text-mist font-mono text-[11px]">{formatBytes(piece.bytes)}</span>
            </>
          )
          const base = 'flex items-center gap-1.5 rounded-md px-1.5 py-0.5'
          return (
            <li key={piece.id}>
              {piece.shelf ? (
                <button
                  type="button"
                  aria-pressed={active === piece.shelf}
                  onClick={() => onSelect(piece.shelf as ShelfId)}
                  className={cn(
                    base,
                    'hover:bg-raised/60 focus-visible:outline-harbor transition-colors focus-visible:outline-2',
                    active === piece.shelf && 'bg-raised'
                  )}
                >
                  {content}
                </button>
              ) : (
                <span className={base}>{content}</span>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
