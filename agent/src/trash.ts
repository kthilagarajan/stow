// Moves one thing to this machine's own Bin, never deletes it: the macOS Trash, the Windows
// Recycle Bin, or the freedesktop Trash on Linux. Each can be put back from there.

import { execFile } from 'node:child_process'
import { lstat, mkdir, open, rename, unlink } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import type { RemoteOs } from '../../src/shared/remote/protocol'

export async function moveToBin(path: string, os: RemoteOs, home: string): Promise<void> {
  const stats = await lstat(path)
  // A link could point anywhere; the scan never offers one, and nothing follows one here.
  if (stats.isSymbolicLink()) throw new Error('That is a link. Spaera leaves links alone.')
  if (os === 'mac') return macTrash(path, home)
  if (os === 'linux') return linuxTrash(path, home)
  return windowsRecycle(path, stats.isDirectory())
}

// Unique name inside a bin folder: "name", then "name 2", "name 3"…
async function freeName(dir: string, name: string): Promise<string> {
  const ext = extname(name)
  const stem = ext ? name.slice(0, -ext.length) : name
  for (let n = 1; n < 10_000; n++) {
    const candidate = n === 1 ? name : `${stem} ${n}${ext}`
    try {
      await lstat(join(dir, candidate))
    } catch {
      return candidate
    }
  }
  throw new Error('The Bin has too many things with that name.')
}

async function macTrash(path: string, home: string): Promise<void> {
  const bin = join(home, '.Trash')
  await mkdir(bin, { recursive: true })
  await rename(path, join(bin, await freeName(bin, basename(path))))
}

// https://specifications.freedesktop.org/trash-spec/latest/ — the info file is written first and
// created exclusively, so two moves can never claim the same name.
async function linuxTrash(path: string, home: string): Promise<void> {
  const root = process.env.XDG_DATA_HOME ? join(process.env.XDG_DATA_HOME, 'Trash') : join(home, '.local', 'share', 'Trash')
  const files = join(root, 'files')
  const info = join(root, 'info')
  await mkdir(files, { recursive: true, mode: 0o700 })
  await mkdir(info, { recursive: true, mode: 0o700 })
  for (let attempt = 0; attempt < 20; attempt++) {
    const name = await freeName(files, basename(path))
    let handle
    try {
      handle = await open(join(info, `${name}.trashinfo`), 'wx', 0o600)
    } catch {
      continue
    }
    try {
      const encoded = path.split('/').map(encodeURIComponent).join('/')
      const date = new Date().toISOString().slice(0, 19)
      await handle.writeFile(`[Trash Info]\nPath=${encoded}\nDeletionDate=${date}\n`)
    } finally {
      await handle.close()
    }
    try {
      await rename(path, join(files, name))
      return
    } catch (error) {
      await unlink(join(info, `${name}.trashinfo`)).catch(() => {})
      if ((error as NodeJS.ErrnoException).code === 'EXDEV') throw new Error('That is on another disk than the Trash. Spaera will not copy it.')
      throw error
    }
  }
  throw new Error('Could not find a free name in the Trash.')
}

// The path goes in through an environment variable, never into the command text, so no name can run as code.
function windowsRecycle(path: string, folder: boolean): Promise<void> {
  const call = folder
    ? '[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($env:STOW_TARGET, "OnlyErrorDialogs", "SendToRecycleBin")'
    : '[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($env:STOW_TARGET, "OnlyErrorDialogs", "SendToRecycleBin")'
  const script = `$ErrorActionPreference = "Stop"; Add-Type -AssemblyName Microsoft.VisualBasic; ${call}`
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { env: { ...process.env, STOW_TARGET: path }, windowsHide: true, timeout: 10 * 60 * 1000 },
      (error, _stdout, stderr) => (error ? reject(new Error(stderr.trim() || error.message)) : resolve())
    )
  })
}
