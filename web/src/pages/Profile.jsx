import { useState } from 'react';
import { Routes, Route, Link, useNavigate } from 'react-router-dom';
import { Crown, CreditCard, Settings, Bell, Shield, Lock, LifeBuoy, LogOut, ChevronRight, LayoutDashboard, Download, Trash2, Monitor, ChevronLeft, Flag } from 'lucide-react';
import { useAuth, useFetch } from '../lib/auth.jsx';
import { post, patch, del, api, money, ago } from '../lib/api.js';
import { Avatar, StatusPill, Confirm, Field, Spinner, useToast, PageLoader, Empty, cx } from '../components/ui.jsx';

function Back({ title }) { return <div className="flex items-center gap-2 mb-5"><Link to="/profile" className="p-2 -ml-2 rounded-full hover:bg-white/10"><ChevronLeft /></Link><h1 className="font-display text-2xl font-bold">{title}</h1></div>; }
function Toggle({ label, sub, checked, onChange }) {
  return <label className="flex items-center justify-between gap-4 py-3 cursor-pointer"><span><span className="text-sm font-medium block">{label}</span>{sub && <span className="text-xs text-fg-dim">{sub}</span>}</span>
    <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className={cx('relative w-11 h-6 rounded-full transition shrink-0', checked ? 'bg-brand' : 'bg-white/15')}><span className={cx('absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all', checked ? 'left-[22px]' : 'left-0.5')} /></button></label>;
}

function Overview() {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const items = [
    ['/profile/subscription', CreditCard, 'Subscription & payments'], ['/profile/settings', Settings, 'Playback & preferences'], ['/profile/notifications', Bell, 'Notifications'],
    ['/profile/security', Lock, 'Password & sessions'], ['/profile/privacy', Shield, 'Privacy & data'], ['/profile/support', LifeBuoy, 'Help & support'],
  ];
  return (
    <>
      <div className="card p-5 flex items-center gap-4">
        <Avatar src={user.avatar_url} name={user.full_name} size={64} />
        <div className="min-w-0 flex-1"><div className="font-display text-xl font-semibold truncate">{user.full_name}</div><div className="text-sm text-fg-muted truncate">@{user.username} · {user.email}</div>
          {!user.email_verified && <button onClick={async () => { const r = await post('/auth/resend-verification'); if (r.dev_verification_token) nav(`/verify-email?token=${r.dev_verification_token}`); else toast(`Verification link sent to ${user.email}`, 'success'); }} className="text-xs text-warn mt-1">Verify your email · resend link</button>}</div>
      </div>
      <Link to={user.premium ? '/profile/subscription' : '/plans'} className={cx('mt-3 flex items-center gap-3 rounded-2xl p-4 border', user.premium ? 'border-brand/30 bg-brand/10' : 'border-white/10 bg-gradient-to-r from-brand-violet/30 via-brand-magenta/20 to-brand-orange/15')}>
        <Crown className="text-brand-orange" /><div className="flex-1"><div className="font-semibold">{user.premium ? 'Premium' : 'Free plan'}</div><div className="text-xs text-fg-muted">{user.premium ? (user.subscription?.cancel_at_period_end ? `Ends ${new Date(user.subscription.period_end).toLocaleDateString()}` : `Renews ${user.subscription?.period_end ? new Date(user.subscription.period_end).toLocaleDateString() : ''}`) : 'Upgrade for unlimited premium titles'}</div></div><ChevronRight size={18} />
      </Link>
      {user.creator ? <Link to="/studio" className="mt-3 flex items-center gap-3 card p-4"><LayoutDashboard className="text-brand" /><div className="flex-1"><div className="font-semibold">Creator Studio</div><div className="text-xs text-fg-muted capitalize">{user.creator.status.replace('_', ' ')}</div></div><ChevronRight size={18} /></Link>
        : <Link to="/become-creator" className="mt-3 flex items-center gap-3 card p-4"><LayoutDashboard className="text-brand" /><div className="flex-1"><div className="font-semibold">Become a creator</div><div className="text-xs text-fg-muted">Publish and earn from your AI productions</div></div><ChevronRight size={18} /></Link>}
      <div className="card mt-3 divide-y divide-white/[.05]">
        {items.map(([to, I, l]) => <Link key={to} to={to} className="flex items-center gap-3 p-4 hover:bg-white/[.02]"><I size={19} className="text-fg-muted" /><span className="flex-1 text-sm font-medium">{l}</span><ChevronRight size={17} className="text-fg-dim" /></Link>)}
        <Link to="/admin" className={cx('flex items-center gap-3 p-4', !user.roles.some((r) => ['admin', 'moderator', 'finance'].includes(r)) && 'hidden')}><Shield size={19} className="text-fg-muted" /><span className="flex-1 text-sm font-medium">Admin console</span><ChevronRight size={17} /></Link>
        <button onClick={async () => { await logout(); nav('/'); }} className="w-full flex items-center gap-3 p-4 text-bad"><LogOut size={19} /><span className="text-sm font-medium">Sign out</span></button>
      </div>
    </>
  );
}

