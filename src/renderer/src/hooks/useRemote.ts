import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AUTH_PREFIX,
  PAIRING_TTL_MS,
  PROTOCOL,
  formatPairingCode,
  type AppMessage,
  type RelayToApp,
  type RemoteMachine,
  type RemoteOp,
  type RemoteScan,
  type SealedRequest,
  type SealedResponse,
  type TrashOutcome
} from '@shared/remote/protocol'
import type { Plan } from '@shared/remote/plan'
import type { CleanupRule, CleanupState } from '@shared/remote/schedule'
import { checkProof, newPairingKey, prove, seal, sessionKey, unseal } from '@shared/remote/seal'
import { RELAY_URL } from '@/lib/remote'
import { loadVault, saveVault, type RemoteVault } from '@/lib/vault'

export type RelayLink = 'idle' | 'connecting' | 'connected' | 'unreachable'

export interface MachineView {
  scan: RemoteScan | null
  scanning: boolean
  // Paths being moved to that machine's Bin right now.
  moving: string[]
  error: string | null
  // Scheduled cleanup on that machine, once asked for, and whether a change is on its way.
  cleanup: CleanupState | null
  savingCleanup: boolean
}

export interface Pairing {
  code: string
  // The one-time pairing key in the command; it never goes to the relay.
  key: string
  expiresAt: number
}

const EMPTY: MachineView = { scan: null, scanning: false, moving: [], error: null, cleanup: null, savingCleanup: false }
const UNREADABLE = 'Spaera could not read the answer from this machine. Forget it and pair it again.'

// Splits what the relay lists into machines this Mac trusts (their key was proven with a pairing key
// it made, or matches the key pinned then) and the rest, which get no requests.
async function sortMachines(
  listed: RemoteMachine[],
  vault: RemoteVault,
  pairingKeys: string[]
): Promise<{ trusted: RemoteMachine[]; unverified: RemoteMachine[]; changed: boolean }> {
  const trusted: RemoteMachine[] = []
  const unverified: RemoteMachine[] = []
  let changed = false
  for (const machine of listed) {
    const pinned = vault.trusted[machine.id]
    if (pinned) {
      ;(pinned === machine.agentKey ? trusted : unverified).push(machine)
      continue
    }
    let proven = false
    if (machine.agentKey && machine.agentProof) {
      for (const key of pairingKeys) {
        if (await checkProof(key, 'agent', machine.agentKey, machine.agentProof)) {
          proven = true
          break
        }
      }
    }
    if (proven && machine.agentKey) {
      vault.trusted[machine.id] = machine.agentKey
      changed = true
      trusted.push(machine)
    } else {
      unverified.push(machine)
    }
  }
  // Machines the relay no longer lists were forgotten.
  for (const id of Object.keys(vault.trusted)) {
    if (!listed.some((machine) => machine.id === id)) {
      delete vault.trusted[id]
      changed = true
    }
  }
  return { trusted, unverified, changed }
}

let counter = 0
const nextId = () => `${Date.now().toString(36)}-${(counter++).toString(36)}`

