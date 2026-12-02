import { cn } from '@/lib/utils'

// An on/off switch. A real button with role="switch", so Space toggles it and screen readers say on or off.
export function Switch({ checked, onChange, label, className }: { checked: boolean; onChange: (checked: boolean) => void; label: string; className?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-6 w-10 shrink-0 items-center rounded-full transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-harbor motion-reduce:transition-none',
        checked ? 'bg-harbor' : 'bg-line',
        className
      )}
    >
      <span
        aria-hidden
        className={cn(
          'size-5 rounded-full shadow-sm transition-[transform,background-color] duration-200 motion-reduce:transition-none',
          checked ? 'bg-sheet translate-x-[18px]' : 'bg-mist/70 translate-x-0.5'
        )}
      />
    </button>
  )
}
