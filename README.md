# Spaera

See what your Mac is holding, and what it can let go.

**[Website](https://spaera.manymagic.com/)** · **[Download](https://spaera.manymagic.com/download/)** · MIT licensed

Spaera is a macOS storage analyzer. It measures the places that quietly fill a disk (caches, package stores, Xcode leftovers, simulators, old downloads) and sorts each one by what you can safely do with it. Everything happens on your Mac. Nothing is uploaded.

![Spaera showing the storage bar, the shelves, and the details for the npm cache](docs/screenshots/overview-light.png)

<table>
  <tr>
    <td><img src="docs/screenshots/overview-dark.png" alt="Spaera in dark mode"></td>
    <td><img src="docs/screenshots/folder-dark.png" alt="Looking inside the Caches folder"></td>
  </tr>
  <tr>
    <td align="center">Dark mode</td>
    <td align="center">Looking inside a folder</td>
  </tr>
</table>

![Three optional folders selected with ⌘-click, ready to move to the Bin together](docs/screenshots/multi-select-light.png)

<sub>Screenshots use Spaera's demo mode with made-up data.</sub>

## What it shows

The storage bar across the top splits the disk into five groups. Click a group to see its shelf.

| Shelf | Meaning | Spaera can move it to the Bin |
| --- | --- | --- |
| **Safe to delete** | Caches, logs, build leftovers. Apps rebuild them. | Yes |
| **Optional** | Useful, often replaceable: package stores, SDKs, simulators, installers. | Yes, after a look |
| **Not mandatory** | Your files and apps. The Mac runs without them. | No |
| **Mandatory** | What the account needs: keychains, preferences, mail. | No |
| **Not sorted** | Mostly macOS itself, plus folders the scan does not open. | No |

Spaera also gathers things that are spread around: **project dependencies and build output** (`node_modules`, virtual environments, Rust `target`, `.next`, `.turbo` and more) in any project folder, **AI models** (Hugging Face, Ollama, LM Studio, PyTorch), package and build caches beyond `~/Library/Caches`, test browsers from Playwright, Cypress and Puppeteer, Android emulators that are not running, **old toolchains** (spare Rust, Node and Python versions), replaced editor extensions, Claude Code and Codex chats untouched for 30 days, WhatsApp and Telegram media (with Full Disk Access), **screenshots older than three months**, and unfinished downloads. Anything that is yours sits on Optional, so it is never ticked for you.

**Large files** lists anything over 500 MB, wherever it sits. **Leftovers from removed apps**, on the Optional shelf, lists Library folders named after apps that are no longer installed.

Click **Not sorted** on the storage bar to see the parts of System Data macOS lets Spaera name: Time Machine snapshots, swap, the sleep image, and temporary files and caches. Spaera explains them and moves none of them.

## Using it

- **Scan** measures the Mac. The result is saved, so the next launch opens straight onto it. Between scans Spaera follows what changes on disk, so an open folder and the shelves stay current on their own.
- **Click** a row to see why it is on its shelf, when it was modified, created and last opened, and what is inside.
- Use a folder's **arrow** to look inside it.
- **⌘-click** to select several rows. The details pane lists them with their total size and moves them to the Bin together. **⌘A** selects every row that can go and **Esc** clears the selection.
- **Right-click** a row for the same actions as the details pane: look inside, reveal in Finder, copy the path, ask AI, leave alone or move to the Bin.
- **⇧⌘G** goes to any folder by path, like Finder's Go to Folder. What Spaera does not recognise there can still be moved, with a stronger warning first.
- **Ask AI** builds a prompt about the selected folder and opens it in ChatGPT, Claude, Cursor or Codex, or copies it. Spaera never sends it anywhere itself.
- **Ready to free**, under the storage bar after a scan, says how much is safe to delete. **Review** lists it all at once: Safe rows ticked, Optional rows for you to decide.
- **Leave alone** in the details pane (or Settings › Left alone) keeps a folder, and everything inside it, out of every Move to Bin.
- **Settings** (the gear in the header, or ⌘,) switches between **light, dark, and matching macOS**, between a roomy and a **compact** layout, and can **scan automatically** when Spaera opens, daily, or weekly. Compact tightens the whole window: the storage bar, sidebar, lists and details pane.

- **Claude** in Settings lets Claude on this Mac use Spaera through a local MCP server: ask what is filling the disk, and Claude answers from Spaera's scan. Claude can ask to move things to the Bin, but Spaera shows its own Move to Bin dialog and nothing moves until you confirm. **Add to Claude** sets up Claude's desktop app; Claude Code gets a command to copy.
- **Menu bar** in Settings shows free space in the menu bar, and Spaera sends one notification when free space drops under 10 GB (or 20 or 50, or never).

Moving to the Bin is always the way out. After a move, **Put back** returns it from Spaera; Settings › Recently moved lists the last 30 days. Finder's Put Back works too. **Empty Bin** is the only permanent step, and Spaera asks first.

The word follows macOS: in British, Indian and other Commonwealth English it is the **Bin**, and in US English the **Trash**.

### Full Disk Access

macOS hides some folders, the Bin among them, unless an app has Full Disk Access. Spaera still works without it. Those sizes may read low, the bin's size shows only once Spaera has moved something there, and a note says how many folders were hidden. To let Spaera see everything, add it in **System Settings → Privacy & Security → Full Disk Access**.

## Install

Spaera runs on Macs with Apple silicon. Download the `.dmg` from [spaera.manymagic.com](https://spaera.manymagic.com/download/), open it, and drag Spaera to Applications.

Spaera is signed with a Developer ID and notarized by Apple, so it opens like any other app.

### Updates

Spaera checks GitHub for a newer release a few seconds after it opens, and every six hours after that. You can also choose **Spaera → Check for Updates…**. When one is out, an **Update** button appears in the header. It shows the release notes and downloads the update inside Spaera; **Restart to update** then replaces the app and opens the new version. Spaera has to be in a folder it can write to, such as Applications, for that to work.

Spaera was called Stow until version 1.5.0. Stow updates to Spaera like any other version, and scans, settings and permissions carry over.

### Privacy

Scanning, sizes and file details stay on your Mac. Claude, when you turn it on, talks to Spaera on your Mac through a socket only your account can open. The only network requests Spaera makes are reading public release information from GitHub, and downloading an update when you ask for one.

## Develop

Requires macOS, Node 22 or later, and Rust. Spaera keeps its scan in sqlite (`stow.sqlite` in the app's user data folder).

```bash
npm install
npm run dev
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the app with hot reload |
| `npm run demo` | Runs the app with made-up data and a separate profile, for screenshots |
| `npm run typecheck` | Type-checks the renderer and shared TypeScript |
| `npm test` | Runs the unit tests in `src/shared` |
| `cargo test --manifest-path src-tauri/Cargo.toml` | Runs the Rust unit tests |
| `npm run build` | Builds the Mac app with Tauri |
| `npm run dist` | Builds disk images for both chips |

### Releases

`.github/workflows/release.yml` typechecks and tests on every push to `main` or `tauri` and every pull request, and builds disk images on `main` and on version tags. Pushing a version tag also publishes a GitHub release with the `.dmg` for both chips. The tag must match `version` in `package.json`.

```bash
npm version 0.2.0 --no-git-tag-version   # bump package.json, then commit it
git tag v0.2.0
git push origin main v0.2.0
```

Installed copies of Spaera find the release on their next update check.

### Website

The website in `site/` is an Astro page served at https://spaera.manymagic.com, together with the relay and the downloads, by the Cloudflare Worker in `relay/`. `.github/workflows/site.yml` deploys it whenever the site, the relay, the screenshots or the icon change on `main`. Preview it locally with `npm --prefix site install` and `npm --prefix site run dev`.

### License

[MIT](LICENSE)

### Built with

Tauri 2, Rust, React, TypeScript, Tailwind CSS 4, Radix primitives (shadcn/ui style), lucide icons, and the Geist typeface.

See [AGENTS.md](AGENTS.md) for how the code is organized and the rules that keep Spaera safe to use.
