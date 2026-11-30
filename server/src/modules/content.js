import { Router } from 'express';
import { ah, ok, one, many, q, optionalAuth, notFound, paginate, allowedRatings, getConfig, hasRole } from '../lib/core.js';
import { cards, topTen, recommended, userProfile, rank, productionStats, clipCols, CARD_COLS, VISIBLE } from '../lib/catalog.js';
import { checkAccess, premiumActive } from '../lib/finance.js';

const r = Router();
r.use(optionalAuth);

const isUuid = (s) => /^[0-9a-f-]{36}$/i.test(s);

// ─── Home (PRD §9) ───
r.get('/home', ah(async (req, res) => {
  const u = req.user;
  const sections = await many('SELECT * FROM homepage_sections WHERE enabled ORDER BY position');
  const cfg = await getConfig();
  const out = [];
  const build = {
    top_ten: async () => (await topTen(u)).items,
    continue_watching: async () => !u ? [] : many(`SELECT DISTINCT ON (w.production_id) w.target_type, w.target_id, w.position_seconds, w.duration_seconds, w.updated_at,
        e.title episode_title, e.episode_number, s.season_number, ${CARD_COLS}
      FROM watch_progress w JOIN productions p ON p.id=w.production_id JOIN creator_profiles cp ON cp.id=p.creator_id
      LEFT JOIN episodes e ON w.target_type='episode' AND e.id=w.target_id LEFT JOIN seasons s ON s.id=e.season_id
      WHERE w.user_id=$1 AND NOT w.completed AND NOT w.hidden AND w.position_seconds > 5 AND ${VISIBLE()}
      ORDER BY w.production_id, w.updated_at DESC`, [u.id]).then((rows) => rows.sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at)).slice(0, 15)),
    recommended: async () => (await recommended(u, 16)).items,
    trending_series: async () => cards(u, { where: [`p.kind='series'`], order: `(SELECT coalesce(sum(qualified_seconds),0) FROM qualified_watch_records r WHERE r.production_id=p.id AND r.watch_date > current_date - 14) DESC, p.published_at DESC` , limit: 15 }),
    new_releases: async () => cards(u, { where: [`p.kind='movie'`], order: 'p.published_at DESC', limit: 15 }),
    latest_episodes: async () => many(`SELECT e.id, e.title, e.episode_number, e.thumbnail_url, e.duration_seconds, e.access_type, e.published_at, s.season_number,
        p.id production_id, p.slug, p.title series_title, p.poster_url, p.banner_url, json_build_object('display_name', cp.display_name, 'handle', cp.handle) creator
      FROM episodes e JOIN seasons s ON s.id=e.season_id JOIN productions p ON p.id=e.production_id JOIN creator_profiles cp ON cp.id=p.creator_id
      WHERE e.status='published' AND (e.release_date IS NULL OR e.release_date<=now()) AND ${VISIBLE()} AND p.age_rating = ANY($1)
      ORDER BY e.published_at DESC NULLS LAST LIMIT 15`, [allowedRatings(u)]),
    free_to_watch: async () => cards(u, { where: [`p.access_type='free'`], order: 'random()', limit: 15 }),
    premium: async () => cards(u, { where: [`p.access_type='premium'`], order: 'p.published_at DESC', limit: 15 }),
    upcoming_premieres: async () => cards(u, { visible: false, where: [`cp.status='approved'`, `(p.status IN ('scheduled','approved') OR (p.status='published' AND p.release_date>now()))`, `p.release_date > now()`], order: 'p.release_date ASC', limit: 12 }),
    popular_creators: async () => many(`SELECT cp.id, cp.display_name, cp.handle, cp.avatar_url, cp.verified, cp.is_studio,
        (SELECT count(*) FROM creator_follows f WHERE f.creator_id=cp.id)::int followers,
        (SELECT count(*) FROM productions p WHERE p.creator_id=cp.id AND p.status='published')::int titles
      FROM creator_profiles cp WHERE cp.status='approved' ORDER BY followers DESC, titles DESC LIMIT 12`),
    because_you_watched: async () => {
      if (!u) return [];
      const last = await one(`SELECT p.id, p.title FROM watch_progress w JOIN productions p ON p.id=w.production_id WHERE w.user_id=$1 ORDER BY w.updated_at DESC LIMIT 1`, [u.id]);
      if (!last) return [];
      const items = await cards(u, { where: [`p.id <> $1`, `EXISTS (SELECT 1 FROM production_genres a JOIN production_genres b ON a.genre_id=b.genre_id WHERE a.production_id=$1 AND b.production_id=p.id)`], params: [last.id], order: 'random()', limit: 12 });
      return { title: `Because you watched ${last.title}`, items };
    },
    hidden_gems: async () => cards(u, { where: [`(SELECT count(*) FROM creator_follows f WHERE f.creator_id=cp.id) < 50`, `coalesce((SELECT avg(rating) FROM ratings WHERE production_id=p.id),4) >= 3.8`], order: 'random()', limit: 12 }),
    genres: async () => many(`SELECT g.id, g.name, g.slug, (SELECT p.banner_url FROM production_genres pg JOIN productions p ON p.id=pg.production_id WHERE pg.genre_id=g.id AND p.status='published' ORDER BY p.published_at DESC LIMIT 1) image,
        (SELECT count(*) FROM production_genres pg JOIN productions p ON p.id=pg.production_id WHERE pg.genre_id=g.id AND p.status='published')::int titles FROM genres g WHERE g.active ORDER BY titles DESC, g.name`),
    from_following: async () => !u ? [] : cards(u, { where: [`p.creator_id IN (SELECT creator_id FROM creator_follows WHERE user_id=$1)`], params: [u.id], order: 'p.published_at DESC', limit: 15 }),
  };
  const results = await Promise.all(sections.map(async (s) => {
    const fn = build[s.key];
    if (!fn) return null;
    let v = await fn();
    let title = s.title;
    if (v && !Array.isArray(v)) { title = v.title; v = v.items; }
    return v?.length ? { key: s.key, title, items: v } : null;
  }));
  for (const x of results) if (x) out.push(x);
  // Personalised sections only appear with sufficient data; new users get curated/trending (PRD §9.2)
  ok(res, { sections: out, carousel_interval_seconds: cfg.carousel_interval_seconds, premium: u ? await premiumActive(u.id) : false });
}));

