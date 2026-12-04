import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Database,
  FileDown,
  LogOut,
  MapPin,
  Package,
  Plus,
  RefreshCw,
  Save,
  Send,
  Settings2,
  Share2,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Trash2,
  Truck,
  Upload,
  X,
} from 'lucide-react';
import { AdminShortcutButton } from './AdminShortcutButton';
import { useFirebase } from '../context/FirebaseContext';
import {
  deleteOrdersFromFirestore,
  deleteProductFromFirestore,
  isMigrationCompletedInFirestore,
  loadAdminCollectionsOnce,
  migrateStoreJsonToFirebase,
  saveDeliveryConfigToFirestore,
  saveEcoTrackConfigInFirestore,
  saveOrderEcoTrackInfoInFirestore,
  saveProductToFirestore,
  saveSocialsToFirestore,
  subscribeAdminOrders,
  updateOrderStatusInFirestore,
  uploadProductImageWithFallback,
  type MigrationReport,
} from '../services/firebaseStore';
import type {
  ColorStockMap,
  DeliveryOffice,
  EcoTrackParcelConfig,
  MunicipalityOverride,
  Order,
  OrderStatus,
  Product,
  SizeKey,
  SocialChannel,
  SocialPlatform,
  StoreData,
  StoreSettings,
  WilayaData,
  WilayaRegion,
} from '../types/store';
import { SIZES } from '../types/store';
import {
  computeTotalStockFromColorStocks,
  formatDzd,
  getTotalProductStock,
} from '../utils/delivery';

interface AdminDashboardProps {
  products: Product[];
  offices: DeliveryOffice[];
  wilayas: WilayaData[];
  municipalityOverrides: MunicipalityOverride[];
  socials: SocialChannel[];
  isStandaloneAdmin?: boolean;
  storefrontUrl?: string;
  onClose: () => void;
}

const IMAGE_PRESETS = [
  { label: 'جاكيت صوفي أسود', url: '/src/assets/images/prod_wool_jacket_1796152829836.jpg' },
  { label: 'قميص كتان زيتوني', url: '/src/assets/images/prod_linen_shirt_1796152829625.jpg' },
  { label: 'سروال رمادي بطيات', url: '/src/assets/images/prod_cargo_trousers_1796152830251.jpg' },
  { label: 'بولو تريكو إسبريسو', url: '/src/assets/images/prod_knit_polo_1796152831144.jpg' },
  { label: 'بومبر سويد أسود', url: '/src/assets/images/prod_leather_bomber_1796152830954.jpg' },
  { label: 'طقم أوفرشيرت', url: '/src/assets/images/hero_bahi_menswear_1796152829256.jpg' },
];

const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  new: 'طلب جديد',
  confirmed: 'مؤكد',
  shipping: 'قيد التوصيل',
  delivered: 'تم التسليم',
  rejected: 'مرفوض',
  cancelled: 'ملغى',
};

const ORDER_STATUS_ROW_STYLES: Record<OrderStatus, string> = {
  new: 'bg-amber-50/70 border-s-4 border-s-amber-500 hover:bg-amber-50',
  confirmed: 'bg-blue-50/60 border-s-4 border-s-blue-500 hover:bg-blue-50/80',
  shipping: 'bg-indigo-50/60 border-s-4 border-s-indigo-500 hover:bg-indigo-50/80',
  delivered: 'bg-emerald-50/85 border-s-4 border-s-emerald-600 hover:bg-emerald-100/60',
  rejected: 'bg-red-50/85 border-s-4 border-s-red-600 hover:bg-red-100/60',
  cancelled: 'bg-stone-100/85 border-s-4 border-s-stone-400 hover:bg-stone-200/60',
};

const ORDER_STATUS_BADGE_STYLES: Record<OrderStatus, string> = {
  new: 'bg-amber-100 text-amber-900 border-amber-300',
  confirmed: 'bg-blue-100 text-blue-900 border-blue-300',
  shipping: 'bg-indigo-100 text-indigo-900 border-indigo-300',
  delivered: 'bg-emerald-100 text-emerald-900 border-emerald-400',
  rejected: 'bg-red-100 text-red-900 border-red-400',
  cancelled: 'bg-stone-200 text-stone-800 border-stone-300',
};

const REGION_LABELS: Record<WilayaRegion | 'all', string> = {
  all: 'كل المناطق (69 ولاية)',
  north: 'الشمال والوسط',
  highlands: 'الهضاب العليا',
  south: 'الجنوب',
  far_south: 'أقصى الجنوب',
};

const COLOR_PRESETS = [
  'أسود',
  'أبيض',
  'رمادي',
  'كحلي',
  'بيج',
  'بني',
  'زيتوني',
  'أزرق سماوي',
  'عنابي',
];

