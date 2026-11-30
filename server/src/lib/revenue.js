import { pool, one, many, tx, getConfig, notify } from './core.js';
import { postLedger, acct, activeRule, splitByWeights, bpsOf, netOf } from './finance.js';

const fmt = (c) => `$${(c / 100).toFixed(2)}`;

async function periodFor(client, date) {
  const d = new Date(date);
  const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
  const r = await client.query(`INSERT INTO settlement_periods (starts_at, ends_at) VALUES ($1,$2) ON CONFLICT (starts_at, ends_at) DO UPDATE SET starts_at=EXCLUDED.starts_at RETURNING id`, [start, end]);
  return r.rows[0].id;
}

/**
 * Process a verified provider event exactly once. Duplicate webhook deliveries are no-ops
 * (unique webhook_events + row lock + status check). Returns the payment row.
 */
export async function confirmPayment(paymentId, { amount_minor, fee_minor, authorization } = {}) {
  const cfg = await getConfig();
  return tx(async (c) => {
    const p = (await c.query('SELECT * FROM payments WHERE id=$1 FOR UPDATE', [paymentId])).rows[0];
    if (!p) throw new Error('payment not found');
    if (p.status === 'succeeded' || p.status.includes('refund') || p.status === 'charged_back') return { payment: p, duplicate: true };
    if (amount_minor != null && Number(amount_minor) !== Number(p.amount_minor)) throw new Error(`Amount mismatch for ${p.id}: expected ${p.amount_minor}, got ${amount_minor}`);
    const gross = Number(p.gross_cents);
    const fee = fee_minor != null ? Math.round(fee_minor * Number(p.usd_rate)) : bpsOf(gross, cfg.provider_fee_bps) + cfg.provider_fee_fixed_cents;
    const tax = bpsOf(gross, cfg.tax_bps);
    const net = gross - tax - fee;
    let periodStart = null, periodEnd = null;

    if (p.purpose === 'subscription') {
      const sub = (await c.query('SELECT s.*, pl.interval_days FROM subscriptions s JOIN subscription_plans pl ON pl.id=s.plan_id WHERE s.id=$1 FOR UPDATE', [p.subscription_id])).rows[0];
      const now = new Date();
      const base = sub.period_end && new Date(sub.period_end) > now && ['active', 'cancelled', 'grace_period', 'past_due'].includes(sub.status) && p.metadata?.renewal ? new Date(sub.period_end) : now;
      periodStart = base; periodEnd = new Date(base.getTime() + sub.interval_days * 864e5);
      await c.query(`UPDATE subscriptions SET status='active', period_start=$2, period_end=$3, grace_until=NULL, cancel_at_period_end=false, provider=$4,
        provider_authorization=coalesce($5, provider_authorization), updated_at=now() WHERE id=$1`, [sub.id, periodStart, periodEnd, p.provider, authorization || null]);
      await c.query(`INSERT INTO entitlements (user_id, scope_type, source_payment_id, starts_at, expires_at) VALUES ($1,'premium',$2,$3,$4)`, [p.user_id, p.id, periodStart, periodEnd]);
      // Revenue is deferred until the subscription period closes and watch time is known (user-centric model).
      await postLedger(c, [
        { account: 'provider:clearing', amount: -net, entry_type: 'payment_received' },
        { account: 'subscription:deferred', amount: net, entry_type: 'payment_received' },
      ], { reference_type: 'payment', reference_id: p.id, memo: `Subscription G=${gross} T=${tax} F=${fee} N=${net}` });
      await notify(p.user_id, 'subscription', 'Welcome to Tazam Premium 🎬', `Premium is active until ${periodEnd.toDateString()}.`, '/profile', c);
    } else {
      // Direct creator transactions: exclusive premieres, rentals, fan clubs, tips (90/10)
      const ruleType = { premiere_purchase: 'premiere', premiere_rental: 'premiere', fanclub: 'fanclub', tip: 'tip' }[p.purpose];
      const rule = await activeRule(ruleType, c);
      const creatorCents = bpsOf(net, rule.creator_bps);
      const platformCents = net - creatorCents;
      if (p.purpose === 'premiere_purchase' || p.purpose === 'premiere_rental') {
        const exp = p.purpose === 'premiere_rental' ? new Date(Date.now() + (p.metadata.rental_hours || 48) * 3600e3) : null;
        await c.query(`INSERT INTO entitlements (user_id, scope_type, scope_id, source_payment_id, expires_at) VALUES ($1,$2,$3,$4,$5)`, [p.user_id, p.target_type, p.target_id, p.id, exp]);
      }
      if (p.purpose === 'fanclub') {
        const cur = (await c.query(`SELECT max(expires_at) e FROM entitlements WHERE user_id=$1 AND scope_type='fanclub' AND scope_id=$2 AND revoked_at IS NULL`, [p.user_id, p.creator_id])).rows[0].e;
        const start = cur && new Date(cur) > new Date() ? new Date(cur) : new Date();
        periodStart = start; periodEnd = new Date(start.getTime() + 30 * 864e5);
        await c.query(`INSERT INTO entitlements (user_id, scope_type, scope_id, source_payment_id, starts_at, expires_at) VALUES ($1,'fanclub',$2,$3,$4,$5)`, [p.user_id, p.creator_id, p.id, start, periodEnd]);
      }
      const periodId = await periodFor(c, new Date());
      await c.query(`INSERT INTO revenue_allocations (payment_id, creator_id, rule_id, exact_amount, allocated_cents, kind, settlement_period_id) VALUES ($1,$2,$3,$4,$5,'creator',$6)`,
        [p.id, p.creator_id, rule.id, (net * rule.creator_bps) / 10000, creatorCents, periodId]);
      await postLedger(c, [
        { account: 'provider:clearing', amount: -net, entry_type: 'payment_received' },
        { account: acct.pending(p.creator_id), creator_id: p.creator_id, amount: creatorCents, entry_type: `${ruleType}_earnings` },
        { account: 'platform:revenue', amount: platformCents, entry_type: `${ruleType}_commission` },
      ], { reference_type: 'payment', reference_id: p.id, rule_version: rule.version });
      const cu = (await c.query('SELECT user_id FROM creator_profiles WHERE id=$1', [p.creator_id])).rows[0];
      const label = { premiere_purchase: 'purchased your premiere', premiere_rental: 'rented your premiere', fanclub: 'joined your fan club', tip: 'sent you a tip' }[p.purpose];
      await notify(cu.user_id, 'earnings', `A fan ${label}`, `${fmt(creatorCents)} added to pending earnings.`, '/studio/earnings', c);
      await notify(p.user_id, 'purchase', 'Payment confirmed', p.metadata?.label || 'Thanks for supporting the creator!', p.metadata?.return_to || null, c);
      await c.query('UPDATE payments SET allocated_at=now() WHERE id=$1', [p.id]);
    }
    const upd = (await c.query(`UPDATE payments SET status='succeeded', tax_cents=$2, fee_cents=$3, confirmed_at=now(), period_start=coalesce($4, period_start), period_end=coalesce($5, period_end) WHERE id=$1 RETURNING *`,
      [p.id, tax, fee, periodStart, periodEnd])).rows[0];
    return { payment: upd, duplicate: false };
  });
}

