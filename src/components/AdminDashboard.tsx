import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  FileDown,
  ImagePlus,
  Link2,
  LogOut,
  MapPin,
  Package,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Send,
  Share2,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { useFirebase } from '../context/FirebaseContext';
import { invalidatePublicStoreSettingsCache } from '../services/firebasePublic';
import {
  deleteOrdersFromFirestore,
  deleteProductFromFirestore,
  fetchAdminDeliveryBundleFromFirestore,
  fetchAdminProductsFromFirestore,
  fetchAdminSocialsFromFirestore,
  saveDeliveryConfigToFirestore,
  saveOrderEcotrackInfoInFirestore,
  saveProductToFirestore,
  saveSocialsToFirestore,
  subscribeAdminOrders,
  updateOrderStatusInFirestore,
} from '../services/firebaseStore';
import type {
  DeliveryOffice,
  MunicipalityOverride,
  Order,
  OrderStatus,
  Product,
  SizeKey,
  SocialChannel,
  SocialPlatform,
  WilayaData,
  WilayaRegion,
} from '../types/store';
import { SIZES } from '../types/store';
import { optimizeImageUrl } from '../utils/cloudinary';
import {
  formatDzd,
  getTotalProductStock,
  getWilayaDeliveryAvailability,
  normalizeOfficeRate,
} from '../utils/delivery';
import { PWAInstallButton } from './PWAInstallButton';

interface AdminDashboardProps {
  products: Product[];
  offices: DeliveryOffice[];
  wilayas: WilayaData[];
  municipalityOverrides: MunicipalityOverride[];
  socials: SocialChannel[];
  onClose: () => void;
}

const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  new: 'طلب جديد',
  confirmed: 'مؤكد',
  shipping: 'قيد التوصيل',
  delivered: 'تم التسليم',
  rejected: 'مرفوض',
  cancelled: 'ملغى',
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

function createEmptySizeStock(): Record<SizeKey, number> {
  return { S: 0, M: 0, L: 0, XL: 0, XXL: 0 };
}

function getColorRowStock(
  colorStocks: Record<string, Record<SizeKey, number>> | undefined,
  color: string
): Record<SizeKey, number> {
  if (!colorStocks) return createEmptySizeStock();
  const trimmed = color.trim();
  const collapsed = trimmed.replace(/\s+/g, ' ');
  const noSpace = trimmed.replace(/\s+/g, '');
  const found =
    color in colorStocks
      ? colorStocks[color]
      : Object.entries(colorStocks).find(([k]) => k.trim() === trimmed)?.[1] ??
        Object.entries(colorStocks).find(([k]) => k.replace(/\s+/g, ' ').trim() === collapsed)?.[1] ??
        Object.entries(colorStocks).find(([k]) => k.replace(/\s+/g, '') === noSpace)?.[1];
  return {
    S: Math.max(0, Math.round(Number(found?.S ?? 0))),
    M: Math.max(0, Math.round(Number(found?.M ?? 0))),
    L: Math.max(0, Math.round(Number(found?.L ?? 0))),
    XL: Math.max(0, Math.round(Number(found?.XL ?? 0))),
    XXL: Math.max(0, Math.round(Number(found?.XXL ?? 0))),
  };
}

function sumColorStocksMap(
  colors: string[],
  colorStocks?: Record<string, Record<SizeKey, number>>
): Record<SizeKey, number> {
  const total = createEmptySizeStock();
  if (!colorStocks) return total;
  for (const clr of colors) {
    const row = getColorRowStock(colorStocks, clr);
    for (const s of SIZES) {
      total[s] += row[s];
    }
  }
  return total;
}

function findMainMunicipalityName(wilaya: WilayaData | undefined): string {
  if (!wilaya || !Array.isArray(wilaya.municipalities) || wilaya.municipalities.length === 0) {
    return '';
  }
  const cleanWilayaName = wilaya.nameAr.trim();
  const exactMatch = wilaya.municipalities.find((m) => m.trim() === cleanWilayaName);
  return (exactMatch || wilaya.municipalities[0] || '').trim();
}

