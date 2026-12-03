import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { StorefrontApp } from './apps/StorefrontApp';

const AdminApp = lazy(() =>
  import('./apps/AdminApp').then((m) => ({ default: m.AdminApp }))
);

function isAdminRoute(): boolean {
  const path = window.location.pathname.toLowerCase();
  const hash = window.location.hash.toLowerCase();
  return path.startsWith('/admin') || hash === '#admin';
}

export default function App() {
  const [adminView, setAdminView] = useState<boolean>(() => isAdminRoute());

  useEffect(() => {
    const onPopState = () => {
      setAdminView(isAdminRoute());
    };
    window.addEventListener('popstate', onPopState);
    window.addEventListener('hashchange', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('hashchange', onPopState);
    };
  }, []);

  useEffect(() => {
    const existing = document.querySelector('meta[name="robots"]');
    if (adminView) {
      if (existing) {
        existing.setAttribute('content', 'noindex, nofollow');
      } else {
        const meta = document.createElement('meta');
        meta.name = 'robots';
        meta.content = 'noindex, nofollow';
        document.head.appendChild(meta);
      }
    } else if (existing) {
      existing.remove();
    }
  }, [adminView]);

  const openStore = useCallback(() => {
    window.history.pushState({}, '', '/');
    setAdminView(false);
    window.scrollTo({ top: 0 });
  }, []);

  if (adminView) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen flex items-center justify-center bg-[#F4F4F1] text-sm font-semibold text-[#5C5E64]">
            جاري تحميل لوحة الإدارة...
          </div>
        }
      >
        <AdminApp onNavigateStore={openStore} />
      </Suspense>
    );
  }

  return <StorefrontApp />;
}
