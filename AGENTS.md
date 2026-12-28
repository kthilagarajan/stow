# AGENTS.md

Guidance for coding agents and contributors working on Spaera, a macOS storage analyzer built with Tauri 2, Rust, React and TypeScript. Read [README.md](README.md) first for what the app does.

## Commands

```bash
npm run dev         # tauri dev: Vite plus the Rust shell, with hot reload
npm run typecheck   # must pass before any change is done
npm test            # unit tests in src/shared
cargo test --manifest-path src-tauri/Cargo.toml
npm run demo        # run with made-up data (STOW_DEMO=1), for screenshots
npm run dist        # build the .dmg files (macOS only)
```

Run `npm run typecheck`, `npm test`, and `cargo test --manifest-path src-tauri/Cargo.toml` after every change. CI runs all three on every push.

## The name

Spaera was called Stow until 1.5.0. Everything people read says Spaera. These keep the old name on purpose; renaming them would cost installed copies their updates, data or permissions:

- the bundle identifier `com.webtkdev.stow` (the updater refuses an app with another one, and macOS ties permissions, window storage and the Keychain to it), the data folder `~/Library/Application Support/Stow` with `stow.sqlite`, and the `stow.*` window storage keys
- the Worker names `stow-relay` and `stow-relay-test` (a new name starts with empty storage), the `stow-releases` bucket, and the wire strings `stow.v2`, `x-stow-*` and the ones in `src/shared/remote/seal.ts`
- `stow.manymagic.com`, the old web address: the Worker redirects its pages to spaera.manymagic.com and still answers `/v1/` there. The test copy stays at `stow-test.manymagic.com`.
- this repository. Versions up to 1.4.0 only accept downloads linked under `kthilagarajan/stow`, and GitHub links to the new name after a rename, so renaming it would stop their updates. Later versions accept `kthilagarajan/spaera` too (`from_our_repo` in `updates.rs`).

Code identifiers (`window.stow`, `StowApi`, `useStow`, the `STOW_*` variables, the Rust crate) are internal and also unchanged.

## Safety rules

Spaera can move a user's files to the Bin. These rules are what make that safe. Do not weaken them.

