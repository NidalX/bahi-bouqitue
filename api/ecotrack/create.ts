import { createVerify } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

const DEFAULT_ECOTRACK_BASE_URL = 'https://world-express.ecotrack.dz';
const DEFAULT_FIREBASE_PROJECT_ID = 'the-airfoil-0drm3';
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

interface ServerlessRequest extends IncomingMessage {
  body?: unknown;
}

interface CreateEcoTrackParcelInput {
  reference: string;
  customerName: string;
  customerPhone: string;
  wilayaCode: string | number;
  commune: string;
  address: string;
  amount: number;
  productSummary: string;
  quantity: number;
  weightKg?: number;
  boutiqueName?: string;
  deliveryType: 'home' | 'desk';
  fragile?: boolean;
  canOpen?: boolean;
  remark?: string;
  autoValidate?: boolean;
}

interface EcoTrackWilaya {
  wilaya_id: number;
  wilaya_name: string;
}

interface EcoTrackCommune {
  nom: string;
  wilaya_id: number;
  code_postal?: string;
  has_stop_desk?: number;
  is_active?: number;
}

const ENV_ADMIN_EMAILS = (process.env.ADMIN_EMAILS || '')
  .split(',')
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);

const BOOTSTRAPPED_ADMIN_EMAILS = new Set(
  ENV_ADMIN_EMAILS.length > 0
    ? ENV_ADMIN_EMAILS
    : ['mohnidal05@gmail.com', 'bahiisd798@gmail.com']
);

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
let certsCache: { expiresAt: number; certs: Record<string, string> } | null = null;
let wilayasCache: { expiresAt: number; data: EcoTrackWilaya[] } | null = null;
const communesCache = new Map<number, { expiresAt: number; data: EcoTrackCommune[] }>();

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  if (res.headersSent) return;
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function readCleanEnv(...keys: string[]): string {
  for (const key of keys) {
    const raw = process.env[key];
    if (typeof raw === 'string' && raw.trim().length > 0) {
      return raw.trim().replace(/^["']|["']$/g, '').trim();
    }
  }
  const wantedLower = new Set(keys.map((k) => k.toLowerCase()));
  for (const [envKey, envVal] of Object.entries(process.env)) {
    if (
      wantedLower.has(envKey.toLowerCase()) &&
      typeof envVal === 'string' &&
      envVal.trim().length > 0
    ) {
      return envVal.trim().replace(/^["']|["']$/g, '').trim();
    }
  }
  return '';
}

function resolveProjectId(): string {
  return (
    readCleanEnv('FIREBASE_PROJECT_ID', 'VITE_FIREBASE_PROJECT_ID') ||
    DEFAULT_FIREBASE_PROJECT_ID
  );
}

function resolveSafeEcoTrackBaseUrl(rawUrl?: string): string {
  const candidate = (rawUrl || DEFAULT_ECOTRACK_BASE_URL).trim();
  if (!candidate) return DEFAULT_ECOTRACK_BASE_URL;
  try {
    const parsed = new URL(candidate);
    const host = parsed.hostname.toLowerCase();
    const isAllowedHost = host === 'ecotrack.dz' || host.endsWith('.ecotrack.dz');
    if (
      parsed.protocol !== 'https:' ||
      !isAllowedHost ||
      parsed.username ||
      parsed.password ||
      (parsed.port && parsed.port !== '443')
    ) {
      return DEFAULT_ECOTRACK_BASE_URL;
    }
    return `https://${host}`;
  } catch {
    return DEFAULT_ECOTRACK_BASE_URL;
  }
}

function decodeBase64Url(segment: string): Buffer {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

async function getGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  if (!forceRefresh && certsCache && Date.now() < certsCache.expiresAt) {
    return certsCache.certs;
  }
  const res = await fetch(GOOGLE_CERTS_URL);
  if (!res.ok) {
    throw new Error(`Failed to fetch Google public keys (HTTP ${res.status})`);
  }
  const cacheHeader = res.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheHeader);
  const ttlMs = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) * 1000 : 3600 * 1000;
  const certs = (await res.json()) as Record<string, string>;
  certsCache = { expiresAt: Date.now() + ttlMs, certs };
  return certs;
}

interface VerifiedJwtPayload {
  aud?: string;
  iss?: string;
  sub?: string;
  exp?: number;
  iat?: number;
  email?: string;
  email_verified?: boolean;
  admin?: boolean;
  role?: string;
}

async function verifyFirebaseJwt(token: string, projectId: string): Promise<VerifiedJwtPayload> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(decodeBase64Url(headerB64).toString('utf-8')) as {
    alg?: string;
    kid?: string;
  };
  const payload = JSON.parse(decodeBase64Url(payloadB64).toString('utf-8')) as VerifiedJwtPayload;

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported JWT header');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== projectId) {
    throw new Error(`Invalid aud (${payload.aud || 'none'})`);
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Invalid issuer');
  }
  if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) {
    throw new Error('Invalid sub');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec - 60) {
    throw new Error('Token expired');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 60) {
    throw new Error('Token iat in future');
  }

  let certs = await getGooglePublicCerts(false);
  let pem = certs[header.kid];
  if (!pem) {
    certs = await getGooglePublicCerts(true);
    pem = certs[header.kid];
  }
  if (!pem) {
    throw new Error('Signing certificate not found for kid');
  }

  const verifier = createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const isValid = verifier.verify(pem, decodeBase64Url(sigB64));
  if (!isValid) {
    throw new Error('Invalid JWT signature');
  }

  return payload;
}

