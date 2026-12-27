import assert from 'node:assert/strict'
import type { RemotePlace } from './protocol'
import { cleanupDue, describeRule, scheduledPicks, validRule } from './schedule'

const DAY = 24 * 60 * 60 * 1000
const now = 1_800_000_000_000

// Rules: something must be on, and the level is a whole number of GB.
assert.deepEqual(validRule({ weekly: true, belowGb: null }), { weekly: true, belowGb: null })
assert.deepEqual(validRule({ weekly: false, belowGb: 10 }), { weekly: false, belowGb: 10 })
assert.equal(validRule({ weekly: false, belowGb: null }), null)
assert.equal(validRule({ weekly: true, belowGb: 0 }), null)
assert.equal(validRule({ weekly: 'yes', belowGb: null }), null)
assert.equal(validRule(null), null)

// When a run is due.
const weekly = { weekly: true, belowGb: null }
assert.equal(cleanupDue(weekly, null, null, now), 'weekly')
assert.equal(cleanupDue(weekly, now - 6 * DAY, null, now), null)
assert.equal(cleanupDue(weekly, now - 7 * DAY, null, now), 'weekly')
const low = { weekly: false, belowGb: 10 }
assert.equal(cleanupDue(low, null, 9e9, now), 'low-space')
assert.equal(cleanupDue(low, null, 11e9, now), null)
assert.equal(cleanupDue(low, now - 2 * 60 * 60 * 1000, 9e9, now), null, 'at most once a day')
assert.equal(cleanupDue(low, null, null, now), null, 'no free space reading, no run')
assert.equal(cleanupDue(null, null, 1, now), null)

// What a run takes: only safe places, whole or emptied, never critical things.
const place = (extra: Partial<RemotePlace>): RemotePlace => ({
  id: 'x', title: 'X', path: '/home/alex/x', bytes: 100, verdict: 'clear', summary: '', trashable: false, childrenTrashable: false, children: [], partial: false, ...extra
})
const picks = scheduledPicks(
  [
    place({ id: 'npm', path: '/home/alex/.npm', bytes: 500, trashable: true }),
    place({ id: 'cache', path: '/home/alex/.cache', childrenTrashable: true, children: [
      { name: 'pip', path: '/home/alex/.cache/pip', bytes: 300, kind: 'folder' },
      { name: 'keyrings', path: '/home/alex/.local/share/keyrings', bytes: 5, kind: 'folder' }
    ] }),
    place({ id: 'downloads', path: '/home/alex/Downloads', verdict: 'optional', trashable: true, bytes: 900 }),
    place({ id: 'other', path: '/home/alex/other', verdict: 'clear' })
  ],
  'linux'
)
assert.deepEqual(picks, [{ path: '/home/alex/.npm', bytes: 500 }, { path: '/home/alex/.cache/pip', bytes: 300 }])

assert.equal(describeRule(null), 'Off')
assert.equal(describeRule({ weekly: true, belowGb: 10 }), 'Every week, and when free space is under 10 GB')
assert.equal(describeRule({ weekly: false, belowGb: 5 }), 'When free space is under 5 GB')

console.log('schedule ok')
