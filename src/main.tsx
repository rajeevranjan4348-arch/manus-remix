import './lib/blink'
import './lib/sentry'
import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'
import './manus-motion.css'
import { registerOfflineServiceWorker } from './lib/offlineServiceWorker'
import { initBackgroundTaskSync } from './lib/backgroundTaskSync'

registerOfflineServiceWorker()
initBackgroundTaskSync()

// Tier 1 Google Maps Platform auth & quota detection (registered before React mount)
if (typeof window !== 'undefined') {
  (window as any).gm_authFailure = () => {
    window.dispatchEvent(new CustomEvent('gmp-auth-failure'))
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'))
  }
  const origConsoleError = console.error
  console.error = (...args: unknown[]) => {
    origConsoleError.apply(console, args)
    const msg = args.map((a) => String(a)).join(' ')
    if (msg.includes('OverQuotaMapError') || msg.includes('QuotaExceededError')) {
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'))
    }
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
