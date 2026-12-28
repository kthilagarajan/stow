import assert from 'node:assert/strict'
import { addToTrash, applyTrash, clearTrash } from './items'
import type { StorageItem } from './types'

function item(partial: Pick<StorageItem, 'id' | 'path' | 'bytes'> & Partial<StorageItem>): StorageItem {
  return {
    title: partial.id,
    verdict: 'clear',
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

const bytesOf = (items: StorageItem[], id: string) => items.find((entry) => entry.id === id)?.bytes

const start = [
  item({ id: 'trash', path: '/u/.Trash', bytes: 0, trashable: false }),
  item({
    id: 'caches',
    path: '/u/Library/Caches',
    bytes: 300,
    children: [{ name: 'Google', path: '/u/Library/Caches/Google', bytes: 200, verdict: 'clear', summary: '', trashable: true }]
  })
]

// A path below the listed children: only the caller knows its size.
const deep = applyTrash(start, '/u/Library/Caches/Google/Chrome', 50)
assert.equal(bytesOf(deep, 'caches'), 250)
assert.equal(deep[1]?.children[0]?.bytes, 150)

// A listed child: its size comes from the scan.
const child = applyTrash(deep, '/u/Library/Caches/Google')
assert.equal(bytesOf(child, 'caches'), 100)
assert.equal(child[1]?.children.length, 0)

// Moving to the bin moves bytes into it; emptying clears it.
const binned = addToTrash(addToTrash(start, 50), 150)
assert.equal(bytesOf(binned, 'trash'), 200)
assert.equal(bytesOf(clearTrash(binned), 'trash'), 0)
assert.equal(addToTrash(start, 0), start)

// Moving a whole project also takes its rows out of the ones that gather things from all over, and its large files.
const entry = (path: string, bytes: number) => ({ name: path, path, bytes, verdict: 'clear' as const, summary: '', trashable: true })
const projects = [
  item({ id: 'projects', path: '/u/Projects', bytes: 1000 }),
  item({ id: 'dependencies', path: '', bytes: 500, liftFromParent: true, children: [entry('/u/Projects/a/node_modules', 300), entry('/u/Projects/ab/node_modules', 200)] }),
  item({ id: 'large', path: '/u/Projects/a/disk.iso', bytes: 100, shadow: true })
]
const project = applyTrash(projects, '/u/Projects/a', 450)
assert.equal(bytesOf(project, 'projects'), 550)
assert.equal(bytesOf(project, 'dependencies'), 200)
assert.equal(bytesOf(project, 'large'), undefined)
assert.equal(bytesOf(applyTrash(project, '/u/Projects/ab', 250), 'dependencies'), undefined)

console.log('trash bookkeeping ok')
