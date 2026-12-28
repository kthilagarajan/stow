import type { MouseEvent } from 'react'
import type { SystemPart } from '@shared/types'
import { Cpu, RefreshCw } from 'lucide-react'
import { ListRow } from '@/components/common/ListRow'
import { RowSkeletons } from '@/components/common/Skeletons'
import { ScrollArea } from '@/components/ui/scroll-area'
import { buttonVariants } from '@/components/ui/button'
import { formatBytes } from '@/lib/format'

export const NOT_SORTED_COLOR = '#8EA0B5'

// The middle pane for Not sorted: the parts of System Data that macOS lets Spaera name and measure.
export function SystemDataView({
  parts,
  unsorted,
  checking,
  selectedId,
  compact,
  onSelect,
  onMenu,
  onCheck
}: {
  parts: SystemPart[] | null
  // The Not sorted share of the storage bar.
  unsorted: number
  checking: boolean
  selectedId: string | null
  compact: boolean
  onSelect: (id: string | null) => void
  onMenu: (event: MouseEvent, part: SystemPart) => void
  onCheck: () => void
}) {
  const named = parts?.reduce((sum, part) => sum + (part.bytes ?? 0), 0) ?? 0
  return (
    <>
      <div className="px-4 pt-4 pb-3 compact:px-3 compact:pt-3 compact:pb-2">
        <div className="flex items-end justify-between gap-3">
          <h1 className="font-display text-[1.65rem] leading-none tracking-tight compact:text-xl">Not sorted</h1>
          <button type="button" disabled={checking} onClick={onCheck} className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
            <RefreshCw className={checking ? 'animate-spin motion-reduce:animate-none' : undefined} aria-hidden />
            {checking ? 'Checking…' : 'Check again'}
          </button>
        </div>
        {!compact && (
          <p className="text-mist mt-2 text-sm leading-relaxed">
            Mostly macOS itself and what System Settings calls System Data. Spaera can’t move any of it, but it can say what some of it is.
          </p>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        <ScrollArea className="h-full">
          <div className="px-3 pb-4 compact:px-2 compact:pb-2">
            {!parts ? (
              <RowSkeletons compact={compact} count={5} label="Reading System Data" />
            ) : (
              <>
                <ul className="flex flex-col gap-1.5 compact:gap-0.5">
                  {parts.map((part, index) => (
                    <ListRow
                      key={part.id}
                      index={index}
                      title={part.title}
                      bytes={part.bytes ?? 0}
                      sizeText={part.bytes === null ? 'size not shared' : undefined}
                      pending={checking}
                      summary={part.summary}
                      color={NOT_SORTED_COLOR}
                      icon={<Cpu className="text-mist size-5 shrink-0" aria-hidden />}
                      selected={part.id === selectedId}
                      compact={compact}
                      onClick={() => onSelect(part.id === selectedId ? null : part.id)}
                      onMenu={(event) => onMenu(event, part)}
                    />
                  ))}
                </ul>
                {unsorted > 0 && (
                  <p className="text-mist px-1 pt-4 text-xs leading-relaxed">
                    These name <span className="font-mono">{formatBytes(Math.min(named, unsorted))}</span> of the{' '}
                    <span className="font-mono">{formatBytes(unsorted)}</span> not sorted. The rest is macOS, the apps it ships with, and folders macOS
                    keeps from other apps. Space macOS marks as purgeable is counted here too, and it frees that on its own when it needs room.
                  </p>
                )}
              </>
            )}
          </div>
        </ScrollArea>
      </div>
    </>
  )
}
