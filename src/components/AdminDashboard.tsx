import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  CloudUpload,
  Database,
  FileDown,
  ImagePlus,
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
  Upload,
  X,
} from 'lucide-react';
import { useFirebase } from '../context/FirebaseContext';
import {
  deleteOrdersFromFirestore,
  deleteProductFromFirestore,
  migrateStoreJsonToFirebase,
  saveCloudinarySettingsToFirestore,
  saveDeliveryConfigToFirestore,
  saveOrderEcotrackInfoInFirestore,
  saveProductToFirestore,
  saveSocialsToFirestore,
  subscribeAdminAllCollections,
  subscribeAdminOrders,
  updateOrderStatusInFirestore,
  uploadProductImageToCloudinary,
  type MigrationReport,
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
  StoreData,
  StoreSettings,
  WilayaData,
  WilayaRegion,
} from '../types/store';
import { SIZES } from '../types/store';
import {
  dataUrlToBlob,
  getCloudinaryConfig,
  saveLocalCloudinaryConfig,
} from '../utils/cloudinary';
import { formatDzd, getTotalProductStock } from '../utils/delivery';
import { exportOrdersToPdf } from '../utils/ordersPdf';
import { PWAInstallButton } from './PWAInstallButton';

interface AdminDashboardProps {
  products: Product[];
  offices: DeliveryOffice[];
  wilayas: WilayaData[];
  municipalityOverrides: MunicipalityOverride[];
  socials: SocialChannel[];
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
  const [storeSettings, setStoreSettings] = useState<StoreSettings | null>(null);
  const [activeTab, setActiveTab] = useState<
    'orders' | 'products' | 'delivery' | 'socials' | 'migration'
  >('orders');
  const [errorBanner, setErrorBanner] = useState('');
  const [uploadingId, setUploadingId] = useState<string | null>(null);

  // Orders state
  const [orderFilter, setOrderFilter] = useState<OrderStatus | 'all'>('all');
  const [updatingOrderId, setUpdatingOrderId] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [showExportDeleteConfirm, setShowExportDeleteConfirm] = useState(false);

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

  // Cloudinary & Base64 migration state
  const initialCloudinary = useMemo(() => getCloudinaryConfig(null), []);
  const [cloudinaryCloudName, setCloudinaryCloudName] = useState(initialCloudinary.cloudName);
  const [cloudinaryUploadPreset, setCloudinaryUploadPreset] = useState(
    initialCloudinary.uploadPreset
  );
  const [savingCloudinaryConfig, setSavingCloudinaryConfig] = useState(false);
  const [cloudinaryNotice, setCloudinaryNotice] = useState('');
  const [convertingBase64, setConvertingBase64] = useState(false);
  const [base64ConversionProgress, setBase64ConversionProgress] = useState('');

  // Products state
  const [localProducts, setLocalProducts] = useState<Product[]>(products);
  const [newProductId, setNewProductId] = useState(() => `prod-${Date.now()}`);
  const [newProduct, setNewProduct] = useState({
    name: '',
    category: 'ملابس رجالية',
    price: 5500,
    description: '',
    image: IMAGE_PRESETS[0].url,
    galleryImages: [] as string[],
    colors: [] as string[],
    stock: { S: 5, M: 8, L: 8, XL: 4, XXL: 3 } as Record<SizeKey, number>,
    published: true,
  });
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

