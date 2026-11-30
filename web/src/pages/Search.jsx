import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { Search as SearchIcon, X, TrendingUp, Clock, Film } from 'lucide-react';
import { api, del } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { PosterCard, Grid } from '../components/cards.jsx';
import { Avatar, Verified, Empty, Spinner, Tabs } from '../components/ui.jsx';

export default function Search() {
  const [sp, setSp] = useSearchParams();
  const q = sp.get('q') || '';
  const [text, setText] = useState(q), [sug, setSug] = useState([]), [res, setRes] = useState(null), [meta, setMeta] = useState(null), [busy, setBusy] = useState(false), [kind, setKind] = useState('');
  const { user } = useAuth();
  const nav = useNavigate();
  const inp = useRef(null);
  useEffect(() => { inp.current?.focus(); api('/search/meta').then(setMeta).catch(() => {}); }, []);
  useEffect(() => {
    if (!q) { setRes(null); return; }
    setBusy(true);
    api(`/search?q=${encodeURIComponent(q)}${kind ? `&kind=${kind}` : ''}`).then(setRes).finally(() => setBusy(false));
  }, [q, kind]);
  useEffect(() => {
    if (text.length < 2 || text === q) { setSug([]); return; }
    const t = setTimeout(() => api(`/search/suggest?q=${encodeURIComponent(text)}`).then(setSug).catch(() => {}), 180);
    return () => clearTimeout(t);
  }, [text, q]);
  const go = (v) => { setText(v); setSug([]); setSp(v ? { q: v } : {}); };
  return (
    <div className="px-4 md:px-8 lg:px-10 pt-4 md:pt-8 max-w-[1600px] mx-auto">
      <form onSubmit={(e) => { e.preventDefault(); go(text.trim()); }} className="relative max-w-2xl">
        <SearchIcon size={19} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-fg-dim" />
        <input ref={inp} className="input h-12 pl-11 pr-10 text-base" placeholder="Movies, series, episodes, creators, genres…" value={text} onChange={(e) => setText(e.target.value)} aria-label="Search" enterKeyHint="search" />
        {text && <button type="button" onClick={() => go('')} className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-fg-dim" aria-label="Clear"><X size={18} /></button>}
        {sug.length > 0 && (
          <div className="absolute z-20 top-full mt-1 inset-x-0 card bg-ink-800 p-1.5 shadow-2xl">
            {sug.map((s, i) => (
              <button key={i} type="button" onClick={() => (s.type === 'creator' ? nav(`/c/${s.slug}`) : s.type === 'genre' ? nav(`/cinema?genre=${s.slug}`) : nav(s.kind === 'series' ? `/series/${s.slug}` : `/title/${s.slug}`))}
                className="w-full text-left px-3 py-2 rounded-lg hover:bg-white/[.06] flex items-center gap-2 text-sm"><span className="text-[10px] uppercase text-fg-dim w-14">{s.type}</span>{s.label}</button>
            ))}
          </div>
        )}
      </form>
      {!q && meta && (
        <div className="mt-6 grid md:grid-cols-2 gap-6 max-w-2xl">
          {meta.recent?.length > 0 && <div><div className="flex items-center justify-between mb-2"><h3 className="text-sm font-semibold text-fg-muted flex items-center gap-1.5"><Clock size={14} />Recent</h3><button className="text-xs text-fg-dim hover:text-fg" onClick={async () => { await del('/search/recent'); setMeta({ ...meta, recent: [] }); }}>Clear</button></div>
            <div className="flex flex-wrap gap-2">{meta.recent.map((r) => <button key={r} onClick={() => go(r)} className="chip">{r}</button>)}</div></div>}
          <div><h3 className="text-sm font-semibold text-fg-muted mb-2 flex items-center gap-1.5"><TrendingUp size={14} />Trending searches</h3>
            <div className="flex flex-wrap gap-2">{(meta.trending.length ? meta.trending : ['afrofuturism', 'kingdom of ash', 'animation', 'thriller', 'romance']).map((r) => <button key={r} onClick={() => go(r)} className="chip">{r}</button>)}</div></div>
        </div>
      )}
      {q && (
        <div className="mt-6">
          <Tabs className="mb-5" value={kind} onChange={setKind} tabs={[{ value: '', label: 'All' }, { value: 'movie', label: 'Movies' }, { value: 'series', label: 'Series' }]} />
          {busy && !res ? <div className="py-16 grid place-items-center"><Spinner /></div> : res && (
            !res.productions.length && !res.creators.length && !res.episodes.length ? <Empty icon={Film} title={`No results for “${q}”`}>Check the spelling or try a genre like “Sci-fi”.</Empty> : (
              <div className="flex flex-col gap-8">
                {res.creators.length > 0 && <div><h3 className="font-semibold mb-3">Creators & studios</h3><div className="flex gap-3 overflow-x-auto no-scrollbar">{res.creators.map((c) => (
                  <Link key={c.id} to={`/c/${c.handle}`} className="card p-3 flex items-center gap-3 shrink-0 min-w-[220px]"><Avatar src={c.avatar_url} name={c.display_name} size={44} /><div><div className="font-medium text-sm">{c.display_name} {c.verified && <Verified />}</div><div className="text-xs text-fg-dim">{c.followers} followers</div></div></Link>))}</div></div>}
                {res.productions.length > 0 && <div><h3 className="font-semibold mb-3">Titles</h3><Grid>{res.productions.map((p) => <PosterCard key={p.id} p={p} />)}</Grid></div>}
                {res.episodes.length > 0 && <div><h3 className="font-semibold mb-3">Episodes</h3><div className="grid sm:grid-cols-2 gap-2">{res.episodes.map((e) => (
                  <Link key={e.id} to={`/watch/episode/${e.id}`} className="card p-2 flex gap-3 items-center"><img src={e.thumbnail_url} alt="" className="w-28 aspect-video rounded-md object-cover" /><div><div className="text-sm font-medium">{e.title}</div><div className="text-xs text-fg-dim">{e.series_title} · S{e.season_number} E{e.episode_number}</div></div></Link>))}</div></div>}
              </div>
            ))}
        </div>
      )}
      {!user && !q && <p className="text-xs text-fg-dim mt-8">Sign in to keep your recent searches.</p>}
    </div>
  );
}
