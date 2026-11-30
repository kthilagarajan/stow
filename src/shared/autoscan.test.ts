import assert from 'node:assert/strict'
import { autoScanDue, parseAutoScan } from './autoscan'

const DAY = 24 * 60 * 60 * 1000
const now = 100 * DAY

assert.equal(parseAutoScan('weekly'), 'weekly')
assert.equal(parseAutoScan('hourly'), 'off')
assert.equal(parseAutoScan(null), 'off')

assert.equal(autoScanDue('off', now - 30 * DAY, now, true), false)
assert.equal(autoScanDue('daily', null, now, true), false)
assert.equal(autoScanDue('launch', now - 1000, now, true), true)
assert.equal(autoScanDue('launch', now - 30 * DAY, now, false), false)
assert.equal(autoScanDue('daily', now - DAY + 1000, now, true), false)
assert.equal(autoScanDue('daily', now - DAY, now, false), true)
assert.equal(autoScanDue('weekly', now - 6 * DAY, now, true), false)
assert.equal(autoScanDue('weekly', now - 7 * DAY, now, false), true)

console.log('auto scan ok')
