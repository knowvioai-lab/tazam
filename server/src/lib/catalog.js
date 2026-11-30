import { many, one, allowedRatings, getConfig } from './core.js';

export const CARD_COLS = `p.id, p.slug, p.kind, p.title, p.content_type, p.access_type, p.price_cents, p.rental_hours, p.poster_url, p.banner_url,
  p.duration_seconds, p.age_rating, p.language, p.release_date, p.published_at, p.production_status, p.sponsored, p.synopsis, p.created_at,
  json_build_object('id', cp.id, 'display_name', cp.display_name, 'handle', cp.handle, 'verified', cp.verified, 'avatar_url', cp.avatar_url, 'is_studio', cp.is_studio) creator,
  coalesce((SELECT array_agg(g.name ORDER BY pg2.is_primary DESC, g.name) FROM production_genres pg2 JOIN genres g ON g.id=pg2.genre_id WHERE pg2.production_id=p.id), '{}') genres,
  (SELECT round(avg(rating)::numeric,1) FROM ratings WHERE production_id=p.id) rating_avg,
  (SELECT count(*) FROM ratings WHERE production_id=p.id)::int rating_count`;

export const VISIBLE = (alias = 'p') => `${alias}.status='published' AND (${alias}.release_date IS NULL OR ${alias}.release_date<=now()) AND cp.status IN ('approved','restricted')`;

/** Generic catalogue query. opts: where[], params[], order, limit, offset */
export async function cards(user, { where = [], params = [], order = 'p.published_at DESC NULLS LAST', limit = 20, offset = 0, visible = true } = {}) {
  const ratings = allowedRatings(user);
  const ps = [...params, ratings];
  const conds = [...(visible ? [VISIBLE()] : []), `p.age_rating = ANY($${ps.length})`, ...where];
  if (user) {
    ps.push(user.id);
    conds.push(`NOT EXISTS (SELECT 1 FROM recommendation_feedback rf WHERE rf.user_id=$${ps.length} AND rf.target_type='production' AND rf.target_id=p.id)`);
    conds.push(`NOT EXISTS (SELECT 1 FROM blocks b WHERE b.user_id=$${ps.length} AND b.blocked_user_id=cp.user_id)`);
  }
  ps.push(limit, offset);
  return many(`SELECT ${CARD_COLS} FROM productions p JOIN creator_profiles cp ON cp.id=p.creator_id
    WHERE ${conds.join(' AND ')} ORDER BY ${order} LIMIT $${ps.length - 1} OFFSET $${ps.length}`, ps);
}

export async function topTen(user) {
  const run = await one(`SELECT last_result->>'batch' batch FROM job_runs WHERE name='top_ten'`);
  const latest = run?.batch ? await one('SELECT batch_id, period_start, period_end, calculated_at FROM trending_rankings WHERE batch_id=$1 LIMIT 1', [run.batch]) : null;
  if (!latest) return { items: [], period: null }; // fewer than one qualifying movie → show nothing rather than stale data
  const ratings = allowedRatings(user);
  const items = await many(`SELECT t.rank, t.unique_streams, t.watch_seconds, ${CARD_COLS}
    FROM trending_rankings t JOIN productions p ON p.id=t.production_id JOIN creator_profiles cp ON cp.id=p.creator_id
    WHERE t.batch_id=$1 AND ${VISIBLE()} AND p.age_rating = ANY($2) ORDER BY t.rank LIMIT 10`, [latest.batch_id, ratings]);
  // re-number after age/visibility filters so ranks remain contiguous for the viewer
  items.forEach((it, i) => { it.rank = i + 1; });
  return { items, period: { start: latest.period_start, end: latest.period_end, calculated_at: latest.calculated_at } };
}

/** Builds a lightweight interest profile for personalization (PRD §19.1). */
export async function userProfile(user) {
  if (!user) return null;
  const prefs = await one('SELECT * FROM user_preferences WHERE user_id=$1', [user.id]);
  if (prefs && !prefs.personalization_enabled) return { disabled: true };
  const genreHist = await many(`SELECT g.name, sum(least(w.position_seconds, coalesce(w.duration_seconds, w.position_seconds)) + CASE WHEN w.completed THEN 600 ELSE 0 END) score
    FROM watch_progress w JOIN production_genres pg ON pg.production_id=w.production_id JOIN genres g ON g.id=pg.genre_id
    WHERE w.user_id=$1 GROUP BY g.name`, [user.id]);
  const likedGenres = await many(`SELECT g.name, count(*) c FROM likes l JOIN discovery_clips dc ON l.target_type='clip' AND dc.id=l.target_id
    JOIN production_genres pg ON pg.production_id=dc.parent_production_id JOIN genres g ON g.id=pg.genre_id WHERE l.user_id=$1 GROUP BY g.name`, [user.id]);
  const creators = await many(`SELECT creator_id, 3 w FROM creator_follows WHERE user_id=$1
    UNION ALL SELECT p.creator_id, 1 FROM watch_progress w JOIN productions p ON p.id=w.production_id WHERE w.user_id=$1`, [user.id]);
  const notInterestedCreators = await many(`SELECT DISTINCT coalesce(p.creator_id, dc.creator_id) creator_id FROM recommendation_feedback rf
    LEFT JOIN productions p ON rf.target_type='production' AND p.id=rf.target_id LEFT JOIN discovery_clips dc ON rf.target_type='clip' AND dc.id=rf.target_id WHERE rf.user_id=$1`, [user.id]);
  const hist = {};
  let max = 1;
  for (const g of genreHist) { hist[g.name] = Number(g.score); max = Math.max(max, hist[g.name]); }
  for (const g of likedGenres) { hist[g.name] = (hist[g.name] || 0) + Number(g.c) * 120; max = Math.max(max, hist[g.name]); }
  const creatorAff = {};
  for (const c of creators) creatorAff[c.creator_id] = (creatorAff[c.creator_id] || 0) + c.w;
  const completed = new Set((await many('SELECT production_id FROM watch_progress WHERE user_id=$1 AND completed AND target_type=$2', [user.id, 'movie'])).map((r) => r.production_id));
  return {
    preferred: new Set(prefs?.genres || []), languages: new Set(prefs?.languages || []), formats: new Set(prefs?.formats || []),
    hist: Object.fromEntries(Object.entries(hist).map(([k, v]) => [k, v / max])), creatorAff, completed,
    penalised: new Set(notInterestedCreators.map((r) => r.creator_id)),
    hasSignal: genreHist.length > 0 || (prefs?.genres?.length || 0) > 0 || creators.length > 0,
  };
}

