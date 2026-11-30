import { useState } from 'react';
import { Routes, Route, NavLink, Link } from 'react-router-dom';
import { Gauge, ShieldCheck, UserCheck, Flag, Users, Film, CreditCard, Landmark, LayoutTemplate, AlertTriangle, ScrollText, LifeBuoy, Play, Check, X, RefreshCw, KeyRound } from 'lucide-react';
import { useFetch, useAuth } from '../../lib/auth.jsx';
import { api, post, patch, put, money, ago, compact } from '../../lib/api.js';
import { PageLoader, Stat, StatusPill, Empty, Field, Sheet, Spinner, useToast, Avatar, Tabs, cx } from '../../components/ui.jsx';
import { Bars } from '../../components/Charts.jsx';
import Player from '../../components/Player.jsx';

let mfaCode = '';
const fin = (path, body) => api(path, { method: 'POST', body: body || {}, headers: mfaCode ? { 'X-MFA-Code': mfaCode } : {} });
const H = ({ children, right }) => <div className="flex items-center justify-between gap-3 mb-4 flex-wrap"><h1 className="font-display text-2xl font-bold">{children}</h1>{right}</div>;

function Overview() {
  const { data, loading } = useFetch('/admin/overview');
  if (loading) return <PageLoader />;
  const c = data.counts;
  return (
    <div className="flex flex-col gap-5">
      <H>Platform overview</H>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Registered users" value={compact(c.users)} /><Stat label="Premium subscribers" value={compact(c.premium_subscribers)} /><Stat label="Verified creators" value={c.creators} sub={`${c.creator_applications} applications`} />
        <Stat label="Published productions" value={c.published} /><Stat label="Subscription receipts (MTD)" value={money(data.revenue.subscription_receipts_mtd)} sub={`${money(data.revenue.gross_mtd)} gross all streams`} />
        <Link to="/admin/moderation"><Stat label="Pending moderation" value={c.pending_moderation} accent="text-warn" icon={ShieldCheck} /></Link>
        <Link to="/admin/reports"><Stat label="Open reports · appeals" value={`${c.open_reports} · ${c.open_appeals}`} icon={Flag} accent="text-warn" /></Link>
        <Link to="/admin/finance"><Stat label="Withdrawals to review" value={c.pending_withdrawals} sub={`${c.fraud_flags} fraud flags`} icon={Landmark} /></Link>
      </div>
      <div className="grid md:grid-cols-2 gap-4">
        <div className="card p-5"><h2 className="font-semibold mb-4">Premium subscribers · 30 days</h2><Bars title="Premium subscribers" data={data.growth} value={(d) => d.subscribers} label={(d) => new Date(String(d.date).slice(0, 10) + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} format={(v) => `${v}`} height={130} /></div>
        <div className="card p-5"><h2 className="font-semibold mb-4">Registered users · 30 days</h2><Bars title="Users" data={data.growth} value={(d) => d.users} label={(d) => new Date(String(d.date).slice(0, 10) + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} format={(v) => `${v}`} height={130} /></div>
      </div>
    </div>
  );
}

function DecisionSheet({ item, onClose, onDone }) {
  const [reason, setReason] = useState(''), [busy, setBusy] = useState(false);
  const toast = useToast();
  const decide = async (decision) => { setBusy(true); try { const r = await post(`/admin/moderation/${item.type}/${item.id}/decision`, { decision, reason: reason || undefined }); toast(`Marked ${r.status}`, 'success'); onDone(); } catch (e) { toast(e, 'error'); } finally { setBusy(false); } };
  return (
    <Sheet open onClose={onClose} wide title={`Review: ${item.title}`} footer={<div className="flex flex-wrap gap-2 justify-end">
      <button disabled={busy} onClick={() => decide('rejected')} className="btn btn-danger">Reject</button><button disabled={busy} onClick={() => decide('changes_required')} className="btn btn-ghost">Request changes</button><button disabled={busy} onClick={() => decide('approved')} className="btn btn-ok"><Check size={16} />Approve & publish</button></div>}>
      <div className="grid md:grid-cols-2 gap-4">
        <div className="aspect-video bg-black rounded-xl overflow-hidden">{item.video && <Player target={{ type: item.type === 'clip' ? 'clip' : item.type === 'episode' ? 'episode' : 'movie', id: item.id }} autoPlay={false} />}{!item.video && <img src={item.banner_url || item.poster_url} alt="" className="w-full h-full object-cover" />}</div>
        <div className="text-sm flex flex-col gap-2">
          <div><b>{item.creator}</b> · {item.kind || item.type} · {item.age_rating} · {item.access_type}{item.price_cents ? ` · ${money(item.price_cents)}` : ''}</div>
          {item.synopsis && <p className="text-fg-muted">{item.synopsis}</p>}
          {item.release_date && <div className="text-xs text-fg-dim">Release: {new Date(item.release_date).toLocaleString()}</div>}
          {item.ai_disclosure && <div className="card p-3 text-xs flex flex-col gap-1"><b>AI disclosure</b><span>Tools: {item.ai_disclosure.tools_used}</span><span>Visuals: {item.ai_disclosure.visual_nature}</span><span>Synthetic voice: {item.ai_disclosure.synthetic_voice ? 'yes' : 'no'} · Likeness: {item.ai_disclosure.synthetic_likeness ? `yes (${item.ai_disclosure.likeness_consent || 'no consent details!'})` : 'no'}</span><span>Rights confirmed: {item.ai_disclosure.commercial_rights_confirmed ? 'yes' : 'NO'}</span></div>}
          {item.automated_checks && <div className={cx('rounded-lg p-2.5 text-xs', item.automated_checks.passed ? 'bg-ok/10 text-ok' : 'bg-warn/10 text-warn')}>Automated screening: {item.automated_checks.passed ? 'passed' : item.automated_checks.issues.join('; ')}</div>}
          {item.open_reports > 0 && <div className="text-xs text-bad">{item.open_reports} open report(s) on this title</div>}
          <Field label="Reason (shown to creator; required unless approving)"><textarea className="input min-h-[70px]" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        </div>
      </div>
    </Sheet>
  );
}

function Moderation() {
  const { data, loading, reload } = useFetch('/admin/moderation/queue');
  const [sel, setSel] = useState(null);
  if (loading) return <PageLoader />;
  const all = [...data.productions.map((p) => ({ ...p, type: 'production', video: !!p.video_asset_id && p.kind === 'movie' })), ...data.episodes.map((e) => ({ ...e, type: 'episode', title: `${e.series_title} · S${e.season_number}E${e.episode_number} ${e.title}`, poster_url: e.thumbnail_url, video: true })),
    ...data.clips.map((c) => ({ ...c, type: 'clip', poster_url: c.poster_url || c.thumbnail_url, video: true }))];
  return (
    <div>
      <H>Moderation queue</H>
      {!all.length ? <Empty icon={ShieldCheck} title="Queue is clear" /> : <div className="card divide-y divide-white/[.05]">{all.map((x) => (
        <button key={x.type + x.id} onClick={() => setSel(x)} className="w-full text-left flex items-center gap-3 p-3 hover:bg-white/[.02]">
          {x.poster_url ? <img src={x.poster_url} alt="" className="w-11 h-14 rounded object-cover" /> : <div className="w-11 h-14 rounded bg-ink-600" />}
          <div className="min-w-0 flex-1"><div className="text-sm font-medium truncate">{x.title}</div><div className="text-xs text-fg-dim">{x.type} · {x.creator}{x.automated_checks && !x.automated_checks.passed ? ' · ⚠ screening flags' : ''}{x.open_reports ? ` · ${x.open_reports} reports` : ''}</div></div>
          <span className="btn btn-ghost btn-sm">Review</span></button>))}</div>}
      {sel && <DecisionSheet item={sel} onClose={() => setSel(null)} onDone={() => { setSel(null); reload(); }} />}
    </div>
  );
}

function Creators() {
  const [status, setStatus] = useState('under_review');
  const { data, loading, reload } = useFetch(`/admin/creators${status ? `?status=${status}` : ''}`, [status]);
  const [note, setNote] = useState({});
  const toast = useToast();
  const decide = async (c, s, extra = {}) => { try { await post(`/admin/creators/${c.id}/decision`, { status: s, note: note[c.id], ...extra }); toast(`Creator ${s}`, 'success'); reload(); } catch (e) { toast(e, 'error'); } };
  return (
    <div>
      <H>Creators</H>
      <Tabs className="mb-4" value={status} onChange={setStatus} tabs={[{ value: 'under_review', label: 'Applications' }, { value: 'approved', label: 'Approved' }, { value: 'suspended', label: 'Suspended' }, { value: 'rejected', label: 'Rejected' }, { value: '', label: 'All' }]} />
      {loading ? <PageLoader /> : !data.length ? <Empty title="Nothing here" /> : <div className="flex flex-col gap-3">{data.map((c) => (
        <div key={c.id} className="card p-4">
          <div className="flex items-start gap-3"><Avatar src={c.avatar_url} name={c.display_name} size={48} />
            <div className="min-w-0 flex-1"><div className="font-semibold">{c.display_name} <span className="text-fg-dim font-normal text-sm">@{c.handle} · {c.legal_name} · {c.country}{c.is_studio ? ' · Studio' : ''}</span></div>
              <div className="text-xs text-fg-dim">{c.email} · ID: {c.id_document_type?.replace('_', ' ')} {c.id_document_ref} · {c.productions} titles · {c.followers} followers · applied {ago(c.created_at)}</div>
              <p className="text-sm text-fg-muted mt-1.5">{c.biography}</p>
              <div className="flex flex-wrap gap-1 mt-1.5">{c.categories?.map((x) => <span key={x} className="badge bg-white/10 normal-case">{x}</span>)}<StatusPill status={c.status} />{c.verified && <span className="badge bg-ok/15 text-ok">KYC verified</span>}{c.monetization_enabled && <span className="badge bg-brand/20 text-brand">Monetized</span>}</div></div></div>
          <div className="flex flex-wrap gap-2 mt-3 items-center">
            <input className="input h-9 flex-1 min-w-[200px]" placeholder="Note / reason for the creator" value={note[c.id] || ''} onChange={(e) => setNote({ ...note, [c.id]: e.target.value })} />
            {c.status !== 'approved' && <button onClick={() => decide(c, 'approved')} className="btn btn-ok btn-sm"><Check size={14} />Approve</button>}
            {['under_review', 'pending'].includes(c.status) && <button onClick={() => decide(c, 'rejected')} className="btn btn-danger btn-sm">Reject</button>}
            {c.status === 'approved' && <><button onClick={() => decide(c, 'restricted')} className="btn btn-ghost btn-sm">Restrict</button><button onClick={() => decide(c, 'suspended')} className="btn btn-danger btn-sm">Suspend</button>
              <button onClick={() => decide(c, 'approved', { monetization_enabled: !c.monetization_enabled })} className="btn btn-ghost btn-sm">{c.monetization_enabled ? 'Disable' : 'Enable'} monetization</button></>}
          </div>
        </div>))}</div>}
    </div>
  );
}

function Reports() {
  const [tab, setTab] = useState('reports');
  const reports = useFetch('/admin/reports');
  const appeals = useFetch('/admin/appeals');
  const [sel, setSel] = useState(null), [f, setF] = useState({ action: 'dismiss', reason: '', evidence: '' });
  const toast = useToast();
  return (
    <div>
      <H>Reports & appeals</H>
      <Tabs className="mb-4" value={tab} onChange={setTab} tabs={[{ value: 'reports', label: 'Reports', count: reports.data?.filter((r) => ['open', 'investigating'].includes(r.status)).length }, { value: 'appeals', label: 'Appeals', count: appeals.data?.filter((a) => a.status === 'open').length }]} />
      {tab === 'reports' && (reports.loading ? <PageLoader /> : <div className="card overflow-x-auto"><table className="table"><thead><tr><th>Case</th><th>Target</th><th>Category</th><th>Reporter</th><th>Status</th><th /></tr></thead><tbody>
        {reports.data.map((r) => <tr key={r.id}><td className="font-mono text-xs">{r.case_number}</td><td><div className="text-sm">{r.target_label}</div><div className="text-xs text-fg-dim">{r.target_type} · {r.details}</div></td><td className="capitalize">{r.category.replace('_', ' ')}</td><td>@{r.reporter}</td><td><StatusPill status={r.status} /></td>
          <td>{['open', 'investigating'].includes(r.status) && <button onClick={() => { setSel(r); setF({ action: r.target_type === 'comment' ? 'hide_comment' : 'dismiss', reason: '', evidence: '' }); }} className="btn btn-ghost btn-sm">Decide</button>}</td></tr>)}</tbody></table></div>)}
      {tab === 'appeals' && (appeals.loading ? <PageLoader /> : !appeals.data.length ? <Empty title="No appeals" /> : <div className="flex flex-col gap-2">{appeals.data.map((a) => (
        <div key={a.id} className="card p-4 text-sm"><div className="flex justify-between"><b>@{a.username} · {a.target_type}</b><StatusPill status={a.status} /></div><p className="text-fg-muted mt-1">{a.reason}</p>
          {a.status === 'open' && <div className="flex gap-2 mt-3"><button className="btn btn-ok btn-sm" onClick={async () => { await post(`/admin/appeals/${a.id}/decision`, { outcome: 'overturned', reason: 'Appeal accepted after review' }); appeals.reload(); }}>Overturn</button><button className="btn btn-ghost btn-sm" onClick={async () => { await post(`/admin/appeals/${a.id}/decision`, { outcome: 'upheld', reason: 'Original decision stands' }); appeals.reload(); }}>Uphold</button></div>}
          {a.decision_reason && <p className="text-xs text-fg-dim mt-2">{a.decision_reason}</p>}</div>))}</div>)}
      <Sheet open={!!sel} onClose={() => setSel(null)} title={`Case ${sel?.case_number}`} footer={<button className="btn btn-brand w-full" onClick={async () => { try { await post(`/admin/reports/${sel.id}/decision`, f); setSel(null); reports.reload(); toast('Decision recorded', 'success'); } catch (e) { toast(e, 'error'); } }}>Record decision</button>}>
        <div className="flex flex-col gap-3">
          <p className="text-sm text-fg-muted">{sel?.target_label} · {sel?.category} — {sel?.details}</p>
          <Field label="Action"><select className="input" value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })}><option value="investigate">Open investigation</option><option value="dismiss">Dismiss — no violation</option><option value="restrict_content">Restrict access (unpublish)</option><option value="remove_content">Remove content (suspend)</option><option value="hide_comment">Hide comment</option><option value="suspend_account">Suspend account</option></select></Field>
          <Field label="Reason (recorded & shared with the affected user)"><textarea className="input" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
          <Field label="Supporting evidence"><input className="input" value={f.evidence} onChange={(e) => setF({ ...f, evidence: e.target.value })} placeholder="Links, file hashes, provenance notes…" /></Field>
        </div>
      </Sheet>
    </div>
  );
}

