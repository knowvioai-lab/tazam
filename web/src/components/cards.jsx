import { useEffect, useRef, useState, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Play, Clock, Tv } from 'lucide-react';
import { AccessBadge, Avatar, Verified, Rating, cx } from './ui.jsx';
import { dur, titleHref, compact } from '../lib/api.js';

export function PosterCard({ p, className = '', rank }) {
  return (
    <Link to={titleHref(p)} className={cx('group block shrink-0 snap-start', className)} aria-label={p.title}>
      <div className="relative aspect-[2/3] rounded-xl overflow-hidden bg-ink-700 ring-1 ring-white/[.06] group-hover:ring-brand/60 transition">
        <img src={p.poster_url} alt="" loading="lazy" className="w-full h-full object-cover group-hover:scale-[1.04] transition duration-500" />
        <div className="absolute top-2 left-2 flex gap-1"><AccessBadge type={p.release_date && new Date(p.release_date) > new Date() ? 'upcoming' : p.access_type} /></div>
        {p.kind === 'series' && <span className="absolute bottom-2 right-2 w-6 h-6 rounded-md bg-black/70 backdrop-blur grid place-items-center" title="Series" aria-label="Series"><Tv size={13} /></span>}
        {p.sponsored && <span className="absolute bottom-2 right-2 badge bg-white/85 text-ink">Sponsored</span>}
      </div>
      <div className="mt-2 px-0.5">
        <div className="text-[13.5px] font-medium leading-snug line-clamp-1">{p.title}</div>
        <div className="text-xs text-fg-dim line-clamp-1">{p.genres?.[0]}{p.duration_seconds && p.kind === 'movie' ? ` · ${dur(p.duration_seconds)}` : ''}{p.rating_avg ? ' · ' : ''}{p.rating_avg && <Rating value={p.rating_avg} />}</div>
      </div>
      {rank && <span className="sr-only">Rank {rank}</span>}
    </Link>
  );
}

export function LandscapeCard({ item, href, progress, subtitle, className = '' }) {
  return (
    <Link to={href} className={cx('group block shrink-0 snap-start', className)}>
      <div className="relative aspect-video rounded-xl overflow-hidden bg-ink-700 ring-1 ring-white/[.06] group-hover:ring-brand/60 transition">
        <img src={item.banner_url || item.thumbnail_url || item.poster_url} alt="" loading="lazy" className="w-full h-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent" />
        <div className="absolute inset-0 grid place-items-center opacity-0 group-hover:opacity-100 transition"><span className="w-11 h-11 rounded-full bg-white/90 text-ink grid place-items-center"><Play size={18} fill="currentColor" /></span></div>
        {progress != null && <div className="absolute bottom-0 inset-x-0 h-1 bg-white/20"><div className="h-full bg-brand" style={{ width: `${Math.min(100, progress * 100)}%` }} /></div>}
        {item.access_type && <div className="absolute top-2 left-2"><AccessBadge type={item.access_type} /></div>}
      </div>
      <div className="mt-2 px-0.5">
        <div className="text-[13.5px] font-medium line-clamp-1">{item.title}</div>
        {subtitle && <div className="text-xs text-fg-dim line-clamp-1">{subtitle}</div>}
      </div>
    </Link>
  );
}

export function Row({ children, className = '' }) {
  const ref = useRef(null);
  const [edges, setEdges] = useState({ l: false, r: true });
  const update = () => { const el = ref.current; if (el) setEdges({ l: el.scrollLeft > 8, r: el.scrollLeft + el.clientWidth < el.scrollWidth - 8 }); };
  useEffect(() => { update(); }, [children]);
  const go = (d) => ref.current?.scrollBy({ left: d * ref.current.clientWidth * 0.85, behavior: 'smooth' });
  return (
    <div className="relative group/row">
      <div ref={ref} onScroll={update} className={cx('scroller px-4 md:px-0 pb-1', className)}>{children}</div>
      {edges.l && <button onClick={() => go(-1)} className="hidden md:grid absolute -left-4 top-[35%] -translate-y-1/2 w-10 h-10 rounded-full bg-ink-600/95 border border-white/10 place-items-center opacity-0 group-hover/row:opacity-100 transition" aria-label="Scroll left"><ChevronLeft /></button>}
      {edges.r && <button onClick={() => go(1)} className="hidden md:grid absolute -right-4 top-[35%] -translate-y-1/2 w-10 h-10 rounded-full bg-ink-600/95 border border-white/10 place-items-center opacity-0 group-hover/row:opacity-100 transition" aria-label="Scroll right"><ChevronRight /></button>}
    </div>
  );
}

