import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { OperationType, db, handleFirestoreError } from '../firebase';
import { storage } from '../firebaseAdminClient';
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
  StoreData,
  StoreSettings,
  WilayaData,
} from '../types/store';
import { SIZES } from '../types/store';
import {
  computeTotalStockFromColorStocks,
  isValidAlgerianMobile,
  normalizeAlgerianPhone,
} from '../utils/delivery';

export interface PublicStoreSnapshot {
  products: Product[];
  offices: DeliveryOffice[];
  wilayas: WilayaData[];
  municipalityOverrides: MunicipalityOverride[];
  socials: SocialChannel[];
  settings: StoreSettings | null;
}

export interface MigrationReport {
  sourceCounts: {
    products: number;
    orders: number;
    offices: number;
    wilayas: number;
    municipalityOverrides: number;
    socials: number;
  };
  verifiedCounts: {
    products: number;
    orders: number;
    offices: number;
    wilayas: number;
    municipalityOverrides: number;
    socials: number;
  };
  imagesMigrated: number;
  storageWarnings: string[];
  migratedAt: string;
}

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_');
  return cleaned.slice(0, 128) || `id_${Date.now()}`;
}

function extractCreatedTimestamp(id: string): number {
  const match = /^prod-(\d+)$/.exec(id);
  return match ? Number(match[1]) : 0;
}

function sortProductsNewestFirst(list: Product[]): Product[] {
  return [...list].sort((a, b) => {
    const ta = extractCreatedTimestamp(a.id);
    const tb = extractCreatedTimestamp(b.id);
    if (ta !== tb) return tb - ta;
    return a.id.localeCompare(b.id);
  });
}

function buildProductFirestoreDoc(prod: Product): Product {
  const cleanColors = Array.isArray(prod.colors)
    ? Array.from(
        new Set(
          prod.colors
            .map((c) => String(c || '').trim().slice(0, 40))
            .filter(Boolean)
        )
      ).slice(0, 20)
    : [];

  const cleanMainImage = String(prod.image || '').slice(0, 400000);
  const cleanGallery = Array.isArray(prod.galleryImages)
    ? Array.from(
        new Set(
          prod.galleryImages
            .map((u) => String(u || '').trim().slice(0, 400000))
            .filter((u) => Boolean(u) && u !== cleanMainImage)
        )
      ).slice(0, 8)
    : [];

  let cleanColorStocks: ColorStockMap | undefined;
  let finalStock: Record<SizeKey, number> = {
    S: Math.max(0, Math.round(Number(prod.stock?.S ?? 0))),
    M: Math.max(0, Math.round(Number(prod.stock?.M ?? 0))),
    L: Math.max(0, Math.round(Number(prod.stock?.L ?? 0))),
    XL: Math.max(0, Math.round(Number(prod.stock?.XL ?? 0))),
    XXL: Math.max(0, Math.round(Number(prod.stock?.XXL ?? 0))),
  };

  if (cleanColors.length > 0 && prod.colorStocks && typeof prod.colorStocks === 'object') {
    const map: ColorStockMap = {};
    for (const clr of cleanColors) {
      const raw = prod.colorStocks[clr];
      if (!raw) continue;
      map[clr] = {
        S: Math.max(0, Math.round(Number(raw.S ?? 0))),
        M: Math.max(0, Math.round(Number(raw.M ?? 0))),
        L: Math.max(0, Math.round(Number(raw.L ?? 0))),
        XL: Math.max(0, Math.round(Number(raw.XL ?? 0))),
        XXL: Math.max(0, Math.round(Number(raw.XXL ?? 0))),
      };
    }
    if (Object.keys(map).length > 0) {
      cleanColorStocks = map;
      finalStock = computeTotalStockFromColorStocks(map, cleanColors);
    }
  }

  return {
    id: sanitizeId(prod.id),
    name: String(prod.name || '').slice(0, 180),
    category: String(prod.category || 'ملابس رجالية').slice(0, 100),
    price: Math.max(0, Math.round(Number(prod.price || 0))),
    description: String(prod.description || '').slice(0, 1000),
    image: cleanMainImage,
    galleryImages: cleanGallery,
    colors: cleanColors,
    ...(cleanColorStocks ? { colorStocks: cleanColorStocks } : {}),
    stock: finalStock,
    published: prod.published !== false,
    featured: Boolean(prod.featured),
    updatedAt: new Date().toISOString(),
  };
}

export async function fetchPublishedProductsFromFirestore(): Promise<Product[]> {
  try {
    const snap = await getDocs(query(collection(db, 'products'), where('published', '==', true)));
    return sortProductsNewestFirst(snap.docs.map((d) => d.data() as Product));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'products');
  }
}