function isAdminPayload(payload: VerifiedJwtPayload): boolean {
  if (payload.email_verified !== true) return false;
  if (payload.email && BOOTSTRAPPED_ADMIN_EMAILS.has(payload.email.trim().toLowerCase())) {
    return true;
  }
  return payload.admin === true || payload.role === 'admin';
}

async function readJsonBody<T>(req: ServerlessRequest): Promise<T | null> {
  if (req.body && typeof req.body === 'object') {
    return req.body as T;
  }
  if (typeof req.body === 'string' && req.body.trim()) {
    try {
      return JSON.parse(req.body) as T;
    } catch {
      return null;
    }
  }
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const text = Buffer.concat(chunks).toString('utf-8').trim();
    if (!text) return null;
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

function cleanText(value: unknown, maxLen: number): string {
  return String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function summarizeRawText(raw: string, maxLen = 280): string {
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function extractEcoTrackErrorMessage(
  data: Record<string, unknown> | null,
  fallbackStatus: number,
  rawTextSnippet = ''
): string {
  if (!data) {
    return rawTextSnippet
      ? `فشل الاتصال بخادم World Express (HTTP ${fallbackStatus}): ${rawTextSnippet}`
      : `فشل الاتصال بخادم World Express (HTTP ${fallbackStatus})`;
  }
  const directMsg =
    (typeof data.message === 'string' && data.message) ||
    (typeof data.error === 'string' && data.error) ||
    '';

  if (data.errors && typeof data.errors === 'object') {
    const firstErrList = Object.values(data.errors as Record<string, unknown>).find((v) =>
      Array.isArray(v) ? v.length > 0 : typeof v === 'string' && v.trim().length > 0
    );
    if (Array.isArray(firstErrList) && firstErrList[0]) {
      return String(firstErrList[0]).slice(0, 240);
    }
    if (typeof firstErrList === 'string') {
      return firstErrList.slice(0, 240);
    }
  }

  return directMsg
    ? directMsg.slice(0, 240)
    : `رفض خادم World Express الطلب (HTTP ${fallbackStatus})`;
}

async function fetchRawWithTimeout(
  url: string,
  options: RequestInit,
  timeoutMs = 12000
): Promise<{ status: number; ok: boolean; json: unknown; rawTextSnippet: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    const rawText = await res.text();
    let parsed: unknown = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = null;
      }
    }
    return {
      status: res.status,
      ok: res.ok,
      json: parsed,
      rawTextSnippet: rawText ? summarizeRawText(rawText, 320) : '',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function getCachedEcoTrackWilayas(
  baseUrl: string,
  token: string
): Promise<EcoTrackWilaya[]> {
  if (wilayasCache && Date.now() < wilayasCache.expiresAt) {
    return wilayasCache.data;
  }
  const url = `${baseUrl}/api/v1/get/wilayas?api_token=${encodeURIComponent(token)}`;
  const res = await fetchRawWithTimeout(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });
  if (!res.ok || !Array.isArray(res.json)) {
    throw new Error(`تعذر جلب قائمة الولايات من World Express (HTTP ${res.status})`);
  }
  const list = res.json as EcoTrackWilaya[];
  wilayasCache = {
    expiresAt: Date.now() + CACHE_TTL_MS,
    data: list,
  };
  return list;
}

async function getCachedEcoTrackCommunes(
  baseUrl: string,
  token: string,
  wilayaId: number
): Promise<EcoTrackCommune[]> {
  const cached = communesCache.get(wilayaId);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.data;
  }
  const url = `${baseUrl}/api/v1/get/communes?api_token=${encodeURIComponent(token)}&wilaya_id=${wilayaId}`;
  const res = await fetchRawWithTimeout(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });
  if (!res.ok || !res.json) {
    return [];
  }
  const list = Array.isArray(res.json)
    ? (res.json as EcoTrackCommune[])
    : (Object.values(res.json as Record<string, EcoTrackCommune>) as EcoTrackCommune[]);
  const activeOnly = list.filter((c) => c && typeof c.nom === 'string' && c.is_active !== 0);
  communesCache.set(wilayaId, {
    expiresAt: Date.now() + CACHE_TTL_MS,
    data: activeOnly,
  });
  return activeOnly;
}

