import { one, tx, getConfig, notify, bad, conflict, forbidden, audit } from '../lib/core.js';
import { postLedger, acct, walletOf } from '../lib/finance.js';
import { providers } from '../lib/payments.js';

const fmt = (c) => `$${(c / 100).toFixed(2)}`;

/** PRD §22.3 — validate, reserve funds atomically (prevents duplicate withdrawals). */
export async function requestWithdrawal(req, creator, { amount_cents, payout_account_id, idempotency_key }) {
  const cfg = await getConfig();
  if (creator.status !== 'approved') throw forbidden('Your creator account must be approved to withdraw');
  if (!creator.monetization_enabled || !creator.agreement_accepted_at) throw forbidden('Complete monetization setup and accept the creator agreement first');
  if (!creator.verified) throw forbidden('Identity verification is required before withdrawals');
  if (amount_cents < cfg.min_withdrawal_cents) throw bad(`Minimum withdrawal is ${fmt(cfg.min_withdrawal_cents)}`);
  return tx(async (c) => {
    // serialize withdrawals per creator
    await c.query('SELECT id FROM creator_profiles WHERE id=$1 FOR UPDATE', [creator.id]);
    if (idempotency_key) {
      const ex = (await c.query('SELECT * FROM withdrawals WHERE creator_id=$1 AND idempotency_key=$2', [creator.id, idempotency_key])).rows[0];
      if (ex) return ex;
    }
    const acc = (await c.query(`SELECT * FROM payout_accounts WHERE creator_id=$1 AND verification_status='verified' AND ($2::uuid IS NULL OR id=$2) ORDER BY is_default DESC LIMIT 1`, [creator.id, payout_account_id || null])).rows[0];
    if (!acc) throw bad('Add a verified payout account first');
    const w = await walletOf(creator.id, c);
    if (w.available_cents < amount_cents) throw bad(`Insufficient available balance (${fmt(w.available_cents)} available)`);
    const wd = (await c.query(`INSERT INTO withdrawals (creator_id, payout_account_id, amount_cents, idempotency_key, status) VALUES ($1,$2,$3,$4,'pending') RETURNING *`,
      [creator.id, acc.id, amount_cents, idempotency_key || null])).rows[0];
    await postLedger(c, [
      { account: acct.available(creator.id), creator_id: creator.id, amount: -amount_cents, entry_type: 'withdrawal_reserve' },
      { account: acct.reserved(creator.id), creator_id: creator.id, amount: amount_cents, entry_type: 'withdrawal_reserve' },
    ], { reference_type: 'withdrawal', reference_id: wd.id });
    await audit(req, 'withdrawal.request', 'withdrawal', wd.id, { amount_cents }, c);
    return wd;
  });
}

async function release(c, w, status, reason, req) {
  await postLedger(c, [
    { account: acct.reserved(w.creator_id), creator_id: w.creator_id, amount: -Number(w.amount_cents), entry_type: 'withdrawal_release' },
    { account: acct.available(w.creator_id), creator_id: w.creator_id, amount: Number(w.amount_cents), entry_type: 'withdrawal_release' },
  ], { reference_type: 'withdrawal', reference_id: w.id, created_by: req?.user?.id });
  await c.query(`UPDATE withdrawals SET status=$2, reason=$3, reviewed_by=coalesce($4, reviewed_by), updated_at=now() WHERE id=$1`, [w.id, status, reason, req?.user?.id || null]);
}

