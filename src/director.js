import path from 'node:path';
import fsp from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { getProject, artifactPath, projectDir, readQa, writeProjectFile } from './store.js';
import { normalizeBrandKey } from './brand.js';
import { config, log } from './config.js';
import { fileExists, now } from './util.js';

const exec = promisify(execFile);
const RUBRIC = new URL('../vendor/director-skills/rubric.md', import.meta.url);
const TELLS = new URL('../vendor/director-skills/ai-tells.md', import.meta.url);
const BENCHMARKS = new URL('../vendor/director-skills/benchmarks.md', import.meta.url);

export async function readRubric() { return fsp.readFile(RUBRIC, 'utf8'); }
export async function readTells() { return fsp.readFile(TELLS, 'utf8'); }
export async function readBenchmarks() { return fsp.readFile(BENCHMARKS, 'utf8'); }

const BENCHMARK_DIALS = {
  'cinematic-fintech-launch': { clock: 'music grid', continuity: 'chaptered', register: 'clean/premium', shotLengths: '3–6 s', text: 'type-as-hero, promise+CTA by 3 s', accent: 'gold = verifiable trust', sound: 'silence before payoff, impact on payoff' },
  'apple-precision': { clock: 'reads', continuity: 'one-shape morph', register: 'clean', shotLengths: '4–8 s', text: 'sparse, one line per read', accent: 'product colour', sound: 'minimal bed + real UI ticks' },
  'brand-documentary': { clock: 'reads + light bed', continuity: 'journey', register: 'editorial', shotLengths: '5–9 s', text: 'in-world captions', accent: 'evidence colour', sound: 'ambient bed ducked under narration' },
  'editorial-explainer': { clock: 'voice / reads', continuity: 'morph chain', register: 'editorial', shotLengths: '5–8 s', text: 'name the standard term verbatim', accent: 'finding colour', sound: 'payoff hit in the pause before the line' },
  'social-vertical': { clock: 'music grid', continuity: 'cut-on-beat', register: 'kinetic', shotLengths: '1.5–3.5 s', text: '360 px legible, strict safe area', accent: 'one high-contrast accent', sound: 'hits on beats, silence half the cuts' },
  'kinetic-type': { clock: 'music grid', continuity: 'cut-on-beat / morph', register: 'kinetic', shotLengths: '1–3 s', text: 'type is the hero', accent: 'at most two colours', sound: 'percussive, tied to glyph landings' }
};

export function benchmarkDials(name) {
  if (!name) return null;
  const key = String(name).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-');
  if (BENCHMARK_DIALS[key]) return { name: key, ...BENCHMARK_DIALS[key] };
  const found = Object.entries(BENCHMARK_DIALS).find(([k]) => key.includes(k) || k.includes(key));
  return found ? { name: found[0], ...found[1] } : null;
}

export function reviewDir(id, revision) { return path.join(projectDir(id), 'reviews', revision); }

async function runFfmpeg(exe, args) {
  try { await exec(exe, args, { maxBuffer: 16 * 1024 * 1024 }); return true; }
  catch (e) { log('director ffmpeg failed:', e.message); return false; }
}

function frameNumber(t, fps) { return Math.max(0, Math.round(Number(t) * Number(fps || 30))); }

