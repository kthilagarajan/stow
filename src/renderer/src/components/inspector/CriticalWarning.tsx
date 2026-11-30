import { ShieldAlert, TriangleAlert } from 'lucide-react'
import type { CriticalNote } from '@shared/critical'
import { cn } from '@/lib/utils'

export function CriticalWarning({ note, className }: { note: CriticalNote | null; className?: string }) {
  if (!note) return null
  const critical = note.level === 'critical'
  const Icon = critical ? ShieldAlert : TriangleAlert
  return (
    <div
      role={critical ? 'alert' : 'note'}
      className={cn(
        'flex gap-2.5 rounded-xl border px-3 py-2.5 text-sm leading-relaxed',
        critical ? 'border-coral/30 bg-coral/10 text-coral' : 'border-amber/30 bg-amber/10 text-amber-ink',
        className
      )}
    >
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <p>
        <span className="font-semibold">{note.title}.</span> {note.message}
      </p>
    </div>
  )
}
