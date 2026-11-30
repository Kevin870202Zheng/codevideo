import path from 'node:path';
import fsp from 'node:fs/promises';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { config, findFfmpeg, findFfprobe } from './config.js';
import { getProject, writeProjectFile, projectDir } from './store.js';
import { ensureDir, now } from './util.js';

const run = promisify(execFile);
const SMALL_W = 32, SMALL_H = 18;
const MAX_ANALYSIS_SECONDS = 600;

function parseRate(v) {
  if (!v) return null;
  const [a, b = '1'] = String(v).split('/');
  const n = Number(a) / Number(b);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Container and stream facts for a video file (ffprobe). */
export async function probeVideo(file) {
  const ffprobe = findFfprobe();
  if (!ffprobe) throw Object.assign(new Error('ffprobe not found; cannot read video metadata'), { code: 'NO_FFPROBE' });
  let info;
  try {
    const { stdout } = await run(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], { maxBuffer: 8 * 1024 * 1024 });
    info = JSON.parse(stdout);
  } catch (e) {
    throw Object.assign(new Error('not a readable video: ' + (e.stderr || e.message).toString().slice(0, 200)), { code: 'BAD_VIDEO' });
  }
  const v = (info.streams || []).find(s => s.codec_type === 'video');
  if (!v) throw Object.assign(new Error('file has no video stream'), { code: 'BAD_VIDEO' });
  return {
    durationSec: Number(info.format?.duration || v.duration || 0) || null,
    width: v.width || null,
    height: v.height || null,
    fps: parseRate(v.avg_frame_rate) || parseRate(v.r_frame_rate),
    codec: v.codec_name || null,
    hasAudio: (info.streams || []).some(s => s.codec_type === 'audio')
  };
}

/**
 * Hard-cut detection on colour, not luma. Frames are decoded at 32x18 RGB and the
 * mean absolute difference between neighbours is compared with a threshold. Luma
 * based scene detectors miss cuts between equally bright colours (red -> green).
 */
