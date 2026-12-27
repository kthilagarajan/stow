# Spaera relay

Deployed as the one Worker behind https://spaera.manymagic.com: the relay answers `/v1/`, `src/downloads.ts` serves the installers from the `stow-releases` R2 bucket under `/download/`, and the built website (`site/dist`) is served for everything else. `npm run deploy` builds the site first.

A Cloudflare Worker with two Durable Objects that lets the Spaera app reach the agents on paired machines. It routes messages and tracks which machines are online. It does not decide what is deleted; each agent checks every request against its own last scan (`src/shared/remote/guard.ts`).

## How it works

- **Account** (one per Spaera app). The app makes a random 32-byte key on first use and connects to `wss://…/v1/app` with it. The relay names the Account after `sha256("account:" + key)`, so it never stores the key. The Account keeps the paired machines (name, system, agent version, pairing and last-seen times, and a hash of each machine's secret) and the open WebSockets. It uses WebSocket hibernation, so an idle account costs nothing; pings from agents are answered without waking it.
- **PairingCode** (one per code). `Pair a machine` makes a six-character code that maps to the Account for ten minutes and works once.
- **Pairing**: the app sends its public key and a proof made with a one-time pairing key; the code remembers both. The agent `POST`s `/v1/claim` with the code, its own public key and proof. The Account creates the machine and returns a token `account.machineId.secret` with the app's key and proof; only the secret's hash stays on the relay. The pairing key itself is only in the command Spaera shows, so the relay cannot forge either proof. Claims are rate-limited per IP address.
- **Sealed messages**: requests and answers carry only `sealed`, AES-GCM under a key the app and agent derive with ECDH (`src/shared/remote/seal.ts`). The relay checks the size and shape and passes them on.
- **Online status**: an agent holds a WebSocket at `/v1/agent` and pings every 30 seconds. A machine is online while that socket is open; an alarm closes sockets that went quiet.
- Credentials ride in the WebSocket subprotocol header (`stow.v2, auth.<credential>`), never in a URL.

## Spaera Plus

The relay decides what each account may do (`src/shared/remote/plan.ts`) and sends it to the app as a `plan` message: free (no machines), a 14-day trial (started once per account from Settings › Machines), Spaera Plus with a licence (5 machines), and 14 days of scan-only grace after a trial or licence ends. Pairing, claims and requests the plan does not allow are refused here. Requests carry their `kind` (`scan`, `cleanup`, `trash` or `schedule`) in the clear for this; the agent drops a request whose sealed op does not match.

Scheduled cleanups run on the agent, which first sends `may-clean` and moves nothing unless the relay answers yes. Agents also send a `status` (free and total space, whether a schedule is set) a few times an hour, which the relay keeps on the machine and passes to the app.

Licences (`src/billing.ts`): the app sends the key over its socket. The relay asks the billing provider for the licence behind it, then a **LicenceSeat** object (one per licence) activates it once and records which account holds it. Adding the key on another Mac moves it there; the old Mac gets the grace period. Each seat asks the provider again every 12 hours, so a cancelled or refunded licence ends on its own; an unreachable provider changes nothing.

| Variable | |
| --- | --- |
| `BILLING` | `dodo` (default), `test` for `wrangler dev` (put `BILLING=test` in `.dev.vars`; `STOW-TEST-OK-…` keys are good), or `off` for a relay you host yourself, where every account has Spaera Plus |
| `DODO_BUSINESS_ID` | The Dodo Payments business that sells Spaera Plus. A key from any other business is refused and its activation given back |
| `DODO_PRODUCT_IDS` | Comma-separated Spaera Plus product ids (yearly and once), required. The business also sells other apps, so a key for any other product is refused and its activation given back |
| `DODO_API` | Optional, `https://test.dodopayments.com` to try purchases in Dodo's test mode |

Set up the products in Dodo with licence keys on: the yearly subscription and the one-time purchase, each with an activation limit of at least 1 (the relay uses one activation per key, whichever Mac holds it) and, for the one-time purchase, no expiry. A cancelled or lapsed subscription disables its key, and the next check ends it here.

## Test copy (stow-test.manymagic.com)

`wrangler deploy --env test` (run by the Website and relay workflow) deploys a second Worker, `stow-relay-test`, with its own storage, on stow-test.manymagic.com. It checks keys with Dodo's test mode (`DODO_API`) and the test-mode product ids, so a test purchase charges nothing, and a test key means nothing to the live relay, which only asks Dodo's live API. The site there is built with `PUBLIC_STOW_TEST=1`: a banner says it is a test, search engines are told to skip it, and its Buy buttons open Dodo's test checkout.

A Spaera app for it comes from a manual run of the Release workflow with relay set to `test`: the build talks to the test relay, opens the test site's Spaera Plus page and says it is a test build. It is uploaded as the `Spaera-mac-test` artifact of that run and never published.

## Run it locally

```bash
npm install
echo BILLING=test > .dev.vars                 # test licence keys, no billing account needed
npm run dev                                   # http://127.0.0.1:8787
# in another terminal, with the agent built (cd ../agent && npm run build):
RELAY=http://127.0.0.1:8787 npm test          # plans and licences, pairs, checks the sealing, scans, moves a cache to the Trash, forgets (Linux only)
# and the app, from the repository root:
VITE_STOW_REMOTE=1 VITE_STOW_RELAY_URL=http://127.0.0.1:8787 npm run dev
```

To pair a real agent by hand (for example to try starting at login on a Mac), run `npx tsx test/app-stand-in.ts` in `relay/` while `wrangler dev` runs. It plays the app, starts the trial, prints a pair command to run from the repository root, and logs the machine list as it changes.

## Deploy

```bash
npx wrangler login
npm run deploy
```

Then build the app with `VITE_STOW_REMOTE=1 VITE_STOW_RELAY_URL=https://stow-relay.<your-subdomain>.workers.dev`. Durable Objects with SQLite storage are available on the Workers free plan.
