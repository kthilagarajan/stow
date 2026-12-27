// The Spaera relay: a meeting point for the Spaera app and the agents on paired machines.
// It routes messages and keeps the list of machines with their online status. It never
// decides what is deleted; each agent checks every request against its own last scan.
// Requests and answers are sealed between the app and the agent, so the relay cannot read them.

import { DurableObject } from 'cloudflare:workers'
import {
  AUTH_PREFIX,
  MAX_MESSAGE_BYTES,
  PAIRING_ALPHABET,
  PAIRING_TTL_MS,
  PROTOCOL,
  normalizePairingCode,
  type AgentMessage,
  type AppMessage,
  type RelayToAgent,
  type RelayToApp,
  KIND_NEEDS,
  type ClaimResponse,
  type RemoteMachine,
  type RemoteOs
} from '../../src/shared/remote/protocol'
import { PROOF, PUBLIC_KEY, SEALED } from '../../src/shared/remote/seal'
import { TRIAL_MS, canClean, planFor, refusal, type LicenceFacts, type Plan } from '../../src/shared/remote/plan'
import { billingOn, provider, type BillingEnv } from './billing'
import { downloads, type DownloadsEnv } from './downloads'

interface Env extends BillingEnv, DownloadsEnv {
  // The website (site/dist), served for every path the relay and downloads do not answer.
  ASSETS?: Fetcher
  ACCOUNTS: DurableObjectNamespace<Account>
  CODES: DurableObjectNamespace<PairingCode>
  SEATS: DurableObjectNamespace<LicenceSeat>
  CLAIMS?: RateLimit
  LICENCE_TRIES?: RateLimit
}

// Which licence this account holds: the seat object's name, and the key's last characters.
interface HeldLicence {
  seat: string
  hint: string
}

interface MachineRecord {
  id: string
  name: string
  os: RemoteOs
  agentVersion: string
  pairedAt: number
  lastSeen: number
  secretHash: string
  agentKey: string
  agentProof: string
  freeBytes?: number | null
  totalBytes?: number | null
  reportedAt?: number | null
  scheduled?: boolean
}

interface PendingCode {
  account: string
  appKey: string
  appProof: string
  expiresAt: number
}

type Attachment = { role: 'app' } | { role: 'agent'; machineId: string }

// 32 random bytes in base64url: the app's key and each machine's secret.
const SECRET = /^[A-Za-z0-9_-]{43}$/
const MACHINE_ID = /^[A-Za-z0-9_-]{16}$/
const ACCOUNT = /^[0-9a-f]{64}$/
const OS_VALUES: RemoteOs[] = ['mac', 'windows', 'linux']
const MAX_MACHINES = 25
// How long the Account trusts what a licence seat said before asking again.
const PLAN_TTL_MS = 5 * 60 * 1000
// How long a seat trusts the billing provider before checking the key again.
const LICENCE_CHECK_MS = 12 * 60 * 60 * 1000
const LICENCE_KEY = /^[A-Za-z0-9-]{8,128}$/
// An agent pings every 30 seconds; the relay answers without waking. Silence this long means it is gone.
const STALE_MS = 100_000
const SWEEP_MS = 60_000

// The site's address before the rename. Its pages moved; connections under /v1/ still work there.
const OLD_HOST = 'stow.manymagic.com'
const NEW_ORIGIN = 'https://spaera.manymagic.com'

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    try {
      if (url.hostname === OLD_HOST && !url.pathname.startsWith('/v1/')) return Response.redirect(NEW_ORIGIN + url.pathname + url.search, 301)
      if (url.pathname === '/download' || url.pathname.startsWith('/download/')) return await downloads(request, env, url.pathname)
      if (!url.pathname.startsWith('/v1/')) {
        if (env.ASSETS) return await env.ASSETS.fetch(request)
        if (url.pathname === '/') return new Response('Spaera relay\n', { headers: { 'content-type': 'text/plain' } })
        return json({ error: 'Not found.' }, 404)
      }
      if (url.pathname === '/v1/app') return await appSocket(request, env)
      if (url.pathname === '/v1/agent' && request.method === 'DELETE') return await leave(request, env)
      if (url.pathname === '/v1/agent') return await agentSocket(request, env)
      if (url.pathname === '/v1/claim' && request.method === 'POST') return await claim(request, env)
      return json({ error: 'Not found.' }, 404)
    } catch (error) {
      console.error(error)
      return json({ error: 'The relay could not do that.' }, 500)
    }
  }
}

