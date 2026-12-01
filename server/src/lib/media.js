import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { env, one, q, many, notify } from './core.js';

const exec = promisify(execFile);
export const dirs = {
  uploads: path.join(env.STORAGE_DIR, 'uploads'),
  sources: path.join(env.STORAGE_DIR, 'sources'),
  hls: path.join(env.STORAGE_DIR, 'hls'),
  public: path.join(env.STORAGE_DIR, 'public'),
};
Object.values(dirs).forEach((d) => fs.mkdirSync(d, { recursive: true }));
fs.mkdirSync(path.join(dirs.public, 'images'), { recursive: true });

export const LADDER = [
  { h: 240, vb: 400, ab: 64 }, { h: 360, vb: 800, ab: 96 }, { h: 480, vb: 1400, ab: 96 }, { h: 720, vb: 2800, ab: 128 }, { h: 1080, vb: 5000, ab: 160 },
];

export async function probe(file) {
  const { stdout } = await exec('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]);
  const j = JSON.parse(stdout);
  const v = j.streams.find((s) => s.codec_type === 'video');
  const a = j.streams.find((s) => s.codec_type === 'audio');
  return { duration: Math.round(Number(j.format.duration || v?.duration || 0)), width: v?.width, height: v?.height, hasAudio: !!a, format: j.format.format_name, hasVideo: !!v };
}

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err.split('\n').filter((l) => l && !/Qavg|frames left/.test(l)).slice(-8).join(' | ')))));
  });
}

/** Transcode a source into an HLS adaptive ladder. Never upscales beyond the source resolution. */
export async function transcodeToHls(src, outDir, info, { preset = 'veryfast', bitrateScale = 1 } = {}) {
  fs.mkdirSync(outDir, { recursive: true });
  const portrait = info.height > info.width;
  const short = Math.min(info.width, info.height);
  let rungs = LADDER.filter((r) => r.h <= short + 8).map((r) => ({ ...r, vb: Math.round(r.vb * bitrateScale) }));
  if (!rungs.length) rungs = [{ ...LADDER[0], h: short - (short % 2) }];
  for (const r of rungs) fs.mkdirSync(path.join(outDir, `v${r.h}p`), { recursive: true }); // older ffmpeg won't create variant dirs
  const n = rungs.length;
  const split = `[0:v]split=${n}${rungs.map((_, i) => `[v${i}]`).join('')};` + rungs.map((r, i) => `[v${i}]scale=${portrait ? `${r.h}:-2` : `-2:${r.h}`}[v${i}o]`).join(';');
  const args = ['-y', '-i', src, '-filter_complex', split];
  rungs.forEach((r, i) => {
    args.push('-map', `[v${i}o]`);
    if (info.hasAudio) args.push('-map', '0:a:0');
  });
  rungs.forEach((r, i) => args.push(`-c:v:${i}`, 'libx264', `-b:v:${i}`, `${r.vb}k`, `-maxrate:v:${i}`, `${Math.round(r.vb * 1.2)}k`, `-bufsize:v:${i}`, `${r.vb * 2}k`));
  if (info.hasAudio) rungs.forEach((r, i) => args.push(`-c:a:${i}`, 'aac', `-b:a:${i}`, `${r.ab}k`, `-ac`, '2'));
  args.push('-preset', preset, '-profile:v', 'main', '-pix_fmt', 'yuv420p', '-g', '48', '-keyint_min', '48', '-sc_threshold', '0',
    '-f', 'hls', '-hls_time', '6', '-hls_playlist_type', 'vod', '-hls_flags', 'independent_segments',
    '-hls_segment_filename', path.join(outDir, 'v%v/seg_%03d.ts'), '-master_pl_name', 'master.m3u8',
    '-var_stream_map', rungs.map((_, i) => (info.hasAudio ? `v:${i},a:${i},name:${rungs[i].h}p` : `v:${i},name:${rungs[i].h}p`)).join(' '),
    path.join(outDir, 'v%v/index.m3u8'));
  await run('ffmpeg', args);
  // ffmpeg names variant dirs by the "name:" field
  return rungs.map((r) => ({ resolution: r.h, bitrate: r.vb * 1000, manifest: `v${r.h}p/index.m3u8` }));
}

export async function thumbnail(src, outFile, at = 3) {
  await run('ffmpeg', ['-y', '-ss', String(at), '-i', src, '-frames:v', '1', '-vf', 'scale=640:-2', '-q:v', '4', outFile]);
}

async function malwareScan(file) {
  // Hook for ClamAV or a managed scanning service. Skipped gracefully when not installed.
  try { await exec('clamscan', ['--no-summary', file]); return { scanned: true, clean: true }; }
  catch (e) { if (e.code === 'ENOENT') return { scanned: false, clean: true }; if (e.code === 1) return { scanned: true, clean: false }; return { scanned: false, clean: true }; }
}

