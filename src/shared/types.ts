export type Verdict = 'mandatory' | 'keep' | 'optional' | 'clear'

export interface VolumeInfo {
  name: string
  totalBytes: number
  usedBytes: number
  freeBytes: number
}

export type EntryKind = 'folder' | 'file' | 'app'

export interface SavedFolderEntry {
  name: string
  path: string
  bytes: number
  kind: EntryKind
  sized: boolean
}

// A folder Spaera has listed, including sizes that are still arriving. Stored so leaving the folder does not throw the work away.
export interface SavedFolder {
  path: string
  bytes: number
  limited: boolean
  complete: boolean
  entries: SavedFolderEntry[]
}

export interface StorageChild {
  name: string
  path: string
  bytes: number
  verdict: Verdict
  summary: string
  trashable: boolean
  kind?: EntryKind
}

export interface StorageItem {
  id: string
  title: string
  path: string
  bytes: number
  verdict: Verdict
  group: string
  summary: string
  detail: string
  children: StorageChild[]
  trashable: boolean
  liftFromParent: boolean
  shadow: boolean
  complete: boolean
  limited: boolean
}

export interface ScanEvent {
  // `item` also arrives between scans, when a row changed on disk; `gone` when what a row showed is no longer there.
  type: 'start' | 'status' | 'item' | 'gone' | 'done' | 'error'
  total?: number
  completed?: number
  message?: string
  item?: StorageItem
  limited?: number
}

export interface TrashResult {
  ok: boolean
  error?: string
  // Size Spaera had measured for what moved, when it knew one.
  bytes?: number
  // Ids in Spaera's list of what it moved, for Put back.
  moved?: number[]
}

export interface TrashTarget {
  path: string
  title: string
  verdict: Verdict
  summary: string
  bytes?: number
}

export interface TrashBatchResult {
  trashed: string[]
  error?: string
  // Measured sizes of the paths that actually moved. Paths inside one of them are left out.
  sizes?: Record<string, number>
  // Ids in Spaera's list of what it moved, for Put back. Things Finder gave no place for are left out.
  moved?: number[]
}

// Something Spaera moved to the Bin, listed until the Bin is emptied or 30 days pass.
export interface MovedItem {
  id: number
  // Where it was, as it is on disk.
  path: string
  name: string
  bytes: number
  movedAt: number
}

// One part of what macOS calls System Data. Spaera explains these and moves none of them.
export interface SystemPart {
  id: string
  title: string
  // Null when macOS does not say.
  bytes: number | null
  summary: string
  detail: string
  path: string | null
}

// The menu bar item and the low-space note. Rust reads free space itself, so both work with the window closed.
export interface MenuBarPrefs {
  shown: boolean
  // Notify once when free space drops under this many GB. Zero is off.
  alertGb: 0 | 10 | 20 | 50
}

export interface PutBackResult {
  // Paths that are back where they were.
  restored: string[]
  error?: string
}

export interface SavedScan {
  scannedAt: number
  limited: number
  items: StorageItem[]
}

// Facts about one row, found while it was measured. Roomy rows show them instead of a summary every row in the folder shares.
export interface EntryDetail {
  // What the row looks like from its contents, such as "Rust project" or "Video".
  kind?: string
  // Items directly inside a folder.
  items?: number
  // The biggest thing directly inside, named exactly as it is on disk.
  largest?: { name: string; bytes: number }
  // The newest change anywhere inside, in milliseconds since 1970.
  modified?: number
}

export interface FolderEntry {
  name: string
  path: string
  bytes: number
  kind: EntryKind
  verdict: Verdict
  summary: string
  trashable: boolean
  // False while this row's size is still on its way. bytes is 0 until then.
  measured: boolean
  detail?: EntryDetail
}

export interface FolderListing {
  path: string
  name: string
  bytes: number
  verdict: Verdict
  summary: string
  trashable: boolean
  entries: FolderEntry[]
  smallerCount: number
  smallerBytes: number
  limited: boolean
  // True until sizes for this visit have finished arriving.
  measuring: boolean
  // Ties a listing to the measurement that produced it, so a slower older pass cannot overwrite a newer one.
  token: number
}

// A batch of sizes for a folder that is already on screen, or the finished list.
export interface FolderUpdate {
  path: string
  token: number
  bytes: number
  sizes: { path: string; bytes: number; detail?: EntryDetail }[]
  entries: FolderEntry[] | null
  smallerCount: number
  smallerBytes: number
  measuring: boolean
  limited: boolean
}

// Finder icons drawn for both appearances. The window picks one from the current theme.
export interface FileIconSet {
  light: string
  dark: string
}

