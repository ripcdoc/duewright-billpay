import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { branding } from './branding.ts';
import './styles.css';

const { style } = document.documentElement;
style.setProperty('--plum', branding.colors.plum);
style.setProperty('--gold', branding.colors.gold);
style.setProperty('--warm-white', branding.colors.warmWhite);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch((error: unknown) => {
    console.error('Could not set up the "can\'t reach your server" screen', error);
  });
}
