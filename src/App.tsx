import { AdminApp } from './apps/AdminApp';

const DEFAULT_STORE_URL = 'https://bahi-boutique.vercel.app/';

export default function App() {
  const handleNavigateStore = () => {
    const storeUrl = import.meta.env.VITE_STORE_URL || DEFAULT_STORE_URL;
    if (storeUrl) {
      window.location.href = storeUrl;
    }
  };

  return <AdminApp onNavigateStore={handleNavigateStore} />;
}
