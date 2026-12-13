// Stow Plus licences. The relay checks a licence key with the billing provider (a merchant of record,
// so the provider handles payment, tax and receipts) and remembers which Mac's account holds it. The
// app never talks to the provider; it only sends the key over its own connection to the relay.
//
//   BILLING=polar  keys are checked with Polar (POLAR_ORGANIZATION_ID, POLAR_API for the sandbox)
//   BILLING=test   only for `wrangler dev`: STOW-TEST-OK-… is a good key, anything else is unknown
//   BILLING=off    a relay you host yourself: every account has Stow Plus

export interface BillingEnv {
  BILLING?: string
  POLAR_ORGANIZATION_ID?: string
  POLAR_API?: string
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
  return polar(env.POLAR_API || 'https://api.polar.sh', env.POLAR_ORGANIZATION_ID ?? '')
}

const hintOf = (key: string) => key.replace(/[^A-Za-z0-9]/g, '').slice(-4).toUpperCase()

// Polar's customer-portal licence endpoints need no secret: they are meant for apps.
function polar(base: string, organization: string): Provider {
  async function post(path: string, body: Record<string, unknown>): Promise<Response> {
    if (!organization) throw new Error('Billing is not set up on this relay.')
    return fetch(new URL(path, base), {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ ...body, organization_id: organization })
    })
  }
  return {
    async lookup(key) {
      const response = await post('/v1/customer-portal/license-keys/validate', { key })
      if (response.status === 404 || response.status === 422) return null
      if (!response.ok) throw new Error(`The billing provider answered ${response.status}.`)
      const body = (await response.json()) as { id?: unknown; status?: unknown; display_key?: unknown }
      if (typeof body.id !== 'string' || body.status !== 'granted') return null
      return { id: body.id, hint: hintOf(typeof body.display_key === 'string' ? body.display_key : key) }
    },
    async activate(key) {
      const response = await post('/v1/customer-portal/license-keys/activate', { key, label: 'Stow relay' })
      if (response.ok) {
        const body = (await response.json()) as { id?: unknown }
        if (typeof body.id === 'string') return { activationId: body.id }
      }
      if (response.status === 403) return { error: 'This licence key cannot be used any more. Check your receipt, or write to us.' }
      if (response.status === 404) return { error: 'That licence key was not found.' }
      throw new Error(`The billing provider answered ${response.status}.`)
    },
    async check(key, activationId) {
      try {
        const response = await post('/v1/customer-portal/license-keys/validate', { key, activation_id: activationId })
        if (response.ok) return true
        if (response.status === 404) return false
        return null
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
