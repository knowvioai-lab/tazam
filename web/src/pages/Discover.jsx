import { useEffect, useRef, useState, useCallback } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import Hls from 'hls.js';
import { Heart, MessageCircle, Bookmark, Share2, Plus, Check, VolumeX, Volume2, Play, MoreHorizontal, EyeOff, Flag, Film, Tv, Subtitles, Gauge } from 'lucide-react';
import { api, post, deviceId, compact } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { Avatar, Verified, AccessBadge, Sheet, useToast, Empty, Spinner, cx } from '../components/ui.jsx';
import { CommentsSheet, ReportDialog, share } from '../components/Social.jsx';

function FeedItem({ clip, active, near, muted, setMuted, dataSaver, onHide }) {
  const vref = useRef(null), hlsRef = useRef(null), sessRef = useRef(null);
  const [paused, setPaused] = useState(false), [progress, setProgress] = useState(0);
  const [liked, setLiked] = useState(clip.viewer?.liked), [likes, setLikes] = useState(clip.like_count), [comments, setComments] = useState(clip.comment_count);
  const [following, setFollowing] = useState(clip.viewer?.following), [saved, setSaved] = useState(clip.viewer?.saved);
  const [open, setOpen] = useState(null), [burst, setBurst] = useState(false), [captions, setCaptions] = useState(false);
  const { user } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const need = (fn) => (...a) => (user ? fn(...a) : nav(`/login?next=${encodeURIComponent('/discover?clip=' + clip.id)}`));

  // Attach stream only when active or next-up (limited prefetch; none in data-saver mode)
  useEffect(() => {
    const v = vref.current; if (!v) return;
    if (!(active || (near && !dataSaver))) { if (hlsRef.current) { hlsRef.current.destroy(); hlsRef.current = null; v.removeAttribute('src'); v.load(); } return; }
    if (hlsRef.current || v.src) return;
    let dead = false;
    api('/playback/authorize', { method: 'POST', body: { target_type: 'clip', target_id: clip.id, device_id: deviceId } }).then((a) => {
      if (dead) return;
      sessRef.current = a.session_id;
      if (Hls.isSupported()) { const h = new Hls({ maxBufferLength: active ? 20 : 4, startLevel: dataSaver ? 0 : -1, capLevelToPlayerSize: true }); h.loadSource(a.playback_url); h.attachMedia(v); hlsRef.current = h; if (dataSaver) h.autoLevelCapping = 0; }
      else v.src = a.playback_url;
    }).catch(() => {});
    return () => { dead = true; };
  }, [active, near, clip.id, dataSaver]);
  useEffect(() => () => { hlsRef.current?.destroy(); }, []);
  useEffect(() => {
    const v = vref.current; if (!v) return;
    if (active) { v.currentTime = 0; v.play().catch(() => {}); setPaused(false); } else v.pause();
  }, [active]);
  useEffect(() => { if (vref.current) vref.current.muted = muted; }, [muted]);

  const like = need(async () => { const was = liked; setLiked(!was); setLikes((n) => n + (was ? -1 : 1)); try { await post('/likes', { target_type: 'clip', target_id: clip.id, liked: !was }); } catch { setLiked(was); } });
  const follow = need(async () => { try { const r = await post(`/follows/creators/${clip.creator.id}`, { follow: !following }); setFollowing(r.following); } catch (e) { toast(e, 'error'); } });
  const save = need(async () => { if (!clip.parent) return; try { const r = await post(`/watchlist/${clip.parent.id}`, { saved: !saved }); setSaved(r.saved); toast(r.saved ? 'Saved to your watchlist' : 'Removed from watchlist'); } catch (e) { toast(e, 'error'); } });
  const notInterested = need(async () => { await post('/not-interested', { target_type: 'clip', target_id: clip.id }).catch(() => {}); setOpen(null); toast('Got it — you’ll see less like this'); onHide(clip.id); });
  let lastTap = 0;
  const tap = () => {
    const now = Date.now();
    if (now - lastTap < 280) { if (!liked) like(); setBurst(true); setTimeout(() => setBurst(false), 700); return; }
    lastTap = now;
    setTimeout(() => { if (Date.now() - lastTap >= 270) { const v = vref.current; if (!v) return; if (v.paused) { v.play(); setPaused(false); } else { v.pause(); setPaused(true); } } }, 280);
  };
  const p = clip.parent;
  return (
    <section className="relative h-full w-full bg-black overflow-hidden" aria-label={clip.title}>
      <video ref={vref} poster={clip.poster_url} className="absolute inset-0 w-full h-full object-cover md:object-contain" loop playsInline muted={muted} preload="none"
        onTimeUpdate={(e) => setProgress(e.target.currentTime / (e.target.duration || 1))} onClick={tap}>
      </video>
      {captions && <div className="absolute bottom-44 inset-x-6 text-center text-sm bg-black/60 rounded-lg px-3 py-1.5 pointer-events-none">{clip.description}</div>}
      <div className="absolute inset-0 pointer-events-none bg-gradient-to-t from-black/85 via-transparent to-black/30" />
      {paused && <div className="absolute inset-0 grid place-items-center pointer-events-none"><Play size={64} className="text-white/80" fill="currentColor" /></div>}
      {burst && <div className="absolute inset-0 grid place-items-center pointer-events-none"><Heart size={110} className="text-brand-magenta fade-in" fill="currentColor" /></div>}

      {/* Right rail */}
      <div className="absolute right-2.5 bottom-8 md:bottom-12 flex flex-col items-center gap-4 z-10">
        <div className="relative mb-2">
          <Link to={`/c/${clip.creator.handle}`}><Avatar src={clip.creator.avatar_url} name={clip.creator.display_name} size={46} className="ring-2 ring-white" /></Link>
          <button onClick={follow} className={cx('absolute -bottom-2 left-1/2 -translate-x-1/2 w-6 h-6 rounded-full grid place-items-center', following ? 'bg-white text-ink' : 'bg-brand-magenta')} aria-label={following ? 'Unfollow' : 'Follow'}>{following ? <Check size={14} /> : <Plus size={14} />}</button>
        </div>
        <RailBtn icon={Heart} on={liked} onClick={like} label={compact(likes)} fill />
        <RailBtn icon={MessageCircle} onClick={() => setOpen('comments')} label={compact(comments)} />
        {p && <RailBtn icon={Bookmark} on={saved} onClick={save} label="Save" fill />}
        <RailBtn icon={Share2} onClick={() => share('clip', clip.id, clip.title, toast)} label="Share" />
        <RailBtn icon={MoreHorizontal} onClick={() => setOpen('more')} label="" />
      </div>

      {/* Meta + conversion CTA */}
      <div className="absolute left-0 right-16 bottom-5 md:bottom-8 px-4 z-10">
        <Link to={`/c/${clip.creator.handle}`} className="font-semibold text-[15px]">@{clip.creator.handle} {clip.creator.verified && <Verified />}</Link>
        <h3 className="font-display font-semibold text-base mt-0.5 line-clamp-2">{clip.title}</h3>
        {clip.description && <p className="text-[13px] text-fg-muted line-clamp-2 mt-0.5">{clip.description}</p>}
        <div className="flex items-center gap-2 mt-1.5"><span className="badge bg-white/15 text-white capitalize">{clip.clip_type.replace('_', ' ')}</span>{clip.genres?.slice(0, 2).map((g) => <span key={g} className="text-xs text-fg-muted">#{g.replace(/\s/g, '')}</span>)}</div>
        {p && (
          <Link to={p.kind === 'series' ? `/series/${p.slug}` : `/title/${p.slug}`} className="mt-3 flex items-center gap-3 rounded-xl bg-white/[.12] backdrop-blur-md border border-white/15 p-2 pr-3 max-w-sm">
            <img src={p.poster_url} alt="" className="w-9 h-12 rounded-md object-cover" />
            <div className="min-w-0 flex-1"><div className="text-[13px] font-semibold flex items-center gap-1.5">{p.kind === 'series' ? <Tv size={14} /> : <Film size={14} />}{p.kind === 'series' ? 'Watch Series' : 'Watch Full Movie'}</div><div className="text-xs text-fg-muted truncate">{p.title}</div></div>
            <AccessBadge type={p.access_type} price={p.price_cents} />
          </Link>
        )}
      </div>
      <div className="absolute bottom-0 inset-x-0 h-0.5 bg-white/15 z-10"><div className="h-full bg-white" style={{ width: `${progress * 100}%` }} /></div>
      <button onClick={() => setMuted(!muted)} className="absolute top-16 md:top-5 right-3 z-20 p-2.5 rounded-full bg-black/40 backdrop-blur" aria-label={muted ? 'Unmute' : 'Mute'}>{muted ? <VolumeX size={20} /> : <Volume2 size={20} />}</button>

      <CommentsSheet open={open === 'comments'} onClose={() => setOpen(null)} target={{ type: 'clip', id: clip.id }} onCount={(d) => setComments((n) => n + d)} />
      <ReportDialog open={open === 'report'} onClose={() => setOpen(null)} target={{ type: 'clip', id: clip.id }} />
      <Sheet open={open === 'more'} onClose={() => setOpen(null)} title="More">
        <div className="flex flex-col gap-1">
          <button onClick={notInterested} className="flex items-center gap-3 p-3 rounded-xl hover:bg-white/[.05] text-left"><EyeOff size={19} />Not interested</button>
          <button onClick={() => { setCaptions(!captions); setOpen(null); }} className="flex items-center gap-3 p-3 rounded-xl hover:bg-white/[.05] text-left"><Subtitles size={19} />{captions ? 'Hide captions' : 'Show captions'}</button>
          <Link to="/profile/settings" className="flex items-center gap-3 p-3 rounded-xl hover:bg-white/[.05]"><Gauge size={19} />Data saver settings</Link>
          <button onClick={need(() => setOpen('report'))} className="flex items-center gap-3 p-3 rounded-xl hover:bg-white/[.05] text-left text-bad"><Flag size={19} />Report</button>
        </div>
      </Sheet>
    </section>
  );
}
function RailBtn({ icon: Icon, on, onClick, label, fill }) {
  return <button onClick={onClick} className="flex flex-col items-center gap-0.5 text-[11px] font-semibold drop-shadow" aria-label={label || 'More'}>
    <span className="w-11 h-11 grid place-items-center rounded-full bg-black/25 backdrop-blur-sm"><Icon size={25} className={on ? 'text-brand-magenta' : ''} fill={on && fill ? 'currentColor' : 'none'} /></span>{label}</button>;
}

export default function Discover() {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const [tab, setTab] = useState('for_you');
  const [items, setItems] = useState([]), [page, setPage] = useState(1), [more, setMore] = useState(true), [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0), [muted, setMuted] = useState(true), [hidden, setHidden] = useState(new Set());
  const ref = useRef(null);
  const dataSaver = !!user?.preferences?.data_saver;
  const load = useCallback(async (reset) => {
    if (loading) return;
    setLoading(true);
    try {
      const pg = reset ? 1 : page;
      const r = await api(`/feed?tab=${tab}&page=${pg}&limit=8`);
      let list = r.data;
      if (reset && params.get('clip')) { const c = await api(`/clips/${params.get('clip')}`).catch(() => null); if (c) list = [c, ...list.filter((x) => x.id !== c.id)]; }
      setItems((x) => (reset ? list : [...x, ...list.filter((n) => !x.some((o) => o.id === n.id))]));
      setPage(pg + 1); setMore(r.meta?.has_more);
    } catch { setMore(false); } finally { setLoading(false); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, page, loading]);
  useEffect(() => { setItems([]); setActive(0); ref.current?.scrollTo({ top: 0 }); load(true); /* eslint-disable-next-line */ }, [tab, user?.id]);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) setActive(Number(e.target.dataset.i)); }), { root: el, threshold: 0.6 });
    el.querySelectorAll('[data-i]').forEach((n) => io.observe(n));
    return () => io.disconnect();
  }, [items, hidden]);
  useEffect(() => { if (more && items.length && active >= items.length - 3) load(false); /* eslint-disable-next-line */ }, [active]);
  useEffect(() => {
    const k = (e) => { if (e.key === 'ArrowDown' || e.key === 'j') ref.current?.scrollBy({ top: ref.current.clientHeight }); if (e.key === 'ArrowUp' || e.key === 'k') ref.current?.scrollBy({ top: -ref.current.clientHeight }); };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, []);
  const visible = items.filter((c) => !hidden.has(c.id));
  return (
    <div className="relative h-[calc(100dvh-4rem)] md:h-dvh bg-black">
      <div className="absolute top-0 inset-x-0 z-30 flex justify-center gap-6 pt-4 md:pt-5 pointer-events-none">
        {[['following', 'Following'], ['for_you', 'For You']].map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={cx('pointer-events-auto font-display text-[16px] font-semibold pb-1 border-b-2 transition drop-shadow', tab === k ? 'text-white border-white' : 'text-white/60 border-transparent')}>{l}</button>
        ))}
      </div>
      <div ref={ref} className="feed-snap h-full overflow-y-auto no-scrollbar md:max-w-[460px] md:mx-auto md:my-0 md:border-x md:border-white/[.06]">
        {visible.map((c, i) => (
          <div key={c.id} data-i={i} className="h-full w-full">
            <FeedItem clip={c} active={i === active} near={i === active + 1} muted={muted} setMuted={setMuted} dataSaver={dataSaver} onHide={(id) => setHidden((h) => new Set([...h, id]))} />
          </div>
        ))}
        {!visible.length && !loading && (
          <div className="h-full grid place-items-center">
            {tab === 'following' && !user ? <Empty title="Follow creators you love">Sign in to see clips from creators you follow.<br /><Link to="/login?next=/discover" className="btn btn-brand mt-4">Sign in</Link></Empty>
              : <Empty title={tab === 'following' ? 'Nothing here yet' : 'No clips yet'}>{tab === 'following' ? 'Follow creators from the For You feed to fill this tab.' : 'Check back soon.'}</Empty>}
          </div>
        )}
        {loading && !visible.length && <div className="h-full grid place-items-center"><Spinner className="w-8 h-8" /></div>}
      </div>
      {muted && visible.length > 0 && <button onClick={() => setMuted(false)} className="absolute top-14 md:top-16 left-1/2 -translate-x-1/2 z-30 chip bg-black/50 text-white border-white/20 backdrop-blur"><VolumeX size={14} />Tap for sound</button>}
    </div>
  );
}