const ARABIC_TERM_MAP: Array<[RegExp, string]> = [
  [/الجزائر\s*الوسطى/g, 'alger centre'],
  [/باب\s*الزوار/g, 'bab ezzouar'],
  [/باب\s*الوادي?/g, 'bab el oued'],
  [/الدار\s*البيضاء/g, 'dar el beida'],
  [/بئر\s*توتة/g, 'bir touta'],
  [/بئر\s*مراد\s*رايس/g, 'bir mourad rais'],
  [/بئر\s*خادم/g, 'birkhadem'],
  [/حسين\s*داي/g, 'hussein dey'],
  [/برج\s*البحري/g, 'bordj el bahri'],
  [/برج\s*الكيفان/g, 'bordj el kiffan'],
  [/وهران/g, 'oran'],
  [/قسنطينة/g, 'constantine'],
  [/عنابة/g, 'annaba'],
  [/بجاية/g, 'bejaia'],
  [/تيزي\s*وزو/g, 'tizi ouzou'],
  [/الوسطى/g, 'centre'],
  [/الشرقية/g, 'est'],
  [/الغربية/g, 'ouest'],
  [/الجديدة/g, 'djedida'],
  [/البيضاء/g, 'beida'],
  [/الحمراء/g, 'hamra'],
  [/أولاد/g, 'ouled'],
  [/بني/g, 'beni'],
  [/سيدي/g, 'sidi'],
  [/عين/g, 'ain'],
  [/وادي|واد/g, 'oued'],
  [/حاسي/g, 'hassi'],
  [/برج/g, 'bordj'],
  [/قصر/g, 'ksar'],
  [/دار/g, 'dar'],
  [/بئر/g, 'bir'],
  [/باب/g, 'bab'],
  [/ال/g, 'el '],
];

const ARABIC_CHAR_MAP: Record<string, string> = {
  أ: 'a',
  إ: 'i',
  آ: 'a',
  ا: 'a',
  ب: 'b',
  ت: 't',
  ث: 'th',
  ج: 'dj',
  ح: 'h',
  خ: 'kh',
  د: 'd',
  ذ: 'dh',
  ر: 'r',
  ز: 'z',
  س: 's',
  ش: 'ch',
  ص: 's',
  ض: 'd',
  ط: 't',
  ظ: 'z',
  ع: 'a',
  غ: 'gh',
  ف: 'f',
  ق: 'k',
  ك: 'k',
  ل: 'l',
  م: 'm',
  ن: 'n',
  ه: 'h',
  ة: 'a',
  و: 'ou',
  ي: 'i',
  ى: 'a',
  ئ: 'i',
  ؤ: 'ou',
  ء: '',
};

