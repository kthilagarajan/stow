import type { RemoteEntry, RemoteMachine, RemotePlace } from '@shared/remote/protocol'
import type { Verdict } from '@shared/types'

// Where the Machines screen is: which machine is open, which of its places, and the row picked.
export interface RemoteFocus {
  machineId: string | null
  placeId: string | null
  picked: string | null
}

export const NO_FOCUS: RemoteFocus = { machineId: null, placeId: null, picked: null }

export interface RemoteTarget {
  machine: RemoteMachine
  path: string
  title: string
  bytes: number
  verdict: Verdict
  summary: string
  trashable: boolean
  kind: 'place' | RemoteEntry['kind']
}

export function placeTarget(machine: RemoteMachine, place: RemotePlace): RemoteTarget {
  return { machine, path: place.path, title: place.title, bytes: place.bytes, verdict: place.verdict, summary: place.summary, trashable: place.trashable, kind: 'place' }
}

export function entryTarget(machine: RemoteMachine, place: RemotePlace, entry: RemoteEntry): RemoteTarget {
  return {
    machine,
    path: entry.path,
    title: entry.name,
    bytes: entry.bytes,
    verdict: place.verdict,
    summary: entry.kind === 'file' ? `A file in ${place.title}.` : `A folder in ${place.title}. ${place.summary}`,
    trashable: place.childrenTrashable,
    kind: entry.kind
  }
}

// The agent has the last word; this is only whether to offer it.
export function canMove(target: RemoteTarget): boolean {
  return target.trashable && (target.verdict === 'clear' || target.verdict === 'optional')
}

// What the last scan says could go to that machine's Bin: the places and the rows inside them that may move.
export function clearable(places: RemotePlace[]): number {
  return places.reduce((sum, place) => {
    if (place.verdict !== 'clear') return sum
    if (place.trashable) return sum + place.bytes
    if (place.childrenTrashable) return sum + place.children.reduce((inner, child) => inner + child.bytes, 0)
    return sum
  }, 0)
}
