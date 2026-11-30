import { useEffect, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { Save, Send, Plus, ChevronLeft, AlertTriangle, CheckCircle2, Trash2, Calendar, Eye } from 'lucide-react';
import { api, post, patch, del, money, dur } from '../../lib/api.js';
import { useFetch } from '../../lib/auth.jsx';
import { Field, Spinner, useToast, StatusPill, Sheet, PageLoader, Confirm, cx } from '../../components/ui.jsx';
import { VideoUpload, ImageUpload } from '../../components/Uploaders.jsx';

const TYPES = { movie: [['feature_film', 'Feature film'], ['short_film', 'Short film'], ['animation', 'Animation'], ['documentary', 'Documentary']], series: [['series', 'Series'], ['micro_drama', 'Micro-drama']] };
const toLocal = (d) => (d ? new Date(new Date(d).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');
const blank = (kind) => ({
  title: '', synopsis: '', content_type: kind === 'series' ? 'series' : 'feature_film', primary_genre: '', genres: [], language: 'English', age_rating: 'PG', access_type: kind === 'series' ? 'premium' : 'free',
  price_cents: 299, rental_hours: 48, release_date: '', poster_url: '', banner_url: '', video_asset_id: null, tags: '', credits: '', production_status: 'upcoming', release_frequency: 'Weekly', est_seasons: '', est_episodes: '',
  transition_at: '', transition_to: '', ai: { tools_used: '', visual_nature: '', synthetic_voice: false, synthetic_likeness: false, likeness_consent: '', third_party_assets: '', commercial_rights_confirmed: false, human_contributions: '', is_dramatization: false },
});

export default function ContentEditor({ kind: kindProp, creator }) {
  const { id } = useParams();
  const isNew = !id;
  const nav = useNavigate();
  const toast = useToast();
  const { data: genres } = useFetch('/genres');
  const [f, setF] = useState(null), [orig, setOrig] = useState(null), [busy, setBusy] = useState(false), [err, setErr] = useState(null), [del_, setDel] = useState(false);
  const load = async () => {
    if (isNew) { setF(blank(kindProp)); return; }
    const p = await api(`/creator/content/${id}`);
    setOrig(p);
    setF({ ...blank(p.kind), ...p, price_cents: p.price_cents || 299, rental_hours: p.rental_hours || 48, release_date: toLocal(p.release_date), transition_at: toLocal(p.transition_at), transition_to: p.transition_to || '',
      tags: (p.tags || []).join(', '), primary_genre: p.primary_genre || '', genres: p.genres.filter((g) => g !== p.primary_genre), ai: p.ai_disclosure || blank().ai, est_seasons: p.est_seasons || '', est_episodes: p.est_episodes || '' });
  };
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [id]);
  if (!f) return <PageLoader />;
  const kind = orig?.kind || kindProp;
  const set = (k) => (e) => setF({ ...f, [k]: e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e });
  const setAi = (k) => (e) => setF({ ...f, ai: { ...f.ai, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value } });
  const payload = () => ({
    title: f.title, synopsis: f.synopsis, content_type: f.content_type, primary_genre: Number(f.primary_genre), genres: f.genres.map(Number), language: f.language, age_rating: f.age_rating, access_type: f.access_type,
    price_cents: f.access_type === 'exclusive' ? Number(f.price_cents) : null, rental_hours: f.access_type === 'exclusive' && f.rental_hours ? Number(f.rental_hours) : null,
    transition_at: f.access_type === 'exclusive' && f.transition_at ? new Date(f.transition_at).toISOString() : null, transition_to: f.access_type === 'exclusive' && f.transition_to ? f.transition_to : null,
    release_date: f.release_date ? new Date(f.release_date).toISOString() : null, poster_url: f.poster_url || null, banner_url: f.banner_url || null, video_asset_id: f.video_asset_id || null,
    tags: f.tags.split(',').map((t) => t.trim()).filter(Boolean), credits: f.credits || null,
    ...(kind === 'series' ? { production_status: f.production_status, release_frequency: f.release_frequency, est_seasons: f.est_seasons ? Number(f.est_seasons) : null, est_episodes: f.est_episodes ? Number(f.est_episodes) : null } : {}),
    ai_disclosure: f.ai.commercial_rights_confirmed ? { ...f.ai, likeness_consent: f.ai.likeness_consent || null } : undefined,
  });
  const save = async (andSubmit) => {
    setBusy(true); setErr(null);
    try {
      if (!f.primary_genre) throw new Error('Choose a primary genre');
      let pid = id;
      if (isNew) { const p = await post(`/creator/${kind === 'series' ? 'series' : 'movies'}`, payload()); pid = p.id; }
      else { const r = await patch(`/creator/content/${id}`, payload()); if (r.requires_review) toast('Changes saved — this title will be re-reviewed before going live again'); }
      if (andSubmit) { const r = await post(`/creator/content/${pid}/submit`); toast(r.automated_checks?.passed ? 'Submitted for moderation' : `Submitted — automated screening flagged: ${r.automated_checks.issues.join('; ')}`, 'success'); }
      else toast('Saved', 'success');
      if (isNew) nav(`/studio/content/${pid}`, { replace: true }); else load();
    } catch (e) { setErr(e.message); toast(e, 'error'); } finally { setBusy(false); }
  };
  const canSubmit = orig && ['draft', 'changes_required', 'rejected', 'processing_failed', 'unpublished'].includes(orig.status);
  return (
    <div className="pb-24">
      <div className="flex items-center gap-2 mb-4">
        <Link to={kind === 'series' ? '/studio/series' : '/studio/content'} className="p-2 -ml-2 rounded-full hover:bg-white/10"><ChevronLeft /></Link>
        <h1 className="font-display text-2xl font-bold flex-1 truncate">{isNew ? `New ${kind === 'series' ? 'series' : 'movie'}` : f.title}</h1>
        {orig && <StatusPill status={orig.status} />}
        {orig?.status === 'published' && <Link to={`/${kind === 'series' ? 'series' : 'title'}/${orig.slug}`} className="btn btn-ghost btn-sm"><Eye size={14} />View</Link>}
      </div>
      {orig?.review_note && ['changes_required', 'rejected', 'processing_failed', 'pending_review'].includes(orig.status) && <div className="mb-4 rounded-xl border border-warn/30 bg-warn/10 p-3 text-sm flex gap-2"><AlertTriangle size={17} className="text-warn shrink-0" /><div><b>Moderator note:</b> {orig.review_note}</div></div>}
      <div className="grid lg:grid-cols-[1fr_300px] gap-6">
        <div className="flex flex-col gap-5">
          <section className="card p-5 grid sm:grid-cols-2 gap-4">
            <h2 className="sm:col-span-2 font-semibold">Production details</h2>
            <Field label="Title *" className="sm:col-span-2"><input className="input" value={f.title} onChange={set('title')} /></Field>
            <Field label="Synopsis *" className="sm:col-span-2"><textarea className="input" value={f.synopsis} onChange={set('synopsis')} /></Field>
            <Field label="Content type *"><select className="input" value={f.content_type} onChange={set('content_type')}>{TYPES[kind].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
            <Field label="Primary language *"><input className="input" value={f.language} onChange={set('language')} /></Field>
            <Field label="Primary genre *"><select className="input" value={f.primary_genre} onChange={set('primary_genre')}><option value="">Select…</option>{genres?.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>
            <Field label="Age rating declaration *"><select className="input" value={f.age_rating} onChange={set('age_rating')}>{['G', 'PG', 'PG-13', '16+', '18+'].map((r) => <option key={r}>{r}</option>)}</select></Field>
            <div className="sm:col-span-2"><span className="label">Additional genres</span><div className="flex flex-wrap gap-2">{genres?.filter((g) => String(g.id) !== String(f.primary_genre)).map((g) => <button type="button" key={g.id} onClick={() => setF({ ...f, genres: f.genres.map(String).includes(String(g.id)) ? f.genres.filter((x) => String(x) !== String(g.id)) : [...f.genres, g.id] })} className={cx('chip', f.genres.map(String).includes(String(g.id)) && 'chip-on')}>{g.name}</button>)}</div></div>
            <Field label={kind === 'series' ? 'Premiere date' : 'Release date *'} hint="Leave empty to release as soon as it’s approved. A future date schedules it."><input type="datetime-local" className="input" value={f.release_date} onChange={set('release_date')} /></Field>
            <Field label="Tags & keywords" hint="Comma separated"><input className="input" value={f.tags} onChange={set('tags')} /></Field>
            <Field label="Production credits" className="sm:col-span-2"><textarea className="input min-h-[70px]" value={f.credits || ''} onChange={set('credits')} /></Field>
            {kind === 'series' && <>
              <Field label="Production status"><select className="input" value={f.production_status} onChange={set('production_status')}>{['upcoming', 'ongoing', 'completed', 'on_hiatus', 'cancelled'].map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}</select></Field>
              <Field label="Release frequency"><input className="input" value={f.release_frequency || ''} onChange={set('release_frequency')} placeholder="Weekly" /></Field>
              <Field label="Estimated seasons"><input type="number" min="1" className="input" value={f.est_seasons} onChange={set('est_seasons')} /></Field>
              <Field label="Estimated episodes"><input type="number" min="1" className="input" value={f.est_episodes} onChange={set('est_episodes')} /></Field>
            </>}
          </section>

          {kind === 'movie' && <section className="card p-5"><h2 className="font-semibold mb-3">Video</h2><VideoUpload value={f.video_asset_id} onChange={(v) => setF((x) => ({ ...x, video_asset_id: v }))} hint="MP4, MOV or WebM · up to 180 min · 10 GB" /></section>}

          <section className="card p-5 flex flex-col gap-4">
            <h2 className="font-semibold">Distribution & monetization</h2>
            <div className="grid sm:grid-cols-2 gap-2">
              {[['free', 'Free', 'All users · ad revenue (70%)'], ['premium', 'Standard premium', 'Subscribers · 75% of their subscription by watch time'], ['exclusive', 'Exclusive premiere', 'Purchase or rental · you keep 90%'], ['fanclub', 'Fan club exclusive', 'Your members · 90% membership revenue']].map(([v, l, d]) => (
                <label key={v} className={cx('p-3 rounded-xl border cursor-pointer', f.access_type === v ? 'border-brand bg-brand/10' : 'border-white/10 hover:bg-white/[.03]', ['exclusive', 'fanclub'].includes(v) && !creator?.monetization_enabled && 'opacity-50 pointer-events-none')}>
                  <input type="radio" className="hidden" checked={f.access_type === v} onChange={() => setF({ ...f, access_type: v })} /><div className="font-medium text-sm">{l}</div><div className="text-xs text-fg-dim mt-0.5">{d}</div></label>))}
            </div>
            {f.access_type === 'exclusive' && <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Price (USD)" hint="Maximum $5.00. New prices apply to future purchases only."><input type="number" min="0.5" max="5" step="0.01" className="input" value={(f.price_cents / 100).toFixed(2)} onChange={(e) => setF({ ...f, price_cents: Math.round(Number(e.target.value) * 100) })} /></Field>
              <Field label="Rental window" hint="Shown to buyers before payment"><select className="input" value={f.rental_hours || ''} onChange={set('rental_hours')}><option value="">Purchase only</option><option value="24">24 hours</option><option value="48">48 hours</option><option value="72">72 hours</option><option value="168">7 days</option></select></Field>
              <Field label="Then move to…"><select className="input" value={f.transition_to} onChange={set('transition_to')}><option value="">Stay exclusive</option><option value="premium">Standard premium</option><option value="free">Free</option></select></Field>
              {f.transition_to && <Field label="On"><input type="datetime-local" className="input" value={f.transition_at} onChange={set('transition_at')} /></Field>}
            </div>}
            {f.price_cents > 500 && <p className="text-xs text-bad">Price exceeds the $5.00 maximum.</p>}
          </section>

          <section className="card p-5 grid sm:grid-cols-2 gap-4">
            <h2 className="sm:col-span-2 font-semibold">AI usage & rights declaration *</h2>
            <Field label="AI tools used *" className="sm:col-span-2"><input className="input" value={f.ai.tools_used} onChange={setAi('tools_used')} placeholder="e.g. Runway Gen-4, Midjourney, ElevenLabs" /></Field>
            <Field label="Nature of AI-generated visuals *" className="sm:col-span-2"><textarea className="input min-h-[70px]" value={f.ai.visual_nature} onChange={setAi('visual_nature')} /></Field>
            <label className="flex gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={f.ai.synthetic_voice} onChange={setAi('synthetic_voice')} />Uses synthetic voices</label>
            <label className="flex gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={f.ai.synthetic_likeness} onChange={setAi('synthetic_likeness')} />Uses synthetic or cloned human likeness</label>
            {f.ai.synthetic_likeness && <Field label="Likeness consent details *" className="sm:col-span-2"><input className="input" value={f.ai.likeness_consent || ''} onChange={setAi('likeness_consent')} placeholder="Whose likeness, and how consent was obtained" /></Field>}
            <Field label="Third-party music / copyrighted assets" className="sm:col-span-2"><input className="input" value={f.ai.third_party_assets || ''} onChange={setAi('third_party_assets')} /></Field>
            <Field label="Human creative contributions" className="sm:col-span-2"><input className="input" value={f.ai.human_contributions || ''} onChange={setAi('human_contributions')} placeholder="Script, editing, direction, sound…" /></Field>
            {f.content_type === 'documentary' && <label className="sm:col-span-2 flex gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={f.ai.is_dramatization} onChange={setAi('is_dramatization')} />Contains AI reconstructions / dramatized scenes (shown to viewers)</label>}
            <label className="sm:col-span-2 flex gap-2 text-sm p-3 rounded-xl bg-white/[.03]"><input type="checkbox" className="accent-brand mt-0.5" checked={f.ai.commercial_rights_confirmed} onChange={setAi('commercial_rights_confirmed')} />I confirm AI-generated visuals are the primary basis of this production and I hold commercial usage rights to every asset in it.</label>
          </section>
          {err && <p className="text-sm text-bad">{err}</p>}
          {!isNew && kind === 'series' && <SeasonsManager series={orig} reload={load} creator={creator} />}
        </div>
        <aside className="flex flex-col gap-4">
          <div className="card p-4 grid grid-cols-[2fr_3fr] lg:grid-cols-1 gap-4">
            <ImageUpload label="Portrait poster * (2:3)" aspect="2/3" value={f.poster_url} onChange={set('poster_url')} hint="600×900 or larger" />
            <ImageUpload label="Landscape banner * (16:9)" aspect="16/9" value={f.banner_url} onChange={set('banner_url')} hint="1920×1080 recommended" />
          </div>
          {orig?.reviews?.length > 0 && <div className="card p-4"><h3 className="text-sm font-semibold mb-2">Review history</h3>{orig.reviews.map((r, i) => <div key={i} className="text-xs py-1.5 border-b border-white/[.04] last:border-0"><StatusPill status={r.decision} /> <span className="text-fg-muted">{r.reason}</span></div>)}</div>}
          {!isNew && <button onClick={() => setDel(true)} className="btn btn-danger btn-sm self-start"><Trash2 size={14} />Remove title</button>}
        </aside>
      </div>
      <div className="fixed bottom-16 md:bottom-0 inset-x-0 md:left-[232px] z-30 bg-ink/95 backdrop-blur border-t border-white/[.06] px-4 md:px-8 py-3 flex gap-2 justify-end">
        <button onClick={() => save(false)} disabled={busy} className="btn btn-ghost">{busy ? <Spinner /> : <Save size={16} />}Save draft</button>
        {(isNew || canSubmit) && <button onClick={() => save(true)} disabled={busy} className="btn btn-brand"><Send size={16} />Save & submit for review</button>}
      </div>
      <Confirm open={del_} onClose={() => setDel(false)} danger title="Remove this title?" confirmLabel="Remove" onConfirm={async () => { const r = await del(`/creator/content/${id}`); toast(r.note); nav('/studio/content'); }}>
        It will disappear from Tazam. Viewers who purchased it keep access. Earnings records are preserved.
      </Confirm>
    </div>
  );
}

function SeasonsManager({ series, reload, creator }) {
  const toast = useToast();
  const [ep, setEp] = useState(null);
  const [free, setFree] = useState(series.free_intro_episodes);
  const addSeason = async () => { try { await post(`/creator/series/${series.id}/seasons`, {}); reload(); } catch (e) { toast(e, 'error'); } };
  const submitEp = async (e) => { try { await post(`/creator/episodes/${e.id}/submit`); toast('Episode submitted for review', 'success'); reload(); } catch (er) { toast(er, 'error'); } };
  return (
    <section className="card p-5">
      <div className="flex items-center justify-between mb-3"><h2 className="font-semibold">Seasons & episodes</h2><button onClick={addSeason} className="btn btn-ghost btn-sm"><Plus size={14} />Add season</button></div>
      <div className="flex items-center gap-2 mb-4 text-sm flex-wrap"><span className="text-fg-muted">Free introductory episodes:</span><input type="number" min="0" max="50" className="input w-20 h-9" value={free} onChange={(e) => setFree(Number(e.target.value))} />
        <button className="btn btn-ghost btn-sm" onClick={async () => { await post(`/creator/series/${series.id}/free-intro`, { count: free }); toast('Access updated for Season 1'); reload(); }}>Apply</button></div>
      {!series.seasons.length && <p className="text-sm text-fg-dim">Add your first season to start uploading episodes. You can publish before the series is complete.</p>}
      {series.seasons.map((s) => (
        <div key={s.id} className="mb-4">
          <div className="flex items-center justify-between py-2"><h3 className="font-medium">Season {s.season_number}</h3><button onClick={() => setEp({ season: s, data: { title: '', description: '', access_type: s.episodes.length < free && s.season_number === 1 ? 'free' : 'premium', price_cents: 200, release_date: '', video_asset_id: null, thumbnail_url: '' } })} className="btn btn-ghost btn-sm"><Plus size={14} />Episode</button></div>
          <div className="flex flex-col gap-1">
            {s.episodes.filter((e) => e.status !== 'archived').map((e) => (
              <div key={e.id} className="flex items-center gap-3 p-2 rounded-xl bg-white/[.02]">
                <span className="w-7 text-center text-fg-dim tabular-nums">{e.episode_number}</span>
                <div className="min-w-0 flex-1"><div className="text-sm font-medium truncate">{e.title}</div><div className="text-xs text-fg-dim">{e.access_type}{e.price_cents ? ` · ${money(e.price_cents)}` : ''} · {e.duration_seconds ? dur(e.duration_seconds) : e.video_status || 'no video'}{e.release_date ? ` · ${new Date(e.release_date) > new Date() ? 'scheduled ' : ''}${new Date(e.release_date).toLocaleDateString()}` : ''}</div>{e.review_note && <div className="text-xs text-warn">{e.review_note}</div>}</div>
                <StatusPill status={e.status} />
                <button onClick={() => setEp({ season: s, data: { ...e, release_date: toLocal(e.release_date) } })} className="btn btn-ghost btn-sm">Edit</button>
                {['draft', 'changes_required', 'rejected'].includes(e.status) && <button onClick={() => submitEp(e)} className="btn btn-brand btn-sm"><Send size={13} /></button>}
              </div>
            ))}
          </div>
        </div>
      ))}
      {ep && <EpisodeSheet ep={ep} onClose={() => setEp(null)} onSaved={() => { setEp(null); reload(); }} creator={creator} />}
    </section>
  );
}

function EpisodeSheet({ ep, onClose, onSaved, creator }) {
  const [d, setD] = useState(ep.data), [busy, setBusy] = useState(false);
  const toast = useToast();
  const set = (k) => (e) => setD({ ...d, [k]: e?.target ? e.target.value : e });
  const save = async () => {
    setBusy(true);
    try {
      const body = { title: d.title, description: d.description || null, thumbnail_url: d.thumbnail_url || null, video_asset_id: d.video_asset_id || null, access_type: d.access_type, price_cents: d.access_type === 'exclusive' ? Number(d.price_cents) : null, release_date: d.release_date ? new Date(d.release_date).toISOString() : null };
      const r = d.id ? await patch(`/creator/episodes/${d.id}`, body) : await post(`/creator/seasons/${ep.season.id}/episodes`, body);
      if (r.warning) toast(r.warning);
      onSaved();
    } catch (e) { toast(e, 'error'); } finally { setBusy(false); }
  };
  return (
    <Sheet open onClose={onClose} wide title={d.id ? `Edit episode ${d.episode_number}` : `New episode · Season ${ep.season.season_number}`} footer={<div className="flex justify-end gap-2"><button onClick={onClose} className="btn btn-ghost">Cancel</button><button onClick={save} disabled={busy || !d.title} className="btn btn-brand">{busy && <Spinner />}Save episode</button></div>}>
      <div className="grid sm:grid-cols-2 gap-4">
        <Field label="Title *" className="sm:col-span-2"><input className="input" value={d.title} onChange={set('title')} /></Field>
        <Field label="Description" className="sm:col-span-2"><textarea className="input min-h-[70px]" value={d.description || ''} onChange={set('description')} /></Field>
        <div className="sm:col-span-2"><VideoUpload purpose="episode" value={d.video_asset_id} onChange={(v) => setD((x) => ({ ...x, video_asset_id: v }))} label="Episode video *" /></div>
        <Field label="Access"><select className="input" value={d.access_type} onChange={set('access_type')}><option value="free">Free</option><option value="premium">Premium</option>{creator?.monetization_enabled && <option value="exclusive">Early access (paid)</option>}{creator?.monetization_enabled && <option value="fanclub">Fan club</option>}</select></Field>
        {d.access_type === 'exclusive' && <Field label="Early-access price (max $5)"><input type="number" step="0.01" max="5" className="input" value={(d.price_cents / 100).toFixed(2)} onChange={(e) => setD({ ...d, price_cents: Math.round(Number(e.target.value) * 100) })} /></Field>}
        <Field label="Release date" hint="Future date = scheduled release"><div className="relative"><Calendar size={15} className="absolute right-3 top-1/2 -translate-y-1/2 text-fg-dim pointer-events-none" /><input type="datetime-local" className="input" value={d.release_date || ''} onChange={set('release_date')} /></div></Field>
        <div className="sm:col-span-2 max-w-xs"><ImageUpload label="Thumbnail (16:9, optional — auto-generated otherwise)" aspect="16/9" value={d.thumbnail_url} onChange={set('thumbnail_url')} /></div>
      </div>
    </Sheet>
  );
}
