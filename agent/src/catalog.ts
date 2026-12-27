// The places the agent measures on each system. Like Spaera's own catalog, each has a verdict and
// says whether the place itself, or only what is inside it, may go to the Bin.

import type { Verdict } from '../../src/shared/types'
import type { RemoteOs } from '../../src/shared/remote/protocol'

export interface PlaceSpec {
  id: string
  title: string
  path: string
  verdict: Verdict
  summary: string
  trashable: boolean
  childrenTrashable: boolean
}

interface Spec {
  id: string
  title: string
  // Parts of the path under the base folder.
  parts: string[]
  base?: 'home' | 'localAppData'
  verdict: Verdict
  summary: string
  trashable?: boolean
  childrenTrashable?: boolean
}

const CACHE = 'A cache. The app that made it downloads or rebuilds it.'

const MAC: Spec[] = [
  { id: 'caches', title: 'App caches', parts: ['Library', 'Caches'], verdict: 'clear', summary: 'Files apps keep to start faster. They rebuild them.', childrenTrashable: true },
  { id: 'logs', title: 'Logs', parts: ['Library', 'Logs'], verdict: 'clear', summary: 'Records apps write as they run. Useful only while debugging.', childrenTrashable: true },
  { id: 'derived-data', title: 'Xcode build files', parts: ['Library', 'Developer', 'Xcode', 'DerivedData'], verdict: 'clear', summary: 'Build output Xcode recreates. Your source stays in the project.', trashable: true, childrenTrashable: true },
  { id: 'npm', title: 'npm cache', parts: ['.npm', '_cacache'], verdict: 'clear', summary: CACHE, trashable: true },
  { id: 'pnpm', title: 'pnpm store', parts: ['Library', 'pnpm', 'store'], verdict: 'optional', summary: 'Packages pnpm shares between projects. They download again when needed.', trashable: true },
  { id: 'cargo', title: 'Cargo downloads', parts: ['.cargo', 'registry'], verdict: 'clear', summary: CACHE, trashable: true },
  { id: 'gradle', title: 'Gradle caches', parts: ['.gradle', 'caches'], verdict: 'clear', summary: CACHE, trashable: true },
  { id: 'go', title: 'Go modules', parts: ['go', 'pkg', 'mod'], verdict: 'optional', summary: 'Modules Go downloaded. They download again on the next build.', trashable: true },
  { id: 'downloads', title: 'Downloads', parts: ['Downloads'], verdict: 'optional', summary: 'Things you downloaded. Open it and pick what you no longer need.', childrenTrashable: true },
  { id: 'trash', title: 'Trash', parts: ['.Trash'], verdict: 'keep', summary: 'Already in the Trash. Empty it on that Mac to free the space.' }
]

const LINUX: Spec[] = [
  { id: 'cache', title: 'App caches', parts: ['.cache'], verdict: 'clear', summary: 'Files apps keep to start faster. They rebuild them.', childrenTrashable: true },
  { id: 'npm', title: 'npm cache', parts: ['.npm', '_cacache'], verdict: 'clear', summary: CACHE, trashable: true },
  { id: 'pnpm', title: 'pnpm store', parts: ['.local', 'share', 'pnpm', 'store'], verdict: 'optional', summary: 'Packages pnpm shares between projects. They download again when needed.', trashable: true },
  { id: 'cargo', title: 'Cargo downloads', parts: ['.cargo', 'registry'], verdict: 'clear', summary: CACHE, trashable: true },
  { id: 'gradle', title: 'Gradle caches', parts: ['.gradle', 'caches'], verdict: 'clear', summary: CACHE, trashable: true },
  { id: 'maven', title: 'Maven repository', parts: ['.m2', 'repository'], verdict: 'optional', summary: 'Libraries Maven downloaded. They download again on the next build.', trashable: true },
  { id: 'go', title: 'Go modules', parts: ['go', 'pkg', 'mod'], verdict: 'optional', summary: 'Modules Go downloaded. They download again on the next build.', trashable: true },
  { id: 'downloads', title: 'Downloads', parts: ['Downloads'], verdict: 'optional', summary: 'Things you downloaded. Open it and pick what you no longer need.', childrenTrashable: true },
  { id: 'trash', title: 'Trash', parts: ['.local', 'share', 'Trash'], verdict: 'keep', summary: 'Already in the Trash. Empty it on that machine to free the space.' }
]