function hydrateMainMuniDeskOverrides(
  wilayasList: WilayaData[],
  officesList: DeliveryOffice[],
  overridesList: MunicipalityOverride[]
): { overrides: MunicipalityOverride[]; changed: boolean } {
  const officeIds = officesList.length > 0 ? officesList.map((o) => o.id) : ['worldexpress'];
  const nextOverrides = [...overridesList];
  let changed = false;

  for (const w of wilayasList) {
    const mainMuni = findMainMunicipalityName(w);
    if (!mainMuni) continue;

    for (const officeId of officeIds) {
      const rate = w.rates?.[officeId];
      const deskEnabled = Boolean(
        rate && rate.available !== false && rate.deskAvailable !== false && rate.deskPrice > 0
      );
      if (!deskEnabled) continue;

      const hasAnyDeskInWilaya = nextOverrides.some(
        (o) => o.wilayaCode === w.code && o.officeId === officeId && o.deskPrice > 0
      );
      if (hasAnyDeskInWilaya) continue;

      const baseDesk = Math.max(0, Math.round(rate!.deskPrice));
      const baseHome =
        rate && rate.available !== false && rate.homeAvailable !== false && rate.homePrice > 0
          ? Math.max(0, Math.round(rate.homePrice))
          : 0;

      const existingMainIdx = nextOverrides.findIndex(
        (o) =>
          o.wilayaCode === w.code &&
          o.officeId === officeId &&
          o.municipalityName.trim() === mainMuni
      );

      if (existingMainIdx >= 0) {
        nextOverrides[existingMainIdx] = {
          ...nextOverrides[existingMainIdx],
          deskPrice: baseDesk,
        };
      } else {
        nextOverrides.unshift({
          id: `ovr-${w.code}-${officeId}-main-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          wilayaCode: w.code,
          municipalityName: mainMuni,
          officeId,
          homePrice: baseHome,
          deskPrice: baseDesk,
        });
      }
      changed = true;
    }
  }

  return { overrides: nextOverrides, changed };
}

export function AdminDashboard({
  products,
  offices,
  wilayas,
  municipalityOverrides,
  socials,
  onClose,
}: AdminDashboardProps) {
  const {
    user,
    authReady,
    isAdmin,
    authError,
    signInWithGoogle,
    signOutUser,
    getAuthToken,
  } = useFirebase();

  const [orders, setOrders] = useState<Order[]>([]);
  const [activeTab, setActiveTab] = useState<
    'orders' | 'products' | 'delivery' | 'socials'
  >('orders');
  const [errorBanner, setErrorBanner] = useState('');

  // Orders state
  const [orderFilter, setOrderFilter] = useState<OrderStatus | 'all'>('all');
  const [orderLimit, setOrderLimit] = useState(30);
  const [updatingOrderId, setUpdatingOrderId] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [showExportDeleteConfirm, setShowExportDeleteConfirm] = useState(false);
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [ordersToDeleteConfirm, setOrdersToDeleteConfirm] = useState<Order[] | null>(null);
  const [deletingOrders, setDeletingOrders] = useState(false);

  // Ecotrack integration state
  const [ecotrackBusyOrderId, setEcotrackBusyOrderId] = useState<string | null>(null);
  const [ecotrackCheck, setEcotrackCheck] = useState<{
    loading: boolean;
    configured?: boolean;
    valid?: boolean;
    wilayasCount?: number;
    message?: string;
  }>({ loading: false });
  const [ecotrackAutoSendOnConfirm, setEcotrackAutoSendOnConfirm] = useState<boolean>(() => {
    try {
      return localStorage.getItem('bahi_ecotrack_auto_confirm') === '1';
    } catch {
      return false;
    }
  });
  const [communeResolver, setCommuneResolver] = useState<{
    order: Order;
    communes: string[];
    selectedCommune: string;
  } | null>(null);

  const [productsNotice, setProductsNotice] = useState('');
  const [productsLoaded, setProductsLoaded] = useState(false);
  const [loadingProducts, setLoadingProducts] = useState(false);

  // Products state
  const [localProducts, setLocalProducts] = useState<Product[]>(products);
  const [newProductId, setNewProductId] = useState(() => `prod-${Date.now()}`);
  const [newProduct, setNewProduct] = useState({
    name: '',
    category: 'ملابس رجالية',
    price: 5500,
    description: '',
    image: '',
    galleryImages: [] as string[],
    colors: [] as string[],
    colorStocks: {} as Record<string, Record<SizeKey, number>>,
    stock: { S: 5, M: 8, L: 8, XL: 4, XXL: 3 } as Record<SizeKey, number>,
    published: true,
  });
  const [newGalleryUrlInput, setNewGalleryUrlInput] = useState('');
  const [editGalleryUrlInputs, setEditGalleryUrlInputs] = useState<Record<string, string>>({});
  const [savedProductId, setSavedProductId] = useState<string | null>(null);
  const [newColorInput, setNewColorInput] = useState('');
  const [editColorInputs, setEditColorInputs] = useState<Record<string, string>>({});
  const [showNewProductForm, setShowNewProductForm] = useState(false);

  // Delivery state
  const [localOffices, setLocalOffices] = useState<DeliveryOffice[]>(offices);
  const [localWilayas, setLocalWilayas] = useState<WilayaData[]>(wilayas);
  const [localOverrides, setLocalOverrides] =
    useState<MunicipalityOverride[]>(municipalityOverrides);
  const [persistedOverrideIds, setPersistedOverrideIds] = useState<string[]>(() =>
    municipalityOverrides.map((o) => o.id)
  );
  const [persistedOfficeIds, setPersistedOfficeIds] = useState<string[]>(() =>
    offices.map((o) => o.id)
  );
  const [selectedOfficeId, setSelectedOfficeId] = useState<string>(
    () => offices[0]?.id || 'worldexpress'
  );
  const [wilayaSearch, setWilayaSearch] = useState('');
  const [regionFilter, setRegionFilter] = useState<WilayaRegion | 'all'>('all');
  const [newOfficeName, setNewOfficeName] = useState('');
  const [newOfficeCustomOnly, setNewOfficeCustomOnly] = useState(false);

  // Municipality manager state
  const [muniWilayaCode, setMuniWilayaCode] = useState('16');
  const [deskMuniName, setDeskMuniName] = useState('');
  const [deskMuniPrice, setDeskMuniPrice] = useState('400');
  const [unifiedHomeDraft, setUnifiedHomeDraft] = useState('');
  const [customHomeMuniName, setCustomHomeMuniName] = useState('');
  const [customHomePrice, setCustomHomePrice] = useState('700');
  const [muniOverrideDrafts, setMuniOverrideDrafts] = useState<Record<string, string>>({});
  const [wilayaRateDrafts, setWilayaRateDrafts] = useState<Record<string, string>>({});
  const [deliveryDirty, setDeliveryDirty] = useState(false);

  const [deliveryLoaded, setDeliveryLoaded] = useState(false);
  const [loadingDelivery, setLoadingDelivery] = useState(false);
  const [savingDelivery, setSavingDelivery] = useState(false);
  const [deliveryNotice, setDeliveryNotice] = useState('');

  // Socials state
  const [localSocials, setLocalSocials] = useState<SocialChannel[]>(socials);
  const [persistedSocialIds, setPersistedSocialIds] = useState<string[]>(() =>
    socials.map((s) => s.id)
  );
  const [socialsLoaded, setSocialsLoaded] = useState(false);
  const [loadingSocials, setLoadingSocials] = useState(false);
  const [savingSocials, setSavingSocials] = useState(false);
  const [socialsNotice, setSocialsNotice] = useState('');
  const [newSocialPlatform, setNewSocialPlatform] = useState<SocialPlatform>('telegram');
  const [newSocialLabel, setNewSocialLabel] = useState('');
  const [newSocialValue, setNewSocialValue] = useState('');
  const [newSocialUrl, setNewSocialUrl] = useState('');

  useEffect(() => {
    if (productsLoaded) return;
    setLocalProducts(products);
  }, [products, productsLoaded]);

  useEffect(() => {
    if (deliveryLoaded) return;
    setLocalOffices(offices);
    if (offices.length > 0 && !offices.some((o) => o.id === selectedOfficeId)) {
      setSelectedOfficeId(offices[0].id);
    }
  }, [offices, selectedOfficeId, deliveryLoaded]);

  useEffect(() => {
    if (deliveryLoaded) return;
    setLocalWilayas(wilayas);
  }, [wilayas, deliveryLoaded]);

  useEffect(() => {
    if (deliveryLoaded) return;
    setLocalOverrides(municipalityOverrides);
  }, [municipalityOverrides, deliveryLoaded]);

  useEffect(() => {
    if (socialsLoaded) return;
    setLocalSocials(socials);
  }, [socials, socialsLoaded]);

  // Attach bounded live listener for Orders independently so loading older orders doesn't re-read products
  useEffect(() => {
    if (!authReady || !isAdmin) {
      return;
    }

    const unsubOrders = subscribeAdminOrders(
      (list) => {
        setOrders(list);
        setSelectedOrderIds((prev) =>
          prev.filter((id) => list.some((ord) => ord.id === id))
        );
        setErrorBanner('');
      },
      () => setErrorBanner('تعذر تحميل الطلبات من قاعدة البيانات، تأكد من اتصال الإنترنت'),
      orderLimit
    );

    return () => {
      unsubOrders();
    };
  }, [authReady, isAdmin, orderLimit]);

  // Verify Ecotrack status once per admin session
  useEffect(() => {
    if (!authReady || !isAdmin) {
      return;
    }

    let active = true;
    getAuthToken()
      .then(async (token) => {
        if (!token || !active) return;
        let res = await fetch('/api/ecotrack', {
          headers: { Authorization: `Bearer ${token}` },
        });
        let ct = res.headers.get('content-type') || '';
        if (!ct.includes('application/json')) {
          res = await fetch('/api/ecotrack/status', {
            headers: { Authorization: `Bearer ${token}` },
          });
          ct = res.headers.get('content-type') || '';
        }
        if (!ct.includes('application/json') || !active) return;
        const data = (await res.json()) as {
          configured?: boolean;
          verified?: boolean;
          wilayasCount?: number;
        };
        if (active) {
          setEcotrackCheck((prev) => ({
            ...prev,
            configured: Boolean(data.configured),
            ...(typeof data.verified === 'boolean' ? { valid: data.verified } : {}),
            ...(typeof data.wilayasCount === 'number' ? { wilayasCount: data.wilayasCount } : {}),
          }));
        }
      })
      .catch(() => {
        // Ignore silent status check
      });

    return () => {
      active = false;
    };
  }, [authReady, isAdmin, getAuthToken]);

  // Lazy-load Products once ONLY when opening the Products tab (saves live listener & reads when viewing Orders)
  useEffect(() => {
    if (!authReady || !isAdmin || activeTab !== 'products' || productsLoaded) {
      return;
    }
    let active = true;
    setLoadingProducts(true);
    fetchAdminProductsFromFirestore()
      .then((list) => {
        if (!active) return;
        setLocalProducts(list);
        setProductsLoaded(true);
      })
      .catch(() => {
        if (active) {
          setErrorBanner('تعذر تحميل المنتجات من قاعدة البيانات');
        }
      })
      .finally(() => {
        if (active) setLoadingProducts(false);
      });
    return () => {
      active = false;
    };
  }, [authReady, isAdmin, activeTab, productsLoaded]);

  // Lazy-load Delivery settings & compact 69-wilaya bundle ONLY when opening the Delivery tab
  useEffect(() => {
    if (!authReady || !isAdmin || activeTab !== 'delivery' || deliveryLoaded) {
      return;
    }
    let active = true;
    setLoadingDelivery(true);
    fetchAdminDeliveryBundleFromFirestore()
      .then(async (res) => {
        if (!active) return;
        const resolvedOffices = res.offices.length > 0 ? res.offices : localOffices;
        if (res.offices.length > 0) {
          setLocalOffices(res.offices);
          setPersistedOfficeIds(res.offices.map((o) => o.id));
          setSelectedOfficeId((curr) =>
            res.offices.some((o) => o.id === curr) ? curr : res.offices[0].id
          );
        }
        let resolvedWilayas = res.wilayas;
        if (resolvedWilayas.length === 0) {
          const { buildInitialWilayas } = await import('../data/algeriaWilayas');
          if (!active) return;
          resolvedWilayas = buildInitialWilayas();
        }
        setLocalWilayas(resolvedWilayas);
        const hydrated = hydrateMainMuniDeskOverrides(
          resolvedWilayas,
          resolvedOffices,
          res.municipalityOverrides
        );
        setLocalOverrides(hydrated.overrides);
        setPersistedOverrideIds(res.municipalityOverrides.map((o) => o.id));
        setWilayaRateDrafts({});
        setDeliveryDirty(hydrated.changed);
        setDeliveryLoaded(true);
      })
      .catch(async () => {
        try {
          const { buildInitialWilayas } = await import('../data/algeriaWilayas');
          if (active) {
            setLocalWilayas(buildInitialWilayas());
          }
        } catch {
          // Ignore fallback error
        }
        if (active) {
          setErrorBanner('تعذر تحميل إعدادات التوصيل من قاعدة البيانات');
        }
      })
      .finally(() => {
        if (active) setLoadingDelivery(false);
      });
    return () => {
      active = false;
    };
  }, [authReady, isAdmin, activeTab, deliveryLoaded]);

  // Lazy-load Socials ONLY when opening the Socials tab
  useEffect(() => {
    if (!authReady || !isAdmin || activeTab !== 'socials' || socialsLoaded) {
      return;
    }
    let active = true;
    setLoadingSocials(true);
    fetchAdminSocialsFromFirestore()
      .then((list) => {
        if (!active) return;
        if (list.length > 0) {
          setLocalSocials(list);
          setPersistedSocialIds(list.map((s) => s.id));
        }
        setSocialsLoaded(true);
      })
      .catch(() => {
        if (active) {
          setErrorBanner('تعذر تحميل روابط التواصل من قاعدة البيانات');
        }
      })
      .finally(() => {
        if (active) setLoadingSocials(false);
      });
    return () => {
      active = false;
    };
  }, [authReady, isAdmin, activeTab, socialsLoaded]);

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

  const toggleEcotrackAutoSend = (enabled: boolean) => {
    setEcotrackAutoSendOnConfirm(enabled);
    try {
      localStorage.setItem('bahi_ecotrack_auto_confirm', enabled ? '1' : '0');
    } catch {
      // Ignore storage failures
    }
  };

  const handleVerifyEcotrackConnection = async () => {
    setEcotrackCheck({ loading: true });
    setErrorBanner('');
    try {
      const token = await getAuthToken();
      if (!token) {
        throw new Error('يرجى إعادة تسجيل الدخول بحساب الإدارة');
      }
      let res = await fetch('/api/ecotrack', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action: 'verify' }),
      });
      let ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) {
        res = await fetch('/api/ecotrack/status', {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });
        ct = res.headers.get('content-type') || '';
      }
      if (!ct.includes('application/json')) {
        throw new Error(
          `خدمة Ecotrack غير متاحة على هذا الخادم (HTTP ${res.status}) — تأكد من فتح اللوحة من رابط Vercel المحدّث.`
        );
      }
      const data = (await res.json()) as {
        configured?: boolean;
        valid?: boolean;
        verified?: boolean;
        wilayasCount?: number;
        message?: string;
        error?: string;
      };
      setEcotrackCheck({
        loading: false,
        configured: data.configured ?? false,
        valid: Boolean(data.valid ?? data.verified),
        wilayasCount: data.wilayasCount,
        message: data.error || data.message,
      });
    } catch (err) {
      setEcotrackCheck({
        loading: false,
        configured: false,
        valid: false,
        message: err instanceof Error ? err.message : 'تعذر التحقق من Ecotrack',
      });
    }
  };

  const handleSendOrderToEcotrack = async (ord: Order, overrideCommune?: string) => {
    setEcotrackBusyOrderId(ord.id);
    setErrorBanner('');
    try {
      const token = await getAuthToken();
      if (!token) {
        throw new Error('يرجى إعادة تسجيل الدخول بحساب الإدارة');
      }
      let res = await fetch('/api/ecotrack', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: 'create',
          overrideCommune,
          order: {
            orderNumber: ord.orderNumber,
            customerName: ord.customerName,
            customerPhone: ord.customerPhone,
            wilayaCode: ord.wilayaCode,
            wilayaName: ord.wilayaName,
            municipality: ord.municipality,
            deliveryType: ord.deliveryType,
            addressNote: ord.addressNote,
            total: ord.total,
            items: ord.items.map((it) => ({
              productName: it.productName,
              size: it.size,
              color: it.color,
              quantity: it.quantity,
            })),
          },
        }),
      });
      let ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) {
        const totalQty = ord.items.reduce(
          (sum, it) => sum + Math.max(1, Math.round(Number(it.quantity || 1))),
          0
        );
        const productSummary = ord.items
          .slice(0, 10)
          .map(
            (it) =>
              `${it.productName} (${it.size}${it.color ? ` ${it.color}` : ''}) x${Math.max(1, it.quantity)}`
          )
          .join(' + ')
          .slice(0, 250);
        const communeName = (overrideCommune || ord.municipality || '').trim();
        res = await fetch('/api/ecotrack/create', {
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
            commune: communeName,
            address: ord.addressNote ? `${communeName} - ${ord.addressNote}` : communeName,
            amount: ord.total,
            productSummary: productSummary || 'ملابس رجالية - باهي بوتيك',
            quantity: Math.max(1, totalQty),
            deliveryType: ord.deliveryType,
            remark: ord.addressNote || '',
          }),
        });
        ct = res.headers.get('content-type') || '';
      }
      if (!ct.includes('application/json')) {
        throw new Error(
          `خدمة Ecotrack غير متاحة على هذا الخادم (HTTP ${res.status}) — تأكد من فتح اللوحة من رابط Vercel المحدّث.`
        );
      }
      const data = (await res.json()) as {
        ok?: boolean;
        tracking?: string;
        ecotrackStatus?: string;
        needsCommuneSelection?: boolean;
        availableCommunes?: string[];
        error?: string;
      };

      if (res.status === 422 && data.needsCommuneSelection && Array.isArray(data.availableCommunes)) {
        setCommuneResolver({
          order: ord,
          communes: data.availableCommunes,
          selectedCommune: data.availableCommunes[0] || '',
        });
        return;
      }

      if (!res.ok || !data.tracking) {
        throw new Error(data.error || 'تعذر إرسال الطلب إلى Ecotrack');
      }

      await saveOrderEcotrackInfoInFirestore({
        orderId: ord.id,
        ecotrackTracking: data.tracking,
        ecotrackStatus: data.ecotrackStatus || 'تم الإنشاء في Ecotrack',
        ecotrackSentAt: new Date().toISOString(),
      });
      setCommuneResolver(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'تعذر إرسال الطلب إلى Ecotrack');
    } finally {
      setEcotrackBusyOrderId(null);
    }
  };

  const handleTrackEcotrackOrder = async (ord: Order) => {
    if (!ord.ecotrackTracking) return;
    setEcotrackBusyOrderId(ord.id);
    setErrorBanner('');
    try {
      const token = await getAuthToken();
      if (!token) {
        throw new Error('يرجى إعادة تسجيل الدخول بحساب الإدارة');
      }
      const res = await fetch('/api/ecotrack', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: 'track',
          tracking: ord.ecotrackTracking,
        }),
      });
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) {
        throw new Error('تعذر الاتصال بخدمة التتبع على الخادم');
      }
      const data = (await res.json()) as { ecotrackStatus?: string; error?: string };
      if (!res.ok || !data.ecotrackStatus) {
        throw new Error(data.error || 'تعذر تحديث حالة الطرد من Ecotrack');
      }
      await saveOrderEcotrackInfoInFirestore({
        orderId: ord.id,
        ecotrackTracking: ord.ecotrackTracking,
        ecotrackStatus: data.ecotrackStatus,
      });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'تعذر تحديث التتبع');
    } finally {
      setEcotrackBusyOrderId(null);
    }
  };

  const handleDownloadEcotrackLabel = async (ord: Order) => {
    if (!ord.ecotrackTracking) return;
    setEcotrackBusyOrderId(ord.id);
    setErrorBanner('');
    try {
      const token = await getAuthToken();
      if (!token) {
        throw new Error('يرجى إعادة تسجيل الدخول بحساب الإدارة');
      }
      const res = await fetch('/api/ecotrack', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: 'label',
          tracking: ord.ecotrackTracking,
        }),
      });
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) {
        throw new Error('تعذر تحميل البوليصة من الخادم');
      }
      const data = (await res.json()) as {
        base64?: string;
        contentType?: string;
        downloadUrl?: string;
        filename?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'تعذر تحميل البوليصة');
      }
      const filename = data.filename || `bordereau-${ord.ecotrackTracking}.pdf`;
      if (data.base64) {
        const binary = atob(data.base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i);
        }
        const blob = new Blob([bytes], { type: data.contentType || 'application/pdf' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else if (data.downloadUrl) {
        const link = document.createElement('a');
        link.href = data.downloadUrl;
        link.download = filename;
        link.rel = 'noopener noreferrer';
        document.body.appendChild(link);
        link.click();
        link.remove();
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'تعذر تحميل بوليصة الشحن');
    } finally {
      setEcotrackBusyOrderId(null);
    }
  };

  const handleValidateEcotrackOrder = async (ord: Order) => {
    if (!ord.ecotrackTracking) return;
    setEcotrackBusyOrderId(ord.id);
    setErrorBanner('');
    try {
      const token = await getAuthToken();
      if (!token) {
        throw new Error('يرجى إعادة تسجيل الدخول بحساب الإدارة');
      }
      const res = await fetch('/api/ecotrack', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: 'validate',
          tracking: ord.ecotrackTracking,
          askCollection: true,
        }),
      });
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) {
        throw new Error('تعذر الاتصال بخدمة الشحن على الخادم');
      }
      const data = (await res.json()) as { ecotrackStatus?: string; error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'تعذر تأكيد شحن الطرد في Ecotrack');
      }
      await saveOrderEcotrackInfoInFirestore({
        orderId: ord.id,
        ecotrackTracking: ord.ecotrackTracking,
        ecotrackStatus: data.ecotrackStatus || 'جاهز للشحن (Prêt à expédier)',
      });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'تعذر تأكيد الشحن');
    } finally {
      setEcotrackBusyOrderId(null);
    }
  };

  const handleOrderStatusChange = async (orderId: string, status: OrderStatus) => {
    setUpdatingOrderId(orderId);
    setErrorBanner('');
    try {
      const result = await updateOrderStatusInFirestore(orderId, status);
      if (result.stockDelta !== 'unchanged') {
        setProductsLoaded(false);
      }

      if (status === 'confirmed' && ecotrackAutoSendOnConfirm) {
        const targetOrder = orders.find((o) => o.id === orderId);
        if (targetOrder && !targetOrder.ecotrackTracking) {
          await handleSendOrderToEcotrack(targetOrder);
        }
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
      await exportOrdersToPdf(orders);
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
      setSelectedOrderIds([]);
      setShowExportDeleteConfirm(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر تصدير الطلبات أو حذفها';
      setErrorBanner(msg);
    } finally {
      setExportingPdf(false);
    }
  };

  const toggleOrderSelection = (orderId: string) => {
    setSelectedOrderIds((prev) =>
      prev.includes(orderId) ? prev.filter((id) => id !== orderId) : [...prev, orderId]
    );
  };

  const toggleSelectAllFilteredOrders = () => {
    const filteredIds = filteredOrders.map((o) => o.id);
    if (filteredIds.length === 0) return;
    const allSelected = filteredIds.every((id) => selectedOrderIds.includes(id));
    if (allSelected) {
      setSelectedOrderIds((prev) => prev.filter((id) => !filteredIds.includes(id)));
    } else {
      setSelectedOrderIds((prev) => Array.from(new Set([...prev, ...filteredIds])));
    }
  };

  const handleConfirmDeleteOrders = async () => {
    if (!ordersToDeleteConfirm || ordersToDeleteConfirm.length === 0 || deletingOrders) return;
    setDeletingOrders(true);
    setErrorBanner('');
    try {
      const ids = ordersToDeleteConfirm.map((o) => o.id);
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
        // Ignore mirror error when running offline or statically
      }
      setSelectedOrderIds((prev) => prev.filter((id) => !ids.includes(id)));
      setOrdersToDeleteConfirm(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'تعذر حذف الطلبات المحددة');
    } finally {
      setDeletingOrders(false);
    }
  };

  const hasLegacyBase64Images = useMemo(
    () =>
      localProducts.some(
        (p) =>
          (typeof p.image === 'string' && p.image.startsWith('data:image/')) ||
          (Array.isArray(p.galleryImages) &&
            p.galleryImages.some((g) => typeof g === 'string' && g.startsWith('data:image/')))
      ),
    [localProducts]
  );
  const [clearingLegacyImages, setClearingLegacyImages] = useState(false);

  const handleClearLegacyBase64Images = async () => {
    if (clearingLegacyImages) return;
    const targets = localProducts.filter(
      (p) =>
        (typeof p.image === 'string' && p.image.startsWith('data:image/')) ||
        (Array.isArray(p.galleryImages) &&
          p.galleryImages.some((g) => typeof g === 'string' && g.startsWith('data:image/')))
    );
    if (targets.length === 0) return;

    setClearingLegacyImages(true);
    setErrorBanner('');
    try {
      const cleanedById = new Map<string, Product>();
      for (const prod of targets) {
        const cleaned: Product = {
          ...prod,
          image:
            typeof prod.image === 'string' && prod.image.startsWith('data:image/')
              ? ''
              : prod.image,
          galleryImages: (prod.galleryImages || []).filter(
            (g) => typeof g === 'string' && !g.startsWith('data:image/')
          ),
        };
        const saved = await saveProductToFirestore(cleaned);
        cleanedById.set(saved.id, saved);
      }
      setLocalProducts((prev) => prev.map((p) => cleanedById.get(p.id) || p));
      setProductsNotice('تم مسح جميع صور Base64 القديمة من المنتجات بنجاح.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'تعذر مسح صور Base64 القديمة');
    } finally {
      setClearingLegacyImages(false);
    }
  };

  // Color & Size helpers
  const toggleNewProductColor = (color: string) => {
    const clean = color.trim();
    if (!clean) return;
    setNewProduct((prev) => {
      const exists = prev.colors.includes(clean);
      if (exists) {
        const nextColors = prev.colors.filter((c) => c !== clean);
        const nextColorStocks = { ...prev.colorStocks };
        delete nextColorStocks[clean];
        if (nextColors.length === 0) {
          return {
            ...prev,
            colors: [],
            colorStocks: {},
          };
        }
        return {
          ...prev,
          colors: nextColors,
          colorStocks: nextColorStocks,
          stock: sumColorStocksMap(nextColors, nextColorStocks),
        };
      }

      const nextColors = [...prev.colors, clean];
      const nextColorStocks = { ...prev.colorStocks };
      nextColorStocks[clean] =
        prev.colors.length === 0
          ? {
              S: Math.max(0, Math.round(prev.stock.S ?? 0)),
              M: Math.max(0, Math.round(prev.stock.M ?? 0)),
              L: Math.max(0, Math.round(prev.stock.L ?? 0)),
              XL: Math.max(0, Math.round(prev.stock.XL ?? 0)),
              XXL: Math.max(0, Math.round(prev.stock.XXL ?? 0)),
            }
          : createEmptySizeStock();

      return {
        ...prev,
        colors: nextColors,
        colorStocks: nextColorStocks,
        stock: sumColorStocksMap(nextColors, nextColorStocks),
      };
    });
  };

  const addCustomNewColor = () => {
    const clean = newColorInput.trim();
    if (!clean) return;
    setNewProduct((prev) => {
      if (prev.colors.includes(clean)) return prev;
      const nextColors = [...prev.colors, clean];
      const nextColorStocks = { ...prev.colorStocks };
      nextColorStocks[clean] =
        prev.colors.length === 0
          ? {
              S: Math.max(0, Math.round(prev.stock.S ?? 0)),
              M: Math.max(0, Math.round(prev.stock.M ?? 0)),
              L: Math.max(0, Math.round(prev.stock.L ?? 0)),
              XL: Math.max(0, Math.round(prev.stock.XL ?? 0)),
              XXL: Math.max(0, Math.round(prev.stock.XXL ?? 0)),
            }
          : createEmptySizeStock();
      return {
        ...prev,
        colors: nextColors,
        colorStocks: nextColorStocks,
        stock: sumColorStocksMap(nextColors, nextColorStocks),
      };
    });
    setNewColorInput('');
  };

  const updateNewProductColorSizeStock = (color: string, size: SizeKey, value: number) => {
    const qty = Math.max(0, Math.round(Number(value) || 0));
    setNewProduct((prev) => {
      const nextColorStocks: Record<string, Record<SizeKey, number>> = {};
      for (const clr of prev.colors) {
        nextColorStocks[clr] = getColorRowStock(prev.colorStocks, clr);
      }
      nextColorStocks[color] = {
        ...(nextColorStocks[color] || createEmptySizeStock()),
        [size]: qty,
      };
      return {
        ...prev,
        colorStocks: nextColorStocks,
        stock: sumColorStocksMap(prev.colors, nextColorStocks),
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
        const hasPerColor = Boolean(p.colorStocks && Object.keys(p.colorStocks).length > 0);
        const exists = current.includes(clean);

        if (exists) {
          const nextColors = current.filter((c) => c !== clean);
          if (!hasPerColor) {
            return { ...p, colors: nextColors };
          }
          const nextColorStocks: Record<string, Record<SizeKey, number>> = {};
          for (const clr of nextColors) {
            nextColorStocks[clr] = getColorRowStock(p.colorStocks, clr);
          }
          if (nextColors.length === 0) {
            const copy = { ...p, colors: [] };
            delete copy.colorStocks;
            return copy;
          }
          return {
            ...p,
            colors: nextColors,
            colorStocks: nextColorStocks,
            stock: sumColorStocksMap(nextColors, nextColorStocks),
          };
        }

        const nextColors = [...current, clean];
        if (!hasPerColor) {
          return { ...p, colors: nextColors };
        }
        const nextColorStocks: Record<string, Record<SizeKey, number>> = {};
        for (const clr of current) {
          nextColorStocks[clr] = getColorRowStock(p.colorStocks, clr);
        }
        nextColorStocks[clean] = createEmptySizeStock();
        return {
          ...p,
          colors: nextColors,
          colorStocks: nextColorStocks,
          stock: sumColorStocksMap(nextColors, nextColorStocks),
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
        const hasPerColor = Boolean(p.colorStocks && Object.keys(p.colorStocks).length > 0);
        if (!hasPerColor) {
          return { ...p, colors: nextColors };
        }
        const nextColorStocks: Record<string, Record<SizeKey, number>> = {};
        for (const clr of current) {
          nextColorStocks[clr] = getColorRowStock(p.colorStocks, clr);
        }
        nextColorStocks[clean] = createEmptySizeStock();
        return {
          ...p,
          colors: nextColors,
          colorStocks: nextColorStocks,
          stock: sumColorStocksMap(nextColors, nextColorStocks),
        };
      })
    );
    setEditColorInputs((prev) => ({ ...prev, [productId]: '' }));
  };

  const enableExistingProductColorStocks = (productId: string) => {
    setLocalProducts((prev) =>
      prev.map((p) => {
        if (p.id !== productId) return p;
        const prodColors = (p.colors || []).map((c) => c.trim()).filter(Boolean);
        if (prodColors.length === 0) return p;
        const nextColorStocks: Record<string, Record<SizeKey, number>> = {};
        prodColors.forEach((clr, idx) => {
          if (p.colorStocks && (clr in p.colorStocks || Object.keys(p.colorStocks).some((k) => k.trim() === clr))) {
            nextColorStocks[clr] = getColorRowStock(p.colorStocks, clr);
          } else if (idx === 0) {
            nextColorStocks[clr] = {
              S: Math.max(0, Math.round(p.stock?.S ?? 0)),
              M: Math.max(0, Math.round(p.stock?.M ?? 0)),
              L: Math.max(0, Math.round(p.stock?.L ?? 0)),
              XL: Math.max(0, Math.round(p.stock?.XL ?? 0)),
              XXL: Math.max(0, Math.round(p.stock?.XXL ?? 0)),
            };
          } else {
            nextColorStocks[clr] = createEmptySizeStock();
          }
        });
        return {
          ...p,
          colors: prodColors,
          colorStocks: nextColorStocks,
          stock: sumColorStocksMap(prodColors, nextColorStocks),
        };
      })
    );
  };

  const disableExistingProductColorStocks = (productId: string) => {
    setLocalProducts((prev) =>
      prev.map((p) => {
        if (p.id !== productId) return p;
        const prodColors = (p.colors || []).map((c) => c.trim()).filter(Boolean);
        const mergedStock =
          prodColors.length > 0 && p.colorStocks
            ? sumColorStocksMap(prodColors, p.colorStocks)
            : p.stock;
        const copy: Product = {
          ...p,
          stock: mergedStock,
        };
        delete copy.colorStocks;
        return copy;
      })
    );
  };

  const updateExistingProductColorSizeStock = (
    productId: string,
    color: string,
    size: SizeKey,
    value: number
  ) => {
    const qty = Math.max(0, Math.round(Number(value) || 0));
    setLocalProducts((prev) =>
      prev.map((p) => {
        if (p.id !== productId) return p;
        const prodColors = (p.colors || []).map((c) => c.trim()).filter(Boolean);
        const nextColorStocks: Record<string, Record<SizeKey, number>> = {};
        for (const clr of prodColors) {
          nextColorStocks[clr] = getColorRowStock(p.colorStocks, clr);
        }
        nextColorStocks[color] = {
          ...(nextColorStocks[color] || createEmptySizeStock()),
          [size]: qty,
        };
        return {
          ...p,
          colors: prodColors,
          colorStocks: nextColorStocks,
          stock: sumColorStocksMap(prodColors, nextColorStocks),
        };
      })
    );
  };

  // Products handlers
  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const hasColorStocks = newProduct.colors.length > 0;
      const syncedColorStocks: Record<string, Record<SizeKey, number>> = {};
      if (hasColorStocks) {
        for (const clr of newProduct.colors) {
          syncedColorStocks[clr] = getColorRowStock(newProduct.colorStocks, clr);
        }
      }
      const syncedStock = hasColorStocks
        ? sumColorStocksMap(newProduct.colors, syncedColorStocks)
        : {
            S: Math.max(0, Math.round(newProduct.stock.S ?? 0)),
            M: Math.max(0, Math.round(newProduct.stock.M ?? 0)),
            L: Math.max(0, Math.round(newProduct.stock.L ?? 0)),
            XL: Math.max(0, Math.round(newProduct.stock.XL ?? 0)),
            XXL: Math.max(0, Math.round(newProduct.stock.XXL ?? 0)),
          };

      const productToSave: Product = {
        id: newProductId,
        name: newProduct.name.trim(),
        category: newProduct.category,
        price: Math.max(0, Math.round(newProduct.price)),
        description: newProduct.description.trim(),
        image: newProduct.image,
        galleryImages: newProduct.galleryImages,
        colors: newProduct.colors,
        ...(hasColorStocks ? { colorStocks: syncedColorStocks } : {}),
        stock: syncedStock,
        published: newProduct.published,
      };
      const savedProduct = await saveProductToFirestore(productToSave);
      setLocalProducts((prev) => [savedProduct, ...prev.filter((p) => p.id !== savedProduct.id)]);
      setShowNewProductForm(false);
      setNewProductId(`prod-${Date.now()}`);
      setNewProduct({
        name: '',
        category: 'ملابس رجالية',
        price: 5500,
        description: '',
        image: '',
        galleryImages: [],
        colors: [],
        colorStocks: {},
        stock: { S: 5, M: 8, L: 8, XL: 4, XXL: 3 },
        published: true,
      });
      setNewGalleryUrlInput('');
      setNewColorInput('');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'تعذر حفظ المنتج');
    }
  };

  const handleSaveProduct = async (prod: Product) => {
    try {
      const cleanColors = (prod.colors || []).map((c) => c.trim()).filter(Boolean);
      const hasPerColor =
        cleanColors.length > 0 &&
        Boolean(prod.colorStocks && Object.keys(prod.colorStocks).length > 0);
      const syncedColorStocks: Record<string, Record<SizeKey, number>> = {};
      if (hasPerColor) {
        for (const clr of cleanColors) {
          syncedColorStocks[clr] = getColorRowStock(prod.colorStocks, clr);
        }
      }
      const syncedStock = hasPerColor
        ? sumColorStocksMap(cleanColors, syncedColorStocks)
        : {
            S: Math.max(0, Math.round(prod.stock?.S ?? 0)),
            M: Math.max(0, Math.round(prod.stock?.M ?? 0)),
            L: Math.max(0, Math.round(prod.stock?.L ?? 0)),
            XL: Math.max(0, Math.round(prod.stock?.XL ?? 0)),
            XXL: Math.max(0, Math.round(prod.stock?.XXL ?? 0)),
          };

      const productPayload: Product = {
        ...prod,
        colors: cleanColors,
        stock: syncedStock,
        published: prod.published !== false,
      };
      if (hasPerColor) {
        productPayload.colorStocks = syncedColorStocks;
      } else {
        delete productPayload.colorStocks;
      }

      const savedProduct = await saveProductToFirestore(productPayload);
      setLocalProducts((prev) =>
        prev.map((p) => (p.id === savedProduct.id ? savedProduct : p))
      );
      setSavedProductId(prod.id);
      setTimeout(() => {
        setSavedProductId((curr) => (curr === prod.id ? null : curr));
      }, 2400);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'تعذر حفظ المنتج');
    }
  };

  const handleDeleteProduct = async (id: string) => {
    try {
      await deleteProductFromFirestore(id);
      setLocalProducts((prev) => prev.filter((p) => p.id !== id));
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

  const defaultRatesByCode = useMemo(() => {
    const map = new Map<string, { homePrice: number; deskPrice: number }>();
    for (const w of wilayas) {
      const firstRate = Object.values(w.rates || {}).find(
        (r) => (r?.homePrice ?? 0) > 0 || (r?.deskPrice ?? 0) > 0
      );
      if (firstRate) {
        map.set(w.code, {
          homePrice: firstRate.homePrice > 0 ? firstRate.homePrice : 700,
          deskPrice: firstRate.deskPrice > 0 ? firstRate.deskPrice : 450,
        });
      }
    }
    return map;
  }, [wilayas]);

  const getWilayaBaseHomePrice = (wilaya: WilayaData | undefined, officeId: string): number => {
    const rate = wilaya?.rates?.[officeId];
    return rate && rate.available !== false && rate.homeAvailable !== false && rate.homePrice > 0
      ? Math.max(0, Math.round(rate.homePrice))
      : 0;
  };

  const getWilayaBaseDeskPrice = (wilaya: WilayaData | undefined, officeId: string): number => {
    const rate = wilaya?.rates?.[officeId];
    return rate && rate.available !== false && rate.deskAvailable !== false && rate.deskPrice > 0
      ? Math.max(0, Math.round(rate.deskPrice))
      : 0;
  };

  const syncOverridesForWilayaChange = (params: {
    wilaya: WilayaData | undefined;
    officeId: string;
    oldBaseHome: number;
    nextHome: number;
    oldBaseDesk: number;
    nextDesk: number;
    syncMainMuniDesk: boolean;
  }) => {
    const {
      wilaya,
      officeId,
      oldBaseHome,
      nextHome,
      oldBaseDesk,
      nextDesk,
      syncMainMuniDesk,
    } = params;
    if (!wilaya) return;
    const homeChanged = oldBaseHome !== nextHome;
    if (!homeChanged && !syncMainMuniDesk) return;

    const mainMuni = findMainMunicipalityName(wilaya);

    setLocalOverrides((prev) => {
      let mainMuniHandled = false;
      const nextList: MunicipalityOverride[] = [];

      for (const ov of prev) {
        if (ov.wilayaCode !== wilaya.code || ov.officeId !== officeId) {
          nextList.push(ov);
          continue;
        }

        const syncedHome =
          homeChanged && ov.homePrice === oldBaseHome ? nextHome : ov.homePrice;
        let nextOvDesk = ov.deskPrice;

        if (syncMainMuniDesk && mainMuni && ov.municipalityName.trim() === mainMuni) {
          mainMuniHandled = true;
          nextOvDesk = nextDesk > 0 ? nextDesk : 0;
        }

        if (syncedHome === nextHome && nextOvDesk === 0) {
          continue;
        }

        nextList.push({
          ...ov,
          homePrice: syncedHome,
          deskPrice: nextOvDesk,
        });
      }

      if (syncMainMuniDesk && nextDesk > 0 && mainMuni && !mainMuniHandled) {
        nextList.unshift({
          id: `ovr-${wilaya.code}-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          wilayaCode: wilaya.code,
          municipalityName: mainMuni,
          officeId,
          homePrice: nextHome,
          deskPrice: nextDesk,
        });
      }

      return nextList;
    });
  };

  const handleWilayaRateEdit = (
    wilayaCode: string,
    field: 'homePrice' | 'deskPrice',
    value: number
  ) => {
    const clean = Math.max(0, Math.round(value || 0));
    const targetWilaya = localWilayas.find((w) => w.code === wilayaCode);
    const oldBaseHome = getWilayaBaseHomePrice(targetWilaya, selectedOfficeId);
    const oldBaseDesk = getWilayaBaseDeskPrice(targetWilaya, selectedOfficeId);

    setDeliveryDirty(true);
    setMuniWilayaCode(wilayaCode);
    setLocalWilayas((prev) =>
      prev.map((w) => {
        if (w.code !== wilayaCode) return w;
        const curr = w.rates?.[selectedOfficeId] || {
          homePrice: 0,
          deskPrice: 0,
          available: false,
          homeAvailable: false,
          deskAvailable: false,
        };
        const updated = normalizeOfficeRate({
          ...curr,
          [field]: clean,
        });
        return {
          ...w,
          rates: {
            ...w.rates,
            [selectedOfficeId]: updated,
          },
        };
      })
    );

    if (field === 'homePrice') {
      syncOverridesForWilayaChange({
        wilaya: targetWilaya,
        officeId: selectedOfficeId,
        oldBaseHome,
        nextHome: clean,
        oldBaseDesk,
        nextDesk: oldBaseDesk,
        syncMainMuniDesk: false,
      });
    } else {
      syncOverridesForWilayaChange({
        wilaya: targetWilaya,
        officeId: selectedOfficeId,
        oldBaseHome,
        nextHome: oldBaseHome,
        oldBaseDesk,
        nextDesk: clean,
        syncMainMuniDesk: true,
      });
    }
  };

  const handleWilayaDeliveryMode = (
    wilayaCode: string,
    mode: 'both' | 'home' | 'desk' | 'none'
  ) => {
    const targetWilaya = localWilayas.find((w) => w.code === wilayaCode);
    const oldBaseHome = getWilayaBaseHomePrice(targetWilaya, selectedOfficeId);
    const oldBaseDesk = getWilayaBaseDeskPrice(targetWilaya, selectedOfficeId);
    const curr = targetWilaya?.rates?.[selectedOfficeId];
    const fallback = defaultRatesByCode.get(wilayaCode) || { homePrice: 700, deskPrice: 450 };

    const nextHome =
      mode === 'both' || mode === 'home'
        ? curr && curr.homePrice > 0
          ? curr.homePrice
          : fallback.homePrice
        : 0;
    const nextDesk =
      mode === 'both' || mode === 'desk'
        ? curr && curr.deskPrice > 0
          ? curr.deskPrice
          : fallback.deskPrice
        : 0;

    setWilayaRateDrafts((prev) => {
      const homeKey = `${wilayaCode}::${selectedOfficeId}::home`;
      const deskKey = `${wilayaCode}::${selectedOfficeId}::desk`;
      if (!(homeKey in prev) && !(deskKey in prev)) return prev;
      const copy = { ...prev };
      delete copy[homeKey];
      delete copy[deskKey];
      return copy;
    });
    setDeliveryDirty(true);
    setMuniWilayaCode(wilayaCode);
    setLocalWilayas((prev) =>
      prev.map((w) => {
        if (w.code !== wilayaCode) return w;
        return {
          ...w,
          rates: {
            ...w.rates,
            [selectedOfficeId]: normalizeOfficeRate({
              homePrice: nextHome,
              deskPrice: nextDesk,
            }),
          },
        };
      })
    );

    syncOverridesForWilayaChange({
      wilaya: targetWilaya,
      officeId: selectedOfficeId,
      oldBaseHome,
      nextHome,
      oldBaseDesk,
      nextDesk,
      syncMainMuniDesk: true,
    });
  };

  const handleClearWilayaOverrides = (wilayaCode: string) => {
    setDeliveryDirty(true);
    setLocalOverrides((prev) =>
      prev.filter((o) => !(o.wilayaCode === wilayaCode && o.officeId === selectedOfficeId))
    );
  };

  const handleClearWilayaDeskOverrides = (wilayaCode: string) => {
    setDeliveryDirty(true);
    setLocalOverrides((prev) =>
      prev.flatMap((o) => {
        if (o.wilayaCode !== wilayaCode || o.officeId !== selectedOfficeId) {
          return [o];
        }
        const target = localWilayas.find((w) => w.code === wilayaCode);
        const baseHome = getWilayaBaseHomePrice(target, selectedOfficeId);
        if (o.homePrice === baseHome) {
          return [];
        }
        return [{ ...o, deskPrice: 0 }];
      })
    );
  };

  const applyWilayaUnifiedHomePrice = (wilayaCode: string, nextHomeRaw: number) => {
    const nextHome = Math.max(0, Math.round(nextHomeRaw || 0));
    const targetWilaya = localWilayas.find((w) => w.code === wilayaCode);
    const oldBaseHome = getWilayaBaseHomePrice(targetWilaya, selectedOfficeId);
    const oldBaseDesk = getWilayaBaseDeskPrice(targetWilaya, selectedOfficeId);
    const currDesk = Math.max(
      0,
      Math.round(targetWilaya?.rates?.[selectedOfficeId]?.deskPrice ?? 0)
    );

    setDeliveryDirty(true);
    setLocalWilayas((prev) =>
      prev.map((w) => {
        if (w.code !== wilayaCode) return w;
        const normalized = normalizeOfficeRate({
          homePrice: nextHome,
          deskPrice: currDesk,
        });
        return {
          ...w,
          rates: {
            ...w.rates,
            [selectedOfficeId]: normalized,
          },
        };
      })
    );

    syncOverridesForWilayaChange({
      wilaya: targetWilaya,
      officeId: selectedOfficeId,
      oldBaseHome,
      nextHome,
      oldBaseDesk,
      nextDesk: oldBaseDesk,
      syncMainMuniDesk: false,
    });
  };

  const handleAddOffice = () => {
    const name = newOfficeName.trim();
    if (!name) return;
    const id = `office-${Date.now()}`;
    const nextOffice: DeliveryOffice = {
      id,
      name,
      active: true,
      note: newOfficeCustomOnly
        ? 'مكتب مخصص لولايات/بلديات محددة'
        : 'مكتب توصيل مضاف من لوحة الإدارة',
    };
    setDeliveryDirty(true);
    setLocalOffices((prev) => [...prev, nextOffice]);
    setLocalWilayas((prev) =>
      prev.map((w) => ({
        ...w,
        rates: {
          ...w.rates,
          [id]: normalizeOfficeRate(
            newOfficeCustomOnly
              ? { homePrice: 0, deskPrice: 0 }
              : { homePrice: 700, deskPrice: 450 }
          ),
        },
      }))
    );
    setSelectedOfficeId(id);
    setNewOfficeName('');
  };

  const handleDeleteOffice = (officeIdToDelete: string) => {
    if (localOffices.length <= 1) return;
    const remaining = localOffices.filter((o) => o.id !== officeIdToDelete);
    const nextDefaultId = remaining[0]?.id || 'worldexpress';
    setDeliveryDirty(true);
    setLocalOffices(remaining);
    setLocalWilayas((prev) =>
      prev.map((w) => {
        const nextRates = { ...w.rates };
        delete nextRates[officeIdToDelete];
        return { ...w, rates: nextRates };
      })
    );
    setLocalOverrides((prev) => prev.filter((o) => o.officeId !== officeIdToDelete));
    if (selectedOfficeId === officeIdToDelete) {
      setSelectedOfficeId(nextDefaultId);
    }
  };

  const currentMuniWilaya = useMemo(
    () => localWilayas.find((w) => w.code === muniWilayaCode) || localWilayas[0],
    [localWilayas, muniWilayaCode]
  );

  const currentWilayaBaseHome = useMemo(
    () => getWilayaBaseHomePrice(currentMuniWilaya, selectedOfficeId),
    [currentMuniWilaya, selectedOfficeId]
  );

  useEffect(() => {
    setUnifiedHomeDraft(String(currentWilayaBaseHome));
    setMuniOverrideDrafts({});
  }, [currentMuniWilaya?.code, selectedOfficeId, currentWilayaBaseHome]);

  useEffect(() => {
    const munis = currentMuniWilaya?.municipalities || [];
    if (munis.length === 0) {
      setDeskMuniName('');
      setCustomHomeMuniName('');
      return;
    }
    setDeskMuniName((prev) => (prev && munis.includes(prev) ? prev : munis[0]));
    setCustomHomeMuniName((prev) => (prev && munis.includes(prev) ? prev : munis[0]));
  }, [currentMuniWilaya]);

  useEffect(() => {
    if (!currentMuniWilaya || !customHomeMuniName) return;
    const ov = localOverrides.find(
      (o) =>
        o.wilayaCode === currentMuniWilaya.code &&
        o.officeId === selectedOfficeId &&
        o.municipalityName.trim() === customHomeMuniName.trim()
    );
    setCustomHomePrice(String(ov ? ov.homePrice : currentWilayaBaseHome));
  }, [currentMuniWilaya?.code, selectedOfficeId, customHomeMuniName, currentWilayaBaseHome]);

  const currentWilayaDeskOverrides = useMemo(() => {
    if (!currentMuniWilaya) return [];
    return localOverrides.filter(
      (o) =>
        o.wilayaCode === currentMuniWilaya.code &&
        o.officeId === selectedOfficeId &&
        o.deskPrice > 0
    );
  }, [localOverrides, currentMuniWilaya, selectedOfficeId]);

  const currentWilayaHomeOverrides = useMemo(() => {
    if (!currentMuniWilaya) return [];
    return localOverrides.filter(
      (o) =>
        o.wilayaCode === currentMuniWilaya.code &&
        o.officeId === selectedOfficeId &&
        o.homePrice !== currentWilayaBaseHome
    );
  }, [localOverrides, currentMuniWilaya, selectedOfficeId, currentWilayaBaseHome]);

  const upsertMunicipalityOverrideValues = (
    wilaya: WilayaData,
    municipalityName: string,
    officeId: string,
    nextHomePrice: number,
    nextDeskPrice: number
  ) => {
    const cleanMuni = municipalityName.trim();
    if (!cleanMuni) return;
    const cleanHome = Math.max(0, Math.round(nextHomePrice || 0));
    const cleanDesk = Math.max(0, Math.round(nextDeskPrice || 0));
    const baseHome = getWilayaBaseHomePrice(wilaya, officeId);

    setDeliveryDirty(true);
    setLocalOverrides((prev) => {
      const existingIdx = prev.findIndex(
        (o) =>
          o.wilayaCode === wilaya.code &&
          o.officeId === officeId &&
          o.municipalityName.trim() === cleanMuni
      );

      // Remove override record when home matches unified wilaya price and no desk is present
      if (cleanHome === baseHome && cleanDesk === 0) {
        if (existingIdx < 0) return prev;
        return prev.filter((_, idx) => idx !== existingIdx);
      }

      const nextItem: MunicipalityOverride = {
        id:
          existingIdx >= 0
            ? prev[existingIdx].id
            : `ovr-${wilaya.code}-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        wilayaCode: wilaya.code,
        municipalityName: cleanMuni,
        officeId,
        homePrice: cleanHome,
        deskPrice: cleanDesk,
      };
      if (existingIdx >= 0) {
        const copy = [...prev];
        copy[existingIdx] = nextItem;
        return copy;
      }
      return [nextItem, ...prev];
    });
  };

  const handleUpsertDeskMunicipality = (municipalityName: string, priceRaw: number) => {
    if (!currentMuniWilaya || !selectedOfficeId) return;
    const cleanMuni = municipalityName.trim();
    const cleanPrice = Math.max(0, Math.round(priceRaw || 0));
    if (!cleanMuni || cleanPrice <= 0) return;

    const mainMuni = findMainMunicipalityName(currentMuniWilaya);
    const currentRate = currentMuniWilaya.rates?.[selectedOfficeId];
    if (
      cleanMuni === mainMuni ||
      !currentRate ||
      currentRate.deskAvailable === false ||
      currentRate.deskPrice <= 0
    ) {
      setLocalWilayas((prev) =>
        prev.map((w) => {
          if (w.code !== currentMuniWilaya.code) return w;
          const prevHome = Math.max(0, Math.round(currentRate?.homePrice ?? 0));
          return {
            ...w,
            rates: {
              ...w.rates,
              [selectedOfficeId]: normalizeOfficeRate({
                homePrice: prevHome,
                deskPrice: cleanPrice,
              }),
            },
          };
        })
      );
    }

    const existing = localOverrides.find(
      (o) =>
        o.wilayaCode === currentMuniWilaya.code &&
        o.officeId === selectedOfficeId &&
        o.municipalityName.trim() === cleanMuni
    );
    const preservedHome = existing ? existing.homePrice : currentWilayaBaseHome;
    upsertMunicipalityOverrideValues(
      currentMuniWilaya,
      cleanMuni,
      selectedOfficeId,
      preservedHome,
      cleanPrice
    );
  };

  const handleRemoveDeskMunicipality = (municipalityName: string) => {
    if (!currentMuniWilaya || !selectedOfficeId) return;
    const cleanMuni = municipalityName.trim();
    const existing = localOverrides.find(
      (o) =>
        o.wilayaCode === currentMuniWilaya.code &&
        o.officeId === selectedOfficeId &&
        o.municipalityName.trim() === cleanMuni
    );
    const preservedHome = existing ? existing.homePrice : currentWilayaBaseHome;
    upsertMunicipalityOverrideValues(
      currentMuniWilaya,
      cleanMuni,
      selectedOfficeId,
      preservedHome,
      0
    );

    const hasRemainingDesk = localOverrides.some(
      (o) =>
        o.wilayaCode === currentMuniWilaya.code &&
        o.officeId === selectedOfficeId &&
        o.municipalityName.trim() !== cleanMuni &&
        o.deskPrice > 0
    );
    if (!hasRemainingDesk) {
      setLocalWilayas((prev) =>
        prev.map((w) => {
          if (w.code !== currentMuniWilaya.code) return w;
          const curr = w.rates?.[selectedOfficeId];
          const prevHome = Math.max(0, Math.round(curr?.homePrice ?? 0));
          return {
            ...w,
            rates: {
              ...w.rates,
              [selectedOfficeId]: normalizeOfficeRate({
                homePrice: prevHome,
                deskPrice: 0,
              }),
            },
          };
        })
      );
    }
  };

  const handleSetCustomHomeMunicipality = (municipalityName: string, priceRaw: number) => {
    if (!currentMuniWilaya || !selectedOfficeId) return;
    const cleanMuni = municipalityName.trim();
    if (!cleanMuni) return;
    const cleanPrice = Math.max(0, Math.round(priceRaw || 0));
    const existing = localOverrides.find(
      (o) =>
        o.wilayaCode === currentMuniWilaya.code &&
        o.officeId === selectedOfficeId &&
        o.municipalityName.trim() === cleanMuni
    );
    const preservedDesk = existing ? existing.deskPrice : 0;
    upsertMunicipalityOverrideValues(
      currentMuniWilaya,
      cleanMuni,
      selectedOfficeId,
      cleanPrice,
      preservedDesk
    );
  };

  const handleResetCustomHomeMunicipality = (municipalityName: string) => {
    if (!currentMuniWilaya || !selectedOfficeId) return;
    const cleanMuni = municipalityName.trim();
    const existing = localOverrides.find(
      (o) =>
        o.wilayaCode === currentMuniWilaya.code &&
        o.officeId === selectedOfficeId &&
        o.municipalityName.trim() === cleanMuni
    );
    const preservedDesk = existing ? existing.deskPrice : 0;
    upsertMunicipalityOverrideValues(
      currentMuniWilaya,
      cleanMuni,
      selectedOfficeId,
      currentWilayaBaseHome,
      preservedDesk
    );
  };

  const handleSaveDelivery = async () => {
    if (savingDelivery) return;
    setSavingDelivery(true);
    setDeliveryNotice('');
    setErrorBanner('');
    try {
      await saveDeliveryConfigToFirestore({
        offices: localOffices,
        wilayas: localWilayas,
        municipalityOverrides: localOverrides,
        existingOverrideIds: persistedOverrideIds,
        existingOfficeIds: persistedOfficeIds,
      });
      setPersistedOverrideIds(localOverrides.map((o) => o.id));
      setPersistedOfficeIds(localOffices.map((o) => o.id));
      setDeliveryDirty(false);
      invalidatePublicStoreSettingsCache();
      try {
        localStorage.removeItem('bahi_boutique_delivery_cache_v1');
      } catch {
        // Ignore storage errors
      }
      setDeliveryNotice('تم حفظ جميع أسعار التوصيل بنجاح.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'تعذر حفظ إعدادات التوصيل');
    } finally {
      setSavingDelivery(false);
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
    if (savingSocials) return;
    setSavingSocials(true);
    setSocialsNotice('');
    setErrorBanner('');
    try {
      await saveSocialsToFirestore(localSocials, persistedSocialIds);
      setPersistedSocialIds(localSocials.map((s) => s.id));
      setSocialsNotice('تم حفظ روابط التواصل بنجاح.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'تعذر حفظ روابط التواصل');
    } finally {
      setSavingSocials(false);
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
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1 rounded-lg border border-black/12 px-3 py-1.5 text-xs font-semibold text-[#4A4C52] hover:bg-black/5"
            >
              <ArrowRight className="h-3.5 w-3.5" />
              <span>المتجر</span>
            </button>
          </div>

          <p className="text-sm text-[#4A4C52] leading-relaxed">
            سجّل الدخول بحساب Google المصرّح له بإدارة المتجر للوصول إلى الطلبات، المخزون، وأسعار التوصيل
            لـ 69 ولاية.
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

          <div className="pt-2 border-t border-black/8 flex items-center justify-between gap-2">
            <span className="text-[11px] text-[#64676E]">
              أضف اختصاراً لفتح لوحة الإدارة مباشرة من شاشة الهاتف:
            </span>
            <PWAInstallButton />
          </div>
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

          <div className="grid grid-cols-2 gap-3 pt-2">
            <button
              type="button"
              onClick={signOutUser}
              className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#141518] text-white text-xs font-semibold hover:bg-[#272930]"
            >
              <LogOut className="h-4 w-4" />
              <span>تبديل الحساب</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-black/14 bg-white text-[#141518] text-xs font-semibold hover:bg-[#F6F6F4]"
            >
              <ArrowRight className="h-4 w-4" />
              <span>العودة للمتجر</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F4F1] text-[#141518] overflow-x-clip">
      <header className="sticky top-0 z-40 flex flex-wrap items-center justify-between gap-3 sm:gap-4 border-b border-black/10 bg-white px-3 sm:px-8 py-3 sm:py-4">
        <div className="flex items-center justify-between gap-2 w-full lg:w-auto">
          <div className="min-w-0">
            <span className="font-display text-base sm:text-lg font-bold tracking-tight block truncate">
              باهي بوتيك — الإدارة
            </span>
            <p dir="ltr" className="text-[11px] text-[#64676E] max-w-[190px] sm:max-w-none truncate">
              {user.email}
            </p>
          </div>

          <div className="flex items-center gap-1.5 lg:hidden shrink-0">
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={signOutUser}
              className="touch-manipulation inline-flex items-center gap-1 rounded-lg border border-black/14 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#8A2E2E] hover:bg-[#FDF2F2] whitespace-nowrap"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>خروج</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="touch-manipulation inline-flex items-center gap-1 rounded-lg border border-black/14 bg-white px-2.5 py-1.5 text-[11px] font-semibold hover:bg-[#F6F6F4] whitespace-nowrap"
            >
              <X className="h-3.5 w-3.5" />
              <span>المتجر</span>
            </button>
          </div>
        </div>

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
            <span>
              {productsLoaded ? `القطع والمخزون (${localProducts.length})` : 'القطع والمخزون'}
            </span>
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
        </nav>

        <div className="hidden lg:flex items-center gap-2">
          <PWAInstallButton />
          <button
            type="button"
            onClick={signOutUser}
            className="inline-flex items-center gap-1.5 rounded-lg border border-black/14 bg-white px-3 py-2 text-xs font-semibold text-[#8A2E2E] hover:bg-[#FDF2F2] whitespace-nowrap"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>خروج</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 rounded-lg border border-black/14 bg-white px-3.5 py-2 text-xs font-semibold hover:bg-[#F6F6F4] whitespace-nowrap"
          >
            <X className="h-4 w-4" />
            <span>العودة للمتجر</span>
          </button>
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
              <button type="button" onClick={() => setErrorBanner('')} className="touch-manipulation">
                <X className="h-4 w-4" />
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

                <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto justify-between sm:justify-end">
                  <span className="text-[11px] sm:text-xs text-[#64676E]">
                    يتم خصم المخزون فقط عند اختيار «تم التسليم»
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {filteredOrders.length > 0 && (
                      <button
                        type="button"
                        onClick={toggleSelectAllFilteredOrders}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-black/14 bg-white px-3 py-2 text-xs font-semibold text-[#141518] hover:bg-[#F6F6F4] cursor-pointer"
                      >
                        <Check className="h-3.5 w-3.5" />
                        <span>
                          {filteredOrders.every((o) => selectedOrderIds.includes(o.id))
                            ? 'إلغاء تحديد الكل'
                            : 'تحديد الكل'}
                        </span>
                      </button>
                    )}

                    {selectedOrderIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setOrdersToDeleteConfirm(
                            orders.filter((o) => selectedOrderIds.includes(o.id))
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#C53030]/35 bg-[#FDF2F2] px-3 py-2 text-xs font-semibold text-[#9B1C1C] hover:bg-[#8A2E2E] hover:text-white transition-colors cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>حذف المحدد ({selectedOrderIds.length})</span>
                      </button>
                    )}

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
              </div>

              <div className="rounded-xl bg-white border border-black/8 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="flex items-center gap-2 font-bold text-[#141518]">
                    <Truck className="h-4 w-4 text-[#141518] shrink-0" />
                    <span>شحن World Express (Ecotrack)</span>
                  </div>

                  {ecotrackCheck.valid === true ? (
                    <span className="inline-flex items-center gap-1 rounded-md bg-[#F2F7F4] border border-[#1E6F4E]/25 px-2 py-0.5 text-[11px] font-semibold text-[#1E6F4E]">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>
                        متصل ({ecotrackCheck.wilayasCount ? `${ecotrackCheck.wilayasCount} ولاية` : 'صالح'})
                      </span>
                    </span>
                  ) : ecotrackCheck.valid === false ? (
                    <span className="inline-flex items-center gap-1 rounded-md bg-[#FDF2F2] border border-[#C53030]/25 px-2 py-0.5 text-[11px] font-semibold text-[#9B1C1C]">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      <span>{ecotrackCheck.message || 'يرجى ضبط ECOTRACK_API_TOKEN على الخادم'}</span>
                    </span>
                  ) : ecotrackCheck.configured === false ? (
                    <span className="inline-flex items-center gap-1 rounded-md bg-[#FDF8F1] border border-[#D2A773] px-2 py-0.5 text-[11px] font-semibold text-[#7A5326]">
                      <span>ECOTRACK_API_TOKEN غير مضاف في متغيرات الخادم</span>
                    </span>
                  ) : ecotrackCheck.configured === true ? (
                    <span className="inline-flex items-center gap-1 rounded-md bg-[#F2F7F4] border border-[#1E6F4E]/25 px-2 py-0.5 text-[11px] font-semibold text-[#1E6F4E]">
                      <span>مفتاح الخادم مهيأ</span>
                    </span>
                  ) : null}

                  <button
                    type="button"
                    disabled={ecotrackCheck.loading}
                    onClick={handleVerifyEcotrackConnection}
                    className="inline-flex items-center gap-1 rounded-lg border border-black/14 bg-[#FAF9F7] px-2.5 py-1 text-[11px] font-semibold text-[#141518] hover:bg-black/5 disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${ecotrackCheck.loading ? 'animate-spin' : ''}`}
                    />
                    <span>{ecotrackCheck.loading ? 'جاري الفحص...' : 'فحص الاتصال'}</span>
                  </button>
                </div>

                <label className="touch-manipulation inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={ecotrackAutoSendOnConfirm}
                    onChange={(e) => toggleEcotrackAutoSend(e.target.checked)}
                    className="h-4 w-4 rounded accent-[#141518]"
                  />
                  <span className="font-semibold text-[#4A4C52]">
                    إرسال تلقائي إلى Ecotrack عند تأكيد الطلب
                  </span>
                </label>
              </div>

              <div className="rounded-xl bg-white border border-black/8 overflow-hidden">
                {filteredOrders.length === 0 ? (
                  <div className="py-16 text-center text-sm text-[#64676E] px-4">
                    لا توجد طلبات مطابقة حالياً. ستظهر الطلبات الجديدة هنا فور تسجيلها في المتجر.
                  </div>
                ) : (
                  <>
                    {/* Mobile Cards View */}
                    <div className="md:hidden divide-y divide-black/10">
                      {filteredOrders.map((ord) => {
                        const isSelected = selectedOrderIds.includes(ord.id);
                        return (
                          <div
                            key={ord.id}
                            className={`p-4 space-y-3 ${isSelected ? 'bg-[#FAF9F7]' : ''}`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2.5">
                                <input
                                  type="checkbox"
                                  aria-label={`تحديد الطلب ${ord.orderNumber}`}
                                  checked={isSelected}
                                  onChange={() => toggleOrderSelection(ord.id)}
                                  className="h-4 w-4 rounded accent-[#141518]"
                                />
                                <div>
                                  <span className="font-mono-num text-sm font-bold text-[#141518]">
                                    {ord.orderNumber}
                                  </span>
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
                              </div>
                              <div className="flex items-center gap-2">
                                <span className="font-mono-num text-sm font-bold text-[#1E6F4E]">
                                  {formatDzd(ord.total)}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setOrdersToDeleteConfirm([ord])}
                                  aria-label={`حذف الطلب ${ord.orderNumber}`}
                                  className="inline-flex items-center gap-1 rounded-lg border border-[#C53030]/25 bg-[#FDF2F2] px-2 py-1 text-[11px] font-semibold text-[#8A2E2E] hover:bg-[#8A2E2E] hover:text-white transition-colors"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  <span>حذف</span>
                                </button>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 gap-1.5 text-xs bg-[#FAF9F7] rounded-lg p-3 border border-black/6">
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

                            <select
                              value={ord.status}
                              disabled={updatingOrderId === ord.id}
                              onChange={(e) =>
                                handleOrderStatusChange(ord.id, e.target.value as OrderStatus)
                              }
                              className="w-full h-11 rounded-lg border border-black/14 bg-white px-3 text-base sm:text-xs font-semibold disabled:opacity-50"
                            >
                              {(Object.keys(ORDER_STATUS_LABELS) as OrderStatus[]).map((st) => (
                                <option key={st} value={st}>
                                  الحالة: {ORDER_STATUS_LABELS[st]}
                                </option>
                              ))}
                            </select>

                            <div className="pt-2 border-t border-black/8 flex flex-wrap items-center justify-between gap-2">
                              {ord.ecotrackTracking ? (
                                <>
                                  <div className="text-[11px] space-y-0.5">
                                    <p className="font-mono-num font-bold text-[#1E6F4E]">
                                      Ecotrack: {ord.ecotrackTracking}
                                    </p>
                                    {ord.ecotrackStatus && (
                                      <p className="text-[#5C5E64]">{ord.ecotrackStatus}</p>
                                    )}
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={ecotrackBusyOrderId === ord.id}
                                      onClick={() => handleTrackEcotrackOrder(ord)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-black/14 bg-white px-2.5 py-1.5 text-[11px] font-semibold hover:bg-black/5 disabled:opacity-50"
                                    >
                                      <RefreshCw className="h-3.5 w-3.5" />
                                      <span>تتبع</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={ecotrackBusyOrderId === ord.id}
                                      onClick={() => handleValidateEcotrackOrder(ord)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-[#1E6F4E]/30 bg-[#F2F7F4] text-[#1E6F4E] px-2.5 py-1.5 text-[11px] font-semibold hover:bg-[#1E6F4E] hover:text-white disabled:opacity-50"
                                    >
                                      <Check className="h-3.5 w-3.5" />
                                      <span>تأكيد الشحن</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={ecotrackBusyOrderId === ord.id}
                                      onClick={() => handleDownloadEcotrackLabel(ord)}
                                      className="inline-flex items-center gap-1 rounded-lg bg-[#141518] text-white px-2.5 py-1.5 text-[11px] font-semibold hover:bg-[#272930] disabled:opacity-50"
                                    >
                                      <Printer className="h-3.5 w-3.5" />
                                      <span>البوليصة</span>
                                    </button>
                                  </div>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  disabled={ecotrackBusyOrderId === ord.id}
                                  onClick={() => handleSendOrderToEcotrack(ord)}
                                  className="w-full min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#141518]/20 bg-[#FAF9F7] px-3 py-1.5 text-xs font-semibold text-[#141518] hover:bg-[#141518] hover:text-white transition-colors disabled:opacity-50"
                                >
                                  <Send className="h-3.5 w-3.5" />
                                  <span>
                                    {ecotrackBusyOrderId === ord.id
                                      ? 'جاري الإرسال إلى Ecotrack...'
                                      : 'إرسال إلى Ecotrack'}
                                  </span>
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Desktop Table View */}
                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-sm text-right border-collapse">
                        <thead className="bg-[#FAF9F7] border-b border-black/8 text-xs text-[#64676E]">
                          <tr>
                            <th className="py-3 px-3 font-semibold w-10 text-center">
                              <input
                                type="checkbox"
                                aria-label="تحديد جميع الطلبات الظاهرة"
                                checked={
                                  filteredOrders.length > 0 &&
                                  filteredOrders.every((o) => selectedOrderIds.includes(o.id))
                                }
                                onChange={toggleSelectAllFilteredOrders}
                                className="h-4 w-4 rounded accent-[#141518]"
                              />
                            </th>
                            <th className="py-3 px-4 font-semibold">رقم الطلب</th>
                            <th className="py-3 px-4 font-semibold">الزبون</th>
                            <th className="py-3 px-4 font-semibold">الولاية والبلدية</th>
                            <th className="py-3 px-4 font-semibold">مكتب التوصيل</th>
                            <th className="py-3 px-4 font-semibold">القطع</th>
                            <th className="py-3 px-4 font-semibold">الإجمالي</th>
                            <th className="py-3 px-4 font-semibold">الحالة</th>
                            <th className="py-3 px-4 font-semibold">Ecotrack</th>
                            <th className="py-3 px-3 font-semibold text-center">حذف</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-black/6 tabular-nums">
                          {filteredOrders.map((ord) => {
                            const isSelected = selectedOrderIds.includes(ord.id);
                            return (
                              <tr
                                key={ord.id}
                                className={`hover:bg-[#FAF9F7]/60 ${isSelected ? 'bg-[#FAF9F7]' : ''}`}
                              >
                                <td className="py-3.5 px-3 text-center">
                                  <input
                                    type="checkbox"
                                    aria-label={`تحديد الطلب ${ord.orderNumber}`}
                                    checked={isSelected}
                                    onChange={() => toggleOrderSelection(ord.id)}
                                    className="h-4 w-4 rounded accent-[#141518]"
                                  />
                                </td>
                                <td className="py-3.5 px-4 font-mono-num font-bold">
                                  {ord.orderNumber}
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
                                  <select
                                    value={ord.status}
                                    disabled={updatingOrderId === ord.id}
                                    onChange={(e) =>
                                      handleOrderStatusChange(ord.id, e.target.value as OrderStatus)
                                    }
                                    className="h-9 rounded-lg border border-black/14 bg-white px-2.5 text-xs font-semibold disabled:opacity-50"
                                  >
                                    {(Object.keys(ORDER_STATUS_LABELS) as OrderStatus[]).map((st) => (
                                      <option key={st} value={st}>
                                        {ORDER_STATUS_LABELS[st]}
                                      </option>
                                    ))}
                                  </select>
                                </td>
                                <td className="py-3.5 px-4">
                                  {ord.ecotrackTracking ? (
                                    <div className="space-y-1.5 min-w-[140px]">
                                      <p
                                        className="font-mono-num text-xs font-bold text-[#1E6F4E]"
                                        dir="ltr"
                                      >
                                        {ord.ecotrackTracking}
                                      </p>
                                      {ord.ecotrackStatus && (
                                        <p className="text-[11px] text-[#5C5E64]">
                                          {ord.ecotrackStatus}
                                        </p>
                                      )}
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <button
                                          type="button"
                                          disabled={ecotrackBusyOrderId === ord.id}
                                          onClick={() => handleTrackEcotrackOrder(ord)}
                                          className="inline-flex items-center gap-1 rounded-md border border-black/14 bg-white px-2 py-1 text-[11px] font-semibold hover:bg-black/5 disabled:opacity-50"
                                        >
                                          <RefreshCw className="h-3 w-3" />
                                          <span>تحديث</span>
                                        </button>
                                        <button
                                          type="button"
                                          disabled={ecotrackBusyOrderId === ord.id}
                                          onClick={() => handleValidateEcotrackOrder(ord)}
                                          className="inline-flex items-center gap-1 rounded-md border border-[#1E6F4E]/30 bg-[#F2F7F4] text-[#1E6F4E] px-2 py-1 text-[11px] font-semibold hover:bg-[#1E6F4E] hover:text-white disabled:opacity-50"
                                        >
                                          <Check className="h-3 w-3" />
                                          <span>شحن</span>
                                        </button>
                                        <button
                                          type="button"
                                          disabled={ecotrackBusyOrderId === ord.id}
                                          onClick={() => handleDownloadEcotrackLabel(ord)}
                                          className="inline-flex items-center gap-1 rounded-md bg-[#141518] text-white px-2 py-1 text-[11px] font-semibold hover:bg-[#272930] disabled:opacity-50"
                                        >
                                          <Printer className="h-3 w-3" />
                                          <span>بوليصة</span>
                                        </button>
                                      </div>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={ecotrackBusyOrderId === ord.id}
                                      onClick={() => handleSendOrderToEcotrack(ord)}
                                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#141518]/20 bg-[#FAF9F7] px-3 py-1.5 text-xs font-semibold text-[#141518] hover:bg-[#141518] hover:text-white transition-colors whitespace-nowrap disabled:opacity-50"
                                    >
                                      <Send className="h-3.5 w-3.5" />
                                      <span>
                                        {ecotrackBusyOrderId === ord.id
                                          ? 'جاري الإرسال...'
                                          : 'إرسال لـ Ecotrack'}
                                      </span>
                                    </button>
                                  )}
                                </td>
                                <td className="py-3.5 px-3 text-center">
                                  <button
                                    type="button"
                                    onClick={() => setOrdersToDeleteConfirm([ord])}
                                    aria-label={`حذف الطلب ${ord.orderNumber}`}
                                    className="p-2 rounded-lg text-[#8A2E2E] hover:bg-[#8A2E2E]/10 transition-colors cursor-pointer"
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {orders.length >= orderLimit && (
                      <div className="p-4 border-t border-black/8 flex justify-center bg-[#FAF9F7]/50">
                        <button
                          type="button"
                          onClick={() => setOrderLimit((prev) => prev + 30)}
                          className="rounded-lg border border-black/15 bg-white px-4 py-2 text-xs font-semibold text-[#141518] hover:bg-black/5 transition-colors cursor-pointer"
                        >
                          تحميل طلبات أقدم
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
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
                    أضف القطع وحدد المقاسات والألوان باستخدام روابط صور مباشرة (https://...) للحفاظ
                    على سرعة المتجر وقلة استهلاك القراءات.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {hasLegacyBase64Images && (
                    <button
                      type="button"
                      disabled={clearingLegacyImages}
                      onClick={handleClearLegacyBase64Images}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#C53030]/30 bg-[#FDF2F2] px-3.5 py-2.5 text-xs font-semibold text-[#8A2E2E] hover:bg-[#8A2E2E] hover:text-white disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                      <span>
                        {clearingLegacyImages ? 'جاري المسح...' : 'مسح صور Base64 القديمة'}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowNewProductForm((v) => !v)}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#141518] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#272930]"
                  >
                    <Plus className="h-4 w-4" />
                    <span>{showNewProductForm ? 'إلغاء الإضافة' : 'إضافة قطعة جديدة'}</span>
                  </button>
                </div>
              </div>

              {loadingProducts && (
                <div className="rounded-xl bg-white border border-black/8 px-4 py-3 text-xs font-semibold text-[#4A4C52] flex items-center gap-2">
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  <span>جاري تحميل القطع والمخزون...</span>
                </div>
              )}

              {productsNotice && (
                <div className="rounded-xl bg-[#F2F7F4] border border-[#1E6F4E]/25 px-4 py-2.5 text-xs font-semibold text-[#1E6F4E]">
                  {productsNotice}
                </div>
              )}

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

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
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
                        الصورة الرئيسية (رابط صورة مباشر https://...)
                      </span>
                      <div className="flex flex-wrap items-center gap-2.5">
                        {newProduct.image ? (
                          <div className="relative shrink-0">
                            <img
                              src={optimizeImageUrl(newProduct.image, 240)}
                              alt="معاينة الصورة"
                              loading="lazy"
                              decoding="async"
                              className="h-12 w-14 rounded-lg object-cover bg-[#ECECE8] border border-black/10"
                            />
                            <button
                              type="button"
                              aria-label="إزالة الصورة"
                              onClick={() => setNewProduct((prev) => ({ ...prev, image: '' }))}
                              className="absolute -top-1.5 -left-1.5 h-5 w-5 rounded-full bg-[#8A2E2E] text-white flex items-center justify-center shadow"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </div>
                        ) : (
                          <div className="h-12 w-14 rounded-lg border border-dashed border-black/20 bg-[#FAF9F7] flex items-center justify-center text-[#64676E] shrink-0">
                            <ImagePlus className="h-5 w-5" />
                          </div>
                        )}
                        <div className="flex-1 min-w-[180px] relative">
                          <Link2 className="h-3.5 w-3.5 text-[#64676E] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="url"
                            dir="ltr"
                            value={newProduct.image}
                            onChange={(e) =>
                              setNewProduct((prev) => ({ ...prev, image: e.target.value }))
                            }
                            placeholder="https://... رابط الصورة"
                            className="w-full h-10 rounded-lg border border-black/15 pl-8 pr-2.5 text-xs font-mono-num text-left"
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Additional Gallery Images for New Product */}
                  <div className="space-y-2 pt-1 border-t border-black/8">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#141518]">
                        صور إضافية للمعرض (اختياري)
                      </span>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="url"
                          dir="ltr"
                          value={newGalleryUrlInput}
                          onChange={(e) => setNewGalleryUrlInput(e.target.value)}
                          placeholder="https://... رابط صورة إضافية"
                          className="h-8 w-44 sm:w-56 rounded-lg border border-black/14 px-2.5 text-xs font-mono-num text-left"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const clean = newGalleryUrlInput.trim();
                            if (!clean) return;
                            setNewProduct((prev) => ({
                              ...prev,
                              galleryImages: [...prev.galleryImages, clean].slice(0, 10),
                            }));
                            setNewGalleryUrlInput('');
                          }}
                          className="h-8 rounded-lg border border-black/14 bg-white px-2.5 text-xs font-semibold hover:bg-[#F6F6F4]"
                        >
                          إضافة رابط
                        </button>
                      </div>
                    </div>

                    {newProduct.galleryImages.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {newProduct.galleryImages.map((gUrl, idx) => (
                          <div key={`${gUrl}-${idx}`} className="relative">
                            <img
                              src={optimizeImageUrl(gUrl, 240)}
                              alt={`صورة إضافية ${idx + 1}`}
                              loading="lazy"
                              decoding="async"
                              className="h-14 w-14 rounded-lg object-cover border border-black/10"
                            />
                            <button
                              type="button"
                              aria-label="حذف الصورة"
                              onClick={() =>
                                setNewProduct((prev) => ({
                                  ...prev,
                                  galleryImages: prev.galleryImages.filter((_, i) => i !== idx),
                                }))
                              }
                              className="absolute -top-1.5 -left-1.5 h-5 w-5 rounded-full bg-[#8A2E2E] text-white flex items-center justify-center shadow"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Available Colors Selector */}
                  <div className="space-y-2.5 pt-1 border-t border-black/8">
                    <span className="block text-xs font-bold text-[#141518]">
                      الألوان المتوفرة للقطعة (اختياري)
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

                    {newProduct.colors.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-[#64676E]">المختارة:</span>
                        {newProduct.colors.map((clr) => (
                          <span
                            key={clr}
                            className="inline-flex items-center gap-1 rounded-md bg-[#141518]/8 px-2 py-0.5 text-xs font-semibold text-[#141518]"
                          >
                            <span>{clr}</span>
                            <button
                              type="button"
                              onClick={() => toggleNewProductColor(clr)}
                              className="text-[#8A2E2E] hover:opacity-75"
                              aria-label={`حذف اللون ${clr}`}
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {newProduct.colors.length === 0 ? (
                    <div className="grid grid-cols-3 sm:grid-cols-5 gap-2.5 max-w-xl">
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
                  ) : (
                    <div className="space-y-2 rounded-lg border border-black/10 bg-[#FAF9F7] p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[#141518]">
                          المخزون حسب اللون والمقاس
                        </span>
                        <span className="text-[11px] text-[#64676E] tabular-nums">
                          الإجمالي:{' '}
                          {SIZES.reduce((sum, s) => sum + (newProduct.stock[s] ?? 0), 0)} قطعة
                        </span>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="text-[#64676E] border-b border-black/8">
                              <th className="py-1.5 px-2 text-right font-semibold">اللون</th>
                              {SIZES.map((s) => (
                                <th key={s} className="py-1.5 px-1.5 text-center font-display font-bold">
                                  {s}
                                </th>
                              ))}
                              <th className="py-1.5 px-2 text-center font-semibold">المجموع</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-black/6">
                            {newProduct.colors.map((clr) => {
                              const row = getColorRowStock(newProduct.colorStocks, clr);
                              const rowTotal = SIZES.reduce((sum, s) => sum + row[s], 0);
                              return (
                                <tr key={clr}>
                                  <td className="py-2 px-2 font-semibold text-[#141518] whitespace-nowrap">
                                    {clr}
                                  </td>
                                  {SIZES.map((s) => (
                                    <td key={s} className="py-1.5 px-1">
                                      <input
                                        type="number"
                                        min={0}
                                        value={row[s]}
                                        onChange={(e) =>
                                          updateNewProductColorSizeStock(
                                            clr,
                                            s,
                                            Number(e.target.value)
                                          )
                                        }
                                        className="w-14 sm:w-16 h-8 mx-auto block rounded-md border border-black/15 bg-white px-1.5 text-xs font-mono-num text-center"
                                      />
                                    </td>
                                  ))}
                                  <td className="py-2 px-2 text-center font-mono-num font-bold text-[#141518]">
                                    {rowTotal}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  <button
                    type="submit"
                    className="inline-flex items-center gap-2 rounded-lg bg-[#141518] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#272930]"
                  >
                    <Save className="h-4 w-4" />
                    <span>نشر القطعة في المتجر</span>
                  </button>
                </form>
              )}

              <div className="grid grid-cols-1 gap-4">
                {localProducts.map((prod) => {
                  const prodColors = prod.colors || [];
                  const hasPerColorStocks =
                    prodColors.length > 0 &&
                    Boolean(prod.colorStocks && Object.keys(prod.colorStocks).length > 0);
                  const displayedStock = hasPerColorStocks
                    ? sumColorStocksMap(prodColors, prod.colorStocks)
                    : prod.stock;
                  return (
                    <div
                      key={prod.id}
                      className="rounded-xl bg-white border border-black/8 p-4 sm:p-5 space-y-4"
                    >
                      <div className="flex flex-col lg:flex-row items-start lg:items-center gap-4 lg:gap-5">
                        <div className="flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-center gap-2.5 lg:gap-2 shrink-0 w-full lg:w-44">
                          <div className="flex items-center gap-3 lg:flex-col lg:gap-2">
                            {prod.image ? (
                              <div className="relative shrink-0">
                                <img
                                  src={optimizeImageUrl(prod.image, 240)}
                                  alt={prod.name}
                                  loading="lazy"
                                  decoding="async"
                                  referrerPolicy="no-referrer"
                                  className="h-20 w-24 sm:h-24 sm:w-28 rounded-lg object-cover bg-[#ECECE8] border border-black/10"
                                />
                                <button
                                  type="button"
                                  aria-label="إزالة الصورة الرئيسية"
                                  onClick={() =>
                                    setLocalProducts((prev) =>
                                      prev.map((p) => (p.id === prod.id ? { ...p, image: '' } : p))
                                    )
                                  }
                                  className="absolute -top-1.5 -left-1.5 h-5 w-5 rounded-full bg-[#8A2E2E] text-white flex items-center justify-center shadow"
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </div>
                            ) : (
                              <div className="h-20 w-24 sm:h-24 sm:w-28 rounded-lg border border-dashed border-black/20 bg-[#FAF9F7] flex flex-col items-center justify-center gap-1 text-[#64676E]">
                                <ImagePlus className="h-5 w-5" />
                                <span className="text-[10px] font-semibold">بدون صورة</span>
                              </div>
                            )}
                          </div>

                          <div className="w-full relative">
                            <Link2 className="h-3 w-3 text-[#64676E] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              type="url"
                              dir="ltr"
                              value={prod.image.startsWith('data:image/') ? '' : prod.image}
                              onChange={(e) =>
                                setLocalProducts((prev) =>
                                  prev.map((p) =>
                                    p.id === prod.id ? { ...p, image: e.target.value } : p
                                  )
                                )
                              }
                              placeholder="الصق رابط https://..."
                              className="w-full h-8 rounded-lg border border-black/14 bg-white pl-6 pr-2 text-[11px] font-mono-num text-left"
                            />
                          </div>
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
                                  readOnly={hasPerColorStocks}
                                  value={displayedStock?.[s] ?? 0}
                                  onChange={(e) => {
                                    if (hasPerColorStocks) return;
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
                                    );
                                  }}
                                  title={
                                    hasPerColorStocks
                                      ? 'يُحسب تلقائياً من جدول الألوان والمقاسات أدناه'
                                      : undefined
                                  }
                                  className={`w-full h-9 rounded-lg border px-2 text-xs font-mono-num text-center ${
                                    hasPerColorStocks
                                      ? 'border-black/8 bg-[#F4F4F1] text-[#4A4C52] cursor-default'
                                      : 'border-black/14 bg-white'
                                  }`}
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
                              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold text-white transition-colors ${
                                savedProductId === prod.id
                                  ? 'bg-[#1E6F4E]'
                                  : 'bg-[#141518] hover:bg-[#272930]'
                              }`}
                            >
                              {savedProductId === prod.id ? (
                                <Check className="h-3.5 w-3.5" />
                              ) : (
                                <Save className="h-3.5 w-3.5" />
                              )}
                              <span>{savedProductId === prod.id ? 'تم الحفظ' : 'حفظ'}</span>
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

                      {/* Product Available Colors Row */}
                      <div className="pt-3 border-t border-black/6 space-y-3">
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

                          {prodColors.length > 0 && !hasPerColorStocks && (
                            <button
                              type="button"
                              onClick={() => enableExistingProductColorStocks(prod.id)}
                              className="h-8 rounded-lg border border-[#B48A5A]/45 bg-[#FAF6EF] px-2.5 text-[11px] font-semibold text-[#7A5428] hover:bg-[#F3E9D8] transition-colors"
                            >
                              تحديد الكمية لكل لون ومقاس
                            </button>
                          )}

                          {hasPerColorStocks && (
                            <button
                              type="button"
                              onClick={() => disableExistingProductColorStocks(prod.id)}
                              className="h-8 rounded-lg border border-black/14 bg-[#FAF9F7] px-2.5 text-[11px] font-semibold text-[#5C5E64] hover:bg-black/5 transition-colors"
                            >
                              توحيد المخزون بدون تفصيل الألوان
                            </button>
                          )}
                        </div>

                        {hasPerColorStocks && (
                          <div className="rounded-lg border border-black/10 bg-[#FAF9F7] p-3 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-[#141518]">
                                كمية كل لون ومقاس (اضغط &quot;حفظ&quot; بعد التعديل)
                              </span>
                              <span className="text-[11px] text-[#64676E] tabular-nums">
                                المجموع: {getTotalProductStock(prod)} قطعة
                              </span>
                            </div>
                            <div className="overflow-x-auto">
                              <table className="w-full text-xs">
                                <thead>
                                  <tr className="text-[#64676E] border-b border-black/8">
                                    <th className="py-1.5 px-2 text-right font-semibold">اللون</th>
                                    {SIZES.map((s) => (
                                      <th
                                        key={s}
                                        className="py-1.5 px-1.5 text-center font-display font-bold"
                                      >
                                        {s}
                                      </th>
                                    ))}
                                    <th className="py-1.5 px-2 text-center font-semibold">المجموع</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-black/6">
                                  {prodColors.map((clr) => {
                                    const row = getColorRowStock(prod.colorStocks, clr);
                                    const rowTotal = SIZES.reduce((sum, s) => sum + row[s], 0);
                                    return (
                                      <tr key={clr}>
                                        <td className="py-2 px-2 font-semibold text-[#141518] whitespace-nowrap">
                                          {clr}
                                        </td>
                                        {SIZES.map((s) => (
                                          <td key={s} className="py-1.5 px-1">
                                            <input
                                              type="number"
                                              min={0}
                                              value={row[s]}
                                              onChange={(e) =>
                                                updateExistingProductColorSizeStock(
                                                  prod.id,
                                                  clr,
                                                  s,
                                                  Number(e.target.value)
                                                )
                                              }
                                              className="w-14 sm:w-16 h-8 mx-auto block rounded-md border border-black/15 bg-white px-1.5 text-xs font-mono-num text-center"
                                            />
                                          </td>
                                        ))}
                                        <td className="py-2 px-2 text-center font-mono-num font-bold text-[#141518]">
                                          {rowTotal}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Product Gallery Images Row */}
                      <div className="pt-3 border-t border-black/6 flex flex-wrap items-center gap-2.5">
                        <span className="text-xs font-semibold text-[#5C5E64]">صور المعرض:</span>
                        {(prod.galleryImages || []).map((gUrl, gIdx) => (
                          <div key={`${prod.id}-g-${gIdx}`} className="relative">
                            <img
                              src={optimizeImageUrl(gUrl, 200)}
                              alt={`${prod.name} ${gIdx + 1}`}
                              loading="lazy"
                              decoding="async"
                              referrerPolicy="no-referrer"
                              className="h-12 w-12 rounded-lg object-cover border border-black/10"
                            />
                            <button
                              type="button"
                              aria-label="حذف الصورة من المعرض"
                              onClick={() =>
                                setLocalProducts((prev) =>
                                  prev.map((p) =>
                                    p.id === prod.id
                                      ? {
                                          ...p,
                                          galleryImages: (p.galleryImages || []).filter(
                                            (_, idx) => idx !== gIdx
                                          ),
                                        }
                                      : p
                                  )
                                )
                              }
                              className="absolute -top-1.5 -left-1.5 h-4 w-4 rounded-full bg-[#8A2E2E] text-white flex items-center justify-center shadow"
                            >
                              <X className="h-2.5 w-2.5" />
                            </button>
                          </div>
                        ))}

                        <div className="flex items-center gap-1.5">
                          <input
                            type="url"
                            dir="ltr"
                            value={editGalleryUrlInputs[prod.id] || ''}
                            onChange={(e) =>
                              setEditGalleryUrlInputs((prev) => ({
                                ...prev,
                                [prod.id]: e.target.value,
                              }))
                            }
                            placeholder="https://... رابط صورة للمعرض"
                            className="h-8 w-40 sm:w-52 rounded-lg border border-black/14 bg-white px-2.5 text-[11px] font-mono-num text-left"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const clean = (editGalleryUrlInputs[prod.id] || '').trim();
                              if (!clean) return;
                              setLocalProducts((prev) =>
                                prev.map((p) =>
                                  p.id === prod.id
                                    ? {
                                        ...p,
                                        galleryImages: [...(p.galleryImages || []), clean].slice(
                                          0,
                                          10
                                        ),
                                      }
                                    : p
                                )
                              );
                              setEditGalleryUrlInputs((prev) => ({ ...prev, [prod.id]: '' }));
                            }}
                            className="h-8 rounded-lg border border-black/14 bg-white px-2.5 text-[11px] font-semibold hover:bg-[#F6F6F4]"
                          >
                            إضافة رابط
                          </button>
                        </div>

                        {(prod.galleryImages || []).length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setLocalProducts((prev) =>
                                prev.map((p) =>
                                  p.id === prod.id ? { ...p, galleryImages: [] } : p
                                )
                              )
                            }
                            className="h-8 rounded-lg border border-[#C53030]/25 bg-[#FDF2F2] px-2.5 text-[11px] font-semibold text-[#8A2E2E] hover:bg-[#8A2E2E] hover:text-white transition-colors"
                          >
                            مسح كل صور المعرض
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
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
                    اختر مكتب التوصيل، عدّل الأسعار ونمط التوصيل ولاية بولاية، وأضف تعريفات خاصة بالبلديات.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={savingDelivery || loadingDelivery}
                  onClick={handleSaveDelivery}
                  className={`inline-flex items-center gap-2 rounded-lg px-5 py-2.5 text-xs font-semibold text-white disabled:opacity-60 transition-colors ${
                    deliveryDirty
                      ? 'bg-[#946B3B] hover:bg-[#7D5930]'
                      : 'bg-[#141518] hover:bg-[#272930]'
                  }`}
                >
                  <Save className="h-4 w-4" />
                  <span>
                    {savingDelivery
                      ? 'جاري الحفظ...'
                      : deliveryDirty
                        ? 'حفظ جميع أسعار التوصيل (تغييرات غير محفوظة)'
                        : 'حفظ جميع أسعار التوصيل'}
                  </span>
                </button>
              </div>

              {loadingDelivery && (
                <div className="rounded-xl bg-white border border-black/8 px-4 py-3 text-xs font-semibold text-[#4A4C52] flex items-center gap-2">
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  <span>جاري تحميل أسعار التوصيل...</span>
                </div>
              )}

              {deliveryNotice && (
                <div className="rounded-xl bg-[#F2F7F4] border border-[#1E6F4E]/25 px-4 py-2.5 text-xs font-semibold text-[#1E6F4E]">
                  {deliveryNotice}
                </div>
              )}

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
                          onChange={(e) => {
                            setDeliveryDirty(true);
                            setLocalOffices((prev) =>
                              prev.map((o) =>
                                o.id === off.id ? { ...o, name: e.target.value } : o
                              )
                            );
                          }}
                          className="font-bold text-sm bg-transparent border-b border-transparent focus:border-black/25 focus:outline-none w-full"
                        />
                        <label className="flex items-center gap-1.5 text-xs shrink-0">
                          <input
                            type="checkbox"
                            checked={off.active}
                            onChange={(e) => {
                              setDeliveryDirty(true);
                              setLocalOffices((prev) =>
                                prev.map((o) =>
                                  o.id === off.id ? { ...o, active: e.target.checked } : o
                                )
                              );
                            }}
                          />
                          <span>مفعل</span>
                        </label>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedOfficeId(off.id);
                          }}
                          className={`flex-1 rounded-md py-1.5 text-xs font-semibold transition-colors ${
                            selectedOfficeId === off.id
                              ? 'bg-[#141518] text-white'
                              : 'bg-black/5 text-[#141518] hover:bg-black/10'
                          }`}
                        >
                          {selectedOfficeId === off.id ? 'جاري تعديل أسعاره' : 'تعديل أسعار هذا المكتب'}
                        </button>
                        {localOffices.length > 1 && off.id !== 'worldexpress' && (
                          <button
                            type="button"
                            onClick={() => handleDeleteOffice(off.id)}
                            className="p-1.5 rounded-md text-[#8A2E2E] hover:bg-[#8A2E2E]/10 transition-colors"
                            aria-label="حذف المكتب"
                            title="حذف المكتب"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2.5 pt-2">
                  <input
                    type="text"
                    value={newOfficeName}
                    onChange={(e) => setNewOfficeName(e.target.value)}
                    placeholder="إضافة مكتب توصيل جديد (مثال: كازيتور إكسبريس)..."
                    className="h-10 w-full sm:w-72 rounded-lg border border-black/14 px-3 text-xs"
                  />
                  <label className="inline-flex items-center gap-1.5 text-xs text-[#4A4C52]">
                    <input
                      type="checkbox"
                      checked={newOfficeCustomOnly}
                      onChange={(e) => setNewOfficeCustomOnly(e.target.checked)}
                    />
                    <span>لولايات/بلديات محددة فقط (بدون تفعيل على كل الـ 69 ولاية)</span>
                  </label>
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
                  <h3 className="text-sm font-bold">
                    2. جدول الـ 69 ولاية — مكتب:{' '}
                    <span className="text-[#946B3B]">
                      {localOffices.find((o) => o.id === selectedOfficeId)?.name}
                    </span>
                  </h3>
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

                <div className="max-h-[460px] overflow-auto border border-black/8 rounded-lg">
                  <table className="w-full text-xs text-right border-collapse">
                    <thead className="sticky top-0 z-10 bg-[#FAF9F7] border-b border-black/10 text-[#64676E]">
                      <tr>
                        <th className="py-2.5 px-3 font-semibold">الرمز</th>
                        <th className="py-2.5 px-3 font-semibold">الولاية</th>
                        <th className="py-2.5 px-3 font-semibold">عدد البلديات</th>
                        <th className="py-2.5 px-3 font-semibold">نمط التوصيل المتاح</th>
                        <th className="py-2.5 px-3 font-semibold">التوصيل للمنزل (د.ج)</th>
                        <th className="py-2.5 px-3 font-semibold">التوصيل للمكتب (د.ج)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/6 tabular-nums">
                      {filteredWilayas.map((w) => {
                        const rate = w.rates?.[selectedOfficeId] || {
                          homePrice: 0,
                          deskPrice: 0,
                          available: false,
                          homeAvailable: false,
                          deskAvailable: false,
                        };
                        const homeEnabled = rate.available !== false && rate.homePrice > 0;
                        const deskEnabled = rate.available !== false && rate.deskPrice > 0;
                        const currentMode: 'both' | 'home' | 'desk' | 'none' =
                          homeEnabled && deskEnabled
                            ? 'both'
                            : homeEnabled
                              ? 'home'
                              : deskEnabled
                                ? 'desk'
                                : 'none';
                        const rowActiveOverrides = localOverrides.filter(
                          (o) =>
                            o.wilayaCode === w.code &&
                            o.officeId === selectedOfficeId &&
                            (o.homePrice > 0 || o.deskPrice > 0)
                        );
                        const avail = getWilayaDeliveryAvailability(
                          w,
                          selectedOfficeId,
                          localOverrides
                        );
                        const isFullyDisabled = currentMode === 'none' && !avail.anyAvailable;
                        return (
                          <tr
                            key={w.code}
                            className={
                              isFullyDisabled
                                ? 'bg-[#FDF2F2]/40 hover:bg-[#FDF2F2]/70'
                                : 'hover:bg-[#FAF9F7]'
                            }
                          >
                            <td className="py-2 px-3 font-mono-num font-bold">{w.code}</td>
                            <td className="py-2 px-3 font-semibold whitespace-nowrap">
                              {w.nameAr}{' '}
                              <span className="text-[#64676E] font-normal">({w.nameFr})</span>
                            </td>
                            <td className="py-2 px-3 text-[#64676E]">{w.municipalities.length}</td>
                            <td className="py-2 px-3">
                              <div className="flex flex-col gap-1">
                                <div className="inline-flex flex-wrap items-center gap-1">
                                  {(
                                    [
                                      { id: 'both', label: 'منزل+مكتب' },
                                      { id: 'home', label: 'منزل فقط' },
                                      { id: 'desk', label: 'مكتب فقط' },
                                      { id: 'none', label: 'بدون توصيل' },
                                    ] as const
                                  ).map((btn) => {
                                    const active = currentMode === btn.id;
                                    return (
                                      <button
                                        key={btn.id}
                                        type="button"
                                        onClick={() => handleWilayaDeliveryMode(w.code, btn.id)}
                                        className={`rounded px-2 py-1 text-[11px] font-semibold border transition-colors whitespace-nowrap ${
                                          active
                                            ? btn.id === 'none'
                                              ? 'bg-[#8A2E2E] text-white border-[#8A2E2E]'
                                              : 'bg-[#141518] text-white border-[#141518]'
                                            : btn.id === 'none'
                                              ? 'bg-[#FDF2F2] text-[#9B1C1C] border-[#C53030]/25 hover:bg-[#8A2E2E] hover:text-white'
                                              : 'bg-white text-[#4A4C52] border-black/14 hover:bg-black/5'
                                        }`}
                                      >
                                        {btn.label}
                                      </button>
                                    );
                                  })}
                                </div>
                                  {currentMode === 'none' && rowActiveOverrides.length > 0 && (
                                  <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold text-[#9B1C1C]">
                                    <span>يوجد {rowActiveOverrides.length} تعريفة بلدية</span>
                                    <button
                                      type="button"
                                      onClick={() => handleClearWilayaOverrides(w.code)}
                                      className="underline hover:text-[#141518]"
                                    >
                                      حذفها
                                    </button>
                                  </span>
                                )}
                                  {currentMode === 'home' &&
                                    rowActiveOverrides.some((o) => o.deskPrice > 0) && (
                                      <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold text-[#946B3B]">
                                        <span>
                                          يوجد{' '}
                                          {rowActiveOverrides.filter((o) => o.deskPrice > 0).length}{' '}
                                          مكتب بلدية
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => handleClearWilayaDeskOverrides(w.code)}
                                          className="underline hover:text-[#141518]"
                                        >
                                          حذف المكاتب
                                        </button>
                                      </span>
                                    )}
                              </div>
                            </td>
                            <td className="py-2 px-3">
                              {(() => {
                                const key = `${w.code}::${selectedOfficeId}::home`;
                                const displayVal =
                                  key in wilayaRateDrafts
                                    ? wilayaRateDrafts[key]
                                    : homeEnabled
                                      ? String(rate.homePrice)
                                      : '0';
                                return (
                                  <input
                                    type="number"
                                    min={0}
                                    disabled={!homeEnabled}
                                    value={displayVal}
                                    onChange={(e) => {
                                      const raw = e.target.value;
                                      setWilayaRateDrafts((prev) => ({ ...prev, [key]: raw }));
                                      if (raw.trim() !== '') {
                                        const parsed = Math.round(Number(raw) || 0);
                                        if (parsed > 0) {
                                          handleWilayaRateEdit(w.code, 'homePrice', parsed);
                                        }
                                      }
                                    }}
                                    onBlur={(e) => {
                                      const raw = e.target.value.trim();
                                      setWilayaRateDrafts((prev) => {
                                        if (!(key in prev)) return prev;
                                        const copy = { ...prev };
                                        delete copy[key];
                                        return copy;
                                      });
                                      if (raw === '' || Number(raw) <= 0) {
                                        handleWilayaRateEdit(w.code, 'homePrice', 0);
                                      }
                                    }}
                                    className={`h-8 w-24 rounded-md border px-2 font-mono-num ${
                                      homeEnabled
                                        ? 'border-black/15 bg-white text-[#141518]'
                                        : 'border-black/10 bg-[#F2F2EE] text-[#888A90] cursor-not-allowed'
                                    }`}
                                  />
                                );
                              })()}
                            </td>
                            <td className="py-2 px-3">
                              {(() => {
                                const key = `${w.code}::${selectedOfficeId}::desk`;
                                const displayVal =
                                  key in wilayaRateDrafts
                                    ? wilayaRateDrafts[key]
                                    : deskEnabled
                                      ? String(rate.deskPrice)
                                      : '0';
                                return (
                                  <input
                                    type="number"
                                    min={0}
                                    disabled={!deskEnabled}
                                    value={displayVal}
                                    onChange={(e) => {
                                      const raw = e.target.value;
                                      setWilayaRateDrafts((prev) => ({ ...prev, [key]: raw }));
                                      if (raw.trim() !== '') {
                                        const parsed = Math.round(Number(raw) || 0);
                                        if (parsed > 0) {
                                          handleWilayaRateEdit(w.code, 'deskPrice', parsed);
                                        }
                                      }
                                    }}
                                    onBlur={(e) => {
                                      const raw = e.target.value.trim();
                                      setWilayaRateDrafts((prev) => {
                                        if (!(key in prev)) return prev;
                                        const copy = { ...prev };
                                        delete copy[key];
                                        return copy;
                                      });
                                      if (raw === '' || Number(raw) <= 0) {
                                        handleWilayaRateEdit(w.code, 'deskPrice', 0);
                                      }
                                    }}
                                    className={`h-8 w-24 rounded-md border px-2 font-mono-num ${
                                      deskEnabled
                                        ? 'border-black/15 bg-white text-[#141518]'
                                        : 'border-black/10 bg-[#F2F2EE] text-[#888A90] cursor-not-allowed'
                                    }`}
                                  />
                                );
                              })()}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              <div
                id="admin-muni-section"
                className="rounded-xl bg-white border border-black/8 p-4 sm:p-5 space-y-5"
              >
                <div className="flex items-center gap-2">
                  <MapPin className="h-4 w-4 text-[#946B3B]" />
                  <h3 className="text-sm font-bold">
                    3. توصيل البلديات — مكتب:{' '}
                    <span className="text-[#946B3B]">
                      {localOffices.find((o) => o.id === selectedOfficeId)?.name}
                    </span>
                  </h3>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
                  <label className="block space-y-1 lg:col-span-6">
                    <span className="text-xs font-semibold">الولاية</span>
                    <select
                      value={muniWilayaCode}
                      onChange={(e) => setMuniWilayaCode(e.target.value)}
                      className="w-full h-10 rounded-lg border border-black/14 bg-white px-3 text-xs"
                    >
                      {localWilayas.map((w) => {
                        const homeP = getWilayaBaseHomePrice(w, selectedOfficeId);
                        const deskC = localOverrides.filter(
                          (o) =>
                            o.wilayaCode === w.code &&
                            o.officeId === selectedOfficeId &&
                            o.deskPrice > 0
                        ).length;
                        return (
                          <option key={w.code} value={w.code}>
                            {w.code} — {w.nameAr} ({w.municipalities.length} بلدية) ·{' '}
                            {homeP > 0 ? `باب البيت: ${formatDzd(homeP)}` : 'بدون بيت'} · مكاتب: {deskC}
                          </option>
                        );
                      })}
                    </select>
                  </label>

                  {localOffices.length > 1 && (
                    <label className="block space-y-1 lg:col-span-4">
                      <span className="text-xs font-semibold">مكتب التوصيل</span>
                      <select
                        value={selectedOfficeId}
                        onChange={(e) => setSelectedOfficeId(e.target.value)}
                        className="w-full h-10 rounded-lg border border-black/14 bg-white px-3 text-xs"
                      >
                        {localOffices.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>

                {currentMuniWilaya && (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {/* Card 1: Desk delivery ONLY for explicitly added municipalities */}
                    <div className="rounded-xl border border-black/10 bg-[#FAF9F7] p-4 space-y-4">
                      <h4 className="text-xs sm:text-sm font-bold text-[#141518]">
                        المكاتب حسب بلدية {currentMuniWilaya.nameAr}
                      </h4>

                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end bg-white rounded-lg border border-black/8 p-3">
                        <label className="block space-y-1 sm:col-span-6">
                          <span className="text-[11px] font-semibold text-[#4A4C52]">
                            البلدية
                          </span>
                          <select
                            value={deskMuniName}
                            onChange={(e) => setDeskMuniName(e.target.value)}
                            className="w-full h-9 rounded-md border border-black/14 bg-white px-2.5 text-xs"
                          >
                            {currentMuniWilaya.municipalities.map((m, idx) => {
                              const hasDesk = currentWilayaDeskOverrides.some(
                                (o) => o.municipalityName.trim() === m.trim()
                              );
                              return (
                                <option key={`${m}-${idx}`} value={m}>
                                  {m}
                                  {hasDesk ? ' ✓' : ''}
                                </option>
                              );
                            })}
                          </select>
                        </label>
                        <label className="block space-y-1 sm:col-span-3">
                          <span className="text-[11px] font-semibold text-[#4A4C52]">
                            السعر (د.ج)
                          </span>
                          <input
                            type="number"
                            min={1}
                            value={deskMuniPrice}
                            onChange={(e) => setDeskMuniPrice(e.target.value)}
                            className="w-full h-9 rounded-md border border-black/14 bg-white px-2.5 text-xs font-mono-num"
                          />
                        </label>
                        <button
                          type="button"
                          disabled={!deskMuniName || Number(deskMuniPrice) <= 0}
                          onClick={() =>
                            handleUpsertDeskMunicipality(deskMuniName, Number(deskMuniPrice))
                          }
                          className="sm:col-span-3 h-9 rounded-md bg-[#141518] px-3 text-xs font-semibold text-white hover:bg-[#272930] disabled:opacity-45 transition-colors"
                        >
                          إضافة مكتب
                        </button>
                      </div>

                      <div className="space-y-2 max-h-[300px] overflow-auto">
                        {currentWilayaDeskOverrides.length === 0 ? (
                          <div className="rounded-lg border border-dashed border-black/15 bg-white/70 p-4 text-center text-[11px] text-[#64676E]">
                            لا توجد مكاتب مضافة
                          </div>
                        ) : (
                          currentWilayaDeskOverrides.map((ov) => (
                            <div
                              key={ov.id}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-black/8 bg-white px-3 py-2 text-xs"
                            >
                              <span className="font-bold text-[#141518]">
                                {ov.municipalityName}
                              </span>
                              <div className="flex items-center gap-2">
                                <input
                                  type="number"
                                  min={1}
                                  value={
                                    `desk::${ov.id}` in muniOverrideDrafts
                                      ? muniOverrideDrafts[`desk::${ov.id}`]
                                      : String(ov.deskPrice)
                                  }
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    const key = `desk::${ov.id}`;
                                    setMuniOverrideDrafts((prev) => ({ ...prev, [key]: raw }));
                                    const val = Math.round(Number(raw) || 0);
                                    if (val > 0) {
                                      handleUpsertDeskMunicipality(ov.municipalityName, val);
                                    }
                                  }}
                                  onBlur={() => {
                                    const key = `desk::${ov.id}`;
                                    setMuniOverrideDrafts((prev) => {
                                      if (!(key in prev)) return prev;
                                      const copy = { ...prev };
                                      delete copy[key];
                                      return copy;
                                    });
                                  }}
                                  className="h-8 w-24 rounded border border-black/15 px-2 font-mono-num text-xs"
                                />
                                <span className="text-[11px] text-[#64676E]">د.ج</span>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveDeskMunicipality(ov.municipalityName)}
                                  className="p-1.5 rounded text-[#8A2E2E] hover:bg-[#8A2E2E]/10 transition-colors"
                                  title="حذف المكتب من هذه البلدية"
                                  aria-label={`حذف المكتب من ${ov.municipalityName}`}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </div>

                    {/* Card 2: Unified home delivery price for the wilaya + custom home price per municipality */}
                    <div className="rounded-xl border border-black/10 bg-[#FAF9F7] p-4 space-y-4">
                      <h4 className="text-xs sm:text-sm font-bold text-[#141518]">
                        التوصيل لباب البيت
                      </h4>

                      <div className="bg-white rounded-lg border border-black/8 p-3 space-y-2">
                        <span className="block text-[11px] font-semibold text-[#4A4C52]">
                          السعر الموحد لباب البيت (د.ج)
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="number"
                            min={0}
                            value={unifiedHomeDraft}
                            onChange={(e) => setUnifiedHomeDraft(e.target.value)}
                            className="h-9 w-32 rounded-md border border-black/14 bg-white px-2.5 text-xs font-mono-num"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              applyWilayaUnifiedHomePrice(
                                currentMuniWilaya.code,
                                Number(unifiedHomeDraft)
                              )
                            }
                            className="h-9 rounded-md bg-[#141518] px-3 text-xs font-semibold text-white hover:bg-[#272930] transition-colors"
                          >
                            تطبيق
                          </button>
                          {currentWilayaBaseHome > 0 && (
                            <button
                              type="button"
                              onClick={() => applyWilayaUnifiedHomePrice(currentMuniWilaya.code, 0)}
                              className="h-9 rounded-md border border-[#C53030]/25 bg-[#FDF2F2] px-3 text-xs font-semibold text-[#9B1C1C] hover:bg-[#8A2E2E] hover:text-white transition-colors"
                            >
                              تعطيل باب البيت
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end bg-white rounded-lg border border-black/8 p-3">
                        <label className="block space-y-1 sm:col-span-6">
                          <span className="text-[11px] font-semibold text-[#4A4C52]">
                            تحديد بلدية
                          </span>
                          <select
                            value={customHomeMuniName}
                            onChange={(e) => setCustomHomeMuniName(e.target.value)}
                            className="w-full h-9 rounded-md border border-black/14 bg-white px-2.5 text-xs"
                          >
                            {currentMuniWilaya.municipalities.map((m, idx) => {
                              const custom = currentWilayaHomeOverrides.find(
                                (o) => o.municipalityName.trim() === m.trim()
                              );
                              return (
                                <option key={`${m}-${idx}`} value={m}>
                                  {m}
                                  {custom
                                    ? custom.homePrice > 0
                                      ? ` (${formatDzd(custom.homePrice)})`
                                      : ' (بدون بيت)'
                                    : ''}
                                </option>
                              );
                            })}
                          </select>
                        </label>
                        <label className="block space-y-1 sm:col-span-3">
                          <span className="text-[11px] font-semibold text-[#4A4C52]">
                            السعر (د.ج)
                          </span>
                          <input
                            type="number"
                            min={0}
                            value={customHomePrice}
                            onChange={(e) => setCustomHomePrice(e.target.value)}
                            className="w-full h-9 rounded-md border border-black/14 bg-white px-2.5 text-xs font-mono-num"
                          />
                        </label>
                        <button
                          type="button"
                          disabled={!customHomeMuniName}
                          onClick={() =>
                            handleSetCustomHomeMunicipality(
                              customHomeMuniName,
                              Number(customHomePrice)
                            )
                          }
                          className="sm:col-span-3 h-9 rounded-md bg-[#946B3B] px-3 text-xs font-semibold text-white hover:bg-[#7D5930] disabled:opacity-45 transition-colors"
                        >
                          تغيير السعر
                        </button>
                      </div>

                      <div className="space-y-2 max-h-[220px] overflow-auto">
                        {currentWilayaHomeOverrides.length === 0 ? (
                          <div className="rounded-lg border border-dashed border-black/15 bg-white/70 p-4 text-center text-[11px] text-[#64676E]">
                            لا توجد أسعار مخصصة لبلديات هذه الولاية
                          </div>
                        ) : (
                          currentWilayaHomeOverrides.map((ov) => (
                            <div
                              key={ov.id}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-black/8 bg-white px-3 py-2 text-xs"
                            >
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-[#141518]">
                                  {ov.municipalityName}
                                </span>
                                {ov.homePrice === 0 && (
                                  <span className="rounded bg-[#FDF2F2] border border-[#C53030]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#9B1C1C]">
                                    بدون بيت
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2">
                                <input
                                  type="number"
                                  min={0}
                                  value={
                                    `home::${ov.id}` in muniOverrideDrafts
                                      ? muniOverrideDrafts[`home::${ov.id}`]
                                      : String(ov.homePrice)
                                  }
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    const key = `home::${ov.id}`;
                                    setMuniOverrideDrafts((prev) => ({ ...prev, [key]: raw }));
                                    if (raw.trim() !== '') {
                                      handleSetCustomHomeMunicipality(
                                        ov.municipalityName,
                                        Number(raw)
                                      );
                                    }
                                  }}
                                  onBlur={(e) => {
                                    const key = `home::${ov.id}`;
                                    const raw = e.target.value.trim();
                                    setMuniOverrideDrafts((prev) => {
                                      if (!(key in prev)) return prev;
                                      const copy = { ...prev };
                                      delete copy[key];
                                      return copy;
                                    });
                                    if (raw === '') {
                                      handleSetCustomHomeMunicipality(ov.municipalityName, 0);
                                    }
                                  }}
                                  className="h-8 w-24 rounded border border-black/15 px-2 font-mono-num text-xs"
                                />
                                <span className="text-[11px] text-[#64676E]">د.ج</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleResetCustomHomeMunicipality(ov.municipalityName)
                                  }
                                  className="rounded border border-black/14 bg-white px-2 py-1 text-[11px] font-semibold text-[#141518] hover:bg-black/5 transition-colors"
                                >
                                  إرجاع للموحد
                                </button>
                              </div>
                            </div>
                          ))
                        )}
                      </div>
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
                  disabled={savingSocials || loadingSocials}
                  onClick={handleSaveSocials}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#141518] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#272930] disabled:opacity-60"
                >
                  <Save className="h-4 w-4" />
                  <span>{savingSocials ? 'جاري الحفظ...' : 'حفظ روابط التواصل'}</span>
                </button>
              </div>

              {loadingSocials && (
                <div className="rounded-xl bg-white border border-black/8 px-4 py-3 text-xs font-semibold text-[#4A4C52] flex items-center gap-2">
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  <span>جاري تحميل روابط التواصل...</span>
                </div>
              )}

              {socialsNotice && (
                <div className="rounded-xl bg-[#F2F7F4] border border-[#1E6F4E]/25 px-4 py-2.5 text-xs font-semibold text-[#1E6F4E]">
                  {socialsNotice}
                </div>
              )}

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

        </div>
      </main>

      {ordersToDeleteConfirm && ordersToDeleteConfirm.length > 0 && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4">
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md rounded-2xl bg-white border border-black/10 p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="h-10 w-10 rounded-full bg-[#FDF2F2] text-[#8A2E2E] flex items-center justify-center shrink-0">
                <Trash2 className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-[#141518]">
                  {ordersToDeleteConfirm.length === 1
                    ? `حذف الطلب ${ordersToDeleteConfirm[0].orderNumber}؟`
                    : `حذف ${ordersToDeleteConfirm.length} طلبات محددة؟`}
                </h3>
                <p className="text-xs sm:text-sm text-[#4A4C52] leading-relaxed">
                  {ordersToDeleteConfirm.length === 1
                    ? `سيتم حذف طلب الزبون «${ordersToDeleteConfirm[0].customerName}» نهائياً من قاعدة البيانات ولا يمكن التراجع عن ذلك.`
                    : `سيتم حذف الطلبات المحددة (${ordersToDeleteConfirm.length}) نهائياً من قاعدة البيانات ولا يمكن التراجع عن ذلك.`}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-2">
              <button
                type="button"
                disabled={deletingOrders}
                onClick={handleConfirmDeleteOrders}
                className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#8A2E2E] text-white text-xs font-semibold hover:bg-[#722424] disabled:opacity-60 cursor-pointer"
              >
                <Trash2 className="h-4 w-4" />
                <span>{deletingOrders ? 'جاري الحذف...' : 'نعم، حذف نهائي'}</span>
              </button>
              <button
                type="button"
                disabled={deletingOrders}
                onClick={() => setOrdersToDeleteConfirm(null)}
                className="min-h-[42px] inline-flex items-center justify-center rounded-lg border border-black/14 bg-white text-[#141518] text-xs font-semibold hover:bg-[#F6F6F4] disabled:opacity-60 cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}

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

      {communeResolver && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4">
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md rounded-2xl bg-white border border-black/10 p-6 shadow-2xl space-y-4"
          >
            <div className="space-y-1">
              <h3 className="text-base font-bold text-[#141518]">
                اختر البلدية المطابقة في Ecotrack
              </h3>
              <p className="text-xs text-[#4A4C52] leading-relaxed">
                طلب الزبون <span className="font-bold">{communeResolver.order.customerName}</span>{' '}
                مكتوب ببلدية «{communeResolver.order.municipality}» في ولاية{' '}
                {communeResolver.order.wilayaName}. اختر الاسم المعتمد في نظام Ecotrack لإرسال
                الطرد:
              </p>
            </div>

            <select
              value={communeResolver.selectedCommune}
              onChange={(e) =>
                setCommuneResolver((prev) =>
                  prev ? { ...prev, selectedCommune: e.target.value } : null
                )
              }
              className="w-full h-11 rounded-lg border border-black/15 px-3 text-base sm:text-sm"
            >
              {communeResolver.communes.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <button
                type="button"
                disabled={
                  !communeResolver.selectedCommune ||
                  ecotrackBusyOrderId === communeResolver.order.id
                }
                onClick={() =>
                  handleSendOrderToEcotrack(
                    communeResolver.order,
                    communeResolver.selectedCommune
                  )
                }
                className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#141518] text-white text-xs font-semibold hover:bg-[#272930] disabled:opacity-50"
              >
                <Send className="h-4 w-4" />
                <span>إرسال الطرد الآن</span>
              </button>
              <button
                type="button"
                onClick={() => setCommuneResolver(null)}
                className="min-h-[42px] inline-flex items-center justify-center rounded-lg border border-black/14 bg-white text-[#141518] text-xs font-semibold hover:bg-[#F6F6F4]"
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
