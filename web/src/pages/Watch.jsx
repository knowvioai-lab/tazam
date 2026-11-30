import { useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { MessageCircle, ChevronRight } from 'lucide-react';
import { useFetch, useAuth } from '../lib/auth.jsx';
import Player from '../components/Player.jsx';
import { PageLoader, ErrorState, cx } from '../components/ui.jsx';
import { CommentsSheet, ReportDialog } from '../components/Social.jsx';
import { dur } from '../lib/api.js';

export default function Watch() {
  const { type, id } = useParams();
  const { user } = useAuth();
  const nav = useNavigate();
  const isEp = type === 'episode';
  const { data, loading, error, reload } = useFetch(isEp ? `/episodes/${id}` : `/productions/${id}`, [user?.id]);
  const series = useFetch(isEp && data ? `/series/${data.series.slug}` : null, [data?.series?.slug]);
  const [comments, setComments] = useState(false), [report, setReport] = useState(false);
  if (loading) return <div className="h-dvh bg-black"><PageLoader /></div>;
  if (error) return <ErrorState error={error} retry={reload} />;
  const title = isEp ? `${data.series.title} · S${data.season_number}:E${data.episode_number} ${data.title}` : data.title;
  const back = () => (window.history.length > 2 ? nav(-1) : nav(isEp ? `/series/${data.series.slug}` : `/title/${data.slug}`));
  const season = series.data?.seasons.find((s) => s.episodes.some((e) => e.id === id));
  return (
    <div className="min-h-dvh bg-black flex flex-col lg:flex-row">
      <div className="relative w-full aspect-video lg:aspect-auto lg:h-dvh lg:flex-1 landscape:max-lg:h-dvh landscape:max-lg:aspect-auto">
        <Player key={id} target={{ type: isEp ? 'episode' : 'movie', id, scopeId: id === data.id && !isEp ? data.id : id }} title={title} onBack={back}
          nextEpisode={isEp ? data.next : undefined} returnTo={`/watch/${type}/${id}`} onReport={user ? () => setReport(true) : undefined} />
      </div>
      <aside className="flex-1 lg:flex-none lg:w-[380px] lg:h-dvh lg:overflow-y-auto bg-ink border-l border-white/[.06] p-4 flex flex-col gap-4">
        <div>
          <Link to={isEp ? `/series/${data.series.slug}` : `/title/${data.slug}`} className="text-xs text-fg-muted hover:text-fg flex items-center gap-1">{isEp ? data.series.title : 'Movie details'}<ChevronRight size={13} /></Link>
          <h1 className="font-display text-xl font-semibold mt-1">{isEp ? `${data.episode_number}. ${data.title}` : data.title}</h1>
          <p className="text-sm text-fg-muted mt-1.5 line-clamp-4">{isEp ? data.description : data.synopsis}</p>
          <button onClick={() => setComments(true)} className="btn btn-ghost btn-sm mt-3"><MessageCircle size={15} />Comments</button>
        </div>
        {season && (
          <div>
            <h2 className="text-sm font-semibold text-fg-muted mb-2">Season {season.season_number}</h2>
            <div className="flex flex-col gap-1">
              {season.episodes.map((e) => (
                <Link key={e.id} to={e.state === 'upcoming' ? '#' : `/watch/episode/${e.id}`} replace className={cx('flex gap-3 p-2 rounded-xl', e.id === id ? 'bg-white/[.08]' : 'hover:bg-white/[.04]', e.state === 'upcoming' && 'opacity-50 pointer-events-none')}>
                  <img src={e.thumbnail_url} alt="" className="w-24 aspect-video rounded-md object-cover" />
                  <div className="min-w-0"><div className="text-sm font-medium line-clamp-1">{e.episode_number}. {e.title}</div>
                    <div className="text-xs text-fg-dim">{e.state === 'upcoming' ? `Releases ${new Date(e.release_date).toLocaleDateString()}` : `${dur(e.duration_seconds)}${['free', 'available'].includes(e.state) ? '' : ' · ' + e.state}`}</div></div>
                </Link>
              ))}
            </div>
          </div>
        )}
      </aside>
      <CommentsSheet open={comments} onClose={() => setComments(false)} target={{ type: isEp ? 'episode' : 'production', id: isEp ? id : data.id }} />
      <ReportDialog open={report} onClose={() => setReport(false)} target={{ type: isEp ? 'episode' : 'production', id: isEp ? id : data.id }} />
    </div>
  );
}
