import { BellRing, Check, PanelTop } from 'lucide-react'
import type { MenuBarPrefs } from '@shared/types'
import { Skeleton } from '@/components/common/Skeletons'
import { Switch } from '@/components/ui/switch'

const ALERTS: { value: MenuBarPrefs['alertGb']; label: string }[] = [
  { value: 0, label: 'Off' },
  { value: 10, label: 'Under 10 GB' },
  { value: 20, label: 'Under 20 GB' },
  { value: 50, label: 'Under 50 GB' }
]

// Settings › Menu bar: free space at a glance, and one note when it runs low.
export function MenuBarSettings({ prefs, onChange }: { prefs: MenuBarPrefs | null; onChange: (prefs: MenuBarPrefs) => void }) {
  if (!prefs) return <Skeleton className="h-40 rounded-2xl" />
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <div className="border-line/70 bg-raised/40 overflow-hidden rounded-2xl border">
        <div className="flex items-center gap-3 px-4 py-3.5">
          <span className="bg-harbor/10 text-harbor grid size-8 shrink-0 place-items-center rounded-lg" aria-hidden>
            <PanelTop className="size-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold tracking-tight">Show free space in the menu bar</span>
            <span className="text-mist block text-xs leading-relaxed">
              Free space and what is safe to delete, a click away. Closing the window keeps Spaera there.
            </span>
          </span>
          <Switch checked={prefs.shown} onChange={(shown) => onChange({ ...prefs, shown })} label="Show free space in the menu bar" />
        </div>
      </div>
      <section className="min-w-0">
        <h4 className="text-mist mb-2 flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.08em] uppercase">
          <BellRing className="size-3" aria-hidden />
          Tell me when space runs low
        </h4>
        <div role="radiogroup" aria-label="Tell me when space runs low" className="grid grid-cols-4 gap-2">
          {ALERTS.map((entry) => (
            <label key={entry.value} className="cursor-pointer">
              <input
                type="radio"
                name="low-space"
                checked={prefs.alertGb === entry.value}
                onChange={() => onChange({ ...prefs, alertGb: entry.value })}
                className="peer sr-only"
              />
              <span className="border-line text-mist peer-checked:border-harbor peer-checked:text-ink peer-checked:bg-harbor/8 peer-focus-visible:outline-harbor flex h-10 items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold tracking-tight transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 [&>svg]:hidden peer-checked:[&>svg]:block">
                <Check className="text-harbor size-3.5" aria-hidden />
                {entry.label}
              </span>
            </label>
          ))}
        </div>
        <p className="text-mist mt-2 text-xs leading-relaxed">
          One macOS notification when free space drops under the line, with what the last scan found safe to delete. It comes again only after space recovers.
        </p>
      </section>
    </div>
  )
}
