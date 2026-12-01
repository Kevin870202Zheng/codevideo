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
import { applySkill, listSkills, readSkill, createSkillDraft, verifySkill, promoteSkill } from './skills.js';
import { buildEvidence } from './director.js';

const JOB_DIR = path.join(config.workspace, '_workflowJobs');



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

function toWorkflow(s) {
  return {
    id: s.id, name: s.name, description: s.intent || '',
    inputs: Object.keys(s.inputs || {}), steps: s.steps || [],
    published: s.status === 'promoted', status: s.status, revision: s.revision,
    createdAt: s.createdAt
  };
}

export async function listWorkflows() {
  return (await listSkills({ kind: 'workflow', limit: 200 })).map(toWorkflow);
}

export async function readWorkflow(id) {
  const s = await readSkill(id);
  if (s.kind !== 'workflow') throw Object.assign(new Error('Not a workflow skill: ' + id), { code: 'BAD_KIND' });
  return toWorkflow(s);
}

export async function createWorkflow({ name, description = '', steps, id = null, publish = false }) {
  if (!Array.isArray(steps) || !steps.length) throw Object.assign(new Error('steps required'), { code: 'STEPS_REQUIRED' });
  const inputs = [...new Set(steps.flatMap(st => Object.keys(st.args || {}).flatMap(k => {
    const m = String(st.args[k]).match(/\$\{([^}]+)\}/g) || [];
    return m.map(x => x.slice(2, -1));
  })))];
  if (id) {
    const existing = await readSkill(id);
    if (existing.kind !== 'workflow') throw Object.assign(new Error('Not a workflow skill: ' + id), { code: 'BAD_KIND' });
    return toWorkflow(existing);
  }
  const draft = await createSkillDraft({
    name: name || 'Untitled workflow', kind: 'workflow', category: 'production',
    intent: description || name || 'Reusable workflow', tags: ['workflow'],
    inputs: Object.fromEntries(inputs.map(k => [k, '输入'])),
    steps, outputs: {}, checks: ['每步执行成功'], budget: {},
    provenance: 'created via workflow.create', license: 'MIT',
    fromProjectId: null, fromRevision: null
  });
  if (publish) await publishWorkflow(draft.skill.id);
  return toWorkflow(draft.skill);
}

export async function publishWorkflow(id) {
  const verified = await verifySkill(id);
  if (!verified.ok) throw Object.assign(new Error('workflow verification failed: ' + JSON.stringify(verified.verification?.errors || [])), { code: 'WORKFLOW_VERIFY_FAILED', applied: false });
  const promoted = await promoteSkill({ id });
  return toWorkflow(await readSkill(promoted.skillId));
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
      return applySkill(ctx.projectId, step.methodId, args);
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