/** Finance admin transitions. Large payouts (>$1,000) require a second approver (PRD §26.3). */
export async function transitionWithdrawal(req, id, action, reason) {
  return tx(async (c) => {
    const w = (await c.query('SELECT * FROM withdrawals WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!w) throw bad('Withdrawal not found');
    const cu = (await c.query('SELECT user_id FROM creator_profiles WHERE id=$1', [w.creator_id])).rows[0];
    const allowed = { review: ['pending'], approve: ['pending', 'under_review'], reject: ['pending', 'under_review', 'approved'], process: ['approved'], fail: ['processing', 'approved'], mark_paid: ['processing'] };
    if (!allowed[action]?.includes(w.status)) throw conflict(`Cannot ${action} a withdrawal that is ${w.status}`);
    if (action === 'review') await c.query(`UPDATE withdrawals SET status='under_review', reviewed_by=$2, updated_at=now() WHERE id=$1`, [id, req.user.id]);
    if (action === 'approve') {
      if (Number(w.amount_cents) > 100000) {
        if (!w.reviewed_by) { await c.query(`UPDATE withdrawals SET status='under_review', reviewed_by=$2, updated_at=now() WHERE id=$1`, [id, req.user.id]); return { ...w, status: 'under_review', note: 'First approval recorded. A second finance administrator must approve.' }; }
        if (w.reviewed_by === req.user.id) throw forbidden('A different administrator must give the second approval');
        await c.query(`UPDATE withdrawals SET second_approver=$2 WHERE id=$1`, [id, req.user.id]);
      }
      await c.query(`UPDATE withdrawals SET status='approved', reviewed_by=coalesce(reviewed_by,$2), updated_at=now() WHERE id=$1`, [id, req.user.id]);
    }
    if (action === 'reject') { await release(c, w, 'rejected', reason || 'Rejected by finance', req); await notify(cu.user_id, 'withdrawal', 'Withdrawal rejected', `${fmt(w.amount_cents)} was returned to your available balance. ${reason || ''}`, '/studio/wallet', c); }
    if (action === 'fail') { await release(c, w, 'failed', reason || 'Payout failed', req); await notify(cu.user_id, 'withdrawal', 'Withdrawal failed', `${fmt(w.amount_cents)} was returned to your available balance.`, '/studio/wallet', c); }
    if (action === 'process') {
      const acc = (await c.query('SELECT * FROM payout_accounts WHERE id=$1', [w.payout_account_id])).rows[0];
      const provider = providers[process.env.PAYOUT_PROVIDER || 'sandbox'];
      await c.query(`UPDATE withdrawals SET status='processing', updated_at=now() WHERE id=$1`, [id]);
      const out = provider.payout ? await provider.payout(w, acc) : { status: 'processing' };
      if (out.status === 'paid') await markPaid(c, { ...w, status: 'processing' }, out.provider_reference, cu.user_id);
      else await c.query('UPDATE withdrawals SET provider_reference=$2 WHERE id=$1', [id, out.provider_reference || null]);
    }
    if (action === 'mark_paid') await markPaid(c, w, reason || null, cu.user_id);
    await audit(req, `withdrawal.${action}`, 'withdrawal', id, { reason, amount_cents: w.amount_cents }, c);
    return (await c.query('SELECT * FROM withdrawals WHERE id=$1', [id])).rows[0];
  });
}

async function markPaid(c, w, providerRef, userId) {
  await postLedger(c, [
    { account: acct.reserved(w.creator_id), creator_id: w.creator_id, amount: -Number(w.amount_cents), entry_type: 'payout' },
    { account: 'payouts:sent', creator_id: w.creator_id, amount: Number(w.amount_cents), entry_type: 'payout' },
  ], { reference_type: 'withdrawal', reference_id: w.id });
  await c.query(`UPDATE withdrawals SET status='paid', provider_reference=coalesce($2, provider_reference), updated_at=now() WHERE id=$1`, [w.id, providerRef]);
  await notify(userId, 'withdrawal', 'Withdrawal completed ✅', `${fmt(w.amount_cents)} has been sent to your payout account. Receipt: ${w.id.slice(0, 8).toUpperCase()}`, '/studio/wallet', c);
}

export async function settleWithdrawalFromProvider(provider, body) {
  const ref = body?.data?.reference || body?.reference;
  const success = /success|paid|completed/i.test(body?.data?.status || body?.status || '');
  const w = await one('SELECT * FROM withdrawals WHERE provider_reference=$1', [ref]);
  if (!w || w.status !== 'processing') return;
  await tx(async (c) => {
    const cu = (await c.query('SELECT user_id FROM creator_profiles WHERE id=$1', [w.creator_id])).rows[0];
    if (success) await markPaid(c, w, ref, cu.user_id); else await release(c, w, 'failed', `Provider (${provider}) reported failure`);
  });
}