export function subscribePublicStoreData(
  onUpdate: (partial: Partial<PublicStoreSnapshot>) => void,
  onError?: (err: Error) => void
): () => void {
  const unsubs: Unsubscribe[] = [];
  let disposed = false;
  let secondaryStarted = false;

  const handleErr = (err: unknown, op: OperationType, path: string) => {
    try {
      handleFirestoreError(err, op, path);
    } catch (wrapped) {
      if (onError && wrapped instanceof Error) {
        onError(wrapped);
      }
    }
  };

  const startSecondaryListeners = () => {
    if (disposed || secondaryStarted) return;
    secondaryStarted = true;

    unsubs.push(
      onSnapshot(
        query(collection(db, 'deliveryOffices'), where('active', '==', true)),
        (snap) => {
          const list = snap.docs.map((d) => d.data() as DeliveryOffice);
          onUpdate({ offices: list });
        },
        (err) => handleErr(err, OperationType.LIST, 'deliveryOffices')
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'wilayas'),
        (snap) => {
          const list = snap.docs
            .map((d) => d.data() as WilayaData)
            .sort((a, b) => a.code.localeCompare(b.code));
          onUpdate({ wilayas: list });
        },
        (err) => handleErr(err, OperationType.LIST, 'wilayas')
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'municipalityOverrides'),
        (snap) => {
          const list = snap.docs.map((d) => d.data() as MunicipalityOverride);
          onUpdate({ municipalityOverrides: list });
        },
        (err) => handleErr(err, OperationType.LIST, 'municipalityOverrides')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'socials'), where('active', '==', true)),
        (snap) => {
          const list = snap.docs.map((d) => d.data() as SocialChannel);
          onUpdate({ socials: list });
        },
        (err) => handleErr(err, OperationType.LIST, 'socials')
      )
    );

    unsubs.push(
      onSnapshot(
        doc(db, 'settings', 'store'),
        (snap) => {
          onUpdate({ settings: snap.exists() ? (snap.data() as StoreSettings) : null });
        },
        (err) => handleErr(err, OperationType.GET, 'settings/store')
      )
    );
  };

  // Prioritize loading products FIRST before opening secondary listeners (wilayas/offices/socials)
  unsubs.push(
    onSnapshot(
      query(collection(db, 'products'), where('published', '==', true)),
      (snap) => {
        const list = sortProductsNewestFirst(snap.docs.map((d) => d.data() as Product));
        onUpdate({ products: list });
        startSecondaryListeners();
      },
      (err) => {
        handleErr(err, OperationType.LIST, 'products');
        startSecondaryListeners();
      }
    )
  );

  // Safety fallback in case products snapshot takes long on slow networks
  const fallbackTimer = setTimeout(startSecondaryListeners, 1800);

  return () => {
    disposed = true;
    clearTimeout(fallbackTimer);
    for (const u of unsubs) u();
  };
}

const ADMIN_CACHE_KEY = 'bahi_admin_collections_cache_v1';
const ADMIN_CATALOG_TTL_MS = 5 * 60 * 1000;
const ADMIN_DELIVERY_TTL_MS = 6 * 60 * 60 * 1000;

interface AdminCollectionsCache {
  products?: Product[];
  socials?: SocialChannel[];
  settings?: StoreSettings | null;
  catalogCachedAt?: number;
  offices?: DeliveryOffice[];
  wilayas?: WilayaData[];
  municipalityOverrides?: MunicipalityOverride[];
  deliveryCachedAt?: number;
}

