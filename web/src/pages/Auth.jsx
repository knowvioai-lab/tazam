import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Eye, EyeOff, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../lib/auth.jsx';
import { post } from '../lib/api.js';
import { Logo, Field, Spinner, useToast } from '../components/ui.jsx';

export const COUNTRIES = [['Nigeria', '+234'], ['Ghana', '+233'], ['Kenya', '+254'], ['South Africa', '+27'], ['Egypt', '+20'], ['Rwanda', '+250'], ['Uganda', '+256'], ['Tanzania', '+255'], ['Cameroon', '+237'], ['Senegal', '+221'],
  ["Côte d'Ivoire", '+225'], ['Ethiopia', '+251'], ['Morocco', '+212'], ['United Kingdom', '+44'], ['United States', '+1'], ['Canada', '+1'], ['India', '+91'], ['Germany', '+49'], ['France', '+33'], ['Brazil', '+55'],
  ['United Arab Emirates', '+971'], ['Australia', '+61'], ['Japan', '+81'], ['Other', '+']];

function Shell({ title, sub, children }) {
  return (
    <div className="min-h-dvh grid lg:grid-cols-2">
      <div className="hidden lg:block relative overflow-hidden">
        <img src="/og.jpg" alt="" className="absolute inset-0 w-full h-full object-cover opacity-60" />
        <div className="absolute inset-0 bg-gradient-to-t from-ink via-ink/30" />
        <div className="absolute bottom-12 left-12 right-12"><h2 className="font-display text-4xl font-bold">One subscription. <br />Thousands of AI-made stories.</h2><p className="text-fg-muted mt-3">Movies, series, animation and micro-dramas from AI filmmakers around the world.</p></div>
      </div>
      <div className="flex flex-col p-5 sm:p-10">
        <Logo />
        <div className="flex-1 grid place-items-center py-8">
          <div className="w-full max-w-sm fade-in">
            <h1 className="font-display text-3xl font-bold">{title}</h1>
            {sub && <p className="text-fg-muted mt-1.5 text-sm">{sub}</p>}
            <div className="mt-7">{children}</div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Password({ value, onChange, placeholder = 'Password', autoComplete }) {
  const [show, setShow] = useState(false);
  return <div className="relative"><input className="input pr-11" type={show ? 'text' : 'password'} value={value} onChange={onChange} placeholder={placeholder} autoComplete={autoComplete} required />
    <button type="button" onClick={() => setShow(!show)} className="absolute right-3 top-1/2 -translate-y-1/2 text-fg-dim" aria-label={show ? 'Hide password' : 'Show password'}>{show ? <EyeOff size={18} /> : <Eye size={18} />}</button></div>;
}

export default function AuthPages({ mode }) {
  const { login, register, user } = useAuth();
  const [sp] = useSearchParams();
  const next = sp.get('next') || '/';
  const nav = useNavigate();
  const toast = useToast();
  const [busy, setBusy] = useState(false), [err, setErr] = useState(null), [fieldErr, setFieldErr] = useState({}), [done, setDone] = useState(null);
  const [f, setF] = useState({ login: '', password: '', full_name: '', username: '', email: '', dial: '+234', phone: '', country: 'Nigeria', date_of_birth: '', password_confirmation: '', accept_terms: false });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  useEffect(() => { if (user && (mode === 'login' || mode === 'register')) nav(next, { replace: true }); /* eslint-disable-next-line */ }, []);
  useEffect(() => { if (mode === 'verify' && sp.get('token')) post('/auth/verify-email', { token: sp.get('token') }).then(() => setDone('verified')).catch((e) => setErr(e.message)); }, [mode, sp]);
  const run = (fn) => async (e) => { e.preventDefault(); setBusy(true); setErr(null); setFieldErr({}); try { await fn(); } catch (er) { setErr(er.message); setFieldErr(Object.fromEntries((er.details || []).map?.((d) => [d.field, d.message]) || [])); } finally { setBusy(false); } };

  if (mode === 'login') return (
    <Shell title="Welcome back" sub="Sign in to continue watching.">
      <form onSubmit={run(async () => { await login(f.login, f.password); nav(next, { replace: true }); })} className="flex flex-col gap-4">
        <Field label="Email or username"><input className="input" value={f.login} onChange={set('login')} autoComplete="username" required /></Field>
        <Field label="Password"><Password value={f.password} onChange={set('password')} autoComplete="current-password" /></Field>
        <div className="flex justify-end -mt-1"><Link to="/forgot-password" className="text-sm text-fg-muted hover:text-fg">Forgot password?</Link></div>
        {err && <p className="text-sm text-bad">{err}</p>}
        <button className="btn btn-brand h-12" disabled={busy}>{busy && <Spinner />}Sign in</button>
        <div className="grid grid-cols-2 gap-2"><button type="button" onClick={() => toast('Google sign-in needs provider keys — see README.')} className="btn btn-ghost">Google</button><button type="button" onClick={() => toast('Apple sign-in needs provider keys — see README.')} className="btn btn-ghost">Apple</button></div>
        <p className="text-sm text-fg-muted text-center">New to Tazam? <Link to={`/register?next=${encodeURIComponent(next)}`} className="text-fg font-medium">Create an account</Link></p>
        <details className="text-xs text-fg-dim mt-2"><summary className="cursor-pointer">Demo accounts</summary><p className="mt-2 leading-relaxed">Password for all: <code>Tazam@2026</code><br />viewer@tazam.app (Premium) · free@tazam.app<br />novaokafor@tazam.app (Creator)<br />admin@tazam.app · moderator@tazam.app · finance@tazam.app</p></details>
      </form>
    </Shell>
  );

  if (mode === 'register') return (
    <Shell title="Create your account" sub="Free forever. Upgrade to Premium any time.">
      <form onSubmit={run(async () => { await register({ ...f, phone: `${f.dial}${f.phone.replace(/\D/g, '').replace(/^0/, '')}` }); nav(`/onboarding?next=${encodeURIComponent(next)}`, { replace: true }); })} className="flex flex-col gap-3.5">
        <Field label="Full name" error={fieldErr.full_name}><input className="input" value={f.full_name} onChange={set('full_name')} autoComplete="name" required /></Field>
        <Field label="Username" error={fieldErr.username}><input className="input" value={f.username} onChange={set('username')} autoComplete="username" required pattern="[A-Za-z0-9_.]{3,30}" /></Field>
        <Field label="Email" error={fieldErr.email}><input className="input" type="email" value={f.email} onChange={set('email')} autoComplete="email" required /></Field>
        <Field label="Country of residence" error={fieldErr.country}><select className="input" value={f.country} onChange={(e) => setF({ ...f, country: e.target.value, dial: COUNTRIES.find((c) => c[0] === e.target.value)?.[1] || f.dial })}>{COUNTRIES.map(([c]) => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Phone number" error={fieldErr.phone}><div className="flex gap-2"><input className="input w-20 text-center" value={f.dial} onChange={set('dial')} aria-label="Country code" /><input className="input" type="tel" inputMode="tel" value={f.phone} onChange={set('phone')} placeholder="801 234 5678" autoComplete="tel-national" required /></div></Field>
        <Field label="Date of birth" error={fieldErr.date_of_birth} hint="You must be at least 13. Age-restricted titles follow your age."><input className="input" type="date" value={f.date_of_birth} onChange={set('date_of_birth')} max={new Date().toISOString().slice(0, 10)} required /></Field>
        <Field label="Password" error={fieldErr.password} hint="8+ characters with a letter and a number"><Password value={f.password} onChange={set('password')} autoComplete="new-password" /></Field>
        <Field label="Confirm password" error={fieldErr.password_confirmation}><Password value={f.password_confirmation} onChange={set('password_confirmation')} placeholder="Repeat password" autoComplete="new-password" /></Field>
        <label className="flex gap-2.5 text-sm text-fg-muted items-start"><input type="checkbox" checked={f.accept_terms} onChange={set('accept_terms')} className="mt-1 accent-brand" required />I agree to the Terms of Service and Privacy Policy (NDPA / GDPR).</label>
        {err && <p className="text-sm text-bad">{err}</p>}
        <button className="btn btn-brand h-12" disabled={busy}>{busy && <Spinner />}Create account</button>
        <p className="text-sm text-fg-muted text-center">Already have an account? <Link to={`/login?next=${encodeURIComponent(next)}`} className="text-fg font-medium">Sign in</Link></p>
      </form>
    </Shell>
  );

  if (mode === 'forgot') return (
    <Shell title="Reset password" sub="We’ll email you a secure link.">
      {done ? <div className="card p-5 text-sm"><CheckCircle2 className="text-ok mb-2" />{done.message}{done.dev_reset_token && <Link className="btn btn-ghost btn-sm mt-3" to={`/reset-password?token=${done.dev_reset_token}`}>Open reset link (dev)</Link>}</div> : (
        <form onSubmit={run(async () => setDone(await post('/auth/forgot-password', { email: f.email })))} className="flex flex-col gap-4">
          <Field label="Email"><input className="input" type="email" value={f.email} onChange={set('email')} required /></Field>
          {err && <p className="text-sm text-bad">{err}</p>}
          <button className="btn btn-brand h-12" disabled={busy}>{busy && <Spinner />}Send reset link</button>
          <Link to="/login" className="text-sm text-center text-fg-muted">Back to sign in</Link>
        </form>)}
    </Shell>
  );
  if (mode === 'reset') return (
    <Shell title="Choose a new password">
      {done ? <div className="card p-5"><CheckCircle2 className="text-ok mb-2" />Password updated. All other sessions were signed out.<Link to="/login" className="btn btn-brand w-full mt-4">Sign in</Link></div> : (
        <form onSubmit={run(async () => { await post('/auth/reset-password', { token: sp.get('token'), password: f.password }); setDone(true); })} className="flex flex-col gap-4">
          <Field label="New password" hint="8+ characters with a letter and a number"><Password value={f.password} onChange={set('password')} autoComplete="new-password" /></Field>
          {err && <p className="text-sm text-bad">{err}</p>}
          <button className="btn btn-brand h-12" disabled={busy}>Update password</button>
        </form>)}
    </Shell>
  );
  return <Shell title={done ? 'Email verified 🎉' : err ? 'Verification failed' : 'Verifying…'}>{done ? <Link to="/" className="btn btn-brand w-full">Start watching</Link> : err ? <p className="text-bad text-sm">{err}</p> : <Spinner />}</Shell>;
}
