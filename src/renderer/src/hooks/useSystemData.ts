import { useState } from 'react'
import type { SystemPart } from '@shared/types'

// What macOS calls System Data, read when the view first opens.
export function useSystemData() {
  const [parts, setParts] = useState<SystemPart[] | null>(null)
  const [checking, setChecking] = useState(false)

  async function check(): Promise<void> {
    if (!window.stow || checking) return
    setChecking(true)
    try {
      setParts(await window.stow.systemData())
    } catch {
      setParts([])
    } finally {
      setChecking(false)
    }
  }

  return { parts, checking, check }
}
