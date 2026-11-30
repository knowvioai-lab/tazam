import { Router } from 'express';
import express from 'express';
import { z } from 'zod';
import jwt from 'jsonwebtoken';
import path from 'node:path';
import fs from 'node:fs';
import { ah, ok, one, many, q, tx, validate, requireAuth, optionalAuth, notFound, bad, conflict, ApiError, getConfig, env, hasRole } from '../lib/core.js';
import { checkAccess } from '../lib/finance.js';

const r = Router();

export function mediaToken(assetId, sessionId, userId, ttlSec) {
  return jwt.sign({ a: assetId, s: sessionId, u: userId || null }, env.MEDIA_SECRET, { expiresIn: ttlSec, audience: 'media' });
}
const mediaUrl = (token, asset) => `/media/s/${token}/${asset.id}/${asset.playback_key ? 'master.m3u8' : 'source'}`;

/** Resolve a playable item → { asset, item for access check, meta } */
async function resolveTarget(type, id) {
  if (type === 'movie') {
    const p = await one(`SELECT p.*, cp.user_id owner_user_id, cp.id creator_id FROM productions p JOIN creator_profiles cp ON cp.id=p.creator_id WHERE p.id=$1 AND p.kind='movie'`, [id]);
    if (!p || !p.video_asset_id) throw notFound('Movie not found');
    return { assetId: p.video_asset_id, production_id: p.id, creator_id: p.creator_id, title: p.title, poster: p.banner_url,
      item: { kind: 'movie', access_type: p.access_type, production_id: p.id, creator_id: p.creator_id, owner_user_id: p.owner_user_id, release_date: p.release_date, status: p.status, age_rating: p.age_rating, price_cents: p.price_cents } };
  }
  if (type === 'episode') {
    const e = await one(`SELECT e.*, s.season_number, p.title series_title, p.slug, p.age_rating, p.status p_status, p.banner_url, cp.user_id owner_user_id, cp.id creator_id
      FROM episodes e JOIN seasons s ON s.id=e.season_id JOIN productions p ON p.id=e.production_id JOIN creator_profiles cp ON cp.id=p.creator_id WHERE e.id=$1`, [id]);
    if (!e || !e.video_asset_id) throw notFound('Episode not found');
    const status = e.p_status === 'published' ? e.status : e.p_status;
    return { assetId: e.video_asset_id, production_id: e.production_id, creator_id: e.creator_id, title: `${e.series_title} · S${e.season_number}E${e.episode_number} ${e.title}`, poster: e.thumbnail_url || e.banner_url, episode: e,
      item: { kind: 'episode', access_type: e.access_type, episode_id: e.id, production_id: e.production_id, creator_id: e.creator_id, owner_user_id: e.owner_user_id, release_date: e.release_date, status, age_rating: e.age_rating, price_cents: e.price_cents } };
  }
  if (type === 'clip' || type === 'trailer') {
    const c = await one(`SELECT dc.*, cp.user_id owner_user_id FROM discovery_clips dc JOIN creator_profiles cp ON cp.id=dc.creator_id WHERE dc.id=$1`, [id]);
    if (!c) throw notFound('Clip not found');
    return { assetId: c.video_asset_id, production_id: c.parent_production_id, creator_id: c.creator_id, title: c.title, poster: c.poster_url,
      item: { kind: 'clip', status: c.status, age_rating: c.age_rating, owner_user_id: c.owner_user_id } };
  }
  throw bad('Unsupported target type');
}

async function nextEpisodeInfo(e, user) {
  const nxt = await one(`SELECT e.id, e.title, e.episode_number, e.access_type, e.price_cents, e.release_date, e.status, e.thumbnail_url, s.season_number
    FROM episodes e JOIN seasons s ON s.id=e.season_id WHERE e.production_id=$1 AND (s.season_number, e.episode_number) > ($2, $3)
    AND e.status IN ('published','scheduled','approved') ORDER BY s.season_number, e.episode_number LIMIT 1`, [e.production_id, e.season_number, e.episode_number]);
  if (!nxt) return null;
  const t = await resolveTarget('episode', nxt.id);
  const access = await checkAccess(user, t.item);
  // Never auto-charge: if next needs a different entitlement, surface access info instead (PRD §12.7)
  return { ...nxt, access };
}

