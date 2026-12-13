import sitemap from '@astrojs/sitemap'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'astro/config'

// The Stow Plus page stays out of the sitemap until PUBLIC_STOW_PLUS=1 (see src/lib/plus.ts).
const plusLive = process.env.PUBLIC_STOW_PLUS === '1'

// Served by GitHub Pages at https://kthilagarajan.github.io/stow/.
// With a custom domain: set SITE to it and BASE to '/'.
export default defineConfig({
  site: process.env.SITE ?? 'https://kthilagarajan.github.io',
  base: process.env.BASE ?? '/stow',
  trailingSlash: 'always',
  integrations: [sitemap({ filter: (page) => plusLive || !page.includes('/plus/') })],
  vite: { plugins: [tailwindcss()] }
})
