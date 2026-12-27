import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { execSync } from 'child_process'
import fs from 'fs'
import path from 'node:path'
import { createHash } from 'node:crypto'

const pkg = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf-8'))

let commitHash = ''
let commitMessage = ''

try {
  commitHash = process.env.VERCEL_GIT_COMMIT_SHA || execSync('git rev-parse --short HEAD').toString().trim()
  commitMessage = process.env.VERCEL_GIT_COMMIT_MESSAGE || execSync('git log -1 --pretty=%s').toString().trim()
} catch (e) {
  console.warn('Could not get git commit info')
}

// Versioned, explicit public build artifacts only.
function publicShellWorker() {
  return {
    name: 'buhay-public-shell-worker',
    apply: 'build',
    enforce: 'post',
    writeBundle(options, bundle) {
      const workerSource = fs.readFileSync(new URL('./public/sw.js', import.meta.url), 'utf8')
      const assets = ['/index.html', '/manifest.json', '/buhay-icon.svg', '/favicon.svg',
        ...Object.keys(bundle).filter(file => /^assets\/[A-Za-z0-9_.-]+$/.test(file)).sort().map(file => '/' + file)]
      const indexHtml = fs.readFileSync(path.join(options.dir, 'index.html'), 'utf8')
      const version = createHash('sha256').update(workerSource).update(JSON.stringify(assets)).update(indexHtml).digest('hex').slice(0, 20)
      const worker = workerSource.replace('__BUHAY_SW_BUILD_ID__', version)
        .replace('/*__BUHAY_SW_ASSETS__*/ []', JSON.stringify(assets))
      fs.writeFileSync(path.join(options.dir, 'sw.js'), worker)
    },
  }
}
export default defineConfig({
  plugins: [react(), publicShellWorker()],
  define: {
    __COMMIT_HASH__: JSON.stringify(commitHash),
    __COMMIT_MESSAGE__: JSON.stringify(commitMessage),
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'react-vendor': ['react', 'react-dom'],
        }
      }
    }
  }
})
