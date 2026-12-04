const DEFAULT_ECOTRACK_BASE_URL = 'https://world-express.ecotrack.dz';

export interface CreateEcoTrackParcelInput {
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

export interface EcoTrackStatusResult {
  configured: boolean;
  verified?: boolean;
  wilayasCount?: number;
  baseUrl: string;
  runtime?: 'vercel' | 'node';
  error?: string;
}

export interface EcoTrackCreateResult {
  ok: boolean;
  tracking?: string;
  validated?: boolean;
  resolvedCommune?: string;
  ecotrackStatus?: string;
  syncedAt?: string;
  error?: string;
  statusCode?: number;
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

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
let wilayasCache: { expiresAt: number; data: EcoTrackWilaya[] } | null = null;
const communesCache = new Map<number, { expiresAt: number; data: EcoTrackCommune[] }>();

export function resolveSafeEcoTrackBaseUrl(rawUrl?: string): string {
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
      console.warn('[ecotrackService] Rejected non-ecotrack base URL, falling back to default:', host);
      return DEFAULT_ECOTRACK_BASE_URL;
    }
    return `https://${host}`;
  } catch {
    console.warn('[ecotrackService] Malformed ECOTRACK_BASE_URL, falling back to default');
    return DEFAULT_ECOTRACK_BASE_URL;
  }
}

