import { Suspense, lazy, useEffect, useState } from 'react';

const AdminApp = lazy(() =>
  import('./apps/AdminApp').then((m) => ({ default: m.AdminApp }))
);

const StorefrontApp = lazy(() =>
  import('./apps/StorefrontApp').then((m) => ({ default: m.StorefrontApp }))
);

function isStorefrontRoute(): boolean {
  if (typeof window === 'undefined') return false;
  const path = window.location.pathname.toLowerCase();
  const params = new URLSearchParams(window.location.search);
  return (
    path === '/store' ||
    path.startsWith('/store/') ||
    path === '/front' ||
    path.startsWith('/front/') ||
    params.get('page') === 'store'
  );
}

export default function App() {
  const [showStore, setShowStore] = useState<boolean>(() => isStorefrontRoute());

  useEffect(() => {
    const onPopState = () => {
      setShowStore(isStorefrontRoute());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const handleNavigateStore = () => {
    const storeUrl = import.meta.env.VITE_STORE_URL;
    if (storeUrl) {
      window.location.href = storeUrl;
      return;
    }
    if (typeof window !== 'undefined') {
      window.history.pushState({}, '', '/store');
      setShowStore(true);
    }
  };

  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-[#F6F6F4] text-xs font-semibold text-[#5C5E64]">
          جاري التحميل...
        </div>
      }
    >
      {showStore ? <StorefrontApp /> : <AdminApp onNavigateStore={handleNavigateStore} />}
    </Suspense>
  );
}
