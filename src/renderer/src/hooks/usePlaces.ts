import { useEffect, useState } from 'react'
import type { SuggestedFolder } from '@shared/types'
import { addPlace, pendingSuggestions, readHidden, readPlaces, removePlace, type Place } from '@shared/places'

const KEY = 'stow.places'
const HIDDEN_KEY = 'stow.suggestions.hidden'

function load<T>(key: string, read: (raw: string | null) => T, fallback: T): T {
  try {
    return read(localStorage.getItem(key))
  } catch {
    return fallback
  }
}

function store(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // The list just won't outlive this window.
  }
}

// The folders listed under Folders in the sidebar, kept in this window's storage,
// and the common folders on this Mac offered beside them.
export function usePlaces() {
  const [places, setPlaces] = useState<Place[]>(() => load(KEY, readPlaces, []))
  const [hidden, setHidden] = useState<string[]>(() => load(HIDDEN_KEY, readHidden, []))
  const [suggested, setSuggested] = useState<SuggestedFolder[]>([])

  useEffect(() => {
    let live = true
    window.stow
      ?.suggestedFolders()
      .then((found) => {
        if (live) setSuggested(found)
      })
      .catch(() => {
        // No suggestions; the sidebar works the same without them.
      })
    return () => {
      live = false
    }
  }, [])

  function save(change: (existing: Place[]) => Place[]): void {
    setPlaces((existing) => {
      const next = change(existing)
      store(KEY, next)
      return next
    })
  }

  return {
    places,
    suggestions: pendingSuggestions(suggested, places, hidden),
    add: (place: Place) => save((existing) => addPlace(existing, place)),
    remove: (filePath: string) => save((existing) => removePlace(existing, filePath)),
    hideSuggestion: (filePath: string) =>
      setHidden((existing) => {
        const next = existing.includes(filePath) ? existing : [...existing, filePath]
        store(HIDDEN_KEY, next)
        return next
      })
  }
}