function UsersPage() {
  const [q, setQ] = useState('');
  const { data, loading, reload } = useFetch(`/admin/users?q=${encodeURIComponent(q)}`, [q]);
  const { has } = useAuth();
  const toast = useToast();
  const status = async (u, s) => { const reason = window.prompt(`Reason to mark @${u.username} ${s}:`); if (!reason) return; try { await post(`/admin/users/${u.id}/status`, { status: s, reason }); reload(); } catch (e) { toast(e, 'error'); } };
  return (
    <div>
      <H right={<input className="input h-9 w-64" placeholder="Search name, username, email" value={q} onChange={(e) => setQ(e.target.value)} />}>Users</H>
      {loading ? <PageLoader /> : <div className="card overflow-x-auto"><table className="table"><thead><tr><th>User</th><th>Country</th><th>Roles</th><th>Plan</th><th>Status</th><th /></tr></thead><tbody>
        {data.map((u) => <tr key={u.id}><td><div className="font-medium">{u.full_name}</div><div className="text-xs text-fg-dim">@{u.username} · {u.email}</div></td><td>{u.country}</td><td className="text-xs">{u.roles.join(', ')}</td><td>{u.premium ? <span className="badge bg-brand text-white">Premium</span> : 'Free'}</td><td><StatusPill status={u.status} /></td>
          <td className="whitespace-nowrap">{u.status === 'active' ? <><button onClick={() => status(u, 'restricted')} className="btn btn-ghost btn-sm">Restrict</button> <button onClick={() => status(u, 'suspended')} className="btn btn-danger btn-sm">Suspend</button></> : <button onClick={() => status(u, 'active')} className="btn btn-ok btn-sm">Reactivate</button>}
            {has('admin') && <select className="input h-8 w-auto text-xs ml-1" value="" onChange={async (e) => { if (!e.target.value) return; await post(`/admin/users/${u.id}/roles`, { roles: e.target.value === 'none' ? [] : [e.target.value] }); reload(); }}><option value="">Staff role…</option><option value="moderator">Moderator</option><option value="finance">Finance</option><option value="admin">Admin</option><option value="none">Remove staff roles</option></select>}</td></tr>)}</tbody></table></div>}
    </div>
  );
}

