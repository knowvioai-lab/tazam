import { useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { Play, Lock, Crown, Sparkles, Calendar, Bot, Users, CheckCircle2, Clock } from 'lucide-react';
import { useFetch, useAuth } from '../lib/auth.jsx';
import { dur, money } from '../lib/api.js';
import { PageLoader, ErrorState, AccessBadge, Tabs, cx } from '../components/ui.jsx';
import { PosterCard, Row } from '../components/cards.jsx';
import { AIDisclosure, ActionBar, CreatorStrip } from './Title.jsx';
import { useCheckout } from '../components/Player.jsx';

const STATUS = { upcoming: 'Upcoming', ongoing: 'Ongoing', completed: 'Completed', on_hiatus: 'On hiatus', cancelled: 'Cancelled' };

function EpisodeRow({ e, series }) {
  const nav = useNavigate();
  const checkout = useCheckout();
  const prog = e.progress;
  const icon = { free: null, available: null, premium: <Crown size={14} />, exclusive: <Sparkles size={14} />, fanclub: <Users size={14} />, upcoming: <Calendar size={14} />, locked: <Lock size={14} /> }[e.state];
  const label = { free: 'Free', available: null, premium: 'Premium', exclusive: `Early access · ${money(e.price_cents)}`, fanclub: 'Fan club', upcoming: e.release_date ? `Releases ${new Date(e.release_date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : 'Upcoming' }[e.state];
  const playable = e.state === 'free' || e.state === 'available';
  const click = () => {
    if (e.state === 'upcoming') return;
    if (playable) return nav(`/watch/episode/${e.id}`);
    if (e.state === 'premium') return nav(`/plans?next=${encodeURIComponent(`/watch/episode/${e.id}`)}`);
    if (e.state === 'exclusive') return checkout('/purchases', { target_type: 'episode', target_id: e.id, mode: 'purchase', return_to: `/watch/episode/${e.id}` });
    nav(`/watch/episode/${e.id}`);
  };
  return (
    <button onClick={click} disabled={e.state === 'upcoming'} className={cx('w-full text-left flex gap-3 md:gap-4 p-2 md:p-3 rounded-xl transition group', e.state === 'upcoming' ? 'opacity-60 cursor-default' : 'hover:bg-white/[.04]')}>
      <div className="relative w-32 md:w-44 aspect-video rounded-lg overflow-hidden bg-ink-700 shrink-0">
        <img src={e.thumbnail_url || series.banner_url} alt="" loading="lazy" className="w-full h-full object-cover" />
        <div className="absolute inset-0 grid place-items-center bg-black/30 opacity-0 group-hover:opacity-100 transition">{playable && <Play size={26} fill="currentColor" />}</div>
        {!playable && <div className="absolute top-1.5 left-1.5 w-6 h-6 rounded-full bg-black/70 grid place-items-center">{icon}</div>}
        {prog && <div className="absolute bottom-0 inset-x-0 h-1 bg-white/20"><div className="h-full bg-brand" style={{ width: `${prog.completed ? 100 : Math.min(100, (prog.position_seconds / (prog.duration_seconds || 1)) * 100)}%` }} /></div>}
      </div>
      <div className="min-w-0 flex-1 py-0.5">
        <div className="flex items-center gap-2"><span className="text-fg-dim text-sm tabular-nums">{e.episode_number}.</span><span className="font-medium text-[15px] line-clamp-1">{e.title}</span>{prog?.completed && <CheckCircle2 size={15} className="text-ok shrink-0" />}</div>
        <div className="flex items-center gap-2 mt-1 text-xs text-fg-dim"><span className="flex items-center gap-1"><Clock size={11} />{dur(e.duration_seconds)}</span>{label && <span className={cx('flex items-center gap-1', e.state === 'free' ? 'text-ok' : e.state === 'upcoming' ? '' : 'text-brand')}>{label}</span>}</div>
        <p className="text-xs text-fg-muted mt-1 line-clamp-2 hidden sm:block">{e.description}</p>
      </div>
    </button>
  );
}

export default function Series() {
  const { slug } = useParams();
  const { user } = useAuth();
  const { data: p, loading, error, reload, setData } = useFetch(`/series/${slug}`, [user?.id]);
  const [season, setSeason] = useState(null);
  const nav = useNavigate();
  if (loading) return <PageLoader />;
  if (error) return <ErrorState error={error} retry={reload} />;
  const cur = p.seasons.find((s) => s.id === season) || p.seasons[0];
  const all = p.seasons.flatMap((s) => s.episodes);
  const resume = p.viewer?.progress?.target_type === 'episode' ? all.find((e) => e.id === p.viewer.progress.target_id) : null;
  const firstPlayable = all.find((e) => e.state === 'free' || e.state === 'available');
  const startEp = resume && !p.viewer.progress.completed ? resume : (resume ? all[all.indexOf(resume) + 1] : null) || firstPlayable;
  const freeCount = all.filter((e) => e.access_type === 'free').length;
  return (
    <div className="pb-6">
      <div className="relative">
        <div className="relative aspect-[4/3] sm:aspect-[16/7] md:aspect-[16/6] max-h-[70vh] overflow-hidden">
          <img src={p.banner_url} alt="" className="w-full h-full object-cover" />
          <div className="absolute inset-0 bg-gradient-to-t from-ink via-ink/40 to-transparent" />
          <div className="absolute inset-0 bg-gradient-to-r from-ink/80 via-transparent hidden md:block" />
        </div>
        <div className="relative -mt-28 sm:-mt-40 md:-mt-56 px-4 md:px-10 max-w-[1400px] mx-auto flex gap-6 items-end">
          <img src={p.poster_url} alt="" className="hidden sm:block w-40 md:w-52 aspect-[2/3] rounded-xl object-cover ring-1 ring-white/10 shadow-2xl" />
          <div className="min-w-0">
            <div className="flex flex-wrap gap-1.5 mb-2"><span className="badge bg-white/90 text-ink">Series</span><span className="badge bg-white/10">{STATUS[p.production_status]}</span><span className="badge bg-white/10">{p.age_rating}</span><span className="badge bg-white/10"><Bot size={11} />AI-generated</span></div>
            <h1 className="font-display text-3xl md:text-5xl font-bold leading-tight">{p.title}</h1>
            <div className="text-sm text-fg-muted mt-2">{p.genres.join(' · ')} · {p.seasons.length} season{p.seasons.length > 1 ? 's' : ''} · {all.length} episodes{p.release_frequency ? ` · New episodes ${p.release_frequency.toLowerCase()}` : ''}</div>
          </div>
        </div>
      </div>
      <div className="px-4 md:px-10 max-w-[1400px] mx-auto mt-5 grid lg:grid-cols-[1fr_360px] gap-8">
        <div className="min-w-0 flex flex-col gap-5">
          {startEp ? <button onClick={() => nav(`/watch/episode/${startEp.id}`)} className="btn btn-primary h-12 text-[15px] w-full sm:w-auto sm:px-8 self-start"><Play size={18} fill="currentColor" />{resume ? `Continue S${p.seasons.find((s) => s.episodes.includes(startEp))?.season_number} E${startEp.episode_number}` : 'Play Episode 1'}</button>
            : <Link to={`/plans?next=/series/${p.slug}`} className="btn btn-brand h-12 sm:px-8 self-start"><Crown size={17} />Watch with Premium</Link>}
          {freeCount > 0 && !user?.premium && <p className="text-xs text-fg-dim -mt-2">First {freeCount} episode{freeCount > 1 ? 's are' : ' is'} free. Premium unlocks the rest.</p>}
          <ActionBar p={p} viewer={p.viewer} setViewer={(v) => setData((d) => ({ ...d, viewer: v }))} />
          <p className="text-[15px] leading-relaxed text-fg/90">{p.synopsis}</p>
          <div>
            <div className="flex items-center justify-between mb-2">
              <h2 className="font-display text-xl font-semibold">Episodes</h2>
              {p.seasons.length > 1 && <Tabs value={cur?.id} onChange={setSeason} tabs={p.seasons.map((s) => ({ value: s.id, label: `Season ${s.season_number}` }))} />}
            </div>
            {cur?.description && <p className="text-sm text-fg-dim mb-2">{cur.description}</p>}
            <div className="flex flex-col -mx-2">{cur?.episodes.map((e) => <EpisodeRow key={e.id} e={e} series={p} />)}</div>
            {p.production_status === 'ongoing' && <p className="text-xs text-fg-dim mt-2 px-1">More episodes are on the way. Follow the series to get notified.</p>}
          </div>
          <AIDisclosure ai={p.ai_disclosure} />
        </div>
        <aside className="flex flex-col gap-4"><CreatorStrip c={p.creator} following={p.viewer?.following_creator} /><div className="card p-4 text-sm"><div className="text-fg-dim text-xs mb-1">Series followers</div><div className="font-display text-2xl font-semibold">{p.followers}</div></div></aside>
      </div>
      {p.related?.length > 0 && <div className="mt-10 md:px-10 max-w-[1400px] mx-auto"><h2 className="font-display text-lg font-semibold mb-3 px-4 md:px-0">More series</h2><Row>{p.related.map((r) => <PosterCard key={r.id} p={r} className="w-[31%] xs:w-32 md:w-40" />)}</Row></div>}
    </div>
  );
}
