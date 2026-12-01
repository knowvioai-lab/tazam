import pg from 'pg';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

pg.types.setTypeParser(20, (v) => Number(v)); // bigint -> number (cents fit safely)
pg.types.setTypeParser(1700, (v) => Number(v));
pg.types.setTypeParser(1082, (v) => v); // SQL date → 'YYYY-MM-DD' (no timezone shift)

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const env = {
  PORT: Number(process.env.PORT || 4000),
  NODE_ENV: process.env.NODE_ENV || 'development',
  DATABASE_URL: process.env.DATABASE_URL || 'postgres://tazam:tazam@localhost:5432/tazam',
  JWT_SECRET: process.env.JWT_SECRET || 'dev-access-secret-change-me',
  MEDIA_SECRET: process.env.MEDIA_SECRET || 'dev-media-secret-change-me',
  STORAGE_DIR: process.env.STORAGE_DIR || path.join(ROOT, 'storage'),
  PUBLIC_URL: process.env.PUBLIC_URL || '',
  PAYMENT_PROVIDER: process.env.PAYMENT_PROVIDER || 'sandbox',
  SANDBOX_WEBHOOK_SECRET: process.env.SANDBOX_WEBHOOK_SECRET || 'sandbox-webhook-secret',
  RUN_JOBS: process.env.RUN_JOBS !== 'false',
};
export const isProd = env.NODE_ENV === 'production';
if (isProd && env.JWT_SECRET.startsWith('dev-')) console.warn('⚠️  JWT_SECRET is using the development default. Set it in production.');

fs.mkdirSync(env.STORAGE_DIR, { recursive: true });

// ─── Database ───
export const pool = new pg.Pool({
  connectionString: env.DATABASE_URL,
  ssl: /sslmode=require|railway|neon|supabase/.test(env.DATABASE_URL) && !/localhost|127\.0\.0\.1|\.internal/.test(env.DATABASE_URL) ? { rejectUnauthorized: false } : undefined,
  max: 15,
});
export const q = (text, params) => pool.query(text, params);
export const one = async (text, params) => (await pool.query(text, params)).rows[0] || null;
export const many = async (text, params) => (await pool.query(text, params)).rows;
export async function tx(fn) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { c.release(); }
}

// ─── Errors & responses ───
export class ApiError extends Error {
  constructor(status, code, message, details) { super(message); this.status = status; this.code = code; this.details = details; }
}
export const bad = (msg, details) => new ApiError(400, 'bad_request', msg, details);
export const unauthorized = (msg = 'Authentication required') => new ApiError(401, 'unauthorized', msg);
export const forbidden = (msg = 'You do not have permission to do that') => new ApiError(403, 'forbidden', msg);
export const notFound = (msg = 'Not found') => new ApiError(404, 'not_found', msg);
export const conflict = (msg) => new ApiError(409, 'conflict', msg);
export const paymentRequired = (msg, details) => new ApiError(402, 'access_required', msg, details);

export const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
export const ok = (res, data, meta) => res.json({ success: true, data, ...(meta ? { meta } : {}) });

export function paginate(req, def = 20, max = 60) {
  const limit = Math.min(Math.max(parseInt(req.query.limit) || def, 1), max);
  const page = Math.max(parseInt(req.query.page) || 1, 1);
  return { limit, page, offset: (page - 1) * limit };
}

export function validate(schema, data) {
  const r = schema.safeParse(data);
  if (!r.success) {
    const issues = r.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
    throw new ApiError(422, 'validation_error', issues[0] ? `${issues[0].field ? issues[0].field + ': ' : ''}${issues[0].message}` : 'Invalid input', issues);
  }
  return r.data;
}

// ─── Hashing / tokens ───
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const randomToken = (n = 32) => crypto.randomBytes(n).toString('base64url');

export function signAccess(user) {
  return jwt.sign({ sub: user.id, roles: user.roles }, env.JWT_SECRET, { expiresIn: '15m' });
}

// ─── Auth middleware ───
export async function loadUser(id) {
  const u = await one(`SELECT u.*, coalesce(array_agg(r.role) FILTER (WHERE r.role IS NOT NULL), '{}') roles,
      cp.id creator_id, cp.status creator_status, cp.handle creator_handle
    FROM users u LEFT JOIN user_roles r ON r.user_id=u.id LEFT JOIN creator_profiles cp ON cp.user_id=u.id
    WHERE u.id=$1 GROUP BY u.id, cp.id`, [id]);
  return u;
}