r.get('/movies/top-ten', ah(async (req, res) => ok(res, await topTen(req.user))));
r.get('/genres', ah(async (_req, res) => ok(res, await many('SELECT id, name, slug FROM genres WHERE active ORDER BY name'))));

// ─── Catalogue (PRD §11.1) ───
function catalogueFilters(req, kind) {
  const where = [], params = [];
  const add = (sql, v) => { params.push(v); where.push(sql.replace(/\$\?/g, `$${params.length}`)); };
  if (kind) add(`p.kind=$?`, kind);
  const f = req.query;
  if (f.genre) add(`EXISTS (SELECT 1 FROM production_genres pg JOIN genres g ON g.id=pg.genre_id WHERE pg.production_id=p.id AND (g.slug=$? OR g.name=$?))`, f.genre);
  if (f.year) add(`extract(year from coalesce(p.release_date,p.published_at))=$?`, Number(f.year));
  if (f.language) add(`p.language=$?`, f.language);
  if (f.format) add(`p.content_type=$?`, f.format);
  if (f.access) add(`p.access_type=$?`, f.access);
  if (f.age_rating) add(`p.age_rating=$?`, f.age_rating);
  if (f.creator) add(`(cp.handle=$? OR cp.id::text=$?)`, f.creator);
  if (f.duration === 'short') where.push('p.duration_seconds < 1800');
  if (f.duration === 'medium') where.push('p.duration_seconds BETWEEN 1800 AND 5400');
  if (f.duration === 'long') where.push('p.duration_seconds > 5400');
  const sorts = {
    most_streamed: `(SELECT count(DISTINCT user_id) FROM qualified_watch_records r WHERE r.production_id=p.id AND r.watch_date > current_date - 30) DESC, p.published_at DESC`,
    recent: 'p.published_at DESC NULLS LAST',
    top_rated: `coalesce((SELECT avg(rating) FROM ratings WHERE production_id=p.id),0) DESC, p.published_at DESC`,
    title: 'p.title ASC',
  };
  return { where, params, order: sorts[f.sort] || sorts.recent, sort: f.sort };
}