/** Score + diversify candidates using configurable MVP weights (PRD §19.2). */
export async function rank(candidates, profile, stats, { perCreatorCap = 2, limit = 20 } = {}) {
  const cfg = await getConfig();
  const W = cfg.rec_weights;
  const now = Date.now();
  const scored = candidates.map((c) => {
    const genres = c.genres || [];
    let relevance = 0, history = 0, creator = 0;
    if (profile && !profile.disabled) {
      const pref = genres.filter((g) => profile.preferred.has(g)).length;
      relevance = Math.min(1, pref / 2) * 0.8 + (profile.languages.size === 0 || profile.languages.has(c.language) ? 0.2 : 0);
      if (profile.formats.size && profile.formats.has(c.content_type)) relevance = Math.min(1, relevance + 0.2);
      history = genres.reduce((m, g) => Math.max(m, profile.hist[g] || 0), 0);
      creator = Math.min(1, (profile.creatorAff[c.creator?.id || c.creator_id] || 0) / 4);
      if (profile.penalised.has(c.creator?.id || c.creator_id)) creator -= 0.6;
    }
    const s = stats[c.id] || {};
    const quality = Math.min(1, ((Number(c.rating_avg) || 3) / 5) * 0.5 + Math.min(1, (s.completion_rate || 0)) * 0.3 + Math.min(1, Math.log10(1 + (s.engagement || 0)) / 3) * 0.2);
    const days = (now - new Date(c.published_at || c.created_at).getTime()) / 864e5;
    const recency = Math.exp(-days / 21);
    const emerging = (s.followers ?? 0) < 50 ? 1 : 0;
    const score = W.relevance * relevance + W.history * history + W.creator * creator + W.quality * quality + W.recency * recency + W.emerging * emerging;
    return { ...c, _score: score + (profile?.completed?.has(c.id) ? -0.5 : 0) };
  }).sort((a, b) => b._score - a._score);
  // Diversity rule: cap items per creator
  const per = {}, out = [], overflow = [];
  for (const c of scored) {
    const k = c.creator?.id || c.creator_id;
    per[k] = (per[k] || 0) + 1;
    (per[k] <= perCreatorCap ? out : overflow).push(c);
  }
  return [...out, ...overflow].slice(0, limit).map(({ _score, ...c }) => c);
}

export async function productionStats(ids) {
  if (!ids.length) return {};
  const rows = await many(`SELECT p.id,
      (SELECT count(*) FROM watch_progress w WHERE w.production_id=p.id AND w.completed)::float / greatest(1,(SELECT count(*) FROM watch_progress w WHERE w.production_id=p.id)) completion_rate,
      (SELECT count(*) FROM likes l WHERE l.target_type='production' AND l.target_id=p.id) + (SELECT count(*) FROM watchlists wl WHERE wl.production_id=p.id) engagement,
      (SELECT count(*) FROM creator_follows f WHERE f.creator_id=p.creator_id) followers
    FROM productions p WHERE p.id = ANY($1)`, [ids]);
  return Object.fromEntries(rows.map((r) => [r.id, { completion_rate: Number(r.completion_rate), engagement: Number(r.engagement), followers: Number(r.followers) }]));
}

export async function recommended(user, limit = 20, extraWhere = [], extraParams = []) {
  const profile = await userProfile(user);
  const cands = await cards(user, { where: extraWhere, params: extraParams, limit: 200 });
  if (!profile || profile.disabled || !profile.hasSignal) return { items: [], personalized: false };
  const stats = await productionStats(cands.map((c) => c.id));
  return { items: await rank(cands, profile, stats, { limit }), personalized: true };
}

export function clipCols() {
  return `dc.id, dc.title, dc.description, dc.clip_type, dc.poster_url, dc.age_rating, dc.tags, dc.published_at,
    dc.parent_production_id, dc.parent_episode_id, va.duration_seconds, va.width, va.height, va.id video_asset_id,
    json_build_object('id', cp.id, 'display_name', cp.display_name, 'handle', cp.handle, 'verified', cp.verified, 'avatar_url', cp.avatar_url) creator,
    CASE WHEN pp.id IS NULL THEN NULL ELSE json_build_object('id', pp.id, 'slug', pp.slug, 'title', pp.title, 'kind', pp.kind, 'access_type', pp.access_type, 'price_cents', pp.price_cents, 'poster_url', pp.poster_url) END parent,
    coalesce((SELECT array_agg(g.name) FROM production_genres pg JOIN genres g ON g.id=pg.genre_id WHERE pg.production_id=dc.parent_production_id), '{}') genres,
    (SELECT count(*) FROM likes l WHERE l.target_type='clip' AND l.target_id=dc.id)::int like_count,
    (SELECT count(*) FROM comments c WHERE c.target_type='clip' AND c.target_id=dc.id AND c.status='visible')::int comment_count`;
}
