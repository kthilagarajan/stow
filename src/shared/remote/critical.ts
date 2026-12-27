// Critical-file notes for a paired machine. A Mac uses Spaera's own rules (../critical.ts) as they are.
// Windows and Linux check their own rules first, then the shared ones that are not about macOS,
// such as keys, virtual machines, databases, backups and git history.

import { criticalNote, type CriticalNote } from '../critical'
import type { RemoteOs } from './protocol'

interface Rule extends CriticalNote {
  match: (string | RegExp)[]
}

const WINDOWS: Rule[] = [
  {
    level: 'critical',
    title: 'Keys and passwords',
    message: 'Windows keeps saved passwords, certificates and encryption keys here. Losing them can lock you out of accounts and encrypted files.',
    match: ['/appdata/roaming/microsoft/credentials', '/appdata/local/microsoft/credentials', '/appdata/roaming/microsoft/protect', '/appdata/roaming/microsoft/systemcertificates', '/appdata/roaming/microsoft/crypto', /\/\.ssh(\/|$)/, /\/\.gnupg(\/|$)/, '/appdata/roaming/gnupg']
  },
  {
    level: 'critical',
    title: 'Part of Windows',
    message: 'Windows uses this to run. Removing it can break the system or an app.',
    match: [/^[a-z]:\/windows(\/|$)/, /^[a-z]:\/program files( \(x86\))?(\/|$)/, /^[a-z]:\/programdata(\/|$)/, /\/ntuser\.dat/, /^[a-z]:\/(pagefile|hiberfil|swapfile)\.sys$/, /^[a-z]:\/system volume information/]
  },
  {
    level: 'critical',
    title: 'Docker’s virtual disk',
    message: 'Every Docker image, container and volume lives inside this disk. Use Docker Desktop’s own clean up instead, and quit Docker first.',
    match: ['/appdata/local/docker/wsl', /\/ext4\.vhdx$/]
  },
  {
    level: 'critical',
    title: 'A Linux install under WSL',
    message: 'This is the disk of a Linux distribution installed with WSL. Everything inside it goes with it.',
    match: ['/appdata/local/packages/canonicalgroup', '/appdata/local/packages/thedebianproject', '/appdata/local/wsl/']
  },
  {
    level: 'critical',
    title: 'Mail and messages',
    message: 'This holds your mail or chat history. Some of it may not be stored anywhere else.',
    match: ['/appdata/local/microsoft/outlook', '/documents/outlook files', /\.(pst|ost)$/, '/appdata/roaming/thunderbird', '/appdata/roaming/signal', '/appdata/roaming/telegram desktop', '/appdata/local/packages/5319275a.whatsappdesktop']
  },
  {
    level: 'critical',
    title: 'A backup',
    message: 'This looks like a backup, such as an iPhone backup or a File History copy. It may be the only copy of what it holds.',
    match: ['/appdata/roaming/apple computer/mobilesync/backup', '/apple/mobilesync/backup', '/filehistory/']
  },
  {
    level: 'caution',
    title: 'Installed tools',
    message: 'Other software may depend on this. Use the tool’s own uninstall command instead.',
    match: ['/appdata/roaming/nvm', '/appdata/local/programs/', '/.rustup/toolchains', '/scoop/apps', '/.pyenv/', '/miniconda', '/anaconda']
  },
  {
    level: 'caution',
    title: 'App data',
    message: 'An app keeps its saved data and settings here. The app stays installed, but it may forget documents, sign-ins or history.',
    match: ['/appdata/roaming/', '/appdata/local/packages/']
  }
]

