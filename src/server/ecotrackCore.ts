import { getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import fs from 'fs';
import path from 'path';

const DEFAULT_PROJECT_ID = 'the-airfoil-0drm3';
const DEFAULT_ECOTRACK_BASE_URL = 'https://world-express.ecotrack.dz';
const BOOTSTRAPPED_ADMIN_EMAILS = new Set([
  'mohnidal05@gmail.com',
  'bahiisd798@gmail.com',
]);

interface FirebaseConfigFile {
  projectId?: string;
}

function getFirebaseAdminApp(): App {
  if (getApps().length > 0) {
    return getApp();
  }
  let projectId = DEFAULT_PROJECT_ID;
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as FirebaseConfigFile;
      if (parsed.projectId && parsed.projectId !== 'remixed-project-id') {
        projectId = parsed.projectId;
      }
    }
  } catch {
    // Use default project ID
  }
  return initializeApp({ projectId });
}

function isDecodedAdmin(decoded: DecodedIdToken): boolean {
  if (!decoded.email_verified) return false;
  if (decoded.email && BOOTSTRAPPED_ADMIN_EMAILS.has(decoded.email.trim().toLowerCase())) {
    return true;
  }
  return decoded.admin === true || decoded.role === 'admin';
}

export async function verifyAdminAuthorization(
  authHeader: string | string[] | undefined
): Promise<{ ok: true; decoded: DecodedIdToken } | { ok: false; status: number; error: string }> {
  const headerStr = Array.isArray(authHeader) ? authHeader[0] || '' : authHeader || '';
  if (!headerStr.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'يرجى تسجيل الدخول بحساب الإدارة' };
  }
  const idToken = headerStr.slice(7).trim();
  if (!idToken) {
    return { ok: false, status: 401, error: 'يرجى تسجيل الدخول بحساب الإدارة' };
  }
  try {
    const decoded = await getAuth(getFirebaseAdminApp()).verifyIdToken(idToken);
    if (!isDecodedAdmin(decoded)) {
      return { ok: false, status: 403, error: 'هذا الحساب لا يملك صلاحيات الإدارة' };
    }
    return { ok: true, decoded };
  } catch {
    return { ok: false, status: 401, error: 'انتهت صلاحية الجلسة، يرجى إعادة تسجيل الدخول' };
  }
}

function isBlockedPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.startsWith('127.') ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    host === '169.254.169.254'
  ) {
    return true;
  }
  const match172 = /^172\.(\d+)\./.exec(host);
  if (match172) {
    const second = Number(match172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

export function resolveEcotrackBaseUrl(): string {
  const raw = (process.env.ECOTRACK_BASE_URL || DEFAULT_ECOTRACK_BASE_URL).trim();
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' || isBlockedPrivateHost(parsed.hostname)) {
      return DEFAULT_ECOTRACK_BASE_URL;
    }
    return parsed.origin;
  } catch {
    return DEFAULT_ECOTRACK_BASE_URL;
  }
}

function getEcotrackToken(): string {
  return (process.env.ECOTRACK_API_TOKEN || '').trim();
}

export interface EcotrackCommuneEntry {
  name: string;
  arName?: string;
}

const communeCache = new Map<number, { fetchedAt: number; items: EcotrackCommuneEntry[] }>();
const COMMUNE_CACHE_TTL_MS = 10 * 60 * 1000;

