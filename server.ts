import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { initDatabase } from './server/db.ts';
import { createAdminRouter } from './server/routes/admin.ts';
import { createAuthRouter } from './server/routes/auth.ts';
import { createClinicalRouter } from './server/routes/clinical.ts';
import { createLabAndDiagnosticsRouter } from './server/routes/labAndDiagnostics.ts';
import { createOperationsRouter } from './server/routes/operations.ts';
import { createPatientsRouter } from './server/routes/patients.ts';
import { createPharmacyRouter } from './server/routes/pharmacy.ts';
import { createReportsRouter } from './server/routes/reports.ts';

dotenv.config();

export function createMediTrackApp(dbOverride?: DatabaseSync) {
  const db = dbOverride ?? initDatabase();
  const app = express();

  app.set('trust proxy', 1);

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '4mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'MediTrack', timestamp: new Date().toISOString() });
  });

  app.use('/api/auth', createAuthRouter(db));
  app.use('/api', createAdminRouter(db));
  app.use('/api/patients', createPatientsRouter(db));
  app.use('/api/clinical', createClinicalRouter(db));
  app.use('/api', createLabAndDiagnosticsRouter(db));
  app.use('/api/pharmacy', createPharmacyRouter(db));
  app.use('/api', createOperationsRouter(db));
  app.use('/api/reports', createReportsRouter(db));

  return { app, db };
}

async function startServer() {
  const { app } = createMediTrackApp();
  const port = Number(process.env.PORT || 3000);
  const distDir = path.resolve(process.cwd(), 'dist');

  if (process.env.NODE_ENV === 'production' && fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`MediTrack server listening on http://0.0.0.0:${port}`);
  });
}

const isTestEnv = process.env.VITEST === 'true' || process.env.NODE_ENV === 'test';
if (!isTestEnv) {
  startServer().catch((err) => {
    console.error('Failed to start MediTrack server:', err);
    process.exit(1);
  });
}
