import { useState } from 'react';
import { Routes, Route, NavLink, Link, Navigate } from 'react-router-dom';
import { LayoutDashboard, Film, Tv, Clapperboard, UploadCloud, BarChart3, DollarSign, Wallet as WalletIcon, Users, MessageSquare, Settings as SettingsIcon, Plus, Eye, Clock, Download, Trash2, Send, Crown } from 'lucide-react';
import { useFetch, useAuth } from '../../lib/auth.jsx';
import { api, post, patch, del, money, dur, compact, ago, setStudio, getStudio } from '../../lib/api.js';
import { PageLoader, Stat, StatusPill, Empty, Field, Spinner, Sheet, useToast, Avatar, Tabs, cx } from '../../components/ui.jsx';
import { Bars, HBars } from '../../components/Charts.jsx';
import { VideoUpload, ImageUpload } from '../../components/Uploaders.jsx';
import ContentEditor from './ContentEditor.jsx';

const NAV = [['', 'Dashboard', LayoutDashboard], ['content', 'My Content', Film], ['series', 'My Series', Tv], ['clips', 'Discovery Clips', Clapperboard], ['uploads', 'Upload Centre', UploadCloud],
  ['analytics', 'Analytics', BarChart3], ['earnings', 'Earnings', DollarSign], ['wallet', 'Wallet', WalletIcon], ['audience', 'Audience', Users], ['comments', 'Comments', MessageSquare], ['settings', 'Settings', SettingsIcon]];
const hours = (s) => `${(Number(s || 0) / 3600).toFixed(1)}h`;

function Dashboard() {
  const { data, loading } = useFetch('/creator/dashboard');
  if (loading) return <PageLoader />;
  const t = data.totals, e = data.earnings;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div><h1 className="font-display text-2xl md:text-3xl font-bold">Welcome back, {data.creator.display_name}</h1><p className="text-sm text-fg-muted">Here’s how your productions are performing.</p></div>
        <div className="flex gap-2"><Link to="/studio/content/new" className="btn btn-brand btn-sm"><Plus size={15} />New movie</Link><Link to="/studio/series/new" className="btn btn-ghost btn-sm"><Plus size={15} />New series</Link></div>
      </div>
      {!data.creator.monetization_enabled && <div className="rounded-xl border border-warn/30 bg-warn/10 p-3 text-sm">Monetization isn’t active yet. Free and premium publishing work; direct sales unlock after verification.</div>}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {e.available_cents != null && <Stat label="Total earnings" value={money(e.lifetime_cents)} sub={`${money(e.available_cents)} available`} icon={DollarSign} />}
        <Stat label="Estimated (open periods)" value={money(e.estimated_cents)} sub="Finalised after period close" icon={Clock} />
        <Stat label="Qualified watch hours" value={compact(t.watch_hours)} icon={BarChart3} />
        <Stat label="Unique viewers" value={compact(t.unique_viewers)} icon={Eye} />
        <Stat label="Followers" value={compact(t.followers)} sub={`+${t.followers_30d} in 30 days`} icon={Users} />
        {t.pending_review > 0 && <Stat label="Pending review" value={t.pending_review} icon={Clock} accent="text-warn" />}
      </div>
      <div className="grid lg:grid-cols-[2fr_1fr] gap-4">
        <div className="card p-5"><h2 className="font-semibold mb-4">Qualified watch time · last 30 days</h2><Bars title="Qualified watch time per day" data={data.daily} value={(d) => Number(d.watch_seconds) / 3600} label={(d) => new Date(String(d.date).slice(0, 10) + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} format={(v) => `${v.toFixed(1)} h`} /></div>
        <div className="card p-5"><h2 className="font-semibold mb-3">Top productions</h2>{data.top.length ? <div className="flex flex-col gap-3">{data.top.map((p, i) => (
          <div key={p.id} className="flex items-center gap-3"><span className="text-fg-dim w-4 tabular-nums">{i + 1}</span><img src={p.poster_url} alt="" className="w-9 aspect-[2/3] rounded object-cover" /><div className="min-w-0 flex-1"><div className="text-sm font-medium truncate">{p.title}</div><div className="text-xs text-fg-dim">{p.viewers} viewers · {hours(p.watch_seconds)}</div></div></div>))}</div> : <p className="text-sm text-fg-dim">Publish your first title to see performance.</p>}</div>
      </div>
    </div>
  );
}

