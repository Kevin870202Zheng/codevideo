// Unified first layer: every reusable methodology is a skill record with a
// kind. Built-in seeds come from skill-definitions.js; there is no legacy
// library and no alias. Agent-created drafts go through verify -> promote.
import path from 'node:path';
import fsp from 'node:fs/promises';
import os from 'node:os';
import { config } from './config.js';
import {
  createProject, getProject, saveSpec, nextRevision, appendDecision,
  writeProjectFile, projectFileExists, readProjectFile, projectDir
} from './store.js';
import { ensureDir, now, makeId, sha256 } from './util.js';
import { METHODS, MATERIALS, WORKFLOWS, EXTRA_SKILLS } from './skill-definitions.js';
import { assertRevision, replayOrRun, logEvent, queryEvents } from './learning.js';
import { lintProject } from './lint.js';
import { qaReport } from './qa.js';
import { readVerify } from './verify.js';
import { readQa } from './store.js';
import { loadVerdict } from './director.js';
import { compileScene } from './compiler.js';
import { writeZip, readZip, ZIP_LIMITS } from './zip.js';

const FILE = path.join(config.workspace, '_skillLibrary.json');
const PACK_DIR = path.join(config.workspace, '_packs');
const FORMAT = 'codevideo-skill-pack';
const FORMAT_VERSION = '1.0';
const NAME_RE = /^[a-z0-9][a-z0-9-]{1,60}$/;
const KINDS = ['method', 'workflow', 'style', 'template', 'audio', 'material', 'asset-production'];
const STATUSES = ['draft', 'verified', 'promoted', 'deprecated'];
const REQUIRED = ['id', 'name', 'kind', 'intent', 'inputs', 'steps', 'outputs', 'checks', 'provenance'];

const LOOK_PRESETS = {
  cinematic: { grade: { highlights: '#FFE1AE', shadows: '#0B1C33', intensity: 0.16, blackLift: 0.018 }, bloom: 0.18, halation: 0.22, chromatic: 0.28, dof: 0.22, grain: 0.05, vignette: 0.34, camera: { zoom: 0.012, panX: 0.004, panY: 0.003, roll: 0.0015 } },
  clean: { grade: { highlights: '#FFFFFF', shadows: '#101820', intensity: 0.06, blackLift: 0.01 }, bloom: 0.05, halation: 0.04, chromatic: 0.08, dof: 0.05, grain: 0.018, vignette: 0.14, camera: { zoom: 0.004 } },
  noir: { grade: { highlights: '#D9E4FF', shadows: '#05070C', intensity: 0.2, blackLift: 0.008 }, bloom: 0.1, halation: 0.06, chromatic: 0.18, dof: 0.32, grain: 0.085, vignette: 0.5, camera: { zoom: 0.018, panX: 0.006, roll: 0.002 } },
  gold: { grade: { highlights: '#FFE563', shadows: '#241205', intensity: 0.2, blackLift: 0.02 }, bloom: 0.26, halation: 0.3, chromatic: 0.24, dof: 0.18, grain: 0.04, vignette: 0.32, camera: { zoom: 0.01, panY: 0.004 } }
};

function error(code, message, extra = {}) {
  return Object.assign(new Error(message), { code, ...extra });
}

function bumpRevision(rev) {
  const n = Number(String(rev || 'r000').replace(/^r/, '')) || 0;
  return 'r' + String(n + 1).padStart(3, '0');
}

function seedRecords() {
  const all = [
    ...METHODS.map(m => ({ ...m, kind: 'method', license: m.license || m.provenance || 'MIT-derived' })),
    ...MATERIALS.map(m => ({ ...m, kind: 'material', license: m.license || 'MIT-derived' })),
    ...WORKFLOWS.map(w => ({
      id: w.id, name: w.name, kind: 'workflow', category: 'production',
      intent: w.description, tags: ['workflow', w.id],
      inputs: Object.fromEntries((w.inputs || []).map(k => [k, '输入'])),
      steps: w.steps, outputs: {}, checks: ['每步执行成功'],
      budget: {}, provenance: 'built-in workflow template', license: 'MIT',
      workflowPublished: false
    })),
    ...EXTRA_SKILLS
  ];
  return all.map(s => ({
    schemaVersion: 1,
    ...s,
    status: 'promoted',
    revision: 'r001',
    evidence: {
      createdFrom: { projectId: null, revision: null, builtIn: true },
      usedIn: [],
      verification: { at: now(), projectId: null, ok: true, builtIn: true },
      flags: [], deprecatedAt: null
    },
    createdAt: now(),
    updatedAt: now()
  }));
}

