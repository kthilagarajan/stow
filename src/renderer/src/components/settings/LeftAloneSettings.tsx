import { FolderPlus, LockOpen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useLeftAlone } from '@/hooks/useLeftAlone'
import { BIN } from '@/lib/bin'

// Settings › Left alone: folders Spaera never offers for the Bin.
export function LeftAloneSettings() {
  const alone = useLeftAlone()

  async function add(): Promise<void> {
    const picked = await window.stow?.pickFolder()
    if (picked) alone.set(picked, true)
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {alone.paths.length === 0 ? (
        <p className="border-line/70 text-mist rounded-2xl border border-dashed px-4 py-6 text-center text-sm leading-relaxed">
          Nothing is left alone. Use Leave alone in the details pane, or add a folder here.
        </p>
      ) : (
        <ul className="border-line/70 bg-raised/40 divide-line/70 max-h-[300px] divide-y overflow-y-auto rounded-2xl border">
          {alone.paths.map((path) => (
            <li key={path} className="flex items-center gap-3 px-4 py-3">
              <span className="min-w-0 flex-1 truncate font-mono text-xs" title={path}>
                {path}
              </span>
              <Button variant="outline" size="sm" onClick={() => alone.set(path, false)}>
                <LockOpen aria-hidden />
                Stop
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Button variant="outline" className="self-start" onClick={() => void add()}>
        <FolderPlus aria-hidden />
        Add a folder…
      </Button>
      <p className="text-mist text-xs leading-relaxed">
        Spaera still measures these, so the storage bar stays true. It just never offers them, or anything inside them, for the {BIN}.
      </p>
    </div>
  )
}
