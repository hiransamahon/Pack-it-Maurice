import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { setUpInstall } from './install'
import './styles.css'

setUpInstall()

if (import.meta.env.DEV) {
  // Testing hooks, only in development builds.
  Promise.all([import('./store'), import('./artwork/load'), import('./export/pdf'), import('./dieline/geometry'), import('./dieline/templates'), import('./export/illustrator'), import('./export/svg'), import('./video/store'), import('./video/render'), import('./video/timeline'), import('./video/presets'), import('./three/camera'), import('./video/music'), import('./artwork/png'), import('./design/spec'), import('./design/build'), import('./design/examples'), import('./design/prompt'), import('./projects/store'), import('./projects/db'), import('./artwork/placement'), import('./check/analyse'), import('./scene/cast'), import('./surface/compose'), import('./three/bake')]).then(
    ([store, load, pdf, geometry, templates, ai, svg, ...studio]) => {
      ;(window as unknown as Record<string, unknown>).__packit = { ...store, ...load, ...pdf, ...geometry, ...templates, ...ai, ...svg, ...Object.assign({}, ...studio) }
    },
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
