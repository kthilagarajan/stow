import assert from 'node:assert/strict'
import { criticalNote } from './critical'

const level = (path: string) => criticalNote(path)?.level ?? null
const title = (path: string) => criticalNote(path)?.title ?? null

assert.equal(title('/Users/alex/Library/Containers/com.docker.docker/Data/vms/0/data/Docker.raw'), 'Docker’s virtual disk')
assert.equal(level('/Users/alex/Library/Containers/com.docker.docker/Data/vms/0/data/Docker.raw'), 'critical')
assert.equal(title('/System/Volumes/Data/Users/alex/.colima/default/diffdisk'), 'Docker’s virtual disk')
assert.equal(title('/Users/alex/Parallels/Windows 11.pvm'), 'A virtual machine')
assert.equal(title('/Users/alex/Parallels/Windows 11.pvm/harddisk.hdd'), 'A virtual machine')
assert.equal(title('/Users/alex/Library/Application Support/MobileSync/Backup/00008110'), 'A backup')
assert.equal(title('/Users/alex/Pictures/Photos Library.photoslibrary'), 'A media library')
assert.equal(title('/Users/alex/.ssh'), 'Keys and passwords')
assert.equal(title('/Users/alex/.ssh/id_ed25519'), 'Keys and passwords')
assert.equal(title('/Users/alex/Library/Keychains/login.keychain-db'), 'Keys and passwords')
assert.equal(title('/Users/alex/Projects/app/.git'), 'A git repository')
assert.equal(title('/Users/alex/Library/Mobile Documents/com~apple~CloudDocs/report.pdf'), 'iCloud and synced files')
assert.equal(title('/Users/alex/Library/Developer/Xcode/Archives/2026-01-01'), 'A signed app archive')
assert.equal(title('/System/Library/Kernels/kernel'), 'Part of macOS')
assert.equal(title('/Users/alex/Projects/app/data.sqlite'), 'A database')

assert.equal(title('/Users/alex/Projects/app/.claude/worktrees/fix-login'), 'A git worktree')
assert.equal(title('/Users/alex/.cursor/worktrees/app/b7Qe/node_modules'), 'A git worktree')
assert.equal(level('/Users/alex/.android/avd/Pixel_8.avd/userdata-qemu.img'), 'caution')
assert.equal(level('/Users/alex/.ollama/models/blobs/sha256-abc'), 'caution')
assert.equal(level('/Users/alex/Library/Application Support/Slack'), 'caution')

// Caches, installers, downloads and dependencies are what Spaera is for.
assert.equal(criticalNote('/Users/alex/Library/Caches/com.apple.Safari/Cache.db'), null)
assert.equal(criticalNote('/Users/alex/.Trash/old.sqlite'), null)
assert.equal(criticalNote('/Users/alex/Downloads/Figma.dmg'), null)
assert.equal(criticalNote('/Users/alex/Projects/app/node_modules'), null)
assert.equal(criticalNote('/Users/alex/Library/Developer/Xcode/DerivedData'), null)
assert.equal(criticalNote('/Users/alex/.github'), null)
assert.equal(criticalNote(''), null)

console.log('critical ok')
