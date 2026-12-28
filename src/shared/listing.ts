import type { EntryDetail, FolderEntry, FolderListing, FolderUpdate } from './types'

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

// Largest first from the moment a folder opens. Rows still being measured wait at the end in name
// order, so each one moves once, when its size arrives, instead of the whole list flipping at the end.
export function orderEntries(entries: FolderEntry[]): FolderEntry[] {
  return [...entries].sort((a, b) => {
    if (a.measured !== b.measured) return a.measured ? -1 : 1
    if (a.measured && a.bytes !== b.bytes) return b.bytes - a.bytes
    return byName.compare(a.name, b.name)
  })
}

// Sizes seen so far for one visit to a folder. Patches accumulate, so an update that arrives
// before the listing is on screen is still applied when the listing shows up.
export interface FolderProgress {
  path: string
  token: number
  bytes: number
  sizes: Record<string, number>
  // Details found with those sizes, for rows whose summary only repeats the folder's.
  details: Record<string, EntryDetail>
  entries: FolderListing['entries'] | null
  smallerCount: number
  smallerBytes: number
  measuring: boolean
  limited: boolean
}

function fill(entry: FolderEntry, sizes: Record<string, number>, details: Record<string, EntryDetail>): FolderEntry {
  const bytes = sizes[entry.path]
  const detail = entry.detail ?? details[entry.path]
  if (bytes === undefined || entry.measured) return detail === entry.detail ? entry : { ...entry, detail }
  return { ...entry, bytes, measured: true, detail }
}

function fillWaiting(entries: FolderListing['entries'], sizes: Record<string, number>, details: Record<string, EntryDetail>): FolderListing['entries'] {
  return entries.map((entry) => fill(entry, sizes, details))
}

export function noteFolderUpdate(current: FolderProgress | undefined, update: FolderUpdate): FolderProgress {
  if (current && current.token !== update.token) return current
  const sizes = { ...(current?.sizes ?? {}) }
  const details = { ...(current?.details ?? {}) }
  for (const entry of update.sizes) {
    sizes[entry.path] = entry.bytes
    if (entry.detail) details[entry.path] = entry.detail
  }
  const finished = update.entries !== null
  // A folder can finish while some rows are still waiting. A size found by opening one of them still fills that row.
  if (current && !current.measuring && current.entries && !finished) {
    return {
      ...current,
      bytes: update.bytes > 0 ? update.bytes : current.bytes,
      sizes,
      details,
      entries: fillWaiting(current.entries, sizes, details),
      limited: Boolean(current.limited || update.limited)
    }
  }
  const entries = finished ? update.entries : (current?.entries ?? null)
  return {
    path: update.path,
    token: update.token,
    bytes: update.bytes > 0 ? update.bytes : (current?.bytes ?? 0),
    sizes,
    details,
    entries: entries ? fillWaiting(entries, sizes, details) : null,
    smallerCount: finished ? update.smallerCount : (current?.smallerCount ?? 0),
    smallerBytes: finished ? update.smallerBytes : (current?.smallerBytes ?? 0),
    measuring: update.measuring,
    limited: Boolean(current?.limited || update.limited)
  }
}

// A fresh open must not replace sizes already measured with a blank preview.
export function mergeListing(previous: FolderListing | undefined, incoming: FolderListing): FolderListing {
  if (!previous || previous.path !== incoming.path) return incoming
  const prior = new Map(previous.entries.map((entry) => [entry.path, entry]))
  return {
    ...incoming,
    bytes: incoming.bytes > 0 ? incoming.bytes : previous.bytes,
    entries: incoming.entries.map((entry) => {
      const old = prior.get(entry.path)
      if (entry.measured || !old?.measured) return entry
      return { ...entry, bytes: old.bytes, measured: true, detail: entry.detail ?? old.detail }
    })
  }
}

export function applyFolderProgress(listing: FolderListing, progress: FolderProgress | undefined): FolderListing {
  if (!progress || progress.path !== listing.path || progress.token !== listing.token) return listing
  if (progress.entries) {
    return {
      ...listing,
      bytes: progress.bytes > 0 ? progress.bytes : listing.bytes,
      entries: progress.entries,
      smallerCount: progress.smallerCount,
      smallerBytes: progress.smallerBytes,
      measuring: progress.measuring,
      limited: listing.limited || progress.limited
    }
  }
  return {
    ...listing,
    bytes: progress.bytes > 0 ? progress.bytes : listing.bytes,
    measuring: progress.measuring,
    limited: listing.limited || progress.limited,
    entries: listing.entries.map((entry) => {
      const bytes = progress.sizes[entry.path]
      const detail = entry.detail ?? progress.details[entry.path]
      if (bytes !== undefined) return { ...entry, bytes, measured: true, detail }
      return detail === entry.detail ? entry : { ...entry, detail }
    })
  }
}

// Something moved away. Sizes kept for a visit would otherwise bring its row back the next time any size arrives.
export function forgetInProgress(progress: FolderProgress, target: string): FolderProgress {
  const inside = (path: string): boolean => path === target || path.startsWith(`${target}/`)
  const removed = progress.entries?.filter((entry) => inside(entry.path)) ?? []
  if (removed.length === 0) return progress
  return {
    ...progress,
    bytes: Math.max(0, progress.bytes - removed.reduce((sum, entry) => sum + entry.bytes, 0)),
    entries: progress.entries?.filter((entry) => !inside(entry.path)) ?? null
  }
}
