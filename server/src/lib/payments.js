import crypto from 'node:crypto';
import { env } from './core.js';

/**
 * Payment provider abstraction (PRD §16.4). Each adapter implements:
 *   createCheckout({ payment, user, callbackUrl }) -> { checkout_url, provider_reference }
 *   verifyWebhook(req) -> boolean
 *   parseWebhook(body) -> { event_reference, type: 'success'|'failed'|'refund'|'chargeback'|'ignore', reference, amount_minor, fee_minor, raw }
 *   chargeRenewal?(subscription, payment) -> { status: 'succeeded'|'failed' }
 *   payout?(withdrawal, account) -> { status, provider_reference }
 */
const sandbox = {
  name: 'sandbox',
  async createCheckout({ payment }) {
    return { checkout_url: `/checkout/sandbox/${payment.id}`, provider_reference: payment.provider_reference };
  },
  sign(body) { return crypto.createHmac('sha256', env.SANDBOX_WEBHOOK_SECRET).update(body).digest('hex'); },
  verifyWebhook(req) {
    const sig = req.headers['x-sandbox-signature'];
    if (!sig || !req.rawBody) return false;
    const exp = this.sign(req.rawBody);
    return sig.length === exp.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(exp));
  },
  parseWebhook(b) {
    return { event_reference: b.id, type: b.type, reference: b.reference, amount_minor: b.amount_minor, fee_minor: b.fee_minor, raw: b };
  },
  async chargeRenewal() { return { status: process.env.SANDBOX_FAIL_RENEWALS === 'true' ? 'failed' : 'succeeded' }; },
  async payout(w) { return { status: 'paid', provider_reference: `sbx_po_${w.id.slice(0, 8)}` }; },
};

const paystack = {
  name: 'paystack',
  async createCheckout({ payment, user, callbackUrl }) {
    const r = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST', headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: user.email, amount: payment.amount_minor, currency: payment.currency, reference: payment.provider_reference, callback_url: callbackUrl, metadata: { payment_id: payment.id } }),
    });
    const j = await r.json();
    if (!j.status) throw new Error(j.message || 'Paystack initialisation failed');
    return { checkout_url: j.data.authorization_url, provider_reference: payment.provider_reference };
  },
  verifyWebhook(req) {
    const h = crypto.createHmac('sha512', process.env.PAYSTACK_SECRET_KEY || '').update(req.rawBody || '').digest('hex');
    return h === req.headers['x-paystack-signature'];
  },
  parseWebhook(b) {
    const d = b.data || {};
    const map = { 'charge.success': 'success', 'charge.failed': 'failed', 'refund.processed': 'refund', 'charge.dispute.create': 'chargeback' };
    return { event_reference: `${b.event}:${d.id || d.reference}`, type: map[b.event] || 'ignore', reference: d.reference || d.transaction_reference,
      amount_minor: d.amount, fee_minor: d.fees, authorization: d.authorization?.reusable ? d.authorization.authorization_code : null, raw: b };
  },
  async chargeRenewal(sub, payment, user) {
    if (!sub.provider_authorization) return { status: 'failed' };
    const r = await fetch('https://api.paystack.co/transaction/charge_authorization', {
      method: 'POST', headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: user.email, amount: payment.amount_minor, currency: payment.currency, authorization_code: sub.provider_authorization, reference: payment.provider_reference }),
    });
    const j = await r.json();
    return { status: j.data?.status === 'success' ? 'pending_webhook' : 'failed' };
  },
};

const stripe = {
  name: 'stripe',
  async createCheckout({ payment, user, callbackUrl }) {
    const f = new URLSearchParams({
      mode: 'payment', success_url: callbackUrl, cancel_url: callbackUrl, client_reference_id: payment.id, customer_email: user.email,
      'line_items[0][quantity]': '1', 'line_items[0][price_data][currency]': payment.currency.toLowerCase(),
      'line_items[0][price_data][unit_amount]': String(payment.amount_minor), 'line_items[0][price_data][product_data][name]': payment.metadata?.label || 'Tazam',
      'metadata[payment_id]': payment.id,
    });
    const r = await fetch('https://api.stripe.com/v1/checkout/sessions', { method: 'POST', headers: { Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}` }, body: f });
    const j = await r.json();
    if (j.error) throw new Error(j.error.message);
    return { checkout_url: j.url, provider_reference: payment.provider_reference };
  },
  verifyWebhook(req) {
    const sig = String(req.headers['stripe-signature'] || '');
    const parts = Object.fromEntries(sig.split(',').map((p) => p.split('=')));
    if (!parts.t || !parts.v1) return false;
    if (Math.abs(Date.now() / 1000 - Number(parts.t)) > 300) return false;
    const exp = crypto.createHmac('sha256', process.env.STRIPE_WEBHOOK_SECRET || '').update(`${parts.t}.${req.rawBody}`).digest('hex');
    return exp === parts.v1;
  },
  parseWebhook(b) {
    const o = b.data?.object || {};
    const map = { 'checkout.session.completed': 'success', 'checkout.session.async_payment_failed': 'failed', 'charge.refunded': 'refund', 'charge.dispute.created': 'chargeback' };
    return { event_reference: b.id, type: map[b.type] || 'ignore', payment_id: o.metadata?.payment_id || o.client_reference_id, amount_minor: o.amount_total ?? o.amount, raw: b };
  },
};

const flutterwave = {
  name: 'flutterwave',
  async createCheckout({ payment, user, callbackUrl }) {
    const r = await fetch('https://api.flutterwave.com/v3/payments', {
      method: 'POST', headers: { Authorization: `Bearer ${process.env.FLW_SECRET_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tx_ref: payment.provider_reference, amount: payment.amount_minor / 100, currency: payment.currency, redirect_url: callbackUrl,
        customer: { email: user.email, name: user.full_name, phonenumber: user.phone }, meta: { payment_id: payment.id } }),
    });
    const j = await r.json();
    if (j.status !== 'success') throw new Error(j.message || 'Flutterwave initialisation failed');
    return { checkout_url: j.data.link, provider_reference: payment.provider_reference };
  },
  verifyWebhook(req) { return !!process.env.FLW_SECRET_HASH && req.headers['verif-hash'] === process.env.FLW_SECRET_HASH; },
  parseWebhook(b) {
    const d = b.data || {};
    const type = b.event === 'charge.completed' ? (d.status === 'successful' ? 'success' : 'failed') : 'ignore';
    return { event_reference: `${b.event}:${d.id}`, type, reference: d.tx_ref, amount_minor: Math.round((d.amount || 0) * 100), fee_minor: Math.round((d.app_fee || 0) * 100), raw: b };
  },
};

export const providers = { sandbox, paystack, stripe, flutterwave };
export function providerFor(country, currency) {
  const forced = env.PAYMENT_PROVIDER;
  if (forced && forced !== 'auto') return providers[forced] || sandbox;
  // auto routing: African currencies via Paystack/Flutterwave, everything else via Stripe
  if (['NGN', 'GHS', 'ZAR', 'KES'].includes(currency)) return process.env.PAYSTACK_SECRET_KEY ? paystack : process.env.FLW_SECRET_KEY ? flutterwave : sandbox;
  return process.env.STRIPE_SECRET_KEY ? stripe : sandbox;
}