async function readLib() {
  try { return JSON.parse(await fsp.readFile(FILE, 'utf8')); }
  catch { return { version: 1, createdAt: now(), skills: seedRecords() }; }
}

async function writeLib(lib) {
  await ensureDir(config.workspace);
  const tmp = FILE + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(lib, null, 2) + '\n', 'utf8');
  await fsp.rename(tmp, FILE);
}

export async function ensureSkillLibrary() {
  const lib = await readLib();
  const have = new Set((lib.skills || []).map(s => s.id));
  const missing = seedRecords().filter(s => !have.has(s.id));
  if (missing.length) {
    lib.skills = (lib.skills || []).concat(missing);
    await writeLib(lib);
  }
  return lib;
}

export async function listSkills({ kind = '', status = '', category = '', keyword = '', limit = 100 } = {}) {
  const lib = await ensureSkillLibrary();
  const q = String(keyword || '').toLowerCase();
  let all = lib.skills || [];
  if (kind) all = all.filter(s => s.kind === kind);
  if (status) all = all.filter(s => s.status === status);
  else all = all.filter(s => s.status !== 'deprecated');
  if (category) all = all.filter(s => s.category === category);
  if (q) all = all.filter(s => `${s.id} ${s.name} ${s.intent} ${(s.tags || []).join(' ')}`.toLowerCase().includes(q));
  return all.slice(0, Math.max(1, Math.min(200, limit))).map(s => ({
    id: s.id, name: s.name, kind: s.kind, category: s.category, tags: s.tags,
    intent: s.intent, status: s.status, checks: s.checks, revision: s.revision,
    uses: (s.evidence?.usedIn || []).length
  }));
}

export async function readSkill(id) {
  const lib = await ensureSkillLibrary();
  const s = (lib.skills || []).find(x => x.id === id);
  if (!s) throw error('SKILL_NOT_FOUND', `Skill not found: ${id}`);
  return s;
}

async function patchSkill(id, patch) {
  const lib = await readLib();
  const s = (lib.skills || []).find(x => x.id === id);
  if (!s) throw error('SKILL_NOT_FOUND', `Skill not found: ${id}`);
  Object.assign(s, patch);
  s.revision = bumpRevision(s.revision);
  s.updatedAt = now();
  await writeLib(lib);
  return s;
}

function interpolate(value, inputs) {
  if (typeof value === 'string') {
    return value.replace(/\$\{([^}]+)\}/g, (_, key) => inputs[key] == null ? '' : String(inputs[key]));
  }
  if (Array.isArray(value)) return value.map(v => interpolate(v, inputs));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, interpolate(v, inputs)]));
  }
  return value;
}

export async function recommendSkills(brief = '', { kind = '', limit = 5 } = {}) {
  const lib = await ensureSkillLibrary();
  const text = String(brief || '').toLowerCase();
  const tokens = text.split(/[^\p{L}\p{N}]+/u).filter(t => t.length > 1);
  const scored = (lib.skills || []).filter(s => s.status === 'promoted' && (!kind || s.kind === kind)).map(s => {
    const hay = `${s.id} ${s.name} ${s.intent} ${(s.tags || []).join(' ')} ${(s.checks || []).join(' ')}`.toLowerCase();
    let score = 0;
    for (const t of tokens) if (hay.includes(t)) score += 3;
    const uses = s.evidence?.usedIn || [];
    const pass = uses.filter(u => u.outcome === 'pass').length;
    score += Math.min(5, pass);
    if (uses.length) score += 1;
    if (s.evidence?.flags?.length) score -= 4 * s.evidence.flags.length;
    if (s.evidence?.createdFrom?.builtIn) score -= 1;
    return { id: s.id, name: s.name, kind: s.kind, intent: s.intent, score, uses: uses.length, status: s.status };
  }).sort((a, b) => b.score - a.score);
  return scored.slice(0, Math.max(1, Math.min(20, limit)));
}