// The Machines screen's connection to the relay: the paired machines, a pairing code while one is
// showing, and each machine's last scan. Connects only once `active` turns on.
export function useRemote(active: boolean) {
  const [link, setLink] = useState<RelayLink>('idle')
  const [vault, setVault] = useState<RemoteVault | null>(null)
  const [machines, setMachines] = useState<RemoteMachine[] | null>(null)
  const [unverified, setUnverified] = useState<RemoteMachine[]>([])
  const [plan, setPlan] = useState<Plan | null>(null)
  // The last refusal of a licence key or trial, shown beside the Spaera Plus controls until the next try.
  const [planError, setPlanError] = useState<string | null>(null)
  const [planBusy, setPlanBusy] = useState(false)
  const [pairing, setPairing] = useState<Pairing | null>(null)
  const [views, setViews] = useState<Record<string, MachineView>>({})
  const [notice, setNotice] = useState<string | null>(null)
  const socket = useRef<WebSocket | null>(null)
  const pending = useRef(new Map<string, { machineId: string; op: RemoteOp['op']; paths?: string[] }>())
  // Pairing keys made in this session, newest last, with when they stop being useful.
  const pairingKeys = useRef<{ key: string; until: number }[]>([])
  const sessions = useRef(new Map<string, Promise<CryptoKey>>())
  const machinesRef = useRef<RemoteMachine[]>([])

  useEffect(() => {
    if (!active || !RELAY_URL || vault) return
    let cancelled = false
    loadVault()
      .then((loaded) => !cancelled && setVault(loaded))
      .catch((error: Error) => !cancelled && setNotice(error.message || 'Spaera could not read its Machines keys from the Keychain.'))
    return () => {
      cancelled = true
    }
  }, [active, vault])

  const keyFor = useCallback(
    (machine: RemoteMachine): Promise<CryptoKey> | null => {
      if (!vault || !machine.agentKey || vault.trusted[machine.id] !== machine.agentKey) return null
      const cacheKey = `${machine.id}:${machine.agentKey}`
      let key = sessions.current.get(cacheKey)
      if (!key) {
        key = sessionKey(vault.privateKey, machine.agentKey, machine.id)
        sessions.current.set(cacheKey, key)
      }
      return key
    },
    [vault]
  )

  const patch = useCallback((machineId: string, change: (view: MachineView) => Partial<MachineView>) => {
    setViews((current) => {
      const view = current[machineId] ?? EMPTY
      return { ...current, [machineId]: { ...view, ...change(view) } }
    })
  }, [])

  useEffect(() => {
    if (!active || !RELAY_URL || !vault) return
    const account = vault
    let stopped = false
    let retry: ReturnType<typeof setTimeout> | undefined
    let backoff = 1000

    // Machines lists arrive in order and are checked one after another.
    let sorting: Promise<void> = Promise.resolve()

    async function onMessage(message: RelayToApp): Promise<void> {
      if (message.type === 'machines') {
        sorting = sorting.then(async () => {
          const now = Date.now()
          pairingKeys.current = pairingKeys.current.filter((entry) => entry.until > now)
          const sorted = await sortMachines(message.machines, account, pairingKeys.current.map((entry) => entry.key))
          if (sorted.changed) await saveVault(account).catch((error: Error) => setNotice(error.message))
          if (stopped) return
          machinesRef.current = sorted.trusted
          // A machine that went offline will not answer what it was asked.
          for (const [id, request] of pending.current) {
            const machine = sorted.trusted.find((entry) => entry.id === request.machineId)
            if (!machine || machine.online) continue
            pending.current.delete(id)
            patch(machine.id, (view) => ({
              scanning: false,
              moving: [],
              savingCleanup: false,
              error: request.op === 'cleanup' ? view.error : `${machine.name} went offline before it answered. Try again once it is back.`
            }))
          }
          setMachines(sorted.trusted)
          setUnverified(sorted.unverified)
        })
        return
      }
      if (message.type === 'pairing') {
        const latest = pairingKeys.current.at(-1)
        if (latest) setPairing({ code: formatPairingCode(message.code), key: latest.key, expiresAt: message.expiresAt })
      } else if (message.type === 'plan') {
        setPlan(message.plan)
        setPlanBusy(false)
        setPlanError(null)
      } else if (message.type === 'error') {
        if (message.code) {
          setPlanError(message.error)
          setPlanBusy(false)
        } else setNotice(message.error)
      }
      else if (message.type === 'response') {
        const request = pending.current.get(message.id)
        if (!request || request.machineId !== message.machineId) return
        pending.current.delete(message.id)
        const machine = machinesRef.current.find((entry) => entry.id === request.machineId)
        const key = machine ? keyFor(machine) : null
        const answer: SealedResponse | null =
          'error' in message
            ? { ok: false, error: message.error }
            : key
              ? await unseal<SealedResponse>(await key, 'response', message.id, message.sealed)
              : null
        if (!answer || !answer.ok) {
          patch(request.machineId, (view) => ({
            error: answer?.ok === false ? answer.error : UNREADABLE,
            scanning: request.op === 'scan' ? false : view.scanning,
            savingCleanup: request.op === 'schedule' ? false : view.savingCleanup,
            moving: view.moving.filter((path) => !request.paths?.includes(path))
          }))
          return
        }
        const result = answer.result
        if (result.op === 'scan') {
          patch(request.machineId, () => ({ scan: result.scan, scanning: false, error: null }))
        } else if (result.op === 'trash') {
          patch(request.machineId, (view) => ({ ...afterTrash(view, result.outcomes), moving: view.moving.filter((path) => !request.paths?.includes(path)) }))
        } else {
          patch(request.machineId, () => ({ cleanup: result.cleanup, savingCleanup: false }))
        }
      }
    }

    function connect(): void {
      setLink('connecting')
      const url = new URL('/v1/app', RELAY_URL)
      url.protocol = url.protocol === 'http:' ? 'ws:' : 'wss:'
      const ws = new WebSocket(url, [PROTOCOL, `${AUTH_PREFIX}${account.accountKey}`])
      socket.current = ws
      ws.onopen = () => {
        backoff = 1000
        setLink('connected')
      }
      ws.onmessage = (event) => {
        let message: RelayToApp
        try {
          message = JSON.parse(String(event.data)) as RelayToApp
        } catch {
          return
        }
        void onMessage(message)
      }
      ws.onclose = () => {
        socket.current = null
        // Requests in flight will never be answered on this connection.
        for (const [id, request] of pending.current) {
          pending.current.delete(id)
          patch(request.machineId, (view) => ({ scanning: false, moving: [], savingCleanup: false, error: view.error ?? 'The connection dropped. Try again.' }))
        }
        if (stopped) return
        setLink('unreachable')
        retry = setTimeout(connect, backoff)
        backoff = Math.min(backoff * 2, 30_000)
      }
    }

    connect()
    return () => {
      stopped = true
      clearTimeout(retry)
      socket.current?.close()
      setLink('idle')
    }
  }, [active, vault, keyFor, patch])

  const send = useCallback((message: AppMessage): boolean => {
    const ws = socket.current
    if (!ws || ws.readyState !== WebSocket.OPEN) return false
    ws.send(JSON.stringify(message))
    return true
  }, [])

  // Seals the request for that machine alone and sends it. False when it could not be sent.
  const request = useCallback(
    async (id: string, machineId: string, op: RemoteOp): Promise<string | null> => {
      const machine = machinesRef.current.find((entry) => entry.id === machineId)
      const key = machine ? keyFor(machine) : null
      if (!key) return 'Spaera does not trust this machine’s key. Forget it and pair it again.'
      const body: SealedRequest = { op, at: Date.now() }
      const sealed = await seal(await key, 'request', id, body)
      return send({ type: 'request', id, machineId, kind: op.op, sealed }) ? null : 'Spaera is not connected to the relay.'
    },
    [keyFor, send]
  )

  const scan = useCallback(
    (machineId: string) => {
      const id = nextId()
      pending.current.set(id, { machineId, op: 'scan' })
      patch(machineId, () => ({ scanning: true, error: null }))
      void request(id, machineId, { op: 'scan' }).then((error) => {
        if (!error) return
        pending.current.delete(id)
        patch(machineId, () => ({ scanning: false, error }))
      })
    },
    [patch, request]
  )

  const trash = useCallback(
    (machineId: string, paths: string[], confirmCritical: boolean) => {
      const id = nextId()
      pending.current.set(id, { machineId, op: 'trash', paths })
      patch(machineId, (view) => ({ moving: [...view.moving, ...paths], error: null }))
      void request(id, machineId, { op: 'trash', paths, confirmCritical }).then((error) => {
        if (!error) return
        pending.current.delete(id)
        patch(machineId, (view) => ({ moving: view.moving.filter((path) => !paths.includes(path)), error }))
      })
    },
    [patch, request]
  )

  const loadCleanup = useCallback(
    (machineId: string) => {
      const id = nextId()
      pending.current.set(id, { machineId, op: 'cleanup' })
      void request(id, machineId, { op: 'cleanup' }).then((error) => error && pending.current.delete(id))
    },
    [request]
  )

  const setSchedule = useCallback(
    (machineId: string, rule: CleanupRule | null) => {
      const id = nextId()
      pending.current.set(id, { machineId, op: 'schedule' })
      patch(machineId, () => ({ savingCleanup: true, error: null }))
      void request(id, machineId, { op: 'schedule', rule }).then((error) => {
        if (!error) return
        pending.current.delete(id)
        patch(machineId, () => ({ savingCleanup: false, error }))
      })
    },
    [patch, request]
  )

  const pair = useCallback(async () => {
    setPairing(null)
    if (!vault) return
    const key = newPairingKey()
    // A key stays useful a little past its code, for an agent that claimed it at the last moment.
    pairingKeys.current = [...pairingKeys.current, { key, until: Date.now() + PAIRING_TTL_MS + 5 * 60_000 }]
    send({ type: 'pair', appKey: vault.publicKey, appProof: await prove(key, 'app', vault.publicKey) })
  }, [vault, send])

  const forget = useCallback(
    (machineId: string) => {
      send({ type: 'forget', machineId })
      setViews(({ [machineId]: _gone, ...rest }) => rest)
      if (vault && vault.trusted[machineId]) {
        delete vault.trusted[machineId]
        void saveVault(vault).catch((error: Error) => setNotice(error.message))
      }
    },
    [vault, send]
  )

  return {
    configured: Boolean(RELAY_URL),
    link,
    machines,
    // Machines the relay lists whose key this Mac could not check. They get no requests.
    unverified,
    // Spaera Plus for this Mac, as the relay sees it. Null until the relay says.
    plan,
    planError,
    planBusy,
    startTrial: () => {
      setPlanError(null)
      if (send({ type: 'trial' })) setPlanBusy(true)
    },
    addLicence: (key: string) => {
      setPlanError(null)
      if (send({ type: 'licence', key: key.trim() })) setPlanBusy(true)
    },
    releaseLicence: () => {
      if (send({ type: 'release' })) setPlanBusy(true)
    },
    pairing,
    notice,
    views,
    view: (machineId: string | null): MachineView => (machineId ? (views[machineId] ?? EMPTY) : EMPTY),
    pair: () => void pair(),
    closePairing: () => setPairing(null),
    forget,
    rename: (machineId: string, name: string) => send({ type: 'rename', machineId, name }),
    scan,
    trash,
    loadCleanup,
    setSchedule
  }
}

export type Remote = ReturnType<typeof useRemote>

// Drops what moved from the last scan, so sizes and rows match the machine without scanning again.
function afterTrash(view: MachineView, outcomes: TrashOutcome[]): Partial<MachineView> {
  const moved = new Set(outcomes.filter((outcome) => outcome.ok).map((outcome) => outcome.path))
  const failed = outcomes.filter((outcome) => !outcome.ok)
  const error = failed.length === 0 ? null : failed.length === 1 ? failed[0]!.error ?? 'It did not move.' : `${failed.length} items did not move. ${failed[0]!.error ?? ''}`.trim()
  if (!view.scan || moved.size === 0) return { error }
  const places = view.scan.places
    .filter((place) => !moved.has(place.path))
    .map((place) => {
      const gone = place.children.filter((child) => moved.has(child.path))
      if (gone.length === 0) return place
      const freed = gone.reduce((sum, child) => sum + child.bytes, 0)
      return { ...place, bytes: Math.max(0, place.bytes - freed), children: place.children.filter((child) => !moved.has(child.path)) }
    })
  return { scan: { ...view.scan, places }, error }
}