/** Produce the evidence an independent critic needs. No model is called here. */
export async function buildEvidence(projectId, revision = null) {
  const meta = await getProject(projectId);
  const rev = revision || meta.revision;
  const spec = meta.spec || {};
  const { findFfmpeg } = await import('./config.js');
  const exe = findFfmpeg();
  if (!exe) throw Object.assign(new Error('ffmpeg not found'), { code: 'NO_FFMPEG' });
  const video = artifactPath(projectId, rev, 'out.mp4');
  if (!(await fileExists(video))) throw Object.assign(new Error('No out.mp4 at this revision; render first'), { code: 'NO_VIDEO' });

  const dir = reviewDir(projectId, rev);
  await fsp.mkdir(dir, { recursive: true });
  const files = [];
  const fps = Number(spec.fps || 30);
  const duration = Number(spec.duration || 30);
  const qa = await readQa(projectId, rev);

  // 1. Hook sheet: first 3 seconds, 3 fps, 3x3 tiles.
  const hook = path.join(dir, 'hook.jpg');
  await runFfmpeg(exe, ['-y', '-v', 'error', '-i', video,
    '-vf', `select='between(t,0,3)',fps=3,scale=480:270,tile=3x3`, '-frames:v', '1', hook]);
  files.push({ name: 'hook.jpg', purpose: 'Muted first-3s test: can you say what it is and what to do?' });

  // 2. Beat sheet: one frame 0.3 s after each shot start.
  const shots = spec.shotOrder?.length
    ? spec.shotOrder.map(id => ({ id, ...(spec.shots?.[id] || {}) }))
    : Object.entries(spec.shots || {}).map(([id, s]) => ({ id, ...s }));
  const beats = path.join(dir, 'beats.jpg');
  if (shots.length) {
    const sel = shots.map(s => `eq(n\\,${frameNumber(Number(s.start || 0) + 0.6, fps)})`).join('+');
    const cols = Math.min(3, shots.length), rows = Math.ceil(shots.length / cols);
    await runFfmpeg(exe, ['-y', '-v', 'error', '-i', video,
      '-vf', `select='${sel}',scale=480:270,tile=${cols}x${rows}`, '-frames:v', '1', beats]);
    files.push({ name: 'beats.jpg', purpose: `One settled frame per beat (${shots.length} shots), 0.6 s after each cut.` });
  }

  // 3. Phone sheet: 1 fps at 360 px wide.
  const phone = path.join(dir, 'phone.jpg');
  await runFfmpeg(exe, ['-y', '-v', 'error', '-i', video,
    '-vf', 'fps=1,scale=360:-2,tile=5x4', '-frames:v', '1', phone]);
  files.push({ name: 'phone.jpg', purpose: '360 px wide legibility test.' });

  // 4. Transition strips: 6 frames around every cut.
  const strips = [];
  for (const s of shots.slice(1)) {
    const t = Number(s.start || 0);
    const a = Math.max(0, t - 0.25), b = Math.min(duration, t + 0.35);
    const out = path.join(dir, `strip_${String(t).replace('.', '_')}.jpg`);
    await runFfmpeg(exe, ['-y', '-v', 'error', '-i', video,
      '-vf', `select='between(t,${a.toFixed(3)},${b.toFixed(3)})',fps=10,scale=320:180,tile=6x1`,
      '-frames:v', '1', out]);
    if (await fileExists(out)) strips.push({ name: path.basename(out), t, purpose: 'Transition strip around the cut.' });
  }
  files.push(...strips);

  // 5. Waveform.
  const waveform = path.join(dir, 'waveform.png');
  const audio = artifactPath(projectId, rev, 'audio.wav');
  const audioSource = await fileExists(audio) ? audio : video;
  await runFfmpeg(exe, ['-y', '-v', 'error', '-i', audioSource,
    '-filter_complex', 'showwavespic=s=1200x240:colors=0xFFB256', '-frames:v', '1', waveform]);
  files.push({ name: 'waveform.png', purpose: 'Sound envelope: hits, silences, payoff loudness position.' });

  // 6. Machine evidence + brief.
  const evidence = {
    projectId, revision: rev, generatedAt: now(),
    video, duration, fps, aspect: spec.aspect, resolution: spec.resolution,
    qa: qa ? {
      status: qa.status, score: qa.score, lufs: qa.lufs, truePeak: qa.truePeak,
      blackFrames: qa.blackFrames?.length || 0, freezeFrames: qa.freezeFrames?.length || 0,
      safeZoneViolations: qa.safeZoneViolations?.length || 0, determinism: qa.determinism?.ok,
      beauty: qa.beauty || null
    } : null,
    shots, look: spec.look || null, score: spec.score || null,
    facts: spec.facts || null, plan: spec.plan || null,
    note: 'QA numbers are measured. Axes in the critic verdict are interpreted unless marked MEASURED.'
  };
  await fsp.writeFile(path.join(dir, 'evidence.json'), JSON.stringify(evidence, null, 2), 'utf8');
  files.push({ name: 'evidence.json', purpose: 'Measured numbers; never mark an interpretation as MEASURED.' });

  const brief = [
    `# ${spec.title || projectId}`,
    '',
    `Revision: ${rev}`,
    `Brief: ${spec.brief || '(none)'}`,
    '',
    '## Shots',
    ...shots.map(s => `- ${s.id} ${s.start}-${s.end}s — ${s.text || s.caption || ''}`),
    '',
    '## Facts',
    ...(Array.isArray(spec.facts) ? spec.facts.map(f => `- ${typeof f === 'string' ? f : JSON.stringify(f)}`) : ['(No explicit FACTS list; treat every on-screen number as unverified.)']),
    '',
    '## Plan / checks',
    ...(spec.plan ? [
      `- selected structure: ${spec.plan.selected || ''}`,
      `- benchmark: ${spec.plan.benchmark?.id || ''}`,
      `- methods: ${(spec.plan.methods || []).map(m => m.id).join(', ')}`,
      `- required checks: ${(spec.plan.checks || []).join(', ')}`
    ] : ['(No approved plan bound to this revision.)']),
    '',
    '## Look / Score',
    `- look: ${spec.look ? JSON.stringify(spec.look) : '(none)'}`,
    `- score: ${spec.score ? `${spec.score.bpm || 100} BPM, ${spec.score.sections?.length || 0} sections` : '(none)'}`
  ].join('\n');
  await fsp.writeFile(path.join(dir, 'brief.md'), brief, 'utf8');
  files.push({ name: 'brief.md', purpose: 'Brief, shot list, facts and direction for the critic.' });

  return { projectId, revision: rev, dir, files, evidence };
}

