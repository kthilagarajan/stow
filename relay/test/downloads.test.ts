// Where /download/ leads, before and after the first release in the bucket.
import assert from 'node:assert/strict'
import { downloads } from '../src/downloads'

const bucket = (latest: unknown) => ({ get: async () => (latest ? { json: async () => latest } : null) }) as any
const location = async (latest: unknown) => {
  const response = await downloads(new Request('https://spaera.manymagic.com/download/'), { RELEASES: bucket(latest) }, '/download/')
  assert.equal(response.status, 302)
  return response.headers.get('location')
}

assert.equal(await location(null), 'https://github.com/kthilagarajan/stow/releases/download/v1.4.0/Stow_1.4.0_aarch64.dmg')
assert.equal(await location({ version: '1.5.0', dmg: 'v1.5.0/Spaera_1.5.0_aarch64.dmg' }), '/download/v1.5.0/Spaera_1.5.0_aarch64.dmg')
console.log('downloads ok')