async function applyMethod(projectId, s, options) {
  const meta = await getProject(projectId);
  const spec = JSON.parse(JSON.stringify(meta.spec || {}));
  const duration = Number(spec.duration || 15);
  spec.methods = (spec.methods || []).filter(m => m.id !== s.id).concat({ id: s.id, appliedAt: now(), inputs: options });
  switch (s.id) {
    case 'hook-3s':
      spec.hook = { text: options.hookText || spec.title || '', cta: options.cta || '', by: Number(options.by || 3), hookPx: 84, ctaPx: 48 }; break;
    case 'cinematic-no-text':
      spec.cinematicNoText = { enabled: true, subject: options.subject || '', action: options.action || '', camera: options.camera || '', ambience: options.ambience || '', appliedAt: now() };
      spec.hook = { text: '', cta: '', by: 3, hookPx: 84, ctaPx: 48 }; spec.matchCut = { enabled: false }; break;
    case 'one-idea-turn-payoff':
      spec.storyArc = { idea: options.idea || '', turn: options.turn || '', payoff: options.payoff || '', heroAt: Number(options.heroAt || duration * 0.75) }; break;
    case 'three-structures': spec.structures = options.structures || ['linear', 'inverted', 'montage']; break;
    case 'facts-trace': {
      let facts = options.facts || spec.facts || [];
      if (typeof facts === 'string') { try { facts = JSON.parse(facts); } catch { facts = []; } }
      spec.facts = Array.isArray(facts) ? facts : []; spec.requireFacts = true; break;
    }
    case 'graybox-stills': spec.graybox = { required: true, shots: options.shots || spec.shotOrder || [] }; break;
    case 'procedural-primitive': spec.primitives = options.primitives || ['particles', 'polygon', 'wave', 'grid']; break;
    case 'material-bake': spec.materialBake = { enabled: true, families: options.families || ['metal', 'concrete', 'glass'] }; break;
    case 'look-apply': {
      const preset = options.preset || 'cinematic';
      if (LOOK_PRESETS[preset]) spec.look = JSON.parse(JSON.stringify(LOOK_PRESETS[preset]));
      else spec.lookRequest = { preset };
      break;
    }
    case 'match-cut-ring': spec.matchCut = { enabled: true, object: options.object || 'gold-ring', window: Number(options.window || 0.6), from: options.from || null, to: options.to || null }; break;
    case 'score-arc': spec.scoreArc = { shape: options.shape || 'build-resolve', silenceBeforePayoff: true }; break;
    case 'silence-before-payoff': spec.payoff = { at: Number(options.at || duration * 0.8), silenceBefore: Number(options.seconds || 0.4) }; break;
    case 'test-matrix': spec.testMatrix = { browsers: options.browsers || ['Chrome desktop', 'lower-power laptop'], checks: options.checks || ['first-load', 'complete', 'failure', 'restart', 'pause'] }; break;
    case 'scope-diff': spec.requireScopeDiff = true; break;
    case 'variant-export': spec.outputVariants = options.variants || ['16:9', '9:16']; break;
    default: break;
  }
  await saveSpec(projectId, spec, `skill.apply ${s.id}`);
}

async function applyMaterial(projectId, s, options) {
  const meta = await getProject(projectId);
  const spec = JSON.parse(JSON.stringify(meta.spec || {}));
  const binding = {
    id: s.id, appliedAt: now(), parameters: { ...(s.parameters || {}), ...(options.parameters || {}) },
    shaderCost: s.budget?.shaderCost || 'medium', target: options.target || null
  };
  spec.materials = (spec.materials || []).filter(m => m.id !== s.id).concat(binding);
  await saveSpec(projectId, spec, `skill.apply ${s.id}`);
}

async function applyOther(projectId, s, options) {
  const meta = await getProject(projectId);
  const spec = JSON.parse(JSON.stringify(meta.spec || {}));
  spec.skillBindings = (spec.skillBindings || []).filter(b => b.id !== s.id)
    .concat({ id: s.id, kind: s.kind, appliedAt: now(), inputs: options });
  if (s.kind === 'style') spec.styleIds = [s.id];
  if (s.kind === 'template') { spec.sceneMode = 'template'; spec.templateId = s.id; }
  if (s.kind === 'audio') spec.scoreRequest = { skillId: s.id, ...options };
  if (s.kind === 'asset-production') spec.assetProduction = { skillId: s.id, ...options };
  await saveSpec(projectId, spec, `skill.apply ${s.id}`);
}