export const VERDICT_TEMPLATE = {
  revision: '',
  verdict: 'one-more-pass',
  blocked: false,
  messageFromFrames: '',
  intendedMessage: '',
  axes: {
    hook: null, clarity: null, readability: null, motion: null, rhythm: null,
    composition: null, continuity: null, truth: null, sound: null
  },
  findings: [],
  weakestShot: '',
  ship: false,
  note: 'Score each axis 1-10 with evidence. Ship bar: every axis >= 8 and no P0.'
};

export async function saveVerdict(projectId, revision, verdict) {
  const meta = await getProject(projectId);
  const rev = revision || verdict?.revision || meta.revision;
  const dir = reviewDir(projectId, rev);
  await fsp.mkdir(dir, { recursive: true });
  const payload = { ...verdict, revision: rev, reviewedAt: verdict.reviewedAt || now() };
  await fsp.writeFile(path.join(dir, 'verdict.json'), JSON.stringify(payload, null, 2), 'utf8');
  return { projectId, revision: rev, path: path.join(dir, 'verdict.json'), verdict: payload };
}

export async function loadVerdict(projectId, revision = null) {
  const meta = await getProject(projectId);
  const rev = revision || meta.revision;
  const p = path.join(reviewDir(projectId, rev), 'verdict.json');
  if (!(await fileExists(p))) return null;
  return JSON.parse(await fsp.readFile(p, 'utf8'));
}

/* ---------- Phase B: taste profile, fix cards, scope diff ---------- */

const TASTE_FILE = path.join(config.workspace, '_tasteProfiles.json');

async function readTastes() {
  try { return JSON.parse(await fsp.readFile(TASTE_FILE, 'utf8')); }
  catch { return {}; }
}
async function writeTastes(all) {
  await fsp.mkdir(config.workspace, { recursive: true });
  await fsp.writeFile(TASTE_FILE, JSON.stringify(all, null, 2), 'utf8');
}

export async function saveTaste({ scope = 'project', projectId, key, preserve = [], avoid = [], benchmark = '', accent = '', banned = [], notes = '' }) {
  const taste = { preserve, avoid, benchmark, accent, banned, notes, updatedAt: now() };
  if (scope === 'project') {
    if (!projectId) throw Object.assign(new Error('projectId required for project taste'), { code: 'PROJECT_REQUIRED' });
    const p = await writeProjectFile(projectId, 'director/taste.json', JSON.stringify(taste, null, 2), 'utf8');
    return { scope, path: p, taste };
  }
  const k = normalizeBrandKey(key || projectId);
  if (!k) throw Object.assign(new Error('brand key required'), { code: 'TASTE_KEY_REQUIRED' });
  const all = await readTastes();
  all[k] = { key: k, ...taste };
  await writeTastes(all);
  return { scope: 'brand', key: k, path: TASTE_FILE, taste: all[k] };
}