async function appSocket(request: Request, env: Env): Promise<Response> {
  if (request.headers.get('upgrade') !== 'websocket') return json({ error: 'Expected a WebSocket.' }, 426)
  const key = socketCredential(request)
  if (!key || !SECRET.test(key)) return json({ error: 'Missing or malformed key.' }, 401)
  const account = await sha256(`account:${key}`)
  return env.ACCOUNTS.get(env.ACCOUNTS.idFromName(account)).fetch(forward(request, { role: 'app', account }))
}

async function agentSocket(request: Request, env: Env): Promise<Response> {
  if (request.headers.get('upgrade') !== 'websocket') return json({ error: 'Expected a WebSocket.' }, 426)
  const token = parseToken(socketCredential(request))
  if (!token) return json({ error: 'Missing or malformed token.' }, 401)
  const stub = env.ACCOUNTS.get(env.ACCOUNTS.idFromName(token.account))
  return stub.fetch(forward(request, { role: 'agent', account: token.account, machine: token.machineId, secret: await sha256(token.secret) }))
}

async function claim(request: Request, env: Env): Promise<Response> {
  if (env.CLAIMS) {
    const { success } = await env.CLAIMS.limit({ key: request.headers.get('cf-connecting-ip') ?? 'unknown' })
    if (!success) return json({ error: 'Too many tries. Wait a minute and try again.' }, 429)
  }
  const body = await readJson(request, 4096)
  const code = typeof body?.code === 'string' ? normalizePairingCode(body.code) : null
  const os = OS_VALUES.find((value) => value === body?.os)
  if (!code || !os) return json({ error: 'Send a pairing code and the machine’s system.' }, 400)
  const agentKey = typeof body?.agentKey === 'string' && PUBLIC_KEY.test(body.agentKey) ? body.agentKey : null
  const agentProof = typeof body?.agentProof === 'string' && PROOF.test(body.agentProof) ? body.agentProof : null
  if (!agentKey || !agentProof) return json({ error: 'This agent is too old to pair. Run the newest one with npx spaera-agent@latest.' }, 400)
  const pending = await env.CODES.get(env.CODES.idFromName(`code:${code}`)).take()
  if (!pending) return json({ error: 'That code is not valid or has expired. Make a new one in Spaera.' }, 404)
  const name = cleanName(body?.name) ?? 'Unnamed machine'
  const agentVersion = cleanVersion(body?.agentVersion)
  const stub = env.ACCOUNTS.get(env.ACCOUNTS.idFromName(pending.account))
  const claimed = await stub.claim({ name, os, agentVersion, agentKey, agentProof })
  if ('error' in claimed) return json({ error: claimed.error }, 409)
  return json({
    machineId: claimed.machineId,
    token: `${pending.account}.${claimed.machineId}.${claimed.secret}`,
    appKey: pending.appKey,
    appProof: pending.appProof
  } satisfies ClaimResponse)
}

async function leave(request: Request, env: Env): Promise<Response> {
  const header = request.headers.get('authorization') ?? ''
  const token = parseToken(header.startsWith('Bearer ') ? header.slice(7) : null)
  if (!token) return json({ error: 'Missing or malformed token.' }, 401)
  const stub = env.ACCOUNTS.get(env.ACCOUNTS.idFromName(token.account))
  const ok = await stub.leave(token.machineId, await sha256(token.secret))
  return ok ? json({ ok: true }) : json({ error: 'Unknown machine.' }, 401)
}

