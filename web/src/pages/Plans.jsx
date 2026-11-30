import { useState } from 'react';
import { useSearchParams, useNavigate, Link } from 'react-router-dom';
import { Check, Crown, Sparkles } from 'lucide-react';
import { useFetch, useAuth } from '../lib/auth.jsx';
import { post, money } from '../lib/api.js';
import { PageLoader, Spinner, useToast, cx } from '../components/ui.jsx';

export default function Plans() {
  const { user } = useAuth();
  const [sp] = useSearchParams();
  const next = sp.get('next');
  const { data: plans, loading } = useFetch(`/subscription/plans${user?.country ? `?country=${encodeURIComponent(user.country)}` : ''}`, [user?.country]);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const nav = useNavigate();
  if (loading) return <PageLoader />;
  const subscribe = async () => {
    if (!user) return nav(`/register?next=${encodeURIComponent(`/plans${next ? `?next=${encodeURIComponent(next)}` : ''}`)}`);
    setBusy(true);
    try { const r = await post('/subscriptions', { plan_code: 'premium', return_to: next || '/' }, { headers: { 'Idempotency-Key': `sub-${user.id}-${Math.floor(Date.now() / 60000)}` } }); r.checkout_url.startsWith('http') ? (window.location.href = r.checkout_url) : nav(r.checkout_url); }
    catch (e) { toast(e, 'error'); setBusy(false); }
  };
  return (
    <div className="px-4 md:px-8 pt-6 md:pt-12 max-w-5xl mx-auto pb-10">
      <div className="text-center max-w-2xl mx-auto">
        <span className="badge bg-white/10 mb-3"><Sparkles size={12} />One subscription · every creator</span>
        <h1 className="font-display text-3xl md:text-5xl font-bold">Watch everything. <span className="text-gradient">Support creators.</span></h1>
        <p className="text-fg-muted mt-3">75% of your subscription goes to the creators you actually watch — split by your real watch time.</p>
      </div>
      <div className="grid md:grid-cols-2 gap-4 mt-10 max-w-4xl mx-auto">
        {plans.map((p) => {
          const prem = p.code === 'premium';
          const active = prem && user?.premium;
          return (
            <div key={p.code} className={cx('relative rounded-3xl p-6 md:p-8 border', prem && 'order-first md:order-none', prem ? 'border-transparent bg-ink-700 [background:linear-gradient(#1B1B24,#1B1B24)_padding-box,linear-gradient(120deg,#6E00FF,#E81CFF,#FF8A00)_border-box] border-2' : 'border-white/10 bg-ink-800')}>
              {prem && <span className="absolute -top-3 left-6 badge bg-brand text-white px-2.5 py-1"><Crown size={12} />Most popular</span>}
              <h2 className="font-display text-2xl font-semibold">{p.name}</h2>
              <div className="mt-3 flex items-end gap-2">
                <span className="font-display text-4xl font-bold">{p.amount_minor === 0 ? money(0, p.currency) : money(p.amount_minor, p.currency)}</span><span className="text-fg-muted mb-1.5">/ month</span>
                {p.promo_percent_off > 0 && <span className="line-through text-fg-dim mb-1.5">{money(p.original_minor, p.currency)}</span>}
              </div>
              {p.currency !== 'USD' && p.amount_minor > 0 && <div className="text-xs text-fg-dim mt-1">Local pricing for {user.country}. Approx. {money(p.usd_price_cents)} USD.</div>}
              <ul className="mt-6 flex flex-col gap-2.5">{p.features.map((f) => <li key={f} className="flex gap-2.5 text-sm"><Check size={17} className={prem ? 'text-brand-magenta shrink-0' : 'text-ok shrink-0'} />{f}</li>)}</ul>
              <div className="mt-8">
                {!prem ? (user ? <div className="btn btn-ghost w-full pointer-events-none">{user.premium ? 'Included' : 'Your current plan'}</div> : <Link to="/register" className="btn btn-ghost w-full">Create free account</Link>)
                  : active ? <Link to="/profile/subscription" className="btn btn-ghost w-full">You’re Premium · Manage</Link>
                    : <button onClick={subscribe} disabled={busy} className="btn btn-brand w-full h-12 text-[15px]">{busy && <Spinner />}Get Premium</button>}
              </div>
            </div>
          );
        })}
      </div>
      <p className="text-center text-xs text-fg-dim mt-8 max-w-xl mx-auto">Cancel any time from your account — you keep access until the end of the paid period. Exclusive premieres and fan clubs are separate, optional purchases.</p>
    </div>
  );
}
