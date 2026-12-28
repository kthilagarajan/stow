import { useCallback, useEffect, useMemo, useState } from 'react'
import { Copy, Eraser, FolderOpen, Trash2, X } from 'lucide-react'
import { readyToFree } from '@shared/ready'
import { segmentTotals } from '@shared/segments'
import type { DevToolId, TrashTarget } from '@shared/types'
import { MovedBanner, type LastMove } from '@/components/bin/MovedBanner'
import { RecentlyMoved } from '@/components/bin/RecentlyMoved'
import { FolderBrowser } from '@/components/browse/FolderBrowser'
import { ShelfView } from '@/components/browse/ShelfView'
import { useContextMenu } from '@/components/common/ContextMenu'
import { FolderSkeleton } from '@/components/common/Skeletons'
import { CleanToolDialog } from '@/components/dialogs/CleanToolDialog'
import { EmptyTrashDialog } from '@/components/dialogs/EmptyTrashDialog'
import { GoToDialog } from '@/components/dialogs/GoToDialog'
import { RemoveWorktreeDialog } from '@/components/dialogs/RemoveWorktreeDialog'
import { TrashDialog } from '@/components/dialogs/TrashDialog'
import { UpdateDialog } from '@/components/dialogs/UpdateDialog'
import { GroupDetails } from '@/components/inspector/GroupDetails'
import { Inspector } from '@/components/inspector/Inspector'
import { AccessNote } from '@/components/layout/AccessNote'
import { ReadyDialog } from '@/components/ready/ReadyDialog'
import { ReadyNote } from '@/components/ready/ReadyNote'
import { AppHeader } from '@/components/layout/AppHeader'
import { ShelfNav } from '@/components/layout/ShelfNav'
import { StorageWall } from '@/components/layout/StorageWall'
import { FleetDialog } from '@/components/remote/FleetDialog'
import { MachineDetails } from '@/components/remote/MachineDetails'
import { MachinePane, RemoteNav, remoteTotals } from '@/components/remote/MachinesView'
import { MachinesSettings } from '@/components/remote/MachinesSettings'
import { MachineSwitcher } from '@/components/remote/MachineSwitcher'
import { canMove, NO_FOCUS, type RemoteFocus, type RemoteTarget } from '@/components/remote/focus'
import { PairDialog } from '@/components/remote/PairDialog'
import { RemoteTrashDialog } from '@/components/remote/RemoteTrashDialog'
import { ClaudeSettings } from '@/components/settings/ClaudeSettings'
import { LeftAloneSettings } from '@/components/settings/LeftAloneSettings'
import { MenuBarSettings } from '@/components/settings/MenuBarSettings'
import { SettingsDialog, type Pane } from '@/components/settings/SettingsDialog'
import { canPair } from '@shared/remote/plan'
import { SystemDataView } from '@/components/system/SystemDataView'
import { SystemPartDetails } from '@/components/system/SystemPartDetails'
import { DevToolDetails } from '@/components/tools/DevToolDetails'
import { DevToolsView } from '@/components/tools/DevToolsView'
import { WorktreeDetails } from '@/components/worktrees/WorktreeDetails'
import { WorktreesView } from '@/components/worktrees/WorktreesView'
import { ScrollArea } from '@/components/ui/scroll-area'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useActivity } from '@/hooks/useActivity'
import { useAutoScan } from '@/hooks/useAutoScan'
import { useClaudeRequest } from '@/hooks/useClaude'
import { useBrowse } from '@/hooks/useBrowse'
import { useDevTools } from '@/hooks/useDevTools'
import { copyPathAction, revealAction, useFileMenu } from '@/hooks/useFileMenu'
import { useLeftAlone } from '@/hooks/useLeftAlone'
import { useMachineAlerts } from '@/hooks/useMachineAlerts'
import { useMenuBar } from '@/hooks/useMenuBar'
import { useMoved } from '@/hooks/useMoved'
import { usePlaces } from '@/hooks/usePlaces'
import { useRemote } from '@/hooks/useRemote'
import type { PickedGroup } from '@/hooks/useSelection'
import { useShortcut } from '@/hooks/useShortcut'
import { useCompact, useSidebarSections } from '@/hooks/useStoredFlag'
import { useStow } from '@/hooks/useStow'
import { useSystemData } from '@/hooks/useSystemData'
import { useTheme } from '@/hooks/useTheme'
import { useUpdate } from '@/hooks/useUpdate'
import { useWorktrees } from '@/hooks/useWorktrees'
import { BIN } from '@/lib/bin'
import { formatScannedAt } from '@/lib/format'
import { binFor, REMOTE_ENABLED, statusLine } from '@/lib/remote'
import { shelves, type ShelfId } from '@/lib/verdicts'

