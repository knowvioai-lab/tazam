import { useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { Play, Plus, Check, Heart, Share2, Star, Crown, Sparkles, Users, Bot, Info, Clock, Globe, Calendar, Subtitles, Film, MessageCircle, Lock, Bell } from 'lucide-react';
import { useFetch, useAuth } from '../lib/auth.jsx';
import { post, put, dur, money, compact } from '../lib/api.js';
import { PageLoader, ErrorState, AccessBadge, Avatar, Verified, Rating, Sheet, useToast, cx } from '../components/ui.jsx';
import { PosterCard, Row } from '../components/cards.jsx';
import Player, { useCheckout } from '../components/Player.jsx';
import { CommentsSheet, ReportButton, share } from '../components/Social.jsx';

export function AIDisclosure({ ai }) {
  if (!ai) return null;
  return (
    <div className="card p-4">
      <div className="flex items-center gap-2 font-semibold mb-2"><Bot size={18} className="text-brand" />AI production disclosure</div>
      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-sm">
        <div><dt className="text-fg-dim text-xs">AI tools used</dt><dd>{ai.tools_used}</dd></div>
        <div><dt className="text-fg-dim text-xs">AI-generated visuals</dt><dd>{ai.visual_nature}</dd></div>
        <div><dt className="text-fg-dim text-xs">Synthetic voices</dt><dd>{ai.synthetic_voice ? 'Yes' : 'No'}</dd></div>
        <div><dt className="text-fg-dim text-xs">Synthetic / cloned likeness</dt><dd>{ai.synthetic_likeness ? `Yes — ${ai.likeness_consent || 'consent on file'}` : 'No real people depicted'}</dd></div>
        {ai.third_party_assets && <div><dt className="text-fg-dim text-xs">Third-party assets</dt><dd>{ai.third_party_assets}</dd></div>}
        {ai.human_contributions && <div><dt className="text-fg-dim text-xs">Human creative contributions</dt><dd>{ai.human_contributions}</dd></div>}
      </dl>
      {ai.is_dramatization && <p className="mt-3 text-xs rounded-lg bg-warn/10 text-warn p-2.5 flex gap-2"><Info size={14} className="shrink-0 mt-0.5" />Contains AI-generated reconstructions and dramatized scenes. They are not genuine footage.</p>}
    </div>
  );
}

export function AccessCTA({ p, access, playHref, progress, returnTo }) {
  const checkout = useCheckout();
  const nav = useNavigate();
  const { user } = useAuth();
  const back = encodeURIComponent(returnTo || playHref);
  if (p.upcoming) return <div className="flex flex-col gap-2"><div className="btn btn-ghost pointer-events-none"><Calendar size={16} />Premieres {new Date(p.release_date).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}</div></div>;
  if (!access || access.allowed) {
    const resume = progress && !progress.completed && progress.position_seconds > 10;
    return <button onClick={() => nav(playHref)} className="btn btn-primary h-12 text-[15px] w-full sm:w-auto sm:px-8"><Play size={18} fill="currentColor" />{resume ? 'Resume' : 'Watch now'}</button>;
  }
  const r = access.reason;
  return (
    <div className="flex flex-col sm:flex-row gap-2">
      {r === 'login_required' && <Link to={`/login?next=${back}`} className="btn btn-brand h-12 sm:px-8"><Lock size={16} />Sign in to watch</Link>}
      {(r === 'subscription_required' || (r === 'login_required' && access.required === 'premium' && user)) && <Link to={`/plans?next=${back}`} className="btn btn-brand h-12 sm:px-8"><Crown size={17} />Watch with Premium</Link>}
      {r === 'purchase_required' && <>
        <button onClick={() => checkout('/purchases', { target_type: 'production', target_id: p.id, mode: 'purchase', return_to: playHref })} className="btn btn-brand h-12 sm:px-6"><Sparkles size={16} />Buy · {money(access.price_cents)}</button>
        {p.rental_hours && <button onClick={() => checkout('/purchases', { target_type: 'production', target_id: p.id, mode: 'rental', return_to: playHref })} className="btn btn-ghost h-12 sm:px-6">Rent {p.rental_hours}h · {money(access.price_cents)}</button>}
      </>}
      {r === 'fanclub_required' && <button onClick={() => checkout(`/fanclubs/${p.creator.id}/join`, { return_to: playHref })} className="btn btn-brand h-12 sm:px-8"><Users size={17} />Join {p.creator.display_name}’s fan club</button>}
      {r === 'age_restricted' && <div className="btn btn-ghost pointer-events-none">{access.message}</div>}
    </div>
  );
}

export function ActionBar({ p, viewer, setViewer, kind = 'production' }) {
  const { user } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [rate, setRate] = useState(false), [comments, setComments] = useState(false);
  const need = (fn) => () => (user ? fn() : nav(`/login?next=${encodeURIComponent(location.pathname)}`));
  const save = need(async () => { const r = await post(`/watchlist/${p.id}`, { saved: !viewer?.in_watchlist }); setViewer({ ...viewer, in_watchlist: r.saved }); toast(r.saved ? 'Added to your watchlist' : 'Removed from watchlist'); });
  const like = need(async () => { const r = await post('/likes', { target_type: 'production', target_id: p.id, liked: !viewer?.liked }); setViewer({ ...viewer, liked: r.liked }); });
  const followSeries = need(async () => { const r = await post(`/follows/series/${p.id}`, { follow: !viewer?.following_series }); setViewer({ ...viewer, following_series: r.following }); toast(r.following ? 'You’ll be notified about new episodes' : 'Unfollowed series'); });
  const doRate = async (n) => { try { await put(`/ratings/${p.id}`, { rating: n }); setViewer({ ...viewer, my_rating: n }); setRate(false); toast('Thanks for rating'); } catch (e) { toast(e, 'error'); } };
  const B = ({ icon: Icon, label, on, onClick }) => <button onClick={onClick} className="flex flex-col items-center gap-1 text-[11px] text-fg-muted hover:text-fg min-w-[56px]"><span className={cx('w-11 h-11 rounded-full grid place-items-center border', on ? 'border-brand bg-brand/15 text-brand' : 'border-white/10 bg-white/[.04]')}><Icon size={19} fill={on && Icon !== Plus && Icon !== Check && Icon !== Bell ? 'currentColor' : 'none'} /></span>{label}</button>;
  return (
    <div className="flex items-start gap-2 overflow-x-auto no-scrollbar">
      <B icon={viewer?.in_watchlist ? Check : Plus} label="My List" on={viewer?.in_watchlist} onClick={save} />
      {p.kind === 'series' && <B icon={Bell} label={viewer?.following_series ? 'Following' : 'Follow'} on={viewer?.following_series} onClick={followSeries} />}
      <B icon={Heart} label="Like" on={viewer?.liked} onClick={like} />
      <B icon={Star} label={viewer?.my_rating ? `${viewer.my_rating}★` : 'Rate'} on={!!viewer?.my_rating} onClick={need(() => setRate(true))} />
      <B icon={MessageCircle} label="Comments" onClick={() => setComments(true)} />
      <B icon={Share2} label="Share" onClick={() => share(kind, p.id, p.title, toast)} />
      <Sheet open={rate} onClose={() => setRate(false)} title={`Rate ${p.title}`}>
        <div className="flex justify-center gap-2 py-4">{[1, 2, 3, 4, 5].map((n) => <button key={n} onClick={() => doRate(n)} className="p-1" aria-label={`${n} stars`}><Star size={38} className={n <= (viewer?.my_rating || 0) ? 'text-warn' : 'text-fg-dim'} fill={n <= (viewer?.my_rating || 0) ? 'currentColor' : 'none'} /></button>)}</div>
        <p className="text-center text-xs text-fg-dim">You can change your rating any time.</p>
      </Sheet>
      <CommentsSheet open={comments} onClose={() => setComments(false)} target={{ type: 'production', id: p.id }} />
    </div>
  );
}

export function CreatorStrip({ c, following = false }) {
  const { user } = useAuth();
  const toast = useToast();
  const [f, setF] = useState(following);
  const follow = async () => { try { const r = await post(`/follows/creators/${c.id}`); setF(r.following); } catch (e) { toast(e, 'error'); } };
  return (
    <div className="card p-3 flex items-center gap-3">
      <Link to={`/c/${c.handle}`}><Avatar src={c.avatar_url} name={c.display_name} size={44} /></Link>
      <Link to={`/c/${c.handle}`} className="min-w-0 flex-1"><div className="font-semibold text-sm truncate">{c.display_name} {c.verified && <Verified />}</div><div className="text-xs text-fg-dim">{c.is_studio ? 'Production studio' : 'Creator'} · @{c.handle}</div></Link>
      {user && <button onClick={follow} className={cx('btn btn-sm', f ? 'btn-ghost' : 'btn-primary')}>{f ? 'Following' : 'Follow'}</button>}
    </div>
  );
}

export default function Title() {
  const { slug } = useParams();
  const { user } = useAuth();
  const { data: p, loading, error, reload, setData } = useFetch(`/productions/${slug}`, [user?.id]);
  const [trailer, setTrailer] = useState(false);
  if (loading) return <PageLoader />;
  if (error) return <ErrorState error={error} retry={reload} />;
  const playHref = `/watch/movie/${p.id}`;
  return (
    <div className="pb-6">
      <div className="relative">
        <div className="relative aspect-[4/3] sm:aspect-[16/7] md:aspect-[16/6] max-h-[72vh] w-full overflow-hidden">
          <img src={p.banner_url} alt="" className="w-full h-full object-cover" />
          <div className="absolute inset-0 bg-gradient-to-t from-ink via-ink/40 to-transparent" />
          <div className="absolute inset-0 bg-gradient-to-r from-ink/80 via-transparent to-transparent hidden md:block" />
          {p.trailer && <button onClick={() => setTrailer(true)} className="absolute top-3 right-3 md:top-6 md:right-8 chip bg-black/50 backdrop-blur text-white border-white/20"><Film size={14} />Trailer</button>}
        </div>
        <div className="relative -mt-28 sm:-mt-40 md:-mt-56 px-4 md:px-10 max-w-[1400px] mx-auto flex gap-6 items-end">
          <img src={p.poster_url} alt="" className="hidden sm:block w-40 md:w-52 aspect-[2/3] rounded-xl object-cover ring-1 ring-white/10 shadow-2xl" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap gap-1.5 mb-2"><AccessBadge type={p.upcoming ? 'upcoming' : p.access_type} price={p.price_cents} /><span className="badge bg-white/10 text-fg">{p.age_rating}</span><span className="badge bg-white/10 text-fg"><Bot size={11} />AI-generated</span></div>
            <h1 className="font-display text-3xl md:text-5xl font-bold leading-tight">{p.title}</h1>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-fg-muted mt-2">
              {p.rating_avg && <Rating value={p.rating_avg} />}
              <span>{p.genres.join(' · ')}</span>
              {p.duration_seconds && <span className="flex items-center gap-1"><Clock size={13} />{dur(p.duration_seconds)}</span>}
              <span className="flex items-center gap-1"><Globe size={13} />{p.language}</span>
              {p.release_date && <span className="flex items-center gap-1"><Calendar size={13} />{new Date(p.release_date).getFullYear()}</span>}
              {p.subtitles?.length > 0 && <span className="flex items-center gap-1"><Subtitles size={13} />{p.subtitles.map((s) => s.label).join(', ')}</span>}
            </div>
          </div>
        </div>
      </div>
      <div className="px-4 md:px-10 max-w-[1400px] mx-auto mt-5 grid lg:grid-cols-[1fr_360px] gap-8">
        <div className="min-w-0 flex flex-col gap-5">
          <AccessCTA p={p} access={p.access} playHref={playHref} progress={p.viewer?.progress} />
          {p.access?.reason === 'purchase_required' && <p className="text-xs text-fg-dim -mt-2">Exclusive premieres are sold separately and are not included in Premium.{p.transition_at && ` Becomes ${p.transition_to} on ${new Date(p.transition_at).toLocaleDateString()}.`}</p>}
          <ActionBar p={p} viewer={p.viewer} setViewer={(v) => setData((d) => ({ ...d, viewer: v }))} />
          <p className="text-[15px] leading-relaxed text-fg/90">{p.synopsis}</p>
          {p.credits && <p className="text-sm text-fg-dim">{p.credits}</p>}
          <AIDisclosure ai={p.ai_disclosure} />
          <div className="flex items-center gap-3 text-xs text-fg-dim"><span>{compact(p.stats?.unique_viewers)} viewers</span>·<span>{compact(Math.round((p.stats?.watch_seconds || 0) / 3600))} hours watched</span>·<span>{compact(p.stats?.likes)} likes</span><span className="ml-auto"><ReportButton target={{ type: 'production', id: p.id }} small /></span></div>
        </div>
        <aside className="flex flex-col gap-4"><CreatorStrip c={p.creator} following={p.viewer?.following_creator} /></aside>
      </div>
      {p.related?.length > 0 && <div className="mt-10 md:px-10 max-w-[1400px] mx-auto"><h2 className="font-display text-lg font-semibold mb-3 px-4 md:px-0">More like this</h2><Row>{p.related.map((r) => <PosterCard key={r.id} p={r} className="w-[31%] xs:w-32 md:w-40" />)}</Row></div>}
      <Sheet open={trailer} onClose={() => setTrailer(false)} title={p.trailer?.title || 'Trailer'} wide>
        <div className="aspect-[9/16] max-h-[70vh] mx-auto rounded-xl overflow-hidden">{trailer && p.trailer && <Player target={{ type: 'trailer', id: p.trailer.id }} />}</div>
      </Sheet>
    </div>
  );
}
