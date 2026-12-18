import firebaseConfig from '../../firebase-applet-config.json';
import type {
  DeliveryOffice,
  MunicipalityOverride,
  Order,
  Product,
  SocialChannel,
  StoreSettings,
  WilayaData,
} from '../types/store';
import { isValidAlgerianMobile, normalizeAlgerianPhone } from '../utils/delivery';
import { hydrateWilayasFromBundle } from '../utils/deliveryBundle';

interface FirestoreRestValue {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  nullValue?: null;
  timestampValue?: string;
  arrayValue?: { values?: FirestoreRestValue[] };
  mapValue?: { fields?: Record<string, FirestoreRestValue> };
}

interface FirestoreRestRunQueryRow {
  document?: {
    name?: string;
    fields?: Record<string, FirestoreRestValue>;
  };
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

function decodeFirestoreValue(val: FirestoreRestValue | undefined): unknown {
  if (!val || typeof val !== 'object') return undefined;
  if ('stringValue' in val) return val.stringValue ?? '';
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('nullValue' in val) return null;
  if ('timestampValue' in val) return val.timestampValue ?? '';
  if ('arrayValue' in val) {
    return (val.arrayValue?.values ?? []).map((item) => decodeFirestoreValue(item));
  }
  if ('mapValue' in val) {
    return decodeFirestoreFields(val.mapValue?.fields);
  }
  return undefined;
}

function decodeFirestoreFields(
  fields: Record<string, FirestoreRestValue> | undefined
): Record<string, unknown> {
  if (!fields) return {};
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(fields)) {
    const decoded = decodeFirestoreValue(val);
    if (decoded !== undefined) {
      out[key] = decoded;
    }
  }
  return out;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function runFirestorePublicQuery<T>(
  collectionId: string,
  boolFilter?: { fieldPath: string; value: boolean },
  limitCount?: number
): Promise<T[]> {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(
    firebaseConfig.firestoreDatabaseId
  )}/documents:runQuery?key=${encodeURIComponent(firebaseConfig.apiKey)}`;

  const structuredQuery: Record<string, unknown> = {
    from: [{ collectionId }],
  };
  if (boolFilter) {
    structuredQuery.where = {
      fieldFilter: {
        field: { fieldPath: boolFilter.fieldPath },
        op: 'EQUAL',
        value: { booleanValue: boolFilter.value },
      },
    };
  }
  if (typeof limitCount === 'number' && limitCount > 0) {
    structuredQuery.limit = Math.floor(limitCount);
  }

  const recaptchaSiteKey = String(
    import.meta.env.VITE_RECAPTCHA_SITE_KEY || firebaseConfig.recaptchaSiteKey || ''
  ).trim();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (recaptchaSiteKey) {
    try {
      const { getOptionalAppCheckToken } = await import('../firebase');
      const appCheckToken = await getOptionalAppCheckToken();
      if (appCheckToken) {
        headers['X-Firebase-AppCheck'] = appCheckToken;
      }
    } catch {
      // Non-fatal fallback
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ structuredQuery }),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Firestore REST HTTP ${res.status}`);
    }
    const rows = (await res.json()) as FirestoreRestRunQueryRow[];
    if (!Array.isArray(rows)) return [];
    const docs: T[] = [];
    for (const row of rows) {
      if (row?.document?.fields) {
        docs.push(decodeFirestoreFields(row.document.fields) as T);
      }
    }
    return docs;
  } finally {
    clearTimeout(timer);
  }
}

let cachedStoreSettingsPromise: {
  expiresAt: number;
  promise: Promise<StoreSettings | null>;
} | null = null;

export function invalidatePublicStoreSettingsCache(): void {
  cachedStoreSettingsPromise = null;
}

async function fetchPublicStoreSettings(): Promise<StoreSettings | null> {
  const now = Date.now();
  if (cachedStoreSettingsPromise && cachedStoreSettingsPromise.expiresAt > now) {
    return cachedStoreSettingsPromise.promise;
  }

  const loadPromise = (async (): Promise<StoreSettings | null> => {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      firebaseConfig.projectId
    )}/databases/${encodeURIComponent(
      firebaseConfig.firestoreDatabaseId
    )}/documents/settings/store?key=${encodeURIComponent(firebaseConfig.apiKey)}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`Firestore REST HTTP ${res.status}`);
      const docJson = (await res.json()) as { fields?: Record<string, FirestoreRestValue> };
      if (!docJson?.fields) return null;
      return decodeFirestoreFields(docJson.fields) as unknown as StoreSettings;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  })();

  cachedStoreSettingsPromise = {
    expiresAt: now + 5_000,
    promise: loadPromise,
  };
  return loadPromise;
}

async function loadSdkClient() {
  const [
    { collection, doc, getDocs, limit, query, setDoc, where },
    { OperationType, db, handleFirestoreError },
  ] = await Promise.all([import('firebase/firestore'), import('../firebase')]);
  return { collection, doc, getDocs, limit, query, setDoc, where, OperationType, db, handleFirestoreError };
}

