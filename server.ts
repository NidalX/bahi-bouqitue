import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import express from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { buildInitialStoreData } from './src/data/initialStore.ts';
import type {
  DeliveryOffice,
  DeliveryType,
  MunicipalityOverride,
  Order,
  OrderItem,
  OrderStatus,
  Product,
  SizeKey,
  SocialChannel,
  StoreData,
  WilayaData,
} from './src/types/store.ts';
import { resolveDeliveryFee } from './src/utils/delivery.ts';
import {
  createEcoTrackParcel,
  verifyEcoTrackConnection,
  type CreateEcoTrackParcelInput,
} from './src/server/ecotrackService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, 'data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const STORE_FILE = path.join(DATA_DIR, 'store.json');
const BACKUP_FILE = path.join(DATA_DIR, 'store.backup.json');
const FIREBASE_CONFIG_FILE = path.resolve(__dirname, 'firebase-applet-config.json');
const ENV_ADMIN_EMAILS = (process.env.ADMIN_EMAILS || '')
  .split(',')
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);
const BOOTSTRAPPED_ADMIN_EMAILS = new Set(
  ENV_ADMIN_EMAILS.length > 0
    ? ENV_ADMIN_EMAILS
    : ['mohnidal05@gmail.com', 'bahiisd798@gmail.com']
);

