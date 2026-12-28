// Spaera Plus pages and help sections only appear once Machines ships. Until then the pricing page still
// builds (flagged app builds open it) but is hidden from search and the sitemap, and the help page leaves
// Machines out. Set these when building the site for launch.
export const PLUS_LIVE = import.meta.env.PUBLIC_STOW_PLUS === '1'

// The landing page's Spaera Plus card. Off until 1.5.0, the first release that can use Plus, is out.
export const PLUS_CARD = false

// Dodo Payments checkout links for the two Spaera Plus products. Set the variables to empty to show "Not on sale yet".
export const CHECKOUT_YEARLY: string = import.meta.env.PUBLIC_PLUS_CHECKOUT_YEARLY ?? 'https://checkout.dodopayments.com/buy/pdt_0NumhKREb52g99S49NiGB?quantity=1'
export const CHECKOUT_ONCE: string = import.meta.env.PUBLIC_PLUS_CHECKOUT_ONCE ?? 'https://checkout.dodopayments.com/buy/pdt_0Numheun4xJF8an64BGd5?quantity=1'

export const PRICE_YEARLY = '$19'
export const PRICE_ONCE = '$49'
export const MACHINES = 5
export const TRIAL_DAYS = 14

// The test site (stow-test.manymagic.com): Dodo's test checkout, so nothing is charged.
export const PLUS_TEST = import.meta.env.PUBLIC_STOW_TEST === '1'
