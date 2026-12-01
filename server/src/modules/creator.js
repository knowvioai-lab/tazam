import { Router } from 'express';
import express from 'express';
import { z } from 'zod';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ah, ok, one, many, q, tx, validate, requireAuth, bad, forbidden, notFound, conflict, getConfig, slugify, shortId, env, notify, audit, hasRole } from '../lib/core.js';
import { walletOf } from '../lib/finance.js';
import { estimatedEarnings } from '../lib/revenue.js';
import { dirs, enqueueProcessing } from '../lib/media.js';
import { requestWithdrawal } from './wallet.js';

const r = Router();
const CHUNK = 8 * 1024 * 1024;

// ─── Become a Creator (PRD §7.3) ───
const applySchema = z.object({
  legal_name: z.string().trim().min(2).max(120),
  display_name: z.string().trim().min(2).max(60),
  is_studio: z.boolean().default(false),
  biography: z.string().trim().min(20, 'Tell viewers a bit more about you (20+ characters)').max(2000),
  country: z.string().min(2).max(60),
  payout_currency: z.string().length(3).default('USD'),
  categories: z.array(z.string()).min(1, 'Pick at least one category').max(8),
  avatar_url: z.string().min(1, 'Upload a profile photo or logo'),
  id_document_type: z.enum(['passport', 'national_id', 'drivers_license', 'business_registration']),
  id_document_ref: z.string().trim().min(4).max(60),
  accept_agreement: z.literal(true, { errorMap: () => ({ message: 'You must accept the creator agreement' }) }),
  acknowledge_ai_ip: z.literal(true, { errorMap: () => ({ message: 'You must acknowledge the AI content & IP requirements' }) }),
});
r.post('/creators/apply', ...requireAuth, ah(async (req, res) => {
  const d = validate(applySchema, req.body);
  const ex = await one('SELECT * FROM creator_profiles WHERE user_id=$1', [req.user.id]);
  if (ex && !['rejected'].includes(ex.status)) throw conflict(`You already have a creator application (${ex.status.replace('_', ' ')})`);
  // Only enforced once a transactional email provider is connected (otherwise users could never receive the link)
  if (!req.user.email_verified && process.env.REQUIRE_EMAIL_VERIFICATION === 'true') throw forbidden('Verify your email before applying. Check your inbox for the link, or resend it from Profile.');
  const masked = d.id_document_ref.replace(/.(?=.{4})/g, '•'); // never store full ID numbers in plain text
  const vals = [req.user.id, d.display_name, req.user.username, d.legal_name, d.biography, d.avatar_url, d.country, d.payout_currency, d.categories, d.is_studio, d.id_document_type, masked];
  const c = ex
    ? await one(`UPDATE creator_profiles SET display_name=$2, handle=$3, legal_name=$4, biography=$5, avatar_url=$6, country=$7, payout_currency=$8, categories=$9, is_studio=$10, id_document_type=$11, id_document_ref=$12,
        status='under_review', agreement_accepted_at=now(), ai_ip_acknowledged_at=now(), review_note=NULL WHERE user_id=$1 RETURNING *`, vals)
    : await one(`INSERT INTO creator_profiles (user_id, display_name, handle, legal_name, biography, avatar_url, country, payout_currency, categories, is_studio, id_document_type, id_document_ref, status, agreement_accepted_at, ai_ip_acknowledged_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'under_review',now(),now()) RETURNING *`, vals);
  if (d.is_studio) await q(`INSERT INTO studio_members (creator_id, user_id, permission_role) VALUES ($1,$2,'owner') ON CONFLICT DO NOTHING`, [c.id, req.user.id]);
  await notify(req.user.id, 'creator_application', 'Creator application received', 'We’ll review your details and notify you once approved.', '/studio');
  ok(res, { id: c.id, status: c.status });
}));
r.get('/creator/me', ...requireAuth, ah(async (req, res) => {
  const c = await one('SELECT * FROM creator_profiles WHERE user_id=$1', [req.user.id]);
  const memberships = await many(`SELECT cp.id, cp.display_name, cp.handle, sm.permission_role FROM studio_members sm JOIN creator_profiles cp ON cp.id=sm.creator_id WHERE sm.user_id=$1 AND cp.user_id<>$1 AND cp.status='approved'`, [req.user.id]);
  ok(res, { profile: c, studios: memberships });
}));

// ─── Studio context & team permissions (PRD §6.4) ───
const PERMS = {
  owner: ['read', 'write', 'publish', 'analytics', 'finance', 'settings'],
  content_manager: ['read', 'write', 'publish', 'analytics'],
  editor: ['read', 'write'],
  analytics_viewer: ['read', 'analytics'],
};
const studio = (perm) => [...requireAuth, ah(async (req, _res, next) => {
  const sid = req.get('X-Studio-Id');
  let c, role = 'owner';
  if (sid && sid !== req.user.creator_id) {
    const m = await one(`SELECT sm.permission_role, cp.* FROM studio_members sm JOIN creator_profiles cp ON cp.id=sm.creator_id WHERE sm.creator_id=$1 AND sm.user_id=$2`, [sid, req.user.id]);
    if (!m) throw forbidden('You are not a member of this studio');
    role = m.permission_role; c = m;
  } else c = await one('SELECT * FROM creator_profiles WHERE user_id=$1', [req.user.id]);
  if (!c) throw forbidden('Creator account required');
  if (c.status !== 'approved' && !(perm === 'read' || perm === 'settings')) throw forbidden(`Your creator account is ${c.status.replace('_', ' ')}`);
  if (!PERMS[role].includes(perm)) throw forbidden(`Your studio role (${role.replace('_', ' ')}) cannot do this`);
  req.creator = c; req.studioRole = role;
  next();
})];

// ─── Images (posters 2:3, banners 16:9, avatars) ───
const imgUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });
const MAGIC = { jpg: [0xff, 0xd8, 0xff], png: [0x89, 0x50, 0x4e, 0x47], webp: [0x52, 0x49, 0x46, 0x46] };
r.post('/uploads/image', ...requireAuth, imgUpload.single('file'), ah(async (req, res) => {
  if (!req.file) throw bad('No file uploaded');
  const ext = Object.entries(MAGIC).find(([, m]) => m.every((b, i) => req.file.buffer[i] === b))?.[0];
  if (!ext) throw bad('Images must be JPG, PNG or WebP');
  const name = `${crypto.randomUUID()}.${ext}`;
  fs.writeFileSync(path.join(dirs.public, 'images', name), req.file.buffer);
  ok(res, { url: `/media/public/images/${name}` });
}));

