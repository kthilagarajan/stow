import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { ArrowUpRight, Check, CircleHelp, FolderPlus, GitBranch, MessageSquareText, LayoutPanelLeft, Lock, Monitor, PanelTop, Palette, RefreshCw, TerminalSquare, Undo2, X, type LucideIcon } from 'lucide-react'
import type { AutoScan } from '@shared/autoscan'
import type { ThemeChoice } from '@shared/types'
import { Switch } from '@/components/ui/switch'
import { buttonVariants } from '@/components/ui/button'
import type { SidebarSection } from '@/hooks/useStoredFlag'
import { BIN } from '@/lib/bin'
import { THEME_LABEL } from '@/lib/theme'
import { cn } from '@/lib/utils'

export type Pane = 'appearance' | 'sidebar' | 'scanning' | 'menubar' | 'moved' | 'alone' | 'claude' | 'machines'

const PANES: { id: Pane; label: string; icon: LucideIcon }[] = [
  { id: 'appearance', label: 'Appearance', icon: Palette },
  { id: 'sidebar', label: 'Sidebar', icon: LayoutPanelLeft },
  { id: 'scanning', label: 'Scanning', icon: RefreshCw },
  { id: 'menubar', label: 'Menu bar', icon: PanelTop },
  { id: 'moved', label: 'Recently moved', icon: Undo2 },
  { id: 'alone', label: 'Left alone', icon: Lock },
  { id: 'claude', label: 'Claude', icon: MessageSquareText }
]

// Only in builds with Machines on (VITE_STOW_REMOTE=1).
const MACHINES_PANE: { id: Pane; label: string; icon: LucideIcon } = { id: 'machines', label: 'Machines', icon: Monitor }

const AUTO_SCAN: { value: AutoScan; label: string; hint: string }[] = [
  { value: 'off', label: 'Off', hint: 'Spaera scans only when you press Scan again.' },
  { value: 'launch', label: 'When Spaera opens', hint: 'Each time you open it, after the first scan you start yourself.' },
  { value: 'daily', label: 'Daily', hint: 'When the last scan is a day old, while Spaera is open.' },
  { value: 'weekly', label: 'Weekly', hint: 'When the last scan is a week old, while Spaera is open.' }
]

const SECTIONS: { id: SidebarSection; label: string; hint: string; icon: LucideIcon }[] = [
  { id: 'tools', label: 'Developer tools', hint: 'Cleanups for Docker, npm, Homebrew and other tools you have installed.', icon: TerminalSquare },
  { id: 'worktrees', label: 'Git worktrees', hint: 'Extra checkouts made by git or by coding agents like Claude Code and Cursor.', icon: GitBranch },
  { id: 'suggested', label: 'Suggested folders', hint: 'Common folders such as Downloads, offered under Folders. Go to folder still lists them.', icon: FolderPlus }
]

