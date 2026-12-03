import type { ServerResponse } from 'http';
import {
  createEcoTrackParcel,
  type CreateEcoTrackParcelInput,
} from '../../src/server/ecotrackService.js';
import {
  readJsonBody,
  requireServerlessAdmin,
  sendJson,
  type ServerlessRequest,
} from '../_auth.js';

export default async function handler(req: ServerlessRequest, res: ServerResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    sendJson(res, 405, { error: 'Method Not Allowed' });
    return;
  }

  const decoded = await requireServerlessAdmin(req, res);
  if (!decoded) return;

  const body = await readJsonBody<CreateEcoTrackParcelInput>(req);
  if (!body || typeof body !== 'object') {
    sendJson(res, 400, { ok: false, error: 'بيانات الطلب غير صالحة' });
    return;
  }

  try {
    const result = await createEcoTrackParcel(body);
    sendJson(res, result.ok ? 200 : result.statusCode || 400, result);
  } catch (err) {
    console.error('[ecotrack/create] failed:', err);
    sendJson(res, 500, { ok: false, error: 'خطأ داخلي أثناء إرسال الطلب إلى World Express' });
  }
}
