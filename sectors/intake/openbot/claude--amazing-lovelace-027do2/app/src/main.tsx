import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { ErrorBoundary, startSentry } from './lib/sentry.ts';
import { takeKeyFromUrl } from './lib/tauri.ts';
import './index.css';

// The look from the last run, before the first paint, so the window doesn't flash. Dark unless chosen otherwise.
const theme = localStorage.getItem('openbot.theme');
const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
document.documentElement.dataset.theme = theme === 'light' ? 'light' : theme === 'system' && !dark ? 'light' : 'dark';
document.documentElement.dataset.motion = localStorage.getItem('openbot.motion') ?? 'system';

startSentry();
takeKeyFromUrl();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary fallback={<p style={{ padding: 24 }}>Something broke. Restart openbot; a crash report was sent if crash reports are on in Settings.</p>}>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