export async function loadTaste({ scope = 'project', projectId, key } = {}) {
  if (scope === 'project') {
    if (!projectId) return null;
    const p = path.join(projectDir(projectId), 'director', 'taste.json');
    if (!(await fileExists(p))) return null;
    return JSON.parse(await fsp.readFile(p, 'utf8'));
  }
  const k = normalizeBrandKey(key);
  if (!k) return null;
  return (await readTastes())[k] || null;
}

export async function listTastes() {
  const all = await readTastes();
  return Object.entries(all).map(([key, v]) => ({ key, benchmark: v.benchmark || '', updatedAt: v.updatedAt }));
}

export async function resolveTaste(projectId, spec = {}) {
  const project = await loadTaste({ scope: 'project', projectId });
  const brandKey = spec.brand?.key || normalizeBrandKey(spec.references?.[0]?.url || '');
  const brand = brandKey ? await loadTaste({ scope: 'brand', key: brandKey }) : null;
  const merged = {
    preserve: [...(project?.preserve || []), ...(brand?.preserve || [])],
    avoid: [...(project?.avoid || []), ...(brand?.avoid || [])],
    benchmark: project?.benchmark || brand?.benchmark || '',
    benchmarkDials: benchmarkDials(project?.benchmark || brand?.benchmark),
    accent: project?.accent || brand?.accent || '',
    banned: [...(project?.banned || []), ...(brand?.banned || [])],
    notes: [project?.notes, brand?.notes].filter(Boolean).join(' | ')
  };
  return { project, brand, brandKey, merged };
}

const SHORTCUTS = {
  hook: '不要靠更慢的 logo 动画或纯淡入填补前三秒；不要把 CTA 挪到片尾才出现。',
  clarity: '不要加一行解释性字幕来替代画面；不要同时抛两个主张。',
  readability: '不要只放大字号或加发光来“解决”可读性；不要缩短 holding。',
  motion: '不要给所有元素同一条缓动曲线；不要加弹跳代替重量。',
  rhythm: '不要靠加快剪辑来制造节奏；不要在观众读完前切走。',
  composition: '不要靠加粒子/光晕制造“华丽”；不要把主体缩小放到空背景里。',
  continuity: '不要用通用转场掩盖镜头间没有关系；不要相邻镜头重复同一个运镜。',
  truth: '不要用更肯定的措辞替代来源；不要伪造 UI 或数字。',
  sound: '不要给每个切点都加 whoosh；不要用更响来替代 payoff 前的静音。'
};
const OWNER = {
  hook: 'director', clarity: 'director', readability: 'video-editor', motion: 'video-editor',
  rhythm: 'video-editor', composition: 'editor', continuity: 'director',
  truth: 'script-writer', sound: 'sound-designer'
};

function shotForTime(spec, t) {
  for (const [id, s] of Object.entries(spec.shots || {})) {
    if (t >= Number(s.start ?? 0) && t < Number(s.end ?? 0)) return { id, ...s };
  }
  return null;
}

