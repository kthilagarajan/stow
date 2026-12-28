import { useRef, useState } from 'react'
import type { SystemPart } from '@shared/types'
import { CHECK_AGAIN_MS } from '@/lib/pace'

// What macOS calls System Data, read when the view first opens.
export function useSystemData() {
  const [parts, setParts] = useState<SystemPart[] | null>(null)
  const [checking, setChecking] = useState(false)

  const checkedAt = useRef(0)

  // Opening the view shows what the last check found. Checking runs other programs, so it is not repeated each time.
  function checkIfOld(): void {
    if (Date.now() - checkedAt.current > CHECK_AGAIN_MS) void check()
  }

  async function check(): Promise<void> {
    if (!window.stow || checking) return
    checkedAt.current = Date.now()
    setChecking(true)
    try {
      setParts(await window.stow.systemData())
    } catch {
      setParts([])
    } finally {
      setChecking(false)
    }
  }

  return { parts, checking, check, checkIfOld }
}
