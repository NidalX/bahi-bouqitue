import type { ServerResponse } from 'http';
import { verifyEcoTrackConnection } from '../../src/server/ecotrackService.js';
import { requireServerlessAdmin, sendJson, type ServerlessRequest } from '../_auth.js';

export default async function handler(req: ServerlessRequest, res: ServerResponse) {
  try {
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
      return;
    }

    const decoded = await requireServerlessAdmin(req, res);
    if (!decoded) return;

    const status = await verifyEcoTrackConnection();
    sendJson(res, 200, status);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[api/ecotrack/status] Unhandled error:', err);
    sendJson(res, 500, {
      configured: false,
      verified: false,
      baseUrl: 'https://world-express.ecotrack.dz',
      error: `خطأ داخلي في الخادم أثناء فحص World Express: ${message.slice(0, 180)}`,
    });
  }
}