// An open folder measured again. Without a listing it is either gone, or worth asking about again a little later.
export interface FolderRefresh {
  gone: boolean
  listing?: FolderListing
}

export type FolderResult = { ok: true; listing: FolderListing } | { ok: false; error: string }

export type AssistantTarget = 'copy' | 'chatgpt' | 'claude' | 'cursor' | 'codex'

export interface AssistantResult {
  ok: boolean
  notice?: string
  error?: string
}

export interface AppMeta {
  version: string
}

export interface ItemInfo {
  modified: number
  created: number | null
  opened: number | null
  items: number | null
  hidden: boolean
  link: boolean
}

export type ThemeChoice = 'system' | 'light' | 'dark'

export interface UpdateInfo {
  version: string
  // Release notes as written on GitHub, shown as plain text.
  notes: string
  pageUrl: string
  // The zipped app for this Mac's architecture, when the release has one.
  asset: { name: string; url: string; bytes: number } | null
}

export type UpdateProgress = { received: number; total: number }

export type ActivityKind =
  | 'scan'
  | 'folder'
  | 'trash'
  | 'empty-bin'
  | 'volume'
  | 'saved'
  | 'info'
  | 'icons'
  | 'update'
  | 'download'
  | 'tools'
  | 'tool-clean'
  | 'worktrees'
  | 'worktree-remove'
  | 'put-back'
  | 'system-data'

// Work running in the background. The window words it from `kind`; `target` is a name as it is on disk.
export interface ActivityTask {
  id: number
  kind: ActivityKind
  target?: string
  done?: number
  total?: number
  startedAt: number
}

export type DevToolId =
  | 'docker-build-cache'
  | 'docker-images'
  | 'docker-containers'
  | 'docker-volumes'
  | 'npm'
  | 'pnpm'
  | 'yarn'
  | 'homebrew'
  | 'pip'
  | 'go'
  | 'simulators'
  | 'simulator-runtimes'

// A developer tool that can clean up after itself. Spaera runs only the fixed `command` for each one.
export interface DevTool {
  id: DevToolId
  name: string
  installed: boolean
  // The cleanup can run now (Docker, for example, has to be open).
  ready: boolean
  bytes: number | null
  // 'frees' when bytes is what the cleanup removes; 'holds' when it is everything the tool keeps.
  estimate: 'frees' | 'holds'
  note: string | null
  summary: string
  detail: string
  command: string
}

export interface DevCleanResult {
  ok: boolean
  error?: string
  // What the tool printed, trimmed to the end.
  output: string
  tool: DevTool | null
}

export type UpdateResult = { ok: true } | { ok: false; error: string }

export interface SuggestedFolder {
  path: string
  name: string
  // Why it is worth keeping an eye on, in a few words.
  summary: string
}

// linked: a checkout git lists. missing: git lists it, the folder is gone. orphan: a checkout whose repository no longer knows it.
export type WorktreeState = 'linked' | 'missing' | 'orphan'

// A git worktree: a second checkout of a repository, often made by a coding agent.
export interface Worktree {
  path: string
  // The folder's name exactly as it is on disk.
  name: string
  // The repository's main folder, or null when it is gone.
  repo: string | null
  state: WorktreeState
  branch: string | null
  head: string | null
  bytes: number
  // Files changed or added and not committed.
  changes: number
  // Commits the branch has that its upstream does not; null without an upstream.
  unpushed: number | null
  mergedInto: string | null
  // Detached commits no branch, tag or remote holds.
  onlyHere: boolean
  locked: string | null
  // The coding agent whose folder it sits in, such as Claude Code or Cursor.
  madeBy: string | null
  committed: number | null
  verdict: Verdict
  summary: string
  // Rust decided Spaera may remove it. Checked again when it is asked to.
  removable: boolean
}

export interface WorktreeReport {
  // Git is installed. Without it only leftovers whose repository is gone are found.
  git: boolean
  worktrees: Worktree[]
}

export interface WorktreeResult {
  ok: boolean
  error?: string
  // Rows that no longer exist: the one removed, and any missing ones git forgot at the same time.
  gone: string[]
  bytes: number
}

// Settings › Claude: whether Claude may use Spaera, and how to add Spaera to Claude.
export interface ClaudePrefs {
  enabled: boolean
  // The command Claude runs, with --mcp.
  command: string
  desktopAdded: boolean
  desktopFound: boolean
}

// Claude asked to move these to the Bin. Rust already checked each one; the person answers in the Move to Bin dialog.
export interface ClaudeRequest {
  id: number
  targets: TrashTarget[]
  reason: string
}

export interface ClaudeAnswer {
  approved: boolean
  trashed: string[]
  moved: number[]
  bytes: number
  error?: string
}

