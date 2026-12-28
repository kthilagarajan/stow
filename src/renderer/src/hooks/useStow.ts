import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import type { TrashTarget } from '@shared/types'
import { initialState, reducer } from '../state'

// macOS hands space back a little after a big delete, so the disk is read again once it has had time to settle.
const SETTLE_MS = [4_000, 20_000]
// Coming back to the window reads the disk again, at most this often.
const FOCUS_EVERY_MS = 5_000
// Rows that change between scans read it again at most this often.
const CHANGE_EVERY_MS = 30_000

export function useStow() {
  const available = typeof window.stow !== 'undefined'
  const [state, dispatch] = useReducer(reducer, initialState)
  const [busyPath, setBusyPath] = useState<string | null>(null)
  const [emptying, setEmptying] = useState(false)
  const [emptyError, setEmptyError] = useState<string | null>(null)

  const volumeRead = useRef({ latest: 0, at: 0, known: false })
  const settling = useRef<number[]>([])

  // Reads the disk's real totals. Only the newest answer counts, and a failed refresh keeps the last good one.
  const refreshVolume = useCallback(async (): Promise<void> => {
    const api = window.stow
    if (!api) return
    const read = volumeRead.current
    const mine = ++read.latest
    read.at = Date.now()
    try {
      const volume = await api.getVolume()
      if (mine !== read.latest) return
      read.known = true
      dispatch({ type: 'volume', volume })
    } catch (error: unknown) {
      if (mine !== read.latest || read.known) return
      dispatch({ type: 'volume-error', message: error instanceof Error ? error.message : 'Could not read the disk.' })
    }
  }, [])

  const refreshVolumeOnceSettled = useCallback((): void => {
    // A reading already on its way was taken before the space came back.
    volumeRead.current.latest++
    settling.current.forEach((timer) => window.clearTimeout(timer))
    settling.current = SETTLE_MS.map((wait) => window.setTimeout(() => void refreshVolume(), wait))
  }, [refreshVolume])

  useEffect(() => {
    // The Bin may have been emptied in Finder, or anything else changed, while Spaera was in the background.
    function onFocus(): void {
      if (Date.now() - volumeRead.current.at >= FOCUS_EVERY_MS) void refreshVolume()
    }
    window.addEventListener('focus', onFocus)
    return () => {
      window.removeEventListener('focus', onFocus)
      settling.current.forEach((timer) => window.clearTimeout(timer))
    }
  }, [refreshVolume])

  useEffect(() => {
    const api = window.stow
    if (!api) return
    let cancelled = false
    let scanning = false
    const unsubscribe = api.onEvent((event) => {
      dispatch({ type: 'event', event })
      if (event.type === 'start' || event.type === 'done') {
        scanning = event.type === 'start'
        void refreshVolume()
        return
      }
      // A row that changed between scans took space or gave some back.
      const changed = !scanning && (event.type === 'item' || event.type === 'gone')
      if (changed && Date.now() - volumeRead.current.at >= CHANGE_EVERY_MS) void refreshVolume()
    })
    // Independent reads, so the shelves fill in as soon as each one answers.
    api
      .meta()
      .then((meta) => {
        if (!cancelled) dispatch({ type: 'meta', version: meta.version })
      })
      .catch(() => {
        // The window still works without a version label.
      })
    api
      .loadScan()
      .then((saved) => {
        if (!cancelled) dispatch({ type: 'saved', scan: saved })
      })
      .catch((error: unknown) => {
        if (cancelled) return
        dispatch({ type: 'saved', scan: null })
        dispatch({ type: 'action-error', message: error instanceof Error ? error.message : 'Could not open the last scan.' })
      })
    void refreshVolume()
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [available, refreshVolume])

  async function reveal(filePath: string): Promise<void> {
    await window.stow?.reveal(filePath)
  }

  async function trash(filePath: string): Promise<boolean> {
    const api = window.stow
    if (!api) return false
    setBusyPath(filePath)
    dispatch({ type: 'action-error', message: null })
    try {
      const result = await api.trash(filePath)
      if (result.ok) {
        dispatch({ type: 'trashed', path: filePath, bytes: result.bytes ?? 0, inside: false })
        return true
      }
      dispatch({ type: 'action-error', message: result.error ?? 'macOS did not move it.' })
      return false
    } finally {
      setBusyPath(null)
    }
  }

  // Resolves to what moved, and the ids Put back needs.
  async function trashMany(targets: TrashTarget[]): Promise<{ trashed: string[]; moved: number[]; bytes: number }> {
    const api = window.stow
    const paths = targets.map((target) => target.path)
    if (!api || paths.length === 0) return { trashed: [], moved: [], bytes: 0 }
    setBusyPath(paths[0] ?? null)
    dispatch({ type: 'action-error', message: null })
    try {
      const result = await api.trashMany(paths)
      const moved = new Set(result.trashed)
      let total = 0
      for (const filePath of result.trashed) {
        const inside = [...moved].some((other) => filePath.startsWith(`${other}/`))
        const bytes = result.sizes?.[filePath] ?? targets.find((target) => target.path === filePath)?.bytes ?? 0
        if (!inside) total += bytes
        dispatch({ type: 'trashed', path: filePath, bytes, inside })
      }
      if (result.error) dispatch({ type: 'action-error', message: result.error })
      return { trashed: result.trashed, moved: result.moved ?? [], bytes: total }
    } finally {
      setBusyPath(null)
    }
  }

  async function emptyTrash(): Promise<boolean> {
    const api = window.stow
    if (!api) return false
    setEmptying(true)
    setEmptyError(null)
    try {
      const result = await api.emptyTrash()
      if (result.ok) {
        dispatch({ type: 'emptied-trash' })
        refreshVolumeOnceSettled()
        return true
      }
      // No error means the person cancelled, which needs no message.
      setEmptyError(result.error ?? null)
      return false
    } finally {
      setEmptying(false)
    }
  }

  // Something other than trashMany moved this to the Bin, such as removing a worktree.
  function noteMoved(filePath: string, bytes: number): void {
    dispatch({ type: 'trashed', path: filePath, bytes, inside: false })
  }

  function rescan(): void {
    void window.stow?.scan()
  }

  return {
    available,
    state,
    busyPath,
    emptying,
    emptyError,
    dismissEmptyError: () => setEmptyError(null),
    dismissActionError: () => dispatch({ type: 'action-error', message: null }),
    reveal,
    trash,
    trashMany,
    emptyTrash,
    noteMoved,
    refreshVolumeOnceSettled,
    rescan
  }
}
