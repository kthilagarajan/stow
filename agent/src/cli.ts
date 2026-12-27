// spaera-agent: lets Spaera on another computer scan and clean this one.
//
//   npx spaera-agent pair 7KQ-M4X --key … --relay https://…   pair with the command Spaera shows; starts now and at every login
//   npx spaera-agent start | stop | status | unpair

import { spawn } from 'node:child_process'
import { appendFileSync, openSync, statSync, truncateSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { formatPairingCode, normalizePairingCode, type ClaimRequest, type ClaimResponse } from '../../src/shared/remote/protocol'
import { PAIRING_KEY, PROOF, PUBLIC_KEY, checkProof, newKeyPair, prove } from '../../src/shared/remote/seal'
import { runAgent } from './agent'
import { currentOs } from './catalog'
import { configDir, paths, readConfig, writeConfig, type AgentConfig } from './config'
import { bundlePath, installBundle, loginItem, serviceProgram } from './login'
import { AGENT_VERSION } from './version'

const HELP = `spaera-agent ${AGENT_VERSION}: lets Spaera scan and clean this machine from another computer.

  spaera-agent pair <code> --key <key> --relay <url> [--name <name>] [--no-login]
                                       Pair with the command Spaera shows, then run now and at every login
  spaera-agent start [--foreground]      Run in the background (or in this terminal)
  spaera-agent stop                      Stop the background agent until you start it or log in again
  spaera-agent status                    Show whether it is paired and running
  spaera-agent unpair                    Stop, remove it from login, and forget the pairing on both sides

Nothing is deleted from here on its own. Spaera asks before anything moves, and it goes to this
machine's Bin, where you can put it back. What Spaera and this agent say to each other is sealed,
so the relay in between cannot read it.`

function flag(args: string[], name: string): string | undefined {
  const index = args.indexOf(`--${name}`)
  return index >= 0 ? args[index + 1] : undefined
}

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

async function runningPid(): Promise<number | null> {
  try {
    const pid = Number((await readFile(paths.pid(), 'utf8')).trim())
    if (!Number.isInteger(pid) || pid <= 0) return null
    process.kill(pid, 0)
    return pid
  } catch {
    return null
  }
}

async function pair(args: string[]): Promise<void> {
  const os = currentOs(process.platform) ?? fail('Spaera agent runs on macOS, Windows and Linux.')
  const code = normalizePairingCode(args[0] ?? '') ?? fail('Give the six-character code Spaera shows, like 7KQ-M4X.')
  const pairingKey = flag(args, 'key') ?? fail('Give the pairing key with --key. Copy the whole command Spaera shows.')
  if (!PAIRING_KEY.test(pairingKey)) fail('The pairing key is not complete. Copy the whole command Spaera shows.')
  const relay = flag(args, 'relay') ?? process.env.SPAERA_RELAY ?? fail('Give the relay address with --relay. Spaera shows the full command.')
  let relayUrl: URL
  try {
    relayUrl = new URL(relay)
  } catch {
    fail('The relay address is not a URL.')
  }
  if (relayUrl.protocol !== 'https:' && !(relayUrl.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(relayUrl.hostname))) {
    fail('The relay must use https.')
  }
  const name = (flag(args, 'name') ?? hostname()).slice(0, 64)
  const keys = await newKeyPair()
  const claim: ClaimRequest = { code, name, os, agentVersion: AGENT_VERSION, agentKey: keys.publicKey, agentProof: await prove(pairingKey, 'agent', keys.publicKey) }
  const response = await fetch(new URL('/v1/claim', relayUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(claim)
  }).catch((error: Error) => fail(`Could not reach the relay: ${error.message}`))
  const body = (await response.json().catch(() => ({}))) as Partial<ClaimResponse> & { error?: string }
  if (!response.ok || !body.token || !body.machineId) fail(body.error ?? `The relay said no (${response.status}).`)
  // The app's key must carry a proof made with the same pairing key, or someone other than your Spaera answered.
  const appKey = typeof body.appKey === 'string' && PUBLIC_KEY.test(body.appKey) ? body.appKey : ''
  const appProof = typeof body.appProof === 'string' && PROOF.test(body.appProof) ? body.appProof : ''
  if (!(await checkProof(pairingKey, 'app', appKey, appProof))) {
    await leave(relayUrl.origin, body.token)
    fail('The relay’s answer did not come from your Spaera, so this machine was not paired. Make a new code in Spaera and try again.')
  }
  await stop(true)
  const config: AgentConfig = { relay: relayUrl.origin, machineId: body.machineId, token: body.token, name, privateKey: keys.privateKey, publicKey: keys.publicKey, appKey }
  await writeConfig(config)
  console.log(`Paired “${name}” with code ${formatPairingCode(code)}. Pick it from the machine switcher at the top right of Spaera.`)
  if (args.includes('--foreground')) return start(true, false)
  if (!args.includes('--no-login')) await addLoginItem()
  await start(false, false)
}

// Starts the agent at every login from a copy of this file. Says so, or says why it could not.
async function addLoginItem(): Promise<void> {
  const item = loginItem()
  if (!item) {
    console.log('This system has no per-user login service Spaera agent can use, so start it again after a restart: npx spaera-agent start')
    return
  }
  const bundle = await installBundle(process.argv[1])
  if (!bundle) {
    console.log('Running from source, so it is not added to login.')
    return
  }
  try {
    await item.install(serviceProgram(bundle))
    console.log('It starts by itself at every login.')
    if (item.kind === 'systemd') {
      console.log('On a server nobody logs in to, also run: loginctl enable-linger $USER')
    }
  } catch (error) {
    console.log(`Could not add it to login (${(error as Error).message}). Start it again after a restart: npx spaera-agent start`)
  }
}

function logLine(line: string): string {
  return `${new Date().toISOString()} ${line}`
}

// As a login service, the agent writes its own log, trimmed when it passes 1 MB.
function serviceLog(line: string): void {
  try {
    if (statSync(paths.log()).size > 1_000_000) truncateSync(paths.log(), 0)
  } catch {
    // No log yet.
  }
  appendFileSync(paths.log(), `${logLine(line)}\n`, { mode: 0o600 })
}

async function start(foreground: boolean, service: boolean): Promise<void> {
  const config = (await readConfig()) ?? fail('This machine is not paired. In Spaera, open Settings › Machines and pick Pair a machine.')
  const os = currentOs(process.platform) ?? fail('Spaera agent runs on macOS, Windows and Linux.')
  if (foreground || service) {
    await mkdir(configDir(), { recursive: true })
    await writeFile(paths.pid(), String(process.pid), { mode: 0o600 })
    const log = service ? serviceLog : (line: string) => console.log(logLine(line))
    await runAgent({
      config,
      os,
      log,
      onForgotten: async () => {
        log('Spaera forgot this machine, so the pairing is removed here too.')
        await loginItem()?.forgetSelf()
        await rm(configDir(), { recursive: true, force: true })
        process.exit(0)
      }
    })
    return
  }
  const pid = await runningPid()
  if (pid) {
    console.log(`Already running (process ${pid}).`)
    return
  }
  const item = loginItem()
  if (item?.installed() && item.kind !== 'startup') {
    item.start()
    console.log(`Running in the background. Log: ${paths.log()}`)
    return
  }
  await mkdir(configDir(), { recursive: true })
  const out = openSync(paths.log(), 'a', 0o600)
  const bundle = item?.installed() ? bundlePath() : process.argv[1]!
  const child = spawn(process.execPath, [bundle, 'start', '--service'], { detached: true, stdio: ['ignore', out, out], windowsHide: true })
  child.unref()
  console.log(`Running in the background (process ${child.pid}). Log: ${paths.log()}`)
}

async function stop(quiet = false): Promise<void> {
  loginItem()?.stop()
  const pid = await runningPid()
  if (pid) process.kill(pid)
  await rm(paths.pid(), { force: true })
  if (quiet) return
  if (!pid) console.log('Not running.')
  else console.log(loginItem()?.installed() ? 'Stopped. It starts again at the next login; run unpair to stop that.' : 'Stopped.')
}

async function status(): Promise<void> {
  const config = await readConfig()
  const pid = await runningPid()
  if (!config) return console.log('Not paired.')
  console.log(`Paired as “${config.name}” with ${new URL(config.relay).host}.`)
  console.log(pid ? `Running (process ${pid}).` : 'Not running. Start it with: npx spaera-agent start')
  const item = loginItem()
  console.log(item?.installed() ? `Starts at login (${item.path}).` : 'Does not start at login.')
}

async function leave(relay: string, token: string): Promise<void> {
  await fetch(new URL('/v1/agent', relay), { method: 'DELETE', headers: { authorization: `Bearer ${token}` } }).catch(() => null)
}

async function unpair(): Promise<void> {
  const config = await readConfig()
  await stop(true)
  await loginItem()?.remove()
  if (config) await leave(config.relay, config.token)
  // Everything the agent kept goes: the pairing, its copy of itself, the log and the cleanup history.
  await rm(configDir(), { recursive: true, force: true })
  console.log(config ? 'Unpaired. Spaera no longer lists this machine, and it no longer starts at login.' : 'Not paired.')
}

const [command = 'start', ...rest] = process.argv.slice(2)
const commands: Record<string, () => Promise<void>> = {
  pair: () => pair(rest),
  start: () => start(rest.includes('--foreground'), rest.includes('--service')),
  stop: () => stop(),
  status,
  unpair
}
const run = commands[command]
if (!run) {
  console.log(HELP)
  process.exit(command === 'help' || command === '--help' || command === '-h' ? 0 : 1)
}
await run()
