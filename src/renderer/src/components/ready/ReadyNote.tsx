import { Eraser } from 'lucide-react'
import type { ReadyPlan } from '@shared/ready'
import { Button } from '@/components/ui/button'
import { formatBytes } from '@/lib/format'
import { cn } from '@/lib/utils'

// One line under the storage bar: what the last scan says can go, and a way to review it all at once.
// It takes the colour of the shelf it speaks for: coral for Safe to delete, amber when only Optional is left.
export function ReadyNote({ plan, onReview }: { plan: ReadyPlan; onReview: () => void }) {
  if (plan.safeBytes <= 0 && plan.optionalBytes <= 0) return null
  const safe = plan.safeBytes > 0
  return (
    <div
      className={cn(
        'fade-in mt-3 flex items-center gap-3 rounded-xl border py-2 pr-2 pl-2.5 compact:mt-2 compact:py-1.5 compact:pr-1.5 compact:pl-2',
        safe ? 'border-coral/40 bg-[color-mix(in_srgb,var(--coral)_14%,var(--sheet))]' : 'border-amber/50 bg-[color-mix(in_srgb,var(--amber)_18%,var(--sheet))]'
      )}
    >
      <span className={cn('grid size-8 shrink-0 place-items-center rounded-lg', safe ? 'bg-coral/18 text-coral' : 'bg-amber/25 text-amber-ink')}>
        <Eraser className="size-4" aria-hidden />
      </span>
      <p className="min-w-0 flex-1 truncate text-sm">
        {safe ? (
          <>
            <span className="font-mono font-semibold">{formatBytes(plan.safeBytes)}</span> is safe to delete
          </>
        ) : (
          'Nothing is safe to delete right now'
        )}
        {plan.optionalBytes > 0 && (
          <span className="text-ink/75">
            {' '}
            · <span className="font-mono">{formatBytes(plan.optionalBytes)}</span> more is optional
          </span>
        )}
      </p>
      <Button variant={safe ? 'destructive' : 'outline'} size="sm" className="px-3.5" onClick={onReview}>
        Review
      </Button>
    </div>
  )
}
