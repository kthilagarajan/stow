import { useState } from 'react'
import { Check, Copy, MessageSquareText, MonitorDown, TerminalSquare } from 'lucide-react'
import { Skeleton } from '@/components/common/Skeletons'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useClaude } from '@/hooks/useClaude'
import { BIN } from '@/lib/bin'

const CAN = ['See your disk and what the last scan found', 'Look inside folders Spaera measured', 'Start a scan', `Ask to move things to the ${BIN}, which you confirm here`, 'Put back what Spaera moved']
const CANNOT = [`Empty the ${BIN}`, 'Run a developer tool’s cleanup or remove a worktree', 'Change your Left alone list', 'Move anything Spaera would not offer you itself']

// Settings › Claude: let Claude read what Spaera found and ask to free space. Every move is still the person's to confirm.
export function ClaudeSettings() {
  const claude = useClaude()
  const [copied, setCopied] = useState(false)
  const prefs = claude.prefs
  if (!prefs) return <Skeleton className="h-40 rounded-2xl" />
  const command = `claude mcp add --scope user spaera -- "${prefs.command}" --mcp`

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(command)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <div className="border-line/70 bg-raised/40 overflow-hidden rounded-2xl border">
        <div className="flex items-center gap-3 px-4 py-3.5">
          <span className="bg-harbor/10 text-harbor grid size-8 shrink-0 place-items-center rounded-lg" aria-hidden>
            <MessageSquareText className="size-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold tracking-tight">Let Claude use Spaera</span>
            <span className="text-mist block text-xs leading-relaxed">
              Claude on this Mac can read what Spaera measured and ask to move things to the {BIN}. Spaera asks you before anything moves.
            </span>
          </span>
          <Switch checked={prefs.enabled} onChange={claude.setEnabled} label="Let Claude use Spaera" />
        </div>
      </div>

      <section className="min-w-0">
        <h4 className="text-mist mb-2 text-[11px] font-semibold tracking-[0.08em] uppercase">Add Spaera to Claude</h4>
        <div className="border-line/70 bg-raised/40 divide-line/70 divide-y overflow-hidden rounded-2xl border">
          <div className="flex items-center gap-3 px-4 py-3.5">
            <MonitorDown className="text-mist size-4 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold tracking-tight">Claude desktop app</span>
              <span className="text-mist block text-xs leading-relaxed">
                {prefs.desktopAdded
                  ? 'Spaera is in Claude’s settings. Quit and reopen Claude if it does not list Spaera yet.'
                  : prefs.desktopFound
                    ? 'Adds Spaera to Claude’s settings and keeps everything else there. Then quit and reopen Claude.'
                    : 'Claude’s desktop app is not on this Mac yet.'}
              </span>
              {claude.error && <span className="text-coral mt-1 block text-xs leading-relaxed">{claude.error}</span>}
            </span>
            {prefs.desktopAdded ? (
              <span className="text-kelp flex items-center gap-1 text-xs font-semibold">
                <Check className="size-3.5" aria-hidden />
                Added
              </span>
            ) : (
              <Button variant="outline" size="sm" disabled={!prefs.desktopFound || claude.adding} onClick={() => void claude.addToDesktop()}>
                Add to Claude
              </Button>
            )}
          </div>
          <div className="flex flex-col gap-2 px-4 py-3.5">
            <span className="flex items-center gap-3">
              <TerminalSquare className="text-mist size-4 shrink-0" aria-hidden />
              <span className="block flex-1 text-sm font-semibold tracking-tight">Claude Code</span>
              <Button variant="outline" size="sm" onClick={() => void copy()}>
                {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
                {copied ? 'Copied' : 'Copy'}
              </Button>
            </span>
            <code className="bg-fog/60 block rounded-lg px-3 py-2 font-mono text-[11px] leading-relaxed break-all">{command}</code>
          </div>
        </div>
      </section>

      <section className="grid min-w-0 grid-cols-2 gap-3 text-xs leading-relaxed">
        <div>
          <h4 className="text-mist mb-1.5 text-[11px] font-semibold tracking-[0.08em] uppercase">Claude can</h4>
          <ul className="flex flex-col gap-1">
            {CAN.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
        <div>
          <h4 className="text-mist mb-1.5 text-[11px] font-semibold tracking-[0.08em] uppercase">Only you can</h4>
          <ul className="flex flex-col gap-1">
            {CANNOT.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  )
}