export const optionalAuth = ah(async (req, _res, next) => {
  const h = req.headers.authorization;
  if (h?.startsWith('Bearer ')) {
    try {
      const p = jwt.verify(h.slice(7), env.JWT_SECRET);
      const u = await loadUser(p.sub);
      if (u && u.status !== 'suspended' && u.status !== 'deleted') req.user = u;
    } catch { /* treat as guest */ }
  }
  next();
});

export const requireAuth = [optionalAuth, (req, _res, next) => next(req.user ? undefined : unauthorized())];
export const requireRole = (...roles) => [
  ...requireAuth,
  (req, _res, next) => next(req.user.roles.some((r) => roles.includes(r)) ? undefined : forbidden()),
];
export const requireCreator = [
  ...requireAuth,
  (req, _res, next) => {
    if (!req.user.creator_id) return next(forbidden('Creator account required'));
    if (req.user.creator_status !== 'approved' && !req.user.roles.includes('admin'))
      return next(forbidden(`Your creator account is ${req.user.creator_status?.replace('_', ' ')}`));
    next();
  },
];
export const hasRole = (user, ...roles) => !!user && user.roles.some((r) => roles.includes(r));

export function ageOf(dob) {
  if (!dob) return 0;
  const d = new Date(dob), n = new Date();
  let a = n.getFullYear() - d.getFullYear();
  if (n.getMonth() < d.getMonth() || (n.getMonth() === d.getMonth() && n.getDate() < d.getDate())) a--;
  return a;
}
export const AGE_MIN = { G: 0, PG: 0, 'PG-13': 13, '16+': 16, '18+': 18 };
export const allowedRatings = (user) => {
  const age = user ? ageOf(user.date_of_birth) : 0;
  return Object.entries(AGE_MIN).filter(([, m]) => (user ? age >= m : m < 16)).map(([k]) => k);
};

// ─── Audit ───
export async function audit(req, action, target_type, target_id, details, client = pool) {
  await client.query('INSERT INTO audit_logs (actor_id, action, target_type, target_id, details, ip) VALUES ($1,$2,$3,$4,$5,$6)',
    [req?.user?.id || null, action, target_type, target_id ? String(target_id) : null, details || null, req?.ip || null]);
}

// ─── Notifications (in-app; email/push via provider hooks) ───
// Notification types that are also emailed (respecting the user's email preference; security & payments always)
const EMAIL_TYPES = new Set(['security', 'subscription', 'payment_failed', 'refund', 'purchase', 'earnings_settled', 'withdrawal',
  'creator_status', 'content_approved', 'content_rejected', 'processing_failed', 'new_episode', 'new_season', 'new_movie', 'new_series', 'report_update', 'appeal', 'support']);
const ALWAYS_EMAIL = new Set(['security', 'payment_failed', 'refund', 'withdrawal']);

export async function notify(userId, type, title, body, link, client = pool) {
  await client.query('INSERT INTO notifications (user_id,type,title,body,link) VALUES ($1,$2,$3,$4,$5)', [userId, type, title, body || null, link || null]);
  if (process.env.LOG_NOTIFICATIONS === 'true') console.log(`[notify] ${userId} ${type}: ${title}`);
  if (!EMAIL_TYPES.has(type) || !process.env.RESEND_API_KEY) return;
  // Fire-and-forget so a slow email provider never blocks a request or a payment transaction
  setImmediate(async () => {
    try {
      const u = (await pool.query(`SELECT u.email, u.full_name, u.status, coalesce((p.notification_prefs->>'email')::boolean, true) email_ok
        FROM users u LEFT JOIN user_preferences p ON p.user_id=u.id WHERE u.id=$1`, [userId])).rows[0];
      if (!u || u.status === 'deleted' || (!u.email_ok && !ALWAYS_EMAIL.has(type))) return;
      const url = link ? `${env.PUBLIC_URL}${link}` : env.PUBLIC_URL;
      await sendEmail(u.email, title, `${body ? body + '\n\n' : ''}${url}`, { cta: link ? { label: 'Open Tazam', url } : null, name: u.full_name });
    } catch (e) { console.error('[notify email]', e.message); }
  });
}

