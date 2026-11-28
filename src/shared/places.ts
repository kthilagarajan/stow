// Folders kept in the sidebar: the ones reached with Go to folder, newest first, and the common folders it suggests.
// A folder already listed keeps its place, so the list holds still while the person moves between them.
export interface Place {
  path: string
  name: string
}

export const MAX_PLACES = 10

export function addPlace(places: Place[], place: Place, max = MAX_PLACES): Place[] {
  if (places.some((entry) => entry.path === place.path)) return places
  return [place, ...places].slice(0, max)
}

export function removePlace(places: Place[], filePath: string): Place[] {
  return places.filter((entry) => entry.path !== filePath)
}

// Stored lists come from this window's storage, so anything malformed is dropped rather than trusted.
export function readPlaces(raw: string | null): Place[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((entry): entry is Place => typeof entry?.path === 'string' && typeof entry?.name === 'string' && entry.path.startsWith('/'))
      .slice(0, MAX_PLACES)
  } catch {
    return []
  }
}

// Suggested folders still worth offering: not in the sidebar already, and not waved away.
export function pendingSuggestions<T extends Place>(suggested: T[], places: Place[], hidden: string[]): T[] {
  const taken = new Set([...places.map((place) => place.path), ...hidden])
  return suggested.filter((entry) => !taken.has(entry.path))
}

// The suggestions the person closed, kept so they stay closed.
export function readHidden(raw: string | null): string[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((entry): entry is string => typeof entry === 'string' && entry.startsWith('/')).slice(0, 50)
  } catch {
    return []
  }
}