export function makeFixPlan(verdict, spec = {}, { maxChanges = 3, taste = null } = {}) {
  const findings = [...(verdict?.findings || [])].sort((a, b) => {
    const order = { P0: 0, P1: 1, P2: 2 };
    return (order[a.severity] ?? 9) - (order[b.severity] ?? 9);
  });
  const duration = Number(spec.duration || 30);
  const cards = findings.slice(0, maxChanges).map((f, i) => {
    const t = Number(f.t || 0);
    const exactCut = Object.values(spec.shots || {}).some(s => Math.abs(Number(s.start || 0) - t) < 0.02);
    const shot = shotForTime(spec, t);
    const starts = Object.values(spec.shots || {}).map(s => Number(s.start || 0)).filter(x => x < t).sort((a, b) => b - a);
    const start = exactCut && starts.length ? starts[0] : shot ? Number(shot.start || 0) : Math.max(0, t - 1.5);
    const end = shot ? Math.min(duration, Number(shot.end || duration)) : Math.min(duration, t + 1.5);
    const preserved = taste?.preserve?.length ? taste.preserve : [];
    return {
      id: `FIX-${String(i + 1).padStart(2, '0')}`,
      severity: f.severity || 'P2',
      axis: f.axis || 'composition',
      shotId: shot?.id || null,
      symptom: f.evidence || '',
      mechanism: f.mechanism || '',
      observableTarget: f.fix || '',
      scope: { start: Number(start.toFixed(3)), end: Number(end.toFixed(3)) },
      mustNotChange: [
        '范围外的所有帧必须像素一致',
        '已批准的 logo / 官方素材 / 品牌配色',
        ...preserved
      ],
      shortcutsToAvoid: SHORTCUTS[f.axis] || '不要用表面效果替代结构修改。',
      ownerRole: OWNER[f.axis] || 'video-editor',
      validation: `重渲后用 qa.diff 对比该 revision，范围外 changedFrames 必须为 0；再用 preview.stills 看 ${start.toFixed(1)}–${end.toFixed(1)}s。`,
      status: 'planned'
    };
  });
  return {
    projectId: verdict?.projectId || null,
    revision: verdict?.revision || null,
    verdict: verdict?.verdict || null,
    maxChanges,
    cards,
    deferred: findings.slice(maxChanges).map(f => ({ severity: f.severity, t: f.t, axis: f.axis, evidence: f.evidence })),
    note: 'One change per card. Fix at most three per round, then re-render and verify with director.scope_diff.'
  };
}

export async function saveFixPlan(projectId, revision, plan) {
  const meta = await getProject(projectId);
  const rev = revision || meta.revision;
  const dir = reviewDir(projectId, rev);
  await fsp.mkdir(dir, { recursive: true });
  const payload = { ...plan, projectId, revision: rev, createdAt: now() };
  await fsp.writeFile(path.join(dir, 'fixplan.json'), JSON.stringify(payload, null, 2), 'utf8');
  return { projectId, revision: rev, path: path.join(dir, 'fixplan.json'), plan: payload };
}

export async function loadFixPlan(projectId, revision = null) {
  const meta = await getProject(projectId);
  const rev = revision || meta.revision;
  const p = path.join(reviewDir(projectId, rev), 'fixplan.json');
  if (!(await fileExists(p))) return null;
  return JSON.parse(await fsp.readFile(p, 'utf8'));
}

export async function scopeDiff(projectId, a, b, scopes) {
  const qaA = await readQa(projectId, a), qaB = await readQa(projectId, b);
  if (!qaA?.frameHashes?.length || !qaB?.frameHashes?.length) {
    throw Object.assign(new Error('Both revisions need frame hashes (qa.report after render)'), { code: 'HASHES_MISSING' });
  }
  const meta = await getProject(projectId);
  const fps = Number(meta.spec?.fps || 30);
  const n = Math.min(qaA.frameHashes.length, qaB.frameHashes.length);
  const changed = [];
  for (let i = 0; i < n; i++) if (qaA.frameHashes[i] !== qaB.frameHashes[i]) changed.push(i);
  const inScope = (scopes || []).map(s => {
    const from = Number(s.start ?? 0), to = Number(s.end ?? 0);
    const frames = changed.filter(i => { const t = i / fps; return t >= from && t <= to; });
    return { start: from, end: to, changedFrames: frames.length, times: frames.slice(0, 12).map(i => Number((i / fps).toFixed(3))) };
  });
  const inSet = new Set();
  for (const s of scopes || []) for (const i of changed) { const t = i / fps; if (t >= Number(s.start ?? 0) && t <= Number(s.end ?? 0)) inSet.add(i); }
  const outside = changed.length - inSet.size;
  return {
    a, b, fps, comparedFrames: n, changedFrames: changed.length,
    inScope: inSet.size, outsideScope: outside,
    pass: outside === 0,
    perCard: inScope,
    note: 'Compares frame hashes before encoding. Encoder differences on both sides of a cut are therefore excluded.'
  };
}

/* ---------- Phase C: A/B head-to-head ---------- */

export function comparisonDir(projectId, a, b) {
  return path.join(projectDir(projectId), 'reviews', `compare_${a}_vs_${b}`);
}