// ─── In-process processing queue (swap for BullMQ workers when scaling horizontally) ───
const queue = [];
let busy = false;
export function enqueueProcessing(assetId) { if (!queue.includes(assetId)) queue.push(assetId); pump(); }
async function pump() {
  if (busy) return;
  const id = queue.shift();
  if (!id) return;
  busy = true;
  try { await processAsset(id); } catch (e) { console.error('[media] processing crashed', e); }
  busy = false;
  setImmediate(pump);
}

const fail = async (asset, reason) => {
  await q(`UPDATE video_assets SET processing_status='failed', failure_reason=$2 WHERE id=$1`, [asset.id, reason]);
  await q(`UPDATE productions SET status='processing_failed', review_note=$2 WHERE (video_asset_id=$1) AND status='processing'`, [asset.id, reason]);
  await q(`UPDATE episodes SET status='processing_failed', review_note=$2 WHERE video_asset_id=$1 AND status='processing'`, [asset.id, reason]);
  if (asset.owner_id) await notify(asset.owner_id, 'processing_failed', 'Video processing failed', `${asset.original_name || 'Your upload'}: ${reason}. You can retry or upload a new file.`, '/studio/uploads');
};

export async function processAsset(assetId) {
  const asset = await one('SELECT * FROM video_assets WHERE id=$1', [assetId]);
  if (!asset || !asset.storage_key) return;
  await q(`UPDATE video_assets SET processing_status='processing', attempts=attempts+1, failure_reason=NULL WHERE id=$1`, [asset.id]);
  const src = path.join(env.STORAGE_DIR, asset.storage_key);
  const cfg = (await import('./core.js')).getConfig;
  const limits = await cfg();
  let info;
  try { info = await probe(src); } catch { return fail(asset, 'The file could not be read as a video. Upload MP4, MOV or WebM.'); }
  if (!info.hasVideo) return fail(asset, 'No video stream was found in the file');
  if (!/mp4|mov|webm|matroska/.test(info.format)) return fail(asset, `Unsupported container (${info.format}). Use MP4, MOV or WebM.`);
  const max = asset.purpose === 'clip' ? limits.discovery_clip_max_seconds : limits.movie_max_seconds;
  if (info.duration > max) return fail(asset, `Video is ${Math.round(info.duration / 60)} min; the limit for this type is ${Math.round(max / 60)} min`);
  const scan = await malwareScan(src);
  if (!scan.clean) return fail(asset, 'The file failed the security scan');
  const out = path.join(dirs.hls, asset.id);
  try {
    const rungs = await transcodeToHls(src, out, info, { preset: process.env.FFMPEG_PRESET || 'veryfast' });
    const thumb = path.join(dirs.public, 'images', `${asset.id}.jpg`);
    await thumbnail(src, thumb, Math.min(3, Math.max(0, info.duration / 3))).catch(() => {});
    await q('DELETE FROM video_renditions WHERE video_asset_id=$1', [asset.id]);
    for (const r of rungs) await q('INSERT INTO video_renditions (video_asset_id, resolution, bitrate, manifest_key) VALUES ($1,$2,$3,$4)', [asset.id, r.resolution, r.bitrate, r.manifest]);
    await q(`UPDATE video_assets SET processing_status='ready', playback_key=$2, duration_seconds=$3, width=$4, height=$5, thumbnail_url=$6 WHERE id=$1`,
      [asset.id, asset.id, info.duration, info.width, info.height, fs.existsSync(thumb) ? `/media/public/images/${asset.id}.jpg` : null]);
    // move linked content forward in the lifecycle
    await q(`UPDATE productions SET duration_seconds=$2, status=CASE WHEN status IN ('processing','processing_failed') THEN 'draft' ELSE status END WHERE video_asset_id=$1`, [asset.id, info.duration]);
    await q(`UPDATE episodes SET duration_seconds=$2, status=CASE WHEN status IN ('processing','processing_failed') THEN 'draft' ELSE status END WHERE video_asset_id=$1`, [asset.id, info.duration]);
    await q(`UPDATE discovery_clips SET status=CASE WHEN status='processing' THEN 'draft' ELSE status END WHERE video_asset_id=$1`, [asset.id]);
    if (asset.owner_id) await notify(asset.owner_id, 'processing_complete', 'Video processing completed', `${asset.original_name || 'Your video'} is ready (${rungs.map((r) => r.resolution + 'p').join(', ')}).`, '/studio/uploads');
  } catch (e) {
    console.error('[media] transcode failed', e.message);
    return fail(asset, 'Transcoding failed. Check that the file is not corrupted and try again.');
  }
}

export async function resumePendingProcessing() {
  const rows = await many(`SELECT id FROM video_assets WHERE processing_status='processing' AND storage_key IS NOT NULL`);
  rows.forEach((r) => enqueueProcessing(r.id));
}