export async function failPayment(paymentId, reason = 'Payment failed') {
  return tx(async (c) => {
    const p = (await c.query('SELECT * FROM payments WHERE id=$1 FOR UPDATE', [paymentId])).rows[0];
    if (!p || p.status !== 'pending') return p;
    await c.query(`UPDATE payments SET status='failed', metadata=metadata || $2 WHERE id=$1`, [p.id, { failure: reason }]);
    if (p.purpose === 'subscription' && p.metadata?.renewal) await enterGrace(c, p.subscription_id);
    else if (p.purpose === 'subscription') await c.query(`UPDATE subscriptions SET status='expired', updated_at=now() WHERE id=$1 AND status='pending'`, [p.subscription_id]);
    await notify(p.user_id, 'payment_failed', 'Payment failed', `${reason}. You can try again from your account.`, '/plans', c);
    return p;
  });
}

export async function enterGrace(c, subscriptionId) {
  const cfg = await getConfig();
  const s = (await c.query('SELECT * FROM subscriptions WHERE id=$1', [subscriptionId])).rows[0];
  const graceUntil = new Date(Math.max(Date.now(), new Date(s.period_end).getTime()) + cfg.grace_period_days * 864e5);
  await c.query(`UPDATE subscriptions SET status='grace_period', grace_until=$2, updated_at=now() WHERE id=$1`, [s.id, graceUntil]);
  // temporary access while payment is retried
  await c.query(`INSERT INTO entitlements (user_id, scope_type, starts_at, expires_at) VALUES ($1,'premium', now(), $2)`, [s.user_id, graceUntil]);
  await notify(s.user_id, 'payment_failed', 'We couldn’t renew your Premium', `Update your payment method before ${graceUntil.toDateString()} to keep watching.`, '/plans', c);
}

