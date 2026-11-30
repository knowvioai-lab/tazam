import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Bell, Film, Tv, Crown, Wallet, ShieldAlert, MessageCircle, CheckCircle2, XCircle } from 'lucide-react';
import { useFetch } from '../lib/auth.jsx';
import { post, ago } from '../lib/api.js';
import { PageLoader, Empty, cx } from '../components/ui.jsx';

const ICONS = { new_episode: Tv, new_season: Tv, new_movie: Film, new_series: Tv, subscription: Crown, payment_failed: XCircle, earnings: Wallet, earnings_settled: Wallet, withdrawal: Wallet,
  security: ShieldAlert, comment_reply: MessageCircle, new_comment: MessageCircle, content_approved: CheckCircle2, content_rejected: XCircle, processing_complete: CheckCircle2, processing_failed: XCircle };

export default function Notifications() {
  const { data, loading } = useFetch('/notifications');
  useEffect(() => { if (data?.length) post('/notifications/read', {}).catch(() => {}); }, [data]);
  if (loading) return <PageLoader />;
  return (
    <div className="px-4 md:px-8 pt-4 md:pt-8 max-w-3xl mx-auto">
      <div className="flex items-center justify-between mb-4"><h1 className="font-display text-2xl md:text-3xl font-bold">Notifications</h1><Link to="/profile/notifications" className="text-sm text-fg-muted hover:text-fg">Settings</Link></div>
      {!data?.length ? <Empty icon={Bell} title="You’re all caught up">New episodes, releases from creators you follow and account updates appear here.</Empty> : (
        <div className="flex flex-col gap-1">
          {data.map((n) => {
            const Icon = ICONS[n.type] || Bell;
            const inner = (<><div className={cx('w-10 h-10 rounded-full grid place-items-center shrink-0', n.read_at ? 'bg-white/[.05] text-fg-muted' : 'bg-brand/20 text-brand')}><Icon size={18} /></div>
              <div className="min-w-0 flex-1"><div className={cx('text-sm', !n.read_at && 'font-semibold')}>{n.title}</div>{n.body && <div className="text-sm text-fg-muted line-clamp-2">{n.body}</div>}<div className="text-xs text-fg-dim mt-0.5">{ago(n.created_at)}</div></div>
              {!n.read_at && <span className="w-2 h-2 rounded-full bg-brand-magenta mt-2" />}</>);
            return n.link ? <Link key={n.id} to={n.link} className="flex gap-3 p-3 rounded-xl hover:bg-white/[.04]">{inner}</Link> : <div key={n.id} className="flex gap-3 p-3 rounded-xl">{inner}</div>;
          })}
        </div>
      )}
    </div>
  );
}
