import { useState, type MouseEvent, type ReactNode } from 'react'
import { Copy, FolderOpen, FolderSearch, Lock, LockOpen, Sparkles, Trash2, X } from 'lucide-react'
import type { TrashTarget } from '@shared/types'
import { useContextMenu, type MenuAction } from '@/components/common/ContextMenu'
import { AskDialog } from '@/components/dialogs/AskDialog'
import { useLeftAlone } from '@/hooks/useLeftAlone'
import { BIN } from '@/lib/bin'
import { formatBytes } from '@/lib/format'
import type { PromptSubject } from '@/lib/prompt'

// A file or folder someone right-clicked. The path is empty for rows that gather several folders.
export interface MenuFile extends PromptSubject {
  canOpen: boolean
  trashable: boolean
}

export interface FileMenu {
  show: (event: MouseEvent, file: MenuFile) => void
  showGroup: (event: MouseEvent, targets: TrashTarget[], onClear: () => void) => void
}

export function copyPathAction(filePath: string): MenuAction {
  return { label: 'Copy path', icon: Copy, onSelect: () => void window.stow?.ask('copy', filePath) }
}

export function revealAction(onReveal: () => void): MenuAction {
  return { label: 'Reveal in Finder', icon: FolderSearch, onSelect: onReveal }
}

// The right-click menu for files and folders: what the details pane offers, under the pointer.
export function useFileMenu({
  busyPath,
  onOpen,
  onReveal,
  onTrash
}: {
  busyPath: string | null
  onOpen: (filePath: string, label: string, summary: string) => void
  onReveal: (filePath: string) => void
  onTrash: (targets: TrashTarget[]) => void
}): FileMenu & { dialog: ReactNode } {
  const showMenu = useContextMenu()
  const alone = useLeftAlone()
  const [asking, setAsking] = useState<PromptSubject | null>(null)

  function show(event: MouseEvent, file: MenuFile): void {
    const { path, title, verdict, summary, bytes, canOpen, trashable } = file
    const look: MenuAction[] = []
    if (path && canOpen) look.push({ label: 'Look inside', icon: FolderOpen, onSelect: () => onOpen(path, title, summary) })
    if (path) look.push(revealAction(() => onReveal(path)), copyPathAction(path))

    const keep: MenuAction[] = [{ label: 'Ask AI…', icon: Sparkles, onSelect: () => setAsking(file) }]
    if (alone.paths.includes(path)) keep.push({ label: 'Stop leaving alone', icon: LockOpen, onSelect: () => alone.set(path, false) })
    else if (path && !alone.has(path) && (trashable || canOpen)) keep.push({ label: 'Leave alone', icon: Lock, onSelect: () => alone.set(path, true) })

    const move: MenuAction[] = []
    if (path && trashable && !alone.blocks(path)) {
      move.push({
        label: `Move to ${BIN}…`,
        icon: Trash2,
        note: bytes > 0 ? formatBytes(bytes) : undefined,
        danger: true,
        disabled: busyPath === path,
        onSelect: () => onTrash([{ path, title, verdict, summary, bytes }])
      })
    }
    showMenu(event, title, [look, keep, move])
  }

  function showGroup(event: MouseEvent, targets: TrashTarget[], onClear: () => void): void {
    showMenu(event, `${targets.length} items`, [
      [{ label: 'Clear selection', icon: X, onSelect: onClear }],
      [
        {
          label: `Move ${targets.length} items to ${BIN}…`,
          icon: Trash2,
          danger: true,
          disabled: targets.some((target) => target.path === busyPath),
          onSelect: () => onTrash(targets)
        }
      ]
    ])
  }

  return { show, showGroup, dialog: asking && <AskDialog subject={asking} open onClose={() => setAsking(null)} /> }
}