const authorizeSchema = z.object({
  target_type: z.enum(['movie', 'episode', 'clip', 'trailer']),
  target_id: z.string().uuid(),
  device_id: z.string().max(80).optional(),
});

async function authorize(req, res) {
  const d = validate(authorizeSchema, req.body);
  const cfg = await getConfig();
  const t = await resolveTarget(d.target_type, d.target_id);
  const access = await checkAccess(req.user, t.item);
  if (!access.allowed) throw new ApiError(access.reason === 'login_required' ? 401 : 402, access.reason, access.message, access);
  const asset = await one('SELECT * FROM video_assets WHERE id=$1', [t.assetId]);
  if (!asset || asset.processing_status !== 'ready') throw new ApiError(409, 'not_ready', 'This video is still processing. Please try again shortly.');
  const longForm = d.target_type === 'movie' || d.target_type === 'episode';
  const device = d.device_id || 'web';

  // Concurrent stream limit (PRD §31.3)
  if (req.user && longForm) {
    const active = await many(`SELECT id, device_id FROM playback_sessions WHERE user_id=$1 AND ended_at IS NULL AND last_heartbeat_at > now() - interval '45 seconds'
      AND target_type IN ('movie','episode') AND coalesce(device_id,'') <> $2`, [req.user.id, device]);
    const devices = new Set(active.map((a) => a.device_id));
    if (devices.size >= cfg.concurrent_stream_limit && !hasRole(req.user, 'admin'))
      throw conflict(`You are already streaming on ${devices.size} other device(s). Stop playback there to continue here.`);
    // Same device starting a new stream ends its previous one
    await q(`UPDATE playback_sessions SET ended_at=now() WHERE user_id=$1 AND ended_at IS NULL AND coalesce(device_id,'')=$2`, [req.user.id, device]);
  }

  const session = await one(`INSERT INTO playback_sessions (user_id, device_id, target_type, target_id, production_id, creator_id, video_asset_id, access_type, entitlement, duration_seconds, is_self_stream, last_state)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'starting') RETURNING id`,
    [req.user?.id || null, device, d.target_type, d.target_id, t.production_id, t.creator_id, asset.id, t.item.access_type || 'free', access.entitlement, asset.duration_seconds,
      !!req.user && t.item.owner_user_id === req.user.id]);
  await q(`INSERT INTO playback_events (session_id, event_type, position) VALUES ($1,'session_start',0)`, [session.id]);

  let resume = 0;
  if (req.user && longForm) {
    const wp = await one('SELECT position_seconds, completed FROM watch_progress WHERE user_id=$1 AND target_type=$2 AND target_id=$3', [req.user.id, d.target_type, d.target_id]);
    if (wp && !wp.completed && wp.position_seconds < (asset.duration_seconds || 1e9) - 10) resume = wp.position_seconds;
  }
  const ttl = Math.max(7200, (asset.duration_seconds || 0) * 2);
  const token = mediaToken(asset.id, session.id, req.user?.id, ttl);
  const renditions = await many('SELECT resolution, bitrate FROM video_renditions WHERE video_asset_id=$1 ORDER BY resolution', [asset.id]);
  const subtitles = (await many('SELECT language, label, storage_key FROM subtitles WHERE video_asset_id=$1', [asset.id]))
    .map((s) => ({ language: s.language, label: s.label, url: `/media/s/${token}/${asset.id}/subs/${path.basename(s.storage_key)}` }));
  ok(res, {
    session_id: session.id, playback_url: mediaUrl(token, asset), token, token_expires_in: ttl, type: asset.playback_key ? 'hls' : 'mp4',
    title: t.title, poster: t.poster, duration_seconds: asset.duration_seconds, resume_position: resume, renditions, subtitles,
    heartbeat_seconds: cfg.heartbeat_seconds, entitlement: access.entitlement, production_id: t.production_id,
    next_episode: t.episode ? await nextEpisodeInfo(t.episode, req.user) : null,
  });
}
r.post('/playback/authorize', optionalAuth, ah(authorize));
r.post('/playback/sessions', optionalAuth, ah(authorize));

