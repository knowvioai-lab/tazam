import { Router } from 'express';
import { z } from 'zod';
import crypto from 'node:crypto';
import { ah, ok, one, many, q, tx, validate, requireRole, bad, notFound, forbidden, paginate, audit, notify, getConfig, clearConfigCache, isProd, DEFAULT_CONFIG, slugify } from '../lib/core.js';
import { postLedger, acct, walletOf } from '../lib/finance.js';
import { allocateSubscriptions, settlePeriods, refundPayment } from '../lib/revenue.js';
import { transitionWithdrawal } from './wallet.js';
import { runJob } from '../jobs.js';

const r = Router();
const staff = requireRole('admin', 'moderator', 'finance');
const mod = requireRole('admin', 'moderator');
const fin = requireRole('admin', 'finance');
const sup = requireRole('admin');

// ─── TOTP multi-factor authentication for sensitive financial operations (PRD §26.3) ───
const b32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const toB32 = (buf) => { let bits = '', out = ''; for (const b of buf) bits += b.toString(2).padStart(8, '0'); for (let i = 0; i + 5 <= bits.length; i += 5) out += b32[parseInt(bits.slice(i, i + 5), 2)]; return out; };
const fromB32 = (s) => { let bits = ''; for (const c of s.replace(/=+$/, '')) bits += b32.indexOf(c).toString(2).padStart(5, '0'); const out = []; for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2)); return Buffer.from(out); };
function totp(secret, step = Math.floor(Date.now() / 30000)) {
  const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', fromB32(secret)).update(b).digest();
  const o = h[h.length - 1] & 0xf;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0');
}
const totpOk = (secret, code) => [-1, 0, 1].some((d) => totp(secret, Math.floor(Date.now() / 30000) + d) === String(code));
const requireMfa = (req, _res, next) => {
  const u = req.user;
  if (!u.mfa_secret) return next(isProd ? forbidden('Enable two-factor authentication to perform financial operations') : undefined);
  if (!totpOk(u.mfa_secret, req.get('X-MFA-Code'))) return next(forbidden('A valid two-factor code (X-MFA-Code) is required for this action'));
  next();
};
r.post('/mfa/setup', ...staff, ah(async (req, res) => {
  const secret = toB32(crypto.randomBytes(20));
  await q(`UPDATE users SET mfa_secret=NULL WHERE id=$1`, [req.user.id]);
  req.app.locals.pendingMfa = { ...(req.app.locals.pendingMfa || {}), [req.user.id]: secret };
  ok(res, { secret, otpauth_url: `otpauth://totp/Tazam:${encodeURIComponent(req.user.email)}?secret=${secret}&issuer=Tazam` });
}));
r.post('/mfa/enable', ...staff, ah(async (req, res) => {
  const secret = req.app.locals.pendingMfa?.[req.user.id];
  if (!secret || !totpOk(secret, req.body?.code)) throw bad('Invalid code');
  await q('UPDATE users SET mfa_secret=$2 WHERE id=$1', [req.user.id, secret]);
  await audit(req, 'mfa.enable', 'user', req.user.id);
  ok(res, { enabled: true });
}));

// ─── Overview (PRD §26.1) ───
r.get('/overview', ...staff, ah(async (req, res) => {
  const [counts, growth, revenue, ledger] = await Promise.all([
    one(`SELECT (SELECT count(*) FROM users WHERE status<>'deleted')::int users,
      (SELECT count(DISTINCT user_id) FROM entitlements WHERE scope_type='premium' AND revoked_at IS NULL AND starts_at<=now() AND expires_at>now())::int premium_subscribers,
      (SELECT count(*) FROM creator_profiles WHERE status='approved')::int creators,
      (SELECT count(*) FROM creator_profiles WHERE status IN ('pending','under_review'))::int creator_applications,
      (SELECT count(*) FROM productions WHERE status='published')::int published,
      (SELECT count(*) FROM productions WHERE status='pending_review')::int + (SELECT count(*) FROM episodes WHERE status='pending_review')::int + (SELECT count(*) FROM discovery_clips WHERE status='pending_review')::int pending_moderation,
      (SELECT count(*) FROM content_reports WHERE status IN ('open','investigating'))::int open_reports,
      (SELECT count(*) FROM withdrawals WHERE status IN ('pending','under_review','approved'))::int pending_withdrawals,
      (SELECT count(*) FROM fraud_flags WHERE status='open')::int fraud_flags,
      (SELECT count(*) FROM appeals WHERE status='open')::int open_appeals`),
    many(`SELECT d::date date, (SELECT count(*) FROM users WHERE created_at::date<=d::date)::int users,
      (SELECT count(DISTINCT user_id) FROM entitlements WHERE scope_type='premium' AND starts_at::date<=d::date AND expires_at::date>d::date AND revoked_at IS NULL)::int subscribers
      FROM generate_series(current_date - 29, current_date, '1 day') d`),
    one(`SELECT coalesce(sum(gross_cents) FILTER (WHERE purpose='subscription' AND confirmed_at > date_trunc('month', now())),0)::bigint subscription_receipts_mtd,
      coalesce(sum(gross_cents) FILTER (WHERE confirmed_at > date_trunc('month', now())),0)::bigint gross_mtd FROM payments WHERE status IN ('succeeded','partially_refunded')`),
    many(`SELECT split_part(account, ':', 1) || CASE WHEN account LIKE 'creator:%' THEN ':' || split_part(account, ':', 3) ELSE ':' || split_part(account, ':', 2) END acct, sum(amount_cents)::bigint bal FROM financial_ledger GROUP BY 1`),
  ]);
  ok(res, { counts, growth, revenue, ledger: Object.fromEntries(ledger.map((l) => [l.acct, Number(l.bal)])) });
}));