async function listCatalogue(req, res, kind) {
  const { limit, offset, page } = paginate(req, 24);
  const f = catalogueFilters(req, kind);
  let items;
  if (f.sort === 'recommended' && req.user) {
    const all = await cards(req.user, { where: f.where, params: f.params, limit: 300 });
    const profile = await userProfile(req.user);
    items = (await rank(all, profile, await productionStats(all.map((x) => x.id)), { limit: 300 })).slice(offset, offset + limit);
  } else items = await cards(req.user, { where: f.where, params: f.params, order: f.order, limit: limit + 1, offset });
  const more = items.length > limit;
  ok(res, items.slice(0, limit), { page, limit, has_more: more || (f.sort === 'recommended' && items.length === limit) });
}
r.get('/catalogue', ah((req, res) => listCatalogue(req, res, req.query.kind)));
r.get('/movies', ah((req, res) => listCatalogue(req, res, 'movie')));
r.get('/series', ah((req, res) => listCatalogue(req, res, 'series')));

async function findProduction(idOrSlug, user) {
  const p = await one(`SELECT ${CARD_COLS}, p.status, p.creator_id, p.tags, p.credits, p.trailer_asset_id, p.video_asset_id, p.release_frequency, p.est_seasons, p.est_episodes,
      p.transition_at, p.transition_to, cp.user_id owner_user_id, cp.status creator_status
    FROM productions p JOIN creator_profiles cp ON cp.id=p.creator_id WHERE ${isUuid(idOrSlug) ? 'p.id' : 'p.slug'}=$1`, [idOrSlug]);
  if (!p) throw notFound('Title not found');
  const staff = hasRole(user, 'admin', 'moderator');
  const owner = user && p.owner_user_id === user.id;
  const upcoming = ['scheduled', 'approved', 'published'].includes(p.status) && p.release_date && new Date(p.release_date) > new Date();
  if (!staff && !owner && p.status !== 'published' && !upcoming) throw notFound('Title not found');
  if (!staff && !owner && !['approved', 'restricted'].includes(p.creator_status)) throw notFound('Title not found');
  return { p, upcoming };
}

async function viewerState(user, p) {
  if (!user) return null;
  const [liked, saved, rating, fc, fs] = await Promise.all([
    one(`SELECT 1 FROM likes WHERE user_id=$1 AND target_type='production' AND target_id=$2`, [user.id, p.id]),
    one('SELECT 1 FROM watchlists WHERE user_id=$1 AND production_id=$2', [user.id, p.id]),
    one('SELECT rating FROM ratings WHERE user_id=$1 AND production_id=$2', [user.id, p.id]),
    one('SELECT 1 FROM creator_follows WHERE user_id=$1 AND creator_id=$2', [user.id, p.creator.id]),
    one('SELECT 1 FROM series_follows WHERE user_id=$1 AND production_id=$2', [user.id, p.id]),
  ]);
  const progress = await one(`SELECT target_type, target_id, position_seconds, duration_seconds, completed FROM watch_progress WHERE user_id=$1 AND production_id=$2 ORDER BY updated_at DESC LIMIT 1`, [user.id, p.id]);
  return { liked: !!liked, in_watchlist: !!saved, my_rating: rating?.rating || null, following_creator: !!fc, following_series: !!fs, progress };
}