/**
 * Qualified watch-time accounting (PRD §18). The server — not the client — decides how many seconds count:
 *  • only wall-clock time elapsed while the previous heartbeat reported "playing" and the tab visible
 *  • capped by the timeline actually advanced (no credit for seeks, buffering or pauses)
 *  • monetizable only for premium content watched under a premium entitlement, excluding self-streams,
 *    duplicate concurrent playback, abnormal frequency and excessive looping.
 */
async function account(session, user, body, cfg, { final = false } = {}) {
  const now = new Date();
  const wall = Math.min((now - new Date(session.last_heartbeat_at)) / 1000, cfg.heartbeat_seconds * 2);
  const pos = Math.max(0, Math.round(body.position ?? session.last_position));
  const rate = body.rate || 1;
  const posDelta = pos - session.last_position;
  let counted = 0;
  const wasPlaying = session.last_state === 'playing';
  if (wasPlaying && body.visible !== false && rate <= 2 && posDelta > 0 && posDelta <= wall * Math.max(rate, 1) + 6)
    counted = Math.round(Math.min(wall, posDelta));

  const longForm = ['movie', 'episode'].includes(session.target_type);
  let monetizable = 0, reason = null, flag = null;
  if (counted > 0 && user && longForm && !session.is_self_stream) {
    monetizable = counted;
    if (session.access_type !== 'premium' || session.entitlement !== 'premium') { monetizable = 0; reason = 'not_premium_viewing'; }
    else {
      const dup = await one(`SELECT 1 FROM playback_sessions WHERE user_id=$1 AND id<>$2 AND ended_at IS NULL AND last_state='playing'
        AND last_heartbeat_at > now() - interval '30 seconds' AND started_at < $3 AND target_type IN ('movie','episode') LIMIT 1`, [user.id, session.id, session.started_at]);
      if (dup) { monetizable = 0; reason = 'concurrent_duplicate'; }
      const today = await one(`SELECT coalesce(sum(qualified_seconds),0)::int total, coalesce(sum(qualified_seconds) FILTER (WHERE production_id=$2),0)::int prod
        FROM qualified_watch_records WHERE user_id=$1 AND watch_date=current_date`, [user.id, session.production_id]);
      const dur = session.duration_seconds || 3600;
      if (today.prod > dur * cfg.repeat_view_cap) { monetizable = 0; reason = 'repeat_cap'; flag = 'excessive_repeat_viewing'; }
      if (today.total > cfg.max_daily_watch_hours * 3600) { monetizable = 0; reason = 'daily_cap'; flag = 'abnormal_playback_frequency'; }
    }
  } else if (session.is_self_stream) reason = 'self_stream';

  const completed = !!(session.duration_seconds && pos >= session.duration_seconds * 0.9) || session.completed;
  const state = final ? 'ended' : (body.state || 'playing');
  await tx(async (c) => {
    await c.query(`UPDATE playback_sessions SET last_heartbeat_at=now(), last_position=$2, last_state=$3, qualified_seconds=qualified_seconds+$4,
      monetizable_seconds=monetizable_seconds+$5, completed=$6, flagged=flagged OR $7, ended_at=CASE WHEN $8 THEN now() ELSE ended_at END WHERE id=$1`,
      [session.id, pos, state, user && !session.is_self_stream ? counted : 0, monetizable, completed, !!flag, final]);
    if (user && longForm && session.production_id && !session.is_self_stream && (counted > 0 || completed)) {
      await c.query(`INSERT INTO qualified_watch_records (session_id, user_id, creator_id, production_id, target_type, target_id, access_type, qualified_seconds, monetizable_seconds, eligibility_status, reason, completed)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
        ON CONFLICT (session_id, watch_date) DO UPDATE SET qualified_seconds=qualified_watch_records.qualified_seconds+$8, monetizable_seconds=qualified_watch_records.monetizable_seconds+$9,
          eligibility_status=CASE WHEN $10='flagged' THEN 'flagged' ELSE qualified_watch_records.eligibility_status END, completed=qualified_watch_records.completed OR $12, updated_at=now(),
          reason=coalesce($11, qualified_watch_records.reason)`,
        [session.id, user.id, session.creator_id, session.production_id, session.target_type, session.target_id, session.access_type, counted, monetizable,
          flag ? 'flagged' : (session.access_type === 'premium' && session.entitlement === 'premium' ? 'eligible' : 'ineligible'), reason, completed]);
    }
    if (flag && !(await c.query(`SELECT 1 FROM fraud_flags WHERE session_id=$1 AND kind=$2`, [session.id, flag])).rowCount)
      await c.query(`INSERT INTO fraud_flags (kind, user_id, creator_id, session_id, details) VALUES ($1,$2,$3,$4,$5)`, [flag, user.id, session.creator_id, session.id, { production_id: session.production_id }]);
    if (user && longForm && pos > 0)
      await c.query(`INSERT INTO watch_progress (user_id, target_type, target_id, production_id, position_seconds, duration_seconds, completed, hidden, updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,false,now()) ON CONFLICT (user_id, target_type, target_id) DO UPDATE SET position_seconds=$5, duration_seconds=$6, completed=watch_progress.completed OR $7, hidden=false, updated_at=now()`,
        [user.id, session.target_type, session.target_id, session.production_id, pos, session.duration_seconds, completed]);
  });
  return { counted, monetizable, reason, completed };
}