const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function emailHtml(subject, text, { cta, name } = {}) {
  const paras = esc(text).split(/\n\n+/).map((p) => p.replace(/(https?:\/\/\S+)/g, '<a href="$1" style="color:#A78BFA">$1</a>')).map((p) => `<p style="margin:0 0 14px;line-height:1.55">${p}</p>`).join('');
  return `<!doctype html><html><body style="margin:0;background:#0D0D12;font-family:Inter,Segoe UI,Arial,sans-serif;color:#F5F5FA">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#0D0D12;padding:32px 12px"><tr><td align="center">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#1B1B24;border-radius:16px;border:1px solid #2E2E3B">
  <tr><td style="padding:28px 28px 0"><img src="${env.PUBLIC_URL}/logo-mark.png" width="36" height="36" alt="" style="vertical-align:middle"> <span style="font-size:22px;font-weight:700;vertical-align:middle;margin-left:6px">Tazam</span></td></tr>
  <tr><td style="padding:22px 28px 8px"><h1 style="font-size:20px;margin:0 0 14px">${esc(subject)}</h1>${name ? `<p style="margin:0 0 14px">Hi ${esc(name.split(' ')[0])},</p>` : ''}${paras}
  ${cta ? `<p style="margin:22px 0"><a href="${cta.url}" style="display:inline-block;background:linear-gradient(100deg,#6E00FF,#E81CFF,#FF8A00);color:#fff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:10px">${esc(cta.label)}</a></p>` : ''}</td></tr>
  <tr><td style="padding:8px 28px 26px;color:#6E6E82;font-size:12px">You’re receiving this because you have a Tazam account. Manage email preferences in Profile → Notifications.</td></tr>
  </table></td></tr></table></body></html>`;
}

/** Transactional email via Resend (https://resend.com). Without RESEND_API_KEY the message is logged instead. */
export async function sendEmail(to, subject, text, opts = {}) {
  if (!process.env.RESEND_API_KEY) { console.log(`\n[email] to=${to}\n  subject: ${subject}\n  ${text}\n`); return { logged: true }; }
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: process.env.EMAIL_FROM || 'Tazam <onboarding@resend.dev>', to: [to], subject, text, html: emailHtml(subject, text, opts),
      ...(process.env.EMAIL_REPLY_TO ? { reply_to: process.env.EMAIL_REPLY_TO } : {}) }),
  });
  if (!r.ok) { const e = await r.text(); console.error(`[email] Resend error ${r.status}: ${e.slice(0, 300)}`); throw new Error('Email could not be sent'); }
  return r.json();
}

// ─── System config ───
export const DEFAULT_CONFIG = {
  top10_period_days: 7,
  top10_refresh_minutes: 60,
  carousel_interval_seconds: 5,
  qualify_min_percent: 20,
  qualify_min_seconds: 300,
  heartbeat_seconds: 15,
  concurrent_stream_limit: 2,
  repeat_view_cap: 3,
  max_daily_watch_hours: 16,
  grace_period_days: 3,
  settlement_hold_days: 14,
  min_withdrawal_cents: 2000,
  max_exclusive_price_cents: 500,
  max_fanclub_price_cents: 500,
  discovery_clip_max_seconds: 180,
  movie_max_seconds: 10800,
  max_upload_bytes: 10 * 1024 ** 3,
  creator_storage_quota_bytes: 200 * 1024 ** 3,
  rec_weights: { relevance: 0.30, history: 0.25, creator: 0.15, quality: 0.15, recency: 0.10, emerging: 0.05 },
  tax_bps: 0,
  provider_fee_bps: 290,
  provider_fee_fixed_cents: 0,
};
let cfgCache = null, cfgAt = 0;
export async function getConfig() {
  if (cfgCache && Date.now() - cfgAt < 10000) return cfgCache;
  const rows = await many('SELECT key, value FROM system_config');
  cfgCache = { ...DEFAULT_CONFIG, ...Object.fromEntries(rows.map((r) => [r.key, r.value])) };
  cfgAt = Date.now();
  return cfgCache;
}
export const clearConfigCache = () => { cfgCache = null; };

export const slugify = (s) => s.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_-]+/g, '-').slice(0, 60);
export const shortId = () => crypto.randomBytes(3).toString('hex');
