// What a machine's agent may move to its Bin. The agent runs this, never the app or the relay:
// the request comes over the network, so the agent trusts nothing in it but the path, and
// only acts on paths its own last scan offered.

import type { Verdict } from '../types'
import { remoteCriticalNote } from './critical'
import type { RemoteOs } from './protocol'

export interface Offer {
  path: string
  verdict: Verdict
  trashable: boolean
}

// Folders under the home folder that are never moved, whatever a scan said. Relative, forward slashes.
const PROTECTED: Record<RemoteOs, { exact: string[]; prefix: string[] }> = {
  mac: {
    exact: ['library', 'library/application support', 'library/developer', 'library/containers', 'library/caches'],
    prefix: [
      'library/keychains',
      'library/preferences',
      'library/mail',
      'library/messages',
      'library/mobile documents',
      'library/accounts',
      'library/cookies',
      'library/photos',
      'library/group containers',
      'library/cloudstorage',
      '.ssh',
      '.gnupg'
    ]
  },
  windows: {
    exact: ['appdata', 'appdata/local', 'appdata/roaming', 'appdata/locallow', 'appdata/local/temp', 'downloads', 'documents', 'desktop'],
    prefix: ['appdata/roaming/microsoft/credentials', 'appdata/local/microsoft/credentials', 'appdata/roaming/microsoft/protect', 'appdata/roaming/microsoft/systemcertificates', '.ssh', '.gnupg', 'ntuser.dat']
  },
  linux: {
    exact: ['.cache', '.config', '.local', '.local/share', 'downloads', 'documents', 'desktop'],
    prefix: ['.ssh', '.gnupg', '.local/share/keyrings', '.pki', '.password-store']
  }
}

export function sameMachinePath(filePath: string, os: RemoteOs): string {
  const slashed = os === 'windows' ? filePath.replace(/\\/g, '/') : filePath
  const trimmed = slashed.length > 1 ? slashed.replace(/\/+$/, '') : slashed
  // Windows and macOS compare names without case; Linux does not.
  return os === 'linux' ? trimmed : trimmed.toLowerCase()
}

export function relativeToHome(filePath: string, home: string, os: RemoteOs): string | null {
  const path = sameMachinePath(filePath, os)
  const root = sameMachinePath(home, os)
  if (path === root) return ''
  if (!path.startsWith(`${root}/`)) return null
  return path.slice(root.length + 1)
}

export function validRemotePath(filePath: unknown): filePath is string {
  if (typeof filePath !== 'string' || filePath.length === 0 || filePath.length > 4096 || filePath.includes('\0')) return false
  // Never a relative path, and never one that climbs out with "..".
  const absolute = filePath.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(filePath)
  return absolute && !filePath.split(/[\\/]/).some((part) => part === '..' || part === '.')
}

export type Decision = { ok: true } | { ok: false; error: string }

export function remoteTrashDecision(
  filePath: string,
  os: RemoteOs,
  home: string,
  offers: ReadonlyMap<string, Offer>,
  confirmCritical: boolean
): Decision {
  if (!validRemotePath(filePath)) return { ok: false, error: 'That is not a path this machine can use.' }
  const offer = offers.get(sameMachinePath(filePath, os))
  if (!offer) return { ok: false, error: 'The last scan on this machine did not offer that. Scan again first.' }
  if (!offer.trashable || offer.verdict === 'keep' || offer.verdict === 'mandatory') {
    return { ok: false, error: 'Spaera will not move this. It is here to keep.' }
  }
  const relative = relativeToHome(filePath, home, os)
  if (relative === null) return { ok: false, error: 'That is outside the home folder.' }
  if (relative === '') return { ok: false, error: 'That is the home folder.' }
  const lower = relative.toLowerCase()
  const rules = PROTECTED[os]
  if (rules.exact.includes(lower) || rules.prefix.some((prefix) => lower === prefix || lower.startsWith(`${prefix}/`))) {
    return { ok: false, error: 'Spaera will not move that folder.' }
  }
  if (os === 'mac' && (/\.app(\/|$)/.test(lower) || lower.includes('.photoslibrary'))) {
    return { ok: false, error: 'Spaera will not move an app or a photo library.' }
  }
  const note = remoteCriticalNote(filePath, os)
  if (note?.level === 'critical' && !confirmCritical) {
    return { ok: false, error: `${note.title}. Confirm it in Spaera before it moves.` }
  }
  return { ok: true }
}

export function offerKey(filePath: string, os: RemoteOs): string {
  return sameMachinePath(filePath, os)
}