  // Attach Firestore Admin live listeners ONLY after authReady && isAdmin
  useEffect(() => {
    if (!authReady || !isAdmin) {
      return;
    }

    const unsubOrders = subscribeAdminOrders(
      (list) => {
        setOrders(list);
        setErrorBanner('');
      },
      () => setErrorBanner('تعذر تحميل الطلبات من قاعدة البيانات، تأكد من اتصال الإنترنت')
    );

    const unsubAll = subscribeAdminAllCollections((partial) => {
      if (partial.products && partial.products.length > 0) {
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
        const resolved = getCloudinaryConfig(partial.settings);
        if (resolved.cloudName) {
          setCloudinaryCloudName((prev) => prev || resolved.cloudName);
        }
        if (resolved.uploadPreset) {
          setCloudinaryUploadPreset((prev) => prev || resolved.uploadPreset);
        }
      }
    });

    let active = true;
    getAuthToken()
      .then((token) => {
        if (!token || !active) return null;
        return fetch('/api/ecotrack', {
          headers: { Authorization: `Bearer ${token}` },
        });
      })
      .then(async (res) => {
        if (!res || !active) return;
        const ct = res.headers.get('content-type') || '';
        if (!ct.includes('application/json')) return;
        const data = (await res.json()) as { configured?: boolean };
        if (active) {
          setEcotrackCheck((prev) => ({
            ...prev,
            configured: Boolean(data.configured),
          }));
        }
      })
      .catch(() => {
        // Ignore silent status check
      });

    return () => {
      active = false;
      unsubOrders();
      unsubAll();
    };
  }, [authReady, isAdmin, getAuthToken]);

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
      const res = await fetch('/api/ecotrack', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action: 'verify' }),
      });
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) {
        throw new Error('خدمة Ecotrack غير متاحة على الخادم حالياً');
      }
      const data = (await res.json()) as {
        configured?: boolean;
        valid?: boolean;
        wilayasCount?: number;
        message?: string;
        error?: string;
      };
      setEcotrackCheck({
        loading: false,
        configured: data.configured ?? false,
        valid: Boolean(data.valid),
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
      const res = await fetch('/api/ecotrack', {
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
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) {
        throw new Error('خدمة Ecotrack غير متاحة على الخادم حالياً');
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
      await updateOrderStatusInFirestore(orderId, status);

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
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر تصدير الطلبات أو حذفها';
      setErrorBanner(msg);
    } finally {
      setExportingPdf(false);
    }
  };

  const cloudinaryReady = Boolean(cloudinaryCloudName.trim() && cloudinaryUploadPreset.trim());

  const base64Stats = useMemo(() => {
    let productsWithBase64 = 0;
    let totalBase64Images = 0;
    for (const p of localProducts) {
      let has = false;
      if (typeof p.image === 'string' && p.image.startsWith('data:image/')) {
        totalBase64Images += 1;
        has = true;
      }
      if (Array.isArray(p.galleryImages)) {
        for (const g of p.galleryImages) {
          if (typeof g === 'string' && g.startsWith('data:image/')) {
            totalBase64Images += 1;
            has = true;
          }
        }
      }
      if (has) productsWithBase64 += 1;
    }
    return { productsWithBase64, totalBase64Images };
  }, [localProducts]);

  const handleSaveCloudinarySettings = async () => {
    const cloudName = cloudinaryCloudName.trim();
    const uploadPreset = cloudinaryUploadPreset.trim();
    if (!cloudName || !uploadPreset) {
      setErrorBanner('يرجى إدخال كل من Cloud Name و Upload Preset (Unsigned) قبل الحفظ.');
      return;
    }
    setSavingCloudinaryConfig(true);
    setErrorBanner('');
    setCloudinaryNotice('');
    try {
      saveLocalCloudinaryConfig(cloudName, uploadPreset);
      await saveCloudinarySettingsToFirestore(cloudName, uploadPreset);
      setCloudinaryNotice('تم حفظ إعدادات Cloudinary بنجاح. يمكنك الآن رفع الصور مباشرة.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'تعذر حفظ إعدادات Cloudinary');
    } finally {
      setSavingCloudinaryConfig(false);
    }
  };

  // Direct compressed browser upload to Cloudinary (never saves Base64 into Firestore)
  const uploadImageFile = async (
    productId: string,
    file: File
  ): Promise<string | null> => {
    const cloudName = cloudinaryCloudName.trim();
    const uploadPreset = cloudinaryUploadPreset.trim();
    if (!cloudName || !uploadPreset) {
      setErrorBanner(
        'يرجى إدخال وحفظ Cloud Name و Upload Preset لخدمة Cloudinary أعلاه قبل رفع الصور.'
      );
      return null;
    }

    setUploadingId(productId);
    setErrorBanner('');
    try {
      const { url } = await uploadProductImageToCloudinary({
        fileBlob: file,
        cloudName,
        uploadPreset,
        fileName: file.name,
      });
      return url;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorBanner(`تعذر رفع الصورة: ${msg}`);
      return null;
    } finally {
      setUploadingId(null);
    }
  };

  const handleConvertBase64ToCloudinary = async () => {
    const cloudName = cloudinaryCloudName.trim();
    const uploadPreset = cloudinaryUploadPreset.trim();
    if (!cloudName || !uploadPreset) {
      setErrorBanner(
        'يرجى إدخال وحفظ Cloud Name و Upload Preset لخدمة Cloudinary أولاً قبل تحويل الصور القديمة.'
      );
      return;
    }

    const targets = localProducts.filter(
      (p) =>
        (typeof p.image === 'string' && p.image.startsWith('data:image/')) ||
        (Array.isArray(p.galleryImages) &&
          p.galleryImages.some((g) => typeof g === 'string' && g.startsWith('data:image/')))
    );

    if (targets.length === 0) {
      setCloudinaryNotice('جميع صور المنتجات تستخدم روابط قصيرة بالفعل.');
      return;
    }

    setConvertingBase64(true);
    setErrorBanner('');
    setCloudinaryNotice('');
    let convertedImages = 0;

    try {
      for (let idx = 0; idx < targets.length; idx++) {
        const prod = targets[idx];
        setBase64ConversionProgress(
          `جاري تحويل صور «${prod.name}» (${idx + 1}/${targets.length})...`
        );

        let nextImage = prod.image;
        if (typeof prod.image === 'string' && prod.image.startsWith('data:image/')) {
          const blob = await dataUrlToBlob(prod.image);
          const uploaded = await uploadProductImageToCloudinary({
            fileBlob: blob,
            cloudName,
            uploadPreset,
            fileName: `${prod.id}_main.jpg`,
          });
          nextImage = uploaded.url;
          convertedImages += 1;
        }

        let nextGallery = Array.isArray(prod.galleryImages) ? [...prod.galleryImages] : [];
        if (nextGallery.some((g) => typeof g === 'string' && g.startsWith('data:image/'))) {
          const updatedGallery: string[] = [];
          for (let gIdx = 0; gIdx < nextGallery.length; gIdx++) {
            const g = nextGallery[gIdx];
            if (typeof g === 'string' && g.startsWith('data:image/')) {
              const gBlob = await dataUrlToBlob(g);
              const uploadedG = await uploadProductImageToCloudinary({
                fileBlob: gBlob,
                cloudName,
                uploadPreset,
                fileName: `${prod.id}_gallery_${gIdx + 1}.jpg`,
              });
              updatedGallery.push(uploadedG.url);
              convertedImages += 1;
            } else if (g) {
              updatedGallery.push(g);
            }
          }
          nextGallery = updatedGallery;
        }

        const updatedProd: Product = {
          ...prod,
          image: nextImage,
          galleryImages: nextGallery,
        };
        await saveProductToFirestore(updatedProd);
        setLocalProducts((prev) =>
          prev.map((item) => (item.id === prod.id ? updatedProd : item))
        );
      }

      setCloudinaryNotice(
        `تم تحويل ${convertedImages} صورة قديمة من Base64 إلى روابط Cloudinary قصيرة وتحديث Firestore بنجاح.`
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'تعذر إكمال تحويل الصور القديمة إلى Cloudinary'
      );
    } finally {
      setConvertingBase64(false);
      setBase64ConversionProgress('');
    }
  };

  // Color helpers
  const toggleNewProductColor = (color: string) => {
    const clean = color.trim();
    if (!clean) return;
    setNewProduct((prev) => ({
      ...prev,
      colors: prev.colors.includes(clean)
        ? prev.colors.filter((c) => c !== clean)
        : [...prev.colors, clean],
    }));
  };

  const addCustomNewColor = () => {
    const clean = newColorInput.trim();
    if (!clean) return;
    setNewProduct((prev) => ({
      ...prev,
      colors: prev.colors.includes(clean) ? prev.colors : [...prev.colors, clean],
    }));
    setNewColorInput('');
  };

  const toggleExistingProductColor = (productId: string, color: string) => {
    const clean = color.trim();
    if (!clean) return;
    setLocalProducts((prev) =>
      prev.map((p) => {
        if (p.id !== productId) return p;
        const current = p.colors || [];
        return {
          ...p,
          colors: current.includes(clean)
            ? current.filter((c) => c !== clean)
            : [...current, clean],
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
        return { ...p, colors: [...current, clean] };
      })
    );
    setEditColorInputs((prev) => ({ ...prev, [productId]: '' }));
  };

  // Products handlers
  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const productToSave: Product = {
        id: newProductId,
        name: newProduct.name.trim(),
        category: newProduct.category,
        price: Math.max(0, Math.round(newProduct.price)),
        description: newProduct.description.trim(),
        image: newProduct.image,
        galleryImages: newProduct.galleryImages,
        colors: newProduct.colors,
        stock: {
          S: Math.max(0, Math.round(newProduct.stock.S ?? 0)),
          M: Math.max(0, Math.round(newProduct.stock.M ?? 0)),
          L: Math.max(0, Math.round(newProduct.stock.L ?? 0)),
          XL: Math.max(0, Math.round(newProduct.stock.XL ?? 0)),
          XXL: Math.max(0, Math.round(newProduct.stock.XXL ?? 0)),
        },
        published: newProduct.published,
      };
      await saveProductToFirestore(productToSave);
      setShowNewProductForm(false);
      setNewProductId(`prod-${Date.now()}`);
      setNewProduct({
        name: '',
        category: 'ملابس رجالية',
        price: 5500,
        description: '',
        image: IMAGE_PRESETS[0].url,
        galleryImages: [],
        colors: [],
        stock: { S: 5, M: 8, L: 8, XL: 4, XXL: 3 },
        published: true,
      });
      setNewColorInput('');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'تعذر حفظ المنتج');
    }
  };

  const handleSaveProduct = async (prod: Product) => {
    try {
      await saveProductToFirestore({
        ...prod,
        colors: prod.colors || [],
        stock: {
          S: Math.max(0, Math.round(prod.stock?.S ?? 0)),
          M: Math.max(0, Math.round(prod.stock?.M ?? 0)),
          L: Math.max(0, Math.round(prod.stock?.L ?? 0)),
          XL: Math.max(0, Math.round(prod.stock?.XL ?? 0)),
          XXL: Math.max(0, Math.round(prod.stock?.XXL ?? 0)),
        },
        published: prod.published !== false,
      });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'تعذر حفظ المنتج');
    }
  };

  const handleDeleteProduct = async (id: string) => {
    try {
      await deleteProductFromFirestore(id);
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
        const prevRate = w.rates[selectedOfficeId] || { homePrice: 600, deskPrice: 400 };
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

  const handleBulkApplyRates = () => {
    const h = Math.max(0, Math.round(Number(bulkHome) || 0));
    const d = Math.max(0, Math.round(Number(bulkDesk) || 0));
    setLocalWilayas((prev) =>
      prev.map((w) => {
        if (regionFilter !== 'all' && w.region !== regionFilter) return w;
        return {
          ...w,
          rates: {
            ...w.rates,
            [selectedOfficeId]: { homePrice: h, deskPrice: d },
          },
        };
      })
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
          [id]: { homePrice: 700, deskPrice: 450 },
        },
      }))
    );
    setSelectedOfficeId(id);
    setNewOfficeName('');
  };

  const currentMuniWilaya = useMemo(
    () => localWilayas.find((w) => w.code === muniWilayaCode) || localWilayas[0],
    [localWilayas, muniWilayaCode]
  );

  const handleAddMunicipality = () => {
    const clean = newMuniName.trim();
    if (!clean || !currentMuniWilaya) return;
    if (currentMuniWilaya.municipalities.includes(clean)) {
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
  };

  const handleSaveDelivery = async () => {
    try {
      await saveDeliveryConfigToFirestore({
        offices: localOffices,
        wilayas: localWilayas,
        municipalityOverrides: localOverrides,
        existingOverrideIds: persistedOverrideIds,
      });
      setPersistedOverrideIds(localOverrides.map((o) => o.id));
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
        throw new Error('تعذر قراءة ملف data/store.json من الخادم');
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
        cloudinaryConfig: {
          cloudName: cloudinaryCloudName,
          uploadPreset: cloudinaryUploadPreset,
        },
        onProgress: (msg) => setMigrationProgress(msg),
      });
      setMigrationReport(report);
      setMigrationProgress('');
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

                <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto justify-between sm:justify-end">
                  <span className="text-[11px] sm:text-xs text-[#64676E]">
                    يتم خصم المخزون فقط عند اختيار «تم التسليم»
                  </span>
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
                    لا توجد طلبات مطابقة حالياً في Firestore. ستظهر الطلبات هنا فور تسجيل أي طلب أو بعد
                    ترحيل البيانات.
                  </div>
                ) : (
                  <>
                    {/* Mobile Cards View */}
                    <div className="md:hidden divide-y divide-black/10">
                      {filteredOrders.map((ord) => (
                        <div key={ord.id} className="p-4 space-y-3">
                          <div className="flex items-center justify-between gap-2">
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
                            <span className="font-mono-num text-sm font-bold text-[#1E6F4E]">
                              {formatDzd(ord.total)}
                            </span>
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
                            <th className="py-3 px-4 font-semibold">Ecotrack</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-black/6 tabular-nums">
                          {filteredOrders.map((ord) => (
                            <tr key={ord.id} className="hover:bg-[#FAF9F7]/60">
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
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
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
                    ارفع صور القطع مباشرة إلى Cloudinary بروابط قصيرة (تستهلك وحدة قراءة واحدة فقط في
                    Firestore).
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

              {/* Cloudinary Unsigned Upload Settings & Base64 Migration Card */}
              <div className="rounded-2xl bg-white border border-black/10 p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CloudUpload className="h-4 w-4 text-[#946B3B] shrink-0" />
                    <div>
                      <h3 className="text-sm font-bold text-[#141518]">
                        إعدادات رفع الصور السريع (Cloudinary Unsigned)
                      </h3>
                      <p className="text-[11px] text-[#64676E]">
                        يضغط الصور في المتصفح (حد أقصى 1200px) ويرفعها مباشرة بدون حفظ Base64 داخل
                        Firestore.
                      </p>
                    </div>
                  </div>
                  <span
                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                      cloudinaryReady
                        ? 'bg-[#F2F7F4] border border-[#1E6F4E]/25 text-[#1E6F4E]'
                        : 'bg-[#FDF8F1] border border-[#D2A773] text-[#7A5326]'
                    }`}
                  >
                    {cloudinaryReady ? 'جاهز للرفع المباشر' : 'بانتظار Cloud Name و Upload Preset'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                  <label className="sm:col-span-4 block space-y-1">
                    <span className="text-xs font-semibold text-[#4A4C52]">Cloud Name</span>
                    <input
                      type="text"
                      dir="ltr"
                      value={cloudinaryCloudName}
                      onChange={(e) => setCloudinaryCloudName(e.target.value)}
                      placeholder="مثال: bahi-boutique"
                      className="w-full h-10 rounded-lg border border-black/15 px-3 text-xs font-mono-num text-left"
                    />
                  </label>
                  <label className="sm:col-span-5 block space-y-1">
                    <span className="text-xs font-semibold text-[#4A4C52]">
                      Upload Preset (من نوع Unsigned)
                    </span>
                    <input
                      type="text"
                      dir="ltr"
                      value={cloudinaryUploadPreset}
                      onChange={(e) => setCloudinaryUploadPreset(e.target.value)}
                      placeholder="مثال: bahi_unsigned"
                      className="w-full h-10 rounded-lg border border-black/15 px-3 text-xs font-mono-num text-left"
                    />
                  </label>
                  <div className="sm:col-span-3">
                    <button
                      type="button"
                      disabled={savingCloudinaryConfig}
                      onClick={handleSaveCloudinarySettings}
                      className="w-full h-10 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#141518] px-4 text-xs font-semibold text-white hover:bg-[#272930] disabled:opacity-60 cursor-pointer"
                    >
                      <Save className="h-3.5 w-3.5" />
                      <span>
                        {savingCloudinaryConfig ? 'جاري الحفظ...' : 'حفظ إعدادات الرفع'}
                      </span>
                    </button>
                  </div>
                </div>

                {cloudinaryNotice && (
                  <div className="rounded-lg bg-[#F2F7F4] border border-[#1E6F4E]/25 px-3.5 py-2 text-xs font-semibold text-[#1E6F4E]">
                    {cloudinaryNotice}
                  </div>
                )}

                {base64Stats.totalBase64Images > 0 && (
                  <div className="rounded-xl bg-[#FDF8F1] border border-[#D2A773] p-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5 text-xs text-[#7A5326]">
                      <p className="font-bold">
                        تم رصد {base64Stats.totalBase64Images} صورة قديمة بصيغة Base64 (في{' '}
                        {base64Stats.productsWithBase64} منتج)
                      </p>
                      <p className="text-[11px]">
                        تحويلها إلى روابط Cloudinary يخفض استهلاك قراءات Firestore من ~40 وحدة إلى
                        وحدة واحدة لكل زائر.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={convertingBase64 || !cloudinaryReady}
                      onClick={handleConvertBase64ToCloudinary}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#946B3B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7A5326] disabled:opacity-50 cursor-pointer"
                    >
                      <CloudUpload className="h-4 w-4" />
                      <span>
                        {convertingBase64
                          ? base64ConversionProgress || 'جاري التحويل...'
                          : `تحويل الصور القديمة إلى Cloudinary (${base64Stats.totalBase64Images})`}
                      </span>
                    </button>
                  </div>
                )}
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

                    <div className="space-y-1">
                      <span className="block text-xs font-semibold">
                        الصورة الرئيسية (رفع إلى Cloudinary أو اختيار جاهز)
                      </span>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <img
                          src={newProduct.image}
                          alt="معاينة الصورة"
                          className="h-12 w-14 rounded-lg object-cover bg-[#ECECE8] border border-black/10 shrink-0"
                        />
                        <label className="inline-flex items-center gap-2 h-10 rounded-lg border border-black/20 bg-[#FAF9F7] px-3.5 text-xs font-semibold text-[#141518] hover:bg-black/5 cursor-pointer whitespace-nowrap">
                          <Upload className="h-4 w-4" />
                          <span>
                            {uploadingId === newProductId ? 'جاري الرفع...' : 'رفع صورة من الهاتف'}
                          </span>
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={async (e) => {
                              const file = e.target.files?.[0];
                              e.target.value = '';
                              if (!file) return;
                              const url = await uploadImageFile(newProductId, file);
                              if (url) {
                                setNewProduct((prev) => ({ ...prev, image: url }));
                              }
                            }}
                          />
                        </label>
                        <select
                          value={
                            IMAGE_PRESETS.some((p) => p.url === newProduct.image)
                              ? newProduct.image
                              : ''
                          }
                          onChange={(e) => {
                            if (e.target.value) {
                              setNewProduct({ ...newProduct, image: e.target.value });
                            }
                          }}
                          className="flex-1 min-w-[160px] h-10 rounded-lg border border-black/15 px-2.5 text-xs"
                        >
                          <option value="">صورة مرفوعة على Cloudinary</option>
                          {IMAGE_PRESETS.map((img) => (
                            <option key={img.url} value={img.url}>
                              {img.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>

                  {/* Additional Gallery Images for New Product */}
                  <div className="space-y-2 pt-1 border-t border-black/8">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#141518]">
                        صور إضافية للمعرض (galleryImages — اختياري)
                      </span>
                      <label className="inline-flex items-center gap-1.5 rounded-lg border border-black/15 bg-[#FAF9F7] px-3 py-1.5 text-xs font-semibold text-[#141518] hover:bg-black/5 cursor-pointer">
                        <ImagePlus className="h-3.5 w-3.5" />
                        <span>
                          {uploadingId === `${newProductId}-gallery`
                            ? 'جاري رفع الصور...'
                            : 'إضافة صور للمعرض'}
                        </span>
                        <input
                          type="file"
                          accept="image/*"
                          multiple
                          className="hidden"
                          onChange={async (e) => {
                            const files = Array.from(e.target.files || []);
                            e.target.value = '';
                            if (!files.length) return;
                            const uploadedUrls: string[] = [];
                            for (const f of files.slice(0, 6)) {
                              const url = await uploadImageFile(`${newProductId}-gallery`, f);
                              if (url) uploadedUrls.push(url);
                            }
                            if (uploadedUrls.length > 0) {
                              setNewProduct((prev) => ({
                                ...prev,
                                galleryImages: [...prev.galleryImages, ...uploadedUrls].slice(0, 10),
                              }));
                            }
                          }}
                        />
                      </label>
                    </div>

                    {newProduct.galleryImages.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {newProduct.galleryImages.map((gUrl, idx) => (
                          <div key={`${gUrl}-${idx}`} className="relative">
                            <img
                              src={gUrl}
                              alt={`صورة إضافية ${idx + 1}`}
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

              <div className="grid grid-cols-1 gap-4">
                {localProducts.map((prod) => {
                  const prodColors = prod.colors || [];
                  return (
                    <div
                      key={prod.id}
                      className="rounded-xl bg-white border border-black/8 p-4 sm:p-5 space-y-4"
                    >
                      <div className="flex flex-col lg:flex-row items-start lg:items-center gap-4 lg:gap-5">
                        <div className="flex items-center gap-3 lg:flex-col lg:items-center lg:gap-1.5 shrink-0">
                          <img
                            src={prod.image}
                            alt={prod.name}
                            referrerPolicy="no-referrer"
                            className="h-20 w-24 sm:h-24 sm:w-28 rounded-lg object-cover bg-[#ECECE8]"
                          />
                          <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#141518] hover:underline cursor-pointer">
                            <Upload className="h-3 w-3" />
                            <span>{uploadingId === prod.id ? 'جاري الرفع...' : 'تغيير الصورة'}</span>
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={async (e) => {
                                const file = e.target.files?.[0];
                                e.target.value = '';
                                if (!file) return;
                                const url = await uploadImageFile(prod.id, file);
                                if (url) {
                                  setLocalProducts((prev) =>
                                    prev.map((p) => (p.id === prod.id ? { ...p, image: url } : p))
                                  );
                                }
                              }}
                            />
                          </label>
                          {prod.image.startsWith('data:image/') && (
                            <span className="text-[10px] font-semibold text-[#946B3B] text-center max-w-[115px] leading-tight">
                              صورة Base64 قديمة — أعد رفعها أو حوّلها أعلاه
                            </span>
                          )}
                          {prod.image.startsWith('/uploads/') && (
                            <span className="text-[10px] font-semibold text-[#9B1C1C] text-center max-w-[115px] leading-tight">
                              أعد رفع الصورة واضغط حفظ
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
                                  className="w-full h-9 rounded-lg border border-black/14 px-2 text-xs font-mono-num text-center"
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

                      {/* Product Available Colors Row */}
                      <div className="pt-3 border-t border-black/6 flex flex-wrap items-center gap-2">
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

                      {/* Product Gallery Images Row */}
                      <div className="pt-3 border-t border-black/6 flex flex-wrap items-center gap-2.5">
                        <span className="text-xs font-semibold text-[#5C5E64]">صور المعرض:</span>
                        {(prod.galleryImages || []).map((gUrl, gIdx) => (
                          <div key={`${prod.id}-g-${gIdx}`} className="relative">
                            <img
                              src={gUrl}
                              alt={`${prod.name} ${gIdx + 1}`}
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
                        <label className="inline-flex items-center gap-1 rounded-lg border border-black/14 bg-[#FAF9F7] px-2.5 py-1.5 text-[11px] font-semibold text-[#141518] hover:bg-black/5 cursor-pointer">
                          <ImagePlus className="h-3.5 w-3.5" />
                          <span>
                            {uploadingId === `${prod.id}-gallery`
                              ? 'جاري الرفع...'
                              : 'إضافة صور للمعرض'}
                          </span>
                          <input
                            type="file"
                            accept="image/*"
                            multiple
                            className="hidden"
                            onChange={async (e) => {
                              const files = Array.from(e.target.files || []);
                              e.target.value = '';
                              if (!files.length) return;
                              const uploaded: string[] = [];
                              for (const f of files.slice(0, 6)) {
                                const url = await uploadImageFile(`${prod.id}-gallery`, f);
                                if (url) uploaded.push(url);
                              }
                              if (uploaded.length > 0) {
                                setLocalProducts((prev) =>
                                  prev.map((p) =>
                                    p.id === prod.id
                                      ? {
                                          ...p,
                                          galleryImages: [
                                            ...(p.galleryImages || []),
                                            ...uploaded,
                                          ].slice(0, 10),
                                        }
                                      : p
                                  )
                                );
                              }
                            }}
                          />
                        </label>
                        {(prod.galleryImages || []).some((g) => g.startsWith('data:image/')) && (
                          <span className="text-[11px] font-semibold text-[#946B3B]">
                            تحتوي على صور Base64 قديمة
                          </span>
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

                <div className="flex flex-wrap items-end gap-3 rounded-lg bg-[#FAF9F7] border border-black/8 p-3.5">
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

                <div className="max-h-[420px] overflow-auto border border-black/8 rounded-lg">
                  <table className="w-full text-xs text-right border-collapse">
                    <thead className="sticky top-0 bg-[#FAF9F7] border-b border-black/10 text-[#64676E]">
                      <tr>
                        <th className="py-2.5 px-3 font-semibold">الرمز</th>
                        <th className="py-2.5 px-3 font-semibold">الولاية</th>
                        <th className="py-2.5 px-3 font-semibold">عدد البلديات</th>
                        <th className="py-2.5 px-3 font-semibold">التوصيل للمنزل (د.ج)</th>
                        <th className="py-2.5 px-3 font-semibold">التوصيل للمكتب (د.ج)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/6 tabular-nums">
                      {filteredWilayas.map((w) => {
                        const r = w.rates[selectedOfficeId] || { homePrice: 700, deskPrice: 450 };
                        return (
                          <tr key={w.code} className="hover:bg-[#FAF9F7]">
                            <td className="py-2 px-3 font-mono-num font-bold">{w.code}</td>
                            <td className="py-2 px-3 font-semibold">
                              {w.nameAr}{' '}
                              <span className="text-[#64676E] font-normal">({w.nameFr})</span>
                            </td>
                            <td className="py-2 px-3 text-[#64676E]">{w.municipalities.length}</td>
                            <td className="py-2 px-3">
                              <input
                                type="number"
                                min={0}
                                value={r.homePrice}
                                onChange={(e) =>
                                  handleWilayaRateEdit(w.code, 'homePrice', Number(e.target.value))
                                }
                                className="h-8 w-28 rounded-md border border-black/15 bg-white px-2 font-mono-num"
                              />
                            </td>
                            <td className="py-2 px-3">
                              <input
                                type="number"
                                min={0}
                                value={r.deskPrice}
                                onChange={(e) =>
                                  handleWilayaRateEdit(w.code, 'deskPrice', Number(e.target.value))
                                }
                                className="h-8 w-28 rounded-md border border-black/15 bg-white px-2 font-mono-num"
                              />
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
                  <span>رفع صور المنتجات الحالية تلقائياً إلى Cloudinary وتحديث روابطها</span>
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
                        اكتمل الترحيل بنجاح — تم رفع {migrationReport.imagesMigrated} صورة إلى
                        Cloudinary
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
                          تنبيه رفع الصور إلى Cloudinary (تم الإبقاء على الروابط الأصلية للصور
                          التالية):
                        </p>
                        {migrationReport.storageWarnings.map((w, idx) => (
                          <p key={idx} dir="ltr" className="font-mono-num">
                            {w}
                          </p>
                        ))}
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