const WINDOWS: Spec[] = [
  { id: 'temp', title: 'Temporary files', parts: ['Temp'], base: 'localAppData', verdict: 'clear', summary: 'Files apps and installers left behind. Windows does not need them.', childrenTrashable: true },
  { id: 'crash-dumps', title: 'Crash dumps', parts: ['CrashDumps'], base: 'localAppData', verdict: 'clear', summary: 'Memory dumps from apps that crashed. Only useful for debugging.', trashable: true, childrenTrashable: true },
  { id: 'chrome-cache', title: 'Chrome cache', parts: ['Google', 'Chrome', 'User Data', 'Default', 'Cache'], base: 'localAppData', verdict: 'clear', summary: 'Web pages Chrome saved to load faster. It downloads them again.', trashable: true },
  { id: 'edge-cache', title: 'Edge cache', parts: ['Microsoft', 'Edge', 'User Data', 'Default', 'Cache'], base: 'localAppData', verdict: 'clear', summary: 'Web pages Edge saved to load faster. It downloads them again.', trashable: true },
  { id: 'npm', title: 'npm cache', parts: ['npm-cache'], base: 'localAppData', verdict: 'clear', summary: CACHE, trashable: true },
  { id: 'yarn', title: 'Yarn cache', parts: ['Yarn', 'Cache'], base: 'localAppData', verdict: 'clear', summary: CACHE, trashable: true },
  { id: 'pip', title: 'pip cache', parts: ['pip', 'Cache'], base: 'localAppData', verdict: 'clear', summary: CACHE, trashable: true },
  { id: 'pnpm', title: 'pnpm store', parts: ['pnpm', 'store'], base: 'localAppData', verdict: 'optional', summary: 'Packages pnpm shares between projects. They download again when needed.', trashable: true },
  { id: 'cargo', title: 'Cargo downloads', parts: ['.cargo', 'registry'], verdict: 'clear', summary: CACHE, trashable: true },
  { id: 'gradle', title: 'Gradle caches', parts: ['.gradle', 'caches'], verdict: 'clear', summary: CACHE, trashable: true },
  { id: 'downloads', title: 'Downloads', parts: ['Downloads'], verdict: 'optional', summary: 'Things you downloaded. Open it and pick what you no longer need.', childrenTrashable: true }
]

const SPECS: Record<RemoteOs, Spec[]> = { mac: MAC, linux: LINUX, windows: WINDOWS }

export function catalog(os: RemoteOs, home: string, env: { LOCALAPPDATA?: string } = {}): PlaceSpec[] {
  const sep = os === 'windows' ? '\\' : '/'
  const join = (...parts: string[]) => parts.map((part, index) => (index === 0 ? part.replace(/[\\/]+$/, '') : part)).join(sep)
  const localAppData = env.LOCALAPPDATA && env.LOCALAPPDATA.length > 0 ? env.LOCALAPPDATA : join(home, 'AppData', 'Local')
  return SPECS[os].map((spec) => ({
    id: spec.id,
    title: spec.title,
    path: join(spec.base === 'localAppData' ? localAppData : home, ...spec.parts),
    verdict: spec.verdict,
    summary: spec.summary,
    trashable: spec.trashable ?? false,
    childrenTrashable: spec.childrenTrashable ?? false
  }))
}

export function currentOs(platform: NodeJS.Platform): RemoteOs | null {
  if (platform === 'darwin') return 'mac'
  if (platform === 'win32') return 'windows'
  if (platform === 'linux') return 'linux'
  return null
}
