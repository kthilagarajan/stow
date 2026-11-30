import type { EntryDetail } from './types'

const DAY = 86_400_000
const count = new Intl.NumberFormat('en-US')

// How long ago, in plain words: "3 days ago", "last month".
export function ago(ms: number, now: number): string {
  const elapsed = Math.max(0, now - ms)
  const minutes = Math.floor(elapsed / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return minutes === 1 ? 'a minute ago' : `${minutes} minutes ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return hours === 1 ? 'an hour ago' : `${hours} hours ago`
  const days = Math.floor(elapsed / DAY)
  if (days < 2) return 'yesterday'
  if (days < 30) return `${days} days ago`
  const months = Math.floor(days / 30.44)
  if (months < 12) return months <= 1 ? 'last month' : `${months} months ago`
  const years = Math.floor(days / 365.25)
  return years <= 1 ? 'last year' : `${years} years ago`
}

// One line about a row from what was found inside it, such as
// "Rust project · Mostly target (3.1 GB) · 14 items · Changed 2 days ago", most telling first.
// Names appear exactly as they are on disk. Returns null when nothing was found.
export function describeDetail(detail: EntryDetail | undefined, bytes: number, formatBytes: (bytes: number) => string, now = Date.now()): string | null {
  if (!detail) return null
  const parts: string[] = []
  if (detail.kind) parts.push(detail.kind)
  const largest = detail.largest && detail.largest.bytes > 0 ? detail.largest : undefined
  if (largest && detail.items === 1) {
    parts.push(`Holds only ${largest.name}`)
  } else {
    if (largest) {
      const share = bytes > 0 ? largest.bytes / bytes : 0
      parts.push(`${share >= 0.5 ? 'Mostly' : 'Largest is'} ${largest.name} (${formatBytes(largest.bytes)})`)
    }
    if (detail.items === 0) parts.push('Empty')
    else if (detail.items !== undefined) parts.push(`${count.format(detail.items)} ${detail.items === 1 ? 'item' : 'items'}`)
  }
  if (detail.modified) parts.push(`Changed ${ago(detail.modified, now)}`)
  if (parts.length === 0) return null
  return parts.map((part, index) => (index === 0 ? part : lowerFirstWord(part))).join(' · ')
}

// Later parts read as one sentence, so their leading word drops its capital. Only fixed words start a part, never a name.
function lowerFirstWord(part: string): string {
  return /^(Mostly|Largest|Holds|Empty|Changed) ?/.test(part) ? part.charAt(0).toLowerCase() + part.slice(1) : part
}
