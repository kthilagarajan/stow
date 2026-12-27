// End-to-end check against a running relay (`npm run dev`) and the built agent (`npm run build` in agent/).
// Pairs a fake machine whose home is a temporary folder, scans it, moves one cache to its Bin, then forgets it.
//
//   RELAY=http://127.0.0.1:8787 npx tsx test/e2e.ts    (relay started with BILLING=test)
//
// The test plays the Spaera app: it makes the pairing key and its own key pair, checks the machine's
// proof, and seals every request, so it also shows that the relay only ever sees sealed text.

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { PROTOCOL } from '../../src/shared/remote/protocol'
import { checkProof, newKeyPair, newPairingKey, prove, seal, sessionKey, unseal } from '../../src/shared/remote/seal'

const RELAY = process.env.RELAY ?? 'http://127.0.0.1:8787'
const AGENT = resolve(import.meta.dirname, '../../agent/dist/spaera-agent.mjs')
if (process.platform !== 'linux') throw new Error('The end-to-end check fakes a Linux home folder.')

const home = await mkdtemp(join(tmpdir(), 'stow-e2e-home-'))
await mkdir(join(home, '.cache', 'pip'), { recursive: true })
await writeFile(join(home, '.cache', 'pip', 'wheel.whl'), randomBytes(300_000))
await mkdir(join(home, '.ssh'), { recursive: true })
await mkdir(join(home, 'Downloads'), { recursive: true })
await writeFile(join(home, 'Downloads', 'old.iso'), randomBytes(100_000))
const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: '' }
delete env.XDG_DATA_HOME

const key = randomBytes(32).toString('base64url')
const app = new WebSocket(RELAY.replace(/^http/, 'ws') + '/v1/app', [PROTOCOL, `auth.${key}`])
const inbox: any[] = []
const waiters: { test: (m: any) => boolean; resolve: (m: any) => void }[] = []
app.addEventListener('message', (event) => {
  const message = JSON.parse(event.data)
  inbox.push(message)
  for (const waiter of [...waiters]) if (waiter.test(message)) (waiters.splice(waiters.indexOf(waiter), 1), waiter.resolve(message))
})
function next(test: (m: any) => boolean, ms = 15_000): Promise<any> {
  const found = inbox.find(test)
  if (found) {
    inbox.splice(inbox.indexOf(found), 1)
    return Promise.resolve(found)
  }
  return new Promise((resolvePromise, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for the relay.')), ms)
    waiters.push({ test, resolve: (message) => (clearTimeout(timer), inbox.splice(inbox.indexOf(message), 1), resolvePromise(message)) })
  })
}
await new Promise((ok, fail) => (app.addEventListener('open', ok), app.addEventListener('error', fail)))
assert.equal(app.protocol, PROTOCOL)
assert.deepEqual((await next((m) => m.type === 'machines')).machines, [])
const free = (await next((m) => m.type === 'plan')).plan
assert.deepEqual([free.tier, free.trialAvailable, free.machineLimit], ['free', true, 0])

// A claim needs a key and its proof, and an unknown code finds nothing.
const shape = { agentKey: (await newKeyPair()).publicKey, agentProof: 'A'.repeat(43) }
assert.equal((await fetch(`${RELAY}/v1/claim`, { method: 'POST', body: JSON.stringify({ code: 'AAA-AAA', os: 'linux' }) })).status, 400)
const bad = await fetch(`${RELAY}/v1/claim`, { method: 'POST', body: JSON.stringify({ code: 'AAA-AAA', os: 'linux', ...shape }) })
assert.equal(bad.status, 404)

// A pairing request without the app's key and proof is refused.
app.send(JSON.stringify({ type: 'pair' }))
assert.match((await next((m) => m.type === 'error')).error, /pairing request/)

const keys = await newKeyPair()
const pairingKey = newPairingKey()
const pairMessage = JSON.stringify({ type: 'pair', appKey: keys.publicKey, appProof: await prove(pairingKey, 'app', keys.publicKey) })

// Pairing is Spaera Plus: refused on the free plan, allowed in the trial, which works once.
app.send(pairMessage)
assert.equal((await next((m) => m.type === 'error')).code, 'plan')
app.send(JSON.stringify({ type: 'trial' }))
const trial = (await next((m) => m.type === 'plan')).plan
assert.deepEqual([trial.tier, trial.state, trial.machineLimit], ['trial', 'active', 5])
app.send(JSON.stringify({ type: 'trial' }))
assert.match((await next((m) => m.type === 'error')).error, /trial has been used/)

