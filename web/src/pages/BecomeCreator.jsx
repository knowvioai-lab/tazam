import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Upload, Clapperboard, Wallet, BarChart3, ShieldCheck, Clock, XCircle } from 'lucide-react';
import { useAuth, useFetch } from '../lib/auth.jsx';
import { post, api } from '../lib/api.js';
import { Field, Spinner, useToast, Avatar, PageLoader, cx } from '../components/ui.jsx';
import { COUNTRIES } from './Auth.jsx';

export async function uploadImage(file) {
  const fd = new FormData(); fd.append('file', file);
  return (await api('/uploads/image', { method: 'POST', form: fd })).url;
}

export default function BecomeCreator() {
  const { user, reload } = useAuth();
  const { data: me, loading } = useFetch('/creator/me');
  const { data: genres } = useFetch('/genres');
  const toast = useToast();
  const nav = useNavigate();
  const [busy, setBusy] = useState(false), [err, setErr] = useState(null);
  const [f, setF] = useState({ legal_name: user?.full_name || '', display_name: '', is_studio: false, biography: '', country: user?.country || 'Nigeria', payout_currency: 'USD', categories: [], avatar_url: '', id_document_type: 'national_id', id_document_ref: '', accept_agreement: false, acknowledge_ai_ip: false });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  if (loading) return <PageLoader />;
  const status = me?.profile?.status;
  if (status && status !== 'rejected') return (
    <div className="max-w-xl mx-auto px-4 pt-10 text-center">
      <div className="w-16 h-16 rounded-2xl bg-brand/15 text-brand grid place-items-center mx-auto"><Clock size={30} /></div>
      <h1 className="font-display text-2xl font-bold mt-4">{status === 'approved' ? 'You’re a creator!' : 'Application under review'}</h1>
      <p className="text-fg-muted mt-2">{status === 'approved' ? 'Head to Creator Studio to publish.' : 'Our team is verifying your details. You’ll get a notification when it’s approved.'}</p>
      <Link to="/studio" className="btn btn-brand mt-6">Open Creator Studio</Link>
    </div>
  );
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await post('/creators/apply', { ...f, is_studio: !!f.is_studio }); await reload(); toast('Application submitted', 'success'); nav('/studio'); }
    catch (er) { setErr(er.message); } finally { setBusy(false); }
  };
  return (
    <div className="max-w-3xl mx-auto px-4 md:px-8 pt-6 md:pt-10 pb-10">
      <h1 className="font-display text-3xl md:text-4xl font-bold">Become a <span className="text-gradient">Tazam creator</span></h1>
      <p className="text-fg-muted mt-2">Publish AI-generated films and series to a global audience. Earn 75% of subscription revenue from your watch time, and 90% of premieres, fan clubs and tips.</p>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mt-6">
        {[[Clapperboard, 'Movies, series & micro-dramas'], [BarChart3, 'Transparent analytics'], [Wallet, 'Payouts from $20'], [ShieldCheck, 'IP protection & moderation']].map(([I, t]) => <div key={t} className="card p-3 text-sm"><I size={18} className="text-brand mb-2" />{t}</div>)}
      </div>
      {status === 'rejected' && <div className="mt-6 rounded-xl bg-bad/10 border border-bad/30 p-4 text-sm flex gap-2"><XCircle size={18} className="text-bad shrink-0" />Your previous application was not approved: {me.profile.review_note}. You can update and re-apply.</div>}
      <form onSubmit={submit} className="card p-5 md:p-6 mt-6 grid md:grid-cols-2 gap-4">
        <div className="md:col-span-2 flex items-center gap-4">
          <Avatar src={f.avatar_url} name={f.display_name || user.full_name} size={72} />
          <label className="btn btn-ghost btn-sm cursor-pointer"><Upload size={15} />Upload photo or logo<input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={async (e) => { const file = e.target.files[0]; if (!file) return; try { setF({ ...f, avatar_url: await uploadImage(file) }); } catch (er) { toast(er, 'error'); } }} /></label>
        </div>
        <Field label="Legal name"><input className="input" value={f.legal_name} onChange={set('legal_name')} required /></Field>
        <Field label="Creator or studio name"><input className="input" value={f.display_name} onChange={set('display_name')} required /></Field>
        <label className="md:col-span-2 flex items-center gap-3 card p-3 cursor-pointer"><input type="checkbox" checked={f.is_studio} onChange={set('is_studio')} className="accent-brand" /><span className="text-sm"><b>I’m a production studio</b><span className="text-fg-muted"> — add team members with owner, content manager, editor and analytics roles.</span></span></label>
        <Field label="Biography" className="md:col-span-2"><textarea className="input" value={f.biography} onChange={set('biography')} placeholder="Tell viewers about your work and the AI tools you use…" required /></Field>
        <Field label="Country"><select className="input" value={f.country} onChange={set('country')}>{COUNTRIES.map(([c]) => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Preferred payout currency"><select className="input" value={f.payout_currency} onChange={set('payout_currency')}>{['USD', 'NGN', 'GHS', 'KES', 'ZAR', 'GBP', 'EUR'].map((c) => <option key={c}>{c}</option>)}</select></Field>
        <div className="md:col-span-2"><span className="label">Content categories</span><div className="flex flex-wrap gap-2">{genres?.map((g) => <button type="button" key={g.id} onClick={() => setF({ ...f, categories: f.categories.includes(g.name) ? f.categories.filter((x) => x !== g.name) : [...f.categories, g.name] })} className={cx('chip', f.categories.includes(g.name) && 'chip-on')}>{g.name}</button>)}</div></div>
        <Field label="Identity document"><select className="input" value={f.id_document_type} onChange={set('id_document_type')}><option value="national_id">National ID (NIN)</option><option value="passport">Passport</option><option value="drivers_license">Driver’s licence</option><option value="business_registration">Business registration (CAC)</option></select></Field>
        <Field label="Document number" hint="Stored masked. Full verification runs through a KYC provider."><input className="input" value={f.id_document_ref} onChange={set('id_document_ref')} required /></Field>
        <label className="md:col-span-2 flex gap-2.5 text-sm text-fg-muted"><input type="checkbox" checked={f.accept_agreement} onChange={set('accept_agreement')} className="mt-1 accent-brand" required />I accept the Creator Agreement, including the non-exclusive licence for Tazam to host, transcode, distribute and promote my productions.</label>
        <label className="md:col-span-2 flex gap-2.5 text-sm text-fg-muted"><input type="checkbox" checked={f.acknowledge_ai_ip} onChange={set('acknowledge_ai_ip')} className="mt-1 accent-brand" required />I confirm my productions are primarily AI-generated, I will disclose AI tools, synthetic voices and likenesses, and I hold the rights to everything I upload.</label>
        {err && <p className="md:col-span-2 text-sm text-bad">{err}</p>}
        <button className="md:col-span-2 btn btn-brand h-12" disabled={busy}>{busy && <Spinner />}Submit application</button>
      </form>
    </div>
  );
}
