import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { ah, ok, validate, one, many, q, tx, bad, unauthorized, conflict, notFound, sha256, randomToken, signAccess,
  loadUser, requireAuth, ageOf, sendEmail, env, audit } from '../lib/core.js';
import { premiumActive } from '../lib/finance.js';

const r = Router();
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 50, standardHeaders: true, legacyHeaders: false });
const REFRESH_DAYS = 30;
const MIN_AGE = 13;

const registerSchema = z.object({
  full_name: z.string().trim().min(2).max(100),
  username: z.string().trim().min(3).max(30).regex(/^[a-zA-Z0-9_.]+$/, 'Only letters, numbers, _ and .'),
  email: z.string().trim().email().max(200),
  phone: z.string().trim().regex(/^\+\d{6,15}$/, 'Use international format, e.g. +2348012345678'),
  country: z.string().trim().min(2).max(60),
  date_of_birth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  password: z.string().min(8).max(128).regex(/[A-Za-z]/, 'Password needs a letter').regex(/\d/, 'Password needs a number'),
  password_confirmation: z.string(),
  accept_terms: z.literal(true, { errorMap: () => ({ message: 'You must accept the terms and privacy policy' }) }),
}).refine((d) => d.password === d.password_confirmation, { message: 'Passwords do not match', path: ['password_confirmation'] });

export async function issueSession(user, req, client) {
  const refresh = randomToken(48);
  const run = client ? client.query.bind(client) : q;
  const s = (await run(`INSERT INTO user_sessions (user_id, token_hash, user_agent, expires_at) VALUES ($1,$2,$3, now() + interval '${REFRESH_DAYS} days') RETURNING id`,
    [user.id, sha256(refresh), (req.headers['user-agent'] || '').slice(0, 200)])).rows[0];
  return { access_token: signAccess(user), refresh_token: refresh, session_id: s.id, expires_in: 900 };
}

export async function publicUser(u) {
  const prefs = await one('SELECT * FROM user_preferences WHERE user_id=$1', [u.id]);
  const sub = await one(`SELECT s.status, s.period_end, s.cancel_at_period_end, p.name plan FROM subscriptions s JOIN subscription_plans p ON p.id=s.plan_id
    WHERE s.user_id=$1 AND s.status IN ('active','grace_period','past_due','cancelled','pending') ORDER BY s.created_at DESC LIMIT 1`, [u.id]);
  return {
    id: u.id, full_name: u.full_name, username: u.username, email: u.email, phone: u.phone, country: u.country,
    date_of_birth: u.date_of_birth, avatar_url: u.avatar_url, email_verified: u.email_verified, status: u.status,
    roles: u.roles, age: ageOf(u.date_of_birth), creator: u.creator_id ? { id: u.creator_id, status: u.creator_status, handle: u.creator_handle } : null,
    premium: await premiumActive(u.id), subscription: sub, preferences: prefs, created_at: u.created_at,
  };
}

async function sendVerification(user) {
  const t = randomToken(24);
  await q(`INSERT INTO email_tokens (user_id, kind, token_hash, expires_at) VALUES ($1,'verify',$2, now() + interval '2 days')`, [user.id, sha256(t)]);
  const url = `${env.PUBLIC_URL}/verify-email?token=${t}`;
  await sendEmail(user.email, 'Verify your Tazam account', `Welcome to Tazam! Confirm your email address to finish setting up your account. This link expires in 2 days.\n\n${url}`,
    { cta: { label: 'Verify email', url }, name: user.full_name }).catch((e) => console.error('[verify email]', e.message));
  return t;
}

