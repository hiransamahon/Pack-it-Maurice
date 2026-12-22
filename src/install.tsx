import { create } from 'zustand'
import { useStore } from './store'

/** The browser's own install prompt, saved until she presses Install. */
interface InstallPrompt extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}
const useInstall = create<{ prompt: InstallPrompt | null }>()(() => ({ prompt: null }))

const isDesktopApp = () => window.packit?.isDesktop === true
const isInstalled = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
/** iPads and iPhones can install web apps, but only from Safari's own Share menu. */
const isApple = () => /iPad|iPhone/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

/** Makes the web version installable and able to open without internet. */
export function setUpInstall() {
  if (isDesktopApp()) return
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    useInstall.setState({ prompt: e as InstallPrompt })
  })
  window.addEventListener('appinstalled', () => {
    useInstall.setState({ prompt: null })
    navigator.storage?.persist?.().catch(() => {})
  })
  if (import.meta.env.PROD && 'serviceWorker' in navigator && location.protocol !== 'file:')
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // Everything still works; it just needs internet to open.
      })
    })
}

export function InstallButton() {
  const prompt = useInstall((s) => s.prompt)
  const notify = useStore((s) => s.notify)
  if (isDesktopApp() || isInstalled()) return null
  if (prompt)
    return (
      <button
        className="btn primary small"
        onClick={async () => {
          await prompt.prompt()
          await prompt.userChoice
          // Each prompt can only be used once.
          useInstall.setState({ prompt: null })
        }}
      >
        Install app
      </button>
    )
  if (isApple())
    return (
      <button className="btn small" onClick={() => notify("In Safari, tap the Share button, then “Add to Home Screen”.", 'ok')}>
        Install app
      </button>
    )
  return null
}
