import { useEffect, useState } from 'react'
import type { ThemeChoice } from '@shared/types'
import { applyTheme, effectiveAppearance, storedTheme } from '@/lib/theme'

// The appearance icons follow: the in-app choice, or macOS when the choice is Match macOS.
export function useAppearance(): 'light' | 'dark' {
  const [appearance, setAppearance] = useState(effectiveAppearance)
  useEffect(() => {
    const sync = () => setAppearance(effectiveAppearance())
    window.addEventListener('stow-theme', sync)
    return () => window.removeEventListener('stow-theme', sync)
  }, [])
  return appearance
}

export function useTheme(): { theme: ThemeChoice; choose: (choice: ThemeChoice) => void } {
  const [theme, setTheme] = useState<ThemeChoice>(storedTheme)
  function choose(choice: ThemeChoice): void {
    if (choice === theme) return
    setTheme(choice)
    applyTheme(choice, true)
  }
  return { theme, choose }
}
