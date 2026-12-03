import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import fs from 'fs';
import type { IncomingMessage, ServerResponse } from 'http';
import path from 'path';
import { fileURLToPath } from 'url';

export interface ServerlessRequest extends IncomingMessage {
  body?: unknown;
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

function resolveProjectId(): string | null {
  const fromEnv = (
    process.env.FIREBASE_PROJECT_ID ||
    process.env.VITE_FIREBASE_PROJECT_ID ||
    ''
  )
    .trim()
    .replace(/^["']|["']$/g, '');
  if (fromEnv) return fromEnv;

  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(__dirname, '../firebase-applet-config.json'),
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
  ];

  for (const cfgPath of candidates) {
    try {
      if (!fs.existsSync(cfgPath)) continue;
      const raw = fs.readFileSync(cfgPath, 'utf-8');
      const parsed = JSON.parse(raw) as { projectId?: string };
      if (parsed.projectId && parsed.projectId !== 'remixed-project-id') {
        return parsed.projectId;
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
}

function getFirebaseAdminApp() {
  const projectId = resolveProjectId();
  if (!projectId) return null;
  return getApps().length > 0 ? getApp() : initializeApp({ projectId });
}

function isDecodedTokenAdmin(decoded: DecodedIdToken): boolean {
  if (!decoded.email_verified) return false;
  if (decoded.email && BOOTSTRAPPED_ADMIN_EMAILS.has(decoded.email.trim().toLowerCase())) {
    return true;
  }
  return decoded.admin === true || decoded.role === 'admin';
}

export function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

export async function readJsonBody<T>(req: ServerlessRequest): Promise<T | null> {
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
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const text = Buffer.concat(chunks).toString('utf-8').trim();
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export async function requireServerlessAdmin(
  req: ServerlessRequest,
  res: ServerResponse
): Promise<DecodedIdToken | null> {
  const app = getFirebaseAdminApp();
  if (!app) {
    sendJson(res, 500, { error: 'إعدادات التحقق الإداري غير مكتملة على الخادم' });
    return null;
  }
  const authHeader = String(req.headers.authorization || '');
  if (!authHeader.startsWith('Bearer ')) {
    sendJson(res, 401, { error: 'يرجى تسجيل الدخول بحساب الإدارة' });
    return null;
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    sendJson(res, 401, { error: 'يرجى تسجيل الدخول بحساب الإدارة' });
    return null;
  }

  let decoded: DecodedIdToken;
  try {
    decoded = await getAuth(app).verifyIdToken(token);
  } catch {
    sendJson(res, 401, { error: 'جلسة الإدارة منتهية أو غير صالحة' });
    return null;
  }

  if (!isDecodedTokenAdmin(decoded)) {
    sendJson(res, 403, { error: 'هذا الحساب لا يملك صلاحيات الإدارة' });
    return null;
  }

  return decoded;
}
