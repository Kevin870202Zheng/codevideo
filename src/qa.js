import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { config, findFfmpeg, log } from './config.js';
import { getProject, artifactPath, saveQa, readQa } from './store.js';
import { renderStills } from './renderer.js';
import { ensureDir, fileExists, now } from './util.js';

const exec = promisify(execFile);

function findFfprobe() {
  const ff = findFfmpeg();
  if (!ff) return null;
  const p = path.join(path.dirname(ff), 'ffprobe');
  return p;
}

async function run(cmd, args, maxBuffer = 32 * 1024 * 1024) {
  const { stdout, stderr } = await exec(cmd, args, { maxBuffer });
  return { stdout, stderr };
}

async function probe(video) {
  const exe = findFfprobe();
  if (!exe) return { duration: null, frames: null };
  const { stdout } = await run(exe, [
    '-v', 'error', '-count_frames', '-select_streams', 'v:0',
    '-show_entries', 'stream=nb_read_frames,width,height,r_frame_rate',
    '-show_entries', 'format=duration', '-of', 'json', video
  ]);
  const j = JSON.parse(stdout);
  const stream = j.streams?.[0] || {};
  return {
    frames: Number(stream.nb_read_frames || 0),
    width: stream.width, height: stream.height,
    fps: stream.r_frame_rate,
    duration: Number(j.format?.duration || 0)
  };
}

/**
 * Real black-frame detection: a frame only counts as black when >=98% of its
 * pixels are below the luma threshold. Dark-but-designed films (near-black
 * backgrounds with sparse type) must not be flagged, so the picture ratio is
 * 99.5% rather than ffmpeg's 98% default.
 */
async function blackRanges(video) {
  const exe = findFfmpeg();
  const { stderr } = await run(exe, [
    '-v', 'info', '-i', video,
    '-vf', 'blackdetect=d=0.15:pix_th=0.10:pic_th=0.995',
    '-an', '-f', 'null', '-'
  ]);
  const out = [];
  const re = /black_start:\s*([0-9.]+)\s+black_end:\s*([0-9.]+)/g;
  let m;
  while ((m = re.exec(stderr))) {
    const start = Number(m[1]), end = Number(m[2]);
    out.push({ start, end, seconds: Number((end - start).toFixed(3)) });
  }
  return out;
}

async function frameHashes(video) {
  const exe = findFfmpeg();
  const { stdout } = await run(exe, ['-v', 'error', '-i', video, '-map', '0:v:0', '-f', 'framemd5', '-']);
  const out = [];
  for (const line of stdout.split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(',');
    const h = parts[parts.length - 1]?.trim();
    if (h && /^[0-9a-f]+$/.test(h)) out.push(h);
  }
  return out;
}

async function loudness(video) {
  const exe = findFfmpeg();
  try {
    const { stderr } = await run(exe, [
      '-v', 'info', '-i', video,
      '-af', 'loudnorm=I=-14:TP=-1:LRA=11:print_format=json',
      '-f', 'null', '-'
    ]);
    const start = stderr.lastIndexOf('{');
    const end = stderr.lastIndexOf('}');
    if (start < 0 || end <= start) return null;
    return JSON.parse(stderr.slice(start, end + 1));
  } catch (e) {
    log('loudness check skipped:', e.message);
    return null;
  }
}

async function contactSheet(video, output, duration) {
  const exe = findFfmpeg();
  const interval = Math.max(0.5, duration / 9);
  await run(exe, [
    '-y', '-v', 'error', '-i', video,
    '-vf', `fps=1/${interval.toFixed(3)},scale=480:-2,tile=3x3`,
    '-frames:v', '1', output
  ]);
  return output;
}

export async function checkDeterminism(id, t = 1.25) {
  const a = await renderStills(id, [t], { width: 480, height: 270, save: false });
  const b = await renderStills(id, [t], { width: 480, height: 270, save: false });
  return { ok: a[0].sha256 === b[0].sha256, t, sha256: [a[0].sha256, b[0].sha256] };
}

function shotForTime(spec, t) {
  for (const [id, s] of Object.entries(spec.shots || {})) {
    if (t >= Number(s.start ?? 0) && t < Number(s.end ?? 0)) return id;
  }
  return spec.shotOrder?.[0] || null;
}