function Content() {
  const [status, setStatus] = useState('');
  const { data, loading, reload } = useFetch(`/admin/content${status ? `?status=${status}` : ''}`, [status]);
  return (
    <div>
      <H>Content & series</H>
      <Tabs className="mb-4" value={status} onChange={setStatus} tabs={['', 'published', 'scheduled', 'pending_review', 'suspended', 'unpublished'].map((s) => ({ value: s, label: s ? s.replace('_', ' ') : 'All' }))} />
      {loading ? <PageLoader /> : <div className="card overflow-x-auto"><table className="table"><thead><tr><th>Title</th><th>Creator</th><th>Access</th><th>Viewers</th><th>Status</th><th>Sponsored</th><th /></tr></thead><tbody>
        {data.map((p) => <tr key={p.id}><td><div className="flex items-center gap-2"><img src={p.poster_url} alt="" className="w-8 h-11 rounded object-cover" />{p.title}<span className="text-xs text-fg-dim">{p.kind === 'series' ? `${p.episodes} eps` : ''}</span></div></td><td>{p.creator}</td><td>{p.access_type}</td><td>{p.viewers}</td><td><StatusPill status={p.status} /></td>
          <td><input type="checkbox" checked={p.sponsored} onChange={async (e) => { await post(`/admin/productions/${p.id}/sponsored`, { sponsored: e.target.checked }); reload(); }} aria-label="Sponsored placement (labelled; never affects organic Top 10)" /></td>
          <td>{p.status === 'published' ? <button className="btn btn-danger btn-sm" onClick={async () => { const reason = prompt('Suspension reason'); if (reason) { await post(`/admin/moderation/production/${p.id}/decision`, { decision: 'suspended', reason }); reload(); } }}>Suspend</button>
            : p.status === 'suspended' ? <button className="btn btn-ok btn-sm" onClick={async () => { await post(`/admin/moderation/production/${p.id}/decision`, { decision: 'reinstated' }); reload(); }}>Reinstate</button> : null}</td></tr>)}</tbody></table></div>}
    </div>
  );
}

