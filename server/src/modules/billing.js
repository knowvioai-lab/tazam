import { Router } from 'express';
import { z } from 'zod';
import crypto from 'node:crypto';
import { ah, ok, one, many, q, tx, validate, requireAuth, bad, conflict, notFound, forbidden, env, getConfig, isProd } from '../lib/core.js';
import { providers, providerFor } from '../lib/payments.js';
import { confirmPayment, failPayment, refundPayment } from '../lib/revenue.js';
import { premiumActive } from '../lib/finance.js';

const r = Router();
const ref = (prefix) => `${prefix}_${crypto.randomBytes(9).toString('hex')}`;

async function localPrice(planId, country) {
  const plan = await one('SELECT * FROM subscription_plans WHERE id=$1', [planId]);
  const reg = country ? await one('SELECT * FROM regional_prices WHERE plan_id=$1 AND lower(country)=lower($2) AND available', [planId, country]) : null;
  const promo = plan.promo_percent_off && (!plan.promo_ends_at || new Date(plan.promo_ends_at) > new Date()) ? plan.promo_percent_off : 0;
  const base = reg ? { currency: reg.currency, amount_minor: Number(reg.amount_minor), usd_rate: Number(reg.usd_rate) } : { currency: plan.currency, amount_minor: plan.price_cents, usd_rate: 1 };
  const amount = Math.round(base.amount_minor * (100 - promo) / 100);
  return { ...base, amount_minor: amount, original_minor: base.amount_minor, promo_percent_off: promo, gross_cents: Math.round(amount * base.usd_rate), plan };
}

async function convertUsd(cents, country) {
  const reg = country ? await one(`SELECT rp.currency, rp.usd_rate FROM regional_prices rp JOIN subscription_plans p ON p.id=rp.plan_id WHERE p.code='premium' AND lower(rp.country)=lower($1) AND rp.available`, [country]) : null;
  if (!reg) return { currency: 'USD', amount_minor: cents, usd_rate: 1 };
  return { currency: reg.currency, amount_minor: Math.ceil(cents / Number(reg.usd_rate)), usd_rate: Number(reg.usd_rate) };
}