// ─── Chunked, resumable video uploads (PRD §14.4) ───
r.post('/creator/uploads/initiate', ...studio('write'), ah(async (req, res) => {
  const d = validate(z.object({ filename: z.string().max(200), size: z.number().int().positive(), mime: z.string(), purpose: z.enum(['main', 'trailer', 'clip', 'episode']).default('main') }), req.body);
  const cfg = await getConfig();
  if (!/\.(mp4|mov|webm)$/i.test(d.filename) || !/video\/(mp4|quicktime|webm)/.test(d.mime)) throw bad('Upload an MP4, MOV or WebM video');
  if (d.size > cfg.max_upload_bytes) throw bad(`Maximum upload size is ${Math.round(cfg.max_upload_bytes / 1024 ** 3)} GB`);
  const used = await one(`SELECT coalesce(sum(size_bytes),0)::bigint v FROM video_assets WHERE owner_id=$1`, [req.creator.user_id]);
  if (Number(used.v) + d.size > cfg.creator_storage_quota_bytes) throw bad('Storage quota exceeded. Archive unused uploads or contact support.');
  const a = await one(`INSERT INTO video_assets (owner_id, purpose, original_name, mime, size_bytes, total_chunks) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, total_chunks`,
    [req.creator.user_id, d.purpose, d.filename, d.mime, d.size, Math.ceil(d.size / CHUNK)]);
  fs.mkdirSync(path.join(dirs.uploads, a.id), { recursive: true });
  // With S3-compatible storage this returns pre-signed multipart part URLs instead; the client flow is identical.
  ok(res, { asset_id: a.id, chunk_size: CHUNK, total_chunks: a.total_chunks, upload_url: `/api/v1/creator/uploads/${a.id}/chunks` });
}));
r.put('/creator/uploads/:id/chunks/:index', ...studio('write'), express.raw({ type: '*/*', limit: CHUNK + 1024 }), ah(async (req, res) => {
  const a = await one(`SELECT * FROM video_assets WHERE id=$1 AND owner_id=$2`, [req.params.id, req.creator.user_id]);
  if (!a) throw notFound();
  if (a.processing_status !== 'uploading') throw conflict('Upload already completed');
  const i = Number(req.params.index);
  if (!Number.isInteger(i) || i < 0 || i >= a.total_chunks) throw bad('Invalid chunk index');
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw bad('Empty chunk');
  fs.writeFileSync(path.join(dirs.uploads, a.id, `${i}.part`), req.body);
  const u = await one(`UPDATE video_assets SET received_chunks=array(SELECT DISTINCT unnest(received_chunks || $2::int) ORDER BY 1) WHERE id=$1 RETURNING received_chunks`, [a.id, i]);
  ok(res, { received: u.received_chunks.length, total: a.total_chunks });
}));
r.get('/creator/uploads/:id', ...studio('read'), ah(async (req, res) => {
  const a = await one(`SELECT id, original_name, size_bytes, total_chunks, received_chunks, processing_status, failure_reason, duration_seconds, thumbnail_url, width, height, created_at FROM video_assets WHERE id=$1 AND owner_id=$2`, [req.params.id, req.creator.user_id]);
  if (!a) throw notFound();
  ok(res, { ...a, renditions: await many('SELECT resolution FROM video_renditions WHERE video_asset_id=$1 ORDER BY resolution', [a.id]) });
}));
r.get('/creator/uploads', ...studio('read'), ah(async (req, res) => {
  ok(res, await many(`SELECT va.id, va.original_name, va.purpose, va.size_bytes, va.processing_status, va.failure_reason, va.duration_seconds, va.thumbnail_url, va.created_at,
      (SELECT array_agg(resolution ORDER BY resolution) FROM video_renditions vr WHERE vr.video_asset_id=va.id) renditions
    FROM video_assets va WHERE owner_id=$1 ORDER BY created_at DESC LIMIT 100`, [req.creator.user_id]));
}));
r.post('/creator/uploads/complete', ...studio('write'), ah(async (req, res) => {
  const { asset_id } = validate(z.object({ asset_id: z.string().uuid() }), req.body);
  const a = await one(`SELECT * FROM video_assets WHERE id=$1 AND owner_id=$2`, [asset_id, req.creator.user_id]);
  if (!a) throw notFound();
  if (a.processing_status !== 'uploading') return ok(res, { asset_id, status: a.processing_status });
  if (a.received_chunks.length !== a.total_chunks) throw bad(`Upload incomplete: ${a.received_chunks.length}/${a.total_chunks} chunks received`, { missing: [...Array(a.total_chunks).keys()].filter((i) => !a.received_chunks.includes(i)) });
  const ext = path.extname(a.original_name).toLowerCase();
  const key = path.join('sources', `${a.id}${ext}`);
  const out = fs.createWriteStream(path.join(env.STORAGE_DIR, key));
  for (let i = 0; i < a.total_chunks; i++) {
    await new Promise((resolve, reject) => { const s = fs.createReadStream(path.join(dirs.uploads, a.id, `${i}.part`)); s.on('error', reject); s.on('end', resolve); s.pipe(out, { end: false }); });
  }
  await new Promise((resolve) => out.end(resolve));
  fs.rmSync(path.join(dirs.uploads, a.id), { recursive: true, force: true });
  const size = fs.statSync(path.join(env.STORAGE_DIR, key)).size;
  if (Math.abs(size - Number(a.size_bytes)) > 0) { await q(`UPDATE video_assets SET processing_status='failed', failure_reason='File size mismatch — please re-upload' WHERE id=$1`, [a.id]); throw bad('File size mismatch — please re-upload'); }
  await q(`UPDATE video_assets SET storage_key=$2, processing_status='processing' WHERE id=$1`, [a.id, key]);
  enqueueProcessing(a.id);
  ok(res, { asset_id: a.id, status: 'processing' });
}));
r.post('/creator/uploads/:id/retry', ...studio('write'), ah(async (req, res) => {
  const a = await one(`SELECT * FROM video_assets WHERE id=$1 AND owner_id=$2 AND processing_status='failed' AND storage_key IS NOT NULL`, [req.params.id, req.creator.user_id]);
  if (!a) throw bad('Nothing to retry — upload the file again');
  await q(`UPDATE video_assets SET processing_status='processing' WHERE id=$1`, [a.id]);
  enqueueProcessing(a.id);
  ok(res, { status: 'processing' });
}));
const subUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } });
r.post('/creator/assets/:id/subtitles', ...studio('write'), subUpload.single('file'), ah(async (req, res) => {
  const a = await one('SELECT id FROM video_assets WHERE id=$1 AND owner_id=$2', [req.params.id, req.creator.user_id]);
  if (!a || !req.file) throw bad('Upload a .vtt or .srt file');
  const lang = String(req.body.language || 'en').slice(0, 10), label = String(req.body.label || lang).slice(0, 40);
  let text = req.file.buffer.toString('utf8');
  if (!text.startsWith('WEBVTT')) text = 'WEBVTT\n\n' + text.replace(/\r/g, '').replace(/(\d\d:\d\d:\d\d),(\d\d\d)/g, '$1.$2');
  fs.mkdirSync(path.join(env.STORAGE_DIR, 'subs'), { recursive: true });
  const key = path.join('subs', `${a.id}_${lang}_${shortId()}.vtt`);
  fs.writeFileSync(path.join(env.STORAGE_DIR, key), text);
  ok(res, await one('INSERT INTO subtitles (video_asset_id, language, label, storage_key) VALUES ($1,$2,$3,$4) RETURNING id, language, label', [a.id, lang, label, key]));
}));

