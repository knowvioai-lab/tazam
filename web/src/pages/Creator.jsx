import { useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { Share2, Users, Gift, Play, MapPin, Film } from 'lucide-react';
import { useFetch, useAuth } from '../lib/auth.jsx';
import { post, money, compact } from '../lib/api.js';
import { PageLoader, ErrorState, Avatar, Verified, Tabs, Sheet, Empty, useToast, cx } from '../components/ui.jsx';
import { PosterCard, Grid } from '../components/cards.jsx';
import { ReportButton, share } from '../components/Social.jsx';
import { useCheckout } from '../components/Player.jsx';

export default function Creator() {
  const { handle } = useParams();
  const { user } = useAuth();
  const { data: c, loading, error, reload, setData } = useFetch(`/creators/${handle}`, [user?.id]);
  const [tab, setTab] = useState('latest'), [tip, setTip] = useState(false), [amt, setAmt] = useState(500);
  const toast = useToast();
  const nav = useNavigate();
  const checkout = useCheckout();
  if (loading) return <PageLoader />;
  if (error) return <ErrorState error={error} retry={reload} />;
  const follow = async () => {
    if (!user) return nav(`/login?next=/c/${c.handle}`);
    try { const r = await post(`/follows/creators/${c.id}`); setData((d) => ({ ...d, followers: r.followers, viewer: { ...d.viewer, following: r.following } })); } catch (e) { toast(e, 'error'); }
  };
  const lists = { latest: c.latest, movies: c.movies, series: c.series };
  return (
    <div className="pb-8">
      <div className="relative h-36 md:h-60 overflow-hidden"><img src={c.banner_url} alt="" className="w-full h-full object-cover" /><div className="absolute inset-0 bg-gradient-to-t from-ink to-transparent" /></div>
      <div className="px-4 md:px-10 max-w-[1400px] mx-auto -mt-12 md:-mt-16 relative">
        <div className="flex flex-col md:flex-row md:items-end gap-4">
          <div className="p-1 rounded-full bg-brand w-fit"><Avatar src={c.avatar_url} name={c.display_name} size={104} className="ring-4 ring-ink" /></div>
          <div className="flex-1 min-w-0">
            <h1 className="font-display text-2xl md:text-3xl font-bold">{c.display_name} {c.verified && <Verified />}</h1>
            <div className="text-sm text-fg-muted">@{c.handle} · {c.is_studio ? 'Production studio' : 'AI filmmaker'} · <MapPin size={12} className="inline -mt-0.5" /> {c.country}</div>
            <div className="flex gap-5 mt-2 text-sm"><span><b>{compact(c.followers)}</b> <span className="text-fg-muted">followers</span></span><span><b>{compact(c.total_streams)}</b> <span className="text-fg-muted">qualified streams</span></span><span><b>{c.movies.length + c.series.length}</b> <span className="text-fg-muted">titles</span></span></div>
          </div>
          <div className="flex flex-wrap gap-2">
            {!c.viewer?.is_owner && <button onClick={follow} className={cx('btn', c.viewer?.following ? 'btn-ghost' : 'btn-primary')}>{c.viewer?.following ? 'Following' : 'Follow'}</button>}
            {c.fanclub_price_cents && !c.viewer?.is_owner && (c.viewer?.fanclub_member ? <span className="btn btn-ghost pointer-events-none"><Users size={16} />Fan club member</span>
              : <button onClick={() => (user ? checkout(`/fanclubs/${c.id}/join`, { return_to: `/c/${c.handle}` }) : nav(`/login?next=/c/${c.handle}`))} className="btn btn-brand"><Users size={16} />Join fan club · {money(c.fanclub_price_cents)}/mo</button>)}
            {c.monetization_enabled && !c.viewer?.is_owner && <button onClick={() => (user ? setTip(true) : nav(`/login?next=/c/${c.handle}`))} className="btn btn-ghost"><Gift size={16} />Tip</button>}
            <button onClick={() => share('creator', c.id, c.display_name, toast)} className="btn btn-ghost w-11 px-0" aria-label="Share"><Share2 size={17} /></button>
          </div>
        </div>
        <p className="text-[15px] text-fg/85 mt-4 max-w-3xl">{c.biography}</p>
        {c.fanclub_perks && <p className="text-xs text-fg-dim mt-2">Fan club perks: {c.fanclub_perks}</p>}
        <Tabs className="mt-6 mb-5" value={tab} onChange={setTab} tabs={[{ value: 'latest', label: 'Latest' }, { value: 'movies', label: 'Movies', count: c.movies.length }, { value: 'series', label: 'Series', count: c.series.length }, { value: 'clips', label: 'Trailers & clips', count: c.clips.length }]} />
        {tab === 'clips' ? (c.clips.length ? <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2">{c.clips.map((cl) => (
          <Link key={cl.id} to={`/discover?clip=${cl.id}`} className="relative aspect-[9/16] rounded-xl overflow-hidden bg-ink-700"><img src={cl.poster_url} alt="" loading="lazy" className="w-full h-full object-cover" /><div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent" /><div className="absolute bottom-2 left-2 right-2 text-xs font-medium line-clamp-2 flex gap-1"><Play size={12} fill="currentColor" className="shrink-0 mt-0.5" />{cl.title}</div></Link>))}</div>
          : <Empty icon={Film} title="No clips yet" />)
          : lists[tab]?.length ? <Grid>{lists[tab].map((p) => <PosterCard key={p.id} p={p} />)}</Grid> : <Empty icon={Film} title="Nothing here yet" />}
        <div className="mt-8"><ReportButton target={{ type: 'creator', id: c.id }} /></div>
      </div>
      <Sheet open={tip} onClose={() => setTip(false)} title={`Tip ${c.display_name}`} footer={<button className="btn btn-brand w-full" onClick={() => checkout('/tips', { creator_id: c.id, amount_cents: amt, return_to: `/c/${c.handle}` })}>Send {money(amt)}</button>}>
        <p className="text-sm text-fg-muted mb-3">90% goes directly to the creator.</p>
        <div className="grid grid-cols-4 gap-2">{[200, 500, 1000, 2000].map((v) => <button key={v} onClick={() => setAmt(v)} className={cx('chip justify-center h-11', amt === v && 'chip-on')}>{money(v)}</button>)}</div>
      </Sheet>
    </div>
  );
}
