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
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { OperationType, db, handleFirestoreError } from '../firebase';
import { uploadBlobToCloudinary } from '../utils/cloudinary';
import { normalizeOfficeRate } from '../utils/delivery';
import { buildCompactDeliveryBundle, hydrateWilayasFromBundle } from '../utils/deliveryBundle';
import type {
  DeliveryOffice,
  MunicipalityOverride,
  OfficeRate,
  Order,
  OrderStatus,
  Product,
  SocialChannel,
  StoreData,
  StoreSettings,
  WilayaData,
} from '../types/store';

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

  const rawImage = String(prod.image || '').trim();
  const cleanImage = rawImage.startsWith('data:image/') ? '' : rawImage.slice(0, 2048);

  let cleanColorStocks:
    | Record<string, Record<'S' | 'M' | 'L' | 'XL' | 'XXL', number>>
    | undefined;
  if (cleanColors.length > 0 && prod.colorStocks && typeof prod.colorStocks === 'object') {
    const rawEntries = Object.entries(prod.colorStocks);
    if (rawEntries.length > 0) {
      cleanColorStocks = {};
      for (const clr of cleanColors) {
        const matched =
          clr in prod.colorStocks
            ? prod.colorStocks[clr]
            : rawEntries.find(([k]) => k.trim() === clr)?.[1];
        cleanColorStocks[clr] = {
          S: Math.max(0, Math.min(100000, Math.round(Number(matched?.S ?? 0)))),
          M: Math.max(0, Math.min(100000, Math.round(Number(matched?.M ?? 0)))),
          L: Math.max(0, Math.min(100000, Math.round(Number(matched?.L ?? 0)))),
          XL: Math.max(0, Math.min(100000, Math.round(Number(matched?.XL ?? 0)))),
          XXL: Math.max(0, Math.min(100000, Math.round(Number(matched?.XXL ?? 0)))),
        };
      }
    }
  }

  const syncedStock = cleanColorStocks
    ? cleanColors.reduce(
        (acc, clr) => {
          const m = cleanColorStocks![clr];
          return {
            S: Math.min(100000, acc.S + m.S),
            M: Math.min(100000, acc.M + m.M),
            L: Math.min(100000, acc.L + m.L),
            XL: Math.min(100000, acc.XL + m.XL),
            XXL: Math.min(100000, acc.XXL + m.XXL),
          };
        },
        { S: 0, M: 0, L: 0, XL: 0, XXL: 0 }
      )
    : {
        S: Math.max(0, Math.min(100000, Math.round(Number(prod.stock?.S ?? 0)))),
        M: Math.max(0, Math.min(100000, Math.round(Number(prod.stock?.M ?? 0)))),
        L: Math.max(0, Math.min(100000, Math.round(Number(prod.stock?.L ?? 0)))),
        XL: Math.max(0, Math.min(100000, Math.round(Number(prod.stock?.XL ?? 0)))),
        XXL: Math.max(0, Math.min(100000, Math.round(Number(prod.stock?.XXL ?? 0)))),
      };

  return {
    id: sanitizeId(prod.id),
    name: String(prod.name || '').slice(0, 180),
    category: String(prod.category || 'ملابس رجالية').slice(0, 100),
    price: Math.max(0, Math.round(Number(prod.price || 0))),
    description: String(prod.description || '').slice(0, 1000),
    image: cleanImage,
    galleryImages: Array.isArray(prod.galleryImages)
      ? prod.galleryImages
          .slice(0, 10)
          .map((u) => String(u || '').trim())
          .filter((val) => Boolean(val) && !val.startsWith('data:image/'))
          .map((val) => val.slice(0, 2048))
      : [],
    colors: cleanColors,
    ...(cleanColorStocks ? { colorStocks: cleanColorStocks } : {}),
    stock: syncedStock,
    published: prod.published !== false,
    featured: Boolean(prod.featured),
    updatedAt: new Date().toISOString(),
  };
}

export async function fetchPublishedProductsFromFirestore(): Promise<Product[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'products'), where('published', '==', true), limit(100))
    );
    return sortProductsNewestFirst(snap.docs.map((d) => d.data() as Product));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'products');
  }
}

