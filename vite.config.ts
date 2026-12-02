import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { cloudflare } from '@cloudflare/vite-plugin'

// מזהה לכל בנייה. נכנס לקוד של הדף וגם לקובץ /version.json,
// כך שדף פתוח יודע לזהות שעלתה גרסה חדשה ולהתרענן (web/src/components/AutoUpdate.tsx)
const sha = process.env.WORKERS_CI_COMMIT_SHA ?? process.env.GITHUB_SHA ?? ''
const BUILD_ID = `${Date.now().toString(36)}${sha ? '-' + sha.slice(0, 7) : ''}`

function versionFile(): Plugin {
  return {
    name: 'version-file',
    apply: 'build',
    generateBundle() {
      // רק בחבילה של הדף (לא בקוד של ה-Worker)
      if (this.environment?.name !== 'client') return
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ id: BUILD_ID }) })
    },
  }
}

// התוסף של Cloudflare מריץ את ה-Worker ואת D1 מקומית בזמן `npm run dev`
export default defineConfig(({ command }) => ({
  root: '.',
  plugins: [react(), cloudflare(), versionFile()],
  define: { __BUILD_ID__: JSON.stringify(command === 'build' ? BUILD_ID : 'dev') },
  build: { chunkSizeWarningLimit: 900 },
}))