1. **Rust decides what can be trashed, never the window.** `src-tauri/src/guard.rs` (`trash_decision`) only allows paths that Spaera measured, that are inside the home folder, and whose verdict is `clear` or `optional` (or `keep` when `chosen`, see rule 3). It always refuses the home folder itself, sensitive Library folders (keychains, mail, photos, Group Containers and others), apps and photo libraries. The one opening in Group Containers is the WhatsApp and Telegram media folders the scan measured (`gathered::is_chat_media`); nothing else inside them can go. Every command in `src-tauri/src/commands.rs` validates its arguments, because the page is not trusted.
2. **Move to the Bin, never delete.** Spaera asks Finder to move things (`src-tauri/src/bin.rs`, falling back to the `trash` crate), so Finder's Put Back works and Spaera learns where each thing landed. Put back only takes ids from Spaera's own list (`moved` table), only moves from this account's Bin into the home folder, and never over something new. The only permanent steps are Empty Bin, which goes through Finder, and a developer tool's own cleanup command (`src-tauri/src/devtools.rs`). Both are confirmed in the UI first and say there is no way back. The window sends only a tool id; each tool's command is fixed in `TOOLS`, and Spaera never runs a command the window supplies. Removing a git worktree (`src-tauri/src/worktrees.rs`) moves its folder to the Bin like anything else; the `git worktree prune` after it only drops git's note about the folder.
3. **Leave alone wins.** `guard::not_left_alone` refuses any path that is, sits inside, or holds a folder in the person's Left alone list. The window hides the offer (`hooks/useLeftAlone.tsx`), but Rust decides.
4. **Unknown means keep.** A folder outside the catalog (for example one reached with Go to folder) starts as `keep` and not trashable. `classify_entry` in `src-tauri/src/classify.rs` only loosens that for things it recognises, such as caches, `node_modules` and installers. A path the scan already labelled keeps its label wherever it is reached from (`to_folder_entry` in `src-tauri/src/scanner.rs`). Where a path has two labels, the stricter one wins, except for the gathered rows marked `screened` in `src-tauri/src/gathered.rs` (old screenshots, unfinished downloads), whose finder checked each file itself. The one exception is a folder inside the home folder that the person opens with Go to folder and the scan never measured: what Spaera does not recognise inside it stays `keep` but is marked `chosen` and may go to the Bin, with a stronger warning in the Move to Bin dialog. `guard::can_choose` and `trash_decision` still refuse the home folder itself, the protected Library folders, apps and photo libraries.
5. **Nothing about the Mac leaves it.** The only network code is `src-tauri/src/updates.rs`: it reads public release information from this repository on GitHub, and downloads a release asset when the person asks. It sends no paths, sizes or identifiers. It only downloads from `https://github.com/<repo>/releases/download/`, into a temporary folder, and only installs an app whose bundle identifier and version match the release. Do not add other network calls. The one exception is Machines (rule 8). The low-space note is a local macOS notification (`mac-notification-sys`). Ask AI only builds a prompt and hands it to a desktop app or the clipboard (`src-tauri/src/assistant.rs`). The Claude socket (rule 9) is local and opens no network connection.
6. **Show names exactly as they are on disk**, including a leading dot and the original case. A friendlier catalog label may appear beside the name (`diskName` and `tagFor` in `src/renderer/src/lib/browse.ts`), never instead of it.
7. **No real data in the repository.** Screenshots, tests and fixtures use demo mode (`src-tauri/src/demo.rs`) or invented paths such as `/Users/alex`. Never commit a real scan, a real home path, or credentials.
8. **Machines stays behind its flag, and the agent decides.** Machines (scanning and cleaning other computers) only exists in builds made with `VITE_STOW_REMOTE=1`; without it the header shows the plain disk pill, no machine switcher or remote screens render, and the window never connects anywhere. With it, the disk pill becomes a switcher between this Mac and paired machines (with a live dot), and picking a machine swaps the storage bar, sidebar, list and details pane for that machine; pairing and forgetting live in Settings › Machines. With it, the window talks only to the relay at `VITE_STOW_RELAY_URL`, and sends commands for paired machines, never anything about this Mac. On each paired machine, `agent/` (run with `npx spaera-agent`) is the authority, as Rust is here: it only scans its fixed catalog (`agent/src/catalog.ts`), only moves what its own last scan offered, and runs every request through `remoteTrashDecision` in `src/shared/remote/guard.ts`, which refuses paths outside the home folder, protected folders, and critical things (`src/shared/remote/critical.ts`) the person did not confirm. It moves to that machine's own Bin, never deletes, and never runs a command it is sent. The relay (`relay/`) only routes messages and tracks who is online. Requests and answers are sealed end to end (`src/shared/remote/seal.ts`): pairing proves both public keys with a one-time key that is in the copied command and never reaches the relay, the window pins each machine's key and sends nothing to a machine whose key it could not check, and the agent refuses requests it cannot open, has seen before, or that are more than ten minutes old. The window's relay keys live in the login Keychain (`src-tauri/src/vault.rs`), not in window storage. The agent adds itself to login (`agent/src/login.ts`: launchd, a systemd user service, or the Windows Startup folder) and removes that on unpair or when Spaera forgets the machine. Spaera on one Mac stays free with no account; pairing and cleaning other machines is **Spaera Plus** (`src/shared/remote/plan.ts`: free, a 14-day trial, a licence, then 14 days of scan-only grace). Scheduled cleanup (`src/shared/remote/schedule.ts`) runs on the agent itself: it only takes `clear` things the agent's own catalog offers, never critical ones, moves them to that machine's Bin, and asks the relay before each run whether the plan allows cleaning. The agent reports free space and whether a schedule is set, in clear, a few times an hour, for the All machines overview and low-space notes (`src/shared/remote/alerts.ts`). The relay enforces the plan, never the window: it refuses pairing and requests the plan does not allow, going by the request's `kind`, which the agent checks against what was sealed. Licence keys go to the relay over the app's connection and the relay checks them with the billing provider (`relay/src/billing.ts`); the window only opens the fixed Spaera Plus page (`open_plus` in `src-tauri/src/menu.rs`).

