import { createVerify } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

const DEFAULT_ECOTRACK_BASE_URL = 'https://world-express.ecotrack.dz';
const DEFAULT_FIREBASE_PROJECT_ID = 'the-airfoil-0drm3';
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const ENV_ADMIN_EMAILS = (process.env.ADMIN_EMAILS || '')
  .split(',')
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);

const BOOTSTRAPPED_ADMIN_EMAILS = new Set(
  ENV_ADMIN_EMAILS.length > 0
    ? ENV_ADMIN_EMAILS
    : ['mohnidal05@gmail.com', 'bahiisd798@gmail.com']
);

let certsCache: { expiresAt: number; certs: Record<string, string> } | null = null;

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
  auth_time?: number;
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

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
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
        '[api/ecotrack/status] Auth verification failed:',
        authErr instanceof Error ? authErr.message : String(authErr)
      );
      sendJson(res, 401, { ok: false, error: 'جلسة الإدارة منتهية أو غير صالحة' });
      return;
    }

    if (!isAdminPayload(decoded)) {
      sendJson(res, 403, { ok: false, error: 'هذا الحساب لا يملك صلاحيات الإدارة' });
      return;
    }

    const baseUrl = resolveSafeEcoTrackBaseUrl(
      readCleanEnv(
        'ECOTRACK_BASE_URL',
        'ECOTRACK_URL',
        'ECOTRACK_API_URL',
        'WORLD_EXPRESS_BASE_URL',
        'WORLD_EXPRESS_URL'
      )
    );
    const token = readCleanEnv(
      'ECOTRACK_API_TOKEN',
      'ECOTRACK_TOKEN',
      'ECOTRACK_API_KEY',
      'ECOTRACK_KEY',
      'WORLD_EXPRESS_API_TOKEN',
      'WORLD_EXPRESS_TOKEN',
      'WORLD_EXPRESS_API_KEY'
    );

    if (!token) {
      console.warn('[api/ecotrack/status] ECOTRACK_API_TOKEN is missing in env');
      sendJson(res, 200, {
        configured: false,
        verified: false,
        baseUrl,
        runtime: process.env.VERCEL ? 'vercel' : 'node',
      });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const upstream = await fetch(
        `${baseUrl}/api/v1/get/wilayas?api_token=${encodeURIComponent(token)}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json',
          },
          signal: controller.signal,
        }
      );
      const rawText = await upstream.text();
      let json: unknown = null;
      try {
        json = rawText ? JSON.parse(rawText) : null;
      } catch {
        json = null;
      }

      if (!upstream.ok || !Array.isArray(json)) {
        const snippet = rawText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
        console.error('[api/ecotrack/status] EcoTrack get/wilayas failed:', {
          status: upstream.status,
          snippet,
        });
        sendJson(res, 200, {
          configured: true,
          verified: false,
          baseUrl,
          runtime: process.env.VERCEL ? 'vercel' : 'node',
          error: `تعذر جلب قائمة الولايات من World Express (HTTP ${upstream.status})`,
        });
        return;
      }

      sendJson(res, 200, {
        configured: true,
        verified: json.length > 0,
        wilayasCount: json.length,
        baseUrl,
        runtime: process.env.VERCEL ? 'vercel' : 'node',
      });
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[api/ecotrack/status] Unhandled error:', err);
    sendJson(res, 500, {
      configured: false,
      verified: false,
      baseUrl: DEFAULT_ECOTRACK_BASE_URL,
      error: `خطأ داخلي في الخادم أثناء فحص World Express: ${message.slice(0, 180)}`,
    });
  }
}
