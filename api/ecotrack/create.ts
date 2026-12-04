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
  try {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
      return;
    }

    const decoded = await requireServerlessAdmin(req, res);
    if (!decoded) return;

    const body = await readJsonBody<CreateEcoTrackParcelInput>(req);
    if (!body || typeof body !== 'object') {
      console.warn('[api/ecotrack/create] Invalid or empty JSON body');
      sendJson(res, 400, { ok: false, error: 'بيانات الطلب غير صالحة' });
      return;
    }

    console.info('[api/ecotrack/create] Dispatch request', {
      adminUid: decoded.uid,
      reference: body.reference,
      wilayaCode: body.wilayaCode,
      commune: body.commune,
      deliveryType: body.deliveryType,
    });

    const result = await createEcoTrackParcel(body);
    if (!result.ok) {
      console.error('[api/ecotrack/create] Failed result:', {
        reference: body.reference,
        statusCode: result.statusCode,
        error: result.error,
      });
    }
    sendJson(res, result.ok ? 200 : result.statusCode || 400, result);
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
