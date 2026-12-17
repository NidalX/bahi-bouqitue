import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  Instagram,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  Send,
  Share2,
  ShoppingBag,
} from 'lucide-react';
import { CartChoiceModal } from '../components/CartChoiceModal';
import { DeliveryEstimatorSection } from '../components/DeliveryEstimatorSection';
import { ProductCard } from '../components/ProductCard';
import { DEFAULT_DELIVERY_OFFICES, DEFAULT_SOCIALS } from '../data/storeDefaults';
import {
  createOrderInFirestore,
  fetchDeliveryMetaFromFirestore,
  fetchStorefrontCatalogFromFirestore,
} from '../services/firebasePublic';
import type {
  CartItem,
  DeliveryOffice,
  DeliveryType,
  MunicipalityOverride,
  Order,
  OrderItem,
  Product,
  SizeKey,
  SocialChannel,
  SocialPlatform,
  WilayaData,
} from '../types/store';
import { SIZES } from '../types/store';
import {
  getOrderCooldownRemainingSeconds,
  getProductSizeStock,
  isValidAlgerianMobile,
  normalizeAlgerianPhone,
  recordOrderSubmissionTimestamp,
  resolveDeliveryFee,
} from '../utils/delivery';

const CheckoutDrawer = lazy(() =>
  import('../components/CheckoutDrawer').then((m) => ({ default: m.CheckoutDrawer }))
);

const PRODUCTS_CACHE_KEY = 'bahi_boutique_products_v1';
const DELIVERY_CACHE_KEY = 'bahi_boutique_delivery_cache_v1';
const CATALOG_CACHE_TTL_MS = 5 * 60 * 1000;
const DELIVERY_CACHE_TTL_MS = 60 * 60 * 1000;

interface PublicStoreState {
  products: Product[];
  offices: DeliveryOffice[];
  wilayas: WilayaData[];
  municipalityOverrides: MunicipalityOverride[];
  socials: SocialChannel[];
}

function renderSocialIcon(platform: SocialPlatform) {
  switch (platform) {
    case 'instagram':
      return <Instagram className="h-4 w-4 shrink-0" />;
    case 'whatsapp':
      return <MessageCircle className="h-4 w-4 shrink-0" />;
    case 'phone':
      return <Phone className="h-4 w-4 shrink-0" />;
    case 'telegram':
      return <Send className="h-4 w-4 shrink-0" />;
    case 'email':
      return <Mail className="h-4 w-4 shrink-0" />;
    case 'address':
      return <MapPin className="h-4 w-4 shrink-0" />;
    default:
      return <Share2 className="h-4 w-4 shrink-0" />;
  }
}

function generateOrderIdentifiers(): { id: string; orderNumber: string } {
  const now = Date.now();
  let randHex = '';
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buf = new Uint8Array(4);
    crypto.getRandomValues(buf);
    randHex = Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  } else {
    randHex = Math.random().toString(36).slice(2, 10).padEnd(8, '0').toUpperCase();
  }
  return {
    id: `ord-${now}-${randHex.toLowerCase()}`,
    orderNumber: `BB-${String(now).slice(-5)}-${randHex}`,
  };
}

