// End-to-end check against a running relay (`npm run dev`) and the built agent (`npm run build` in agent/).
// Pairs a fake machine whose home is a temporary folder, scans it, moves one cache to its Bin, then forgets it.
//
//   RELAY=http://127.0.0.1:8787 node test/e2e.mjs

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const RELAY = process.env.RELAY ?? 'http://127.0.0.1:8787'
const AGENT = resolve(import.meta.dirname, '../../agent/dist/stow-agent.mjs')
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
const app = new WebSocket(RELAY.replace(/^http/, 'ws') + '/v1/app', ['stow.v1', `auth.${key}`])
const inbox = []
const waiters = []
app.addEventListener('message', (event) => {
  const message = JSON.parse(event.data)
  inbox.push(message)
  for (const waiter of [...waiters]) if (waiter.test(message)) waiters.splice(waiters.indexOf(waiter), 1) && waiter.resolve(message)
})
function next(test, ms = 15_000) {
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
assert.equal(app.protocol, 'stow.v1')
assert.deepEqual((await next((m) => m.type === 'machines')).machines, [])

// A wrong key gets nothing back but its own empty account.
const bad = await fetch(`${RELAY}/v1/claim`, { method: 'POST', body: JSON.stringify({ code: 'AAA-AAA', os: 'linux' }) })
assert.equal(bad.status, 404)

app.send(JSON.stringify({ type: 'pair' }))
const { code } = await next((m) => m.type === 'pairing')
console.log('pairing code', code)

const agent = spawn(process.execPath, [AGENT, 'pair', code, '--relay', RELAY, '--name', 'test-box', '--foreground'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
agent.stdout.on('data', (data) => process.stdout.write(`  agent: ${data}`))
agent.stderr.on('data', (data) => process.stdout.write(`  agent!: ${data}`))

const online = await next((m) => m.type === 'machines' && m.machines.some((machine) => machine.online))
// The code works once.
const again = await fetch(`${RELAY}/v1/claim`, { method: 'POST', body: JSON.stringify({ code, os: 'linux' }) })
assert.equal(again.status, 404)
const machine = online.machines[0]
assert.equal(machine.name, 'test-box')
assert.equal(machine.os, 'linux')
assert.equal('secretHash' in machine, false)
console.log('online', machine.id)

// Trash before a scan is refused: nothing was offered yet.
app.send(JSON.stringify({ type: 'request', id: 't0', machineId: machine.id, request: { op: 'trash', paths: [join(home, '.cache', 'pip')], confirmCritical: false } }))
const early = await next((m) => m.type === 'response' && m.id === 't0')
assert.equal(early.result.outcomes[0].ok, false)

app.send(JSON.stringify({ type: 'request', id: 's1', machineId: machine.id, request: { op: 'scan' } }))
const scanned = await next((m) => m.type === 'response' && m.id === 's1', 60_000)
assert.equal(scanned.ok, true)
const cache = scanned.result.scan.places.find((place) => place.id === 'cache')
assert.ok(cache.children.some((child) => child.name === 'pip'))
console.log('scanned', scanned.result.scan.places.map((place) => `${place.id}=${place.bytes}`).join(' '))

const pip = join(home, '.cache', 'pip')
app.send(JSON.stringify({ type: 'request', id: 't1', machineId: machine.id, request: { op: 'trash', paths: [pip, join(home, '.ssh'), join(home, '.cache')], confirmCritical: true } }))
const trashed = await next((m) => m.type === 'response' && m.id === 't1')
assert.deepEqual(trashed.result.outcomes.map((outcome) => outcome.ok), [true, false, false])
assert.equal(existsSync(pip), false)
assert.equal(existsSync(join(home, '.local', 'share', 'Trash', 'files', 'pip')), true)
console.log('moved to Trash, refused .ssh and .cache')

app.send(JSON.stringify({ type: 'forget', machineId: machine.id }))
await next((m) => m.type === 'machines' && m.machines.length === 0)
const code_ = await new Promise((ok) => agent.on('exit', ok))
assert.equal(code_, 0)
assert.equal(existsSync(join(home, '.config', 'stow-agent', 'config.json')), false)
console.log('forgotten; agent exited and removed its pairing')

// Offline machines answer at once.
app.send(JSON.stringify({ type: 'request', id: 'x', machineId: machine.id, request: { op: 'scan' } }))
assert.equal((await next((m) => m.type === 'response' && m.id === 'x')).error, 'This machine is offline.')

app.close()
console.log('relay end-to-end passed')
