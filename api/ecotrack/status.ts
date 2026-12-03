import type { ServerResponse } from 'http';
import { verifyEcoTrackConnection } from '../../src/server/ecotrackService.ts';
import { requireServerlessAdmin, sendJson, type ServerlessRequest } from '../_auth.ts';

export default async function handler(req: ServerlessRequest, res: ServerResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    sendJson(res, 405, { error: 'Method Not Allowed' });
    return;
  }

  const decoded = await requireServerlessAdmin(req, res);
  if (!decoded) return;

  const status = await verifyEcoTrackConnection();
  sendJson(res, 200, status);
}
