import { useEffect, useState } from 'react';
import { useParams, useNavigate, useSearchParams, Link } from 'react-router-dom';
import { CreditCard, ShieldCheck, XCircle, CheckCircle2, Loader2 } from 'lucide-react';
import { api, post, money } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { Logo, Spinner, useToast } from '../components/ui.jsx';

export default function Checkout({ returning }) {
  const { id: pid } = useParams();
  const [sp] = useSearchParams();
  const id = pid || sp.get('payment');
  const [p, setP] = useState(null), [busy, setBusy] = useState(false), [state, setState] = useState(returning ? 'confirming' : 'idle');
  const { reload } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  useEffect(() => { api(`/payments/${id}`).then(setP).catch(() => setState('missing')); }, [id]);
  // Returning from a hosted provider page: poll until the signed webhook confirms (handles delayed webhooks)
  useEffect(() => {
    if (state !== 'confirming') return;
    let n = 0;
    const t = setInterval(async () => {
      const x = await api(`/payments/${id}`).catch(() => null);
      if (x) setP(x);
      if (x?.status === 'succeeded') { clearInterval(t); setState('done'); await reload(); }
      else if (x?.status === 'failed') { clearInterval(t); setState('failed'); }
      else if (++n > 40) { clearInterval(t); setState('slow'); }
    }, 1500);
    return () => clearInterval(t);
  }, [state, id, reload]);
  useEffect(() => { if (state === 'done') { const to = p?.metadata?.return_to || '/'; const t = setTimeout(() => nav(to, { replace: true }), 1400); return () => clearTimeout(t); } }, [state, p, nav]);
  const pay = async (outcome) => {
    setBusy(true);
    try { const r = await post(`/payments/sandbox/${id}/complete`, { outcome }); setP((x) => ({ ...x, ...r.payment })); setState(r.payment.status === 'succeeded' ? 'done' : 'failed'); if (r.payment.status === 'succeeded') await reload(); }
    catch (e) { toast(e, 'error'); } finally { setBusy(false); }
  };
  return (
    <div className="min-h-dvh grid place-items-center p-4 bg-[radial-gradient(80%_60%_at_50%_0%,rgba(110,0,255,.25),transparent)]">
      <div className="w-full max-w-md">
        <div className="flex justify-center mb-6"><Logo /></div>
        <div className="card bg-ink-800 p-6">
          {!p && state !== 'missing' ? <div className="py-10 grid place-items-center"><Spinner /></div> : state === 'missing' ? <p className="text-center text-fg-muted">Payment not found.</p> : (
            <>
              <div className="text-sm text-fg-muted">{p.metadata?.label || p.purpose}</div>
              <div className="font-display text-4xl font-bold mt-1">{money(p.amount_minor, p.currency)}</div>
              {state === 'done' ? <div className="mt-6 text-center"><CheckCircle2 size={48} className="text-ok mx-auto" /><h2 className="font-display text-xl font-semibold mt-2">Payment confirmed</h2><p className="text-sm text-fg-muted mt-1">Taking you to your title…</p></div>
                : state === 'failed' ? <div className="mt-6 text-center"><XCircle size={48} className="text-bad mx-auto" /><h2 className="font-display text-xl font-semibold mt-2">Payment failed</h2><p className="text-sm text-fg-muted mt-1">You have not been charged.</p><Link to={p.metadata?.return_to || '/plans'} className="btn btn-ghost mt-4">Back</Link></div>
                  : state === 'confirming' || state === 'slow' ? <div className="mt-6 text-center"><Loader2 size={40} className="animate-spin text-brand mx-auto" /><h2 className="font-semibold mt-3">Confirming your payment…</h2><p className="text-sm text-fg-muted mt-1">{state === 'slow' ? 'This is taking longer than usual. You won’t be charged twice — we’ll notify you as soon as it’s confirmed.' : 'This usually takes a few seconds.'}</p></div>
                    : (
                      <>
                        <div className="mt-5 rounded-xl border border-warn/30 bg-warn/10 text-warn text-xs p-3">Sandbox checkout — no real money moves. In production this step is handled by Paystack, Flutterwave or Stripe and confirmed by a signed webhook.</div>
                        <div className="mt-5 flex flex-col gap-2">
                          <button disabled={busy} onClick={() => pay('success')} className="btn btn-brand h-12">{busy ? <Spinner /> : <CreditCard size={18} />}Pay {money(p.amount_minor, p.currency)} with test card</button>
                          <button disabled={busy} onClick={() => pay('fail')} className="btn btn-ghost">Simulate declined card</button>
                        </div>
                        <p className="text-xs text-fg-dim mt-4 flex items-center gap-1.5"><ShieldCheck size={14} />Card details are handled by the payment provider and never stored by Tazam.</p>
                      </>
                    )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
