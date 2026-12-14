import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {AppErrorBoundary} from './components/AppErrorBoundary.tsx';
import './index.css';

(window as any).gm_authFailure = () => {
  window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
};
const origError = console.error;
console.error = (...args: unknown[]) => {
  const msg = args.map((a) => String(a)).join(' ');
  const lower = msg.toLowerCase();
  if (
    lower.includes('failed to connect to websocket') ||
    lower.includes('websocket closed without opened') ||
    (lower.includes('[vite]') && lower.includes('websocket'))
  ) {
    return;
  }
  origError.apply(console, args);
  if (msg.includes('OverQuotaMapError') || msg.includes('QuotaExceededError')) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
};

const rootEl = document.getElementById('root')!;
const bootSplashEl = document.getElementById('flight-boot-splash');
if (bootSplashEl && bootSplashEl.parentElement === rootEl) {
  document.body.appendChild(bootSplashEl);
}

createRoot(rootEl).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>
);

requestAnimationFrame(() => {
  requestAnimationFrame(() => {
    (window as Window & { __finishFlightBootSplash?: () => void }).__finishFlightBootSplash?.();
  });
});
