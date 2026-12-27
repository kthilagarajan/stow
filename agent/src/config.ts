import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

export interface AgentConfig {
  relay: string
  machineId: string
  // Proves this machine to the relay. Only its hash is stored there.
  token: string
  name: string
  // This machine's key pair for sealing, and the Spaera app's public key it was paired with.
  privateKey: string
  publicKey: string
  appKey: string
}

export function configDir(platform = process.platform, env = process.env, home = homedir()): string {
  if (platform === 'win32') return join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'spaera-agent')
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'spaera-agent')
  return join(env.XDG_CONFIG_HOME || join(home, '.config'), 'spaera-agent')
}

export const paths = {
  config: () => join(configDir(), 'config.json'),
  pid: () => join(configDir(), 'agent.pid'),
  log: () => join(configDir(), 'agent.log')
}

export async function readConfig(): Promise<AgentConfig | null> {
  try {
    const parsed = JSON.parse(await readFile(paths.config(), 'utf8'))
    const fields = ['relay', 'token', 'machineId', 'privateKey', 'publicKey', 'appKey']
    if (fields.every((field) => typeof parsed[field] === 'string')) return parsed
  } catch {
    // Not paired yet.
  }
  return null
}

export async function writeConfig(config: AgentConfig): Promise<void> {
  await mkdir(configDir(), { recursive: true, mode: 0o700 })
  await writeFile(paths.config(), `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 })
  // writeFile keeps the mode of a file that already exists, so set it again.
  await chmod(paths.config(), 0o600).catch(() => {})
}

export async function removeConfig(): Promise<void> {
  await rm(paths.config(), { force: true })
}
