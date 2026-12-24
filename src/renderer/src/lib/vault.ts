import { newKeyPair } from '@shared/remote/seal'

// Machines: what this Mac keeps to reach its paired machines. Whoever holds it could see and clean
// them, so it lives in the login Keychain (Rust's vault.rs) and only the account key goes to the relay.
export interface RemoteVault {
  // Names this Mac's account on the relay. The relay only stores a hash of it.
  accountKey: string
  // This Mac's sealing key pair.
  publicKey: string
  privateKey: string
  // The public key each paired machine proved at pairing, by machine id. Requests go only to these.
  trusted: Record<string, string>
}

// Where the key lived before it moved to the Keychain.
const OLD_KEY = 'stow.remote.key'
// Only for a window without the Keychain commands, such as the page served by Vite on its own.
const FALLBACK = 'stow.remote.vault'
const ACCOUNT_KEY = /^[A-Za-z0-9_-]{43}$/

function randomKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function parse(text: string | null): RemoteVault | null {
  if (!text) return null
  try {
    const value = JSON.parse(text) as Partial<RemoteVault>
    if (typeof value.accountKey !== 'string' || !ACCOUNT_KEY.test(value.accountKey)) return null
    if (typeof value.publicKey !== 'string' || typeof value.privateKey !== 'string') return null
    const trusted = value.trusted && typeof value.trusted === 'object' ? value.trusted : {}
    return { accountKey: value.accountKey, publicKey: value.publicKey, privateKey: value.privateKey, trusted: { ...trusted } }
  } catch {
    return null
  }
}

const keychain = () => (typeof window.stow?.remoteVault === 'function' ? window.stow : null)

export async function saveVault(vault: RemoteVault): Promise<void> {
  const text = JSON.stringify(vault)
  const stow = keychain()
  if (stow) return stow.setRemoteVault(text)
  localStorage.setItem(FALLBACK, text)
}

// Reads the vault, or makes one: keeping the account key an earlier version left in the window's
// storage, so paired machines stay listed, and then removing it from there.
export async function loadVault(): Promise<RemoteVault> {
  const stow = keychain()
  const saved = parse(stow ? await stow.remoteVault() : localStorage.getItem(FALLBACK))
  if (saved) return saved
  let accountKey = randomKey()
  try {
    const old = localStorage.getItem(OLD_KEY)
    if (old && ACCOUNT_KEY.test(old)) accountKey = old
  } catch {
    // No window storage; a fresh key it is.
  }
  const vault: RemoteVault = { accountKey, ...(await newKeyPair()), trusted: {} }
  await saveVault(vault)
  try {
    localStorage.removeItem(OLD_KEY)
  } catch {
    // As above.
  }
  return vault
}