/** Heuristic "taste" checks — rules, not a model. Advisory only. */
export async function beautyReport(video, spec = {}, hashes = []) {
  const exe = findFfmpeg();
  const metrics = { luminance: null, contrast: null, saturation: null, variety: null, beatAlignment: null };
  const notes = [];
  if (exe && video && (await fileExists(video))) {
    try {
      const { stderr } = await run(exe, [
        '-v', 'info', '-i', video, '-vf', 'fps=1/2,signalstats,metadata=print', '-an', '-f', 'null', '-'
      ]);
      const read = key => [...stderr.matchAll(new RegExp('lavfi\\.signalstats\\.' + key + '=([0-9.]+)', 'g'))].map(m => Number(m[1]));
      const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
      const yavg = avg(read('YAVG')), ymin = avg(read('YMIN')), ymax = avg(read('YMAX')), sat = avg(read('SATAVG'));
      metrics.luminance = yavg == null ? null : Number(yavg.toFixed(2));
      metrics.contrast = ymin == null || ymax == null ? null : Number((ymax - ymin).toFixed(2));
      metrics.saturation = sat == null ? null : Number(sat.toFixed(2));
      if (metrics.luminance != null && metrics.luminance < 18) notes.push('整体偏暗：暗部几乎没有层次，建议抬高黑位或增加柔和补光。');
      if (metrics.luminance != null && metrics.luminance > 190) notes.push('整体过亮：高光容易溢出，建议压一档曝光。');
      if (metrics.contrast != null && metrics.contrast < 90) notes.push('对比度偏低：主体和背景分离不够，建议加强明暗关系或边缘光。');
      if (metrics.saturation != null && metrics.saturation < 20) notes.push('饱和度偏低：金色强调色不够突出，可局部提高而非全局提亮。');
    } catch (e) { notes.push('色彩统计失败：' + e.message); }
  }
  if (hashes.length > 4) {
    const variety = new Set(hashes).size / hashes.length;
    metrics.variety = Number(variety.toFixed(3));
    if (variety < 0.6) notes.push('画面变化度过低：镜头长时间静止，建议增加镜头运动或元素演进。');
  }
  const bpm = Number(spec.bpm || 100);
  const beat = 60 / bpm;
  const cuts = Object.values(spec.shots || {}).map(s => Number(s.start || 0)).filter(t => t > 0);
  if (cuts.length && beat > 0) {
    const offsets = cuts.map(t => Math.abs(t / beat - Math.round(t / beat)) * beat);
    const max = Math.max(...offsets);
    metrics.beatAlignment = Number((max * 1000).toFixed(1));
    if (max > beat * 0.18) notes.push(`有切点偏离节拍最多 ${(max * 1000).toFixed(0)}ms；用 score.align=\"bar\" 或调整分镜时间。`);
  }
  const penalties = notes.length;
  const score = Math.max(40, 100 - penalties * 12);
  return { score, metrics, notes, method: 'ffmpeg signalstats + frame-variety + beat-grid heuristics' };
}