export async function fetchPublicCatalogFromFirestore(
  includeSocials = true
): Promise<{ products: Product[]; socials?: SocialChannel[] }> {
  try {
    const productsPromise = getDocs(
      query(collection(db, 'products'), where('published', '==', true), limit(100))
    );
    const socialsPromise = includeSocials
      ? getDocs(query(collection(db, 'socials'), where('active', '==', true), limit(25)))
      : Promise.resolve(null);

    const [prodSnap, socSnap] = await Promise.all([productsPromise, socialsPromise]);
    return {
      products: sortProductsNewestFirst(prodSnap.docs.map((d) => d.data() as Product)),
      ...(socSnap ? { socials: socSnap.docs.map((d) => d.data() as SocialChannel) } : {}),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'products');
  }
}

export async function fetchDeliveryConfigFromFirestore(): Promise<{
  offices: DeliveryOffice[];
  wilayas: WilayaData[];
  municipalityOverrides: MunicipalityOverride[];
}> {
  try {
    const [offSnap, wilSnap, ovSnap] = await Promise.all([
      getDocs(query(collection(db, 'deliveryOffices'), where('active', '==', true), limit(30))),
      getDocs(query(collection(db, 'wilayas'), limit(75))),
      getDocs(query(collection(db, 'municipalityOverrides'), limit(2000))),
    ]);
    return {
      offices: offSnap.docs.map((d) => d.data() as DeliveryOffice),
      wilayas: wilSnap.docs
        .map((d) => d.data() as WilayaData)
        .sort((a, b) => a.code.localeCompare(b.code)),
      municipalityOverrides: ovSnap.docs.map((d) => d.data() as MunicipalityOverride),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'wilayas');
  }
}

export function subscribePublicStoreData(
  onUpdate: (partial: Partial<PublicStoreSnapshot>) => void,
  onError?: (err: Error) => void
): () => void {
  const unsubs: Unsubscribe[] = [];
  let disposed = false;

  const handleErr = (err: unknown, op: OperationType, path: string) => {
    try {
      handleFirestoreError(err, op, path);
    } catch (wrapped) {
      if (onError && wrapped instanceof Error) {
        onError(wrapped);
      }
    }
  };

  unsubs.push(
    onSnapshot(
      query(collection(db, 'products'), where('published', '==', true)),
      (snap) => {
        const list = sortProductsNewestFirst(snap.docs.map((d) => d.data() as Product));
        onUpdate({ products: list });
      },
      (err) => handleErr(err, OperationType.LIST, 'products')
    )
  );

  const secondaryTimer = setTimeout(() => {
    if (disposed) return;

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
  }, 120);

  return () => {
    disposed = true;
    clearTimeout(secondaryTimer);
    for (const u of unsubs) u();
  };
}

export function subscribeAdminOrders(
  onUpdate: (orders: Order[]) => void,
  onError?: (err: Error) => void,
  maxOrders = 30
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'orders'), orderBy('createdAt', 'desc'), limit(maxOrders)),
    (snap) => {
      onUpdate(snap.docs.map((d) => ({ ...(d.data() as Order), id: d.id })));
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, 'orders');
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    }
  );
}

export function subscribeAdminProducts(
  onUpdate: (products: Product[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'products'), limit(100)),
    (snap) => {
      onUpdate(sortProductsNewestFirst(snap.docs.map((d) => d.data() as Product)));
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, 'products');
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    }
  );
}

export async function fetchAdminProductsFromFirestore(): Promise<Product[]> {
  try {
    const snap = await getDocs(query(collection(db, 'products'), limit(100)));
    return sortProductsNewestFirst(snap.docs.map((d) => d.data() as Product));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'products');
  }
}

export async function fetchAdminDeliveryBundleFromFirestore(): Promise<{
  offices: DeliveryOffice[];
  wilayas: WilayaData[];
  municipalityOverrides: MunicipalityOverride[];
}> {
  try {
    const settingsSnap = await getDoc(doc(db, 'settings', 'store'));
    if (settingsSnap.exists()) {
      const settingsData = settingsSnap.data() as StoreSettings;
      const bundle = settingsData?.deliveryCatalog;
      if (bundle && bundle.wilayaRates && Object.keys(bundle.wilayaRates).length > 0) {
        return {
          offices: Array.isArray(bundle.offices) ? bundle.offices : [],
          wilayas: hydrateWilayasFromBundle(bundle),
          municipalityOverrides: Array.isArray(bundle.municipalityOverrides)
            ? bundle.municipalityOverrides
            : [],
        };
      }
    }
  } catch {
    // Fall back to collection query below
  }

  const full = await fetchDeliveryConfigFromFirestore();
  if (full.wilayas.length > 0 || full.offices.length > 0) {
    try {
      const deliveryCatalog = buildCompactDeliveryBundle({
        offices: full.offices,
        wilayas: full.wilayas,
        municipalityOverrides: full.municipalityOverrides,
      });
      await setDoc(doc(db, 'settings', 'store'), { deliveryCatalog }, { merge: true });
    } catch {
      // Non-fatal cache sync error
    }
  }
  return full;
}