function normalizeLatin(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’-]/g, ' ')
    .replace(/\b(el|al)\b/g, 'el')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function transliterateArabicPlace(input: string): string {
  if (!/[\u0600-\u06FF]/.test(input)) {
    return normalizeLatin(input);
  }
  let text = input.replace(/[\u064B-\u065F\u0670]/g, '').trim();
  for (const [pattern, replacement] of ARABIC_TERM_MAP) {
    text = text.replace(pattern, ` ${replacement} `);
  }
  let out = '';
  for (const ch of text) {
    out += ch in ARABIC_CHAR_MAP ? ARABIC_CHAR_MAP[ch] : ch;
  }
  return normalizeLatin(out);
}

function diceSimilarity(a: string, b: string): number {
  const s1 = a.replace(/\s+/g, '');
  const s2 = b.replace(/\s+/g, '');
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  if (s1.length < 2 || s2.length < 2) return 0;

  const bigrams = new Map<string, number>();
  for (let i = 0; i < s1.length - 1; i++) {
    const bg = s1.slice(i, i + 2);
    bigrams.set(bg, (bigrams.get(bg) || 0) + 1);
  }

  let intersection = 0;
  for (let i = 0; i < s2.length - 1; i++) {
    const bg = s2.slice(i, i + 2);
    const count = bigrams.get(bg) || 0;
    if (count > 0) {
      bigrams.set(bg, count - 1);
      intersection++;
    }
  }
  return (2 * intersection) / (s1.length - 1 + (s2.length - 1));
}

function resolveBestCommune(params: {
  rawCommune: string;
  communes: EcoTrackCommune[];
  wilayaName?: string;
  stopDesk: 0 | 1;
}): { communeNom: string; stopDeskMissingInWilaya?: boolean } {
  const { rawCommune, communes, wilayaName, stopDesk } = params;
  if (communes.length === 0) {
    return { communeNom: rawCommune };
  }

  const exactMatch = communes.find(
    (c) => normalizeLatin(c.nom) === normalizeLatin(rawCommune)
  );
  let best = exactMatch;

  if (!best) {
    const queryLatin = transliterateArabicPlace(rawCommune);
    const queryTokens = new Set(queryLatin.split(' ').filter((t) => t.length >= 2));

    let bestScore = -1;
    for (const c of communes) {
      const candNorm = normalizeLatin(c.nom);
      let score = diceSimilarity(queryLatin, candNorm);
      const candTokens = candNorm.split(' ').filter((t) => t.length >= 2);
      for (const tok of candTokens) {
        if (queryTokens.has(tok)) score += 0.15;
      }
      if (stopDesk === 1 && c.has_stop_desk === 1) {
        score += 0.04;
      }
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }

    if (bestScore < 0.32 && wilayaName) {
      const wilNorm = normalizeLatin(wilayaName);
      const wilMatch = communes.find((c) => normalizeLatin(c.nom).includes(wilNorm));
      if (wilMatch) best = wilMatch;
    }
  }

  if (stopDesk === 1) {
    if (best && best.has_stop_desk === 1) {
      return { communeNom: best.nom };
    }
    const deskCommunes = communes.filter((c) => c.has_stop_desk === 1);
    if (deskCommunes.length === 0) {
      return { communeNom: best?.nom || rawCommune, stopDeskMissingInWilaya: true };
    }
    const wilNorm = wilayaName ? normalizeLatin(wilayaName) : '';
    const preferredDesk =
      (wilNorm && deskCommunes.find((c) => normalizeLatin(c.nom).includes(wilNorm))) ||
      deskCommunes[0];
    return { communeNom: preferredDesk.nom };
  }

  return { communeNom: best?.nom || communes[0].nom };
}

