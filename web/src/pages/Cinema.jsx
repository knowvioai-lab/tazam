import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { SlidersHorizontal, X } from 'lucide-react';
import { api } from '../lib/api.js';
import { useFetch } from '../lib/auth.jsx';
import { PosterCard, Grid } from '../components/cards.jsx';
import { Sheet, Skeleton, Empty, Tabs, cx } from '../components/ui.jsx';

const SORTS = [['most_streamed', 'Most Streamed'], ['recent', 'Recently Added'], ['top_rated', 'Highest Rated'], ['recommended', 'Recommended']];
const FORMATS = [['feature_film', 'Feature film'], ['short_film', 'Short film'], ['animation', 'Animation'], ['documentary', 'Documentary'], ['series', 'Series'], ['micro_drama', 'Micro-drama']];

export default function Cinema() {
  const [sp, setSp] = useSearchParams();
  const { data: genres } = useFetch('/genres');
  const [items, setItems] = useState(null), [page, setPage] = useState(1), [more, setMore] = useState(false), [busy, setBusy] = useState(false), [open, setOpen] = useState(false);
  const f = Object.fromEntries(sp.entries());
  const qs = new URLSearchParams({ ...f, sort: f.sort || 'most_streamed' }).toString();
  const set = (k, v) => { const n = new URLSearchParams(sp); v ? n.set(k, v) : n.delete(k); setSp(n, { replace: true }); };
  useEffect(() => {
    let dead = false; setItems(null); setPage(1);
    api(`/catalogue?${qs}&page=1`).then((r) => { if (!dead) { setItems(r.data); setMore(r.meta.has_more); } }).catch(() => setItems([]));
    return () => { dead = true; };
  }, [qs]);
  const loadMore = async () => { setBusy(true); const r = await api(`/catalogue?${qs}&page=${page + 1}`); setItems((x) => [...x, ...r.data]); setPage(page + 1); setMore(r.meta.has_more); setBusy(false); };
  const active = ['genre', 'access', 'format', 'language', 'year', 'duration', 'age_rating'].filter((k) => f[k]);
  return (
    <div className="px-4 md:px-8 lg:px-10 pt-4 md:pt-8 max-w-[1600px] mx-auto">
      <div className="flex items-center justify-between gap-3 mb-4">
        <h1 className="font-display text-2xl md:text-3xl font-bold">Cinema</h1>
        <button onClick={() => setOpen(true)} className="btn btn-ghost btn-sm"><SlidersHorizontal size={15} />Filters{active.length ? ` · ${active.length}` : ''}</button>
      </div>
      <Tabs className="mb-3" value={f.kind || ''} onChange={(v) => set('kind', v)} tabs={[{ value: '', label: 'All' }, { value: 'movie', label: 'Movies' }, { value: 'series', label: 'Series' }]} />
      <div className="scroller gap-2 mb-5 -mx-4 px-4 md:mx-0 md:px-0">
        {SORTS.map(([k, l]) => <button key={k} onClick={() => set('sort', k)} className={cx('chip', (f.sort || 'most_streamed') === k && 'chip-on')}>{l}</button>)}
        <span className="w-px bg-white/10 mx-1 shrink-0" />
        {genres?.map((g) => <button key={g.id} onClick={() => set('genre', f.genre === g.slug ? '' : g.slug)} className={cx('chip', f.genre === g.slug && 'chip-on')}>{g.name}</button>)}
      </div>
      {active.length > 0 && <div className="flex flex-wrap gap-2 mb-4">{active.map((k) => <button key={k} onClick={() => set(k, '')} className="chip">{k.replace('_', ' ')}: {f[k]}<X size={13} /></button>)}<button onClick={() => setSp({ sort: f.sort || 'most_streamed' })} className="text-xs text-fg-muted hover:text-fg">Clear all</button></div>}
      {!items ? <Grid>{Array.from({ length: 14 }).map((_, i) => <Skeleton key={i} className="aspect-[2/3]" />)}</Grid>
        : !items.length ? <Empty title="No titles match">Try removing a filter.</Empty>
          : <><Grid>{items.map((p) => <PosterCard key={p.id} p={p} />)}</Grid>
            {more && <div className="flex justify-center mt-8"><button className="btn btn-ghost" disabled={busy} onClick={loadMore}>Load more</button></div>}</>}

      <Sheet open={open} onClose={() => setOpen(false)} title="Filters" footer={<button className="btn btn-primary w-full" onClick={() => setOpen(false)}>Show results</button>}>
        <div className="flex flex-col gap-5">
          <FilterGroup label="Access" value={f.access} onChange={(v) => set('access', v)} opts={[['free', 'Free'], ['premium', 'Premium'], ['exclusive', 'Exclusive'], ['fanclub', 'Fan club']]} />
          <FilterGroup label="Format" value={f.format} onChange={(v) => set('format', v)} opts={FORMATS} />
          <FilterGroup label="Duration" value={f.duration} onChange={(v) => set('duration', v)} opts={[['short', 'Under 30 min'], ['medium', '30–90 min'], ['long', 'Over 90 min']]} />
          <FilterGroup label="Age rating" value={f.age_rating} onChange={(v) => set('age_rating', v)} opts={['G', 'PG', 'PG-13', '16+', '18+'].map((x) => [x, x])} />
          <FilterGroup label="Language" value={f.language} onChange={(v) => set('language', v)} opts={['English', 'French', 'Yoruba', 'Swahili', 'Hausa', 'Igbo'].map((x) => [x, x])} />
          <FilterGroup label="Release year" value={f.year} onChange={(v) => set('year', v)} opts={[2026, 2025, 2024].map((x) => [String(x), String(x)])} />
        </div>
      </Sheet>
    </div>
  );
}
function FilterGroup({ label, value, onChange, opts }) {
  return <div><div className="label">{label}</div><div className="flex flex-wrap gap-2">{opts.map(([k, l]) => <button key={k} onClick={() => onChange(value === k ? '' : k)} className={cx('chip', value === k && 'chip-on')}>{l}</button>)}</div></div>;
}
