import { useEffect, useState } from 'react'
import type { MenuBarPrefs } from '@shared/types'

// The menu bar item and low-space note settings. Rust keeps them, so they hold from launch.
export function useMenuBar(): [MenuBarPrefs | null, (prefs: MenuBarPrefs) => void] {
  const [prefs, setPrefs] = useState<MenuBarPrefs | null>(null)

  useEffect(() => {
    window.stow
      ?.menuBar()
      .then(setPrefs)
      .catch(() => setPrefs(null))
  }, [])

  function update(next: MenuBarPrefs): void {
    setPrefs(next)
    window.stow
      ?.setMenuBar(next)
      .then(setPrefs)
      .catch(() => {})
  }

  return [prefs, update]
}
