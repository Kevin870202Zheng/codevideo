import path from 'node:path';
import fsp from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { config, findFfmpeg, findFfprobe, log } from './config.js';
import { getProject, artifactPath, projectDir } from './store.js';
import { ensureDir, fileExists, writeJson, now, makeId } from './util.js';

const run = promisify(execFile);

function parseRate(value) {
  if (!value) return null;
  const [a, b = '1'] = String(value).split('/');
  const n = Number(a) / Number(b);
  return Number.isFinite(n) ? n : null;
}

async function probe(ffprobe, video) {
  const { stdout } = await run(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', video], { maxBuffer: 8 * 1024 * 1024 });
  return JSON.parse(stdout);
}

async function fullDecode(ffmpeg, video) {
  try {
    const { stderr } = await run(ffmpeg, ['-v', 'error', '-xerror', '-err_detect', 'explode', '-i', video, '-f', 'null', '-'], { maxBuffer: 16 * 1024 * 1024, timeout: 10 * 60 * 1000 });
    return { ok: !String(stderr || '').trim(), detail: String(stderr || '').trim().slice(0, 400) || 'decoded without errors' };
  } catch (e) {
    return { ok: false, detail: String(e.stderr || e.message).trim().slice(0, 400) };
  }
}

async function seekFrame(ffmpeg, video, t, target) {
  try {
    await run(ffmpeg, ['-v', 'error', '-y', '-i', video, '-ss', String(Math.max(0, t)), '-frames:v', '1', '-f', 'image2', target], { maxBuffer: 8 * 1024 * 1024 });
    const st = await fsp.stat(target).catch(() => null);
    return { ok: !!st && st.size > 0, detail: st ? `${st.size} B at ${t.toFixed(3)}s` : `no frame at ${t.toFixed(3)}s` };
  } catch (e) {
    return { ok: false, detail: String(e.stderr || e.message).trim().slice(0, 300) };
  }
}

/**
 * Technical verification of a rendered MP4: container/streams, resolution, fps,
 * duration, full decode, and first/middle/last seek. Written to
 * renders/<rev>/verify.json. This is not a taste review.
 */
export async function verifyRender(projectId, revision, { expected = null, write = true } = {}) {
  const meta = await getProject(projectId);
  const rev = revision || meta.revision;
  const spec = meta.spec || {};
  const video = artifactPath(projectId, rev, 'out.mp4');
  const result = {
    projectId,
    revision: rev,
    video,
    verifiedAt: now(),
    expected: expected || null,
    actual: null,
    checks: [],
    problems: [],
    ok: false,
    ffprobe: Boolean(findFfprobe())
  };
  const check = (name, ok, detail, level = 'error') => {
    result.checks.push({ name, ok: !!ok, detail, level });
    if (!ok && level === 'error') result.problems.push(`${name}: ${detail}`);
  };

  if (!(await fileExists(video))) {
    check('artifact', false, 'out.mp4 missing');
    if (write) await writeVerify(projectId, rev, result);
    return result;
  }

  const ffmpeg = findFfmpeg();
  const ffprobe = findFfprobe();
  if (!ffmpeg) {
    check('ffmpeg', false, 'ffmpeg not found; cannot verify');
    if (write) await writeVerify(projectId, rev, result);
    return result;
  }

  let duration = null;
  let actualFps = null;
  let width = null;
  let height = null;
  let audioStreams = 0;
  let videoCodec = null;

  if (ffprobe) {
    try {
      const info = await probe(ffprobe, video);
      const v = (info.streams || []).find(s => s.codec_type === 'video');
      const a = (info.streams || []).filter(s => s.codec_type === 'audio');
      audioStreams = a.length;
      videoCodec = v?.codec_name || null;
      width = v?.width || null;
      height = v?.height || null;
      actualFps = parseRate(v?.avg_frame_rate) || parseRate(v?.r_frame_rate);
      duration = Number(info.format?.duration || v?.duration || 0) || null;
      result.actual = {
        container: info.format?.format_name || null,
        videoCodec, width, height, fps: actualFps, duration,
        audioCodec: a[0]?.codec_name || null, audioStreams,
        bytes: Number(info.format?.size || 0) || null
      };
      check('video_stream', Boolean(v), v ? `${videoCodec} ${width}x${height}` : 'no video stream');
      check('duration', duration > 0, duration ? `${duration.toFixed(3)}s` : 'unknown duration');
    } catch (e) {
      check('ffprobe', false, 'probe failed: ' + e.message);
    }
  } else {
    result.actual = { note: 'ffprobe not available; container checks skipped' };
    check('ffprobe', true, 'ffprobe not found; degraded verification (decode + seek only)', 'info');
  }

  // Resolution / fps / duration against the render profile.
  if (expected?.width && width && expected.width !== width) check('resolution', false, `${width}x${height} != expected ${expected.width}x${expected.height}`);
  else if (expected?.width && width) check('resolution', true, `${width}x${height}`);
  if (expected?.fps && actualFps) {
    const okFps = Math.abs(actualFps - expected.fps) < 0.02;
    check('fps', okFps, `${actualFps.toFixed(3)} vs expected ${expected.fps}`);
  }
  if (expected?.frames && expected?.fps && duration) {
    const want = expected.frames / expected.fps;
    const tolerance = 2 / expected.fps + 0.05;
    check('duration_match', Math.abs(duration - want) <= tolerance, `${duration.toFixed(3)}s vs expected ${want.toFixed(3)}s (±${tolerance.toFixed(3)})`);
  }

  // Audio: expected whenever the spec asks for any sound.
  const wantsAudio = (spec.audio?.type || 'bgm') !== 'none';
  if (ffprobe) check('audio_stream', !wantsAudio || audioStreams > 0, `${audioStreams} audio stream(s); spec asks for ${spec.audio?.type || 'bgm'}`);

  const decode = await fullDecode(ffmpeg, video);
  check('full_decode', decode.ok, decode.detail);

  const tmpDir = path.join(config.workspace, '_verify', makeId('v'));
  await ensureDir(tmpDir);
  const dur = duration || Number(spec.duration || 1);
  const lastT = Math.max(0, dur - 1 / (actualFps || Number(spec.fps || 30)));
  const points = [
    ['first', 0],
    ['middle', dur / 2],
    ['last', lastT]
  ];
  for (const [name, t] of points) {
    const target = path.join(tmpDir, `${name}.png`);
    const r = await seekFrame(ffmpeg, video, t, target);
    check(`seek_${name}`, r.ok, r.detail);
  }
  await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});

  result.ok = result.problems.length === 0;
  if (write) await writeVerify(projectId, rev, result);
  return result;
}

async function writeVerify(projectId, revision, result) {
  const file = artifactPath(projectId, revision, 'verify.json');
  await writeJson(file, { ...result, path: path.relative(projectDir(projectId), file) });
  log(`verify ${projectId} ${revision}: ${result.ok ? 'ok' : 'failed'}`);
  return file;
}

export async function readVerify(projectId, revision) {
  const file = artifactPath(projectId, revision, 'verify.json');
  try { return JSON.parse(await fsp.readFile(file, 'utf8')); } catch { return null; }
}
