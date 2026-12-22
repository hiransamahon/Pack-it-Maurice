import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/** Writes sw.js, listing every file of the build so that the web version also opens without internet. */
const offline = (): Plugin => ({
  name: 'offline',
  apply: 'build',
  enforce: 'post',
  generateBundle: {
    order: 'post',
    handler(_, bundle) {
      const hash = createHash('sha256')
      for (const [name, item] of Object.entries(bundle).sort(([a], [b]) => a.localeCompare(b))) hash.update(name).update(item.type === 'chunk' ? item.code : item.source)
      const extras = readdirSync('public')
      for (const name of extras) hash.update(name).update(readFileSync(`public/${name}`))
      const built = Object.keys(bundle).filter((f) => !f.endsWith('.map') && f !== 'index.html')
      const files = ['./', ...built.map((f) => `./${f}`), ...extras.map((f) => `./${f}`)]
      const source = readFileSync('build/sw.js', 'utf8').replace('__VERSION__', hash.digest('hex').slice(0, 12)).replace('__FILES__', JSON.stringify(files))
      this.emitFile({ type: 'asset', fileName: 'sw.js', source })
    },
  },
})

export default defineConfig({
  plugins: [react(), offline()],
  base: './',
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  build: { outDir: 'dist', chunkSizeWarningLimit: 4000 },
})
