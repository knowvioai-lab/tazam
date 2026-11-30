import { Router } from 'express';
import { z } from 'zod';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { ah, ok, one, many, q, validate, requireAuth, optionalAuth, notFound, forbidden, bad, paginate, hasRole, notify, env } from '../lib/core.js';
import { CARD_COLS } from '../lib/catalog.js';

const r = Router();
const TARGETS = ['production', 'episode', 'clip'];
const commentLimiter = rateLimit({ windowMs: 60_000, limit: 10, keyGenerator: (req) => req.user?.id || ipKeyGenerator(req.ip), message: { success: false, error: { code: 'rate_limited', message: 'You are commenting too fast. Slow down a little.' } } });

async function targetOwner(type, id) {
  const sql = {
    production: 'SELECT cp.user_id, cp.id creator_id, p.title FROM productions p JOIN creator_profiles cp ON cp.id=p.creator_id WHERE p.id=$1',
    episode: 'SELECT cp.user_id, cp.id creator_id, e.title FROM episodes e JOIN productions p ON p.id=e.production_id JOIN creator_profiles cp ON cp.id=p.creator_id WHERE e.id=$1',
    clip: 'SELECT cp.user_id, cp.id creator_id, dc.title FROM discovery_clips dc JOIN creator_profiles cp ON cp.id=dc.creator_id WHERE dc.id=$1',
  }[type];
  if (!sql) throw bad('Invalid target type');
  const o = await one(sql, [id]);
  if (!o) throw notFound();
  return o;
}