function normalizeText(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’`-]/g, ' ')
    .replace(/\s+/g, ' ');
}

const ECOTRACK_STATUS_AR: Record<string, string> = {
  prete_a_expedier: 'جاهز للشحن (Prêt à expédier)',
  en_ramassage: 'قيد الاستلام (En ramassage)',
  en_preparation_stock: 'قيد التحضير في المخزن',
  vers_hub: 'متجه إلى المركز (Vers hub)',
  en_hub: 'في المركز (En hub)',
  vers_wilaya: 'في الطريق للولاية (Vers wilaya)',
  en_preparation: 'قيد التحضير (En préparation)',
  en_livraison: 'قيد التوصيل مع الموزع (En livraison)',
  suspendu: 'معلق (Suspendu)',
  livre_non_encaisse: 'تم التسليم (غير محصّل بعد)',
  encaisse_non_paye: 'تم التسليم والتحصيل',
  paiements_prets: 'تم التسليم — الدفع جاهز',
  paye_et_archive: 'تم التسليم والدفع (مؤرشف)',
  retour_chez_livreur: 'مرتجع عند الموزع',
  retour_transit_entrepot: 'مرتجع قيد العودة للمخزن',
  retour_en_traitement: 'مرتجع قيد المعالجة',
  retour_recu: 'تم استلام المرتجع',
  retour_archive: 'مرتجع (مؤرشف)',
  annule: 'ملغى (Annulé)',
};

function formatEcotrackStatusLabel(rawStatus: string): string {
  const clean = rawStatus.trim();
  return ECOTRACK_STATUS_AR[clean] || clean || 'قيد المعالجة';
}

function parseCommuneListPayload(payload: unknown): EcotrackCommuneEntry[] {
  let list: unknown[] = [];
  if (Array.isArray(payload)) {
    list = payload;
  } else if (payload && typeof payload === 'object') {
    const rec = payload as Record<string, unknown>;
    if (Array.isArray(rec.data)) {
      list = rec.data;
    } else if (Array.isArray(rec.communes)) {
      list = rec.communes;
    } else {
      list = Object.values(rec);
    }
  }

  const activeEntries: EcotrackCommuneEntry[] = [];
  const allEntries: EcotrackCommuneEntry[] = [];
  for (const item of list) {
    if (typeof item === 'string') {
      const clean = item.trim();
      if (clean) {
        activeEntries.push({ name: clean });
        allEntries.push({ name: clean });
      }
      continue;
    }
    if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      const rawName = rec.nom ?? rec.commune ?? rec.name ?? rec.fr_name ?? '';
      const rawAr = rec.nom_ar ?? rec.ar_name ?? rec.name_ar ?? '';
      const name = String(rawName || rawAr || '').trim();
      const arName = String(rawAr || '').trim() || undefined;
      if (name) {
        const entry = { name, arName };
        allEntries.push(entry);
        if (rec.is_active === undefined || Number(rec.is_active) === 1 || rec.is_active === true) {
          activeEntries.push(entry);
        }
      }
    }
  }
  return activeEntries.length > 0 ? activeEntries : allEntries;
}

async function fetchCommunesForWilaya(
  baseUrl: string,
  token: string,
  wilayaCodeNum: number
): Promise<EcotrackCommuneEntry[]> {
  const cached = communeCache.get(wilayaCodeNum);
  if (cached && Date.now() - cached.fetchedAt < COMMUNE_CACHE_TTL_MS) {
    return cached.items;
  }
  try {
    const res = await fetch(
      `${baseUrl}/api/v1/get/communes?wilaya_id=${encodeURIComponent(String(wilayaCodeNum))}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      }
    );
    if (!res.ok) return [];
    const data: unknown = await res.json();
    const entries = parseCommuneListPayload(data);
    if (entries.length > 0) {
      communeCache.set(wilayaCodeNum, { fetchedAt: Date.now(), items: entries });
    }
    return entries;
  } catch {
    return [];
  }
}

function matchCommuneName(
  target: string,
  entries: EcotrackCommuneEntry[]
): string | null {
  const normTarget = normalizeText(target);
  if (!normTarget) return null;

  for (const entry of entries) {
    if (normalizeText(entry.name) === normTarget) return entry.name;
    if (entry.arName && normalizeText(entry.arName) === normTarget) return entry.name;
  }
  return null;
}

