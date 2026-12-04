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
    const existingRobots = document.querySelector('meta[name="robots"]');
    const manifestLink = document.querySelector('link[rel="manifest"]');
    const appleTitle = document.querySelector('meta[name="apple-mobile-web-app-title"]');

    if (adminView) {
      document.title = 'إدارة باهي بوتيك | لوحة التحكم';
      if (manifestLink) {
        manifestLink.setAttribute('href', '/admin-manifest.webmanifest');
      }
      if (appleTitle) {
        appleTitle.setAttribute('content', 'إدارة باهي');
      }
      if (existingRobots) {
        existingRobots.setAttribute('content', 'noindex, nofollow');
      } else {
        const meta = document.createElement('meta');
        meta.name = 'robots';
        meta.content = 'noindex, nofollow';
        document.head.appendChild(meta);
      }
    } else {
      document.title = 'باهي بوتيك | Bahi Boutique — أزياء رجالية عصرية';
      if (manifestLink) {
        manifestLink.setAttribute('href', '/manifest.webmanifest');
      }
      if (appleTitle) {
        appleTitle.setAttribute('content', 'باهي بوتيك');
      }
      if (existingRobots) {
        existingRobots.remove();
      }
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