// Likes
r.post('/likes', ...requireAuth, ah(async (req, res) => {
  const d = validate(z.object({ target_type: z.enum(TARGETS), target_id: z.string().uuid(), liked: z.boolean().optional() }), req.body);
  await targetOwner(d.target_type, d.target_id);
  const exists = await one('SELECT 1 FROM likes WHERE user_id=$1 AND target_type=$2 AND target_id=$3', [req.user.id, d.target_type, d.target_id]);
  const want = d.liked ?? !exists;
  if (want && !exists) await q('INSERT INTO likes (user_id,target_type,target_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [req.user.id, d.target_type, d.target_id]);
  if (!want && exists) await q('DELETE FROM likes WHERE user_id=$1 AND target_type=$2 AND target_id=$3', [req.user.id, d.target_type, d.target_id]);
  const c = await one('SELECT count(*)::int c FROM likes WHERE target_type=$1 AND target_id=$2', [d.target_type, d.target_id]);
  ok(res, { liked: want, count: c.c });
}));

// Comments (+ replies, creator moderation)
r.get('/comments', optionalAuth, ah(async (req, res) => {
  const { target_type, target_id } = req.query;
  if (!TARGETS.includes(target_type)) throw bad('Invalid target');
  const { limit, offset } = paginate(req, 30, 100);
  const blocked = req.user ? `AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.user_id='${req.user.id}' AND b.blocked_user_id=c.user_id)` : '';
  const rows = await many(`SELECT c.id, c.body, c.parent_id, c.created_at, c.status, json_build_object('id',u.id,'username',u.username,'full_name',u.full_name,'avatar_url',u.avatar_url) author,
      (SELECT count(*) FROM comments x WHERE x.parent_id=c.id AND x.status='visible')::int reply_count
    FROM comments c JOIN users u ON u.id=c.user_id WHERE c.target_type=$1 AND c.target_id=$2 AND c.status='visible' AND u.status<>'deleted' ${blocked}
    ORDER BY c.parent_id NULLS FIRST, c.created_at DESC LIMIT $3 OFFSET $4`, [target_type, target_id, limit * 3, offset]);
  const top = rows.filter((x) => !x.parent_id).slice(0, limit);
  top.forEach((t) => { t.replies = rows.filter((x) => x.parent_id === t.id).reverse(); });
  let canModerate = false;
  if (req.user) { const o = await targetOwner(target_type, target_id).catch(() => null); canModerate = o?.user_id === req.user.id || hasRole(req.user, 'admin', 'moderator'); }
  ok(res, top, { can_moderate: canModerate });
}));
r.post('/comments', ...requireAuth, commentLimiter, ah(async (req, res) => {
  const d = validate(z.object({ target_type: z.enum(TARGETS), target_id: z.string().uuid(), body: z.string().trim().min(1).max(2000), parent_id: z.string().uuid().optional() }), req.body);
  if (req.user.status === 'restricted') throw forbidden('Your account is restricted from commenting.');
  const owner = await targetOwner(d.target_type, d.target_id);
  if (await one('SELECT 1 FROM blocks WHERE user_id=$1 AND blocked_user_id=$2', [owner.user_id, req.user.id])) throw forbidden('You cannot comment here.');
  // simple spam guard: identical comment within 10 minutes
  if (await one(`SELECT 1 FROM comments WHERE user_id=$1 AND body=$2 AND created_at > now() - interval '10 minutes'`, [req.user.id, d.body])) throw bad('Duplicate comment');
  let parent = null;
  if (d.parent_id) { parent = await one('SELECT * FROM comments WHERE id=$1 AND target_id=$2', [d.parent_id, d.target_id]); if (!parent) throw notFound('Parent comment not found'); }
  const c = await one(`INSERT INTO comments (user_id,target_type,target_id,parent_id,body) VALUES ($1,$2,$3,$4,$5) RETURNING id, body, parent_id, created_at`,
    [req.user.id, d.target_type, d.target_id, parent?.parent_id || parent?.id || null, d.body]);
  if (parent && parent.user_id !== req.user.id) await notify(parent.user_id, 'comment_reply', `${req.user.username} replied to your comment`, d.body.slice(0, 120));
  else if (!parent && owner.user_id !== req.user.id) await notify(owner.user_id, 'new_comment', `New comment on ${owner.title}`, `${req.user.username}: ${d.body.slice(0, 120)}`);
  ok(res, { ...c, author: { id: req.user.id, username: req.user.username, full_name: req.user.full_name, avatar_url: req.user.avatar_url }, replies: [], reply_count: 0 });
}));
r.delete('/comments/:id', ...requireAuth, ah(async (req, res) => {
  const c = await one('SELECT * FROM comments WHERE id=$1', [req.params.id]);
  if (!c) throw notFound();
  const owner = await targetOwner(c.target_type, c.target_id);
  const mine = c.user_id === req.user.id;
  if (!mine && owner.user_id !== req.user.id && !hasRole(req.user, 'admin', 'moderator')) throw forbidden();
  await q(`UPDATE comments SET status=$2 WHERE id=$1`, [c.id, mine ? 'removed' : 'hidden']);
  ok(res, { removed: true });
}));

// Follows
r.post('/follows/creators/:id', ...requireAuth, ah(async (req, res) => {
  const c = await one(`SELECT id, user_id FROM creator_profiles WHERE id=$1 AND status='approved'`, [req.params.id]);
  if (!c) throw notFound();
  if (c.user_id === req.user.id) throw bad('You cannot follow yourself');
  const ex = await one('SELECT 1 FROM creator_follows WHERE user_id=$1 AND creator_id=$2', [req.user.id, c.id]);
  const want = req.body?.follow ?? !ex;
  if (want) await q('INSERT INTO creator_follows (user_id, creator_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [req.user.id, c.id]);
  else await q('DELETE FROM creator_follows WHERE user_id=$1 AND creator_id=$2', [req.user.id, c.id]);
  const n = await one('SELECT count(*)::int c FROM creator_follows WHERE creator_id=$1', [c.id]);
  ok(res, { following: want, followers: n.c });
}));
r.post('/follows/series/:id', ...requireAuth, ah(async (req, res) => {
  const p = await one(`SELECT id FROM productions WHERE id=$1 AND kind='series'`, [req.params.id]);
  if (!p) throw notFound();
  const ex = await one('SELECT 1 FROM series_follows WHERE user_id=$1 AND production_id=$2', [req.user.id, p.id]);
  const want = req.body?.follow ?? !ex;
  if (want) await q('INSERT INTO series_follows (user_id, production_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [req.user.id, p.id]);
  else await q('DELETE FROM series_follows WHERE user_id=$1 AND production_id=$2', [req.user.id, p.id]);
  ok(res, { following: want });
}));

// Watchlist & library
r.post('/watchlist/:productionId', ...requireAuth, ah(async (req, res) => {
  const p = await one('SELECT id FROM productions WHERE id=$1', [req.params.productionId]);
  if (!p) throw notFound();
  const ex = await one('SELECT 1 FROM watchlists WHERE user_id=$1 AND production_id=$2', [req.user.id, p.id]);
  const want = req.body?.saved ?? !ex;
  if (want) await q('INSERT INTO watchlists (user_id, production_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [req.user.id, p.id]);
  else await q('DELETE FROM watchlists WHERE user_id=$1 AND production_id=$2', [req.user.id, p.id]);
  ok(res, { saved: want });
}));
r.get('/library', ...requireAuth, ah(async (req, res) => {
  const uid = req.user.id;
  const [watchlist, history, purchased, following, series_following] = await Promise.all([
    many(`SELECT ${CARD_COLS} FROM watchlists w JOIN productions p ON p.id=w.production_id JOIN creator_profiles cp ON cp.id=p.creator_id WHERE w.user_id=$1 ORDER BY w.created_at DESC`, [uid]),
    many(`SELECT w.target_type, w.target_id, w.position_seconds, w.duration_seconds, w.completed, w.updated_at, e.title episode_title, e.episode_number, s.season_number, ${CARD_COLS}
      FROM watch_progress w JOIN productions p ON p.id=w.production_id JOIN creator_profiles cp ON cp.id=p.creator_id LEFT JOIN episodes e ON w.target_type='episode' AND e.id=w.target_id
      LEFT JOIN seasons s ON s.id=e.season_id WHERE w.user_id=$1 AND NOT w.hidden ORDER BY w.updated_at DESC LIMIT 100`, [uid]),
    many(`SELECT en.scope_type, en.expires_at, en.starts_at, coalesce(p.title, ep.title) title, coalesce(p.slug, pp.slug) slug, coalesce(p.poster_url, pp.poster_url) poster_url, coalesce(p.kind,'series') kind
      FROM entitlements en LEFT JOIN productions p ON en.scope_type='production' AND p.id=en.scope_id LEFT JOIN episodes ep ON en.scope_type='episode' AND ep.id=en.scope_id
      LEFT JOIN productions pp ON pp.id=ep.production_id WHERE en.user_id=$1 AND en.scope_type IN ('production','episode') AND en.revoked_at IS NULL ORDER BY en.starts_at DESC`, [uid]),
    many(`SELECT cp.id, cp.display_name, cp.handle, cp.avatar_url, cp.verified FROM creator_follows f JOIN creator_profiles cp ON cp.id=f.creator_id WHERE f.user_id=$1`, [uid]),
    many(`SELECT p.id, p.slug, p.title, p.poster_url FROM series_follows f JOIN productions p ON p.id=f.production_id WHERE f.user_id=$1`, [uid]),
  ]);
  ok(res, { watchlist, history, purchased, following, series_following });
}));

// Ratings (one editable rating per production)
r.put('/ratings/:productionId', ...requireAuth, ah(async (req, res) => {
  const { rating } = validate(z.object({ rating: z.number().int().min(1).max(5) }), req.body);
  const p = await one('SELECT id FROM productions WHERE id=$1', [req.params.productionId]);
  if (!p) throw notFound();
  await q(`INSERT INTO ratings (user_id, production_id, rating) VALUES ($1,$2,$3) ON CONFLICT (user_id, production_id) DO UPDATE SET rating=$3, updated_at=now()`, [req.user.id, p.id, rating]);
  ok(res, await one('SELECT round(avg(rating)::numeric,1) rating_avg, count(*)::int rating_count, $2::int my_rating FROM ratings WHERE production_id=$1', [p.id, rating]));
}));

// Reports (unique case id), blocks, not interested
r.post('/reports', ...requireAuth, ah(async (req, res) => {
  const d = validate(z.object({
    target_type: z.enum(['production', 'episode', 'clip', 'comment', 'creator', 'user']), target_id: z.string().uuid(),
    category: z.enum(['copyright', 'likeness', 'inappropriate', 'misleading_ai', 'harassment', 'spam', 'fraud', 'not_ai_generated', 'other']),
    details: z.string().max(2000).optional(),
  }), req.body);
  const rep = await one(`INSERT INTO content_reports (reporter_id, target_type, target_id, category, details) VALUES ($1,$2,$3,$4,$5) RETURNING id, case_number, status, created_at`,
    [req.user.id, d.target_type, d.target_id, d.category, d.details || null]);
  await notify(req.user.id, 'report_received', `Report ${rep.case_number} received`, 'Our moderation team will review it and let you know the outcome.');
  ok(res, rep);
}));
r.get('/reports/mine', ...requireAuth, ah(async (req, res) => ok(res, await many('SELECT case_number, target_type, category, status, decision, decision_reason, created_at FROM content_reports WHERE reporter_id=$1 ORDER BY created_at DESC', [req.user.id]))));
r.post('/blocks/:userId', ...requireAuth, ah(async (req, res) => {
  if (req.params.userId === req.user.id) throw bad('You cannot block yourself');
  const ex = await one('SELECT 1 FROM blocks WHERE user_id=$1 AND blocked_user_id=$2', [req.user.id, req.params.userId]);
  if (ex) await q('DELETE FROM blocks WHERE user_id=$1 AND blocked_user_id=$2', [req.user.id, req.params.userId]);
  else await q('INSERT INTO blocks VALUES ($1,$2) ON CONFLICT DO NOTHING', [req.user.id, req.params.userId]);
  ok(res, { blocked: !ex });
}));
r.post('/not-interested', ...requireAuth, ah(async (req, res) => {
  const d = validate(z.object({ target_type: z.enum(['production', 'clip']), target_id: z.string().uuid() }), req.body);
  await q(`INSERT INTO recommendation_feedback (user_id,target_type,target_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [req.user.id, d.target_type, d.target_id]);
  ok(res, { recorded: true });
}));
r.get('/share', ah(async (req, res) => {
  const { type, id } = req.query;
  const base = env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`;
  const paths = { production: async () => { const p = await one('SELECT slug, kind FROM productions WHERE id=$1', [id]); return p && `/${p.kind === 'series' ? 'series' : 'title'}/${p.slug}`; },
    clip: async () => `/discover?clip=${id}`, creator: async () => { const c = await one('SELECT handle FROM creator_profiles WHERE id=$1', [id]); return c && `/c/${c.handle}`; },
    episode: async () => `/watch/episode/${id}` };
  const p = await paths[type]?.();
  if (!p) throw notFound();
  ok(res, { url: base + p });
}));

// Notifications
r.get('/notifications', ...requireAuth, ah(async (req, res) => {
  const items = await many('SELECT * FROM notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 60', [req.user.id]);
  const unread = await one('SELECT count(*)::int c FROM notifications WHERE user_id=$1 AND read_at IS NULL', [req.user.id]);
  ok(res, items, { unread: unread.c });
}));
r.post('/notifications/read', ...requireAuth, ah(async (req, res) => {
  await q('UPDATE notifications SET read_at=now() WHERE user_id=$1 AND read_at IS NULL AND ($2::bigint IS NULL OR id=$2)', [req.user.id, req.body?.id || null]);
  ok(res, { read: true });
}));

// Appeals & support
r.post('/appeals', ...requireAuth, ah(async (req, res) => {
  const d = validate(z.object({ target_type: z.string(), target_id: z.string().uuid(), reason: z.string().min(10).max(3000) }), req.body);
  if (await one(`SELECT 1 FROM appeals WHERE user_id=$1 AND target_id=$2 AND status='open'`, [req.user.id, d.target_id])) throw bad('You already have an open appeal for this item');
  ok(res, await one('INSERT INTO appeals (user_id, target_type, target_id, reason) VALUES ($1,$2,$3,$4) RETURNING *', [req.user.id, d.target_type, d.target_id, d.reason]));
}));
r.post('/support', ...requireAuth, ah(async (req, res) => {
  const d = validate(z.object({ subject: z.string().min(3).max(200), body: z.string().min(10).max(5000) }), req.body);
  ok(res, await one('INSERT INTO support_tickets (user_id, subject, body) VALUES ($1,$2,$3) RETURNING *', [req.user.id, d.subject, d.body]));
}));
r.get('/support', ...requireAuth, ah(async (req, res) => ok(res, await many('SELECT * FROM support_tickets WHERE user_id=$1 ORDER BY created_at DESC', [req.user.id]))));

export default r;