// The Account object behind one Spaera app: its paired machines, the app windows and agents connected now.
export class Account extends DurableObject<Env> {
  private planCache: { plan: Plan; at: number } | null = null

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  async fetch(request: Request): Promise<Response> {
    const protocols = (request.headers.get('sec-websocket-protocol') ?? '').split(',').map((value) => value.trim())
    if (!protocols.includes(PROTOCOL)) return json({ error: `Expected the ${PROTOCOL} protocol.` }, 400)
    const role = request.headers.get('x-stow-role')
    const account = request.headers.get('x-stow-account') ?? ''
    const pair = new WebSocketPair()
    const [client, server] = [pair[0], pair[1]]

    if (role === 'app') {
      await this.ctx.storage.put('account', account)
      this.ctx.acceptWebSocket(server, ['app'])
      server.serializeAttachment({ role: 'app' } satisfies Attachment)
      send(server, { type: 'machines', machines: await this.machines() })
      send(server, { type: 'plan', plan: await this.plan(true) })
    } else if (role === 'agent') {
      const machineId = request.headers.get('x-stow-machine') ?? ''
      const record = await this.record(machineId)
      if (!record || !sameHash(record.secretHash, request.headers.get('x-stow-secret') ?? '')) {
        return json({ error: 'This machine is not paired. Pair it again from Spaera.' }, 401)
      }
      // A second connection from the same machine replaces the first, such as after the network changed.
      for (const old of this.ctx.getWebSockets(`agent:${machineId}`)) safeClose(old, 4000, 'Replaced by a newer connection.')
      this.ctx.acceptWebSocket(server, [`agent:${machineId}`])
      server.serializeAttachment({ role: 'agent', machineId } satisfies Attachment)
      await this.touch(machineId)
      await this.sweepSoon()
    } else {
      return json({ error: 'Unknown role.' }, 400)
    }
    return new Response(null, { status: 101, webSocket: client, headers: { 'sec-websocket-protocol': PROTOCOL } })
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string' || message.length > MAX_MESSAGE_BYTES) return
    let parsed: unknown
    try {
      parsed = JSON.parse(message)
    } catch {
      return
    }
    const attachment = ws.deserializeAttachment() as Attachment | null
    if (attachment?.role === 'app') await this.fromApp(ws, parsed as AppMessage)
    else if (attachment?.role === 'agent') await this.fromAgent(ws, attachment.machineId, parsed as AgentMessage)
  }