/**
 * User-centric allocation (PRD §17): for each closed subscription payment
 *   N_u = G − T − F − R,  P_u = N_u × creator_share,  E_(u,c) = P_u × W_(u,c)/W_u
 * Zero eligible watch time → undistributed creator reserve (§17.5). Deterministic rounding.
 */
export async function allocateSubscriptions({ force = false, paymentId = null } = {}) {
  const due = await many(`SELECT * FROM payments WHERE purpose='subscription' AND status IN ('succeeded','partially_refunded') AND allocated_at IS NULL
    AND ($1::uuid IS NULL OR id=$1) AND ($2 OR period_end <= now()) ORDER BY period_end`, [paymentId, force]);
  const results = [];
  for (const pay of due) {
    results.push(await tx(async (c) => {
      const p = (await c.query('SELECT * FROM payments WHERE id=$1 FOR UPDATE', [pay.id])).rows[0];
      if (p.allocated_at) return { payment_id: p.id, skipped: 'already_allocated' };
      const rule = await activeRule('subscription', c);
      // N_u is exactly what remains deferred for this payment (net of tax, fees and any refunds already reversed)
      const N = Number((await c.query(`SELECT coalesce(sum(amount_cents),0)::bigint v FROM financial_ledger WHERE account='subscription:deferred' AND reference_id=$1`, [p.id])).rows[0].v);
      const pool = bpsOf(N, rule.creator_bps);
      const platform = N - pool;
      const exactPool = (N * rule.creator_bps) / 10000;
      const watch = (await c.query(`SELECT r.creator_id, sum(r.monetizable_seconds)::bigint secs FROM qualified_watch_records r JOIN playback_sessions s ON s.id=r.session_id
        JOIN creator_profiles cp ON cp.id=r.creator_id
        WHERE r.user_id=$1 AND r.eligibility_status='eligible' AND r.access_type='premium' AND s.started_at >= $2 AND s.started_at < $3 AND cp.user_id <> $1
        GROUP BY r.creator_id HAVING sum(r.monetizable_seconds) > 0 ORDER BY r.creator_id`, [p.user_id, p.period_start, p.period_end])).rows;
      const Wu = watch.reduce((s, w) => s + Number(w.secs), 0);
      const periodId = await periodFor(c, p.period_end);
      const entries = [{ account: 'subscription:deferred', amount: -N, entry_type: 'subscription_allocation' }, { account: 'platform:revenue', amount: platform, entry_type: 'subscription_commission' }];
      const allocs = [];
      if (Wu === 0) {
        entries.push({ account: 'reserve:undistributed', amount: pool, entry_type: 'reserve_in' });
        await c.query(`INSERT INTO revenue_allocations (payment_id, creator_id, rule_id, eligible_watch_seconds, total_watch_seconds, exact_amount, allocated_cents, kind, settlement_period_id) VALUES ($1,NULL,$2,0,0,$3,$4,'reserve',$5)`,
          [p.id, rule.id, exactPool, pool, periodId]);
      } else {
        for (const s of splitByWeights(pool, watch.map((w) => ({ key: w.creator_id, weight: Number(w.secs) })))) {
          allocs.push({ creator_id: s.key, cents: s.cents });
          entries.push({ account: acct.pending(s.key), creator_id: s.key, amount: s.cents, entry_type: 'subscription_earnings' });
          await c.query(`INSERT INTO revenue_allocations (payment_id, creator_id, rule_id, eligible_watch_seconds, total_watch_seconds, exact_amount, allocated_cents, kind, settlement_period_id) VALUES ($1,$2,$3,$4,$5,$6,$7,'creator',$8)`,
            [p.id, s.key, rule.id, s.weight, Wu, (exactPool * s.weight) / Wu, s.cents, periodId]);
        }
      }
      await c.query(`INSERT INTO revenue_allocations (payment_id, creator_id, rule_id, eligible_watch_seconds, total_watch_seconds, exact_amount, allocated_cents, kind, settlement_period_id) VALUES ($1,NULL,$2,0,$3,$4,$5,'platform',$6)`,
        [p.id, rule.id, Wu, N - exactPool, platform, periodId]);
      await postLedger(c, entries, { reference_type: 'payment', reference_id: p.id, rule_version: rule.version, memo: `User-centric allocation N=${N} pool=${pool} Wu=${Wu}s` });
      await c.query('UPDATE payments SET allocated_at=now() WHERE id=$1', [p.id]);
      return { payment_id: p.id, net: N, pool, platform, watch_seconds: Wu, reserve: Wu === 0 ? pool : 0, allocations: allocs };
    }));
  }
  return results;
}