async function detail(req, res) {
  const { p, upcoming } = await findProduction(req.params.id, req.user);
  const [ai, stats, trailer, related, likeCount] = await Promise.all([
    one('SELECT * FROM ai_disclosures WHERE production_id=$1', [p.id]),
    one(`SELECT count(DISTINCT user_id)::int unique_viewers, coalesce(sum(qualified_seconds),0)::bigint watch_seconds FROM qualified_watch_records WHERE production_id=$1`, [p.id]),
    one(`SELECT dc.id, dc.title, dc.video_asset_id, va.thumbnail_url FROM discovery_clips dc JOIN video_assets va ON va.id=dc.video_asset_id
         WHERE dc.parent_production_id=$1 AND dc.clip_type IN ('trailer','teaser') AND dc.status='published' ORDER BY dc.clip_type='trailer' DESC LIMIT 1`, [p.id]),
    cards(req.user, { where: [`p.id <> $1`, `(p.creator_id=$2 OR EXISTS (SELECT 1 FROM production_genres a JOIN production_genres b ON a.genre_id=b.genre_id WHERE a.production_id=$1 AND b.production_id=p.id))`], params: [p.id, p.creator.id], order: 'random()', limit: 12 }),
    one(`SELECT count(*)::int c FROM likes WHERE target_type='production' AND target_id=$1`, [p.id]),
  ]);
  let subtitles = [];
  if (p.video_asset_id) subtitles = await many('SELECT language, label FROM subtitles WHERE video_asset_id=$1', [p.video_asset_id]);
  const access = p.kind === 'movie' ? await checkAccess(req.user, { kind: 'movie', ...p, production_id: p.id, creator_id: p.creator.id }) : null;
  const { owner_user_id, creator_status, video_asset_id, ...pub } = p;
  ok(res, { ...pub, upcoming, ai_disclosure: ai, subtitles, stats: { ...stats, likes: likeCount.c }, trailer, related, access, viewer: await viewerState(req.user, p) });
}
r.get('/movies/:id', ah(detail));
r.get('/productions/:id', ah(detail));

// ─── Series (PRD §12) ───
async function seasonsWithEpisodes(p, user) {
  const seasons = await many('SELECT id, season_number, title, description, artwork_url, release_date FROM seasons WHERE production_id=$1 ORDER BY season_number', [p.id]);
  const staff = hasRole(user, 'admin', 'moderator') || (user && p.owner_user_id === user.id);
  const eps = await many(`SELECT e.id, e.season_id, e.episode_number, e.title, e.description, e.thumbnail_url, e.duration_seconds, e.access_type, e.price_cents, e.release_date, e.status, e.published_at
    FROM episodes e WHERE e.production_id=$1 AND (${staff ? 'true' : `e.status IN ('published','scheduled','approved')`}) ORDER BY e.episode_number`, [p.id]);
  const premium = user ? await premiumActive(user.id) : false;
  const progress = user ? Object.fromEntries((await many(`SELECT target_id, position_seconds, duration_seconds, completed FROM watch_progress WHERE user_id=$1 AND production_id=$2 AND target_type='episode'`, [user.id, p.id])).map((x) => [x.target_id, x])) : {};
  for (const s of seasons) {
    s.episodes = [];
    for (const e of eps.filter((x) => x.season_id === s.id)) {
      const released = e.status === 'published' && (!e.release_date || new Date(e.release_date) <= new Date());
      let state = 'locked';
      if (!released) state = 'upcoming';
      else if (e.access_type === 'free') state = 'free';
      else if (e.access_type === 'premium') state = premium ? 'available' : 'premium';
      else state = (await checkAccess(user, { kind: 'episode', ...e, episode_id: e.id, production_id: p.id, creator_id: p.creator.id, owner_user_id: p.owner_user_id, age_rating: p.age_rating })).allowed ? 'available' : e.access_type;
      s.episodes.push({ ...e, released, state, progress: progress[e.id] || null });
    }
  }
  return seasons;
}

