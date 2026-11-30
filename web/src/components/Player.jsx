import { useEffect, useRef, useState, useCallback } from 'react';
import { useNavigate, Link, useLocation } from 'react-router-dom';
import Hls from 'hls.js';
import { Play, Pause, Volume2, VolumeX, Maximize, Minimize, Settings, Subtitles, PictureInPicture2, RotateCcw, RotateCw, ChevronLeft, SkipForward, Flag, Loader2, Lock, Crown, Sparkles, Users } from 'lucide-react';
import { api, post, deviceId, getAuth, clock, money } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { cx, useToast } from './ui.jsx';

export function useCheckout() {
  const toast = useToast();
  const nav = useNavigate();
  return async (path, body) => {
    try {
      const r = await post(path, body, { headers: { 'Idempotency-Key': `${path}:${JSON.stringify(body)}:${Math.floor(Date.now() / 60000)}` } });
      if (r.checkout_url?.startsWith('http')) window.location.href = r.checkout_url; else nav(r.checkout_url);
    } catch (e) { toast(e, 'error'); }
  };
}

/** Access gate shown when the backend refuses playback authorization (PRD §10.4 conversion flow). */
export function AccessGate({ info, target, returnTo, compact }) {
  const { user } = useAuth();
  const checkout = useCheckout();
  const loc = useLocation();
  const back = encodeURIComponent(returnTo || loc.pathname);
  const r = info?.reason || info?.code;
  const Icon = { subscription_required: Crown, purchase_required: Sparkles, fanclub_required: Users }[r] || Lock;
  return (
    <div className={cx('absolute inset-0 z-20 grid place-items-center bg-black/75 backdrop-blur-md text-center p-6', compact && 'p-4')}>
      <div className="max-w-sm fade-in">
        <div className="mx-auto w-14 h-14 rounded-2xl bg-brand grid place-items-center mb-4"><Icon size={26} /></div>
        <h3 className="font-display text-xl font-semibold">{{ subscription_required: 'Premium title', purchase_required: 'Exclusive premiere', fanclub_required: 'Fan club exclusive', login_required: 'Sign in to watch', age_restricted: 'Age restricted', not_released: 'Not released yet' }[r] || 'Unavailable'}</h3>
        <p className="text-fg-muted text-sm mt-1.5">{info?.message}</p>
        <div className="mt-5 flex flex-col gap-2">
          {r === 'login_required' && !user && <Link className="btn btn-brand" to={`/login?next=${back}`}>Sign in or create account</Link>}
          {(r === 'subscription_required' || (r === 'login_required' && info?.required === 'premium' && user)) && <Link className="btn btn-brand" to={`/plans?next=${back}`}><Crown size={16} />Get Premium · $4.99/mo</Link>}
          {r === 'purchase_required' && target && <>
            <button className="btn btn-brand" onClick={() => checkout('/purchases', { target_type: target.type === 'episode' ? 'episode' : 'production', target_id: target.scopeId, mode: 'purchase', return_to: returnTo || loc.pathname })}>Buy · {money(info.price_cents)}</button>
            {target.type !== 'episode' && <button className="btn btn-ghost" onClick={() => checkout('/purchases', { target_type: 'production', target_id: target.scopeId, mode: 'rental', return_to: returnTo || loc.pathname })}>Rent for 48 hours · {money(info.price_cents)}</button>}
            <p className="text-[11px] text-fg-dim">Purchases are separate from Premium. Rental access lasts 48h from payment.</p>
          </>}
          {r === 'fanclub_required' && <button className="btn btn-brand" onClick={() => checkout(`/fanclubs/${info.creator_id}/join`, { return_to: returnTo || loc.pathname })}>Join the fan club</button>}
          {r === 'not_released' && info.release_date && <p className="text-sm">Premieres {new Date(info.release_date).toLocaleString()}</p>}
        </div>
      </div>
    </div>
  );
}

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

