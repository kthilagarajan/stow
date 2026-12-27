import { useEffect, useState } from 'react'
import { lowSpaceAlerts, validAlertGb } from '@shared/remote/alerts'
import { canScan } from '@shared/remote/plan'
import type { Remote } from './useRemote'

const LEVEL_KEY = 'stow.machines.alertGb'
const WARNED_KEY = 'stow.machines.warned'

function read(key: string): unknown {
  try {
    const raw = localStorage.getItem(key)
    return raw == null ? undefined : JSON.parse(raw)
  } catch {
    return undefined
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // The choice just won't outlive this window.
  }
}

// The level, in GB, below which a paired machine gets a note. 0 is off.
export function useMachineAlertLevel(): [number, (gb: number) => void] {
  const [level, setLevel] = useState(() => validAlertGb(read(LEVEL_KEY)))
  function update(gb: number): void {
    const valid = validAlertGb(gb)
    setLevel(valid)
    write(LEVEL_KEY, valid)
    window.dispatchEvent(new Event(LEVEL_KEY))
  }
  useEffect(() => {
    const sync = () => setLevel(validAlertGb(read(LEVEL_KEY)))
    window.addEventListener(LEVEL_KEY, sync)
    return () => window.removeEventListener(LEVEL_KEY, sync)
  }, [])
  return [level, update]
}

// Notes a paired machine once when the free space it reports drops below the level. Part of Spaera Plus,
// so it only runs while the plan lets this Mac look at its machines.
export function useMachineAlerts(remote: Remote): void {
  const [level] = useMachineAlertLevel()
  const allowed = remote.plan ? canScan(remote.plan) : false
  useEffect(() => {
    if (!remote.machines || !allowed) return
    const stored = read(WARNED_KEY)
    const warned = new Set(Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : [])
    const step = lowSpaceAlerts(remote.machines, level, warned)
    for (const machine of step.alert) void window.stow?.notifyMachineLow(machine.name, machine.freeBytes ?? 0)
    write(WARNED_KEY, [...step.warned])
  }, [remote.machines, level, allowed])
}
