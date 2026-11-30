import { useEffect, useRef, useState } from 'react'
import { autoScanDue, parseAutoScan, type AutoScan } from '@shared/autoscan'

const KEY = 'stow.autoScan'
// How often an open window checks whether a daily or weekly scan is due.
const CHECK_EVERY = 15 * 60 * 1000

function stored(): AutoScan {
  try {
    return parseAutoScan(localStorage.getItem(KEY))
  } catch {
    return 'off'
  }
}

// The auto-scan choice, and the timer that acts on it once the last scan has been read.
export function useAutoScan({
  loaded,
  scanning,
  scannedAt,
  scan
}: {
  loaded: boolean
  scanning: boolean
  scannedAt: number | null
  scan: () => void
}): [AutoScan, (choice: AutoScan) => void] {
  const [choice, setChoice] = useState<AutoScan>(stored)
  const launched = useRef(false)
  const latest = useRef({ choice, scanning, scannedAt, scan })
  latest.current = { choice, scanning, scannedAt, scan }

  useEffect(() => {
    if (!loaded) return
    function check(): void {
      const { choice, scanning, scannedAt, scan } = latest.current
      const atLaunch = !launched.current
      launched.current = true
      if (!scanning && autoScanDue(choice, scannedAt, Date.now(), atLaunch)) scan()
    }
    check()
    const timer = window.setInterval(check, CHECK_EVERY)
    return () => window.clearInterval(timer)
  }, [loaded])

  function update(next: AutoScan): void {
    setChoice(next)
    try {
      localStorage.setItem(KEY, next)
    } catch {
      // The choice just won't outlive this window.
    }
  }

  return [choice, update]
}