function Pricing() {
  const { data, loading, reload } = useFetch('/admin/plans');
  const subs = useFetch('/admin/subscriptions');
  const [reg, setReg] = useState({ country: '', currency: '', amount: '', usd_rate: '' });
  const toast = useToast();
  if (loading) return <PageLoader />;
  const prem = data.find((p) => p.code === 'premium');
  const save = async (body) => { try { await patch(`/admin/plans/${prem.id}`, body); reload(); toast('Plan updated', 'success'); } catch (e) { toast(e, 'error'); } };
  return (
    <div className="flex flex-col gap-5">
      <H>Subscriptions & pricing</H>
      <div className="card p-5 grid sm:grid-cols-4 gap-4 items-end">
        <Field label="Premium price (USD)"><input type="number" step="0.01" className="input" defaultValue={(prem.price_cents / 100).toFixed(2)} onBlur={(e) => save({ price_cents: Math.round(Number(e.target.value) * 100) })} /></Field>
        <Field label="Promo % off"><input type="number" min="0" max="100" className="input" defaultValue={prem.promo_percent_off} onBlur={(e) => save({ promo_percent_off: Number(e.target.value) })} /></Field>
        <Field label="Promo ends"><input type="date" className="input" defaultValue={prem.promo_ends_at?.slice(0, 10)} onBlur={(e) => save({ promo_ends_at: e.target.value || null })} /></Field>
        <label className="flex items-center gap-2 text-sm h-11"><input type="checkbox" defaultChecked={prem.active} onChange={(e) => save({ active: e.target.checked })} className="accent-brand" />Available for sale</label>
      </div>
      <div className="card overflow-x-auto"><h2 className="font-semibold p-4 pb-0">Regional pricing</h2><table className="table"><thead><tr><th>Country</th><th>Price</th><th>USD rate</th><th>≈ USD</th><th>Available</th></tr></thead><tbody>
        {prem.regional.map((r) => <tr key={r.country}><td>{r.country}</td><td>{money(r.amount_minor, r.currency)}</td><td className="tabular-nums">{r.usd_rate}</td><td>{money(Math.round(r.amount_minor * r.usd_rate))}</td><td><input type="checkbox" checked={r.available} onChange={async (e) => { await put(`/admin/plans/${prem.id}/regional/${encodeURIComponent(r.country)}`, { currency: r.currency, amount_minor: Number(r.amount_minor), usd_rate: Number(r.usd_rate), available: e.target.checked }); reload(); }} /></td></tr>)}
        <tr><td><input className="input h-9" placeholder="Country" value={reg.country} onChange={(e) => setReg({ ...reg, country: e.target.value })} /></td><td className="flex gap-1"><input className="input h-9 w-20" placeholder="CUR" value={reg.currency} onChange={(e) => setReg({ ...reg, currency: e.target.value })} /><input className="input h-9 w-28" placeholder="Amount" type="number" value={reg.amount} onChange={(e) => setReg({ ...reg, amount: e.target.value })} /></td>
          <td><input className="input h-9 w-28" placeholder="0.00066" value={reg.usd_rate} onChange={(e) => setReg({ ...reg, usd_rate: e.target.value })} /></td><td colSpan={2}><button className="btn btn-ghost btn-sm" onClick={async () => { try { await put(`/admin/plans/${prem.id}/regional/${encodeURIComponent(reg.country)}`, { currency: reg.currency, amount_minor: Math.round(Number(reg.amount) * 100), usd_rate: Number(reg.usd_rate) }); setReg({ country: '', currency: '', amount: '', usd_rate: '' }); reload(); } catch (e) { toast(e, 'error'); } }}>Add</button></td></tr>
      </tbody></table></div>
      <div className="card overflow-x-auto"><h2 className="font-semibold p-4 pb-0">Subscriptions</h2><table className="table"><thead><tr><th>User</th><th>Plan</th><th>Status</th><th>Period end</th><th>Auto-renew</th></tr></thead><tbody>
        {subs.data?.map((s) => <tr key={s.id}><td>@{s.username}</td><td>{s.plan}</td><td><StatusPill status={s.status} /></td><td>{s.period_end ? new Date(s.period_end).toLocaleDateString() : '—'}</td><td>{s.cancel_at_period_end ? 'Off' : 'On'}</td></tr>)}</tbody></table></div>
    </div>
  );
}

