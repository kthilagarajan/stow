// The messages that pass between the Stow app, the relay and a machine's agent.
// The relay only routes them; the agent decides what may move to its Bin (see guard.ts).

import type { Verdict } from '../types'

export const PROTOCOL = 'stow.v1'
// The credential rides in a second WebSocket subprotocol, so it never appears in a URL or a log line.
export const AUTH_PREFIX = 'auth.'

export type RemoteOs = 'mac' | 'windows' | 'linux'

export interface RemoteMachine {
  id: string
  name: string
  os: RemoteOs
  // The agent's own version, so the app can say when it is out of date.
  agentVersion: string
  pairedAt: number
  // When the agent was last connected. Equal to now while it is online.
  lastSeen: number
  online: boolean
}

export interface RemoteEntry {
  name: string
  path: string
  bytes: number
  kind: 'file' | 'folder'
}

export interface RemotePlace {
  id: string
  title: string
  path: string
  bytes: number
  verdict: Verdict
  summary: string
  // Whether the place itself, or only the things inside it, may go to the Bin.
  trashable: boolean
  childrenTrashable: boolean
  // The largest things inside, when the place is worth opening.
  children: RemoteEntry[]
  // Measuring stopped early (too many files, or no permission), so the size is a floor.
  partial: boolean
}

export interface RemoteScan {
  scannedAt: number
  home: string
  os: RemoteOs
  places: RemotePlace[]
  freeBytes: number | null
  totalBytes: number | null
}

export interface TrashOutcome {
  path: string
  ok: boolean
  error?: string
  bytes?: number
}

export type RemoteOp =
  | { op: 'scan' }
  | { op: 'trash'; paths: string[]; confirmCritical: boolean }

export type RemoteResult = { op: 'scan'; scan: RemoteScan } | { op: 'trash'; outcomes: TrashOutcome[] }

// App → relay
export type AppMessage =
  | { type: 'hello' }
  | { type: 'pair' }
  | { type: 'forget'; machineId: string }
  | { type: 'rename'; machineId: string; name: string }
  | { type: 'request'; id: string; machineId: string; request: RemoteOp }

// Relay → app
export type RelayToApp =
  | { type: 'machines'; machines: RemoteMachine[] }
  | { type: 'pairing'; code: string; expiresAt: number }
  | { type: 'response'; id: string; machineId: string; ok: true; result: RemoteResult }
  | { type: 'response'; id: string; machineId: string; ok: false; error: string }
  | { type: 'error'; error: string }

// Relay → agent
export type RelayToAgent = { type: 'request'; id: string; request: RemoteOp } | { type: 'forgotten' }

// Agent → relay
export type AgentMessage =
  | { type: 'hello'; name: string; os: RemoteOs; agentVersion: string }
  | { type: 'response'; id: string; ok: true; result: RemoteResult }
  | { type: 'response'; id: string; ok: false; error: string }

// Pairing codes look like 7KQ-M4X: short enough to type, and only good for ten minutes and one machine.
export const PAIRING_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
export const PAIRING_TTL_MS = 10 * 60 * 1000

export function normalizePairingCode(input: string): string | null {
  const code = input.toUpperCase().replace(/[\s-]/g, '')
  if (code.length !== 6) return null
  for (const char of code) if (!PAIRING_ALPHABET.includes(char)) return null
  return code
}

export function formatPairingCode(code: string): string {
  return `${code.slice(0, 3)}-${code.slice(3)}`
}

export const MAX_MESSAGE_BYTES = 1_000_000
export const MAX_TRASH_PATHS = 200