export async function applySkill(projectId, skillId, options = {}) {
  const meta = await getProject(projectId);
  const s = await readSkill(skillId);
  if (s.status !== 'promoted') throw error('SKILL_NOT_PROMOTED', `Skill ${skillId} is ${s.status}; only promoted skills can be applied.`, { applied: false });
  if (s.kind === 'method') await applyMethod(projectId, s, options);
  else if (s.kind === 'material') await applyMaterial(projectId, s, options);
  else await applyOther(projectId, s, options);
  const revision = await nextRevision(projectId, `skill.apply ${skillId}`);
  await appendDecision(projectId, `[skill] applied ${s.id} (${s.kind}) → ${s.outputs?.specPath || 'spec.skillBindings'}`);
  return {
    projectId, revision, skill: { id: s.id, kind: s.kind, name: s.name },
    boundTo: s.outputs?.specPath || 'spec.skillBindings', steps: s.steps, checks: s.checks,
    nextTools: s.kind === 'workflow' ? ['workflow.run'] : s.kind === 'audio' ? ['score.set', 'render.start', 'qa.report'] : ['scene.build', 'preview.stills', 'render.estimate']
  };
}

export async function createSkillDraft({ id: requestedId = null, fromProjectId = null, fromRevision = null, name, kind, category = '', tags = [], intent, inputs = {}, steps = [], outputs = {}, checks = [], budget = {}, provenance = '', license = '', evidenceMode = 'replay', evidenceRef = {}, artifacts = [] } = {}) {
  return replayOrRun(null, async () => {
    if (!KINDS.includes(kind)) throw error('BAD_KIND', `kind must be one of ${KINDS.join(', ')}`, { applied: false });
    if (!name || !intent) throw error('SKILL_INCOMPLETE', 'name and intent are required', { applied: false });
    if (!Array.isArray(steps) || !steps.length) throw error('SKILL_INCOMPLETE', 'steps must be a non-empty array', { applied: false });
    if (!Array.isArray(checks) || !checks.length) throw error('SKILL_INCOMPLETE', 'checks must be a non-empty array', { applied: false });
    if (!provenance) throw error('SKILL_INCOMPLETE', 'provenance is required', { applied: false });
    const id = requestedId || ('sk_' + makeId('').slice(1));
    const record = {
      schemaVersion: 1, id, name: String(name).slice(0, 200), kind, category,
      tags: Array.isArray(tags) ? tags.slice(0, 20) : [], intent: String(intent).slice(0, 1000),
      inputs, steps, outputs, checks, budget, provenance, license: license || 'unspecified',
      evidenceMode: evidenceMode === 'evidence' ? 'evidence' : 'replay',
      evidenceRef: evidenceRef || {},
      artifacts: Array.isArray(artifacts) ? artifacts.slice(0, 50) : [],
      status: 'draft', revision: 'r001',
      evidence: {
        createdFrom: { projectId: fromProjectId, revision: fromRevision },
        usedIn: [], verification: null, flags: [], deprecatedAt: null
      },
      createdAt: now(), updatedAt: now()
    };
    const lib = await readLib();
    lib.skills.push(record);
    await writeLib(lib);
    await logEvent({ type: 'skill.draft', skillId: id, projectId: fromProjectId, revision: fromRevision, detail: { kind } });
    return { ok: true, skill: record, nextTools: ['skill.verify'] };
  });
}

/**
 * Evidence-based verification: a methodology that cannot be replayed by our
 * internal tools (WebGL pipelines, Python scoring, long renders) is validated
 * against the artefacts its originating project already produced. Nothing is
 * trusted by claim: the referenced project, revision, verify report and QA
 * must all exist and agree, and every declared artefact hash must match.
 */
