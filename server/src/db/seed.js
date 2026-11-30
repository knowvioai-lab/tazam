/* Demo seed: original artwork + generated short films transcoded to HLS, creators, catalogue, engagement,
   watch history and a real financial history run through the same revenue engine as production.
   Usage: node src/db/seed.js [--reset]          (requires ffmpeg + python3 with Pillow) */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import bcrypt from 'bcryptjs';
import { pool, q, one, many, env, ROOT, slugify, shortId } from '../lib/core.js';
import { migrate } from './migrate.js';
import { creators, movies, series, clips, chords } from './catalog.js';
import { probe, transcodeToHls, thumbnail, dirs } from '../lib/media.js';
import { confirmPayment, allocateSubscriptions, settlePeriods } from '../lib/revenue.js';
import { computeTopTen } from '../jobs.js';

const RESET = process.argv.includes('--reset');
const PASSWORD = process.env.SEED_PASSWORD || 'Tazam@2026';
const rnd = (() => { let s = 42; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
const pick = (a) => a[Math.floor(rnd() * a.length)];
const between = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const daysAgo = (d, h = 0) => new Date(Date.now() - d * 864e5 - h * 3600e3);
const log = (...a) => console.log('•', ...a);

if (RESET) {
  log('Resetting database');
  await q('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
}
await migrate();
if (await one(`SELECT 1 FROM creator_profiles WHERE handle='novaokafor'`)) { log('Already seeded. Use --reset to reseed.'); await pool.end(); process.exit(0); }

// ─── 1. Artwork ───
const artDir = path.join(dirs.public, 'seed');
fs.mkdirSync(artDir, { recursive: true });
const allTitles = [...movies, ...series].map((t) => ({ key: t.key, title: t.title, tagline: t.tagline, palette: t.palette, motif: t.motif, seed: t.key, creator: creators.find((c) => c.key === t.creator).name, vertical: true }));
clips.filter((c) => !c[0]).forEach((c) => allTitles.push({ key: slugify(c[2]), title: c[2], tagline: '', palette: c[4].palette, motif: c[4].motif, seed: c[2], creator: creators.find((x) => x.key === c[3]).name, vertical: true }));
const catFile = path.join(os.tmpdir(), 'tazam-catalog.json');
fs.writeFileSync(catFile, JSON.stringify({ titles: allTitles, creators: creators.map((c) => ({ key: c.key, name: c.name, palette: c.palette, motif: c.motif })) }));
if (!fs.existsSync(path.join(artDir, 'neon_frame.jpg'))) {
  log('Generating artwork');
  execFileSync('python3', [path.join(ROOT, 'scripts', 'gen_art.py'), catFile, artDir], { stdio: 'inherit' });
}
const img = (k, t) => `/media/public/seed/${k}_${t}.jpg`;

// ─── 2. Video: short demo films → HLS ladders (cached between reseeds) ───
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tazam-'));
function ff(args) { return new Promise((res, rej) => { const p = spawn('ffmpeg', ['-v', 'error', '-y', ...args]); let e = ''; p.stderr.on('data', (d) => (e += d)); p.on('close', (c) => (c ? rej(new Error(e)) : res())); }); }
async function film(key, image, seconds, vertical, chord) {
  const dir = `seed-${key}`;
  const out = path.join(dirs.hls, dir);
  const src = path.join(tmp, `${key}.mp4`);
  if (!fs.existsSync(path.join(out, 'master.m3u8'))) {
    const [W, H, SW, SH] = vertical ? [540, 960, 608, 1080] : [1280, 720, 1440, 810];
    const [a, b, c] = chord;
    await ff(['-loop', '1', '-framerate', '24', '-i', image, '-f', 'lavfi', '-i',
      `aevalsrc='0.11*sin(2*PI*${a}*t)*(0.6+0.4*sin(2*PI*0.09*t))+0.07*sin(2*PI*${b}*t)*(0.5+0.5*sin(2*PI*0.05*t))+0.05*sin(2*PI*${c}*t)':s=44100:d=${seconds}`,
      '-filter_complex', `[0:v]scale=${SW}:${SH},crop=${W}:${H}:x='(iw-${W})*t/${seconds}':y='(ih-${H})*(0.5+0.5*sin(t/6))',fade=t=in:st=0:d=1.2,fade=t=out:st=${seconds - 1.5}:d=1.5,format=yuv420p[v];[1:a]afade=t=in:d=1.5,afade=t=out:st=${seconds - 2}:d=2[a]`,
      '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'stillimage', '-crf', '26', '-c:a', 'aac', '-b:a', '96k', '-t', String(seconds), src]);
    const info = await probe(src);
    await transcodeToHls(src, out, info, { preset: 'ultrafast', bitrateScale: 0.3 });
    await thumbnail(src, path.join(dirs.public, 'images', `${dir}.jpg`), 2).catch(() => {});
    fs.rmSync(src, { force: true });
  }
  const variants = fs.readdirSync(out).filter((d) => /^v\d+p$/.test(d)).map((d) => Number(d.slice(1, -1))).sort((x, y) => x - y);
  const m = fs.readFileSync(path.join(out, `v${variants[0]}p`, 'index.m3u8'), 'utf8');
  const duration = Math.round([...m.matchAll(/#EXTINF:([\d.]+)/g)].reduce((s, x) => s + Number(x[1]), 0));
  return { dir, duration, variants, width: vertical ? 540 : 1280, height: vertical ? 960 : 720, thumb: `/media/public/images/${dir}.jpg` };
}
async function pool2(tasks, n = Math.max(1, Math.min(3, os.cpus().length))) {
  const results = new Array(tasks.length); let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < tasks.length) { const k = i++; results[k] = await tasks[k](); } }));
  return results;
}
const jobs = [];
const media = {};
movies.forEach((m, i) => jobs.push(async () => { media[m.key] = await film(m.key, path.join(artDir, `${m.key}_frame.jpg`), m.type === 'short_film' ? 30 : 45, false, chords[i % chords.length]); process.stdout.write('.'); }));
series.forEach((s, i) => [0, 1].forEach((v) => jobs.push(async () => { media[`${s.key}_${v}`] = await film(`${s.key}_${v}`, path.join(artDir, `${s.key}_frame.jpg`), s.micro ? 20 : 28 + v * 4, false, chords[(i + v) % chords.length]); process.stdout.write('.'); })));
clips.forEach((c, i) => { const k = c[0] || slugify(c[2]); jobs.push(async () => { media[`clip_${k}`] = await film(`clip_${k}`, path.join(artDir, `${k}_vertical.jpg`), c[1] === 'short_film' || c[1] === 'micro_drama' ? 24 : 15, true, chords[(i + 2) % chords.length]); process.stdout.write('.'); }); });
log(`Rendering ${jobs.length} demo videos (cached after first run)`);
console.time('video');
await pool2(jobs);
console.timeEnd('video');

// Captions for two titles (subtitle selection demo)
fs.mkdirSync(path.join(env.STORAGE_DIR, 'subs'), { recursive: true });
const vtt = (lines, step = 6) => 'WEBVTT\n\n' + lines.map((l, i) => { const t = (s) => `00:00:${String(s).padStart(2, '0')}.000`; return `${t(i * step + 2)} --> ${t(i * step + step + 1)}\n${l}`; }).join('\n\n');

// ─── 3. Users ───
const hash = await bcrypt.hash(PASSWORD, 10);
async function user(full_name, username, email, country, dob, roles = ['viewer'], extra = {}) {
  const u = await one(`INSERT INTO users (full_name, username, email, phone, country, date_of_birth, password_hash, email_verified, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,true,$8) RETURNING *`,
    [full_name, username, email, `+234${between(7000000000, 9099999999)}`, country, dob, hash, extra.created_at || daysAgo(between(40, 200))]);
  for (const r of roles) await q('INSERT INTO user_roles VALUES ($1,$2)', [u.id, r]);
  await q('INSERT INTO user_preferences (user_id, genres, onboarded) VALUES ($1,$2,true)', [u.id, extra.genres || []]);
  return u;
}
log('Creating users');
const admin = await user('Super Admin', 'admin', process.env.ADMIN_EMAIL || 'admin@tazam.app', 'Nigeria', '1988-04-12', ['viewer', 'admin']);
await user('Mo Deraton', 'moderator', 'moderator@tazam.app', 'Nigeria', '1992-02-02', ['viewer', 'moderator']);
await user('Fin Ance', 'finance', 'finance@tazam.app', 'Nigeria', '1990-06-06', ['viewer', 'finance']);
const viewer = await user('Ada Viewer', 'ada', 'viewer@tazam.app', 'Nigeria', '1996-09-21', ['viewer'], { genres: ['Afrofuturism', 'Science Fiction', 'Fantasy'] });
const freeUser = await user('Femi Free', 'femi', 'free@tazam.app', 'Ghana', '1999-01-15', ['viewer'], { genres: ['Comedy', 'Animation'] });
const countries = ['Nigeria', 'Nigeria', 'Nigeria', 'Ghana', 'Kenya', 'South Africa', 'United Kingdom', 'United States', 'India', 'Nigeria'];
const first = ['Chidi', 'Amaka', 'Tolu', 'Zara', 'Kwame', 'Aisha', 'Lerato', 'Musa', 'Ifeoma', 'Kofi', 'Nia', 'Sipho', 'Halima', 'Yaw', 'Bisi', 'Obi', 'Lena', 'Ravi', 'Grace', 'Emeka'];
const fans = [];
for (let i = 0; i < 48; i++) {
  const fn = first[i % first.length];
  fans.push(await user(`${fn} ${['Okoro', 'Mensah', 'Wanjiru', 'Dlamini', 'Smith', 'Patel', 'Adeyemi', 'Bello'][i % 8]}`, `${fn.toLowerCase()}${i}`, `fan${i}@example.com`, pick(countries), `${between(1980, 2004)}-0${between(1, 9)}-1${between(0, 9)}`));
}

// ─── 4. Creators ───
log('Creating creators');
const C = {};
for (const c of creators) {
  const u = await user(c.legal, c.handle, `${c.handle}@tazam.app`, c.country, '1991-03-03', ['viewer', 'creator']);
  C[c.key] = await one(`INSERT INTO creator_profiles (user_id, display_name, handle, legal_name, biography, avatar_url, banner_url, country, categories, is_studio, id_document_type, id_document_ref,
      status, verified, monetization_enabled, agreement_accepted_at, ai_ip_acknowledged_at, fanclub_price_cents, fanclub_perks, created_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'national_id','••••••4821','approved',true,true,now(),now(),$11,$12,$13) RETURNING *`,
    [u.id, c.name, c.handle, c.legal, c.bio, img(c.key, 'avatar'), img(c.key, 'cbanner'), c.country, c.categories, !!c.studio, c.fanclub || null,
      c.fanclub ? 'Early episode access, behind-the-scenes breakdowns, prompt packs and a member badge.' : null, daysAgo(180)]);
  C[c.key].user = u;
  if (c.studio) await q(`INSERT INTO studio_members VALUES ($1,$2,'owner')`, [C[c.key].id, u.id]);
}
// A pending application for the admin queue
const applicant = await user('Bayo Pending', 'bayo', 'bayo@tazam.app', 'Nigeria', '1994-05-05');
await q(`INSERT INTO creator_profiles (user_id, display_name, handle, legal_name, biography, avatar_url, country, categories, id_document_type, id_document_ref, status, agreement_accepted_at, ai_ip_acknowledged_at)
  VALUES ($1,'Bayo Visions','bayo','Adebayo Akin','Experimental AI shorts exploring Yoruba mythology through generative video.', $2, 'Nigeria', '{Experimental,Fantasy}', 'passport', '•••••9932', 'under_review', now(), now())`, [applicant.id, img('nova', 'avatar')]);

const genreIds = Object.fromEntries((await many('SELECT id, name FROM genres')).map((g) => [g.name, g.id]));
async function asset(ownerId, purpose, m) {
  const a = await one(`INSERT INTO video_assets (owner_id, purpose, original_name, mime, size_bytes, playback_key, thumbnail_url, duration_seconds, width, height, processing_status)
    VALUES ($1,$2,$3,'video/mp4',0,$4,$5,$6,$7,$8,'ready') RETURNING *`, [ownerId, purpose, `${m.dir}.mp4`, m.dir, m.thumb, m.duration, m.width, m.height]);
  for (const v of m.variants) await q('INSERT INTO video_renditions (video_asset_id, resolution, bitrate, manifest_key) VALUES ($1,$2,$3,$4)', [a.id, v, v * 2000, `v${v}p/index.m3u8`]);
  return a;
}
async function disclose(pid, t) {
  await q(`INSERT INTO ai_disclosures (production_id, tools_used, visual_nature, synthetic_voice, synthetic_likeness, likeness_consent, third_party_assets, commercial_rights_confirmed, human_contributions, is_dramatization)
    VALUES ($1,$2,$3,$4,false,NULL,$5,true,$6,$7)`, [pid, pick(['Runway Gen-4, Midjourney v7, ElevenLabs', 'Sora, Flux, Suno', 'Kling 2, Stable Diffusion XL, Udio', 'Veo 3, Leonardo, ElevenLabs']),
    'All visuals are AI-generated from original prompts and concept art; no real people are depicted.', rnd() > 0.3, 'Original score generated with licensed AI music tools.',
    'Screenplay, direction, editing, colour and sound design by the creator team.', !!t.dramatization]);
}

// ─── 5. Movies ───
log('Creating catalogue');
const P = {};
for (const [i, m] of movies.entries()) {
  const c = C[m.creator];
  const a = await asset(c.user_id, 'main', media[m.key]);
  const upcoming = !!m.upcomingDays;
  const published = upcoming ? null : daysAgo(between(2, 70));
  P[m.key] = await one(`INSERT INTO productions (creator_id, kind, content_type, title, slug, synopsis, language, age_rating, access_type, price_cents, rental_hours, status, release_date, published_at,
      poster_url, banner_url, video_asset_id, duration_seconds, tags, credits, created_at, transition_at, transition_to)
    VALUES ($1,'movie',$2,$3,$4,$5,'English',$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING *`,
    [c.id, m.type, m.title, `${slugify(m.title)}-${shortId()}`, m.synopsis, m.rating, m.access, m.price || null, m.rental || null, upcoming ? 'scheduled' : 'published',
      upcoming ? new Date(Date.now() + m.upcomingDays * 864e5) : published, published, img(m.key, 'poster'), img(m.key, 'banner'), a.id, a.duration_seconds,
      m.genres.map((g) => g.toLowerCase()), `Written & directed by ${c.legal_name}`, published || daysAgo(5), m.access === 'exclusive' ? new Date(Date.now() + 30 * 864e5) : null, m.access === 'exclusive' ? 'premium' : null]);
  for (const [gi, g] of m.genres.entries()) await q('INSERT INTO production_genres VALUES ($1,$2,$3)', [P[m.key].id, genreIds[g], gi === 0]);
  await disclose(P[m.key].id, m);
  if (['neon', 'echoes'].includes(m.key)) {
    const key = path.join('subs', `${a.id}_en.vtt`);
    fs.writeFileSync(path.join(env.STORAGE_DIR, key), vtt(m.key === 'neon'
      ? ['[ambient synth swells]', 'The savannah hums at night.', 'Every footstep is a file.', 'Every file is a life.', 'Someone is deleting them.', '[signal distortion]', 'Not tonight.']
      : ['Lagos, 2099.', 'The floodwalls close in nine days.', 'Dad built this street.', 'I can build it again — in light.', '[city hum]', 'Remember me, Lagos.']));
    await q('INSERT INTO subtitles (video_asset_id, language, label, storage_key) VALUES ($1,$2,$3,$4)', [a.id, 'en', 'English', key]);
  }
}

// ─── 6. Series ───
for (const [si, s] of series.entries()) {
  const c = C[s.creator];
  const pub = daysAgo(between(20, 60));
  P[s.key] = await one(`INSERT INTO productions (creator_id, kind, content_type, title, slug, synopsis, language, age_rating, access_type, status, release_date, published_at, poster_url, banner_url,
      production_status, release_frequency, est_seasons, est_episodes, free_intro_episodes, tags, created_at)
    VALUES ($1,'series',$2,$3,$4,$5,'English',$6,'premium','published',$7,$7,$8,$9,$10,$11,$12,$13,$14,$15,$7) RETURNING *`,
    [c.id, s.micro ? 'micro_drama' : 'series', s.title, `${slugify(s.title)}-${shortId()}`, s.synopsis, s.rating, pub, img(s.key, 'poster'), img(s.key, 'banner'), s.status, s.freq,
      s.seasons.length + (s.status === 'ongoing' ? 1 : 0), s.seasons.reduce((n, x) => n + x.episodes.length, 0), s.seasons[0].episodes.filter((e) => e[1] === 'free').length, s.genres.map((g) => g.toLowerCase())]);
  for (const [gi, g] of s.genres.entries()) await q('INSERT INTO production_genres VALUES ($1,$2,$3)', [P[s.key].id, genreIds[g], gi === 0]);
  await disclose(P[s.key].id, s);
  P[s.key].episodes = [];
  let epCount = 0;
  for (const se of s.seasons) {
    const season = await one('INSERT INTO seasons (production_id, season_number, title, description, release_date) VALUES ($1,$2,$3,$4,$5) RETURNING *',
      [P[s.key].id, se.n, `Season ${se.n}`, se.n === 1 ? 'Where it all begins.' : 'The story continues.', pub]);
    for (const [ei, [title, access, price, inDays]] of se.episodes.entries()) {
      const a = await asset(c.user_id, 'episode', media[`${s.key}_${epCount % 2}`]);
      const upcoming = !!inDays;
      const rel = upcoming ? new Date(Date.now() + inDays * 864e5) : daysAgo(Math.max(1, 50 - epCount * 6 - si));
      const e = await one(`INSERT INTO episodes (season_id, production_id, episode_number, title, description, thumbnail_url, video_asset_id, duration_seconds, access_type, price_cents, release_date, status, published_at, created_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$11) RETURNING *`,
        [season.id, P[s.key].id, ei + 1, title, `${s.title}, season ${se.n} episode ${ei + 1}: ${title}.`, media[`${s.key}_${epCount % 2}`].thumb, a.id, a.duration_seconds, access, price || null, rel,
          upcoming ? 'scheduled' : 'published', upcoming ? null : rel]);
      P[s.key].episodes.push(e);
      epCount++;
    }
  }
}

// ─── 7. Discovery clips ───
for (const [i, c] of clips.entries()) {
  const k = c[0] || slugify(c[2]);
  const parent = c[0] ? P[c[0]] : null;
  const cr = parent ? Object.values(C).find((x) => x.id === parent.creator_id) : C[c[3]];
  const a = await asset(cr.user_id, 'clip', media[`clip_${k}`]);
  await q(`INSERT INTO discovery_clips (creator_id, title, description, clip_type, parent_production_id, video_asset_id, poster_url, age_rating, tags, status, published_at, created_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'published',$10,$10)`,
    [cr.id, c[2], parent ? parent.synopsis.slice(0, 140) : 'A standalone AI short made for the feed.', c[1], parent?.id || null, a.id, img(k, 'vertical'), parent?.age_rating || 'G', ['ai', 'tazam'], daysAgo(between(0, 30), between(0, 23))]);
}

// ─── 8. Engagement ───
log('Seeding engagement');
const published = Object.values(P).filter((p) => p.status === 'published');
const clipRows = await many('SELECT id FROM discovery_clips');
const lines = ['This is unreal 🔥', 'The world building here is insane', 'Need season 2 ASAP', 'The score gave me chills', 'Can’t believe this is AI generated', 'Ending hit hard', 'Visuals are stunning', 'Watched it twice already',
  'Afrofuturism done right 🙌', 'My kids loved this', 'The pacing in the middle could be tighter, but wow', 'Who did the voice work?'];
for (const f of [...fans, viewer]) {
  for (const c of Object.values(C)) if (rnd() < 0.45) await q('INSERT INTO creator_follows (user_id, creator_id, created_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [f.id, c.id, daysAgo(between(0, 60))]);
  for (const p of published) {
    if (rnd() < 0.25) await q(`INSERT INTO likes (user_id, target_type, target_id) VALUES ($1,'production',$2) ON CONFLICT DO NOTHING`, [f.id, p.id]);
    if (rnd() < 0.18) await q('INSERT INTO ratings (user_id, production_id, rating) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [f.id, p.id, between(3, 5)]);
    if (rnd() < 0.12) await q('INSERT INTO watchlists (user_id, production_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [f.id, p.id]);
    if (rnd() < 0.05) await q(`INSERT INTO comments (user_id, target_type, target_id, body, created_at) VALUES ($1,'production',$2,$3,$4)`, [f.id, p.id, pick(lines), daysAgo(between(0, 20), between(0, 23))]);
  }
  for (const c of clipRows) {
    if (rnd() < 0.35) await q(`INSERT INTO likes (user_id, target_type, target_id) VALUES ($1,'clip',$2) ON CONFLICT DO NOTHING`, [f.id, c.id]);
    if (rnd() < 0.05) await q(`INSERT INTO comments (user_id, target_type, target_id, body) VALUES ($1,'clip',$2,$3)`, [f.id, c.id, pick(lines)]);
  }
  for (const s of series) if (rnd() < 0.2) await q('INSERT INTO series_follows (user_id, production_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [f.id, P[s.key].id]);
}

// ─── 9. Watch history (drives Top 10, analytics and earnings) ───
log('Simulating watch history');
const premiumKinds = new Set(['premium']);
async function watch(u, p, target, startedAt, fraction, { entitlement = 'free' } = {}) {
  const dur = target.duration_seconds || p.duration_seconds;
  const secs = Math.max(5, Math.round(dur * fraction));
  const access = target.access_type || p.access_type;
  const monet = entitlement === 'premium' && access === 'premium' ? secs : 0;
  const completed = fraction >= 0.9;
  const s = await one(`INSERT INTO playback_sessions (user_id, device_id, target_type, target_id, production_id, creator_id, video_asset_id, access_type, entitlement, duration_seconds, started_at, last_heartbeat_at, ended_at,
      last_position, last_state, qualified_seconds, monetizable_seconds, completed) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::timestamptz,$11::timestamptz + make_interval(secs => $12::int),$11::timestamptz + make_interval(secs => $12::int),$12::int,'ended',$12::int,$13,$14) RETURNING id`,
    [u.id, pick(['mobile-', 'mobile-', 'desktop-', 'tablet-']) + u.id.slice(0, 6), target.episode_number ? 'episode' : 'movie', target.id, p.id, p.creator_id, target.video_asset_id, access, entitlement, dur, startedAt, secs, monet, completed]);
  await q(`INSERT INTO qualified_watch_records (session_id, user_id, creator_id, production_id, target_type, target_id, access_type, qualified_seconds, monetizable_seconds, eligibility_status, completed, watch_date)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::date)`, [s.id, u.id, p.creator_id, p.id, target.episode_number ? 'episode' : 'movie', target.id, access, secs, monet,
    monet ? 'eligible' : 'ineligible', completed, startedAt]);
  await q(`INSERT INTO watch_progress (user_id, target_type, target_id, production_id, position_seconds, duration_seconds, completed, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
    ON CONFLICT (user_id, target_type, target_id) DO UPDATE SET position_seconds=$5, completed=watch_progress.completed OR $7, updated_at=greatest(watch_progress.updated_at, $8)`,
    [u.id, target.episode_number ? 'episode' : 'movie', target.id, p.id, Math.min(secs, dur), dur, completed, startedAt]);
}
const movieList = movies.filter((m) => !m.upcomingDays && m.access !== 'fanclub');
const premiumFans = fans.slice(0, 26);           // paid subscribers
const premiumNow = new Set(premiumFans.slice(0, 18).map((f) => f.id));
// last 7 days — mixed free + premium viewing
for (const f of fans) {
  const n = between(2, 6);
  for (let k = 0; k < n; k++) {
    const m = movieList[Math.min(movieList.length - 1, Math.floor((rnd() ** 1.6) * movieList.length))];
    const sorted = [...movieList].sort((a, b) => b.pop - a.pop);
    const mm = rnd() < 0.7 ? sorted[Math.floor(rnd() ** 1.8 * sorted.length)] : m;
    const p = P[mm.key];
    if (p.access_type === 'exclusive') continue;
    if (p.access_type === 'premium' && !premiumNow.has(f.id)) continue;
    await watch(f, p, { id: p.id, video_asset_id: p.video_asset_id, duration_seconds: p.duration_seconds }, daysAgo(between(0, 6), between(0, 20)), 0.15 + rnd() * 0.9, { entitlement: premiumNow.has(f.id) ? 'premium' : 'free' });
  }
  for (const s of series) {
    if (rnd() > 0.45) continue;
    const eps = P[s.key].episodes.filter((e) => e.status === 'published');
    const upto = between(1, eps.length);
    for (const e of eps.slice(0, upto)) {
      if (e.access_type === 'premium' && !premiumNow.has(f.id)) break;
      if (e.access_type === 'exclusive') break;
      await watch(f, P[s.key], e, daysAgo(between(0, 6), between(0, 20)), 0.5 + rnd() * 0.5, { entitlement: premiumNow.has(f.id) ? 'premium' : 'free' });
    }
  }
}

// ─── 10. Financial history through the real revenue engine ───
log('Running subscription payments, allocations and settlement');
const plan = await one(`SELECT * FROM subscription_plans WHERE code='premium'`);
async function pay(u, purpose, { creator, target_type, target_id, cents = plan.price_cents, sub, extra = {} } = {}) {
  const p = await one(`INSERT INTO payments (user_id, purpose, subscription_id, target_type, target_id, creator_id, provider, provider_reference, currency, amount_minor, usd_rate, gross_cents, metadata)
    VALUES ($1,$2,$3,$4,$5,$6,'sandbox',$7,'USD',$8,1,$8,$9) RETURNING *`, [u.id, purpose, sub?.id || null, target_type || null, target_id || null, creator || null, `seed_${crypto.randomBytes(6).toString('hex')}`, cents, extra]);
  await confirmPayment(p.id);
  return p;
}
const lastStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 2, 24));
const lastEnd = new Date(lastStart.getTime() + 30 * 864e5);
const premiumTitles = [...movieList.filter((m) => m.access === 'premium').map((m) => ({ p: P[m.key], t: { id: P[m.key].id, video_asset_id: P[m.key].video_asset_id, duration_seconds: P[m.key].duration_seconds } })),
  ...series.flatMap((s) => P[s.key].episodes.filter((e) => e.access_type === 'premium' && e.status === 'published').map((e) => ({ p: P[s.key], t: e })))];
for (const [i, f] of premiumFans.entries()) {
  const sub = await one(`INSERT INTO subscriptions (user_id, plan_id, status, provider) VALUES ($1,$2,'pending','sandbox') RETURNING *`, [f.id, plan.id]);
  // previous (closed) period
  const old = await pay(f, 'subscription', { sub });
  await q('UPDATE payments SET period_start=$2, period_end=$3, created_at=$2, confirmed_at=$2 WHERE id=$1', [old.id, lastStart, lastEnd]);
  await q('UPDATE entitlements SET starts_at=$2, expires_at=$3 WHERE source_payment_id=$1', [old.id, lastStart, lastEnd]);
  if (i % 9 !== 8) { // a few subscribers watched nothing eligible → undistributed reserve
    for (let k = 0; k < between(2, 7); k++) { const x = pick(premiumTitles); await watch(f, x.p, x.t, new Date(lastStart.getTime() + between(1, 28) * 864e5), 0.3 + rnd() * 0.7, { entitlement: 'premium' }); }
  }
  if (premiumNow.has(f.id)) {
    const cur = await pay(f, 'subscription', { sub, extra: { renewal: true } });
    await q('UPDATE payments SET period_start=$2, period_end=$3 WHERE id=$1', [cur.id, daysAgo(12), new Date(Date.now() + 18 * 864e5)]);
    await q('UPDATE entitlements SET starts_at=$2, expires_at=$3 WHERE source_payment_id=$1', [cur.id, daysAgo(12), new Date(Date.now() + 18 * 864e5)]);
    await q(`UPDATE subscriptions SET period_start=$2, period_end=$3, status='active' WHERE id=$1`, [sub.id, daysAgo(12), new Date(Date.now() + 18 * 864e5)]);
  } else {
    await q(`UPDATE subscriptions SET period_start=$2, period_end=$3, status='expired' WHERE id=$1`, [sub.id, lastStart, lastEnd]);
  }
}
// Back-date the current-period sessions so they fall inside each subscriber's current window
await q(`UPDATE playback_sessions SET started_at=greatest(started_at, now() - interval '11 days') WHERE started_at > now() - interval '8 days'`);
const alloc = await allocateSubscriptions();
log(`Allocated ${alloc.length} closed subscription payments`);
// Fan-club memberships bought during the closed period (counted in that period's settlement)
const oldPeriod = await one('SELECT id FROM settlement_periods WHERE starts_at <= $1 AND ends_at > $1', [lastEnd]);
for (const f of fans.slice(20, 30)) {
  const p = await pay(f, 'fanclub', { creator: C.nova.id, cents: 399, extra: { label: 'Nova Okafor Studios Fan Club' } });
  await q('UPDATE revenue_allocations SET settlement_period_id=$2 WHERE payment_id=$1', [p.id, oldPeriod.id]);
  await q('UPDATE payments SET created_at=$2, confirmed_at=$2 WHERE id=$1', [p.id, new Date(lastEnd.getTime() - 5 * 864e5)]);
}
const settled = await settlePeriods();
log(`Settled ${settled.length} period(s)`);
// Direct creator transactions in the current (open) period (90/10): premieres, fan clubs, tips
for (const f of fans.slice(10, 16)) await pay(f, 'premiere_purchase', { creator: P.crown.creator_id, target_type: 'production', target_id: P.crown.id, cents: 399, extra: { label: 'Buy: Obsidian Crown' } });
for (const f of fans.slice(16, 19)) await pay(f, 'premiere_rental', { creator: P.crown.creator_id, target_type: 'production', target_id: P.crown.id, cents: 399, extra: { label: 'Rent: Obsidian Crown', rental_hours: 48 } });
for (const f of fans.slice(30, 34)) await pay(f, 'fanclub', { creator: C.nova.id, cents: 399, extra: { label: 'Nova Okafor Studios Fan Club' } });
for (const f of fans.slice(34, 40)) await pay(f, 'tip', { creator: pick([C.nova.id, C.kemi.id, C.mythic.id]), cents: pick([200, 500, 1000]), extra: { label: 'Tip' } });
// Demo viewer: active Premium + some history
{
  const sub = await one(`INSERT INTO subscriptions (user_id, plan_id, status, provider) VALUES ($1,$2,'pending','sandbox') RETURNING *`, [viewer.id, plan.id]);
  await pay(viewer, 'subscription', { sub });
  await watch(viewer, P.neon, { id: P.neon.id, video_asset_id: P.neon.video_asset_id, duration_seconds: P.neon.duration_seconds }, daysAgo(1), 0.42, { entitlement: 'premium' });
  await watch(viewer, P.kingdom, P.kingdom.episodes[0], daysAgo(2), 1, { entitlement: 'premium' });
  await watch(viewer, P.kingdom, P.kingdom.episodes[1], daysAgo(2), 1, { entitlement: 'premium' });
  await watch(viewer, P.kingdom, P.kingdom.episodes[2], daysAgo(0, 3), 0.35, { entitlement: 'premium' });
  await watch(viewer, P.echoes, { id: P.echoes.id, video_asset_id: P.echoes.video_asset_id, duration_seconds: P.echoes.duration_seconds }, daysAgo(3), 1);
  await q(`INSERT INTO series_follows (user_id, production_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [viewer.id, P.kingdom.id]);
  await q(`INSERT INTO notifications (user_id, type, title, body, link, created_at) VALUES ($1,'new_episode','New episode: Kingdom of Ash S1E5','The Return','/series/${P.kingdom.slug}', now() - interval '2 hours'),
    ($1,'new_movie','New from Nova Okafor Studios: Neon Savannah','A herder-turned-hacker…','/title/${P.neon.slug}', now() - interval '1 day')`, [viewer.id]);
}
// A paid withdrawal for Nova, using the real wallet flow
{
  const nova = C.nova;
  await q(`INSERT INTO payout_accounts (creator_id, method, bank_name, account_name, account_last4, provider_reference) VALUES ($1,'bank','GTBank','Nova Okafor Studios Ltd','0192','tok_seed')`, [nova.id]);
  const { walletOf } = await import('../lib/finance.js');
  const w = await walletOf(nova.id);
  log(`Nova wallet: available $${(w.available_cents / 100).toFixed(2)}, pending $${(w.pending_cents / 100).toFixed(2)}`);
}
// Moderation queue examples
await q(`INSERT INTO content_reports (reporter_id, target_type, target_id, category, details) VALUES ($1,'production',$2,'not_ai_generated','Some scenes look like live-action stock footage.'),
  ($3,'clip',(SELECT id FROM discovery_clips LIMIT 1),'spam','Reposted three times today.')`, [fans[3].id, P.vault.id, fans[5].id]);
await q(`UPDATE productions SET status='pending_review', review_note=NULL WHERE id=$1`, [P.dunes.id]);

await computeTopTen().then((r) => q(`INSERT INTO job_runs (name, last_run_at, last_result) VALUES ('top_ten', now(), $1) ON CONFLICT (name) DO UPDATE SET last_run_at=now(), last_result=$1`, [JSON.stringify(r)]));
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n✅ Seed complete. Sign in with password "${PASSWORD}":
   viewer@tazam.app (Premium) · free@tazam.app (Free) · novaokafor@tazam.app (Creator)
   admin@tazam.app (Super admin) · moderator@tazam.app · finance@tazam.app`);
await pool.end();
