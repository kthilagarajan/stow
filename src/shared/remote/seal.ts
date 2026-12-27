// End-to-end sealing between the Spaera app and each paired machine's agent. The relay passes sealed
// messages on but cannot read them: paths, sizes and what to move stay between the two ends.
//
// Pairing. The app makes a one-time pairing key and puts it in the command it shows; it never goes to
// the relay. Each side proves its public key with an HMAC under that key, so a relay that swapped
// either public key would be caught by the other side.
//
// After pairing. Both ends derive the same AES-GCM key from ECDH (P-256) and HKDF, bound to the
// machine's id, and seal every request and answer with the direction and request id as associated
// data, so a sealed answer cannot be passed off as a request or as the answer to another request.
//
// Only Web Crypto is used, so the same code runs in the app's window, in Node (the agent) and in tests.

const subtle = crypto.subtle
const encoder = new TextEncoder()
const decoder = new TextDecoder()
// A copy, so the bytes are typed as backed by a plain ArrayBuffer in every runtime's typings.
const utf8 = (text: string): Uint8Array<ArrayBuffer> => new Uint8Array(encoder.encode(text))

// 16 random bytes: the one-time pairing key in the command Spaera shows.
export const PAIRING_KEY = /^[A-Za-z0-9_-]{22}$/
// An uncompressed P-256 point (65 bytes).
export const PUBLIC_KEY = /^[A-Za-z0-9_-]{87}$/
// An HMAC-SHA-256 (32 bytes).
export const PROOF = /^[A-Za-z0-9_-]{43}$/
export const SEALED = /^[A-Za-z0-9_-]{24,}$/

// A request older than this, or one seen already, is refused, so the relay cannot replay one later.
export const MAX_REQUEST_AGE_MS = 10 * 60 * 1000

export type PairingRole = 'app' | 'agent'
export type SealDirection = 'request' | 'response'

export interface KeyPair {
  // Raw public key, base64url.
  publicKey: string
  // PKCS #8 private key, base64url. Stays on its machine (the Keychain on a Mac, a 0600 file elsewhere).
  privateKey: string
}

export function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  // In slices, so a large scan does not overflow the argument list.
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(length))
}

export function newPairingKey(): string {
  return toBase64Url(randomBytes(16))
}

export async function newKeyPair(): Promise<KeyPair> {
  const pair = (await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair
  const publicKey = new Uint8Array((await subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer)
  const privateKey = new Uint8Array((await subtle.exportKey('pkcs8', pair.privateKey)) as ArrayBuffer)
  return { publicKey: toBase64Url(publicKey), privateKey: toBase64Url(privateKey) }
}

async function pairingHmac(pairingKey: string): Promise<CryptoKey> {
  return subtle.importKey('raw', fromBase64Url(pairingKey), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}

function proofMessage(role: PairingRole, publicKey: string): Uint8Array<ArrayBuffer> {
  return utf8(`stow pairing|${role}|${publicKey}`)
}

// Proves that whoever holds the pairing key chose this public key for this role.
export async function prove(pairingKey: string, role: PairingRole, publicKey: string): Promise<string> {
  const signature = await subtle.sign('HMAC', await pairingHmac(pairingKey), proofMessage(role, publicKey))
  return toBase64Url(new Uint8Array(signature))
}

export async function checkProof(pairingKey: string, role: PairingRole, publicKey: string, proof: string): Promise<boolean> {
  if (!PAIRING_KEY.test(pairingKey) || !PUBLIC_KEY.test(publicKey) || !PROOF.test(proof)) return false
  try {
    return await subtle.verify('HMAC', await pairingHmac(pairingKey), fromBase64Url(proof), proofMessage(role, publicKey))
  } catch {
    return false
  }
}

// The key both ends of one pairing share. The app passes its private key and the machine's public key;
// the agent passes its private key and the app's.
export async function sessionKey(privateKey: string, peerPublicKey: string, machineId: string): Promise<CryptoKey> {
  const own = await subtle.importKey('pkcs8', fromBase64Url(privateKey), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])
  const peer = await subtle.importKey('raw', fromBase64Url(peerPublicKey), { name: 'ECDH', namedCurve: 'P-256' }, false, [])
  // Cast because the Workers typings spell this field differently from the runtime.
  const ecdh = { name: 'ECDH', public: peer } as unknown as Parameters<typeof subtle.deriveBits>[0]
  const shared = await subtle.deriveBits(ecdh, own, 256)
  const material = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey'])
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: utf8('stow seal v1'), info: utf8(`machine|${machineId}`) },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  )
}

function associated(direction: SealDirection, id: string): Uint8Array<ArrayBuffer> {
  return utf8(`stow seal|${direction}|${id}`)
}

export async function seal(key: CryptoKey, direction: SealDirection, id: string, value: unknown): Promise<string> {
  const iv = randomBytes(12)
  const plain = utf8(JSON.stringify(value))
  const sealed = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: associated(direction, id) }, key, plain))
  const out = new Uint8Array(iv.length + sealed.length)
  out.set(iv)
  out.set(sealed, iv.length)
  return toBase64Url(out)
}

// The value, or null when it was not sealed with this key for this direction and id.
export async function unseal<T>(key: CryptoKey, direction: SealDirection, id: string, sealed: string): Promise<T | null> {
  if (typeof sealed !== 'string' || !SEALED.test(sealed)) return null
  try {
    const bytes = fromBase64Url(sealed)
    const plain = await subtle.decrypt(
      { name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData: associated(direction, id) },
      key,
      bytes.subarray(12)
    )
    return JSON.parse(decoder.decode(plain)) as T
  } catch {
    return null
  }
}

// Remembers the request ids an agent has answered recently and refuses stale or repeated ones.
export class ReplayGuard {
  private seen = new Map<string, number>()

  constructor(private maxAgeMs = MAX_REQUEST_AGE_MS) {}

  accept(id: string, at: number, now = Date.now()): boolean {
    for (const [seenId, when] of this.seen) if (when < now - 2 * this.maxAgeMs) this.seen.delete(seenId)
    if (!Number.isFinite(at) || Math.abs(now - at) > this.maxAgeMs) return false
    if (this.seen.has(id)) return false
    this.seen.set(id, now)
    return true
  }
}
