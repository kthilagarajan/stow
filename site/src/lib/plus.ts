// Stow Plus pages and help sections only appear once Machines ships. Until then the pricing page still
// builds (flagged app builds open it) but is hidden from search and the sitemap, and the help page leaves
// Machines out. Set these when building the site for launch.
export const PLUS_LIVE = import.meta.env.PUBLIC_STOW_PLUS === '1'

// Checkout links from the billing provider. Without them the buy buttons say the plan is not on sale yet.
export const CHECKOUT_YEARLY: string = import.meta.env.PUBLIC_PLUS_CHECKOUT_YEARLY ?? ''
export const CHECKOUT_ONCE: string = import.meta.env.PUBLIC_PLUS_CHECKOUT_ONCE ?? ''

export const PRICE_YEARLY = '$19'
export const PRICE_ONCE = '$49'
export const MACHINES = 5
export const TRIAL_DAYS = 14
