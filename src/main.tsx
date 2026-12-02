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

// Tier 1 Google Maps Platform auth & quota detection + benign ResizeObserver loop guard (registered before React mount)
if (typeof window !== 'undefined') {
  const isBenignResizeObserverError = (message: unknown): boolean => {
    const text = typeof message === 'string' ? message : String(message ?? '');
    return (
      text.includes('ResizeObserver loop completed with undelivered notifications') ||
      text.includes('ResizeObserver loop limit exceeded')
    );
  };

  window.addEventListener(
    'error',
    (event: ErrorEvent) => {
      if (isBenignResizeObserverError(event.message || event.error?.message)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    true,
  );

  const prevWindowOnError = window.onerror;
  window.onerror = function (message, source, lineno, colno, error) {
    if (
      isBenignResizeObserverError(message) ||
      isBenignResizeObserverError(error instanceof Error ? error.message : '')
    ) {
      return true;
    }
    if (typeof prevWindowOnError === 'function') {
      return prevWindowOnError.call(this, message, source, lineno, colno, error);
    }
    return false;
  };

  (window as any).gm_authFailure = () => {
    window.dispatchEvent(new CustomEvent('gmp-auth-failure'))
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'))
  }
  const origConsoleError = console.error
  console.error = (...args: unknown[]) => {
    const msg = args.map((a) => String(a)).join(' ')
    if (isBenignResizeObserverError(msg)) {
      return
    }
    origConsoleError.apply(console, args)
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
