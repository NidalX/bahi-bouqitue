import { createVerify } from 'node:crypto';
import { getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import fs from 'fs';
import path from 'path';

const DEFAULT_PROJECT_ID = 'the-airfoil-0drm3';
const DEFAULT_ECOTRACK_BASE_URL = 'https://world-express.ecotrack.dz';
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

interface FirebaseConfigFile {
  projectId?: string;
}

interface VerifiedAdminClaims {
  email?: string;
  email_verified?: boolean;
  admin?: boolean;
  role?: string;
  sub?: string;
  uid?: string;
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

function getAllowedAdminEmails(): Set<string> {
  const fromEnv = readCleanEnv('ADMIN_EMAILS')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return new Set(
    fromEnv.length > 0 ? fromEnv : ['mohnidal05@gmail.com', 'bahiisd798@gmail.com']
  );
}

function resolveProjectId(): string {
  const envId = readCleanEnv('FIREBASE_PROJECT_ID', 'VITE_FIREBASE_PROJECT_ID');
  if (envId) return envId;

  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as FirebaseConfigFile;
      if (parsed.projectId && parsed.projectId !== 'remixed-project-id') {
        return parsed.projectId;
      }
    }
  } catch {
    // Use default project ID
  }
  return DEFAULT_PROJECT_ID;
}

function getFirebaseAdminApp(): App {
  if (getApps().length > 0) {
    return getApp();
  }
  return initializeApp({ projectId: resolveProjectId() });
}

let certsCache: { expiresAt: number; certs: Record<string, string> } | null = null;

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

async function verifyFirebaseJwtWithGoogleCerts(
  token: string,
  projectId: string
): Promise<VerifiedAdminClaims> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Malformed JWT');

  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(decodeBase64Url(headerB64).toString('utf-8')) as {
    alg?: string;
    kid?: string;
  };
  const payload = JSON.parse(decodeBase64Url(payloadB64).toString('utf-8')) as VerifiedAdminClaims & {
    aud?: string;
    iss?: string;
    exp?: number;
    iat?: number;
  };

  if (header.alg !== 'RS256' || !header.kid) throw new Error('Unsupported JWT header');

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== projectId) throw new Error('Invalid aud');
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw new Error('Invalid issuer');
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
  if (!pem) throw new Error('Signing certificate not found');

  const verifier = createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  if (!verifier.verify(pem, decodeBase64Url(sigB64))) {
    throw new Error('Invalid JWT signature');
  }

  return payload;
}

function isDecodedAdmin(decoded: VerifiedAdminClaims): boolean {
  if (decoded.email_verified !== true) return false;
  const allowedEmails = getAllowedAdminEmails();
  if (decoded.email && allowedEmails.has(decoded.email.trim().toLowerCase())) {
    return true;
  }
  return decoded.admin === true || decoded.role === 'admin';
}

export async function verifyAdminAuthorization(
  authHeader: string | string[] | undefined
): Promise<
  { ok: true; decoded: VerifiedAdminClaims } | { ok: false; status: number; error: string }
> {
  const headerStr = Array.isArray(authHeader) ? authHeader[0] || '' : authHeader || '';
  if (!headerStr.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'يرجى تسجيل الدخول بحساب الإدارة' };
  }
  const idToken = headerStr.slice(7).trim();
  if (!idToken) {
    return { ok: false, status: 401, error: 'يرجى تسجيل الدخول بحساب الإدارة' };
  }

  let decoded: VerifiedAdminClaims | null = null;
  try {
    decoded = await getAuth(getFirebaseAdminApp()).verifyIdToken(idToken);
  } catch {
    try {
      decoded = await verifyFirebaseJwtWithGoogleCerts(idToken, resolveProjectId());
    } catch {
      decoded = null;
    }
  }

  if (!decoded) {
    return { ok: false, status: 401, error: 'انتهت صلاحية الجلسة، يرجى إعادة تسجيل الدخول' };
  }

  if (!isDecodedAdmin(decoded)) {
    return { ok: false, status: 403, error: 'هذا الحساب لا يملك صلاحيات الإدارة' };
  }

  return { ok: true, decoded };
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
  const raw =
    readCleanEnv(
      'ECOTRACK_BASE_URL',
      'ECOTRACK_URL',
      'ECOTRACK_API_URL',
      'WORLD_EXPRESS_BASE_URL',
      'WORLD_EXPRESS_URL'
    ) || DEFAULT_ECOTRACK_BASE_URL;
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    if (
      parsed.protocol !== 'https:' ||
      isBlockedPrivateHost(host) ||
      parsed.username ||
      parsed.password
    ) {
      return DEFAULT_ECOTRACK_BASE_URL;
    }
    return parsed.origin;
  } catch {
    return DEFAULT_ECOTRACK_BASE_URL;
  }
}