export async function fetchAdminSocialsFromFirestore(): Promise<SocialChannel[]> {
  try {
    const socSnap = await getDocs(query(collection(db, 'socials'), limit(30)));
    return socSnap.docs.map((d) => d.data() as SocialChannel);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'socials');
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

export async function uploadProductImageToCloudinary(params: {
  fileBlob: Blob;
  cloudName: string;
  uploadPreset: string;
  fileName?: string;
}): Promise<{ url: string; storageProvider: 'cloudinary' }> {
  const url = await uploadBlobToCloudinary({
    blob: params.fileBlob,
    cloudName: params.cloudName,
    uploadPreset: params.uploadPreset,
    fileName: params.fileName,
  });
  return { url, storageProvider: 'cloudinary' };
}

export async function saveCloudinarySettingsToFirestore(
  cloudName: string,
  uploadPreset: string
): Promise<void> {
  try {
    await setDoc(
      doc(db, 'settings', 'store'),
      {
        storeName: 'باهي بوتيك · Bahi Boutique',
        cloudinaryCloudName: cloudName.trim().slice(0, 120),
        cloudinaryUploadPreset: uploadPreset.trim().slice(0, 120),
      },
      { merge: true }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/store');
  }
}

export async function createOrderInFirestore(order: Order): Promise<Order> {
  const id = sanitizeId(order.id);
  const payload: Order = {
    id,
    orderNumber: String(order.orderNumber).slice(0, 32),
    createdAt: order.createdAt || new Date().toISOString(),
    customerName: String(order.customerName).slice(0, 120),
    customerPhone: String(order.customerPhone).slice(0, 32),
    wilayaCode: String(order.wilayaCode).slice(0, 4),
    wilayaName: String(order.wilayaName).slice(0, 80),
    municipality: String(order.municipality).slice(0, 100),
    officeId: String(order.officeId).slice(0, 64),
    officeName: String(order.officeName).slice(0, 120),
    deliveryType: order.deliveryType === 'desk' ? 'desk' : 'home',
    addressNote: String(order.addressNote || '').slice(0, 500),
    items: order.items.slice(0, 20),
    subtotal: Math.max(0, Math.round(order.subtotal)),
    deliveryFee: Math.max(0, Math.round(order.deliveryFee)),
    total: Math.max(0, Math.round(order.total)),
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
const ORDER_DEDUCTION_STORAGE_PREFIX = 'bahi_order_deductions_v1:';

export function isStockDeductedStatus(status: OrderStatus): boolean {
  return STOCK_DEDUCTED_STATUSES.has(status);
}

function findColorStockKey(
  colorStocks: Record<string, Record<'S' | 'M' | 'L' | 'XL' | 'XXL', number>>,
  rawColor?: string
): string | undefined {
  const keys = Object.keys(colorStocks);
  if (keys.length === 0) return undefined;
  const text = String(rawColor || '');
  const trimmed = text.trim();
  if (!trimmed) {
    return keys.length === 1 ? keys[0] : undefined;
  }
  if (text in colorStocks) return text;
  const exactTrim = keys.find((k) => k.trim() === trimmed);
  if (exactTrim) return exactTrim;
  const collapsed = trimmed.replace(/\s+/g, ' ');
  const collapsedMatch = keys.find((k) => k.replace(/\s+/g, ' ').trim() === collapsed);
  if (collapsedMatch) return collapsedMatch;
  const noSpace = trimmed.replace(/\s+/g, '');
  return keys.find((k) => k.replace(/\s+/g, '') === noSpace);
}

function readStoredOrderDeductions(orderId: string): Record<string, number> | null {
  try {
    const raw = localStorage.getItem(`${ORDER_DEDUCTION_STORAGE_PREFIX}${orderId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, number>;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function writeStoredOrderDeductions(orderId: string, map: Record<string, number>): void {
  try {
    localStorage.setItem(`${ORDER_DEDUCTION_STORAGE_PREFIX}${orderId}`, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}

function clearStoredOrderDeductions(orderId: string): void {
  try {
    localStorage.removeItem(`${ORDER_DEDUCTION_STORAGE_PREFIX}${orderId}`);
  } catch {
    // Ignore storage errors
  }
}

export async function updateOrderStatusInFirestore(
  orderId: string,
  nextStatus: OrderStatus
): Promise<{ stockDelta: 'deducted' | 'restored' | 'unchanged' }> {
  const safeOrderId = sanitizeId(orderId);
  const path = `orders/${safeOrderId}`;
  let stockDelta: 'deducted' | 'restored' | 'unchanged' = 'unchanged';
  let recordedDeductions: Record<string, number> | null = null;
  let shouldClearDeductions = false;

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
            stock: Record<'S' | 'M' | 'L' | 'XL' | 'XXL', number>;
            colorStocks?: Record<string, Record<'S' | 'M' | 'L' | 'XL' | 'XXL', number>>;
            changed: boolean;
            colorStocksChanged: boolean;
          }
        >();

        for (const { pid, prodRef, prodSnap } of prodEntries) {
          if (!prodSnap.exists()) continue;
          const prod = prodSnap.data() as Product;
          let clonedColorStocks:
            | Record<string, Record<'S' | 'M' | 'L' | 'XL' | 'XXL', number>>
            | undefined;
          if (prod.colorStocks && typeof prod.colorStocks === 'object') {
            clonedColorStocks = {};
            for (const [clr, clrMap] of Object.entries(prod.colorStocks)) {
              if (!clrMap || typeof clrMap !== 'object') continue;
              clonedColorStocks[clr] = {
                S: Math.max(0, Math.min(100000, Math.round(Number(clrMap.S ?? 0)))),
                M: Math.max(0, Math.min(100000, Math.round(Number(clrMap.M ?? 0)))),
                L: Math.max(0, Math.min(100000, Math.round(Number(clrMap.L ?? 0)))),
                XL: Math.max(0, Math.min(100000, Math.round(Number(clrMap.XL ?? 0)))),
                XXL: Math.max(0, Math.min(100000, Math.round(Number(clrMap.XXL ?? 0)))),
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
            ...(clonedColorStocks ? { colorStocks: clonedColorStocks } : {}),
            changed: false,
            colorStocksChanged: false,
          });
        }

        const storedDeductions = direction === 1 ? readStoredOrderDeductions(safeOrderId) : null;
        const nextDeductions: Record<string, number> = {};

        items.forEach((item, idx) => {
          const pid = sanitizeId(item.productId);
          const entry = stockMapByProd.get(pid);
          if (!entry) return;
          if (!['S', 'M', 'L', 'XL', 'XXL'].includes(item.size)) return;
          const requestedQty = Math.max(0, Math.round(Number(item.quantity || 0)));
          if (requestedQty === 0) return;

          const itemKey = `${idx}:${pid}:${item.size}:${String(item.color || '').trim()}`;
          const matchedKey = entry.colorStocks
            ? findColorStockKey(entry.colorStocks, item.color)
            : undefined;

          if (direction === -1) {
            if (entry.colorStocks && matchedKey) {
              const currClr = entry.colorStocks[matchedKey][item.size] ?? 0;
              const actualDeducted = Math.min(currClr, requestedQty);
              entry.colorStocks[matchedKey][item.size] = Math.max(0, currClr - actualDeducted);
              entry.colorStocksChanged = true;
              entry.changed = true;
              nextDeductions[itemKey] = actualDeducted;
            } else {
              const current = entry.stock[item.size];
              const actualDeducted = Math.min(current, requestedQty);
              entry.stock[item.size] = Math.max(0, current - actualDeducted);
              entry.changed = true;
              nextDeductions[itemKey] = actualDeducted;
            }
          } else {
            const hasSavedAmount =
              storedDeductions !== null &&
              Object.prototype.hasOwnProperty.call(storedDeductions, itemKey);
            const restoreQty = hasSavedAmount
              ? Math.max(0, Math.round(Number(storedDeductions![itemKey] ?? 0)))
              : requestedQty;

            if (entry.colorStocks && matchedKey) {
              const currClr = entry.colorStocks[matchedKey][item.size] ?? 0;
              entry.colorStocks[matchedKey][item.size] = Math.max(
                0,
                Math.min(100000, currClr + restoreQty)
              );
              entry.colorStocksChanged = true;
              entry.changed = true;
            } else {
              const current = entry.stock[item.size];
              entry.stock[item.size] = Math.max(0, Math.min(100000, current + restoreQty));
              entry.changed = true;
            }
          }
        });

        if (direction === -1) {
          recordedDeductions = nextDeductions;
        } else {
          shouldClearDeductions = true;
        }

        for (const entry of stockMapByProd.values()) {
          if (entry.changed) {
            if (entry.colorStocksChanged && entry.colorStocks) {
              const prodSnap = prodEntries.find((p) => p.prodRef.id === entry.ref.id)?.prodSnap;
              const rawColors = prodSnap?.exists()
                ? ((prodSnap.data() as Product).colors || [])
                    .map((c) => String(c || '').trim())
                    .filter(Boolean)
                : [];
              const keysToSum =
                rawColors.length > 0
                  ? Array.from(
                      new Set(
                        rawColors
                          .map((c) => findColorStockKey(entry.colorStocks!, c))
                          .filter((k): k is string => Boolean(k))
                      )
                    )
                  : Object.keys(entry.colorStocks);

              if (keysToSum.length > 0) {
                const recomputed = { S: 0, M: 0, L: 0, XL: 0, XXL: 0 };
                for (const k of keysToSum) {
                  const m = entry.colorStocks[k];
                  if (!m) continue;
                  recomputed.S = Math.min(100000, recomputed.S + m.S);
                  recomputed.M = Math.min(100000, recomputed.M + m.M);
                  recomputed.L = Math.min(100000, recomputed.L + m.L);
                  recomputed.XL = Math.min(100000, recomputed.XL + m.XL);
                  recomputed.XXL = Math.min(100000, recomputed.XXL + m.XXL);
                }
                entry.stock = recomputed;
              }
            }
            const updatePayload: Record<string, unknown> = {
              stock: entry.stock,
              updatedAt: nowIso,
            };
            if (entry.colorStocksChanged && entry.colorStocks) {
              updatePayload.colorStocks = entry.colorStocks;
            }
            tx.update(entry.ref, updatePayload);
          }
        }

        stockDelta = direction === -1 ? 'deducted' : 'restored';
      }

      tx.update(orderRef, {
        status: nextStatus,
        updatedAt: nowIso,
      });
    });

    if (recordedDeductions) {
      writeStoredOrderDeductions(safeOrderId, recordedDeductions);
    } else if (shouldClearDeductions) {
      clearStoredOrderDeductions(safeOrderId);
    }

    return { stockDelta };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function saveOrderEcotrackInfoInFirestore(params: {
  orderId: string;
  ecotrackTracking: string;
  ecotrackStatus: string;
  ecotrackSentAt?: string;
}): Promise<void> {
  const safeOrderId = sanitizeId(params.orderId);
  const path = `orders/${safeOrderId}`;
  try {
    await runTransaction(db, async (tx) => {
      const orderRef = doc(db, 'orders', safeOrderId);
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists()) {
        throw new Error('الطلب غير موجود في قاعدة البيانات');
      }
      const nowIso = new Date().toISOString();
      const updatePayload: Record<string, unknown> = {
        ecotrackTracking: String(params.ecotrackTracking).trim().slice(0, 64),
        ecotrackStatus: String(params.ecotrackStatus).trim().slice(0, 120),
        updatedAt: nowIso,
      };
      if (params.ecotrackSentAt) {
        updatePayload.ecotrackSentAt = String(params.ecotrackSentAt).slice(0, 64);
      }
      tx.update(orderRef, updatePayload);
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function saveProductToFirestore(prod: Product): Promise<Product> {
  const clean = buildProductFirestoreDoc(prod);
  const path = `products/${clean.id}`;
  try {
    await setDoc(doc(db, 'products', clean.id), clean);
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
  existingOfficeIds?: string[];
}): Promise<void> {
  const { offices, wilayas, municipalityOverrides, existingOverrideIds, existingOfficeIds } = params;
  try {
    const ops: Array<{
      type: 'set' | 'delete';
      ref: ReturnType<typeof doc>;
      data?: Record<string, unknown>;
    }> = [];

    const nextOfficeIds = new Set(offices.map((o) => sanitizeId(o.id)));
    for (const oldOfficeId of existingOfficeIds || []) {
      const cleanOldId = sanitizeId(oldOfficeId);
      if (!nextOfficeIds.has(cleanOldId)) {
        ops.push({
          type: 'delete',
          ref: doc(db, 'deliveryOffices', cleanOldId),
        });
      }
    }

    for (const off of offices) {
      const id = sanitizeId(off.id);
      ops.push({
        type: 'set',
        ref: doc(db, 'deliveryOffices', id),
        data: {
          id,
          name: String(off.name).slice(0, 120),
          active: Boolean(off.active),
          note: String(off.note || '').slice(0, 300),
        },
      });
    }
    for (const w of wilayas) {
      const normalizedRates: Record<string, OfficeRate> = {};
      for (const [officeId, rate] of Object.entries(w.rates || {})) {
        normalizedRates[officeId] = normalizeOfficeRate(rate);
      }
      ops.push({
        type: 'set',
        ref: doc(db, 'wilayas', w.code),
        data: {
          code: w.code,
          nameAr: String(w.nameAr).slice(0, 80),
          nameFr: String(w.nameFr).slice(0, 80),
          region: w.region,
          municipalities: w.municipalities.slice(0, 120),
          rates: normalizedRates,
        },
      });
    }

    const nextIds = new Set(municipalityOverrides.map((o) => sanitizeId(o.id)));
    for (const oldId of existingOverrideIds) {
      if (!nextIds.has(oldId)) {
        ops.push({
          type: 'delete',
          ref: doc(db, 'municipalityOverrides', oldId),
        });
      }
    }
    for (const ov of municipalityOverrides) {
      const id = sanitizeId(ov.id);
      ops.push({
        type: 'set',
        ref: doc(db, 'municipalityOverrides', id),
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
          batch.delete(op.ref);
        } else if (op.data) {
          batch.set(op.ref, op.data);
        }
      }
      await batch.commit();
    }

    const deliveryCatalog = buildCompactDeliveryBundle({
      offices,
      wilayas,
      municipalityOverrides,
    });
    await setDoc(doc(db, 'settings', 'store'), { deliveryCatalog }, { merge: true });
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
      const item: SocialChannel = {
        id,
        platform: String(soc.platform).slice(0, 32) as SocialChannel['platform'],
        label: String(soc.label).slice(0, 80),
        value: String(soc.value).slice(0, 200),
        url: String(soc.url || '').slice(0, 500),
        active: Boolean(soc.active),
      };
      batch.set(doc(db, 'socials', id), item);
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'socials');
  }
}

export async function migrateStoreJsonToFirebase(params: {
  sourceData: StoreData;
  adminUid: string;
  adminEmail: string;
  migrateImagesToStorage: boolean;
  cloudinaryConfig?: { cloudName: string; uploadPreset: string };
  onProgress?: (message: string) => void;
}): Promise<MigrationReport> {
  const { sourceData, adminUid, adminEmail, migrateImagesToStorage, cloudinaryConfig, onProgress } =
    params;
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

  // 2. Optionally upload local/data-URL product images to Cloudinary
  const preparedProducts: Product[] = [];
  const hasCloudinary = Boolean(
    cloudinaryConfig?.cloudName?.trim() && cloudinaryConfig?.uploadPreset?.trim()
  );
  if (migrateImagesToStorage && !hasCloudinary) {
    storageWarnings.push(
      'لم يتم ضبط إعدادات Cloudinary (Cloud Name / Upload Preset)، لذلك تم الإبقاء على الروابط الأصلية.'
    );
  }
  let uploadBlocked = false;
  for (let idx = 0; idx < sourceData.products.length; idx++) {
    const prod = sourceData.products[idx];
    let imageUrl = prod.image;
    if (
      migrateImagesToStorage &&
      hasCloudinary &&
      !uploadBlocked &&
      cloudinaryConfig &&
      imageUrl &&
      (imageUrl.startsWith('/src/assets/') || imageUrl.startsWith('data:image/'))
    ) {
      onProgress?.(`جاري رفع صورة القطعة إلى Cloudinary (${idx + 1}/${sourceData.products.length})...`);
      try {
        const res = await fetch(imageUrl);
        if (res.ok) {
          const blob = await res.blob();
          imageUrl = await uploadBlobToCloudinary({
            blob,
            cloudName: cloudinaryConfig.cloudName,
            uploadPreset: cloudinaryConfig.uploadPreset,
            fileName: `${prod.id}.jpg`,
          });
          imagesMigrated += 1;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        storageWarnings.push(`(${prod.id}): ${msg}`);
        uploadBlocked = true;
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
    await setDoc(
      doc(db, 'settings', 'store'),
      {
        storeName: 'باهي بوتيك · Bahi Boutique',
        migrationCompleted: true,
        migratedAt,
        migrationCounts: verifiedCounts,
      },
      { merge: true }
    );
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
