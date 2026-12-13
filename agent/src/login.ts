// Starting the agent at login, so a paired machine stays reachable after a restart without anyone
// opening a terminal. Each system uses its own per-user mechanism, and none needs an administrator:
//
//   macOS    a launchd agent in ~/Library/LaunchAgents
//   Linux    a systemd user service in ~/.config/systemd/user
//   Windows  a hidden script in the account's Startup folder
//
// The agent runs from a copy of its own file in the config folder, so clearing npx's cache does not
// break it.

import { execFileSync } from 'node:child_process'
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
import { configDir } from './config'

export const LAUNCHD_LABEL = 'com.webtkdev.stow.agent'
const SYSTEMD_UNIT = 'stow-agent.service'

export type LoginKind = 'launchd' | 'systemd' | 'startup'

export interface LoginItem {
  kind: LoginKind
  // Where the login item lives, for status and the README.
  path: string
  installed: () => boolean
  // Writes the login item for this program and starts it now.
  install: (program: string[]) => Promise<void>
  start: () => void
  stop: () => void
  // Stops it and removes the login item.
  remove: () => Promise<void>
  // Called by the agent itself when it was forgotten: removes the login item without stopping this process.
  forgetSelf: () => Promise<void>
}

function quiet(command: string, args: string[]): boolean {
  try {
    execFileSync(command, args, { stdio: 'ignore', timeout: 15_000, windowsHide: true })
    return true
  } catch {
    return false
  }
}

export function bundlePath(): string {
  return join(configDir(), 'stow-agent.mjs')
}

// Copies the running agent next to its config. Only a built agent (one .mjs file) can be copied.
export async function installBundle(running: string | undefined): Promise<string | null> {
  if (!running || !running.endsWith('.mjs')) return null
  const target = bundlePath()
  await mkdir(configDir(), { recursive: true, mode: 0o700 })
  if (running !== target) await copyFile(running, target)
  return target
}

export function serviceProgram(bundle: string): string[] {
  return [process.execPath, bundle, 'start', '--service']
}

const xml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export function launchdPlist(program: string[]): string {
  const args = program.map((arg) => `    <string>${xml(arg)}</string>`).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LAUNCHD_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${args}
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>30</integer>
  <key>ProcessType</key>
  <string>Background</string>
</dict>
</plist>
`
}

// systemd splits ExecStart on spaces unless an argument is quoted.
const unitQuote = (value: string) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`

export function systemdUnit(program: string[]): string {
  return `[Unit]
Description=Stow agent: lets Stow on another computer scan and clean this one
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=${program.map(unitQuote).join(' ')}
Restart=on-failure
RestartSec=30

[Install]
WantedBy=default.target
`
}

// VBScript doubles quotes inside a string. Window style 0 keeps the console hidden.
export function startupScript(program: string[]): string {
  const command = program.map((arg) => `""${arg.replace(/"/g, '""""')}""`).join(' ')
  return `' Starts the Stow agent at login. Remove it with: npx stow-agent unpair\r\nCreateObject("WScript.Shell").Run "${command}", 0, False\r\n`
}

function launchd(): LoginItem {
  const path = join(homedir(), 'Library', 'LaunchAgents', `${LAUNCHD_LABEL}.plist`)
  const domain = `gui/${userInfo().uid}`
  const stop = () => void quiet('launchctl', ['bootout', `${domain}/${LAUNCHD_LABEL}`])
  const start = () => {
    stop()
    if (!quiet('launchctl', ['bootstrap', domain, path])) throw new Error('launchctl could not start the agent.')
  }
  return {
    kind: 'launchd',
    path,
    installed: () => existsSync(path),
    install: async (program) => {
      await mkdir(join(homedir(), 'Library', 'LaunchAgents'), { recursive: true })
      await writeFile(path, launchdPlist(program), { mode: 0o644 })
      start()
    },
    start,
    stop,
    remove: async () => {
      stop()
      await rm(path, { force: true })
    },
    // The agent exits cleanly after this, which launchd does not restart, and the next login finds no plist.
    forgetSelf: () => rm(path, { force: true })
  }
}

function systemd(): LoginItem {
  const dir = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'systemd', 'user')
  const path = join(dir, SYSTEMD_UNIT)
  const systemctl = (...args: string[]) => quiet('systemctl', ['--user', ...args])
  return {
    kind: 'systemd',
    path,
    installed: () => existsSync(path),
    install: async (program) => {
      await mkdir(dir, { recursive: true })
      await writeFile(path, systemdUnit(program), { mode: 0o644 })
      systemctl('daemon-reload')
      if (!systemctl('enable', SYSTEMD_UNIT) || !systemctl('restart', SYSTEMD_UNIT)) throw new Error('systemd could not start the agent.')
    },
    start: () => {
      if (!systemctl('start', SYSTEMD_UNIT)) throw new Error('systemd could not start the agent.')
    },
    stop: () => void systemctl('stop', SYSTEMD_UNIT),
    remove: async () => {
      systemctl('disable', '--now', SYSTEMD_UNIT)
      await rm(path, { force: true })
      systemctl('daemon-reload')
    },
    forgetSelf: async () => {
      systemctl('disable', SYSTEMD_UNIT)
      await rm(path, { force: true })
    }
  }
}

function startupFolder(env = process.env): LoginItem {
  const dir = join(env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup')
  const path = join(dir, 'Stow agent.vbs')
  // Starting and stopping go through the pid file, like an agent started by hand.
  return {
    kind: 'startup',
    path,
    installed: () => existsSync(path),
    install: async (program) => {
      await mkdir(dir, { recursive: true })
      await writeFile(path, startupScript(program))
    },
    start: () => {},
    stop: () => {},
    remove: () => rm(path, { force: true }),
    forgetSelf: () => rm(path, { force: true })
  }
}

// The login item for this system, or null where none is available (such as Linux without a systemd
// user session, in containers and some WSL setups).
export function loginItem(platform = process.platform): LoginItem | null {
  if (platform === 'darwin') return launchd()
  if (platform === 'win32') return startupFolder()
  if (platform === 'linux') {
    const item = systemd()
    // An item written earlier still counts, so unpair can remove it.
    return item.installed() || quiet('systemctl', ['--user', 'show-environment']) ? item : null
  }
  return null
}