function readAdminCache(): AdminCollectionsCache {
  try {
    const raw = localStorage.getItem(ADMIN_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as AdminCollectionsCache;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeAdminCachePatch(patch: Partial<AdminCollectionsCache>): void {
  try {
    const next: AdminCollectionsCache = { ...readAdminCache(), ...patch };
    const serialized = JSON.stringify(next);
    if (serialized.length <= 3_000_000) {
      localStorage.setItem(ADMIN_CACHE_KEY, serialized);
    } else {
      const compact: AdminCollectionsCache = {
        ...next,
        products: next.products?.slice(0, 24),
      };
      localStorage.setItem(ADMIN_CACHE_KEY, JSON.stringify(compact));
    }
  } catch {
    // Ignore storage quota errors
  }
}

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /429|quota|resource[-_ ]exhausted/i.test(msg);
}

function formatAdminFirestoreError(err: unknown, fallbackMessage: string): Error {
  if (isQuotaError(err)) {
    return new Error(
      'تم بلوغ حد القراءة اليومي المجاني في Firestore لهذا اليوم. يتم عرض البيانات المحفوظة مؤقتاً، وستُستأنف القراءة تلقائياً عند تجدد الحصة غداً.'
    );
  }
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return new Error(msg || fallbackMessage);
}

export function subscribeAdminOrders(
  onUpdate: (orders: Order[]) => void,
  onError?: (err: Error) => void,
  options?: { limitCount?: number }
): Unsubscribe {
  const limitCount = Math.max(10, Math.min(1000, options?.limitCount ?? 120));
  return onSnapshot(
    query(collection(db, 'orders'), orderBy('createdAt', 'desc'), limit(limitCount)),
    (snap) => {
      onUpdate(snap.docs.map((d) => ({ ...(d.data() as Order), id: d.id })));
    },
    (err) => {
      if (onError) {
        onError(formatAdminFirestoreError(err, 'تعذر جلب الطلبات من Firestore'));
        return;
      }
      try {
        handleFirestoreError(err, OperationType.LIST, 'orders');
      } catch {
        // Non-fatal if no error callback
      }
    }
  );
}

export async function loadAdminCollectionsOnce(params: {
  forceRefresh?: boolean;
  onUpdate: (partial: {
    products?: Product[];
    offices?: DeliveryOffice[];
    socials?: SocialChannel[];
    wilayas?: WilayaData[];
    municipalityOverrides?: MunicipalityOverride[];
    settings?: StoreSettings | null;
  }) => void;
  onError?: (err: Error) => void;
}): Promise<void> {
  const { forceRefresh = false, onUpdate, onError } = params;
  const cached = readAdminCache();
  const now = Date.now();

  const cachedPartial: {
    products?: Product[];
    offices?: DeliveryOffice[];
    socials?: SocialChannel[];
    wilayas?: WilayaData[];
    municipalityOverrides?: MunicipalityOverride[];
    settings?: StoreSettings | null;
  } = {};

  if (Array.isArray(cached.products) && cached.products.length > 0) {
    cachedPartial.products = cached.products;
  }
  if (Array.isArray(cached.socials) && cached.socials.length > 0) {
    cachedPartial.socials = cached.socials;
  }
  if (cached.settings !== undefined) {
    cachedPartial.settings = cached.settings;
  }
  if (Array.isArray(cached.offices) && cached.offices.length > 0) {
    cachedPartial.offices = cached.offices;
  }
  if (Array.isArray(cached.wilayas) && cached.wilayas.length > 0) {
    cachedPartial.wilayas = cached.wilayas;
  }
  if (Array.isArray(cached.municipalityOverrides)) {
    cachedPartial.municipalityOverrides = cached.municipalityOverrides;
  }

  if (Object.keys(cachedPartial).length > 0) {
    onUpdate(cachedPartial);
  }

  const catalogFresh =
    !forceRefresh &&
    Boolean(cached.catalogCachedAt && now - cached.catalogCachedAt < ADMIN_CATALOG_TTL_MS) &&
    Array.isArray(cached.products);

  const deliveryFresh =
    !forceRefresh &&
    Boolean(cached.deliveryCachedAt && now - cached.deliveryCachedAt < ADMIN_DELIVERY_TTL_MS) &&
    Array.isArray(cached.wilayas) &&
    cached.wilayas.length > 0;

  if (catalogFresh && deliveryFresh) {
    return;
  }

  let quotaHit = false;
  let firstError: unknown = null;

  if (!catalogFresh) {
    const [prodRes, socRes, setRes] = await Promise.allSettled([
      getDocs(collection(db, 'products')),
      getDocs(collection(db, 'socials')),
      getDoc(doc(db, 'settings', 'store')),
    ]);

    const patch: Partial<AdminCollectionsCache> = {};
    const liveUpdate: {
      products?: Product[];
      socials?: SocialChannel[];
      settings?: StoreSettings | null;
    } = {};

    if (prodRes.status === 'fulfilled') {
      const products = sortProductsNewestFirst(prodRes.value.docs.map((d) => d.data() as Product));
      liveUpdate.products = products;
      patch.products = products;
    } else {
      if (isQuotaError(prodRes.reason)) quotaHit = true;
      if (!firstError) firstError = prodRes.reason;
    }

    if (socRes.status === 'fulfilled') {
      const socials = socRes.value.docs.map((d) => d.data() as SocialChannel);
      liveUpdate.socials = socials;
      patch.socials = socials;
    } else {
      if (isQuotaError(socRes.reason)) quotaHit = true;
      if (!firstError) firstError = socRes.reason;
    }

    if (setRes.status === 'fulfilled') {
      const settings = setRes.value.exists() ? (setRes.value.data() as StoreSettings) : null;
      liveUpdate.settings = settings;
      patch.settings = settings;
    } else {
      if (isQuotaError(setRes.reason)) quotaHit = true;
      if (!firstError) firstError = setRes.reason;
    }

    if (Object.keys(liveUpdate).length > 0) {
      patch.catalogCachedAt = Date.now();
      writeAdminCachePatch(patch);
      onUpdate(liveUpdate);
    }
  }

  if (!deliveryFresh && !quotaHit) {
    const [offRes, wilRes, ovRes] = await Promise.allSettled([
      getDocs(collection(db, 'deliveryOffices')),
      getDocs(collection(db, 'wilayas')),
      getDocs(collection(db, 'municipalityOverrides')),
    ]);

    const patch: Partial<AdminCollectionsCache> = {};
    const liveUpdate: {
      offices?: DeliveryOffice[];
      wilayas?: WilayaData[];
      municipalityOverrides?: MunicipalityOverride[];
    } = {};

    if (offRes.status === 'fulfilled') {
      const offices = offRes.value.docs.map((d) => d.data() as DeliveryOffice);
      liveUpdate.offices = offices;
      patch.offices = offices;
    } else {
      if (isQuotaError(offRes.reason)) quotaHit = true;
      if (!firstError) firstError = offRes.reason;
    }

    if (wilRes.status === 'fulfilled') {
      const wilayas = wilRes.value.docs
        .map((d) => d.data() as WilayaData)
        .sort((a, b) => a.code.localeCompare(b.code));
      liveUpdate.wilayas = wilayas;
      patch.wilayas = wilayas;
    } else {
      if (isQuotaError(wilRes.reason)) quotaHit = true;
      if (!firstError) firstError = wilRes.reason;
    }

    if (ovRes.status === 'fulfilled') {
      const municipalityOverrides = ovRes.value.docs.map((d) => d.data() as MunicipalityOverride);
      liveUpdate.municipalityOverrides = municipalityOverrides;
      patch.municipalityOverrides = municipalityOverrides;
    } else {
      if (isQuotaError(ovRes.reason)) quotaHit = true;
      if (!firstError) firstError = ovRes.reason;
    }

    if (Object.keys(liveUpdate).length > 0) {
      if (liveUpdate.wilayas && liveUpdate.wilayas.length > 0) {
        patch.deliveryCachedAt = Date.now();
      }
      writeAdminCachePatch(patch);
      onUpdate(liveUpdate);
    }
  }

  if (firstError && onError) {
    onError(formatAdminFirestoreError(firstError, 'تعذر تحميل بعض بيانات المتجر من Firestore'));
  }
}

export function subscribeAdminAllCollections(
  onUpdate: (partial: {
    products?: Product[];
    offices?: DeliveryOffice[];
    socials?: SocialChannel[];
    wilayas?: WilayaData[];
    municipalityOverrides?: MunicipalityOverride[];
    settings?: StoreSettings | null;
  }) => void
): () => void {
  const unsubs: Unsubscribe[] = [];

  unsubs.push(
    onSnapshot(
      collection(db, 'products'),
      (snap) =>
        onUpdate({
          products: sortProductsNewestFirst(snap.docs.map((d) => d.data() as Product)),
        }),
      (err) => handleFirestoreError(err, OperationType.LIST, 'products')
    )
  );

  unsubs.push(
    onSnapshot(
      collection(db, 'deliveryOffices'),
      (snap) => onUpdate({ offices: snap.docs.map((d) => d.data() as DeliveryOffice) }),
      (err) => handleFirestoreError(err, OperationType.LIST, 'deliveryOffices')
    )
  );

  unsubs.push(
    onSnapshot(
      collection(db, 'socials'),
      (snap) => onUpdate({ socials: snap.docs.map((d) => d.data() as SocialChannel) }),
      (err) => handleFirestoreError(err, OperationType.LIST, 'socials')
    )
  );

  unsubs.push(
    onSnapshot(
      collection(db, 'wilayas'),
      (snap) =>
        onUpdate({
          wilayas: snap.docs
            .map((d) => d.data() as WilayaData)
            .sort((a, b) => a.code.localeCompare(b.code)),
        }),
      (err) => handleFirestoreError(err, OperationType.LIST, 'wilayas')
    )
  );

  unsubs.push(
    onSnapshot(
      collection(db, 'municipalityOverrides'),
      (snap) =>
        onUpdate({
          municipalityOverrides: snap.docs.map((d) => d.data() as MunicipalityOverride),
        }),
      (err) => handleFirestoreError(err, OperationType.LIST, 'municipalityOverrides')
    )
  );

  unsubs.push(
    onSnapshot(
      doc(db, 'settings', 'store'),
      (snap) => onUpdate({ settings: snap.exists() ? (snap.data() as StoreSettings) : null }),
      (err) => handleFirestoreError(err, OperationType.GET, 'settings/store')
    )
  );

  return () => {
    for (const u of unsubs) u();
  };
}

let storageUnavailableInSession = false;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر تحويل الصورة'));
    reader.onload = () => resolve(String(reader.result || ''));
    reader.readAsDataURL(blob);
  });
}