async function loadSession(req, id) {
  const s = await one('SELECT * FROM playback_sessions WHERE id=$1', [id]);
  if (!s) throw notFound('Session not found');
  if ((s.user_id || null) !== (req.user?.id || null)) throw notFound('Session not found');
  return s;
}

const hbSchema = z.object({
  session_id: z.string().uuid(), position: z.number().min(0), state: z.enum(['playing', 'paused', 'buffering']).default('playing'),
  rate: z.number().min(0.25).max(4).default(1), visible: z.boolean().default(true),
});
r.post('/playback/heartbeat', optionalAuth, ah(async (req, res) => {
  const d = validate(hbSchema, req.body);
  const s = await loadSession(req, d.session_id);
  if (s.ended_at) return ok(res, { stop: true, reason: 'session_ended' });
  const cfg = await getConfig();
  const result = await account(s, req.user, d, cfg);
  // Revalidate entitlement for long-form content (subscription may have expired mid-playback)
  if (['movie', 'episode'].includes(s.target_type)) {
    const t = await resolveTarget(s.target_type, s.target_id);
    const access = await checkAccess(req.user, t.item);
    if (!access.allowed) {
      await q('UPDATE playback_sessions SET ended_at=now() WHERE id=$1', [s.id]);
      return ok(res, { stop: true, reason: access.reason, message: access.message });
    }
  }
  const ttl = Math.max(7200, (s.duration_seconds || 0) * 2);
  ok(res, { stop: false, token: mediaToken(s.video_asset_id, s.id, req.user?.id, ttl), counted: result.counted, completed: result.completed });
}));

r.post('/playback/events', optionalAuth, ah(async (req, res) => {
  const d = validate(z.object({ session_id: z.string().uuid(), events: z.array(z.object({
    type: z.enum(['play', 'pause', 'resume', 'seek', 'buffering', 'buffer_end', 'rate', 'quality', 'complete', 'error', 'background', 'foreground']),
    position: z.number().min(0).optional(), rate: z.number().optional() })).max(50) }), req.body);
  const s = await loadSession(req, d.session_id);
  for (const e of d.events) await q('INSERT INTO playback_events (session_id, event_type, position, rate) VALUES ($1,$2,$3,$4)', [s.id, e.type, e.position != null ? Math.round(e.position) : null, e.rate ?? null]);
  // State transitions affect what the *next* heartbeat interval counts
  const last = d.events[d.events.length - 1];
  if (last) {
    const map = { play: 'playing', resume: 'playing', buffer_end: 'playing', foreground: 'playing', pause: 'paused', buffering: 'buffering', background: 'paused', complete: 'paused', error: 'paused' };
    if (map[last.type]) {
      // account for time up to the state change before switching state
      const cfg = await getConfig();
      await account(s, req.user, { position: last.position ?? s.last_position, state: map[last.type], rate: last.rate || 1, visible: true }, cfg);
    }
  }
  ok(res, { recorded: d.events.length });
}));

