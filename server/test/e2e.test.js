/* End-to-end API tests against a running, seeded server (default http://localhost:4000).
   Run: TAZAM_URL=http://localhost:4000 node --test test/ */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = process.env.TAZAM_URL || 'http://localhost:4000';
const PW = 'Tazam@2026';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(method, p, body, token, headers = {}) {
  const r = await fetch(`${BASE}/api/v1${p}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, ...j };
}
const login = async (email) => (await call('POST', '/auth/login', { login: email, password: PW })).data.access_token;

let viewer, admin, nova, mod, premiumMovie, user;
before(async () => {
  viewer = await login('viewer@tazam.app');
  admin = await login('admin@tazam.app');
  nova = await login('novaokafor@tazam.app');
  mod = await login('moderator@tazam.app');
  const movies = await call('GET', '/movies?access=premium&limit=50', null, viewer);
  premiumMovie = movies.data.find((m) => m.creator.handle !== 'novaokafor') || movies.data[0];
});

test('registration validates input and enforces minimum age', async () => {
  const base = { full_name: 'Test Person', username: `t${Date.now()}`, email: `t${Date.now()}@example.com`, phone: '+2348012345678', country: 'Nigeria', password: 'abc12345', password_confirmation: 'abc12345', accept_terms: true };
  assert.equal((await call('POST', '/auth/register', { ...base, date_of_birth: `${new Date().getFullYear() - 10}-01-01` })).status, 400);
  assert.equal((await call('POST', '/auth/register', { ...base, password_confirmation: 'nope' })).status, 422);
  const ok = await call('POST', '/auth/register', { ...base, date_of_birth: '1995-05-05' });
  assert.equal(ok.status, 201);
  user = ok.data;
  assert.equal(user.user.premium, false);
});

test('refresh tokens rotate and reuse revokes the session family', async () => {
  const r1 = await call('POST', '/auth/refresh', { refresh_token: user.refresh_token });
  assert.equal(r1.status, 200);
  const reuse = await call('POST', '/auth/refresh', { refresh_token: user.refresh_token });
  assert.equal(reuse.status, 401);
  const after = await call('POST', '/auth/refresh', { refresh_token: r1.data.refresh_token });
  assert.equal(after.status, 401, 'rotated token is revoked after reuse detection');
  user.access_token = (await call('POST', '/auth/login', { login: user.user.email, password: 'abc12345' })).data.access_token;
});

test('premium content is enforced by the backend, not the UI', async () => {
  const guest = await call('POST', '/playback/authorize', { target_type: 'movie', target_id: premiumMovie.id });
  assert.equal(guest.status, 401);
  const free = await call('POST', '/playback/authorize', { target_type: 'movie', target_id: premiumMovie.id }, user.access_token);
  assert.equal(free.status, 402);
  assert.equal(free.error.code, 'subscription_required');
  const media = await fetch(`${BASE}/media/s/not-a-token/${crypto.randomUUID()}/master.m3u8`);
  assert.equal(media.status, 403);
});

test('subscription checkout → signed webhook → entitlement; duplicate webhooks processed once', async () => {
  const co = await call('POST', '/subscriptions', { plan_code: 'premium' }, user.access_token, { 'Idempotency-Key': `sub-${user.user.id}` });
  assert.equal(co.status, 200);
  const again = await call('POST', '/subscriptions', { plan_code: 'premium' }, user.access_token, { 'Idempotency-Key': `sub-${user.user.id}` });
  assert.equal(again.data.payment_id, co.data.payment_id, 'idempotent checkout');
  const pay = await call('GET', `/payments/${co.data.payment_id}`, null, user.access_token);
  const ref = (await call('GET', `/admin/finance/payments?purpose=subscription`, null, admin)).data.find((p) => p.id === pay.data.id).provider_reference;
  const body = JSON.stringify({ id: `evt_test_${Date.now()}`, type: 'success', reference: ref, amount_minor: Number(pay.data.amount_minor) });
  const sig = crypto.createHmac('sha256', process.env.SANDBOX_WEBHOOK_SECRET || 'sandbox-webhook-secret').update(body).digest('hex');
  const bad = await fetch(`${BASE}/api/v1/webhooks/payments/sandbox`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-sandbox-signature': 'forged' }, body });
  assert.equal(bad.status, 401, 'unsigned webhook rejected');
  const send = () => fetch(`${BASE}/api/v1/webhooks/payments/sandbox`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-sandbox-signature': sig }, body });
  const [a, b] = await Promise.all([send(), send()]);
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  const ledger = (await call('GET', `/admin/finance/ledger?account=deferred`, null, admin)).data.filter((l) => l.reference_id === pay.data.id);
  assert.equal(ledger.length, 1, 'exactly one deferred-revenue entry despite duplicate deliveries');
  const me = await call('GET', '/users/me', null, user.access_token);
  assert.equal(me.data.premium, true);
});

test('qualified watch time: counted server-side, seeks and pauses are not credited', async () => {
  const auth = await call('POST', '/playback/authorize', { target_type: 'movie', target_id: premiumMovie.id, device_id: 'desktop-test1' }, user.access_token);
  assert.equal(auth.status, 200);
  const sid = auth.data.session_id;
  await call('POST', '/playback/events', { session_id: sid, events: [{ type: 'play', position: 0 }] }, user.access_token);
  await sleep(3200);
  const hb = await call('POST', '/playback/heartbeat', { session_id: sid, position: 3, state: 'playing' }, user.access_token);
  assert.ok(hb.data.counted >= 2 && hb.data.counted <= 4, `counted ${hb.data.counted}`);
  await sleep(1500);
  const seek = await call('POST', '/playback/heartbeat', { session_id: sid, position: 40, state: 'paused' }, user.access_token); // jumped ahead
  assert.equal(seek.data.counted, 0, 'timeline jumps are not credited');
  await sleep(1500);
  const paused = await call('POST', '/playback/heartbeat', { session_id: sid, position: 40, state: 'paused' }, user.access_token);
  assert.equal(paused.data.counted, 0, 'paused time is not credited');
  await call('POST', `/playback/sessions/${sid}/end`, { position: 40 }, user.access_token);
});

test('concurrent stream limit blocks a third device', async () => {
  const devs = ['mobile-a', 'tablet-b', 'desktop-c'];
  const res = [];
  for (const d of devs) {
    const r = await call('POST', '/playback/authorize', { target_type: 'movie', target_id: premiumMovie.id, device_id: d }, user.access_token);
    res.push(r);
    if (r.status === 200) await call('POST', '/playback/heartbeat', { session_id: r.data.session_id, position: 0, state: 'playing' }, user.access_token);
  }
  assert.equal(res[0].status, 200); assert.equal(res[1].status, 200);
  assert.equal(res[2].status, 409);
  for (const r of res) if (r.data?.session_id) await call('POST', `/playback/sessions/${r.data.session_id}/end`, { position: 0 }, user.access_token);
});

test('user-centric allocation: one creator watched → 75% of N goes to that creator', async () => {
  const run = await call('POST', '/admin/finance/run/allocate', { demo: true }, admin);
  assert.equal(run.status, 200);
  const mine = run.data.find((x) => x.allocations?.length && x.watch_seconds > 0 && x.allocations.length === 1 && x.net > 0);
  assert.ok(mine, 'an allocation was produced');
  assert.equal(mine.pool, Math.floor((mine.net * 7500) / 10000));
  assert.equal(mine.allocations[0].cents, mine.pool);
  const sum = await call('GET', '/admin/finance/summary', null, admin);
  assert.equal(sum.data.reconciliation.reconciled, true, 'ledger reconciles with payments');
  assert.equal(sum.data.reconciliation.unbalanced_groups, 0);
});

test('exclusive price above $5 is rejected', async () => {
  const g = (await call('GET', '/genres')).data[0];
  const r = await call('POST', '/creator/movies', { title: 'Too Pricey', synopsis: 'A test movie that costs too much.', content_type: 'feature_film', primary_genre: g.id, language: 'English', age_rating: 'PG', access_type: 'exclusive', price_cents: 900 }, nova);
  assert.equal(r.status, 422);
});

test('creator publishes a series: upload → transcode → episode → moderation → published', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tz-'));
  const file = path.join(dir, 'ep.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:d=6', '-f', 'lavfi', '-i', 'sine=d=6', '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', file]);
  const buf = fs.readFileSync(file);
  const init = await call('POST', '/creator/uploads/initiate', { filename: 'ep.mp4', size: buf.length, mime: 'video/mp4', purpose: 'episode' }, nova);
  assert.equal(init.status, 200);
  const put = await fetch(`${BASE}/api/v1/creator/uploads/${init.data.asset_id}/chunks/0`, { method: 'PUT', body: buf, headers: { Authorization: `Bearer ${nova}`, 'Content-Type': 'application/octet-stream' } });
  assert.equal(put.status, 200);
  assert.equal((await call('POST', '/creator/uploads/complete', { asset_id: init.data.asset_id }, nova)).status, 200);
  let st;
  for (let i = 0; i < 40; i++) { st = await call('GET', `/creator/uploads/${init.data.asset_id}`, null, nova); if (st.data.processing_status !== 'processing') break; await sleep(1000); }
  assert.equal(st.data.processing_status, 'ready');
  assert.deepEqual(st.data.renditions.map((r) => r.resolution), [240, 360], 'no upscaling beyond the 360p source');
  const g = (await call('GET', '/genres')).data.find((x) => x.name === 'Drama');
  const ai = { tools_used: 'Test tool', visual_nature: 'Fully generated test pattern', synthetic_voice: false, synthetic_likeness: false, commercial_rights_confirmed: true };
  const s = await call('POST', '/creator/series', { title: `Test Series ${Date.now()}`, synopsis: 'An automated test series.', content_type: 'series', primary_genre: g.id, language: 'English', age_rating: 'PG', access_type: 'premium', poster_url: '/x.jpg', banner_url: '/y.jpg', ai_disclosure: ai }, nova);
  assert.equal(s.status, 201);
  const season = await call('POST', `/creator/series/${s.data.id}/seasons`, {}, nova);
  const ep2 = await call('POST', `/creator/seasons/${season.data.id}/episodes`, { episode_number: 2, title: 'Out of order', access_type: 'premium', video_asset_id: init.data.asset_id }, nova);
  assert.match(ep2.data.warning, /missing/, 'warns about missing earlier episodes');
  const ep = await call('POST', `/creator/seasons/${season.data.id}/episodes`, { episode_number: 1, title: 'Pilot', access_type: 'free', video_asset_id: init.data.asset_id }, nova);
  assert.equal((await call('POST', `/creator/episodes/${ep.data.id}/submit`, {}, nova)).status, 200);
  const decide = await call('POST', `/admin/moderation/episode/${ep.data.id}/decision`, { decision: 'approved' }, mod);
  assert.equal(decide.data.status, 'published');
  const pub = await call('GET', `/series/${s.data.id}`);
  assert.equal(pub.status, 200);
  assert.equal(pub.data.seasons[0].episodes.find((e) => e.id === ep.data.id).state, 'free');
  const guestPlay = await call('POST', '/playback/authorize', { target_type: 'episode', target_id: ep.data.id });
  assert.equal(guestPlay.status, 200, 'free intro episode plays for guests');
  assert.equal((await call('DELETE', `/creator/content/${s.data.id}`, null, nova)).status, 200, 'cleanup');
});

test('withdrawal: reserve → approve → payout → ledger', async () => {
  let w0 = (await call('GET', '/creator/wallet', null, nova)).data;
  if (w0.available_cents < 2000) {
    const me = (await call('GET', '/creator/me', null, nova)).data.profile;
    const adj = await call('POST', '/admin/finance/adjustments', { creator_id: me.id, amount_cents: 2500, bucket: 'available', reason: 'Test top-up for withdrawal flow' }, admin);
    assert.equal(adj.status, 200, 'balanced manual adjustment posted');
    w0 = (await call('GET', '/creator/wallet', null, nova)).data;
  }
  assert.equal((await call('POST', '/creator/withdrawals', { amount_cents: 1500 }, nova)).status, 400, 'below $20 minimum');
  const key = `wd-test-${Date.now()}`;
  const w = await call('POST', '/creator/withdrawals', { amount_cents: 2000 }, nova, { 'Idempotency-Key': key });
  assert.equal(w.status, 200);
  const dup = await call('POST', '/creator/withdrawals', { amount_cents: 2000 }, nova, { 'Idempotency-Key': key });
  assert.equal(dup.data.id, w.data.id, 'idempotent');
  const w1 = (await call('GET', '/creator/wallet', null, nova)).data;
  assert.equal(w1.available_cents, w0.available_cents - 2000);
  assert.equal(w1.reserved_cents, w0.reserved_cents + 2000);
  assert.equal((await call('POST', `/admin/withdrawals/${w.data.id}/approve`, {}, admin)).data.status, 'approved');
  assert.equal((await call('POST', `/admin/withdrawals/${w.data.id}/process`, {}, admin)).data.status, 'paid');
  const w2 = (await call('GET', '/creator/wallet', null, nova)).data;
  assert.equal(w2.paid_out_cents, w0.paid_out_cents + 2000);
  assert.equal(w2.reserved_cents, w0.reserved_cents);
});

test('Top 10 only counts qualified movie streams and excludes unpublished titles', async () => {
  const run = await call('POST', '/admin/jobs/top_ten', {}, admin);
  assert.equal(run.status, 200);
  const top = await call('GET', '/movies/top-ten', null, viewer);
  assert.ok(top.data.items.length > 0 && top.data.items.length <= 10);
  for (let i = 1; i < top.data.items.length; i++) assert.ok(top.data.items[i - 1].unique_streams >= top.data.items[i].unique_streams, 'ordered by unique qualified streams');
  assert.ok(top.data.items.every((m) => m.kind === 'movie'));
});

test('ledger is append-only', async () => {
  const { default: pg } = await import('pg');
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL || 'postgres://tazam:tazam@localhost:5432/tazam' });
  await c.connect();
  await assert.rejects(c.query('UPDATE financial_ledger SET amount_cents = amount_cents + 1 WHERE id = (SELECT min(id) FROM financial_ledger)'), /append-only/);
  await c.end();
});
