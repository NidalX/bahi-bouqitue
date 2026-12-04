import { createVerify } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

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

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  if (res.headersSent) return;
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function resolveProjectId(): string {
  const raw =
    process.env.FIREBASE_PROJECT_ID ||
    process.env.VITE_FIREBASE_PROJECT_ID ||
    DEFAULT_FIREBASE_PROJECT_ID;
  return String(raw).trim().replace(/^["']|["']$/g, '') || DEFAULT_FIREBASE_PROJECT_ID;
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

async function verifyFirebaseJwt(token: string, projectId: string): Promise<VerifiedJwtPayload> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Malformed JWT');

  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(decodeBase64Url(headerB64).toString('utf-8')) as {
    alg?: string;
    kid?: string;
  };
  const payload = JSON.parse(decodeBase64Url(payloadB64).toString('utf-8')) as VerifiedJwtPayload;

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

function isAdminPayload(payload: VerifiedJwtPayload): boolean {
  if (payload.email_verified !== true) return false;
  if (payload.email && BOOTSTRAPPED_ADMIN_EMAILS.has(payload.email.trim().toLowerCase())) {
    return true;
  }
  return payload.admin === true || payload.role === 'admin';
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    sendJson(res, 405, { ok: false, isAdmin: false, error: 'Method Not Allowed' });
    return;
  }

  const authHeader = String(req.headers.authorization || '');
  if (!authHeader.startsWith('Bearer ')) {
    sendJson(res, 401, { ok: false, isAdmin: false, error: 'رمز المصادقة مفقود' });
    return;
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    sendJson(res, 401, { ok: false, isAdmin: false, error: 'رمز المصادقة مفقود' });
    return;
  }

  try {
    const decoded = await verifyFirebaseJwt(token, resolveProjectId());
    sendJson(res, 200, {
      ok: true,
      isAdmin: isAdminPayload(decoded),
      uid: decoded.sub,
      email: decoded.email || null,
      emailVerified: Boolean(decoded.email_verified),
    });
  } catch {
    sendJson(res, 401, { ok: false, isAdmin: false, error: 'رمز المصادقة غير صالح' });
  }
}
