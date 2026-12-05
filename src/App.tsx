import { AdminApp } from './apps/AdminApp';

export default function App() {
  const handleNavigateStore = () => {
    const storeUrl = import.meta.env.VITE_STORE_URL;
    if (storeUrl) {
      window.location.href = storeUrl;
    }
  };

  return <AdminApp onNavigateStore={handleNavigateStore} />;
}
