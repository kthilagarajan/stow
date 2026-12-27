import { useEffect, useState } from 'react'
import type { ClaudeAnswer, ClaudePrefs, ClaudeRequest } from '@shared/types'

// Settings › Claude. Rust keeps the choice, so Claude gets the same answer whether or not the window is open.
export function useClaude() {
  const [prefs, setPrefs] = useState<ClaudePrefs | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)

  useEffect(() => {
    window.stow
      ?.claude()
      .then(setPrefs)
      .catch(() => setPrefs(null))
  }, [])

  function setEnabled(enabled: boolean): void {
    setPrefs((current) => (current ? { ...current, enabled } : current))
    window.stow
      ?.setClaude(enabled)
      .then(setPrefs)
      .catch(() => {})
  }

  async function addToDesktop(): Promise<void> {
    const api = window.stow
    if (!api) return
    setAdding(true)
    setError(null)
    try {
      setPrefs(await api.addClaudeDesktop())
    } catch (reason) {
      setError(typeof reason === 'string' ? reason : 'Spaera could not change Claude’s settings.')
    } finally {
      setAdding(false)
    }
  }

  return { prefs, error, adding, setEnabled, addToDesktop }
}

// The Move to Bin request Claude is waiting on, if any. Answering clears it.
export function useClaudeRequest() {
  const [request, setRequest] = useState<ClaudeRequest | null>(null)

  useEffect(() => {
    const api = window.stow
    if (!api) return
    const stopRequests = api.onClaudeRequest(setRequest)
    const stopClosed = api.onClaudeRequestClosed((id) => setRequest((current) => (current?.id === id ? null : current)))
    return () => {
      stopRequests()
      stopClosed()
    }
  }, [])

  function answer(id: number, result: ClaudeAnswer): void {
    setRequest((current) => (current?.id === id ? null : current))
    void window.stow?.claudeAnswer(id, result).catch(() => {})
  }

  return { request, answer }
}