export async function fetchStorefrontCatalogFromFirestore(): Promise<{
  products: Product[];
  socials: SocialChannel[];
}> {
  const [prodRest, socRest] = await Promise.all([
    runFirestorePublicQuery<Product>(
      'products',
      {
        fieldPath: 'published',
        value: true,
      },
      100
    ).then(
      (value) => ({ status: 'fulfilled' as const, value }),
      (reason) => ({ status: 'rejected' as const, reason })
    ),
    runFirestorePublicQuery<SocialChannel>(
      'socials',
      {
        fieldPath: 'active',
        value: true,
      },
      25
    ).then(
      (value) => ({ status: 'fulfilled' as const, value }),
      (reason) => ({ status: 'rejected' as const, reason })
    ),
  ]);

  let products: Product[];
  if (prodRest.status === 'fulfilled') {
    products = sortProductsNewestFirst(prodRest.value);
  } else {
    const { collection, getDocs, limit, query, where, OperationType, db, handleFirestoreError } =
      await loadSdkClient();
    try {
      const prodSnap = await withTimeout(
        getDocs(query(collection(db, 'products'), where('published', '==', true), limit(100))),
        6000,
        'products SDK timeout'
      );
      products = sortProductsNewestFirst(prodSnap.docs.map((d) => d.data() as Product));
    } catch (sdkErr) {
      throw handleFirestoreError(sdkErr ?? prodRest.reason, OperationType.LIST, 'products');
    }
  }

  let socials: SocialChannel[] = [];
  if (socRest.status === 'fulfilled') {
    socials = socRest.value;
  } else {
    try {
      const { collection, getDocs, limit, query, where, db } = await loadSdkClient();
      const socSnap = await withTimeout(
        getDocs(query(collection(db, 'socials'), where('active', '==', true), limit(25))),
        4000,
        'socials SDK timeout'
      );
      socials = socSnap.docs.map((d) => d.data() as SocialChannel);
    } catch {
      socials = [];
    }
  }

  return { products, socials };
}

export async function fetchDeliveryMetaFromFirestore(): Promise<{
  offices: DeliveryOffice[];
  wilayas: WilayaData[];
  municipalityOverrides: MunicipalityOverride[];
}> {
  const settingsDoc = await fetchPublicStoreSettings();
  const bundle = settingsDoc?.deliveryCatalog;
  if (bundle && bundle.wilayaRates && Object.keys(bundle.wilayaRates).length > 0) {
    return {
      offices: Array.isArray(bundle.offices)
        ? bundle.offices.filter((o) => o.active !== false)
        : [],
      wilayas: hydrateWilayasFromBundle(bundle),
      municipalityOverrides: Array.isArray(bundle.municipalityOverrides)
        ? bundle.municipalityOverrides
        : [],
    };
  }

  const [offRest, wilRest, ovrRest] = await Promise.allSettled([
    runFirestorePublicQuery<DeliveryOffice>(
      'deliveryOffices',
      {
        fieldPath: 'active',
        value: true,
      },
      30
    ),
    runFirestorePublicQuery<WilayaData>('wilayas', undefined, 75),
    runFirestorePublicQuery<MunicipalityOverride>('municipalityOverrides', undefined, 2000),
  ]);

  let offices: DeliveryOffice[];
  if (offRest.status === 'fulfilled') {
    offices = offRest.value;
  } else {
    try {
      const { collection, getDocs, limit, query, where, db } = await loadSdkClient();
      const offSnap = await withTimeout(
        getDocs(query(collection(db, 'deliveryOffices'), where('active', '==', true), limit(30))),
        5000,
        'deliveryOffices SDK timeout'
      );
      offices = offSnap.docs.map((d) => d.data() as DeliveryOffice);
    } catch {
      offices = [];
    }
  }

  let wilayas: WilayaData[];
  if (wilRest.status === 'fulfilled') {
    wilayas = wilRest.value.sort((a, b) => a.code.localeCompare(b.code));
  } else {
    const { collection, getDocs, limit, query, OperationType, db, handleFirestoreError } =
      await loadSdkClient();
    try {
      const wilSnap = await withTimeout(
        getDocs(query(collection(db, 'wilayas'), limit(75))),
        5500,
        'wilayas SDK timeout'
      );
      wilayas = wilSnap.docs
        .map((d) => d.data() as WilayaData)
        .sort((a, b) => a.code.localeCompare(b.code));
    } catch (sdkErr) {
      throw handleFirestoreError(sdkErr ?? wilRest.reason, OperationType.LIST, 'wilayas');
    }
  }

  let municipalityOverrides: MunicipalityOverride[];
  if (ovrRest.status === 'fulfilled') {
    municipalityOverrides = ovrRest.value;
  } else {
    try {
      const { collection, getDocs, limit, query, db } = await loadSdkClient();
      const ovrSnap = await withTimeout(
        getDocs(query(collection(db, 'municipalityOverrides'), limit(2000))),
        5000,
        'municipalityOverrides SDK timeout'
      );
      municipalityOverrides = ovrSnap.docs.map((d) => d.data() as MunicipalityOverride);
    } catch {
      municipalityOverrides = [];
    }
  }

  return { offices, wilayas, municipalityOverrides };
}

export async function createOrderInFirestore(order: Order): Promise<Order> {
  const id = sanitizeId(order.id);
  const normalizedPhone = normalizeAlgerianPhone(order.customerPhone);
  if (!isValidAlgerianMobile(normalizedPhone)) {
    throw new Error('يرجى إدخال رقم هاتف صحيح');
  }
  const subtotal = Math.max(0, Math.round(order.subtotal));
  const deliveryFee = Math.max(0, Math.round(order.deliveryFee));
  const total = subtotal + deliveryFee;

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
    total,
    status: 'new',
  };

  const path = `orders/${id}`;
  const { doc, setDoc, OperationType, db, handleFirestoreError } = await loadSdkClient();
  try {
    await setDoc(doc(db, 'orders', id), payload);
    return payload;
  } catch (err) {
    throw handleFirestoreError(err, OperationType.CREATE, path);
  }
}