function Finance() {
  const [tab, setTab] = useState('summary');
  const sum = useFetch('/admin/finance/summary');
  const wds = useFetch('/admin/withdrawals');
  const pays = useFetch('/admin/finance/payments');
  const ledger = useFetch(tab === 'ledger' ? '/admin/finance/ledger' : null, [tab]);
  const creators = useFetch(tab === 'creators' ? '/admin/finance/creators' : null, [tab]);
  const [code, setCode] = useState(mfaCode), [busy, setBusy] = useState(null);
  const toast = useToast();
  const act = async (path, body, label) => { setBusy(label); try { const r = await fin(path, body); toast(r?.note || 'Done', 'success'); wds.reload(); sum.reload(); pays.reload(); return r; } catch (e) { toast(e, 'error'); } finally { setBusy(null); } };
  if (sum.loading) return <PageLoader />;
  const s = sum.data, b = s.balances;
  const creatorsBal = Object.entries(b).filter(([k]) => k.startsWith('creators:'));
  return (
    <div className="flex flex-col gap-5">
      <H right={<div className="flex items-center gap-2"><KeyRound size={15} className="text-fg-dim" /><input className="input h-9 w-28 tracking-widest text-center" placeholder="2FA code" value={code} onChange={(e) => { setCode(e.target.value); mfaCode = e.target.value; }} inputMode="numeric" /></div>}>Finance</H>
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'summary', label: 'Summary' }, { value: 'withdrawals', label: 'Withdrawals', count: wds.data?.filter((w) => ['pending', 'under_review', 'approved'].includes(w.status)).length }, { value: 'payments', label: 'Payments' }, { value: 'creators', label: 'Creator balances' }, { value: 'ledger', label: 'Ledger' }]} />
      {tab === 'summary' && <>
        <div className={cx('rounded-xl p-3 text-sm flex items-center gap-2 border', s.reconciliation.reconciled ? 'bg-ok/10 border-ok/30 text-ok' : 'bg-bad/10 border-bad/30 text-bad')}>{s.reconciliation.reconciled ? <Check size={16} /> : <AlertTriangle size={16} />}
          Ledger {s.reconciliation.reconciled ? 'reconciles' : 'does NOT reconcile'} with payments · net received {money(s.reconciliation.payments_net)} vs ledger {money(s.reconciliation.ledger_received)} · {s.reconciliation.unbalanced_groups} unbalanced groups</div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Stat label="Platform revenue (net)" value={money(b['platform:revenue'] || 0)} />
          <Stat label="Deferred subscription revenue" value={money(b['subscription:deferred'] || 0)} sub={`${s.unallocated.c} payments awaiting period close`} />
          <Stat label="Undistributed creator reserve" value={money(b['reserve:undistributed'] || 0)} sub="Distributed at monthly settlement" />
          <Stat label="Paid out to creators" value={money(b['payouts:sent'] || 0)} />
          {creatorsBal.map(([k, v]) => <Stat key={k} label={`Creator ${k.split(':')[1]} balances`} value={money(v)} />)}
        </div>
        <div className="card p-5"><h2 className="font-semibold mb-1">Revenue engine</h2><p className="text-sm text-fg-muted mb-3">Allocation runs hourly for closed subscription periods; settlement moves pending → available after the hold. Demo mode forces open periods and skips the hold (non-production only).</p>
          <div className="flex flex-wrap gap-2">
            <button disabled={!!busy} onClick={() => act('/admin/finance/run/allocate', {}, 'a')} className="btn btn-ghost btn-sm">{busy === 'a' ? <Spinner /> : <Play size={14} />}Run allocation</button>
            <button disabled={!!busy} onClick={() => act('/admin/finance/run/settle', {}, 's')} className="btn btn-ghost btn-sm">{busy === 's' ? <Spinner /> : <Play size={14} />}Run settlement</button>
            <button disabled={!!busy} onClick={async () => { await act('/admin/finance/run/allocate', { demo: true }, 'd'); await act('/admin/finance/run/settle', { demo: true }, 'd'); }} className="btn btn-ghost btn-sm">{busy === 'd' ? <Spinner /> : <RefreshCw size={14} />}Demo: allocate & settle now</button>
          </div></div>
        <div className="card overflow-x-auto"><h2 className="font-semibold p-4 pb-0">Revenue-sharing rules (versioned)</h2><table className="table"><thead><tr><th>Type</th><th>Version</th><th>Creator</th><th>Platform</th><th>Effective</th></tr></thead><tbody>{s.rules.map((r) => <tr key={r.id}><td>{r.revenue_type}</td><td>v{r.version}</td><td>{r.creator_bps / 100}%</td><td>{r.platform_bps / 100}%</td><td>{new Date(r.effective_at).toLocaleDateString()}</td></tr>)}</tbody></table></div>
        <div className="card overflow-x-auto"><h2 className="font-semibold p-4 pb-0">Settlement periods</h2><table className="table"><thead><tr><th>Period</th><th>Status</th><th>Settled</th></tr></thead><tbody>{s.periods.map((p) => <tr key={p.id}><td>{new Date(p.starts_at).toLocaleString(undefined, { month: 'long', year: 'numeric' })}</td><td><StatusPill status={p.status} /></td><td>{p.settled_at ? new Date(p.settled_at).toLocaleString() : '—'}</td></tr>)}</tbody></table></div>
      </>}
      {tab === 'withdrawals' && <div className="card overflow-x-auto"><table className="table"><thead><tr><th>Creator</th><th>Amount</th><th>Account</th><th>Requested</th><th>Status</th><th>Actions</th></tr></thead><tbody>
        {wds.data?.map((w) => <tr key={w.id}><td>{w.creator}</td><td className="tabular-nums">{money(w.amount_cents)}</td><td className="text-xs">{w.bank_name} · {w.account_name} · ••{w.account_last4}</td><td>{ago(w.created_at)}</td><td><StatusPill status={w.status} />{w.reviewer && <div className="text-[11px] text-fg-dim">by @{w.reviewer}</div>}</td>
          <td className="whitespace-nowrap">{['pending', 'under_review'].includes(w.status) && <><button onClick={() => act(`/admin/withdrawals/${w.id}/approve`)} className="btn btn-ok btn-sm">Approve</button> <button onClick={() => { const r = prompt('Rejection reason'); if (r) act(`/admin/withdrawals/${w.id}/reject`, { reason: r }); }} className="btn btn-danger btn-sm">Reject</button></>}
            {w.status === 'approved' && <button onClick={() => act(`/admin/withdrawals/${w.id}/process`)} className="btn btn-brand btn-sm">Send payout</button>}
            {w.status === 'processing' && <><button onClick={() => act(`/admin/withdrawals/${w.id}/mark_paid`)} className="btn btn-ok btn-sm">Mark paid</button> <button onClick={() => act(`/admin/withdrawals/${w.id}/fail`, { reason: 'Provider failure' })} className="btn btn-danger btn-sm">Failed</button></>}</td></tr>)}
        {!wds.data?.length && <tr><td colSpan={6} className="text-fg-dim">No withdrawals.</td></tr>}</tbody></table></div>}
      {tab === 'payments' && <div className="card overflow-x-auto"><table className="table"><thead><tr><th>Date</th><th>User</th><th>Purpose</th><th>Charged</th><th>Gross / fee</th><th>Status</th><th /></tr></thead><tbody>
        {pays.data?.map((p) => <tr key={p.id}><td className="text-xs">{new Date(p.created_at).toLocaleString()}</td><td>@{p.username}</td><td>{p.purpose.replace('_', ' ')}{p.creator ? ` · ${p.creator}` : ''}</td><td className="tabular-nums">{money(p.amount_minor, p.currency)}</td><td className="tabular-nums text-xs">{money(p.gross_cents)} / {money(p.fee_cents)}</td><td><StatusPill status={p.status} />{p.allocated_at && <div className="text-[11px] text-fg-dim">allocated</div>}</td>
          <td>{['succeeded', 'partially_refunded'].includes(p.status) && <button onClick={() => { const reason = prompt('Refund reason'); if (reason) act(`/admin/finance/payments/${p.id}/refund`, { reason }); }} className="btn btn-ghost btn-sm">Refund</button>}</td></tr>)}</tbody></table></div>}
      {tab === 'creators' && (creators.loading ? <PageLoader /> : <div className="card overflow-x-auto"><table className="table"><thead><tr><th>Creator</th><th>Pending</th><th>Available</th><th>Reserved</th><th>Held</th><th>Paid out</th><th /></tr></thead><tbody>
        {creators.data?.map((c) => <tr key={c.id}><td>{c.display_name} <StatusPill status={c.status} /></td>{['pending_cents', 'available_cents', 'reserved_cents', 'held_cents', 'paid_out_cents'].map((k) => <td key={k} className="tabular-nums">{money(c.wallet[k])}</td>)}
          <td className="whitespace-nowrap">{c.wallet.available_cents > 0 && <button className="btn btn-ghost btn-sm" onClick={() => { const r = prompt('Reason for hold (investigation)'); if (r) act(`/admin/finance/hold/${c.id}`, { action: 'hold', amount_cents: c.wallet.available_cents, reason: r }).then(() => creators.reload()); }}>Hold</button>}
            {c.wallet.held_cents > 0 && <button className="btn btn-ok btn-sm" onClick={() => act(`/admin/finance/hold/${c.id}`, { action: 'release', amount_cents: c.wallet.held_cents, reason: 'Investigation cleared' }).then(() => creators.reload())}>Release</button>}</td></tr>)}</tbody></table></div>)}
      {tab === 'ledger' && (ledger.loading ? <PageLoader /> : <div className="card overflow-x-auto"><p className="text-xs text-fg-dim p-4 pb-0">Append-only. Every transaction group sums to zero; corrections are new entries.</p><table className="table"><thead><tr><th>#</th><th>Time</th><th>Account</th><th>Amount</th><th>Type</th><th>Ref</th><th>Rule</th></tr></thead><tbody>
        {ledger.data?.map((l) => <tr key={l.id}><td className="text-xs text-fg-dim">{l.id}</td><td className="text-xs">{new Date(l.created_at).toLocaleString()}</td><td className="text-xs font-mono">{l.creator ? l.account.replace(l.creator_id, l.creator) : l.account}</td><td className={cx('tabular-nums', l.amount_cents < 0 ? 'text-bad' : 'text-ok')}>{money(l.amount_cents)}</td><td className="text-xs">{l.entry_type}</td><td className="text-xs text-fg-dim">{l.reference_type} {String(l.reference_id || '').slice(0, 8)}</td><td className="text-xs">{l.rule_version ? `v${l.rule_version}` : ''}</td></tr>)}</tbody></table></div>)}
    </div>
  );
}

