import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AUTH_PREFIX,
  PROTOCOL,
  formatPairingCode,
  type AppMessage,
  type RelayToApp,
  type RemoteMachine,
  type RemoteScan,
  type TrashOutcome
} from '@shared/remote/protocol'
import { RELAY_URL } from '@/lib/remote'

const KEY = 'stow.remote.key'

export type RelayLink = 'idle' | 'connecting' | 'connected' | 'unreachable'

export interface MachineView {
  scan: RemoteScan | null
  scanning: boolean
  // Paths being moved to that machine's Bin right now.
  moving: string[]
  error: string | null
}

export interface Pairing {
  code: string
  expiresAt: number
}

const EMPTY: MachineView = { scan: null, scanning: false, moving: [], error: null }

// The key that names this Mac's account on the relay. Whoever has it can see and clean the paired
// machines, so it stays in this window's storage and only ever goes to the relay.
function accountKey(): string {
  try {
    const saved = localStorage.getItem(KEY)
    if (saved && /^[A-Za-z0-9_-]{43}$/.test(saved)) return saved
  } catch {
    // Storage is unavailable; a fresh key works until the window closes.
  }
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  const key = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  try {
    localStorage.setItem(KEY, key)
  } catch {
    // As above.
  }
  return key
}

let counter = 0
const nextId = () => `${Date.now().toString(36)}-${(counter++).toString(36)}`

// The Machines screen's connection to the relay: the paired machines, a pairing code while one is
// showing, and each machine's last scan. Connects only once `active` turns on.
export function useRemote(active: boolean) {
  const [link, setLink] = useState<RelayLink>('idle')
  const [machines, setMachines] = useState<RemoteMachine[] | null>(null)
  const [pairing, setPairing] = useState<Pairing | null>(null)
  const [views, setViews] = useState<Record<string, MachineView>>({})
  const [notice, setNotice] = useState<string | null>(null)
  const socket = useRef<WebSocket | null>(null)
  const pending = useRef(new Map<string, { machineId: string; op: 'scan' | 'trash'; paths?: string[] }>())

  const patch = useCallback((machineId: string, change: (view: MachineView) => Partial<MachineView>) => {
    setViews((current) => {
      const view = current[machineId] ?? EMPTY
      return { ...current, [machineId]: { ...view, ...change(view) } }
    })
  }, [])

  useEffect(() => {
    if (!active || !RELAY_URL) return
    let stopped = false
    let retry: ReturnType<typeof setTimeout> | undefined
    let backoff = 1000

    function onMessage(message: RelayToApp): void {
      if (message.type === 'machines') setMachines(message.machines)
      else if (message.type === 'pairing') setPairing({ code: formatPairingCode(message.code), expiresAt: message.expiresAt })
      else if (message.type === 'error') setNotice(message.error)
      else if (message.type === 'response') {
        const request = pending.current.get(message.id)
        if (!request) return
        pending.current.delete(message.id)
        if (!message.ok) {
          patch(request.machineId, (view) => ({
            error: message.error,
            scanning: request.op === 'scan' ? false : view.scanning,
            moving: view.moving.filter((path) => !request.paths?.includes(path))
          }))
          return
        }
        const result = message.result
        if (result.op === 'scan') {
          patch(request.machineId, () => ({ scan: result.scan, scanning: false, error: null }))
        } else {
          patch(request.machineId, (view) => ({ ...afterTrash(view, result.outcomes), moving: view.moving.filter((path) => !request.paths?.includes(path)) }))
        }
      }
    }

    function connect(): void {
      setLink('connecting')
      const url = new URL('/v1/app', RELAY_URL)
      url.protocol = url.protocol === 'http:' ? 'ws:' : 'wss:'
      const ws = new WebSocket(url, [PROTOCOL, `${AUTH_PREFIX}${accountKey()}`])
      socket.current = ws
      ws.onopen = () => {
        backoff = 1000
        setLink('connected')
      }
      ws.onmessage = (event) => {
        try {
          onMessage(JSON.parse(String(event.data)) as RelayToApp)
        } catch {
          // Ignore what does not parse.
        }
      }
      ws.onclose = () => {
        socket.current = null
        // Requests in flight will never be answered on this connection.
        for (const [id, request] of pending.current) {
          pending.current.delete(id)
          patch(request.machineId, (view) => ({ scanning: false, moving: [], error: view.error ?? 'The connection dropped. Try again.' }))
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
  }, [active, patch])

  const send = useCallback((message: AppMessage): boolean => {
    const ws = socket.current
    if (!ws || ws.readyState !== WebSocket.OPEN) return false
    ws.send(JSON.stringify(message))
    return true
  }, [])

  const scan = useCallback(
    (machineId: string) => {
      const id = nextId()
      pending.current.set(id, { machineId, op: 'scan' })
      patch(machineId, () => ({ scanning: true, error: null }))
      if (!send({ type: 'request', id, machineId, request: { op: 'scan' } })) {
        pending.current.delete(id)
        patch(machineId, () => ({ scanning: false, error: 'Stow is not connected to the relay.' }))
      }
    },
    [patch, send]
  )

  const trash = useCallback(
    (machineId: string, paths: string[], confirmCritical: boolean) => {
      const id = nextId()
      pending.current.set(id, { machineId, op: 'trash', paths })
      patch(machineId, (view) => ({ moving: [...view.moving, ...paths], error: null }))
      if (!send({ type: 'request', id, machineId, request: { op: 'trash', paths, confirmCritical } })) {
        pending.current.delete(id)
        patch(machineId, (view) => ({ moving: view.moving.filter((path) => !paths.includes(path)), error: 'Stow is not connected to the relay.' }))
      }
    },
    [patch, send]
  )

  return {
    configured: Boolean(RELAY_URL),
    link,
    machines,
    pairing,
    notice,
    views,
    view: (machineId: string | null): MachineView => (machineId ? (views[machineId] ?? EMPTY) : EMPTY),
    pair: () => {
      setPairing(null)
      send({ type: 'pair' })
    },
    closePairing: () => setPairing(null),
    forget: (machineId: string) => {
      send({ type: 'forget', machineId })
      setViews(({ [machineId]: _gone, ...rest }) => rest)
    },
    rename: (machineId: string, name: string) => send({ type: 'rename', machineId, name }),
    scan,
    trash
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