interface FirebaseAppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseProjectId(): string | null {
  const fromEnv = (
    process.env.FIREBASE_PROJECT_ID ||
    process.env.VITE_FIREBASE_PROJECT_ID ||
    ''
  )
    .trim()
    .replace(/^["']|["']$/g, '');
  if (fromEnv) return fromEnv;

  try {
    if (!fs.existsSync(FIREBASE_CONFIG_FILE)) return null;
    const raw = fs.readFileSync(FIREBASE_CONFIG_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as FirebaseAppletConfig;
    if (!parsed.projectId || parsed.projectId === 'remixed-project-id') {
      return null;
    }
    return parsed.projectId;
  } catch {
    return null;
  }
}

const firebaseProjectId = loadFirebaseProjectId();
const adminApp = firebaseProjectId
  ? getApps().length
    ? getApp()
    : initializeApp({ projectId: firebaseProjectId })
  : null;

function ensureStoreFile(): StoreData {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(STORE_FILE)) {
    const initial = buildInitialStoreData();
    fs.writeFileSync(STORE_FILE, JSON.stringify(initial, null, 2), 'utf-8');
    return initial;
  }
  try {
    const raw = fs.readFileSync(STORE_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as StoreData;
    const initial = buildInitialStoreData();
    const existingCodes = new Set((parsed.wilayas || []).map((w) => w.code));
    const mergedWilayas = [
      ...(parsed.wilayas || []),
      ...initial.wilayas.filter((w) => !existingCodes.has(w.code)),
    ].sort((a, b) => a.code.localeCompare(b.code));

    return {
      products: Array.isArray(parsed.products) ? parsed.products : initial.products,
      offices: Array.isArray(parsed.offices) && parsed.offices.length > 0 ? parsed.offices : initial.offices,
      wilayas: mergedWilayas.length > 0 ? mergedWilayas : initial.wilayas,
      municipalityOverrides: Array.isArray(parsed.municipalityOverrides) ? parsed.municipalityOverrides : [],
      socials: Array.isArray(parsed.socials) ? parsed.socials : initial.socials,
      orders: Array.isArray(parsed.orders) ? parsed.orders : [],
    };
  } catch {
    const initial = buildInitialStoreData();
    fs.writeFileSync(STORE_FILE, JSON.stringify(initial, null, 2), 'utf-8');
    return initial;
  }
}

function ensureBackupFile(): void {
  ensureStoreFile();
  if (!fs.existsSync(BACKUP_FILE) && fs.existsSync(STORE_FILE)) {
    fs.copyFileSync(STORE_FILE, BACKUP_FILE);
  }
}

function writeStoreFile(store: StoreData): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpFile = `${STORE_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(store, null, 2), 'utf-8');
  fs.renameSync(tmpFile, STORE_FILE);
}

function publicStorePayload(store: StoreData) {
  return store;
}

function isDecodedTokenAdmin(decoded: DecodedIdToken): boolean {
  if (!decoded.email_verified) return false;
  if (decoded.email && BOOTSTRAPPED_ADMIN_EMAILS.has(decoded.email.trim().toLowerCase())) {
    return true;
  }
  if (decoded.admin === true || decoded.role === 'admin') return true;
  return false;
}

async function verifyBearerToken(req: express.Request): Promise<DecodedIdToken | null> {
  if (!adminApp) return null;
  const authHeader = String(req.headers.authorization || '');
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;
  try {
    return await getAuth(adminApp).verifyIdToken(token);
  } catch {
    return null;
  }
}

async function requireFirebaseAdmin(
  req: express.Request,
  res: express.Response
): Promise<DecodedIdToken | null> {
  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    res.status(401).json({ error: 'يرجى تسجيل الدخول بحساب الإدارة' });
    return null;
  }
  if (!isDecodedTokenAdmin(decoded)) {
    res.status(403).json({ error: 'هذا الحساب لا يملك صلاحيات الإدارة' });
    return null;
  }
  return decoded;
}

async function startServer() {
  ensureBackupFile();
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }

  const app = express();
  app.use(express.json({ limit: '15mb' }));
  app.use('/uploads', express.static(UPLOADS_DIR, { maxAge: '7d' }));

  app.get('/api/store', (_req, res) => {
    const store = ensureStoreFile();
    res.json(publicStorePayload(store));
  });

  app.post('/api/admin/session', async (req, res) => {
    const decoded = await verifyBearerToken(req);
    if (!decoded) {
      res.status(401).json({ ok: false, isAdmin: false, error: 'رمز المصادقة غير صالح' });
      return;
    }
    res.json({
      ok: true,
      isAdmin: isDecodedTokenAdmin(decoded),
      uid: decoded.uid,
      email: decoded.email || null,
      emailVerified: Boolean(decoded.email_verified),
    });
  });

  app.get('/api/migration/source', async (req, res) => {
    const decoded = await requireFirebaseAdmin(req, res);
    if (!decoded) return;
    ensureBackupFile();
    const store = ensureStoreFile();
    res.json({
      backupCreated: fs.existsSync(BACKUP_FILE),
      source: publicStorePayload(store),
      counts: {
        products: store.products.length,
        orders: store.orders.length,
        offices: store.offices.length,
        wilayas: store.wilayas.length,
        municipalityOverrides: store.municipalityOverrides.length,
        socials: store.socials.length,
      },
    });
  });

  app.get('/api/orders', async (req, res) => {
    const decoded = await requireFirebaseAdmin(req, res);
    if (!decoded) return;
    const store = ensureStoreFile();
    res.json({ orders: store.orders });
  });

  app.post('/api/products', async (req, res) => {
    const decoded = await requireFirebaseAdmin(req, res);
    if (!decoded) return;
    const store = ensureStoreFile();
    const body = req.body as Omit<Product, 'id'>;
    if (!body.name || typeof body.price !== 'number' || body.price < 0) {
      res.status(400).json({ error: 'بيانات المنتج غير مكتملة' });
      return;
    }
    const newProduct: Product = {
      id: `prod-${Date.now()}`,
      name: String(body.name).trim(),
      category: String(body.category || 'ملابس رجالية').trim(),
      price: Math.round(body.price),
      description: String(body.description || '').trim(),
      image: String(body.image || '').trim(),
      galleryImages: Array.isArray(body.galleryImages)
        ? body.galleryImages.map((u) => String(u || '').trim()).filter(Boolean).slice(0, 8)
        : [],
      colors: Array.isArray(body.colors)
        ? body.colors.map((c) => String(c || '').trim()).filter(Boolean).slice(0, 20)
        : [],
      ...(body.colorStocks ? { colorStocks: body.colorStocks } : {}),
      stock: {
        S: Math.max(0, Math.round(Number(body.stock?.S || 0))),
        M: Math.max(0, Math.round(Number(body.stock?.M || 0))),
        L: Math.max(0, Math.round(Number(body.stock?.L || 0))),
        XL: Math.max(0, Math.round(Number(body.stock?.XL || 0))),
        XXL: Math.max(0, Math.round(Number(body.stock?.XXL || 0))),
      },
      published: true,
      featured: Boolean(body.featured),
    };
    store.products = [newProduct, ...store.products];
    writeStoreFile(store);
    res.json({ product: newProduct, store: publicStorePayload(store) });
  });

  app.put('/api/products/:id', async (req, res) => {
    const decoded = await requireFirebaseAdmin(req, res);
    if (!decoded) return;
    const store = ensureStoreFile();
    const { id } = req.params;
    const idx = store.products.findIndex((p) => p.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'المنتج غير موجود' });
      return;
    }
    const body = req.body as Partial<Product>;
    const existing = store.products[idx];
    const updated: Product = {
      ...existing,
      name: body.name !== undefined ? String(body.name).trim() : existing.name,
      category: body.category !== undefined ? String(body.category).trim() : existing.category,
      price: body.price !== undefined ? Math.max(0, Math.round(Number(body.price))) : existing.price,
      description: body.description !== undefined ? String(body.description).trim() : existing.description,
      image: body.image !== undefined ? String(body.image).trim() : existing.image,
      galleryImages:
        body.galleryImages !== undefined
          ? (Array.isArray(body.galleryImages)
              ? body.galleryImages.map((u) => String(u || '').trim()).filter(Boolean).slice(0, 8)
              : [])
          : existing.galleryImages,
      colors:
        body.colors !== undefined
          ? (Array.isArray(body.colors)
              ? body.colors.map((c) => String(c || '').trim()).filter(Boolean).slice(0, 20)
              : [])
          : existing.colors,
      colorStocks: body.colorStocks !== undefined ? body.colorStocks : existing.colorStocks,
      stock: body.stock
        ? {
            S: Math.max(0, Math.round(Number(body.stock.S ?? existing.stock.S ?? 0))),
            M: Math.max(0, Math.round(Number(body.stock.M ?? existing.stock.M ?? 0))),
            L: Math.max(0, Math.round(Number(body.stock.L ?? existing.stock.L ?? 0))),
            XL: Math.max(0, Math.round(Number(body.stock.XL ?? existing.stock.XL ?? 0))),
            XXL: Math.max(0, Math.round(Number(body.stock.XXL ?? existing.stock.XXL ?? 0))),
          }
        : existing.stock,
      featured: body.featured !== undefined ? Boolean(body.featured) : existing.featured,
    };
    store.products[idx] = updated;
    writeStoreFile(store);
    res.json({ product: updated, store: publicStorePayload(store) });
  });

  app.delete('/api/products/:id', async (req, res) => {
    const decoded = await requireFirebaseAdmin(req, res);
    if (!decoded) return;
    const store = ensureStoreFile();
    const { id } = req.params;
    store.products = store.products.filter((p) => p.id !== id);
    writeStoreFile(store);
    res.json({ store: publicStorePayload(store) });
  });

  app.put('/api/delivery', async (req, res) => {
    const decoded = await requireFirebaseAdmin(req, res);
    if (!decoded) return;
    const store = ensureStoreFile();
    const body = req.body as {
      offices?: DeliveryOffice[];
      wilayas?: WilayaData[];
      municipalityOverrides?: MunicipalityOverride[];
    };
    if (Array.isArray(body.offices)) {
      store.offices = body.offices;
    }
    if (Array.isArray(body.wilayas)) {
      store.wilayas = body.wilayas;
    }
    if (Array.isArray(body.municipalityOverrides)) {
      store.municipalityOverrides = body.municipalityOverrides;
    }
    writeStoreFile(store);
    res.json({ store: publicStorePayload(store) });
  });

  app.put('/api/social', async (req, res) => {
    const decoded = await requireFirebaseAdmin(req, res);
    if (!decoded) return;
    const store = ensureStoreFile();
    const body = req.body as { socials?: SocialChannel[] };
    if (Array.isArray(body.socials)) {
      store.socials = body.socials;
    }
    writeStoreFile(store);
    res.json({ store: publicStorePayload(store) });
  });

  app.post('/api/admin/upload-image', async (req, res) => {
    const decoded = await requireFirebaseAdmin(req, res);
    if (!decoded) return;
    const body = req.body as { dataUrl?: string; productId?: string };
    const dataUrl = String(body.dataUrl || '');
    const match = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!match) {
      res.status(400).json({ error: 'صيغة الصورة غير مدعومة (المسموح: JPG, PNG, WEBP)' });
      return;
    }
    const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length === 0 || buffer.length > 4 * 1024 * 1024) {
      res.status(400).json({ error: 'حجم الصورة يتجاوز الحد الأقصى (4MB)' });
      return;
    }
    if (!fs.existsSync(UPLOADS_DIR)) {
      fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    }
    const safeProd = String(body.productId || 'prod')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 40);
    const fileName = `${safeProd}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`;
    fs.writeFileSync(path.join(UPLOADS_DIR, fileName), buffer);
    res.json({ url: `/uploads/${fileName}` });
  });

  app.post('/api/orders', (req, res) => {
    const store = ensureStoreFile();
    const body = req.body as {
      customerName?: string;
      customerPhone?: string;
      wilayaCode?: string;
      municipality?: string;
      officeId?: string;
      deliveryType?: DeliveryType;
      addressNote?: string;
      items?: Array<{ productId: string; size: SizeKey; color?: string; quantity: number }>;
    };

    const customerName = String(body.customerName || '').trim();
    const customerPhone = String(body.customerPhone || '')
      .trim()
      .replace(/[\s\-().\/]/g, '')
      .replace(/^\+213/, '0')
      .replace(/^00213/, '0');
    const wilayaCode = String(body.wilayaCode || '').trim();
    const municipality = String(body.municipality || '').trim();
    const officeId = String(body.officeId || '').trim();
    const deliveryType: DeliveryType = body.deliveryType === 'desk' ? 'desk' : 'home';
    const addressNote = String(body.addressNote || '').trim();

    if (!customerName || !customerPhone || !wilayaCode || !municipality || !officeId) {
      res.status(400).json({ error: 'يرجى ملء جميع معلومات الزبون والتوصيل المطلوبة' });
      return;
    }

    if (!/^0[567][0-9]{8}$/.test(customerPhone)) {
      res.status(400).json({ error: 'يرجى إدخال رقم هاتف جزائري صحيح مكون من 10 أرقام يبدأ بـ 05 أو 06 أو 07' });
      return;
    }

    if (!Array.isArray(body.items) || body.items.length === 0) {
      res.status(400).json({ error: 'سلة المشتريات فارغة' });
      return;
    }

    const wilaya = store.wilayas.find((w) => w.code === wilayaCode);
    const office = store.offices.find((o) => o.id === officeId && o.active);
    if (!wilaya || !office) {
      res.status(400).json({ error: 'الولاية أو مكتب التوصيل المحدد غير متاح' });
      return;
    }

    const validatedItems: OrderItem[] = [];
    let subtotal = 0;

    for (const reqItem of body.items) {
      const prod = store.products.find((p) => p.id === reqItem.productId);
      if (!prod) {
        res.status(400).json({ error: 'أحد المنتجات في السلة لم يعد متوفراً' });
        return;
      }
      const size = reqItem.size;
      if (!['S', 'M', 'L', 'XL', 'XXL'].includes(size)) {
        res.status(400).json({ error: 'مقاس غير صالح' });
        return;
      }
      const qty = Math.max(1, Math.round(Number(reqItem.quantity || 1)));
      const cleanColor = reqItem.color ? String(reqItem.color).trim().slice(0, 40) : undefined;
      const availableForSize =
        cleanColor && prod.colorStocks?.[cleanColor]
          ? prod.colorStocks[cleanColor][size] ?? 0
          : prod.stock[size] ?? 0;
      if (availableForSize < qty) {
        res.status(400).json({
          error: `الكمية المطلوبة من "${prod.name}" (مقاس ${size}) تتجاوز المخزون المتوفر (${availableForSize})`,
        });
        return;
      }
      subtotal += prod.price * qty;
      validatedItems.push({
        productId: prod.id,
        productName: prod.name,
        size,
        ...(cleanColor ? { color: cleanColor } : {}),
        quantity: qty,
        unitPrice: prod.price,
        image: prod.image.length <= 2048 ? prod.image : '',
      });
    }

    const { fee: deliveryFee, available: deliveryAvailable, anyAvailable } = resolveDeliveryFee({
      wilaya,
      municipality,
      officeId,
      deliveryType,
      overrides: store.municipalityOverrides,
    });
    if (!deliveryAvailable) {
      res.status(400).json({
        error: anyAvailable
          ? `عذراً، خدمة ${deliveryType === 'home' ? 'التوصيل للمنزل' : 'الاستلام من المكتب'} غير متاحة حالياً في ولاية ${wilaya.nameAr} عبر مكتب ${office.name}`
          : `عذراً، لا يوجد توصيل متاح إلى ولاية ${wilaya.nameAr} عبر مكتب ${office.name}`,
      });
      return;
    }

    const now = Date.now();
    const randHex = randomBytes(4).toString('hex').toUpperCase();
    const orderNum = `BB-${String(now).slice(-5)}-${randHex}`;
    const order: Order = {
      id: `ord-${now}-${randHex.toLowerCase()}`,
      orderNumber: orderNum,
      createdAt: new Date(now).toISOString(),
      customerName,
      customerPhone,
      wilayaCode: wilaya.code,
      wilayaName: wilaya.nameAr,
      municipality,
      officeId: office.id,
      officeName: office.name,
      deliveryType,
      addressNote,
      items: validatedItems,
      subtotal,
      deliveryFee,
      total: subtotal + deliveryFee,
      status: 'new',
    };

    store.orders = [order, ...store.orders];
    writeStoreFile(store);
    res.json({ order, store: publicStorePayload(store) });
  });

  app.put('/api/orders/:id/status', async (req, res) => {
    const decoded = await requireFirebaseAdmin(req, res);
    if (!decoded) return;
    const store = ensureStoreFile();
    const { id } = req.params;
    const { status } = req.body as { status?: OrderStatus };
    const idx = store.orders.findIndex((o) => o.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'الطلب غير موجود' });
      return;
    }
    if (
      !status ||
      !['new', 'confirmed', 'shipping', 'delivered', 'rejected', 'cancelled'].includes(status)
    ) {
      res.status(400).json({ error: 'حالة الطلب غير صالحة' });
      return;
    }

    const order = store.orders[idx];
    const prevStatus = order.status;
    const deductedStatuses: OrderStatus[] = ['delivered'];
    const wasDeducted = deductedStatuses.includes(prevStatus);
    const willBeDeducted = deductedStatuses.includes(status);

    if (!wasDeducted && willBeDeducted) {
      for (const item of order.items) {
        const prod = store.products.find((p) => p.id === item.productId);
        if (prod) {
          prod.stock[item.size] = Math.max(0, prod.stock[item.size] - item.quantity);
          if (item.color && prod.colorStocks?.[item.color]) {
            prod.colorStocks[item.color][item.size] = Math.max(
              0,
              (prod.colorStocks[item.color][item.size] ?? 0) - item.quantity
            );
          }
        }
      }
    } else if (wasDeducted && !willBeDeducted) {
      for (const item of order.items) {
        const prod = store.products.find((p) => p.id === item.productId);
        if (prod) {
          prod.stock[item.size] = prod.stock[item.size] + item.quantity;
          if (item.color && prod.colorStocks?.[item.color]) {
            prod.colorStocks[item.color][item.size] =
              (prod.colorStocks[item.color][item.size] ?? 0) + item.quantity;
          }
        }
      }
    }

    order.status = status;
    writeStoreFile(store);
    res.json({ order, store: publicStorePayload(store) });
  });

  app.delete('/api/admin/orders', async (req, res) => {
    const decoded = await requireFirebaseAdmin(req, res);
    if (!decoded) return;
    const store = ensureStoreFile();
    const body = req.body as { orderIds?: string[] };
    if (Array.isArray(body?.orderIds) && body.orderIds.length > 0) {
      const removeSet = new Set(body.orderIds.map((id) => String(id)));
      store.orders = store.orders.filter((o) => !removeSet.has(o.id));
    } else {
      store.orders = [];
    }
    writeStoreFile(store);
    res.json({ ok: true, remaining: store.orders.length });
  });

  app.get('/api/ecotrack/status', async (req, res) => {
    try {
      const decoded = await requireFirebaseAdmin(req, res);
      if (!decoded) return;
      res.setHeader('Cache-Control', 'no-store');
      const status = await verifyEcoTrackConnection();
      res.json(status);
    } catch (err) {
      console.error('[express /api/ecotrack/status] Unhandled error:', err);
      res.status(500).json({
        configured: false,
        verified: false,
        baseUrl: 'https://world-express.ecotrack.dz',
        error: 'خطأ داخلي أثناء التحقق من World Express',
      });
    }
  });

  app.post('/api/ecotrack/create', async (req, res) => {
    try {
      const decoded = await requireFirebaseAdmin(req, res);
      if (!decoded) return;
      const body = req.body as CreateEcoTrackParcelInput | undefined;
      if (!body || typeof body !== 'object') {
        res.status(400).json({ ok: false, error: 'بيانات الطلب غير صالحة' });
        return;
      }
      const result = await createEcoTrackParcel(body);
      res.setHeader('Cache-Control', 'no-store');
      res.status(result.ok ? 200 : result.statusCode || 400).json(result);
    } catch (err) {
      console.error('[express /api/ecotrack/create] Unhandled error:', err);
      res.status(500).json({
        ok: false,
        statusCode: 500,
        error: 'خطأ داخلي أثناء إرسال الطلب إلى World Express',
      });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT || 3000);
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Bahi Boutique server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
