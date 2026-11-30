// Thin API client: bearer auth, transparent refresh-token rotation, structured errors.
const KEY = 'tazam.auth';
let auth = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; } })();
const listeners = new Set();
export const onAuth = (fn) => (listeners.add(fn), () => listeners.delete(fn));
export function setAuth(a) {
  auth = a;
  try { a ? localStorage.setItem(KEY, JSON.stringify(a)) : localStorage.removeItem(KEY); } catch { /* storage unavailable */ }
  listeners.forEach((f) => f(a));
}
export const getAuth = () => auth;

export const deviceId = (() => {
  let id; try { id = localStorage.getItem('tazam.device'); } catch { /* */ }
  if (!id) {
    const kind = /Mobi|Android|iPhone/i.test(navigator.userAgent) ? 'mobile' : /iPad|Tablet/i.test(navigator.userAgent) ? 'tablet' : 'desktop';
    id = `${kind}-${Math.random().toString(36).slice(2, 10)}`;
    try { localStorage.setItem('tazam.device', id); } catch { /* */ }
  }
  return id;
})();

export class ApiError extends Error { constructor(status, body) { super(body?.error?.message || `Request failed (${status})`); this.status = status; this.code = body?.error?.code; this.details = body?.error?.details; } }

let refreshing = null;
async function refresh() {
  if (!auth?.refresh_token) return false;
  refreshing ||= fetch('/api/v1/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: auth.refresh_token }) })
    .then(async (r) => { if (!r.ok) { setAuth(null); return false; } const j = await r.json(); setAuth({ ...auth, ...j.data }); return true; })
    .finally(() => { setTimeout(() => { refreshing = null; }, 0); });
  return refreshing;
}

let studioId = (() => { try { return localStorage.getItem('tazam.studio') || null; } catch { return null; } })();
export const getStudio = () => studioId;
export function setStudio(id) { studioId = id; try { id ? localStorage.setItem('tazam.studio', id) : localStorage.removeItem('tazam.studio'); } catch { /* */ } }

export async function api(path, { method = 'GET', body, headers = {}, raw = false, retry = true, form } = {}) {
  const h = { ...headers };
  if (studioId && path.startsWith('/creator')) h['X-Studio-Id'] = studioId;
  if (auth?.access_token) h.Authorization = `Bearer ${auth.access_token}`;
  if (body !== undefined && !form) h['Content-Type'] = 'application/json';
  const res = await fetch(path.startsWith('http') || path.startsWith('/api') ? path : `/api/v1${path}`, { method, headers: h, body: form || (body !== undefined ? JSON.stringify(body) : undefined) });
  if (res.status === 401 && retry && auth?.refresh_token && !path.includes('/auth/')) {
    if (await refresh()) return api(path, { method, body, headers, raw, retry: false, form });
  }
  if (raw) return res;
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.success === false) throw new ApiError(res.status, j);
  return j.meta ? { data: j.data, meta: j.meta } : j.data;
}
export const get = (p) => api(p);
export const post = (p, body, o) => api(p, { method: 'POST', body: body ?? {}, ...o });
export const patch = (p, body) => api(p, { method: 'PATCH', body });
export const put = (p, body) => api(p, { method: 'PUT', body });
export const del = (p) => api(p, { method: 'DELETE' });

export const money = (cents, cur = 'USD') => new Intl.NumberFormat(undefined, { style: 'currency', currency: cur, minimumFractionDigits: cur === 'USD' ? 2 : 0, maximumFractionDigits: 2 }).format((cents || 0) / 100);
export const dur = (s) => { if (!s && s !== 0) return ''; const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60; return h ? `${h}h ${m}m` : m ? `${m}m${sec && m < 10 ? ` ${sec}s` : ''}` : `${sec}s`; };
export const clock = (s) => { s = Math.max(0, Math.floor(s || 0)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return `${h ? h + ':' : ''}${h ? String(m).padStart(2, '0') : m}:${String(x).padStart(2, '0')}`; };
export const ago = (d) => { const s = (Date.now() - new Date(d)) / 1000; if (s < 60) return 'just now'; if (s < 3600) return `${Math.floor(s / 60)}m ago`; if (s < 86400) return `${Math.floor(s / 3600)}h ago`; if (s < 604800) return `${Math.floor(s / 86400)}d ago`; return new Date(d).toLocaleDateString(); };
export const compact = (n) => new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n || 0);
export const titleHref = (p) => (p.kind === 'series' ? `/series/${p.slug}` : `/title/${p.slug}`);
