import { Link } from 'react-router-dom';
import { Play, Sparkles, Flame } from 'lucide-react';
import { useFetch, useAuth } from '../lib/auth.jsx';
import { TopTenCarousel, Row, PosterCard, LandscapeCard, CreatorCard } from '../components/cards.jsx';
import { SectionHeader, Skeleton, ErrorState, AccessBadge } from '../components/ui.jsx';
import { titleHref, dur } from '../lib/api.js';

function Hero() {
  return (
    <section className="relative mx-4 md:mx-0 mt-3 md:mt-0 rounded-3xl overflow-hidden border border-white/[.06]">
      <div className="absolute inset-0 bg-[radial-gradient(120%_120%_at_100%_0%,rgba(232,28,255,.35),transparent_50%),radial-gradient(90%_90%_at_0%_100%,rgba(110,0,255,.45),transparent_55%),radial-gradient(60%_60%_at_80%_100%,rgba(255,138,0,.25),transparent_60%)]" />
      <div className="relative p-6 md:p-10 lg:p-12 max-w-2xl">
        <span className="badge bg-white/10 text-fg mb-3"><Sparkles size={12} />100% AI-generated entertainment</span>
        <h1 className="font-display text-[32px] leading-[1.05] md:text-5xl font-bold">A new era of entertainment.</h1>
        <p className="text-fg-muted mt-3 md:text-lg">Discover extraordinary stories created with artificial intelligence. One subscription, thousands of films, series and micro-dramas from creators worldwide.</p>
        <div className="flex flex-wrap gap-2 mt-6">
          <Link to="/discover" className="btn btn-brand"><Play size={16} fill="currentColor" />Watch Now</Link>
          <Link to="/cinema" className="btn btn-ghost">Explore Movies</Link>
        </div>
      </div>
    </section>
  );
}

function Section({ s }) {
  if (s.key === 'top_ten') return null;
  if (s.key === 'popular_creators') return (<div><SectionHeader title={s.title} /><Row>{s.items.map((c) => <CreatorCard key={c.id} c={c} />)}</Row></div>);
  if (s.key === 'genres') return (
    <div><SectionHeader title={s.title} />
      <Row>{s.items.filter((g) => g.titles > 0).map((g) => (
        <Link key={g.id} to={`/cinema?genre=${g.slug}`} className="relative shrink-0 snap-start w-40 md:w-48 aspect-[16/9] rounded-xl overflow-hidden ring-1 ring-white/[.06] group">
          {g.image && <img src={g.image} alt="" loading="lazy" className="absolute inset-0 w-full h-full object-cover opacity-60 group-hover:opacity-80 group-hover:scale-105 transition duration-500" />}
          <div className="absolute inset-0 bg-gradient-to-t from-black/80" />
          <div className="absolute bottom-2 left-3"><div className="font-display font-semibold">{g.name}</div><div className="text-[11px] text-fg-muted">{g.titles} titles</div></div>
        </Link>))}
      </Row></div>);
  if (s.key === 'continue_watching') return (
    <div><SectionHeader title={s.title} to="/library" />
      <Row>{s.items.map((w) => (
        <LandscapeCard key={w.target_id} className="w-[72%] xs:w-64 md:w-72" item={{ ...w, access_type: null }} href={`/watch/${w.target_type}/${w.target_id}`}
          progress={w.duration_seconds ? w.position_seconds / w.duration_seconds : 0}
          subtitle={w.target_type === 'episode' ? `S${w.season_number} E${w.episode_number} · ${w.episode_title}` : `${dur(Math.max(0, (w.duration_seconds || 0) - w.position_seconds))} left`} />))}
      </Row></div>);
  if (s.key === 'latest_episodes') return (
    <div><SectionHeader title={s.title} />
      <Row>{s.items.map((e) => <LandscapeCard key={e.id} className="w-[72%] xs:w-64 md:w-72" item={{ ...e, banner_url: e.thumbnail_url || e.banner_url }} href={`/watch/episode/${e.id}`} subtitle={`${e.series_title} · S${e.season_number} E${e.episode_number}`} />)}</Row></div>);
  if (s.key === 'upcoming_premieres') return (
    <div><SectionHeader title={s.title} />
      <Row>{s.items.map((p) => (
        <Link key={p.id} to={titleHref(p)} className="relative shrink-0 snap-start w-[80%] xs:w-72 md:w-80 aspect-video rounded-xl overflow-hidden ring-1 ring-white/[.06]">
          <img src={p.banner_url} alt="" loading="lazy" className="absolute inset-0 w-full h-full object-cover" />
          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20" />
          <div className="absolute bottom-3 left-3 right-3"><AccessBadge type="upcoming" /><div className="font-display font-semibold mt-1">{p.title}</div>
            <div className="text-xs text-fg-muted">Premieres {new Date(p.release_date).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}</div></div>
        </Link>))}
      </Row></div>);
  return (
    <div><SectionHeader title={s.title} to={s.key === 'free_to_watch' ? '/cinema?access=free' : s.key === 'premium' ? '/cinema?access=premium' : s.key === 'trending_series' ? '/cinema?kind=series' : null} />
      <Row>{s.items.map((p) => <PosterCard key={p.id} p={p} className="w-[31%] xs:w-32 sm:w-36 md:w-40 lg:w-44" />)}</Row></div>
  );
}

export default function Home() {
  const { user } = useAuth();
  const { data, loading, error, reload } = useFetch('/home', [user?.id]);
  if (error) return <ErrorState error={error} retry={reload} />;
  const top = data?.sections.find((s) => s.key === 'top_ten');
  return (
    <div className="md:px-8 lg:px-10 md:pt-6 max-w-[1600px] mx-auto">
      <div className="pt-3 md:pt-0">
        {loading ? <div className="px-4 md:px-0"><Skeleton className="h-6 w-56 mb-3" /><div className="flex gap-3"><Skeleton className="w-[84%] md:w-[46%] aspect-[16/8]" /><Skeleton className="w-[46%] aspect-[16/8] hidden md:block" /></div></div>
          : top ? <TopTenCarousel items={top.items} interval={data.carousel_interval_seconds} />
            : null}
      </div>
      {!user && !loading && <div className="mt-7"><Hero /></div>}
      {user && !user.premium && !loading && (
        <Link to="/plans" className="mx-4 md:mx-0 mt-6 flex items-center gap-3 rounded-2xl p-4 bg-gradient-to-r from-brand-violet/40 via-brand-magenta/25 to-brand-orange/20 border border-white/10">
          <Flame className="text-brand-orange shrink-0" /><div className="text-sm"><b>Unlock every premium movie & series</b> across all creators for $4.99/month.</div><span className="ml-auto btn btn-primary btn-sm">Go Premium</span>
        </Link>
      )}
      <div className="flex flex-col gap-8 md:gap-10 mt-8">
        {loading ? [1, 2, 3].map((i) => <div key={i} className="px-4 md:px-0"><Skeleton className="h-5 w-40 mb-3" /><div className="flex gap-3">{[1, 2, 3, 4, 5, 6].map((j) => <Skeleton key={j} className="w-32 md:w-40 aspect-[2/3] shrink-0" />)}</div></div>)
          : data.sections.map((s) => <Section key={s.key} s={s} />)}
      </div>
    </div>
  );
}
