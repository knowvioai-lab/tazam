import crypto from 'node:crypto';
import { one, many, pool } from './core.js';

/**
 * Append a balanced double-entry transaction group to the immutable ledger.
 * entries: [{ account, amount, creator_id?, entry_type, reference_type?, reference_id?, rule_version?, memo? }]
 */
export async function postLedger(client, entries, meta = {}) {
  const sum = entries.reduce((s, e) => s + Number(e.amount), 0);
  if (sum !== 0) throw new Error(`Ledger group not balanced (sum=${sum})`);
  const gid = crypto.randomUUID();
  for (const e of entries) {
    if (!Number.isInteger(e.amount)) throw new Error('Ledger amounts must be integer cents');
    if (e.amount === 0) continue;
    await client.query(
      `INSERT INTO financial_ledger (transaction_group_id, account, creator_id, amount_cents, entry_type, reference_type, reference_id, rule_version, memo, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [gid, e.account, e.creator_id || null, e.amount, e.entry_type, e.reference_type || meta.reference_type || null,
        e.reference_id || meta.reference_id || null, e.rule_version || meta.rule_version || null, e.memo || meta.memo || null, meta.created_by || null]);
  }
  return gid;
}

export const acct = {
  pending: (c) => `creator:${c}:pending`,
  available: (c) => `creator:${c}:available`,
  reserved: (c) => `creator:${c}:reserved`,
  held: (c) => `creator:${c}:held`,
};

export async function walletOf(creatorId, client = pool) {
  const rows = (await client.query(
    `SELECT split_part(account, ':', 3) bucket, sum(amount_cents)::bigint total FROM financial_ledger
     WHERE creator_id=$1 AND account LIKE 'creator:%' GROUP BY 1`, [creatorId])).rows;
  const b = Object.fromEntries(rows.map((r) => [r.bucket, Number(r.total)]));
  const lifetime = await one(`SELECT coalesce(sum(amount_cents),0)::bigint v FROM financial_ledger WHERE creator_id=$1 AND account LIKE 'creator:%:pending' AND amount_cents>0 AND entry_type <> 'reclass'`, [creatorId]);
  const paid = await one(`SELECT coalesce(sum(amount_cents),0)::bigint v FROM financial_ledger WHERE creator_id=$1 AND account='payouts:sent'`, [creatorId]);
  return {
    pending_cents: b.pending || 0,
    available_cents: b.available || 0,
    reserved_cents: b.reserved || 0,
    held_cents: b.held || 0,
    lifetime_cents: Number(lifetime.v),
    paid_out_cents: Number(paid.v),
    currency: 'USD',
  };
}

export async function activeRule(type, client = pool) {
  const r = (await client.query(`SELECT * FROM revenue_share_rules WHERE revenue_type=$1 AND effective_at<=now() ORDER BY version DESC LIMIT 1`, [type])).rows[0];
  if (!r) throw new Error(`No revenue rule for ${type}`);
  return r;
}

/**
 * Deterministic largest-remainder split of `totalCents` by integer weights.
 * Ties broken by key (stable string compare) so results are reproducible.
 */
export function splitByWeights(totalCents, weights /* [{key, weight}] */) {
  const W = weights.reduce((s, w) => s + w.weight, 0);
  if (W <= 0 || totalCents <= 0) return weights.map((w) => ({ ...w, cents: 0, exact: 0 }));
  const out = weights.map((w) => {
    const exact = (totalCents * w.weight) / W;
    return { ...w, exact, cents: Math.floor(exact), rem: exact - Math.floor(exact) };
  });
  let left = totalCents - out.reduce((s, o) => s + o.cents, 0);
  [...out].sort((a, b) => b.rem - a.rem || String(a.key).localeCompare(String(b.key))).forEach((o) => { if (left > 0) { o.cents++; left--; } });
  return out.map(({ rem, ...o }) => o);
}

export const bpsOf = (cents, bps) => Math.floor((cents * bps) / 10000);
export const netOf = (p) => Number(p.gross_cents) - Number(p.tax_cents) - Number(p.fee_cents) - Number(p.refunded_cents || 0);

// Entitlements ─────────────────────────────────────────
export async function premiumActive(userId) {
  if (!userId) return false;
  const s = await one(`SELECT 1 FROM entitlements WHERE user_id=$1 AND scope_type='premium' AND revoked_at IS NULL
                       AND starts_at<=now() AND (expires_at IS NULL OR expires_at>now()) LIMIT 1`, [userId]);
  return !!s;
}
export async function hasScopeEntitlement(userId, scopeType, scopeId) {
  if (!userId) return false;
  return !!(await one(`SELECT 1 FROM entitlements WHERE user_id=$1 AND scope_type=$2 AND scope_id=$3 AND revoked_at IS NULL
                       AND starts_at<=now() AND (expires_at IS NULL OR expires_at>now()) LIMIT 1`, [userId, scopeType, scopeId]));
}

/**
 * Backend entitlement check (PRD §16.2). item = { kind:'movie'|'episode'|'clip'|'trailer', access_type, production_id, episode_id, creator_id, owner_user_id, release_date, status, age_rating, price_cents }
 */
export async function checkAccess(user, item) {
  const { ageOf, AGE_MIN, hasRole } = await import('./core.js');
  const staff = hasRole(user, 'admin', 'moderator');
  // Removed titles stay watchable for people who already bought them (PRD §34 — existing purchase obligations)
  if (!staff && user && ['unpublished', 'archived'].includes(item.status) && item.access_type === 'exclusive') {
    const scope = item.kind === 'episode' ? ['episode', item.episode_id] : ['production', item.production_id];
    if (await hasScopeEntitlement(user.id, ...scope)) return { allowed: true, entitlement: 'purchase' };
  }
  if (!staff && item.status !== 'published' && !(user && item.owner_user_id === user.id)) return { allowed: false, reason: 'unavailable', message: 'This title is not available.' };
  if (!staff && !(user && item.owner_user_id === user.id) && item.release_date && new Date(item.release_date) > new Date())
    return { allowed: false, reason: 'not_released', message: 'This title has not been released yet.', release_date: item.release_date };
  const min = AGE_MIN[item.age_rating] || 0;
  if (min >= 16 && !user) return { allowed: false, reason: 'login_required', message: 'Sign in to confirm your age for this title.' };
  if (user && ageOf(user.date_of_birth) < min) return { allowed: false, reason: 'age_restricted', message: `This title is rated ${item.age_rating}.` };
  if (item.kind === 'trailer' || item.kind === 'clip') return { allowed: true, entitlement: 'free' };
  const owner = user && item.owner_user_id === user.id;
  if (owner || staff) return { allowed: true, entitlement: owner ? 'owner' : 'staff' };
  switch (item.access_type) {
    case 'free': return { allowed: true, entitlement: 'free' };
    case 'premium':
      if (!user) return { allowed: false, reason: 'login_required', required: 'premium', message: 'Sign in and subscribe to Premium to watch.' };
      if (await premiumActive(user.id)) return { allowed: true, entitlement: 'premium' };
      return { allowed: false, reason: 'subscription_required', required: 'premium', message: 'Premium subscription required.' };
    case 'exclusive': {
      if (!user) return { allowed: false, reason: 'login_required', required: 'exclusive', price_cents: item.price_cents, message: 'Sign in to unlock this exclusive premiere.' };
      const scope = item.kind === 'episode' ? ['episode', item.episode_id] : ['production', item.production_id];
      if (await hasScopeEntitlement(user.id, ...scope)) return { allowed: true, entitlement: 'purchase' };
      return { allowed: false, reason: 'purchase_required', required: 'exclusive', price_cents: item.price_cents, message: 'Exclusive premiere — purchase or rent to watch. Premium does not include exclusives.' };
    }
    case 'fanclub':
      if (!user) return { allowed: false, reason: 'login_required', required: 'fanclub', message: 'Sign in and join the fan club to watch.' };
      if (await hasScopeEntitlement(user.id, 'fanclub', item.creator_id)) return { allowed: true, entitlement: 'fanclub' };
      return { allowed: false, reason: 'fanclub_required', required: 'fanclub', creator_id: item.creator_id, message: 'Fan club members only.' };
  }
  return { allowed: false, reason: 'unavailable' };
}