r.post('/register', authLimiter, ah(async (req, res) => {
  const d = validate(registerSchema, req.body);
  const age = ageOf(d.date_of_birth);
  if (age < MIN_AGE) throw bad(`You must be at least ${MIN_AGE} to create an account.`);
  if (age > 120) throw bad('Please enter a valid date of birth.');
  if (await one('SELECT 1 FROM users WHERE lower(username)=lower($1)', [d.username])) throw conflict('That username is taken.');
  if (await one('SELECT 1 FROM users WHERE lower(email)=lower($1)', [d.email])) throw conflict('An account with this email already exists.');
  const hash = await bcrypt.hash(d.password, 11);
  const out = await tx(async (c) => {
    const u = (await c.query(`INSERT INTO users (full_name, username, email, phone, country, date_of_birth, password_hash)
      VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [d.full_name, d.username, d.email.toLowerCase(), d.phone, d.country, d.date_of_birth, hash])).rows[0];
    await c.query(`INSERT INTO user_roles VALUES ($1,'viewer')`, [u.id]);
    await c.query(`INSERT INTO user_preferences (user_id) VALUES ($1)`, [u.id]);
    return u;
  });
  const dev_token = await sendVerification(out);
  const user = await loadUser(out.id);
  const tokens = await issueSession(user, req);
  res.status(201);
  ok(res, { user: await publicUser(user), ...tokens, ...(env.NODE_ENV !== 'production' ? { dev_verification_token: dev_token } : {}) });
}));

r.post('/login', authLimiter, ah(async (req, res) => {
  const { login, password } = validate(z.object({ login: z.string().min(1), password: z.string().min(1) }), req.body);
  const row = await one('SELECT id, password_hash, status FROM users WHERE lower(email)=lower($1) OR lower(username)=lower($1)', [login.trim()]);
  if (!row || !row.password_hash || !(await bcrypt.compare(password, row.password_hash))) throw unauthorized('Incorrect email/username or password');
  if (row.status === 'suspended') throw unauthorized('This account is suspended. Contact support.');
  if (row.status === 'deleted') throw unauthorized('This account has been deleted.');
  const user = await loadUser(row.id);
  ok(res, { user: await publicUser(user), ...(await issueSession(user, req)) });
}));

r.post('/refresh', ah(async (req, res) => {
  const { refresh_token } = validate(z.object({ refresh_token: z.string().min(10) }), req.body);
  const s = await one('SELECT * FROM user_sessions WHERE token_hash=$1', [sha256(refresh_token)]);
  if (!s) throw unauthorized('Invalid session');
  if (s.revoked_at) {
    // Refresh-token reuse detected → revoke every session for this user (token theft protection)
    await q('UPDATE user_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [s.user_id]);
    throw unauthorized('Session expired. Please sign in again.');
  }
  if (new Date(s.expires_at) < new Date()) throw unauthorized('Session expired');
  const user = await loadUser(s.user_id);
  if (!user || user.status === 'suspended') throw unauthorized();
  const tokens = await tx(async (c) => {
    const t = await issueSession(user, req, c);
    await c.query('UPDATE user_sessions SET revoked_at=now(), replaced_by=$2 WHERE id=$1', [s.id, t.session_id]);
    return t;
  });
  ok(res, tokens);
}));

r.post('/logout', ah(async (req, res) => {
  if (req.body?.refresh_token) await q('UPDATE user_sessions SET revoked_at=now() WHERE token_hash=$1', [sha256(req.body.refresh_token)]);
  ok(res, { logged_out: true });
}));

r.post('/forgot-password', authLimiter, ah(async (req, res) => {
  const { email } = validate(z.object({ email: z.string().email() }), req.body);
  const u = await one('SELECT id, email, full_name FROM users WHERE lower(email)=lower($1)', [email]);
  let dev;
  if (u) {
    const t = randomToken(24);
    await q(`INSERT INTO email_tokens (user_id, kind, token_hash, expires_at) VALUES ($1,'reset',$2, now() + interval '1 hour')`, [u.id, sha256(t)]);
    const url = `${env.PUBLIC_URL}/reset-password?token=${t}`;
    await sendEmail(u.email, 'Reset your Tazam password', `We received a request to reset your password. This link is valid for 1 hour. If you didn't ask for this, you can ignore this email.\n\n${url}`,
      { cta: { label: 'Reset password', url } }).catch((e) => console.error('[reset email]', e.message));
    dev = t;
  }
  // Same response whether or not the email exists (prevents account enumeration)
  ok(res, { message: 'If that email is registered, a reset link has been sent.', ...(env.NODE_ENV !== 'production' && dev ? { dev_reset_token: dev } : {}) });
}));

r.post('/reset-password', authLimiter, ah(async (req, res) => {
  const d = validate(z.object({ token: z.string(), password: z.string().min(8).regex(/[A-Za-z]/).regex(/\d/) }), req.body);
  const t = await one(`SELECT * FROM email_tokens WHERE token_hash=$1 AND kind='reset' AND used_at IS NULL AND expires_at>now()`, [sha256(d.token)]);
  if (!t) throw bad('This reset link is invalid or has expired.');
  await tx(async (c) => {
    await c.query('UPDATE users SET password_hash=$2, updated_at=now() WHERE id=$1', [t.user_id, await bcrypt.hash(d.password, 11)]);
    await c.query('UPDATE email_tokens SET used_at=now() WHERE id=$1', [t.id]);
    await c.query('UPDATE user_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [t.user_id]);
    await c.query(`INSERT INTO notifications (user_id,type,title,body) VALUES ($1,'security','Your password was changed','If this was not you, contact support immediately.')`, [t.user_id]);
  });
  ok(res, { reset: true });
}));

r.post('/verify-email', ah(async (req, res) => {
  const { token } = validate(z.object({ token: z.string() }), req.body);
  const t = await one(`SELECT * FROM email_tokens WHERE token_hash=$1 AND kind='verify' AND used_at IS NULL AND expires_at>now()`, [sha256(token)]);
  if (!t) throw bad('Verification link is invalid or expired.');
  await q('UPDATE users SET email_verified=true WHERE id=$1', [t.user_id]);
  await q('UPDATE email_tokens SET used_at=now() WHERE id=$1', [t.id]);
  ok(res, { verified: true });
}));

r.post('/resend-verification', ...requireAuth, ah(async (req, res) => {
  if (req.user.email_verified) return ok(res, { verified: true });
  const t = await sendVerification(req.user);
  ok(res, { sent: true, ...(env.NODE_ENV !== 'production' ? { dev_verification_token: t } : {}) });
}));

// Social auth — provider ID-token verification is required before enabling in production.
r.post('/oauth/:provider', ah(async (req) => {
  throw bad(`${req.params.provider} sign-in is not configured. Set GOOGLE_CLIENT_ID / APPLE_CLIENT_ID and enable the provider.`);
}));

r.get('/sessions', ...requireAuth, ah(async (req, res) => {
  ok(res, await many(`SELECT id, user_agent, created_at, expires_at FROM user_sessions WHERE user_id=$1 AND revoked_at IS NULL AND expires_at>now() ORDER BY created_at DESC`, [req.user.id]));
}));
r.delete('/sessions/:id', ...requireAuth, ah(async (req, res) => {
  const s = await q('UPDATE user_sessions SET revoked_at=now() WHERE id=$1 AND user_id=$2', [req.params.id, req.user.id]);
  if (!s.rowCount) throw notFound();
  ok(res, { revoked: true });
}));

// ─── /users ───
export const users = Router();
users.get('/me', ...requireAuth, ah(async (req, res) => ok(res, await publicUser(req.user))));
users.patch('/me', ...requireAuth, ah(async (req, res) => {
  const d = validate(z.object({
    full_name: z.string().trim().min(2).max(100).optional(),
    phone: z.string().regex(/^\+\d{6,15}$/).optional(),
    country: z.string().min(2).max(60).optional(),
    avatar_url: z.string().max(500).optional(),
  }), req.body);
  const keys = Object.keys(d);
  if (keys.length) await q(`UPDATE users SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(',')}, updated_at=now() WHERE id=$1`, [req.user.id, ...keys.map((k) => d[k])]);
  ok(res, await publicUser(await loadUser(req.user.id)));
}));
users.patch('/preferences', ...requireAuth, ah(async (req, res) => {
  const d = validate(z.object({
    genres: z.array(z.string()).max(20).optional(), languages: z.array(z.string()).max(10).optional(), formats: z.array(z.string()).max(10).optional(),
    personalization_enabled: z.boolean().optional(), data_saver: z.boolean().optional(), autoplay_on_mobile_data: z.boolean().optional(),
    onboarded: z.boolean().optional(), notification_prefs: z.record(z.boolean()).optional(),
  }), req.body);
  const keys = Object.keys(d);
  if (keys.length) await q(`UPDATE user_preferences SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(',')} WHERE user_id=$1`, [req.user.id, ...keys.map((k) => d[k])]);
  ok(res, await one('SELECT * FROM user_preferences WHERE user_id=$1', [req.user.id]));
}));
users.post('/me/reset-recommendations', ...requireAuth, ah(async (req, res) => {
  await q('DELETE FROM recommendation_feedback WHERE user_id=$1', [req.user.id]);
  await q(`UPDATE user_preferences SET genres='{}', languages='{}', formats='{}' WHERE user_id=$1`, [req.user.id]);
  ok(res, { reset: true });
}));
users.post('/me/password', ...requireAuth, ah(async (req, res) => {
  const d = validate(z.object({ current_password: z.string(), new_password: z.string().min(8).regex(/[A-Za-z]/).regex(/\d/) }), req.body);
  if (!(await bcrypt.compare(d.current_password, req.user.password_hash))) throw bad('Current password is incorrect');
  await q('UPDATE users SET password_hash=$2 WHERE id=$1', [req.user.id, await bcrypt.hash(d.new_password, 11)]);
  await q(`INSERT INTO notifications (user_id,type,title) VALUES ($1,'security','Your password was changed')`, [req.user.id]);
  ok(res, { changed: true });
}));
// Data privacy (NDPA / GDPR): export & deletion requests
users.get('/me/export', ...requireAuth, ah(async (req, res) => {
  const id = req.user.id;
  const data = {
    account: await publicUser(req.user),
    watch_history: await many('SELECT * FROM watch_progress WHERE user_id=$1', [id]),
    watchlist: await many('SELECT * FROM watchlists WHERE user_id=$1', [id]),
    comments: await many('SELECT * FROM comments WHERE user_id=$1', [id]),
    ratings: await many('SELECT * FROM ratings WHERE user_id=$1', [id]),
    payments: await many('SELECT id,purpose,amount_minor,currency,status,created_at FROM payments WHERE user_id=$1', [id]),
  };
  res.setHeader('Content-Disposition', 'attachment; filename="tazam-data-export.json"');
  res.json(data);
}));
users.delete('/me', ...requireAuth, ah(async (req, res) => {
  await tx(async (c) => {
    // Financial records are preserved (legal retention); personal data is anonymised.
    await c.query(`UPDATE users SET status='deleted', full_name='Deleted user', email=$2, phone=NULL, avatar_url=NULL, password_hash=NULL WHERE id=$1`,
      [req.user.id, `deleted+${req.user.id}@tazam.invalid`]);
    await c.query('UPDATE user_sessions SET revoked_at=now() WHERE user_id=$1', [req.user.id]);
    await c.query('DELETE FROM watch_progress WHERE user_id=$1', [req.user.id]);
    await c.query(`UPDATE subscriptions SET cancel_at_period_end=true WHERE user_id=$1 AND status='active'`, [req.user.id]);
  });
  await audit(req, 'account.delete', 'user', req.user.id);
  ok(res, { deleted: true });
}));

export default r;
