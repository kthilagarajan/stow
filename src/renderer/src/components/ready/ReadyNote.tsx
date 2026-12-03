import { Eraser } from 'lucide-react'
import type { ReadyPlan } from '@shared/ready'
import { Button } from '@/components/ui/button'
import { formatBytes } from '@/lib/format'

// One line under the storage bar: what the last scan says can go, and a way to review it all at once.
export function ReadyNote({ plan, onReview }: { plan: ReadyPlan; onReview: () => void }) {
  if (plan.safeBytes <= 0 && plan.optionalBytes <= 0) return null
  return (
    <div className="fade-in bg-sheet/70 mt-3 flex items-center gap-3 rounded-xl py-1.5 pr-1.5 pl-3 compact:mt-2">
      <Eraser className="text-coral size-4 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1 truncate text-sm">
        {plan.safeBytes > 0 ? (
          <>
            <span className="font-mono font-semibold">{formatBytes(plan.safeBytes)}</span> is safe to delete
          </>
        ) : (
          'Nothing is safe to delete right now'
        )}
        {plan.optionalBytes > 0 && (
          <span className="text-mist">
            {' '}
            · <span className="font-mono">{formatBytes(plan.optionalBytes)}</span> more is optional
          </span>
        )}
      </p>
      <Button variant="outline" size="sm" onClick={onReview}>
        Review
      </Button>
    </div>
  )
}