9. **Claude asks; the person decides.** Claude reaches Spaera through a local MCP server (`src-tauri/src/mcp.rs`): Claude runs `Spaera --mcp` (`bridge.rs`), which only pipes to the running app over `claude.sock` in the app's data folder (mode 0600, same-user peers only) and opens Spaera if it is closed. Calls are refused while Settings › Claude is off. Claude can read (overview, folders Spaera measured via `open_folder`, never `go_to`, so it never marks anything `chosen`), start a scan and put back by id. `move_to_bin` only asks: each path goes through `Scanner::bin_candidate` (the same `trash_decision` and Left alone checks, minus anything `keep`), then the window shows its normal Move to Bin dialog with Claude's reason and moves through `trashMany` only if the person confirms. Never add MCP tools that empty the Bin, run a developer tool's cleanup, remove worktrees, change the Left alone list, or move without that dialog.

## Architecture

```
src/
  shared/      Types and pure logic used by the React app. Unit-tested.
  renderer/    The React app. lib/bridge.ts installs window.stow.
src-tauri/     Rust: scanning, trashing, persistence, and Tauri commands.
relay/         Machines: the Cloudflare Worker that connects the app to paired machines. See relay/README.md.
agent/         Machines: the npx agent that runs on a paired Windows, Linux or Mac machine. See agent/README.md.
```

### Shared (`src/shared`)

- `types.ts` holds every type that crosses the command boundary, including `StowApi`, the shape of `window.stow`.
- `ipc.ts` lists the event names the bridge listens for (`scan:event`, `folder:update`, `folder:changed`, `update:progress`, `update:requested`, `settings:requested`, `activity:update`).
- `segments.ts` splits the disk into the storage bar's groups. `items.ts` does the Bin bookkeeping (`applyTrash`, `addToTrash`, `clearTrash`). `version.ts` compares release versions. `listing.ts` shapes a folder listing for the window. `places.ts` keeps the sidebar's Folders list and filters its suggestions. `detail.ts` words a folder row's own facts (what it is, what makes up its size, item count, last change) for roomy rows. `autoscan.ts` decides when an automatic scan is due. `ready.ts` picks what Ready to free offers. `alone.ts` checks paths against the Left alone list. `worktrees.ts` groups git worktrees by repository. All are pure functions with tests beside them.

### Rust (`src-tauri/src`)

