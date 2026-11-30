import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import fs from 'node:fs';
import { env, ROOT, ApiError, pool } from './lib/core.js';
import { migrate } from './db/migrate.js';
import auth, { users } from './modules/auth.js';
import content from './modules/content.js';
import engagement from './modules/engagement.js';
import playback, { media } from './modules/playback.js';
import billing, { webhooks } from './modules/billing.js';
import creator from './modules/creator.js';
import admin from './modules/admin.js';
import { startScheduler } from './jobs.js';

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"], imgSrc: ["'self'", 'data:', 'blob:', 'https:'], mediaSrc: ["'self'", 'blob:', 'data:'],
      scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'], fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
      connectSrc: ["'self'", 'blob:'], workerSrc: ["'self'", 'blob:'], frameAncestors: ["'none'"],
    },
  },
  crossOriginEmbedderPolicy: false,
}));
app.use(compression({ filter: (req, res) => !/\.(ts|m3u8)$/.test(req.path) && compression.filter(req, res) }));
app.use(cors({ origin: process.env.CORS_ORIGIN?.split(',') || true, credentials: true }));
// capture raw body for webhook signature verification
app.use(express.json({ limit: '1mb', verify: (req, _res, buf) => { if (req.originalUrl.includes('/webhooks/')) req.rawBody = buf.toString('utf8'); } }));
app.use('/api', rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: true, legacyHeaders: false }));

app.get('/health', async (_req, res) => {
  try { await pool.query('SELECT 1'); res.json({ ok: true, time: new Date().toISOString() }); } catch { res.status(503).json({ ok: false }); }
});

const v1 = express.Router();

// OpenAPI document generated from the live route table (PRD §30)
const MOUNTS = [['/auth', auth], ['/users', users], ['/webhooks', webhooks], ['', content], ['', engagement], ['', playback], ['', billing], ['', creator], ['/admin', admin]];
v1.get('/openapi.json', (_req, res) => {
  const paths = {};
  for (const [prefix, router] of MOUNTS) for (const l of router.stack) {
    if (!l.route) continue;
    const p = `/api/v1${prefix}${l.route.path}`.replace(/:(\w+)/g, '{$1}');
    for (const m of Object.keys(l.route.methods)) (paths[p] ||= {})[m] = { tags: [(prefix || l.route.path).split('/')[1] || 'root'], responses: { 200: { description: 'OK — { success, data, meta? }' } } };
  }
  res.json({ openapi: '3.0.3', info: { title: 'Tazam API', version: '1.0.0', description: 'AI-generated entertainment & creator monetization platform' },
    components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } }, security: [{ bearer: [] }], paths });
});
for (const [prefix, router] of MOUNTS) v1.use(prefix || '/', router);
app.use('/api/v1', v1);
app.use('/media', media);

// Web app (SPA)
const web = path.join(ROOT, '..', 'web', 'dist');
if (fs.existsSync(web)) {
  app.use(express.static(web, { maxAge: '1h', index: false, setHeaders: (res, p) => { if (p.includes('/assets/')) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable'); } }));
  app.get(/^\/(?!api|media).*/, (_req, res) => res.sendFile(path.join(web, 'index.html')));
}

app.use('/api', (_req, _res, next) => next(new ApiError(404, 'not_found', 'Endpoint not found')));
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, _next) => {
  if (err.type === 'entity.too.large') err = new ApiError(413, 'payload_too_large', 'Request is too large');
  if (err.code === '23505') err = new ApiError(409, 'conflict', 'That already exists');
  if (err.code === '22P02') err = new ApiError(400, 'bad_request', 'Invalid identifier');
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ success: false, error: { code: err.code && typeof err.code === 'string' && !/^\d/.test(err.code) ? err.code : 'server_error', message: status >= 500 && env.NODE_ENV === 'production' ? 'Something went wrong' : err.message, details: err.details } });
});

await migrate();
app.listen(env.PORT, () => {
  console.log(`🎬 Tazam running on :${env.PORT} (${env.NODE_ENV})`);
  startScheduler();
  if (process.env.SEED_DEMO === 'true') {
    // Loads the demo catalogue once (skips automatically if already seeded). Runs out-of-process so the API stays responsive.
    import('node:child_process').then(({ spawn }) => spawn(process.execPath, ['src/db/seed.js'], { stdio: 'inherit', cwd: path.join(ROOT) }));
  }
});
