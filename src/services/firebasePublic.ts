import { collection, doc, getDocs, query, setDoc, where } from 'firebase/firestore';
import { OperationType, db, handleFirestoreError } from '../firebase';
import type {
  DeliveryOffice,
  MunicipalityOverride,
  Order,
  Product,
  SocialChannel,
  WilayaData,
} from '../types/store';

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

export async function fetchStorefrontCatalogFromFirestore(): Promise<{
  products: Product[];
  socials: SocialChannel[];
}> {
  try {
    const [prodSnap, socSnap] = await Promise.all([
      getDocs(query(collection(db, 'products'), where('published', '==', true))),
      getDocs(query(collection(db, 'socials'), where('active', '==', true))),
    ]);
    return {
      products: sortProductsNewestFirst(prodSnap.docs.map((d) => d.data() as Product)),
      socials: socSnap.docs.map((d) => d.data() as SocialChannel),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'products');
  }
}

export async function fetchDeliveryMetaFromFirestore(): Promise<{
  offices: DeliveryOffice[];
  wilayas: WilayaData[];
  municipalityOverrides: MunicipalityOverride[];
}> {
  try {
    const [offSnap, wilSnap, ovrSnap] = await Promise.all([
      getDocs(query(collection(db, 'deliveryOffices'), where('active', '==', true))),
      getDocs(collection(db, 'wilayas')),
      getDocs(collection(db, 'municipalityOverrides')),
    ]);
    return {
      offices: offSnap.docs.map((d) => d.data() as DeliveryOffice),
      wilayas: wilSnap.docs
        .map((d) => d.data() as WilayaData)
        .sort((a, b) => a.code.localeCompare(b.code)),
      municipalityOverrides: ovrSnap.docs.map((d) => d.data() as MunicipalityOverride),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'wilayas');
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