function Subscription() {
  const { data, loading, reload } = useFetch('/subscriptions/current');
  const hist = useFetch('/payments/history');
  const { reload: reloadUser } = useAuth();
  const [confirm, setConfirm] = useState(false), [busy, setBusy] = useState(false);
  const toast = useToast();
  if (loading) return <PageLoader />;
  const s = data.subscription;
  return (
    <>
      <Back title="Subscription" />
      <div className="card p-5">
        {s ? <>
          <div className="flex items-center justify-between"><div className="font-display text-xl font-semibold">{s.plan_name}</div><StatusPill status={s.status} /></div>
          <div className="text-sm text-fg-muted mt-2">{s.status === 'cancelled' ? `Auto-renew is off. Premium stays active until ${new Date(s.period_end).toLocaleDateString()}.` : s.status === 'grace_period' ? `Payment failed — access continues until ${new Date(s.grace_until).toLocaleDateString()} while we retry.` : s.status === 'active' ? `Renews on ${new Date(s.period_end).toLocaleDateString()}.` : `Ended ${new Date(s.period_end).toLocaleDateString()}.`}</div>
          <div className="flex gap-2 mt-4">
            {s.status === 'active' && <button onClick={() => setConfirm(true)} className="btn btn-ghost">Cancel auto-renewal</button>}
            {s.status === 'cancelled' && new Date(s.period_end) > new Date() && <button onClick={async () => { await post('/subscriptions/resume'); reload(); reloadUser(); toast('Auto-renewal turned back on', 'success'); }} className="btn btn-brand">Resume subscription</button>}
            {['expired', 'refunded', 'grace_period', 'past_due'].includes(s.status) && <Link to="/plans" className="btn btn-brand">{s.status === 'grace_period' ? 'Update payment' : 'Resubscribe'}</Link>}
          </div>
        </> : <div className="flex items-center justify-between gap-3"><div><div className="font-semibold">Free plan</div><div className="text-sm text-fg-muted">Free titles, trailers and intro episodes.</div></div><Link to="/plans" className="btn btn-brand">Go Premium</Link></div>}
        {data.pending_payment && <p className="text-xs text-warn mt-3">A recent payment is awaiting confirmation from the provider. You won’t be charged twice.</p>}
      </div>
      <h2 className="font-semibold mt-6 mb-2">Payment history</h2>
      {!hist.data?.length ? <p className="text-sm text-fg-dim">No payments yet.</p> : <div className="card divide-y divide-white/[.05]">{hist.data.map((p) => (
        <div key={p.id} className="flex items-center gap-3 p-3.5 text-sm"><div className="flex-1 min-w-0"><div className="font-medium truncate">{p.label || p.purpose.replace('_', ' ')}</div><div className="text-xs text-fg-dim">{new Date(p.created_at).toLocaleString()}</div></div><div className="text-right"><div className="tabular-nums">{money(p.amount_minor, p.currency)}</div><StatusPill status={p.status} /></div></div>))}</div>}
      <Confirm open={confirm} onClose={() => setConfirm(false)} title="Cancel auto-renewal?" confirmLabel="Turn off auto-renew" danger busy={busy}
        onConfirm={async () => { setBusy(true); try { await post('/subscriptions/cancel'); await reload(); await reloadUser(); setConfirm(false); toast('Auto-renewal turned off'); } finally { setBusy(false); } }}>
        You’ll keep Premium until {s && new Date(s.period_end).toLocaleDateString()}. No refund is needed — you simply won’t be charged again.
      </Confirm>
    </>
  );
}

