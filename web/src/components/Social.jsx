import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Send, Trash2, Flag } from 'lucide-react';
import { Sheet, Avatar, Spinner, useToast, Empty, cx } from './ui.jsx';
import { api, post, del, ago } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';

export function CommentsSheet({ open, onClose, target, onCount }) {
  const { user } = useAuth();
  const toast = useToast();
  const [items, setItems] = useState(null), [mod, setMod] = useState(false);
  const [body, setBody] = useState(''), [reply, setReply] = useState(null), [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setItems(null);
    api(`/comments?target_type=${target.type}&target_id=${target.id}`).then((r) => { setItems(r.data); setMod(r.meta?.can_moderate); }).catch(() => setItems([]));
  }, [open, target.type, target.id]);
  const submit = async (e) => {
    e.preventDefault();
    if (!body.trim()) return;
    setBusy(true);
    try {
      const c = await post('/comments', { target_type: target.type, target_id: target.id, body, parent_id: reply?.id });
      if (reply) setItems((x) => x.map((t) => (t.id === (reply.parent_id || reply.id) ? { ...t, replies: [...t.replies, c] } : t)));
      else { setItems((x) => [c, ...x]); onCount?.(1); }
      setBody(''); setReply(null);
    } catch (er) { toast(er, 'error'); } finally { setBusy(false); }
  };
  const remove = async (c) => { try { await del(`/comments/${c.id}`); setItems((x) => x.filter((t) => t.id !== c.id).map((t) => ({ ...t, replies: t.replies.filter((r) => r.id !== c.id) }))); } catch (er) { toast(er, 'error'); } };
  const C = ({ c, child }) => (
    <div className={cx('flex gap-3', child && 'ml-11 mt-3')}>
      <Avatar src={c.author.avatar_url} name={c.author.full_name || c.author.username} size={child ? 28 : 34} />
      <div className="min-w-0 flex-1">
        <div className="text-xs text-fg-dim"><span className="font-semibold text-fg-muted">@{c.author.username}</span> · {ago(c.created_at)}</div>
        <p className="text-sm mt-0.5 whitespace-pre-wrap break-words">{c.body}</p>
        <div className="flex gap-3 mt-1 text-xs text-fg-dim">
          {user && <button onClick={() => setReply(c)} className="hover:text-fg">Reply</button>}
          {(mod || c.author.id === user?.id) && <button onClick={() => remove(c)} className="hover:text-bad flex items-center gap-1"><Trash2 size={11} />{c.author.id === user?.id ? 'Delete' : 'Hide'}</button>}
          {user && c.author.id !== user.id && <ReportButton target={{ type: 'comment', id: c.id }} small />}
        </div>
        {!child && c.replies?.map((r) => <C key={r.id} c={r} child />)}
      </div>
    </div>
  );
  return (
    <Sheet open={open} onClose={onClose} title={`Comments${items ? ` · ${items.length}` : ''}`}
      footer={user ? (
        <form onSubmit={submit} className="flex gap-2 items-center">
          {reply && <button type="button" onClick={() => setReply(null)} className="chip shrink-0">@{reply.author.username} ×</button>}
          <input className="input h-10" placeholder={reply ? 'Write a reply…' : 'Add a comment…'} value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} />
          <button className="btn btn-brand h-10 w-10 px-0 shrink-0" disabled={busy || !body.trim()} aria-label="Send">{busy ? <Spinner /> : <Send size={17} />}</button>
        </form>
      ) : <Link to="/login" className="btn btn-ghost w-full">Sign in to comment</Link>}>
      {!items ? <div className="py-10 grid place-items-center"><Spinner /></div> : !items.length ? <Empty title="No comments yet">Be the first to share what you think.</Empty>
        : <div className="flex flex-col gap-5">{items.map((c) => <C key={c.id} c={c} />)}</div>}
    </Sheet>
  );
}

const CATS = [['copyright', 'Copyright violation'], ['likeness', 'Unauthorized use of my likeness'], ['inappropriate', 'Inappropriate content'], ['misleading_ai', 'Misleading AI content presented as real'],
  ['not_ai_generated', 'Not AI-generated (eligibility)'], ['harassment', 'Harassment'], ['spam', 'Spam'], ['fraud', 'Fraudulent activity'], ['other', 'Something else']];
export function ReportDialog({ open, onClose, target }) {
  const toast = useToast();
  const [cat, setCat] = useState(''), [details, setDetails] = useState(''), [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try { const r = await post('/reports', { target_type: target.type, target_id: target.id, category: cat, details }); toast(`Report ${r.case_number} submitted. Thank you.`, 'success'); onClose(); setCat(''); setDetails(''); }
    catch (e) { toast(e, 'error'); } finally { setBusy(false); }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Report" footer={<button className="btn btn-brand w-full" disabled={!cat || busy} onClick={submit}>{busy && <Spinner />}Submit report</button>}>
      <div className="flex flex-col gap-1.5">
        {CATS.map(([k, l]) => <label key={k} className={cx('flex items-center gap-3 p-3 rounded-xl border cursor-pointer', cat === k ? 'border-brand bg-brand/10' : 'border-white/[.06] hover:bg-white/[.03]')}><input type="radio" name="cat" checked={cat === k} onChange={() => setCat(k)} className="accent-brand" /><span className="text-sm">{l}</span></label>)}
      </div>
      <textarea className="input mt-3" placeholder="Add details (optional)" value={details} onChange={(e) => setDetails(e.target.value)} maxLength={2000} />
    </Sheet>
  );
}
export function ReportButton({ target, small, className = '' }) {
  const [o, setO] = useState(false);
  const { user } = useAuth();
  if (!user) return null;
  return <><button onClick={() => setO(true)} className={cx(small ? 'hover:text-fg flex items-center gap-1' : 'btn btn-ghost btn-sm', className)}><Flag size={small ? 11 : 15} />Report</button><ReportDialog open={o} onClose={() => setO(false)} target={target} /></>;
}

export async function share(type, id, title, toast) {
  try {
    const { url } = await api(`/share?type=${type}&id=${id}`);
    if (navigator.share) await navigator.share({ title, url }).catch(() => {});
    else { await navigator.clipboard.writeText(url); toast?.('Link copied', 'success'); }
  } catch (e) { toast?.(e, 'error'); }
}
