/**
 * Workflow layer (P2).
 *
 * A workflow is a deterministic DAG/sequence of existing CodeVideo tools.
 * The agent supplies intent and inputs; the server runs the mechanical steps,
 * pauses at human gates and persists job state to disk. Nothing here calls a
 * video/image model.
 */
import path from 'node:path';
import fsp from 'node:fs/promises';
import { config, log } from './config.js';
import {
  createProject, getProject, saveSpec, nextRevision, advanceStage,
  writeProjectFile, artifactPath, appendDecision
} from './store.js';
import { setPath, getPath, now, makeId } from './util.js';
import { styleRead } from './styles.js';
import { compileScene } from './compiler.js';
import { loadProjectFont } from './fonts.js';
import { validateScene } from './validator.js';
import { renderStills, makeContactSheet, jobs } from './renderer.js';
import { qaReport, attachFrameHashes } from './qa.js';
import { applyMethod } from './methods.js';
import { buildEvidence } from './director.js';

const LIB_FILE = path.join(config.workspace, '_workflowLibrary.json');
const JOB_DIR = path.join(config.workspace, '_workflowJobs');

const TEMPLATES = [
  {
    id: 'product-launch-v2', name: '产品发布片', description: '钩子 → 事实 → 灰盒 → Look → 配乐 → 渲染 → QA → 导演证据',
    inputs: ['title', 'brief', 'duration', 'cta', 'facts', 'profile'],
    steps: [
      { id: 'hook', tool: 'method.apply', methodId: 'hook-3s', args: { hookText: '${title}', cta: '${cta}' } },
      { id: 'facts', tool: 'method.apply', methodId: 'facts-trace', args: { facts: '${facts}' } },
      { id: 'graybox', tool: 'method.apply', methodId: 'graybox-stills', args: {} },
      { id: 'look', tool: 'method.apply', methodId: 'look-apply', args: { preset: 'gold' } },
      { id: 'score', tool: 'method.apply', methodId: 'score-arc', args: { shape: 'build-resolve' } },
      { id: 'scene', tool: 'scene.build', args: { mode: 'template' } },
      { id: 'render', tool: 'render.start', args: { profile: '${profile}' } },
      { id: 'qa', tool: 'qa.report', args: {} },
      { id: 'evidence', tool: 'director.evidence', args: {} },
      { id: 'gate', tool: 'human.gate', label: '人工审阅 / 导演裁决 / 批准导出' }
    ]
  },
  {
    id: 'explainer-v2', name: '讲解片', description: '一句话主张 → 三结构 → 事实溯源 → 渲染 → QA',
    inputs: ['title', 'brief', 'duration', 'idea', 'profile'],
    steps: [
      { id: 'idea', tool: 'method.apply', methodId: 'one-idea-turn-payoff', args: { idea: '${idea}' } },
      { id: 'structures', tool: 'method.apply', methodId: 'three-structures', args: {} },
      { id: 'facts', tool: 'method.apply', methodId: 'facts-trace', args: { facts: '${facts}' } },
      { id: 'look', tool: 'method.apply', methodId: 'look-apply', args: { preset: 'clean' } },
      { id: 'scene', tool: 'scene.build', args: { mode: 'template' } },
      { id: 'render', tool: 'render.start', args: { profile: '${profile}' } },
      { id: 'qa', tool: 'qa.report', args: {} },
      { id: 'evidence', tool: 'director.evidence', args: {} },
      { id: 'gate', tool: 'human.gate', label: '人工审阅' }
    ]
  },
  {
    id: 'social-cutdown-v2', name: '社媒竖版切条', description: '承接切 → 多版本 → 9:16 重编译 → 渲染 → QA',
    inputs: ['title', 'brief', 'duration', 'profile'],
    steps: [
      { id: 'aspect', tool: 'spec.set', path: 'aspect', value: '9:16', args: {} },
      { id: 'match', tool: 'method.apply', methodId: 'match-cut-ring', args: { window: 0.5 } },
      { id: 'variants', tool: 'method.apply', methodId: 'variant-export', args: { variants: ['9:16', '1:1'] } },
      { id: 'look', tool: 'method.apply', methodId: 'look-apply', args: { preset: 'cinematic' } },
      { id: 'scene', tool: 'scene.build', args: { mode: 'template' } },
      { id: 'render', tool: 'render.start', args: { profile: '${profile}' } },
      { id: 'qa', tool: 'qa.report', args: {} },
      { id: 'evidence', tool: 'director.evidence', args: {} },
      { id: 'gate', tool: 'human.gate', label: '竖版安全区人工复核' }
    ]
  }
];

