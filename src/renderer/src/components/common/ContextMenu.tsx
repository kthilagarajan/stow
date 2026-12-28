import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface MenuAction {
  label: string
  icon: LucideIcon
  // Shown at the far edge, such as a size.
  note?: string
  danger?: boolean
  disabled?: boolean
  onSelect: () => void
}

// Each inner list is one group, with a line between groups. Empty groups are skipped.
export type MenuGroups = MenuAction[][]

interface OpenMenu {
  label: string
  groups: MenuGroups
  x: number
  y: number
}

type ShowMenu = (event: MouseEvent, label: string, groups: MenuGroups) => void

const Context = createContext<ShowMenu>(() => {})

const EDGE = 8
const TEXT_FIELD = 'input:not([type=radio]):not([type=checkbox]), textarea, [contenteditable]'

// Opens the right-click menu for whatever was clicked.
export function useContextMenu(): ShowMenu {
  return useContext(Context)
}

function selectionHolds(target: EventTarget | null): boolean {
  const selection = window.getSelection()
  return Boolean(selection && !selection.isCollapsed && target instanceof Node && selection.containsNode(target, true))
}

// The web view's own menu offers Reload, which means nothing in an app. It stays only where it helps:
// in text fields, and on text the person had selected.
function useNoPageMenu(): void {
  useEffect(() => {
    // WebKit selects the word under a right-click before it asks for the menu, so look before that.
    let held = false
    const down = (event: PointerEvent) => {
      held = selectionHolds(event.target)
    }
    const menu = (event: globalThis.MouseEvent) => {
      if (event.target instanceof Element && event.target.closest(TEXT_FIELD)) return
      if (held && !event.defaultPrevented) return
      event.preventDefault()
      if (!held) window.getSelection()?.removeAllRanges()
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('contextmenu', menu)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('contextmenu', menu)
    }
  }, [])
}

export function ContextMenuProvider({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState<OpenMenu | null>(null)
  const close = useCallback(() => setMenu(null), [])
  useNoPageMenu()

  const show = useCallback<ShowMenu>((event, label, groups) => {
    event.preventDefault()
    const filled = groups.filter((group) => group.length > 0)
    if (filled.length === 0) return
    // The keyboard's menu key reports no pointer position.
    const box = event.clientX === 0 && event.clientY === 0 ? event.currentTarget.getBoundingClientRect() : null
    setMenu({ label, groups: filled, x: box ? box.left + 24 : event.clientX, y: box ? box.top + 24 : event.clientY })
  }, [])

  return (
    <Context.Provider value={show}>
      {children}
      {menu && createPortal(<Menu key={`${menu.x}:${menu.y}:${menu.label}`} menu={menu} onClose={close} />, document.body)}
    </Context.Provider>
  )
}

function Menu({ menu, onClose }: { menu: OpenMenu; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const before = useMemo(() => document.activeElement as HTMLElement | null, [])
  const [spot, setSpot] = useState({ left: menu.x, top: menu.y })

  useLayoutEffect(() => {
    const box = ref.current
    if (!box) return
    const { offsetWidth: width, offsetHeight: height } = box
    // Like macOS: near the right edge it opens to the left, and near the bottom it slides up.
    const left = menu.x + width + EDGE > window.innerWidth ? menu.x - width : menu.x
    setSpot({ left: Math.max(EDGE, left), top: Math.max(EDGE, Math.min(menu.y, window.innerHeight - height - EDGE)) })
    box.focus({ preventScroll: true })
    return () => before?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    // A click outside only closes the menu; it does not also press what is under it.
    const swallow = (event: globalThis.MouseEvent) => {
      event.preventDefault()
      event.stopPropagation()
    }
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && ref.current?.contains(event.target)) return
      if (event.button === 0 && !event.ctrlKey) {
        window.addEventListener('click', swallow, true)
        window.addEventListener('pointerup', () => setTimeout(() => window.removeEventListener('click', swallow, true)), { once: true, capture: true })
      }
      onClose()
    }
    // Ahead of the list's own Escape, which would clear the selection.
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('keydown', escape, true)
    window.addEventListener('wheel', onClose, { passive: true })
    window.addEventListener('resize', onClose)
    window.addEventListener('blur', onClose)
    return () => {
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('wheel', onClose)
      window.removeEventListener('resize', onClose)
      window.removeEventListener('blur', onClose)
    }
  }, [onClose])

  function onKey(event: KeyboardEvent): void {
    const actions = [...(ref.current?.querySelectorAll<HTMLButtonElement>('[role=menuitem]:not(:disabled)') ?? [])]
    const at = actions.indexOf(document.activeElement as HTMLButtonElement)
    const next = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1 }[event.key]
    if (event.key === 'Tab') onClose()
    if (next === undefined && event.key !== 'Tab') return
    event.preventDefault()
    if (next !== undefined) actions.at(next % actions.length)?.focus()
  }

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={menu.label}
      tabIndex={-1}
      onKeyDown={onKey}
      onContextMenu={(event) => event.preventDefault()}
      style={spot}
      className="context-menu border-line bg-sheet fixed z-50 max-w-72 min-w-52 rounded-xl border p-1 shadow-[0_18px_48px_rgba(21,32,51,0.28)] outline-none select-none"
    >
      {menu.groups.map((group, index) => (
        <div key={group[0]?.label} role="group" className={cn(index > 0 && 'border-line mt-1 border-t pt-1')}>
          {group.map((action) => (
            <button
              key={action.label}
              type="button"
              role="menuitem"
              tabIndex={-1}
              disabled={action.disabled}
              onPointerMove={(event) => event.currentTarget.focus({ preventScroll: true })}
              onPointerLeave={() => ref.current?.focus({ preventScroll: true })}
              onClick={() => {
                onClose()
                // After the menu has given focus back, so a dialog this opens can take it.
                setTimeout(action.onSelect)
              }}
              className={cn(
                'flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm outline-none disabled:opacity-40 compact:py-1',
                action.danger ? 'text-coral focus:bg-coral/10' : 'text-ink focus:bg-fog'
              )}
            >
              <action.icon className={cn('size-4 shrink-0', !action.danger && 'text-harbor')} aria-hidden />
              <span className="min-w-0 flex-1 truncate">{action.label}</span>
              {action.note && <span className="shrink-0 font-mono text-xs opacity-80">{action.note}</span>}
            </button>
          ))}
        </div>
      ))}
    </div>
  )
}