function Platform() {
  const sections = useFetch('/admin/homepage');
  const cfg = useFetch('/admin/config');
  const genres = useFetch('/admin/genres');
  const top = useFetch('/admin/top-ten');
  const [g, setG] = useState('');
  const toast = useToast();
  if (sections.loading || cfg.loading) return <PageLoader />;
  const saveCfg = async (k, v) => { try { await patch('/admin/config', { [k]: v }); cfg.reload(); toast('Saved', 'success'); } catch (e) { toast(e, 'error'); } };
  const move = async (i, d) => { const s = [...sections.data]; const j = i + d; if (j < 0 || j >= s.length) return; [s[i], s[j]] = [s[j], s[i]]; await put('/admin/homepage', s.map((x, k) => ({ ...x, position: k }))); sections.reload(); };
  const W = cfg.data.rec_weights;
  return (
    <div className="flex flex-col gap-5">
      <H>Platform configuration</H>
      <div className="grid lg:grid-cols-2 gap-4">
        <div className="card p-5"><h2 className="font-semibold mb-3">Homepage sections</h2>{sections.data.map((s, i) => (
          <div key={s.key} className="flex items-center gap-2 py-1.5"><input type="checkbox" checked={s.enabled} onChange={async (e) => { await put('/admin/homepage', sections.data.map((x) => (x.key === s.key ? { ...x, enabled: e.target.checked } : x))); sections.reload(); }} className="accent-brand" />
            <span className="flex-1 text-sm">{s.title}</span><button onClick={() => move(i, -1)} className="chip h-7 px-2">↑</button><button onClick={() => move(i, 1)} className="chip h-7 px-2">↓</button></div>))}</div>
        <div className="card p-5 flex flex-col gap-3">
          <h2 className="font-semibold">Top 10 ranking (organic)</h2>
          <p className="text-xs text-fg-dim">Ranked by unique qualified streams → watch time → completions. Positions cannot be manually edited; sponsored placements are labelled separately.</p>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Period (days)"><input type="number" className="input" defaultValue={cfg.data.top10_period_days} onBlur={(e) => saveCfg('top10_period_days', Number(e.target.value))} /></Field>
            <Field label="Refresh (min)"><input type="number" className="input" defaultValue={cfg.data.top10_refresh_minutes} onBlur={(e) => saveCfg('top10_refresh_minutes', Number(e.target.value))} /></Field>
            <Field label="Carousel (s)"><input type="number" className="input" defaultValue={cfg.data.carousel_interval_seconds} onBlur={(e) => saveCfg('carousel_interval_seconds', Number(e.target.value))} /></Field>
          </div>
          <button className="btn btn-ghost btn-sm self-start" onClick={async () => { await post('/admin/jobs/top_ten'); top.reload(); toast('Top 10 recalculated'); }}><RefreshCw size={14} />Recalculate now</button>
          <ol className="text-sm flex flex-col gap-1">{top.data?.items?.map((t) => <li key={t.id} className="flex gap-2"><b className="w-5">{t.rank}</b><span className="flex-1 truncate">{t.title}</span><span className="text-xs text-fg-dim tabular-nums">{t.unique_streams} streams · {Math.round(t.watch_seconds / 60)} min</span></li>)}</ol>
        </div>
        <div className="card p-5"><h2 className="font-semibold mb-1">Recommendation weights</h2><p className="text-xs text-fg-dim mb-3">Must total 100%.</p>
          <form onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.target); saveCfg('rec_weights', Object.fromEntries(Object.keys(W).map((k) => [k, Number(fd.get(k)) / 100]))); }} className="grid grid-cols-3 gap-3">
            {Object.entries(W).map(([k, v]) => <Field key={k} label={k}><input name={k} type="number" className="input" defaultValue={Math.round(v * 100)} /></Field>)}<button className="btn btn-ghost btn-sm col-span-3 justify-self-start">Save weights</button></form></div>
        <div className="card p-5"><h2 className="font-semibold mb-3">Operational limits</h2><div className="grid grid-cols-2 gap-3">
          {[['qualify_min_seconds', 'Qualifying stream (s)'], ['qualify_min_percent', 'Qualifying stream (%)'], ['concurrent_stream_limit', 'Concurrent streams'], ['repeat_view_cap', 'Repeat-view cap (×)'], ['grace_period_days', 'Grace period (days)'], ['settlement_hold_days', 'Settlement hold (days)'], ['min_withdrawal_cents', 'Min withdrawal (¢)'], ['max_exclusive_price_cents', 'Max premiere price (¢)'], ['discovery_clip_max_seconds', 'Max clip length (s)'], ['provider_fee_bps', 'Est. provider fee (bps)']].map(([k, l]) =>
            <Field key={k} label={l}><input type="number" className="input" defaultValue={cfg.data[k]} onBlur={(e) => Number(e.target.value) !== cfg.data[k] && saveCfg(k, Number(e.target.value))} /></Field>)}</div></div>
        <div className="card p-5 lg:col-span-2"><h2 className="font-semibold mb-3">Genres</h2>
          <div className="flex flex-wrap gap-2 mb-3">{genres.data?.map((x) => <span key={x.id} className={cx('chip', !x.active && 'opacity-40 line-through')}>{x.name} <span className="text-fg-dim">{x.titles}</span><button onClick={async () => { await patch(`/admin/genres/${x.id}`, { active: !x.active }); genres.reload(); }} className="ml-1 text-fg-dim hover:text-fg">{x.active ? <X size={12} /> : <Check size={12} />}</button></span>)}</div>
          <div className="flex gap-2"><input className="input h-9 w-56" placeholder="New genre" value={g} onChange={(e) => setG(e.target.value)} /><button className="btn btn-ghost btn-sm" onClick={async () => { if (!g) return; await post('/admin/genres', { name: g }); setG(''); genres.reload(); }}>Add</button></div></div>
      </div>
    </div>
  );
}

