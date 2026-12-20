import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './app/App';
import './styles/tokens.css';
import './styles/global.css';
import './styles/layout.css';

export interface SwStatusDetail {
  state: 'unsupported' | 'installing' | 'ready' | 'error';
  message?: string;
}

declare global {
  interface Window {
    __rs2SwStatus?: SwStatusDetail;
  }
}

function publishSwStatus(detail: SwStatusDetail): void {
  window.__rs2SwStatus = detail;
  window.dispatchEvent(new CustomEvent('rs2-sw-status', { detail }));
}

const container = document.getElementById('root');
if (!container) {
  throw new Error('Root element #root not found');
}

if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    publishSwStatus({ state: 'installing', message: 'Preparing offline shell…' });
    navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        const markFromReg = () => {
          if (reg.active) {
            publishSwStatus({ state: 'ready', message: 'Service worker active.' });
          }
        };
        if (reg.installing) {
          reg.installing.addEventListener('statechange', (ev) => {
            const sw = ev.target as ServiceWorker;
            if (sw.state === 'activated') publishSwStatus({ state: 'ready', message: 'Service worker active.' });
            if (sw.state === 'redundant') {
              publishSwStatus({ state: 'error', message: 'Offline shell install failed; previous cache retained if present.' });
            }
          });
        } else {
          markFromReg();
        }
        reg.addEventListener('updatefound', () => {
          const nw = reg.installing;
          if (!nw) return;
          nw.addEventListener('statechange', () => {
            if (nw.state === 'activated') publishSwStatus({ state: 'ready', message: 'Offline shell updated.' });
            if (nw.state === 'redundant') {
              publishSwStatus({ state: 'error', message: 'Offline shell update failed; keeping last working cache.' });
            }
          });
        });
      })
      .catch((err) => {
        publishSwStatus({
          state: 'error',
          message: err instanceof Error ? `Offline shell failed: ${err.message}` : 'Offline shell registration failed.',
        });
      });
  });
} else {
  publishSwStatus({ state: 'unsupported', message: 'Service worker unavailable in this browser context.' });
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