  async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    safeClose(ws, code === 1005 || code === 1006 ? 1000 : code, 'Closed.')
    await this.gone(ws)
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.gone(ws)
  }

  // Closes agents that stopped answering pings, so the app does not show them online.
  async alarm(): Promise<void> {
    let changed = false
    const now = Date.now()
    for (const ws of this.ctx.getWebSockets()) {
      const attachment = ws.deserializeAttachment() as Attachment | null
      if (attachment?.role !== 'agent') continue
      const last = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0
      const record = await this.record(attachment.machineId)
      if (Math.max(last, record?.lastSeen ?? 0) < now - STALE_MS) {
        safeClose(ws, 4408, 'No ping for too long.')
        changed = true
      } else if (last > 0 && record) {
        await this.ctx.storage.put(`machine:${record.id}`, { ...record, lastSeen: last })
      }
    }
    if (changed) await this.broadcastMachines()
    if (this.agentSockets().length > 0) await this.ctx.storage.setAlarm(Date.now() + SWEEP_MS)
  }

  async claim(input: { name: string; os: RemoteOs; agentVersion: string; agentKey: string; agentProof: string }): Promise<{ machineId: string; secret: string } | { error: string }> {
    const existing = await this.ctx.storage.list({ prefix: 'machine:' })
    if (existing.size >= MAX_MACHINES) return { error: `Spaera can pair up to ${MAX_MACHINES} machines. Forget one first.` }
    // Checked again here: two codes made at once could otherwise pass the limit.
    const refused = refusal(await this.plan(), 'pair', existing.size)
    if (refused) return { error: refused }
    const machineId = randomToken(12)
    const secret = randomToken(32)
    const record: MachineRecord = { id: machineId, ...input, pairedAt: Date.now(), lastSeen: 0, secretHash: await sha256(secret) }
    await this.ctx.storage.put(`machine:${machineId}`, record)
    await this.broadcastMachines()
    return { machineId, secret }
  }

  async leave(machineId: string, secretHash: string): Promise<boolean> {
    const record = await this.record(machineId)
    if (!record || !sameHash(record.secretHash, secretHash)) return false
    await this.forget(machineId)
    return true
  }

  private async fromApp(ws: WebSocket, message: AppMessage): Promise<void> {
    switch (message?.type) {
      case 'hello':
        send(ws, { type: 'machines', machines: await this.machines() })
        send(ws, { type: 'plan', plan: await this.plan(true) })
        return
      case 'trial':
        await this.startTrial(ws)
        return
      case 'licence':
        await this.addLicence(ws, message.key)
        return
      case 'release':
        await this.releaseLicence()
        return
      case 'pair': {
        if (!PUBLIC_KEY.test(String(message.appKey)) || !PROOF.test(String(message.appProof))) {
          send(ws, { type: 'error', error: 'Spaera sent a pairing request the relay does not know.' })
          return
        }
        const refused = refusal(await this.plan(true), 'pair', (await this.ctx.storage.list({ prefix: 'machine:' })).size)
        if (refused) {
          send(ws, { type: 'error', error: refused, code: 'plan' })
          return
        }
        const pairing = await this.newCode(message.appKey, message.appProof)
        send(ws, pairing ?? { type: 'error', error: 'Spaera could not make a pairing code. Try again.' })
        return
      }
      case 'forget':
        if (MACHINE_ID.test(message.machineId)) await this.forget(message.machineId)
        return
      case 'rename': {
        const record = await this.record(message.machineId)
        const name = cleanName(message.name)
        if (!record || !name) return
        await this.ctx.storage.put(`machine:${record.id}`, { ...record, name })
        await this.broadcastMachines()
        return
      }
      case 'request': {
        if (typeof message.id !== 'string' || message.id.length > 64 || !MACHINE_ID.test(message.machineId)) return
        const agent = this.ctx.getWebSockets(`agent:${message.machineId}`)[0]
        const kind = typeof message.kind === 'string' && Object.hasOwn(KIND_NEEDS, message.kind) ? message.kind : null
        const refused = kind && refusal(await this.plan(), KIND_NEEDS[kind])
        if (!kind || typeof message.sealed !== 'string' || !SEALED.test(message.sealed)) {
          send(ws, { type: 'response', id: message.id, machineId: message.machineId, error: 'Spaera sent a request the relay does not know.' })
        } else if (refused) {
          send(ws, { type: 'response', id: message.id, machineId: message.machineId, error: refused })
        } else if (!agent) {
          send(ws, { type: 'response', id: message.id, machineId: message.machineId, error: 'This machine is offline.' })
        } else {
          send(agent, { type: 'request', id: message.id, kind, sealed: message.sealed } satisfies RelayToAgent)
        }
        return
      }
    }
  }

  // Spaera Plus for this account, from its trial and the licence seat it holds. `fresh` skips the cache.
  async plan(fresh = false): Promise<Plan> {
    const now = Date.now()
    if (!fresh && this.planCache && now - this.planCache.at < PLAN_TTL_MS) return this.planCache.plan
    const trialEndsAt = (await this.ctx.storage.get<number>('trialEndsAt')) ?? null
    const held = await this.ctx.storage.get<HeldLicence>('licence')
    const account = (await this.ctx.storage.get<string>('account')) ?? ''
    let licence: LicenceFacts | null = null
    if (held) licence = await this.env.SEATS.get(this.env.SEATS.idFromName(held.seat)).facts(account)
    const plan = planFor({ now, billing: billingOn(this.env), trialEndsAt, licence, maxMachines: MAX_MACHINES })
    this.planCache = { plan, at: now }
    return plan
  }

  private async broadcastPlan(): Promise<void> {
    const plan = await this.plan(true)
    for (const app of this.ctx.getWebSockets('app')) send(app, { type: 'plan', plan })
  }

  private async startTrial(ws: WebSocket): Promise<void> {
    const plan = await this.plan(true)
    if (!plan.trialAvailable || !billingOn(this.env)) {
      send(ws, { type: 'error', error: 'The free trial has been used on this Mac.', code: 'plan' })
      return
    }
    await this.ctx.storage.put('trialEndsAt', Date.now() + TRIAL_MS)
    await this.broadcastPlan()
  }

  private async addLicence(ws: WebSocket, input: unknown): Promise<void> {
    const key = typeof input === 'string' ? input.trim() : ''
    const fail = (error: string) => send(ws, { type: 'error', error, code: 'licence' })
    if (!LICENCE_KEY.test(key)) return fail('That does not look like a licence key. Copy it from your receipt.')
    const account = await this.ctx.storage.get<string>('account')
    if (!account) return fail('Spaera could not add the key. Try again.')
    if (this.env.LICENCE_TRIES) {
      const { success } = await this.env.LICENCE_TRIES.limit({ key: account })
      if (!success) return fail('Too many tries. Wait a minute and try again.')
    }
    try {
      const grant = await provider(this.env).lookup(key)
      if (!grant) return fail('That licence key was not found, or it has ended.')
      const seat = `seat:${grant.id}`
      const claimed = await this.env.SEATS.get(this.env.SEATS.idFromName(seat)).claim(account, key, grant.hint)
      if ('error' in claimed) return fail(claimed.error)
      await this.ctx.storage.put('licence', { seat, hint: grant.hint } satisfies HeldLicence)
    } catch (error) {
      console.error(error)
      return fail('Spaera could not reach the licence service. Try again in a moment.')
    }
    await this.broadcastPlan()
  }

  // Takes the licence off this Mac, so another Mac can use it.
  private async releaseLicence(): Promise<void> {
    const held = await this.ctx.storage.get<HeldLicence>('licence')
    const account = (await this.ctx.storage.get<string>('account')) ?? ''
    if (held) await this.env.SEATS.get(this.env.SEATS.idFromName(held.seat)).release(account)
    await this.ctx.storage.delete('licence')
    await this.broadcastPlan()
  }

  private async fromAgent(ws: WebSocket, machineId: string, message: AgentMessage): Promise<void> {
    if (message?.type === 'status') {
      const record = await this.record(machineId)
      if (!record) return
      const bytes = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value < 1e17 ? Math.round(value) : null)
      const next = { ...record, freeBytes: bytes(message.freeBytes), totalBytes: bytes(message.totalBytes), reportedAt: Date.now(), scheduled: message.scheduled === true }
      await this.ctx.storage.put(`machine:${machineId}`, next)
      await this.broadcastMachines()
      return
    }
    if (message?.type === 'may-clean' && typeof message.id === 'string' && message.id.length <= 64) {
      send(ws, { type: 'may-clean', id: message.id, ok: canClean(await this.plan()) } satisfies RelayToAgent)
      return
    }
    if (message?.type === 'hello') {
      const record = await this.record(machineId)
      const os = OS_VALUES.find((value) => value === message.os)
      if (!record || !os) return
      await this.ctx.storage.put(`machine:${machineId}`, { ...record, os, agentVersion: cleanVersion(message.agentVersion), lastSeen: Date.now() })
      await this.broadcastMachines()
    } else if (message?.type === 'response' && typeof message.id === 'string' && message.id.length <= 64) {
      if (typeof message.sealed !== 'string' || !SEALED.test(message.sealed)) return
      const out: RelayToApp = { type: 'response', id: message.id, machineId, sealed: message.sealed }
      for (const app of this.ctx.getWebSockets('app')) send(app, out)
    }
  }

  private async forget(machineId: string): Promise<void> {
    await this.ctx.storage.delete(`machine:${machineId}`)
    for (const ws of this.ctx.getWebSockets(`agent:${machineId}`)) {
      send(ws, { type: 'forgotten' } satisfies RelayToAgent)
      safeClose(ws, 4401, 'Forgotten in Spaera.')
    }
    await this.broadcastMachines()
  }

  private async newCode(appKey: string, appProof: string): Promise<RelayToApp | null> {
    const account = await this.ctx.storage.get<string>('account')
    if (!account) return null
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = randomCode()
      const expiresAt = Date.now() + PAIRING_TTL_MS
      if (await this.env.CODES.get(this.env.CODES.idFromName(`code:${code}`)).put({ account, appKey, appProof, expiresAt })) {
        return { type: 'pairing', code, expiresAt }
      }
    }
    return null
  }

  private async gone(ws: WebSocket): Promise<void> {
    const attachment = ws.deserializeAttachment() as Attachment | null
    if (attachment?.role !== 'agent') return
    await this.touch(attachment.machineId)
  }

  private async touch(machineId: string): Promise<void> {
    const record = await this.record(machineId)
    if (record) await this.ctx.storage.put(`machine:${machineId}`, { ...record, lastSeen: Date.now() })
    await this.broadcastMachines()
  }

  private async sweepSoon(): Promise<void> {
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + SWEEP_MS)
  }

  private agentSockets(): WebSocket[] {
    return this.ctx.getWebSockets().filter((ws) => (ws.deserializeAttachment() as Attachment | null)?.role === 'agent')
  }

  private async record(machineId: string): Promise<MachineRecord | undefined> {
    if (!MACHINE_ID.test(machineId)) return undefined
    return this.ctx.storage.get<MachineRecord>(`machine:${machineId}`)
  }

  private async machines(): Promise<RemoteMachine[]> {
    const records = await this.ctx.storage.list<MachineRecord>({ prefix: 'machine:' })
    return [...records.values()]
      .map(({ secretHash: _secret, ...record }): RemoteMachine => {
        const online = this.ctx.getWebSockets(`agent:${record.id}`).some((ws) => ws.readyState === WebSocket.OPEN)
        // Machines paired before sealing have no key; the app asks to pair them again.
        return {
          ...record,
          agentKey: record.agentKey ?? null,
          agentProof: record.agentProof ?? null,
          freeBytes: record.freeBytes ?? null,
          totalBytes: record.totalBytes ?? null,
          reportedAt: record.reportedAt ?? null,
          scheduled: record.scheduled ?? false,
          online,
          lastSeen: online ? Date.now() : record.lastSeen
        }
      })
      .sort((a, b) => a.pairedAt - b.pairedAt)
  }

  private async broadcastMachines(): Promise<void> {
    const apps = this.ctx.getWebSockets('app')
    if (apps.length === 0) return
    const message: RelayToApp = { type: 'machines', machines: await this.machines() }
    for (const app of apps) send(app, message)
  }
}

