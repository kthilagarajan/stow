// stow-agent: lets Stow on another computer scan and clean this one.
//
//   npx stow-agent pair 7KQ-M4X --relay https://…   pair with the code Stow shows, then run in the background
//   npx stow-agent start | stop | status | unpair

import { spawn } from 'node:child_process'
import { openSync, statSync, truncateSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { formatPairingCode, normalizePairingCode } from '../../src/shared/remote/protocol'
import { runAgent } from './agent'
import { currentOs } from './catalog'
import { configDir, paths, readConfig, removeConfig, writeConfig } from './config'
import { AGENT_VERSION } from './version'

const HELP = `stow-agent ${AGENT_VERSION}: lets Stow scan and clean this machine from another computer.

  stow-agent pair <code> --relay <url> [--name <name>]   Pair with the code Stow shows, then start
  stow-agent start [--foreground]                        Run in the background (or in this terminal)
  stow-agent stop                                        Stop the background agent
  stow-agent status                                      Show whether it is paired and running
  stow-agent unpair                                      Stop, and forget the pairing on both sides

Nothing is deleted from here on its own. Stow asks before anything moves, and it goes to this
machine's Bin, where you can put it back.`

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
  const os = currentOs(process.platform) ?? fail('Stow agent runs on macOS, Windows and Linux.')
  const code = normalizePairingCode(args[0] ?? '') ?? fail('Give the six-character code Stow shows, like 7KQ-M4X.')
  const relay = flag(args, 'relay') ?? process.env.STOW_RELAY ?? fail('Give the relay address with --relay. Stow shows the full command.')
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
  const response = await fetch(new URL('/v1/claim', relayUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, name, os, agentVersion: AGENT_VERSION })
  }).catch((error: Error) => fail(`Could not reach the relay: ${error.message}`))
  const body = (await response.json().catch(() => ({}))) as { token?: string; machineId?: string; error?: string }
  if (!response.ok || !body.token || !body.machineId) fail(body.error ?? `The relay said no (${response.status}).`)
  await stop(true)
  await writeConfig({ relay: relayUrl.origin, machineId: body.machineId, token: body.token, name })
  console.log(`Paired “${name}” with code ${formatPairingCode(code)}. Pick it from the machine switcher at the top right of Stow.`)
  await start(args.includes('--foreground'))
}

async function start(foreground: boolean): Promise<void> {
  const config = (await readConfig()) ?? fail('This machine is not paired. In Stow, open the machine switcher at the top right and pick Pair a machine.')
  const os = currentOs(process.platform) ?? fail('Stow agent runs on macOS, Windows and Linux.')
  if (foreground) {
    await writeFile(paths.pid(), String(process.pid))
    const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`)
    runAgent({
      config,
      os,
      log,
      onForgotten: async () => {
        log('Stow forgot this machine, so the pairing is removed here too.')
        await removeConfig()
        await rm(paths.pid(), { force: true })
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
  await mkdir(configDir(), { recursive: true })
  try {
    if (statSync(paths.log()).size > 1_000_000) truncateSync(paths.log(), 0)
  } catch {
    // No log yet.
  }
  const out = openSync(paths.log(), 'a')
  const child = spawn(process.execPath, [process.argv[1]!, 'start', '--foreground'], { detached: true, stdio: ['ignore', out, out], windowsHide: true })
  child.unref()
  console.log(`Running in the background (process ${child.pid}). Log: ${paths.log()}`)
}

async function stop(quiet = false): Promise<void> {
  const pid = await runningPid()
  if (pid) process.kill(pid)
  await rm(paths.pid(), { force: true })
  if (!quiet) console.log(pid ? 'Stopped.' : 'Not running.')
}

async function status(): Promise<void> {
  const config = await readConfig()
  const pid = await runningPid()
  if (!config) return console.log('Not paired.')
  console.log(`Paired as “${config.name}” with ${new URL(config.relay).host}.`)
  console.log(pid ? `Running (process ${pid}).` : 'Not running. Start it with: npx stow-agent start')
}

async function unpair(): Promise<void> {
  const config = await readConfig()
  await stop(true)
  if (config) {
    await fetch(new URL('/v1/agent', config.relay), { method: 'DELETE', headers: { authorization: `Bearer ${config.token}` } }).catch(() => null)
    await removeConfig()
  }
  console.log(config ? 'Unpaired. Stow no longer lists this machine.' : 'Not paired.')
}

const [command = 'start', ...rest] = process.argv.slice(2)
const commands: Record<string, () => Promise<void>> = {
  pair: () => pair(rest),
  start: () => start(rest.includes('--foreground')),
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