// ─── Users ───
r.get('/users', ...staff, ah(async (req, res) => {
  const { limit, offset } = paginate(req, 30, 100);
  const s = req.query.q ? `%${req.query.q}%` : null;
  ok(res, await many(`SELECT u.id, u.full_name, u.username, u.email, u.country, u.status, u.created_at, u.email_verified, array_agg(r.role) roles,
      EXISTS (SELECT 1 FROM entitlements e WHERE e.user_id=u.id AND e.scope_type='premium' AND e.revoked_at IS NULL AND e.expires_at>now()) premium
    FROM users u LEFT JOIN user_roles r ON r.user_id=u.id WHERE ($1::text IS NULL OR u.username ILIKE $1 OR u.email ILIKE $1 OR u.full_name ILIKE $1) AND ($2::text IS NULL OR u.status=$2)
    GROUP BY u.id ORDER BY u.created_at DESC LIMIT $3 OFFSET $4`, [s, req.query.status || null, limit, offset]));
}));
r.get('/users/:id', ...staff, ah(async (req, res) => {
  const u = await one(`SELECT id, full_name, username, email, phone, country, date_of_birth, status, email_verified, created_at FROM users WHERE id=$1`, [req.params.id]);
  if (!u) throw notFound();
  ok(res, { ...u, roles: (await many('SELECT role FROM user_roles WHERE user_id=$1', [u.id])).map((x) => x.role),
    subscriptions: await many('SELECT s.*, p.name FROM subscriptions s JOIN subscription_plans p ON p.id=s.plan_id WHERE user_id=$1 ORDER BY created_at DESC', [u.id]),
    payments: await many('SELECT id, purpose, status, gross_cents, currency, amount_minor, created_at FROM payments WHERE user_id=$1 ORDER BY created_at DESC LIMIT 20', [u.id]),
    reports_against: await many(`SELECT case_number, category, status, created_at FROM content_reports WHERE target_type='user' AND target_id=$1`, [u.id]),
    fraud_flags: await many('SELECT * FROM fraud_flags WHERE user_id=$1 ORDER BY created_at DESC LIMIT 20', [u.id]) });
}));
r.post('/users/:id/status', ...mod, ah(async (req, res) => {
  const d = validate(z.object({ status: z.enum(['active', 'restricted', 'suspended']), reason: z.string().min(3) }), req.body);
  const u = await one('UPDATE users SET status=$2 WHERE id=$1 RETURNING id', [req.params.id, d.status]);
  if (!u) throw notFound();
  if (d.status === 'suspended') await q('UPDATE user_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [u.id]);
  await notify(u.id, 'moderation', `Account ${d.status}`, d.reason);
  await audit(req, `user.${d.status}`, 'user', u.id, { reason: d.reason });
  ok(res, { status: d.status });
}));
r.post('/users/:id/roles', ...sup, ah(async (req, res) => {
  const d = validate(z.object({ roles: z.array(z.enum(['viewer', 'creator', 'moderator', 'finance', 'admin'])) }), req.body);
  await tx(async (c) => {
    await c.query(`DELETE FROM user_roles WHERE user_id=$1 AND role IN ('moderator','finance','admin')`, [req.params.id]);
    for (const role of d.roles) await c.query('INSERT INTO user_roles VALUES ($1,$2) ON CONFLICT DO NOTHING', [req.params.id, role]);
    await audit(req, 'user.roles', 'user', req.params.id, d, c);
  });
  ok(res, d);
}));

// ─── Creators ───
r.get('/creators', ...staff, ah(async (req, res) => {
  ok(res, await many(`SELECT cp.*, u.email, u.username, (SELECT count(*) FROM productions p WHERE p.creator_id=cp.id)::int productions,
      (SELECT count(*) FROM creator_follows f WHERE f.creator_id=cp.id)::int followers FROM creator_profiles cp JOIN users u ON u.id=cp.user_id
    WHERE ($1::text IS NULL OR cp.status=$1) ORDER BY CASE cp.status WHEN 'under_review' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, cp.created_at DESC LIMIT 200`, [req.query.status || null]));
}));
r.post('/creators/:id/decision', ...mod, ah(async (req, res) => {
  const d = validate(z.object({ status: z.enum(['approved', 'rejected', 'suspended', 'restricted', 'under_review']), note: z.string().optional(),
    verified: z.boolean().optional(), monetization_enabled: z.boolean().optional() }), req.body);
  const c = await one('SELECT * FROM creator_profiles WHERE id=$1', [req.params.id]);
  if (!c) throw notFound();
  if (['rejected', 'suspended', 'restricted'].includes(d.status) && !d.note) throw bad('Give the creator a reason');
  await tx(async (cl) => {
    await cl.query(`UPDATE creator_profiles SET status=$2, review_note=$3, reviewed_by=$4, verified=coalesce($5, verified), monetization_enabled=coalesce($6, monetization_enabled) WHERE id=$1`,
      [c.id, d.status, d.note || null, req.user.id, d.verified ?? (d.status === 'approved' ? true : null), d.monetization_enabled ?? (d.status === 'approved' ? true : null)]);
    if (d.status === 'approved') await cl.query(`INSERT INTO user_roles VALUES ($1,'creator') ON CONFLICT DO NOTHING`, [c.user_id]);
    // Suspension restricts publishing; unsettled earnings move to "held" at settlement for investigation
    if (d.status === 'suspended') await cl.query(`UPDATE productions SET status='suspended' WHERE creator_id=$1 AND status='published'`, [c.id]);
    if (c.status === 'suspended' && d.status === 'approved') await cl.query(`UPDATE productions SET status='published' WHERE creator_id=$1 AND status='suspended'`, [c.id]);
    await notify(c.user_id, 'creator_status', d.status === 'approved' ? 'You’re approved as a Tazam creator 🎉' : `Creator account ${d.status.replace('_', ' ')}`,
      d.note || (d.status === 'approved' ? 'Open Creator Studio to publish your first production.' : null), '/studio', cl);
    await audit(req, `creator.${d.status}`, 'creator', c.id, d, cl);
  });
  ok(res, { status: d.status });
}));

// ─── Content moderation (PRD §27) ───
r.get('/moderation/queue', ...mod, ah(async (req, res) => {
  const [productions, episodes, clips] = await Promise.all([
    many(`SELECT p.id, p.title, p.kind, p.content_type, p.synopsis, p.poster_url, p.banner_url, p.age_rating, p.access_type, p.price_cents, p.release_date, p.updated_at, p.video_asset_id, cp.display_name creator, cp.id creator_id,
        (SELECT row_to_json(a) FROM ai_disclosures a WHERE a.production_id=p.id) ai_disclosure,
        (SELECT automated_checks FROM moderation_reviews m WHERE m.target_id=p.id ORDER BY created_at DESC LIMIT 1) automated_checks,
        (SELECT count(*) FROM content_reports cr WHERE cr.target_id=p.id AND cr.status IN ('open','investigating'))::int open_reports
      FROM productions p JOIN creator_profiles cp ON cp.id=p.creator_id WHERE p.status='pending_review' ORDER BY p.updated_at`),
    many(`SELECT e.id, e.title, e.episode_number, s.season_number, e.access_type, e.thumbnail_url, e.release_date, e.video_asset_id, p.title series_title, p.age_rating, p.status series_status, cp.display_name creator
      FROM episodes e JOIN seasons s ON s.id=e.season_id JOIN productions p ON p.id=e.production_id JOIN creator_profiles cp ON cp.id=p.creator_id WHERE e.status='pending_review' ORDER BY e.created_at`),
    many(`SELECT dc.id, dc.title, dc.clip_type, dc.poster_url, dc.age_rating, dc.video_asset_id, va.thumbnail_url, cp.display_name creator, p.title parent_title FROM discovery_clips dc JOIN creator_profiles cp ON cp.id=dc.creator_id
      JOIN video_assets va ON va.id=dc.video_asset_id LEFT JOIN productions p ON p.id=dc.parent_production_id WHERE dc.status='pending_review' ORDER BY dc.created_at`),
  ]);
  ok(res, { productions, episodes, clips });
}));

async function publishFollowUps(type, id) {
  if (type === 'production') {
    const p = await one('SELECT p.*, cp.display_name, cp.user_id FROM productions p JOIN creator_profiles cp ON cp.id=p.creator_id WHERE p.id=$1', [id]);
    const fol = await many('SELECT user_id FROM creator_follows WHERE creator_id=$1', [p.creator_id]);
    for (const f of fol) await notify(f.user_id, p.kind === 'movie' ? 'new_movie' : 'new_series', `New from ${p.display_name}: ${p.title}`, p.synopsis.slice(0, 140), `/${p.kind === 'series' ? 'series' : 'title'}/${p.slug}`);
  }
  if (type === 'episode') {
    const e = await one(`SELECT e.*, p.title series_title, p.slug, s.season_number FROM episodes e JOIN productions p ON p.id=e.production_id JOIN seasons s ON s.id=e.season_id WHERE e.id=$1`, [id]);
    const fol = await many('SELECT user_id FROM series_follows WHERE production_id=$1', [e.production_id]);
    for (const f of fol) await notify(f.user_id, 'new_episode', `New episode: ${e.series_title} S${e.season_number}E${e.episode_number}`, e.title, `/watch/episode/${e.id}`);
  }
}
export { publishFollowUps };

r.post('/moderation/:type/:id/decision', ...mod, ah(async (req, res) => {
  const { type, id } = req.params;
  const d = validate(z.object({ decision: z.enum(['approved', 'changes_required', 'rejected', 'suspended', 'reinstated']), reason: z.string().optional() }), req.body);
  if (d.decision !== 'approved' && d.decision !== 'reinstated' && !d.reason) throw bad('A reason is required so the creator understands the decision');
  const table = { production: 'productions', episode: 'episodes', clip: 'discovery_clips' }[type];
  if (!table) throw bad('Invalid type');
  const row = await one(`SELECT * FROM ${table} WHERE id=$1`, [id]);
  if (!row) throw notFound();
  let status = { approved: 'published', changes_required: 'changes_required', rejected: 'rejected', suspended: 'suspended', reinstated: 'published' }[d.decision];
  const future = row.release_date && new Date(row.release_date) > new Date();
  if (status === 'published' && future && type !== 'clip') status = 'scheduled';
  await tx(async (c) => {
    await c.query(`UPDATE ${table} SET status=$2, review_note=$3, published_at=CASE WHEN $2='published' THEN coalesce(published_at, now()) ELSE published_at END WHERE id=$1`, [id, status, d.reason || null]);
    // approving an episode also publishes the series shell if it was waiting for review
    if (type === 'episode' && ['published', 'scheduled'].includes(status)) await c.query(`UPDATE productions SET status='published', published_at=coalesce(published_at, now()), production_status=coalesce(production_status,'ongoing') WHERE id=$1 AND status IN ('pending_review','draft','approved')`, [row.production_id]);
    await c.query('INSERT INTO moderation_reviews (target_type, target_id, moderator_id, decision, reason) VALUES ($1,$2,$3,$4,$5)', [type, id, req.user.id, d.decision, d.reason || null]);
    await audit(req, `moderation.${d.decision}`, type, id, { reason: d.reason }, c);
  });
  const owner = await one(type === 'production' ? 'SELECT cp.user_id FROM productions p JOIN creator_profiles cp ON cp.id=p.creator_id WHERE p.id=$1'
    : type === 'episode' ? 'SELECT cp.user_id FROM episodes e JOIN productions p ON p.id=e.production_id JOIN creator_profiles cp ON cp.id=p.creator_id WHERE e.id=$1'
      : 'SELECT cp.user_id FROM discovery_clips d JOIN creator_profiles cp ON cp.id=d.creator_id WHERE d.id=$1', [id]);
  const title = row.title;
  const msg = { published: `“${title}” is live!`, scheduled: `“${title}” is approved and scheduled for ${new Date(row.release_date).toDateString()}.`, changes_required: `Changes requested for “${title}”`, rejected: `“${title}” was not approved`, suspended: `“${title}” was suspended` }[status];
  await notify(owner.user_id, ['published', 'scheduled'].includes(status) ? 'content_approved' : 'content_rejected', msg, d.reason || null, '/studio/content');
  if (status === 'published') await publishFollowUps(type, id);
  ok(res, { status });
}));

// Reports & appeals
r.get('/reports', ...mod, ah(async (req, res) => {
  ok(res, await many(`SELECT cr.*, u.username reporter, coalesce(p.title, dc.title, e.title, cp.display_name, ru.username, left(cm.body, 80)) target_label
    FROM content_reports cr LEFT JOIN users u ON u.id=cr.reporter_id LEFT JOIN productions p ON cr.target_type='production' AND p.id=cr.target_id
    LEFT JOIN discovery_clips dc ON cr.target_type='clip' AND dc.id=cr.target_id LEFT JOIN episodes e ON cr.target_type='episode' AND e.id=cr.target_id
    LEFT JOIN creator_profiles cp ON cr.target_type='creator' AND cp.id=cr.target_id LEFT JOIN users ru ON cr.target_type='user' AND ru.id=cr.target_id
    LEFT JOIN comments cm ON cr.target_type='comment' AND cm.id=cr.target_id
    WHERE ($1::text IS NULL OR cr.status=$1) ORDER BY cr.created_at DESC LIMIT 200`, [req.query.status || null]));
}));
r.post('/reports/:id/decision', ...mod, ah(async (req, res) => {
  const d = validate(z.object({ action: z.enum(['investigate', 'dismiss', 'restrict_content', 'remove_content', 'hide_comment', 'suspend_account']), reason: z.string().min(3), evidence: z.string().optional() }), req.body);
  const rep = await one('SELECT * FROM content_reports WHERE id=$1', [req.params.id]);
  if (!rep) throw notFound();
  await tx(async (c) => {
    const t = rep.target_type, id = rep.target_id;
    if (['restrict_content', 'remove_content'].includes(d.action)) {
      const st = d.action === 'remove_content' ? 'suspended' : 'unpublished';
      if (t === 'production') await c.query('UPDATE productions SET status=$2, review_note=$3 WHERE id=$1', [id, st, d.reason]);
      if (t === 'episode') await c.query('UPDATE episodes SET status=$2, review_note=$3 WHERE id=$1', [id, st, d.reason]);
      if (t === 'clip') await c.query(`UPDATE discovery_clips SET status='suspended', review_note=$2 WHERE id=$1`, [id, d.reason]);
    }
    if (d.action === 'hide_comment' && t === 'comment') await c.query(`UPDATE comments SET status='hidden' WHERE id=$1`, [id]);
    if (d.action === 'suspend_account') {
      if (t === 'creator') await c.query(`UPDATE creator_profiles SET status='suspended', review_note=$2 WHERE id=$1`, [id, d.reason]);
      if (t === 'user') await c.query(`UPDATE users SET status='suspended' WHERE id=$1`, [id]);
    }
    const status = d.action === 'investigate' ? 'investigating' : d.action === 'dismiss' ? 'dismissed' : 'actioned';
    await c.query(`UPDATE content_reports SET status=$2, decision=$3, decision_reason=$4, evidence=$5, moderator_id=$6, resolved_at=CASE WHEN $2 IN ('dismissed','actioned') THEN now() END WHERE id=$1`,
      [rep.id, status, d.action, d.reason, d.evidence || null, req.user.id]);
    if (rep.reporter_id && status !== 'investigating') await notify(rep.reporter_id, 'report_update', `Update on report ${rep.case_number}`, status === 'actioned' ? 'We took action. Thank you for helping keep Tazam safe.' : 'We reviewed your report and found no violation.', null, c);
    await audit(req, `report.${d.action}`, 'report', rep.id, d, c);
  });
  ok(res, { updated: true });
}));
r.get('/appeals', ...mod, ah(async (req, res) => {
  ok(res, await many(`SELECT a.*, u.username FROM appeals a JOIN users u ON u.id=a.user_id ORDER BY a.status='open' DESC, a.created_at DESC LIMIT 100`));
}));
r.post('/appeals/:id/decision', ...mod, ah(async (req, res) => {
  const d = validate(z.object({ outcome: z.enum(['upheld', 'overturned']), reason: z.string().min(3) }), req.body);
  const a = await one(`UPDATE appeals SET status=$2, decision_reason=$3, decided_by=$4 WHERE id=$1 AND status='open' RETURNING *`, [req.params.id, d.outcome, d.reason, req.user.id]);
  if (!a) throw notFound();
  if (d.outcome === 'overturned') {
    if (a.target_type === 'production') await q(`UPDATE productions SET status='published' WHERE id=$1 AND status IN ('rejected','suspended','unpublished')`, [a.target_id]);
    if (a.target_type === 'creator') await q(`UPDATE creator_profiles SET status='approved' WHERE id=$1`, [a.target_id]);
    if (a.target_type === 'fraud') await q(`UPDATE fraud_flags SET status='cleared' WHERE creator_id=$1 AND status='open'`, [a.target_id]);
  }
  await notify(a.user_id, 'appeal', `Appeal ${d.outcome === 'overturned' ? 'successful' : 'decision'}`, d.reason);
  await audit(req, `appeal.${d.outcome}`, 'appeal', a.id, d);
  ok(res, a);
}));
r.get('/fraud-flags', ...staff, ah(async (req, res) => {
  ok(res, await many(`SELECT f.*, u.username, cp.display_name creator FROM fraud_flags f LEFT JOIN users u ON u.id=f.user_id LEFT JOIN creator_profiles cp ON cp.id=f.creator_id ORDER BY f.status='open' DESC, f.created_at DESC LIMIT 200`));
}));
r.post('/fraud-flags/:id', ...staff, ah(async (req, res) => {
  const d = validate(z.object({ status: z.enum(['cleared', 'confirmed']), note: z.string().optional() }), req.body);
  const f = await one('UPDATE fraud_flags SET status=$2, details=coalesce(details,$4::jsonb) || $3::jsonb WHERE id=$1 RETURNING *', [req.params.id, d.status, JSON.stringify({ resolution: d.note || null, by: req.user.id }), '{}']);
  if (!f) throw notFound();
  // Confirmed abuse: exclude the session's watch time from monetization (earnings are held, never silently confiscated)
  if (d.status === 'confirmed' && f.session_id) await q(`UPDATE qualified_watch_records SET eligibility_status='flagged' WHERE session_id=$1`, [f.session_id]);
  await audit(req, `fraud.${d.status}`, 'fraud_flag', f.id, d);
  ok(res, f);
}));

// ─── Plans & pricing (super admin) ───
r.get('/plans', ...staff, ah(async (req, res) => {
  const plans = await many('SELECT * FROM subscription_plans ORDER BY price_cents');
  for (const p of plans) p.regional = await many('SELECT * FROM regional_prices WHERE plan_id=$1 ORDER BY country', [p.id]);
  ok(res, plans);
}));
r.patch('/plans/:id', ...sup, ah(async (req, res) => {
  const d = validate(z.object({ name: z.string().optional(), price_cents: z.number().int().min(0).optional(), active: z.boolean().optional(), features: z.array(z.string()).optional(),
    promo_percent_off: z.number().int().min(0).max(100).optional(), promo_ends_at: z.string().nullable().optional() }), req.body);
  const k = Object.keys(d);
  if (k.length) await q(`UPDATE subscription_plans SET ${k.map((x, i) => `${x}=$${i + 2}`).join(',')} WHERE id=$1`, [req.params.id, ...k.map((x) => d[x])]);
  await audit(req, 'plan.update', 'plan', req.params.id, d);
  ok(res, await one('SELECT * FROM subscription_plans WHERE id=$1', [req.params.id]));
}));
r.put('/plans/:id/regional/:country', ...sup, ah(async (req, res) => {
  const d = validate(z.object({ currency: z.string().length(3), amount_minor: z.number().int().positive(), usd_rate: z.number().positive(), available: z.boolean().default(true) }), req.body);
  await q(`INSERT INTO regional_prices (plan_id, country, currency, amount_minor, usd_rate, available) VALUES ($1,$2,$3,$4,$5,$6)
    ON CONFLICT (plan_id, country) DO UPDATE SET currency=$3, amount_minor=$4, usd_rate=$5, available=$6`, [req.params.id, req.params.country, d.currency.toUpperCase(), d.amount_minor, d.usd_rate, d.available]);
  await audit(req, 'plan.regional_price', 'plan', req.params.id, { country: req.params.country, ...d });
  ok(res, { saved: true });
}));
r.get('/subscriptions', ...staff, ah(async (req, res) => {
  ok(res, await many(`SELECT s.*, u.username, u.email, p.name plan FROM subscriptions s JOIN users u ON u.id=s.user_id JOIN subscription_plans p ON p.id=s.plan_id
    WHERE ($1::text IS NULL OR s.status=$1) ORDER BY s.updated_at DESC LIMIT 200`, [req.query.status || null]));
}));

// ─── Finance (PRD §26.2 revenue, ledger, withdrawals) ───
r.get('/finance/summary', ...fin, ah(async (req, res) => {
  const bal = await many(`SELECT CASE WHEN account LIKE 'creator:%' THEN 'creators:' || split_part(account,':',3) ELSE account END acct, sum(amount_cents)::bigint bal FROM financial_ledger GROUP BY 1 ORDER BY 1`);
  const recon = await one(`SELECT (SELECT coalesce(sum(gross_cents - tax_cents - fee_cents),0) FROM payments WHERE status IN ('succeeded','refunded','partially_refunded','charged_back'))::bigint payments_net,
      (SELECT coalesce(-sum(amount_cents),0) FROM financial_ledger WHERE account='provider:clearing' AND entry_type='payment_received')::bigint ledger_received,
      (SELECT coalesce(sum(amount_cents),0) FROM financial_ledger WHERE account='provider:clearing' AND entry_type IN ('refund','chargeback'))::bigint ledger_reversed,
      (SELECT coalesce(sum(amount_cents),0) FROM financial_ledger)::bigint ledger_sum,
      (SELECT count(*) FROM (SELECT transaction_group_id FROM financial_ledger GROUP BY 1 HAVING sum(amount_cents)<>0) x)::int unbalanced_groups`);
  const unallocated = await one(`SELECT count(*)::int c, coalesce(sum(gross_cents),0)::bigint gross FROM payments WHERE purpose='subscription' AND status='succeeded' AND allocated_at IS NULL`);
  const periods = await many('SELECT * FROM settlement_periods ORDER BY starts_at DESC LIMIT 12');
  const rules = await many('SELECT * FROM revenue_share_rules ORDER BY revenue_type, version DESC');
  ok(res, { balances: Object.fromEntries(bal.map((b) => [b.acct, Number(b.bal)])), reconciliation: { ...recon, reconciled: Number(recon.payments_net) === Number(recon.ledger_received) && Number(recon.ledger_sum) === 0 && recon.unbalanced_groups === 0 },
    unallocated, periods, rules });
}));
r.get('/finance/payments', ...fin, ah(async (req, res) => {
  const { limit, offset } = paginate(req, 50, 200);
  ok(res, await many(`SELECT p.*, u.username, cp.display_name creator FROM payments p JOIN users u ON u.id=p.user_id LEFT JOIN creator_profiles cp ON cp.id=p.creator_id
    WHERE ($1::text IS NULL OR p.status=$1) AND ($2::text IS NULL OR p.purpose=$2) ORDER BY p.created_at DESC LIMIT $3 OFFSET $4`, [req.query.status || null, req.query.purpose || null, limit, offset]));
}));
r.post('/finance/payments/:id/refund', ...fin, requireMfa, ah(async (req, res) => {
  const d = validate(z.object({ amount_cents: z.number().int().positive().optional(), reason: z.string().min(3), kind: z.enum(['refund', 'chargeback']).default('refund') }), req.body);
  const out = await refundPayment(req.params.id, d.amount_cents, { kind: d.kind, reason: d.reason, actorId: req.user.id }).catch((e) => { throw bad(e.message); });
  await audit(req, `payment.${d.kind}`, 'payment', req.params.id, d);
  ok(res, out);
}));
r.get('/finance/ledger', ...fin, ah(async (req, res) => {
  const { limit, offset } = paginate(req, 100, 500);
  ok(res, await many(`SELECT l.*, cp.display_name creator FROM financial_ledger l LEFT JOIN creator_profiles cp ON cp.id=l.creator_id
    WHERE ($1::text IS NULL OR l.account ILIKE $1) AND ($2::uuid IS NULL OR l.creator_id=$2) ORDER BY l.id DESC LIMIT $3 OFFSET $4`,
    [req.query.account ? `%${req.query.account}%` : null, req.query.creator_id || null, limit, offset]));
}));
r.post('/finance/adjustments', ...fin, requireMfa, ah(async (req, res) => {
  // Corrections are new, balanced entries — historical entries are never edited (PRD §26.3)
  const d = validate(z.object({ creator_id: z.string().uuid(), amount_cents: z.number().int().refine((v) => v !== 0), bucket: z.enum(['pending', 'available', 'held']), reason: z.string().min(5) }), req.body);
  const gid = await tx((c) => postLedger(c, [
    { account: acct[d.bucket](d.creator_id), creator_id: d.creator_id, amount: d.amount_cents, entry_type: 'manual_adjustment' },
    { account: 'platform:adjustments', amount: -d.amount_cents, entry_type: 'manual_adjustment' },
  ], { reference_type: 'adjustment', reference_id: d.reason.slice(0, 60), memo: d.reason, created_by: req.user.id }));
  await audit(req, 'ledger.adjustment', 'creator', d.creator_id, d);
  ok(res, { transaction_group_id: gid });
}));
r.post('/finance/hold/:creatorId', ...fin, requireMfa, ah(async (req, res) => {
  const d = validate(z.object({ action: z.enum(['hold', 'release']), amount_cents: z.number().int().positive(), reason: z.string().min(3) }), req.body);
  const w = await walletOf(req.params.creatorId);
  const [from, to] = d.action === 'hold' ? ['available', 'held'] : ['held', 'available'];
  if (w[`${from}_cents`] < d.amount_cents) throw bad(`Only ${(w[`${from}_cents`] / 100).toFixed(2)} in ${from}`);
  await tx((c) => postLedger(c, [
    { account: acct[from](req.params.creatorId), creator_id: req.params.creatorId, amount: -d.amount_cents, entry_type: `funds_${d.action}` },
    { account: acct[to](req.params.creatorId), creator_id: req.params.creatorId, amount: d.amount_cents, entry_type: `funds_${d.action}` },
  ], { reference_type: 'investigation', memo: d.reason, created_by: req.user.id }));
  await audit(req, `funds.${d.action}`, 'creator', req.params.creatorId, d);
  ok(res, await walletOf(req.params.creatorId));
}));
r.get('/finance/creators', ...fin, ah(async (req, res) => {
  const rows = await many(`SELECT cp.id, cp.display_name, cp.handle, cp.status, cp.verified, cp.monetization_enabled FROM creator_profiles cp WHERE cp.status IN ('approved','suspended','restricted') ORDER BY cp.display_name`);
  for (const r0 of rows) r0.wallet = await walletOf(r0.id);
  ok(res, rows);
}));
r.get('/withdrawals', ...fin, ah(async (req, res) => {
  ok(res, await many(`SELECT w.*, cp.display_name creator, cp.handle, pa.method, pa.bank_name, pa.account_name, pa.account_last4, ru.username reviewer FROM withdrawals w JOIN creator_profiles cp ON cp.id=w.creator_id
    LEFT JOIN payout_accounts pa ON pa.id=w.payout_account_id LEFT JOIN users ru ON ru.id=w.reviewed_by WHERE ($1::text IS NULL OR w.status=$1) ORDER BY w.created_at DESC LIMIT 200`, [req.query.status || null]));
}));
r.post('/withdrawals/:id/:action', ...fin, requireMfa, ah(async (req, res) => {
  if (!['review', 'approve', 'reject', 'process', 'fail', 'mark_paid'].includes(req.params.action)) throw bad('Unknown action');
  ok(res, await transitionWithdrawal(req, req.params.id, req.params.action, req.body?.reason));
}));
r.post('/finance/revenue-rules', ...sup, requireMfa, ah(async (req, res) => {
  const d = validate(z.object({ revenue_type: z.enum(['subscription', 'premiere', 'fanclub', 'tip', 'advertising']), creator_bps: z.number().int().min(0).max(10000), effective_at: z.string().optional() }), req.body);
  const v = await one('SELECT coalesce(max(version),0)+1 v FROM revenue_share_rules WHERE revenue_type=$1', [d.revenue_type]);
  // New versions never alter finalized allocations; each allocation records the rule it used.
  const rule = await one(`INSERT INTO revenue_share_rules (revenue_type, creator_bps, platform_bps, version, effective_at, created_by) VALUES ($1,$2,$3,$4,coalesce($5::timestamptz, now()),$6) RETURNING *`,
    [d.revenue_type, d.creator_bps, 10000 - d.creator_bps, v.v, d.effective_at || null, req.user.id]);
  await audit(req, 'revenue_rule.create', 'revenue_rule', rule.id, d);
  ok(res, rule);
}));
r.post('/finance/run/:job', ...fin, ah(async (req, res) => {
  const demo = !isProd && req.body?.demo === true;
  let out;
  if (req.params.job === 'allocate') out = await allocateSubscriptions({ force: demo });
  else if (req.params.job === 'settle') out = await settlePeriods({ skipHold: demo });
  else throw bad('Unknown job');
  await audit(req, `finance.run.${req.params.job}`, 'job', req.params.job, { demo });
  ok(res, out);
}));

// ─── Homepage, Top 10, recommendations, genres, config ───
r.get('/homepage', ...staff, ah(async (req, res) => ok(res, await many('SELECT * FROM homepage_sections ORDER BY position'))));
r.put('/homepage', ...sup, ah(async (req, res) => {
  const d = validate(z.array(z.object({ key: z.string(), title: z.string(), enabled: z.boolean(), position: z.number().int() })), req.body);
  await tx(async (c) => { for (const s of d) await c.query('UPDATE homepage_sections SET title=$2, enabled=$3, position=$4 WHERE key=$1', [s.key, s.title, s.enabled, s.position]); await audit(req, 'homepage.update', 'homepage', null, d, c); });
  ok(res, await many('SELECT * FROM homepage_sections ORDER BY position'));
}));
r.get('/config', ...staff, ah(async (req, res) => ok(res, await getConfig())));
r.patch('/config', ...sup, ah(async (req, res) => {
  const allowed = Object.keys(DEFAULT_CONFIG);
  const entries = Object.entries(req.body || {}).filter(([k]) => allowed.includes(k));
  if (!entries.length) throw bad('No valid settings');
  if (req.body.rec_weights) {
    const sum = Object.values(req.body.rec_weights).reduce((a, b) => a + Number(b), 0);
    if (Math.abs(sum - 1) > 0.01) throw bad('Recommendation weights must add up to 100%');
  }
  for (const [k, v] of entries) await q(`INSERT INTO system_config (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2, updated_at=now()`, [k, JSON.stringify(v)]);
  clearConfigCache();
  await audit(req, 'config.update', 'config', null, Object.fromEntries(entries));
  ok(res, await getConfig());
}));
r.post('/jobs/:name', ...sup, ah(async (req, res) => ok(res, await runJob(req.params.name, { manual: true }))));
r.get('/top-ten', ...staff, ah(async (req, res) => {
  const latest = await one('SELECT batch_id, calculated_at, period_start, period_end FROM trending_rankings ORDER BY calculated_at DESC LIMIT 1');
  ok(res, { ...latest, items: latest ? await many(`SELECT t.*, p.title, p.sponsored FROM trending_rankings t JOIN productions p ON p.id=t.production_id WHERE batch_id=$1 ORDER BY rank`, [latest.batch_id]) : [] });
}));
r.get('/genres', ...staff, ah(async (req, res) => ok(res, await many(`SELECT g.*, (SELECT count(*) FROM production_genres pg WHERE pg.genre_id=g.id)::int titles FROM genres g ORDER BY name`))));
r.post('/genres', ...sup, ah(async (req, res) => {
  const { name } = validate(z.object({ name: z.string().min(2).max(40) }), req.body);
  ok(res, await one('INSERT INTO genres (name, slug) VALUES ($1,$2) RETURNING *', [name, slugify(name)]));
}));
r.patch('/genres/:id', ...sup, ah(async (req, res) => {
  const d = validate(z.object({ name: z.string().min(2).max(40).optional(), active: z.boolean().optional(), merge_into: z.number().int().optional() }), req.body);
  if (d.merge_into) {
    await tx(async (c) => {
      await c.query(`INSERT INTO production_genres (production_id, genre_id, is_primary) SELECT production_id, $2, is_primary FROM production_genres WHERE genre_id=$1 ON CONFLICT DO NOTHING`, [req.params.id, d.merge_into]);
      await c.query('DELETE FROM production_genres WHERE genre_id=$1', [req.params.id]);
      await c.query('UPDATE genres SET active=false WHERE id=$1', [req.params.id]);
    });
  } else {
    if (d.name) await q('UPDATE genres SET name=$2, slug=$3 WHERE id=$1', [req.params.id, d.name, slugify(d.name)]);
    if (d.active !== undefined) await q('UPDATE genres SET active=$2 WHERE id=$1', [req.params.id, d.active]);
  }
  await audit(req, 'genre.update', 'genre', req.params.id, d);
  ok(res, await one('SELECT * FROM genres WHERE id=$1', [req.params.id]));
}));
r.post('/productions/:id/sponsored', ...sup, ah(async (req, res) => {
  const p = await one('UPDATE productions SET sponsored=$2 WHERE id=$1 RETURNING id, sponsored', [req.params.id, !!req.body?.sponsored]);
  await audit(req, 'production.sponsored', 'production', req.params.id, req.body);
  ok(res, p);
}));
r.get('/content', ...staff, ah(async (req, res) => {
  ok(res, await many(`SELECT p.id, p.title, p.kind, p.status, p.access_type, p.sponsored, p.published_at, p.poster_url, cp.display_name creator,
      (SELECT count(DISTINCT user_id) FROM qualified_watch_records r WHERE r.production_id=p.id)::int viewers,
      (SELECT count(*) FROM episodes e WHERE e.production_id=p.id)::int episodes
    FROM productions p JOIN creator_profiles cp ON cp.id=p.creator_id WHERE ($1::text IS NULL OR p.status=$1) AND ($2::text IS NULL OR p.title ILIKE $2) ORDER BY p.updated_at DESC LIMIT 200`,
    [req.query.status || null, req.query.q ? `%${req.query.q}%` : null]));
}));

// Audit logs & support
r.get('/audit-logs', ...sup, ah(async (req, res) => {
  const { limit, offset } = paginate(req, 100, 500);
  ok(res, await many(`SELECT a.*, u.username actor FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id WHERE ($1::text IS NULL OR a.action ILIKE $1) ORDER BY a.id DESC LIMIT $2 OFFSET $3`,
    [req.query.q ? `%${req.query.q}%` : null, limit, offset]));
}));
r.get('/support', ...staff, ah(async (req, res) => ok(res, await many(`SELECT t.*, u.username, u.email FROM support_tickets t LEFT JOIN users u ON u.id=t.user_id ORDER BY t.status='open' DESC, t.created_at DESC LIMIT 200`))));
r.post('/support/:id', ...staff, ah(async (req, res) => {
  const d = validate(z.object({ response: z.string().min(2), status: z.enum(['pending', 'resolved']) }), req.body);
  const t = await one('UPDATE support_tickets SET response=$2, status=$3 WHERE id=$1 RETURNING *', [req.params.id, d.response, d.status]);
  if (t?.user_id) await notify(t.user_id, 'support', `Support: ${t.subject}`, d.response);
  ok(res, t);
}));

export default r;
