// Keeps one connection to the relay open, answers Spaera's requests one at a time, and reconnects
// with backoff when the network drops. It only ever does two things: scan the catalog, and move
// to the Bin what its own last scan offered and the guard allows.

import { homedir } from 'node:os'
import { offerKey, remoteTrashDecision, type Offer } from '../../src/shared/remote/guard'
import {
  AUTH_PREFIX,
  MAX_TRASH_PATHS,
  PROTOCOL,
  type AgentMessage,
  type RelayToAgent,
  type RemoteOp,
  type RemoteOs,
  type RemoteResult,
  type SealedRequest,
  type SealedResponse,
  type TrashOutcome
} from '../../src/shared/remote/protocol'
import { ReplayGuard, seal, sessionKey, unseal } from '../../src/shared/remote/seal'
import { cleanupDue, validRule } from '../../src/shared/remote/schedule'
import { diskSpace, publicState, readCleanup, recordRun, runCleanup, writeCleanup } from './cleanup'
import type { AgentConfig } from './config'
import { scan } from './scan'
import { moveToBin } from './trash'
import { AGENT_VERSION } from './version'

const PING_MS = 30_000
const SILENT_MS = 75_000
const MAX_BACKOFF_MS = 60_000
// How often free space is reported, and how often a scheduled cleanup is checked.
const STATUS_MS = 20 * 60 * 1000
const CLEANUP_CHECK_MS = 15 * 60 * 1000
// How long to wait for the relay to say whether the plan allows a scheduled cleanup.
const MAY_CLEAN_MS = 30_000

export interface AgentOptions {
  config: AgentConfig
  os: RemoteOs
  log: (line: string) => void
  // The relay said this machine was forgotten in Spaera.
  onForgotten: () => Promise<void>
}

export function relaySocketUrl(relay: string): string {
  const url = new URL('/v1/agent', relay)
  url.protocol = url.protocol === 'http:' ? 'ws:' : 'wss:'
  return url.toString()
}