export function SettingsDialog({
  open,
  onClose,
  theme,
  onTheme,
  compact,
  onCompact,
  autoScan,
  onAutoScan,
  sections,
  onSection,
  onHelp,
  menuBar,
  moved,
  leftAlone,
  claude,
  machines,
  startPane
}: {
  open: boolean
  onClose: () => void
  theme: ThemeChoice
  onTheme: (choice: ThemeChoice) => void
  compact: boolean
  onCompact: (compact: boolean) => void
  autoScan: AutoScan
  onAutoScan: (choice: AutoScan) => void
  sections: Record<SidebarSection, boolean>
  onSection: (section: SidebarSection, shown: boolean) => void
  // Opens the help page on Spaera's website.
  onHelp: () => void
  // Settings › Menu bar: the menu bar item and the low-space note.
  menuBar: ReactNode
  // Settings › Recently moved and Settings › Left alone.
  moved: ReactNode
  leftAlone: ReactNode
  // Settings › Claude: the local MCP server and how to add Spaera to Claude.
  claude: ReactNode
  // Settings › Machines, only in builds with Machines on.
  machines?: ReactNode
  // The pane to show when the dialog opens, such as Machines from the machine switcher.
  startPane?: Pane
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [pane, setPane] = useState<Pane>('appearance')
  const panes = machines ? [...PANES, MACHINES_PANE] : PANES

  useEffect(() => {
    const dialog = ref.current
    if (!dialog || !open || dialog.open) return
    if (startPane) setPane(startPane)
    dialog.setAttribute('closedby', 'any')
    dialog.showModal()
    dialog.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus()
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
        <form method="dialog" className="grid grid-cols-[176px_minmax(0,1fr)]">
          <nav aria-label="Settings sections" className="bg-fog/50 border-line/60 flex flex-col gap-1 rounded-l-[20px] border-r p-3 pt-5">
            <h2 id="settings-title" className="font-display px-2.5 pb-3 text-[1.35rem] leading-none tracking-tight">
              Settings
            </h2>
            <div role="tablist" aria-orientation="vertical" className="flex flex-col gap-1">
              {panes.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  role="tab"
                  id={`settings-tab-${entry.id}`}
                  aria-selected={pane === entry.id}
                  aria-controls="settings-pane"
                  onClick={() => setPane(entry.id)}
                  className={cn(
                    'flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm font-semibold tracking-tight transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-harbor',
                    pane === entry.id ? 'bg-raised text-ink shadow-sm' : 'text-mist hover:bg-raised/60 hover:text-ink'
                  )}
                >
                  <span className={cn('grid size-6 place-items-center rounded-md', pane === entry.id ? 'bg-harbor/12 text-harbor' : 'bg-transparent')} aria-hidden>
                    <entry.icon className="size-3.5" />
                  </span>
                  {entry.label}
                </button>
              ))}
            </div>
            <div className="mt-auto flex flex-col gap-2 pt-6">
              <button
                type="button"
                onClick={onHelp}
                title="Opens Spaera’s help page in your browser (⇧⌘/)"
                className="text-mist hover:bg-raised/60 hover:text-ink focus-visible:outline-harbor flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm font-semibold tracking-tight transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
              >
                <span className="grid size-6 place-items-center rounded-md" aria-hidden>
                  <CircleHelp className="size-3.5" />
                </span>
                <span className="flex-1">Help</span>
                <ArrowUpRight className="size-3.5 opacity-70" aria-hidden />
              </button>
              <p className="text-mist px-2.5 text-[11px] leading-relaxed">Changes apply right away.</p>
            </div>
          </nav>

          <div className="flex min-h-[500px] min-w-0 flex-col p-6 pt-5">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <h3 className="font-display text-lg leading-tight tracking-tight">{panes.find((entry) => entry.id === pane)?.label}</h3>
                <p className="text-mist mt-0.5 text-sm">
                  {pane === 'appearance' && 'How Spaera looks.'}
                  {pane === 'sidebar' && 'Choose what the sidebar shows. The shelves are always there.'}
                  {pane === 'scanning' && 'When Spaera measures this Mac again.'}
                  {pane === 'menubar' && 'Free space at a glance, and a note before the disk is full.'}
                  {pane === 'moved' && `What Spaera moved to the ${BIN}. Put something back while it is still there.`}
                  {pane === 'alone' && `Folders Spaera never offers for the ${BIN}, with everything inside them.`}
                  {pane === 'claude' && 'Ask Claude about your disk. You still confirm every move.'}
                  {pane === 'machines' && 'Pair other computers to scan and clean them from here.'}
                </p>
              </div>
              <button value="close" aria-label="Close settings" className={cn(buttonVariants({ variant: 'ghost', size: 'icon' }), 'text-mist hover:text-ink -mt-1 -mr-2')}>
                <X aria-hidden />
              </button>
            </div>

            <div id="settings-pane" role="tabpanel" aria-labelledby={`settings-tab-${pane}`} key={pane} className="fade-in mt-5 flex flex-1 flex-col gap-5">
              {pane === 'appearance' && (
                <>
                  <Group title="Theme" hint={theme === 'system' ? 'Follows light or dark mode in macOS.' : undefined}>
                    <div role="radiogroup" aria-label="Theme" className="grid grid-cols-3 gap-3">
                      {(['system', 'light', 'dark'] as ThemeChoice[]).map((value) => (
                        <Tile key={value} name="theme" checked={theme === value} label={THEME_LABEL[value]} onChange={() => onTheme(value)}>
                          <ThemePreview choice={value} />
                        </Tile>
                      ))}
                    </div>
                  </Group>
                  <Group
                    title="Row density"
                    hint={compact ? 'Tighter rows fit more on screen. Descriptions show in the details pane.' : 'Rows show a short description under each name.'}
                  >
                    <div role="radiogroup" aria-label="Row density" className="grid grid-cols-2 gap-3">
                      <Tile name="density" checked={!compact} label="Roomy" onChange={() => onCompact(false)}>
                        <DensityPreview compact={false} />
                      </Tile>
                      <Tile name="density" checked={compact} label="Compact" onChange={() => onCompact(true)}>
                        <DensityPreview compact />
                      </Tile>
                    </div>
                  </Group>
                </>
              )}

              {pane === 'sidebar' && (
                <Card>
                  {SECTIONS.map((section) => (
                    <Row key={section.id} icon={section.icon} label={section.label} hint={section.hint}>
                      <Switch checked={sections[section.id]} onChange={(shown) => onSection(section.id, shown)} label={`Show ${section.label}`} />
                    </Row>
                  ))}
                </Card>
              )}

              {pane === 'scanning' && (
                <Group title="Scan automatically">
                  <Card>
                    <div role="radiogroup" aria-label="Scan automatically">
                      {AUTO_SCAN.map((entry) => (
                        <label key={entry.value} className="hover:bg-fog/40 flex cursor-pointer items-center gap-3 px-4 py-3 transition-colors">
                          <input
                            type="radio"
                            name="auto-scan"
                            value={entry.value}
                            checked={autoScan === entry.value}
                            onChange={() => onAutoScan(entry.value)}
                            className="peer sr-only"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-semibold tracking-tight">{entry.label}</span>
                            <span className="text-mist block text-xs leading-relaxed">{entry.hint}</span>
                          </span>
                          <span
                            aria-hidden
                            className="border-line peer-checked:border-harbor peer-checked:bg-harbor text-sheet peer-focus-visible:outline-harbor grid size-5 shrink-0 place-items-center rounded-full border-2 transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 [&>svg]:opacity-0 peer-checked:[&>svg]:opacity-100"
                          >
                            <Check className="size-3" strokeWidth={3} />
                          </span>
                        </label>
                      ))}
                    </div>
                  </Card>
                </Group>
              )}

              {pane === 'menubar' && menuBar}

              {pane === 'moved' && moved}

              {pane === 'alone' && leftAlone}

              {pane === 'claude' && claude}

              {pane === 'machines' && machines}
            </div>

            <div className="mt-6 flex justify-end">
              <button value="close" className={buttonVariants()}>
                Done
              </button>
            </div>
          </div>
        </form>
      )}
    </dialog>
  )
}

