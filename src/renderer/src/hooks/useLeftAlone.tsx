import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { blockedByLeftAlone, isLeftAlone } from '@shared/alone'

interface LeftAlone {
  paths: string[]
  // Is, or sits inside, a folder left alone.
  has: (filePath: string) => boolean
  // Moving it would take something left alone with it.
  blocks: (filePath: string) => boolean
  set: (filePath: string, alone: boolean) => void
}

const Context = createContext<LeftAlone>({ paths: [], has: () => false, blocks: () => false, set: () => {} })

// Folders Spaera never offers for the Bin. Rust keeps the list and refuses moves inside it; the window hides the offer.
export function LeftAloneProvider({ children }: { children: ReactNode }) {
  const [paths, setPaths] = useState<string[]>([])

  useEffect(() => {
    window.stow
      ?.leftAlone()
      .then(setPaths)
      .catch(() => {
        // Nothing left alone is the safe default for the window: Rust still refuses what is.
      })
  }, [])

  const set = useCallback((filePath: string, alone: boolean) => {
    window.stow
      ?.setLeftAlone(filePath, alone)
      .then(setPaths)
      .catch(() => {})
  }, [])

  const has = useCallback((filePath: string) => isLeftAlone(filePath, paths), [paths])
  const blocks = useCallback((filePath: string) => blockedByLeftAlone(filePath, paths), [paths])

  return <Context.Provider value={{ paths, has, blocks, set }}>{children}</Context.Provider>
}

export function useLeftAlone(): LeftAlone {
  return useContext(Context)
}
