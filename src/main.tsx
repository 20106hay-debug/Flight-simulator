import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {AppErrorBoundary} from './components/AppErrorBoundary.tsx';
import {reportBootError, reportBootMilestone} from './utils/bootProgress.ts';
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

// Probe storage availability and env keys safely before React hydration
try {
  const testKey = '__flight_boot_probe__';
  window.localStorage?.setItem(testKey, '1');
  window.localStorage?.removeItem(testKey);
} catch {
  // Private browsing / restricted storage fallback handled safely in App
}
void import.meta.env.VITE_GOOGLE_MAPS_API_KEY;
void import.meta.env.VITE_MAPTILER_KEY;
reportBootMilestone(11, '儲存狀態、畫質預設與環境金鑰就緒');

const rootEl = document.getElementById('root');
if (!rootEl) {
  reportBootError('找不到應用程式掛載點 (#root)');
} else {
  const bootSplashEl = document.getElementById('flight-boot-splash');
  if (bootSplashEl && bootSplashEl.parentElement === rootEl) {
    document.body.appendChild(bootSplashEl);
  }

  createRoot(rootEl).render(
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  );
  reportBootMilestone(15, 'React 根元件與錯誤邊界掛載');
}