export function StorefrontApp() {
  const [fallbackStore, setFallbackStore] = useState<PublicStoreState>(() => ({
    products: [],
    offices: DEFAULT_DELIVERY_OFFICES,
    wilayas: [],
    municipalityOverrides: [],
    socials: DEFAULT_SOCIALS,
  }));

  const initialCacheRef = useRef<{
    snap: Partial<PublicStoreState>;
    catalogCachedAt: number;
    deliveryCachedAt: number;
  } | null>(null);

  if (initialCacheRef.current === null) {
    const snap: Partial<PublicStoreState> = {};
    let catalogCachedAt = 0;
    let deliveryCachedAt = 0;
    try {
      const cachedProds = localStorage.getItem(PRODUCTS_CACHE_KEY);
      if (cachedProds) {
        const parsed = JSON.parse(cachedProds) as
          | Product[]
          | { products?: Product[]; socials?: SocialChannel[]; cachedAt?: number };
        if (Array.isArray(parsed)) {
          if (parsed.length > 0) {
            snap.products = parsed;
          }
        } else if (parsed && Array.isArray(parsed.products) && parsed.products.length > 0) {
          snap.products = parsed.products;
          if (Array.isArray(parsed.socials) && parsed.socials.length > 0) {
            snap.socials = parsed.socials;
          }
          if (typeof parsed.cachedAt === 'number') {
            catalogCachedAt = parsed.cachedAt;
          }
        }
      }
      const cachedMetaRaw = localStorage.getItem(DELIVERY_CACHE_KEY);
      if (cachedMetaRaw) {
        const parsedMeta = JSON.parse(cachedMetaRaw) as {
          offices?: DeliveryOffice[];
          wilayas?: WilayaData[];
          municipalityOverrides?: MunicipalityOverride[];
          cachedAt?: number;
        };
        if (parsedMeta && Array.isArray(parsedMeta.wilayas) && parsedMeta.wilayas.length > 0) {
          snap.offices = parsedMeta.offices;
          snap.wilayas = parsedMeta.wilayas;
          snap.municipalityOverrides = parsedMeta.municipalityOverrides || [];
          if (typeof parsedMeta.cachedAt === 'number') {
            deliveryCachedAt = parsedMeta.cachedAt;
          }
        }
      }
    } catch {
      // Ignore storage read errors
    }
    initialCacheRef.current = { snap, catalogCachedAt, deliveryCachedAt };
  }

  const [firestoreSnap, setFirestoreSnap] = useState<Partial<PublicStoreState>>(
    () => initialCacheRef.current!.snap
  );

  const [catalogLoading, setCatalogLoading] = useState<boolean>(
    () => firestoreSnap.products === undefined
  );
  const [catalogError, setCatalogError] = useState<boolean>(false);
  const [selectedSizeFilter, setSelectedSizeFilter] = useState<SizeKey | 'الكل'>('الكل');
  const [visibleProductCount, setVisibleProductCount] = useState(12);
  const [cart, setCart] = useState<CartItem[]>(() => {
    try {
      const saved = localStorage.getItem('bahi_boutique_cart');
      return saved ? (JSON.parse(saved) as CartItem[]) : [];
    } catch {
      return [];
    }
  });

  const [justAdded, setJustAdded] = useState<{
    product: Product;
    size: SizeKey;
    color?: string;
    quantity: number;
  } | null>(null);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerInitialView, setDrawerInitialView] = useState<'cart' | 'checkout'>('cart');

  const deliverySectionRef = useRef<HTMLDivElement | null>(null);
  const catalogCachedAtRef = useRef(initialCacheRef.current!.catalogCachedAt);
  const deliveryCachedAtRef = useRef(initialCacheRef.current!.deliveryCachedAt);
  const deliveryFetchedRef = useRef(
    Boolean(
      initialCacheRef.current!.snap.wilayas &&
        initialCacheRef.current!.snap.wilayas.length > 0 &&
        initialCacheRef.current!.deliveryCachedAt > 0 &&
        Date.now() - initialCacheRef.current!.deliveryCachedAt < DELIVERY_CACHE_TTL_MS
    )
  );
  const deliveryInFlightRef = useRef<Promise<void> | null>(null);
  const mountedRef = useRef(true);
  const hasCachedProductsRef = useRef(Boolean(firestoreSnap.products && firestoreSnap.products.length > 0));

  const ensureDeliveryMetaLoaded = useCallback(async () => {
    if (
      deliveryFetchedRef.current &&
      Date.now() - deliveryCachedAtRef.current < DELIVERY_CACHE_TTL_MS
    ) {
      return;
    }
    if (deliveryInFlightRef.current) {
      return deliveryInFlightRef.current;
    }

    const run = (async () => {
      try {
        const meta = await fetchDeliveryMetaFromFirestore();
        if (meta.wilayas.length > 0 || meta.offices.length > 0) {
          setFirestoreSnap((prev) => ({
            ...prev,
            offices: meta.offices,
            wilayas: meta.wilayas,
            municipalityOverrides: meta.municipalityOverrides,
          }));
          if (meta.wilayas.length > 0) {
            const now = Date.now();
            deliveryCachedAtRef.current = now;
            deliveryFetchedRef.current = true;
            try {
              localStorage.setItem(
                DELIVERY_CACHE_KEY,
                JSON.stringify({ ...meta, cachedAt: now })
              );
            } catch {
              // Ignore quota errors
            }
            return;
          }
        }
      } catch {
        // Fall through to dynamic fallback
      }

      try {
        const { buildInitialWilayas, DEFAULT_DELIVERY_OFFICES: FALLBACK_OFFICES } = await import(
          '../data/algeriaWilayas'
        );
        const localWilayas = buildInitialWilayas();
        setFallbackStore((prev) => ({
          ...prev,
          offices: prev.offices.length > 0 ? prev.offices : FALLBACK_OFFICES,
          wilayas: prev.wilayas.length > 0 ? prev.wilayas : localWilayas,
        }));
      } catch {
        deliveryFetchedRef.current = false;
      }
    })();

    deliveryInFlightRef.current = run.finally(() => {
      deliveryInFlightRef.current = null;
    });
    return deliveryInFlightRef.current;
  }, []);

  const loadCatalog = useCallback(async (isManualRetry = false) => {
    if (
      !isManualRetry &&
      hasCachedProductsRef.current &&
      catalogCachedAtRef.current > 0 &&
      Date.now() - catalogCachedAtRef.current < CATALOG_CACHE_TTL_MS
    ) {
      setCatalogLoading(false);
      setCatalogError(false);
      return;
    }

    if (isManualRetry) {
      setCatalogError(false);
      setCatalogLoading(true);
    }

    try {
      const catalog = await fetchStorefrontCatalogFromFirestore();
      if (!mountedRef.current) return;

      const now = Date.now();
      catalogCachedAtRef.current = now;
      hasCachedProductsRef.current = catalog.products.length > 0;
      setFirestoreSnap((prev) => ({
        ...prev,
        products: catalog.products,
        ...(catalog.socials.length > 0 ? { socials: catalog.socials } : {}),
      }));
      setCatalogLoading(false);
      setCatalogError(false);

      if (catalog.products.length > 0) {
        try {
          for (const limit of [60, 24, 12, 6]) {
            const serialized = JSON.stringify({
              products: catalog.products.slice(0, limit),
              socials: catalog.socials,
              cachedAt: now,
            });
            if (serialized.length <= 2_500_000) {
              localStorage.setItem(PRODUCTS_CACHE_KEY, serialized);
              break;
            }
          }
        } catch {
          // Ignore quota errors
        }
      } else {
        try {
          localStorage.removeItem(PRODUCTS_CACHE_KEY);
        } catch {
          // Ignore storage errors
        }
      }
      return;
    } catch {
      // Fallback to Express JSON storage when running locally
    }

    try {
      const res = await fetch('/api/store');
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        const data = (await res.json()) as PublicStoreState | null;
        if (mountedRef.current && data && Array.isArray(data.products)) {
          hasCachedProductsRef.current = data.products.length > 0;
          setFallbackStore({
            products: data.products,
            offices: data.offices,
            wilayas: data.wilayas,
            municipalityOverrides: data.municipalityOverrides || [],
            socials: data.socials,
          });
          setCatalogLoading(false);
          setCatalogError(false);
          return;
        }
      }
    } catch {
      // Fall through to error state
    }

    if (mountedRef.current) {
      setCatalogLoading(false);
      if (!hasCachedProductsRef.current) {
        setCatalogError(true);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void loadCatalog(false);
    return () => {
      mountedRef.current = false;
    };
  }, [loadCatalog]);

  // Load 69-wilaya delivery tariffs only after initial product catalog finishes or when shopper clicks delivery/cart
  useEffect(() => {
    if (catalogLoading) return;
    const el = deliverySectionRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void ensureDeliveryMetaLoaded();
          observer.disconnect();
        }
      },
      { rootMargin: '450px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [catalogLoading, ensureDeliveryMetaLoaded]);

  const store: PublicStoreState = useMemo(() => {
    return {
      products:
        firestoreSnap.products !== undefined
          ? firestoreSnap.products
          : fallbackStore.products,
      offices:
        (firestoreSnap.offices?.length ?? 0) > 0
          ? firestoreSnap.offices!
          : fallbackStore.offices,
      wilayas:
        (firestoreSnap.wilayas?.length ?? 0) > 0
          ? firestoreSnap.wilayas!
          : fallbackStore.wilayas,
      municipalityOverrides:
        firestoreSnap.municipalityOverrides !== undefined
          ? firestoreSnap.municipalityOverrides
          : fallbackStore.municipalityOverrides,
      socials:
        (firestoreSnap.socials?.length ?? 0) > 0
          ? firestoreSnap.socials!
          : fallbackStore.socials,
    };
  }, [firestoreSnap, fallbackStore]);

  useEffect(() => {
    try {
      localStorage.setItem('bahi_boutique_cart', JSON.stringify(cart));
    } catch {
      // Ignore storage quota errors
    }
  }, [cart]);

  const filteredProducts = useMemo(() => {
    return store.products.filter((prod) => {
      const matchSize =
        selectedSizeFilter === 'الكل' || getProductSizeStock(prod, selectedSizeFilter) > 0;
      return matchSize;
    });
  }, [store.products, selectedSizeFilter]);

  const visibleProducts = useMemo(
    () => filteredProducts.slice(0, visibleProductCount),
    [filteredProducts, visibleProductCount]
  );

  const cartTotalCount = useMemo(
    () => cart.reduce((sum, item) => sum + item.quantity, 0),
    [cart]
  );

  const cartSubtotal = useMemo(() => {
    return cart.reduce((sum, item) => {
      const prod = store.products.find((p) => p.id === item.productId);
      return sum + (prod ? prod.price * item.quantity : 0);
    }, 0);
  }, [cart, store.products]);

  const handleAddToCart = (product: Product, size: SizeKey, quantity: number, color?: string) => {
    const cleanColor = color?.trim() || undefined;
    const avail = getProductSizeStock(product, size, cleanColor);
    if (avail <= 0) return;

    void ensureDeliveryMetaLoaded();

    setCart((prev) => {
      const existingIdx = prev.findIndex(
        (i) =>
          i.productId === product.id &&
          i.size === size &&
          (i.color || '') === (cleanColor || '')
      );
      if (existingIdx >= 0) {
        const copy = [...prev];
        const nextQty = Math.min(avail, copy[existingIdx].quantity + quantity);
        copy[existingIdx] = { ...copy[existingIdx], quantity: nextQty };
        return copy;
      }
      return [
        ...prev,
        {
          productId: product.id,
          size,
          ...(cleanColor ? { color: cleanColor } : {}),
          quantity: Math.min(avail, quantity),
        },
      ];
    });

    setJustAdded({ product, size, color: cleanColor, quantity });
  };

  const handleUpdateCartQuantity = (
    productId: string,
    size: SizeKey,
    quantity: number,
    color?: string
  ) => {
    setCart((prev) =>
      prev.map((item) =>
        item.productId === productId &&
        item.size === size &&
        (item.color || '') === (color || '')
          ? { ...item, quantity }
          : item
      )
    );
  };

  const handleRemoveCartItem = (productId: string, size: SizeKey, color?: string) => {
    setCart((prev) =>
      prev.filter(
        (item) =>
          !(
            item.productId === productId &&
            item.size === size &&
            (item.color || '') === (color || '')
          )
      )
    );
  };

  const handlePlaceOrder = async (payload: {
    customerName: string;
    customerPhone: string;
    wilayaCode: string;
    municipality: string;
    officeId: string;
    deliveryType: DeliveryType;
    addressNote: string;
  }): Promise<Order> => {
    const cooldownRemaining = getOrderCooldownRemainingSeconds();
    if (cooldownRemaining > 0) {
      throw new Error(`يرجى الانتظار ${cooldownRemaining} ثانية قبل إرسال طلب جديد لتفادي التكرار`);
    }

    const normalizedPhone = normalizeAlgerianPhone(payload.customerPhone);
    if (!isValidAlgerianMobile(normalizedPhone)) {
      throw new Error('يرجى إدخال رقم هاتف صحيح');
    }

    const wilaya = store.wilayas.find((w) => w.code === payload.wilayaCode);
    const office = store.offices.find((o) => o.id === payload.officeId && o.active);
    if (!wilaya || !office) {
      throw new Error('الولاية أو مكتب التوصيل المحدد غير متاح');
    }
    const orderItems: OrderItem[] = [];
    let subtotal = 0;

    for (const item of cart) {
      const prod = store.products.find((p) => p.id === item.productId);
      if (!prod) {
        throw new Error('أحد المنتجات في السلة لم يعد متوفراً');
      }
      const avail = getProductSizeStock(prod, item.size, item.color);
      if (avail < item.quantity) {
        throw new Error(
          `الكمية المطلوبة من "${prod.name}" (مقاس ${item.size}) تتجاوز المخزون المتوفر (${avail})`
        );
      }
      const cleanUnitPrice = Math.max(0, Math.round(prod.price));
      subtotal += cleanUnitPrice * item.quantity;
      orderItems.push({
        productId: prod.id,
        productName: prod.name,
        size: item.size,
        ...(item.color ? { color: item.color } : {}),
        quantity: item.quantity,
        unitPrice: cleanUnitPrice,
        image: prod.image.length <= 2048 ? prod.image : '',
      });
    }

    if (orderItems.length === 0) {
      throw new Error('سلة المشتريات فارغة');
    }

    const { fee: deliveryFee, available: deliveryAvailable, anyAvailable } = resolveDeliveryFee({
      wilaya,
      municipality: payload.municipality,
      officeId: office.id,
      deliveryType: payload.deliveryType,
      overrides: store.municipalityOverrides,
    });
    if (!deliveryAvailable) {
      throw new Error(
        anyAvailable
          ? `عذراً، خدمة ${payload.deliveryType === 'home' ? 'التوصيل للمنزل' : 'الاستلام من المكتب'} غير متاحة حالياً في ولاية ${wilaya.nameAr} عبر مكتب ${office.name}`
          : `عذراً، لا يوجد توصيل متاح إلى ولاية ${wilaya.nameAr} عبر مكتب ${office.name}`
      );
    }

    const cleanSubtotal = Math.max(0, Math.round(subtotal));
    const cleanDeliveryFee = Math.max(0, Math.round(deliveryFee));
    const cleanTotal = cleanSubtotal + cleanDeliveryFee;

    const { id: orderId, orderNumber } = generateOrderIdentifiers();
    const orderObj: Order = {
      id: orderId,
      orderNumber,
      createdAt: new Date().toISOString(),
      customerName: payload.customerName,
      customerPhone: normalizedPhone,
      wilayaCode: wilaya.code,
      wilayaName: wilaya.nameAr,
      municipality: payload.municipality,
      officeId: office.id,
      officeName: office.name,
      deliveryType: payload.deliveryType,
      addressNote: payload.addressNote || '',
      items: orderItems,
      subtotal: cleanSubtotal,
      deliveryFee: cleanDeliveryFee,
      total: cleanTotal,
      status: 'new',
    };

    let firestoreError: unknown = null;
    try {
      const savedOrder = await createOrderInFirestore(orderObj);
      recordOrderSubmissionTimestamp();
      setCart([]);
      return savedOrder;
    } catch (err) {
      firestoreError = err;
      // Fallback to Express JSON storage only when /api/orders JSON endpoint is mounted
    }

    const res = await fetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...payload,
        customerPhone: normalizedPhone,
        items: cart,
      }),
    });

    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) {
      throw new Error(
        firestoreError instanceof Error && firestoreError.message
          ? 'تعذر حفظ الطلب في قاعدة البيانات، يرجى التحقق من اتصال الإنترنت والمحاولة مجدداً'
          : 'تعذر تسجيل الطلب حالياً، يرجى المحاولة مرة أخرى'
      );
    }

    const data = (await res.json()) as {
      order?: Order;
      store?: PublicStoreState;
      error?: string;
    };

    if (!res.ok || !data.order) {
      throw new Error(data.error || 'تعذر تأكيد الطلب');
    }

    if (data.store) {
      setFallbackStore(data.store);
    }
    recordOrderSubmissionTimestamp();
    setCart([]);
    return data.order;
  };

  const activeSocials = useMemo(
    () => store.socials.filter((s) => s.active),
    [store.socials]
  );

  return (
    <div id="top" className="min-h-screen flex flex-col bg-[#F6F6F4] text-[#141518] overflow-x-hidden">
      <header className="sticky top-0 z-40 border-b border-black/8 bg-[#F6F6F4]/92 backdrop-blur-md">
        <div className="mx-auto max-w-[1200px] px-3 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-6">
          <a
            href="#top"
            className="font-display text-sm sm:text-lg font-bold tracking-tight text-[#141518] whitespace-nowrap truncate"
          >
            باهي بوتيك
            <span className="hidden sm:inline"> · BAHI BOUTIQUE</span>
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#4A4C52]">
            <a
              href="#collection"
              className="hover:text-[#141518] transition-colors whitespace-nowrap shrink-0"
            >
              التشكيلة
            </a>
            <a
              href="#delivery"
              onClick={() => void ensureDeliveryMetaLoaded()}
              className="hover:text-[#141518] transition-colors whitespace-nowrap shrink-0"
            >
              أسعار التوصيل
            </a>
            <a
              href="#contact"
              className="hover:text-[#141518] transition-colors whitespace-nowrap shrink-0"
            >
              تواصل معنا
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <a
              href="#delivery"
              onClick={() => void ensureDeliveryMetaLoaded()}
              className="md:hidden rounded-lg border border-black/12 bg-white px-2.5 py-2 text-[11px] font-semibold text-[#141518] whitespace-nowrap"
            >
              التوصيل
            </a>
            <button
              type="button"
              onClick={() => {
                void ensureDeliveryMetaLoaded();
                setDrawerInitialView('cart');
                setDrawerOpen(true);
              }}
              className="inline-flex items-center gap-1.5 sm:gap-2 rounded-lg bg-[#141518] px-3 sm:px-4 py-2 sm:py-2.5 text-xs font-semibold text-white hover:bg-[#272930] transition-colors whitespace-nowrap shrink-0"
            >
              <ShoppingBag className="h-4 w-4 shrink-0" />
              <span>السلة</span>
              <span className="hidden sm:inline">· المشتريات</span>
              {cartTotalCount > 0 && (
                <span className="font-mono-num text-[#E4BE8D]">({cartTotalCount})</span>
              )}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        <section className="mx-auto max-w-[1200px] px-4 sm:px-6 lg:px-8 pt-5 sm:pt-8 pb-8 sm:pb-12">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-8 items-stretch">
            <div className="lg:col-span-6 bg-[#141518] text-white rounded-2xl p-5 sm:p-10 lg:p-12 flex flex-col justify-between gap-6 sm:gap-8">
              <div className="space-y-4 sm:space-y-5">
                <p className="text-xs font-semibold text-[#D2A773] tracking-wide">
                  تشكيلة الرجال المعاصرة · الجزائر
                </p>
                <h1
                  className="font-bold leading-[1.2] tracking-tight text-white"
                  style={{ fontSize: 'clamp(1.6rem, 3.8vw, 3.25rem)', textWrap: 'balance' }}
                >
                  أناقة رجالية متقنة، مصممة لحضورك اليومي
                </h1>
                <p className="text-xs sm:text-base text-white/75 leading-relaxed max-w-lg">
                  قطع مختارة بعناية من باهي بوتيك بخامات فاخرة ومقاسات مضبوطة من S إلى XXL، مع توصيل سريع
                  وشامل إلى 69 ولاية وجميع البلديات.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-4 pt-1">
                <a
                  href="#collection"
                  className="w-full sm:w-auto min-h-[46px] inline-flex items-center justify-center gap-2 rounded-lg bg-[#D2A773] px-6 py-3 text-sm font-bold text-[#141518] hover:bg-[#E0BA8A] transition-colors whitespace-nowrap"
                >
                  <span>تصفح التشكيلة</span>
                  <ArrowDownLeft className="h-4 w-4 shrink-0" />
                </a>
              </div>
            </div>

            <div className="lg:col-span-6 rounded-2xl overflow-hidden bg-white border border-black/8 flex items-center justify-center p-2 sm:p-4 min-h-[230px] sm:min-h-[320px] lg:min-h-[460px]">
              <img
                src="/assets/aistudio/943984674_1603644368186648_6452186680615709640_n_7ec1d1fd.jpg"
                alt="باهي بوتيك — Bahi Boutique Couture & Menswear"
                fetchPriority="high"
                decoding="async"
                className="h-full w-full object-contain"
              />
            </div>
          </div>

          <div className="mt-4 sm:mt-6 grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="rounded-xl bg-white border border-black/8 px-3.5 py-3 sm:px-5 sm:py-4 space-y-1">
              <p className="text-[11px] sm:text-xs text-[#64676E]">التغطية الجغرافية</p>
              <p className="text-xs sm:text-sm font-bold text-[#141518]">توصيل لـ 69 ولاية وكل البلديات</p>
            </div>
            <div className="rounded-xl bg-white border border-black/8 px-3.5 py-3 sm:px-5 sm:py-4 space-y-1">
              <p className="text-[11px] sm:text-xs text-[#64676E]">المقاسات المتوفرة</p>
              <p className="text-xs sm:text-sm font-bold text-[#141518] font-display">S · M · L · XL · XXL</p>
            </div>
            <div className="rounded-xl bg-white border border-black/8 px-3.5 py-3 sm:px-5 sm:py-4 space-y-1">
              <p className="text-[11px] sm:text-xs text-[#64676E]">طريقة الدفع</p>
              <p className="text-xs sm:text-sm font-bold text-[#141518]">الدفع عند الاستلام بأمان</p>
            </div>
            <div className="rounded-xl bg-white border border-black/8 px-3.5 py-3 sm:px-5 sm:py-4 space-y-1">
              <p className="text-[11px] sm:text-xs text-[#64676E]">شركات الشحن</p>
              <p className="text-xs sm:text-sm font-bold text-[#141518]">للمنزل أو لمكتب التوصيل</p>
            </div>
          </div>
        </section>

        <section id="collection" className="mx-auto max-w-[1200px] px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-6 sm:space-y-8">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 sm:gap-6 border-b border-black/8 pb-5 sm:pb-6">
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-[#946B3B]">تشكيلة الموسم</p>
              <h2 className="text-xl sm:text-3xl font-bold text-[#141518]">قطع الملابس الرجالية</h2>
              <p className="text-xs sm:text-sm text-[#5C5E64]">
                اختر المقاس واللون المناسب وتحقق من الكمية المتوفرة مباشرة قبل الإضافة إلى السلة.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-1 p-1 bg-[#EAEAE6] rounded-lg w-full md:w-auto">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSizeFilter('الكل');
                    setVisibleProductCount(12);
                  }}
                  className={`px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    selectedSizeFilter === 'الكل'
                      ? 'bg-white text-[#141518] shadow-xs'
                      : 'text-[#5C5E64] hover:text-[#141518]'
                  }`}
                >
                  كل المقاسات
                </button>
                {SIZES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => {
                      setSelectedSizeFilter(s);
                      setVisibleProductCount(12);
                    }}
                    className={`px-2.5 py-1.5 text-xs font-bold font-display rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      selectedSizeFilter === s
                        ? 'bg-white text-[#141518] shadow-xs'
                        : 'text-[#5C5E64] hover:text-[#141518]'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {catalogLoading && filteredProducts.length === 0 ? (
            <div className="space-y-4">
              <p className="text-xs font-medium text-[#5C5E64]">جاري تحميل التشكيلة...</p>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-7">
                {[0, 1, 2].map((idx) => (
                  <div
                    key={idx}
                    className="rounded-2xl bg-white border border-black/8 overflow-hidden animate-pulse"
                  >
                    <div className="aspect-[3/4] bg-[#EAEAE6]" />
                    <div className="p-4 sm:p-5 space-y-3">
                      <div className="h-4 w-2/3 rounded bg-[#EAEAE6]" />
                      <div className="h-3 w-1/3 rounded bg-[#EAEAE6]" />
                      <div className="h-9 w-full rounded-lg bg-[#EAEAE6]" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : catalogError && store.products.length === 0 ? (
            <div className="rounded-2xl bg-white border border-black/8 py-14 text-center space-y-3 px-4">
              <p className="text-base font-semibold text-[#141518]">
                تعذر تحميل المنتجات حالياً، يرجى التحقق من الاتصال
              </p>
              <button
                type="button"
                onClick={() => void loadCatalog(true)}
                className="rounded-lg bg-[#141518] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#272930] transition-colors cursor-pointer"
              >
                إعادة المحاولة
              </button>
            </div>
          ) : filteredProducts.length === 0 ? (
            <div className="rounded-2xl bg-white border border-black/8 py-14 text-center space-y-3 px-4">
              <p className="text-base font-semibold text-[#141518]">
                {store.products.length > 0
                  ? 'لا توجد قطع مطابقة للتصفية الحالية'
                  : 'لا توجد قطع متاحة حالياً'}
              </p>
              {store.products.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSizeFilter('الكل');
                  }}
                  className="rounded-lg bg-[#141518] px-5 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  عرض جميع القطع
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void loadCatalog(true)}
                  className="rounded-lg bg-[#141518] px-5 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  تحديث التشكيلة
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-8">
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-7">
                {visibleProducts.map((product, idx) => (
                  <ProductCard
                    key={product.id}
                    product={product}
                    onAddToCart={handleAddToCart}
                    prioritizeImage={idx < 3}
                  />
                ))}
              </div>
              {filteredProducts.length > visibleProductCount && (
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={() => setVisibleProductCount((c) => c + 12)}
                    className="rounded-lg border border-black/15 bg-white px-6 py-3 text-xs sm:text-sm font-bold text-[#141518] hover:bg-[#FAF9F7] transition-colors cursor-pointer"
                  >
                    عرض المزيد ({filteredProducts.length - visibleProductCount} قطعة متبقية)
                  </button>
                </div>
              )}
            </div>
          )}
        </section>

        <div ref={deliverySectionRef}>
          <DeliveryEstimatorSection
            wilayas={store.wilayas}
            offices={store.offices}
            overrides={store.municipalityOverrides}
          />
        </div>
      </main>

      <footer id="contact" className="bg-[#121316] text-white border-t border-white/10">
        <div className="mx-auto max-w-[1200px] px-4 sm:px-6 lg:px-8 py-10 sm:py-14 space-y-8 sm:space-y-10">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-8 items-start">
            <div className="md:col-span-5 space-y-3">
              <p className="font-display text-lg sm:text-xl font-bold tracking-tight">باهي بوتيك · BAHI BOUTIQUE</p>
              <p className="text-sm text-white/70 leading-relaxed max-w-sm">
                وجهتك للأزياء الرجالية العصرية في الجزائر. جودة مضمونة، مقاسات دقيقة من S إلى XXL،
                وشحن موثوق لجميع الـ 69 ولاية والبلديات.
              </p>
            </div>

            <div className="md:col-span-7 space-y-4">
              <h3 className="text-sm font-bold text-[#E4BE8D]">تواصل معنا عبر منصاتنا</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {activeSocials.map((soc) => {
                  const content = (
                    <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-4 py-3 hover:bg-white/10 transition-colors">
                      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#D2A773]/15 text-[#E4BE8D] shrink-0">
                        {renderSocialIcon(soc.platform)}
                      </div>
                      <div className="min-w-0">
                        <p className="text-[11px] text-white/60">{soc.label}</p>
                        <p
                          className="text-xs font-semibold text-white truncate"
                          dir={soc.platform === 'whatsapp' || soc.platform === 'phone' ? 'ltr' : 'auto'}
                        >
                          {soc.value}
                        </p>
                      </div>
                    </div>
                  );

                  if (!soc.url) {
                    return <div key={soc.id}>{content}</div>;
                  }
                  const isExternal = soc.url.startsWith('http');
                  return (
                    <a
                      key={soc.id}
                      href={soc.url}
                      target={isExternal ? '_blank' : undefined}
                      rel={isExternal ? 'noopener noreferrer' : undefined}
                    >
                      {content}
                    </a>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="pt-6 border-t border-white/10 flex flex-wrap items-center justify-between gap-4 text-xs text-white/55">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <p>© {new Date().getFullYear()} باهي بوتيك (Bahi Boutique). جميع الحقوق محفوظة.</p>
              <span className="hidden sm:inline text-white/25">·</span>
              <p dir="ltr" className="text-white/70 font-display">
                Made by <span className="font-semibold text-[#E4BE8D]">NidalX</span>
              </p>
            </div>
            <div className="flex items-center gap-5">
              <a href="#collection" className="hover:text-white transition-colors">
                التشكيلة
              </a>
              <a
                href="#delivery"
                onClick={() => void ensureDeliveryMetaLoaded()}
                className="hover:text-white transition-colors"
              >
                التوصيل
              </a>
              <a href="#contact" className="hover:text-white transition-colors">
                تواصل معنا
              </a>
            </div>
          </div>
        </div>
      </footer>

      <CartChoiceModal
        addedItem={justAdded}
        cartTotalCount={cartTotalCount}
        cartSubtotal={cartSubtotal}
        onContinueShopping={() => setJustAdded(null)}
        onBuyNow={() => {
          void ensureDeliveryMetaLoaded();
          setJustAdded(null);
          setDrawerInitialView('checkout');
          setDrawerOpen(true);
        }}
      />

      {drawerOpen && (
        <Suspense fallback={null}>
          <CheckoutDrawer
            isOpen={drawerOpen}
            initialView={drawerInitialView}
            cart={cart}
            products={store.products}
            wilayas={store.wilayas}
            offices={store.offices}
            overrides={store.municipalityOverrides}
            onClose={() => setDrawerOpen(false)}
            onUpdateQuantity={handleUpdateCartQuantity}
            onRemoveItem={handleRemoveCartItem}
            onPlaceOrder={handlePlaceOrder}
          />
        </Suspense>
      )}
    </div>
  );
}