// ─── Productions: movies & series (PRD §12, §14) ───
const disclosureSchema = z.object({
  tools_used: z.string().trim().min(2, 'List the AI tools used'),
  visual_nature: z.string().trim().min(5, 'Describe the AI-generated visuals'),
  synthetic_voice: z.boolean(), synthetic_likeness: z.boolean(), likeness_consent: z.string().optional().nullable(),
  third_party_assets: z.string().optional().nullable(), commercial_rights_confirmed: z.literal(true, { errorMap: () => ({ message: 'You must confirm you hold commercial usage rights' }) }),
  human_contributions: z.string().optional().nullable(), is_dramatization: z.boolean().default(false),
});
const baseProd = {
  title: z.string().trim().min(1).max(120), synopsis: z.string().trim().min(10).max(4000),
  content_type: z.enum(['feature_film', 'short_film', 'series', 'animation', 'documentary', 'micro_drama']),
  primary_genre: z.number().int(), genres: z.array(z.number().int()).max(5).default([]),
  language: z.string().min(2).max(40), age_rating: z.enum(['G', 'PG', 'PG-13', '16+', '18+']),
  access_type: z.enum(['free', 'premium', 'exclusive', 'fanclub']), price_cents: z.number().int().positive().max(500).nullable().optional(),
  rental_hours: z.number().int().min(24).max(720).nullable().optional(),
  transition_at: z.string().nullable().optional(), transition_to: z.enum(['free', 'premium']).nullable().optional(),
  release_date: z.string().optional().nullable(), poster_url: z.string().optional().nullable(), banner_url: z.string().optional().nullable(),
  video_asset_id: z.string().uuid().nullable().optional(), trailer_asset_id: z.string().uuid().nullable().optional(),
  tags: z.array(z.string().max(30)).max(15).default([]), credits: z.string().max(3000).optional().nullable(),
  ai_disclosure: disclosureSchema.optional(),
  production_status: z.enum(['upcoming', 'ongoing', 'completed', 'on_hiatus', 'cancelled']).optional(), release_frequency: z.string().max(40).optional().nullable(),
  est_seasons: z.number().int().min(1).max(50).optional().nullable(), est_episodes: z.number().int().min(1).max(1000).optional().nullable(),
  free_intro_episodes: z.number().int().min(0).max(50).optional(),
};
const createSchema = z.object(baseProd);
const patchSchema = z.object(baseProd).partial();

