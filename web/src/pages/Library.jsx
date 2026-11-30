import { useState } from 'react';
import { Link } from 'react-router-dom';
import { X, Trash2, Bookmark, History, ShoppingBag, Users } from 'lucide-react';
import { useFetch } from '../lib/auth.jsx';
import { del, dur, ago, titleHref } from '../lib/api.js';
import { PageLoader, Tabs, Empty, Avatar, Verified, Confirm, useToast } from '../components/ui.jsx';
import { PosterCard, Grid } from '../components/cards.jsx';

export default function Library() {
  const { data, loading, reload, setData } = useFetch('/library');
  const [tab, setTab] = useState('watchlist');
  const [clear, setClear] = useState(false);
  const toast = useToast();
  if (loading) return <PageLoader />;
  const remove = async (w) => { await del(`/watch-progress/${w.target_id}`); setData((d) => ({ ...d, history: d.history.filter((x) => x.target_id !== w.target_id) })); };
  return (
    <div className="px-4 md:px-8 lg:px-10 pt-4 md:pt-8 max-w-[1600px] mx-auto">
      <h1 className="font-display text-2xl md:text-3xl font-bold mb-4">Library</h1>
      <Tabs className="mb-5" value={tab} onChange={setTab} tabs={[{ value: 'watchlist', label: 'Watchlist', count: data.watchlist.length }, { value: 'history', label: 'History', count: data.history.length },
        { value: 'purchased', label: 'Purchased', count: data.purchased.length }, { value: 'following', label: 'Following', count: data.following.length + data.series_following.length }]} />
      {tab === 'watchlist' && (data.watchlist.length ? <Grid>{data.watchlist.map((p) => <PosterCard key={p.id} p={p} />)}</Grid> : <Empty icon={Bookmark} title="Your watchlist is empty" action={<Link to="/cinema" className="btn btn-ghost">Browse Cinema</Link>}>Tap “My List” on any title to save it for later.</Empty>)}
      {tab === 'history' && (data.history.length ? <>
        <div className="flex justify-end mb-2"><button onClick={() => setClear(true)} className="btn btn-ghost btn-sm"><Trash2 size={14} />Clear history</button></div>
        <div className="flex flex-col gap-1">
          {data.history.map((w) => (
            <div key={w.target_id} className="flex items-center gap-3 p-2 rounded-xl hover:bg-white/[.03]">
              <Link to={`/watch/${w.target_type}/${w.target_id}`} className="relative w-32 md:w-40 aspect-video rounded-lg overflow-hidden shrink-0 bg-ink-700">
                <img src={w.banner_url} alt="" loading="lazy" className="w-full h-full object-cover" />
                <div className="absolute bottom-0 inset-x-0 h-1 bg-white/20"><div className="h-full bg-brand" style={{ width: `${w.completed ? 100 : (w.position_seconds / (w.duration_seconds || 1)) * 100}%` }} /></div>
              </Link>
              <Link to={titleHref(w)} className="min-w-0 flex-1">
                <div className="font-medium text-sm line-clamp-1">{w.title}</div>
                <div className="text-xs text-fg-dim">{w.target_type === 'episode' ? `S${w.season_number} E${w.episode_number} · ${w.episode_title}` : dur(w.duration_seconds)} · {w.completed ? 'Watched' : `${dur(Math.max(0, w.duration_seconds - w.position_seconds))} left`} · {ago(w.updated_at)}</div>
              </Link>
              <button onClick={() => remove(w)} className="p-2 rounded-full hover:bg-white/10 text-fg-dim" aria-label="Remove from history"><X size={17} /></button>
            </div>
          ))}
        </div>
      </> : <Empty icon={History} title="Nothing watched yet">Your viewing history syncs across all your devices.</Empty>)}
      {tab === 'purchased' && (data.purchased.length ? <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">{data.purchased.map((p, i) => (
        <Link key={i} to={titleHref(p)} className="card p-3 flex gap-3 hover:border-brand/40">
          <img src={p.poster_url} alt="" className="w-14 aspect-[2/3] rounded-md object-cover" />
          <div><div className="font-medium text-sm">{p.title}</div><div className="text-xs text-fg-dim mt-1">{p.expires_at ? (new Date(p.expires_at) > new Date() ? `Rental · expires ${new Date(p.expires_at).toLocaleString()}` : 'Rental expired') : 'Purchased · watch any time'}</div></div>
        </Link>))}</div> : <Empty icon={ShoppingBag} title="No purchases">Exclusive premieres you buy or rent appear here.</Empty>)}
      {tab === 'following' && (data.following.length + data.series_following.length ? <div className="flex flex-col gap-6">
        {data.following.length > 0 && <div><h3 className="text-sm font-semibold text-fg-muted mb-2">Creators</h3><div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">{data.following.map((c) => <Link key={c.id} to={`/c/${c.handle}`} className="card p-3 flex items-center gap-3"><Avatar src={c.avatar_url} name={c.display_name} size={40} /><span className="font-medium text-sm">{c.display_name} {c.verified && <Verified />}</span></Link>)}</div></div>}
        {data.series_following.length > 0 && <div><h3 className="text-sm font-semibold text-fg-muted mb-2">Series</h3><Grid>{data.series_following.map((p) => <PosterCard key={p.id} p={{ ...p, kind: 'series' }} />)}</Grid></div>}
      </div> : <Empty icon={Users} title="Not following anyone yet">Follow creators and series to get notified about new releases.</Empty>)}
      <Confirm open={clear} onClose={() => setClear(false)} danger title="Clear viewing history?" confirmLabel="Clear" onConfirm={async () => { await del('/watch-progress'); setClear(false); reload(); toast('History cleared'); }}>This removes Continue Watching and resume positions on all devices.</Confirm>
    </div>
  );
}