| File | Responsibility |
| --- | --- |
| `lib.rs` | App lifecycle: single-instance lock, startup, quit. Kept short. |
| `window.rs` | Window icon and the background colour for each theme. |
| `menu.rs` | The application menu, including Check for Updates, Settings… (⌘,) and Help → Spaera Help (⇧⌘/), which opens the website's help page (`HELP_URL`). Help at the foot of the Settings dialog calls the same `open_help`. |
| `commands.rs` | Every Tauri command, with argument checks. |
| `catalog.rs` | The places Spaera knows about (`RootSpec`): path, verdict, group and wording. |
| `scanner.rs` | Streams `ScanEvent`s to the window, opens folders, moves things to the Bin, and keeps the registry of measured paths. All of its state sits behind one lock (`Inner`), including folders being measured, so there is no lock order to get wrong. |
| `watch.rs`, `changes.rs`, `scanner/live.rs` | Keeping up between scans. `watch.rs` hears from macOS (FSEvents) which folders changed; it is told folder names only and stores nothing. `Changes` works out which measured folders and shelf rows that makes stale. The window asks for the open folder again on `folder:changed` (`refresh_folder`, which measures only the changed rows), and `keep_shelves_current` measures one stale shelf row at a time while Spaera is in front. Keep this light: the stream stops while the window is hidden and catches up from macOS's own history, only the changed part of a place is measured (`RootParts`), it runs on `quiet_pool` (two low priority threads), and after each row everything rests 30 times as long as it took. Hold a `Moving` while anything moves to or from the Bin, or a row measured meanwhile counts it twice. |
| `disk.rs` | `Walk`: measures folders in parallel on `rayon` pools, counted like `du -k`. Browsing has its own pool so an opened folder never waits behind the scan. |
| `activity.rs` | The list of background work (`activity:update`). Hold a `Busy` from `Activity::begin` while work runs; the window words it in `components/layout/ActivityStatus.tsx`. |
| `classify.rs`, `describe.rs` | Verdicts and summaries for entries found inside a folder, and what a folder or file is from its contents (`folder_kind`, `file_kind`). A row whose summary only repeats its folder's (`EntryClass::generic`) gets an `EntryDetail` from the walk that measured it. |
| `guard.rs` | `trash_decision` and the path helpers it relies on. |
| `store.rs` | Saves the last scan and folder listings to `stow.sqlite` in the app's user data folder (`rusqlite`). A new scan clears the folder listings, and a move or Put back drops the ones around it, so an opened folder never shows old contents. `Db` queues writes on one thread; reads go through `Db::read` from a blocking task. |
| `info.rs` | Per-item metadata for the details pane: dates (with last opened from Spotlight) and item count. |
| `updates.rs` | Checks GitHub releases for a newer version, downloads the zipped app for this chip (checked against GitHub's SHA-256), unpacks it, and on Restart to update swaps it in for the running app with a small shell script and reopens it. The repository comes from `package.json` (`repository.url`); `STOW_UPDATE_REPO` overrides it for testing. |
| `devtools.rs` | Developer tools (Docker build cache, images, stopped containers and volumes, npm, pnpm, Yarn, Homebrew, pip, Go, unavailable simulators, unused simulator runtimes): finds each one on the login shell's PATH, measures what its cleanup frees, and runs its fixed cleanup command. |
| `worktrees.rs` | Git worktrees: finds repositories and checkouts in the home folder (and where Claude Code, Cursor and Codex keep theirs), asks git about each one (`worktree list`, `status`, upstream, merged into the default branch), and judges it. Removal only takes a path the last report listed, checks again, moves the folder to the Bin (never a folder whose `.git` is a folder) and runs `git worktree prune`. Branches are never deleted. Dirty, locked or detached-with-lost-commits worktrees are never removed. |
| `demo.rs` | Demo mode (`STOW_DEMO=1`): made-up scan data built from the real catalog, used by `npm run demo` and for screenshots. It keeps its own profile and never touches files. |
| `bin.rs` | Moving to the Bin with Finder (which reports where each thing landed) and putting things back. `may_put_back` is the check. |
| `mcp.rs`, `bridge.rs` | Claude: the local MCP server inside the app (tools, the Move to Bin request and its answer, adding Spaera to Claude's desktop app config) and the `--mcp` pipe Claude runs. |
| `menubar.rs` | The menu bar item and the low-space note. Reads free space every five minutes; settings live in the `setting` table. With the item on, closing the window hides it. |
| `systemdata.rs` | Not sorted → System Data: snapshots, swap, sleep image, the account's temporary files and caches. Explain-only. |
| `gathered.rs` | Rows gathered from many places, each a finder in `GATHERS`: project dependencies and build output (one walk of the home folder, `project_folders`), old toolchains, replaced editor extensions, Android emulators, old coding agent chats, chat app media, old screenshots and unfinished downloads. Finders only name candidates; the scanner measures them. |
| `leftovers.rs` | Leftovers from removed apps: Library folders named after a bundle id that no installed app (or its maker) uses. |
| `suggest.rs` | The common folders offered under Folders (Downloads, Desktop, the screenshot folder and others) that exist on this Mac. |
| `volume.rs`, `icons.rs`, `assistant.rs`, `exec.rs` | Disk totals, Finder icons, Ask AI hand-off, and child-process helpers. |

### Renderer (`src/renderer/src`)

`App.tsx` only composes the layout and owns cross-cutting state: the active shelf, the selected row, open dialogs. Each feature lives in its own folder:

| Folder | Contents |
| --- | --- |
| `components/layout` | `AppHeader`, `ShelfNav`, `StorageWall` (the storage bar), `AccessNote`, `ActivityStatus` (background work, under the shelves) |
| `components/browse` | `ShelfView` (a shelf with its filter), `ItemList`, `FolderBrowser`, `SelectionBar` |
| `components/worktrees` | `WorktreesView` (worktrees grouped by repository) and `WorktreeDetails` (what git says, and Move to Bin) |
| `components/tools` | `DevToolsView` (the developer tools list) and `DevToolDetails` (its details pane, with Clean up) |
| `components/inspector` | `Inspector` (the details pane), `GroupDetails` (the pane while several rows are picked), `Metadata` |
| `components/remote` | Machines (only with `VITE_STOW_REMOTE=1`): `MachineSwitcher` (the header pill), `MachinesView` (`RemoteNav` sidebar and `MachinePane`), `MachineDetails` with `ScheduleSection` (scheduled cleanup), `MachinesSettings` with `PlusPanel` (trial and licence) and the low-space level, `FleetDialog` (All machines), `PairDialog`, `RemoteTrashDialog`. Low-space notes for paired machines are `hooks/useMachineAlerts.ts`. State and the relay connection are in `hooks/useRemote.ts`; the messages are typed in `src/shared/remote/protocol.ts` |
| `components/settings` | `SettingsDialog`: Appearance (theme, row density), Sidebar (show or hide Developer tools, Git worktrees and Suggested folders), Scanning (automatic scans), Menu bar (`MenuBarSettings`), Recently moved, Left alone (`LeftAloneSettings`), Claude (`ClaudeSettings`) and, with `VITE_STOW_REMOTE=1`, Machines, opened from Settings at the foot of the sidebar or Settings… (⌘,) in the app menu |
| `components/bin` | `MovedBanner` (the note after a move, with Put back and Empty Bin) and `RecentlyMoved` (Settings › Recently moved) |
| `components/ready` | `ReadyNote` (the line under the storage bar) and `ReadyDialog` (the review list) |
| `components/system` | `SystemDataView` and `SystemPartDetails`, shown when Not sorted is picked on the storage bar |
| `components/dialogs` | Move to Bin, Empty Bin, Go to folder, Clean up a developer tool, Remove a worktree, Ask AI, Update |
| `components/common` | Shared pieces: `ListRow` and `IconAction`, `Skeleton`s, `FileIcon`, `ActionTile`, `ContextMenu` (the right-click menu and its provider) |
| `components/ui` | Unstyled-to-themed primitives in the shadcn/ui style. Keep these generic. |
| `hooks` | `useStow` (scan state and actions), `useBrowse` (folder navigation, and reading the open folder again when it changes), `useSelection` (⌘-click picking, and telling the details pane which rows are picked together), `useFileMenu` (the right-click menu for files and folders), `useSteadyRows` (rows that hold still under the pointer and slide into place), `useUpdate` (release checks and download), `useActivity` (background work), `useDevTools` (developer tool reports and cleanups), `useWorktrees` (git worktrees and their removal), `usePlaces` (the sidebar's Folders), `useTheme`, `useAutoScan` (the automatic scan choice and its timer), `useClaude` (Settings › Claude and Claude's Move to Bin requests), `useShortcut`, `useStoredFlag`, `useFileIcons` |
| `lib` | Pure helpers: formatting, verdict styles and shelves, theme, the Bin/Trash word, browse helpers |
| `state.ts` | The reducer for scan state. The window applies Bin moves optimistically through `@shared/items`; `useStow` reads the real disk totals again on every scan, after emptying the Bin or a tool cleanup, and when the window regains focus. |

Path aliases: `@/` is `src/renderer/src`, and `@shared/` is `src/shared`.

## Adding things

- **A new place to scan**: add a `RootSpec` in `src-tauri/src/catalog.rs` with a verdict, group, summary and detail. Pick the strictest verdict that is honest. Only set `trashable: true` when the app that owns it rebuilds it.
- **A new command**: add the method to `StowApi` in `src/shared/types.ts`, the invoke in `src/renderer/src/lib/bridge.ts`, a validated handler in `src-tauri/src/commands.rs`, and the name in `invoke_handler` in `src-tauri/src/lib.rs`. Events keep the names in `src/shared/ipc.ts`. Make the handler `async` and move disk, SQLite or child-process work into `spawn_blocking`: a plain `fn` command runs on the main thread and freezes the window.
- **A new UI area**: give it a folder under `components/`, keep its state in a hook when it is more than a few `useState`s, and pass data down as props. Avoid reaching into another area's internals; move shared helpers to `lib/` or `components/common/`.
- **Logic both processes need**: put it in `src/shared` as a pure function, and add a `*.test.ts` beside it and to the `test` script in `package.json`.

## Releasing

1. Make sure `npm run typecheck`, `npm test`, and `cargo test --manifest-path src-tauri/Cargo.toml` pass on `main`.
2. Bump `version` in `package.json` (`npm version 0.2.0 --no-git-tag-version`) and commit it. `src-tauri/tauri.conf.json` reads that version. Add `release-notes/v0.2.0.md`: a short `## What's new` list of what changed for people, nothing else (no install steps or signing boilerplate, and no names of other apps). The release and the in-app Update sheet show it. Editing that file on `main` later updates the published notes (`.github/workflows/release-notes.yml`).
3. Tag and push: `git tag v0.2.0 && git push origin main v0.2.0`. `.github/workflows/release.yml` checks the tag matches `package.json`, builds, and publishes a GitHub release with the disk images.
4. The in-app updater picks the `.app.zip` whose name contains this Mac's architecture: `arm64` or `aarch64`, and `x64` or `x86_64`. The release workflow zips `Spaera.app` with `ditto` next to the `.dmg` files `tauri build` writes under `src-tauri/target/release/bundle/dmg/`. A release without a zip for this chip only offers View release.

To refresh the screenshots, run `npm run demo` and capture the window. Screenshots live in `docs/screenshots/` and are used by both the README and the website.

## Website

`site/` is an Astro + Tailwind page using the app's palette and Geist, with a help page at `site/src/pages/help.astro` (opened by the app's help button), served at https://spaera.manymagic.com by the Worker in `relay/` (the relay under `/v1/`, installers from the `stow-releases` R2 bucket under `/download/`, the site for everything else), deployed by `.github/workflows/site.yml`. The release workflow uploads each version's disk image and zip to that bucket and rewrites `latest.json`; the in-app updater still reads the GitHub release. The old GitHub Pages address only redirects (`site/scripts/redirects.mjs`). `site/scripts/sync.mjs` copies the icon and screenshots in at build time, so never edit copies under `site/public/`. The landing page's crops live in `docs/screenshots/site/` as `<name>-light.webp` and `<name>-dark.webp` (2× retina, made from the window with made-up data), shown by `site/src/components/Frame.astro`. Keep the site's wording, and the help page in particular, in line with the README and the app. The Spaera Plus page (`site/src/pages/plus/`, opened by the app's Spaera Plus buttons) and the help page's Other machines and Spaera Plus sections follow `site/src/lib/plus.ts`: until the site is built with `PUBLIC_STOW_PLUS=1` the help page leaves them out and the Spaera Plus page is hidden from search and the sitemap. Its buy buttons use `PUBLIC_PLUS_CHECKOUT_YEARLY` and `PUBLIC_PLUS_CHECKOUT_ONCE`, which default to the two Dodo Payments checkout links. Release builds set `VITE_STOW_REMOTE=1` and `VITE_STOW_RELAY_URL=https://spaera.manymagic.com`.

## UI conventions

- **Colours come from theme tokens only** (`fog`, `sheet`, `raised`, `chrome`, `ink`, `harbor`, `mist`, `line`, `coral`, `amber`, `kelp`, `well`), defined for light and dark mode in `src/renderer/src/index.css`. Do not hard-code hex values or `bg-white` in components. Add a token instead. The only fixed colours are the verdict hues in `lib/verdicts.ts`.
- **Show loading.** Use `Skeleton`, `RowSkeletons` or `FolderSkeleton` from `components/common/Skeletons.tsx` instead of blank space or "Loading…" text.
- **Motion** uses the classes in `index.css`: `rise` (staggered rows; pass `index`), `fade-in`, `selection-bar`, and the dialog `pop`. Every animation must be switched off under `prefers-reduced-motion`.
- **Interaction**: a click selects, a click on the selected row clears it, ⌘-click adds to the selection (two or more show together in the details pane), the arrow opens a folder, and a right-click picks the row and opens a menu with what the details pane offers for it (`useFileMenu`, `ContextMenu`). Rows have no Move to Bin button of their own; the details pane, the multi-select bar and the right-click menu offer it, and all three go through the same confirmation. The web view's own menu (Reload) only shows in text fields and on selected text.
- **Wording** is plain and calm. Say what will happen and whether there is a way back. Use `BIN` from `lib/bin.ts` for every user-facing "Bin" or "Trash".
- Fonts are Geist and Geist Mono. Sizes and paths use the mono face.
- Every clickable element gets a pointer cursor (set globally in `index.css`) and a visible focus ring.

## Code style

- Match the surrounding code: small functions, early returns, and few comments. A comment explains why, not what.
- TypeScript strict mode. Do not use `any` outside tests.
- Name things after what the person sees ("shelf", "bin", "details pane"), not after implementation details.
