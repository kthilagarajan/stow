# stow-agent

Lets [Stow](https://kthilagarajan.github.io/stow/) on your Mac scan and clean this machine. Works on Windows, Linux and macOS, with Node.js 22.4 or later.

```bash
npx stow-agent pair 7KQ-M4X --relay https://your-relay.example   # the command Stow shows: machine switcher (top right) → Pair a machine
npx stow-agent status
npx stow-agent stop
npx stow-agent start              # back in the background; add --foreground to watch it
npx stow-agent unpair             # stop, and remove this machine from Stow
```

## What it can do

Only two things, and only when you ask from Stow:

- **Scan** a fixed list of places: app caches, temporary files, package manager caches (npm, pnpm, Yarn, pip, Cargo, Gradle, Maven, Go), browser caches, crash dumps and Downloads. It reports sizes and the largest things inside.
- **Move to this machine's Bin** (Recycle Bin on Windows, Trash on macOS and Linux) something its own last scan offered. Nothing is deleted outright, so it can be put back.

It refuses everything else: paths outside your home folder, keys and passwords (`.ssh`, `.gnupg`, Windows Credentials, keyrings), system folders, and anything Stow marks critical (databases, git history, virtual machines, backups, mail) unless you confirmed it in Stow. It never runs a command it is sent.

## Where it keeps things

The pairing (relay address and this machine's token) is in `config.json`, readable only by you:

- Windows: `%APPDATA%\stow-agent`
- macOS: `~/Library/Application Support/stow-agent`
- Linux: `$XDG_CONFIG_HOME/stow-agent` (usually `~/.config/stow-agent`)

The background agent logs to `agent.log` in the same folder.

## Developing

```bash
npm install
npm run typecheck
npm test
npm run build            # dist/stow-agent.mjs, one file with no dependencies
```

The safety rules live in `src/shared/remote/` at the repository root and are bundled in, so the app and the agent use the same ones.
