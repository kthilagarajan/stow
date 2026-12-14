# stow-agent

Lets [Stow](https://kthilagarajan.github.io/stow/) on your Mac scan and clean this machine. Works on Windows, Linux and macOS, with Node.js 22.4 or later.

```bash
npx stow-agent pair 7KQ-M4X --key … --relay https://…   # the command Stow shows in Settings › Machines › Pair a machine
npx stow-agent status
npx stow-agent stop
npx stow-agent start              # back in the background; add --foreground to watch it
npx stow-agent unpair             # stop, remove it from login, and remove this machine from Stow
```

## What it can do

Only these things, and only when you ask from Stow:

- **Scan** a fixed list of places: app caches, temporary files, package manager caches (npm, pnpm, Yarn, pip, Cargo, Gradle, Maven, Go), browser caches, crash dumps and Downloads. It reports sizes and the largest things inside.
- **Move to this machine's Bin** (Recycle Bin on Windows, Trash on macOS and Linux) something its own last scan offered. Nothing is deleted outright, so it can be put back.

- **Clean up on a schedule** you set in Stow (Stow Plus): every week, when free space drops under a level, or both. It runs here, even while your Mac is asleep. Each run scans again and moves only what is safe to delete (caches and temporary files, never Downloads or anything critical) to this machine's Bin, and asks the relay first whether Stow Plus is active. The last 20 runs are kept in `cleanup.json`.

A few times an hour it also tells Stow how much free space it has, so Stow can show all your machines at a glance and note one that runs low.

It refuses everything else: paths outside your home folder, keys and passwords (`.ssh`, `.gnupg`, Windows Credentials, keyrings), system folders, and anything Stow marks critical (databases, git history, virtual machines, backups, mail) unless you confirmed it in Stow. It never runs a command it is sent.

## Starting at login

Pairing adds the agent to login, so the machine stays reachable after a restart. Add `--no-login` to skip that. It runs from a copy of itself in the folder below, with the Node.js that paired it.

- macOS: a launchd agent, `~/Library/LaunchAgents/com.webtkdev.stow.agent.plist`
- Linux: a systemd user service, `~/.config/systemd/user/stow-agent.service`. On a server nobody logs in to, also run `loginctl enable-linger $USER`. Without a systemd user session (some containers and WSL), start it by hand after a restart.
- Windows: `Stow agent.vbs` in your Startup folder, which starts it without a window.

`unpair` removes it, along with everything the agent keeps in the folder below, and so does forgetting the machine in Stow.

## What the relay sees

What Stow and the agent say to each other is sealed with a key only they share (ECDH P-256 and AES-GCM). Pairing proves both public keys with the one-time key in the command, which never goes to the relay, so the relay can neither read requests and answers nor pose as either side. It sees this machine's name, system, agent version, when it is online, its free and total space, and whether a scheduled cleanup is set. The agent refuses a request it cannot open, one it has answered already, and one more than ten minutes old, so keep both clocks roughly right.

## Where it keeps things

The pairing (relay address, this machine's token and its private key) is in `config.json`, readable only by you:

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