export default function Player({ target, title, onBack, onEnded, autoPlay = true, nextEpisode: nextProp, returnTo, onReport }) {
  const videoRef = useRef(null), wrapRef = useRef(null), hlsRef = useRef(null);
  const sess = useRef(null), tokenRef = useRef(null), stateRef = useRef('paused');
  const [auth, setAuthz] = useState(null), [gate, setGate] = useState(null), [err, setErr] = useState(null);
  const [playing, setPlaying] = useState(false), [time, setTime] = useState(0), [duration, setDuration] = useState(0), [buffered, setBuffered] = useState(0);
  const [muted, setMuted] = useState(false), [volume, setVolume] = useState(1), [rate, setRate] = useState(1), [fs, setFs] = useState(false);
  const [levels, setLevels] = useState([]), [level, setLevel] = useState(-1), [curLevel, setCurLevel] = useState(-1), [sub, setSub] = useState(-1), [menu, setMenu] = useState(null);
  const [ui, setUi] = useState(true), [waiting, setWaiting] = useState(true), [ended, setEnded] = useState(false), [countdown, setCountdown] = useState(null);
  const { user } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const dataSaver = !!user?.preferences?.data_saver;
  const autoNext = (() => { try { return localStorage.getItem('tazam.autonext') !== 'off'; } catch { return true; } })();

  const send = useCallback((path, body) => fetch(`/api/v1${path}`, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', ...(getAuth()?.access_token ? { Authorization: `Bearer ${getAuth().access_token}` } : {}) }, body: JSON.stringify(body) }).catch(() => {}), []);
  const event = useCallback((type) => { const v = videoRef.current; if (sess.current && v) send('/playback/events', { session_id: sess.current, events: [{ type, position: v.currentTime, rate: v.playbackRate }] }); }, [send]);

  // Authorize & attach
  useEffect(() => {
    let dead = false;
    setGate(null); setErr(null); setAuthz(null); setEnded(false); setCountdown(null); setWaiting(true);
    (async () => {
      try {
        const a = await api('/playback/authorize', { method: 'POST', body: { target_type: target.type, target_id: target.id, device_id: deviceId } });
        if (dead) return;
        sess.current = a.session_id; tokenRef.current = a.token; setAuthz(a);
        const v = videoRef.current;
        const src = a.playback_url;
        if (a.type === 'hls' && Hls.isSupported()) {
          const hls = new Hls({
            capLevelToPlayerSize: true, maxBufferLength: dataSaver ? 10 : 30, startLevel: dataSaver ? 0 : -1,
            xhrSetup: (xhr, url) => { xhr.open('GET', url.replace(/\/media\/s\/[^/]+\//, `/media/s/${tokenRef.current}/`), true); },
          });
          hlsRef.current = hls;
          hls.loadSource(src); hls.attachMedia(v);
          hls.on(Hls.Events.MANIFEST_PARSED, (_e, d) => {
            setLevels(d.levels.map((l, i) => ({ i, h: l.height, w: l.width })));
            if (dataSaver) hls.autoLevelCapping = Math.min(1, d.levels.length - 1);
          });
          hls.on(Hls.Events.LEVEL_SWITCHED, (_e, d) => setCurLevel(d.level));
          let netRetries = 0;
          hls.on(Hls.Events.ERROR, (_e, d) => {
            if (!d.fatal) return;
            if (d.type === Hls.ErrorTypes.NETWORK_ERROR && netRetries++ < 4) setTimeout(() => hls.startLoad(), 1000 * netRetries);
            else if (d.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
            else setErr('Playback failed. Check your connection and try again.');
          });
        } else v.src = src; // native HLS (Safari/iOS) or progressive MP4
        if (a.resume_position) v.currentTime = a.resume_position;
        const onMeta = () => { if (a.resume_position) v.currentTime = a.resume_position; if (autoPlay) v.play().catch(() => { v.muted = true; setMuted(true); v.play().catch(() => {}); }); };
        v.addEventListener('loadedmetadata', onMeta, { once: true });
      } catch (e) {
        if (dead) return;
        if (e.status === 402 || e.status === 401 || e.code === 'age_restricted' || e.code === 'not_released') setGate({ ...(e.details || {}), reason: e.details?.reason || e.code, message: e.message });
        else setErr(e.message);
      }
    })();
    return () => {
      dead = true;
      const v = videoRef.current;
      if (sess.current) send(`/playback/sessions/${sess.current}/end`, { position: v?.currentTime || 0 });
      sess.current = null;
      hlsRef.current?.destroy(); hlsRef.current = null;
      if (v) { v.removeAttribute('src'); v.load(); }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.type, target.id]);

  // Heartbeats — the server decides what counts as qualified watch time
  useEffect(() => {
    if (!auth) return;
    const t = setInterval(async () => {
      const v = videoRef.current; if (!v || !sess.current) return;
      try {
        const r = await post('/playback/heartbeat', { session_id: sess.current, position: v.currentTime, state: stateRef.current, rate: v.playbackRate, visible: document.visibilityState === 'visible' });
        if (r.token) tokenRef.current = r.token;
        if (r.stop) { v.pause(); setGate({ reason: r.reason, message: r.message || 'Playback stopped.' }); }
      } catch { /* offline: progress is saved locally and on next heartbeat */ }
    }, (auth.heartbeat_seconds || 15) * 1000);
    const vis = () => event(document.visibilityState === 'visible' ? 'foreground' : 'background');
    document.addEventListener('visibilitychange', vis);
    const hide = () => { const v = videoRef.current; if (sess.current) send(`/playback/sessions/${sess.current}/end`, { position: v?.currentTime || 0 }); };
    window.addEventListener('pagehide', hide);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); window.removeEventListener('pagehide', hide); };
  }, [auth, event, send]);

  // Video element events
  useEffect(() => {
    const v = videoRef.current; if (!v) return;
    const h = {
      play: () => { setPlaying(true); setEnded(false); },
      playing: () => { stateRef.current = 'playing'; setWaiting(false); event('play'); },
      pause: () => { stateRef.current = 'paused'; setPlaying(false); event('pause'); },
      waiting: () => { stateRef.current = 'buffering'; setWaiting(true); event('buffering'); },
      seeked: () => event('seek'),
      ratechange: () => { setRate(v.playbackRate); event('rate'); },
      timeupdate: () => { setTime(v.currentTime); if (v.buffered.length) setBuffered(v.buffered.end(v.buffered.length - 1)); },
      durationchange: () => setDuration(v.duration || 0),
      volumechange: () => { setMuted(v.muted); setVolume(v.volume); },
      ended: () => { stateRef.current = 'paused'; setPlaying(false); setEnded(true); event('complete'); onEnded?.(); },
    };
    Object.entries(h).forEach(([k, f]) => v.addEventListener(k, f));
    return () => Object.entries(h).forEach(([k, f]) => v.removeEventListener(k, f));
  }, [event, onEnded]);

  useEffect(() => { const f = () => setFs(!!document.fullscreenElement); document.addEventListener('fullscreenchange', f); return () => document.removeEventListener('fullscreenchange', f); }, []);

  // Auto-hide controls
  const hideT = useRef();
  const poke = () => { setUi(true); clearTimeout(hideT.current); hideT.current = setTimeout(() => { if (!videoRef.current?.paused) { setUi(false); setMenu(null); } }, 3200); };
  useEffect(() => { poke(); return () => clearTimeout(hideT.current); }, [playing]);

  const toggle = () => { const v = videoRef.current; if (!v) return; v.paused ? v.play() : v.pause(); };
  const seek = (d) => { const v = videoRef.current; if (v) v.currentTime = Math.max(0, Math.min(v.duration || 0, v.currentTime + d)); };
  const toggleFs = async () => {
    const el = wrapRef.current;
    if (!document.fullscreenElement) {
      try { await (el.requestFullscreen?.() || videoRef.current.webkitEnterFullscreen?.()); await screen.orientation?.lock?.('landscape').catch(() => {}); } catch { videoRef.current?.webkitEnterFullscreen?.(); }
    } else { await document.exitFullscreen(); screen.orientation?.unlock?.(); }
  };
  const pip = async () => { try { document.pictureInPictureElement ? await document.exitPictureInPicture() : await videoRef.current.requestPictureInPicture(); } catch { toast('Picture-in-picture is not supported here'); } };
  const setQuality = (i) => { if (hlsRef.current) { hlsRef.current.currentLevel = i; setLevel(i); } setMenu(null); };
  const setSubtitle = (i) => { const tr = videoRef.current?.textTracks; if (tr) for (let k = 0; k < tr.length; k++) tr[k].mode = k === i ? 'showing' : 'hidden'; setSub(i); setMenu(null); };

  useEffect(() => {
    const k = (e) => {
      if (/input|textarea|select/i.test(e.target.tagName)) return;
      if (e.key === ' ' || e.key === 'k') { e.preventDefault(); toggle(); }
      else if (e.key === 'ArrowRight') seek(10); else if (e.key === 'ArrowLeft') seek(-10);
      else if (e.key === 'f') toggleFs(); else if (e.key === 'm') { const v = videoRef.current; if (v) v.muted = !v.muted; }
      poke();
    };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  });

  const next = nextProp ?? auth?.next_episode;
  const nextPlayable = next && next.access?.allowed && next.status === 'published';
  useEffect(() => {
    if (!ended || !nextPlayable || !autoNext) return;
    setCountdown(8);
    const t = setInterval(() => setCountdown((c) => { if (c <= 1) { clearInterval(t); nav(`/watch/episode/${next.id}`); return 0; } return c - 1; }), 1000);
    return () => clearInterval(t);
  }, [ended, nextPlayable, autoNext, next, nav]);

  const pct = duration ? (time / duration) * 100 : 0;
  return (
    <div ref={wrapRef} className={cx('relative bg-black w-full h-full select-none overflow-hidden', !ui && playing && 'cursor-none')} onMouseMove={poke} onTouchStart={poke}>
      <video ref={videoRef} className="w-full h-full object-contain" playsInline poster={auth?.poster} crossOrigin="anonymous" onClick={toggle} onDoubleClick={toggleFs}>
        {auth?.subtitles?.map((s) => <track key={s.language} kind="subtitles" src={s.url} srcLang={s.language} label={s.label} />)}
      </video>

      {gate && <AccessGate info={gate} target={{ type: target.type, scopeId: target.scopeId || target.id }} returnTo={returnTo} />}
      {err && <div className="absolute inset-0 grid place-items-center bg-black/80 text-center p-6 z-20"><div><p className="text-fg-muted mb-4">{err}</p><button className="btn btn-ghost" onClick={() => window.location.reload()}>Retry</button></div></div>}
      {!gate && !err && waiting && <div className="absolute inset-0 grid place-items-center pointer-events-none"><Loader2 className="animate-spin text-white/80" size={44} /></div>}

      {/* Top bar */}
      <div className={cx('absolute top-0 inset-x-0 p-3 md:p-4 flex items-center gap-2 bg-gradient-to-b from-black/80 to-transparent transition-opacity z-10', ui || !playing ? 'opacity-100' : 'opacity-0 pointer-events-none')}>
        {onBack && <button onClick={onBack} className="p-2 rounded-full hover:bg-white/10" aria-label="Back"><ChevronLeft size={24} /></button>}
        <div className="font-display font-semibold text-sm md:text-base line-clamp-1 flex-1">{title || auth?.title}</div>
        {onReport && <button onClick={onReport} className="p-2 rounded-full hover:bg-white/10 text-fg-muted" aria-label="Report"><Flag size={18} /></button>}
      </div>

      {/* Center controls (mobile friendly) */}
      {!gate && !err && (ui || !playing) && !waiting && (
        <div className="absolute inset-0 flex items-center justify-center gap-10 pointer-events-none">
          <button onClick={() => seek(-10)} className="pointer-events-auto p-3 rounded-full bg-black/30 hover:bg-black/50" aria-label="Back 10 seconds"><RotateCcw size={26} /></button>
          <button onClick={toggle} className="pointer-events-auto w-16 h-16 rounded-full bg-white/90 text-ink grid place-items-center" aria-label={playing ? 'Pause' : 'Play'}>{playing ? <Pause size={30} fill="currentColor" /> : <Play size={30} fill="currentColor" className="ml-1" />}</button>
          <button onClick={() => seek(10)} className="pointer-events-auto p-3 rounded-full bg-black/30 hover:bg-black/50" aria-label="Forward 10 seconds"><RotateCw size={26} /></button>
        </div>
      )}

      {/* End card / next episode (never auto-charges: PRD §12.7) */}
      {ended && next && (
        <div className="absolute right-3 bottom-24 md:right-6 md:bottom-28 z-20 w-[min(92%,340px)] card p-3 bg-ink-800/95 fade-in">
          <div className="text-xs text-fg-muted mb-2">Up next · S{next.season_number}E{next.episode_number}</div>
          <div className="flex gap-3">
            {next.thumbnail_url && <img src={next.thumbnail_url} className="w-28 aspect-video rounded-lg object-cover" alt="" />}
            <div className="min-w-0 flex-1">
              <div className="font-medium text-sm line-clamp-2">{next.title}</div>
              {next.status !== 'published' ? <div className="text-xs text-fg-muted mt-1">Releases {next.release_date ? new Date(next.release_date).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : 'soon'}</div>
                : !next.access?.allowed ? <div className="text-xs text-warn mt-1">{next.access?.message}</div>
                  : countdown != null && <div className="text-xs text-fg-muted mt-1">Playing in {countdown}s</div>}
            </div>
          </div>
          {next.status === 'published' && <button onClick={() => nav(`/watch/episode/${next.id}`)} className="btn btn-primary btn-sm w-full mt-3"><SkipForward size={15} />{next.access?.allowed ? 'Play next' : 'See access options'}</button>}
        </div>
      )}

      {/* Bottom controls */}
      {!gate && (
        <div className={cx('absolute bottom-0 inset-x-0 px-3 md:px-5 pb-3 md:pb-4 pt-10 bg-gradient-to-t from-black/90 to-transparent transition-opacity z-10', ui || !playing ? 'opacity-100' : 'opacity-0 pointer-events-none')}>
          <div className="relative flex items-center gap-3">
            <span className="text-xs tabular-nums text-fg-muted w-12">{clock(time)}</span>
            <div className="relative flex-1 h-4 flex items-center">
              <div className="absolute inset-x-0 h-1 rounded bg-white/15" /><div className="absolute h-1 rounded bg-white/30" style={{ width: `${duration ? (buffered / duration) * 100 : 0}%` }} />
              <input type="range" className="seek relative w-full bg-transparent" min={0} max={duration || 0} step={0.1} value={time} style={{ '--p': `${pct}%` }} aria-label="Seek"
                onChange={(e) => { const v = videoRef.current; if (v) v.currentTime = Number(e.target.value); setTime(Number(e.target.value)); }} />
            </div>
            <span className="text-xs tabular-nums text-fg-muted w-12 text-right">{clock(duration)}</span>
          </div>
          <div className="flex items-center gap-1 mt-1.5">
            <button onClick={toggle} className="p-2 rounded-full hover:bg-white/10" aria-label={playing ? 'Pause' : 'Play'}>{playing ? <Pause size={20} /> : <Play size={20} />}</button>
            <button onClick={() => { const v = videoRef.current; if (v) v.muted = !v.muted; }} className="p-2 rounded-full hover:bg-white/10" aria-label={muted ? 'Unmute' : 'Mute'}>{muted || volume === 0 ? <VolumeX size={20} /> : <Volume2 size={20} />}</button>
            <input type="range" min={0} max={1} step={0.05} value={muted ? 0 : volume} onChange={(e) => { const v = videoRef.current; if (v) { v.volume = Number(e.target.value); v.muted = false; } }} className="seek w-20 hidden sm:block" style={{ '--p': `${(muted ? 0 : volume) * 100}%` }} aria-label="Volume" />
            <div className="flex-1" />
            {next?.status === 'published' && <button onClick={() => nav(`/watch/episode/${next.id}`)} className="p-2 rounded-full hover:bg-white/10" aria-label="Next episode"><SkipForward size={20} /></button>}
            {auth?.subtitles?.length > 0 && <button onClick={() => setMenu(menu === 'subs' ? null : 'subs')} className={cx('p-2 rounded-full hover:bg-white/10', sub >= 0 && 'text-brand')} aria-label="Subtitles"><Subtitles size={20} /></button>}
            <button onClick={() => setMenu(menu === 'settings' ? null : 'settings')} className="p-2 rounded-full hover:bg-white/10" aria-label="Settings"><Settings size={20} /></button>
            {document.pictureInPictureEnabled && <button onClick={pip} className="p-2 rounded-full hover:bg-white/10 hidden sm:block" aria-label="Picture in picture"><PictureInPicture2 size={20} /></button>}
            <button onClick={toggleFs} className="p-2 rounded-full hover:bg-white/10" aria-label="Full screen">{fs ? <Minimize size={20} /> : <Maximize size={20} />}</button>
          </div>
          {menu && (
            <div className="absolute right-3 bottom-16 w-60 card bg-ink-800/97 backdrop-blur p-2 text-sm fade-in max-h-[60vh] overflow-y-auto">
              {menu === 'subs' && <>
                <div className="px-2 py-1 text-xs text-fg-dim">Subtitles</div>
                <button onClick={() => setSubtitle(-1)} className={cx('w-full text-left px-2 py-1.5 rounded-lg hover:bg-white/10', sub === -1 && 'text-brand')}>Off</button>
                {auth.subtitles.map((s, i) => <button key={s.language} onClick={() => setSubtitle(i)} className={cx('w-full text-left px-2 py-1.5 rounded-lg hover:bg-white/10', sub === i && 'text-brand')}>{s.label}</button>)}
              </>}
              {menu === 'settings' && <>
                <div className="px-2 py-1 text-xs text-fg-dim">Quality {curLevel >= 0 && levels[curLevel] ? `· now ${levels[curLevel].h}p` : ''}</div>
                <div className="grid grid-cols-3 gap-1 mb-2">
                  <button onClick={() => setQuality(-1)} className={cx('chip justify-center', level === -1 && 'chip-on')}>Auto</button>
                  {levels.map((l) => <button key={l.i} onClick={() => setQuality(l.i)} className={cx('chip justify-center', level === l.i && 'chip-on')}>{l.h}p</button>)}
                </div>
                <div className="px-2 py-1 text-xs text-fg-dim">Speed</div>
                <div className="grid grid-cols-3 gap-1">{SPEEDS.map((s) => <button key={s} onClick={() => { videoRef.current.playbackRate = s; setMenu(null); }} className={cx('chip justify-center', rate === s && 'chip-on')}>{s}×</button>)}</div>
                {next && <label className="flex items-center justify-between px-2 py-2 mt-1 text-[13px]">Autoplay next episode<input type="checkbox" defaultChecked={autoNext} onChange={(e) => { try { localStorage.setItem('tazam.autonext', e.target.checked ? 'on' : 'off'); } catch { /* */ } }} /></label>}
              </>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