r.get('/series/:id', ah(async (req, res) => {
  const { p, upcoming } = await findProduction(req.params.id, req.user);
  const [ai, related, followers] = await Promise.all([
    one('SELECT * FROM ai_disclosures WHERE production_id=$1', [p.id]),
    cards(req.user, { where: [`p.id <> $1`, `p.kind='series'`], params: [p.id], order: 'random()', limit: 12 }),
    one('SELECT count(*)::int c FROM series_follows WHERE production_id=$1', [p.id]),
  ]);
  const trailer = await one(`SELECT dc.id, dc.title, dc.video_asset_id FROM discovery_clips dc WHERE dc.parent_production_id=$1 AND dc.clip_type IN ('trailer','teaser','highlight') AND dc.status='published' LIMIT 1`, [p.id]);
  const { owner_user_id, creator_status, video_asset_id, ...pub } = p;
  ok(res, { ...pub, upcoming, ai_disclosure: ai, trailer, related, followers: followers.c, seasons: await seasonsWithEpisodes(p, req.user), viewer: await viewerState(req.user, p) });
}));
r.get('/series/:id/seasons', ah(async (req, res) => {
  const { p } = await findProduction(req.params.id, req.user);
  ok(res, await seasonsWithEpisodes(p, req.user));
}));
r.get('/seasons/:id/episodes', ah(async (req, res) => {
  const s = await one('SELECT production_id FROM seasons WHERE id=$1', [req.params.id]);
  if (!s) throw notFound();
  const { p } = await findProduction(s.production_id, req.user);
  ok(res, (await seasonsWithEpisodes(p, req.user)).find((x) => x.id === req.params.id)?.episodes || []);
}));
r.get('/episodes/:id', ah(async (req, res) => {
  const e = await one(`SELECT e.*, s.season_number FROM episodes e JOIN seasons s ON s.id=e.season_id WHERE e.id=$1`, [req.params.id]);
  if (!e) throw notFound();
  const { p } = await findProduction(e.production_id, req.user);
  const seasons = await seasonsWithEpisodes(p, req.user);
  const flat = seasons.flatMap((s) => s.episodes.map((x) => ({ ...x, season_number: s.season_number })));
  const idx = flat.findIndex((x) => x.id === e.id);
  const access = await checkAccess(req.user, { kind: 'episode', ...e, episode_id: e.id, production_id: p.id, creator_id: p.creator.id, owner_user_id: p.owner_user_id, age_rating: p.age_rating });
  const subtitles = e.video_asset_id ? await many('SELECT language, label FROM subtitles WHERE video_asset_id=$1', [e.video_asset_id]) : [];
  const { video_asset_id, ...pub } = e;
  ok(res, { ...pub, series: { id: p.id, slug: p.slug, title: p.title, poster_url: p.poster_url, banner_url: p.banner_url, creator: p.creator, age_rating: p.age_rating },
    access, subtitles, next: flat[idx + 1] || null, previous: flat[idx - 1] || null });
}));

// ─── Discovery feed (PRD §10) ───
r.get('/feed', ah(async (req, res) => {
  const u = req.user;
  const tab = req.query.tab === 'following' ? 'following' : 'for_you';
  const { limit, offset, page } = paginate(req, 8, 20);
  const ps = [allowedRatings(u)];
  const where = [`dc.status='published'`, `cp.status='approved'`, `va.processing_status='ready'`, `dc.age_rating = ANY($1)`];
  if (u) {
    ps.push(u.id);
    where.push(`NOT EXISTS (SELECT 1 FROM recommendation_feedback rf WHERE rf.user_id=$2 AND rf.target_type='clip' AND rf.target_id=dc.id)`);
    where.push(`NOT EXISTS (SELECT 1 FROM blocks b WHERE b.user_id=$2 AND b.blocked_user_id=cp.user_id)`);
    if (tab === 'following') where.push(`dc.creator_id IN (SELECT creator_id FROM creator_follows WHERE user_id=$2)`);
  } else if (tab === 'following') return ok(res, [], { page, has_more: false, login_required: true });
  const all = await many(`SELECT ${clipCols()}, dc.creator_id, dc.created_at FROM discovery_clips dc JOIN creator_profiles cp ON cp.id=dc.creator_id
    JOIN video_assets va ON va.id=dc.video_asset_id LEFT JOIN productions pp ON pp.id=dc.parent_production_id
    WHERE ${where.join(' AND ')} ORDER BY dc.published_at DESC LIMIT 400`, ps);
  let ordered = all;
  if (tab === 'for_you') {
    const profile = await userProfile(u);
    const stats = Object.fromEntries(all.map((c) => [c.id, { engagement: c.like_count + c.comment_count * 2, followers: 0 }]));
    // deterministic daily shuffle seed so pages are stable while scrolling
    const seed = (u?.id || 'guest') + new Date().toISOString().slice(0, 10);
    const h = (s) => { let x = 0; for (const ch of s) x = (x * 31 + ch.charCodeAt(0)) >>> 0; return x / 2 ** 32; };
    ordered = (await rank(all.map((c) => ({ ...c, rating_avg: 4, language: null })), profile, stats, { limit: all.length, perCreatorCap: 2 }))
      .map((c, i) => ({ c, k: i + h(seed + c.id) * 4 })).sort((a, b) => a.k - b.k).map((x) => x.c);
  }
  const pageItems = ordered.slice(offset, offset + limit);
  if (u && pageItems.length) {
    const ids = pageItems.map((c) => c.id);
    const liked = new Set((await many(`SELECT target_id FROM likes WHERE user_id=$1 AND target_type='clip' AND target_id = ANY($2)`, [u.id, ids])).map((x) => x.target_id));
    const follows = new Set((await many('SELECT creator_id FROM creator_follows WHERE user_id=$1', [u.id])).map((x) => x.creator_id));
    const saved = new Set((await many('SELECT production_id FROM watchlists WHERE user_id=$1', [u.id])).map((x) => x.production_id));
    pageItems.forEach((c) => { c.viewer = { liked: liked.has(c.id), following: follows.has(c.creator_id), saved: c.parent ? saved.has(c.parent.id) : false }; });
  }
  ok(res, pageItems, { page, limit, has_more: offset + limit < ordered.length });
}));