function Prefs() {
  const { user, reload } = useAuth();
  const { data: genres } = useFetch('/genres');
  const p = user.preferences || {};
  const toast = useToast();
  const save = async (x) => { await patch('/users/preferences', x); await reload(); };
  return (
    <>
      <Back title="Playback & preferences" />
      <div className="card px-5 divide-y divide-white/[.05]">
        <Toggle label="Data saver" sub="Lower resolution and minimal preloading on mobile networks" checked={!!p.data_saver} onChange={(v) => save({ data_saver: v })} />
        <Toggle label="Autoplay on mobile data" sub="Turn off to start videos only when you tap" checked={p.autoplay_on_mobile_data !== false} onChange={(v) => save({ autoplay_on_mobile_data: v })} />
        <Toggle label="Personalised recommendations" sub="Use your viewing history to recommend titles" checked={p.personalization_enabled !== false} onChange={(v) => save({ personalization_enabled: v })} />
      </div>
      <h2 className="font-semibold mt-6 mb-2">Favourite genres</h2>
      <div className="flex flex-wrap gap-2">{genres?.map((g) => { const on = p.genres?.includes(g.name); return <button key={g.id} onClick={() => save({ genres: on ? p.genres.filter((x) => x !== g.name) : [...(p.genres || []), g.name] })} className={cx('chip', on && 'chip-on')}>{g.name}</button>; })}</div>
      <button onClick={async () => { await post('/users/me/reset-recommendations'); await reload(); toast('Recommendations reset'); }} className="btn btn-ghost mt-6">Reset recommendations</button>
    </>
  );
}

function NotifPrefs() {
  const { user, reload } = useAuth();
  const n = user.preferences?.notification_prefs || {};
  const save = async (k, v) => { await patch('/users/preferences', { notification_prefs: { ...n, [k]: v } }); reload(); };
  return (
    <>
      <Back title="Notifications" />
      <div className="card px-5 divide-y divide-white/[.05]">
        <Toggle label="Push notifications" sub="New episodes, releases from creators you follow" checked={n.push !== false} onChange={(v) => save('push', v)} />
        <Toggle label="Email notifications" sub="Releases, earnings and account updates" checked={n.email !== false} onChange={(v) => save('email', v)} />
        <Toggle label="Marketing emails" sub="Recommendations and offers" checked={!!n.marketing} onChange={(v) => save('marketing', v)} />
      </div>
      <p className="text-xs text-fg-dim mt-3">Security and payment notifications are always sent.</p>
    </>
  );
}

function Security() {
  const { data: sessions, reload } = useFetch('/auth/sessions');
  const [f, setF] = useState({ current_password: '', new_password: '' }), [busy, setBusy] = useState(false);
  const toast = useToast();
  return (
    <>
      <Back title="Password & sessions" />
      <form className="card p-5 flex flex-col gap-3" onSubmit={async (e) => { e.preventDefault(); setBusy(true); try { await post('/users/me/password', f); toast('Password changed', 'success'); setF({ current_password: '', new_password: '' }); } catch (er) { toast(er, 'error'); } finally { setBusy(false); } }}>
        <Field label="Current password"><input className="input" type="password" value={f.current_password} onChange={(e) => setF({ ...f, current_password: e.target.value })} required /></Field>
        <Field label="New password"><input className="input" type="password" value={f.new_password} onChange={(e) => setF({ ...f, new_password: e.target.value })} required minLength={8} /></Field>
        <button className="btn btn-primary self-start" disabled={busy}>{busy && <Spinner />}Change password</button>
      </form>
      <h2 className="font-semibold mt-6 mb-2">Active sessions</h2>
      <div className="card divide-y divide-white/[.05]">{sessions?.map((s) => (
        <div key={s.id} className="flex items-center gap-3 p-3.5"><Monitor size={18} className="text-fg-muted" /><div className="flex-1 min-w-0"><div className="text-sm truncate">{s.user_agent?.split(')')[0]?.split('(')[1] || 'Device'}</div><div className="text-xs text-fg-dim">Signed in {ago(s.created_at)}</div></div><button onClick={async () => { await del(`/auth/sessions/${s.id}`); reload(); }} className="btn btn-ghost btn-sm">Sign out</button></div>))}</div>
    </>
  );
}

