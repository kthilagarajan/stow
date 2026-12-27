import { useEffect, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import type { RemoteMachine } from '@shared/remote/protocol'
import { Skeleton } from '@/components/common/Skeletons'
import { buttonVariants } from '@/components/ui/button'
import type { Pairing } from '@/hooks/useRemote'
import { pairCommand } from '@/lib/remote'
import { cn } from '@/lib/utils'

function remaining(expiresAt: number, now: number): string {
  const seconds = Math.max(0, Math.round((expiresAt - now) / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

// Shows a one-time code and the command to run on the other machine, then the machine that used it.
export function PairDialog({
  open,
  pairing,
  machines,
  onAgain,
  onClose
}: {
  open: boolean
  pairing: Pairing | null
  machines: RemoteMachine[] | null
  onAgain: () => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [now, setNow] = useState(Date.now())
  const [copied, setCopied] = useState(false)
  const [known, setKnown] = useState<Set<string> | null>(null)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog || !open || dialog.open) return
    dialog.setAttribute('closedby', 'any')
    dialog.showModal()
    setKnown(new Set((machines ?? []).map((machine) => machine.id)))
  }, [open])

  useEffect(() => {
    if (!open) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [open])

  useEffect(() => setCopied(false), [pairing?.code])

  const joined = known ? machines?.find((machine) => !known.has(machine.id)) : undefined
  const expired = pairing ? pairing.expiresAt <= now : false
  const command = pairing ? pairCommand(pairing.code, pairing.key) : ''

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(command)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  return (
    <dialog
      ref={ref}
      className="trash-dialog settings-dialog"
      aria-labelledby="pair-title"
      onClose={(event) => {
        event.currentTarget.returnValue = ''
        onClose()
      }}
    >
      {open && (
        <form method="dialog" className="p-6">
          <h2 id="pair-title" className="font-display text-[1.35rem] leading-tight tracking-tight">
            {joined ? `${joined.name} is paired` : 'Pair a machine'}
          </h2>
          {joined ? (
            <p className="text-mist mt-3 text-sm leading-relaxed">
              Pick it from the switcher at the top right{joined.online ? ', where it shows as live,' : ''} to scan and clean it. The agent keeps running in the
              background on that machine and starts again at every login.
            </p>
          ) : (
            <>
              <p className="text-mist mt-3 text-sm leading-relaxed">
                On the Windows, Linux or Mac machine you want to clean, open a terminal and run this whole command. It needs Node.js 22 or later.
              </p>
              <div className="mt-4 flex items-center justify-center gap-3">
                {pairing ? (
                  <span className={cn('font-mono text-3xl font-semibold tracking-[0.2em]', expired && 'text-mist line-through')}>{pairing.code}</span>
                ) : (
                  <Skeleton className="h-9 w-44" />
                )}
              </div>
              <p className="text-mist mt-1 text-center text-xs" role="status">
                {!pairing ? 'Making a code…' : expired ? 'This code has expired.' : `Works once, for ${remaining(pairing.expiresAt, now)} more.`}
              </p>
              <div className="bg-fog/70 border-line/60 mt-4 flex items-start gap-2 rounded-lg border py-2 pr-1 pl-2.5">
                <code className="min-w-0 flex-1 pt-1 font-mono text-xs leading-relaxed break-all">{pairing ? command : ' '}</code>
                <button
                  type="button"
                  disabled={!pairing || expired}
                  onClick={() => void copy()}
                  aria-label="Copy the command"
                  className={cn(buttonVariants({ variant: 'ghost', size: 'icon' }), 'size-8 shrink-0')}
                >
                  {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
                </button>
              </div>
              <p className="text-mist mt-3 text-xs leading-relaxed">
                Anyone with this command can pair a machine to your Spaera until it is used or expires, so only run it on machines you own.
              </p>
            </>
          )}
          <div className="mt-6 flex justify-end gap-2">
            {!joined && expired && (
              <button type="button" onClick={onAgain} className={buttonVariants({ variant: 'outline' })}>
                New code
              </button>
            )}
            <button value="close" className={buttonVariants({ variant: joined ? 'default' : 'outline' })}>
              {joined ? 'Done' : 'Close'}
            </button>
          </div>
        </form>
      )}
    </dialog>
  )
}