export async function uploadProductImageToStorage(
  productId: string,
  fileBlob: Blob,
  fileName = 'main.jpg'
): Promise<string> {
  if (storageUnavailableInSession) {
    throw new Error('Firebase Storage unavailable in current session');
  }
  const safeProdId = sanitizeId(productId);
  const storageRef = ref(storage, `products/${safeProdId}/${Date.now()}_${fileName}`);
  const uploadTask = async () => {
    await uploadBytes(storageRef, fileBlob, {
      contentType: fileBlob.type || 'image/jpeg',
    });
    return getDownloadURL(storageRef);
  };
  const timeoutPromise = new Promise<never>((_, reject) => {
    setTimeout(() => reject(new Error('Storage upload timeout')), 4500);
  });
  try {
    return await Promise.race([uploadTask(), timeoutPromise]);
  } catch (err) {
    storageUnavailableInSession = true;
    throw err;
  }
}

async function compressBlobToCompactDataUrl(blob: Blob): Promise<string> {
  const rawUrl = await blobToDataUrl(blob);
  if (rawUrl.length <= 120000) {
    return rawUrl;
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onerror = () => resolve(rawUrl.slice(0, 380000));
    img.onload = () => {
      const attempts: Array<{ maxDim: number; quality: number }> = [
        { maxDim: 720, quality: 0.72 },
        { maxDim: 600, quality: 0.62 },
        { maxDim: 500, quality: 0.54 },
        { maxDim: 420, quality: 0.45 },
      ];

      for (const { maxDim, quality } of attempts) {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;
        ctx.drawImage(img, 0, 0, width, height);
        const encoded = canvas.toDataURL('image/jpeg', quality);
        if (encoded.length <= 120000 || maxDim === 420) {
          resolve(encoded);
          return;
        }
      }
      resolve(rawUrl.slice(0, 380000));
    };
    img.src = rawUrl;
  });
}

export async function uploadProductImageWithFallback(params: {
  productId: string;
  fileBlob: Blob;
  fileName?: string;
  authToken?: string | null;
}): Promise<{ url: string; storageProvider: 'firebase' | 'firestore' }> {
  const { productId, fileBlob, fileName = 'main.jpg' } = params;
  if (!storageUnavailableInSession) {
    try {
      const url = await uploadProductImageToStorage(productId, fileBlob, fileName);
      return { url, storageProvider: 'firebase' };
    } catch {
      storageUnavailableInSession = true;
    }
  }

  const compactDataUrl = await compressBlobToCompactDataUrl(fileBlob);
  if (compactDataUrl.length > 395000) {
    throw new Error('حجم الصورة كبير جداً، يرجى اختيار صورة أصغر');
  }
  return { url: compactDataUrl, storageProvider: 'firestore' };
}

