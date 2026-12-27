import assert from 'node:assert/strict'
import { offerKey, remoteTrashDecision, validRemotePath, type Offer } from './guard'
import type { RemoteOs } from './protocol'
import { normalizePairingCode, formatPairingCode } from './protocol'

function offers(os: RemoteOs, entries: [string, Offer['verdict'], boolean][]): Map<string, Offer> {
  return new Map(entries.map(([path, verdict, trashable]) => [offerKey(path, os), { path, verdict, trashable }]))
}

// Linux
{
  const home = '/home/alex'
  const offered = offers('linux', [
    ['/home/alex/.cache/pip', 'clear', true],
    ['/home/alex/.cache', 'clear', true],
    ['/home/alex/Downloads/old.iso', 'optional', true],
    ['/home/alex/Downloads/notes', 'keep', true],
    ['/home/alex/.local/share/Trash', 'keep', false],
    ['/home/alex/.ssh/id_ed25519', 'clear', true],
    ['/home/alex/projects/app/.git', 'clear', true],
    ['/etc/hosts', 'clear', true]
  ])
  const decide = (path: string, confirm = false) => remoteTrashDecision(path, 'linux', home, offered, confirm)
  assert.equal(decide('/home/alex/.cache/pip').ok, true)
  assert.equal(decide('/home/alex/Downloads/old.iso').ok, true)
  // Only what the last scan offered.
  assert.equal(decide('/home/alex/Documents').ok, false)
  // Linux names keep their case.
  assert.equal(decide('/home/alex/.cache/PIP').ok, false)
  // The cache folder itself is never moved, even if offered.
  assert.equal(decide('/home/alex/.cache').ok, false)
  assert.equal(decide('/home/alex/Downloads/notes').ok, false)
  assert.equal(decide('/home/alex/.local/share/Trash').ok, false)
  assert.equal(decide('/home/alex/.ssh/id_ed25519', true).ok, false)
  assert.equal(decide('/etc/hosts', true).ok, false)
  // Critical things need a second yes in Spaera.
  assert.equal(decide('/home/alex/projects/app/.git').ok, false)
  assert.equal(decide('/home/alex/projects/app/.git', true).ok, true)
  assert.equal(decide('/home/alex/.cache/../.ssh').ok, false)
  assert.equal(decide('/home/alex').ok, false)
}

// Windows compares without case and accepts either slash.
{
  const home = 'C:\\Users\\alex'
  const offered = offers('windows', [
    ['C:\\Users\\alex\\AppData\\Local\\Temp\\setup-123', 'clear', true],
    ['C:\\Users\\alex\\AppData\\Local\\Temp', 'clear', true],
    ['C:\\Users\\alex\\AppData\\Roaming\\Microsoft\\Credentials', 'clear', true],
    ['D:\\Cache\\stuff', 'clear', true]
  ])
  const decide = (path: string) => remoteTrashDecision(path, 'windows', home, offered, true)
  assert.equal(decide('C:\\Users\\alex\\AppData\\Local\\Temp\\setup-123').ok, true)
  assert.equal(decide('c:/users/alex/appdata/local/temp/SETUP-123').ok, true)
  assert.equal(decide('C:\\Users\\alex\\AppData\\Local\\Temp').ok, false)
  assert.equal(decide('C:\\Users\\alex\\AppData\\Roaming\\Microsoft\\Credentials').ok, false)
  assert.equal(decide('D:\\Cache\\stuff').ok, false)
}

// A Mac follows Spaera's own protected folders.
{
  const home = '/Users/alex'
  const offered = offers('mac', [
    ['/Users/alex/Library/Caches/com.spotify.client', 'clear', true],
    ['/Users/alex/Library/Keychains/x', 'clear', true],
    ['/Users/alex/Downloads/Figma.app', 'optional', true]
  ])
  const decide = (path: string) => remoteTrashDecision(path, 'mac', home, offered, true)
  assert.equal(decide('/Users/alex/Library/Caches/com.spotify.client').ok, true)
  assert.equal(decide('/users/alex/library/caches/COM.SPOTIFY.CLIENT').ok, true)
  assert.equal(decide('/Users/alex/Library/Keychains/x').ok, false)
  assert.equal(decide('/Users/alex/Downloads/Figma.app').ok, false)
}

assert.equal(validRemotePath('relative/path'), false)
assert.equal(validRemotePath('/a/./b'), false)
assert.equal(validRemotePath('C:\\ok'), true)
assert.equal(validRemotePath(42), false)

assert.equal(normalizePairingCode('7kq-m4x'), '7KQM4X')
assert.equal(normalizePairingCode('7KQ M4X'), '7KQM4X')
assert.equal(normalizePairingCode('7KQ-M4I'), null)
assert.equal(normalizePairingCode('7KQ-M4'), null)
assert.equal(formatPairingCode('7KQM4X'), '7KQ-M4X')

console.log('remote guard tests passed')
