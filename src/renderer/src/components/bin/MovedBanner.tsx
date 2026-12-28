import { useEffect, useState } from 'react'
import { Check, RefreshCw, Trash2, Undo2, X } from 'lucide-react'
import type { PutBackResult } from '@shared/types'
import { BIN } from '@/lib/bin'
import { formatBytes } from '@/lib/format'

export interface LastMove {
  ids: number[]
  count: number
  bytes: number
  at: number
}

const SHOWN_FOR_MS = 15_000

// A quiet note after a move to the Bin, with Put back while the note is up. Moving frees nothing yet, so it says what does.
export function MovedBanner({
  move,
  onPutBack,
  onEmpty,
  onScan,
  onDismiss
}: {
  move: LastMove | null
  onPutBack: (ids: number[]) => Promise<PutBackResult>
  onEmpty: () => void
  onScan: () => void
  onDismiss: () => void
}) {
  const [phase, setPhase] = useState<'moved' | 'putting' | 'back'>('moved')
  const [error, setError] = useState<string | null>(null)
  const [hovered, setHovered] = useState(false)

  useEffect(() => {
    setPhase('moved')
    setError(null)
  }, [move?.at])

  useEffect(() => {
    if (!move || hovered || phase === 'putting' || error) return
    const timer = window.setTimeout(onDismiss, SHOWN_FOR_MS)
    return () => window.clearTimeout(timer)
  }, [move, hovered, phase, error, onDismiss])

  if (!move) return null
  const many = move.count > 1
  const what = many ? `${move.count} items` : 'it'

  async function putBack(): Promise<void> {
    if (!move) return
    setPhase('putting')
    const result = await onPutBack(move.ids)
    setError(result.error ?? null)
    setPhase(result.restored.length > 0 ? 'back' : 'moved')
  }

  return (
    // Sits above the multi-select bar while that is up, so its Move button stays in reach.
    <div className="pointer-events-none absolute inset-x-0 bottom-4 z-10 flex group-has-[[role=toolbar]]/pane:bottom-18 justify-center px-4">
      <div
        role="status"
        aria-live="polite"
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        className="selection-bar bg-chrome pointer-events-auto flex max-w-full items-center gap-1 rounded-2xl p-1.5 pl-4 text-white shadow-[0_18px_48px_rgba(21,32,51,0.28)]"
      >
        <span className="grid size-5 shrink-0 place-items-center rounded-full bg-white/12" aria-hidden>
          <Check className="size-3" strokeWidth={3} />
        </span>
        <span className="min-w-0 pr-2 pl-1.5">
          <span className="block truncate text-sm font-semibold tracking-tight">
            {error ?? (phase === 'back' ? `Put back. Scan again to see ${many ? 'them' : 'it'} on the shelves.` : `Moved ${what} to the ${BIN}`)}
          </span>
          {phase !== 'back' && !error && (
            <span className="block truncate text-[11px] text-white/70">
              {move.bytes > 0 ? `Empty the ${BIN} to free ${formatBytes(move.bytes)}` : `Empty the ${BIN} to free the space`}
            </span>
          )}
        </span>
        {phase === 'back' ? (
          <BannerButton onClick={onScan} icon={RefreshCw} label="Scan again" />
        ) : (
          move.ids.length > 0 &&
          !error && <BannerButton onClick={() => void putBack()} icon={Undo2} label={phase === 'putting' ? 'Putting back…' : 'Put back'} disabled={phase === 'putting'} />
        )}
        {phase === 'moved' && !error && <BannerButton onClick={onEmpty} icon={Trash2} label={`Empty ${BIN}`} />}
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Hide this note"
          title="Hide this note"
          className="grid size-8 shrink-0 place-items-center rounded-xl text-white/70 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
    </div>
  )
}

function BannerButton({ onClick, icon: Icon, label, disabled }: { onClick: () => void; icon: typeof Undo2; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex h-8 shrink-0 items-center gap-1.5 rounded-xl bg-white/12 px-3 text-sm font-semibold hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-60"
    >
      <Icon className="size-4" aria-hidden />
      {label}
    </button>
  )
}
