import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Base path:
// - Vercel/Netlify/Cloudflare/local preview: "/"
// - GitHub Pages (project site): "/nexus-trader/" (set by workflow via GITHUB_PAGES=true)
// - Override manually with VITE_BASE_PATH.
const base =
  process.env.VITE_BASE_PATH ||
  (process.env.GITHUB_PAGES === 'true' ? '/nexus-trader/' : '/')

export default defineConfig({
  base,
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
  },
})