function Fraud() {
  const { data, loading, reload } = useFetch('/admin/fraud-flags');
  if (loading) return <PageLoader />;
  return (
    <div><H>Fraud & suspicious activity</H>
      <p className="text-sm text-fg-muted mb-4">Flags never confiscate balances automatically. Confirming excludes the flagged watch time from monetization; creators can appeal.</p>
      {!data.length ? <Empty icon={AlertTriangle} title="No flags" /> : <div className="card overflow-x-auto"><table className="table"><thead><tr><th>When</th><th>Kind</th><th>Subject</th><th>Details</th><th>Status</th><th /></tr></thead><tbody>
        {data.map((f) => <tr key={f.id}><td className="text-xs">{ago(f.created_at)}</td><td>{f.kind.replace(/_/g, ' ')}</td><td>{f.username ? `@${f.username}` : ''}{f.creator ? ` → ${f.creator}` : ''}</td><td className="text-xs text-fg-dim max-w-xs truncate">{JSON.stringify(f.details)}</td><td><StatusPill status={f.status} /></td>
          <td className="whitespace-nowrap">{f.status === 'open' && <><button className="btn btn-ghost btn-sm" onClick={async () => { await post(`/admin/fraud-flags/${f.id}`, { status: 'cleared' }); reload(); }}>Clear</button> <button className="btn btn-danger btn-sm" onClick={async () => { await post(`/admin/fraud-flags/${f.id}`, { status: 'confirmed' }); reload(); }}>Confirm</button></>}</td></tr>)}</tbody></table></div>}
    </div>
  );
}