export async function detectCuts(file, { threshold = 0.2, fps = null, maxSeconds = MAX_ANALYSIS_SECONDS, gradualThreshold = 0.12, lag = 6 } = {}) {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) throw Object.assign(new Error('ffmpeg not found'), { code: 'NO_FFMPEG' });
  const rate = fps || 12;
  const filter = `fps=${rate},scale=${SMALL_W}:${SMALL_H}:flags=area,format=rgb24`;
  const frameBytes = SMALL_W * SMALL_H * 3;
  const args = ['-v', 'error', '-t', String(maxSeconds), '-i', file, '-vf', filter, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'];
  const cuts = [];
  const diffs = [];
  const kept = [];
  await new Promise((resolve, reject) => {
    const ff = spawn(ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let carry = Buffer.alloc(0), prev = null, index = 0, stderr = '';
    ff.stderr.on('data', d => { stderr += String(d); });
    ff.stdout.on('data', chunk => {
      carry = Buffer.concat([carry, chunk]);
      while (carry.length >= frameBytes) {
        const frame = carry.subarray(0, frameBytes);
        carry = carry.subarray(frameBytes);
        if (prev) {
          let sum = 0;
          for (let i = 0; i < frameBytes; i++) sum += Math.abs(frame[i] - prev[i]);
          const d = sum / frameBytes / 255;
          diffs.push(d);
          if (d >= threshold) cuts.push({ t: Number((index / rate).toFixed(3)), score: Number(d.toFixed(3)) });
        }
        prev = Buffer.from(frame);
        kept.push(prev);
        index++;
      }
    });
    ff.on('error', reject);
    ff.on('close', code => (code === 0 ? resolve() : reject(Object.assign(new Error('ffmpeg failed: ' + stderr.slice(-300)), { code: 'ANALYSIS_FAILED' }))));
  });
  // Gradual changes (dissolves, fades): frames `lag` apart differ although no single
  // step is a cut. Windows around hard cuts are excluded so a cut is not counted twice.
  const cutIdx = cuts.map(c => Math.round(c.t * rate));
  const gradual = [];
  let run = null;
  for (let i = 0; i + lag < kept.length; i++) {
    if (cutIdx.some(c => Math.abs(i - c) <= lag)) { run = null; continue; }
    let sum = 0;
    const a = kept[i], b = kept[i + lag];
    for (let k = 0; k < frameBytes; k++) sum += Math.abs(a[k] - b[k]);
    const d = sum / frameBytes / 255;
    if (d >= gradualThreshold) {
      if (!run) run = { start: i, end: i + lag, score: d };
      else { run.end = i + lag; run.score = Math.max(run.score, d); }
    } else if (run) {
      gradual.push({ t0: Number((run.start / rate).toFixed(3)), t1: Number((run.end / rate).toFixed(3)), score: Number(run.score.toFixed(3)) });
      run = null;
    }
  }
  if (run) gradual.push({ t0: Number((run.start / rate).toFixed(3)), t1: Number((run.end / rate).toFixed(3)), score: Number(run.score.toFixed(3)) });
  return { sampleRate: rate, frames: diffs.length + 1, threshold, cuts, gradual };
}

/** Cut times -> shot list covering [0, duration]. Cut frames begin new shots. */
export function shotsFromCuts(cuts, duration) {
  const starts = [0, ...cuts.map(c => c.t).filter(t => t > 0.05 && t < duration - 0.05)];
  const shots = starts.map((s, i) => ({
    index: i, start: Number(s.toFixed(3)),
    end: Number((i + 1 < starts.length ? starts[i + 1] : duration).toFixed(3))
  }));
  return shots.map(s => ({ ...s, duration: Number((s.end - s.start).toFixed(3)) }));
}

/** Scale a shot list to a different target length, keeping relative proportions. */
export function rescaleShots(shots, targetDuration) {
  const total = shots.length ? shots[shots.length - 1].end : 0;
  if (!total || !targetDuration) return shots;
  const k = targetDuration / total;
  return shots.map(s => ({
    ...s, start: Number((s.start * k).toFixed(3)), end: Number((s.end * k).toFixed(3)),
    duration: Number((s.duration * k).toFixed(3))
  }));
}

/** Path on disk for a video asset (project-scoped or workspace-scoped). */
export function assetFile(asset) {
  const root = asset.scope === 'project' ? projectDir(asset.projectId) : config.workspace;
  return path.join(root, ...asset.storedPath.split('/'));
}

export async function sampleFrame(file, t, out) {
  const ffmpeg = findFfmpeg();
  await ensureDir(path.dirname(out));
  await run(ffmpeg, ['-v', 'error', '-y', '-ss', String(Math.max(0, t)), '-i', file, '-frames:v', '1', '-vf', 'scale=480:-2', out]);
  return out;
}

/**
 * Reference breakdown for a project: detect hard cuts in a video asset and write
 * analysis/<assetId>/breakdown.json with proposed shot timing. Read-only: it does
 * not change spec.json; the agent or human decides what to adopt.
 */
export async function breakdownReference(projectId, asset, { threshold = 0.2, targetDuration = null } = {}) {
  const meta = await getProject(projectId);
  const file = assetFile(asset);
  const media = await probeVideo(file);
  const detected = await detectCuts(file, { threshold, fps: Math.min(12, media.fps || 12) });
  const duration = media.durationSec || (detected.frames / detected.sampleRate);
  const shots = shotsFromCuts(detected.cuts, duration);
  const proposal = targetDuration ? rescaleShots(shots, targetDuration) : shots;
  const warnings = [];
  if (duration > MAX_ANALYSIS_SECONDS) warnings.push(`only the first ${MAX_ANALYSIS_SECONDS}s were analysed`);
  if (!detected.cuts.length && !detected.gradual.length) warnings.push('no cuts found; the clip may be one continuous shot, or the threshold is too high for it');
  if (shots.length > 40) warnings.push(`${shots.length} shots detected; check for fast motion mistaken for cuts (raise threshold)`);
  const dir = `analysis/${asset.id}`;
  const samples = [];
  for (const s of shots.slice(0, 24)) {
    const rel = `${dir}/shot_${String(s.index + 1).padStart(2, '0')}.jpg`;
    const out = path.join(projectDir(projectId), ...rel.split('/'));
    try {
      await sampleFrame(file, s.start + (s.end - s.start) / 2, out);
      samples.push({ shot: s.index + 1, path: rel });
    } catch { /* sample is optional evidence */ }
  }
  if (detected.gradual.length) warnings.push(`${detected.gradual.length} gradual change(s) found (dissolves or fades); see "dissolves"`);
  const result = {
    projectId, revision: meta.revision, assetId: asset.id, generatedAt: now(),
    source: { license: asset.license, author: asset.author, source: asset.source, sha256: asset.sha256 },
    media, threshold, sampleRate: detected.sampleRate,
    cuts: detected.cuts, dissolves: detected.gradual, shots, proposal, targetDuration,
    samples, warnings,
    method: 'colour frame-difference on 32x18 RGB frames; hard cuts only (no dissolve or motion classification)'
  };
  await writeProjectFile(projectId, `${dir}/breakdown.json`, JSON.stringify(result, null, 2));
  return result;
}

/** Duration and stream facts for an audio file (voice tracks). */
export async function probeAudio(file) {
  const ffprobe = findFfprobe();
  if (!ffprobe) throw Object.assign(new Error('ffprobe not found; cannot read audio metadata'), { code: 'NO_FFPROBE' });
  let info;
  try {
    const { stdout } = await run(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], { maxBuffer: 8 * 1024 * 1024 });
    info = JSON.parse(stdout);
  } catch (e) {
    throw Object.assign(new Error('not a readable audio file: ' + (e.stderr || e.message).toString().slice(0, 200)), { code: 'BAD_AUDIO' });
  }
  const a = (info.streams || []).find(s => s.codec_type === 'audio');
  if (!a) throw Object.assign(new Error('file has no audio stream'), { code: 'BAD_AUDIO' });
  return { durationSec: Number(info.format?.duration || a.duration || 0) || null, codec: a.codec_name || null, sampleRate: Number(a.sample_rate) || null, channels: a.channels || null };
}