function readCleanEnv(...keys: string[]): string {
  for (const key of keys) {
    const raw = process.env[key];
    if (typeof raw === 'string' && raw.trim().length > 0) {
      return raw
        .trim()
        .replace(/^["']|["']$/g, '')
        .trim();
    }
  }
  const wantedLower = new Set(keys.map((k) => k.toLowerCase()));
  for (const [envKey, envVal] of Object.entries(process.env)) {
    if (
      wantedLower.has(envKey.toLowerCase()) &&
      typeof envVal === 'string' &&
      envVal.trim().length > 0
    ) {
      return envVal
        .trim()
        .replace(/^["']|["']$/g, '')
        .trim();
    }
  }
  return '';
}

function getEcoTrackToken(): string {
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

function getEcoTrackBaseUrl(): string {
  return resolveSafeEcoTrackBaseUrl(
    readCleanEnv(
      'ECOTRACK_BASE_URL',
      'ECOTRACK_URL',
      'ECOTRACK_API_URL',
      'WORLD_EXPRESS_BASE_URL',
      'WORLD_EXPRESS_URL'
    )
  );
}

function detectRuntime(): 'vercel' | 'node' {
  return process.env.VERCEL ? 'vercel' : 'node';
}

export function getEcoTrackServerStatus(): EcoTrackStatusResult {
  const baseUrl = getEcoTrackBaseUrl();
  const token = getEcoTrackToken();
  return {
    configured: Boolean(token),
    baseUrl,
    runtime: detectRuntime(),
  };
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

export async function verifyEcoTrackConnection(): Promise<EcoTrackStatusResult> {
  const baseUrl = getEcoTrackBaseUrl();
  const token = getEcoTrackToken();
  const runtime = detectRuntime();
  if (!token) {
    console.warn('[ecotrackService] verifyEcoTrackConnection: ECOTRACK_API_TOKEN is missing', {
      runtime,
    });
    return { configured: false, verified: false, baseUrl, runtime };
  }
  try {
    const wilayas = await getCachedEcoTrackWilayas(baseUrl, token);
    console.info('[ecotrackService] verifyEcoTrackConnection OK', {
      baseUrl,
      runtime,
      wilayasCount: wilayas.length,
    });
    return {
      configured: true,
      verified: wilayas.length > 0,
      wilayasCount: wilayas.length,
      baseUrl,
      runtime,
    };
  } catch (err) {
    console.error('[ecotrackService] verifyEcoTrackConnection failed:', {
      baseUrl,
      runtime,
      error: err instanceof Error ? err.message : String(err),
    });
    return {
      configured: true,
      verified: false,
      baseUrl,
      runtime,
      error: err instanceof Error ? err.message : 'تعذر التحقق من رمز World Express',
    };
  }
}

async function getCachedEcoTrackWilayas(
  baseUrl: string,
  token: string
): Promise<EcoTrackWilaya[]> {
  if (wilayasCache && Date.now() < wilayasCache.expiresAt) {
    return wilayasCache.data;
  }
  const url = `${baseUrl}/api/v1/get/wilayas`;
  const res = await fetchRawWithTimeout(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });
  if (!res.ok || !Array.isArray(res.json)) {
    console.error('[ecotrackService] get/wilayas failed', {
      url,
      status: res.status,
      snippet: res.rawTextSnippet,
    });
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
  const url = `${baseUrl}/api/v1/get/communes?wilaya_id=${wilayaId}`;
  const res = await fetchRawWithTimeout(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });
  if (!res.ok || !res.json) {
    console.warn('[ecotrackService] get/communes non-OK or empty', {
      url,
      wilayaId,
      status: res.status,
      snippet: res.rawTextSnippet,
    });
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
  let text = input
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .trim();

  for (const [pattern, replacement] of ARABIC_TERM_MAP) {
    text = text.replace(pattern, ` ${replacement} `);
  }

  let out = '';
  for (const ch of text) {
    if (ch in ARABIC_CHAR_MAP) {
      out += ARABIC_CHAR_MAP[ch];
    } else {
      out += ch;
    }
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

    // Fallback to wilaya center if similarity is very low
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

export async function createEcoTrackParcel(
  input: CreateEcoTrackParcelInput
): Promise<EcoTrackCreateResult> {
  const token = getEcoTrackToken();
  const baseUrl = getEcoTrackBaseUrl();

  if (!token) {
    console.error('[ecotrackService] createEcoTrackParcel: missing ECOTRACK_API_TOKEN');
    return {
      ok: false,
      statusCode: 503,
      error: 'مفتاح ربط World Express غير مضبوط في الخادم (ECOTRACK_API_TOKEN).',
    };
  }

  const reference = cleanText(input.reference, 64);
  const customerName = cleanText(input.customerName, 120);
  const customerPhone = cleanText(input.customerPhone, 32).replace(/[^\d+]/g, '');
  const wilayaNum = Math.round(Number(input.wilayaCode));
  const rawCommune = cleanText(input.commune, 100);
  const rawAddress = cleanText(input.address || rawCommune, 250) || rawCommune;
  const amount = Math.max(0, Math.round(Number(input.amount || 0)));
  const productSummary = cleanText(input.productSummary, 255) || 'ملابس رجالية';
  const quantity = Math.max(1, Math.min(500, Math.round(Number(input.quantity || 1))));
  const weightRaw = Number(input.weightKg ?? 1);
  const weightKg = Number.isFinite(weightRaw)
    ? Math.max(0.1, Math.min(100, Math.round(weightRaw * 10) / 10))
    : 1;
  const boutiqueName = cleanText(input.boutiqueName || 'Bahi Boutique', 100) || 'Bahi Boutique';
  const stopDesk: 0 | 1 = input.deliveryType === 'desk' ? 1 : 0;
  const fragile = input.fragile ? 1 : 0;
  const canOpen = input.canOpen ? 1 : 0;
  const remark = cleanText(input.remark || '', 300);

  if (!reference || !customerName || customerPhone.length < 8 || !rawCommune) {
    console.warn('[ecotrackService] Validation failed for parcel payload', {
      hasReference: Boolean(reference),
      hasCustomerName: Boolean(customerName),
      phoneLen: customerPhone.length,
      hasRawCommune: Boolean(rawCommune),
    });
    return {
      ok: false,
      statusCode: 400,
      error: 'بيانات الزبون أو الطلب غير مكتملة لإرسالها إلى World Express.',
    };
  }

  if (!Number.isInteger(wilayaNum) || wilayaNum < 1 || wilayaNum > 69) {
    console.warn('[ecotrackService] Invalid wilayaNum:', input.wilayaCode);
    return {
      ok: false,
      statusCode: 400,
      error: 'رقم الولاية غير صالح لنظام EcoTrack.',
    };
  }

  let resolvedCommune = rawCommune;
  try {
    const wilayas = await getCachedEcoTrackWilayas(baseUrl, token);
    const matchedWilaya = wilayas.find((w) => Number(w.wilaya_id) === wilayaNum);
    if (!matchedWilaya) {
      console.warn('[ecotrackService] Wilaya not supported by EcoTrack:', wilayaNum);
      return {
        ok: false,
        statusCode: 400,
        error: `الولاية رقم ${wilayaNum} غير مدعومة حالياً في شبكة World Express (EcoTrack).`,
      };
    }
    const communes = await getCachedEcoTrackCommunes(baseUrl, token, wilayaNum);
    const resolved = resolveBestCommune({
      rawCommune,
      communes,
      wilayaName: matchedWilaya.wilaya_name,
      stopDesk,
    });
    if (resolved.stopDeskMissingInWilaya) {
      console.warn('[ecotrackService] Stop desk missing in wilaya:', {
        wilayaNum,
        wilayaName: matchedWilaya.wilaya_name,
      });
      return {
        ok: false,
        statusCode: 400,
        error: `لا يوجد مكتب استلام (Stop Desk) لـ World Express في ولاية ${matchedWilaya.wilaya_name}؛ يرجى تعديل التوصيل للمنزل.`,
      };
    }
    resolvedCommune = resolved.communeNom;
  } catch (err) {
    console.warn('[ecotrackService] Directory resolution failed, falling back to rawCommune:', {
      wilayaNum,
      rawCommune,
      error: err instanceof Error ? err.message : String(err),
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
  console.info('[ecotrackService] Sending create/order request', {
    url: createUrl,
    reference,
    code_wilaya: wilayaNum,
    commune: resolvedCommune,
    stop_desk: stopDesk,
    montant: amount,
    quantite: quantity,
    poids: weightKg,
  });

  try {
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
      console.error('[ecotrackService] create/order rejected by World Express', {
        url: createUrl,
        httpStatus: createRes.status,
        reference,
        code_wilaya: wilayaNum,
        commune: resolvedCommune,
        stop_desk: stopDesk,
        responseJson: dataObj,
        rawTextSnippet: createRes.rawTextSnippet,
      });
      return {
        ok: false,
        statusCode: createRes.status >= 400 ? createRes.status : 502,
        error: extractEcoTrackErrorMessage(dataObj, createRes.status, createRes.rawTextSnippet),
      };
    }

    let validated = false;
    if (input.autoValidate) {
      try {
        const valUrl = `${baseUrl}/api/v1/validate/order`;
        const valRes = await fetchRawWithTimeout(valUrl, {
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
        } else {
          console.warn('[ecotrackService] validate/order did not confirm immediately', {
            tracking,
            httpStatus: valRes.status,
            snippet: valRes.rawTextSnippet,
          });
        }
      } catch (valErr) {
        console.warn('[ecotrackService] validate/order request failed (non-fatal):', {
          tracking,
          error: valErr instanceof Error ? valErr.message : String(valErr),
        });
      }
    }

    console.info('[ecotrackService] Parcel created successfully', {
      reference,
      tracking,
      validated,
      resolvedCommune,
    });

    return {
      ok: true,
      tracking,
      validated,
      resolvedCommune,
      ecotrackStatus: validated ? 'validated' : 'created',
      syncedAt: new Date().toISOString(),
    };
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    console.error('[ecotrackService] Network/fetch exception during create/order:', {
      url: createUrl,
      reference,
      isTimeout,
      error: err instanceof Error ? err.message : String(err),
    });
    return {
      ok: false,
      statusCode: 504,
      error: isTimeout
        ? 'انتهت مهلة الاتصال بمنصة World Express، يرجى المحاولة مرة أخرى.'
        : 'تعذر الوصول إلى منصة World Express حالياً.',
    };
  }
}
