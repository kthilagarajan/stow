import { useState } from 'react'

// A yes/no preference kept in this window's storage. It falls back to off when storage is unavailable.
export function useStoredFlag(key: string): [boolean, (value: boolean) => void] {
  const [flag, setFlag] = useState(() => {
    try {
      return localStorage.getItem(key) === '1'
    } catch {
      return false
    }
  })
  function update(value: boolean): void {
    setFlag(value)
    try {
      localStorage.setItem(key, value ? '1' : '0')
    } catch {
      // The setting just won't outlive this window.
    }
  }
  return [flag, update]
}

export function useCompact(): [boolean, (value: boolean) => void] {
  return useStoredFlag('stow.compact')
}

// Whether the sidebar's Suggested folders are switched off. Go to folder still lists them.
export function useSuggestionsOff(): [boolean, (value: boolean) => void] {
  return useStoredFlag('stow.suggestions.off')
}

export type SidebarSection = 'suggested' | 'tools' | 'worktrees'

// Sidebar sections someone can switch off in Settings. Stored as "off" flags so every section shows by default.
export function useSidebarSections(): { shown: Record<SidebarSection, boolean>; show: (section: SidebarSection, shown: boolean) => void } {
  const [suggestionsOff, setSuggestionsOff] = useSuggestionsOff()
  const [toolsOff, setToolsOff] = useStoredFlag('stow.tools.off')
  const [worktreesOff, setWorktreesOff] = useStoredFlag('stow.worktrees.off')
  const setters: Record<SidebarSection, (value: boolean) => void> = { suggested: setSuggestionsOff, tools: setToolsOff, worktrees: setWorktreesOff }
  return {
    shown: { suggested: !suggestionsOff, tools: !toolsOff, worktrees: !worktreesOff },
    show: (section, shown) => setters[section](!shown)
  }
}
