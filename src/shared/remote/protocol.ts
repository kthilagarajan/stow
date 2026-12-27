// The messages that pass between the Spaera app, the relay and a machine's agent.
// The relay only routes them; the agent decides what may move to its Bin (see guard.ts).
// Requests and answers are sealed end to end (see seal.ts), so the relay cannot read them.

import type { Verdict } from '../types'
import type { Plan } from './plan'
import type { CleanupRule, CleanupState } from './schedule'

export const PROTOCOL = 'stow.v2'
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
  // The agent's public key and its proof under the pairing key. The app trusts the key only after
  // checking the proof, and then pins it, so the relay cannot slip in a machine or a key of its own.
  agentKey: string | null
  agentProof: string | null
  // What the agent last reported about its disk, a few times an hour, without a scan.
  freeBytes: number | null
  totalBytes: number | null
  reportedAt: number | null
  // Whether a scheduled cleanup is set on that machine.
  scheduled: boolean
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
  // Scheduled cleanup: read the rule and recent runs, or set the rule (null turns it off).
  | { op: 'cleanup' }
  | { op: 'schedule'; rule: CleanupRule | null }

export type RemoteResult =
  | { op: 'scan'; scan: RemoteScan }
  | { op: 'trash'; outcomes: TrashOutcome[] }
  | { op: 'cleanup'; cleanup: CleanupState }
  | { op: 'schedule'; cleanup: CleanupState }

// What the plan has to allow for each kind of request.
export const KIND_NEEDS: Record<RemoteOp['op'], 'scan' | 'clean'> = { scan: 'scan', cleanup: 'scan', trash: 'clean', schedule: 'clean' }

// What a sealed request and a sealed answer hold. `at` lets the agent refuse an old request replayed.
export interface SealedRequest {
  op: RemoteOp
  at: number
}
export type SealedResponse = { ok: true; result: RemoteResult } | { ok: false; error: string }

// The agent's pairing claim (POST /v1/claim) and the relay's answer.
export interface ClaimRequest {
  code: string
  os: RemoteOs
  name: string
  agentVersion: string
  agentKey: string
  agentProof: string
}
export interface ClaimResponse {
  machineId: string
  token: string
  appKey: string
  appProof: string
}

// App → relay
export type AppMessage =
  | { type: 'hello' }
  // The app's public key and its proof under the pairing key, handed to the agent that claims the code.
  | { type: 'pair'; appKey: string; appProof: string }
  | { type: 'forget'; machineId: string }
  | { type: 'rename'; machineId: string; name: string }
  // `kind` repeats the sealed op's name in the clear, so the relay can apply the plan (a lapsed plan
  // may still scan) without reading the request. The agent refuses a request whose kind does not match.
  | { type: 'request'; id: string; machineId: string; kind: RemoteOp['op']; sealed: string }
  // Spaera Plus: start the trial, add a licence key, or take the licence off this Mac.
  | { type: 'trial' }
  | { type: 'licence'; key: string }
  | { type: 'release' }

// Relay → app
export type RelayToApp =
  | { type: 'machines'; machines: RemoteMachine[] }
  | { type: 'pairing'; code: string; expiresAt: number }
  // From the agent, sealed.
  | { type: 'response'; id: string; machineId: string; sealed: string }
  // From the relay itself, such as when the machine is offline.
  | { type: 'response'; id: string; machineId: string; error: string }
  | { type: 'plan'; plan: Plan }
  // `plan` marks a refusal because of the plan, so the app can point to Spaera Plus.
  | { type: 'error'; error: string; code?: 'plan' | 'licence' }

// Relay → agent
export type RelayToAgent =
  | { type: 'request'; id: string; kind: RemoteOp['op']; sealed: string }
  | { type: 'forgotten' }
  // The answer to `may-clean`: whether the plan lets a scheduled cleanup run now.
  | { type: 'may-clean'; id: string; ok: boolean }

// Agent → relay
export type AgentMessage =
  | { type: 'hello'; name: string; os: RemoteOs; agentVersion: string }
  | { type: 'response'; id: string; sealed: string }
  // Free space, sent in the clear a few times an hour so the app can show every machine and warn of low space.
  | { type: 'status'; freeBytes: number | null; totalBytes: number | null; scheduled: boolean }
  // Asked before a scheduled cleanup, so it stops when Spaera Plus has ended.
  | { type: 'may-clean'; id: string }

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

// Sealed scans are base64, about a third larger than the JSON inside.
export const MAX_MESSAGE_BYTES = 4_000_000
export const MAX_TRASH_PATHS = 200
