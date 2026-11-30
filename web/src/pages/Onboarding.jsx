import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useFetch, useAuth } from '../lib/auth.jsx';
import { patch } from '../lib/api.js';
import { Logo, cx } from '../components/ui.jsx';

const LANGS = ['English', 'French', 'Yoruba', 'Igbo', 'Hausa', 'Swahili', 'Arabic', 'Portuguese', 'Spanish', 'Hindi'];
const FORMATS = [['feature_film', 'Feature films'], ['short_film', 'Short films'], ['series', 'Series'], ['animation', 'Animation'], ['documentary', 'Documentaries'], ['micro_drama', 'Micro-dramas']];

export default function Onboarding() {
  const { data: genres } = useFetch('/genres');
  const { reload } = useAuth();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const [step, setStep] = useState(0);
  const [sel, setSel] = useState({ genres: [], languages: ['English'], formats: [] });
  const toggle = (k, v) => setSel((s) => ({ ...s, [k]: s[k].includes(v) ? s[k].filter((x) => x !== v) : [...s[k], v] }));
  const finish = async (skip) => { await patch('/users/preferences', skip ? { onboarded: true } : { ...sel, onboarded: true }).catch(() => {}); await reload(); nav(sp.get('next') || '/', { replace: true }); };
  const steps = [
    { title: 'What do you love watching?', sub: 'Pick a few genres to personalise your feed.', k: 'genres', opts: (genres || []).map((g) => [g.name, g.name]) },
    { title: 'Which languages?', sub: 'We’ll prioritise titles in these languages.', k: 'languages', opts: LANGS.map((l) => [l, l]) },
    { title: 'Favourite formats', sub: 'Long movies, bite-size micro-dramas — or both.', k: 'formats', opts: FORMATS },
  ];
  const s = steps[step];
  return (
    <div className="min-h-dvh flex flex-col p-5 sm:p-10 max-w-2xl mx-auto">
      <div className="flex items-center justify-between"><Logo /><button onClick={() => finish(true)} className="text-sm text-fg-muted hover:text-fg">Skip</button></div>
      <div className="flex gap-1.5 mt-8">{steps.map((_, i) => <div key={i} className={cx('h-1 flex-1 rounded-full', i <= step ? 'bg-brand' : 'bg-white/10')} />)}</div>
      <h1 className="font-display text-3xl font-bold mt-8">{s.title}</h1>
      <p className="text-fg-muted mt-1.5">{s.sub}</p>
      <div className="flex flex-wrap gap-2.5 mt-6">{s.opts.map(([v, l]) => <button key={v} onClick={() => toggle(s.k, v)} className={cx('chip h-11 px-4 text-sm', sel[s.k].includes(v) && 'chip-on')}>{l}</button>)}</div>
      <div className="mt-auto pt-10 flex gap-2">
        {step > 0 && <button onClick={() => setStep(step - 1)} className="btn btn-ghost h-12">Back</button>}
        <button onClick={() => (step < steps.length - 1 ? setStep(step + 1) : finish(false))} className="btn btn-brand h-12 flex-1">{step < steps.length - 1 ? 'Continue' : 'Start watching'}</button>
      </div>
      <p className="text-xs text-fg-dim text-center mt-3">You can change these any time in Settings.</p>
    </div>
  );
}