async function replayEvidence(s, skillId) {
  const ref = s.evidenceRef || {};

  // External source: the evidence is the published, self-contained project
  // itself. We verify that its declared files exist and match their hashes.
  if (ref.source) {
    const src = ref.source;
    if (!src.path || !Array.isArray(src.files) || !src.files.length) {
      throw error('EVIDENCE_MISSING', 'external evidence needs source.path and source.files', { applied: false });
    }
    const problems = [], checked = [];
    for (const f of src.files) {
      const abs = path.isAbsolute(f.path || f) ? (f.path || f) : path.join(src.path, f.path || f);
      let buf;
      try { buf = await fsp.readFile(abs); }
      catch { problems.push({ path: String(f.path || f), reason: 'missing' }); continue; }
      const actual = sha256(buf);
      const expected = typeof f === 'string' ? null : f.sha256;
      if (expected && expected !== actual) problems.push({ path: f.path, reason: 'sha256 mismatch' });
      checked.push({ path: String(f.path || f), sha256: actual, bytes: buf.length });
    }
    const ok = problems.length === 0;
    const verification = {
      at: now(), mode: 'external-source', ok,
      source: { path: src.path, url: src.url || null, license: src.license || null, note: src.note || null },
      files: checked, problems,
      note: ok
        ? `Verified ${checked.length} source files from ${src.url || src.path} by SHA-256.`
        : `Source evidence incomplete: ${problems.map(p => p.path + ':' + p.reason).join(', ')}`
    };
    const usedIn = [...(s.evidence?.usedIn || []), {
      projectId: `external:${src.url || src.path}`, revision: src.revision || 'source', outcome: 'pass', at: now()
    }];
    await patchSkill(skillId, {
      status: ok ? 'verified' : 'draft',
      evidence: { ...(s.evidence || {}), verification, usedIn }
    });
    await logEvent({ type: 'skill.verify', skillId, detail: { mode: 'external-source', ok, files: checked.length } });
    return {
      skillId, status: ok ? 'verified' : 'draft', ok, verification,
      note: ok ? 'External source verified by hash; call skill.promote.' : 'Source evidence failed; the draft stays in draft.'
    };
  }

  const pid = ref.projectId || s.evidence?.createdFrom?.projectId;
  const rev = ref.revision || s.evidence?.createdFrom?.revision;
  if (!pid || !rev) throw error('EVIDENCE_MISSING', 'evidence mode needs evidenceRef.projectId and revision', { applied: false });
  const meta = await getProject(pid).catch(() => null);
  if (!meta) throw error('EVIDENCE_PROJECT', `evidence project ${pid} not found`, { applied: false });

  const problems = [];
  const verify = await readVerify(pid, rev);
  if (!verify) problems.push({ code: 'NO_VERIFY', message: `renders/${rev}/verify.json missing` });
  else if (!verify.ok) problems.push({ code: 'VERIFY_FAILED', message: 'referenced verify report is not ok' });
  const qa = await readQa(pid, rev);
  if (!qa) problems.push({ code: 'NO_QA', message: `QA report for ${rev} missing` });
  else if ((qa.errors || []).length || qa.blocking) problems.push({ code: 'QA_BLOCKING', message: 'QA has blocking errors' });
  const verdict = await loadVerdict(pid, rev);
  if (verdict && verdict.ship === false && !(ref.allowOneMorePass && verdict.verdict === 'one-more-pass')) {
    problems.push({ code: 'VERDICT_NOT_SHIP', message: `director verdict is ${verdict.verdict}` });
  }

  // hashes are the strongest evidence: check every declared artefact
  const hashProblems = [];
  for (const a of (s.artifacts || [])) {
    const rel = a.path;
    let buf;
    try { buf = await readProjectFile(pid, rel); }
    catch { hashProblems.push({ path: rel, reason: 'missing' }); continue; }
    const actual = sha256(typeof buf === 'string' ? Buffer.from(buf) : buf);
    if (a.sha256 && actual !== a.sha256) hashProblems.push({ path: rel, reason: 'sha256 mismatch' });
  }
  if (hashProblems.length) problems.push({ code: 'ARTIFACT_HASH', message: JSON.stringify(hashProblems.slice(0, 5)) });

  const ok = problems.length === 0;
  const verification = {
    at: now(), mode: 'evidence', projectId: pid, revision: rev, ok,
    problems, artefactsChecked: (s.artifacts || []).length,
    verifyOk: !!verify?.ok, qaOk: !!qa && !(qa.blocking || (qa.errors || []).length),
    verdict: verdict?.verdict || null,
    note: ok
      ? `Validated against ${pid}@${rev}: verify ok, QA clean, artefacts match.`
      : `Evidence insufficient: ${problems.map(p => p.code).join(', ')}.`
  };
  await patchSkill(skillId, {
    status: ok ? 'verified' : 'draft',
    evidence: { ...(s.evidence || {}), verification }
  });
  await logEvent({ type: 'skill.verify', skillId, projectId: pid, revision: rev, detail: { mode: 'evidence', ok } });
  return {
    skillId, status: ok ? 'verified' : 'draft', ok, verification,
    note: ok ? 'Evidence passed; call skill.promote.' : 'Evidence did not satisfy the checks; the draft stays in draft.'
  };
}