export function App() {
  const {
    available,
    state,
    busyPath,
    emptying,
    emptyError,
    dismissEmptyError,
    dismissActionError,
    reveal,
    trashMany,
    emptyTrash,
    noteMoved,
    refreshVolumeOnceSettled,
    rescan
  } = useStow()
  const browse = useBrowse()
  const update = useUpdate()
  const activity = useActivity()
  const devTools = useDevTools()
  const worktrees = useWorktrees()
  const moved = useMoved()
  const systemData = useSystemData()
  const [systemPartId, setSystemPartId] = useState<string | null>(null)
  const [lastMove, setLastMove] = useState<LastMove | null>(null)
  const alone = useLeftAlone()
  const claude = useClaudeRequest()
  const [reviewing, setReviewing] = useState(false)
  const [menuBar, setMenuBar] = useMenuBar()
  const { places, suggestions, add: addPlace, remove: removePlace, hideSuggestion } = usePlaces()
  const [shelf, setShelf] = useState<ShelfId>('everything')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  // Two or more rows picked in the middle pane; the details pane shows them together.
  const [group, setGroup] = useState<PickedGroup | null>(null)
  const [trashTargets, setTrashTargets] = useState<TrashTarget[] | null>(null)
  const [confirmEmpty, setConfirmEmpty] = useState(false)
  const [goingTo, setGoingTo] = useState(false)
  // Developer tools and Git worktrees replace the shelves in the middle and details panes.
  const [panel, setPanel] = useState<'tools' | 'worktrees' | null>(null)
  const showTools = panel === 'tools'
  const showWorktrees = panel === 'worktrees'
  const [toolId, setToolId] = useState<DevToolId | null>(null)
  const [confirmTool, setConfirmTool] = useState<DevToolId | null>(null)
  // With Machines on, the header switcher picks the machine the window shows; no machine means this Mac.
  const [remoteFocus, setRemoteFocus] = useState<RemoteFocus>(NO_FOCUS)
  const [pairOpen, setPairOpen] = useState(false)
  const [fleetOpen, setFleetOpen] = useState(false)
  const [remoteTrash, setRemoteTrash] = useState<RemoteTarget | null>(null)
  const remote = useRemote(REMOTE_ENABLED)
  useMachineAlerts(remote)
  const machine = (REMOTE_ENABLED && remote.machines?.find((entry) => entry.id === remoteFocus.machineId)) || null
  const machineView = remote.view(machine?.id ?? null)
  const [worktreePath, setWorktreePath] = useState<string | null>(null)
  const [confirmWorktree, setConfirmWorktree] = useState<string | null>(null)
  const [compact, setCompact] = useCompact()
  const sidebar = useSidebarSections()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsPane, setSettingsPane] = useState<Pane | undefined>(undefined)
  const { theme, choose: chooseTheme } = useTheme()
  const [autoScan, setAutoScan] = useAutoScan({ loaded: state.loaded, scanning: state.scanning, scannedAt: state.scannedAt, scan: rescan })
  const activeShelf = shelves.find((entry) => entry.id === shelf) ?? shelves[0]
  // Not sorted on the storage bar opens System Data in place of a shelf.
  const showSystem = !panel && shelf === 'other'

  // Compact tightens the whole window, not only the rows: components read it through the `compact:` variant.
  useEffect(() => {
    document.documentElement.dataset.density = compact ? 'compact' : 'roomy'
  }, [compact])

  useShortcut('g', () => setGoingTo(true), { shift: true })

  // Hiding a sidebar section in Settings while it is open goes back to the shelves.
  useEffect(() => {
    if ((panel === 'tools' && !sidebar.shown.tools) || (panel === 'worktrees' && !sidebar.shown.worktrees)) setPanel(null)
  }, [panel, sidebar.shown.tools, sidebar.shown.worktrees])

  // The app menu's Settings… item, which also owns ⌘,.
  useEffect(() => window.stow?.onSettingsRequested(() => openSettings()), [])

  // A machine forgotten while it shows sends the window back to this Mac.
  useEffect(() => {
    if (remoteFocus.machineId && remote.machines && !machine) setRemoteFocus(NO_FOCUS)
  }, [remote.machines, machine, remoteFocus.machineId])

  // Switching shelves starts fresh: no folder open, nothing in the details pane.
  useEffect(() => {
    browse.reset()
    setSelectedId(null)
  }, [shelf])

  // A fresh scan replaces every row, so nothing picked before still means anything.
  useEffect(() => {
    if (state.scanning && state.completed === 0) {
      setSelectedId(null)
      browse.reset()
    }
  }, [state.scanning, state.completed])

  const totals = useMemo(
    () => segmentTotals(state.items, state.volume?.usedBytes ?? 0, state.volume?.freeBytes ?? 0),
    [state.items, state.volume]
  )
  const plan = useMemo(() => readyToFree(state.items, alone.paths), [state.items, alone.paths])
  const readyBytes = state.done ? plan.safeBytes : 0
  // The menu bar item and the low-space note quote what the last scan found.
  useEffect(() => {
    if (state.loaded && !state.scanning) void window.stow?.setReadyBytes(readyBytes).catch(() => {})
  }, [readyBytes, state.loaded, state.scanning])
  const selected = state.items.find((item) => item.id === selectedId) ?? null
  const progress = state.total > 0 ? Math.min(100, (state.completed / state.total) * 100) : 0
  const trashItem = state.items.find((item) => item.id === 'trash')
  const openPath = (filePath: string, label?: string, summary?: string) => {
    dismissActionError()
    void browse.open(filePath, label, summary)
  }
  const tool = devTools.tools?.find((entry) => entry.id === toolId) ?? null
  const worktree = worktrees.report?.worktrees.find((entry) => entry.path === worktreePath) ?? null
  const activePlace = !panel && places.some((place) => place.path === browse.stack[0]?.path) ? (browse.stack[0]?.path ?? null) : null

  // The details pane shows what went wrong with its own row. Without one there, it goes under the storage bar.
  const inspecting = !panel && !(showSystem && !browse.current) && Boolean(group ?? browse.focus ?? selected)
  const unseenError = (inspecting ? null : state.actionError) ?? (showSystem && !browse.current ? browse.error : null)

  // A new click in the list moves on from what went wrong before. Rows also change on their own after a move, and that must not hide why it failed.
  function moveOn(): void {
    if (state.actionError) dismissActionError()
    if (browse.error) browse.fail(null)
  }

  const showMenu = useContextMenu()
  const fileMenu = useFileMenu({ busyPath, onOpen: openPath, onReveal: (filePath) => void reveal(filePath), onTrash: setTrashTargets })

  const dismissMove = useCallback(() => setLastMove(null), [])

  async function moveToBin(targets: TrashTarget[]): Promise<{ trashed: string[]; moved: number[]; bytes: number }> {
    if (targets.length === 0) return { trashed: [], moved: [], bytes: 0 }
    const result = await trashMany(targets)
    if (result.trashed.length > 0) {
      browse.forget(result.trashed)
      setLastMove({ ids: result.moved, count: result.trashed.length, bytes: result.bytes, at: Date.now() })
    }
    return result
  }

  // Claude's request goes through the same dialog and the same move as the person's own, so every check and warning holds.
  function answerClaude(approved: boolean): void {
    const request = claude.request
    if (!request) return
    if (!approved) {
      claude.answer(request.id, { approved: false, trashed: [], moved: [], bytes: 0 })
      return
    }
    void moveToBin(request.targets)
      .then((result) => claude.answer(request.id, { approved: true, ...result }))
      .catch(() => claude.answer(request.id, { approved: true, trashed: [], moved: [], bytes: 0, error: 'Spaera could not move them.' }))
  }

  function selectShelf(id: ShelfId): void {
    setPanel(null)
    // Picking the shelf already active still closes whatever folder is open.
    if (id === shelf) {
      browse.reset()
      setSelectedId(null)
    }
    setShelf(id)
    if (id === 'other' && !systemData.parts) void systemData.check()
  }

  function openTools(): void {
    setPanel('tools')
    browse.reset()
    setSelectedId(null)
    if (!devTools.tools) void devTools.check()
  }

  function openWorktrees(): void {
    setPanel('worktrees')
    browse.reset()
    setSelectedId(null)
    if (!worktrees.report) void worktrees.check()
  }

  // From the sidebar, where no dialog is open to show what went wrong.
  function visitPlace(filePath: string): void {
    void goTo(filePath).then((failure) => failure && browse.fail(failure))
  }

  // Resolves to an error to show, or null once the folder is open; either way it lands in the sidebar.
  function goTo(filePath: string): Promise<string | null> {
    setPanel(null)
    setRemoteFocus(NO_FOCUS)
    setSelectedId(null)
    return browse.goTo(filePath, addPlace)
  }

  function switchMachine(machineId: string | null): void {
    setRemoteFocus(machineId ? { machineId, placeId: null, picked: null } : NO_FOCUS)
    if (!machineId) return
    // The first visit to a live machine scans it, the way the first look at a shelf shows what is there.
    const target = remote.machines?.find((entry) => entry.id === machineId)
    const view = remote.view(machineId)
    if (target?.online && !view.scan && !view.scanning) remote.scan(machineId)
  }

  function openSettings(pane?: Pane): void {
    setSettingsPane(pane)
    setSettingsOpen(true)
  }

  function openMachinesSettings(): void {
    openSettings('machines')
  }

  // Without Spaera Plus room for another machine, pairing starts in Settings › Machines, where the plan is.
  function openPairing(): void {
    const paired = (remote.machines?.length ?? 0) + remote.unverified.length
    if (!remote.plan || !canPair(remote.plan, paired)) {
      if (!settingsOpen) openMachinesSettings()
      return
    }
    setPairOpen(true)
    remote.pair()
  }

  async function addFolder(): Promise<void> {
    const picked = await window.stow?.pickFolder()
    if (picked) visitPlace(picked)
  }

  if (!available) {
    return (
      <main className="grid h-full place-items-center px-6">
        <p className="max-w-sm text-center text-sm leading-relaxed">Open this window from the Spaera app to read this Mac.</p>
      </main>
    )
  }

  return (
    <TooltipProvider>
      <div className="flex h-full min-h-0 flex-col">
        <AppHeader
          volume={state.volume}
          scanning={machine ? machineView.scanning : state.scanning}
          scanned={machine ? Boolean(machineView.scan) : state.done}
          progress={machine ? 0 : progress}
          onScan={machine ? () => remote.scan(machine.id) : rescan}
          note={
            machine
              ? machineView.scanning
                ? `Scanning ${machine.name}…`
                : machineView.scan
                  ? formatScannedAt(machineView.scan.scannedAt)
                  : statusLine(machine)
              : state.scanning || !state.scannedAt
                ? state.status
                : formatScannedAt(state.scannedAt)
          }
          switcher={
            REMOTE_ENABLED ? (
              <MachineSwitcher
                remote={remote}
                volume={state.volume}
                selected={machine}
                onSelect={switchMachine}
                onPair={openPairing}
                onManage={openMachinesSettings}
                onOverview={() => setFleetOpen(true)}
              />
            ) : undefined
          }
          update={
            update.info
              ? { version: update.info.version, downloading: update.phase === 'downloading', ready: update.phase === 'ready', onOpen: update.request }
              : null
          }
        />

        {/* In compact the rows above the panels are short, so a hairline under the disk keeps them from running together. */}
        <section className="px-5 pt-4 pb-3 compact:border-line/70 compact:mb-2.5 compact:border-b compact:px-4 compact:pt-3.5 compact:pb-3" aria-label="Disk">
          {machine ? (
            <StorageWall
              totals={machineView.scan ? remoteTotals(machineView.scan) : totals}
              active="everything"
              onSelect={() => setRemoteFocus({ machineId: machine.id, placeId: null, picked: null })}
              ready={Boolean(machineView.scan)}
              compact={compact}
            />
          ) : (
            <>
              {state.volumeError && <p className="text-coral mb-2 text-sm">{state.volumeError}</p>}
              <StorageWall totals={totals} active={shelf} onSelect={selectShelf} ready={Boolean(state.volume)} compact={compact} />
              {state.done && !state.scanning && <ReadyNote plan={plan} onReview={() => setReviewing(true)} />}
              {state.done && <AccessNote limited={state.limited} />}
              {unseenError && (
                <p role="alert" className="text-coral mt-2 flex items-center gap-2 text-sm">
                  <span className="min-w-0">{unseenError}</span>
                  <button
                    type="button"
                    aria-label="Hide this message"
                    title="Hide this message"
                    onClick={moveOn}
                    className="hover:bg-fog focus-visible:outline-harbor grid size-6 shrink-0 place-items-center rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2"
                  >
                    <X className="size-3.5" aria-hidden />
                  </button>
                </p>
              )}
            </>
          )}
        </section>

        <div className="grid min-h-0 flex-1 grid-cols-[244px_minmax(0,1fr)_332px] grid-rows-[minmax(0,1fr)] gap-3 px-3 pb-3 compact:grid-cols-[228px_minmax(0,1fr)_300px] compact:gap-2 compact:px-2 compact:pb-2">
          {machine ? (
            <RemoteNav remote={remote} machine={machine} focus={remoteFocus} onFocus={setRemoteFocus} onManage={openMachinesSettings} />
          ) : (
            <ShelfNav
              active={shelf}
              onSelect={selectShelf}
              totals={totals}
              items={state.items}
              used={state.volume?.usedBytes ?? 0}
              version={state.version}
              trashBytes={trashItem?.bytes ?? 0}
              loading={!state.loaded || !state.volume}
              emptying={emptying}
              emptyError={emptyError}
              onDismissEmptyError={dismissEmptyError}
              activity={activity}
              tools={showTools}
              onTools={sidebar.shown.tools ? openTools : null}
              worktrees={showWorktrees}
              onWorktrees={sidebar.shown.worktrees ? openWorktrees : null}
              worktreeBytes={worktrees.report ? worktrees.report.worktrees.reduce((sum, entry) => sum + entry.bytes, 0) : null}
              places={places}
              activePlace={activePlace}
              onPlace={(place) => visitPlace(place.path)}
              onPlaceMenu={(event, place) =>
                showMenu(event, place.name, [
                  [
                    { label: 'Open', icon: FolderOpen, onSelect: () => visitPlace(place.path) },
                    // Rust only reveals what this window has measured, and an unopened folder may not be.
                    ...(place.path === activePlace ? [revealAction(() => void reveal(place.path))] : []),
                    copyPathAction(place.path)
                  ],
                  [{ label: 'Remove from sidebar', icon: X, onSelect: () => removePlace(place.path) }]
                ])
              }
              onAddPlace={() => void addFolder()}
              onRemovePlace={removePlace}
              suggestions={sidebar.shown.suggested ? suggestions : []}
              onSuggestion={(folder) => visitPlace(folder.path)}
              onSuggestionMenu={(event, folder) =>
                showMenu(event, folder.name, [
                  [{ label: 'Open', icon: FolderOpen, onSelect: () => visitPlace(folder.path) }, copyPathAction(folder.path)],
                  [{ label: 'Stop suggesting', icon: X, onSelect: () => hideSuggestion(folder.path) }]
                ])
              }
              onHideSuggestion={hideSuggestion}
              onHideSuggested={() => sidebar.show('suggested', false)}
              onEmptyTrash={() => setConfirmEmpty(true)}
              onSettings={() => openSettings()}
            />
          )}
          <main onClickCapture={moveOn} className="group/pane bg-sheet relative flex min-h-0 min-w-0 flex-col rounded-2xl compact:rounded-xl">
            {machine ? (
              <MachinePane
                remote={remote}
                machine={machine}
                focus={remoteFocus}
                compact={compact}
                onFocus={setRemoteFocus}
                onMenu={(event, target, onOpen) =>
                  showMenu(event, target.title, [
                    [...(onOpen ? [{ label: 'Look inside', icon: FolderOpen, onSelect: onOpen }] : []), copyPathAction(target.path)],
                    canMove(target)
                      ? [
                          {
                            label: `Move to ${binFor(target.machine.os)}…`,
                            icon: Trash2,
                            danger: true,
                            disabled: !target.machine.online || machineView.moving.includes(target.path),
                            onSelect: () => setRemoteTrash(target)
                          }
                        ]
                      : []
                  ])
                }
              />
            ) : showTools ? (
              <DevToolsView
                tools={devTools.tools}
                checking={devTools.checking}
                selectedId={toolId}
                compact={compact}
                onSelect={setToolId}
                onMenu={(event, entry) => {
                  setToolId(entry.id)
                  showMenu(event, entry.name, [
                    [{ label: 'Copy command', icon: Copy, onSelect: () => void window.stow?.ask('copy', entry.command) }],
                    [{ label: 'Clean up…', icon: Eraser, danger: true, disabled: !entry.ready || devTools.cleaning === entry.id, onSelect: () => setConfirmTool(entry.id) }]
                  ])
                }}
                onCheck={() => void devTools.check()}
              />
            ) : showWorktrees ? (
              <WorktreesView
                worktrees={worktrees.report?.worktrees ?? null}
                git={worktrees.report?.git ?? true}
                checking={worktrees.checking}
                selectedPath={worktreePath}
                compact={compact}
                onSelect={setWorktreePath}
                onMenu={(event, entry) => {
                  setWorktreePath(entry.path)
                  const missing = entry.state === 'missing'
                  showMenu(event, entry.name, [
                    [...(missing ? [] : [revealAction(() => void window.stow?.revealWorktree(entry.path))]), copyPathAction(entry.path)],
                    entry.removable
                      ? [
                          {
                            label: missing ? 'Tidy git’s list…' : `Move to ${BIN}…`,
                            icon: missing ? Eraser : Trash2,
                            danger: true,
                            disabled: worktrees.removing === entry.path,
                            onSelect: () => setConfirmWorktree(entry.path)
                          }
                        ]
                      : []
                  ])
                }}
                onCheck={() => void worktrees.check()}
              />
            ) : showSystem && !browse.current ? (
              <SystemDataView
                parts={systemData.parts}
                unsorted={totals.other}
                checking={systemData.checking}
                selectedId={systemPartId}
                compact={compact}
                onSelect={setSystemPartId}
                onMenu={(event, part) => {
                  setSystemPartId(part.id)
                  showMenu(event, part.title, [part.path ? [copyPathAction(part.path)] : []])
                }}
                onCheck={() => void systemData.check()}
              />
            ) : browse.opening && !browse.current ? (
              <FolderSkeleton compact={compact} />
            ) : browse.current ? (
              <FolderBrowser
                stack={browse.stack}
                shelfLabel={activeShelf.label}
                opening={browse.opening}
                error={browse.error}
                pickedPath={browse.picked?.path ?? null}
                compact={compact}
                onCrumb={browse.crumb}
                onOpen={(entry) => openPath(entry.path, entry.name, entry.summary)}
                onPick={browse.pick}
                onGroup={setGroup}
                onTrashMany={setTrashTargets}
                menu={fileMenu}
              />
            ) : (
              <ShelfView
                shelf={activeShelf}
                items={state.items}
                selectedId={selectedId}
                scanning={state.scanning}
                scanned={state.done}
                loaded={state.loaded}
                compact={compact}
                error={browse.error}
                onSelect={setSelectedId}
                onOpen={openPath}
                onGroup={setGroup}
                onTrashMany={setTrashTargets}
                menu={fileMenu}
              />
            )}
            {!machine && (
              <MovedBanner
                move={lastMove}
                onPutBack={moved.putBack}
                onEmpty={() => setConfirmEmpty(true)}
                onScan={() => {
                  setLastMove(null)
                  rescan()
                }}
                onDismiss={dismissMove}
              />
            )}
          </main>
          <aside className="min-h-0 min-w-0" aria-label="Details">
            <ScrollArea className="h-full">
              {machine ? (
                <div key={`${remoteFocus.machineId}:${remoteFocus.picked}`} className="fade-in h-full">
                  <MachineDetails remote={remote} focus={remoteFocus} onManage={openMachinesSettings} onTrash={setRemoteTrash} />
                </div>
              ) : showTools ? (
                <div key={tool?.id ?? 'none'} className="fade-in h-full">
                  <DevToolDetails
                    tool={tool}
                    cleaning={devTools.cleaning === tool?.id}
                    result={tool ? devTools.results[tool.id] : undefined}
                    onClean={() => setConfirmTool(tool?.id ?? null)}
                  />
                </div>
              ) : showWorktrees ? (
                <div key={worktree?.path ?? 'none'} className="fade-in h-full">
                  <WorktreeDetails
                    worktree={worktree}
                    removing={worktrees.removing === worktree?.path}
                    result={worktree ? worktrees.results[worktree.path] : undefined}
                    onRemove={() => setConfirmWorktree(worktree?.path ?? null)}
                    onReveal={() => worktree && void window.stow?.revealWorktree(worktree.path)}
                  />
                </div>
              ) : showSystem && !browse.current ? (
                <div key={systemPartId ?? 'none'} className="fade-in h-full">
                  <SystemPartDetails part={systemData.parts?.find((part) => part.id === systemPartId) ?? null} />
                </div>
              ) : group ? (
                <div key="group" className="fade-in h-full">
                  <GroupDetails
                    group={group}
                    busyPath={busyPath}
                    actionError={state.actionError}
                    onTrash={setTrashTargets}
                    onMenu={(event, row, onDrop) =>
                      showMenu(event, row.title, [
                        [revealAction(() => void reveal(row.path)), copyPathAction(row.path)],
                        [{ label: 'Take out of selection', icon: X, onSelect: onDrop }]
                      ])
                    }
                  />
                </div>
              ) : (
                <div key={browse.focus?.path ?? selected?.id ?? 'none'} className="fade-in h-full">
                  <Inspector
                    item={selected}
                    focus={browse.focus}
                    busyPath={busyPath}
                    actionError={state.actionError}
                    onReveal={(filePath) => void reveal(filePath)}
                    onTrash={(target) => setTrashTargets([target])}
                    onOpen={openPath}
                    menu={fileMenu}
                  />
                </div>
              )}
            </ScrollArea>
          </aside>
        </div>
      </div>
      <UpdateDialog update={update} current={state.version} />
      <SettingsDialog
        open={settingsOpen}
        startPane={settingsPane}
        onClose={() => setSettingsOpen(false)}
        theme={theme}
        onTheme={chooseTheme}
        compact={compact}
        onCompact={setCompact}
        autoScan={autoScan}
        onAutoScan={setAutoScan}
        sections={sidebar.shown}
        onSection={sidebar.show}
        onHelp={() => void window.stow?.openHelp()}
        moved={<RecentlyMoved items={moved.items} putting={moved.putting} onRefresh={moved.refresh} onPutBack={moved.putBack} onScan={rescan} />}
        leftAlone={<LeftAloneSettings />}
        menuBar={<MenuBarSettings prefs={menuBar} onChange={setMenuBar} />}
        claude={<ClaudeSettings />}
        machines={REMOTE_ENABLED ? <MachinesSettings remote={remote} onPair={openPairing} /> : undefined}
      />
      {REMOTE_ENABLED && (
        <>
          <PairDialog
            open={pairOpen}
            pairing={remote.pairing}
            machines={remote.machines}
            onAgain={remote.pair}
            onClose={() => {
              setPairOpen(false)
              remote.closePairing()
            }}
          />
          <FleetDialog
            open={fleetOpen}
            remote={remote}
            volume={state.volume}
            readyBytes={state.done ? plan.safeBytes : null}
            onPick={switchMachine}
            onClose={() => setFleetOpen(false)}
          />
          <RemoteTrashDialog
            target={remoteTrash}
            onCancel={() => setRemoteTrash(null)}
            onConfirm={(confirmCritical) => {
              const target = remoteTrash
              setRemoteTrash(null)
              if (target) remote.trash(target.machine.id, [target.path], confirmCritical)
            }}
          />
        </>
      )}
      {fileMenu.dialog}
      <GoToDialog open={goingTo} onClose={() => setGoingTo(false)} onGo={goTo} suggestions={suggestions} />
      <CleanToolDialog
        tool={devTools.tools?.find((entry) => entry.id === confirmTool) ?? null}
        onCancel={() => setConfirmTool(null)}
        onConfirm={() => {
          const id = confirmTool
          setConfirmTool(null)
          if (!id) return
          void devTools.clean(id).then((cleaned) => {
            if (cleaned) refreshVolumeOnceSettled()
          })
        }}
      />
      <RemoveWorktreeDialog
        worktree={worktrees.report?.worktrees.find((entry) => entry.path === confirmWorktree) ?? null}
        onCancel={() => setConfirmWorktree(null)}
        onConfirm={() => {
          const target = confirmWorktree
          setConfirmWorktree(null)
          if (!target) return
          void worktrees.remove(target).then((bytes) => {
            if (bytes !== null) {
              setWorktreePath(null)
              if (bytes > 0) noteMoved(target, bytes)
              browse.forget([target])
            }
          })
        }}
      />
      <EmptyTrashDialog
        open={confirmEmpty}
        bytes={trashItem?.bytes ?? 0}
        onCancel={() => setConfirmEmpty(false)}
        onConfirm={() => {
          const trashPath = trashItem?.path
          setConfirmEmpty(false)
          setLastMove(null)
          void emptyTrash().then((ok) => {
            if (ok && trashPath) browse.forget([trashPath])
          })
        }}
      />
      <ReadyDialog
        plan={plan}
        open={reviewing}
        onCancel={() => setReviewing(false)}
        onConfirm={(targets) => {
          setReviewing(false)
          void moveToBin(targets)
        }}
      />
      <TrashDialog
        targets={trashTargets}
        onCancel={() => setTrashTargets(null)}
        onConfirm={() => {
          const targets = trashTargets
          setTrashTargets(null)
          if (targets) void moveToBin(targets)
        }}
      />
      <TrashDialog
        targets={claude.request?.targets ?? null}
        asker={claude.request ? { name: 'Claude', reason: claude.request.reason } : undefined}
        onCancel={() => answerClaude(false)}
        onConfirm={() => answerClaude(true)}
      />
    </TooltipProvider>
  )
}
