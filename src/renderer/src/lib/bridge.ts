import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import type {
  ActivityTask,
  AppMeta,
  AssistantResult,
  AssistantTarget,
  ClaudeAnswer,
  ClaudePrefs,
  ClaudeRequest,
  DevCleanResult,
  DevTool,
  FileIconSet,
  FolderRefresh,
  FolderResult,
  FolderUpdate,
  ItemInfo,
  MenuBarPrefs,
  MovedItem,
  PutBackResult,
  SavedScan,
  ScanEvent,
  StowApi,
  SuggestedFolder,
  SystemPart,
  ThemeChoice,
  TrashBatchResult,
  TrashResult,
  UpdateInfo,
  UpdateProgress,
  UpdateResult,
  VolumeInfo,
  WorktreeReport,
  WorktreeResult
} from '@shared/types'

type Listener<T> = (payload: T) => void

function hub<T>(event: string): (listener: Listener<T>) => () => void {
  const listeners = new Set<Listener<T>>()
  let ready: Promise<UnlistenFn> | undefined
  const ensure = (): Promise<UnlistenFn> => {
    ready ??= listen<T>(event, (message) => {
      for (const listener of listeners) listener(message.payload)
    })
    return ready
  }
  void ensure()
  return (listener) => {
    listeners.add(listener)
    void ensure()
    return () => {
      listeners.delete(listener)
    }
  }
}

const onEvent = hub<ScanEvent>('scan:event')
const onFolderUpdate = hub<FolderUpdate>('folder:update')
const onFolderChanged = hub<string>('folder:changed')
const onUpdateProgress = hub<UpdateProgress>('update:progress')
const onUpdateRequested = hub<undefined>('update:requested')
const onSettingsRequested = hub<undefined>('settings:requested')
const onActivity = hub<ActivityTask[]>('activity:update')
const onClaudeRequest = hub<ClaudeRequest>('claude:request')
const onClaudeRequestClosed = hub<number>('claude:request-closed')

const api: StowApi = {
  meta: () => invoke<AppMeta>('meta'),
  getVolume: () => invoke<VolumeInfo>('getVolume'),
  loadScan: () => invoke<SavedScan | null>('loadScan'),
  emptyTrash: () => invoke<TrashResult>('emptyTrash'),
  scan: () => invoke<{ started: boolean }>('scan'),
  reveal: (filePath) => invoke<void>('reveal', { path: filePath }),
  trash: (filePath) => invoke<TrashResult>('trash', { path: filePath }),
  trashMany: (paths) => invoke<TrashBatchResult>('trashMany', { paths }),
  openFolder: (filePath) => invoke<FolderResult>('openFolder', { path: filePath }),
  goTo: (filePath) => invoke<FolderResult>('goTo', { path: filePath }),
  onFolderUpdate,
  refreshFolder: (filePath) => invoke<FolderRefresh>('refreshFolder', { path: filePath }),
  onFolderChanged,
  pickFolder: () => invoke<string | null>('pickFolder'),
  suggestedFolders: () => invoke<SuggestedFolder[]>('suggestedFolders'),
  info: (filePath) => invoke<ItemInfo | null>('info', { path: filePath }),
  setTheme: (choice: ThemeChoice) => invoke<void>('setTheme', { choice }),
  checkUpdate: () => invoke<UpdateInfo | null>('checkUpdate'),
  downloadUpdate: () => invoke<UpdateResult>('downloadUpdate'),
  installUpdate: () => invoke<UpdateResult>('installUpdate'),
  openReleasePage: () => invoke<void>('openReleasePage'),
  openHelp: () => invoke<void>('openHelp'),
  openPlus: () => invoke<void>('openPlus'),
  onUpdateProgress,
  onUpdateRequested: (listener) => onUpdateRequested(() => listener()),
  onSettingsRequested: (listener) => onSettingsRequested(() => listener()),
  fileIcons: (paths) => invoke<Record<string, FileIconSet>>('fileIcons', { paths }),
  ask: (target: AssistantTarget, prompt: string) => invoke<AssistantResult>('ask', { target, prompt }),
  onEvent,
  activity: () => invoke<ActivityTask[]>('activity'),
  onActivity,
  devTools: () => invoke<DevTool[]>('devTools'),
  cleanDevTool: (id) => invoke<DevCleanResult>('cleanDevTool', { id }),
  worktrees: () => invoke<WorktreeReport>('worktrees'),
  removeWorktree: (filePath) => invoke<WorktreeResult>('removeWorktree', { path: filePath }),
  revealWorktree: (filePath) => invoke<void>('revealWorktree', { path: filePath }),
  moved: () => invoke<MovedItem[]>('moved'),
  putBack: (ids) => invoke<PutBackResult>('putBack', { ids }),
  leftAlone: () => invoke<string[]>('leftAlone'),
  setLeftAlone: (filePath, alone) => invoke<string[]>('setLeftAlone', { path: filePath, alone }),
  menuBar: () => invoke<MenuBarPrefs>('menuBar'),
  setMenuBar: (prefs) => invoke<MenuBarPrefs>('setMenuBar', { shown: prefs.shown, alertGb: prefs.alertGb }),
  setReadyBytes: (bytes) => invoke<void>('setReadyBytes', { bytes }),
  systemData: () => invoke<SystemPart[]>('systemData'),
  remoteVault: () => invoke<string | null>('remoteVault'),
  notifyMachineLow: (name, freeBytes) => invoke<void>('notifyMachineLow', { name, freeBytes }),
  setRemoteVault: (value) => invoke<void>('setRemoteVault', { value }),
  claude: () => invoke<ClaudePrefs>('claude'),
  setClaude: (enabled) => invoke<ClaudePrefs>('setClaude', { enabled }),
  addClaudeDesktop: () => invoke<ClaudePrefs>('addClaudeDesktop'),
  claudeAnswer: (id: number, answer: ClaudeAnswer) => invoke<void>('claudeAnswer', { id, answer }),
  onClaudeRequest,
  onClaudeRequestClosed
}

window.stow = api
