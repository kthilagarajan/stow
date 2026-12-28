import { useCallback, useEffect, useRef, useState } from 'react'
import type { FolderEntry } from '@shared/types'
import type { Place } from '@shared/places'
import { applyFolderProgress, forgetInProgress, mergeListing, noteFolderUpdate, orderEntries, type FolderProgress } from '@shared/listing'
import { applyBrowseTrash, canLookInside, type BrowseFrame, type FocusDetail } from '@/lib/browse'

// How soon the open folder is read again after it changes. While changes keep coming it waits twenty times as long as the
// last read took, so a big busy folder does not keep the disk working.
const SOON_MS = 150
const LEAST_MS = 2_000
const MOST_MS = 5 * 60_000
const RETRY_MS = 2_000

function paint(frame: BrowseFrame, progress: Map<string, FolderProgress>): BrowseFrame {
  const next = applyFolderProgress(frame, progress.get(`${frame.path}\0${frame.token}`))
  return { ...frame, ...next, entries: orderEntries(next.entries), label: frame.label }
}

// Folder browsing: the breadcrumb stack, the row picked inside the current folder, and loading state.
export function useBrowse() {
  const [stack, setStack] = useState<BrowseFrame[]>([])
  const [picked, setPicked] = useState<FolderEntry | null>(null)
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const progress = useRef(new Map<string, FolderProgress>())
  // Counts every move between folders, so a slow answer cannot reopen a folder the person already left.
  const visit = useRef(0)
  const current = stack.at(-1) ?? null
  const shown = useRef<BrowseFrame | null>(null)
  shown.current = current
  const live = useRef({ timer: 0, due: 0, reading: false, again: false, restUntil: 0 })

  // Reads the open folder again: at once after something the person did, or paced when the disk keeps changing.
  const refresh = useCallback((now = false): void => {
    const state = live.current
    if (state.reading) {
      state.again = true
      return
    }
    const due = Math.max(Date.now() + SOON_MS, now ? 0 : state.restUntil)
    if (state.timer) {
      if (state.due <= due) return
      window.clearTimeout(state.timer)
    }
    state.due = due
    state.timer = window.setTimeout(() => {
      state.timer = 0
      void read()
    }, due - Date.now())
  }, [])

  async function read(): Promise<void> {
    const state = live.current
    const api = window.stow
    const folder = shown.current?.path
    // Out of sight, it is read when the window comes back.
    if (!api || !folder || document.hidden) return
    state.reading = true
    const began = Date.now()
    let retry = false
    try {
      const { gone, listing } = await api.refreshFolder(folder)
      if (shown.current?.path !== folder) return
      if (gone) {
        // Step back to the folder above, which is then read again without it.
        setPicked(null)
        setStack((existing) => (existing.at(-1)?.path === folder ? existing.slice(0, -1) : existing))
        state.again = true
      } else if (!listing) {
        retry = true
      } else {
        setStack((existing) =>
          existing.map((frame) => {
            if (frame.path !== listing.path) return frame
            const next: BrowseFrame = { ...listing, label: frame.label, summary: frame.summary || listing.summary }
            return paint(listing.measuring ? { ...mergeListing(frame, next), label: frame.label } : next, progress.current)
          })
        )
        if (!listing.measuring) {
          setPicked((entry) => (entry ? (listing.entries.find((item) => item.path === entry.path) ?? null) : entry))
        }
      }
    } catch {
      retry = true
    } finally {
      state.reading = false
      const took = Date.now() - began
      state.restUntil = Date.now() + (retry ? RETRY_MS : Math.min(MOST_MS, Math.max(LEAST_MS, took * 20)))
      // The person may have opened another folder meanwhile, which should not wait for this one's rest.
      const moved = shown.current?.path !== folder
      if (state.again || retry || moved) {
        state.again = false
        refresh(moved)
      }
    }
  }

  useEffect(() => {
    const stop = window.stow?.onFolderChanged((path) => {
      if (shown.current && path === shown.current.path) refresh()
    })
    const onSight = (): void => refresh(true)
    window.addEventListener('focus', onSight)
    document.addEventListener('visibilitychange', onSight)
    return () => {
      stop?.()
      window.removeEventListener('focus', onSight)
      document.removeEventListener('visibilitychange', onSight)
      window.clearTimeout(live.current.timer)
      live.current.timer = 0
    }
  }, [refresh])

  // A folder shows what was last measured at once, then what changed since.
  useEffect(() => {
    if (current?.path) refresh(true)
  }, [current?.path, refresh])

  useEffect(() => {
    if (!window.stow) return
    return window.stow.onFolderUpdate((update) => {
      const key = `${update.path}\0${update.token}`
      progress.current.set(key, noteFolderUpdate(progress.current.get(key), update))
      setStack((existing) => existing.map((frame) => paint(frame, progress.current)))
      setPicked((entry) => {
        if (!entry) return entry
        const frame = progress.current.get(`${update.path}\0${update.token}`)
        const match = frame?.entries?.find((item) => item.path === entry.path)
        const sized = frame?.sizes?.[entry.path]
        if (match) return match
        if (sized === undefined) return entry
        return { ...entry, bytes: sized, measured: true }
      })
      // Anything that changed while it was being measured.
      if (!update.measuring && update.path === shown.current?.path) refresh()
    })
  }, [])

  async function open(filePath: string, label?: string, summary?: string): Promise<void> {
    if (!filePath || !canLookInside(filePath) || !window.stow) return
    const mine = ++visit.current
    setOpening(true)
    setError(null)
    setPicked(null)
    try {
      const result = await window.stow.openFolder(filePath)
      if (mine !== visit.current) return
      if (!result.ok) {
        setError(result.error)
        return
      }
      const frame: BrowseFrame = {
        ...result.listing,
        label: label || result.listing.name,
        summary: summary || result.listing.summary
      }
      setStack((existing) => {
        const previous = existing.find((entry) => entry.path === frame.path)
        const merged: BrowseFrame = { ...mergeListing(previous, frame), label: frame.label }
        const index = existing.findIndex((entry) => entry.path === frame.path)
        const frames = index >= 0 ? [...existing.slice(0, index), merged] : [...existing, merged]
        return frames.map((entry) => paint(entry, progress.current))
      })
    } finally {
      if (mine === visit.current) setOpening(false)
    }
  }

  // Resolves to an error message, or null once the folder is showing. `onOpened` gets the folder as it is on disk.
  async function goTo(filePath: string, onOpened?: (place: Place) => void): Promise<string | null> {
    if (!window.stow) return 'Open this window from the Spaera app.'
    const mine = ++visit.current
    setOpening(true)
    setError(null)
    setPicked(null)
    try {
      const result = await window.stow.goTo(filePath)
      if (mine !== visit.current) return null
      if (!result.ok) return result.error
      setStack([paint({ ...result.listing, label: result.listing.name }, progress.current)])
      onOpened?.({ path: result.listing.path, name: result.listing.name })
      return null
    } finally {
      if (mine === visit.current) setOpening(false)
    }
  }

  // -1 goes back to the shelf. A folder crumb pulls the sizes collected while it was out of view.
  function crumb(index: number): void {
    visit.current++
    setOpening(false)
    setPicked(null)
    setError(null)
    if (index < 0) {
      setStack([])
      return
    }
    const target = stack[index]
    setStack((existing) => existing.slice(0, index + 1))
    if (!target || !window.stow) return
    void window.stow.openFolder(target.path).then((result) => {
      if (!result.ok) return
      setStack((existing) =>
        existing.map((frame) => {
          if (frame.path !== result.listing.path) return frame
          const incoming: BrowseFrame = { ...result.listing, label: frame.label, summary: frame.summary || result.listing.summary }
          return paint({ ...mergeListing(frame, incoming), label: frame.label }, progress.current)
        })
      )
    })
  }

  function reset(): void {
    visit.current++
    setOpening(false)
    progress.current.clear()
    setStack([])
    setPicked(null)
    setError(null)
  }

  function forget(paths: string[]): void {
    for (const [key, kept] of progress.current) progress.current.set(key, paths.reduce(forgetInProgress, kept))
    refresh(true)
    setStack((existing) => paths.reduce((list, filePath) => applyBrowseTrash(list, filePath), existing))
    setPicked((entry) =>
      entry && paths.some((filePath) => entry.path === filePath || entry.path.startsWith(`${filePath}/`)) ? null : entry
    )
  }

  return { stack, current, picked, opening, error, open, goTo, crumb, reset, forget, fail: setError, pick: setPicked, focus: focusFor(picked, current) }
}

// What the details pane shows while browsing: the picked row, or else the folder being browsed.
function focusFor(picked: FolderEntry | null, current: BrowseFrame | null): FocusDetail | null {
  if (picked) {
    return {
      title: picked.name,
      path: picked.path,
      bytes: picked.bytes,
      verdict: picked.verdict,
      summary: picked.summary,
      trashable: picked.trashable,
      canReveal: true,
      canOpen: picked.kind !== 'file' && canLookInside(picked.path),
      kind: picked.kind,
      measuring: !picked.measured
    }
  }
  if (!current) return null
  return {
    title: current.label,
    path: current.path,
    bytes: current.bytes,
    verdict: current.verdict,
    summary: current.summary,
    trashable: current.trashable,
    canReveal: true,
    canOpen: false,
    kind: 'folder',
    measuring: current.measuring,
    entries: current.entries.slice(0, 12).map((entry) => ({
      name: entry.name,
      bytes: entry.bytes,
      verdict: entry.verdict,
      summary: entry.summary
    }))
  }
}