export async function qaReport(id, { videoPath = null, revision = null, frameHashes: providedHashes = null, fast = false } = {}) {
  const meta = await getProject(id);
  const spec = meta.spec;
  const rev = revision || meta.revision;
  const video = videoPath || artifactPath(id, rev, 'out.mp4');
  const notVerified = ['未做全片连续观看（机器只检查采样帧与指标）', '未由人耳完整听完整音轨'];
  const base = {
    projectId: id, revision: rev, generatedAt: now(), video,
    blackFrames: [], freezeFrames: [], safeZoneViolations: [],
    lufs: null, truePeak: null, avSyncMs: null, determinism: null,
    notVerified, score: 0, status: 'pending'
  };
  if (!(await fileExists(video))) {
    return { ...base, status: 'no-video', score: 0, error: 'No MP4 at this revision; render first.' };
  }
  const info = await probe(video);
  const ranges = fast ? [] : await blackRanges(video);
  const hashes = providedHashes || (fast ? [] : await frameHashes(video));
  const fps = Number(String(info.fps || spec.fps || '30').split('/')[0]) || Number(spec.fps || 30);
  if (!fast) {
    try { base.beauty = await beautyReport(video, spec, hashes); }
    catch (e) { base.beauty = { score: null, notes: ['审美自检失败：' + e.message] }; }
  }

  // Ignore the intentional fade-in (first 0.5 s).
  base.blackFrames = ranges
    .filter(r => r.end > 0.5)
    .map(r => ({ t: Number(r.start.toFixed(3)), seconds: r.seconds, frame: Math.round(r.start * fps) }));

  const freeze = [];
  let runStart = 0;
  for (let i = 1; i <= hashes.length; i++) {
    if (i === hashes.length || hashes[i] !== hashes[runStart]) {
      const len = i - runStart;
      if (len > Math.max(2, Math.floor(fps * 0.5))) freeze.push({ startFrame: runStart, endFrame: i - 1, seconds: Number((len / fps).toFixed(2)) });
      runStart = i;
    }
  }
  base.freezeFrames = freeze;

  const ln = await loudness(video);
  if (ln) { base.lufs = Number(ln.input_i); base.truePeak = Number(ln.input_tp); }

  // Recipe-level safe zone check: our compiler places captions at (1 - inset%).
  const inset = Number.parseFloat(String(spec.constraints?.safeInset || '5%')) || 5;
  if (inset < 5) base.safeZoneViolations.push({ rule: 'safeInset', value: inset, message: 'safeInset below 5%; captions may leave title-safe area.' });
  if (spec.sceneMode === 'custom') notVerified.push('custom 模式：无法自动验证文字边界，需人工查看抽帧拼图');

  let det = null;
  if (!fast) {
    try { det = await checkDeterminism(id, Math.min(1.25, Number(spec.duration || 15) / 2)); } catch (e) { det = { ok: false, error: e.message }; }
  }
  base.determinism = det;
  base.videoInfo = info;
  base.frameCount = hashes.length || info.frames;

  const contact = artifactPath(id, rev, 'contact.png');
  try { await contactSheet(video, contact, info.duration || Number(spec.duration || 15)); base.contactSheet = contact; }
  catch (e) { log('contact sheet failed:', e.message); }

  let deductions = base.blackFrames.length * 20 + base.freezeFrames.length * 10 + base.safeZoneViolations.length * 10;
  if (det && !det.ok) deductions += 30;
  if (base.lufs != null && Math.abs(base.lufs + 14) > 4) deductions += 10;
  base.score = Math.max(0, 100 - deductions);
  base.status = base.score >= 80 ? 'pass' : 'needs-revision';
  base.suggestions = [];
  if (base.blackFrames.length) base.suggestions.push(`第 ${base.blackFrames[0].t}s 附近出现黑帧，检查 shader 中负数开幂 / NaN。`);
  if (base.freezeFrames.length) base.suggestions.push(`发现 ${base.freezeFrames.length} 段冻结帧，检查 renderAt(t) 是否真的只依赖 t。`);
  if (base.beauty?.notes?.length) base.suggestions.push(...base.beauty.notes.slice(0, 3));
  if (det && !det.ok) base.suggestions.push('同一 t 两次渲染不一致：删掉 Date.now / Math.random / requestAnimationFrame，改用带种子 PRNG。');
  if (base.suggestions.length === 0) base.suggestions.push('机器检查未发现明显问题；请人工完整观看并听一遍。');

  await saveQa(id, rev, base);
  return base;
}

export async function qaDiff(id, a, b) {
  const qaA = a ? await readQa(id, a) : null;
  const qaB = b ? await readQa(id, b) : null;
  if (!qaA || !qaB) throw Object.assign(new Error('Both revisions need a QA report before diff'), { code: 'QA_MISSING' });
  const ha = qaA.frameHashes || [];
  const hb = qaB.frameHashes || [];
  const n = Math.min(ha.length, hb.length);
  let changed = 0;
  const changedShots = new Set();
  const { spec } = await getProject(id);
  const fps = Number(spec.fps || 30);
  for (let i = 0; i < n; i++) {
    if (ha[i] !== hb[i]) {
      changed++;
      const shot = shotForTime(spec, i / fps);
      if (shot) changedShots.add(shot);
    }
  }
  return {
    a, b, commonFrames: n, changedFrames: changed,
    changedPercent: n ? Number((100 * changed / n).toFixed(2)) : null,
    changedShots: [...changedShots],
    note: 'Frame-level comparison from render hashes. 0 changed frames means the edit did not affect pixels.'
  };
}

export async function attachFrameHashes(id, revision, hashes) {
  const qa = await readQa(id, revision);
  if (!qa) return null;
  qa.frameHashes = hashes;
  await saveQa(id, revision, qa);
  return qa;
}
