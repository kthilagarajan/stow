import assert from 'node:assert/strict'
import { ago, describeDetail } from './detail'

const now = Date.UTC(2026, 10, 30, 12)
const DAY = 86_400_000
const bytes = (value: number) => `${value} B`

// A folder dominated by one part says "mostly"; otherwise it names the largest part.
assert.equal(
  describeDetail({ kind: 'Rust project', items: 14, largest: { name: 'target', bytes: 800 }, modified: now - 2 * DAY }, 1000, bytes, now),
  'Rust project · mostly target (800 B) · 14 items · changed 2 days ago'
)
assert.equal(describeDetail({ items: 1_240, largest: { name: 'Raw', bytes: 300 } }, 1000, bytes, now), 'Largest is Raw (300 B) · 1,240 items')

// Names stay exactly as they are on disk, even when they lead with a lowercase letter or a dot.
assert.equal(describeDetail({ items: 3, largest: { name: '.git', bytes: 900 } }, 1000, bytes, now), 'Mostly .git (900 B) · 3 items')
assert.equal(describeDetail({ items: 1, largest: { name: 'node_modules', bytes: 900 } }, 1000, bytes, now), 'Holds only node_modules')

// Files carry a kind and a date; an empty folder says so.
assert.equal(describeDetail({ kind: 'Video', modified: now - 70 * DAY }, 1000, bytes, now), 'Video · changed 2 months ago')
assert.equal(describeDetail({ items: 0, modified: now - 30_000 }, 0, bytes, now), 'Empty · changed just now')

// Nothing found means the row keeps its summary.
assert.equal(describeDetail(undefined, 1000, bytes, now), null)
assert.equal(describeDetail({}, 1000, bytes, now), null)

assert.equal(ago(now - 90 * 60_000, now), 'an hour ago')
assert.equal(ago(now - 30 * DAY, now), 'last month')
assert.equal(ago(now - 800 * DAY, now), '2 years ago')

console.log('detail ok')