async function startCheckout(req, { purpose, subscription_id = null, target_type = null, target_id = null, creator_id = null, price, label, return_to, extra = {}, client }) {
  const provider = providerFor(req.user.country, price.currency);
  const idem = req.get('Idempotency-Key') || req.body?.idempotency_key || null;
  if (idem) {
    const ex = await one('SELECT * FROM payments WHERE user_id=$1 AND idempotency_key=$2', [req.user.id, idem]);
    if (ex) return ex;
  }
  const run = client ? client.query.bind(client) : q;
  const p = (await run(`INSERT INTO payments (user_id, purpose, subscription_id, target_type, target_id, creator_id, provider, provider_reference, idempotency_key, currency, amount_minor, usd_rate, gross_cents, metadata)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
    [req.user.id, purpose, subscription_id, target_type, target_id, creator_id, provider.name, ref('tz'), idem, price.currency, price.amount_minor, price.usd_rate,
      price.gross_cents ?? Math.round(price.amount_minor * price.usd_rate), { label, return_to, ...extra }])).rows[0];
  const base = env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`;
  const co = await provider.createCheckout({ payment: p, user: req.user, callbackUrl: `${base}/payment/return?payment=${p.id}` });
  await run('UPDATE payments SET checkout_url=$2 WHERE id=$1', [p.id, co.checkout_url]);
  return { ...p, checkout_url: co.checkout_url };
}
const checkoutView = (p) => ({ payment_id: p.id, checkout_url: p.checkout_url, status: p.status, amount_minor: p.amount_minor, currency: p.currency, provider: p.provider });

// ─── Plans ───
r.get('/subscription/plans', ah(async (req, res) => {
  const country = req.query.country;
  const plans = await many('SELECT * FROM subscription_plans WHERE active ORDER BY price_cents');
  ok(res, await Promise.all(plans.map(async (p) => {
    const lp = await localPrice(p.id, country);
    return { id: p.id, code: p.code, name: p.name, interval_days: p.interval_days, features: p.features, currency: lp.currency, amount_minor: lp.amount_minor,
      original_minor: lp.original_minor, promo_percent_off: lp.promo_percent_off, usd_price_cents: p.price_cents };
  })));
}));

// ─── Subscriptions (PRD §16) ───
r.post('/subscriptions', ...requireAuth, ah(async (req, res) => {
  const d = validate(z.object({ plan_code: z.string().default('premium'), return_to: z.string().max(300).optional() }), req.body);
  const plan = await one('SELECT * FROM subscription_plans WHERE code=$1 AND active', [d.plan_code]);
  if (!plan || plan.price_cents === 0) throw bad('Choose a paid plan');
  if (await premiumActive(req.user.id)) {
    const s = await one(`SELECT * FROM subscriptions WHERE user_id=$1 AND status IN ('active','cancelled') ORDER BY created_at DESC LIMIT 1`, [req.user.id]);
    if (s && s.status !== 'grace_period') throw conflict('You already have an active Premium subscription.');
  }
  const price = await localPrice(plan.id, req.user.country);
  // Reuse a pending/grace subscription rather than creating duplicates
  let sub = await one(`SELECT * FROM subscriptions WHERE user_id=$1 AND status IN ('pending','grace_period','past_due') ORDER BY created_at DESC LIMIT 1`, [req.user.id]);
  if (!sub) sub = await one(`INSERT INTO subscriptions (user_id, plan_id, status) VALUES ($1,$2,'pending') RETURNING *`, [req.user.id, plan.id]);
  const pay = await startCheckout(req, { purpose: 'subscription', subscription_id: sub.id, price, label: `${plan.name} subscription`, return_to: d.return_to, extra: { renewal: sub.status !== 'pending' } });
  ok(res, checkoutView(pay));
}));
r.get('/subscriptions/current', ...requireAuth, ah(async (req, res) => {
  const s = await one(`SELECT s.*, p.name plan_name, p.code plan_code FROM subscriptions s JOIN subscription_plans p ON p.id=s.plan_id WHERE s.user_id=$1 AND s.status <> 'pending' ORDER BY s.created_at DESC LIMIT 1`, [req.user.id]);
  const pending = await one(`SELECT id, status, created_at FROM payments WHERE user_id=$1 AND purpose='subscription' AND status='pending' AND created_at > now() - interval '1 hour' ORDER BY created_at DESC LIMIT 1`, [req.user.id]);
  ok(res, { subscription: s, premium: await premiumActive(req.user.id), pending_payment: pending });
}));
r.post('/subscriptions/cancel', ...requireAuth, ah(async (req, res) => {
  const s = await one(`UPDATE subscriptions SET cancel_at_period_end=true, status='cancelled', updated_at=now() WHERE id=(SELECT id FROM subscriptions WHERE user_id=$1 AND status IN ('active','grace_period','past_due') ORDER BY created_at DESC LIMIT 1) RETURNING *`, [req.user.id]);
  if (!s) throw notFound('No active subscription');
  await q(`INSERT INTO notifications (user_id,type,title,body) VALUES ($1,'subscription','Auto-renewal turned off',$2)`, [req.user.id, `You keep Premium until ${new Date(s.period_end).toDateString()}.`]);
  ok(res, s);
}));
r.post('/subscriptions/resume', ...requireAuth, ah(async (req, res) => {
  const s = await one(`UPDATE subscriptions SET cancel_at_period_end=false, status='active', updated_at=now() WHERE user_id=$1 AND status='cancelled' AND period_end > now() RETURNING *`, [req.user.id]);
  if (!s) throw notFound('Nothing to resume');
  ok(res, s);
}));

// ─── Exclusive premieres, rentals, fan clubs, tips (PRD §5.4–5.6) ───
r.post('/purchases', ...requireAuth, ah(async (req, res) => {
  const d = validate(z.object({ target_type: z.enum(['production', 'episode']), target_id: z.string().uuid(), mode: z.enum(['purchase', 'rental']).default('purchase'), return_to: z.string().optional() }), req.body);
  const item = d.target_type === 'production'
    ? await one(`SELECT p.id, p.title, p.access_type, p.price_cents, p.rental_hours, p.status, p.creator_id, p.slug FROM productions p WHERE p.id=$1`, [d.target_id])
    : await one(`SELECT e.id, e.title, e.access_type, e.price_cents, 48 rental_hours, e.status, p.creator_id, p.slug FROM episodes e JOIN productions p ON p.id=e.production_id WHERE e.id=$1`, [d.target_id]);
  if (!item || item.access_type !== 'exclusive' || !['published', 'scheduled', 'approved'].includes(item.status)) throw bad('This title is not available for purchase');
  const cfg = await getConfig();
  if (!item.price_cents || item.price_cents > cfg.max_exclusive_price_cents) throw bad('Invalid price configuration');
  const owned = await one(`SELECT 1 FROM entitlements WHERE user_id=$1 AND scope_type=$2 AND scope_id=$3 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())`, [req.user.id, d.target_type, d.target_id]);
  if (owned) throw conflict('You already have access to this title');
  const mode = d.mode === 'rental' && item.rental_hours ? 'rental' : 'purchase';
  const price = await convertUsd(item.price_cents, req.user.country);
  const pay = await startCheckout(req, { purpose: mode === 'rental' ? 'premiere_rental' : 'premiere_purchase', target_type: d.target_type, target_id: item.id, creator_id: item.creator_id,
    price: { ...price, gross_cents: item.price_cents }, label: `${mode === 'rental' ? 'Rent' : 'Buy'}: ${item.title}`, return_to: d.return_to, extra: { rental_hours: item.rental_hours } });
  ok(res, { ...checkoutView(pay), terms: mode === 'rental' ? `Rental: access for ${item.rental_hours} hours from purchase.` : 'Purchase: watch any time while the title remains on Tazam.' });
}));
r.post('/fanclubs/:creatorId/join', ...requireAuth, ah(async (req, res) => {
  const c = await one(`SELECT id, display_name, fanclub_price_cents, user_id FROM creator_profiles WHERE id=$1 AND status='approved' AND monetization_enabled`, [req.params.creatorId]);
  if (!c || !c.fanclub_price_cents) throw bad('This creator does not have a fan club yet');
  if (c.user_id === req.user.id) throw bad('You cannot join your own fan club');
  const price = await convertUsd(c.fanclub_price_cents, req.user.country);
  const pay = await startCheckout(req, { purpose: 'fanclub', creator_id: c.id, price: { ...price, gross_cents: c.fanclub_price_cents }, label: `${c.display_name} Fan Club (30 days)`, return_to: req.body?.return_to });
  ok(res, checkoutView(pay));
}));
r.post('/tips', ...requireAuth, ah(async (req, res) => {
  const d = validate(z.object({ creator_id: z.string().uuid(), amount_cents: z.number().int().min(100).max(10000), return_to: z.string().optional() }), req.body);
  const c = await one(`SELECT id, display_name, user_id FROM creator_profiles WHERE id=$1 AND status='approved' AND monetization_enabled`, [d.creator_id]);
  if (!c) throw bad('This creator cannot receive tips yet');
  if (c.user_id === req.user.id) throw bad('You cannot tip yourself');
  const price = await convertUsd(d.amount_cents, req.user.country);
  const pay = await startCheckout(req, { purpose: 'tip', creator_id: c.id, price: { ...price, gross_cents: d.amount_cents }, label: `Tip for ${c.display_name}`, return_to: d.return_to });
  ok(res, checkoutView(pay));
}));

// ─── Payment status & history ───
r.get('/payments/history', ...requireAuth, ah(async (req, res) => {
  ok(res, await many(`SELECT id, purpose, provider, currency, amount_minor, gross_cents, refunded_cents, status, period_start, period_end, created_at, confirmed_at, metadata->>'label' label
    FROM payments WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100`, [req.user.id]));
}));
r.get('/payments/:id', ...requireAuth, ah(async (req, res) => {
  const p = await one(`SELECT id, purpose, status, currency, amount_minor, provider, checkout_url, metadata, created_at, confirmed_at FROM payments WHERE id=$1 AND user_id=$2`, [req.params.id, req.user.id]);
  if (!p) throw notFound();
  ok(res, p);
}));

// ─── Sandbox checkout (development & demos only): simulates a provider calling our signed webhook ───
r.post('/payments/sandbox/:id/complete', ...requireAuth, ah(async (req, res) => {
  if (isProd && process.env.ALLOW_SANDBOX_PAYMENTS !== 'true') throw forbidden('Sandbox payments are disabled');
  const p = await one('SELECT * FROM payments WHERE id=$1 AND user_id=$2', [req.params.id, req.user.id]);
  if (!p || p.provider !== 'sandbox') throw notFound();
  const outcome = req.body?.outcome === 'fail' ? 'failed' : 'success';
  const body = JSON.stringify({ id: `evt_${crypto.randomBytes(8).toString('hex')}`, type: outcome, reference: p.provider_reference, amount_minor: Number(p.amount_minor) });
  const result = await handleWebhook('sandbox', { headers: { 'x-sandbox-signature': providers.sandbox.sign(body) }, rawBody: body, body: JSON.parse(body) });
  ok(res, { ...result, payment: await one('SELECT id, status, metadata FROM payments WHERE id=$1', [p.id]) });
}));

// ─── Webhooks: signature-verified, idempotent (PRD §30.6) ───
export async function handleWebhook(providerName, req) {
  const provider = providers[providerName];
  if (!provider) return { status: 404, error: 'unknown provider' };
  if (!provider.verifyWebhook(req)) return { status: 401, error: 'invalid signature' };
  const ev = provider.parseWebhook(req.body);
  const ins = await q(`INSERT INTO webhook_events (provider, event_reference, payload) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id`, [providerName, ev.event_reference, req.body]);
  if (!ins.rowCount) return { status: 200, duplicate: true };
  const evId = ins.rows[0].id;
  try {
    const pay = ev.payment_id ? await one('SELECT * FROM payments WHERE id=$1', [ev.payment_id]) : await one('SELECT * FROM payments WHERE provider=$1 AND provider_reference=$2', [providerName, ev.reference]);
    if (!pay && ev.type !== 'ignore') throw new Error('Payment not found for event');
    let out = { processed: ev.type };
    if (ev.type === 'success') out = { ...out, ...(await confirmPayment(pay.id, { amount_minor: ev.amount_minor, fee_minor: ev.fee_minor, authorization: ev.authorization })) };
    else if (ev.type === 'failed') await failPayment(pay.id, 'Your bank declined the payment');
    else if (ev.type === 'refund' || ev.type === 'chargeback') out.refund = await refundPayment(pay.id, ev.amount_minor ? Math.round(ev.amount_minor * Number(pay.usd_rate)) : null, { kind: ev.type, reason: `Provider ${ev.type}` });
    await q(`UPDATE webhook_events SET processing_status='processed' WHERE id=$1`, [evId]);
    return { status: 200, ...out, payment: undefined };
  } catch (e) {
    await q(`UPDATE webhook_events SET processing_status='failed', error=$2 WHERE id=$1`, [evId, e.message]);
    console.error('[webhook]', providerName, e.message);
    return { status: 500, error: e.message };
  }
}
export const webhooks = Router();
webhooks.post('/payments/:provider', ah(async (req, res) => {
  const out = await handleWebhook(req.params.provider, req);
  res.status(out.status).json({ received: out.status === 200, ...(out.error ? { error: out.error } : {}) });
}));
webhooks.post('/payouts/:provider', ah(async (req, res) => {
  const provider = providers[req.params.provider];
  if (!provider || !provider.verifyWebhook(req)) return res.status(401).json({ received: false });
  const { settleWithdrawalFromProvider } = await import('./wallet.js');
  await settleWithdrawalFromProvider(req.params.provider, req.body);
  res.json({ received: true });
}));

export default r;