r.get('/clips/:id', ah(async (req, res) => {
  const c = await one(`SELECT ${clipCols()}, dc.status FROM discovery_clips dc JOIN creator_profiles cp ON cp.id=dc.creator_id JOIN video_assets va ON va.id=dc.video_asset_id
    LEFT JOIN productions pp ON pp.id=dc.parent_production_id WHERE dc.id=$1`, [req.params.id]);
  if (!c || (c.status !== 'published' && !hasRole(req.user, 'admin', 'moderator'))) throw notFound();
  ok(res, c);
}));

// ─── Search (PRD §20) ───
r.get('/search', ah(async (req, res) => {
  const term = String(req.query.q || '').trim().slice(0, 80);
  if (!term) return ok(res, { productions: [], creators: [], episodes: [] });
  q('INSERT INTO search_log (query) VALUES ($1)', [term.toLowerCase()]).catch(() => {});
  if (req.user) q(`INSERT INTO recent_searches (user_id, query) VALUES ($1,$2) ON CONFLICT (user_id, query) DO UPDATE SET created_at=now()`, [req.user.id, term]).catch(() => {});
  const kind = req.query.kind;
  const where = [`(p.search @@ websearch_to_tsquery('simple', $1) OR p.search @@ websearch_to_tsquery('english', $1) OR similarity(p.title, $1) > 0.2 OR p.title ILIKE '%' || $1 || '%' OR cp.display_name ILIKE '%' || $1 || '%'
      OR EXISTS (SELECT 1 FROM production_genres pg JOIN genres g ON g.id=pg.genre_id WHERE pg.production_id=p.id AND g.name ILIKE $1))`];
  if (kind === 'movie' || kind === 'series') where.push(`p.kind='${kind}'`);
  if (req.query.access) { where.push(`p.access_type=$2`); }
  const productions = await cards(req.user, { where, params: req.query.access ? [term, req.query.access] : [term],
    order: `greatest(ts_rank(p.search, websearch_to_tsquery('simple', $1)), similarity(p.title, $1)) DESC`, limit: 40 });
  const creators = await many(`SELECT id, display_name, handle, avatar_url, verified, is_studio, (SELECT count(*) FROM creator_follows f WHERE f.creator_id=cp.id)::int followers
    FROM creator_profiles cp WHERE status='approved' AND (display_name ILIKE '%'||$1||'%' OR handle ILIKE '%'||$1||'%' OR similarity(display_name,$1)>0.25) LIMIT 10`, [term]);
  const episodes = await many(`SELECT e.id, e.title, e.episode_number, s.season_number, e.thumbnail_url, p.title series_title, p.slug FROM episodes e JOIN seasons s ON s.id=e.season_id
    JOIN productions p ON p.id=e.production_id WHERE e.status='published' AND p.status='published' AND p.age_rating = ANY($2) AND (e.title ILIKE '%'||$1||'%' OR similarity(e.title,$1)>0.3) LIMIT 10`, [term, allowedRatings(req.user)]);
  ok(res, { productions, creators, episodes });
}));
r.get('/search/suggest', ah(async (req, res) => {
  const term = String(req.query.q || '').trim();
  if (term.length < 2) return ok(res, []);
  ok(res, await many(`SELECT * FROM (SELECT title label, 'title' type, slug, kind FROM productions WHERE status='published' AND (title ILIKE $1||'%' OR similarity(title,$1)>0.3) ORDER BY similarity(title,$1) DESC LIMIT 6) a
    UNION ALL SELECT * FROM (SELECT display_name, 'creator', handle, NULL FROM creator_profiles WHERE status='approved' AND (display_name ILIKE $1||'%' OR handle ILIKE $1||'%') LIMIT 3) b
    UNION ALL SELECT * FROM (SELECT name, 'genre', slug, NULL FROM genres WHERE active AND name ILIKE $1||'%' LIMIT 2) c`, [term]));
}));
r.get('/search/meta', ah(async (req, res) => {
  const trending = await many(`SELECT query, count(*)::int c FROM search_log WHERE created_at > now() - interval '7 days' GROUP BY query ORDER BY c DESC LIMIT 8`);
  const recent = req.user ? await many('SELECT query FROM recent_searches WHERE user_id=$1 ORDER BY created_at DESC LIMIT 8', [req.user.id]) : [];
  ok(res, { trending: trending.map((t) => t.query), recent: recent.map((t) => t.query) });
}));
r.delete('/search/recent', ah(async (req, res) => { if (req.user) await q('DELETE FROM recent_searches WHERE user_id=$1', [req.user.id]); ok(res, { cleared: true }); }));