interface SeatState {
  key: string
  activationId: string
  hint: string
  // The account that holds the licence now, or null after it was taken off a Mac.
  holder: string | null
  // Earlier holders and when they lost it, for their grace period.
  movedAt: Record<string, number>
  active: boolean
  endedAt: number | null
  checkedAt: number
}

// One licence, named after the billing provider's id for it. One Mac's account holds it at a time;
// adding the key on another Mac moves it there. It asks the provider again twice a day.
export class LicenceSeat extends DurableObject<Env> {
  async claim(account: string, key: string, hint: string): Promise<{ ok: true } | { error: string }> {
    let seat = await this.ctx.storage.get<SeatState>('seat')
    if (!seat) {
      const activated = await provider(this.env).activate(key)
      if ('error' in activated) return activated
      seat = { key, activationId: activated.activationId, hint, holder: null, movedAt: {}, active: true, endedAt: null, checkedAt: Date.now() }
    }
    if (seat.key !== key) return { error: 'That licence key was not found, or it has ended.' }
    if (seat.holder && seat.holder !== account) seat.movedAt[seat.holder] = Date.now()
    delete seat.movedAt[account]
    seat.holder = account
    await this.ctx.storage.put('seat', seat)
    await this.refresh(seat, true)
    return { ok: true }
  }