/** Estimated (not yet allocated) earnings for a creator from open subscription periods. */
export async function estimatedEarnings(creatorId) {
  const rows = await many(`WITH open_pay AS (
      SELECT p.id, p.user_id, p.period_start, p.period_end, (p.gross_cents - p.tax_cents - p.fee_cents - p.refunded_cents) net FROM payments p
      WHERE p.purpose='subscription' AND p.status='succeeded' AND p.allocated_at IS NULL),
    w AS (SELECT op.id, op.net, r.creator_id, sum(r.monetizable_seconds) secs FROM open_pay op JOIN qualified_watch_records r ON r.user_id=op.user_id
      JOIN playback_sessions s ON s.id=r.session_id AND s.started_at >= op.period_start AND s.started_at < op.period_end
      WHERE r.eligibility_status='eligible' AND r.access_type='premium' GROUP BY 1,2,3)
    SELECT coalesce(sum(w.net * 0.75 * w.secs / nullif(t.total,0)),0) est FROM w JOIN (SELECT id, sum(secs) total FROM w GROUP BY id) t ON t.id=w.id WHERE w.creator_id=$1`, [creatorId]);
  return Math.floor(Number(rows[0]?.est || 0));
}

/** Monthly settlement: distribute reserve, move pending → available after hold (PRD §17.6, §22.3). */
export async function settlePeriods({ skipHold = false } = {}) {
  const cfg = await getConfig();
  await pool.query(`UPDATE settlement_periods SET status='closed' WHERE status='open' AND ends_at <= now()`);
  const due = await many(`SELECT * FROM settlement_periods WHERE status <> 'settled' AND ($1 OR ends_at + ($2 || ' days')::interval <= now()) ORDER BY starts_at`, [skipHold, String(cfg.settlement_hold_days)]);
  const out = [];
  for (const per of due) {
    // ensure allocations for subscription periods ending inside this window exist first
    out.push(await tx(async (c) => {
      const lock = (await c.query('SELECT * FROM settlement_periods WHERE id=$1 FOR UPDATE', [per.id])).rows[0];
      if (lock.status === 'settled') return { period: per.id, skipped: true };
      const rule = await activeRule('subscription', c);
      // 1) distribute the undistributed reserve accumulated in this period (and carried forward)
      const reserveBal = Number((await c.query(`SELECT coalesce(sum(amount_cents),0)::bigint v FROM financial_ledger WHERE account='reserve:undistributed'`)).rows[0].v);
      let reserveDistributed = 0;
      if (reserveBal > 0) {
        const w = (await c.query(`SELECT r.creator_id, sum(r.monetizable_seconds)::bigint secs FROM qualified_watch_records r JOIN playback_sessions s ON s.id=r.session_id
          JOIN creator_profiles cp ON cp.id=r.creator_id WHERE r.eligibility_status='eligible' AND r.access_type='premium' AND s.started_at >= $1 AND s.started_at < $2
          AND cp.status IN ('approved','restricted') GROUP BY 1 HAVING sum(r.monetizable_seconds)>0 ORDER BY 1`, [per.starts_at, per.ends_at])).rows;
        if (w.length) {
          const parts = splitByWeights(reserveBal, w.map((x) => ({ key: x.creator_id, weight: Number(x.secs) })));
          const entries = [{ account: 'reserve:undistributed', amount: -reserveBal, entry_type: 'reserve_out' }];
          for (const pt of parts) {
            entries.push({ account: acct.pending(pt.key), creator_id: pt.key, amount: pt.cents, entry_type: 'reserve_distribution' });
            await c.query(`INSERT INTO revenue_allocations (payment_id, creator_id, rule_id, eligible_watch_seconds, exact_amount, allocated_cents, kind, settlement_period_id) VALUES (NULL,$1,$2,$3,$4,$5,'reserve_distribution',$6)
              ON CONFLICT DO NOTHING`, [pt.key, rule.id, pt.weight, pt.exact, pt.cents, per.id]);
          }
          await postLedger(c, entries, { reference_type: 'settlement_period', reference_id: String(per.id) });
          reserveDistributed = reserveBal;
        } // else: no eligible platform-wide viewing → reserve carries forward
      }
      // 2) per-creator statement & move period earnings pending → available (or held if under investigation)
      const totals = (await c.query(`SELECT creator_id, sum(allocated_cents) FILTER (WHERE kind='creator' AND payment_id IN (SELECT id FROM payments WHERE purpose='subscription'))::bigint sub,
          sum(allocated_cents) FILTER (WHERE kind='creator' AND payment_id IN (SELECT id FROM payments WHERE purpose<>'subscription'))::bigint direct,
          sum(allocated_cents) FILTER (WHERE kind='reserve_distribution')::bigint res, sum(allocated_cents) FILTER (WHERE kind='adjustment')::bigint adj
        FROM revenue_allocations WHERE settlement_period_id=$1 AND creator_id IS NOT NULL GROUP BY creator_id`, [per.id])).rows;
      for (const t of totals) {
        const net = Number(t.sub || 0) + Number(t.direct || 0) + Number(t.res || 0) + Number(t.adj || 0);
        const cp = (await c.query('SELECT user_id, status FROM creator_profiles WHERE id=$1', [t.creator_id])).rows[0];
        const flagged = (await c.query(`SELECT 1 FROM fraud_flags WHERE creator_id=$1 AND status='open' AND kind LIKE 'creator_%' LIMIT 1`, [t.creator_id])).rowCount > 0;
        const dest = cp.status === 'suspended' || flagged ? acct.held(t.creator_id) : acct.available(t.creator_id);
        if (net !== 0) await postLedger(c, [
          { account: acct.pending(t.creator_id), creator_id: t.creator_id, amount: -net, entry_type: 'reclass' },
          { account: dest, creator_id: t.creator_id, amount: net, entry_type: 'reclass' },
        ], { reference_type: 'settlement_period', reference_id: String(per.id), memo: dest.endsWith('held') ? 'Held pending investigation' : 'Settled' });
        await c.query(`INSERT INTO creator_statements (creator_id, settlement_period_id, subscription_cents, direct_cents, reserve_cents, adjustment_cents, net_cents) VALUES ($1,$2,$3,$4,$5,$6,$7)
          ON CONFLICT (creator_id, settlement_period_id) DO NOTHING`, [t.creator_id, per.id, t.sub || 0, t.direct || 0, t.res || 0, t.adj || 0, net]);
        await notify(cp.user_id, 'earnings_settled', 'Earnings settled 💰', `${fmt(net)} from ${new Date(per.starts_at).toLocaleString('en', { month: 'long', year: 'numeric' })} is ${dest.endsWith('held') ? 'on hold pending review' : 'now available to withdraw'}.`, '/studio/wallet', c);
      }
      await c.query(`UPDATE settlement_periods SET status='settled', settled_at=now() WHERE id=$1`, [per.id]);
      return { period: per.id, creators: totals.length, reserve_distributed: reserveDistributed };
    }));
  }
  return out;
}