export default async function handler(req: ServerlessRequest, res: ServerResponse) {
  try {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
      return;
    }

    const authHeader = String(req.headers.authorization || '');
    if (!authHeader.startsWith('Bearer ')) {
      sendJson(res, 401, { ok: false, error: 'يرجى تسجيل الدخول بحساب الإدارة' });
      return;
    }
    const jwt = authHeader.slice(7).trim();
    if (!jwt) {
      sendJson(res, 401, { ok: false, error: 'يرجى تسجيل الدخول بحساب الإدارة' });
      return;
    }

    let decoded: VerifiedJwtPayload;
    try {
      decoded = await verifyFirebaseJwt(jwt, resolveProjectId());
    } catch (authErr) {
      console.error(
        '[api/ecotrack/create] Auth verification failed:',
        authErr instanceof Error ? authErr.message : String(authErr)
      );
      sendJson(res, 401, { ok: false, error: 'جلسة الإدارة منتهية أو غير صالحة' });
      return;
    }

    if (!isAdminPayload(decoded)) {
      sendJson(res, 403, { ok: false, error: 'هذا الحساب لا يملك صلاحيات الإدارة' });
      return;
    }

    const body = await readJsonBody<CreateEcoTrackParcelInput>(req);
    if (!body || typeof body !== 'object') {
      sendJson(res, 400, { ok: false, error: 'بيانات الطلب غير صالحة' });
      return;
    }

    const token = readCleanEnv(
      'ECOTRACK_API_TOKEN',
      'ECOTRACK_TOKEN',
      'ECOTRACK_API_KEY',
      'ECOTRACK_KEY',
      'WORLD_EXPRESS_API_TOKEN',
      'WORLD_EXPRESS_TOKEN',
      'WORLD_EXPRESS_API_KEY'
    );
    const baseUrl = resolveSafeEcoTrackBaseUrl(
      readCleanEnv(
        'ECOTRACK_BASE_URL',
        'ECOTRACK_URL',
        'ECOTRACK_API_URL',
        'WORLD_EXPRESS_BASE_URL',
        'WORLD_EXPRESS_URL'
      )
    );

    if (!token) {
      sendJson(res, 503, {
        ok: false,
        statusCode: 503,
        error: 'مفتاح ربط World Express غير مضبوط في الخادم (ECOTRACK_API_TOKEN).',
      });
      return;
    }

    const reference = cleanText(body.reference, 64);
    const customerName = cleanText(body.customerName, 120);
    let customerPhone = cleanText(body.customerPhone, 32).replace(/[^\d]/g, '');
    if (customerPhone.startsWith('00213')) {
      customerPhone = `0${customerPhone.slice(5)}`;
    } else if (customerPhone.startsWith('213') && customerPhone.length >= 12) {
      customerPhone = `0${customerPhone.slice(3)}`;
    } else if (/^[567]\d{8}$/.test(customerPhone)) {
      customerPhone = `0${customerPhone}`;
    }
    customerPhone = customerPhone.slice(0, 15);
    const wilayaNum = Math.round(Number(body.wilayaCode));
    const rawCommune = cleanText(body.commune, 100);
    const rawAddress = cleanText(body.address || rawCommune, 250) || rawCommune;
    const amount = Math.max(0, Math.round(Number(body.amount || 0)));
    const productSummary = cleanText(body.productSummary, 255) || 'ملابس رجالية';
    const quantity = Math.max(1, Math.min(500, Math.round(Number(body.quantity || 1))));
    const weightRaw = Number(body.weightKg ?? 1);
    const weightKg = Number.isFinite(weightRaw)
      ? Math.max(0.1, Math.min(100, Math.round(weightRaw * 10) / 10))
      : 1;
    const boutiqueName = cleanText(body.boutiqueName || 'Bahi Boutique', 100) || 'Bahi Boutique';
    const stopDesk: 0 | 1 = body.deliveryType === 'desk' ? 1 : 0;
    const fragile = body.fragile ? 1 : 0;
    const canOpen = body.canOpen ? 1 : 0;
    const remark = cleanText(body.remark || '', 300);

    if (!reference || !customerName || customerPhone.length < 9 || !rawCommune) {
      sendJson(res, 400, {
        ok: false,
        statusCode: 400,
        error: 'بيانات الزبون أو الطلب غير مكتملة لإرسالها إلى World Express.',
      });
      return;
    }

    if (!Number.isInteger(wilayaNum) || wilayaNum < 1 || wilayaNum > 69) {
      sendJson(res, 400, {
        ok: false,
        statusCode: 400,
        error: 'رقم الولاية غير صالح لنظام EcoTrack.',
      });
      return;
    }

    let resolvedCommune = rawCommune;
    try {
      const wilayas = await getCachedEcoTrackWilayas(baseUrl, token);
      const matchedWilaya = wilayas.find((w) => Number(w.wilaya_id) === wilayaNum);
      if (!matchedWilaya) {
        sendJson(res, 400, {
          ok: false,
          statusCode: 400,
          error: `الولاية رقم ${wilayaNum} غير مدعومة حالياً في شبكة World Express (EcoTrack).`,
        });
        return;
      }
      const communes = await getCachedEcoTrackCommunes(baseUrl, token, wilayaNum);
      const resolved = resolveBestCommune({
        rawCommune,
        communes,
        wilayaName: matchedWilaya.wilaya_name,
        stopDesk,
      });
      if (resolved.stopDeskMissingInWilaya) {
        sendJson(res, 400, {
          ok: false,
          statusCode: 400,
          error: `لا يوجد مكتب استلام (Stop Desk) لـ World Express في ولاية ${matchedWilaya.wilaya_name}؛ يرجى تعديل التوصيل للمنزل.`,
        });
        return;
      }
      resolvedCommune = resolved.communeNom;
    } catch (dirErr) {
      console.warn('[api/ecotrack/create] Directory resolution failed, continuing:', {
        wilayaNum,
        error: dirErr instanceof Error ? dirErr.message : String(dirErr),
      });
    }

    const fullAddress = rawAddress.includes(rawCommune)
      ? rawAddress
      : `${rawCommune} - ${rawAddress}`.slice(0, 300);

    const payload = {
      reference,
      nom_client: customerName,
      telephone: customerPhone,
      adresse: fullAddress,
      commune: resolvedCommune,
      code_wilaya: wilayaNum,
      montant: amount,
      remarque: remark,
      produit: productSummary,
      quantite: quantity,
      poids: weightKg,
      boutique: boutiqueName,
      type: 1,
      stop_desk: stopDesk,
      fragile,
      can_open: canOpen,
    };

    const createUrl = `${baseUrl}/api/v1/create/order`;
    console.info('[api/ecotrack/create] Sending order', {
      reference,
      code_wilaya: wilayaNum,
      commune: resolvedCommune,
      stop_desk: stopDesk,
      montant: amount,
    });

    const createRes = await fetchRawWithTimeout(createUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const dataObj =
      createRes.json && typeof createRes.json === 'object'
        ? (createRes.json as Record<string, unknown>)
        : null;

    const trackingRaw =
      dataObj?.tracking ??
      (dataObj?.data as Record<string, unknown> | undefined)?.tracking ??
      (dataObj?.order as Record<string, unknown> | undefined)?.tracking ??
      '';
    const tracking = cleanText(trackingRaw, 64);

    if (!createRes.ok || dataObj?.success === false || !tracking) {
      console.error('[api/ecotrack/create] World Express rejected parcel:', {
        httpStatus: createRes.status,
        reference,
        code_wilaya: wilayaNum,
        commune: resolvedCommune,
        responseJson: dataObj,
        rawTextSnippet: createRes.rawTextSnippet,
      });
      const errStatus = createRes.status >= 400 ? createRes.status : 502;
      sendJson(res, errStatus, {
        ok: false,
        statusCode: errStatus,
        error: extractEcoTrackErrorMessage(dataObj, createRes.status, createRes.rawTextSnippet),
      });
      return;
    }

    let validated = false;
    if (body.autoValidate) {
      try {
        const valRes = await fetchRawWithTimeout(`${baseUrl}/api/v1/validate/order`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ tracking }),
        });
        const valObj =
          valRes.json && typeof valRes.json === 'object'
            ? (valRes.json as Record<string, unknown>)
            : null;
        if (valRes.ok && valObj?.success !== false) {
          validated = true;
        }
      } catch {
        // Non-fatal: parcel was created
      }
    }

    sendJson(res, 200, {
      ok: true,
      tracking,
      validated,
      resolvedCommune,
      ecotrackStatus: validated ? 'validated' : 'created',
      syncedAt: new Date().toISOString(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[api/ecotrack/create] Unhandled error:', err);
    sendJson(res, 500, {
      ok: false,
      statusCode: 500,
      error: `خطأ داخلي في الخادم أثناء إرسال الطلب إلى World Express: ${message.slice(0, 180)}`,
    });
  }
}