function interpolate(value, ctx) {
  if (typeof value === 'string') {
    const exact = value.match(/^\$\{([^}]+)\}$/);
    if (exact) {
      const raw = ctx[exact[1]];
      return raw === undefined || raw === null ? '' : raw;
    }
    return value.replace(/\$\{([^}]+)\}/g, (_, key) => {
      const v = ctx[key];
      return v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    });
  }
  if (Array.isArray(value)) return value.map(v => interpolate(v, ctx));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = interpolate(v, ctx);
    return out;
  }
  return value;
}

async function readLib() {
  try { return JSON.parse(await fsp.readFile(LIB_FILE, 'utf8')); }
  catch { return { version: 1, workflows: {} }; }
}
async function writeLib(lib) {
  await fsp.mkdir(config.workspace, { recursive: true });
  await fsp.writeFile(LIB_FILE, JSON.stringify(lib, null, 2), 'utf8');
}

export async function listWorkflows() {
  const lib = await readLib();
  const published = Object.values(lib.workflows || {}).map(w => ({ ...w, published: true }));
  return [...TEMPLATES.map(t => ({ ...t, published: false })), ...published];
}

export async function readWorkflow(id) {
  const all = await listWorkflows();
  const found = all.find(w => w.id === id);
  if (!found) throw Object.assign(new Error('Workflow not found: ' + id), { code: 'WORKFLOW_NOT_FOUND' });
  return found;
}

export async function createWorkflow({ name, description = '', steps, id = null, publish = false }) {
  if (!Array.isArray(steps) || !steps.length) throw Object.assign(new Error('steps required'), { code: 'STEPS_REQUIRED' });
  const wf = {
    id: id || 'wf_' + makeId('').replace(/^_/, ''),
    name: name || 'Untitled workflow', description,
    inputs: [...new Set(steps.flatMap(s => Object.keys(s.args || {}).flatMap(k => {
      const m = String(s.args[k]).match(/\$\{([^}]+)\}/g) || [];
      return m.map(x => x.slice(2, -1));
    })))],
    steps, published: !!publish, createdAt: now()
  };
  if (publish) {
    const lib = await readLib();
    lib.workflows[wf.id] = wf;
    await writeLib(lib);
  }
  return wf;
}

export async function publishWorkflow(id) {
  const wf = await readWorkflow(id);
  const lib = await readLib();
  lib.workflows[wf.id] = { ...wf, published: true, publishedAt: now() };
  await writeLib(lib);
  return lib.workflows[wf.id];
}

async function saveJob(job) {
  await fsp.mkdir(JOB_DIR, { recursive: true });
  await fsp.writeFile(path.join(JOB_DIR, job.jobId + '.json'), JSON.stringify(job, null, 2), 'utf8');
}

export async function loadJob(jobId) {
  const p = path.join(JOB_DIR, jobId + '.json');
  if (!(await fsp.readFile(p, 'utf8').catch(() => null))) return null;
  return JSON.parse(await fsp.readFile(p, 'utf8'));
}

