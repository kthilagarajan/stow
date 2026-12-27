// Spaera Plus licences. The relay checks a licence key with the billing provider (a merchant of record,
// so the provider handles payment, tax and receipts) and remembers which Mac's account holds it. The
// app never talks to the provider; it only sends the key over its own connection to the relay.
//
//   BILLING=dodo   keys are checked with Dodo Payments (DODO_BUSINESS_ID, DODO_PRODUCT_IDS, DODO_API for test mode)
//   BILLING=test   only for `wrangler dev`: STOW-TEST-OK-… is a good key, anything else is unknown
//   BILLING=off    a relay you host yourself: every account has Spaera Plus

export interface BillingEnv {
  BILLING?: string
  DODO_BUSINESS_ID?: string
  // Comma-separated product ids whose licence keys count as Spaera Plus. Required: other apps sell from the same business.
  DODO_PRODUCT_IDS?: string
  DODO_API?: string
}

export interface Grant {
  // The provider's id for the licence, the same for every Mac that sends the key.
  id: string
  hint: string
}

export interface Provider {
  // The licence behind a key, or null when the provider does not grant it. Throws when unreachable.
  lookup(key: string): Promise<Grant | null>
  // Registers the relay as the one activation of this key. Returns its id, or why it was refused.
  activate(key: string): Promise<{ activationId: string } | { error: string }>
  // Whether the key is still granted. Null when the provider could not be reached.
  check(key: string, activationId: string): Promise<boolean | null>
}

export function billingOn(env: BillingEnv): boolean {
  return env.BILLING !== 'off'
}

export function provider(env: BillingEnv): Provider {
  if (env.BILLING === 'test') return testProvider
  const products = (env.DODO_PRODUCT_IDS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
  return dodo(env.DODO_API || 'https://live.dodopayments.com', env.DODO_BUSINESS_ID ?? '', products)
}

const hintOf = (key: string) => key.replace(/[^A-Za-z0-9]/g, '').slice(-4).toUpperCase()

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

const NOT_OURS = 'That is not a Spaera Plus licence key. Copy it from your Spaera Plus receipt.'

// Dodo Payments' licence endpoints need no secret: they are meant for apps. They do not say which
// business a key belongs to until it is activated, so activation checks the business and product, and
// gives the activation straight back when the key is someone else's.
function dodo(base: string, business: string, products: string[]): Provider {
  async function post(path: string, body: Record<string, unknown>): Promise<Response> {
    if (!business || products.length === 0) throw new Error('Billing is not set up on this relay.')
    return fetch(new URL(path, base), {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body)
    })
  }
  return {
    async lookup(key) {
      const response = await post('/licenses/validate', { license_key: key })
      if (response.status === 404 || response.status === 422) return null
      if (!response.ok) throw new Error(`The billing provider answered ${response.status}.`)
      const body = (await response.json()) as { valid?: unknown }
      if (body.valid !== true) return null
      // Dodo gives no id before activation; the key's hash names the seat without storing the key in the name.
      return { id: `dodo-${await sha256(key)}`, hint: hintOf(key) }
    },
    async activate(key) {
      const response = await post('/licenses/activate', { license_key: key, name: 'Spaera relay' })
      if (response.ok) {
        const body = (await response.json()) as { id?: unknown; business_id?: unknown; product?: { product_id?: unknown } | null }
        if (typeof body.id !== 'string') throw new Error('The billing provider gave no activation.')
        const product = typeof body.product?.product_id === 'string' ? body.product.product_id : ''
        if (body.business_id !== business || !products.includes(product)) {
          await post('/licenses/deactivate', { license_key: key, license_key_instance_id: body.id }).catch(() => undefined)
          return { error: NOT_OURS }
        }
        return { activationId: body.id }
      }
      if (response.status === 403) return { error: 'This licence key cannot be used any more. Check your receipt, or write to us.' }
      if (response.status === 404) return { error: 'That licence key was not found.' }
      if (response.status === 422) return { error: 'This licence key is already in use and has no activations left. Write to us and we will sort it out.' }
      throw new Error(`The billing provider answered ${response.status}.`)
    },
    async check(key, activationId) {
      try {
        const response = await post('/licenses/validate', { license_key: key, license_key_instance_id: activationId })
        if (response.status === 404) return false
        if (!response.ok) return null
        const body = (await response.json()) as { valid?: unknown }
        return body.valid === true
      } catch {
        return null
      }
    }
  }
}

const testProvider: Provider = {
  async lookup(key) {
    return /^STOW-TEST-OK-[A-Z0-9]+$/.test(key) ? { id: `test-${key}`, hint: hintOf(key) } : null
  },
  async activate(key) {
    return { activationId: `activation-${key}` }
  },
  async check() {
    return true
  }
}