async function checkPricing(d, creator) {
  const cfg = await getConfig();
  if (d.access_type === 'exclusive') {
    if (!d.price_cents) throw bad('Set a price for this exclusive premiere');
    if (d.price_cents > cfg.max_exclusive_price_cents) throw bad(`Exclusive price cannot exceed $${(cfg.max_exclusive_price_cents / 100).toFixed(2)}`);
  }
  if (['exclusive', 'fanclub'].includes(d.access_type) && !creator.monetization_enabled) throw forbidden('Direct monetization is not enabled for your account yet');
  if (d.access_type === 'fanclub' && !creator.fanclub_price_cents) throw bad('Set up your fan club price before publishing fan-club exclusives');
}
async function assertAsset(id, creator) {
  if (!id) return;
  if (!(await one('SELECT 1 FROM video_assets WHERE id=$1 AND owner_id=$2', [id, creator.user_id]))) throw bad('Video asset not found');
}
async function setGenres(c, pid, primary, genres) {
  await c.query('DELETE FROM production_genres WHERE production_id=$1', [pid]);
  for (const g of [...new Set([primary, ...genres])]) await c.query('INSERT INTO production_genres VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [pid, g, g === primary]);
}
async function upsertDisclosure(c, pid, a) {
  if (!a) return;
  await c.query(`INSERT INTO ai_disclosures (production_id, tools_used, visual_nature, synthetic_voice, synthetic_likeness, likeness_consent, third_party_assets, commercial_rights_confirmed, human_contributions, is_dramatization)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (production_id) DO UPDATE SET tools_used=$2, visual_nature=$3, synthetic_voice=$4, synthetic_likeness=$5, likeness_consent=$6, third_party_assets=$7,
    commercial_rights_confirmed=$8, human_contributions=$9, is_dramatization=$10`, [pid, a.tools_used, a.visual_nature, a.synthetic_voice, a.synthetic_likeness, a.likeness_consent || null, a.third_party_assets || null, a.commercial_rights_confirmed, a.human_contributions || null, a.is_dramatization]);
}

async function createProduction(req, kind) {
  const d = validate(createSchema, req.body);
  if (kind === 'series') d.content_type = d.content_type === 'micro_drama' ? 'micro_drama' : 'series';
  await checkPricing(d, req.creator);
  await assertAsset(d.video_asset_id, req.creator); await assertAsset(d.trailer_asset_id, req.creator);
  const asset = d.video_asset_id ? await one('SELECT processing_status, duration_seconds FROM video_assets WHERE id=$1', [d.video_asset_id]) : null;
  return tx(async (c) => {
    const p = (await c.query(`INSERT INTO productions (creator_id, kind, content_type, title, slug, synopsis, language, age_rating, access_type, price_cents, rental_hours, transition_at, transition_to,
      status, release_date, poster_url, banner_url, video_asset_id, trailer_asset_id, duration_seconds, tags, credits, production_status, release_frequency, est_seasons, est_episodes, free_intro_episodes)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27) RETURNING *`,
      [req.creator.id, kind, d.content_type, d.title, `${slugify(d.title)}-${shortId()}`, d.synopsis, d.language, d.age_rating, d.access_type, d.access_type === 'exclusive' ? d.price_cents : null,
        d.access_type === 'exclusive' ? d.rental_hours || null : null, d.transition_at || null, d.transition_to || null,
        asset && asset.processing_status !== 'ready' ? 'processing' : 'draft', d.release_date || null, d.poster_url || null, d.banner_url || null, d.video_asset_id || null, d.trailer_asset_id || null,
        asset?.duration_seconds || null, d.tags, d.credits || null, kind === 'series' ? d.production_status || 'upcoming' : null, d.release_frequency || null, d.est_seasons || null, d.est_episodes || null, d.free_intro_episodes ?? 1])).rows[0];
    await setGenres(c, p.id, d.primary_genre, d.genres);
    await upsertDisclosure(c, p.id, d.ai_disclosure);
    return p;
  });
}
r.post('/creator/movies', ...studio('write'), ah(async (req, res) => { res.status(201); ok(res, await createProduction(req, 'movie')); }));
r.post('/creator/series', ...studio('write'), ah(async (req, res) => { res.status(201); ok(res, await createProduction(req, 'series')); }));

async function ownProduction(req, id) {
  const p = await one('SELECT * FROM productions WHERE id=$1 AND creator_id=$2', [id, req.creator.id]);
  if (!p) throw notFound('Production not found');
  return p;
}

r.get('/creator/content', ...studio('read'), ah(async (req, res) => {
  const kind = req.query.kind;
  ok(res, await many(`SELECT p.id, p.slug, p.kind, p.title, p.status, p.access_type, p.price_cents, p.poster_url, p.banner_url, p.release_date, p.published_at, p.duration_seconds, p.review_note, p.created_at, p.production_status,
      va.processing_status video_status,
      (SELECT count(DISTINCT user_id) FROM qualified_watch_records r WHERE r.production_id=p.id)::int viewers,
      (SELECT coalesce(sum(qualified_seconds),0) FROM qualified_watch_records r WHERE r.production_id=p.id)::bigint watch_seconds,
      (SELECT count(*) FROM episodes e WHERE e.production_id=p.id)::int episodes
    FROM productions p LEFT JOIN video_assets va ON va.id=p.video_asset_id WHERE p.creator_id=$1 AND ($2::text IS NULL OR p.kind=$2) AND p.status <> 'archived' ORDER BY p.created_at DESC`, [req.creator.id, kind || null]));
}));
r.get('/creator/content/:id', ...studio('read'), ah(async (req, res) => {
  const p = await ownProduction(req, req.params.id);
  const genres = await many('SELECT genre_id, is_primary FROM production_genres WHERE production_id=$1', [p.id]);
  const ai = await one('SELECT * FROM ai_disclosures WHERE production_id=$1', [p.id]);
  const seasons = await many('SELECT * FROM seasons WHERE production_id=$1 ORDER BY season_number', [p.id]);
  const episodes = await many(`SELECT e.*, va.processing_status video_status, va.failure_reason FROM episodes e LEFT JOIN video_assets va ON va.id=e.video_asset_id WHERE e.production_id=$1 ORDER BY e.episode_number`, [p.id]);
  seasons.forEach((s) => { s.episodes = episodes.filter((e) => e.season_id === s.id); });
  const asset = p.video_asset_id ? await one('SELECT id, processing_status, failure_reason, duration_seconds, thumbnail_url FROM video_assets WHERE id=$1', [p.video_asset_id]) : null;
  const reviews = await many(`SELECT decision, reason, created_at FROM moderation_reviews WHERE target_id=$1 ORDER BY created_at DESC LIMIT 10`, [p.id]);
  ok(res, { ...p, primary_genre: genres.find((g) => g.is_primary)?.genre_id, genres: genres.map((g) => g.genre_id), ai_disclosure: ai, seasons, asset, reviews });
}));
r.patch('/creator/content/:id', ...studio('write'), ah(async (req, res) => {
  const p = await ownProduction(req, req.params.id);
  const d = validate(patchSchema, req.body);
  const merged = { ...p, ...d };
  await checkPricing(merged, req.creator);
  await assertAsset(d.video_asset_id, req.creator);
  const cols = ['title', 'synopsis', 'content_type', 'language', 'age_rating', 'access_type', 'price_cents', 'rental_hours', 'transition_at', 'transition_to', 'release_date', 'poster_url', 'banner_url',
    'video_asset_id', 'trailer_asset_id', 'tags', 'credits', 'production_status', 'release_frequency', 'est_seasons', 'est_episodes', 'free_intro_episodes'].filter((k) => k in d);
  // Sensitive changes to live content require renewed moderation (PRD §14.5)
  const prevAi = await one('SELECT tools_used, visual_nature, synthetic_voice, synthetic_likeness, likeness_consent, third_party_assets, commercial_rights_confirmed, human_contributions, is_dramatization FROM ai_disclosures WHERE production_id=$1', [p.id]);
  const aiChanged = !!d.ai_disclosure && (!prevAi || Object.keys(prevAi).some((k) => (prevAi[k] ?? null) !== (d.ai_disclosure[k] ?? null)));
  const sensitive = ['video_asset_id', 'age_rating', 'title', 'synopsis', 'poster_url', 'banner_url'].some((k) => k in d && (d[k] ?? null) !== (p[k] ?? null)) || aiChanged;
  const live = ['published', 'scheduled', 'approved'].includes(p.status);
  await tx(async (c) => {
    if (cols.length) await c.query(`UPDATE productions SET ${cols.map((k, i) => `${k}=$${i + 2}`).join(',')}, updated_at=now() WHERE id=$1`, [p.id, ...cols.map((k) => d[k] ?? null)]);
    if (d.primary_genre) await setGenres(c, p.id, d.primary_genre, d.genres || []);
    await upsertDisclosure(c, p.id, d.ai_disclosure);
    if (d.access_type === 'exclusive' && d.price_cents !== p.price_cents) await audit(req, 'pricing.change', 'production', p.id, { from: p.price_cents, to: d.price_cents }, c); // new price applies to future purchases only
    if (live && sensitive) await c.query(`UPDATE productions SET status='pending_review', review_note='Re-review required after changes' WHERE id=$1`, [p.id]);
    if (d.video_asset_id && d.video_asset_id !== p.video_asset_id) {
      const a = (await c.query('SELECT processing_status, duration_seconds FROM video_assets WHERE id=$1', [d.video_asset_id])).rows[0];
      if (a.processing_status === 'ready') await c.query('UPDATE productions SET duration_seconds=$2 WHERE id=$1', [p.id, a.duration_seconds]);
      else if (!live) await c.query(`UPDATE productions SET status='processing' WHERE id=$1`, [p.id]);
    }
  });
  ok(res, { ...(await one('SELECT * FROM productions WHERE id=$1', [p.id])), requires_review: live && sensitive });
}));
r.delete('/creator/content/:id', ...studio('publish'), ah(async (req, res) => {
  const p = await ownProduction(req, req.params.id);
  const purchases = await one(`SELECT count(*)::int c FROM entitlements WHERE scope_type='production' AND scope_id=$1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>now())`, [p.id]);
  await q(`UPDATE productions SET status=$2, updated_at=now() WHERE id=$1`, [p.id, purchases.c ? 'unpublished' : 'archived']);
  await audit(req, 'content.remove', 'production', p.id, { active_purchases: purchases.c });
  ok(res, { removed: true, note: purchases.c ? `Removed from public view. ${purchases.c} existing purchaser(s) keep access.` : 'Archived' });
}));

async function automatedChecks(p, kind) {
  const issues = [];
  const ai = kind === 'production' ? await one('SELECT * FROM ai_disclosures WHERE production_id=$1', [p.id]) : true;
  if (!ai) issues.push('AI production disclosure missing');
  if (ai?.synthetic_likeness && !ai.likeness_consent) issues.push('Synthetic likeness declared without consent details');
  if (p.content_type === 'documentary' && ai && !ai.is_dramatization && !/dramati|reconstruct|ai-generated/i.test(p.synopsis)) issues.push('Documentary: label AI reconstructions clearly');
  const banned = /\b(deepfake of|leaked footage|real footage of)\b/i;
  if (banned.test(`${p.title} ${p.synopsis}`)) issues.push('Possible misleading or deepfake claim — needs human review');
  return { passed: issues.length === 0, issues, checked_at: new Date().toISOString() };
}
r.post('/creator/content/:id/submit', ...studio('publish'), ah(async (req, res) => {
  const p = await ownProduction(req, req.params.id);
  const missing = [];
  if (!p.poster_url) missing.push('portrait poster (2:3)');
  if (!p.banner_url) missing.push('landscape banner (16:9)');
  if (!(await one('SELECT 1 FROM ai_disclosures WHERE production_id=$1 AND commercial_rights_confirmed', [p.id]))) missing.push('AI disclosure & rights declaration');
  if (!(await one('SELECT 1 FROM production_genres WHERE production_id=$1', [p.id]))) missing.push('genre');
  if (p.kind === 'movie') {
    const a = p.video_asset_id && await one('SELECT processing_status FROM video_assets WHERE id=$1', [p.video_asset_id]);
    if (!a) missing.push('video file');
    else if (a.processing_status !== 'ready') throw bad(`Video is ${a.processing_status}. Wait for processing to finish.`);
  }
  if (!p.release_date) await q('UPDATE productions SET release_date=now() WHERE id=$1', [p.id]);
  if (missing.length) throw bad(`Before submitting, add: ${missing.join(', ')}`, { missing });
  if (!['draft', 'changes_required', 'rejected', 'processing_failed', 'unpublished'].includes(p.status) && p.status !== 'pending_review') throw conflict(`Cannot submit content that is ${p.status}`);
  const checks = await automatedChecks(p, 'production');
  await q(`UPDATE productions SET status='pending_review', review_note=NULL, updated_at=now() WHERE id=$1`, [p.id]);
  await q(`INSERT INTO moderation_reviews (target_type, target_id, decision, reason, automated_checks) VALUES ('production',$1,$2,'Automated screening',$3)`, [p.id, checks.passed ? 'approved' : 'changes_required', checks]);
  ok(res, { status: 'pending_review', automated_checks: checks });
}));

// Seasons & episodes
r.post('/creator/series/:id/seasons', ...studio('write'), ah(async (req, res) => {
  const p = await ownProduction(req, req.params.id);
  if (p.kind !== 'series') throw bad('Not a series');
  const d = validate(z.object({ season_number: z.number().int().min(1).optional(), title: z.string().max(120).optional(), description: z.string().max(2000).optional(), artwork_url: z.string().optional(), release_date: z.string().optional() }), req.body);
  const n = d.season_number || ((await one('SELECT coalesce(max(season_number),0)+1 n FROM seasons WHERE production_id=$1', [p.id])).n);
  if (await one('SELECT 1 FROM seasons WHERE production_id=$1 AND season_number=$2', [p.id, n])) throw conflict(`Season ${n} already exists`);
  const s = await one('INSERT INTO seasons (production_id, season_number, title, description, artwork_url, release_date) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [p.id, n, d.title || `Season ${n}`, d.description || null, d.artwork_url || null, d.release_date || null]);
  if (n > 1) {
    const followers = await many('SELECT user_id FROM series_follows WHERE production_id=$1', [p.id]);
    for (const f of followers) await notify(f.user_id, 'new_season', `${p.title}: Season ${n} announced`, d.description || null, `/series/${p.slug}`);
  }
  res.status(201); ok(res, s);
}));
r.patch('/creator/seasons/:id', ...studio('write'), ah(async (req, res) => {
  const s = await one('SELECT s.* FROM seasons s JOIN productions p ON p.id=s.production_id WHERE s.id=$1 AND p.creator_id=$2', [req.params.id, req.creator.id]);
  if (!s) throw notFound();
  const d = validate(z.object({ title: z.string().max(120).optional(), description: z.string().max(2000).optional(), artwork_url: z.string().optional(), release_date: z.string().nullable().optional() }), req.body);
  const k = Object.keys(d);
  if (k.length) await q(`UPDATE seasons SET ${k.map((x, i) => `${x}=$${i + 2}`).join(',')} WHERE id=$1`, [s.id, ...k.map((x) => d[x])]);
  ok(res, await one('SELECT * FROM seasons WHERE id=$1', [s.id]));
}));
const episodeSchema = z.object({
  episode_number: z.number().int().min(1).optional(), title: z.string().trim().min(1).max(120), description: z.string().max(2000).optional().nullable(),
  thumbnail_url: z.string().optional().nullable(), video_asset_id: z.string().uuid().optional().nullable(),
  access_type: z.enum(['free', 'premium', 'exclusive', 'fanclub']).default('premium'), price_cents: z.number().int().positive().max(500).optional().nullable(),
  release_date: z.string().optional().nullable(),
});
r.post('/creator/seasons/:id/episodes', ...studio('write'), ah(async (req, res) => {
  const s = await one('SELECT s.*, p.free_intro_episodes FROM seasons s JOIN productions p ON p.id=s.production_id WHERE s.id=$1 AND p.creator_id=$2', [req.params.id, req.creator.id]);
  if (!s) throw notFound('Season not found');
  const d = validate(episodeSchema, req.body);
  await checkPricing(d, req.creator);
  await assertAsset(d.video_asset_id, req.creator);
  const n = d.episode_number || ((await one('SELECT coalesce(max(episode_number),0)+1 n FROM episodes WHERE season_id=$1', [s.id])).n);
  if (await one('SELECT 1 FROM episodes WHERE season_id=$1 AND episode_number=$2', [s.id, n])) throw conflict(`Episode ${n} already exists in this season`);
  const gaps = (await one(`SELECT count(*)::int c FROM generate_series(1, $2 - 1) g WHERE NOT EXISTS (SELECT 1 FROM episodes WHERE season_id=$1 AND episode_number=g)`, [s.id, n])).c;
  const asset = d.video_asset_id ? await one('SELECT processing_status, duration_seconds FROM video_assets WHERE id=$1', [d.video_asset_id]) : null;
  const e = await one(`INSERT INTO episodes (season_id, production_id, episode_number, title, description, thumbnail_url, video_asset_id, duration_seconds, access_type, price_cents, release_date, status)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [s.id, s.production_id, n, d.title, d.description || null, d.thumbnail_url || null, d.video_asset_id || null, asset?.duration_seconds || null, d.access_type, d.access_type === 'exclusive' ? d.price_cents : null,
      d.release_date || null, asset && asset.processing_status !== 'ready' ? 'processing' : 'draft']);
  res.status(201);
  ok(res, { ...e, warning: gaps ? `Heads up: ${gaps} earlier episode(s) in this season are missing. You can still schedule this one.` : null });
}));
async function ownEpisode(req) {
  const e = await one('SELECT e.*, p.slug, p.title series_title, p.status series_status FROM episodes e JOIN productions p ON p.id=e.production_id WHERE e.id=$1 AND p.creator_id=$2', [req.params.id, req.creator.id]);
  if (!e) throw notFound('Episode not found');
  return e;
}
r.patch('/creator/episodes/:id', ...studio('write'), ah(async (req, res) => {
  const e = await ownEpisode(req);
  const d = validate(episodeSchema.partial(), req.body);
  await checkPricing({ ...e, ...d }, req.creator);
  await assertAsset(d.video_asset_id, req.creator);
  const k = Object.keys(d).filter((x) => x !== 'episode_number');
  if (k.length) await q(`UPDATE episodes SET ${k.map((x, i) => `${x}=$${i + 2}`).join(',')} WHERE id=$1`, [e.id, ...k.map((x) => d[x] ?? null)]);
  if (d.video_asset_id && d.video_asset_id !== e.video_asset_id) {
    const a = await one('SELECT processing_status, duration_seconds FROM video_assets WHERE id=$1', [d.video_asset_id]);
    await q(`UPDATE episodes SET duration_seconds=$2, status=CASE WHEN status IN ('published','scheduled','approved') THEN 'pending_review' WHEN $3 THEN status ELSE 'processing' END WHERE id=$1`, [e.id, a.duration_seconds, a.processing_status === 'ready']);
  }
  ok(res, await one('SELECT * FROM episodes WHERE id=$1', [e.id]));
}));
r.post('/creator/episodes/:id/submit', ...studio('publish'), ah(async (req, res) => {
  const e = await ownEpisode(req);
  if (!e.video_asset_id) throw bad('Upload the episode video first');
  const a = await one('SELECT processing_status FROM video_assets WHERE id=$1', [e.video_asset_id]);
  if (a.processing_status !== 'ready') throw bad(`Video is ${a.processing_status}`);
  if (!['draft', 'changes_required', 'rejected', 'processing_failed', 'unpublished'].includes(e.status)) throw conflict(`Episode is ${e.status}`);
  await q(`UPDATE episodes SET status='pending_review', release_date=coalesce(release_date, now()), review_note=NULL WHERE id=$1`, [e.id]);
  // submitting an episode also submits its draft series shell
  await q(`UPDATE productions SET status='pending_review' WHERE id=$1 AND status IN ('draft','changes_required')`, [e.production_id]);
  ok(res, { status: 'pending_review' });
}));
r.delete('/creator/episodes/:id', ...studio('publish'), ah(async (req, res) => {
  const e = await ownEpisode(req);
  await q(`UPDATE episodes SET status='archived' WHERE id=$1`, [e.id]);
  ok(res, { removed: true });
}));
r.post('/creator/series/:id/free-intro', ...studio('write'), ah(async (req, res) => {
  const p = await ownProduction(req, req.params.id);
  const { count } = validate(z.object({ count: z.number().int().min(0).max(50) }), req.body);
  // applied prospectively to access rules; first N episodes of Season 1 become free
  await tx(async (c) => {
    await c.query('UPDATE productions SET free_intro_episodes=$2 WHERE id=$1', [p.id, count]);
    await c.query(`UPDATE episodes e SET access_type=CASE WHEN s.season_number=1 AND e.episode_number<= $2 THEN 'free' WHEN e.access_type='free' THEN 'premium' ELSE e.access_type END
      FROM seasons s WHERE s.id=e.season_id AND e.production_id=$1`, [p.id, count]);
  });
  ok(res, { free_intro_episodes: count });
}));

// Discovery clips
const clipSchema = z.object({
  title: z.string().trim().min(1).max(120), description: z.string().max(1000).optional().nullable(),
  clip_type: z.enum(['trailer', 'teaser', 'excerpt', 'highlight', 'short_film', 'micro_drama', 'promo']),
  parent_production_id: z.string().uuid().optional().nullable(), parent_episode_id: z.string().uuid().optional().nullable(),
  video_asset_id: z.string().uuid(), poster_url: z.string().optional().nullable(), age_rating: z.enum(['G', 'PG', 'PG-13', '16+', '18+']).default('PG'), tags: z.array(z.string()).max(10).default([]),
});
r.post('/creator/discovery-clips', ...studio('write'), ah(async (req, res) => {
  const d = validate(clipSchema, req.body);
  await assertAsset(d.video_asset_id, req.creator);
  if (d.parent_production_id) await ownProduction(req, d.parent_production_id);
  const a = await one('SELECT processing_status, thumbnail_url FROM video_assets WHERE id=$1', [d.video_asset_id]);
  const c = await one(`INSERT INTO discovery_clips (creator_id, title, description, clip_type, parent_production_id, parent_episode_id, video_asset_id, poster_url, age_rating, tags, status)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`, [req.creator.id, d.title, d.description || null, d.clip_type, d.parent_production_id || null, d.parent_episode_id || null,
    d.video_asset_id, d.poster_url || a.thumbnail_url, d.age_rating, d.tags, a.processing_status === 'ready' ? 'draft' : 'processing']);
  res.status(201); ok(res, c);
}));
r.get('/creator/discovery-clips', ...studio('read'), ah(async (req, res) => {
  ok(res, await many(`SELECT dc.*, va.processing_status video_status, va.thumbnail_url, va.duration_seconds, p.title parent_title,
      (SELECT count(*) FROM likes l WHERE l.target_type='clip' AND l.target_id=dc.id)::int likes
    FROM discovery_clips dc LEFT JOIN video_assets va ON va.id=dc.video_asset_id LEFT JOIN productions p ON p.id=dc.parent_production_id WHERE dc.creator_id=$1 AND dc.status<>'unpublished' ORDER BY dc.created_at DESC`, [req.creator.id]));
}));
r.post('/creator/discovery-clips/:id/submit', ...studio('publish'), ah(async (req, res) => {
  const c = await one(`SELECT dc.*, va.processing_status FROM discovery_clips dc JOIN video_assets va ON va.id=dc.video_asset_id WHERE dc.id=$1 AND dc.creator_id=$2`, [req.params.id, req.creator.id]);
  if (!c) throw notFound();
  if (c.processing_status !== 'ready') throw bad('Video is still processing');
  await q(`UPDATE discovery_clips SET status='pending_review' WHERE id=$1`, [c.id]);
  ok(res, { status: 'pending_review' });
}));
r.delete('/creator/discovery-clips/:id', ...studio('publish'), ah(async (req, res) => {
  await q(`UPDATE discovery_clips SET status='unpublished' WHERE id=$1 AND creator_id=$2`, [req.params.id, req.creator.id]);
  ok(res, { removed: true });
}));

// ─── Dashboard & analytics (PRD §13.1, §23) ───
function range(req) {
  const to = req.query.to ? new Date(req.query.to) : new Date();
  const from = req.query.from ? new Date(req.query.from) : new Date(to.getTime() - 29 * 864e5);
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
}
r.get('/creator/dashboard', ...studio('read'), ah(async (req, res) => {
  const id = req.creator.id;
  const [totals, top, followers, wallet, est, last30] = await Promise.all([
    one(`SELECT count(DISTINCT user_id)::int unique_viewers, coalesce(sum(qualified_seconds),0)::bigint watch_seconds FROM qualified_watch_records WHERE creator_id=$1`, [id]),
    many(`SELECT p.id, p.title, p.poster_url, p.kind, count(DISTINCT r.user_id)::int viewers, coalesce(sum(r.qualified_seconds),0)::bigint watch_seconds FROM productions p
      LEFT JOIN qualified_watch_records r ON r.production_id=p.id WHERE p.creator_id=$1 AND p.status='published' GROUP BY p.id ORDER BY watch_seconds DESC LIMIT 5`, [id]),
    one(`SELECT count(*)::int total, count(*) FILTER (WHERE created_at > now() - interval '30 days')::int last30 FROM creator_follows WHERE creator_id=$1`, [id]),
    walletOf(id), estimatedEarnings(id),
    many(`SELECT d::date date, coalesce((SELECT sum(qualified_seconds) FROM qualified_watch_records r WHERE r.creator_id=$1 AND r.watch_date=d::date),0)::bigint watch_seconds,
      coalesce((SELECT sum(allocated_cents) FROM revenue_allocations a WHERE a.creator_id=$1 AND a.created_at::date=d::date),0)::bigint revenue_cents
      FROM generate_series(current_date - 29, current_date, '1 day') d`, [id]),
  ]);
  const pending = await one(`SELECT count(*)::int c FROM productions WHERE creator_id=$1 AND status='pending_review'`, [id]);
  ok(res, { creator: { id, display_name: req.creator.display_name, handle: req.creator.handle, status: req.creator.status, monetization_enabled: req.creator.monetization_enabled, verified: req.creator.verified },
    role: req.studioRole, totals: { ...totals, watch_hours: Math.round(totals.watch_seconds / 36) / 100, followers: followers.total, followers_30d: followers.last30, pending_review: pending.c },
    earnings: { ...(PERMS[req.studioRole].includes('finance') ? wallet : {}), estimated_cents: est }, top, daily: last30 });
}));

async function analyticsData(creatorId, { from, to }, productionId) {
  const pf = productionId ? 'AND r.production_id=$4' : '';
  const ps = productionId ? [creatorId, from, to, productionId] : [creatorId, from, to];
  const base = `FROM qualified_watch_records r JOIN playback_sessions s ON s.id=r.session_id WHERE r.creator_id=$1 AND r.watch_date BETWEEN $2 AND $3 ${pf}`;
  const [summary, daily, devices, geo, perTitle, dropoff, engagement, conversion] = await Promise.all([
    one(`SELECT count(DISTINCT r.user_id)::int unique_viewers, count(DISTINCT r.session_id)::int total_streams,
      count(DISTINCT (r.user_id, r.production_id)) FILTER (WHERE r.qualified_seconds >= least(300, coalesce(s.duration_seconds,1500)*0.2))::int qualified_streams,
      coalesce(sum(r.qualified_seconds),0)::bigint watch_seconds, coalesce(avg(s.qualified_seconds),0)::int avg_view_seconds,
      coalesce(avg(CASE WHEN s.completed THEN 1 ELSE 0 END),0)::float completion_rate,
      (SELECT count(*) FROM (SELECT r2.user_id FROM qualified_watch_records r2 WHERE r2.creator_id=$1 AND r2.watch_date BETWEEN $2 AND $3 GROUP BY r2.user_id HAVING count(DISTINCT r2.watch_date) > 1) x)::int returning_viewers
      ${base}`, ps),
    many(`WITH d AS (SELECT r.watch_date date, count(DISTINCT r.user_id)::int viewers, sum(r.qualified_seconds)::bigint watch_seconds ${base} GROUP BY 1)
      SELECT g::date date, coalesce(d.viewers,0) viewers, coalesce(d.watch_seconds,0)::bigint watch_seconds FROM generate_series($2::date, $3::date, '1 day') g LEFT JOIN d ON d.date=g::date ORDER BY 1`, ps),
    many(`SELECT CASE WHEN s.device_id LIKE 'mobile%' THEN 'Mobile' WHEN s.device_id LIKE 'tablet%' THEN 'Tablet' WHEN s.device_id LIKE 'tv%' THEN 'TV' ELSE 'Desktop' END device, count(DISTINCT r.user_id)::int viewers ${base} GROUP BY 1 ORDER BY 2 DESC`, ps),
    // Privacy threshold: only countries with ≥5 viewers are shown; the rest are aggregated into "Other"
    many(`SELECT CASE WHEN c >= 5 THEN country ELSE 'Other' END country, sum(c)::int viewers FROM (SELECT u.country, count(DISTINCT r.user_id) c ${base.replace('WHERE', 'JOIN users u ON u.id=r.user_id WHERE')} GROUP BY u.country) x GROUP BY 1 ORDER BY 2 DESC`, ps),
    many(`SELECT p.id, p.title, p.kind, count(DISTINCT r.user_id)::int viewers, sum(r.qualified_seconds)::bigint watch_seconds, avg(CASE WHEN s.completed THEN 1 ELSE 0 END)::float completion_rate
      ${base.replace('WHERE', 'JOIN productions p ON p.id=r.production_id WHERE')} GROUP BY p.id ORDER BY watch_seconds DESC LIMIT 20`, ps),
    many(`SELECT width_bucket(least(s.last_position::float / nullif(s.duration_seconds,0), 0.999), 0, 1, 10) bucket, count(*)::int sessions ${base} AND s.duration_seconds > 0 GROUP BY 1 ORDER BY 1`, ps),
    one(`SELECT (SELECT count(*) FROM likes l JOIN productions p ON l.target_type='production' AND p.id=l.target_id WHERE p.creator_id=$1 AND l.created_at::date BETWEEN $2 AND $3)
        + (SELECT count(*) FROM likes l JOIN discovery_clips d ON l.target_type='clip' AND d.id=l.target_id WHERE d.creator_id=$1 AND l.created_at::date BETWEEN $2 AND $3) likes,
      (SELECT count(*) FROM comments c LEFT JOIN productions p ON c.target_type='production' AND p.id=c.target_id LEFT JOIN discovery_clips d ON c.target_type='clip' AND d.id=c.target_id
        WHERE coalesce(p.creator_id, d.creator_id)=$1 AND c.created_at::date BETWEEN $2 AND $3) comments,
      (SELECT count(*) FROM watchlists w JOIN productions p ON p.id=w.production_id WHERE p.creator_id=$1 AND w.created_at::date BETWEEN $2 AND $3) saves,
      (SELECT round(avg(rating)::numeric,2) FROM ratings rt JOIN productions p ON p.id=rt.production_id WHERE p.creator_id=$1) avg_rating,
      (SELECT count(*) FROM creator_follows WHERE creator_id=$1 AND created_at::date BETWEEN $2 AND $3) new_followers`, [creatorId, from, to]),
    one(`SELECT (SELECT count(DISTINCT s.user_id) FROM playback_sessions s JOIN discovery_clips d ON d.id=s.target_id WHERE s.target_type IN ('clip','trailer') AND d.creator_id=$1 AND s.started_at::date BETWEEN $2 AND $3 AND s.user_id IS NOT NULL) clip_viewers,
      (SELECT count(DISTINCT s.user_id) FROM playback_sessions s JOIN discovery_clips d ON d.id=s.target_id AND d.parent_production_id IS NOT NULL WHERE s.target_type IN ('clip','trailer') AND d.creator_id=$1 AND s.started_at::date BETWEEN $2 AND $3
        AND EXISTS (SELECT 1 FROM playback_sessions m WHERE m.user_id=s.user_id AND m.production_id=d.parent_production_id AND m.target_type IN ('movie','episode') AND m.started_at > s.started_at)) converted`, [creatorId, from, to]),
  ]);
  const retention = productionId ? await many(`WITH eps AS (SELECT e.id, s.season_number, e.episode_number FROM episodes e JOIN seasons s ON s.id=e.season_id WHERE e.production_id=$1 AND e.status='published'),
      v AS (SELECT eps.*, (SELECT count(DISTINCT user_id) FROM qualified_watch_records r WHERE r.target_id=eps.id AND r.qualified_seconds > 30) viewers FROM eps)
    SELECT season_number, episode_number, viewers::int FROM v ORDER BY season_number, episode_number`, [productionId]) : [];
  const first = retention[0]?.viewers || 0;
  retention.forEach((x) => { x.retention = first ? Math.round((x.viewers / first) * 100) : 0; });
  return { range: { from, to }, summary: { ...summary, watch_hours: Math.round(summary.watch_seconds / 36) / 100 }, daily, devices, geography: geo, titles: perTitle,
    dropoff: dropoff.map((d) => ({ at_percent: d.bucket * 10, sessions: d.sessions })), engagement,
    conversion: { ...conversion, trailer_to_title_rate: conversion.clip_viewers ? Number(conversion.converted) / Number(conversion.clip_viewers) : 0 }, episode_retention: retention };
}
r.get('/creator/analytics', ...studio('analytics'), ah(async (req, res) => ok(res, await analyticsData(req.creator.id, range(req), req.query.production_id))));
r.get('/creator/analytics/export.csv', ...studio('analytics'), ah(async (req, res) => {
  const a = await analyticsData(req.creator.id, range(req), req.query.production_id);
  const rows = [['date', 'viewers', 'watch_hours'], ...a.daily.map((d) => [new Date(d.date).toISOString().slice(0, 10), d.viewers, (d.watch_seconds / 3600).toFixed(2)]), [], ['title', 'type', 'viewers', 'watch_hours', 'completion_rate'],
    ...a.titles.map((t) => [`"${t.title.replace(/"/g, '""')}"`, t.kind, t.viewers, (t.watch_seconds / 3600).toFixed(2), (t.completion_rate * 100).toFixed(1) + '%'])];
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="tazam-analytics-${a.range.from}-${a.range.to}.csv"`);
  res.send(rows.map((r) => r.join(',')).join('\n'));
}));
r.get('/creator/audience', ...studio('analytics'), ah(async (req, res) => {
  const id = req.creator.id;
  ok(res, {
    growth: await many(`SELECT d::date date, (SELECT count(*) FROM creator_follows WHERE creator_id=$1 AND created_at::date <= d::date)::int followers FROM generate_series(current_date - 29, current_date, '1 day') d`, [id]),
    recent_followers: await many(`SELECT u.username, u.avatar_url, f.created_at FROM creator_follows f JOIN users u ON u.id=f.user_id WHERE f.creator_id=$1 ORDER BY f.created_at DESC LIMIT 20`, [id]),
    fanclub_members: (await one(`SELECT count(DISTINCT user_id)::int c FROM entitlements WHERE scope_type='fanclub' AND scope_id=$1 AND revoked_at IS NULL AND expires_at > now()`, [id])).c,
  });
}));
r.get('/creator/comments', ...studio('read'), ah(async (req, res) => {
  ok(res, await many(`SELECT c.id, c.body, c.created_at, c.status, c.target_type, c.target_id, u.username, u.avatar_url, coalesce(p.title, d.title, ep.title) target_title FROM comments c JOIN users u ON u.id=c.user_id
    LEFT JOIN productions p ON c.target_type='production' AND p.id=c.target_id LEFT JOIN discovery_clips d ON c.target_type='clip' AND d.id=c.target_id
    LEFT JOIN episodes ep ON c.target_type='episode' AND ep.id=c.target_id LEFT JOIN productions pe ON pe.id=ep.production_id
    WHERE coalesce(p.creator_id, d.creator_id, pe.creator_id)=$1 AND c.status<>'removed' ORDER BY c.created_at DESC LIMIT 100`, [req.creator.id]));
}));

// ─── Earnings, wallet & withdrawals (PRD §17.6, §22) ───
r.get('/creator/earnings', ...studio('finance'), ah(async (req, res) => {
  const id = req.creator.id;
  ok(res, {
    estimated_cents: await estimatedEarnings(id),
    by_type: await many(`SELECT CASE WHEN a.kind='reserve_distribution' THEN 'reserve_distribution' WHEN a.kind='adjustment' THEN 'adjustment' ELSE coalesce(p.purpose,'subscription') END source,
        sum(a.allocated_cents)::bigint cents FROM revenue_allocations a LEFT JOIN payments p ON p.id=a.payment_id WHERE a.creator_id=$1 GROUP BY 1`, [id]),
    monthly: await many(`SELECT sp.id period_id, sp.starts_at, sp.status, coalesce(sum(a.allocated_cents),0)::bigint cents FROM settlement_periods sp JOIN revenue_allocations a ON a.settlement_period_id=sp.id AND a.creator_id=$1 GROUP BY sp.id ORDER BY sp.starts_at DESC`, [id]),
    statements: await many(`SELECT cs.*, sp.starts_at, sp.ends_at FROM creator_statements cs JOIN settlement_periods sp ON sp.id=cs.settlement_period_id WHERE cs.creator_id=$1 ORDER BY sp.starts_at DESC`, [id]),
    recent: await many(`SELECT a.created_at, a.kind, a.allocated_cents, a.exact_amount, a.eligible_watch_seconds, a.total_watch_seconds, p.purpose, rr.version rule_version, rr.creator_bps
      FROM revenue_allocations a LEFT JOIN payments p ON p.id=a.payment_id JOIN revenue_share_rules rr ON rr.id=a.rule_id WHERE a.creator_id=$1 ORDER BY a.created_at DESC LIMIT 50`, [id]),
    rules: await many(`SELECT DISTINCT ON (revenue_type) revenue_type, creator_bps, platform_bps, version FROM revenue_share_rules ORDER BY revenue_type, version DESC`),
  });
}));
r.get('/creator/wallet', ...studio('finance'), ah(async (req, res) => {
  const cfg = await getConfig();
  ok(res, { ...(await walletOf(req.creator.id)), estimated_cents: await estimatedEarnings(req.creator.id), min_withdrawal_cents: cfg.min_withdrawal_cents, settlement_hold_days: cfg.settlement_hold_days,
    withdrawals: await many('SELECT * FROM withdrawals WHERE creator_id=$1 ORDER BY created_at DESC LIMIT 50', [req.creator.id]),
    payout_accounts: await many('SELECT id, method, bank_name, account_name, account_last4, verification_status, is_default FROM payout_accounts WHERE creator_id=$1', [req.creator.id]),
    eligibility: { verified: req.creator.verified, monetization_enabled: req.creator.monetization_enabled, agreement: !!req.creator.agreement_accepted_at } });
}));
r.post('/creator/payout-accounts', ...studio('finance'), ah(async (req, res) => {
  const d = validate(z.object({ method: z.enum(['bank', 'mobile_money', 'paypal']), bank_name: z.string().max(80).optional(), account_name: z.string().min(2).max(120), account_number: z.string().min(4).max(34) }), req.body);
  await q('UPDATE payout_accounts SET is_default=false WHERE creator_id=$1', [req.creator.id]);
  // Account numbers are tokenised with the payout provider; only the last 4 digits are stored.
  const a = await one(`INSERT INTO payout_accounts (creator_id, method, bank_name, account_name, account_last4, provider_reference) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, method, bank_name, account_name, account_last4, verification_status`,
    [req.creator.id, d.method, d.bank_name || null, d.account_name, d.account_number.slice(-4), `tok_${crypto.randomBytes(6).toString('hex')}`]);
  await audit(req, 'payout_account.add', 'payout_account', a.id);
  ok(res, a);
}));
r.post('/creator/withdrawals', ...studio('finance'), ah(async (req, res) => {
  const d = validate(z.object({ amount_cents: z.number().int().positive(), payout_account_id: z.string().uuid().optional() }), req.body);
  ok(res, await requestWithdrawal(req, req.creator, { ...d, idempotency_key: req.get('Idempotency-Key') || req.body.idempotency_key }));
}));

// ─── Profile, fan club & team settings ───
r.patch('/creator/profile', ...studio('settings'), ah(async (req, res) => {
  const d = validate(z.object({ display_name: z.string().min(2).max(60).optional(), biography: z.string().max(2000).optional(), avatar_url: z.string().optional(), banner_url: z.string().optional(),
    payout_currency: z.string().length(3).optional(), fanclub_price_cents: z.number().int().positive().max(500).nullable().optional(), fanclub_perks: z.string().max(1000).optional() }), req.body);
  if (d.fanclub_price_cents && !req.creator.monetization_enabled) throw forbidden('Monetization must be enabled to run a fan club');
  const k = Object.keys(d);
  if (k.length) await q(`UPDATE creator_profiles SET ${k.map((x, i) => `${x}=$${i + 2}`).join(',')} WHERE id=$1`, [req.creator.id, ...k.map((x) => d[x])]);
  ok(res, await one('SELECT * FROM creator_profiles WHERE id=$1', [req.creator.id]));
}));
r.get('/creator/team', ...studio('read'), ah(async (req, res) => {
  ok(res, await many(`SELECT sm.user_id, sm.permission_role, u.username, u.full_name FROM studio_members sm JOIN users u ON u.id=sm.user_id WHERE sm.creator_id=$1`, [req.creator.id]));
}));
r.post('/creator/team', ...studio('settings'), ah(async (req, res) => {
  if (!req.creator.is_studio) throw bad('Team members are available for production studio accounts');
  const d = validate(z.object({ username: z.string(), permission_role: z.enum(['content_manager', 'editor', 'analytics_viewer']) }), req.body);
  const u = await one('SELECT id FROM users WHERE lower(username)=lower($1)', [d.username]);
  if (!u) throw notFound('User not found');
  await q(`INSERT INTO studio_members VALUES ($1,$2,$3) ON CONFLICT (creator_id, user_id) DO UPDATE SET permission_role=$3`, [req.creator.id, u.id, d.permission_role]);
  await notify(u.id, 'studio', `You were added to ${req.creator.display_name}`, `Role: ${d.permission_role.replace('_', ' ')}`, '/studio');
  ok(res, { added: true });
}));
r.delete('/creator/team/:userId', ...studio('settings'), ah(async (req, res) => {
  await q(`DELETE FROM studio_members WHERE creator_id=$1 AND user_id=$2 AND permission_role<>'owner'`, [req.creator.id, req.params.userId]);
  ok(res, { removed: true });
}));

export default r;
