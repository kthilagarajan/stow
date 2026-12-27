import type { RemoteMachine, RemoteOs } from '@shared/remote/protocol'
import { BIN } from '@/lib/bin'
import { formatDate } from '@/lib/format'

// Machines is behind a build flag. Without VITE_STOW_REMOTE=1 the header keeps its plain disk pill, no
// machine switcher or remote screen renders, and the app never opens a connection to a relay.
export const REMOTE_ENABLED = import.meta.env.VITE_STOW_REMOTE === '1'
export const RELAY_URL = (import.meta.env.VITE_STOW_RELAY_URL as string | undefined)?.replace(/\/+$/, '') ?? ''

export const OS_LABEL: Record<RemoteOs, string> = { mac: 'Mac', windows: 'Windows', linux: 'Linux' }

export function binFor(os: RemoteOs): string {
  if (os === 'windows') return 'Recycle Bin'
  if (os === 'linux') return 'Trash'
  return BIN
}

export function statusLine(machine: RemoteMachine): string {
  if (machine.online) return `Online · ${OS_LABEL[machine.os]}`
  if (!machine.lastSeen) return `Waiting for it to connect · ${OS_LABEL[machine.os]}`
  return `Offline · last seen ${formatDate(machine.lastSeen).replace(/^Today/, 'today').replace(/^Yesterday/, 'yesterday')}`
}

export function pairCommand(code: string, key: string): string {
  return `npx spaera-agent pair ${code} --key ${key} --relay ${RELAY_URL}`
}