/** Refunds & chargebacks — auditable reversals, including after settlement (PRD §34). */
export async function refundPayment(paymentId, amountCents, { kind = 'refund', reason, actorId } = {}) {
  return tx(async (c) => {
    const p = (await c.query('SELECT * FROM payments WHERE id=$1 FOR UPDATE', [paymentId])).rows[0];
    if (!p || !['succeeded', 'partially_refunded'].includes(p.status)) throw new Error('Payment is not refundable');
    const remaining = Number(p.gross_cents) - Number(p.refunded_cents);
    const amt = Math.min(amountCents || remaining, remaining);
    // reverse proportionally to net share of what was received
    const ratio = amt / Number(p.gross_cents);
    const netRev = Math.round(netOf({ ...p, refunded_cents: 0 }) * ratio);
    const entries = [{ account: 'provider:clearing', amount: netRev, entry_type: kind }];
    const periodId = await periodFor(c, new Date());
    if (!p.allocated_at) {
      entries.push({ account: 'subscription:deferred', amount: -netRev, entry_type: kind });
    } else {
      const allocs = (await c.query(`SELECT creator_id, kind, sum(allocated_cents)::bigint cents FROM revenue_allocations WHERE payment_id=$1 GROUP BY 1,2`, [p.id])).rows;
      const total = allocs.reduce((s, a) => s + Number(a.cents), 0) || 1;
      const parts = splitByWeights(netRev, allocs.map((a) => ({ key: `${a.kind}:${a.creator_id || ''}`, weight: Number(a.cents), a })));
      for (const pt of parts) {
        const a = pt.a;
        if (a.kind === 'platform') entries.push({ account: 'platform:revenue', amount: -pt.cents, entry_type: kind });
        else if (a.kind === 'reserve') entries.push({ account: 'reserve:undistributed', amount: -pt.cents, entry_type: kind });
        else {
          entries.push({ account: acct.pending(a.creator_id), creator_id: a.creator_id, amount: -pt.cents, entry_type: `${kind}_adjustment` });
          await c.query(`INSERT INTO revenue_allocations (payment_id, creator_id, rule_id, exact_amount, allocated_cents, kind, settlement_period_id)
            SELECT $1,$2,rule_id,$3,$3,'adjustment',$4 FROM revenue_allocations WHERE payment_id=$1 LIMIT 1`, [p.id, a.creator_id, -pt.cents, periodId]);
        }
      }
      if (!allocs.length) entries.push({ account: 'platform:revenue', amount: -netRev, entry_type: kind });
      void total;
    }
    await postLedger(c, entries, { reference_type: 'payment', reference_id: p.id, memo: reason || kind, created_by: actorId });
    const newRefunded = Number(p.refunded_cents) + amt;
    const status = kind === 'chargeback' ? 'charged_back' : newRefunded >= Number(p.gross_cents) ? 'refunded' : 'partially_refunded';
    await c.query('UPDATE payments SET refunded_cents=$2, status=$3 WHERE id=$1', [p.id, newRefunded, status]);
    await c.query('INSERT INTO refunds (payment_id, kind, amount_cents, reason, created_by) VALUES ($1,$2,$3,$4,$5)', [p.id, kind, amt, reason || null, actorId || null]);
    if (status !== 'partially_refunded') {
      await c.query('UPDATE entitlements SET revoked_at=now() WHERE source_payment_id=$1 AND revoked_at IS NULL', [p.id]);
      if (p.purpose === 'subscription') await c.query(`UPDATE subscriptions SET status='refunded', updated_at=now() WHERE id=$1`, [p.subscription_id]);
    }
    await notify(p.user_id, 'refund', kind === 'chargeback' ? 'Chargeback recorded' : 'Refund processed', `${fmt(amt)} has been ${kind === 'chargeback' ? 'reversed' : 'refunded'}.`, null, c);
    return { refunded_cents: amt, status };
  });
}
