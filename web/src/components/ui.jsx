import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { X, Crown, Lock, Sparkles, Star, BadgeCheck, Loader2, Users } from 'lucide-react';
import { money } from '../lib/api.js';

export const cx = (...a) => a.filter(Boolean).join(' ');

export function Logo({ className = '', small }) {
  return (
    <Link to="/" className={cx('flex items-center gap-2 shrink-0', className)} aria-label="Tazam home">
      <img src="/logo-mark.png" alt="" className={small ? 'w-7 h-7' : 'w-8 h-8'} />
      <span className="font-display font-bold text-[22px] tracking-tight">Tazam</span>
    </Link>
  );
}

// Toasts
const ToastCtx = createContext(() => {});
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((msg, type = 'info') => {
    const id = Math.random();
    setItems((x) => [...x, { id, msg: typeof msg === 'string' ? msg : msg?.message || 'Something went wrong', type }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), 3800);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="fixed z-[100] left-1/2 -translate-x-1/2 bottom-24 md:bottom-6 flex flex-col gap-2 w-[min(92vw,420px)] pointer-events-none" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={cx('fade-in pointer-events-auto rounded-xl px-4 py-3 text-sm font-medium shadow-2xl border backdrop-blur-xl',
            t.type === 'error' ? 'bg-bad/20 border-bad/40 text-white' : t.type === 'success' ? 'bg-ok/20 border-ok/40 text-white' : 'bg-ink-600/95 border-white/10')}>{t.msg}</div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

export function Sheet({ open, onClose, title, children, wide, footer }) {
  useEffect(() => {
    if (!open) return;
    const k = (e) => e.key === 'Escape' && onClose?.();
    document.addEventListener('keydown', k);
    const o = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', k); document.body.style.overflow = o; };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[90] flex items-end md:items-center justify-center" role="dialog" aria-modal="true" aria-label={title}>
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm fade-in" onClick={onClose} />
      <div className={cx('relative sheet-in md:fade-in w-full bg-ink-800 border border-white/10 rounded-t-3xl md:rounded-2xl max-h-[92dvh] flex flex-col shadow-2xl', wide ? 'md:max-w-3xl' : 'md:max-w-lg')}>
        <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-white/[.06]">
          <div className="md:hidden absolute left-1/2 -translate-x-1/2 top-2 w-10 h-1 rounded-full bg-white/20" />
          <h3 className="font-display font-semibold text-lg">{title}</h3>
          <button onClick={onClose} className="p-2 -mr-2 rounded-full hover:bg-white/10" aria-label="Close"><X size={20} /></button>
        </div>
        <div className="overflow-y-auto px-5 py-4 pb-safe">{children}</div>
        {footer && <div className="px-5 py-3 border-t border-white/[.06] pb-safe">{footer}</div>}
      </div>
    </div>
  );
}

export const Spinner = ({ className = '' }) => <Loader2 className={cx('animate-spin', className)} size={20} />;
export const PageLoader = () => <div className="flex justify-center py-24 text-fg-muted"><Spinner className="w-7 h-7" /></div>;
export const Skeleton = ({ className }) => <div className={cx('shimmer rounded-xl', className)} />;

export function Empty({ icon: Icon = Sparkles, title, children, action }) {
  return (
    <div className="flex flex-col items-center text-center py-14 px-6">
      <div className="w-14 h-14 rounded-2xl bg-white/[.05] grid place-items-center mb-4 text-brand"><Icon size={26} /></div>
      <h3 className="font-display text-lg font-semibold">{title}</h3>
      {children && <p className="text-fg-muted text-sm mt-1.5 max-w-sm">{children}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, retry }) {
  return <Empty title={error?.status === 404 ? 'Not found' : 'Something went wrong'} action={retry && <button className="btn btn-ghost" onClick={retry}>Try again</button>}>{error?.message}</Empty>;
}

export function AccessBadge({ type, price, className = '' }) {
  if (type === 'free') return <span className={cx('badge bg-ok/90 text-white', className)}>Free</span>;
  if (type === 'premium') return <span className={cx('badge bg-brand text-white', className)}><Crown size={11} />Premium</span>;
  if (type === 'exclusive') return <span className={cx('badge bg-brand-orange text-black', className)}><Sparkles size={11} />Exclusive{price ? ` · ${money(price)}` : ''}</span>;
  if (type === 'fanclub') return <span className={cx('badge bg-pink-500 text-white', className)}><Users size={11} />Fan club</span>;
  if (type === 'upcoming') return <span className={cx('badge bg-white/90 text-ink', className)}>Coming soon</span>;
  if (type === 'locked') return <span className={cx('badge bg-black/60 text-white', className)}><Lock size={11} /></span>;
  return null;
}

export function Avatar({ src, name, size = 40, className = '' }) {
  const ini = (name || '?').split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  return src ? <img src={src} alt="" loading="lazy" className={cx('rounded-full object-cover bg-ink-600 shrink-0', className)} style={{ width: size, height: size }} />
    : <div className={cx('rounded-full bg-brand grid place-items-center font-semibold shrink-0', className)} style={{ width: size, height: size, fontSize: size * 0.38 }}>{ini}</div>;
}
export const Verified = () => <BadgeCheck size={15} className="text-brand inline -mt-0.5" aria-label="Verified" />;
export const Rating = ({ value }) => value ? <span className="inline-flex items-center gap-1 text-warn"><Star size={13} fill="currentColor" />{Number(value).toFixed(1)}</span> : null;

export function Field({ label, error, hint, children, className = '' }) {
  return (
    <label className={cx('block', className)}>
      {label && <span className="label">{label}</span>}
      {children}
      {hint && !error && <span className="block text-xs text-fg-dim mt-1">{hint}</span>}
      {error && <span className="block text-xs text-bad mt-1">{error}</span>}
    </label>
  );
}

export function Tabs({ tabs, value, onChange, className = '' }) {
  return (
    <div className={cx('scroller gap-2 -mx-1 px-1', className)} role="tablist">
      {tabs.map((t) => {
        const v = typeof t === 'string' ? t : t.value;
        return <button key={v} role="tab" aria-selected={value === v} onClick={() => onChange(v)} className={cx('chip', value === v && 'chip-on')}>{typeof t === 'string' ? t : t.label}{t.count != null && <span className="opacity-60">{t.count}</span>}</button>;
      })}
    </div>
  );
}

export function Stat({ label, value, sub, icon: Icon, accent }) {
  return (
    <div className="card p-4">
      <div className="flex items-center justify-between text-fg-muted text-xs font-medium">{label}{Icon && <Icon size={16} className={accent || 'text-brand'} />}</div>
      <div className="font-display text-2xl font-semibold mt-1.5 tabular-nums">{value}</div>
      {sub && <div className="text-xs text-fg-dim mt-0.5">{sub}</div>}
    </div>
  );
}

export function StatusPill({ status }) {
  const map = { published: 'bg-ok/15 text-ok', approved: 'bg-ok/15 text-ok', active: 'bg-ok/15 text-ok', paid: 'bg-ok/15 text-ok', succeeded: 'bg-ok/15 text-ok', settled: 'bg-ok/15 text-ok', ready: 'bg-ok/15 text-ok', actioned: 'bg-ok/15 text-ok', resolved: 'bg-ok/15 text-ok',
    pending_review: 'bg-warn/15 text-warn', under_review: 'bg-warn/15 text-warn', pending: 'bg-warn/15 text-warn', processing: 'bg-sky-500/15 text-sky-300', scheduled: 'bg-sky-500/15 text-sky-300', uploading: 'bg-sky-500/15 text-sky-300', investigating: 'bg-warn/15 text-warn', open: 'bg-warn/15 text-warn', grace_period: 'bg-warn/15 text-warn',
    rejected: 'bg-bad/15 text-bad', failed: 'bg-bad/15 text-bad', suspended: 'bg-bad/15 text-bad', processing_failed: 'bg-bad/15 text-bad', changes_required: 'bg-orange-500/15 text-orange-300', expired: 'bg-white/10 text-fg-muted', cancelled: 'bg-white/10 text-fg-muted' };
  return <span className={cx('badge normal-case font-semibold text-[11px]', map[status] || 'bg-white/10 text-fg-muted')}>{String(status || '').replace(/_/g, ' ')}</span>;
}

export function Confirm({ open, title, children, confirmLabel = 'Confirm', danger, onConfirm, onClose, busy }) {
  return (
    <Sheet open={open} onClose={onClose} title={title} footer={<div className="flex gap-2 justify-end"><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button disabled={busy} className={cx('btn', danger ? 'btn-danger' : 'btn-brand')} onClick={onConfirm}>{busy && <Spinner />}{confirmLabel}</button></div>}>
      <div className="text-fg-muted text-sm">{children}</div>
    </Sheet>
  );
}

export function SectionHeader({ title, to, action }) {
  return (
    <div className="flex items-end justify-between mb-3 px-4 md:px-0">
      <h2 className="font-display text-lg md:text-xl font-semibold">{title}</h2>
      {to && <Link to={to} className="text-sm text-fg-muted hover:text-fg">See all</Link>}
      {action}
    </div>
  );
}
