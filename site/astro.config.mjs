import sitemap from '@astrojs/sitemap'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'astro/config'

// The Spaera Plus page stays out of the sitemap until PUBLIC_STOW_PLUS=1 (see src/lib/plus.ts).
const plusLive = process.env.PUBLIC_STOW_PLUS === '1'

// Served at https://spaera.manymagic.com by the Worker in relay/ (Cloudflare).
// With a custom domain: set SITE to it and BASE to '/'.
export default defineConfig({
  site: process.env.SITE ?? 'https://spaera.manymagic.com',
  base: process.env.BASE ?? '/',
  trailingSlash: 'always',
  integrations: [sitemap({ filter: (page) => plusLive || !page.includes('/plus/') })],
  vite: { plugins: [tailwindcss()] }
})