r.post('/playback/sessions/:id/end', optionalAuth, ah(async (req, res) => {
  const s = await loadSession(req, req.params.id);
  if (s.ended_at) return ok(res, { ended: true });
  const cfg = await getConfig();
  const result = await account(s, req.user, { position: req.body?.position ?? s.last_position, rate: req.body?.rate || 1, visible: true }, cfg, { final: true });
  await q(`INSERT INTO playback_events (session_id, event_type, position) VALUES ($1,'session_end',$2)`, [s.id, req.body?.position != null ? Math.round(req.body.position) : null]);
  ok(res, { ended: true, ...result });
}));

// Watch progress & history controls (PRD §11.4)
r.get('/watch-progress', ...requireAuth, ah(async (req, res) => {
  ok(res, await many('SELECT * FROM watch_progress WHERE user_id=$1 AND NOT hidden ORDER BY updated_at DESC LIMIT 100', [req.user.id]));
}));
r.patch('/watch-progress/:targetId', ...requireAuth, ah(async (req, res) => {
  const d = validate(z.object({ position_seconds: z.number().int().min(0).optional(), hidden: z.boolean().optional() }), req.body);
  const row = await one(`UPDATE watch_progress SET position_seconds=coalesce($3, position_seconds), hidden=coalesce($4, hidden), updated_at=now()
    WHERE user_id=$1 AND target_id=$2 RETURNING *`, [req.user.id, req.params.targetId, d.position_seconds ?? null, d.hidden ?? null]);
  if (!row) throw notFound();
  ok(res, row);
}));
r.delete('/watch-progress/:targetId', ...requireAuth, ah(async (req, res) => {
  await q('UPDATE watch_progress SET hidden=true WHERE user_id=$1 AND (target_id=$2 OR production_id=$2)', [req.user.id, req.params.targetId]);
  ok(res, { removed: true });
}));
r.delete('/watch-progress', ...requireAuth, ah(async (req, res) => {
  await q('DELETE FROM watch_progress WHERE user_id=$1', [req.user.id]);
  ok(res, { cleared: true });
}));

// ─── Secure media delivery: short-lived signed paths. Source files are never public. ───
export const media = Router();
const HLS_DIR = () => path.join(env.STORAGE_DIR, 'hls');
media.use('/public', express.static(path.join(env.STORAGE_DIR, 'public'), { maxAge: '7d', immutable: false }));
media.get('/s/:token/:assetId/*rest', ah(async (req, res) => {
  let claims;
  try { claims = jwt.verify(req.params.token, env.MEDIA_SECRET, { audience: 'media' }); } catch { return res.status(403).send('Playback authorization expired'); }
  if (claims.a !== req.params.assetId) return res.status(403).send('Forbidden');
  const asset = await one('SELECT playback_key, storage_key FROM video_assets WHERE id=$1', [req.params.assetId]);
  if (!asset) return res.status(404).end();
  const rel = [].concat(req.params.rest).join('/');
  if (rel === 'source') { // progressive fallback for assets without HLS
    if (!asset.storage_key) return res.status(404).end();
    return res.sendFile(path.join(env.STORAGE_DIR, asset.storage_key), { headers: { 'Cache-Control': 'private, max-age=0' } });
  }
  if (rel.startsWith('subs/')) {
    const s = await one('SELECT storage_key FROM subtitles WHERE video_asset_id=$1 AND storage_key LIKE $2', [req.params.assetId, `%${path.basename(rel)}`]);
    if (!s) return res.status(404).end();
    return res.type('text/vtt').sendFile(path.join(env.STORAGE_DIR, s.storage_key));
  }
  if (!asset.playback_key) return res.status(404).end();
  const base = path.join(HLS_DIR(), asset.playback_key);
  const file = path.normalize(path.join(base, rel));
  if (!file.startsWith(base) || !fs.existsSync(file)) return res.status(404).end();
  const type = file.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : file.endsWith('.ts') ? 'video/mp2t' : file.endsWith('.jpg') ? 'image/jpeg' : 'application/octet-stream';
  res.setHeader('Cache-Control', file.endsWith('.m3u8') ? 'private, no-cache' : 'private, max-age=3600');
  res.type(type).sendFile(file);
}));

export default r;
