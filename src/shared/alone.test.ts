import assert from 'node:assert/strict'
import { blockedByLeftAlone, isLeftAlone } from './alone'

const alone = ['/Users/alex/Library/Caches/Keep']
assert.equal(isLeftAlone('/Users/alex/Library/Caches/Keep', alone), true)
assert.equal(isLeftAlone('/Users/alex/Library/Caches/Keep/a/b', alone), true)
assert.equal(isLeftAlone('/Users/alex/Library/Caches/Keeper', alone), false)
assert.equal(isLeftAlone('/Users/alex/Library/Caches', alone), false)
assert.equal(isLeftAlone('', alone), false)
assert.equal(isLeftAlone('/Users/alex/x', []), false)
assert.equal(blockedByLeftAlone('/Users/alex/Library/Caches', alone), true)
assert.equal(blockedByLeftAlone('/Users/alex/Library/Caches/Keep/a', alone), true)
assert.equal(blockedByLeftAlone('/Users/alex/Library/Logs', alone), false)
console.log('alone: ok')
