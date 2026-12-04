import { createRoot } from 'react-dom/client';
import { AdminApp } from './apps/AdminApp';
import { ErrorBoundary } from './components/ErrorBoundary';
import './index.css';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  void navigator.serviceWorker
    .getRegistrations()
    .then((regs) => Promise.all(regs.map((r) => r.unregister())))
    .catch(() => {});
}

const storefrontUrl = String(import.meta.env.VITE_STOREFRONT_URL || '').trim();

function handleOpenStorefront() {
  if (storefrontUrl) {
    window.location.href = storefrontUrl;
  }
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <AdminApp
      isStandaloneAdmin
      storefrontUrl={storefrontUrl || undefined}
      onNavigateStore={handleOpenStorefront}
    />
  </ErrorBoundary>
);
