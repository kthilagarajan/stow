// The Dodo Payments provider against a stand-in for its API: only Spaera Plus keys of our business count.
import assert from 'node:assert/strict'
import { provider } from '../src/billing'
const calls: any[] = []
let activateBody: any = { id: 'lki_1', business_id: 'biz_ours', product: { product_id: 'pdt_year' } }
let valid = true
globalThis.fetch = (async (url: URL, init: any) => {
  const body = JSON.parse(init.body); calls.push([url.pathname, body, url.origin])
  if (url.pathname === '/licenses/validate') return new Response(JSON.stringify({ valid }), { status: 200 })
  if (url.pathname === '/licenses/activate') return new Response(JSON.stringify(activateBody), { status: 201 })
  if (url.pathname === '/licenses/deactivate') return new Response(null, { status: 200 })
  return new Response(null, { status: 404 })
}) as any
const p = provider({ BILLING: 'dodo', DODO_BUSINESS_ID: 'biz_ours', DODO_PRODUCT_IDS: 'pdt_year, pdt_once' })
await assert.rejects(provider({ BILLING: 'dodo', DODO_BUSINESS_ID: 'biz_ours' }).lookup('x'), /not set up/)
const g = await p.lookup('2b1f8e2d-c41e-4e8f-b2d3-d9fd61c38f43')
assert.ok(g && g.id.startsWith('dodo-') && g.hint === '8F43')
assert.deepEqual(await p.activate('k'), { activationId: 'lki_1' })
activateBody = { id: 'lki_2', business_id: 'biz_other', product: { product_id: 'pdt_year' } }
assert.match((await p.activate('k')) as any && (await p.activate('k') as any).error, /not a Spaera Plus/)
assert.equal(calls.filter((c) => c[0] === '/licenses/deactivate').length, 2)
activateBody = { id: 'lki_3', business_id: 'biz_ours', product: { product_id: 'pdt_other' } }
assert.ok('error' in (await p.activate('k')))
valid = false
assert.equal(await p.lookup('k'), null)
assert.equal(await p.check('k', 'lki_1'), false)
assert.deepEqual(calls.at(-1)[1], { license_key: 'k', license_key_instance_id: 'lki_1' })
assert.equal(calls[0][2], 'https://live.dodopayments.com')
const test = provider({ BILLING: 'dodo', DODO_BUSINESS_ID: 'b', DODO_PRODUCT_IDS: 'p', DODO_API: 'https://test.dodopayments.com' })
await test.lookup('x'); assert.equal(calls.at(-1)[2], 'https://test.dodopayments.com')
await assert.rejects(provider({ BILLING: 'dodo' }).lookup('x'), /not set up/)
console.log('dodo provider ok')