export async function buildComparison(projectId, a, b) {
  const meta = await getProject(projectId);
  for (const rev of [a, b]) {
    const rel = `reviews/${rev}/evidence.json`;
    if (!(await fileExists(path.join(projectDir(projectId), rel)))) await buildEvidence(projectId, rev);
  }
  const { findFfmpeg } = await import('./config.js');
  const exe = findFfmpeg();
  if (!exe) throw Object.assign(new Error('ffmpeg not found'), { code: 'NO_FFMPEG' });
  const dir = comparisonDir(projectId, a, b);
  await fsp.mkdir(dir, { recursive: true });
  const files = [];
  for (const sheet of ['hook.jpg', 'beats.jpg', 'phone.jpg']) {
    const pa = path.join(projectDir(projectId), 'reviews', a, sheet);
    const pb = path.join(projectDir(projectId), 'reviews', b, sheet);
    if (!(await fileExists(pa)) || !(await fileExists(pb))) continue;
    const out = path.join(dir, `side_${sheet}`);
    await runFfmpeg(exe, ['-y', '-v', 'error', '-i', pa, '-i', pb,
      '-filter_complex', `[0:v]scale=640:-2[a];[1:v]scale=640:-2[b];[a][b]hstack=inputs=2`,
      '-frames:v', '1', out]);
    if (await fileExists(out)) files.push({ name: path.basename(out), purpose: `${a} (left) vs ${b} (right)` });
  }
  const qaA = await readQa(projectId, a), qaB = await readQa(projectId, b);
  const summary = {
    a: { revision: a, status: qaA?.status, score: qaA?.score, lufs: qaA?.lufs, beauty: qaA?.beauty?.score },
    b: { revision: b, status: qaB?.status, score: qaB?.score, lufs: qaB?.lufs, beauty: qaB?.beauty?.score },
    verdictA: await loadVerdict(projectId, a), verdictB: await loadVerdict(projectId, b)
  };
  await fsp.writeFile(path.join(dir, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8');
  files.push({ name: 'summary.json', purpose: 'Machine QA and any existing director verdicts for both revisions.' });
  const brief = [
    `# Director A/B: ${a} vs ${b}`,
    '',
    'You are comparing two revisions of the same film in a FRESH context. Default: neither wins.',
    'In every side-by-side sheet, LEFT is ' + a + ' and RIGHT is ' + b + '.',
    '',
    '1. From the sheets alone, state which one communicates the promise faster and more clearly.',
    '2. Score both on the nine axes with frame/timecode evidence. Do not average away a P0.',
    '3. Name the winner, the trade-offs, and what the loser did better.',
    '4. If neither is clearly better, say so. Do not invent a winner.',
    '5. Only the winner may enter the fix loop. The owner makes the final call.',
    '',
    `Machine summary: ${JSON.stringify({ a: summary.a, b: summary.b }, null, 2)}`
  ].join('\n');
  await fsp.writeFile(path.join(dir, 'brief.md'), brief, 'utf8');
  files.push({ name: 'brief.md', purpose: 'Head-to-head critic brief.' });
  return { projectId, a, b, dir, files, summary, brief, rubric: await readRubric(), aiTells: await readTells() };
}

export async function saveComparisonResult(projectId, a, b, result) {
  const dir = comparisonDir(projectId, a, b);
  await fsp.mkdir(dir, { recursive: true });
  const payload = { projectId, a, b, ...result, comparedAt: now() };
  await fsp.writeFile(path.join(dir, 'result.json'), JSON.stringify(payload, null, 2), 'utf8');
  return { projectId, a, b, path: path.join(dir, 'result.json'), result: payload };
}

export async function loadComparisonResult(projectId, a, b) {
  const p = path.join(comparisonDir(projectId, a, b), 'result.json');
  if (!(await fileExists(p))) return null;
  return JSON.parse(await fsp.readFile(p, 'utf8'));
}

export async function listComparisons(projectId) {
  const root = path.join(projectDir(projectId), 'reviews');
  let names = [];
  try { names = await fsp.readdir(root); } catch { return []; }
  const out = [];
  for (const name of names.filter(n => n.startsWith('compare_'))) {
    const m = /^compare_(.+)_vs_(.+)$/.exec(name);
    if (!m) continue;
    const result = await loadComparisonResult(projectId, m[1], m[2]);
    out.push({ a: m[1], b: m[2], dir: `reviews/${name}`, winner: result?.winner || null, result });
  }
  return out;
}
