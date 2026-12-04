import { useEffect, useMemo, useState } from 'react';
import { AdminDashboard } from '../components/AdminDashboard';
import { FirebaseProvider } from '../context/FirebaseContext';
import { buildInitialStoreData } from '../data/initialStore';
import type {
  DeliveryOffice,
  MunicipalityOverride,
  Product,
  SocialChannel,
  WilayaData,
} from '../types/store';

interface StorePayload {
  products: Product[];
  offices: DeliveryOffice[];
  wilayas: WilayaData[];
  municipalityOverrides: MunicipalityOverride[];
  socials: SocialChannel[];
}

interface AdminAppProps {
  onNavigateStore: () => void;
  isStandaloneAdmin?: boolean;
  storefrontUrl?: string;
}

export function AdminApp({
  onNavigateStore,
  isStandaloneAdmin = false,
  storefrontUrl,
}: AdminAppProps) {
  const initial = useMemo(() => buildInitialStoreData(), []);
  const [fallbackData, setFallbackData] = useState<StorePayload>({
    products: initial.products,
    offices: initial.offices,
    wilayas: initial.wilayas,
    municipalityOverrides: initial.municipalityOverrides,
    socials: initial.socials,
  });

  useEffect(() => {
    let active = true;
    fetch('/api/store')
      .then((res) => {
        const ct = res.headers.get('content-type') || '';
        return res.ok && ct.includes('application/json') ? res.json() : null;
      })
      .then((data: StorePayload | null) => {
        if (active && data && Array.isArray(data.products)) {
          setFallbackData({
            products: data.products,
            offices: data.offices,
            wilayas: data.wilayas,
            municipalityOverrides: data.municipalityOverrides || [],
            socials: data.socials,
          });
        }
      })
      .catch(() => {
        // Fallback already initialized
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <FirebaseProvider>
      <AdminDashboard
        products={fallbackData.products}
        offices={fallbackData.offices}
        wilayas={fallbackData.wilayas}
        municipalityOverrides={fallbackData.municipalityOverrides}
        socials={fallbackData.socials}
        isStandaloneAdmin={isStandaloneAdmin}
        storefrontUrl={storefrontUrl}
        onClose={onNavigateStore}
      />
    </FirebaseProvider>
  );
}