function getEcotrackToken(): string {
  return readCleanEnv(
    'ECOTRACK_API_TOKEN',
    'ECOTRACK_TOKEN',
    'ECOTRACK_API_KEY',
    'ECOTRACK_KEY',
    'WORLD_EXPRESS_API_TOKEN',
    'WORLD_EXPRESS_TOKEN',
    'WORLD_EXPRESS_API_KEY'
  );
}

export interface EcotrackCommuneEntry {
  name: string;
  arName?: string;
  hasStopDesk?: number;
}

interface EcotrackWilayaEntry {
  wilaya_id: number;
  wilaya_name: string;
}

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const COMMUNE_CACHE_TTL_MS = 30 * 60 * 1000;
let wilayasCache: { fetchedAt: number; items: EcotrackWilayaEntry[] } | null = null;
const communeCache = new Map<number, { fetchedAt: number; items: EcotrackCommuneEntry[] }>();

async function fetchWithTimeout(
  url: string,
  options: RequestInit,
  timeoutMs = 12000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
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
  [/برج\s*بوعريريج/g, 'bordj bou arreridj'],
  [/سيدي\s*بلعباس/g, 'sidi bel abbes'],
  [/أم\s*البواقي/g, 'oum el bouaghi'],
  [/سوق\s*أهراس/g, 'souk ahras'],
  [/وهران/g, 'oran'],
  [/قسنطينة/g, 'constantine'],
  [/عنابة/g, 'annaba'],
  [/بجاية/g, 'bejaia'],
  [/تيزي\s*وزو/g, 'tizi ouzou'],
  [/سطيف/g, 'setif'],
  [/باتنة/g, 'batna'],
  [/البليدة/g, 'blida'],
  [/الشلف/g, 'chlef'],
  [/بومرداس/g, 'boumerdes'],
  [/تلمسان/g, 'tlemcen'],
  [/المسيلة/g, 'msila'],
  [/الجلفة/g, 'djelfa'],
  [/سكيكدة/g, 'skikda'],
  [/بسكرة/g, 'biskra'],
  [/ورقلة/g, 'ouargla'],
  [/غرداية/g, 'ghardaia'],
  [/تيبازة/g, 'tipaza'],
  [/المدية/g, 'medea'],
  [/مستغانم/g, 'mostaganem'],
  [/البويرة/g, 'bouira'],
  [/جيجل/g, 'jijel'],
  [/ميلة/g, 'mila'],
  [/قالمة/g, 'guelma'],
  [/تيارت/g, 'tiaret'],
  [/الأغواط/g, 'laghouat'],
  [/الوادي/g, 'el oued'],
  [/تبسة/g, 'tebessa'],
  [/خنشلة/g, 'khenchela'],
  [/معسكر/g, 'mascara'],
  [/سعيدة/g, 'saida'],
  [/غليزان/g, 'relizane'],
  [/تمنراست/g, 'tamanrasset'],
  [/أدرار/g, 'adrar'],
  [/بشار/g, 'bechar'],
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

function normalizeText(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’`-]/g, ' ')
    .replace(/\s+/g, ' ');
}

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
      const hasStopDesk =
        rec.has_stop_desk !== undefined ? Number(rec.has_stop_desk) : undefined;
      if (name) {
        const entry: EcotrackCommuneEntry = { name, arName, hasStopDesk };
        allEntries.push(entry);
        if (rec.is_active === undefined || Number(rec.is_active) === 1 || rec.is_active === true) {
          activeEntries.push(entry);
        }
      }
    }
  }
  return activeEntries.length > 0 ? activeEntries : allEntries;
}

async function fetchWilayasFromEcotrack(
  baseUrl: string,
  token: string
): Promise<EcotrackWilayaEntry[]> {
  if (wilayasCache && Date.now() - wilayasCache.fetchedAt < CACHE_TTL_MS) {
    return wilayasCache.items;
  }
  const res = await fetchWithTimeout(
    `${baseUrl}/api/v1/get/wilayas?api_token=${encodeURIComponent(token)}`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    }
  );
  if (!res.ok) return [];
  const data: unknown = await res.json().catch(() => null);
  const rawList = Array.isArray(data)
    ? data
    : data && typeof data === 'object' && Array.isArray((data as Record<string, unknown>).data)
      ? ((data as Record<string, unknown>).data as unknown[])
      : [];
  const items: EcotrackWilayaEntry[] = rawList
    .filter((w): w is Record<string, unknown> => Boolean(w && typeof w === 'object'))
    .map((w) => ({
      wilaya_id: Number(w.wilaya_id ?? w.id ?? 0),
      wilaya_name: String(w.wilaya_name ?? w.nom ?? w.name ?? '').trim(),
    }))
    .filter((w) => Number.isFinite(w.wilaya_id) && w.wilaya_id > 0 && w.wilaya_name);

  if (items.length > 0) {
    wilayasCache = { fetchedAt: Date.now(), items };
  }
  return items;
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
    const res = await fetchWithTimeout(
      `${baseUrl}/api/v1/get/communes?api_token=${encodeURIComponent(token)}&wilaya_id=${encodeURIComponent(String(wilayaCodeNum))}`,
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

function resolveBestCommune(params: {
  target: string;
  entries: EcotrackCommuneEntry[];
  wilayaName?: string;
  stopDesk: 0 | 1;
}): {
  communeName: string | null;
  confident: boolean;
  stopDeskMissingInWilaya?: boolean;
} {
  const { target, entries, wilayaName, stopDesk } = params;
  if (entries.length === 0) {
    return { communeName: null, confident: false };
  }

  const normTarget = normalizeText(target);
  let best: EcotrackCommuneEntry | undefined = entries.find(
    (entry) =>
      normalizeText(entry.name) === normTarget ||
      (entry.arName && normalizeText(entry.arName) === normTarget) ||
      normalizeLatin(entry.name) === normalizeLatin(target)
  );
  let confident = Boolean(best);

  if (!best) {
    const queryLatin = transliterateArabicPlace(target);
    const queryTokens = new Set(queryLatin.split(' ').filter((t) => t.length >= 2));

    let bestScore = -1;
    for (const entry of entries) {
      const candNorm = normalizeLatin(entry.name);
      let score = diceSimilarity(queryLatin, candNorm);
      const candTokens = candNorm.split(' ').filter((t) => t.length >= 2);
      for (const tok of candTokens) {
        if (queryTokens.has(tok)) score += 0.15;
      }
      if (stopDesk === 1 && entry.hasStopDesk === 1) {
        score += 0.04;
      }
      if (score > bestScore) {
        bestScore = score;
        best = entry;
      }
    }

    if (bestScore >= 0.32) {
      confident = true;
    } else if (wilayaName) {
      const wilNorm = normalizeLatin(wilayaName);
      const wilMatch = entries.find((c) => normalizeLatin(c.name).includes(wilNorm));
      if (wilMatch && stopDesk === 1) {
        best = wilMatch;
      }
    }
  }

  if (stopDesk === 1) {
    if (best && (best.hasStopDesk === undefined || best.hasStopDesk === 1)) {
      return { communeName: best.name, confident: true };
    }
    const deskCommunes = entries.filter((c) => c.hasStopDesk === 1);
    const hasExplicitStopDeskInfo = entries.some((c) => c.hasStopDesk !== undefined);
    if (hasExplicitStopDeskInfo && deskCommunes.length === 0) {
      return {
        communeName: best?.name || null,
        confident: false,
        stopDeskMissingInWilaya: true,
      };
    }
    if (deskCommunes.length > 0) {
      const wilNorm = wilayaName ? normalizeLatin(wilayaName) : '';
      const preferredDesk =
        (wilNorm && deskCommunes.find((c) => normalizeLatin(c.name).includes(wilNorm))) ||
        deskCommunes[0];
      return { communeName: preferredDesk.name, confident: true };
    }
  }

  return {
    communeName: best?.name || null,
    confident,
  };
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
    if (rec.errors && typeof rec.errors === 'object') {
      const firstErr = Object.values(rec.errors as Record<string, unknown>).find((v) =>
        Array.isArray(v) ? v.length > 0 : typeof v === 'string' && v.trim().length > 0
      );
      if (Array.isArray(firstErr) && typeof firstErr[0] === 'string') {
        return firstErr[0].slice(0, 260);
      }
      if (typeof firstErr === 'string') {
        return firstErr.slice(0, 260);
      }
    }
    if (typeof rec.message === 'string' && rec.message.trim()) {
      return rec.message.trim().slice(0, 260);
    }
    if (typeof rec.error === 'string' && rec.error.trim()) {
      return rec.error.trim().slice(0, 260);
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

function normalizeAlgerianPhoneForEcotrack(raw: string): string {
  let digits = String(raw || '').trim().replace(/[^\d]/g, '');
  if (digits.startsWith('00213')) {
    digits = `0${digits.slice(5)}`;
  } else if (digits.startsWith('213') && digits.length >= 12) {
    digits = `0${digits.slice(3)}`;
  } else if (/^[567]\d{8}$/.test(digits)) {
    digits = `0${digits}`;
  }
  return digits.slice(0, 15);
}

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
    params.actionOverride || (params.method === 'GET' ? 'status' : body.action || 'status')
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
        valid: false,
        baseUrl,
        error:
          'لم يتم ضبط مفتاح ربط World Express (EcoTrack). أضف ECOTRACK_API_TOKEN في متغيرات البيئة على الخادم.',
      },
    };
  }

  if (action === 'verify') {
    try {
      const [verifyRes, wilayas] = await Promise.all([
        fetchWithTimeout(
          `${baseUrl}/api/v1/validate/token?api_token=${encodeURIComponent(token)}`,
          {
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: 'application/json',
            },
          }
        ).catch(() => null),
        fetchWilayasFromEcotrack(baseUrl, token).catch(() => [] as EcotrackWilayaEntry[]),
      ]);

      let parsed: Record<string, unknown> = {};
      if (verifyRes) {
        const text = await verifyRes.text().catch(() => '');
        try {
          parsed = JSON.parse(text.replace(/'/g, '"')) as Record<string, unknown>;
        } catch {
          parsed = {};
        }
      }

      const tokenValid =
        parsed.success === true || parsed.message === 'VALID_TOKEN' || wilayas.length > 0;

      return {
        status: tokenValid ? 200 : verifyRes?.status || 401,
        body: {
          configured: true,
          valid: tokenValid,
          wilayasCount: wilayas.length,
          baseUrl,
          message: String(
            parsed.message || (tokenValid ? 'VALID_TOKEN' : 'INVALID_TOKEN')
          ),
          ...(tokenValid ? {} : { error: 'مفتاح Ecotrack غير صالح أو منتهي الصلاحية' }),
        },
      };
    } catch {
      return {
        status: 502,
        body: {
          configured: true,
          valid: false,
          baseUrl,
          error: 'تعذر التحقق من الاتصال بخادم World Express (Ecotrack)',
        },
      };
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

    const customerName = String(rawOrder.customerName || '')
      .replace(/[\r\n\t]+/g, ' ')
      .trim()
      .slice(0, 120);
    const customerPhone = normalizeAlgerianPhoneForEcotrack(String(rawOrder.customerPhone || ''));
    const municipality = String(rawOrder.municipality || '')
      .replace(/[\r\n\t]+/g, ' ')
      .trim()
      .slice(0, 100);
    const reference = String(rawOrder.orderNumber || '')
      .replace(/[\r\n\t]+/g, ' ')
      .trim()
      .slice(0, 32);

    if (!customerName || customerPhone.length < 9 || !municipality || !reference) {
      return { status: 400, body: { error: 'تأكد من توفر الاسم، الهاتف، البلدية، ورقم الطلب' } };
    }

    const stopDesk: 0 | 1 = rawOrder.deliveryType === 'desk' ? 1 : 0;

    const [wilayas, communes] = await Promise.all([
      fetchWilayasFromEcotrack(baseUrl, token).catch(() => [] as EcotrackWilayaEntry[]),
      fetchCommunesForWilaya(baseUrl, token, wilayaNum),
    ]);

    const matchedWilaya = wilayas.find((w) => Number(w.wilaya_id) === wilayaNum);
    let matchedCommune = overrideCommune || municipality;

    if (!overrideCommune && communes.length > 0) {
      const resolved = resolveBestCommune({
        target: municipality,
        entries: communes,
        wilayaName: matchedWilaya?.wilaya_name || rawOrder.wilayaName,
        stopDesk,
      });

      if (resolved.stopDeskMissingInWilaya) {
        return {
          status: 400,
          body: {
            error: `لا يوجد مكتب استلام (Stop Desk) لـ World Express في ولاية ${
              matchedWilaya?.wilaya_name || rawOrder.wilayaName || wilayaNum
            }؛ يرجى تعديل التوصيل للمنزل.`,
          },
        };
      }

      if (resolved.communeName && resolved.confident) {
        matchedCommune = resolved.communeName;
      } else {
        return {
          status: 422,
          body: {
            error: 'اسم البلدية غير مطابق لقائمة Ecotrack — اختر البلدية المطابقة وأعد الإرسال',
            needsCommuneSelection: true,
            availableCommunes: communes.map((c) => c.name),
          },
        };
      }
    }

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
      adresse: cleanAddress.replace(/[\r\n\t]+/g, ' '),
      commune: matchedCommune,
      code_wilaya: wilayaNum,
      montant: Math.max(0, Math.round(Number(rawOrder.total || 0))),
      type: 1,
      stop_desk: stopDesk,
      fragile: 0,
      can_open: 0,
      produit: productSummary,
      quantite: Math.max(1, totalQty),
      poids: 1,
      boutique: 'Bahi Boutique',
      remarque: String(rawOrder.addressNote || '')
        .replace(/[\r\n\t]+/g, ' ')
        .trim()
        .slice(0, 200),
    };

    try {
      const apiRes = await fetchWithTimeout(`${baseUrl}/api/v1/create/order`, {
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
      let apiRes = await fetchWithTimeout(
        `${baseUrl}/api/v1/valid/order?api_token=${encodeURIComponent(token)}&tracking=${encodeURIComponent(tracking)}&ask_collection=${askCollection}`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json',
          },
        }
      );

      if (apiRes.status === 404 || apiRes.status === 405) {
        apiRes = await fetchWithTimeout(
          `${baseUrl}/api/v1/validate/order?api_token=${encodeURIComponent(token)}`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            body: JSON.stringify({ tracking }),
          }
        );
      }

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
      const apiRes = await fetchWithTimeout(
        `${baseUrl}/api/v1/delete/order?api_token=${encodeURIComponent(token)}&tracking=${encodeURIComponent(tracking)}`,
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
      const statusUrl =
        `${baseUrl}/api/v1/get/orders/status` +
        `?api_token=${encodeURIComponent(token)}` +
        `&trackings=${encodeURIComponent(tracking)}` +
        `&status=all`;

      const statusRes = await fetchWithTimeout(statusUrl, {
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

      const apiRes = await fetchWithTimeout(
        `${baseUrl}/api/v1/get/orders?api_token=${encodeURIComponent(token)}&tracking=${encodeURIComponent(tracking)}`,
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
      const apiRes = await fetchWithTimeout(
        `${baseUrl}/api/v1/get/order/label?api_token=${encodeURIComponent(token)}&tracking=${encodeURIComponent(tracking)}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/pdf, application/json',
          },
        },
        15000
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
