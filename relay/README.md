# Stow relay

A Cloudflare Worker with two Durable Objects that lets the Stow app reach the agents on paired machines. It routes messages and tracks which machines are online. It does not decide what is deleted; each agent checks every request against its own last scan (`src/shared/remote/guard.ts`).

## How it works

- **Account** (one per Stow app). The app makes a random 32-byte key on first use and connects to `wss://…/v1/app` with it. The relay names the Account after `sha256("account:" + key)`, so it never stores the key. The Account keeps the paired machines (name, system, agent version, pairing and last-seen times, and a hash of each machine's secret) and the open WebSockets. It uses WebSocket hibernation, so an idle account costs nothing; pings from agents are answered without waking it.
- **PairingCode** (one per code). `Pair a machine` makes a six-character code that maps to the Account for ten minutes and works once.
- **Pairing**: the app sends its public key and a proof made with a one-time pairing key; the code remembers both. The agent `POST`s `/v1/claim` with the code, its own public key and proof. The Account creates the machine and returns a token `account.machineId.secret` with the app's key and proof; only the secret's hash stays on the relay. The pairing key itself is only in the command Stow shows, so the relay cannot forge either proof. Claims are rate-limited per IP address.
- **Sealed messages**: requests and answers carry only `sealed`, AES-GCM under a key the app and agent derive with ECDH (`src/shared/remote/seal.ts`). The relay checks the size and shape and passes them on.
- **Online status**: an agent holds a WebSocket at `/v1/agent` and pings every 30 seconds. A machine is online while that socket is open; an alarm closes sockets that went quiet.
- Credentials ride in the WebSocket subprotocol header (`stow.v1, auth.<credential>`), never in a URL.

## Run it locally

```bash
npm install
npm run dev                                   # http://127.0.0.1:8787
# in another terminal, with the agent built (cd ../agent && npm run build):
RELAY=http://127.0.0.1:8787 npm test          # pairs, checks the sealing, scans, moves a cache to the Trash, forgets (Linux only)
# and the app, from the repository root:
VITE_STOW_REMOTE=1 VITE_STOW_RELAY_URL=http://127.0.0.1:8787 npm run dev
```

## Deploy

```bash
npx wrangler login
npm run deploy
```

Then build the app with `VITE_STOW_REMOTE=1 VITE_STOW_RELAY_URL=https://stow-relay.<your-subdomain>.workers.dev`. Durable Objects with SQLite storage are available on the Workers free plan.