async function listJobs() {
  await fsp.mkdir(JOB_DIR, { recursive: true });
  const names = await fsp.readdir(JOB_DIR);
  const out = [];
  for (const n of names.filter(n => n.endsWith('.json'))) {
    try { out.push(JSON.parse(await fsp.readFile(path.join(JOB_DIR, n), 'utf8'))); } catch { /* skip */ }
  }
  return out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

async function setSpecValue(projectId, p, value, note) {
  const meta = await getProject(projectId);
  const spec = JSON.parse(JSON.stringify(meta.spec || {}));
  setPath(spec, p, value);
  await saveSpec(projectId, spec, note);
  return nextRevision(projectId, note);
}

async function waitForRender(jobId) {
  for (let i = 0; i < 1200; i++) {
    const j = jobs.status(jobId);
    if (j.status === 'done' || j.status === 'failed') return j;
    await new Promise(r => setTimeout(r, 1000));
  }
  throw new Error('render job timeout');
}

async function executeStep(step, job, ctx) {
  const args = interpolate(step.args || {}, ctx);
  switch (step.tool) {
    case 'method.apply':
      return applyMethod(ctx.projectId, step.methodId, args);
    case 'spec.set':
      return { revision: await setSpecValue(ctx.projectId, step.path, interpolate(step.value, ctx), `workflow spec.set ${step.path}`) };
    case 'look.set': {
      const spec = JSON.parse(JSON.stringify((await getProject(ctx.projectId)).spec || {}));
      spec.look = args.value || args;
      await saveSpec(ctx.projectId, spec, 'workflow look.set');
      return { revision: await nextRevision(ctx.projectId, 'workflow look.set') };
    }
    case 'score.set': {
      const spec = JSON.parse(JSON.stringify((await getProject(ctx.projectId)).spec || {}));
      spec.score = args.value || args;
      await saveSpec(ctx.projectId, spec, 'workflow score.set');
      return { revision: await nextRevision(ctx.projectId, 'workflow score.set') };
    }
    case 'scene.build': {
      const meta = await getProject(ctx.projectId);
      const spec = meta.spec;
      const mode = args.mode || 'template';
      let source;
      if (mode === 'custom') {
        if (!args.code) throw Object.assign(new Error('custom workflow requires code'), { code: 'CODE_REQUIRED' });
        source = args.code; spec.sceneMode = 'custom';
      } else {
        let style = null;
        if (spec.styleIds?.[0]) { try { style = await styleRead(spec.styleIds[0]); } catch { /* optional */ } }
        const font = await loadProjectFont(ctx.projectId);
        source = compileScene(spec, { style, font, width: spec.aspect === '9:16' ? 1080 : 1920, height: spec.aspect === '9:16' ? 1920 : 1080 });
        spec.sceneMode = 'template';
      }
      await writeProjectFile(ctx.projectId, 'scene/index.html', source);
      await saveSpec(ctx.projectId, spec, `workflow scene.build(${mode})`);
      const validation = await validateScene(ctx.projectId);
      if (!validation.ok) throw Object.assign(new Error('scene validation failed: ' + validation.errors.map(e => e.message).join('; ')), { code: 'SCENE_INVALID' });
      await advanceStage(ctx.projectId, 'built');
      const d = Number(spec.duration || 15);
      const stills = await renderStills(ctx.projectId, [d * 0.15, d * 0.5, d * 0.85], { width: 640, height: Math.round(640 * 9 / 16), save: true });
      await makeContactSheet(ctx.projectId, stills.map(s => s.path), artifactPath(ctx.projectId, meta.revision, 'contact.png'));
      await advanceStage(ctx.projectId, 'previewed');
      return { mode, validation: { ok: true, warnings: validation.warnings }, previewPaths: stills.map(s => s.path) };
    }
    case 'render.start': {
      const rev = await nextRevision(ctx.projectId, 'workflow render');
      const profile = args.profile && typeof args.profile === 'object' ? args.profile : { fps: 30, resolution: '720p' };
      const jobId = jobs.start({ id: ctx.projectId, revision: rev, profile });
      await advanceStage(ctx.projectId, 'rendering');
      const result = await waitForRender(jobId);
      if (result.status !== 'done') throw new Error('render failed: ' + JSON.stringify(result.error));
      await advanceStage(ctx.projectId, 'qa');
      const hashes = jobs.hashes(jobId);
      if (hashes) await attachFrameHashes(ctx.projectId, rev, hashes);
      ctx.renderJobId = jobId;
      ctx.renderRevision = rev;
      return { jobId, revision: rev, result: result.result };
    }
    case 'qa.report': {
      const report = await qaReport(ctx.projectId, { jobId: ctx.renderJobId || undefined });
      return { status: report.status, score: report.score, lufs: report.lufs, determinism: report.determinism?.ok };
    }
    case 'director.evidence': {
      const ev = await buildEvidence(ctx.projectId, ctx.renderRevision || null);
      return { dir: ev.dir, files: ev.files.map(f => f.name) };
    }
    case 'human.gate':
      return { gate: step.label || '人工审阅', message: '工作流已暂停，等待人工审阅/批准' };
    default:
      throw Object.assign(new Error('Unknown workflow tool: ' + step.tool), { code: 'UNKNOWN_STEP' });
  }
}

export async function runWorkflow(workflowId, inputs = {}) {
  const wf = await readWorkflow(workflowId);
  const jobId = makeId('wf');
  let projectId = inputs.projectId;
  if (!projectId) {
    const p = await createProject({
      title: inputs.title || wf.name,
      brief: inputs.brief || '',
      aspect: inputs.aspect || '16:9',
      duration: Number(inputs.duration || 30),
      fps: 30, resolution: '1080p', bpm: Number(inputs.bpm || 100),
      audio: { type: 'bgm', music: 'cinematic' }
    });
    projectId = p.projectId;
  }
  const job = {
    jobId, workflowId, workflowName: wf.name, projectId,
    status: 'queued', progress: 0, currentStep: null,
    steps: wf.steps.map(s => ({ id: s.id, tool: s.tool, label: s.label || null, status: 'pending' })),
    outputs: {}, inputs, createdAt: now(), updatedAt: now()
  };
  await saveJob(job);

  setImmediate(async () => {
    const ctx = { ...inputs, projectId };
    job.status = 'running';
    try {
      for (let i = 0; i < wf.steps.length; i++) {
        const step = wf.steps[i];
        job.currentStep = step.id;
        job.steps[i].status = 'running';
        job.updatedAt = now(); await saveJob(job);
        const out = await executeStep(step, job, ctx);
        job.outputs[step.id] = out;
        job.steps[i].status = step.tool === 'human.gate' ? 'waiting' : 'done';
        job.progress = Math.round(((i + 1) / wf.steps.length) * 100);
        job.updatedAt = now(); await saveJob(job);
        if (step.tool === 'human.gate') {
          job.status = 'waiting-human';
          await appendDecision(projectId, `[workflow] ${wf.id} paused at human gate`);
          await saveJob(job);
          return;
        }
      }
      job.status = 'done';
      await appendDecision(projectId, `[workflow] ${wf.id} completed`);
    } catch (e) {
      job.status = 'failed';
      job.error = { code: e.code || 'WORKFLOW_FAILED', message: e.message };
      log('workflow failed', jobId, e.message);
    }
    job.updatedAt = now(); await saveJob(job);
  });

  return job;
}

export async function resumeWorkflow(jobId, decision = 'approve', note = '') {
  const job = await loadJob(jobId);
  if (!job) throw Object.assign(new Error('Unknown workflow job: ' + jobId), { code: 'WORKFLOW_JOB_NOT_FOUND' });
  if (job.status !== 'waiting-human') throw Object.assign(new Error('Workflow is not waiting for a human decision'), { code: 'NOT_WAITING' });
  job.outputs.humanDecision = { decision, note, at: now() };
  job.status = 'running';
  job.currentStep = null;
  const pending = job.steps.findIndex(s => s.status === 'waiting');
  if (pending >= 0) job.steps[pending].status = 'done';
  job.updatedAt = now(); await saveJob(job);

  const wf = await readWorkflow(job.workflowId);
  setImmediate(async () => {
    const ctx = { ...job.inputs, projectId: job.projectId };
    try {
      for (let i = pending + 1; i < wf.steps.length; i++) {
        const step = wf.steps[i];
        job.currentStep = step.id;
        job.steps[i].status = 'running';
        job.updatedAt = now(); await saveJob(job);
        const out = await executeStep(step, job, ctx);
        job.outputs[step.id] = out;
        job.steps[i].status = 'done';
        job.progress = 100;
        job.updatedAt = now(); await saveJob(job);
      }
      job.status = 'done';
    } catch (e) {
      job.status = 'failed';
      job.error = { code: e.code || 'WORKFLOW_FAILED', message: e.message };
    }
    job.updatedAt = now(); await saveJob(job);
  });
  return job;
}

export async function workflowStatus(jobId) { return loadJob(jobId); }
export async function workflowListJobs() { return listJobs(); }
