// Spaera Plus: what this Mac's account may do with other machines. Spaera on one Mac is free and needs no
// account; pairing and cleaning other machines is Spaera Plus, with a trial. The relay works this out
// and enforces it, and sends it to the app to show.

export const PLUS_MACHINES = 5
export const TRIAL_DAYS = 14
// After a trial or licence ends, machines can still be scanned (not cleaned) for this long.
export const GRACE_DAYS = 14
const DAY_MS = 24 * 60 * 60 * 1000
export const TRIAL_MS = TRIAL_DAYS * DAY_MS
export const GRACE_MS = GRACE_DAYS * DAY_MS

export type PlanTier = 'free' | 'trial' | 'plus'
// active: everything works · grace: scan only · ended: nothing reaches the machines.
export type PlanState = 'active' | 'grace' | 'ended'

export interface LicenceFacts {
  // ended: the provider no longer grants it (cancelled, refunded, expired). moved: another Mac uses it now.
  status: 'active' | 'ended' | 'moved'
  // When it stopped being active, for the grace period.
  endedAt: number | null
  // The last characters of the key, to recognise it in Settings.
  hint: string
}

export interface Plan {
  tier: PlanTier
  state: PlanState
  // When the trial ends, or when the grace period ends. Null when nothing is ending.
  until: number | null
  machineLimit: number
  trialAvailable: boolean
  licence: LicenceFacts | null
}

export interface PlanInput {
  now: number
  // When billing is off (a relay you host yourself), every account has Spaera Plus.
  billing: boolean
  trialEndsAt: number | null
  licence: LicenceFacts | null
  // The most machines any plan allows, for billing off.
  maxMachines: number
}

export function planFor({ now, billing, trialEndsAt, licence, maxMachines }: PlanInput): Plan {
  const trialAvailable = trialEndsAt === null && licence === null
  if (!billing) return { tier: 'plus', state: 'active', until: null, machineLimit: maxMachines, trialAvailable: false, licence: null }
  if (licence?.status === 'active') return { tier: 'plus', state: 'active', until: null, machineLimit: PLUS_MACHINES, trialAvailable, licence }
  if (trialEndsAt !== null && trialEndsAt > now && !licence) {
    return { tier: 'trial', state: 'active', until: trialEndsAt, machineLimit: PLUS_MACHINES, trialAvailable, licence }
  }
  const endedAt = licence ? (licence.endedAt ?? now) : trialEndsAt
  if (endedAt === null) return { tier: 'free', state: 'active', until: null, machineLimit: 0, trialAvailable, licence }
  const graceEnds = endedAt + GRACE_MS
  const tier: PlanTier = licence ? 'plus' : 'trial'
  if (now < graceEnds) return { tier, state: 'grace', until: graceEnds, machineLimit: PLUS_MACHINES, trialAvailable, licence }
  return { tier, state: 'ended', until: null, machineLimit: PLUS_MACHINES, trialAvailable, licence }
}

export const canPair = (plan: Plan, paired: number) => plan.state === 'active' && paired < plan.machineLimit
export const canClean = (plan: Plan) => plan.state === 'active' && plan.machineLimit > 0
export const canScan = (plan: Plan) => (plan.state === 'active' && plan.machineLimit > 0) || plan.state === 'grace'

// Why the relay refused, in the words the app shows.
export function refusal(plan: Plan, action: 'pair' | 'scan' | 'clean', paired = 0): string | null {
  if (action === 'pair' && canPair(plan, paired)) return null
  if (action === 'scan' && canScan(plan)) return null
  if (action === 'clean' && canClean(plan)) return null
  if (plan.tier === 'free') return 'Managing other machines is part of Spaera Plus. Start a free trial in Settings › Machines.'
  if (plan.state === 'grace') return 'Spaera Plus has ended, so machines can be scanned but not cleaned. Renew it in Settings › Machines.'
  if (plan.state === 'ended') return 'Spaera Plus has ended. Renew it in Settings › Machines to manage your machines again.'
  return `Spaera Plus pairs up to ${plan.machineLimit} machines. Forget one first.`
}
