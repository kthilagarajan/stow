import { useEffect, useState } from 'react'
import { Undo2 } from 'lucide-react'
import type { MovedItem, PutBackResult } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/common/Skeletons'
import { BIN } from '@/lib/bin'
import { formatBytes, formatDate } from '@/lib/format'

// Settings › Recently moved: what Spaera moved to the Bin, with Put back for each one.
export function RecentlyMoved({
  items,
  putting,
  onRefresh,
  onPutBack,
  onScan
}: {
  items: MovedItem[] | null
  putting: number[]
  onRefresh: () => void
  onPutBack: (ids: number[]) => Promise<PutBackResult>
  onScan: () => void
}) {
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null)

  useEffect(() => {
    onRefresh()
  }, [onRefresh])

  async function putBack(item: MovedItem): Promise<void> {
    setNotice(null)
    const result = await onPutBack([item.id])
    if (result.restored.length > 0) setNotice({ text: `${item.name} is back where it was. Scan again to see it on its shelf.`, error: false })
    else setNotice({ text: result.error ?? `Spaera couldn’t put ${item.name} back.`, error: true })
  }

  if (!items) {
    return (
      <div className="flex flex-col gap-2" aria-label="Loading">
        <Skeleton className="h-14 rounded-2xl" />
        <Skeleton className="h-14 rounded-2xl" />
      </div>
    )
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {notice && (
        <p role="status" className={notice.error ? 'border-coral/30 bg-coral/10 text-coral rounded-xl border px-3 py-2 text-sm' : 'bg-kelp/10 text-kelp rounded-xl px-3 py-2 text-sm'}>
          {notice.text}{' '}
          {!notice.error && (
            <button type="button" onClick={onScan} className="font-semibold underline underline-offset-2">
              Scan again
            </button>
          )}
        </p>
      )}
      {items.length === 0 ? (
        <p className="border-line/70 text-mist rounded-2xl border border-dashed px-4 py-6 text-center text-sm leading-relaxed">
          Nothing yet. When Spaera moves something to the {BIN}, it is listed here until you empty the {BIN}.
        </p>
      ) : (
        <ul className="border-line/70 bg-raised/40 divide-line/70 max-h-[340px] divide-y overflow-y-auto rounded-2xl border">
          {items.map((item) => (
            <li key={item.id} className="flex items-center gap-3 px-4 py-3">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold tracking-tight">{item.name}</span>
                <span className="text-mist block truncate font-mono text-[11px]" title={item.path}>
                  {item.path}
                </span>
                <span className="text-mist block text-xs">
                  {formatDate(item.movedAt)}
                  {item.bytes > 0 && <span className="font-mono"> · {formatBytes(item.bytes)}</span>}
                </span>
              </span>
              <Button variant="outline" size="sm" disabled={putting.includes(item.id)} onClick={() => void putBack(item)}>
                <Undo2 aria-hidden />
                {putting.includes(item.id) ? 'Putting back…' : 'Put back'}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-mist text-xs leading-relaxed">
        Things you moved with Finder are not listed. Finder’s own Put Back still works for everything in the {BIN}.
      </p>
    </div>
  )
}