function Group({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="min-w-0">
      <h4 className="text-mist mb-2 text-[11px] font-semibold tracking-[0.08em] uppercase">{title}</h4>
      {children}
      {hint && <p className="text-mist mt-2 text-xs leading-relaxed">{hint}</p>}
    </section>
  )
}

function Card({ children }: { children: ReactNode }) {
  return <div className="border-line/70 bg-raised/40 divide-line/70 divide-y overflow-hidden rounded-2xl border">{children}</div>
}

function Row({ icon: Icon, label, hint, children }: { icon: LucideIcon; label: string; hint: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3 px-4 py-3.5">
      <span className="bg-harbor/10 text-harbor grid size-8 shrink-0 place-items-center rounded-lg" aria-hidden>
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold tracking-tight">{label}</span>
        <span className="text-mist block text-xs leading-relaxed">{hint}</span>
      </span>
      {children}
    </div>
  )
}

// A picture card that is really a radio button, so arrow keys and screen readers work as usual.
function Tile({ name, checked, label, onChange, children }: { name: string; checked: boolean; label: string; onChange: () => void; children: ReactNode }) {
  return (
    <label className="group flex cursor-pointer flex-col gap-2">
      <input type="radio" name={name} checked={checked} onChange={onChange} aria-label={label} className="peer sr-only" />
      <span
        className={cn(
          'block overflow-hidden rounded-xl ring-1 transition-[box-shadow] duration-150 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-harbor',
          checked ? 'ring-harbor ring-2' : 'ring-line group-hover:ring-mist/60'
        )}
      >
        {children}
      </span>
      <span className={cn('flex items-center justify-center gap-1.5 text-xs font-semibold tracking-tight', checked ? 'text-ink' : 'text-mist')}>
        {checked && <Check className="text-harbor size-3.5" aria-hidden />}
        {label}
      </span>
    </label>
  )
}