function extractTrackingCode(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return '';
  const rec = payload as Record<string, unknown>;
  const candidates = [
    rec.tracking,
    rec.tracking_code,
    rec.code_tracking,
    (rec.data as Record<string, unknown> | undefined)?.tracking,
    (rec.colis as Record<string, unknown> | undefined)?.tracking,
    (rec.order as Record<string, unknown> | undefined)?.tracking,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim().length > 0) {
      return c.trim().slice(0, 64);
    }
  }
  return '';
}

function extractErrorMessage(payload: unknown, fallback: string): string {
  if (!payload) return fallback;
  if (typeof payload === 'string') return payload.slice(0, 260) || fallback;
  if (typeof payload === 'object') {
    const rec = payload as Record<string, unknown>;
    if (typeof rec.message === 'string' && rec.message.trim()) {
      return rec.message.trim().slice(0, 260);
    }
    if (typeof rec.error === 'string' && rec.error.trim()) {
      return rec.error.trim().slice(0, 260);
    }
    if (rec.errors && typeof rec.errors === 'object') {
      const firstErr = Object.values(rec.errors as Record<string, unknown>)[0];
      if (Array.isArray(firstErr) && typeof firstErr[0] === 'string') {
        return firstErr[0].slice(0, 260);
      }
      if (typeof firstErr === 'string') {
        return firstErr.slice(0, 260);
      }
    }
  }
  return fallback;
}

export interface EcotrackOrderPayload {
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  wilayaCode: string;
  wilayaName?: string;
  municipality: string;
  deliveryType: 'home' | 'desk';
  addressNote?: string;
  total: number;
  items: Array<{
    productName: string;
    size: string;
    color?: string;
    quantity: number;
  }>;
}

export interface EcotrackHandlerResult {
  status: number;
  body: Record<string, unknown>;
}

const VALID_TRACKING_RE = /^[a-zA-Z0-9_-]{3,64}$/;

