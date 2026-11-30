import crypto from 'node:crypto';
import { q, one, many, tx, getConfig, notify, env } from './lib/core.js';
import { allocateSubscriptions, settlePeriods, enterGrace, confirmPayment, failPayment } from './lib/revenue.js';
import { providers } from './lib/payments.js';
import { resumePendingProcessing } from './lib/media.js';

/** Top 10 Most Streamed Movies (PRD §9.1): unique qualified streams → watch time → completions. */
export async function computeTopTen() {
  const cfg = await getConfig();
  const days = Number(cfg.top10_period_days) || 7;
  const rows = await many(`WITH per AS (
      SELECT r.user_id, r.production_id, sum(r.qualified_seconds) secs, bool_or(r.completed) completed
      FROM qualified_watch_records r WHERE r.target_type='movie' AND r.watch_date > current_date - $1::int AND r.eligibility_status <> 'flagged'
      AND NOT EXISTS (SELECT 1 FROM fraud_flags f WHERE f.user_id=r.user_id AND f.status='confirmed')
      GROUP BY 1,2)
    SELECT p.id production_id,
      count(*) FILTER (WHERE per.secs >= least($2::int, coalesce(p.duration_seconds, 1500) * $3::float / 100))::int unique_streams,
      coalesce(sum(per.secs) FILTER (WHERE per.secs >= least($2::int, coalesce(p.duration_seconds, 1500) * $3::float / 100)),0)::bigint watch_seconds,
      count(*) FILTER (WHERE per.completed)::int completions
    FROM per JOIN productions p ON p.id=per.production_id JOIN creator_profiles cp ON cp.id=p.creator_id
    WHERE p.kind='movie' AND p.status='published' AND cp.status='approved'
    GROUP BY p.id HAVING count(*) FILTER (WHERE per.secs >= least($2::int, coalesce(p.duration_seconds, 1500) * $3::float / 100)) > 0
    ORDER BY unique_streams DESC, watch_seconds DESC, completions DESC, p.id LIMIT 10`, [days, cfg.qualify_min_seconds, cfg.qualify_min_percent]);
  const batch = crypto.randomUUID();
  const end = new Date(), start = new Date(Date.now() - days * 864e5);
  await tx(async (c) => {
    for (const [i, r] of rows.entries())
      await c.query(`INSERT INTO trending_rankings (batch_id, production_id, rank, unique_streams, watch_seconds, completions, period_start, period_end) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [batch, r.production_id, i + 1, r.unique_streams, r.watch_seconds, r.completions, start, end]);
    await c.query(`DELETE FROM trending_rankings WHERE calculated_at < now() - interval '30 days'`);
  });
  return { batch, ranked: rows.length };
}

async function publishScheduled() {
  const { publishFollowUps } = await import('./modules/admin.js');
  const prods = await many(`UPDATE productions SET status='published', published_at=now() WHERE status='scheduled' AND release_date <= now() RETURNING id`);
  const eps = await many(`UPDATE episodes SET status='published', published_at=now() WHERE status='scheduled' AND release_date <= now() RETURNING id, production_id`);
  for (const p of prods) await publishFollowUps('production', p.id);
  for (const e of eps) {
    await q(`UPDATE productions SET status='published', published_at=coalesce(published_at, now()) WHERE id=$1 AND status='scheduled'`, [e.production_id]);
    await publishFollowUps('episode', e.id);
  }
  // Exclusive → premium/free transitions scheduled by creators (applied prospectively)
  const tr = await many(`UPDATE productions SET access_type=transition_to, price_cents=NULL, rental_hours=NULL, transition_at=NULL, transition_to=NULL
    WHERE transition_at IS NOT NULL AND transition_at <= now() AND transition_to IS NOT NULL RETURNING id`);
  return { productions: prods.length, episodes: eps.length, access_transitions: tr.length };
}

/** Subscription lifecycle: renewals, grace periods, expiry (PRD §16.1). */
async function subscriptionLifecycle() {
  const out = { renewed: 0, grace: 0, expired: 0 };
  const due = await many(`SELECT s.*, u.email, u.full_name, u.phone, u.country FROM subscriptions s JOIN users u ON u.id=s.user_id WHERE s.status='active' AND NOT s.cancel_at_period_end AND s.period_end <= now() + interval '1 hour'`);
  for (const s of due) {
    if (await one(`SELECT 1 FROM payments WHERE subscription_id=$1 AND status='pending' AND (metadata->>'renewal')::boolean`, [s.id])) continue;
    const plan = await one('SELECT * FROM subscription_plans WHERE id=$1', [s.plan_id]);
    const reg = await one('SELECT * FROM regional_prices WHERE plan_id=$1 AND lower(country)=lower($2) AND available', [plan.id, s.country]);
    const price = reg ? { currency: reg.currency, amount_minor: Number(reg.amount_minor), usd_rate: Number(reg.usd_rate) } : { currency: plan.currency, amount_minor: plan.price_cents, usd_rate: 1 };
    const provider = providers[s.provider] || providers.sandbox;
    const p = await one(`INSERT INTO payments (user_id, purpose, subscription_id, provider, provider_reference, currency, amount_minor, usd_rate, gross_cents, metadata)
      VALUES ($1,'subscription',$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`, [s.user_id, s.id, provider.name, `tz_rn_${crypto.randomBytes(8).toString('hex')}`, price.currency, price.amount_minor, price.usd_rate,
      Math.round(price.amount_minor * price.usd_rate), { renewal: true, label: `${plan.name} renewal` }]);
    const r = provider.chargeRenewal ? await provider.chargeRenewal(s, p, s).catch(() => ({ status: 'failed' })) : { status: 'failed' };
    if (r.status === 'succeeded') { await confirmPayment(p.id); out.renewed++; }
    else if (r.status === 'failed') { await failPayment(p.id, 'Automatic renewal failed'); out.grace++; }
  }
  // Payment pending > 1 day for initial subscriptions → expire the attempt
  await q(`UPDATE payments SET status='failed' WHERE status='pending' AND created_at < now() - interval '1 day'`);
  const exp = await many(`UPDATE subscriptions SET status='expired', updated_at=now() WHERE (status='grace_period' AND grace_until <= now()) OR (status='cancelled' AND period_end <= now()) OR (status='past_due' AND period_end + interval '7 days' <= now()) RETURNING user_id, status`);
  for (const e of exp) await notify(e.user_id, 'subscription', 'Your Premium has ended', 'Resubscribe any time to keep watching premium titles.', '/plans');
  out.expired = exp.length;
  // Reminders 3 days before renewal
  const soon = await many(`SELECT user_id, period_end FROM subscriptions WHERE status='active' AND NOT cancel_at_period_end AND period_end BETWEEN now() + interval '71 hours' AND now() + interval '72 hours'`);
  for (const s of soon) await notify(s.user_id, 'subscription', 'Premium renews in 3 days', `Your subscription renews on ${new Date(s.period_end).toDateString()}.`, '/profile');
  return out;
}

async function closeStaleSessions() {
  const r = await q(`UPDATE playback_sessions SET ended_at=last_heartbeat_at WHERE ended_at IS NULL AND last_heartbeat_at < now() - interval '3 minutes'`);
  return { closed: r.rowCount };
}

/** Coordinated / clustered streaming detection (PRD §18.3). Flags only — never confiscates. */
async function fraudScan() {
  let flagged = 0;
  const clusters = await many(`SELECT device_id, array_agg(DISTINCT user_id) users FROM playback_sessions WHERE started_at > now() - interval '1 day' AND device_id IS NOT NULL AND device_id NOT IN ('web')
    AND user_id IS NOT NULL GROUP BY device_id HAVING count(DISTINCT user_id) >= 5`);
  for (const c of clusters) {
    if (await one(`SELECT 1 FROM fraud_flags WHERE kind='suspicious_account_cluster' AND details->>'device_id'=$1 AND created_at > now() - interval '1 day'`, [c.device_id])) continue;
    await q(`INSERT INTO fraud_flags (kind, details) VALUES ('suspicious_account_cluster', $1)`, [{ device_id: c.device_id, users: c.users }]); flagged++;
  }
  const creators = await many(`SELECT r.creator_id, sum(r.monetizable_seconds) total, sum(r.monetizable_seconds) FILTER (WHERE u.created_at > now() - interval '48 hours') fresh, count(DISTINCT r.user_id) viewers
    FROM qualified_watch_records r JOIN users u ON u.id=r.user_id WHERE r.watch_date >= current_date - 1 GROUP BY 1 HAVING sum(r.monetizable_seconds) > 36000`);
  for (const c of creators) {
    if (Number(c.fresh) / Number(c.total) > 0.6 || Number(c.total) / Number(c.viewers) > 12 * 3600) {
      if (await one(`SELECT 1 FROM fraud_flags WHERE creator_id=$1 AND kind='creator_unusual_earnings' AND status='open'`, [c.creator_id])) continue;
      await q(`INSERT INTO fraud_flags (kind, creator_id, details) VALUES ('creator_unusual_earnings',$1,$2)`, [c.creator_id, { total_seconds: c.total, fresh_account_seconds: c.fresh, viewers: c.viewers }]); flagged++;
    }
  }
  return { flagged };
}

const JOBS = {
  top_ten: { every: async () => (await getConfig()).top10_refresh_minutes * 60e3, fn: computeTopTen },
  publish_scheduled: { every: async () => 60e3, fn: publishScheduled },
  subscriptions: { every: async () => 10 * 60e3, fn: subscriptionLifecycle },
  stale_sessions: { every: async () => 2 * 60e3, fn: closeStaleSessions },
  allocate_revenue: { every: async () => 60 * 60e3, fn: () => allocateSubscriptions() },
  settle: { every: async () => 6 * 60 * 60e3, fn: () => settlePeriods() },
  fraud_scan: { every: async () => 30 * 60e3, fn: fraudScan },
};

export async function runJob(name) {
  const j = JOBS[name];
  if (!j) throw new Error(`Unknown job ${name}`);
  const result = await j.fn();
  await q(`INSERT INTO job_runs (name, last_run_at, last_result) VALUES ($1, now(), $2) ON CONFLICT (name) DO UPDATE SET last_run_at=now(), last_result=$2`, [name, JSON.stringify(result ?? null)]);
  return result;
}

export function startScheduler() {
  if (!env.RUN_JOBS) return;
  resumePendingProcessing().catch(() => {});
  const tick = async () => {
    for (const [name, j] of Object.entries(JOBS)) {
      try {
        const last = await one('SELECT last_run_at FROM job_runs WHERE name=$1', [name]);
        if (!last || Date.now() - new Date(last.last_run_at).getTime() >= await j.every()) await runJob(name);
      } catch (e) { console.error(`[job:${name}]`, e.message); }
    }
  };
  setTimeout(tick, 3000);
  setInterval(tick, 30e3).unref();
}