function Privacy() {
  const [confirm, setConfirm] = useState(false);
  const { logout } = useAuth();
  const nav = useNavigate();
  const exportData = async () => { const r = await api('/users/me/export', { raw: true }); const b = await r.blob(); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'tazam-data-export.json'; a.click(); };
  return (
    <>
      <Back title="Privacy & data" />
      <div className="card p-5"><h3 className="font-semibold flex items-center gap-2"><Download size={17} />Download your data</h3><p className="text-sm text-fg-muted mt-1">Get a copy of your account, viewing history, comments and payments (NDPA / GDPR).</p><button onClick={exportData} className="btn btn-ghost mt-3">Export data</button></div>
      <div className="card p-5 mt-3"><h3 className="font-semibold flex items-center gap-2"><Flag size={17} />My reports</h3><MyReports /></div>
      <div className="card p-5 mt-3 border-bad/30"><h3 className="font-semibold flex items-center gap-2 text-bad"><Trash2 size={17} />Delete account</h3><p className="text-sm text-fg-muted mt-1">Your profile and viewing history are permanently removed. Financial records are retained where the law requires.</p><button onClick={() => setConfirm(true)} className="btn btn-danger mt-3">Delete my account</button></div>
      <Confirm open={confirm} onClose={() => setConfirm(false)} title="Delete your account?" danger confirmLabel="Delete permanently" onConfirm={async () => { await del('/users/me'); await logout(); nav('/'); }}>This cannot be undone. Any active subscription will not renew.</Confirm>
    </>
  );
}
function MyReports() {
  const { data } = useFetch('/reports/mine');
  if (!data?.length) return <p className="text-sm text-fg-dim mt-1">You haven’t reported anything.</p>;
  return <div className="mt-2 flex flex-col gap-1.5">{data.map((r) => <div key={r.case_number} className="flex items-center gap-2 text-sm"><code className="text-xs text-fg-dim">{r.case_number}</code><span className="flex-1 capitalize">{r.category.replace('_', ' ')}</span><StatusPill status={r.status} /></div>)}</div>;
}

function Support() {
  const { data, reload } = useFetch('/support');
  const [f, setF] = useState({ subject: '', body: '' });
  const toast = useToast();
  return (
    <>
      <Back title="Help & support" />
      <form className="card p-5 flex flex-col gap-3" onSubmit={async (e) => { e.preventDefault(); try { await post('/support', f); setF({ subject: '', body: '' }); reload(); toast('Ticket sent — we’ll reply here', 'success'); } catch (er) { toast(er, 'error'); } }}>
        <Field label="Subject"><input className="input" value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} required /></Field>
        <Field label="How can we help?"><textarea className="input" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} required minLength={10} /></Field>
        <button className="btn btn-primary self-start">Send</button>
      </form>
      <div className="mt-5 flex flex-col gap-2">{data?.map((t) => <div key={t.id} className="card p-4"><div className="flex justify-between"><b className="text-sm">{t.subject}</b><StatusPill status={t.status} /></div><p className="text-sm text-fg-muted mt-1">{t.body}</p>{t.response && <p className="text-sm mt-2 p-2 rounded-lg bg-white/[.04]"><b>Support:</b> {t.response}</p>}</div>)}</div>
      {!data?.length && <Empty title="No tickets" />}
    </>
  );
}

export default function Profile() {
  return (
    <div className="px-4 md:px-8 pt-4 md:pt-8 max-w-2xl mx-auto pb-10">
      <Routes>
        <Route index element={<Overview />} />
        <Route path="subscription" element={<Subscription />} />
        <Route path="settings" element={<Prefs />} />
        <Route path="notifications" element={<NotifPrefs />} />
        <Route path="security" element={<Security />} />
        <Route path="privacy" element={<Privacy />} />
        <Route path="support" element={<Support />} />
      </Routes>
    </div>
  );
}