export async function runAgent({ config, os, log, onForgotten }: AgentOptions): Promise<void> {
  const home = homedir()
  // Only the Spaera app this machine was paired with can seal a request that opens here.
  const key = await sessionKey(config.privateKey, config.appKey, config.machineId)
  const replays = new ReplayGuard()
  let offers = new Map<string, Offer>()
  let backoff = 1000
  let queue: Promise<void> = Promise.resolve()
  let cleanup = await readCleanup()
  // The open connection, for status reports and asking about the plan.
  let current: { send: (message: AgentMessage) => void } | null = null
  const asking = new Map<string, (ok: boolean) => void>()

  async function report(): Promise<void> {
    current?.send({ type: 'status', ...(await diskSpace(home)), scheduled: cleanup.rule !== null })
  }

  // Whether the relay says the plan allows cleaning now. No connection or no answer means no.
  function mayClean(): Promise<boolean> {
    if (!current) return Promise.resolve(false)
    const id = `mc-${Date.now().toString(36)}`
    return new Promise((resolve) => {
      const timer = setTimeout(() => (asking.delete(id), resolve(false)), MAY_CLEAN_MS)
      asking.set(id, (ok) => (clearTimeout(timer), asking.delete(id), resolve(ok)))
      current?.send({ type: 'may-clean', id })
    })
  }

  async function scheduledRun(): Promise<void> {
    const { freeBytes } = await diskSpace(home)
    const reason = cleanupDue(cleanup.rule, cleanup.lastRunAt, freeBytes, Date.now())
    if (!reason) return
    if (!(await mayClean())) {
      // Try again at the next check; record a skip at most once a day so the list stays readable.
      if (!cleanup.runs[0]?.skipped || Date.now() - cleanup.runs[0].at > 24 * 60 * 60 * 1000) {
        const last = cleanup.lastRunAt
        cleanup = await recordRun(cleanup, { at: Date.now(), reason, moved: 0, failed: 0, freedBytes: 0, skipped: 'Spaera Plus was not active, or the relay could not be reached.' })
        // A skip is not a run: keep the last real one, so the next check tries again.
        cleanup = { ...cleanup, lastRunAt: last }
        await writeCleanup(cleanup)
      }
      return
    }
    cleanup = await recordRun(cleanup, await runCleanup(os, home, reason, log))
    await report()
  }

  setInterval(() => (queue = queue.then(scheduledRun).catch((error: Error) => log(`Scheduled cleanup failed: ${error.message}`))), CLEANUP_CHECK_MS)
  setInterval(() => void report().catch(() => {}), STATUS_MS)

  async function handle(request: RemoteOp): Promise<RemoteResult> {
    if (request.op === 'cleanup') return { op: 'cleanup', cleanup: publicState(cleanup) }
    if (request.op === 'schedule') {
      cleanup = { ...cleanup, rule: request.rule }
      await writeCleanup(cleanup)
      log(request.rule ? 'Scheduled cleanup set.' : 'Scheduled cleanup turned off.')
      void report()
      return { op: 'schedule', cleanup: publicState(cleanup) }
    }
    if (request.op === 'scan') {
      log('Scanning…')
      const outcome = await scan(os, home, { LOCALAPPDATA: process.env.LOCALAPPDATA })
      offers = outcome.offers
      log(`Scan done: ${outcome.scan.places.length} places.`)
      return { op: 'scan', scan: outcome.scan }
    }
    const outcomes: TrashOutcome[] = []
    for (const path of request.paths.slice(0, MAX_TRASH_PATHS)) {
      const decision = remoteTrashDecision(path, os, home, offers, request.confirmCritical)
      if (!decision.ok) {
        outcomes.push({ path, ok: false, error: decision.error })
        continue
      }
      try {
        await moveToBin(path, os, home)
        offers.delete(offerKey(path, os))
        outcomes.push({ path, ok: true })
        log(`Moved to the Bin: ${path}`)
      } catch (error) {
        outcomes.push({ path, ok: false, error: (error as Error).message })
      }
    }
    return { op: 'trash', outcomes }
  }

  function connect(): void {
    const ws = new WebSocket(relaySocketUrl(config.relay), [PROTOCOL, `${AUTH_PREFIX}${config.token}`])
    let lastHeard = Date.now()
    let pinger: ReturnType<typeof setInterval> | undefined

    const send = (message: AgentMessage) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message))
    }

    ws.addEventListener('open', () => {
      backoff = 1000
      lastHeard = Date.now()
      log(`Connected to ${new URL(config.relay).host} as “${config.name}”.`)
      send({ type: 'hello', name: config.name, os, agentVersion: AGENT_VERSION })
      current = { send }
      void report().catch(() => {})
      // A run that came due while offline gets its chance soon after connecting.
      setTimeout(() => (queue = queue.then(scheduledRun).catch(() => {})), 60_000)
      pinger = setInterval(() => {
        if (Date.now() - lastHeard > SILENT_MS) return ws.close(4000, 'No answer from the relay.')
        ws.send('ping')
      }, PING_MS)
    })

    ws.addEventListener('message', (event) => {
      lastHeard = Date.now()
      if (event.data === 'pong' || typeof event.data !== 'string') return
      let message: RelayToAgent
      try {
        message = JSON.parse(event.data)
      } catch {
        return
      }
      if (message.type === 'may-clean') {
        asking.get(message.id)?.(message.ok === true)
        return
      }
      if (message.type === 'forgotten') {
        log('This machine was forgotten in Spaera.')
        return
      }
      if (message.type !== 'request' || typeof message.id !== 'string' || message.id.length > 64) return
      const { id, sealed, kind } = message
      const answer = async (response: SealedResponse) => send({ type: 'response', id, sealed: await seal(key, 'response', id, response) })
      queue = queue.then(async () => {
        const request = await unseal<SealedRequest>(key, 'request', id, sealed)
        // Anything that does not open with this pairing's key is dropped without an answer.
        if (!request || !validOp(request.op)) return log('Ignored a request that was not sealed by the paired Spaera.')
        // The relay lets a lapsed plan scan but not clean, going by the kind it can see; it must match.
        if (request.op.op !== kind) return log('Ignored a request whose kind did not match what was sealed.')
        if (!replays.accept(id, request.at)) {
          await answer({ ok: false, error: 'This request is too old or was already answered. Check the clock on both machines.' })
          return
        }
        try {
          await answer({ ok: true, result: await handle(request.op) })
        } catch (error) {
          await answer({ ok: false, error: (error as Error).message || 'The agent could not do that.' })
        }
      })
    })

    ws.addEventListener('close', (event) => {
      clearInterval(pinger)
      current = null
      if (event.code === 4401) {
        void onForgotten()
        return
      }
      const wait = backoff + Math.floor(Math.random() * 1000)
      backoff = Math.min(backoff * 2, MAX_BACKOFF_MS)
      log(`Disconnected (${event.code}). Trying again in ${Math.round(wait / 1000)}s.`)
      setTimeout(connect, wait)
    })

    // A close event always follows an error, and reconnecting happens there.
    ws.addEventListener('error', () => {})
  }

  connect()
}

function validOp(op: unknown): op is RemoteOp {
  if (!op || typeof op !== 'object') return false
  const value = op as Record<string, unknown>
  if (value.op === 'scan' || value.op === 'cleanup') return true
  if (value.op === 'schedule') return value.rule === null || validRule(value.rule) !== null
  return (
    value.op === 'trash' &&
    Array.isArray(value.paths) &&
    value.paths.length > 0 &&
    value.paths.length <= MAX_TRASH_PATHS &&
    value.paths.every((path) => typeof path === 'string' && path.length > 0 && path.length <= 4096) &&
    typeof value.confirmCritical === 'boolean'
  )
}
