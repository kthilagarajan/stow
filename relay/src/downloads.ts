// The installers, served from the stow-releases R2 bucket. The release workflow uploads each version
// under v<version>/ and then rewrites latest.json, so /download/ always leads to the newest disk image.
//
//   /download/              redirect to the newest disk image
//   /download/latest.json   { version, dmg, zip, publishedAt }
//   /download/v1.5.0/Spaera_1.5.0_aarch64.dmg   that file (ranges, HEAD and conditional requests work)

export interface DownloadsEnv {
  RELEASES?: R2Bucket
}

export interface Latest {
  version: string
  dmg: string
  zip: string
  publishedAt: string
}

// The newest release from before the bucket. Used until a release uploads latest.json.
const BEFORE_BUCKET = 'https://github.com/kthilagarajan/stow/releases/download/v1.4.0/Stow_1.4.0_aarch64.dmg'

const VERSIONED = /^v\d+\.\d+\.\d+\/[A-Za-z0-9._-]+$/
const TYPES: Record<string, string> = {
  dmg: 'application/x-apple-diskimage',
  zip: 'application/zip',
  json: 'application/json'
}

export async function downloads(request: Request, env: DownloadsEnv, path: string): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed.\n', { status: 405, headers: { allow: 'GET, HEAD' } })
  if (!env.RELEASES) return new Response('Downloads are not set up here.\n', { status: 404 })
  const key = path.replace(/^\/download\/?/, '')
  if (key === '' || key === 'latest' || key === 'mac') {
    const latest = await readLatest(env.RELEASES)
    return new Response(null, { status: 302, headers: { location: latest ? `/download/${latest.dmg}` : BEFORE_BUCKET, 'cache-control': 'no-store' } })
  }
  if (key !== 'latest.json' && !VERSIONED.test(key)) return new Response('Not found.\n', { status: 404 })
  const object = await env.RELEASES.get(key, { range: request.headers, onlyIf: request.headers })
  if (!object) return new Response('Not found.\n', { status: 404 })
  const headers = new Headers()
  object.writeHttpMetadata(headers)
  headers.set('etag', object.httpEtag)
  headers.set('accept-ranges', 'bytes')
  headers.set('content-type', TYPES[key.split('.').at(-1) ?? ''] ?? 'application/octet-stream')
  // A versioned file never changes; the manifest does.
  headers.set('cache-control', key === 'latest.json' ? 'no-cache' : 'public, max-age=31536000, immutable')
  if (key !== 'latest.json') headers.set('content-disposition', `attachment; filename="${key.split('/').at(-1)}"`)
  if (!('body' in object)) return new Response(null, { status: 304, headers })
  const range = object.range as { offset?: number; length?: number } | undefined
  const partial = request.headers.has('range') && range && (range.offset !== undefined || range.length !== undefined)
  if (partial) {
    const offset = range.offset ?? 0
    const length = range.length ?? object.size - offset
    headers.set('content-range', `bytes ${offset}-${offset + length - 1}/${object.size}`)
    headers.set('content-length', String(length))
  } else {
    headers.set('content-length', String(object.size))
  }
  return new Response(request.method === 'HEAD' ? null : object.body, { status: partial ? 206 : 200, headers })
}

async function readLatest(bucket: R2Bucket): Promise<Latest | null> {
  const object = await bucket.get('latest.json')
  if (!object) return null
  try {
    const latest = (await object.json()) as Partial<Latest>
    if (typeof latest.dmg === 'string' && VERSIONED.test(latest.dmg) && typeof latest.version === 'string') return latest as Latest
  } catch {
    // A broken manifest leads nowhere rather than somewhere wrong.
  }
  return null
}