export async function processEcotrackAction(params: {
  method: string;
  authHeader: string | string[] | undefined;
  body?: Record<string, unknown>;
  actionOverride?: string;
}): Promise<EcotrackHandlerResult> {
  const authResult = await verifyAdminAuthorization(params.authHeader);
  if (authResult.ok === false) {
    return { status: authResult.status, body: { error: authResult.error } };
  }

  const baseUrl = resolveEcotrackBaseUrl();
  const token = getEcotrackToken();
  const body = params.body || {};
  const action = String(
    params.actionOverride ||
      (params.method === 'GET' ? 'status' : body.action || 'status')
  ).trim();

  if (action === 'status') {
    return {
      status: 200,
      body: {
        configured: Boolean(token),
        baseUrl,
      },
    };
  }

  if (!token) {
    return {
      status: 503,
      body: {
        configured: false,
        error:
          'لم يتم ضبط مفتاح ربط Ecotrack بعد. أضف ECOTRACK_API_TOKEN في إعدادات البيئة (Vercel Environment Variables أو Secrets).',
      },
    };
  }

  if (action === 'verify') {
    try {
      const verifyRes = await fetch(
        `${baseUrl}/api/v1/validate/token?api_token=${encodeURIComponent(token)}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json',
          },
        }
      );
      const text = await verifyRes.text();
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(text.replace(/'/g, '"')) as Record<string, unknown>;
      } catch {
        parsed = {};
      }
      const valid = parsed.success === true || parsed.message === 'VALID_TOKEN';
      return {
        status: verifyRes.ok ? 200 : verifyRes.status,
        body: {
          configured: true,
          valid,
          message: String(parsed.message || (valid ? 'VALID_TOKEN' : 'INVALID_TOKEN')),
        },
      };
    } catch {
      return { status: 502, body: { error: 'تعذر التحقق من التوكن مع خادم Ecotrack' } };
    }
  }

  if (action === 'communes') {
    const wilayaNum = Number(String(body.wilayaCode || '').replace(/\D/g, ''));
    if (!Number.isInteger(wilayaNum) || wilayaNum < 1 || wilayaNum > 69) {
      return { status: 400, body: { error: 'رمز الولاية غير صالح' } };
    }
    const communes = await fetchCommunesForWilaya(baseUrl, token, wilayaNum);
    return {
      status: 200,
      body: {
        wilayaCode: wilayaNum,
        communes: communes.map((c) => c.name),
      },
    };
  }

  if (action === 'create') {
    const rawOrder = body.order as Partial<EcotrackOrderPayload> | undefined;
    const overrideCommune =
      typeof body.overrideCommune === 'string' ? body.overrideCommune.trim().slice(0, 100) : '';

    if (!rawOrder || typeof rawOrder !== 'object') {
      return { status: 400, body: { error: 'بيانات الطلب غير مكتملة' } };
    }

    const wilayaNum = Number(String(rawOrder.wilayaCode || '').replace(/\D/g, ''));
    if (!Number.isInteger(wilayaNum) || wilayaNum < 1 || wilayaNum > 69) {
      return { status: 400, body: { error: 'رمز الولاية غير صالح للإرسال إلى Ecotrack' } };
    }

    const customerName = String(rawOrder.customerName || '').trim().slice(0, 120);
    const customerPhone = String(rawOrder.customerPhone || '').trim().slice(0, 32);
    const municipality = String(rawOrder.municipality || '').trim().slice(0, 100);
    const reference = String(rawOrder.orderNumber || '').trim().slice(0, 32);

    if (!customerName || !customerPhone || !municipality || !reference) {
      return { status: 400, body: { error: 'تأكد من توفر الاسم، الهاتف، البلدية، ورقم الطلب' } };
    }

    const communes = await fetchCommunesForWilaya(baseUrl, token, wilayaNum);
    const matchedCommune =
      overrideCommune ||
      matchCommuneName(municipality, communes) ||
      municipality;

    const noteParts = [
      rawOrder.municipality && matchedCommune !== rawOrder.municipality
        ? `البلدية: ${rawOrder.municipality}`
        : '',
      String(rawOrder.addressNote || '').trim(),
    ].filter(Boolean);

    const cleanAddress = noteParts.join(' - ').slice(0, 250) || matchedCommune;

    const itemsArr = Array.isArray(rawOrder.items) ? rawOrder.items : [];
    const totalQty = itemsArr.reduce(
      (sum, it) => sum + Math.max(1, Math.round(Number(it?.quantity || 1))),
      0
    );
    const productSummary =
      itemsArr
        .slice(0, 10)
        .map((it) => {
          const name = String(it?.productName || 'منتج').trim();
          const size = String(it?.size || '').trim();
          const color = it?.color ? ` ${String(it.color).trim()}` : '';
          const qty = Math.max(1, Math.round(Number(it?.quantity || 1)));
          return `${name} (${size}${color}) x${qty}`;
        })
        .join(' + ')
        .slice(0, 250) || 'ملابس رجالية - باهي بوتيك';

    const payload = {
      reference,
      nom_client: customerName,
      telephone: customerPhone,
      adresse: cleanAddress,
      commune: matchedCommune,
      code_wilaya: wilayaNum,
      montant: Math.max(0, Math.round(Number(rawOrder.total || 0))),
      type: 1,
      stop_desk: rawOrder.deliveryType === 'desk' ? 1 : 0,
      produit: productSummary,
      quantite: Math.max(1, totalQty),
      boutique: 'Bahi Boutique',
      remarque: String(rawOrder.addressNote || '').trim().slice(0, 200),
    };

    try {
      const apiRes = await fetch(`${baseUrl}/api/v1/create/order`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(payload),
      });

      const rawText = await apiRes.text();
      let parsed: unknown = null;
      try {
        parsed = rawText ? JSON.parse(rawText) : null;
      } catch {
        parsed = rawText;
      }

      const tracking = extractTrackingCode(parsed);
      const isFailure =
        !apiRes.ok ||
        (parsed &&
          typeof parsed === 'object' &&
          (parsed as Record<string, unknown>).success === false &&
          !tracking);

      if (isFailure || !tracking) {
        const msg = extractErrorMessage(parsed, `فشل إنشاء الطرد في Ecotrack (${apiRes.status})`);
        const errorsObj =
          parsed && typeof parsed === 'object'
            ? ((parsed as Record<string, unknown>).errors as Record<string, unknown> | undefined)
            : undefined;
        const hasCommuneFieldErr = Boolean(errorsObj && 'commune' in errorsObj);
        const isCommuneMismatch =
          !overrideCommune &&
          communes.length > 0 &&
          (hasCommuneFieldErr || /commune|البلدية|invalid|mal écrite/i.test(msg));

        if (isCommuneMismatch) {
          return {
            status: 422,
            body: {
              error: 'اسم البلدية غير مطابق لقائمة Ecotrack — اختر البلدية المطابقة وأعد الإرسال',
              needsCommuneSelection: true,
              availableCommunes: communes.map((c) => c.name),
            },
          };
        }

        return {
          status: apiRes.ok ? 422 : apiRes.status,
          body: { error: msg },
        };
      }

      return {
        status: 200,
        body: {
          ok: true,
          tracking,
          ecotrackStatus: formatEcotrackStatusLabel('en_preparation'),
          commune: matchedCommune,
        },
      };
    } catch {
      return {
        status: 502,
        body: { error: 'تعذر الاتصال بخادم Ecotrack، يرجى المحاولة بعد قليل' },
      };
    }
  }

  if (action === 'validate') {
    const tracking = String(body.tracking || '').trim();
    if (!VALID_TRACKING_RE.test(tracking)) {
      return { status: 400, body: { error: 'رقم التتبع غير صالح' } };
    }
    const askCollection = body.askCollection === false ? 0 : 1;

    try {
      const apiRes = await fetch(
        `${baseUrl}/api/v1/valid/order?tracking=${encodeURIComponent(tracking)}&ask_collection=${askCollection}`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json',
          },
        }
      );
      const data = (await apiRes.json().catch(() => null)) as Record<string, unknown> | null;
      if (!apiRes.ok || data?.success === false) {
        return {
          status: apiRes.ok ? 422 : apiRes.status,
          body: { error: extractErrorMessage(data, 'تعذر تأكيد شحن الطرد في Ecotrack') },
        };
      }
      return {
        status: 200,
        body: {
          ok: true,
          tracking,
          ecotrackStatus: formatEcotrackStatusLabel('prete_a_expedier'),
        },
      };
    } catch {
      return { status: 502, body: { error: 'تعذر الاتصال بخادم Ecotrack' } };
    }
  }

  if (action === 'delete') {
    const tracking = String(body.tracking || '').trim();
    if (!VALID_TRACKING_RE.test(tracking)) {
      return { status: 400, body: { error: 'رقم التتبع غير صالح' } };
    }
    try {
      const apiRes = await fetch(
        `${baseUrl}/api/v1/delete/order?tracking=${encodeURIComponent(tracking)}`,
        {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json',
          },
        }
      );
      const data = (await apiRes.json().catch(() => null)) as Record<string, unknown> | null;
      if (!apiRes.ok || data?.success === false) {
        return {
          status: apiRes.ok ? 422 : apiRes.status,
          body: { error: extractErrorMessage(data, 'تعذر حذف الطرد من Ecotrack') },
        };
      }
      return { status: 200, body: { ok: true, tracking } };
    } catch {
      return { status: 502, body: { error: 'تعذر الاتصال بخادم Ecotrack' } };
    }
  }

  if (action === 'track') {
    const tracking = String(body.tracking || '').trim();
    if (!VALID_TRACKING_RE.test(tracking)) {
      return { status: 400, body: { error: 'رقم التتبع غير صالح' } };
    }

    try {
      // Primary: /api/v1/get/orders/status (returns active & archived parcels + latest activity)
      const statusUrl =
        `${baseUrl}/api/v1/get/orders/status` +
        `?api_token=${encodeURIComponent(token)}` +
        `&trackings=${encodeURIComponent(tracking)}` +
        `&status=all`;

      const statusRes = await fetch(statusUrl, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });
      const statusData = (await statusRes.json().catch(() => null)) as Record<string, unknown> | null;
      const byTracking = statusData?.data as Record<string, Record<string, unknown>> | undefined;
      const trackedEntry = byTracking?.[tracking];

      if (statusRes.ok && trackedEntry && typeof trackedEntry.status === 'string') {
        return {
          status: 200,
          body: {
            ok: true,
            tracking,
            ecotrackStatus: formatEcotrackStatusLabel(trackedEntry.status),
          },
        };
      }

      // Fallback: /api/v1/get/orders?tracking=
      const apiRes = await fetch(
        `${baseUrl}/api/v1/get/orders?tracking=${encodeURIComponent(tracking)}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json',
          },
        }
      );

      const data = (await apiRes.json().catch(() => null)) as Record<string, unknown> | null;
      if (!apiRes.ok || !data) {
        return {
          status: apiRes.status || 502,
          body: { error: extractErrorMessage(data, 'تعذر جلب حالة الطرد من Ecotrack') },
        };
      }

      const list = Array.isArray(data.data)
        ? data.data
        : Array.isArray(data.orders)
          ? data.orders
          : Array.isArray(data)
            ? data
            : [data];
      const first = (list[0] || data) as Record<string, unknown>;
      const rawStatus =
        first.status ??
        first.etat ??
        first.state ??
        first.last_status ??
        first.activity ??
        'en_preparation';

      return {
        status: 200,
        body: {
          ok: true,
          tracking,
          ecotrackStatus: formatEcotrackStatusLabel(String(rawStatus)),
        },
      };
    } catch {
      return {
        status: 502,
        body: { error: 'تعذر الاتصال بخادم Ecotrack لتحديث التتبع' },
      };
    }
  }

  if (action === 'label') {
    const tracking = String(body.tracking || '').trim();
    if (!VALID_TRACKING_RE.test(tracking)) {
      return { status: 400, body: { error: 'رقم التتبع غير صالح' } };
    }

    try {
      const apiRes = await fetch(
        `${baseUrl}/api/v1/get/order/label?tracking=${encodeURIComponent(tracking)}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/pdf, application/json',
          },
        }
      );

      if (!apiRes.ok) {
        const errPayload = await apiRes.json().catch(() => null);
        return {
          status: apiRes.status,
          body: { error: extractErrorMessage(errPayload, 'تعذر تحميل البوليصة من Ecotrack') },
        };
      }

      const contentType = apiRes.headers.get('content-type') || 'application/pdf';
      if (contentType.includes('application/json')) {
        const json = (await apiRes.json()) as Record<string, unknown>;
        const labelUrl = typeof json.url === 'string' ? json.url : '';
        if (labelUrl && /^https:\/\//i.test(labelUrl)) {
          return {
            status: 200,
            body: {
              ok: true,
              downloadUrl: labelUrl,
              filename: `bordereau-${tracking}.pdf`,
            },
          };
        }
        return {
          status: 422,
          body: { error: extractErrorMessage(json, 'البوليصة غير متوفرة حالياً لهذا الطرد') },
        };
      }

      const buf = Buffer.from(await apiRes.arrayBuffer());
      return {
        status: 200,
        body: {
          ok: true,
          contentType,
          base64: buf.toString('base64'),
          filename: `bordereau-${tracking}.pdf`,
        },
      };
    } catch {
      return {
        status: 502,
        body: { error: 'تعذر تحميل البوليصة من Ecotrack' },
      };
    }
  }

  return { status: 400, body: { error: 'إجراء Ecotrack غير معروف' } };
}