function ContentList({ kind }) {
  const { data, loading } = useFetch(`/creator/content?kind=${kind}`);
  if (loading) return <PageLoader />;
  return (
    <div>
      <div className="flex items-center justify-between mb-4"><h1 className="font-display text-2xl font-bold">{kind === 'series' ? 'My Series' : 'My Content'}</h1><Link to={`/studio/${kind === 'series' ? 'series' : 'content'}/new`} className="btn btn-brand btn-sm"><Plus size={15} />New {kind === 'series' ? 'series' : 'movie'}</Link></div>
      {!data.length ? <Empty icon={kind === 'series' ? Tv : Film} title={`No ${kind === 'series' ? 'series' : 'movies'} yet`} action={<Link to={`/studio/${kind === 'series' ? 'series' : 'content'}/new`} className="btn btn-brand">Create one</Link>}>Upload, describe, declare AI usage, choose free/premium/exclusive and submit for review.</Empty> : (
        <div className="card divide-y divide-white/[.05]">
          {data.map((p) => (
            <Link key={p.id} to={`/studio/content/${p.id}`} className="flex items-center gap-3 p-3 hover:bg-white/[.02]">
              {p.poster_url ? <img src={p.poster_url} alt="" className="w-11 aspect-[2/3] rounded-md object-cover" /> : <div className="w-11 aspect-[2/3] rounded-md bg-ink-600" />}
              <div className="min-w-0 flex-1"><div className="font-medium text-sm truncate">{p.title}</div>
                <div className="text-xs text-fg-dim">{p.access_type}{p.price_cents ? ` · ${money(p.price_cents)}` : ''}{p.kind === 'series' ? ` · ${p.episodes} episodes` : p.duration_seconds ? ` · ${dur(p.duration_seconds)}` : ''} · {p.viewers} viewers · {hours(p.watch_seconds)}</div>
                {p.review_note && ['changes_required', 'rejected', 'processing_failed'].includes(p.status) && <div className="text-xs text-warn truncate">{p.review_note}</div>}</div>
              <div className="flex flex-col items-end gap-1"><StatusPill status={p.status} />{p.status === 'scheduled' && <span className="text-[11px] text-fg-dim">{new Date(p.release_date).toLocaleDateString()}</span>}</div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

function Clips() {
  const { data, loading, reload } = useFetch('/creator/discovery-clips');
  const parents = useFetch('/creator/content');
  const [open, setOpen] = useState(false), [f, setF] = useState({ title: '', description: '', clip_type: 'trailer', parent_production_id: '', video_asset_id: null, age_rating: 'PG' }), [busy, setBusy] = useState(false);
  const toast = useToast();
  if (loading) return <PageLoader />;
  const create = async () => { setBusy(true); try { const c = await post('/creator/discovery-clips', { ...f, parent_production_id: f.parent_production_id || null }); if (c.status === 'draft') await post(`/creator/discovery-clips/${c.id}/submit`); setOpen(false); reload(); toast('Clip created — it will be submitted once processing finishes', 'success'); } catch (e) { toast(e, 'error'); } finally { setBusy(false); } };
  return (
    <div>
      <div className="flex items-center justify-between mb-4"><h1 className="font-display text-2xl font-bold">Discovery Clips</h1><button onClick={() => setOpen(true)} className="btn btn-brand btn-sm"><Plus size={15} />New clip</button></div>
      <p className="text-sm text-fg-muted mb-4">Vertical 9:16 trailers, teasers, excerpts and micro-dramas (up to 3 minutes) that appear in the Discover feed and link viewers to your full productions.</p>
      {!data.length ? <Empty icon={Clapperboard} title="No clips yet" /> : <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">{data.map((c) => (
        <div key={c.id} className="relative aspect-[9/16] rounded-xl overflow-hidden bg-ink-700">
          {(c.poster_url || c.thumbnail_url) && <img src={c.poster_url || c.thumbnail_url} alt="" className="absolute inset-0 w-full h-full object-cover" />}
          <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-transparent" />
          <div className="absolute top-2 left-2"><StatusPill status={c.status} /></div>
          <div className="absolute bottom-2 left-2 right-2"><div className="text-xs font-medium line-clamp-2">{c.title}</div><div className="text-[11px] text-fg-muted">{c.likes} likes{c.parent_title ? ` · ${c.parent_title}` : ''}</div>
            <div className="flex gap-1 mt-1">{['draft', 'changes_required'].includes(c.status) && c.video_status === 'ready' && <button onClick={async () => { await post(`/creator/discovery-clips/${c.id}/submit`); reload(); }} className="chip h-7 text-[11px]"><Send size={11} />Submit</button>}
              <button onClick={async () => { await del(`/creator/discovery-clips/${c.id}`); reload(); }} className="chip h-7 text-[11px]"><Trash2 size={11} /></button></div></div>
        </div>))}</div>}
      <Sheet open={open} onClose={() => setOpen(false)} wide title="New discovery clip" footer={<button className="btn btn-brand w-full" disabled={busy || !f.title || !f.video_asset_id} onClick={create}>{busy && <Spinner />}Create & submit</button>}>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Title" className="sm:col-span-2"><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
          <Field label="Type"><select className="input" value={f.clip_type} onChange={(e) => setF({ ...f, clip_type: e.target.value })}>{['trailer', 'teaser', 'excerpt', 'highlight', 'short_film', 'micro_drama', 'promo'].map((t) => <option key={t} value={t}>{t.replace('_', ' ')}</option>)}</select></Field>
          <Field label="Links to"><select className="input" value={f.parent_production_id} onChange={(e) => setF({ ...f, parent_production_id: e.target.value })}><option value="">Standalone</option>{parents.data?.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</select></Field>
          <Field label="Caption" className="sm:col-span-2"><textarea className="input min-h-[60px]" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
          <Field label="Age rating"><select className="input" value={f.age_rating} onChange={(e) => setF({ ...f, age_rating: e.target.value })}>{['G', 'PG', 'PG-13', '16+', '18+'].map((r) => <option key={r}>{r}</option>)}</select></Field>
          <div className="sm:col-span-2"><VideoUpload purpose="clip" value={f.video_asset_id} onChange={(v) => setF((x) => ({ ...x, video_asset_id: v }))} label="Vertical video (9:16 preferred, ≤ 3 min)" /></div>
        </div>
      </Sheet>
    </div>
  );
}

function Uploads() {
  const { data, loading, reload } = useFetch('/creator/uploads');
  if (loading) return <PageLoader />;
  return (
    <div>
      <h1 className="font-display text-2xl font-bold mb-4">Upload Centre</h1>
      <div className="card p-5 mb-5"><VideoUpload label="Upload a video to your library" onChange={() => setTimeout(reload, 500)} /><p className="text-xs text-fg-dim mt-2">Uploaded videos can be attached to movies, episodes or clips. Files are validated, scanned and transcoded to 240p–1080p HLS (never upscaled beyond the source).</p></div>
      <div className="card divide-y divide-white/[.05]">{data.map((a) => (
        <div key={a.id} className="flex items-center gap-3 p-3">
          {a.thumbnail_url ? <img src={a.thumbnail_url} alt="" className="w-20 aspect-video rounded object-cover" /> : <div className="w-20 aspect-video rounded bg-ink-600" />}
          <div className="min-w-0 flex-1"><div className="text-sm font-medium truncate">{a.original_name}</div><div className="text-xs text-fg-dim">{a.purpose} · {a.duration_seconds ? dur(a.duration_seconds) : '—'} · {a.renditions?.map((r) => `${r}p`).join(' ') || ''} · {ago(a.created_at)}</div>{a.failure_reason && <div className="text-xs text-bad">{a.failure_reason}</div>}</div>
          <StatusPill status={a.processing_status} />
          {a.processing_status === 'failed' && <button className="btn btn-ghost btn-sm" onClick={async () => { await post(`/creator/uploads/${a.id}/retry`).catch(() => {}); reload(); }}>Retry</button>}
        </div>))}</div>
    </div>
  );
}

function Analytics() {
  const [range, setRange] = useState(30), [pid, setPid] = useState('');
  const from = new Date(Date.now() - (range - 1) * 864e5).toISOString().slice(0, 10);
  const q = `from=${from}${pid ? `&production_id=${pid}` : ''}`;
  const { data, loading } = useFetch(`/creator/analytics?${q}`, [q]);
  const content = useFetch('/creator/content');
  const exportCsv = async () => { const r = await api(`/creator/analytics/export.csv?${q}`, { raw: true }); const b = await r.blob(); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'tazam-analytics.csv'; a.click(); };
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-3 flex-wrap"><h1 className="font-display text-2xl font-bold">Analytics</h1>
        <div className="flex gap-2 flex-wrap items-center">
          <select className="input h-9 w-auto text-sm" value={pid} onChange={(e) => setPid(e.target.value)}><option value="">All productions</option>{content.data?.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</select>
          <Tabs value={range} onChange={setRange} tabs={[{ value: 7, label: '7d' }, { value: 30, label: '30d' }, { value: 90, label: '90d' }]} />
          <button onClick={exportCsv} className="btn btn-ghost btn-sm"><Download size={14} />CSV</button>
        </div>
      </div>
      {loading ? <PageLoader /> : <>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Stat label="Unique viewers" value={compact(data.summary.unique_viewers)} sub={`${data.summary.returning_viewers} returning`} />
          <Stat label="Qualified streams" value={compact(data.summary.qualified_streams)} sub={`${data.summary.total_streams} sessions`} />
          <Stat label="Watch hours" value={data.summary.watch_hours} sub={`avg ${dur(data.summary.avg_view_seconds)} / view`} />
          <Stat label="Completion rate" value={`${Math.round(data.summary.completion_rate * 100)}%`} />
          <Stat label="Likes · comments" value={`${data.engagement.likes} · ${data.engagement.comments}`} sub={`${data.engagement.saves} saves`} />
          <Stat label="Avg rating" value={data.engagement.avg_rating || '—'} />
          <Stat label="New followers" value={data.engagement.new_followers} />
          <Stat label="Trailer → title" value={`${Math.round(data.conversion.trailer_to_title_rate * 100)}%`} sub={`${data.conversion.converted} of ${data.conversion.clip_viewers} clip viewers`} />
        </div>
        <div className="card p-5"><h2 className="font-semibold mb-4">Daily viewers</h2><Bars title="Daily viewers" data={data.daily} value={(d) => d.viewers} label={(d) => new Date(String(d.date).slice(0, 10) + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} format={(v) => `${v} viewers`} /></div>
        <div className="grid md:grid-cols-2 gap-4">
          <div className="card p-5"><h2 className="font-semibold mb-1">Drop-off points</h2><p className="text-xs text-fg-dim mb-4">Where sessions ended, by % of runtime</p><Bars title="Sessions ending at each 10% of runtime" data={data.dropoff} value={(d) => d.sessions} label={(d) => `${d.at_percent - 10}–${d.at_percent}%`} format={(v) => `${v} sessions`} height={130} /></div>
          <div className="card p-5"><h2 className="font-semibold mb-4">Devices</h2><HBars data={data.devices} label={(d) => d.device} value={(d) => d.viewers} format={(v) => `${v}`} /><h2 className="font-semibold mt-6 mb-1">Countries</h2><p className="text-xs text-fg-dim mb-3">Aggregated; countries with fewer than 5 viewers are grouped for privacy.</p><HBars data={data.geography} label={(d) => d.country} value={(d) => d.viewers} /></div>
        </div>
        {data.episode_retention.length > 0 && <div className="card p-5"><h2 className="font-semibold mb-1">Episode retention</h2><p className="text-xs text-fg-dim mb-4">% of episode-1 viewers who watched each episode</p><Bars title="Episode retention" data={data.episode_retention} value={(d) => d.retention} label={(d) => `S${d.season_number}E${d.episode_number}`} format={(v) => `${v}%`} height={130} /></div>}
        <div className="card overflow-x-auto"><table className="table"><thead><tr><th>Title</th><th>Viewers</th><th>Watch hours</th><th>Completion</th></tr></thead><tbody>{data.titles.map((t) => <tr key={t.id}><td>{t.title}</td><td className="tabular-nums">{t.viewers}</td><td className="tabular-nums">{hours(t.watch_seconds)}</td><td className="tabular-nums">{Math.round(t.completion_rate * 100)}%</td></tr>)}</tbody></table></div>
      </>}
    </div>
  );
}

function Earnings() {
  const { data, loading } = useFetch('/creator/earnings');
  if (loading) return <PageLoader />;
  const label = { subscription: 'Premium subscriptions (user-centric)', premiere_purchase: 'Premiere purchases', premiere_rental: 'Premiere rentals', fanclub: 'Fan club memberships', tip: 'Tips', reserve_distribution: 'Undistributed reserve share', adjustment: 'Refund / chargeback adjustments' };
  return (
    <div className="flex flex-col gap-5">
      <h1 className="font-display text-2xl font-bold">Earnings</h1>
      <div className="grid sm:grid-cols-3 gap-3">
        <Stat label="Estimated (open subscription periods)" value={money(data.estimated_cents)} sub="Not final until the period closes" />
        {data.rules.map((r) => r.revenue_type !== 'advertising' && <Stat key={r.revenue_type} label={`${r.revenue_type} share · v${r.version}`} value={`${r.creator_bps / 100}%`} sub={`Platform ${r.platform_bps / 100}%`} />)}
      </div>
      <div className="card p-5"><h2 className="font-semibold mb-4">Revenue by source</h2><HBars data={data.by_type} label={(d) => label[d.source] || d.source} value={(d) => Math.max(0, Number(d.cents))} format={(v) => money(v)} /></div>
      <div className="card p-5 text-sm text-fg-muted"><b className="text-fg">How subscription earnings work.</b> Each subscriber’s net payment (after tax, fees and refunds) × 75% is split between the creators <i>that subscriber</i> watched, in proportion to qualified watch time on standard-premium titles. Trailers, paused or background playback, self-views and suspicious activity never count.</div>
      <div className="card overflow-x-auto"><h2 className="font-semibold p-4 pb-0">Statements</h2><table className="table"><thead><tr><th>Period</th><th>Subscriptions</th><th>Direct</th><th>Reserve</th><th>Adjustments</th><th>Net</th></tr></thead>
        <tbody>{data.statements.map((s) => <tr key={s.id}><td>{new Date(s.starts_at).toLocaleString(undefined, { month: 'long', year: 'numeric' })}</td><td className="tabular-nums">{money(s.subscription_cents)}</td><td className="tabular-nums">{money(s.direct_cents)}</td><td className="tabular-nums">{money(s.reserve_cents)}</td><td className="tabular-nums">{money(s.adjustment_cents)}</td><td className="tabular-nums font-semibold">{money(s.net_cents)}</td></tr>)}
          {!data.statements.length && <tr><td colSpan={6} className="text-fg-dim">No settled periods yet.</td></tr>}</tbody></table></div>
      <div className="card overflow-x-auto"><h2 className="font-semibold p-4 pb-0">Recent allocations</h2><table className="table"><thead><tr><th>Date</th><th>Source</th><th>Watch share</th><th>Exact</th><th>Credited</th><th>Rule</th></tr></thead>
        <tbody>{data.recent.map((a, i) => <tr key={i}><td>{new Date(a.created_at).toLocaleDateString()}</td><td>{label[a.kind === 'creator' ? a.purpose : a.kind] || a.kind}</td><td className="tabular-nums">{a.total_watch_seconds ? `${Math.round((a.eligible_watch_seconds / a.total_watch_seconds) * 100)}% of ${dur(Number(a.total_watch_seconds))}` : '—'}</td><td className="tabular-nums text-fg-dim">${(Number(a.exact_amount) / 100).toFixed(4)}</td><td className="tabular-nums">{money(a.allocated_cents)}</td><td>v{a.rule_version}</td></tr>)}</tbody></table></div>
    </div>
  );
}

function WalletPage() {
  const { data, loading, reload } = useFetch('/creator/wallet');
  const [amt, setAmt] = useState(''), [acct, setAcct] = useState(false), [busy, setBusy] = useState(false), [a, setA] = useState({ method: 'bank', bank_name: '', account_name: '', account_number: '' });
  const toast = useToast();
  if (loading) return <PageLoader />;
  const withdraw = async () => { setBusy(true); try { await post('/creator/withdrawals', { amount_cents: Math.round(Number(amt) * 100) }, { headers: { 'Idempotency-Key': `wd-${amt}-${Math.floor(Date.now() / 30000)}` } }); setAmt(''); reload(); toast('Withdrawal requested — funds reserved', 'success'); } catch (e) { toast(e, 'error'); } finally { setBusy(false); } };
  const ok = data.eligibility.verified && data.eligibility.monetization_enabled && data.payout_accounts.length > 0;
  return (
    <div className="flex flex-col gap-5">
      <h1 className="font-display text-2xl font-bold">Wallet</h1>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Available" value={money(data.available_cents)} icon={WalletIcon} accent="text-ok" />
        <Stat label="Pending settlement" value={money(data.pending_cents)} sub={`${data.settlement_hold_days}-day hold after period close`} />
        <Stat label="Reserved (withdrawals)" value={money(data.reserved_cents)} />
        <Stat label="Lifetime · paid out" value={money(data.lifetime_cents)} sub={`${money(data.paid_out_cents)} paid out`} />
      </div>
      {data.held_cents > 0 && <div className="rounded-xl border border-warn/30 bg-warn/10 p-3 text-sm">{money(data.held_cents)} is on hold pending a review. Held funds are never confiscated without a decision you can appeal.</div>}
      <div className="grid md:grid-cols-2 gap-4">
        <div className="card p-5">
          <h2 className="font-semibold">Request withdrawal</h2>
          <p className="text-xs text-fg-dim mt-1">Minimum {money(data.min_withdrawal_cents)}. Funds are reserved immediately to prevent duplicates, then reviewed by finance.</p>
          <div className="flex gap-2 mt-4"><div className="relative flex-1"><span className="absolute left-3 top-1/2 -translate-y-1/2 text-fg-dim">$</span><input type="number" min={data.min_withdrawal_cents / 100} step="0.01" className="input pl-7" value={amt} onChange={(e) => setAmt(e.target.value)} placeholder={(data.available_cents / 100).toFixed(2)} /></div>
            <button onClick={withdraw} disabled={!ok || busy || !amt} className="btn btn-brand">{busy && <Spinner />}Withdraw</button></div>
          {!ok && <p className="text-xs text-warn mt-2">{!data.eligibility.verified ? 'Identity verification required. ' : ''}{!data.payout_accounts.length ? 'Add a payout account first.' : ''}</p>}
        </div>
        <div className="card p-5">
          <div className="flex items-center justify-between"><h2 className="font-semibold">Payout accounts</h2><button onClick={() => setAcct(true)} className="btn btn-ghost btn-sm"><Plus size={14} />Add</button></div>
          <div className="mt-3 flex flex-col gap-2">{data.payout_accounts.map((p) => <div key={p.id} className="flex items-center gap-3 text-sm p-2 rounded-lg bg-white/[.03]"><span className="flex-1">{p.bank_name || p.method} · {p.account_name} · ••{p.account_last4}</span>{p.is_default && <span className="badge bg-white/10">Default</span>}<StatusPill status={p.verification_status === 'verified' ? 'approved' : 'pending'} /></div>)}
            {!data.payout_accounts.length && <p className="text-sm text-fg-dim">No payout account yet.</p>}</div>
        </div>
      </div>
      <div className="card overflow-x-auto"><h2 className="font-semibold p-4 pb-0">Withdrawals</h2><table className="table"><thead><tr><th>Requested</th><th>Amount</th><th>Status</th><th>Note</th><th>Receipt</th></tr></thead>
        <tbody>{data.withdrawals.map((w) => <tr key={w.id}><td>{new Date(w.created_at).toLocaleDateString()}</td><td className="tabular-nums">{money(w.amount_cents)}</td><td><StatusPill status={w.status} /></td><td className="text-fg-dim text-xs">{w.reason}</td><td className="text-xs text-fg-dim">{w.status === 'paid' ? w.id.slice(0, 8).toUpperCase() : ''}</td></tr>)}
          {!data.withdrawals.length && <tr><td colSpan={5} className="text-fg-dim">No withdrawals yet.</td></tr>}</tbody></table></div>
      <Sheet open={acct} onClose={() => setAcct(false)} title="Add payout account" footer={<button className="btn btn-brand w-full" onClick={async () => { try { await post('/creator/payout-accounts', a); setAcct(false); reload(); } catch (e) { toast(e, 'error'); } }}>Save account</button>}>
        <div className="flex flex-col gap-3">
          <Field label="Method"><select className="input" value={a.method} onChange={(e) => setA({ ...a, method: e.target.value })}><option value="bank">Bank transfer</option><option value="mobile_money">Mobile money</option><option value="paypal">PayPal</option></select></Field>
          <Field label={a.method === 'bank' ? 'Bank' : 'Provider'}><input className="input" value={a.bank_name} onChange={(e) => setA({ ...a, bank_name: e.target.value })} /></Field>
          <Field label="Account name"><input className="input" value={a.account_name} onChange={(e) => setA({ ...a, account_name: e.target.value })} /></Field>
          <Field label="Account number / phone / email" hint="Tokenised with the payout provider — only the last 4 digits are stored."><input className="input" value={a.account_number} onChange={(e) => setA({ ...a, account_number: e.target.value })} /></Field>
        </div>
      </Sheet>
    </div>
  );
}

function Audience() {
  const { data, loading } = useFetch('/creator/audience');
  if (loading) return <PageLoader />;
  return (
    <div className="flex flex-col gap-5">
      <h1 className="font-display text-2xl font-bold">Audience</h1>
      <div className="grid sm:grid-cols-2 gap-3"><Stat label="Followers" value={data.growth.at(-1)?.followers ?? 0} icon={Users} /><Stat label="Fan club members" value={data.fanclub_members} icon={Crown} /></div>
      <div className="card p-5"><h2 className="font-semibold mb-4">Follower growth</h2><Bars title="Followers" data={data.growth} value={(d) => d.followers} label={(d) => new Date(String(d.date).slice(0, 10) + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} format={(v) => `${v} followers`} height={130} /></div>
      <div className="card p-5"><h2 className="font-semibold mb-3">Recent followers</h2><div className="flex flex-col gap-2">{data.recent_followers.map((f, i) => <div key={i} className="flex items-center gap-3 text-sm"><Avatar src={f.avatar_url} name={f.username} size={32} />@{f.username}<span className="ml-auto text-xs text-fg-dim">{ago(f.created_at)}</span></div>)}</div></div>
    </div>
  );
}

function Comments() {
  const { data, loading, reload } = useFetch('/creator/comments');
  if (loading) return <PageLoader />;
  return (
    <div><h1 className="font-display text-2xl font-bold mb-4">Comments</h1>
      {!data.length ? <Empty icon={MessageSquare} title="No comments yet" /> : <div className="card divide-y divide-white/[.05]">{data.map((c) => (
        <div key={c.id} className="flex gap-3 p-3"><Avatar src={c.avatar_url} name={c.username} size={34} /><div className="min-w-0 flex-1"><div className="text-xs text-fg-dim">@{c.username} on <b className="text-fg-muted">{c.target_title}</b> · {ago(c.created_at)}</div><p className="text-sm mt-0.5">{c.body}</p></div>
          {c.status === 'visible' ? <button onClick={async () => { await del(`/comments/${c.id}`); reload(); }} className="btn btn-ghost btn-sm">Hide</button> : <StatusPill status={c.status} />}</div>))}</div>}
    </div>
  );
}

function SettingsPage({ me, reload }) {
  const c = me.profile;
  const [f, setF] = useState({ display_name: c.display_name, biography: c.biography, avatar_url: c.avatar_url, banner_url: c.banner_url || '', payout_currency: c.payout_currency, fanclub_price_cents: c.fanclub_price_cents || '', fanclub_perks: c.fanclub_perks || '' });
  const team = useFetch('/creator/team');
  const [member, setMember] = useState({ username: '', permission_role: 'editor' });
  const toast = useToast();
  const save = async () => { try { await patch('/creator/profile', { ...f, fanclub_price_cents: f.fanclub_price_cents ? Number(f.fanclub_price_cents) : null, banner_url: f.banner_url || undefined }); toast('Profile saved', 'success'); reload(); } catch (e) { toast(e, 'error'); } };
  return (
    <div className="flex flex-col gap-5 max-w-3xl">
      <h1 className="font-display text-2xl font-bold">Settings</h1>
      <div className="card p-5 grid sm:grid-cols-[160px_1fr] gap-4">
        <ImageUpload label="Avatar / logo" aspect="1/1" value={f.avatar_url} onChange={(v) => setF({ ...f, avatar_url: v })} />
        <ImageUpload label="Profile banner (3:1)" aspect="3/1" value={f.banner_url} onChange={(v) => setF({ ...f, banner_url: v })} />
        <Field label="Display name" className="sm:col-span-2"><input className="input" value={f.display_name} onChange={(e) => setF({ ...f, display_name: e.target.value })} /></Field>
        <Field label="Biography" className="sm:col-span-2"><textarea className="input" value={f.biography} onChange={(e) => setF({ ...f, biography: e.target.value })} /></Field>
        <Field label="Payout currency"><select className="input" value={f.payout_currency} onChange={(e) => setF({ ...f, payout_currency: e.target.value })}>{['USD', 'NGN', 'GHS', 'KES', 'ZAR', 'GBP', 'EUR'].map((x) => <option key={x}>{x}</option>)}</select></Field>
        <div className="text-sm text-fg-muted self-end">Public profile: <Link to={`/c/${c.handle}`} className="text-brand">tazam/c/{c.handle}</Link></div>
      </div>
      <div className="card p-5 grid sm:grid-cols-2 gap-4">
        <h2 className="sm:col-span-2 font-semibold">Fan club</h2>
        <Field label="Monthly price (USD, max $5)" hint="Leave empty to disable"><input type="number" step="0.01" max="5" className="input" value={f.fanclub_price_cents ? (f.fanclub_price_cents / 100).toFixed(2) : ''} onChange={(e) => setF({ ...f, fanclub_price_cents: e.target.value ? Math.round(Number(e.target.value) * 100) : '' })} disabled={!c.monetization_enabled} /></Field>
        <Field label="Member perks"><input className="input" value={f.fanclub_perks} onChange={(e) => setF({ ...f, fanclub_perks: e.target.value })} placeholder="Early episodes, behind-the-scenes…" /></Field>
      </div>
      <button onClick={save} className="btn btn-brand self-start">Save settings</button>
      {c.is_studio && <div className="card p-5">
        <h2 className="font-semibold mb-3">Studio team</h2>
        <div className="flex flex-col gap-2 mb-4">{team.data?.map((m) => <div key={m.user_id} className="flex items-center gap-3 text-sm"><span className="flex-1">@{m.username} · {m.full_name}</span><span className="badge bg-white/10 normal-case">{m.permission_role.replace('_', ' ')}</span>{m.permission_role !== 'owner' && <button onClick={async () => { await del(`/creator/team/${m.user_id}`); team.reload(); }} className="text-fg-dim hover:text-bad"><Trash2 size={15} /></button>}</div>)}</div>
        <div className="flex gap-2 flex-wrap"><input className="input flex-1 min-w-[140px]" placeholder="username" value={member.username} onChange={(e) => setMember({ ...member, username: e.target.value })} />
          <select className="input w-auto" value={member.permission_role} onChange={(e) => setMember({ ...member, permission_role: e.target.value })}><option value="content_manager">Content manager</option><option value="editor">Editor</option><option value="analytics_viewer">Analytics viewer</option></select>
          <button className="btn btn-ghost" onClick={async () => { try { await post('/creator/team', member); team.reload(); setMember({ ...member, username: '' }); } catch (e) { toast(e, 'error'); } }}>Add</button></div>
      </div>}
    </div>
  );
}

export default function Studio() {
  const { user } = useAuth();
  const me = useFetch('/creator/me', [getStudio()]);
  const [, force] = useState(0);
  if (me.loading) return <PageLoader />;
  const c = me.data?.profile;
  if (!c && !me.data?.studios?.length) return <Navigate to="/become-creator" replace />;
  if (c && c.status !== 'approved' && !getStudio()) return (
    <div className="max-w-xl mx-auto px-4 pt-12 text-center">
      <StatusPill status={c.status} />
      <h1 className="font-display text-2xl font-bold mt-3">{c.status === 'under_review' || c.status === 'pending' ? 'Your application is under review' : `Your creator account is ${c.status.replace('_', ' ')}`}</h1>
      <p className="text-fg-muted mt-2">{c.review_note || 'We’ll notify you as soon as there’s an update. Most reviews finish within 48 hours.'}</p>
      {c.status === 'rejected' && <Link to="/become-creator" className="btn btn-brand mt-6">Update & re-apply</Link>}
    </div>
  );
  const studios = me.data.studios || [];
  return (
    <div className="px-4 md:px-8 lg:px-10 pt-4 md:pt-8 max-w-[1500px] mx-auto">
      <div className="flex items-center gap-3 mb-4">
        <span className="badge bg-brand text-white">Creator Studio</span>
        {studios.length > 0 && <select className="input h-8 w-auto text-xs" value={getStudio() || ''} onChange={(e) => { setStudio(e.target.value || null); force((x) => x + 1); me.reload(); window.location.reload(); }}>
          <option value="">{c?.display_name || user.full_name}</option>{studios.map((s) => <option key={s.id} value={s.id}>{s.display_name} ({s.permission_role.replace('_', ' ')})</option>)}</select>}
      </div>
      <div className="grid lg:grid-cols-[200px_1fr] gap-6">
        <nav className="scroller lg:flex-col lg:overflow-visible gap-1 -mx-4 px-4 lg:mx-0 lg:px-0 lg:sticky lg:top-6 self-start" aria-label="Studio">
          {NAV.map(([to, l, I]) => <NavLink key={to} to={`/studio${to ? '/' + to : ''}`} end={!to} className={({ isActive }) => cx('flex items-center gap-2.5 h-9 px-3 rounded-lg text-sm font-medium whitespace-nowrap shrink-0', isActive ? 'bg-white/[.08] text-fg' : 'text-fg-muted hover:text-fg hover:bg-white/[.04]')}><I size={16} />{l}</NavLink>)}
        </nav>
        <div className="min-w-0 pb-10">
          <Routes>
            <Route index element={<Dashboard />} />
            <Route path="content" element={<ContentList kind="movie" />} />
            <Route path="content/new" element={<ContentEditor kind="movie" creator={c} />} />
            <Route path="content/:id" element={<ContentEditor creator={c} />} />
            <Route path="series" element={<ContentList kind="series" />} />
            <Route path="series/new" element={<ContentEditor kind="series" creator={c} />} />
            <Route path="clips" element={<Clips />} />
            <Route path="uploads" element={<Uploads />} />
            <Route path="analytics" element={<Analytics />} />
            <Route path="earnings" element={<Earnings />} />
            <Route path="wallet" element={<WalletPage />} />
            <Route path="audience" element={<Audience />} />
            <Route path="comments" element={<Comments />} />
            <Route path="settings" element={c ? <SettingsPage me={me.data} reload={me.reload} /> : <Empty title="Owner only" />} />
          </Routes>
        </div>
      </div>
    </div>
  );
}