function Audit() {
  const [q, setQ] = useState('');
  const { data, loading } = useFetch(`/admin/audit-logs?q=${encodeURIComponent(q)}`, [q]);
  return (<div><H right={<input className="input h-9 w-56" placeholder="Filter action" value={q} onChange={(e) => setQ(e.target.value)} />}>Audit log</H>
    {loading ? <PageLoader /> : <div className="card overflow-x-auto"><table className="table"><thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Target</th><th>Details</th></tr></thead><tbody>{data.map((a) => <tr key={a.id}><td className="text-xs whitespace-nowrap">{new Date(a.created_at).toLocaleString()}</td><td>@{a.actor || 'system'}</td><td className="font-mono text-xs">{a.action}</td><td className="text-xs">{a.target_type} {String(a.target_id || '').slice(0, 8)}</td><td className="text-xs text-fg-dim max-w-md truncate">{a.details ? JSON.stringify(a.details) : ''}</td></tr>)}</tbody></table></div>}</div>);
}

function Support() {
  const { data, loading, reload } = useFetch('/admin/support');
  const [r, setR] = useState({});
  if (loading) return <PageLoader />;
  return (<div><H>Support</H>{!data.length ? <Empty icon={LifeBuoy} title="No tickets" /> : <div className="flex flex-col gap-3">{data.map((t) => (
    <div key={t.id} className="card p-4"><div className="flex justify-between gap-2"><b className="text-sm">{t.subject}</b><StatusPill status={t.status} /></div><div className="text-xs text-fg-dim">@{t.username} · {t.email} · {ago(t.created_at)}</div><p className="text-sm mt-2">{t.body}</p>
      {t.response ? <p className="text-sm mt-2 text-fg-muted">↳ {t.response}</p> : <div className="flex gap-2 mt-3"><input className="input h-9" placeholder="Reply…" value={r[t.id] || ''} onChange={(e) => setR({ ...r, [t.id]: e.target.value })} /><button className="btn btn-brand btn-sm" onClick={async () => { await post(`/admin/support/${t.id}`, { response: r[t.id], status: 'resolved' }); reload(); }}>Send & resolve</button></div>}</div>))}</div>}</div>);
}

function Security() {
  const [setup, setSetup] = useState(null), [code, setCode] = useState('');
  const toast = useToast();
  return (<div className="max-w-lg"><H>Two-factor authentication</H>
    <p className="text-sm text-fg-muted">Refunds, payouts, holds, ledger adjustments and revenue-rule changes require a TOTP code once 2FA is enabled (mandatory in production).</p>
    {!setup ? <button className="btn btn-brand mt-4" onClick={async () => setSetup(await post('/admin/mfa/setup'))}>Set up authenticator app</button> : (
      <div className="card p-5 mt-4 flex flex-col gap-3"><p className="text-sm">Add this secret to Google Authenticator, 1Password or Authy:</p><code className="text-sm break-all p-2 rounded bg-white/5">{setup.secret}</code>
        <Field label="6-digit code"><input className="input" value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" /></Field>
        <button className="btn btn-primary" onClick={async () => { try { await post('/admin/mfa/enable', { code }); toast('2FA enabled', 'success'); setSetup(null); } catch (e) { toast(e, 'error'); } }}>Verify & enable</button></div>)}</div>);
}

export default function Admin() {
  const { has } = useAuth();
  const NAV = [['', 'Overview', Gauge, ['admin', 'moderator', 'finance']], ['moderation', 'Moderation', ShieldCheck, ['admin', 'moderator']], ['creators', 'Creators', UserCheck, ['admin', 'moderator']],
    ['reports', 'Reports & appeals', Flag, ['admin', 'moderator']], ['users', 'Users', Users, ['admin', 'moderator', 'finance']], ['content', 'Content', Film, ['admin', 'moderator', 'finance']],
    ['pricing', 'Subscriptions', CreditCard, ['admin', 'finance']], ['finance', 'Finance', Landmark, ['admin', 'finance']], ['platform', 'Platform', LayoutTemplate, ['admin']],
    ['fraud', 'Fraud', AlertTriangle, ['admin', 'finance', 'moderator']], ['audit', 'Audit log', ScrollText, ['admin']], ['support', 'Support', LifeBuoy, ['admin', 'moderator', 'finance']], ['security', '2FA', KeyRound, ['admin', 'moderator', 'finance']]]
    .filter((n) => has(...n[3]));
  return (
    <div className="px-4 md:px-8 lg:px-10 pt-4 md:pt-8 max-w-[1500px] mx-auto">
      <span className="badge bg-white/90 text-ink mb-4">Admin console</span>
      <div className="grid lg:grid-cols-[200px_1fr] gap-6 mt-3">
        <nav className="scroller lg:flex-col lg:overflow-visible gap-1 -mx-4 px-4 lg:mx-0 lg:px-0 lg:sticky lg:top-6 self-start">
          {NAV.map(([to, l, I]) => <NavLink key={to} to={`/admin${to ? '/' + to : ''}`} end={!to} className={({ isActive }) => cx('flex items-center gap-2.5 h-9 px-3 rounded-lg text-sm font-medium whitespace-nowrap shrink-0', isActive ? 'bg-white/[.08]' : 'text-fg-muted hover:text-fg hover:bg-white/[.04]')}><I size={16} />{l}</NavLink>)}
        </nav>
        <div className="min-w-0 pb-10">
          <Routes>
            <Route index element={<Overview />} /><Route path="moderation" element={<Moderation />} /><Route path="creators" element={<Creators />} /><Route path="reports" element={<Reports />} />
            <Route path="users" element={<UsersPage />} /><Route path="content" element={<Content />} /><Route path="pricing" element={<Pricing />} /><Route path="finance" element={<Finance />} />
            <Route path="platform" element={<Platform />} /><Route path="fraud" element={<Fraud />} /><Route path="audit" element={<Audit />} /><Route path="support" element={<Support />} /><Route path="security" element={<Security />} />
          </Routes>
        </div>
      </div>
    </div>
  );
}
