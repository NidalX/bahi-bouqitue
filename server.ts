import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';
import adminSessionHandler from './api/admin/session.ts';
import ecotrackHandler from './api/ecotrack.ts';
import ecotrackActionHandler from './api/ecotrack/[action].ts';
import ecotrackCreateHandler from './api/ecotrack/create.ts';
import ecotrackStatusHandler from './api/ecotrack/status.ts';
import { verifyAdminAuthorization } from './api/_ecotrackCore.ts';
import { buildInitialStoreData } from './src/data/initialStore.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

function getFallbackStoreData() {
  try {
    const storeFile = path.resolve(__dirname, 'data', 'store.json');
    if (fs.existsSync(storeFile)) {
      return JSON.parse(fs.readFileSync(storeFile, 'utf-8'));
    }
  } catch {
    // Fall back to initialStore
  }
  return buildInitialStoreData();
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '5mb' }));

  app.all('/api/admin/session', (req: Request, res: Response) => {
    void adminSessionHandler(req, res);
  });

  app.all('/api/ecotrack/create', (req: Request, res: Response) => {
    void ecotrackCreateHandler(req, res);
  });

  app.all('/api/ecotrack/status', (req: Request, res: Response) => {
    void ecotrackStatusHandler(req, res);
  });

  app.all('/api/ecotrack/:action', (req: Request, res: Response) => {
    const wrappedReq = req as unknown as Parameters<typeof ecotrackActionHandler>[0];
    wrappedReq.query = {
      ...(req.query as Record<string, string | string[]>),
      action: String(req.params.action || ''),
    };
    void ecotrackActionHandler(wrappedReq, res);
  });

  app.all('/api/ecotrack', (req: Request, res: Response) => {
    void ecotrackHandler(req as unknown as Parameters<typeof ecotrackHandler>[0], res);
  });

  app.get('/api/store', (_req: Request, res: Response) => {
    const data = getFallbackStoreData();
    res.json({
      products: data.products || [],
      offices: data.offices || [],
      wilayas: data.wilayas || [],
      municipalityOverrides: data.municipalityOverrides || [],
      socials: data.socials || [],
    });
  });

  app.get('/api/migration/source', async (req: Request, res: Response) => {
    const authResult = await verifyAdminAuthorization(req.headers.authorization);
    if (authResult.ok === false) {
      res.status(authResult.status).json({ error: authResult.error });
      return;
    }
    const source = getFallbackStoreData();
    res.json({
      backupCreated: false,
      source,
    });
  });

  app.delete('/api/admin/orders', async (req: Request, res: Response) => {
    const authResult = await verifyAdminAuthorization(req.headers.authorization);
    if (authResult.ok === false) {
      res.status(authResult.status).json({ error: authResult.error });
      return;
    }
    res.json({ ok: true });
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(__dirname, 'dist');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`Server listening on http://${HOST}:${PORT}`);
  });
}

void startServer();
