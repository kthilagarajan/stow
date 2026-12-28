import { useRef, useState } from 'react'
import type { DevCleanResult, DevTool, DevToolId } from '@shared/types'
import { CHECK_AGAIN_MS } from '@/lib/pace'

// Developer tools: what each one holds, and the last cleanup it ran. Nothing is read until the view first opens.
export function useDevTools() {
  const [tools, setTools] = useState<DevTool[] | null>(null)
  const [checking, setChecking] = useState(false)
  const [cleaning, setCleaning] = useState<DevToolId | null>(null)
  const [results, setResults] = useState<Partial<Record<DevToolId, DevCleanResult>>>({})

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
      setTools(await window.stow.devTools())
    } finally {
      setChecking(false)
    }
  }

  // Resolves to true when the cleanup ran.
  async function clean(id: DevToolId): Promise<boolean> {
    if (!window.stow || cleaning) return false
    setCleaning(id)
    try {
      const result = await window.stow.cleanDevTool(id)
      setResults((existing) => ({ ...existing, [id]: result }))
      const fresh = result.tool
      if (fresh) setTools((existing) => existing?.map((tool) => (tool.id === fresh.id ? fresh : tool)) ?? existing)
      return result.ok
    } finally {
      setCleaning(null)
    }
  }

  return { tools, checking, cleaning, results, check, checkIfOld, clean }
}
