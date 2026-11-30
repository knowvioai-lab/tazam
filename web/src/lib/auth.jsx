import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { api, setAuth, getAuth, onAuth, post } from './api.js';

const Ctx = createContext(null);
export function AuthProvider({ children }) {
  const [user, setUser] = useState(getAuth()?.user || null);
  const [ready, setReady] = useState(!getAuth());
  const reload = useCallback(async () => {
    if (!getAuth()) { setUser(null); setReady(true); return null; }
    try { const u = await api('/users/me'); setAuth({ ...getAuth(), user: u }); setUser(u); return u; }
    catch { setUser(null); return null; }
    finally { setReady(true); }
  }, []);
  useEffect(() => { reload(); return onAuth((a) => setUser(a?.user || null)); }, [reload]);
  const login = async (login, password) => { const d = await post('/auth/login', { login, password }); setAuth(d); setUser(d.user); return d.user; };
  const register = async (body) => { const d = await post('/auth/register', body); setAuth(d); setUser(d.user); return d; };
  const logout = async () => { try { await post('/auth/logout', { refresh_token: getAuth()?.refresh_token }); } catch { /* */ } setAuth(null); setUser(null); };
  const has = (...roles) => !!user?.roles?.some((r) => roles.includes(r));
  return <Ctx.Provider value={{ user, ready, login, register, logout, reload, has }}>{children}</Ctx.Provider>;
}
export const useAuth = () => useContext(Ctx);

// Lightweight data hook
export function useFetch(path, deps = []) {
  const [state, set] = useState({ data: null, meta: null, loading: !!path, error: null });
  const load = useCallback(async () => {
    if (!path) return;
    set((s) => ({ ...s, loading: true, error: null }));
    try { const r = await api(path); const isMeta = r && typeof r === 'object' && 'data' in r && 'meta' in r; set({ data: isMeta ? r.data : r, meta: isMeta ? r.meta : null, loading: false, error: null }); }
    catch (e) { set({ data: null, meta: null, loading: false, error: e }); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);
  useEffect(() => { load(); }, [load]);
  return { ...state, reload: load, setData: (fn) => set((s) => ({ ...s, data: typeof fn === 'function' ? fn(s.data) : fn })) };
}