const LINUX: Rule[] = [
  {
    level: 'critical',
    title: 'Keys and passwords',
    message: 'This holds keys, passwords or certificates. Losing it can lock you out of servers or accounts.',
    match: [/\/\.ssh(\/|$)/, /\/\.gnupg(\/|$)/, '/.local/share/keyrings', '/.pki/', '/.password-store', /\.(p12|pem|kdbx)$/]
  },
  {
    level: 'critical',
    title: 'Part of Linux',
    message: 'The system uses this to run. Removing it can break the system or an app.',
    match: [/^\/(boot|etc|usr|bin|sbin|lib|lib32|lib64|opt|proc|sys|dev|run|snap|srv)(\/|$)/, /^\/var\/lib(\/|$)/]
  },
  {
    level: 'critical',
    title: 'Containers and virtual machines',
    message: 'Images, containers, volumes or virtual disks live here. Use the tool’s own prune command instead.',
    match: ['/.local/share/containers', '/.local/share/docker', '/.local/share/libvirt', '/.local/share/gnome-boxes', '/.docker/desktop/vms']
  },
  {
    level: 'critical',
    title: 'Mail and messages',
    message: 'This holds your mail or chat history. Some of it may not be stored anywhere else.',
    match: ['/.thunderbird/', '/.local/share/evolution/mail', '/.config/signal', '/.local/share/telegramdesktop', '/mail/']
  },
  {
    level: 'caution',
    title: 'A browser profile',
    message: 'Bookmarks, saved passwords and history live here. The cache inside is safe; the profile is not.',
    match: ['/.mozilla/firefox/', '/.config/google-chrome/', '/.config/chromium/', '/.config/brave', '/snap/firefox/common/.mozilla']
  },
  {
    level: 'caution',
    title: 'Installed tools',
    message: 'Other software may depend on this. Use the tool’s own uninstall command instead.',
    match: ['/.rustup/toolchains', '/.pyenv/versions', '/.nvm/versions', '/.sdkman/', '/miniconda', '/anaconda', '/.local/share/flatpak', '/.linuxbrew', '/home/linuxbrew']
  },
  {
    level: 'caution',
    title: 'App data',
    message: 'An app keeps its saved data and settings here. The app stays installed, but it may forget documents, sign-ins or history.',
    match: ['/.config/', '/.local/share/']
  }
]

// Models are worth a warning even inside a cache folder, so these run before the cache check.
const MODELS: Rule = {
  level: 'caution',
  title: 'A downloaded model',
  message: 'A machine-learning model. It downloads again, but it is large and that can take a long time.',
  match: ['/.ollama/models', '/.cache/huggingface', '/.cache/lm-studio', '/.lmstudio/models', /\.(gguf|safetensors|ckpt|onnx)$/]
}

const CACHES: Record<Exclude<RemoteOs, 'mac'>, string[]> = {
  windows: ['/appdata/local/temp/', '/inetcache/', '/appdata/local/npm-cache/', '/appdata/local/yarn/cache/', '/appdata/local/pip/cache/', '/$recycle.bin/', '/cache/', '/code cache/', '/gpucache/'],
  linux: ['/.cache/', '/.local/share/trash/', '/.npm/_cacache/', '/cache/']
}

// Windows paths come in with backslashes and any case; rules are written for forward slashes and lowercase.
export function normalizeRemotePath(filePath: string, os: RemoteOs): string {
  return (os === 'windows' ? filePath.replace(/\\/g, '/') : filePath).toLowerCase()
}

function hit(rule: Rule, lower: string): boolean {
  return rule.match.some((pattern) => (typeof pattern === 'string' ? lower.includes(pattern) : pattern.test(lower)))
}

function note(rule: Rule): CriticalNote {
  return { level: rule.level, title: rule.title, message: rule.message }
}

export function remoteCriticalNote(filePath: string, os: RemoteOs): CriticalNote | null {
  if (!filePath) return null
  if (os === 'mac') return criticalNote(filePath)
  const lower = normalizeRemotePath(filePath, os)
  const rules = os === 'windows' ? WINDOWS : LINUX
  // Keys and system folders win over everything, including a cache folder that happens to sit inside them.
  for (const rule of rules) if (rule.level === 'critical' && hit(rule, lower)) return note(rule)
  if (hit(MODELS, lower)) return note(MODELS)
  if (CACHES[os].some((fragment) => lower.includes(fragment))) return null
  for (const rule of rules) if (rule.level === 'caution' && hit(rule, lower)) return note(rule)
  // The shared rules hold what is the same everywhere: VMs, databases, backups, git, synced folders.
  // Its macOS-only rules never match a Windows path (c:/…) and are covered above for Linux.
  return criticalNote(lower)
}