  async release(account: string): Promise<void> {
    const seat = await this.ctx.storage.get<SeatState>('seat')
    if (!seat || seat.holder !== account) return
    seat.holder = null
    await this.ctx.storage.put('seat', seat)
  }

  async facts(account: string): Promise<LicenceFacts | null> {
    const seat = await this.ctx.storage.get<SeatState>('seat')
    if (!seat) return null
    await this.refresh(seat)
    if (seat.holder !== account) return { status: 'moved', endedAt: seat.movedAt[account] ?? seat.checkedAt, hint: seat.hint }
    return seat.active ? { status: 'active', endedAt: null, hint: seat.hint } : { status: 'ended', endedAt: seat.endedAt, hint: seat.hint }
  }

  // Asks the provider when the last answer is old. An unreachable provider changes nothing.
  private async refresh(seat: SeatState, force = false): Promise<void> {
    if (!force && Date.now() - seat.checkedAt < LICENCE_CHECK_MS) return
    const granted = await provider(this.env).check(seat.key, seat.activationId)
    if (granted === null) return
    const now = Date.now()
    if (seat.active && !granted) seat.endedAt = now
    if (granted) seat.endedAt = null
    seat.active = granted
    seat.checkedAt = now
    await this.ctx.storage.put('seat', seat)
  }
}

