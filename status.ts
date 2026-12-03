import type { ServerResponse } from 'http';
import { verifyEcoTrackConnection } from '../../src/server/ecotrackService.js';
import { requireServerlessAdmin, sendJson, type ServerlessRequest } from '../_auth.js';

export default async function handler(req: ServerlessRequest, res: ServerResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    sendJson(res, 405, { error: 'Method Not Allowed' });
    return;
  }

  const decoded = await requireServerlessAdmin(req, res);
  if (!decoded) return;

  try {
    const status = await verifyEcoTrackConnection();
    sendJson(res, 200, status);
  } catch (err) {
    console.error('[ecotrack/status] failed:', err);
    sendJson(res, 500, { error: 'خطأ داخلي أثناء التحقق من World Express' });
  }
}
