// The old address (kthilagarajan.github.io/stow/) now only points people to spaera.manymagic.com.
// Stow 1.4.0 and earlier open its help page from the app, so those paths keep working.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const target = 'https://spaera.manymagic.com'
const out = process.argv[2] ?? 'redirect-dist'
for (const path of ['', 'help/', 'plus/']) {
  const url = `${target}/${path}`
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Stow is now Spaera</title>
<link rel="canonical" href="${url}"><meta http-equiv="refresh" content="0; url=${url}">
<script>location.replace(${JSON.stringify(url)} + location.hash)</script></head>
<body><p>Stow is now Spaera, at <a href="${url}">${url}</a>.</p></body></html>\n`
  mkdirSync(join(out, path), { recursive: true })
  writeFileSync(join(out, path, 'index.html'), html)
}
writeFileSync(join(out, '404.html'), `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0; url=${target}/"><p>Stow is now Spaera, at <a href="${target}/">${target}</a>.</p>\n`)
