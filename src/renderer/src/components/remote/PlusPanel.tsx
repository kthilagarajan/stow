import { useState } from 'react'
import { KeyRound, Sparkles } from 'lucide-react'
import { PLUS_MACHINES, TRIAL_DAYS, type Plan } from '@shared/remote/plan'
import { Skeleton } from '@/components/common/Skeletons'
import { buttonVariants } from '@/components/ui/button'
import type { Remote } from '@/hooks/useRemote'
import { cn } from '@/lib/utils'

const DAY_MS = 24 * 60 * 60 * 1000
// Built against the test relay (stow-test.manymagic.com), whose licences come from Dodo's test mode.
const TEST_BUILD = import.meta.env.VITE_STOW_TEST === '1'

function day(ms: number): string {
  return new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric' }).format(new Date(ms))
}

function daysLeft(until: number): string {
  const days = Math.max(1, Math.ceil((until - Date.now()) / DAY_MS))
  return days === 1 ? '1 day left' : `${days} days left`
}

// What the panel says about the plan: a title and a line under it.
export function planWords(plan: Plan): { title: string; line: string; warn: boolean } {
  if (plan.tier === 'free') {
    return {
      title: 'Spaera Plus',
      line: `Spaera is free on this Mac. Spaera Plus lets you pair up to ${PLUS_MACHINES} other Macs, Windows PCs or Linux machines and clean them from here.`,
      warn: false
    }
  }
  if (plan.state === 'active' && plan.tier === 'trial' && plan.until) {
    return { title: `Spaera Plus trial · ${daysLeft(plan.until)}`, line: `Ends on ${day(plan.until)}. Buy Spaera Plus to keep your machines.`, warn: false }
  }
  if (plan.state === 'active') {
    const hint = plan.licence ? ` · key ending ${plan.licence.hint}` : ''
    return { title: 'Spaera Plus', line: `Up to ${plan.machineLimit} machines${hint}. Thank you for supporting Spaera.`, warn: false }
  }
  const what = plan.licence?.status === 'moved' ? 'Your licence is now used on another Mac' : plan.tier === 'trial' ? 'The trial has ended' : 'Spaera Plus has ended'
  if (plan.state === 'grace' && plan.until) {
    return { title: what, line: `Your machines can be scanned until ${day(plan.until)}, but not cleaned. Nothing on them was changed.`, warn: true }
  }
  return { title: what, line: 'Your machines stay paired, and nothing on them was changed. Renew to scan and clean them again.', warn: true }
}

// Settings › Machines: Spaera Plus, with the trial, buying, and adding or removing a licence key.
export function PlusPanel({ remote }: { remote: Remote }) {
  const [entering, setEntering] = useState(false)
  const [key, setKey] = useState('')
  const plan = remote.plan
  if (!plan) return <Skeleton className="h-24 w-full rounded-xl" />
  const words = planWords(plan)
  const owned = plan.tier === 'plus' && plan.state === 'active' && plan.licence?.status === 'active'
  const disabled = remote.link !== 'connected' || remote.planBusy

  return (
    <section aria-labelledby="plus-title" className={cn('rounded-xl border p-4', words.warn ? 'border-coral/40 bg-coral/5' : 'border-line/60 bg-fog/50')}>
      <h3 id="plus-title" className="flex items-center gap-2 text-sm font-semibold tracking-tight">
        <Sparkles aria-hidden className={cn('size-4', words.warn ? 'text-coral' : 'text-harbor')} />
        {words.title}
      </h3>
      <p className="text-mist mt-1 text-xs leading-relaxed">{words.line}</p>
      {TEST_BUILD && (
        <p className="text-amber mt-1 text-xs leading-relaxed">Test build: purchases use Dodo Payments’ test mode and charge nothing.</p>
      )}
      {plan.tier === 'free' && (
        <ul className="text-mist mt-2 list-disc space-y-0.5 pl-5 text-xs leading-relaxed">
          <li>Every machine’s free space and what is safe to delete, in one place</li>
          <li>Scan and clean each one, always to its own Bin</li>
          <li>Messages between Spaera and each machine are sealed end to end</li>
        </ul>
      )}
      {!owned && (
        <div className="mt-3 flex flex-wrap gap-2">
          {plan.trialAvailable && (
            <button type="button" disabled={disabled} onClick={remote.startTrial} className={buttonVariants({ size: 'sm' })}>
              Start {TRIAL_DAYS}-day free trial
            </button>
          )}
          <button
            type="button"
            onClick={() => void window.stow?.openPlus()}
            className={buttonVariants({ variant: plan.trialAvailable ? 'outline' : 'default', size: 'sm' })}
          >
            {plan.tier === 'free' || plan.tier === 'trial' ? 'Buy Spaera Plus' : 'Renew Spaera Plus'}
          </button>
          {!entering && (
            <button type="button" onClick={() => setEntering(true)} className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
              <KeyRound aria-hidden />
              Add licence key
            </button>
          )}
        </div>
      )}
      {!owned && entering && (
        // Not a form: Settings is one already, and forms do not nest.
        <div className="mt-3 flex gap-2">
          <label htmlFor="licence-key" className="sr-only">
            Licence key
          </label>
          <input
            id="licence-key"
            value={key}
            onChange={(event) => setKey(event.target.value)}
            placeholder="Paste the key from your receipt"
            spellCheck={false}
            autoComplete="off"
            autoFocus
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              if (key.trim()) remote.addLicence(key)
            }}
            className="border-line bg-sheet focus-visible:outline-harbor h-8 min-w-0 flex-1 rounded-lg border px-3 font-mono text-xs focus-visible:outline-2 focus-visible:outline-offset-2"
          />
          <button type="button" disabled={disabled || !key.trim()} onClick={() => remote.addLicence(key)} className={buttonVariants({ size: 'sm' })}>
            {remote.planBusy ? 'Checking…' : 'Add'}
          </button>
        </div>
      )}
      {remote.planError && (
        <p className="text-coral mt-2 text-xs" role="alert">
          {remote.planError}
        </p>
      )}
      {owned && (
        <p className="text-mist mt-3 text-xs leading-relaxed">
          Moving to a new Mac? Add the same key there, or{' '}
          <button type="button" disabled={disabled} onClick={remote.releaseLicence} className="text-harbor underline-offset-2 hover:underline">
            remove it from this Mac
          </button>
          .
        </p>
      )}
    </section>
  )
}