// A licence key: unknown ones are refused, a good one makes it Spaera Plus.
app.send(JSON.stringify({ type: 'licence', key: 'STOW-NOPE-1234' }))
assert.equal((await next((m) => m.type === 'error')).code, 'licence')
app.send(JSON.stringify({ type: 'licence', key: 'STOW-TEST-OK-AB12' }))
const plus = (await next((m) => m.type === 'plan')).plan
assert.deepEqual([plus.tier, plus.state, plus.licence.hint], ['plus', 'active', 'AB12'])
console.log('free, trial and licence plans')

app.send(pairMessage)
const { code } = await next((m) => m.type === 'pairing')
console.log('pairing code', code)

const agent = spawn(process.execPath, [AGENT, 'pair', code, '--key', pairingKey, '--relay', RELAY, '--name', 'test-box', '--foreground'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
agent.stdout.on('data', (data) => process.stdout.write(`  agent: ${data}`))
agent.stderr.on('data', (data) => process.stdout.write(`  agent!: ${data}`))

const online = await next((m) => m.type === 'machines' && m.machines.some((machine) => machine.online))
// The code works once.
const again = await fetch(`${RELAY}/v1/claim`, { method: 'POST', body: JSON.stringify({ code, os: 'linux', ...shape }) })
assert.equal(again.status, 404)
const machine = online.machines[0]
assert.equal(machine.name, 'test-box')
assert.equal(machine.os, 'linux')
assert.equal('secretHash' in machine, false)
assert.equal(await checkProof(pairingKey, 'agent', machine.agentKey, machine.agentProof), true)
console.log('online', machine.id, 'with a proven key')

const session = await sessionKey(keys.privateKey, machine.agentKey, machine.id)
async function ask(id: string, op: unknown, at = Date.now(), ms = 15_000) {
  app.send(JSON.stringify({ type: 'request', id, machineId: machine.id, kind: (op as { op: string }).op, sealed: await seal(session, 'request', id, { op, at }) }))
  const message = await next((m) => m.type === 'response' && m.id === id, ms)
  assert.equal(typeof message.sealed, 'string', 'answers arrive sealed')
  assert.equal(message.sealed.includes('pip'), false)
  return unseal<any>(session, 'response', id, message.sealed)
}

// Trash before a scan is refused: nothing was offered yet.
const early = await ask('t0', { op: 'trash', paths: [join(home, '.cache', 'pip')], confirmCritical: false })
assert.equal(early.result.outcomes[0].ok, false)

const scanned = await ask('s1', { op: 'scan' }, Date.now(), 60_000)
assert.equal(scanned.ok, true)
const cache = scanned.result.scan.places.find((place: any) => place.id === 'cache')
assert.ok(cache.children.some((child: any) => child.name === 'pip'))
console.log('scanned', scanned.result.scan.places.map((place: any) => `${place.id}=${place.bytes}`).join(' '))

// A request sealed by anyone else, a replayed one and a stale one do nothing.
const stranger = await sessionKey((await newKeyPair()).privateKey, machine.agentKey, machine.id)
app.send(JSON.stringify({ type: 'request', id: 'x1', machineId: machine.id, kind: 'scan', sealed: await seal(stranger, 'request', 'x1', { op: { op: 'scan' }, at: Date.now() }) }))
await assert.rejects(next((m) => m.type === 'response' && m.id === 'x1', 3000))
// A clean dressed up as a scan, so a lapsed plan would let it through, is dropped by the agent.
const sneaky = { op: { op: 'trash', paths: [join(home, '.cache', 'pip')], confirmCritical: false }, at: Date.now() }
app.send(JSON.stringify({ type: 'request', id: 'x2', machineId: machine.id, kind: 'scan', sealed: await seal(session, 'request', 'x2', sneaky) }))
await assert.rejects(next((m) => m.type === 'response' && m.id === 'x2', 3000))
const replay = await ask('s1', { op: 'scan' })
assert.equal(replay.ok, false)
const stale = await ask('old', { op: 'scan' }, Date.now() - 60 * 60 * 1000)
assert.equal(stale.ok, false)
console.log('refused a stranger’s request, a replay and a stale request')

const pip = join(home, '.cache', 'pip')
const trashed = await ask('t1', { op: 'trash', paths: [pip, join(home, '.ssh'), join(home, '.cache')], confirmCritical: true })
assert.deepEqual(trashed.result.outcomes.map((outcome: any) => outcome.ok), [true, false, false])
assert.equal(existsSync(pip), false)
assert.equal(existsSync(join(home, '.local', 'share', 'Trash', 'files', 'pip')), true)
console.log('moved to Trash, refused .ssh and .cache')

// The agent reports its free space in clear, with no scan, and whether a schedule is set.
const reported = await next((m) => m.type === 'machines' && m.machines[0]?.freeBytes != null)
assert.equal(typeof reported.machines[0].totalBytes, 'number')
assert.equal(reported.machines[0].scheduled, false)

// Something new for the scheduled run to take, which no one confirmed: only safe things qualify.
await mkdir(join(home, '.cache', 'yarn'), { recursive: true })
await writeFile(join(home, '.cache', 'yarn', 'blob'), randomBytes(50_000))

// A bad rule is refused by the agent; a good one is kept and reported.
const badRule = { op: { op: 'schedule', rule: { weekly: false, belowGb: null } }, at: Date.now() }
app.send(JSON.stringify({ type: 'request', id: 'c0', machineId: machine.id, kind: 'schedule', sealed: await seal(session, 'request', 'c0', badRule) }))
await assert.rejects(next((m) => m.type === 'response' && m.id === 'c0', 3000))
const set = await ask('c1', { op: 'schedule', rule: { weekly: true, belowGb: null } })
assert.deepEqual(set.result.cleanup.rule, { weekly: true, belowGb: null })
await next((m) => m.type === 'machines' && m.machines[0]?.scheduled === true)
console.log('free space reported; schedule set')

// The first weekly run comes a minute after connecting. The relay must say yes before it moves anything.
let runs: any[] = []
for (let tries = 0; tries < 20 && runs.length === 0; tries++) {
  await new Promise((ok) => setTimeout(ok, 5000))
  runs = (await ask(`c${tries + 2}`, { op: 'cleanup' })).result.cleanup.runs
}
assert.equal(runs.length, 1, 'a scheduled run happened')
assert.equal(runs[0].reason, 'weekly')
assert.equal(runs[0].skipped, undefined, 'the relay allowed it')
assert.equal(runs[0].moved, 1)
assert.equal(existsSync(join(home, '.cache', 'yarn')), false)
assert.equal(existsSync(join(home, 'Downloads', 'old.iso')), true, 'Downloads is never scheduled')
console.log('scheduled cleanup ran:', runs[0].moved, 'moved')

app.send(JSON.stringify({ type: 'forget', machineId: machine.id }))
await next((m) => m.type === 'machines' && m.machines.length === 0)
const code_ = await new Promise((ok) => agent.on('exit', ok))
assert.equal(code_, 0)
assert.equal(existsSync(join(home, '.config', 'spaera-agent')), false, 'everything the agent kept is gone')
console.log('forgotten; agent exited and removed its pairing')

// Offline machines answer at once.
app.send(JSON.stringify({ type: 'request', id: 'x', machineId: machine.id, kind: 'scan', sealed: await seal(session, 'request', 'x', { op: { op: 'scan' }, at: Date.now() }) }))
assert.equal((await next((m) => m.type === 'response' && m.id === 'x')).error, 'This machine is offline.')

// An agent refuses a pairing whose app key has no valid proof, and gives the machine back.
app.send(JSON.stringify({ type: 'pair', appKey: keys.publicKey, appProof: await prove(newPairingKey(), 'app', keys.publicKey) }))
const forged = await next((m) => m.type === 'pairing')
const refused = spawn(process.execPath, [AGENT, 'pair', forged.code, '--key', pairingKey, '--relay', RELAY, '--name', 'forged', '--foreground'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
let refusal = ''
refused.stderr.on('data', (data) => (refusal += data))
assert.equal(await new Promise((ok) => refused.on('exit', ok)), 1)
assert.match(refusal, /did not come from your Spaera/)
await next((m) => m.type === 'machines' && m.machines.length === 0)
console.log('refused a forged app key')

// Taking the licence off this Mac falls back to the trial; adding it on another Mac moves it there.
app.send(JSON.stringify({ type: 'release' }))
assert.equal((await next((m) => m.type === 'plan')).plan.tier, 'trial')
app.send(JSON.stringify({ type: 'licence', key: 'STOW-TEST-OK-AB12' }))
assert.equal((await next((m) => m.type === 'plan')).plan.tier, 'plus')
const other = new WebSocket(RELAY.replace(/^http/, 'ws') + '/v1/app', [PROTOCOL, `auth.${randomBytes(32).toString('base64url')}`])
const otherPlans: any[] = []
other.addEventListener('message', (event) => {
  const message = JSON.parse(String(event.data))
  if (message.type === 'plan') otherPlans.push(message.plan)
})
await new Promise((ok) => other.addEventListener('open', ok))
other.send(JSON.stringify({ type: 'licence', key: 'STOW-TEST-OK-AB12' }))
while (otherPlans.length < 2) await new Promise((ok) => setTimeout(ok, 100))
assert.equal(otherPlans[1].tier, 'plus')
other.close()
app.send(JSON.stringify({ type: 'hello' }))
const movedAway = (await next((m) => m.type === 'plan')).plan
assert.deepEqual([movedAway.licence.status, movedAway.state], ['moved', 'grace'])
console.log('licence released, re-added and moved to another Mac')

app.close()
console.log('relay end-to-end passed')