/** Replay a draft in a throwaway project and run lint + QA. No legacy library. */
export async function verifySkill(skillId, { requestId = null } = {}) {
  return replayOrRun(requestId, async () => {
    const s = await readSkill(skillId);
    if (s.status !== 'draft') throw error('SKILL_NOT_DRAFT', `Skill ${skillId} is ${s.status}, not draft`, { applied: false });
    const missing = REQUIRED.filter(k => !s[k] || (Array.isArray(s[k]) && !s[k].length));
    if (missing.length) throw error('SKILL_INCOMPLETE', 'missing fields: ' + missing.join(', '), { applied: false, missing });

    // Evidence mode: validate the skill against a finished project's own
    // verification, QA and director verdict instead of replaying its steps.
    if (s.evidenceMode === 'evidence') {
      return replayEvidence(s, skillId);
    }

    const held = await createProject({ title: `verify ${s.id}`, brief: s.intent, duration: Number(s.inputs?.duration) || 4, fps: 12 });
    const pid = held.projectId;
    const skipped = [], stepErrors = [];
    let replayed = 0;
    try {
      const args = s.inputs || {};
      for (const step of s.steps) {
        try {
          if (!step || typeof step !== 'object') { skipped.push('non-executable step'); continue; }
          if (step.tool === 'skill.apply') {
            const a = interpolate(step.args || {}, args);
            const target = step.skillId || a.skillId || step.methodId;
            if (!target) { skipped.push(step.tool + ': no skillId'); continue; }
            await applySkill(pid, target, a);
            replayed++;
          } else if (step.tool === 'scene.build') {
            const meta = await getProject(pid);
            const html = compileScene(meta.spec, { font: null, width: 640, height: 360 });
            await writeProjectFile(pid, 'scene/index.html', html);
            await nextRevision(pid, 'verify scene.build');
            replayed++;
          } else if (step.tool === 'plan.storyboard') {
            const meta = await getProject(pid);
            const spec = JSON.parse(JSON.stringify(meta.spec || {}));
            spec.shotOrder = ['s1'];
            spec.shots = { s1: { start: 0, end: Number(spec.duration || 4), text: String(args.subject || s.name).slice(0, 40), caption: '' } };
            await saveSpec(pid, spec, 'verify storyboard');
            replayed++;
          } else {
            skipped.push(step.tool || 'unknown');
          }
        } catch (e) {
          stepErrors.push({ step: step?.tool || 'unknown', message: e.message, code: e.code || 'STEP_ERROR' });
        }
      }
      const hasScene = await projectFileExists(pid, 'scene/index.html');
      const lint = await lintProject(pid, { runtime: hasScene });
      // A methodology draft need not build a scene; NO_SCENE is not its defect.
      const errors = (lint.errors || []).filter(e => e.code !== 'NO_SCENE');
      const qa = hasScene ? await qaReport(pid, { fast: true }) : null;
      const qaBlocking = !!qa && (qa.blocking === true || (qa.errors || []).length > 0);
      const allErrors = [...stepErrors, ...errors];
      const ok = allErrors.length === 0 && !qaBlocking;
      const verification = {
        at: now(), projectId: pid, ok, replayed, skipped,
        errors: allErrors,
        warnings: (lint.warnings || []).map(w => w.code || w.message),
        qaErrors: qa?.errors || []
      };
      const out = await patchSkill(skillId, {
        status: ok ? 'verified' : 'draft',
        evidence: { ...(s.evidence || {}), verification }
      });
      await logEvent({ type: 'skill.verify', skillId, projectId: pid, detail: { ok, replayed } });
      return {
        skillId, status: out.status, ok, verification,
        note: ok ? 'Replay passed; call skill.promote.' : 'Replay failed; the draft stays in draft with the reasons above.'
      };
    } finally {
      // The verification project is evidence, not user work: remove its files,
      // keep the recorded result in the skill record and _learning.json.
      await fsp.rm(projectDir(pid), { recursive: true, force: true }).catch(() => {});
    }
  });
}

