// Plays the Spaera app against a local relay: starts the trial, asks for a pairing code, prints the pair
// command, then logs every change in the machine list until stopped (Ctrl-C).
import { randomBytes } from 'node:crypto'
import { PROTOCOL } from '../../src/shared/remote/protocol'
import { newKeyPair, newPairingKey, prove } from '../../src/shared/remote/seal'
const RELAY = process.env.RELAY ?? 'http://127.0.0.1:8787'
const app = new WebSocket(RELAY.replace(/^http/, 'ws') + '/v1/app', [PROTOCOL, `auth.${randomBytes(32).toString('base64url')}`])
const keys = await newKeyPair()
const pairingKey = newPairingKey()
app.addEventListener('open', async () => {
  app.send(JSON.stringify({ type: 'trial' }))
  setTimeout(async () => app.send(JSON.stringify({ type: 'pair', appKey: keys.publicKey, appProof: await prove(pairingKey, 'app', keys.publicKey) })), 1000)
})
app.addEventListener('message', (event) => {
  const m = JSON.parse(String(event.data))
  if (m.type === 'pairing') console.log(`PAIR: node agent/dist/spaera-agent.mjs pair ${m.code} --key ${pairingKey} --relay ${RELAY} --name login-test`)
  if (m.type === 'machines') console.log(new Date().toISOString(), 'MACHINES', JSON.stringify(m.machines.map((x: any) => ({ name: x.name, online: x.online, freeBytes: x.freeBytes }))))
  if (m.type === 'error') console.log('ERROR', m.error)
})