function resizeImageToBlob(file: File): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة الصورة'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => resolve(file);
      img.onload = () => {
        const maxDim = 800;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(file);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob(
          (blob) => {
            if (blob) {
              resolve(blob);
            } else {
              resolve(file);
            }
          },
          'image/jpeg',
          0.78
        );
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export function AdminDashboard({
  products,
  offices,
  wilayas,
  municipalityOverrides,
  socials,
  isStandaloneAdmin = false,
  storefrontUrl,
  onClose,
}: AdminDashboardProps) {
  const {
    user,
    authReady,
    isAdmin,
    serverVerified,
    authError,
    signInWithGoogle,
    signOutUser,
    getAuthToken,
  } = useFirebase();

  const [orders, setOrders] = useState<Order[]>([]);
  const [storeSettings, setStoreSettings] = useState<StoreSettings | null>(null);
  const [activeTab, setActiveTab] = useState<
    'orders' | 'products' | 'delivery' | 'socials' | 'migration'
  >('orders');
  const [toastMsg, setToastMsg] = useState('');
  const [errorBanner, setErrorBanner] = useState('');
  const [uploadingId, setUploadingId] = useState<string | null>(null);

  // Orders state
  const [orderFilter, setOrderFilter] = useState<OrderStatus | 'all'>('all');
  const [ordersLimit, setOrdersLimit] = useState<number>(120);
  const [refreshingData, setRefreshingData] = useState<boolean>(false);
  const [updatingOrderId, setUpdatingOrderId] = useState<string | null>(null);
  const [confirmDeleteOrderId, setConfirmDeleteOrderId] = useState<string | null>(null);
  const [deletingOrderId, setDeletingOrderId] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [showExportDeleteConfirm, setShowExportDeleteConfirm] = useState(false);

  const canReturnToStore = !isStandaloneAdmin || Boolean(storefrontUrl);

  useEffect(() => {
    document.title = 'إدارة باهي بوتيك | لوحة التحكم';
  }, []);

  // World Express (EcoTrack) state
  const [ecotrackStatus, setEcotrackStatus] = useState<{
    loading: boolean;
    configured: boolean;
    verified?: boolean;
    wilayasCount?: number;
    baseUrl: string;
    statusError?: string;
  }>({
    loading: true,
    configured: false,
    verified: false,
    baseUrl: 'https://world-express.ecotrack.dz',
  });
  const [ecotrackConfig, setEcotrackConfig] = useState<EcoTrackParcelConfig>({
    boutiqueName: 'Bahi Boutique',
    fragile: false,
    canOpen: true,
    weightKg: 1,
    autoValidate: true,
  });
  const [showEcoTrackSettings, setShowEcoTrackSettings] = useState(false);
  const [savingEcoTrackConfig, setSavingEcoTrackConfig] = useState(false);
  const [syncingEcoTrackOrderId, setSyncingEcoTrackOrderId] = useState<string | null>(null);

  // Products state
  const [localProducts, setLocalProducts] = useState<Product[]>(products);
  const [newProductId, setNewProductId] = useState(() => `prod-${Date.now()}`);
  const [newProduct, setNewProduct] = useState({
    name: '',
    category: 'ملابس رجالية',
    price: 5500,
    description: '',
    images: [] as string[],
    colors: [] as string[],
    colorStocks: {} as ColorStockMap,
    stock: { S: 5, M: 8, L: 8, XL: 4, XXL: 3 } as Record<SizeKey, number>,
    published: true,
  });
  const [newColorInput, setNewColorInput] = useState('');
  const [editColorInputs, setEditColorInputs] = useState<Record<string, string>>({});
  const [showNewProductForm, setShowNewProductForm] = useState(false);
  const [productSearch, setProductSearch] = useState('');
  const [visibleAdminProductsCount, setVisibleAdminProductsCount] = useState(20);

  // Delivery state
  const [localOffices, setLocalOffices] = useState<DeliveryOffice[]>(offices);
  const [localWilayas, setLocalWilayas] = useState<WilayaData[]>(wilayas);
  const [localOverrides, setLocalOverrides] =
    useState<MunicipalityOverride[]>(municipalityOverrides);
  const [persistedOverrideIds, setPersistedOverrideIds] = useState<string[]>(() =>
    municipalityOverrides.map((o) => o.id)
  );
  const [selectedOfficeId, setSelectedOfficeId] = useState<string>(
    () => offices[0]?.id || 'worldexpress'
  );
  const [wilayaSearch, setWilayaSearch] = useState('');
  const [regionFilter, setRegionFilter] = useState<WilayaRegion | 'all'>('all');
  const [bulkHome, setBulkHome] = useState('700');
  const [bulkDesk, setBulkDesk] = useState('450');
  const [newOfficeName, setNewOfficeName] = useState('');

  // Municipality manager state
  const [muniWilayaCode, setMuniWilayaCode] = useState('16');
  const [newMuniName, setNewMuniName] = useState('');
  const [overrideMuni, setOverrideMuni] = useState('');
  const [overrideHome, setOverrideHome] = useState('600');
  const [overrideDesk, setOverrideDesk] = useState('350');

  // Socials state
  const [localSocials, setLocalSocials] = useState<SocialChannel[]>(socials);
  const [persistedSocialIds, setPersistedSocialIds] = useState<string[]>(() =>
    socials.map((s) => s.id)
  );
  const [newSocialPlatform, setNewSocialPlatform] = useState<SocialPlatform>('telegram');
  const [newSocialLabel, setNewSocialLabel] = useState('');
  const [newSocialValue, setNewSocialValue] = useState('');
  const [newSocialUrl, setNewSocialUrl] = useState('');

  // Migration state
  const [migrateImagesToStorage, setMigrateImagesToStorage] = useState(true);
  const [migrating, setMigrating] = useState(false);
  const [migrationProgress, setMigrationProgress] = useState('');
  const [migrationError, setMigrationError] = useState('');
  const [migrationReport, setMigrationReport] = useState<MigrationReport | null>(null);

  useEffect(() => {
    setLocalProducts(products);
  }, [products]);

  useEffect(() => {
    setLocalOffices(offices);
    if (offices.length > 0 && !offices.some((o) => o.id === selectedOfficeId)) {
      setSelectedOfficeId(offices[0].id);
    }
  }, [offices, selectedOfficeId]);

  useEffect(() => {
    setLocalWilayas(wilayas);
  }, [wilayas]);

  useEffect(() => {
    setLocalOverrides(municipalityOverrides);
  }, [municipalityOverrides]);

  useEffect(() => {
    setLocalSocials(socials);
  }, [socials]);

  const autoSyncedRef = useRef(false);

  const applyCollectionsUpdate = useCallback(
    (partial: {
      products?: Product[];
      offices?: DeliveryOffice[];
      socials?: SocialChannel[];
      wilayas?: WilayaData[];
      municipalityOverrides?: MunicipalityOverride[];
      settings?: StoreSettings | null;
    }) => {
      if (partial.products) {
        setLocalProducts(partial.products);
      }
      if (partial.offices && partial.offices.length > 0) {
        setLocalOffices(partial.offices);
      }
      if (partial.wilayas && partial.wilayas.length > 0) {
        setLocalWilayas(partial.wilayas);
      }
      if (partial.municipalityOverrides) {
        setLocalOverrides(partial.municipalityOverrides);
        setPersistedOverrideIds(partial.municipalityOverrides.map((o) => o.id));
      }
      if (partial.socials && partial.socials.length > 0) {
        setLocalSocials(partial.socials);
        setPersistedSocialIds(partial.socials.map((s) => s.id));
      }
      if (partial.settings !== undefined) {
        setStoreSettings(partial.settings);
        if (partial.settings?.ecotrackConfig) {
          setEcotrackConfig({
            boutiqueName: partial.settings.ecotrackConfig.boutiqueName || 'Bahi Boutique',
            fragile: Boolean(partial.settings.ecotrackConfig.fragile),
            canOpen: partial.settings.ecotrackConfig.canOpen !== false,
            weightKg: Number(partial.settings.ecotrackConfig.weightKg || 1),
            autoValidate: partial.settings.ecotrackConfig.autoValidate !== false,
          });
        }
      }
    },
    []
  );

  // Live orders listener ONLY (capped to ordersLimit to save Firestore reads)
  useEffect(() => {
    if (!authReady || !isAdmin) {
      return;
    }

    const unsubOrders = subscribeAdminOrders(
      (list) => {
        setOrders(list);
        setErrorBanner((prev) =>
          prev.includes('"path":"orders"') || prev.includes('حد القراءة اليومي') ? '' : prev
        );
      },
      (err) => setErrorBanner(err.message),
      { limitCount: ordersLimit }
    );

    return () => {
      unsubOrders();
    };
  }, [authReady, isAdmin, ordersLimit]);

  // Cached one-time loads for catalog, delivery (69 wilayas), socials, and settings
  useEffect(() => {
    if (!authReady || !isAdmin) {
      autoSyncedRef.current = false;
      return;
    }

    void loadAdminCollectionsOnce({
      forceRefresh: false,
      onUpdate: applyCollectionsUpdate,
      onError: (err) => setErrorBanner((prev) => prev || err.message),
    });

    (async () => {
      try {
        const token = await getAuthToken();
        if (!token) {
          setEcotrackStatus((prev) => ({ ...prev, loading: false }));
          return;
        }
        const res = await fetch('/api/ecotrack/status', {
          headers: { Authorization: `Bearer ${token}` },
        });
        const ct = res.headers.get('content-type') || '';
        const rawText = ct.includes('application/json') ? '' : await res.text().catch(() => '');
        const payload = ct.includes('application/json')
          ? ((await res.json()) as {
              configured?: boolean;
              verified?: boolean;
              wilayasCount?: number;
              baseUrl?: string;
              error?: string;
            })
          : null;
        if (!res.ok || !payload) {
          console.error('[AdminDashboard] /api/ecotrack/status non-OK response:', {
            status: res.status,
            payload,
            rawText: rawText.slice(0, 200),
          });
          setEcotrackStatus((prev) => ({
            ...prev,
            loading: false,
            statusError:
              payload?.error ||
              (rawText
                ? `تعذر التحقق من الخادم (HTTP ${res.status}): ${rawText.replace(/<[^>]+>/g, ' ').trim().slice(0, 120)}`
                : `تعذر التحقق من الخادم (HTTP ${res.status})`),
          }));
          return;
        }
        setEcotrackStatus({
          loading: false,
          configured: Boolean(payload.configured),
          verified: Boolean(payload.verified),
          wilayasCount: payload.wilayasCount,
          baseUrl: payload.baseUrl || 'https://world-express.ecotrack.dz',
          statusError: payload.error,
        });
      } catch {
        setEcotrackStatus((prev) => ({
          ...prev,
          loading: false,
          statusError: 'تعذر الاتصال بمسار /api/ecotrack/status على الخادم',
        }));
      }
    })();

    // Bootstrap Firestore ONLY once if initial migration hasn't run yet
    if (!autoSyncedRef.current && user) {
      autoSyncedRef.current = true;
      (async () => {
        try {
          const token = await getAuthToken();
          if (!token) return;
          const res = await fetch('/api/migration/source', {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!res.ok) return;
          const payload = (await res.json()) as { source?: StoreData };
          if (!payload.source) return;

          const migrated = await isMigrationCompletedInFirestore();
          if (!migrated) {
            await migrateStoreJsonToFirebase({
              sourceData: payload.source,
              adminUid: user.uid,
              adminEmail: user.email || '',
              migrateImagesToStorage: false,
            });
            await loadAdminCollectionsOnce({
              forceRefresh: true,
              onUpdate: applyCollectionsUpdate,
            });
            showToast('تم تفعيل مزامنة Firestore واستيراد البيانات والطلبات تلقائياً');
          }
        } catch {
          // Non-fatal; manual migration tab remains available
        }
      })();
    }
  }, [authReady, isAdmin, user, getAuthToken, applyCollectionsUpdate]);

  const handleManualRefreshData = async () => {
    setRefreshingData(true);
    setErrorBanner('');
    try {
      await loadAdminCollectionsOnce({
        forceRefresh: true,
        onUpdate: applyCollectionsUpdate,
        onError: (err) => setErrorBanner(err.message),
      });
      showToast('تم تحديث بيانات المتجر والتوصيل من Firestore');
    } finally {
      setRefreshingData(false);
    }
  };

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setErrorBanner('');
    setTimeout(() => setToastMsg(''), 3500);
  };

  // Orders handlers
  const filteredOrders = useMemo(() => {
    if (orderFilter === 'all') return orders;
    return orders.filter((o) => o.status === orderFilter);
  }, [orders, orderFilter]);

  const totalRevenue = useMemo(
    () =>
      orders
        .filter((o) => o.status !== 'cancelled' && o.status !== 'rejected')
        .reduce((sum, o) => sum + o.total, 0),
    [orders]
  );

  const handleOrderStatusChange = async (orderId: string, status: OrderStatus) => {
    setUpdatingOrderId(orderId);
    setErrorBanner('');
    try {
      const { stockDelta } = await updateOrderStatusInFirestore(orderId, status);
      if (stockDelta === 'deducted') {
        showToast('تم تسجيل التسليم وخصم الكمية من المخزون في Firestore');
      } else if (stockDelta === 'restored') {
        showToast('تم تحديث حالة الطلب واسترجاع الكمية إلى المخزون');
      } else {
        showToast('تم تحديث حالة الطلب بنجاح');
      }
    } catch (err) {
      let message = err instanceof Error ? err.message : 'تعذر تحديث حالة الطلب';
      try {
        const parsed = JSON.parse(message) as { error?: string; path?: string };
        if (parsed?.error) {
          message = `تعذر تحديث حالة الطلب (${parsed.path || 'orders'}): ${parsed.error}`;
        }
      } catch {
        // Keep plain message
      }
      setErrorBanner(message);
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const handleExportAndClearOrders = async () => {
    if (orders.length === 0 || exportingPdf) return;
    setExportingPdf(true);
    setErrorBanner('');
    try {
      const { exportOrdersToPdf } = await import('../utils/ordersPdf');
      const filename = await exportOrdersToPdf(orders);
      const ids = orders.map((o) => o.id);
      await deleteOrdersFromFirestore(ids);
      try {
        const token = await getAuthToken();
        if (token) {
          await fetch('/api/admin/orders', {
            method: 'DELETE',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ orderIds: ids }),
          });
        }
      } catch {
        // Ignore Express mirror error when running offline or statically
      }
      setShowExportDeleteConfirm(false);
      showToast(`تم حفظ الطلبات في ${filename} وحذف ${ids.length} طلب بنجاح`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر تصدير الطلبات أو حذفها';
      setErrorBanner(msg);
    } finally {
      setExportingPdf(false);
    }
  };

  const handleDeleteSingleOrder = async (ord: Order) => {
    if (deletingOrderId) return;
    setDeletingOrderId(ord.id);
    setErrorBanner('');
    try {
      await deleteOrdersFromFirestore([ord.id]);
      try {
        const token = await getAuthToken();
        if (token) {
          await fetch('/api/admin/orders', {
            method: 'DELETE',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ orderIds: [ord.id] }),
          });
        }
      } catch {
        // Ignore Express mirror error when running offline or statically
      }
      setOrders((prev) => prev.filter((o) => o.id !== ord.id));
      setConfirmDeleteOrderId((prev) => (prev === ord.id ? null : prev));
      showToast(`تم حذف الطلب ${ord.orderNumber} بنجاح`);
    } catch (err) {
      let message = err instanceof Error ? err.message : 'تعذر حذف الطلب';
      try {
        const parsed = JSON.parse(message) as { error?: string; path?: string };
        if (parsed?.error) {
          message = `تعذر حذف الطلب (${parsed.path || 'orders'}): ${parsed.error}`;
        }
      } catch {
        // Keep plain message
      }
      setErrorBanner(message);
    } finally {
      setDeletingOrderId(null);
    }
  };

  const refreshEcoTrackStatus = async () => {
    setEcotrackStatus((prev) => ({ ...prev, loading: true, statusError: undefined }));
    try {
      const token = await getAuthToken();
      if (!token) {
        setEcotrackStatus((prev) => ({ ...prev, loading: false }));
        return;
      }
      const res = await fetch('/api/ecotrack/status', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const ct = res.headers.get('content-type') || '';
      const rawText = ct.includes('application/json') ? '' : await res.text().catch(() => '');
      const payload = ct.includes('application/json')
        ? ((await res.json()) as {
            configured?: boolean;
            verified?: boolean;
            wilayasCount?: number;
            baseUrl?: string;
            error?: string;
          })
        : null;
      if (res.ok && payload) {
        setEcotrackStatus({
          loading: false,
          configured: Boolean(payload.configured),
          verified: Boolean(payload.verified),
          wilayasCount: payload.wilayasCount,
          baseUrl: payload.baseUrl || 'https://world-express.ecotrack.dz',
          statusError: payload.error,
        });
      } else {
        console.error('[AdminDashboard] refreshEcoTrackStatus failed:', {
          status: res.status,
          payload,
          rawText: rawText.slice(0, 200),
        });
        setEcotrackStatus((prev) => ({
          ...prev,
          loading: false,
          statusError:
            payload?.error ||
            (rawText
              ? `تعذر التحقق من الخادم (HTTP ${res.status}): ${rawText.replace(/<[^>]+>/g, ' ').trim().slice(0, 120)}`
              : `تعذر التحقق من الخادم (HTTP ${res.status})`),
        }));
      }
    } catch {
      setEcotrackStatus((prev) => ({
        ...prev,
        loading: false,
        statusError: 'تعذر الاتصال بمسار /api/ecotrack/status على الخادم',
      }));
    }
  };

  const handleSaveEcoTrackConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingEcoTrackConfig(true);
    setErrorBanner('');
    try {
      const saved = await saveEcoTrackConfigInFirestore(ecotrackConfig, storeSettings);
      setEcotrackConfig(saved);
      setStoreSettings((prev) => ({
        storeName: prev?.storeName || 'باهي بوتيك · Bahi Boutique',
        migrationCompleted: Boolean(prev?.migrationCompleted),
        ...(prev?.migratedAt ? { migratedAt: prev.migratedAt } : {}),
        ...(prev?.migrationCounts ? { migrationCounts: prev.migrationCounts } : {}),
        ecotrackConfig: saved,
      }));
      showToast('تم حفظ إعدادات طرود World Express في Firestore');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'تعذر حفظ إعدادات World Express');
    } finally {
      setSavingEcoTrackConfig(false);
    }
  };

  const handleSendOrderToEcoTrack = async (ord: Order) => {
    setSyncingEcoTrackOrderId(ord.id);
    setErrorBanner('');
    try {
      const token = await getAuthToken();
      if (!token) {
        throw new Error('يرجى تسجيل الدخول بحساب الإدارة أولاً');
      }

      const productSummary = ord.items
        .map(
          (it) =>
            `${it.productName} (${it.size}${it.color ? ` · ${it.color}` : ''}) ×${it.quantity}`
        )
        .join(' + ')
        .slice(0, 255);
      const quantity = ord.items.reduce((sum, it) => sum + Math.max(1, it.quantity || 1), 0);

      const res = await fetch('/api/ecotrack/create', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          reference: ord.orderNumber,
          customerName: ord.customerName,
          customerPhone: ord.customerPhone,
          wilayaCode: ord.wilayaCode,
          commune: ord.municipality,
          address: ord.addressNote || `${ord.municipality} - ${ord.wilayaName}`,
          amount: ord.total,
          productSummary,
          quantity,
          weightKg: ecotrackConfig.weightKg,
          boutiqueName: ecotrackConfig.boutiqueName,
          deliveryType: ord.deliveryType,
          fragile: ecotrackConfig.fragile,
          canOpen: ecotrackConfig.canOpen,
          remark: ord.addressNote || '',
          autoValidate: ecotrackConfig.autoValidate !== false,
        }),
      });

      const ct = res.headers.get('content-type') || '';
      const rawText = ct.includes('application/json') ? '' : await res.text().catch(() => '');
      const payload = ct.includes('application/json')
        ? ((await res.json()) as {
            ok?: boolean;
            tracking?: string;
            validated?: boolean;
            ecotrackStatus?: string;
            syncedAt?: string;
            error?: string;
          })
        : null;

      if (!res.ok || !payload?.ok || !payload?.tracking) {
        console.error('[AdminDashboard] /api/ecotrack/create failed:', {
          orderNumber: ord.orderNumber,
          status: res.status,
          payload,
          rawText: rawText.slice(0, 240),
        });
        if (res.status === 503) {
          setShowEcoTrackSettings(true);
        }
        const cleanedSnippet = rawText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
        throw new Error(
          payload?.error ||
            (cleanedSnippet
              ? `رفض خادم التوصيل الطلب (HTTP ${res.status}): ${cleanedSnippet}`
              : `رفض خادم التوصيل الطلب (HTTP ${res.status})`)
        );
      }

      setEcotrackStatus((prev) => ({
        ...prev,
        loading: false,
        configured: true,
        verified: true,
        statusError: undefined,
      }));

      const nextStatus: OrderStatus | undefined =
        ord.status === 'delivered' ? undefined : 'shipping';

      await saveOrderEcoTrackInfoInFirestore(ord.id, {
        tracking: payload.tracking,
        syncedAt: payload.syncedAt || new Date().toISOString(),
        ecotrackStatus: payload.ecotrackStatus || (payload.validated ? 'validated' : 'created'),
        nextStatus,
      });

      showToast(
        `تم إرسال الطلب ${ord.orderNumber} إلى World Express · رقم التتبع: ${payload.tracking}`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'تعذر إرسال الطلب إلى World Express');
    } finally {
      setSyncingEcoTrackOrderId(null);
    }
  };

  // Image upload (tries Firebase Storage first, falls back cleanly to compact Firestore data URL)
  const uploadMultipleImageFiles = async (
    productId: string,
    files: FileList
  ): Promise<string[]> => {
    setUploadingId(productId);
    setErrorBanner('');
    const uploaded: string[] = [];
    try {
      const authToken = await getAuthToken();
      for (const file of Array.from(files).slice(0, 9)) {
        const blob = await resizeImageToBlob(file);
        const { url } = await uploadProductImageWithFallback({
          productId,
          fileBlob: blob,
          fileName: file.name,
          authToken,
        });
        if (url) uploaded.push(url);
      }
      return uploaded;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorBanner(`تعذر رفع بعض الصور: ${msg}`);
      return uploaded;
    } finally {
      setUploadingId(null);
    }
  };

  const updateExistingProductImages = (productId: string, nextImages: string[]) => {
    const cleanList = Array.from(
      new Set(nextImages.map((u) => String(u || '').trim()).filter(Boolean))
    ).slice(0, 9);
    setLocalProducts((prev) =>
      prev.map((p) =>
        p.id === productId
          ? {
              ...p,
              image: cleanList[0] || IMAGE_PRESETS[0].url,
              galleryImages: cleanList.slice(1, 9),
            }
          : p
      )
    );
  };

  const defaultSizeMap = (): Record<SizeKey, number> => ({
    S: 5,
    M: 5,
    L: 5,
    XL: 5,
    XXL: 3,
  });

  // Color helpers (with per-color size stock sync)
  const toggleNewProductColor = (color: string) => {
    const clean = color.trim();
    if (!clean) return;
    setNewProduct((prev) => {
      const exists = prev.colors.includes(clean);
      const nextColors = exists
        ? prev.colors.filter((c) => c !== clean)
        : [...prev.colors, clean];
      const nextColorStocks: ColorStockMap = { ...prev.colorStocks };
      if (exists) {
        delete nextColorStocks[clean];
      } else if (!nextColorStocks[clean]) {
        nextColorStocks[clean] =
          prev.colors.length === 0 ? { ...prev.stock } : defaultSizeMap();
      }
      const nextStock =
        nextColors.length > 0
          ? computeTotalStockFromColorStocks(nextColorStocks, nextColors)
          : prev.stock;
      return {
        ...prev,
        colors: nextColors,
        colorStocks: nextColorStocks,
        stock: nextStock,
      };
    });
  };

  const addCustomNewColor = () => {
    const clean = newColorInput.trim();
    if (!clean) return;
    setNewProduct((prev) => {
      if (prev.colors.includes(clean)) return prev;
      const nextColors = [...prev.colors, clean];
      const nextColorStocks: ColorStockMap = {
        ...prev.colorStocks,
        [clean]: prev.colors.length === 0 ? { ...prev.stock } : defaultSizeMap(),
      };
      return {
        ...prev,
        colors: nextColors,
        colorStocks: nextColorStocks,
        stock: computeTotalStockFromColorStocks(nextColorStocks, nextColors),
      };
    });
    setNewColorInput('');
  };

  const updateNewColorStock = (color: string, size: SizeKey, val: number) => {
    const cleanVal = Math.max(0, Math.round(val || 0));
    setNewProduct((prev) => {
      const prevRow = prev.colorStocks[color] || defaultSizeMap();
      const nextColorStocks: ColorStockMap = {
        ...prev.colorStocks,
        [color]: { ...prevRow, [size]: cleanVal },
      };
      return {
        ...prev,
        colorStocks: nextColorStocks,
        stock: computeTotalStockFromColorStocks(nextColorStocks, prev.colors),
      };
    });
  };

  const toggleExistingProductColor = (productId: string, color: string) => {
    const clean = color.trim();
    if (!clean) return;
    setLocalProducts((prev) =>
      prev.map((p) => {
        if (p.id !== productId) return p;
        const current = p.colors || [];
        const exists = current.includes(clean);
        const nextColors = exists
          ? current.filter((c) => c !== clean)
          : [...current, clean];
        const nextColorStocks: ColorStockMap = { ...(p.colorStocks || {}) };
        for (const existingClr of current) {
          if (!nextColorStocks[existingClr]) {
            nextColorStocks[existingClr] = { ...p.stock };
          }
        }
        if (exists) {
          delete nextColorStocks[clean];
        } else if (!nextColorStocks[clean]) {
          nextColorStocks[clean] =
            current.length === 0 ? { ...p.stock } : defaultSizeMap();
        }
        const nextStock =
          nextColors.length > 0
            ? computeTotalStockFromColorStocks(nextColorStocks, nextColors)
            : p.stock;
        return {
          ...p,
          colors: nextColors,
          colorStocks: nextColors.length > 0 ? nextColorStocks : undefined,
          stock: nextStock,
        };
      })
    );
  };

  const addCustomExistingColor = (productId: string) => {
    const clean = (editColorInputs[productId] || '').trim();
    if (!clean) return;
    setLocalProducts((prev) =>
      prev.map((p) => {
        if (p.id !== productId) return p;
        const current = p.colors || [];
        if (current.includes(clean)) return p;
        const nextColors = [...current, clean];
        const nextColorStocks: ColorStockMap = { ...(p.colorStocks || {}) };
        for (const existingClr of current) {
          if (!nextColorStocks[existingClr]) {
            nextColorStocks[existingClr] = { ...p.stock };
          }
        }
        nextColorStocks[clean] =
          current.length === 0 ? { ...p.stock } : defaultSizeMap();
        return {
          ...p,
          colors: nextColors,
          colorStocks: nextColorStocks,
          stock: computeTotalStockFromColorStocks(nextColorStocks, nextColors),
        };
      })
    );
    setEditColorInputs((prev) => ({ ...prev, [productId]: '' }));
  };

  const updateExistingColorStock = (
    productId: string,
    color: string,
    size: SizeKey,
    val: number
  ) => {
    const cleanVal = Math.max(0, Math.round(val || 0));
    setLocalProducts((prev) =>
      prev.map((p) => {
        if (p.id !== productId) return p;
        const currentColors = p.colors || [];
        const nextColorStocks: ColorStockMap = { ...(p.colorStocks || {}) };
        for (const existingClr of currentColors) {
          if (!nextColorStocks[existingClr]) {
            nextColorStocks[existingClr] = { ...p.stock };
          }
        }
        const row = nextColorStocks[color] || defaultSizeMap();
        nextColorStocks[color] = { ...row, [size]: cleanVal };
        return {
          ...p,
          colorStocks: nextColorStocks,
          stock:
            currentColors.length > 0
              ? computeTotalStockFromColorStocks(nextColorStocks, currentColors)
              : p.stock,
        };
      })
    );
  };

  // Products handlers
  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const cleanColors = newProduct.colors;
      const computedStock =
        cleanColors.length > 0 && Object.keys(newProduct.colorStocks).length > 0
          ? computeTotalStockFromColorStocks(newProduct.colorStocks, cleanColors)
          : newProduct.stock;

      const chosenImages =
        newProduct.images.length > 0 ? newProduct.images : [IMAGE_PRESETS[0].url];

      const productToSave: Product = {
        id: newProductId,
        name: newProduct.name.trim(),
        category: newProduct.category,
        price: Math.max(0, Math.round(newProduct.price)),
        description: newProduct.description.trim(),
        image: chosenImages[0],
        galleryImages: chosenImages.slice(1, 9),
        colors: cleanColors,
        ...(cleanColors.length > 0 ? { colorStocks: newProduct.colorStocks } : {}),
        stock: {
          S: Math.max(0, Math.round(computedStock.S ?? 0)),
          M: Math.max(0, Math.round(computedStock.M ?? 0)),
          L: Math.max(0, Math.round(computedStock.L ?? 0)),
          XL: Math.max(0, Math.round(computedStock.XL ?? 0)),
          XXL: Math.max(0, Math.round(computedStock.XXL ?? 0)),
        },
        published: newProduct.published,
      };
      const saved = await saveProductToFirestore(productToSave);
      setLocalProducts((prev) => [saved, ...prev.filter((p) => p.id !== saved.id)]);
      try {
        localStorage.removeItem('bahi_boutique_products_v1');
        localStorage.removeItem('bahi_boutique_catalog_cache_v2');
      } catch {
        // Ignore storage error
      }
      setShowNewProductForm(false);
      setNewProductId(`prod-${Date.now()}`);
      setNewProduct({
        name: '',
        category: 'ملابس رجالية',
        price: 5500,
        description: '',
        images: [],
        colors: [],
        colorStocks: {},
        stock: { S: 5, M: 8, L: 8, XL: 4, XXL: 3 },
        published: true,
      });
      setNewColorInput('');
      showToast('تم نشر القطعة الجديدة في Cloud Firestore');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'تعذر حفظ المنتج');
    }
  };

  const handleSaveProduct = async (prod: Product) => {
    try {
      const cleanColors = prod.colors || [];
      const hasColorStocks =
        cleanColors.length > 0 &&
        prod.colorStocks &&
        Object.keys(prod.colorStocks).length > 0;
      const computedStock = hasColorStocks
        ? computeTotalStockFromColorStocks(prod.colorStocks!, cleanColors)
        : prod.stock;

      const saved = await saveProductToFirestore({
        ...prod,
        galleryImages: (prod.galleryImages || []).filter((u) => u && u !== prod.image).slice(0, 8),
        colors: cleanColors,
        ...(hasColorStocks ? { colorStocks: prod.colorStocks } : { colorStocks: undefined }),
        stock: {
          S: Math.max(0, Math.round(computedStock?.S ?? 0)),
          M: Math.max(0, Math.round(computedStock?.M ?? 0)),
          L: Math.max(0, Math.round(computedStock?.L ?? 0)),
          XL: Math.max(0, Math.round(computedStock?.XL ?? 0)),
          XXL: Math.max(0, Math.round(computedStock?.XXL ?? 0)),
        },
        published: prod.published !== false,
      });
      setLocalProducts((prev) => prev.map((p) => (p.id === saved.id ? saved : p)));
      try {
        localStorage.removeItem('bahi_boutique_products_v1');
        localStorage.removeItem('bahi_boutique_catalog_cache_v2');
      } catch {
        // Ignore storage error
      }
      showToast(`تم حفظ تعديلات "${prod.name}" في Firestore`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'تعذر حفظ المنتج');
    }
  };

  const handleDeleteProduct = async (id: string) => {
    try {
      await deleteProductFromFirestore(id);
      setLocalProducts((prev) => prev.filter((p) => p.id !== id));
      try {
        localStorage.removeItem('bahi_boutique_products_v1');
        localStorage.removeItem('bahi_boutique_catalog_cache_v2');
      } catch {
        // Ignore storage error
      }
      showToast('تم حذف المنتج من Firestore');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'تعذر حذف المنتج');
    }
  };

  // Delivery handlers
  const filteredWilayas = useMemo(() => {
    const q = wilayaSearch.trim().toLowerCase();
    return localWilayas.filter((w) => {
      const matchesRegion = regionFilter === 'all' || w.region === regionFilter;
      const matchesQuery =
        !q || w.code.includes(q) || w.nameAr.includes(q) || w.nameFr.toLowerCase().includes(q);
      return matchesRegion && matchesQuery;
    });
  }, [localWilayas, wilayaSearch, regionFilter]);

  const handleWilayaRateEdit = (
    wilayaCode: string,
    field: 'homePrice' | 'deskPrice',
    value: number
  ) => {
    const clean = Math.max(0, Math.round(value || 0));
    setLocalWilayas((prev) =>
      prev.map((w) => {
        if (w.code !== wilayaCode) return w;
        const prevRate = w.rates[selectedOfficeId] || {
          homePrice: 600,
          deskPrice: 400,
          available: true,
        };
        return {
          ...w,
          rates: {
            ...w.rates,
            [selectedOfficeId]: {
              ...prevRate,
              [field]: clean,
            },
          },
        };
      })
    );
  };

  const handleToggleWilayaAvailability = (wilayaCode: string) => {
    setLocalWilayas((prev) =>
      prev.map((w) => {
        if (w.code !== wilayaCode) return w;
        const prevRate = w.rates[selectedOfficeId] || {
          homePrice: 700,
          deskPrice: 450,
          available: true,
          homeAvailable: true,
          deskAvailable: true,
        };
        const currentlyAnyAvailable =
          prevRate.available !== false &&
          (prevRate.homeAvailable !== false || prevRate.deskAvailable !== false);
        const nextAvailable = !currentlyAnyAvailable;
        return {
          ...w,
          rates: {
            ...w.rates,
            [selectedOfficeId]: {
              ...prevRate,
              available: nextAvailable,
              homeAvailable: nextAvailable,
              deskAvailable: nextAvailable,
            },
          },
        };
      })
    );
  };

  const handleToggleWilayaModeAvailability = (wilayaCode: string, mode: 'home' | 'desk') => {
    setLocalWilayas((prev) =>
      prev.map((w) => {
        if (w.code !== wilayaCode) return w;
        const prevRate = w.rates[selectedOfficeId] || {
          homePrice: 700,
          deskPrice: 450,
          available: true,
          homeAvailable: true,
          deskAvailable: true,
        };
        const prevHome = prevRate.available === false ? false : prevRate.homeAvailable !== false;
        const prevDesk = prevRate.available === false ? false : prevRate.deskAvailable !== false;
        const nextHome = mode === 'home' ? !prevHome : prevHome;
        const nextDesk = mode === 'desk' ? !prevDesk : prevDesk;
        return {
          ...w,
          rates: {
            ...w.rates,
            [selectedOfficeId]: {
              ...prevRate,
              homeAvailable: nextHome,
              deskAvailable: nextDesk,
              available: nextHome || nextDesk,
            },
          },
        };
      })
    );
  };

  const handleBulkSetAvailability = (available: boolean) => {
    setLocalWilayas((prev) =>
      prev.map((w) => {
        if (regionFilter !== 'all' && w.region !== regionFilter) return w;
        const prevRate = w.rates[selectedOfficeId] || {
          homePrice: 700,
          deskPrice: 450,
        };
        return {
          ...w,
          rates: {
            ...w.rates,
            [selectedOfficeId]: {
              ...prevRate,
              available,
              homeAvailable: available,
              deskAvailable: available,
            },
          },
        };
      })
    );
    showToast(
      available
        ? `تم تفعيل التوصيل لـ ${REGION_LABELS[regionFilter]} (اضغط حفظ لتثبيت التغييرات)`
        : `تم تعيين "لا يوجد توصيل" لـ ${REGION_LABELS[regionFilter]} (اضغط حفظ لتثبيت التغييرات)`
    );
  };

  const handleBulkSetModeAvailability = (mode: 'home' | 'desk', modeAvailable: boolean) => {
    setLocalWilayas((prev) =>
      prev.map((w) => {
        if (regionFilter !== 'all' && w.region !== regionFilter) return w;
        const prevRate = w.rates[selectedOfficeId] || {
          homePrice: 700,
          deskPrice: 450,
          available: true,
        };
        const prevHome = prevRate.available === false ? false : prevRate.homeAvailable !== false;
        const prevDesk = prevRate.available === false ? false : prevRate.deskAvailable !== false;
        const nextHome = mode === 'home' ? modeAvailable : prevHome;
        const nextDesk = mode === 'desk' ? modeAvailable : prevDesk;
        return {
          ...w,
          rates: {
            ...w.rates,
            [selectedOfficeId]: {
              ...prevRate,
              homeAvailable: nextHome,
              deskAvailable: nextDesk,
              available: nextHome || nextDesk,
            },
          },
        };
      })
    );
    const modeLabel = mode === 'home' ? 'التوصيل للمنزل' : 'الاستلام من المكتب';
    showToast(
      modeAvailable
        ? `تم تفعيل "${modeLabel}" لـ ${REGION_LABELS[regionFilter]} (اضغط حفظ لتثبيت التغييرات)`
        : `تم إيقاف "${modeLabel}" لـ ${REGION_LABELS[regionFilter]} (اضغط حفظ لتثبيت التغييرات)`
    );
  };

  const handleBulkApplyRates = () => {
    const h = Math.max(0, Math.round(Number(bulkHome) || 0));
    const d = Math.max(0, Math.round(Number(bulkDesk) || 0));
    setLocalWilayas((prev) =>
      prev.map((w) => {
        if (regionFilter !== 'all' && w.region !== regionFilter) return w;
        const prevRate = w.rates[selectedOfficeId];
        const prevAvail = prevRate?.available ?? true;
        const prevHomeAvail = prevRate?.homeAvailable ?? prevAvail;
        const prevDeskAvail = prevRate?.deskAvailable ?? prevAvail;
        return {
          ...w,
          rates: {
            ...w.rates,
            [selectedOfficeId]: {
              homePrice: h,
              deskPrice: d,
              available: prevAvail,
              homeAvailable: prevHomeAvail,
              deskAvailable: prevDeskAvail,
            },
          },
        };
      })
    );
    showToast(
      `تم تطبيق السعر على ${REGION_LABELS[regionFilter]} للمكتب المحدد (اضغط حفظ لتثبيت التغييرات)`
    );
  };

  const handleAddOffice = () => {
    const name = newOfficeName.trim();
    if (!name) return;
    const id = `office-${Date.now()}`;
    const nextOffice: DeliveryOffice = {
      id,
      name,
      active: true,
      note: 'مكتب توصيل مضاف من لوحة الإدارة',
    };
    setLocalOffices((prev) => [...prev, nextOffice]);
    setLocalWilayas((prev) =>
      prev.map((w) => ({
        ...w,
        rates: {
          ...w.rates,
          [id]: {
            homePrice: 700,
            deskPrice: 450,
            available: true,
            homeAvailable: true,
            deskAvailable: true,
          },
        },
      }))
    );
    setSelectedOfficeId(id);
    setNewOfficeName('');
    showToast('تمت إضافة مكتب التوصيل — اضغط حفظ أسعار التوصيل');
  };

  const currentMuniWilaya = useMemo(
    () => localWilayas.find((w) => w.code === muniWilayaCode) || localWilayas[0],
    [localWilayas, muniWilayaCode]
  );

  const handleAddMunicipality = () => {
    const clean = newMuniName.trim();
    if (!clean || !currentMuniWilaya) return;
    if (currentMuniWilaya.municipalities.includes(clean)) {
      showToast('هذه البلدية موجودة مسبقاً في هذه الولاية');
      return;
    }
    setLocalWilayas((prev) =>
      prev.map((w) =>
        w.code === currentMuniWilaya.code
          ? { ...w, municipalities: [clean, ...w.municipalities] }
          : w
      )
    );
    setOverrideMuni(clean);
    setNewMuniName('');
    showToast('تمت إضافة البلدية — لا تنس حفظ التغييرات');
  };

  const handleAddMunicipalityOverride = () => {
    const muniName = overrideMuni.trim() || currentMuniWilaya?.municipalities[0] || '';
    if (!muniName || !currentMuniWilaya) return;
    const h = Math.max(0, Math.round(Number(overrideHome) || 0));
    const d = Math.max(0, Math.round(Number(overrideDesk) || 0));

    setLocalOverrides((prev) => {
      const existingIdx = prev.findIndex(
        (o) =>
          o.wilayaCode === currentMuniWilaya.code &&
          o.municipalityName === muniName &&
          o.officeId === selectedOfficeId
      );
      const nextItem: MunicipalityOverride = {
        id: existingIdx >= 0 ? prev[existingIdx].id : `ovr-${Date.now()}`,
        wilayaCode: currentMuniWilaya.code,
        municipalityName: muniName,
        officeId: selectedOfficeId,
        homePrice: h,
        deskPrice: d,
      };
      if (existingIdx >= 0) {
        const copy = [...prev];
        copy[existingIdx] = nextItem;
        return copy;
      }
      return [nextItem, ...prev];
    });
    showToast('تمت إضافة السعر المخصص للبلدية — اضغط حفظ التغييرات');
  };

  const handleSaveDelivery = async () => {
    try {
      await saveDeliveryConfigToFirestore({
        offices: localOffices,
        wilayas: localWilayas,
        municipalityOverrides: localOverrides,
        existingOverrideIds: persistedOverrideIds,
      });
      try {
        localStorage.removeItem('bahi_boutique_delivery_cache_v1');
      } catch {
        // Ignore storage error
      }
      setPersistedOverrideIds(localOverrides.map((o) => o.id));
      showToast('تم حفظ جميع أسعار 69 ولاية والبلديات والمكاتب في Firestore');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'تعذر حفظ إعدادات التوصيل');
    }
  };

  // Socials handlers
  const handleAddSocial = () => {
    if (!newSocialLabel.trim() || !newSocialValue.trim()) return;
    const item: SocialChannel = {
      id: `soc-${Date.now()}`,
      platform: newSocialPlatform,
      label: newSocialLabel.trim(),
      value: newSocialValue.trim(),
      url: newSocialUrl.trim(),
      active: true,
    };
    setLocalSocials((prev) => [...prev, item]);
    setNewSocialLabel('');
    setNewSocialValue('');
    setNewSocialUrl('');
  };

  const handleSaveSocials = async () => {
    try {
      await saveSocialsToFirestore(localSocials, persistedSocialIds);
      setPersistedSocialIds(localSocials.map((s) => s.id));
      try {
        localStorage.removeItem('bahi_boutique_catalog_cache_v2');
      } catch {
        // Ignore storage error
      }
      showToast('تم حفظ قنوات التواصل ومواقع السوشيال ميديا في Firestore');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'تعذر حفظ روابط التواصل');
    }
  };

  // Data Migration handler (fetches data/store.json securely via Firebase-Admin verified Express endpoint)
  const handleRunMigration = async () => {
    if (!user) return;
    setMigrating(true);
    setMigrationError('');
    setMigrationProgress('جاري التحقق من جلسة الإدارة وجلب بيانات store.json...');
    setErrorBanner('');
    try {
      const token = await getAuthToken();
      if (!token) {
        throw new Error('يرجى تسجيل الدخول بحساب الإدارة أولاً');
      }
      const res = await fetch('/api/migration/source', {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) {
        throw new Error('أداة استيراد store.json تعمل من خادم التطبيق المحلي فقط؛ أما قاعدة Firestore فتُدار مباشرة من هنا.');
      }
      const payload = (await res.json()) as {
        backupCreated?: boolean;
        source?: StoreData;
        error?: string;
      };
      if (!res.ok || !payload.source) {
        throw new Error(payload.error || 'تعذر قراءة ملف data/store.json من الخادم');
      }

      const report = await migrateStoreJsonToFirebase({
        sourceData: payload.source,
        adminUid: user.uid,
        adminEmail: user.email || '',
        migrateImagesToStorage,
        onProgress: (msg) => setMigrationProgress(msg),
      });
      setMigrationReport(report);
      setMigrationProgress('');
      await loadAdminCollectionsOnce({ forceRefresh: true, onUpdate: applyCollectionsUpdate });
      showToast('تم ترحيل جميع البيانات والتحقق من تطابق السجلات بنجاح');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'حدث خطأ أثناء ترحيل البيانات';
      setMigrationError(msg);
      setErrorBanner(msg);
      setMigrationProgress('');
    } finally {
      setMigrating(false);
    }
  };

  // Auth loading state
  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F4F4F1] p-6">
        <div className="rounded-2xl bg-white border border-black/10 p-8 text-center space-y-3 shadow-lg max-w-sm w-full">
          <RefreshCw className="h-7 w-7 animate-spin mx-auto text-[#141518]" />
          <p className="text-sm font-semibold text-[#141518]">جاري التحقق من جلسة الإدارة...</p>
        </div>
      </div>
    );
  }

  // Not signed in -> Firebase Google Sign-In screen
  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F4F4F1] p-4">
        <div className="w-full max-w-md rounded-2xl bg-white border border-black/10 p-7 shadow-xl space-y-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="h-6 w-6 text-[#141518]" />
              <div>
                <h1 className="text-lg font-bold text-[#141518]">لوحة تحكم باهي بوتيك</h1>
                <p className="text-xs text-[#64676E]">تسجيل دخول محمي عبر Firebase Authentication</p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <AdminShortcutButton
                compact
                onDownloaded={showToast}
              />
              {canReturnToStore && (
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex items-center gap-1 rounded-lg border border-black/12 px-3 py-1.5 text-xs font-semibold text-[#4A4C52] hover:bg-black/5"
                >
                  <ArrowRight className="h-3.5 w-3.5" />
                  <span>المتجر</span>
                </button>
              )}
            </div>
          </div>

          <p className="text-sm text-[#4A4C52] leading-relaxed">
            سجّل الدخول بحساب Google المصرّح له بإدارة المتجر للوصول إلى الطلبات، المخزون، أسعار التوصيل
            لـ 69 ولاية، وترحيل البيانات إلى Firestore.
          </p>

          {authError && (
            <div className="rounded-lg bg-[#FDF2F2] border border-[#C53030]/25 px-3.5 py-2.5 text-xs font-semibold text-[#9B1C1C]">
              {authError}
            </div>
          )}

          <button
            type="button"
            onClick={signInWithGoogle}
            className="w-full min-h-[46px] inline-flex items-center justify-center gap-2.5 rounded-lg bg-[#141518] text-white text-sm font-semibold hover:bg-[#272930] transition-colors cursor-pointer"
          >
            <ShieldCheck className="h-4 w-4 text-[#E4BE8D]" />
            <span>تسجيل الدخول عبر Google</span>
          </button>
        </div>
      </div>
    );
  }

  // Signed in, but NOT an authorized admin
  if (!isAdmin) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F4F4F1] p-4">
        <div className="w-full max-w-md rounded-2xl bg-white border border-black/10 p-7 shadow-xl space-y-5 text-center">
          <ShieldAlert className="h-12 w-12 text-[#9B1C1C] mx-auto" />
          <div className="space-y-2">
            <h1 className="text-lg font-bold text-[#141518]">حساب غير مصرح له بالإدارة</h1>
            <p className="text-xs text-[#64676E]" dir="ltr">
              {user.email}
            </p>
            <p className="text-sm text-[#4A4C52]">
              هذا الحساب لا يملك صلاحيات الإدارة في قواعد أمان Firestore. يرجى تسجيل الدخول بحساب مالك
              المتجر المصرّح له.
            </p>
          </div>

          <div className={canReturnToStore ? 'grid grid-cols-2 gap-3 pt-2' : 'pt-2'}>
            <button
              type="button"
              onClick={signOutUser}
              className="w-full min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#141518] text-white text-xs font-semibold hover:bg-[#272930]"
            >
              <LogOut className="h-4 w-4" />
              <span>تبديل الحساب</span>
            </button>
            {canReturnToStore && (
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-black/14 bg-white text-[#141518] text-xs font-semibold hover:bg-[#F6F6F4]"
              >
                <ArrowRight className="h-4 w-4" />
                <span>العودة للمتجر</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F4F1] text-[#141518] overflow-x-hidden">
      <header className="sticky top-0 z-40 flex flex-wrap items-center justify-between gap-3 sm:gap-4 border-b border-black/10 bg-white px-3 sm:px-8 py-3 sm:py-4">
        <div className="flex items-center justify-between gap-2 w-full lg:w-auto">
          <div className="min-w-0">
            <span className="font-display text-base sm:text-lg font-bold tracking-tight block truncate">
              باهي بوتيك — الإدارة
            </span>
            <div className="flex items-center gap-1.5 text-[11px] text-[#64676E]">
              <span dir="ltr" className="max-w-[165px] sm:max-w-none truncate">
                {user.email}
              </span>
              <span>·</span>
              <span className={serverVerified ? 'text-[#1E6F4E] font-semibold' : 'text-[#946B3B]'}>
                {serverVerified ? 'متصل · Firebase موثّق' : 'Firebase موثّق'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 lg:hidden shrink-0">
            <button
              type="button"
              onClick={handleManualRefreshData}
              disabled={refreshingData}
              title="تحديث البيانات من Firestore"
              className="inline-flex items-center justify-center rounded-lg border border-black/14 bg-white p-1.5 text-[#141518] hover:bg-[#F6F6F4] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshingData ? 'animate-spin' : ''}`} />
            </button>
            <AdminShortcutButton
              compact
              onDownloaded={showToast}
            />
            <button
              type="button"
              onClick={signOutUser}
              className="inline-flex items-center gap-1 rounded-lg border border-black/14 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#8A2E2E] hover:bg-[#FDF2F2] whitespace-nowrap"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>خروج</span>
            </button>
            {canReturnToStore && (
              <button
                type="button"
                onClick={onClose}
                className="inline-flex items-center gap-1 rounded-lg border border-black/14 bg-white px-2.5 py-1.5 text-[11px] font-semibold hover:bg-[#F6F6F4] whitespace-nowrap"
              >
                <X className="h-3.5 w-3.5" />
                <span>المتجر</span>
              </button>
            )}
          </div>
        </div>

        {toastMsg && (
          <div className="w-full lg:w-auto inline-flex items-center gap-1.5 rounded-lg bg-[#F2F7F4] border border-[#1E6F4E]/20 px-3 py-1.5 text-xs font-semibold text-[#1E6F4E]">
            <Check className="h-4 w-4 shrink-0" />
            <span>{toastMsg}</span>
          </div>
        )}

        <nav className="w-full lg:w-auto flex items-center gap-1.5 sm:gap-2 overflow-x-auto pb-1 lg:pb-0">
          <button
            type="button"
            onClick={() => setActiveTab('orders')}
            className={`inline-flex items-center gap-1.5 sm:gap-2 rounded-lg px-3 sm:px-3.5 py-2 text-xs font-semibold whitespace-nowrap transition-colors shrink-0 ${
              activeTab === 'orders' ? 'bg-[#141518] text-white' : 'text-[#4A4C52] hover:bg-black/5'
            }`}
          >
            <ShoppingCart className="h-4 w-4" />
            <span>الطلبات ({orders.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('products')}
            className={`inline-flex items-center gap-1.5 sm:gap-2 rounded-lg px-3 sm:px-3.5 py-2 text-xs font-semibold whitespace-nowrap transition-colors shrink-0 ${
              activeTab === 'products' ? 'bg-[#141518] text-white' : 'text-[#4A4C52] hover:bg-black/5'
            }`}
          >
            <Package className="h-4 w-4" />
            <span>القطع والمخزون ({localProducts.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('delivery')}
            className={`inline-flex items-center gap-1.5 sm:gap-2 rounded-lg px-3 sm:px-3.5 py-2 text-xs font-semibold whitespace-nowrap transition-colors shrink-0 ${
              activeTab === 'delivery' ? 'bg-[#141518] text-white' : 'text-[#4A4C52] hover:bg-black/5'
            }`}
          >
            <Truck className="h-4 w-4" />
            <span>التوصيل (69 ولاية)</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('socials')}
            className={`inline-flex items-center gap-1.5 sm:gap-2 rounded-lg px-3 sm:px-3.5 py-2 text-xs font-semibold whitespace-nowrap transition-colors shrink-0 ${
              activeTab === 'socials' ? 'bg-[#141518] text-white' : 'text-[#4A4C52] hover:bg-black/5'
            }`}
          >
            <Share2 className="h-4 w-4" />
            <span>التواصل والسوشيال</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('migration')}
            className={`inline-flex items-center gap-1.5 sm:gap-2 rounded-lg px-3 sm:px-3.5 py-2 text-xs font-semibold whitespace-nowrap transition-colors shrink-0 ${
              activeTab === 'migration' ? 'bg-[#141518] text-white' : 'text-[#4A4C52] hover:bg-black/5'
            }`}
          >
            <Database className="h-4 w-4" />
            <span>ترحيل Firebase</span>
          </button>
        </nav>

        <div className="hidden lg:flex items-center gap-2">
          <button
            type="button"
            onClick={handleManualRefreshData}
            disabled={refreshingData}
            title="مزامنة وتحديث البيانات من Firestore"
            className="inline-flex items-center gap-1.5 rounded-lg border border-black/14 bg-white px-3 py-2 text-xs font-semibold text-[#141518] hover:bg-[#F6F6F4] disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshingData ? 'animate-spin' : ''}`} />
            <span>{refreshingData ? 'جاري التحديث...' : 'تحديث'}</span>
          </button>
          <AdminShortcutButton
            onDownloaded={showToast}
          />
          <button
            type="button"
            onClick={signOutUser}
            className="inline-flex items-center gap-1.5 rounded-lg border border-black/14 bg-white px-3 py-2 text-xs font-semibold text-[#8A2E2E] hover:bg-[#FDF2F2] whitespace-nowrap"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>خروج</span>
          </button>
          {canReturnToStore && (
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 rounded-lg border border-black/14 bg-white px-3.5 py-2 text-xs font-semibold hover:bg-[#F6F6F4] whitespace-nowrap"
            >
              <X className="h-4 w-4" />
              <span>العودة للمتجر</span>
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 p-3 sm:p-8">
        <div className="mx-auto max-w-[1280px] space-y-6">

          {errorBanner && (
            <div className="rounded-xl bg-[#FDF2F2] border border-[#C53030]/25 px-4 py-3 flex items-start justify-between gap-3 text-xs font-semibold text-[#9B1C1C]">
              <div className="flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{errorBanner}</span>
              </div>
              <button type="button" onClick={() => setErrorBanner('')}>
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {!storeSettings?.migrationCompleted && activeTab !== 'migration' && (
            <div className="rounded-xl bg-[#FDF8F1] border border-[#D2A773] px-5 py-4 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <Database className="h-5 w-5 text-[#946B3B] shrink-0" />
                <div className="text-xs sm:text-sm">
                  <p className="font-bold text-[#141518]">
                    قاعدة بيانات Firestore جاهزة لترحيل البيانات الحالية من data/store.json
                  </p>
                  <p className="text-[#5C5E64]">
                    قم بترحيل المنتجات، الطلبات السابقة، مكاتب التوصيل، و69 ولاية بضغطة زر مع الحفاظ على
                    جميع المعرّفات.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('migration')}
                className="rounded-lg bg-[#141518] px-4 py-2 text-xs font-semibold text-white hover:bg-[#272930]"
              >
                فتح أداة الترحيل
              </button>
            </div>
          )}

          {activeTab === 'orders' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="rounded-xl bg-white border border-black/8 p-5 space-y-1">
                  <span className="text-xs text-[#64676E]">إجمالي الطلبات</span>
                  <p className="font-mono-num text-2xl font-bold">{orders.length}</p>
                </div>
                <div className="rounded-xl bg-white border border-black/8 p-5 space-y-1">
                  <span className="text-xs text-[#64676E]">طلبات جديدة بانتظار التأكيد</span>
                  <p className="font-mono-num text-2xl font-bold text-[#946B3B]">
                    {orders.filter((o) => o.status === 'new').length}
                  </p>
                </div>
                <div className="rounded-xl bg-white border border-black/8 p-5 space-y-1">
                  <span className="text-xs text-[#64676E]">إجمالي المبيعات الفعالة</span>
                  <p className="font-mono-num text-2xl font-bold text-[#1E6F4E]">
                    {formatDzd(totalRevenue)}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                  {(
                    ['all', 'new', 'confirmed', 'shipping', 'delivered', 'rejected', 'cancelled'] as const
                  ).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setOrderFilter(st)}
                      className={`rounded-lg px-2.5 sm:px-3 py-1.5 text-xs font-semibold transition-colors ${
                        orderFilter === st
                          ? 'bg-[#141518] text-white'
                          : 'bg-white border border-black/10 text-[#4A4C52] hover:bg-black/5'
                      }`}
                    >
                      {st === 'all' ? 'الكل' : ORDER_STATUS_LABELS[st]}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-between sm:justify-end">
                  <button
                    type="button"
                    onClick={() => setShowEcoTrackSettings((v) => !v)}
                    className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                      ecotrackStatus.statusError
                        ? 'bg-[#FDF2F2] border-[#C53030]/35 text-[#9B1C1C] hover:bg-[#FDE8E8]'
                        : ecotrackStatus.configured
                          ? 'bg-[#F2F7F4] border-[#1E6F4E]/30 text-[#1E6F4E] hover:bg-[#E4F0E8]'
                          : 'bg-[#FDF8F1] border-[#D2A773] text-[#946B3B] hover:bg-[#F9EFE0]'
                    }`}
                  >
                    <Truck className="h-4 w-4" />
                    <span>
                      {ecotrackStatus.loading
                        ? 'World Express...'
                        : ecotrackStatus.statusError
                          ? 'تنبيه ربط World Express'
                          : ecotrackStatus.configured
                            ? 'World Express متصل ✓'
                            : 'إعداد ربط World Express'}
                    </span>
                    <Settings2 className="h-3.5 w-3.5 opacity-80" />
                  </button>

                  <button
                    type="button"
                    disabled={orders.length === 0 || exportingPdf}
                    onClick={() => setShowExportDeleteConfirm(true)}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#8A2E2E] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#722424] disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer"
                  >
                    <FileDown className="h-4 w-4" />
                    <span>
                      {exportingPdf ? 'جاري التصدير والحذف...' : 'حفظ الطلبات PDF وحذفها'}
                    </span>
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] sm:text-xs text-[#64676E]">
                <span>يتم خصم المخزون فقط عند اختيار «تم التسليم»</span>
                <span>
                  بوابة التوصيل:{' '}
                  <span dir="ltr" className="font-mono-num font-semibold text-[#141518]">
                    {ecotrackStatus.baseUrl}
                  </span>
                </span>
              </div>

              {showEcoTrackSettings && (
                <form
                  onSubmit={handleSaveEcoTrackConfig}
                  className="rounded-xl bg-white border border-black/10 p-4 sm:p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm sm:text-base font-bold text-[#141518] flex items-center gap-2">
                        <Truck className="h-4 w-4 text-[#946B3B]" />
                        <span>إعدادات ربط World Express (نظام EcoTrack)</span>
                      </h3>
                      <p className="text-xs text-[#64676E]">
                        اضبط بيانات الطرد الافتراضية التي تُرسل عند ضغط زر «إرسال لـ World Express» في أي طلب.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
                          ecotrackStatus.configured && ecotrackStatus.verified
                            ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                            : ecotrackStatus.configured
                              ? 'bg-amber-50 border-amber-300 text-amber-900'
                              : 'bg-amber-50 border-amber-300 text-amber-900'
                        }`}
                      >
                        {ecotrackStatus.configured && ecotrackStatus.verified
                          ? `متصل فعلياً (${ecotrackStatus.wilayasCount || 57} ولاية)`
                          : ecotrackStatus.configured
                            ? 'المفتاح مضاف — اضغط تحديث للتحقق'
                            : 'بانتظار ECOTRACK_API_TOKEN في البيئة'}
                      </span>
                      <button
                        type="button"
                        onClick={refreshEcoTrackStatus}
                        aria-label="تحديث حالة الاتصال"
                        className="p-1.5 rounded-lg border border-black/12 hover:bg-black/5"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${ecotrackStatus.loading ? 'animate-spin' : ''}`}
                        />
                      </button>
                    </div>
                  </div>

                  {ecotrackStatus.statusError ? (
                    <div className="rounded-lg bg-[#FDF2F2] border border-[#C53030]/25 p-3 text-xs text-[#9B1C1C] space-y-1">
                      <p className="font-bold">تنبيه من مسار الخادم (/api/ecotrack/status):</p>
                      <p>{ecotrackStatus.statusError}</p>
                    </div>
                  ) : (
                    !ecotrackStatus.configured && (
                      <div className="rounded-lg bg-[#FDF8F1] border border-[#D2A773] p-3 text-xs text-[#7A5326] space-y-1.5">
                        <p className="font-bold">لإتمام الربط بأمان دون كشف مفتاح الـ API في المتصفح:</p>
                        <p>
                          أضف المتغير{' '}
                          <code dir="ltr" className="font-mono-num bg-white px-1.5 py-0.5 rounded font-bold">
                            ECOTRACK_API_TOKEN
                          </code>{' '}
                          (و{' '}
                          <code dir="ltr" className="font-mono-num bg-white px-1.5 py-0.5 rounded font-bold">
                            ECOTRACK_BASE_URL
                          </code>
                          ) في بيئة التشغيل التي تفتح منها الموقع:
                        </p>
                        <ul className="list-disc list-inside space-y-1">
                          <li>
                            <strong>رابط المشاركة في AI Studio:</strong> لا يقرأ ملف <code dir="ltr">.env</code> المحلي؛ أضف المفتاح في{' '}
                            <strong>Settings → Secrets</strong> ثم أعد مشاركة التطبيق.
                          </li>
                          <li>
                            <strong>موقع Vercel:</strong> أضفه في{' '}
                            <strong>Project Settings → Environment Variables</strong> (لبيئة Production) ثم اضغط{' '}
                            <strong>Redeploy</strong>.
                          </li>
                        </ul>
                      </div>
                    )
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                    <label className="block space-y-1">
                      <span className="text-xs font-semibold text-[#141518]">
                        اسم المتجر على الوصل (Nom)
                      </span>
                      <input
                        type="text"
                        required
                        value={ecotrackConfig.boutiqueName}
                        onChange={(e) =>
                          setEcotrackConfig((prev) => ({ ...prev, boutiqueName: e.target.value }))
                        }
                        placeholder="Bahi Boutique"
                        className="w-full h-10 rounded-lg border border-black/15 px-3 text-xs font-semibold"
                      />
                    </label>

                    <label className="block space-y-1">
                      <span className="text-xs font-semibold text-[#141518]">
                        رابط الشركة (Company URL)
                      </span>
                      <input
                        type="text"
                        readOnly
                        dir="ltr"
                        value={ecotrackStatus.baseUrl}
                        className="w-full h-10 rounded-lg border border-black/12 bg-[#FAF9F7] px-3 text-xs font-mono-num text-[#4A4C52] text-left"
                      />
                    </label>

                    <label className="block space-y-1">
                      <span className="text-xs font-semibold text-[#141518]">
                        الوزن الافتراضي (Poids Kg)
                      </span>
                      <input
                        type="number"
                        min={0.1}
                        max={100}
                        step={0.5}
                        value={ecotrackConfig.weightKg}
                        onChange={(e) =>
                          setEcotrackConfig((prev) => ({
                            ...prev,
                            weightKg: Math.max(0.1, Number(e.target.value) || 1),
                          }))
                        }
                        className="w-full h-10 rounded-lg border border-black/15 px-3 text-xs font-mono-num"
                      />
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div className="flex flex-wrap items-center gap-4 text-xs font-semibold text-[#141518]">
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={ecotrackConfig.fragile}
                          onChange={(e) =>
                            setEcotrackConfig((prev) => ({ ...prev, fragile: e.target.checked }))
                          }
                        />
                        <span>قابل للكسر (Fragile)</span>
                      </label>

                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={ecotrackConfig.canOpen}
                          onChange={(e) =>
                            setEcotrackConfig((prev) => ({ ...prev, canOpen: e.target.checked }))
                          }
                        />
                        <span>السماح بالفتح عند الاستلام (Peut ouvrir)</span>
                      </label>

                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={ecotrackConfig.autoValidate !== false}
                          onChange={(e) =>
                            setEcotrackConfig((prev) => ({
                              ...prev,
                              autoValidate: e.target.checked,
                            }))
                          }
                        />
                        <span>تأكيد الشحنة تلقائياً (Validate)</span>
                      </label>
                    </div>

                    <button
                      type="submit"
                      disabled={savingEcoTrackConfig}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#141518] px-4 py-2 text-xs font-semibold text-white hover:bg-[#272930] disabled:opacity-60"
                    >
                      <Save className="h-3.5 w-3.5" />
                      <span>{savingEcoTrackConfig ? 'جاري الحفظ...' : 'حفظ إعدادات World Express'}</span>
                    </button>
                  </div>
                </form>
              )}

              <div className="rounded-xl bg-white border border-black/8 overflow-hidden">
                {filteredOrders.length === 0 ? (
                  <div className="py-16 text-center text-sm text-[#64676E] px-4">
                    لا توجد طلبات مطابقة حالياً في Firestore. ستظهر الطلبات هنا فور تسجيل أي طلب أو بعد
                    ترحيل البيانات.
                  </div>
                ) : (
                  <>
                    {/* Mobile Cards View */}
                    <div className="md:hidden divide-y divide-black/10">
                      {filteredOrders.map((ord) => (
                        <div
                          key={ord.id}
                          className={`p-4 space-y-3 transition-colors ${ORDER_STATUS_ROW_STYLES[ord.status]}`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="font-mono-num text-sm font-bold text-[#141518]">
                                  {ord.orderNumber}
                                </span>
                                <span
                                  className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${ORDER_STATUS_BADGE_STYLES[ord.status]}`}
                                >
                                  {ORDER_STATUS_LABELS[ord.status]}
                                </span>
                              </div>
                              <p className="text-[11px] text-[#64676E]">
                                {ord.createdAt
                                  ? new Date(ord.createdAt).toLocaleString('ar-DZ', {
                                      month: '2-digit',
                                      day: '2-digit',
                                      hour: '2-digit',
                                      minute: '2-digit',
                                    })
                                  : ''}
                              </p>
                            </div>
                            <span className="font-mono-num text-sm font-bold text-[#1E6F4E]">
                              {formatDzd(ord.total)}
                            </span>
                          </div>

                          <div className="grid grid-cols-1 gap-1.5 text-xs bg-white/80 rounded-lg p-3 border border-black/8">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-[#141518]">{ord.customerName}</span>
                              <a
                                href={`tel:${ord.customerPhone}`}
                                dir="ltr"
                                className="font-mono-num font-semibold text-[#141518] underline"
                              >
                                {ord.customerPhone}
                              </a>
                            </div>
                            <p className="text-[#4A4C52]">
                              {ord.wilayaCode} {ord.wilayaName} — {ord.municipality}
                            </p>
                            <p className="text-[#64676E]">
                              {ord.officeName} · {ord.deliveryType === 'home' ? 'للمنزل' : 'للمكتب'} (
                              {formatDzd(ord.deliveryFee)})
                            </p>
                            {ord.addressNote && (
                              <p className="text-[#5C5E64] pt-1 border-t border-black/6">
                                ملاحظة: {ord.addressNote}
                              </p>
                            )}
                          </div>

                          <div className="space-y-1 text-xs">
                            {ord.items.map((it, idx) => (
                              <div
                                key={idx}
                                className="flex items-center justify-between gap-2 text-[#141518]"
                              >
                                <span>
                                  {it.productName} ({it.size}
                                  {it.color ? ` · ${it.color}` : ''}) × {it.quantity}
                                </span>
                                <span className="font-mono-num text-[#64676E]">
                                  {formatDzd(it.unitPrice * it.quantity)}
                                </span>
                              </div>
                            ))}
                          </div>

                          <div className="flex flex-col gap-2">
                            <select
                              value={ord.status}
                              disabled={updatingOrderId === ord.id}
                              onChange={(e) =>
                                handleOrderStatusChange(ord.id, e.target.value as OrderStatus)
                              }
                              className={`w-full h-10 rounded-lg border px-3 text-xs font-bold disabled:opacity-50 ${ORDER_STATUS_BADGE_STYLES[ord.status]}`}
                            >
                              {(Object.keys(ORDER_STATUS_LABELS) as OrderStatus[]).map((st) => (
                                <option key={st} value={st}>
                                  الحالة: {ORDER_STATUS_LABELS[st]}
                                </option>
                              ))}
                            </select>

                            {ord.ecotrackTracking ? (
                              <div className="flex items-center justify-between gap-2 rounded-lg bg-emerald-50 border border-emerald-300 px-3 py-2 text-xs font-bold text-emerald-900">
                                <span>تم الإرسال لـ World Express</span>
                                <span dir="ltr" className="font-mono-num">
                                  #{ord.ecotrackTracking}
                                </span>
                              </div>
                            ) : (
                              ord.status !== 'rejected' &&
                              ord.status !== 'cancelled' && (
                                <button
                                  type="button"
                                  disabled={syncingEcoTrackOrderId === ord.id}
                                  onClick={() => handleSendOrderToEcoTrack(ord)}
                                  className="w-full h-9 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#141518] text-white text-xs font-semibold hover:bg-[#272930] disabled:opacity-55 cursor-pointer"
                                >
                                  <Send className="h-3.5 w-3.5" />
                                  <span>
                                    {syncingEcoTrackOrderId === ord.id
                                      ? 'جاري الإرسال...'
                                      : 'إرسال لـ World Express'}
                                  </span>
                                </button>
                              )
                            )}

                            {confirmDeleteOrderId === ord.id ? (
                              <div className="flex items-center gap-2 pt-1">
                                <button
                                  type="button"
                                  disabled={deletingOrderId === ord.id}
                                  onClick={() => handleDeleteSingleOrder(ord)}
                                  className="flex-1 h-9 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#9B1C1C] text-white text-xs font-bold hover:bg-[#7F1D1D] disabled:opacity-55 cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  <span>
                                    {deletingOrderId === ord.id ? 'جاري الحذف...' : 'تأكيد الحذف'}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  disabled={deletingOrderId === ord.id}
                                  onClick={() => setConfirmDeleteOrderId(null)}
                                  className="h-9 px-3 rounded-lg border border-black/14 bg-white text-xs font-semibold text-[#4A4C52] hover:bg-[#F6F6F4] cursor-pointer"
                                >
                                  إلغاء
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteOrderId(ord.id)}
                                className="w-full h-9 inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#C53030]/25 bg-[#FDF2F2] text-xs font-semibold text-[#9B1C1C] hover:bg-[#FDE8E8] cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>حذف الطلب</span>
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Desktop Table View */}
                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-sm text-right border-collapse">
                        <thead className="bg-[#FAF9F7] border-b border-black/8 text-xs text-[#64676E]">
                          <tr>
                            <th className="py-3 px-4 font-semibold">رقم الطلب</th>
                            <th className="py-3 px-4 font-semibold">الزبون</th>
                            <th className="py-3 px-4 font-semibold">الولاية والبلدية</th>
                            <th className="py-3 px-4 font-semibold">مكتب التوصيل</th>
                            <th className="py-3 px-4 font-semibold">القطع</th>
                            <th className="py-3 px-4 font-semibold">الإجمالي</th>
                            <th className="py-3 px-4 font-semibold">الحالة</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-black/8 tabular-nums">
                          {filteredOrders.map((ord) => (
                            <tr
                              key={ord.id}
                              className={`transition-colors ${ORDER_STATUS_ROW_STYLES[ord.status]}`}
                            >
                              <td className="py-3.5 px-4 font-mono-num font-bold">
                                <div className="flex flex-col gap-1 items-start">
                                  <span>{ord.orderNumber}</span>
                                  <span
                                    className={`rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${ORDER_STATUS_BADGE_STYLES[ord.status]}`}
                                  >
                                    {ORDER_STATUS_LABELS[ord.status]}
                                  </span>
                                </div>
                              </td>
                              <td className="py-3.5 px-4">
                                <p className="font-semibold text-[#141518]">{ord.customerName}</p>
                                <a
                                  href={`tel:${ord.customerPhone}`}
                                  className="font-mono-num text-xs text-[#64676E] hover:underline"
                                  dir="ltr"
                                >
                                  {ord.customerPhone}
                                </a>
                              </td>
                              <td className="py-3.5 px-4 text-xs">
                                <p className="font-semibold">
                                  {ord.wilayaCode} {ord.wilayaName}
                                </p>
                                <p className="text-[#64676E]">{ord.municipality}</p>
                                {ord.addressNote && (
                                  <p className="text-[11px] text-[#7A7C82] mt-0.5 max-w-[200px] truncate">
                                    {ord.addressNote}
                                  </p>
                                )}
                              </td>
                              <td className="py-3.5 px-4 text-xs">
                                <p className="font-semibold">{ord.officeName}</p>
                                <p className="text-[#64676E]">
                                  {ord.deliveryType === 'home' ? 'للمنزل' : 'للمكتب'} (
                                  {formatDzd(ord.deliveryFee)})
                                </p>
                              </td>
                              <td className="py-3.5 px-4 text-xs space-y-1">
                                {ord.items.map((it, idx) => (
                                  <p key={idx}>
                                    {it.productName} ({it.size}
                                    {it.color ? ` · ${it.color}` : ''} × {it.quantity})
                                  </p>
                                ))}
                              </td>
                              <td className="py-3.5 px-4 font-mono-num font-bold">
                                {formatDzd(ord.total)}
                              </td>
                              <td className="py-3.5 px-4">
                                <div className="flex flex-col gap-1.5 items-start">
                                  <select
                                    value={ord.status}
                                    disabled={updatingOrderId === ord.id}
                                    onChange={(e) =>
                                      handleOrderStatusChange(ord.id, e.target.value as OrderStatus)
                                    }
                                    className={`h-9 rounded-lg border px-2.5 text-xs font-bold disabled:opacity-50 ${ORDER_STATUS_BADGE_STYLES[ord.status]}`}
                                  >
                                    {(Object.keys(ORDER_STATUS_LABELS) as OrderStatus[]).map(
                                      (st) => (
                                        <option key={st} value={st}>
                                          {ORDER_STATUS_LABELS[st]}
                                        </option>
                                      )
                                    )}
                                  </select>

                                  {ord.ecotrackTracking ? (
                                    <span
                                      dir="ltr"
                                      className="inline-flex items-center gap-1 rounded-md bg-emerald-100 border border-emerald-300 px-2 py-0.5 text-[10px] font-mono-num font-bold text-emerald-900"
                                    >
                                      WE #{ord.ecotrackTracking}
                                    </span>
                                  ) : (
                                    ord.status !== 'rejected' &&
                                    ord.status !== 'cancelled' && (
                                      <button
                                        type="button"
                                        disabled={syncingEcoTrackOrderId === ord.id}
                                        onClick={() => handleSendOrderToEcoTrack(ord)}
                                        className="inline-flex items-center gap-1 rounded-md bg-[#141518] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#272930] disabled:opacity-55 whitespace-nowrap cursor-pointer"
                                      >
                                        <Send className="h-3 w-3" />
                                        <span>
                                          {syncingEcoTrackOrderId === ord.id
                                            ? 'جاري الإرسال...'
                                            : 'إرسال لـ World Express'}
                                        </span>
                                      </button>
                                    )
                                  )}

                                  {confirmDeleteOrderId === ord.id ? (
                                    <div className="flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        disabled={deletingOrderId === ord.id}
                                        onClick={() => handleDeleteSingleOrder(ord)}
                                        className="inline-flex items-center gap-1 rounded-md bg-[#9B1C1C] px-2 py-1 text-[11px] font-bold text-white hover:bg-[#7F1D1D] disabled:opacity-55 whitespace-nowrap cursor-pointer"
                                      >
                                        <Trash2 className="h-3 w-3" />
                                        <span>
                                          {deletingOrderId === ord.id ? 'جاري...' : 'تأكيد الحذف'}
                                        </span>
                                      </button>
                                      <button
                                        type="button"
                                        disabled={deletingOrderId === ord.id}
                                        onClick={() => setConfirmDeleteOrderId(null)}
                                        className="rounded-md border border-black/14 bg-white px-2 py-1 text-[11px] font-semibold text-[#4A4C52] hover:bg-[#F6F6F4] cursor-pointer"
                                      >
                                        إلغاء
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteOrderId(ord.id)}
                                      className="inline-flex items-center gap-1 rounded-md border border-[#C53030]/25 bg-[#FDF2F2] px-2.5 py-1 text-[11px] font-semibold text-[#9B1C1C] hover:bg-[#FDE8E8] whitespace-nowrap cursor-pointer"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                      <span>حذف الطلب</span>
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </div>

              {orders.length >= ordersLimit && ordersLimit < 1000 && (
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={() => setOrdersLimit((prev) => Math.min(1000, prev + 200))}
                    className="inline-flex items-center gap-2 rounded-lg border border-black/14 bg-white px-4 py-2 text-xs font-semibold text-[#141518] hover:bg-[#F6F6F4] cursor-pointer"
                  >
                    <span>عرض طلبات أقدم (الحالي: أحدث {ordersLimit} طلب)</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {activeTab === 'products' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-lg sm:text-xl font-bold">
                    إدارة القطع الرجالية والمخزون (S – XXL)
                  </h2>
                  <p className="text-xs sm:text-sm text-[#5C5E64]">
                    أضف قطعاً جديدة وارفع صورها مع ضبط الكمية لكل مقاس من S إلى XXL والألوان المتوفرة.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowNewProductForm((v) => !v)}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#141518] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#272930]"
                >
                  <Plus className="h-4 w-4" />
                  <span>{showNewProductForm ? 'إلغاء الإضافة' : 'إضافة قطعة جديدة'}</span>
                </button>
              </div>

              {showNewProductForm && (
                <form
                  onSubmit={handleCreateProduct}
                  className="rounded-2xl bg-white border border-black/10 p-4 sm:p-6 space-y-4"
                >
                  <h3 className="text-base font-bold">تفاصيل القطعة الجديدة</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <label className="block space-y-1">
                      <span className="text-xs font-semibold">اسم القطعة *</span>
                      <input
                        type="text"
                        required
                        value={newProduct.name}
                        onChange={(e) => setNewProduct({ ...newProduct, name: e.target.value })}
                        placeholder="مثال: معطف شتوي صوفي"
                        className="w-full h-10 rounded-lg border border-black/15 px-3 text-sm"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs font-semibold">السعر (د.ج) *</span>
                      <input
                        type="number"
                        required
                        min={0}
                        value={newProduct.price}
                        onChange={(e) =>
                          setNewProduct({ ...newProduct, price: Number(e.target.value) })
                        }
                        className="w-full h-10 rounded-lg border border-black/15 px-3 text-sm font-mono-num"
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                    <label className="block space-y-1">
                      <span className="text-xs font-semibold">وصف القطعة</span>
                      <input
                        type="text"
                        value={newProduct.description}
                        onChange={(e) =>
                          setNewProduct({ ...newProduct, description: e.target.value })
                        }
                        placeholder="خامة القطعة والتفاصيل..."
                        className="w-full h-10 rounded-lg border border-black/15 px-3 text-sm"
                      />
                    </label>

                    <div className="space-y-2">
                      <span className="block text-xs font-semibold">
                        صور القطعة (ارفع صورة واحدة أو عدة صور للألوان دفعة واحدة)
                      </span>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <label className="inline-flex items-center gap-2 h-10 rounded-lg border border-black/20 bg-[#FAF9F7] px-3.5 text-xs font-semibold text-[#141518] hover:bg-black/5 cursor-pointer whitespace-nowrap">
                          <Upload className="h-4 w-4" />
                          <span>
                            {uploadingId === newProductId
                              ? 'جاري الرفع...'
                              : newProduct.images.length > 0
                                ? 'إضافة صور أخرى'
                                : 'رفع صور القطعة'}
                          </span>
                          <input
                            type="file"
                            accept="image/*"
                            multiple
                            className="hidden"
                            onChange={async (e) => {
                              const files = e.target.files;
                              if (!files || files.length === 0) return;
                              const urls = await uploadMultipleImageFiles(newProductId, files);
                              if (urls.length > 0) {
                                setNewProduct((prev) => ({
                                  ...prev,
                                  images: Array.from(new Set([...prev.images, ...urls])).slice(0, 9),
                                }));
                                showToast(`تم رفع ${urls.length} صورة بنجاح`);
                              }
                              e.target.value = '';
                            }}
                          />
                        </label>
                        <select
                          value=""
                          onChange={(e) => {
                            if (e.target.value) {
                              const url = e.target.value;
                              setNewProduct((prev) => ({
                                ...prev,
                                images: Array.from(new Set([...prev.images, url])).slice(0, 9),
                              }));
                            }
                          }}
                          className="flex-1 min-w-[150px] h-10 rounded-lg border border-black/15 px-2.5 text-xs"
                        >
                          <option value="">+ اختيار صورة جاهزة</option>
                          {IMAGE_PRESETS.map((img) => (
                            <option key={img.url} value={img.url}>
                              {img.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      {newProduct.images.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2 pt-1.5">
                          {newProduct.images.map((imgUrl, idx) => (
                            <div
                              key={`${imgUrl}-${idx}`}
                              className="relative rounded-lg border border-black/12 bg-[#FAF9F7] p-1 flex items-center gap-1.5"
                            >
                              <img
                                src={imgUrl}
                                alt={`صورة ${idx + 1}`}
                                className="h-14 w-14 rounded object-contain bg-white border border-black/6"
                              />
                              <span className="text-[11px] font-mono-num font-bold text-[#4A4C52] px-0.5">
                                {idx + 1}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setNewProduct((prev) => ({
                                    ...prev,
                                    images: prev.images.filter((_, i) => i !== idx),
                                  }))
                                }
                                aria-label="حذف الصورة"
                                className="text-[#8A2E2E] hover:opacity-75 p-0.5"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Available Colors Selector */}
                  <div className="space-y-2.5 pt-1 border-t border-black/8">
                    <span className="block text-xs font-bold text-[#141518]">
                      الألوان المتوفرة والكمية لكل لون (اختياري)
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {COLOR_PRESETS.map((clr) => {
                        const active = newProduct.colors.includes(clr);
                        return (
                          <button
                            key={clr}
                            type="button"
                            onClick={() => toggleNewProductColor(clr)}
                            className={`rounded-lg px-2.5 py-1 text-xs font-semibold border transition-colors ${
                              active
                                ? 'bg-[#141518] text-white border-[#141518]'
                                : 'bg-[#FAF9F7] text-[#4A4C52] border-black/12 hover:border-black/30'
                            }`}
                          >
                            {clr}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 max-w-md">
                      <input
                        type="text"
                        value={newColorInput}
                        onChange={(e) => setNewColorInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addCustomNewColor();
                          }
                        }}
                        placeholder="أضف لوناً مخصصاً (مثال: كاكي)..."
                        className="flex-1 min-w-[160px] h-9 rounded-lg border border-black/15 px-3 text-xs"
                      />
                      <button
                        type="button"
                        onClick={addCustomNewColor}
                        className="h-9 rounded-lg border border-black/15 bg-white px-3 text-xs font-semibold hover:bg-[#F6F6F4]"
                      >
                        إضافة لون
                      </button>
                    </div>

                    {newProduct.colors.length > 0 ? (
                      <div className="space-y-2 pt-2">
                        <p className="text-[11px] font-semibold text-[#5C5E64]">
                          حدد الكمية المتوفرة لكل لون ومقاس (يُحسب المجموع الكلي تلقائياً):
                        </p>
                        <div className="space-y-2">
                          {newProduct.colors.map((clr) => {
                            const row = newProduct.colorStocks[clr] || {
                              S: 0,
                              M: 0,
                              L: 0,
                              XL: 0,
                              XXL: 0,
                            };
                            const colorTotal = SIZES.reduce((sum, s) => sum + (row[s] ?? 0), 0);
                            return (
                              <div
                                key={clr}
                                className="rounded-lg border border-black/10 bg-[#FAF9F7] p-2.5 flex flex-col sm:flex-row sm:items-center gap-2.5"
                              >
                                <div className="flex items-center justify-between sm:w-36 shrink-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-xs font-bold text-[#141518]">{clr}</span>
                                    <span className="text-[11px] font-mono-num text-[#64676E]">
                                      ({colorTotal})
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => toggleNewProductColor(clr)}
                                    className="text-[#8A2E2E] hover:opacity-75"
                                    aria-label={`حذف اللون ${clr}`}
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                                <div className="grid grid-cols-5 gap-1.5 flex-1">
                                  {SIZES.map((s) => (
                                    <label key={s} className="block space-y-0.5">
                                      <span className="block text-[10px] font-bold font-display text-[#64676E] text-center">
                                        {s}
                                      </span>
                                      <input
                                        type="number"
                                        min={0}
                                        value={row[s] ?? 0}
                                        onChange={(e) =>
                                          updateNewColorStock(clr, s, Number(e.target.value))
                                        }
                                        className="w-full h-8 rounded border border-black/15 bg-white px-1 text-xs font-mono-num text-center"
                                      />
                                    </label>
                                  ))}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-3 sm:grid-cols-5 gap-2.5 max-w-xl pt-1">
                        {SIZES.map((s) => (
                          <label key={s} className="block space-y-1">
                            <span className="text-xs font-bold font-display">مقاس {s}</span>
                            <input
                              type="number"
                              min={0}
                              value={newProduct.stock[s] ?? 0}
                              onChange={(e) =>
                                setNewProduct({
                                  ...newProduct,
                                  stock: {
                                    ...newProduct.stock,
                                    [s]: Math.max(0, Number(e.target.value)),
                                  },
                                })
                              }
                              className="w-full h-10 rounded-lg border border-black/15 px-2.5 text-sm font-mono-num text-center"
                            />
                          </label>
                        ))}
                      </div>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={uploadingId === newProductId}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#141518] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#272930] disabled:opacity-60"
                  >
                    <Save className="h-4 w-4" />
                    <span>نشر القطعة في المتجر</span>
                  </button>
                </form>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <input
                  type="text"
                  value={productSearch}
                  onChange={(e) => {
                    setProductSearch(e.target.value);
                    setVisibleAdminProductsCount(20);
                  }}
                  placeholder="ابحث باسم القطعة أو الفئة..."
                  className="h-9 w-full sm:w-72 rounded-lg border border-black/14 bg-white px-3 text-xs"
                />
                <span className="text-xs text-[#64676E] tabular-nums">
                  {(() => {
                    const q = productSearch.trim().toLowerCase();
                    const total = q
                      ? localProducts.filter(
                          (p) =>
                            p.name.toLowerCase().includes(q) ||
                            p.category.toLowerCase().includes(q)
                        ).length
                      : localProducts.length;
                    return `عرض ${Math.min(visibleAdminProductsCount, total)} من أصل ${total} قطعة`;
                  })()}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-4">
                {(() => {
                  const q = productSearch.trim().toLowerCase();
                  const filtered = q
                    ? localProducts.filter(
                        (p) =>
                          p.name.toLowerCase().includes(q) ||
                          p.category.toLowerCase().includes(q)
                      )
                    : localProducts;
                  return filtered.slice(0, visibleAdminProductsCount);
                })().map((prod) => {
                  const prodColors = prod.colors || [];
                  const allImages = Array.from(
                    new Set(
                      [prod.image, ...(prod.galleryImages || [])]
                        .map((u) => String(u || '').trim())
                        .filter(Boolean)
                    )
                  );
                  return (
                    <div
                      key={prod.id}
                      className="rounded-xl bg-white border border-black/8 p-4 sm:p-5 space-y-4"
                    >
                      <div className="flex flex-col lg:flex-row items-start lg:items-center gap-4 lg:gap-5">
                        <div className="flex items-center gap-3 lg:flex-col lg:items-center lg:gap-1.5 shrink-0">
                          <img
                            src={allImages[0] || prod.image}
                            alt={prod.name}
                            referrerPolicy="no-referrer"
                            className="h-24 w-20 sm:h-28 sm:w-24 rounded-lg object-contain bg-[#F7F7F5] border border-black/6"
                          />
                          {prod.image.startsWith('/uploads/') && (
                            <span className="text-[10px] font-semibold text-[#9B1C1C] text-center max-w-[115px] leading-tight">
                              أعد رفع الصورة واضغط حفظ لتظهر على Vercel
                            </span>
                          )}
                        </div>

                        <div className="flex-1 w-full grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                          <label className="md:col-span-4 block space-y-1">
                            <span className="text-xs text-[#64676E]">اسم القطعة</span>
                            <input
                              type="text"
                              value={prod.name}
                              onChange={(e) =>
                                setLocalProducts((prev) =>
                                  prev.map((p) =>
                                    p.id === prod.id ? { ...p, name: e.target.value } : p
                                  )
                                )
                              }
                              className="w-full h-9 rounded-lg border border-black/14 px-2.5 text-sm font-semibold"
                            />
                          </label>

                          <label className="md:col-span-3 block space-y-1">
                            <span className="text-xs text-[#64676E]">السعر (د.ج)</span>
                            <input
                              type="number"
                              min={0}
                              value={prod.price}
                              onChange={(e) =>
                                setLocalProducts((prev) =>
                                  prev.map((p) =>
                                    p.id === prod.id
                                      ? { ...p, price: Math.max(0, Number(e.target.value)) }
                                      : p
                                  )
                                )
                              }
                              className="w-full h-9 rounded-lg border border-black/14 px-2.5 text-sm font-mono-num font-bold"
                            />
                          </label>

                          <div className="md:col-span-5 grid grid-cols-3 sm:grid-cols-5 gap-2">
                            {SIZES.map((s) => (
                              <label key={s} className="block space-y-1">
                                <span className="text-[11px] font-bold font-display text-[#64676E]">
                                  {s}
                                </span>
                                <input
                                  type="number"
                                  min={0}
                                  disabled={prodColors.length > 0 && Boolean(prod.colorStocks)}
                                  value={prod.stock?.[s] ?? 0}
                                  onChange={(e) =>
                                    setLocalProducts((prev) =>
                                      prev.map((p) =>
                                        p.id === prod.id
                                          ? {
                                              ...p,
                                              stock: {
                                                ...p.stock,
                                                [s]: Math.max(0, Number(e.target.value)),
                                              },
                                            }
                                          : p
                                      )
                                    )
                                  }
                                  className="w-full h-9 rounded-lg border border-black/14 px-2 text-xs font-mono-num text-center disabled:bg-[#F4F4F1] disabled:text-[#64676E]"
                                />
                              </label>
                            ))}
                          </div>
                        </div>

                        <div className="flex items-center justify-between w-full lg:w-auto gap-2 shrink-0">
                          <span className="text-xs text-[#64676E] tabular-nums pl-2">
                            الإجمالي: {getTotalProductStock(prod)}
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleSaveProduct(prod)}
                              disabled={uploadingId === prod.id}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-[#141518] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#272930] disabled:opacity-60"
                            >
                              <Save className="h-3.5 w-3.5" />
                              <span>حفظ</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteProduct(prod.id)}
                              aria-label="حذف"
                              className="p-2 rounded-lg text-[#8A2E2E] hover:bg-[#8A2E2E]/10"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Unified Product Images Row */}
                      <div className="pt-2.5 border-t border-black/6 flex flex-wrap items-center gap-2.5">
                        <span className="text-xs font-semibold text-[#5C5E64]">
                          صور القطعة ({allImages.length}):
                        </span>
                        {allImages.map((imgUrl, idx) => (
                          <div
                            key={`${imgUrl}-${idx}`}
                            className="flex items-center gap-1.5 rounded-lg border border-black/10 bg-[#FAF9F7] p-1"
                          >
                            <img
                              src={imgUrl}
                              alt={`${prod.name} ${idx + 1}`}
                              referrerPolicy="no-referrer"
                              className="h-11 w-11 rounded object-contain bg-white border border-black/6"
                            />
                            <span className="text-[10px] font-mono-num font-bold text-[#64676E]">
                              {idx + 1}
                            </span>
                            {allImages.length > 1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateExistingProductImages(
                                    prod.id,
                                    allImages.filter((_, i) => i !== idx)
                                  )
                                }
                                aria-label="إزالة الصورة"
                                className="text-[#8A2E2E] hover:opacity-75 p-0.5"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        ))}
                        <label className="inline-flex items-center gap-1.5 h-8 rounded-lg border border-black/20 bg-[#FAF9F7] px-2.5 text-[11px] font-semibold text-[#141518] hover:bg-black/5 cursor-pointer">
                          <Plus className="h-3.5 w-3.5" />
                          <span>
                            {uploadingId === prod.id ? 'جاري الرفع...' : 'إضافة صور'}
                          </span>
                          <input
                            type="file"
                            accept="image/*"
                            multiple
                            className="hidden"
                            onChange={async (e) => {
                              const files = e.target.files;
                              if (!files || files.length === 0) return;
                              const urls = await uploadMultipleImageFiles(prod.id, files);
                              if (urls.length > 0) {
                                updateExistingProductImages(prod.id, [...allImages, ...urls]);
                                showToast(
                                  `تمت إضافة ${urls.length} صورة — اضغط حفظ لتثبيت التعديل`
                                );
                              }
                              e.target.value = '';
                            }}
                          />
                        </label>
                        <label className="inline-flex items-center gap-1.5 h-8 rounded-lg border border-dashed border-[#141518]/30 bg-white px-2.5 text-[11px] font-semibold text-[#141518] hover:bg-[#FAF9F7] cursor-pointer">
                          <Upload className="h-3.5 w-3.5" />
                          <span>استبدال الكل</span>
                          <input
                            type="file"
                            accept="image/*"
                            multiple
                            className="hidden"
                            onChange={async (e) => {
                              const files = e.target.files;
                              if (!files || files.length === 0) return;
                              const urls = await uploadMultipleImageFiles(prod.id, files);
                              if (urls.length > 0) {
                                updateExistingProductImages(prod.id, urls);
                                showToast(
                                  `تم استبدال الصور بـ ${urls.length} صورة — اضغط حفظ للتثبيت`
                                );
                              }
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>

                      {/* Product Available Colors & Per-Color Stock Row */}
                      <div className="pt-3 border-t border-black/6 space-y-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-semibold text-[#5C5E64]">الألوان المتوفرة:</span>
                          {prodColors.map((clr) => (
                            <span
                              key={clr}
                              className="inline-flex items-center gap-1 rounded-md bg-[#141518] text-white px-2.5 py-1 text-[11px] font-semibold"
                            >
                              <span>{clr}</span>
                              <button
                                type="button"
                                onClick={() => toggleExistingProductColor(prod.id, clr)}
                                className="text-white/75 hover:text-white"
                                aria-label={`إزالة اللون ${clr}`}
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </span>
                          ))}

                          <select
                            value=""
                            onChange={(e) => {
                              if (e.target.value) {
                                if (!prodColors.includes(e.target.value)) {
                                  toggleExistingProductColor(prod.id, e.target.value);
                                }
                              }
                            }}
                            className="h-8 rounded-lg border border-black/14 bg-[#FAF9F7] px-2 text-xs"
                          >
                            <option value="">+ لون سريع</option>
                            {COLOR_PRESETS.filter((c) => !prodColors.includes(c)).map((clr) => (
                              <option key={clr} value={clr}>
                                {clr}
                              </option>
                            ))}
                          </select>

                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={editColorInputs[prod.id] || ''}
                              onChange={(e) =>
                                setEditColorInputs((prev) => ({ ...prev, [prod.id]: e.target.value }))
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  addCustomExistingColor(prod.id);
                                }
                              }}
                              placeholder="لون مخصص..."
                              className="h-8 w-28 sm:w-32 rounded-lg border border-black/14 px-2.5 text-xs"
                            />
                            <button
                              type="button"
                              onClick={() => addCustomExistingColor(prod.id)}
                              className="h-8 rounded-lg border border-black/14 bg-white px-2.5 text-xs font-semibold hover:bg-[#F6F6F4]"
                            >
                              إضافة
                            </button>
                          </div>
                        </div>

                        {prodColors.length > 0 && (
                          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
                            {prodColors.map((clr) => {
                              const row = prod.colorStocks?.[clr] || prod.stock;
                              const colorTotal = SIZES.reduce((sum, s) => sum + (row[s] ?? 0), 0);
                              return (
                                <div
                                  key={clr}
                                  className="rounded-lg border border-black/10 bg-[#FAF9F7] p-2.5 flex flex-col sm:flex-row sm:items-center gap-2"
                                >
                                  <div className="flex items-center justify-between sm:w-28 shrink-0">
                                    <span className="text-xs font-bold text-[#141518] truncate">
                                      {clr}
                                    </span>
                                    <span className="text-[11px] font-mono-num text-[#64676E]">
                                      ({colorTotal})
                                    </span>
                                  </div>
                                  <div className="grid grid-cols-5 gap-1.5 flex-1">
                                    {SIZES.map((s) => (
                                      <label key={s} className="block space-y-0.5">
                                        <span className="block text-[10px] font-bold font-display text-[#64676E] text-center">
                                          {s}
                                        </span>
                                        <input
                                          type="number"
                                          min={0}
                                          value={row[s] ?? 0}
                                          onChange={(e) =>
                                            updateExistingColorStock(
                                              prod.id,
                                              clr,
                                              s,
                                              Number(e.target.value)
                                            )
                                          }
                                          className="w-full h-8 rounded border border-black/15 bg-white px-1 text-xs font-mono-num text-center"
                                        />
                                      </label>
                                    ))}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
              {(() => {
                const q = productSearch.trim().toLowerCase();
                const total = q
                  ? localProducts.filter(
                      (p) =>
                        p.name.toLowerCase().includes(q) ||
                        p.category.toLowerCase().includes(q)
                    ).length
                  : localProducts.length;
                if (total <= visibleAdminProductsCount) return null;
                return (
                  <div className="flex justify-center pt-2">
                    <button
                      type="button"
                      onClick={() => setVisibleAdminProductsCount((c) => c + 20)}
                      className="rounded-lg border border-black/15 bg-white px-5 py-2.5 text-xs font-bold text-[#141518] hover:bg-[#FAF9F7] cursor-pointer"
                    >
                      عرض 20 قطعة إضافية (باقي {total - visibleAdminProductsCount})
                    </button>
                  </div>
                );
              })()}
            </div>
          )}

          {activeTab === 'delivery' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-xl font-bold">
                    أسعار التوصيل لكل 69 ولاية، جميع البلديات، ومكاتب التوصيل
                  </h2>
                  <p className="text-sm text-[#5C5E64]">
                    اختر مكتب التوصيل، عدّل الأسعار ولاية بولاية أو جماعياً، وأضف تعريفات خاصة بالبلديات.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleSaveDelivery}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#141518] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#272930]"
                >
                  <Save className="h-4 w-4" />
                  <span>حفظ جميع أسعار التوصيل</span>
                </button>
              </div>

              <div className="rounded-xl bg-white border border-black/8 p-5 space-y-4">
                <h3 className="text-sm font-bold">1. مكاتب التوصيل المتعاقد معها</h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {localOffices.map((off) => (
                    <div
                      key={off.id}
                      className={`rounded-lg border p-3.5 space-y-2 ${
                        selectedOfficeId === off.id
                          ? 'border-[#141518] bg-[#FAF9F7]'
                          : 'border-black/10'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <input
                          type="text"
                          value={off.name}
                          onChange={(e) =>
                            setLocalOffices((prev) =>
                              prev.map((o) =>
                                o.id === off.id ? { ...o, name: e.target.value } : o
                              )
                            )
                          }
                          className="font-bold text-sm bg-transparent border-b border-transparent focus:border-black/25 focus:outline-none w-full"
                        />
                        <label className="flex items-center gap-1.5 text-xs shrink-0">
                          <input
                            type="checkbox"
                            checked={off.active}
                            onChange={(e) =>
                              setLocalOffices((prev) =>
                                prev.map((o) =>
                                  o.id === off.id ? { ...o, active: e.target.checked } : o
                                )
                              )
                            }
                          />
                          <span>مفعل</span>
                        </label>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedOfficeId(off.id)}
                        className={`w-full rounded-md py-1.5 text-xs font-semibold transition-colors ${
                          selectedOfficeId === off.id
                            ? 'bg-[#141518] text-white'
                            : 'bg-black/5 text-[#141518] hover:bg-black/10'
                        }`}
                      >
                        {selectedOfficeId === off.id ? 'جاري تعديل أسعاره' : 'تعديل أسعار هذا المكتب'}
                      </button>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2">
                  <input
                    type="text"
                    value={newOfficeName}
                    onChange={(e) => setNewOfficeName(e.target.value)}
                    placeholder="إضافة مكتب توصيل جديد (مثال: كازيتور إكسبريس)..."
                    className="h-10 w-full sm:w-72 rounded-lg border border-black/14 px-3 text-xs"
                  />
                  <button
                    type="button"
                    onClick={handleAddOffice}
                    className="inline-flex items-center gap-1.5 h-10 rounded-lg border border-black/15 bg-white px-4 text-xs font-semibold hover:bg-[#F6F6F4]"
                  >
                    <Plus className="h-4 w-4" />
                    <span>إضافة مكتب</span>
                  </button>
                </div>
              </div>

              <div className="rounded-xl bg-white border border-black/8 p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <h3 className="text-sm font-bold">
                      2. جدول الـ 69 ولاية — مكتب:{' '}
                      <span className="text-[#946B3B]">
                        {localOffices.find((o) => o.id === selectedOfficeId)?.name}
                      </span>
                    </h3>
                    <p className="text-[11px] text-[#64676E] tabular-nums">
                      متاح للمنزل:{' '}
                      <span className="font-bold text-[#1E6F4E]">
                        {
                          localWilayas.filter((w) => {
                            const r = w.rates[selectedOfficeId];
                            return r?.available !== false && r?.homeAvailable !== false;
                          }).length
                        }
                      </span>{' '}
                      · متاح للمكتب:{' '}
                      <span className="font-bold text-[#1E6F4E]">
                        {
                          localWilayas.filter((w) => {
                            const r = w.rates[selectedOfficeId];
                            return r?.available !== false && r?.deskAvailable !== false;
                          }).length
                        }
                      </span>{' '}
                      · لا يوجد توصيل:{' '}
                      <span className="font-bold text-[#9B1C1C]">
                        {
                          localWilayas.filter((w) => {
                            const r = w.rates[selectedOfficeId];
                            return (
                              r?.available === false ||
                              (r?.homeAvailable === false && r?.deskAvailable === false)
                            );
                          }).length
                        }
                      </span>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                    <input
                      type="text"
                      value={wilayaSearch}
                      onChange={(e) => setWilayaSearch(e.target.value)}
                      placeholder="ابحث عن ولاية (الرقم أو الاسم)..."
                      className="h-9 w-full sm:w-56 rounded-lg border border-black/14 px-3 text-xs"
                    />
                    <select
                      value={regionFilter}
                      onChange={(e) => setRegionFilter(e.target.value as WilayaRegion | 'all')}
                      className="h-9 w-full sm:w-auto rounded-lg border border-black/14 px-2.5 text-xs"
                    >
                      {(Object.keys(REGION_LABELS) as Array<WilayaRegion | 'all'>).map((reg) => (
                        <option key={reg} value={reg}>
                          {REGION_LABELS[reg]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-3 rounded-lg bg-[#FAF9F7] border border-black/8 p-3.5">
                  <div className="flex flex-wrap items-end gap-3">
                    <span className="text-xs font-semibold text-[#4A4C52] w-full sm:w-auto">
                      تطبيق سعر موحد على المجموعة الظاهرة:
                    </span>
                    <label className="block space-y-1">
                      <span className="text-[11px] text-[#64676E]">سعر المنزل (د.ج)</span>
                      <input
                        type="number"
                        value={bulkHome}
                        onChange={(e) => setBulkHome(e.target.value)}
                        className="h-9 w-24 sm:w-28 rounded-md border border-black/14 bg-white px-2 text-xs font-mono-num"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] text-[#64676E]">سعر المكتب (د.ج)</span>
                      <input
                        type="number"
                        value={bulkDesk}
                        onChange={(e) => setBulkDesk(e.target.value)}
                        className="h-9 w-24 sm:w-28 rounded-md border border-black/14 bg-white px-2 text-xs font-mono-num"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={handleBulkApplyRates}
                      className="h-9 rounded-md bg-[#141518] px-4 text-xs font-semibold text-white hover:bg-[#272930]"
                    >
                      تطبيق على {REGION_LABELS[regionFilter]}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-black/6">
                    <span className="text-[11px] font-semibold text-[#64676E] pl-1">
                      إعدادات التوفر لـ {REGION_LABELS[regionFilter]}:
                    </span>
                    <button
                      type="button"
                      onClick={() => handleBulkSetAvailability(true)}
                      className="h-8 rounded-md border border-emerald-400 bg-emerald-50 px-2.5 text-[11px] font-semibold text-emerald-900 hover:bg-emerald-100"
                    >
                      تفعيل الكل
                    </button>
                    <button
                      type="button"
                      onClick={() => handleBulkSetAvailability(false)}
                      className="h-8 rounded-md border border-red-300 bg-red-50 px-2.5 text-[11px] font-semibold text-red-900 hover:bg-red-100"
                    >
                      إلغاء الكل
                    </button>
                    <span className="text-black/20">|</span>
                    <button
                      type="button"
                      onClick={() => handleBulkSetModeAvailability('home', true)}
                      className="h-8 rounded-md border border-black/15 bg-white px-2.5 text-[11px] font-semibold text-[#141518] hover:bg-black/5"
                    >
                      تفعيل المنزل
                    </button>
                    <button
                      type="button"
                      onClick={() => handleBulkSetModeAvailability('home', false)}
                      className="h-8 rounded-md border border-amber-300 bg-amber-50 px-2.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                    >
                      إلغاء المنزل فقط
                    </button>
                    <button
                      type="button"
                      onClick={() => handleBulkSetModeAvailability('desk', true)}
                      className="h-8 rounded-md border border-black/15 bg-white px-2.5 text-[11px] font-semibold text-[#141518] hover:bg-black/5"
                    >
                      تفعيل المكتب
                    </button>
                    <button
                      type="button"
                      onClick={() => handleBulkSetModeAvailability('desk', false)}
                      className="h-8 rounded-md border border-amber-300 bg-amber-50 px-2.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                    >
                      إلغاء المكتب فقط
                    </button>
                  </div>
                </div>

                <div className="max-h-[420px] overflow-auto border border-black/8 rounded-lg">
                  <table className="w-full text-xs text-right border-collapse">
                    <thead className="sticky top-0 bg-[#FAF9F7] border-b border-black/10 text-[#64676E] z-10">
                      <tr>
                        <th className="py-2.5 px-3 font-semibold">الرمز</th>
                        <th className="py-2.5 px-3 font-semibold">الولاية</th>
                        <th className="py-2.5 px-3 font-semibold">حالة التوصيل</th>
                        <th className="py-2.5 px-3 font-semibold">البلديات</th>
                        <th className="py-2.5 px-3 font-semibold">التوصيل للمنزل (د.ج)</th>
                        <th className="py-2.5 px-3 font-semibold">التوصيل للمكتب (د.ج)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/6 tabular-nums">
                      {filteredWilayas.map((w) => {
                        const r = w.rates[selectedOfficeId] || {
                          homePrice: 700,
                          deskPrice: 450,
                          available: true,
                          homeAvailable: true,
                          deskAvailable: true,
                        };
                        const homeAvail = r.available === false ? false : r.homeAvailable !== false;
                        const deskAvail = r.available === false ? false : r.deskAvailable !== false;
                        const isAvail = homeAvail || deskAvail;
                        const statusLabel = !isAvail
                          ? 'لا يوجد توصيل'
                          : homeAvail && deskAvail
                            ? 'متاح (الكل)'
                            : homeAvail
                              ? 'للمنزل فقط'
                              : 'للمكتب فقط';
                        return (
                          <tr
                            key={w.code}
                            className={`transition-colors ${
                              !isAvail
                                ? 'bg-red-50/75 hover:bg-red-50'
                                : !homeAvail || !deskAvail
                                  ? 'bg-amber-50/50 hover:bg-amber-50/80'
                                  : 'hover:bg-[#FAF9F7]'
                            }`}
                          >
                            <td className="py-2 px-3 font-mono-num font-bold">{w.code}</td>
                            <td className="py-2 px-3 font-semibold">
                              <span className={!isAvail ? 'line-through text-[#8A2E2E]' : ''}>
                                {w.nameAr}
                              </span>{' '}
                              <span className="text-[#64676E] font-normal">({w.nameFr})</span>
                            </td>
                            <td className="py-2 px-3">
                              <button
                                type="button"
                                onClick={() => handleToggleWilayaAvailability(w.code)}
                                className={`rounded-md border px-2.5 py-1 text-[11px] font-bold whitespace-nowrap transition-colors ${
                                  homeAvail && deskAvail
                                    ? 'bg-emerald-100 text-emerald-900 border-emerald-300 hover:bg-emerald-200'
                                    : isAvail
                                      ? 'bg-amber-100 text-amber-900 border-amber-300 hover:bg-amber-200'
                                      : 'bg-red-100 text-red-900 border-red-300 hover:bg-red-200'
                                }`}
                              >
                                {statusLabel}
                              </button>
                            </td>
                            <td className="py-2 px-3 text-[#64676E]">{w.municipalities.length}</td>
                            <td className="py-2 px-3">
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="number"
                                  min={0}
                                  disabled={!homeAvail}
                                  value={r.homePrice}
                                  onChange={(e) =>
                                    handleWilayaRateEdit(w.code, 'homePrice', Number(e.target.value))
                                  }
                                  className="h-8 w-24 rounded-md border border-black/15 bg-white px-2 font-mono-num disabled:opacity-40 disabled:bg-[#F4F4F1]"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleToggleWilayaModeAvailability(w.code, 'home')}
                                  className={`h-8 rounded-md border px-2 text-[10px] font-bold whitespace-nowrap transition-colors ${
                                    homeAvail
                                      ? 'border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                                      : 'border-red-300 bg-red-50 text-red-900 hover:bg-red-100'
                                  }`}
                                  title="تفعيل أو إلغاء التوصيل للمنزل"
                                >
                                  {homeAvail ? 'منزل ✓' : 'منزل ✕'}
                                </button>
                              </div>
                            </td>
                            <td className="py-2 px-3">
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="number"
                                  min={0}
                                  disabled={!deskAvail}
                                  value={r.deskPrice}
                                  onChange={(e) =>
                                    handleWilayaRateEdit(w.code, 'deskPrice', Number(e.target.value))
                                  }
                                  className="h-8 w-24 rounded-md border border-black/15 bg-white px-2 font-mono-num disabled:opacity-40 disabled:bg-[#F4F4F1]"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleToggleWilayaModeAvailability(w.code, 'desk')}
                                  className={`h-8 rounded-md border px-2 text-[10px] font-bold whitespace-nowrap transition-colors ${
                                    deskAvail
                                      ? 'border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                                      : 'border-red-300 bg-red-50 text-red-900 hover:bg-red-100'
                                  }`}
                                  title="تفعيل أو إلغاء الاستلام من المكتب"
                                >
                                  {deskAvail ? 'مكتب ✓' : 'مكتب ✕'}
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="rounded-xl bg-white border border-black/8 p-5 space-y-4">
                <div className="flex items-center gap-2">
                  <MapPin className="h-4 w-4 text-[#946B3B]" />
                  <h3 className="text-sm font-bold">3. إدارة البلديات وتخصيص سعر حسب البلدية</h3>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="space-y-3">
                    <label className="block space-y-1">
                      <span className="text-xs font-semibold">اختر الولاية لإدارة بلدياتها</span>
                      <select
                        value={muniWilayaCode}
                        onChange={(e) => {
                          setMuniWilayaCode(e.target.value);
                          const nw = localWilayas.find((w) => w.code === e.target.value);
                          setOverrideMuni(nw?.municipalities[0] || '');
                        }}
                        className="w-full h-10 rounded-lg border border-black/14 px-3 text-xs"
                      >
                        {localWilayas.map((w) => (
                          <option key={w.code} value={w.code}>
                            {w.code} — {w.nameAr} ({w.municipalities.length} بلدية)
                          </option>
                        ))}
                      </select>
                    </label>

                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={newMuniName}
                        onChange={(e) => setNewMuniName(e.target.value)}
                        placeholder="أضف اسم بلدية جديدة لهذه الولاية..."
                        className="flex-1 h-10 rounded-lg border border-black/14 px-3 text-xs"
                      />
                      <button
                        type="button"
                        onClick={handleAddMunicipality}
                        className="h-10 rounded-lg bg-[#141518] px-4 text-xs font-semibold text-white shrink-0"
                      >
                        إضافة بلدية
                      </button>
                    </div>
                  </div>

                  <div className="space-y-3 rounded-lg bg-[#FAF9F7] border border-black/8 p-4">
                    <p className="text-xs font-bold">
                      تعيين تعريفة خاصة لبلدية معينة (
                      {localOffices.find((o) => o.id === selectedOfficeId)?.name})
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <select
                        value={overrideMuni || currentMuniWilaya?.municipalities[0] || ''}
                        onChange={(e) => setOverrideMuni(e.target.value)}
                        className="h-9 rounded-md border border-black/14 bg-white px-2 text-xs"
                      >
                        {(currentMuniWilaya?.municipalities || []).map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        value={overrideHome}
                        onChange={(e) => setOverrideHome(e.target.value)}
                        placeholder="منزل د.ج"
                        className="h-9 rounded-md border border-black/14 bg-white px-2 text-xs font-mono-num"
                      />
                      <input
                        type="number"
                        value={overrideDesk}
                        onChange={(e) => setOverrideDesk(e.target.value)}
                        placeholder="مكتب د.ج"
                        className="h-9 rounded-md border border-black/14 bg-white px-2 text-xs font-mono-num"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleAddMunicipalityOverride}
                      className="h-9 rounded-md bg-[#141518] px-4 text-xs font-semibold text-white"
                    >
                      تطبيق التعريفة المخصصة على البلدية
                    </button>
                  </div>
                </div>

                {localOverrides.length > 0 && (
                  <div className="border-t border-black/8 pt-4 space-y-2">
                    <p className="text-xs font-bold">
                      التعريفات المخصصة للبلديات ({localOverrides.length}):
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {localOverrides.map((ov) => {
                        const wName =
                          localWilayas.find((w) => w.code === ov.wilayaCode)?.nameAr || ov.wilayaCode;
                        const oName =
                          localOffices.find((o) => o.id === ov.officeId)?.name || ov.officeId;
                        return (
                          <div
                            key={ov.id}
                            className="flex items-center justify-between gap-2 rounded-lg border border-black/10 bg-[#FAF9F7] px-3 py-2 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-bold truncate">
                                {wName} — {ov.municipalityName}
                              </p>
                              <p className="text-[#64676E] truncate">
                                {oName} · منزل: {formatDzd(ov.homePrice)} · مكتب:{' '}
                                {formatDzd(ov.deskPrice)}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setLocalOverrides((prev) => prev.filter((item) => item.id !== ov.id))
                              }
                              className="p-1 text-[#8A2E2E] hover:bg-[#8A2E2E]/10 rounded"
                              aria-label="حذف التعريفة"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'socials' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-xl font-bold">روابط التواصل الاجتماعي ومعلومات المتجر</h2>
                  <p className="text-sm text-[#5C5E64]">
                    كل تعديل هنا ينعكس فوراً في أسفل صفحة باهي بوتيك (إنستغرام، واتساب، الهاتف، فيسبوك،
                    تيك توك...).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleSaveSocials}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#141518] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#272930]"
                >
                  <Save className="h-4 w-4" />
                  <span>حفظ روابط التواصل</span>
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3">
                {localSocials.map((soc) => (
                  <div
                    key={soc.id}
                    className="rounded-xl bg-white border border-black/8 p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-center"
                  >
                    <div className="md:col-span-2 flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={soc.active}
                        onChange={(e) =>
                          setLocalSocials((prev) =>
                            prev.map((s) =>
                              s.id === soc.id ? { ...s, active: e.target.checked } : s
                            )
                          )
                        }
                      />
                      <input
                        type="text"
                        value={soc.label}
                        onChange={(e) =>
                          setLocalSocials((prev) =>
                            prev.map((s) =>
                              s.id === soc.id ? { ...s, label: e.target.value } : s
                            )
                          )
                        }
                        className="w-full h-9 rounded-md border border-black/14 px-2.5 text-xs font-bold"
                      />
                    </div>

                    <div className="md:col-span-4">
                      <input
                        type="text"
                        value={soc.value}
                        onChange={(e) =>
                          setLocalSocials((prev) =>
                            prev.map((s) =>
                              s.id === soc.id ? { ...s, value: e.target.value } : s
                            )
                          )
                        }
                        placeholder="الاسم أو الرقم الظاهر للزبون"
                        className="w-full h-9 rounded-md border border-black/14 px-2.5 text-xs font-mono-num"
                      />
                    </div>

                    <div className="md:col-span-5">
                      <input
                        type="text"
                        dir="ltr"
                        value={soc.url}
                        onChange={(e) =>
                          setLocalSocials((prev) =>
                            prev.map((s) => (s.id === soc.id ? { ...s, url: e.target.value } : s))
                          )
                        }
                        placeholder="https://..."
                        className="w-full h-9 rounded-md border border-black/14 px-2.5 text-xs font-mono-num text-left"
                      />
                    </div>

                    <div className="md:col-span-1 flex justify-end">
                      <button
                        type="button"
                        onClick={() =>
                          setLocalSocials((prev) => prev.filter((s) => s.id !== soc.id))
                        }
                        className="p-2 text-[#8A2E2E] hover:bg-[#8A2E2E]/10 rounded-lg"
                        aria-label="حذف"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="rounded-xl bg-white border border-black/8 p-5 space-y-3">
                <h3 className="text-sm font-bold">إضافة منصة تواصل جديدة</h3>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <select
                    value={newSocialPlatform}
                    onChange={(e) => setNewSocialPlatform(e.target.value as SocialPlatform)}
                    className="h-10 rounded-lg border border-black/14 px-3 text-xs"
                  >
                    <option value="instagram">إنستغرام</option>
                    <option value="whatsapp">واتساب</option>
                    <option value="phone">هاتف</option>
                    <option value="facebook">فيسبوك</option>
                    <option value="tiktok">تيك توك</option>
                    <option value="telegram">تيليغرام</option>
                    <option value="email">بريد إلكتروني</option>
                    <option value="address">عنوان المحل</option>
                  </select>
                  <input
                    type="text"
                    value={newSocialLabel}
                    onChange={(e) => setNewSocialLabel(e.target.value)}
                    placeholder="التسمية (مثال: تيليغرام)"
                    className="h-10 rounded-lg border border-black/14 px-3 text-xs"
                  />
                  <input
                    type="text"
                    value={newSocialValue}
                    onChange={(e) => setNewSocialValue(e.target.value)}
                    placeholder="المعرف أو الرقم"
                    className="h-10 rounded-lg border border-black/14 px-3 text-xs"
                  />
                  <input
                    type="text"
                    dir="ltr"
                    value={newSocialUrl}
                    onChange={(e) => setNewSocialUrl(e.target.value)}
                    placeholder="الرابط (https://...)"
                    className="h-10 rounded-lg border border-black/14 px-3 text-xs text-left"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleAddSocial}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-black/15 bg-white px-4 py-2 text-xs font-semibold hover:bg-[#F6F6F4]"
                >
                  <Plus className="h-4 w-4" />
                  <span>إضافة للقائمة (اضغط حفظ بعد الإضافة)</span>
                </button>
              </div>
            </div>
          )}

          {activeTab === 'migration' && (
            <div className="space-y-6">
              <div className="rounded-2xl bg-white border border-black/10 p-6 space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <h2 className="text-xl font-bold flex items-center gap-2">
                      <Database className="h-5 w-5 text-[#946B3B]" />
                      <span>ترحيل البيانات من data/store.json إلى Firebase</span>
                    </h2>
                    <p className="text-sm text-[#5C5E64]">
                      يتم جلب نسخة البيانات الأصلية المحفوظة في الخادم عبر رمز مصادقة Firebase Admin SDK،
                      ثم نسخ جميع المنتجات، الطلبات، المكاتب، 69 ولاية، التعريفات، وقنوات التواصل إلى
                      Cloud Firestore مع التحقق من عدد السجلات.
                    </p>
                  </div>

                  {storeSettings?.migrationCompleted && (
                    <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#F2F7F4] border border-[#1E6F4E]/25 px-3 py-1.5 text-xs font-semibold text-[#1E6F4E]">
                      <CheckCircle2 className="h-4 w-4" />
                      <span>تم الترحيل سابقاً</span>
                    </span>
                  )}
                </div>

                {storeSettings?.migrationCompleted && (
                  <div className="rounded-xl bg-[#FAF9F7] border border-black/8 p-4 text-xs space-y-1.5">
                    <p className="font-bold text-[#141518]">
                      آخر ترحيل مكتمل:{' '}
                      <span className="font-mono-num" dir="ltr">
                        {storeSettings.migratedAt || '—'}
                      </span>
                    </p>
                    {storeSettings.migrationCounts && (
                      <p className="text-[#5C5E64] font-mono-num">
                        المنتجات: {storeSettings.migrationCounts.products} · الطلبات:{' '}
                        {storeSettings.migrationCounts.orders} · المكاتب:{' '}
                        {storeSettings.migrationCounts.offices} · الولايات:{' '}
                        {storeSettings.migrationCounts.wilayas} · التواصل:{' '}
                        {storeSettings.migrationCounts.socials}
                      </p>
                    )}
                  </div>
                )}

                <label className="flex items-center gap-2.5 text-sm font-medium text-[#141518] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={migrateImagesToStorage}
                    onChange={(e) => setMigrateImagesToStorage(e.target.checked)}
                  />
                  <span>رفع صور المنتجات الحالية تلقائياً إلى Firebase Storage وتحديث روابطها</span>
                </label>

                {migrationError && (
                  <div className="rounded-xl bg-[#FDF2F2] border border-[#C53030]/25 px-4 py-3 text-xs font-semibold text-[#9B1C1C]">
                    {migrationError}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={migrating}
                    onClick={handleRunMigration}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#141518] px-5 py-3 text-xs font-semibold text-white hover:bg-[#272930] disabled:opacity-60 cursor-pointer"
                  >
                    <Database className="h-4 w-4" />
                    <span>
                      {migrating
                        ? migrationProgress || 'جاري الترحيل والتحقق من السجلات...'
                        : 'بدء الترحيل والنسخ إلى Cloud Firestore'}
                    </span>
                  </button>
                  <span className="text-xs text-[#64676E]">
                    ملاحظة: يظل الملف الأصلي data/store.json والنسخة الاحتياطية data/store.backup.json
                    محفوظَين بأمان.
                  </span>
                </div>

                {migrationReport && (
                  <div className="space-y-4 pt-4 border-t border-black/8">
                    <div className="flex items-center gap-2 text-sm font-bold text-[#1E6F4E]">
                      <CheckCircle2 className="h-5 w-5" />
                      <span>
                        اكتمل الترحيل بنجاح — تم رفع {migrationReport.imagesMigrated} صورة إلى Storage
                      </span>
                    </div>

                    <div className="overflow-x-auto border border-black/10 rounded-xl">
                      <table className="w-full text-xs text-right border-collapse">
                        <thead className="bg-[#FAF9F7] border-b border-black/10 text-[#64676E]">
                          <tr>
                            <th className="py-2.5 px-4 font-semibold">المجموعة (Collection)</th>
                            <th className="py-2.5 px-4 font-semibold">العدد في store.json</th>
                            <th className="py-2.5 px-4 font-semibold">العدد المؤكد في Firestore</th>
                            <th className="py-2.5 px-4 font-semibold">المطابقة</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-black/6 font-mono-num">
                          {(
                            [
                              ['products (القطع)', 'products'],
                              ['orders (الطلبات)', 'orders'],
                              ['deliveryOffices (مكاتب التوصيل)', 'offices'],
                              ['wilayas (الولايات)', 'wilayas'],
                              ['municipalityOverrides (تخصيص البلديات)', 'municipalityOverrides'],
                              ['socials (التواصل)', 'socials'],
                            ] as const
                          ).map(([label, key]) => {
                            const src = migrationReport.sourceCounts[key];
                            const dst = migrationReport.verifiedCounts[key];
                            const ok = dst >= src;
                            return (
                              <tr key={key}>
                                <td className="py-2.5 px-4 font-sans font-semibold">{label}</td>
                                <td className="py-2.5 px-4">{src}</td>
                                <td className="py-2.5 px-4 font-bold">{dst}</td>
                                <td className="py-2.5 px-4">
                                  <span
                                    className={
                                      ok ? 'text-[#1E6F4E] font-bold' : 'text-[#9B1C1C] font-bold'
                                    }
                                  >
                                    {ok ? 'متطابق ✓' : 'ناقص ✗'}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {migrationReport.storageWarnings.length > 0 && (
                      <div className="rounded-xl bg-[#FDF8F1] border border-[#D2A773] p-4 text-xs space-y-1 text-[#7A5326]">
                        <p className="font-bold">
                          تنبيه Firebase Storage (تم الإبقاء على الروابط الأصلية للصور التالية):
                        </p>
                        {migrationReport.storageWarnings.map((w, idx) => (
                          <p key={idx} dir="ltr" className="font-mono-num">
                            {w}
                          </p>
                        ))}
                        <p className="pt-1">
                          لنشر قواعد التخزين والسماح برفع الصور من لوحة التحكم، نفّذ الأمر:{' '}
                          <code dir="ltr" className="font-mono-num bg-white px-1.5 py-0.5 rounded">
                            firebase deploy --only storage
                          </code>
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </main>

      {showExportDeleteConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4">
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md rounded-2xl bg-white border border-black/10 p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="h-10 w-10 rounded-full bg-[#FDF2F2] text-[#8A2E2E] flex items-center justify-center shrink-0">
                <FileDown className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-[#141518]">
                  حفظ جميع الطلبات PDF وحذفها؟
                </h3>
                <p className="text-xs sm:text-sm text-[#4A4C52] leading-relaxed">
                  سيتم أولاً تنزيل ملف PDF يحتوي على جميع الطلبات الحالية ({orders.length} طلب)،
                  وبعد نجاح الحفظ مباشرة سيتم حذفها نهائياً من لوحة الطلبات.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-2">
              <button
                type="button"
                disabled={exportingPdf}
                onClick={handleExportAndClearOrders}
                className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#8A2E2E] text-white text-xs font-semibold hover:bg-[#722424] disabled:opacity-60 cursor-pointer"
              >
                <FileDown className="h-4 w-4" />
                <span>{exportingPdf ? 'جاري التنفيذ...' : 'نعم، حفظ وحذف'}</span>
              </button>
              <button
                type="button"
                disabled={exportingPdf}
                onClick={() => setShowExportDeleteConfirm(false)}
                className="min-h-[42px] inline-flex items-center justify-center rounded-lg border border-black/14 bg-white text-[#141518] text-xs font-semibold hover:bg-[#F6F6F4] disabled:opacity-60 cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
