import assert from 'node:assert/strict'
import { MAX_REQUEST_AGE_MS, PAIRING_KEY, PROOF, PUBLIC_KEY, ReplayGuard, checkProof, fromBase64Url, newKeyPair, newPairingKey, prove, seal, sessionKey, toBase64Url, unseal } from './seal'

// Base64url round trips, including a value large enough to need slicing.
const big = new Uint8Array(200_000).map((_, i) => i % 251)
assert.deepEqual(fromBase64Url(toBase64Url(big)), big)
assert.equal(toBase64Url(new Uint8Array([251, 255])), '-_8')

const pairingKey = newPairingKey()
assert.match(pairingKey, PAIRING_KEY)
const app = await newKeyPair()
const agent = await newKeyPair()
assert.match(app.publicKey, PUBLIC_KEY)

// Proofs: only the right pairing key, role and public key pass.
const appProof = await prove(pairingKey, 'app', app.publicKey)
assert.match(appProof, PROOF)
assert.equal(await checkProof(pairingKey, 'app', app.publicKey, appProof), true)
assert.equal(await checkProof(pairingKey, 'agent', app.publicKey, appProof), false)
assert.equal(await checkProof(newPairingKey(), 'app', app.publicKey, appProof), false)
const relay = await newKeyPair()
assert.equal(await checkProof(pairingKey, 'app', relay.publicKey, appProof), false)
assert.equal(await checkProof(pairingKey, 'app', app.publicKey, 'nonsense'), false)

// Both ends derive the same key; a relay with its own key pair cannot.
const appSide = await sessionKey(app.privateKey, agent.publicKey, 'machine-0000001')
const agentSide = await sessionKey(agent.privateKey, app.publicKey, 'machine-0000001')
const sealed = await seal(appSide, 'request', 'r1', { op: { op: 'scan' }, at: 1 })
assert.deepEqual(await unseal(agentSide, 'request', 'r1', sealed), { op: { op: 'scan' }, at: 1 })
assert.equal(await unseal(agentSide, 'response', 'r1', sealed), null, 'a request cannot pass as an answer')
assert.equal(await unseal(agentSide, 'request', 'r2', sealed), null, 'nor as another request')
const otherMachine = await sessionKey(agent.privateKey, app.publicKey, 'machine-0000002')
assert.equal(await unseal(otherMachine, 'request', 'r1', sealed), null, 'nor reach another machine')
const relaySide = await sessionKey(relay.privateKey, agent.publicKey, 'machine-0000001')
assert.equal(await unseal(relaySide, 'request', 'r1', sealed), null)
const tampered = sealed.slice(0, -2) + (sealed.endsWith('A') ? 'BA' : 'AA')
assert.equal(await unseal(agentSide, 'request', 'r1', tampered), null)
assert.equal(await unseal(agentSide, 'request', 'r1', '!!'), null)

// Replays and stale requests are refused.
const guard = new ReplayGuard()
const now = 10_000_000
assert.equal(guard.accept('a', now, now), true)
assert.equal(guard.accept('a', now, now + 1), false)
assert.equal(guard.accept('b', now - MAX_REQUEST_AGE_MS - 1, now), false)
assert.equal(guard.accept('c', now + MAX_REQUEST_AGE_MS + 1, now), false)
assert.equal(guard.accept('d', Number.NaN, now), false)

console.log('seal ok')