function MiniWindow({ look, style }: { look: 'light' | 'dark'; style?: CSSProperties }) {
  const bg = `var(--swatch-${look})`
  const panel = `var(--swatch-${look}-panel)`
  const ink = `var(--swatch-${look}-ink)`
  return (
    <span className="flex h-full w-full gap-1.5 p-2" style={{ background: bg, ...style }}>
      <span className="flex w-1/4 flex-col gap-1 rounded-md p-1" style={{ background: panel }}>
        <span className="h-1 w-3/4 rounded-full" style={{ background: ink }} />
        <span className="h-1 w-1/2 rounded-full" style={{ background: ink }} />
        <span className="h-1 w-2/3 rounded-full" style={{ background: ink }} />
      </span>
      <span className="flex flex-1 flex-col gap-1">
        <span className="flex h-2.5 gap-0.5 overflow-hidden rounded-sm">
          <span className="w-1/5" style={{ background: 'var(--coral)' }} />
          <span className="w-1/4" style={{ background: 'var(--amber)' }} />
          <span className="flex-1" style={{ background: 'var(--kelp)' }} />
        </span>
        <span className="h-1.5 rounded-sm" style={{ background: panel }} />
        <span className="h-1.5 rounded-sm" style={{ background: panel }} />
        <span className="h-1.5 w-4/5 rounded-sm" style={{ background: panel }} />
      </span>
    </span>
  )
}

function ThemePreview({ choice }: { choice: ThemeChoice }) {
  if (choice !== 'system') {
    return (
      <span className="block h-20">
        <MiniWindow look={choice} />
      </span>
    )
  }
  return (
    <span className="relative block h-20">
      <MiniWindow look="light" />
      <span className="absolute inset-0" style={{ clipPath: 'polygon(100% 0, 100% 100%, 0 100%)' }}>
        <MiniWindow look="dark" />
      </span>
    </span>
  )
}

function DensityPreview({ compact }: { compact: boolean }) {
  const rows = compact ? 5 : 3
  return (
    <span className={cn('bg-fog/60 flex h-20 flex-col justify-center px-3', compact ? 'gap-1' : 'gap-1.5')}>
      {Array.from({ length: rows }, (_, index) => (
        <span key={index} className={cn('bg-raised flex items-center gap-2 rounded-md px-2', compact ? 'h-2.5' : 'h-5')}>
          <span className="bg-harbor/50 h-1 w-1/3 rounded-full" />
          {!compact && <span className="bg-line h-1 w-1/4 rounded-full" />}
          <span className="bg-mist/40 ml-auto h-1 w-6 rounded-full" />
        </span>
      ))}
    </span>
  )
}