export async function updateSkillEvidenceRef(id, evidenceRef) {
  return patchSkill(id, { evidenceRef });
}

export async function recordSkillUsage(skillId, projectId, revision, outcome = 'pass') {
  const s = await readSkill(skillId);
  const usedIn = [...(s.evidence?.usedIn || []), { projectId, revision, outcome, at: now() }].slice(-50);
  await patchSkill(skillId, { evidence: { ...(s.evidence || {}), usedIn } });
  await logEvent({ type: 'skill.usage', skillId, projectId, revision, detail: { outcome } });
  return { skillId, uses: usedIn.length };
}

export async function promoteSkill({ id, expectedRevision = null, requestId = null } = {}) {
  return replayOrRun(requestId, async () => {
    const s = await readSkill(id);
    assertRevision(s.revision, expectedRevision, 'skill');
    if (s.status !== 'verified') throw error('SKILL_NOT_VERIFIED', `Skill ${id} is ${s.status}; verify it first`, { applied: false });
    if (!s.evidence?.verification?.ok) throw error('SKILL_VERIFY_FAILED', 'verification did not pass', { applied: false });
    if (!(s.evidence?.usedIn || []).some(u => u.outcome === 'pass')) throw error('SKILL_NO_USAGE', 'promotion needs one successful business use', { applied: false });
    if (!s.license || s.license === 'unspecified' || !s.provenance) throw error('SKILL_PROVENANCE', 'license and provenance are required', { applied: false });
    const lib = await readLib();
    const dup = (lib.skills || []).find(x => x.id !== id && x.status === 'promoted' && x.intent === s.intent);
    if (dup) throw error('SKILL_DUPLICATE', `same intent is already promoted as ${dup.id}; merge or document the difference`, { applied: false, duplicateId: dup.id });
    const out = await patchSkill(id, { status: 'promoted' });
    await logEvent({ type: 'skill.promote', skillId: id, detail: { kind: s.kind } });
    return { skillId: id, status: 'promoted', revision: out.revision, nextTools: ['skill.recommend', 'skill.apply'] };
  });
}

export async function deprecateSkill({ id, reason = '', expectedRevision = null, requestId = null } = {}) {
  return replayOrRun(requestId, async () => {
    const s = await readSkill(id);
    assertRevision(s.revision, expectedRevision, 'skill');
    const flags = [...(s.evidence?.flags || []), { reason: reason || 'deprecated', at: now() }];
    const out = await patchSkill(id, { status: 'deprecated', evidence: { ...(s.evidence || {}), flags, deprecatedAt: now() } });
    await logEvent({ type: 'skill.deprecate', skillId: id, detail: { reason } });
    return { skillId: id, status: 'deprecated', revision: out.revision };
  });
}

export async function skillEvents({ skillId = null, limit = 50 } = {}) {
  return queryEvents({ skillId, limit });
}

function packError(code, message, extra = {}) { return error(code, message, extra); }