/** Top 10 Most Streamed Movies — compact sliding banner (PRD §9.1) */
export function TopTenCarousel({ items, interval = 5 }) {
  const ref = useRef(null);
  const [idx, setIdx] = useState(0);
  const paused = useRef(false);
  const nav = useNavigate();
  const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const goTo = useCallback((i) => {
    const el = ref.current; if (!el) return;
    const n = items.length; const k = (i + n) % n;
    const card = el.children[k];
    el.scrollTo({ left: card.offsetLeft - el.offsetLeft - (el.clientWidth > 700 ? 0 : 16), behavior: reduced ? 'auto' : 'smooth' });
    setIdx(k);
  }, [items.length, reduced]);
  useEffect(() => {
    if (reduced || items.length < 2) return;
    const t = setInterval(() => { if (!paused.current && document.visibilityState === 'visible') goTo(idx + 1); }, interval * 1000);
    return () => clearInterval(t);
  }, [idx, goTo, interval, reduced, items.length]);
  const onScroll = () => {
    const el = ref.current; if (!el) return;
    const w = el.children[0]?.clientWidth || 1;
    setIdx(Math.round(el.scrollLeft / (w + 12)));
  };
  if (!items?.length) return null;
  const hold = { onMouseEnter: () => (paused.current = true), onMouseLeave: () => (paused.current = false), onTouchStart: () => (paused.current = true), onTouchEnd: () => setTimeout(() => (paused.current = false), 4000), onFocus: () => (paused.current = true), onBlur: () => (paused.current = false) };
  return (
    <section aria-roledescription="carousel" aria-label="Top 10 most streamed movies" className="relative" {...hold}>
      <div className="flex items-end justify-between mb-3 px-4 md:px-0">
        <h2 className="font-display text-lg md:text-xl font-semibold flex items-center gap-2"><span className="text-gradient font-extrabold">Top 10</span> Most Streamed Movies</h2>
        <span className="text-xs text-fg-dim hidden sm:block md:mr-24">This week · qualified streams</span>
      </div>
      <div ref={ref} onScroll={onScroll} className="scroller px-4 md:px-0 gap-3">
        {items.map((p, i) => (
          <article key={p.id} className="relative shrink-0 snap-start w-[84%] xs:w-[80%] sm:w-[60%] md:w-[46%] lg:w-[36%] xl:w-[31%] aspect-[16/8] rounded-2xl overflow-hidden ring-1 ring-white/[.08] cursor-pointer group"
            onClick={() => nav(titleHref(p))} aria-label={`#${p.rank} ${p.title}`}>
            <img src={p.banner_url} alt="" loading={i < 2 ? 'eager' : 'lazy'} className="absolute inset-0 w-full h-full object-cover group-hover:scale-[1.03] transition duration-700" />
            <div className="absolute inset-0 bg-gradient-to-r from-black/90 via-black/50 to-transparent" />
            <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent" />
            <div className="absolute left-0 bottom-0 top-0 flex items-end p-3 sm:p-4 gap-3 w-full">
              <span className="font-display font-extrabold leading-none text-[64px] sm:text-[84px] text-transparent [-webkit-text-stroke:2px_rgba(255,255,255,.85)] drop-shadow-[0_2px_10px_rgba(0,0,0,.6)] -mb-1.5">{p.rank}</span>
              <div className="min-w-0 pb-1 flex-1">
                <div className="flex items-center gap-1.5 mb-1"><AccessBadge type={p.access_type} price={p.price_cents} />{p.sponsored && <span className="badge bg-white/85 text-ink">Sponsored</span>}</div>
                <h3 className="font-display font-semibold text-lg sm:text-xl leading-tight line-clamp-1">{p.title}</h3>
                <div className="text-xs text-fg-muted line-clamp-1">{p.genres?.slice(0, 2).join(' · ')} · <Clock size={11} className="inline -mt-0.5" /> {dur(p.duration_seconds)}{p.creator?.display_name ? ` · ${p.creator.display_name}` : ''}</div>
                <Link to={titleHref(p)} onClick={(e) => e.stopPropagation()} className="btn btn-primary btn-sm mt-2 h-8"><Play size={14} fill="currentColor" />Watch Now</Link>
              </div>
            </div>
          </article>
        ))}
      </div>
      <div className="hidden md:flex absolute right-0 top-0 gap-2">
        <button onClick={() => goTo(idx - 1)} className="w-8 h-8 rounded-full bg-white/[.08] hover:bg-white/[.15] grid place-items-center" aria-label="Previous"><ChevronLeft size={18} /></button>
        <button onClick={() => goTo(idx + 1)} className="w-8 h-8 rounded-full bg-white/[.08] hover:bg-white/[.15] grid place-items-center" aria-label="Next"><ChevronRight size={18} /></button>
      </div>
      <div className="flex justify-center gap-1.5 mt-3" role="tablist" aria-label="Choose slide">
        {items.map((p, i) => <button key={p.id} onClick={() => goTo(i)} aria-label={`Slide ${i + 1}`} aria-selected={i === idx} className={cx('h-1.5 rounded-full transition-all', i === idx ? 'w-6 bg-brand-magenta' : 'w-1.5 bg-white/25')} />)}
      </div>
    </section>
  );
}

export function CreatorCard({ c }) {
  return (
    <Link to={`/c/${c.handle}`} className="shrink-0 snap-start w-28 text-center group">
      <div className="relative mx-auto w-20 h-20 rounded-full p-[2px] bg-brand"><Avatar src={c.avatar_url} name={c.display_name} size={76} className="ring-2 ring-ink" /></div>
      <div className="mt-2 text-[13px] font-medium line-clamp-1">{c.display_name} {c.verified && <Verified />}</div>
      <div className="text-xs text-fg-dim">{compact(c.followers)} followers</div>
    </Link>
  );
}

export function Grid({ children, className = '' }) {
  return <div className={cx('grid grid-cols-3 xs:grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7 gap-x-3 gap-y-5', className)}>{children}</div>;
}
