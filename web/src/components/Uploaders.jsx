import { useEffect, useRef, useState } from 'react';
import { UploadCloud, CheckCircle2, AlertTriangle, Loader2, ImagePlus, RefreshCw } from 'lucide-react';
import { api, post, getAuth, getStudio, dur } from '../lib/api.js';
import { useToast, cx } from './ui.jsx';
import { uploadImage } from '../pages/BecomeCreator.jsx';

const key = (f) => `tazam.up:${f.name}:${f.size}`;

/** Chunked, resumable video upload → server-side validation & HLS transcoding (PRD §14.4). */
export function VideoUpload({ purpose = 'main', value, onChange, label = 'Video file', hint }) {
  const [st, setSt] = useState(value ? { phase: 'check', asset: value } : { phase: 'idle' });
  const [pct, setPct] = useState(0);
  const toast = useToast();
  const poll = useRef();
  const watch = (id) => {
    clearInterval(poll.current);
    const tick = async () => {
      try {
        const a = await api(`/creator/uploads/${id}`);
        if (a.processing_status === 'ready') { clearInterval(poll.current); setSt({ phase: 'ready', asset: id, info: a }); }
        else if (a.processing_status === 'failed') { clearInterval(poll.current); setSt({ phase: 'failed', asset: id, info: a }); }
        else if (a.processing_status === 'processing') setSt({ phase: 'processing', asset: id, info: a });
      } catch { clearInterval(poll.current); }
    };
    tick(); poll.current = setInterval(tick, 2500);
  };
  useEffect(() => { if (value) watch(value); return () => clearInterval(poll.current); /* eslint-disable-next-line */ }, []);
  const start = async (file) => {
    if (!file) return;
    if (!/\.(mp4|mov|webm)$/i.test(file.name)) return toast('Upload an MP4, MOV or WebM file', 'error');
    try {
      let asset = null, received = [];
      const saved = (() => { try { return localStorage.getItem(key(file)); } catch { return null; } })();
      if (saved) { try { const a = await api(`/creator/uploads/${saved}`); if (a.processing_status === 'uploading') { asset = { asset_id: a.id, total_chunks: a.total_chunks, chunk_size: 8 * 1024 * 1024 }; received = a.received_chunks; } } catch { /* start fresh */ } }
      if (!asset) asset = await post('/creator/uploads/initiate', { filename: file.name, size: file.size, mime: file.type || (file.name.endsWith('.mov') ? 'video/quicktime' : 'video/mp4'), purpose });
      try { localStorage.setItem(key(file), asset.asset_id); } catch { /* */ }
      const chunk = asset.chunk_size || 8 * 1024 * 1024;
      setSt({ phase: 'uploading', asset: asset.asset_id, resumed: received.length > 0 });
      for (let i = 0; i < asset.total_chunks; i++) {
        if (received.includes(i)) { setPct(((i + 1) / asset.total_chunks) * 100); continue; }
        const blob = file.slice(i * chunk, Math.min(file.size, (i + 1) * chunk));
        let ok = false;
        for (let attempt = 0; attempt < 4 && !ok; attempt++) {
          const r = await fetch(`/api/v1/creator/uploads/${asset.asset_id}/chunks/${i}`, { method: 'PUT', body: blob, headers: { 'Content-Type': 'application/octet-stream', Authorization: `Bearer ${getAuth()?.access_token}`, ...(getStudio() ? { 'X-Studio-Id': getStudio() } : {}) } }).catch(() => null);
          ok = !!r?.ok;
          if (!ok) await new Promise((res) => setTimeout(res, 800 * (attempt + 1)));
        }
        if (!ok) throw new Error('Upload interrupted. Select the same file again to resume.');
        setPct(((i + 1) / asset.total_chunks) * 100);
      }
      await post('/creator/uploads/complete', { asset_id: asset.asset_id });
      try { localStorage.removeItem(key(file)); } catch { /* */ }
      onChange?.(asset.asset_id);
      watch(asset.asset_id);
    } catch (e) { toast(e, 'error'); setSt({ phase: 'idle' }); }
  };
  const retry = async () => { await post(`/creator/uploads/${st.asset}/retry`); watch(st.asset); };
  return (
    <div>
      <span className="label">{label}</span>
      <label className={cx('block rounded-2xl border-2 border-dashed p-5 text-center transition', st.phase === 'idle' ? 'border-white/15 hover:border-brand/60 cursor-pointer' : 'border-white/10')}
        onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (st.phase === 'idle' || st.phase === 'ready' || st.phase === 'failed') start(e.dataTransfer.files[0]); }}>
        <input type="file" accept="video/mp4,video/quicktime,video/webm,.mov" className="hidden" disabled={st.phase === 'uploading'} onChange={(e) => start(e.target.files[0])} />
        {st.phase === 'idle' && <><UploadCloud className="mx-auto text-brand" size={30} /><div className="text-sm font-medium mt-2">Drop a video or tap to browse</div><div className="text-xs text-fg-dim mt-1">{hint || 'MP4, MOV or WebM · up to 10 GB · resumable'}</div></>}
        {st.phase === 'uploading' && <><div className="text-sm font-medium">{st.resumed ? 'Resuming upload…' : 'Uploading…'} {Math.round(pct)}%</div><div className="h-2 rounded-full bg-white/10 mt-3 overflow-hidden"><div className="h-full bg-brand transition-all" style={{ width: `${pct}%` }} /></div><div className="text-xs text-fg-dim mt-2">Keep this tab open. If interrupted, pick the same file to resume.</div></>}
        {(st.phase === 'processing' || st.phase === 'check') && <div className="flex items-center justify-center gap-2 text-sm"><Loader2 className="animate-spin text-brand" size={18} />Processing — validating, transcoding to adaptive HLS & generating thumbnails…</div>}
        {st.phase === 'ready' && <div className="flex items-center gap-3 text-left">{st.info?.thumbnail_url && <img src={st.info.thumbnail_url} alt="" className="w-24 aspect-video rounded-lg object-cover" />}<div className="text-sm"><div className="flex items-center gap-1.5 font-medium text-ok"><CheckCircle2 size={16} />Ready to stream</div><div className="text-xs text-fg-dim mt-0.5">{dur(st.info?.duration_seconds)} · {st.info?.renditions?.map((r) => `${r.resolution}p`).join(' · ')}</div><div className="text-xs text-fg-muted mt-1 underline cursor-pointer">Replace video</div></div></div>}
        {st.phase === 'failed' && <div className="text-sm text-left"><div className="flex items-center gap-1.5 text-bad font-medium"><AlertTriangle size={16} />Processing failed</div><div className="text-xs text-fg-muted mt-1">{st.info?.failure_reason}</div><div className="flex gap-2 mt-2"><button type="button" onClick={(e) => { e.preventDefault(); retry(); }} className="btn btn-ghost btn-sm"><RefreshCw size={14} />Retry</button><span className="btn btn-ghost btn-sm">Upload a different file</span></div></div>}
      </label>
    </div>
  );
}

export function ImageUpload({ value, onChange, label, aspect = '2/3', hint }) {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  return (
    <div>
      <span className="label">{label}</span>
      <label className="relative block rounded-xl overflow-hidden border border-dashed border-white/15 hover:border-brand/60 cursor-pointer bg-ink-800" style={{ aspectRatio: aspect }}>
        <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={async (e) => { const f = e.target.files[0]; if (!f) return; setBusy(true); try { onChange(await uploadImage(f)); } catch (er) { toast(er, 'error'); } finally { setBusy(false); } }} />
        {value ? <img src={value} alt="" className="absolute inset-0 w-full h-full object-cover" /> : <div className="absolute inset-0 grid place-items-center text-fg-dim text-xs text-center p-2"><div><ImagePlus className="mx-auto mb-1" size={22} />{hint}</div></div>}
        {busy && <div className="absolute inset-0 grid place-items-center bg-black/60"><Loader2 className="animate-spin" /></div>}
      </label>
    </div>
  );
}
