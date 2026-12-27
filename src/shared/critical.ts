// Things Spaera can measure but that hurt to lose. The details pane shows the note under Move to Bin,
// and the Move to Bin dialog asks for a second yes when the level is critical.
// Rust still decides what may be trashed (src-tauri/src/guard.rs); this only warns.

export type CriticalLevel = 'critical' | 'caution'

export interface CriticalNote {
  level: CriticalLevel
  title: string
  message: string
}

interface Rule {
  level: CriticalLevel
  title: string
  message: string
  // Matched against the lowercased path. A string matches anywhere in the path.
  match: (string | RegExp)[]
}

const RULES: Rule[] = [
  {
    level: 'critical',
    title: 'Keys and passwords',
    message: 'This holds keys, passwords or certificates. Losing it can lock you out of servers, accounts or signed apps.',
    match: ['/library/keychains', /\/\.ssh(\/|$)/, /\/\.gnupg(\/|$)/, /\.keychain(-db)?$/, '/library/application support/1password', /\.p12$/, /\.pem$/]
  },
  {
    level: 'critical',
    title: 'Docker’s virtual disk',
    message:
      'Every Docker image, container and volume lives inside this one file. Moving it wipes them all, including database volumes. To free space, use Developer tools or Docker Desktop’s own clean up, and quit Docker first.',
    match: [/\/docker\.raw$/, /\/docker\.qcow2$/, '/library/containers/com.docker.docker/data/vms', '/.colima/', '/.orbstack/', '/library/group containers/hux3ry4bty.group.dev.orbstack']
  },
  {
    level: 'critical',
    title: 'A virtual machine',
    message: 'This is the disk of a virtual machine. Everything installed and saved inside it goes with it. Shut the machine down and keep a copy if you are not sure.',
    match: [
      /\.(pvm|vmwarevm|utm|vbox|vdi|vmdk|vhd|vhdx|hdd)(\/|$)/,
      '/parallels/',
      '/virtualbox vms/',
      '/library/containers/com.utmapp.utm/',
      '/.lima/',
      '/.tart/vms/',
      '/.vagrant.d/boxes/'
    ]
  },
  {
    level: 'critical',
    title: 'A backup',
    message: 'This looks like a backup, such as an iPhone or iPad backup or a Time Machine disk image. It may be the only copy of what it holds.',
    match: ['/library/application support/mobilesync/backup', /\.sparsebundle(\/|$)/, /\.backupbundle(\/|$)/, '/backups.backupdb', /\.(bak|backup)$/]
  },
  {
    level: 'critical',
    title: 'A media library',
    message: 'This is a library from Photos, Music, iMovie, Final Cut, Logic or Lightroom. It holds your originals and edits, not a cache.',
    match: [
      /\.photoslibrary(\/|$)/,
      /\.musiclibrary(\/|$)/,
      /\.imovielibrary(\/|$)/,
      /\.fcpbundle(\/|$)/,
      /\.logicx(\/|$)/,
      /\.lrcat(-data)?(\/|$)/,
      /\.lrlibrary(\/|$)/,
      /\.aplibrary(\/|$)/
    ]
  },
  {
    level: 'critical',
    title: 'Mail and messages',
    message: 'This holds your mail, messages or chat history. Some of it may not be stored anywhere else.',
    match: ['/library/mail/', '/library/messages/', '/library/application support/whatsapp', '/library/group containers/group.net.whatsapp', '/library/application support/signal', '/library/application support/telegram']
  },
  {
    level: 'critical',
    title: 'iCloud and synced files',
    message: 'This is inside iCloud Drive or a synced folder. Moving it here can remove it from your other devices too.',
    match: ['/library/mobile documents/', '/library/cloudstorage/', '/dropbox/', '/google drive/', '/onedrive']
  },
  {
    level: 'critical',
    title: 'A database',
    message: 'This is a local database. An app or a project keeps its data here, and it is not rebuilt on its own.',
    match: [/\.(sqlite|sqlite3|db|realm|mdb|ibd)$/, '/postgres.app/', '/var/postgres', '/postgresql@', '/var/mysql', '/library/application support/postgres/']
  },
  {
    level: 'critical',
    title: 'A git repository',
    message: 'This is a project’s git history. Changes you have not pushed exist only here.',
    match: [/\/\.git(\/|$)/]
  },
  {
    level: 'critical',
    title: 'A signed app archive',
    message: 'Xcode archives hold the builds and symbols you shipped. You need them to read crash reports from those releases.',
    match: ['/library/developer/xcode/archives', /\.xcarchive(\/|$)/]
  },
  {
    level: 'critical',
    title: 'Part of macOS',
    message: 'macOS uses this to run. Removing it can break the system or an app.',
    match: [/^\/system\//, /^\/library\//, /^\/private\//, /^\/usr\//, /^\/bin\//, /^\/sbin\//, /^\/cores\//, /\.kext(\/|$)/, /\.framework(\/|$)/, /\.dylib$/]
  },
  {
    level: 'caution',
    title: 'A git worktree',
    message:
      'A coding agent or git worktree made this checkout of a branch. Work not yet committed exists only here. Git worktrees, in the sidebar, checks it and removes it the way git expects.',
    match: ['/.claude/worktrees/', '/.claude-worktrees/', '/.cursor/worktrees/', '/.codex/worktrees/', '/conductor/workspaces/']
  },
  {
    level: 'caution',
    title: 'An Android emulator',
    message: 'This is an emulator’s disk. Apps, data and settings inside it go with it. Android Studio can make a fresh one.',
    match: ['/.android/avd/']
  },
  {
    level: 'caution',
    title: 'Simulator data',
    message: 'Apps and data you set up inside the simulator go with it. Xcode can make a fresh one.',
    match: ['/library/developer/coresimulator/devices/']
  },
  {
    level: 'caution',
    title: 'A downloaded model',
    message: 'A machine-learning model. It downloads again, but it is large and that can take a long time.',
    match: ['/.ollama/models', '/.cache/huggingface', '/.cache/lm-studio', '/.lmstudio/models', /\.(gguf|safetensors|ckpt|onnx|mlmodel)$/]
  },
  {
    level: 'caution',
    title: 'Installed tools',
    message: 'Other software on this Mac may depend on this. Use the tool’s own uninstall command instead.',
    match: ['/opt/homebrew/', '/usr/local/cellar/', '/.rustup/toolchains', '/.pyenv/versions', '/.nvm/versions', '/miniconda', '/anaconda', '/.conda/envs', '/.sdkman/']
  },
  {
    level: 'caution',
    title: 'App data',
    message: 'An app keeps its saved data and settings here. The app stays installed, but it may forget documents, sign-ins or history.',
    match: ['/library/application support/', '/library/containers/', '/library/group containers/']
  }
]

const CACHES = ['/library/caches/', '/.trash/']

export function criticalNote(filePath: string): CriticalNote | null {
  if (!filePath) return null
  const lower = filePath.toLowerCase().replace(/^\/system\/volumes\/data(?=\/users\/)/, '')
  // Caches and the Bin hold copies by definition, even when a file inside looks like a database.
  if (CACHES.some((fragment) => lower.includes(fragment))) return null
  for (const rule of RULES) {
    const hit = rule.match.some((pattern) => (typeof pattern === 'string' ? lower.includes(pattern) : pattern.test(lower)))
    if (hit) return { level: rule.level, title: rule.title, message: rule.message }
  }
  return null
}