// ─── Creators (PRD §13.3) ───
r.get('/creators', ah(async (req, res) => {
  ok(res, await many(`SELECT cp.id, cp.display_name, cp.handle, cp.avatar_url, cp.banner_url, cp.verified, cp.is_studio, cp.biography,
      (SELECT count(*) FROM creator_follows f WHERE f.creator_id=cp.id)::int followers FROM creator_profiles cp WHERE cp.status='approved' ORDER BY followers DESC LIMIT 50`));
}));
r.get('/creators/:id', ah(async (req, res) => {
  const c = await one(`SELECT cp.id, cp.user_id, cp.display_name, cp.handle, cp.avatar_url, cp.banner_url, cp.biography, cp.verified, cp.is_studio, cp.country, cp.status, cp.created_at,
      cp.fanclub_price_cents, cp.fanclub_perks, cp.monetization_enabled,
      (SELECT count(*) FROM creator_follows f WHERE f.creator_id=cp.id)::int followers,
      (SELECT count(*) FROM (SELECT DISTINCT user_id, production_id FROM qualified_watch_records r WHERE r.creator_id=cp.id) x)::int total_streams
    FROM creator_profiles cp WHERE ${isUuid(req.params.id) ? 'cp.id=$1' : 'lower(cp.handle)=lower($1)'}`, [req.params.id]);
  if (!c || !['approved', 'restricted'].includes(c.status)) throw notFound('Creator not found');
  const [movies, series, clips] = await Promise.all([
    cards(req.user, { where: [`p.creator_id=$1`, `p.kind='movie'`], params: [c.id], limit: 60 }),
    cards(req.user, { where: [`p.creator_id=$1`, `p.kind='series'`], params: [c.id], limit: 60 }),
    many(`SELECT ${clipCols()} FROM discovery_clips dc JOIN creator_profiles cp ON cp.id=dc.creator_id JOIN video_assets va ON va.id=dc.video_asset_id
      LEFT JOIN productions pp ON pp.id=dc.parent_production_id WHERE dc.creator_id=$1 AND dc.status='published' ORDER BY dc.published_at DESC LIMIT 30`, [c.id]),
  ]);
  const viewer = req.user ? {
    following: !!(await one('SELECT 1 FROM creator_follows WHERE user_id=$1 AND creator_id=$2', [req.user.id, c.id])),
    fanclub_member: !!(await one(`SELECT 1 FROM entitlements WHERE user_id=$1 AND scope_type='fanclub' AND scope_id=$2 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>now())`, [req.user.id, c.id])),
    is_owner: c.user_id === req.user.id,
  } : null;
  const { user_id, ...pub } = c;
  ok(res, { ...pub, movies, series, clips, latest: [...movies, ...series].sort((a, b) => new Date(b.published_at) - new Date(a.published_at)).slice(0, 8), viewer });
}));

r.get('/recommendations', ah(async (req, res) => {
  const rec = await recommended(req.user, 30);
  if (!rec.items.length) return ok(res, (await topTen(req.user)).items, { personalized: false });
  ok(res, rec.items, { personalized: true });
}));

export default r;
