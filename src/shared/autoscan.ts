// How often Spaera measures the disk again on its own. 'off' leaves every scan to the person.
export type AutoScan = 'off' | 'launch' | 'daily' | 'weekly'

export const AUTO_SCANS: AutoScan[] = ['off', 'launch', 'daily', 'weekly']

const DAY = 24 * 60 * 60 * 1000
const AGE: Partial<Record<AutoScan, number>> = { daily: DAY, weekly: 7 * DAY }

export function parseAutoScan(value: string | null | undefined): AutoScan {
  return AUTO_SCANS.includes(value as AutoScan) ? (value as AutoScan) : 'off'
}

// Whether a scan should start now. `atLaunch` is true for the first check after the window opens.
// A Mac that was never scanned waits for the person, so the first scan is always their choice.
export function autoScanDue(choice: AutoScan, scannedAt: number | null, now: number, atLaunch: boolean): boolean {
  if (choice === 'off' || scannedAt === null) return false
  if (choice === 'launch') return atLaunch
  const age = AGE[choice] ?? Infinity
  return now - scannedAt >= age
}
