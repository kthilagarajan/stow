import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { relaySocketUrl } from './agent'
import { catalog } from './catalog'
import { measurePlace, newBudget } from './measure'
import { moveToBin } from './trash'
import { AGENT_VERSION } from './version'

test('version matches package.json', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(AGENT_VERSION, pkg.version)
})

test('catalog paths per system', () => {
  const win = catalog('windows', 'C:\\Users\\alex', { LOCALAPPDATA: 'C:\\Users\\alex\\AppData\\Local' })
  assert.equal(win.find((place) => place.id === 'temp')?.path, 'C:\\Users\\alex\\AppData\\Local\\Temp')
  assert.equal(win.find((place) => place.id === 'downloads')?.path, 'C:\\Users\\alex\\Downloads')
  const winDefault = catalog('windows', 'C:\\Users\\alex\\')
  assert.equal(winDefault.find((place) => place.id === 'npm')?.path, 'C:\\Users\\alex\\AppData\\Local\\npm-cache')
  const linux = catalog('linux', '/home/alex')
  assert.equal(linux.find((place) => place.id === 'cache')?.path, '/home/alex/.cache')
  assert.equal(linux.find((place) => place.id === 'trash')?.trashable, false)
  const mac = catalog('mac', '/Users/alex')
  assert.equal(mac.find((place) => place.id === 'caches')?.childrenTrashable, true)
  assert.equal(mac.find((place) => place.id === 'caches')?.trashable, false)
})

test('relay socket url', () => {
  assert.equal(relaySocketUrl('https://relay.example.com'), 'wss://relay.example.com/v1/agent')
  assert.equal(relaySocketUrl('http://localhost:8787'), 'ws://localhost:8787/v1/agent')
})

test('measures a place and lists its largest children', async () => {
  const root = await mkdtemp(join(tmpdir(), 'spaera-agent-'))
  await mkdir(join(root, 'big'))
  await writeFile(join(root, 'big', 'a.bin'), Buffer.alloc(200_000))
  await writeFile(join(root, 'small.txt'), 'hi')
  const measured = await measurePlace(root, newBudget(10_000))
  assert.equal(measured.exists, true)
  assert.equal(measured.children[0]?.name, 'big')
  assert.equal(measured.children[0]?.kind, 'folder')
  assert.ok(measured.bytes >= 200_000)
  assert.equal((await measurePlace(join(root, 'missing'), newBudget(10_000))).exists, false)
})

test('moves to the freedesktop Trash with an info file', { skip: process.platform !== 'linux' }, async () => {
  const home = await mkdtemp(join(tmpdir(), 'stow-home-'))
  const before = process.env.XDG_DATA_HOME
  delete process.env.XDG_DATA_HOME
  try {
    await mkdir(join(home, '.cache', 'pip'), { recursive: true })
    await writeFile(join(home, '.cache', 'pip', 'x'), 'x')
    await moveToBin(join(home, '.cache', 'pip'), 'linux', home)
    await mkdir(join(home, '.cache', 'pip'), { recursive: true })
    await moveToBin(join(home, '.cache', 'pip'), 'linux', home)
    const files = await readdir(join(home, '.local', 'share', 'Trash', 'files'))
    assert.deepEqual(files.sort(), ['pip', 'pip 2'])
    const info = await readFile(join(home, '.local', 'share', 'Trash', 'info', 'pip.trashinfo'), 'utf8')
    assert.match(info, /^\[Trash Info\]\nPath=.*\/\.cache\/pip\nDeletionDate=\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\n$/)
  } finally {
    if (before !== undefined) process.env.XDG_DATA_HOME = before
  }
})

test('login items quote the program for each system', async () => {
  const { launchdPlist, systemdUnit, startupScript } = await import('./login')
  const program = ['/opt/node 22/bin/node', '/Users/alex/Library/Application Support/spaera-agent/spaera-agent.mjs', 'start', '--service']
  const plist = launchdPlist(program)
  assert.match(plist, /<string>\/opt\/node 22\/bin\/node<\/string>/)
  assert.match(plist, /<key>SuccessfulExit<\/key>\s*<false\/>/)
  // Background jobs get starved on a busy Mac (a big build) and never connect.
  assert.equal(plist.includes('ProcessType'), false)
  assert.equal(launchdPlist(['a&<b>'])?.includes('<string>a&amp;&lt;b&gt;</string>'), true)
  assert.match(systemdUnit(program), /^ExecStart="\/opt\/node 22\/bin\/node" "\/Users\/alex\/Library\/Application Support\/spaera-agent\/spaera-agent.mjs" "start" "--service"$/m)
  const vbs = startupScript(['C:\\Program Files\\nodejs\\node.exe', 'C:\\Users\\alex\\AppData\\Roaming\\spaera-agent\\spaera-agent.mjs', 'start', '--service'])
  assert.match(vbs, /Run """C:\\Program Files\\nodejs\\node\.exe"" ""C:\\Users\\alex\\AppData\\Roaming\\spaera-agent\\spaera-agent\.mjs"" ""start"" ""--service""", 0, False/)
})

test('a scheduled cleanup moves only safe things to the Trash', { skip: process.platform !== 'linux' }, async () => {
  const { runCleanup } = await import('./cleanup')
  const home = await mkdtemp(join(tmpdir(), 'stow-cleanup-'))
  await mkdir(join(home, '.cache', 'pip'), { recursive: true })
  await writeFile(join(home, '.cache', 'pip', 'wheel.whl'), 'x'.repeat(4096))
  await mkdir(join(home, 'Downloads'), { recursive: true })
  await writeFile(join(home, 'Downloads', 'keep.iso'), 'x'.repeat(4096))
  const run = await runCleanup('linux', home, 'weekly', () => {})
  assert.equal(run.moved, 1)
  assert.ok(run.freedBytes > 0)
  assert.deepEqual(await readdir(join(home, '.cache')), [])
  assert.deepEqual(await readdir(join(home, 'Downloads')), ['keep.iso'])
  assert.deepEqual(await readdir(join(home, '.local', 'share', 'Trash', 'files')), ['pip'])
})
