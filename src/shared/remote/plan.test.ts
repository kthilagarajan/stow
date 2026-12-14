import assert from 'node:assert/strict'
import { GRACE_MS, PLUS_MACHINES, TRIAL_MS, canClean, canPair, canScan, planFor, refusal, type LicenceFacts } from './plan'

const now = 1_800_000_000_000
const base = { now, billing: true, trialEndsAt: null, licence: null, maxMachines: 25 }
const active: LicenceFacts = { status: 'active', endedAt: null, hint: 'AB12' }

// Free: nothing to pair, a trial on offer.
const free = planFor(base)
assert.equal(free.tier, 'free')
assert.equal(free.trialAvailable, true)
assert.equal(canPair(free, 0), false)
assert.equal(canScan(free), false)
assert.match(refusal(free, 'pair') ?? '', /free trial/)

// Billing off: everything, with the relay's own cap.
const own = planFor({ ...base, billing: false })
assert.equal(own.machineLimit, 25)
assert.equal(canClean(own), true)

// A running trial allows five machines.
const trial = planFor({ ...base, trialEndsAt: now + TRIAL_MS })
assert.deepEqual([trial.tier, trial.state, trial.until, trial.trialAvailable], ['trial', 'active', now + TRIAL_MS, false])
assert.equal(canPair(trial, PLUS_MACHINES - 1), true)
assert.equal(canPair(trial, PLUS_MACHINES), false)
assert.match(refusal(trial, 'pair', PLUS_MACHINES) ?? '', /up to 5/)

// After the trial: scan only for the grace period, then nothing.
const lapsed = planFor({ ...base, trialEndsAt: now - 1000 })
assert.deepEqual([lapsed.state, lapsed.until], ['grace', now - 1000 + GRACE_MS])
assert.equal(canScan(lapsed), true)
assert.equal(canClean(lapsed), false)
assert.match(refusal(lapsed, 'clean') ?? '', /scanned but not cleaned/)
const over = planFor({ ...base, trialEndsAt: now - GRACE_MS - 1 })
assert.equal(over.state, 'ended')
assert.equal(canScan(over), false)

// A licence wins over a trial, and its end starts the same grace period.
assert.equal(planFor({ ...base, trialEndsAt: now + TRIAL_MS, licence: active }).tier, 'plus')
const ended = planFor({ ...base, licence: { status: 'ended', endedAt: now - 1000, hint: 'AB12' } })
assert.deepEqual([ended.tier, ended.state], ['plus', 'grace'])
const moved = planFor({ ...base, trialEndsAt: now + TRIAL_MS, licence: { status: 'moved', endedAt: now - GRACE_MS - 5, hint: 'AB12' } })
assert.equal(moved.state, 'ended', 'a licence moved to another Mac does not fall back to an old trial')
assert.equal(planFor({ ...base, licence: active }).trialAvailable, false)

console.log('plan ok')