// One pairing code: which account it belongs to and the app's public key, until it is used or ten minutes pass.
export class PairingCode extends DurableObject<Env> {
  async put(pending: PendingCode): Promise<boolean> {
    const current = await this.ctx.storage.get<PendingCode>('code')
    if (current && current.expiresAt > Date.now()) return false
    await this.ctx.storage.put('code', pending)
    await this.ctx.storage.setAlarm(pending.expiresAt)
    return true
  }

  // A code works once: taking it deletes it.
  async take(): Promise<PendingCode | null> {
    const current = await this.ctx.storage.get<PendingCode>('code')
    await this.ctx.storage.deleteAll()
    if (!current || current.expiresAt <= Date.now() || !current.appKey) return null
    return current
  }

  async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll()
  }
}

function socketCredential(request: Request): string | null {
  const protocols = (request.headers.get('sec-websocket-protocol') ?? '').split(',').map((value) => value.trim())
  const auth = protocols.find((value) => value.startsWith(AUTH_PREFIX))
  return auth ? auth.slice(AUTH_PREFIX.length) : null
}

function parseToken(token: string | null): { account: string; machineId: string; secret: string } | null {
  const [account, machineId, secret, ...rest] = (token ?? '').split('.')
  if (rest.length > 0 || !ACCOUNT.test(account ?? '') || !MACHINE_ID.test(machineId ?? '') || !SECRET.test(secret ?? '')) return null
  return { account, machineId, secret }
}

// Rebuilds the request so only the relay sets the x-stow headers the Account object trusts.
function forward(request: Request, fields: Record<string, string>): Request {
  const headers = new Headers()
  for (const name of ['upgrade', 'connection', 'sec-websocket-key', 'sec-websocket-version', 'sec-websocket-extensions']) {
    const value = request.headers.get(name)
    if (value) headers.set(name, value)
  }
  headers.set('sec-websocket-protocol', PROTOCOL)
  for (const [name, value] of Object.entries(fields)) headers.set(`x-stow-${name}`, value)
  return new Request(request.url, { method: 'GET', headers })
}

function cleanName(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const name = value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 64)
  return name || null
}

function cleanVersion(value: unknown): string {
  return typeof value === 'string' && /^[0-9A-Za-z.+-]{1,32}$/.test(value) ? value : 'unknown'
}

async function readJson(request: Request, limit: number): Promise<Record<string, unknown> | null> {
  const text = await request.text()
  if (text.length > limit) return null
  try {
    const value = JSON.parse(text)
    return value && typeof value === 'object' ? value : null
  } catch {
    return null
  }
}

function send(ws: WebSocket, message: RelayToApp | RelayToAgent): void {
  try {
    ws.send(JSON.stringify(message))
  } catch {
    // The socket closed in the meantime; webSocketClose tidies up.
  }
}

function safeClose(ws: WebSocket, code: number, reason: string): void {
  try {
    ws.close(code, reason)
  } catch {
    // Already closed.
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function sameHash(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

function randomToken(bytes: number): string {
  const data = crypto.getRandomValues(new Uint8Array(bytes))
  return btoa(String.fromCharCode(...data)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function randomCode(): string {
  let code = ''
  while (code.length < 6) {
    const [byte] = crypto.getRandomValues(new Uint8Array(1))
    // Drop the top of the byte range so every letter is equally likely.
    if (byte < 248) code += PAIRING_ALPHABET[byte % PAIRING_ALPHABET.length]
  }
  return code
}
