import { AdminDashboard } from '../components/AdminDashboard';
import { FirebaseProvider } from '../context/FirebaseContext';
import { DEFAULT_DELIVERY_OFFICES, DEFAULT_SOCIALS } from '../data/storeDefaults';

interface AdminAppProps {
  onNavigateStore: () => void;
}

const EMPTY_WILAYAS: never[] = [];
const EMPTY_PRODUCTS: never[] = [];
const EMPTY_OVERRIDES: never[] = [];

export function AdminApp({ onNavigateStore }: AdminAppProps) {
  return (
    <FirebaseProvider>
      <AdminDashboard
        products={EMPTY_PRODUCTS}
        offices={DEFAULT_DELIVERY_OFFICES}
        wilayas={EMPTY_WILAYAS}
        municipalityOverrides={EMPTY_OVERRIDES}
        socials={DEFAULT_SOCIALS}
        onClose={onNavigateStore}
      />
    </FirebaseProvider>
  );
}
