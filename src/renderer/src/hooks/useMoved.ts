import { useCallback, useState } from 'react'
import type { MovedItem, PutBackResult } from '@shared/types'

// Spaera's list of what it moved to the Bin, and putting things back from it.
export function useMoved() {
  const [items, setItems] = useState<MovedItem[] | null>(null)
  const [putting, setPutting] = useState<number[]>([])

  const refresh = useCallback(async (): Promise<void> => {
    try {
      setItems((await window.stow?.moved()) ?? [])
    } catch {
      setItems([])
    }
  }, [])

  async function putBack(ids: number[]): Promise<PutBackResult> {
    const api = window.stow
    if (!api || ids.length === 0) return { restored: [] }
    setPutting(ids)
    try {
      return await api.putBack(ids)
    } catch {
      return { restored: [], error: 'Spaera couldn’t put it back.' }
    } finally {
      setPutting([])
      void refresh()
    }
  }

  return { items, refresh, putBack, putting }
}
