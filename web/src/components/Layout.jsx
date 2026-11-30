import { NavLink, Outlet, Link, useLocation, useNavigate } from 'react-router-dom';
import { Home, Flame, Clapperboard, Library, User, Search, Bell, LayoutDashboard, Shield, Crown, LogIn } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Logo, Avatar, cx } from './ui.jsx';
import { useAuth } from '../lib/auth.jsx';
import { api } from '../lib/api.js';

const NAV = [
  { to: '/', label: 'Home', icon: Home, end: true },
  { to: '/discover', label: 'Discover', icon: Flame },
  { to: '/cinema', label: 'Cinema', icon: Clapperboard },
  { to: '/library', label: 'Library', icon: Library },
  { to: '/profile', label: 'Profile', icon: User },
];

function useUnread(user) {
  const [n, setN] = useState(0);
  const loc = useLocation();
  useEffect(() => { if (!user) return setN(0); api('/notifications').then((r) => setN(r.meta?.unread || 0)).catch(() => {}); }, [user, loc.pathname]);
  return n;
}

export default function Layout() {
  const { user, has } = useAuth();
  const loc = useLocation();
  const nav = useNavigate();
  const unread = useUnread(user);
  const immersive = loc.pathname.startsWith('/discover');
  return (
    <div className="min-h-dvh md:pl-[232px]">
      {/* Desktop sidebar */}
      <aside className="hidden md:flex fixed inset-y-0 left-0 w-[232px] flex-col border-r border-white/[.06] bg-ink-900/95 backdrop-blur-xl z-40 px-3 py-5">
        <Logo className="px-3 mb-7" />
        <button onClick={() => nav('/search')} className="flex items-center gap-3 mx-1 mb-4 h-10 px-3 rounded-xl bg-white/[.05] border border-white/[.06] text-fg-dim text-sm hover:text-fg"><Search size={17} />Search</button>
        <nav className="flex flex-col gap-0.5" aria-label="Primary">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => cx('flex items-center gap-3 h-11 px-3 rounded-xl text-[15px] font-medium transition', isActive ? 'bg-white/[.08] text-fg' : 'text-fg-muted hover:text-fg hover:bg-white/[.04]')}>
              {({ isActive }) => <><n.icon size={20} className={isActive ? 'text-brand' : ''} />{n.label}</>}
            </NavLink>
          ))}
          <NavLink to="/notifications" className={({ isActive }) => cx('flex items-center gap-3 h-11 px-3 rounded-xl text-[15px] font-medium transition', isActive ? 'bg-white/[.08]' : 'text-fg-muted hover:text-fg hover:bg-white/[.04]')}>
            <span className="relative"><Bell size={20} />{unread > 0 && <span className="absolute -top-1 -right-1.5 min-w-4 h-4 px-1 rounded-full bg-brand-magenta text-[10px] font-bold grid place-items-center">{unread}</span>}</span>Notifications
          </NavLink>
        </nav>
        <div className="mt-6 pt-5 border-t border-white/[.06] flex flex-col gap-0.5">
          {user?.creator ? <NavLink to="/studio" className={({ isActive }) => cx('flex items-center gap-3 h-11 px-3 rounded-xl text-[15px] font-medium', isActive ? 'bg-white/[.08]' : 'text-fg-muted hover:text-fg hover:bg-white/[.04]')}><LayoutDashboard size={20} />Creator Studio</NavLink>
            : user && <Link to="/become-creator" className="flex items-center gap-3 h-11 px-3 rounded-xl text-[15px] font-medium text-fg-muted hover:text-fg hover:bg-white/[.04]"><LayoutDashboard size={20} />Become a Creator</Link>}
          {has('admin', 'moderator', 'finance') && <NavLink to="/admin" className={({ isActive }) => cx('flex items-center gap-3 h-11 px-3 rounded-xl text-[15px] font-medium', isActive ? 'bg-white/[.08]' : 'text-fg-muted hover:text-fg hover:bg-white/[.04]')}><Shield size={20} />Admin</NavLink>}
        </div>
        <div className="mt-auto">
          {!user ? (
            <div className="card p-4">
              <p className="text-sm text-fg-muted mb-3">One subscription. Thousands of AI films.</p>
              <Link to="/register" className="btn btn-brand w-full">Join Tazam</Link>
              <Link to="/login" className="btn btn-ghost w-full mt-2">Sign in</Link>
            </div>
          ) : !user.premium ? (
            <Link to="/plans" className="block card p-4 hover:border-brand/40 transition">
              <div className="flex items-center gap-2 font-semibold"><Crown size={16} className="text-brand-orange" />Go Premium</div>
              <p className="text-xs text-fg-muted mt-1">Unlimited premium movies & series, ad-free, Full HD.</p>
            </Link>
          ) : (
            <Link to="/profile" className="flex items-center gap-3 p-2 rounded-xl hover:bg-white/[.04]">
              <Avatar src={user.avatar_url} name={user.full_name} size={36} />
              <div className="min-w-0"><div className="text-sm font-medium truncate">{user.full_name}</div><div className="text-xs text-brand flex items-center gap-1"><Crown size={11} />Premium</div></div>
            </Link>
          )}
        </div>
      </aside>

      {/* Mobile top bar */}
      {!immersive && (
        <header className="md:hidden sticky top-0 z-40 flex items-center justify-between h-14 px-4 bg-ink/85 backdrop-blur-xl border-b border-white/[.04]">
          <Logo small />
          <div className="flex items-center gap-1">
            <Link to="/search" className="p-2.5 rounded-full hover:bg-white/10" aria-label="Search"><Search size={21} /></Link>
            {user ? <Link to="/notifications" className="relative p-2.5 rounded-full hover:bg-white/10" aria-label="Notifications"><Bell size={21} />{unread > 0 && <span className="absolute top-1.5 right-1.5 w-2.5 h-2.5 rounded-full bg-brand-magenta ring-2 ring-ink" />}</Link>
              : <Link to="/login" className="btn btn-ghost btn-sm ml-1"><LogIn size={15} />Sign in</Link>}
          </div>
        </header>
      )}

      <main className={cx(immersive ? '' : 'pb-24 md:pb-10')}><Outlet /></main>

      {/* Mobile bottom navigation */}
      <nav className={cx('md:hidden fixed bottom-0 inset-x-0 z-50 border-t pb-safe', immersive ? 'bg-black border-white/[.08]' : 'bg-ink/95 backdrop-blur-xl border-white/[.06]')} aria-label="Primary">
        <div className="grid grid-cols-5 h-16">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => cx('flex flex-col items-center justify-center gap-1 text-[10.5px] font-medium', isActive ? 'text-fg' : 'text-fg-dim')}>
              {({ isActive }) => <><n.icon size={22} strokeWidth={isActive ? 2.4 : 1.8} className={isActive ? 'text-brand' : ''} />{n.label}</>}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}
