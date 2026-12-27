import assert from 'node:assert/strict'
import { DEFAULT_ALERT_GB, lowSpaceAlerts, validAlertGb } from './alerts'

const GB = 1024 ** 3
const box = (freeGb: number | null) => ({ id: 'a', name: 'Build box', freeBytes: freeGb == null ? null : freeGb * GB })

// Notes a machine once when it drops below the line.
let step = lowSpaceAlerts([box(8)], 10, new Set())
assert.deepEqual(step.alert.map((machine) => machine.id), ['a'])
step = lowSpaceAlerts([box(7)], 10, step.warned)
assert.equal(step.alert.length, 0, 'not again while still low')

// Hovering just above the line does not re-arm it; climbing clear does.
step = lowSpaceAlerts([box(10.5)], 10, step.warned)
assert.equal(step.alert.length, 0)
step = lowSpaceAlerts([box(9.5)], 10, step.warned)
assert.equal(step.alert.length, 0, 'still counted as warned')
step = lowSpaceAlerts([box(12)], 10, step.warned)
assert.equal(step.warned.size, 0)
step = lowSpaceAlerts([box(9)], 10, step.warned)
assert.equal(step.alert.length, 1, 'notes again after recovering')

// No reading keeps what was known; off notes nothing and forgets.
assert.equal(lowSpaceAlerts([box(null)], 10, new Set(['a'])).warned.has('a'), true)
assert.equal(lowSpaceAlerts([box(null)], 10, new Set()).alert.length, 0)
const off = lowSpaceAlerts([box(1)], 0, new Set(['a']))
assert.equal(off.alert.length, 0)
assert.equal(off.warned.size, 0)

// A forgotten machine drops out.
assert.equal(lowSpaceAlerts([], 10, new Set(['a'])).warned.size, 0)

assert.equal(validAlertGb(20), 20)
assert.equal(validAlertGb(0), 0)
assert.equal(validAlertGb(7), DEFAULT_ALERT_GB)
assert.equal(validAlertGb('10'), DEFAULT_ALERT_GB)

console.log('alerts ok')
