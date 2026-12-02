import { useEffect, useRef, type ReactNode } from 'react'
import { Eye, EyeOff, Monitor, Moon, Rows3, Rows4, Sun, X } from 'lucide-react'
import type { AutoScan } from '@shared/autoscan'
import type { ThemeChoice } from '@shared/types'
import { buttonVariants } from '@/components/ui/button'
import { THEME_LABEL } from '@/lib/theme'
import { cn } from '@/lib/utils'

const THEMES: { value: ThemeChoice; icon: ReactNode }[] = [
  { value: 'system', icon: <Monitor aria-hidden /> },
  { value: 'light', icon: <Sun aria-hidden /> },
  { value: 'dark', icon: <Moon aria-hidden /> }
]

const AUTO_SCAN_LABEL: Record<AutoScan, string> = { off: 'Off', launch: 'When Stow opens', daily: 'Daily', weekly: 'Weekly' }
const AUTO_SCAN_HINT: Record<AutoScan, string> = {
  off: 'Stow scans only when you press Scan again.',
  launch: 'Stow scans each time you open it, after the first scan you start yourself.',
  daily: 'Stow scans again when the last scan is a day old, while it is open.',
  weekly: 'Stow scans again when the last scan is a week old, while it is open.'
}

export function SettingsDialog({
  open,
  onClose,
  theme,
  onTheme,
  compact,
  onCompact,
  autoScan,
  onAutoScan,
  suggestionsOff,
  onSuggestionsOff,
  machines
}: {
  open: boolean
  onClose: () => void
  theme: ThemeChoice
  onTheme: (choice: ThemeChoice) => void
  compact: boolean
  onCompact: (compact: boolean) => void
  autoScan: AutoScan
  onAutoScan: (choice: AutoScan) => void
  suggestionsOff: boolean
  onSuggestionsOff: (off: boolean) => void
  // Settings › Machines, only in builds with Machines on.
  machines?: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog || !open || dialog.open) return
    dialog.setAttribute('closedby', 'any')
    dialog.showModal()
    dialog.querySelector<HTMLInputElement>('input:checked')?.focus()
  }, [open])

  return (
    <dialog
      ref={ref}
      className="trash-dialog settings-dialog"
      aria-labelledby="settings-title"
      onClose={(event) => {
        event.currentTarget.returnValue = ''
        onClose()
      }}
    >
      {open && (
        <form method="dialog" className="p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 id="settings-title" className="font-display text-[1.35rem] leading-tight tracking-tight">
                Settings
              </h2>
              <p className="text-mist mt-1 text-sm">Changes apply right away.</p>
            </div>
            <button value="close" aria-label="Close settings" className={cn(buttonVariants({ variant: 'ghost', size: 'icon' }), 'text-mist hover:text-ink -mt-1 -mr-2')}>
              <X aria-hidden />
            </button>
          </div>

          <Section title="Appearance">
            <Setting label="Theme" hint={theme === 'system' ? 'Follows light or dark mode in macOS.' : undefined}>
              <Choices
                name="theme"
                value={theme}
                onChange={onTheme}
                options={THEMES.map((entry) => ({ value: entry.value, label: THEME_LABEL[entry.value], icon: entry.icon }))}
              />
            </Setting>
            <Setting
              label="Density"
              hint={compact ? 'Tighter rows fit more on screen. Descriptions show when you hover.' : 'Rows show a short description under each name.'}
            >
              <Choices
                name="density"
                value={compact ? 'compact' : 'roomy'}
                onChange={(value) => onCompact(value === 'compact')}
                options={[
                  { value: 'roomy', label: 'Roomy', icon: <Rows3 aria-hidden /> },
                  { value: 'compact', label: 'Compact', icon: <Rows4 aria-hidden /> }
                ]}
              />
            </Setting>
          </Section>

          <Section title="Sidebar">
            <Setting
              label="Suggested folders"
              hint={
                suggestionsOff
                  ? 'Common folders such as Downloads are not suggested in the sidebar. Go to folder still lists them.'
                  : 'Common folders on this Mac, such as Downloads, are suggested under Folders.'
              }
            >
              <Choices
                name="suggestions"
                value={suggestionsOff ? 'hide' : 'show'}
                onChange={(value) => onSuggestionsOff(value === 'hide')}
                options={[
                  { value: 'show', label: 'Show', icon: <Eye aria-hidden /> },
                  { value: 'hide', label: 'Hide', icon: <EyeOff aria-hidden /> }
                ]}
              />
            </Setting>
          </Section>

          <Section title="Scanning">
            <Setting label="Scan automatically" hint={AUTO_SCAN_HINT[autoScan]}>
              <Choices
                name="auto-scan"
                value={autoScan}
                onChange={onAutoScan}
                options={(Object.keys(AUTO_SCAN_LABEL) as AutoScan[]).map((value) => ({ value, label: AUTO_SCAN_LABEL[value] }))}
              />
            </Setting>
          </Section>

          {machines && <Section title="Machines">{machines}</Section>}

          <div className="mt-6 flex justify-end">
            <button value="close" className={buttonVariants()}>
              Done
            </button>
          </div>
        </form>
      )}
    </dialog>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-line/70 mt-5 border-t pt-4">
      <h3 className="text-mist text-[11px] font-semibold tracking-[0.08em] uppercase">{title}</h3>
      <div className="mt-3 flex flex-col gap-4">{children}</div>
    </section>
  )
}

function Setting({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="min-w-0">
      <legend className="text-sm font-semibold tracking-tight">{label}</legend>
      <div className="mt-2">{children}</div>
      {hint && <p className="text-mist mt-1.5 text-xs leading-relaxed">{hint}</p>}
    </fieldset>
  )
}

// A segmented control built from real radio buttons, so arrow keys and screen readers work as usual.
function Choices<T extends string>({
  name,
  value,
  onChange,
  options
}: {
  name: string
  value: T
  onChange: (value: T) => void
  options: { value: T; label: string; icon?: ReactNode }[]
}) {
  return (
    <div className="bg-fog/70 border-line/60 flex rounded-lg border p-0.5">
      {options.map((option) => (
        <label key={option.value} className="relative flex-1">
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={value === option.value}
            onChange={() => onChange(option.value)}
            className="peer sr-only"
          />
          <span
            className={cn(
              'text-mist hover:text-ink flex h-8 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-semibold tracking-tight whitespace-nowrap transition-[background-color,color,box-shadow] duration-150 [&_svg]:size-3.5',
              'peer-checked:bg-sheet peer-checked:text-ink peer-checked:shadow-sm',
              'peer-focus-visible:outline-harbor peer-focus-visible:outline-2 peer-focus-visible:outline-offset-1'
            )}
          >
            {option.icon}
            {option.label}
          </span>
        </label>
      ))}
    </div>
  )
}
