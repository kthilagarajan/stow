import assert from 'node:assert/strict'
import { readyToFree } from './ready'
import type { StorageItem } from './types'

function item(partial: Partial<StorageItem> & Pick<StorageItem, 'id' | 'path' | 'bytes' | 'verdict'>): StorageItem {
  return {
    title: partial.id,
    group: 'Test',
    summary: '',
    detail: '',
    children: [],
    trashable: true,
    liftFromParent: false,
    shadow: false,
    complete: true,
    limited: false,
    ...partial
  }
}

const items: StorageItem[] = [
  item({ id: 'caches', title: 'Caches', path: '/Users/alex/Library/Caches', bytes: 900, verdict: 'clear' }),
  item({ id: 'logs', title: 'Logs', path: '/Users/alex/Library/Logs', bytes: 100, verdict: 'clear' }),
  item({ id: 'trash', title: 'Trash', path: '/Users/alex/.Trash', bytes: 5000, verdict: 'clear', trashable: false }),
  item({ id: 'docs', title: 'Documents', path: '/Users/alex/Documents', bytes: 9000, verdict: 'keep', trashable: false }),
  item({ id: 'large:x', title: 'x.dmg', path: '/Users/alex/Downloads/x.dmg', bytes: 3000, verdict: 'optional', shadow: true }),
  item({
    id: 'node-modules',
    title: 'Project dependencies',
    path: '',
    bytes: 300,
    verdict: 'optional',
    trashable: false,
    liftFromParent: true,
    children: [
      { name: 'app/node_modules', path: '/Users/alex/Projects/app/node_modules', bytes: 300, verdict: 'optional', summary: '', trashable: true }
    ]
  }),
  item({
    id: 'spotify',
    title: 'Spotify cache',
    path: '/Users/alex/Library/Caches/com.spotify.client',
    bytes: 400,
    verdict: 'clear'
  })
]

const plan = readyToFree(items)
assert.deepEqual(
  plan.safe.map((entry) => entry.path),
  ['/Users/alex/Library/Caches', '/Users/alex/Library/Logs']
)
assert.deepEqual(
  plan.optional.map((entry) => entry.path),
  ['/Users/alex/Projects/app/node_modules']
)
assert.equal(plan.safeBytes, 1000)
assert.equal(plan.optionalBytes, 300)
assert.equal(plan.safe[0]?.title, 'Caches')

// Leaving something inside Caches alone keeps the whole folder out, and the nested row can't take its place.
const alone = readyToFree(items, ['/Users/alex/Library/Caches/com.spotify.client/Data'])
assert.deepEqual(
  alone.safe.map((entry) => entry.path),
  ['/Users/alex/Library/Logs']
)
console.log('ready: ok')
