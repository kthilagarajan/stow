import { useEffect, useLayoutEffect, useState, type MouseEvent } from 'react'
import type { FolderEntry, TrashTarget } from '@shared/types'

export function isMultiClick(event: MouseEvent): boolean {
  return event.metaKey || event.ctrlKey
}

export interface PickedRow extends TrashTarget {
  key: string
  bytes: number
  kind: FolderEntry['kind']
  measuring: boolean
}

// Several rows picked together, as the details pane shows them.
export interface PickedGroup {
  rows: PickedRow[]
  drop: (key: string) => void
  clear: () => void
}

// Finder-style picking: a plain click keeps one row, ⌘-click adds or removes rows.
// Escape clears, ⌘A picks every row in `all`.
// `shown` is the row in the details pane; `onShow` moves it so it is never a row that was just let go.
export function useSelection(all: string[], shown: string | null, onShow: (key: string | null) => void) {
  const [keys, setKeys] = useState<ReadonlySet<string>>(new Set())
  const visible = new Set(all)
  const picked = [...keys].filter((key) => visible.has(key))
  const only = picked.length === 1 ? picked[0] : undefined

  function clear(): void {
    setKeys(new Set())
    onShow(null)
  }

  function toggle(key: string): void {
    const next = new Set(picked)
    // The first ⌘-click keeps the row already showing in the details pane.
    if (next.size === 0 && shown && visible.has(shown)) next.add(shown)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    setKeys(next)
    onShow([...next].at(-1) ?? null)
  }

  // Runs after every render so the handler always sees the rows on screen.
  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, dialog[open]')) return
      if (event.key === 'Escape') clear()
      if (event.key === 'a' && (event.metaKey || event.ctrlKey) && all.length > 0) {
        event.preventDefault()
        setKeys(new Set(all))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // When a filter or a move leaves one picked row, the details pane follows it.
  useEffect(() => {
    if (only && only !== shown) onShow(only)
  }, [only])

  return {
    has: (key: string) => picked.includes(key),
    // A plain click: only this row, or nothing when it was already the only one.
    pick: (key: string) => {
      setKeys(new Set())
      onShow(picked.length < 2 && key === shown ? null : key)
    },
    // A right-click: keeps the picked rows when it lands on one of several (true), otherwise shows only this row.
    aim: (key: string): boolean => {
      if (picked.length > 1 && picked.includes(key)) return true
      setKeys(new Set())
      onShow(key)
      return false
    },
    forget: () => setKeys(new Set()),
    clear,
    toggle
  }
}

// Tells the details pane which rows are picked together, or null while fewer than two are.
export function useReportGroup(rows: PickedRow[], selection: Pick<PickedGroup, 'clear'> & { toggle: (key: string) => void }, onGroup: (group: PickedGroup | null) => void): void {
  const signature = rows.map((row) => `${row.key}\0${row.bytes}\0${row.measuring}`).join('\n')

  // Before paint, so the pane and the rows change together.
  useLayoutEffect(() => {
    onGroup(rows.length > 1 ? { rows, drop: selection.toggle, clear: selection.clear } : null)
  }, [signature])

  useLayoutEffect(() => () => onGroup(null), [])
}
