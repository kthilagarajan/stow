import type { SegmentTotals } from '@shared/segments'
import type { Place } from '@shared/places'
import type { ActivityTask, StorageItem, SuggestedFolder } from '@shared/types'
import type { ReactNode } from 'react'
import { CircleHelp, EyeOff, Folder, FolderPlus, GitBranch, Plus, Settings, TerminalSquare, Trash2, X } from 'lucide-react'
import { IconAction } from '@/components/common/ListRow'
import { Skeleton } from '@/components/common/Skeletons'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ActivityStatus } from '@/components/layout/ActivityStatus'
import { formatBytes } from '@/lib/format'
import { shelves, type ShelfId } from '@/lib/verdicts'
import { cn } from '@/lib/utils'
import { BIN } from '@/lib/bin'

// The sidebar offers a few at a time; Go to folder lists them all.
const SIDEBAR_SUGGESTIONS = 3

function shelfBytes(id: ShelfId, totals: SegmentTotals, items: StorageItem[], used: number): number {
  if (id === 'everything') return used
  if (id === 'large') return items.filter((item) => item.shadow).reduce((sum, item) => sum + item.bytes, 0)
  return totals[id]
}

export function ShelfNav({
  active,
  onSelect,
  totals,
  items,
  used,
  version,
  trashBytes,
  emptying,
  emptyError,
  onDismissEmptyError,
  loading,
  activity,
  tools,
  onTools,
  worktrees,
  onWorktrees,
  worktreeBytes,
  places,
  activePlace,
  onPlace,
  onAddPlace,
  onRemovePlace,
  suggestions,
  onSuggestion,
  onHideSuggestion,
  onHideSuggested,
  onEmptyTrash,
  onSettings,
  onHelp
}: {
  active: ShelfId
  onSelect: (shelf: ShelfId) => void
  totals: SegmentTotals
  items: StorageItem[]
  used: number
  version: string | null
  trashBytes: number
  emptying: boolean
  // Why the last Empty Bin did not go through, until the person closes it.
  emptyError: string | null
  onDismissEmptyError: () => void
  loading: boolean
  activity: ActivityTask[]
  // The developer tools view is showing instead of a shelf.
  tools: boolean
  // Null when the section is hidden in Settings.
  onTools: (() => void) | null
  // The git worktrees view is showing.
  worktrees: boolean
  onWorktrees: (() => void) | null
  // What every worktree found holds, once Stow has looked.
  worktreeBytes: number | null
  places: Place[]
  // The sidebar folder open in the middle pane, if any.
  activePlace: string | null
  onPlace: (place: Place) => void
  onAddPlace: () => void
  onRemovePlace: (filePath: string) => void
  // Common folders on this Mac that are not in the sidebar yet.
  suggestions: SuggestedFolder[]
  onSuggestion: (folder: SuggestedFolder) => void
  onHideSuggestion: (filePath: string) => void
  onHideSuggested: () => void
  onEmptyTrash: () => void
  onSettings: () => void
  // Opens the help page on Stow's website.
  onHelp: () => void
}) {
  const shelfShowing = !tools && !worktrees && !activePlace
  return (
    <nav aria-label="What to show" className="flex h-full min-h-0 flex-col rounded-2xl px-2 pb-3 compact:px-1 compact:pb-1 compact:[&_ul]:gap-0.5">
      <div className="-mx-2 min-h-0 flex-1 overflow-y-auto px-2">
        <ul className="flex flex-col gap-1">
          {shelves.map((shelf) => (
            <li key={shelf.id}>
              <NavButton selected={shelfShowing && shelf.id === active} onClick={() => onSelect(shelf.id)}>
                <span
                  className="grid size-6 shrink-0 place-items-center rounded-md"
                  style={{ background: `color-mix(in srgb, ${shelf.color} 14%, transparent)`, color: shelf.color }}
                  aria-hidden
                >
                  <shelf.icon className="size-3.5" />
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-semibold tracking-tight">{shelf.label}</span>
                {loading ? (
                  <Skeleton className="h-3 w-12" />
                ) : (
                  <span className="fade-in text-mist font-mono text-[11px]">{formatBytes(shelfBytes(shelf.id, totals, items, used))}</span>
                )}
              </NavButton>
            </li>
          ))}
        </ul>
        {(onTools || onWorktrees) && (
          <div className="border-line mt-2 flex flex-col gap-1 border-t pt-2 compact:gap-0.5">
            {onTools && (
              <NavButton selected={tools} onClick={onTools}>
                <span className="bg-harbor/10 text-harbor grid size-6 shrink-0 place-items-center rounded-md" aria-hidden>
                  <TerminalSquare className="size-3.5" />
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-semibold tracking-tight">Developer tools</span>
              </NavButton>
            )}
            {onWorktrees && (
              <NavButton selected={worktrees} onClick={onWorktrees}>
                <span className="bg-harbor/10 text-harbor grid size-6 shrink-0 place-items-center rounded-md" aria-hidden>
                  <GitBranch className="size-3.5" />
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-semibold tracking-tight">Git worktrees</span>
                {worktreeBytes !== null && worktreeBytes > 0 && <span className="fade-in text-mist font-mono text-[11px]">{formatBytes(worktreeBytes)}</span>}
              </NavButton>
            )}
          </div>
        )}
        <section aria-labelledby="places-title" className="border-line mt-2 border-t pt-2">
          <div className="flex items-center justify-between pr-0.5 pl-2.5">
            <h2 id="places-title" className="text-mist text-[11px] font-semibold tracking-wide uppercase">
              Folders
            </h2>
            <IconAction label="Add a folder" icon={Plus} onClick={onAddPlace} />
          </div>
          {places.length === 0 ? (
            <p className="text-mist px-2.5 pt-1 text-xs leading-relaxed">Folders you go to are kept here.</p>
          ) : (
            <ul className="mt-1 flex flex-col gap-1">
              {places.map((place) => (
                <li key={place.path} className="group/place relative">
                  <NavButton selected={activePlace === place.path} onClick={() => onPlace(place)} title={place.path}>
                    <span className="text-mist grid size-6 shrink-0 place-items-center" aria-hidden>
                      <Folder className="size-3.5" />
                    </span>
                    <span className="min-w-0 flex-1 truncate pr-6 text-sm font-semibold tracking-tight">{place.name}</span>
                  </NavButton>
                  <span className="absolute top-1/2 right-0.5 -translate-y-1/2 opacity-0 transition-opacity group-hover/place:opacity-100 focus-within:opacity-100">
                    <IconAction label={`Remove ${place.name} from the sidebar`} icon={X} onClick={() => onRemovePlace(place.path)} />
                  </span>
                </li>
              ))}
            </ul>
          )}
          {suggestions.length > 0 && (
            <div className="group/suggested mt-2">
              <div className="flex items-center justify-between pr-0.5 pl-2.5">
                <h3 className="text-mist/80 text-[11px] font-medium">Suggested</h3>
                <span className="opacity-0 transition-opacity group-hover/suggested:opacity-100 focus-within:opacity-100">
                  <IconAction label="Hide suggested folders" icon={EyeOff} onClick={onHideSuggested} />
                </span>
              </div>
              <ul className="mt-1 flex flex-col gap-1">
                {suggestions.slice(0, SIDEBAR_SUGGESTIONS).map((folder) => (
                  <li key={folder.path} className="group/suggestion relative">
                    <NavButton selected={false} onClick={() => onSuggestion(folder)} title={`${folder.path}\n${folder.summary}`}>
                      <span className="text-mist/70 grid size-6 shrink-0 place-items-center" aria-hidden>
                        <FolderPlus className="size-3.5" />
                      </span>
                      <span className="text-mist min-w-0 flex-1 truncate pr-6 text-sm font-medium tracking-tight">{folder.name}</span>
                    </NavButton>
                    <span className="absolute top-1/2 right-0.5 -translate-y-1/2 opacity-0 transition-opacity group-hover/suggestion:opacity-100 focus-within:opacity-100">
                      <IconAction label={`Stop suggesting ${folder.name}`} icon={X} onClick={() => onHideSuggestion(folder.path)} />
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </div>
      <div className="mt-auto pt-4 compact:pt-2">
        <ActivityStatus tasks={activity} />
        {emptyError && (
          <div role="alert" className="fade-in border-coral/30 bg-coral/10 mb-2 flex items-start gap-1 rounded-xl border py-2 pr-1 pl-2.5">
            <p className="text-ink min-w-0 flex-1 pt-0.5 text-xs leading-relaxed">{emptyError}</p>
            <IconAction label="Close" icon={X} onClick={onDismissEmptyError} />
          </div>
        )}
        <button
          type="button"
          onClick={onEmptyTrash}
          disabled={emptying}
          className="border-coral/30 text-coral hover:bg-coral/10 focus-visible:outline-harbor w-full rounded-xl border px-2.5 py-2 text-left compact:rounded-lg compact:py-1.5 disabled:pointer-events-none disabled:opacity-40"
        >
          <span className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-sm font-semibold tracking-tight">
              <Trash2 className="size-4" aria-hidden />
              {emptying ? 'Emptying…' : `Empty ${BIN}`}
            </span>
            {/* Without Full Disk Access macOS hides what is in the bin, so 0 means "unknown", not "empty". */}
            {trashBytes > 0 && <span className="font-mono text-[11px]">{formatBytes(trashBytes)}</span>}
          </span>
        </button>
        <div className="flex items-center justify-between gap-2 pt-2 compact:pt-1">
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={onSettings}
              title="Settings (⌘,)"
              className="text-mist hover:text-ink hover:bg-raised/60 focus-visible:outline-harbor flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm font-semibold tracking-tight transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 compact:py-1"
            >
              <Settings className="size-4" aria-hidden />
              Settings
            </button>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={onHelp}
                  aria-label="Help"
                  className="text-mist hover:text-ink hover:bg-raised/60 focus-visible:outline-harbor grid size-8 place-items-center rounded-lg transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 compact:size-7"
                >
                  <CircleHelp className="size-4" aria-hidden />
                </button>
              </TooltipTrigger>
              <TooltipContent>Help (⇧⌘/)</TooltipContent>
            </Tooltip>
          </div>
          {version && <p className="text-mist/70 pr-2.5 text-[11px]">Version {version}</p>}
        </div>
      </div>
    </nav>
  )
}

function NavButton({ selected, onClick, title, children }: { selected: boolean; onClick: () => void; title?: string; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      title={title}
      onClick={onClick}
      className={cn(
        'flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left compact:gap-2 compact:rounded-lg compact:py-1 transition-[background-color,box-shadow,transform] duration-200 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-harbor',
        selected ? 'bg-raised' : 'hover:bg-raised/60'
      )}
    >
      {children}
    </button>
  )
}