export async function createOrderInFirestore(order: Order): Promise<Order> {
  const id = sanitizeId(order.id);
  const normalizedPhone = normalizeAlgerianPhone(order.customerPhone);
  if (!isValidAlgerianMobile(normalizedPhone)) {
    throw new Error('يرجى إدخال رقم هاتف صحيح');
  }
  const subtotal = Math.max(0, Math.round(order.subtotal));
  const deliveryFee = Math.max(0, Math.round(order.deliveryFee));
  const payload: Order = {
    id,
    orderNumber: String(order.orderNumber).slice(0, 32),
    createdAt: order.createdAt || new Date().toISOString(),
    customerName: String(order.customerName).slice(0, 120),
    customerPhone: normalizedPhone,
    wilayaCode: String(order.wilayaCode).slice(0, 4),
    wilayaName: String(order.wilayaName).slice(0, 80),
    municipality: String(order.municipality).slice(0, 100),
    officeId: String(order.officeId).slice(0, 64),
    officeName: String(order.officeName).slice(0, 120),
    deliveryType: order.deliveryType === 'desk' ? 'desk' : 'home',
    addressNote: String(order.addressNote || '').slice(0, 500),
    items: order.items.slice(0, 20),
    subtotal,
    deliveryFee,
    total: subtotal + deliveryFee,
    status: 'new',
  };

  const path = `orders/${id}`;
  try {
    await setDoc(doc(db, 'orders', id), payload);
    return payload;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

const STOCK_DEDUCTED_STATUSES = new Set<OrderStatus>(['delivered']);

export function isStockDeductedStatus(status: OrderStatus): boolean {
  return STOCK_DEDUCTED_STATUSES.has(status);
}

export async function updateOrderStatusInFirestore(
  orderId: string,
  nextStatus: OrderStatus
): Promise<{ stockDelta: 'deducted' | 'restored' | 'unchanged' }> {
  const safeOrderId = sanitizeId(orderId);
  const path = `orders/${safeOrderId}`;
  let stockDelta: 'deducted' | 'restored' | 'unchanged' = 'unchanged';

  try {
    await runTransaction(db, async (tx) => {
      const orderRef = doc(db, 'orders', safeOrderId);
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists()) {
        throw new Error('الطلب غير موجود في قاعدة البيانات');
      }

      const orderData = orderSnap.data() as Order;
      const prevStatus = orderData.status;
      if (prevStatus === nextStatus) {
        return;
      }

      const wasDeducted = isStockDeductedStatus(prevStatus);
      const willBeDeducted = isStockDeductedStatus(nextStatus);
      const direction = !wasDeducted && willBeDeducted ? -1 : wasDeducted && !willBeDeducted ? 1 : 0;

      const nowIso = new Date().toISOString();
      const items = Array.isArray(orderData.items) ? orderData.items : [];

      if (direction !== 0 && items.length > 0) {
        const uniqueProdIds = Array.from(
          new Set(items.map((item) => sanitizeId(item.productId)).filter(Boolean))
        );

        // Firestore transactions require ALL reads before ANY writes
        const prodEntries = await Promise.all(
          uniqueProdIds.map(async (pid) => {
            const prodRef = doc(db, 'products', pid);
            const prodSnap = await tx.get(prodRef);
            return { pid, prodRef, prodSnap };
          })
        );

        const stockMapByProd = new Map<
          string,
          {
            ref: ReturnType<typeof doc>;
            stock: Record<SizeKey, number>;
            colorStocks?: ColorStockMap;
            colors: string[];
            changed: boolean;
            colorChanged: boolean;
          }
        >();

        for (const { pid, prodRef, prodSnap } of prodEntries) {
          if (!prodSnap.exists()) continue;
          const prod = prodSnap.data() as Product;
          let clonedColorStocks: ColorStockMap | undefined;
          if (prod.colorStocks && typeof prod.colorStocks === 'object') {
            clonedColorStocks = {};
            for (const [clr, cs] of Object.entries(prod.colorStocks)) {
              clonedColorStocks[clr] = {
                S: Math.max(0, Math.min(100000, Math.round(Number(cs?.S ?? 0)))),
                M: Math.max(0, Math.min(100000, Math.round(Number(cs?.M ?? 0)))),
                L: Math.max(0, Math.min(100000, Math.round(Number(cs?.L ?? 0)))),
                XL: Math.max(0, Math.min(100000, Math.round(Number(cs?.XL ?? 0)))),
                XXL: Math.max(0, Math.min(100000, Math.round(Number(cs?.XXL ?? 0)))),
              };
            }
          }
          stockMapByProd.set(pid, {
            ref: prodRef,
            stock: {
              S: Math.max(0, Math.min(100000, Math.round(Number(prod.stock?.S ?? 0)))),
              M: Math.max(0, Math.min(100000, Math.round(Number(prod.stock?.M ?? 0)))),
              L: Math.max(0, Math.min(100000, Math.round(Number(prod.stock?.L ?? 0)))),
              XL: Math.max(0, Math.min(100000, Math.round(Number(prod.stock?.XL ?? 0)))),
              XXL: Math.max(0, Math.min(100000, Math.round(Number(prod.stock?.XXL ?? 0)))),
            },
            colorStocks: clonedColorStocks,
            colors: Array.isArray(prod.colors) ? prod.colors : [],
            changed: false,
            colorChanged: false,
          });
        }

        for (const item of items) {
          const pid = sanitizeId(item.productId);
          const entry = stockMapByProd.get(pid);
          if (!entry) continue;
          if (!SIZES.includes(item.size)) continue;
          const qty = Math.max(0, Math.round(Number(item.quantity || 0)));
          if (qty === 0) continue;

          const itemColor = item.color?.trim();
          if (itemColor && entry.colorStocks && entry.colorStocks[itemColor]) {
            const prevColorVal = entry.colorStocks[itemColor][item.size] ?? 0;
            entry.colorStocks[itemColor][item.size] = Math.max(
              0,
              Math.min(100000, prevColorVal + direction * qty)
            );
            entry.colorChanged = true;
          }

          const current = entry.stock[item.size];
          entry.stock[item.size] = Math.max(0, Math.min(100000, current + direction * qty));
          entry.changed = true;
        }

        for (const entry of stockMapByProd.values()) {
          if (entry.changed) {
            const finalStock =
              entry.colorChanged && entry.colorStocks && entry.colors.length > 0
                ? computeTotalStockFromColorStocks(entry.colorStocks, entry.colors)
                : entry.stock;
            tx.update(entry.ref, {
              stock: finalStock,
              ...(entry.colorChanged && entry.colorStocks ? { colorStocks: entry.colorStocks } : {}),
              updatedAt: nowIso,
            });
          }
        }

        stockDelta = direction === -1 ? 'deducted' : 'restored';
      }

      tx.update(orderRef, {
        status: nextStatus,
        updatedAt: nowIso,
      });
    });

    if (stockDelta !== 'unchanged') {
      writeAdminCachePatch({ catalogCachedAt: 0 });
    }

    return { stockDelta };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function saveProductToFirestore(prod: Product): Promise<Product> {
  const clean = buildProductFirestoreDoc(prod);
  const path = `products/${clean.id}`;
  try {
    await setDoc(doc(db, 'products', clean.id), clean);
    const cached = readAdminCache();
    const existing = Array.isArray(cached.products) ? cached.products : [];
    const updatedList = sortProductsNewestFirst([
      clean,
      ...existing.filter((p) => p.id !== clean.id),
    ]);
    writeAdminCachePatch({ products: updatedList, catalogCachedAt: Date.now() });
    return clean;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteProductFromFirestore(productId: string): Promise<void> {
  const safeId = sanitizeId(productId);
  const path = `products/${safeId}`;
  try {
    await deleteDoc(doc(db, 'products', safeId));
    const cached = readAdminCache();
    if (Array.isArray(cached.products)) {
      writeAdminCachePatch({
        products: cached.products.filter((p) => p.id !== safeId),
        catalogCachedAt: Date.now(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function deleteOrdersFromFirestore(orderIds: string[]): Promise<number> {
  const uniqueIds = Array.from(new Set(orderIds.map((id) => sanitizeId(id)).filter(Boolean)));
  if (uniqueIds.length === 0) return 0;

  try {
    const CHUNK = 400;
    for (let i = 0; i < uniqueIds.length; i += CHUNK) {
      const batch = writeBatch(db);
      for (const id of uniqueIds.slice(i, i + CHUNK)) {
        batch.delete(doc(db, 'orders', id));
      }
      await batch.commit();
    }
    return uniqueIds.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, 'orders');
  }
}

export async function saveDeliveryConfigToFirestore(params: {
  offices: DeliveryOffice[];
  wilayas: WilayaData[];
  municipalityOverrides: MunicipalityOverride[];
  existingOverrideIds: string[];
}): Promise<void> {
  const { offices, wilayas, municipalityOverrides, existingOverrideIds } = params;
  try {
    type BatchOp =
      | { type: 'set'; col: string; id: string; data: Record<string, unknown> }
      | { type: 'delete'; col: string; id: string };
    const ops: BatchOp[] = [];

    for (const off of offices) {
      const id = sanitizeId(off.id);
      ops.push({
        type: 'set',
        col: 'deliveryOffices',
        id,
        data: {
          id,
          name: String(off.name).slice(0, 120),
          active: Boolean(off.active),
          note: String(off.note || '').slice(0, 300),
        },
      });
    }
    for (const w of wilayas) {
      ops.push({
        type: 'set',
        col: 'wilayas',
        id: w.code,
        data: {
          code: w.code,
          nameAr: String(w.nameAr).slice(0, 80),
          nameFr: String(w.nameFr).slice(0, 80),
          region: w.region,
          municipalities: w.municipalities.slice(0, 120),
          rates: w.rates,
        },
      });
    }

    const nextIds = new Set(municipalityOverrides.map((o) => sanitizeId(o.id)));
    for (const oldId of existingOverrideIds) {
      if (!nextIds.has(oldId)) {
        ops.push({ type: 'delete', col: 'municipalityOverrides', id: oldId });
      }
    }
    for (const ov of municipalityOverrides) {
      const id = sanitizeId(ov.id);
      ops.push({
        type: 'set',
        col: 'municipalityOverrides',
        id,
        data: {
          id,
          wilayaCode: ov.wilayaCode,
          municipalityName: String(ov.municipalityName).slice(0, 100),
          officeId: sanitizeId(ov.officeId),
          homePrice: Math.max(0, Math.round(ov.homePrice)),
          deskPrice: Math.max(0, Math.round(ov.deskPrice)),
        },
      });
    }

    const CHUNK = 400;
    for (let i = 0; i < ops.length; i += CHUNK) {
      const batch = writeBatch(db);
      for (const op of ops.slice(i, i + CHUNK)) {
        if (op.type === 'delete') {
          batch.delete(doc(db, op.col, op.id));
        } else {
          batch.set(doc(db, op.col, op.id), op.data);
        }
      }
      await batch.commit();
    }
    writeAdminCachePatch({
      offices,
      wilayas,
      municipalityOverrides,
      deliveryCachedAt: Date.now(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'wilayas');
  }
}

export async function saveSocialsToFirestore(
  socials: SocialChannel[],
  existingIds: string[]
): Promise<void> {
  try {
    const batch = writeBatch(db);
    const nextIds = new Set(socials.map((s) => sanitizeId(s.id)));
    for (const oldId of existingIds) {
      if (!nextIds.has(oldId)) {
        batch.delete(doc(db, 'socials', oldId));
      }
    }
    for (const soc of socials) {
      const id = sanitizeId(soc.id);
      batch.set(doc(db, 'socials', id), {
        id,
        platform: String(soc.platform).slice(0, 32),
        label: String(soc.label).slice(0, 80),
        value: String(soc.value).slice(0, 200),
        url: String(soc.url || '').slice(0, 500),
        active: Boolean(soc.active),
      });
    }
    await batch.commit();
    writeAdminCachePatch({ socials, catalogCachedAt: Date.now() });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'socials');
  }
}

export async function migrateStoreJsonToFirebase(params: {
  sourceData: StoreData;
  adminUid: string;
  adminEmail: string;
  migrateImagesToStorage: boolean;
  onProgress?: (message: string) => void;
}): Promise<MigrationReport> {
  const { sourceData, adminUid, adminEmail, migrateImagesToStorage, onProgress } = params;
  const storageWarnings: string[] = [];
  let imagesMigrated = 0;

  onProgress?.('جاري تسجيل صلاحيات حساب الإدارة...');
  // 1. Register verified admin document first
  try {
    await setDoc(doc(db, 'admins', sanitizeId(adminUid)), {
      uid: sanitizeId(adminUid),
      email: adminEmail,
      role: 'admin',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `admins/${adminUid}`);
  }

  // 2. Optionally upload local/data-URL product images to Firebase Storage
  const preparedProducts: Product[] = [];
  let storageBlocked = false;
  for (let idx = 0; idx < sourceData.products.length; idx++) {
    const prod = sourceData.products[idx];
    let imageUrl = prod.image;
    if (
      migrateImagesToStorage &&
      !storageBlocked &&
      imageUrl &&
      (imageUrl.startsWith('/src/assets/') || imageUrl.startsWith('data:image/'))
    ) {
      onProgress?.(`جاري معالجة صورة القطعة (${idx + 1}/${sourceData.products.length})...`);
      try {
        const res = await fetch(imageUrl);
        if (res.ok) {
          const blob = await res.blob();
          imageUrl = await uploadProductImageToStorage(prod.id, blob, 'migrated.jpg');
          imagesMigrated += 1;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        storageWarnings.push(`(${prod.id}): ${msg}`);
        // Abort remaining Storage attempts immediately if rules/bucket deny or time out
        storageBlocked = true;
      }
    }
    preparedProducts.push(
      buildProductFirestoreDoc({
        ...prod,
        image: imageUrl,
        published: true,
      })
    );
  }

  onProgress?.('جاري التحقق من الطلبات الموجودة مسبقاً...');
  let existingOrderIds = new Set<string>();
  try {
    const existingOrdSnap = await getDocs(collection(db, 'orders'));
    existingOrderIds = new Set(existingOrdSnap.docs.map((d) => d.id));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'orders');
  }

  // 3. Batch write products, offices, wilayas, overrides, socials, orders
  const operations: Array<{ path: [string, string]; data: Record<string, unknown> }> = [];

  for (const p of preparedProducts) {
    operations.push({ path: ['products', p.id], data: p as unknown as Record<string, unknown> });
  }
  for (const o of sourceData.offices) {
    const id = sanitizeId(o.id);
    operations.push({
      path: ['deliveryOffices', id],
      data: { id, name: o.name, active: o.active, note: o.note || '' },
    });
  }
  for (const w of sourceData.wilayas) {
    operations.push({
      path: ['wilayas', w.code],
      data: {
        code: w.code,
        nameAr: w.nameAr,
        nameFr: w.nameFr,
        region: w.region,
        municipalities: w.municipalities.slice(0, 120),
        rates: w.rates,
      },
    });
  }
  for (const ov of sourceData.municipalityOverrides || []) {
    const id = sanitizeId(ov.id);
    operations.push({
      path: ['municipalityOverrides', id],
      data: {
        id,
        wilayaCode: ov.wilayaCode,
        municipalityName: ov.municipalityName,
        officeId: sanitizeId(ov.officeId),
        homePrice: ov.homePrice,
        deskPrice: ov.deskPrice,
      },
    });
  }
  for (const soc of sourceData.socials) {
    const id = sanitizeId(soc.id);
    operations.push({
      path: ['socials', id],
      data: {
        id,
        platform: soc.platform,
        label: soc.label,
        value: soc.value,
        url: soc.url || '',
        active: soc.active,
      },
    });
  }
  for (const ord of sourceData.orders || []) {
    const id = sanitizeId(ord.id);
    if (!existingOrderIds.has(id)) {
      operations.push({
        path: ['orders', id],
        data: {
          ...ord,
          id,
          addressNote: ord.addressNote || '',
        } as unknown as Record<string, unknown>,
      });
    }
  }

  onProgress?.(`جاري ترحيل ${operations.length} سجل إلى Cloud Firestore...`);
  try {
    const CHUNK = 400;
    for (let i = 0; i < operations.length; i += CHUNK) {
      const batch = writeBatch(db);
      for (const op of operations.slice(i, i + CHUNK)) {
        batch.set(doc(db, op.path[0], op.path[1]), op.data);
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'migration_batch');
  }

  onProgress?.('جاري التحقق من تطابق عدد السجلات...');

  // 4. Verify record counts directly from Firestore
  const [prodSnap, ordSnap, offSnap, wilSnap, ovSnap, socSnap] = await Promise.all([
    getDocs(collection(db, 'products')),
    getDocs(collection(db, 'orders')),
    getDocs(collection(db, 'deliveryOffices')),
    getDocs(collection(db, 'wilayas')),
    getDocs(collection(db, 'municipalityOverrides')),
    getDocs(collection(db, 'socials')),
  ]);

  const migratedAt = new Date().toISOString();
  const sourceCounts = {
    products: sourceData.products.length,
    orders: (sourceData.orders || []).length,
    offices: sourceData.offices.length,
    wilayas: sourceData.wilayas.length,
    municipalityOverrides: (sourceData.municipalityOverrides || []).length,
    socials: sourceData.socials.length,
  };
  const verifiedCounts = {
    products: prodSnap.size,
    orders: ordSnap.size,
    offices: offSnap.size,
    wilayas: wilSnap.size,
    municipalityOverrides: ovSnap.size,
    socials: socSnap.size,
  };

  try {
    await setDoc(doc(db, 'settings', 'store'), {
      storeName: 'باهي بوتيك · Bahi Boutique',
      migrationCompleted: true,
      migratedAt,
      migrationCounts: verifiedCounts,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/store');
  }

  return {
    sourceCounts,
    verifiedCounts,
    imagesMigrated,
    storageWarnings,
    migratedAt,
  };
}

export async function syncMissingOrdersToFirestore(serverOrders: Order[]): Promise<number> {
  if (!serverOrders.length) return 0;
  try {
    const snap = await getDocs(collection(db, 'orders'));
    const existingIds = new Set(snap.docs.map((d) => d.id));
    const missing = serverOrders.filter((o) => !existingIds.has(sanitizeId(o.id)));
    if (missing.length === 0) return 0;

    const batch = writeBatch(db);
    for (const ord of missing) {
      const id = sanitizeId(ord.id);
      batch.set(doc(db, 'orders', id), {
        ...ord,
        id,
        addressNote: ord.addressNote || '',
      });
    }
    await batch.commit();
    return missing.length;
  } catch {
    return 0;
  }
}

export async function isMigrationCompletedInFirestore(): Promise<boolean> {
  try {
    const snap = await getDoc(doc(db, 'settings', 'store'));
    return snap.exists() && Boolean(snap.data()?.migrationCompleted);
  } catch {
    return false;
  }
}

export async function saveOrderEcoTrackInfoInFirestore(
  orderId: string,
  params: {
    tracking: string;
    syncedAt: string;
    ecotrackStatus?: string;
    nextStatus?: OrderStatus;
  }
): Promise<void> {
  const safeOrderId = sanitizeId(orderId);
  const path = `orders/${safeOrderId}`;
  try {
    const updates: Record<string, unknown> = {
      ecotrackTracking: String(params.tracking || '').trim().slice(0, 64),
      ecotrackSyncedAt: String(params.syncedAt || new Date().toISOString()).slice(0, 64),
      ecotrackStatus: String(params.ecotrackStatus || 'created').slice(0, 64),
      updatedAt: new Date().toISOString(),
    };
    if (params.nextStatus) {
      updates.status = params.nextStatus;
    }
    await updateDoc(doc(db, 'orders', safeOrderId), updates);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function saveEcoTrackConfigInFirestore(
  config: EcoTrackParcelConfig,
  existingSettings: StoreSettings | null
): Promise<EcoTrackParcelConfig> {
  const cleanConfig: EcoTrackParcelConfig = {
    boutiqueName: String(config.boutiqueName || 'Bahi Boutique').trim().slice(0, 100) || 'Bahi Boutique',
    fragile: Boolean(config.fragile),
    canOpen: Boolean(config.canOpen),
    weightKg: Math.max(0.1, Math.min(100, Math.round((Number(config.weightKg) || 1) * 10) / 10)),
    autoValidate: Boolean(config.autoValidate),
  };

  const payload: StoreSettings = {
    storeName:
      String(existingSettings?.storeName || 'باهي بوتيك · Bahi Boutique').trim().slice(0, 120) ||
      'باهي بوتيك · Bahi Boutique',
    migrationCompleted: Boolean(existingSettings?.migrationCompleted),
    ...(existingSettings?.migratedAt ? { migratedAt: existingSettings.migratedAt } : {}),
    ...(existingSettings?.migrationCounts
      ? { migrationCounts: existingSettings.migrationCounts }
      : {}),
    ecotrackConfig: cleanConfig,
  };

  try {
    await setDoc(doc(db, 'settings', 'store'), payload);
    writeAdminCachePatch({ settings: payload, catalogCachedAt: Date.now() });
    return cleanConfig;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/store');
  }
}