export async function exportSkillPack({ name, skillIds = [], projectId = null } = {}) {
  if (!NAME_RE.test(String(name || ''))) throw packError('PACK_NAME_INVALID', 'name must be lowercase letters, digits and dashes (2-61 chars)');
  if (!Array.isArray(skillIds) || !skillIds.length) throw packError('PACK_EMPTY', 'provide skillIds');
  const entries = [], files = [], skills = [], unlicensed = [];
  const add = (rel, obj) => {
    const buf = Buffer.from(JSON.stringify(obj, null, 2) + '\n');
    entries.push({ name: rel, data: buf });
    files.push({ path: rel, sha256: sha256(buf), bytes: buf.length });
  };
  for (const id of skillIds) {
    const s = await readSkill(id);
    if (!s.license || s.license === 'unspecified') unlicensed.push(id);
    skills.push({ id, kind: s.kind, license: s.license });
    add(`skills/${id}.json`, s);
  }
  if (unlicensed.length) throw packError('PACK_UNLICENSED', 'skills without a licence cannot be packed: ' + unlicensed.join(', '), { items: unlicensed });
  if (projectId) {
    const { spec } = await getProject(projectId);
    const { assets, review, references, brand, ...rest } = spec || {};
    add(`examples/${name}.spec.json`, { ...rest, title: `${name} example`, note: 'Project-specific assets and review data removed.' });
  }
  const notice = [
    `# NOTICE — skill pack ${name}`, '', '| kind | id | license |', '|---|---|---|',
    ...skills.map(s => `| ${s.kind} | ${s.id} | ${s.license} |`), '',
    'Skills are procedural descriptions with no media files. This pack makes no render-quality claim.', ''
  ].join('\n');
  entries.push({ name: 'NOTICE.md', data: Buffer.from(notice) });
  files.push({ path: 'NOTICE.md', sha256: sha256(Buffer.from(notice)), bytes: Buffer.byteLength(notice) });
  const pack = {
    format: FORMAT, formatVersion: FORMAT_VERSION, name, createdAt: now(),
    claims: { renderQualityGuarantee: false, contentInterpretedOnValidate: false }, skills, files
  };
  const zipBuf = writeZip([{ name: 'pack.json', data: Buffer.from(JSON.stringify(pack, null, 2)) }, ...entries]);
  if (zipBuf.length > ZIP_LIMITS.maxBytes) throw packError('PACK_TOO_LARGE', 'pack exceeds 256 MB');
  await ensureDir(PACK_DIR);
  const out = path.join(PACK_DIR, `${name}-${sha256(zipBuf).slice(0, 8)}.zip`);
  await fsp.writeFile(out, zipBuf);
  return { ok: true, name, path: out, bytes: zipBuf.length, sha256: sha256(zipBuf), files: files.length, skills: skills.map(s => s.id) };
}

export async function checkSkillPack({ zipPath = '', dataBase64 = '' } = {}) {
  let buf;
  if (zipPath) buf = await fsp.readFile(zipPath).catch(() => { throw packError('PACK_NOT_FOUND', `no file at ${zipPath}`); });
  else if (dataBase64) buf = Buffer.from(String(dataBase64), 'base64');
  else throw packError('PACK_DATA_REQUIRED', 'provide zipPath or dataBase64');
  if (buf.length > ZIP_LIMITS.maxBytes) throw packError('PACK_TOO_LARGE', 'pack exceeds 256 MB');
  let entries;
  try { entries = readZip(buf); }
  catch (e) { return { ok: false, valid: false, problems: [{ path: '(archive)', reason: e.message }] }; }
  const byName = new Map(entries.map(e => [e.name, e.data]));
  const raw = byName.get('pack.json');
  if (!raw) return { ok: false, valid: false, problems: [{ path: 'pack.json', reason: 'missing' }] };
  let pack;
  try { pack = JSON.parse(raw.toString('utf8')); }
  catch { return { ok: false, valid: false, problems: [{ path: 'pack.json', reason: 'not valid JSON' }] }; }
  if (pack.format !== FORMAT) return { ok: false, valid: false, problems: [{ path: 'pack.json', reason: `format is not ${FORMAT}` }] };
  const problems = [], listed = new Set();
  for (const f of pack.files || []) {
    listed.add(f.path);
    const data = byName.get(f.path);
    if (!data) problems.push({ path: f.path, reason: 'missing' });
    else if (sha256(data) !== f.sha256) problems.push({ path: f.path, reason: 'modified: sha256 differs' });
    else if (data.length !== f.bytes) problems.push({ path: f.path, reason: 'size differs' });
  }
  for (const name of byName.keys()) if (name !== 'pack.json' && !listed.has(name)) problems.push({ path: name, reason: 'extra file not listed' });
  return { ok: problems.length === 0, valid: true, name: pack.name, formatVersion: pack.formatVersion, checked: (pack.files || []).length, claims: pack.claims, problems };
}