export interface StowApi {
  meta: () => Promise<AppMeta>
  getVolume: () => Promise<VolumeInfo>
  loadScan: () => Promise<SavedScan | null>
  emptyTrash: () => Promise<TrashResult>
  scan: () => Promise<{ started: boolean }>
  reveal: (filePath: string) => Promise<void>
  trash: (filePath: string) => Promise<TrashResult>
  trashMany: (paths: string[]) => Promise<TrashBatchResult>
  openFolder: (filePath: string) => Promise<FolderResult>
  goTo: (filePath: string) => Promise<FolderResult>
  onFolderUpdate: (listener: (update: FolderUpdate) => void) => () => void
  // Measures again only what changed on disk since the folder was last measured.
  refreshFolder: (path: string) => Promise<FolderRefresh>
  // The folder opened last, or something inside it, changed on disk.
  onFolderChanged: (listener: (path: string) => void) => () => void
  pickFolder: () => Promise<string | null>
  // Common folders on this Mac that exist, like Downloads and Desktop, for the sidebar to offer.
  suggestedFolders: () => Promise<SuggestedFolder[]>
  info: (filePath: string) => Promise<ItemInfo | null>
  setTheme: (choice: ThemeChoice) => Promise<void>
  checkUpdate: () => Promise<UpdateInfo | null>
  // Downloads, checks and unpacks the update; installUpdate then swaps it in and restarts Spaera.
  downloadUpdate: () => Promise<UpdateResult>
  installUpdate: () => Promise<UpdateResult>
  openReleasePage: () => Promise<void>
  // Opens the help page on Spaera's website in the default browser.
  openHelp: () => Promise<void>
  // Machines: opens the Spaera Plus page (prices and checkout) on the website.
  openPlus: () => Promise<void>
  onUpdateProgress: (listener: (progress: UpdateProgress) => void) => () => void
  // The app menu's Check for Updates… item.
  onUpdateRequested: (listener: () => void) => () => void
  // The app menu's Settings… item (⌘,).
  onSettingsRequested: (listener: () => void) => () => void
  fileIcons: (paths: string[]) => Promise<Record<string, FileIconSet>>
  ask: (target: AssistantTarget, prompt: string) => Promise<AssistantResult>
  onEvent: (listener: (event: ScanEvent) => void) => () => void
  activity: () => Promise<ActivityTask[]>
  onActivity: (listener: (tasks: ActivityTask[]) => void) => () => void
  devTools: () => Promise<DevTool[]>
  cleanDevTool: (id: DevToolId) => Promise<DevCleanResult>
  worktrees: () => Promise<WorktreeReport>
  // Moves a clean worktree's folder to the Bin and runs git worktree prune; for a missing one, only the prune.
  removeWorktree: (path: string) => Promise<WorktreeResult>
  revealWorktree: (path: string) => Promise<void>
  // What Spaera moved to the Bin and can still put back, newest first.
  moved: () => Promise<MovedItem[]>
  putBack: (ids: number[]) => Promise<PutBackResult>
  // Folders Spaera never offers for the Bin, with everything inside them.
  leftAlone: () => Promise<string[]>
  setLeftAlone: (path: string, alone: boolean) => Promise<string[]>
  menuBar: () => Promise<MenuBarPrefs>
  setMenuBar: (prefs: MenuBarPrefs) => Promise<MenuBarPrefs>
  // What the last scan says is safe to delete, for the menu bar item and the low-space note.
  setReadyBytes: (bytes: number) => Promise<void>
  systemData: () => Promise<SystemPart[]>
  // Machines: the relay keys as one JSON string, kept in the Keychain. Null when none are saved yet.
  remoteVault: () => Promise<string | null>
  setRemoteVault: (value: string) => Promise<void>
  // Machines: a local notification that a paired machine is low on space.
  notifyMachineLow: (name: string, freeBytes: number) => Promise<void>
  // Claude: the local MCP server. Claude can read and ask; moves still need the person's yes here.
  claude: () => Promise<ClaudePrefs>
  setClaude: (enabled: boolean) => Promise<ClaudePrefs>
  // Adds Spaera to the Claude desktop app's settings file, keeping everything else in it.
  addClaudeDesktop: () => Promise<ClaudePrefs>
  claudeAnswer: (id: number, answer: ClaudeAnswer) => Promise<void>
  onClaudeRequest: (listener: (request: ClaudeRequest) => void) => () => void
  // Rust stopped waiting (no answer in five minutes, or Claude was turned off), so the dialog closes.
  onClaudeRequestClosed: (listener: (id: number) => void) => () => void
}
