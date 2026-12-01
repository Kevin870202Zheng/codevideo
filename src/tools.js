import path from 'node:path';
import fsp from 'node:fs/promises';
import { z } from 'zod';
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { config, log } from './config.js';
import {
  createProject, getProject, listProjects, saveMeta, saveSpec, advanceStage,
  nextRevision, appendDecision, writeProjectFile, readProjectFile, projectFileExists,
  projectDir, issueApproval, checkApproval, artifactPath, formatArtifacts, readQa, saveQa
} from './store.js';
import { loadLibrary, styleList, styleRead, styleRecommend, styleStats } from './styles.js';
import { compileScene } from './compiler.js';
import { loadProjectFont } from './fonts.js';
import { compileTemplateScene } from './scene-build.js';
import { validateScene, patchScene } from './validator.js';
import { renderStills, jobs, makeContactSheet, synthWav } from './renderer.js';
import { qaReport, qaDiff, attachFrameHashes, beautyReport, qaMatrix } from './qa.js';
import { compileScore, snapTime } from './score.js';
import { saveBrand, loadBrand, listBrands, applyBrand, normalizeBrandKey } from './brand.js';
import { extractReference, directionFromReference } from './reference.js';
import { ensureSamples, listSamples } from './samples.js';
import {
  buildEvidence, readRubric, readTells, VERDICT_TEMPLATE,
  saveVerdict as persistVerdict, loadVerdict,
  saveTaste, loadTaste, listTastes, resolveTaste,
  makeFixPlan, saveFixPlan, loadFixPlan, scopeDiff,
  readBenchmarks, benchmarkDials,
  buildComparison, saveComparisonResult, loadComparisonResult, listComparisons
} from './director.js';
import { setPath, getPath, truncate, now, humanBytes, makeId, previewSizeFor as previewSize } from './util.js';
import { listWorks, readWork, workOfProject, attachProject, createVersion } from './works.js';
import { listSkills, readSkill, recommendSkills, applySkill, createSkillDraft, verifySkill, promoteSkill, deprecateSkill, exportSkillPack, checkSkillPack } from './skills.js';
import {
  listWorkflows, readWorkflow, createWorkflow, runWorkflow,
  workflowStatus, publishWorkflow, resumeWorkflow, workflowListJobs
} from './workflow.js';
import { proposePlan, savePlan, loadPlan, issuePlanApproval, applyPlan } from './plan.js';
import { buildPathtraceScene, pathtraceRuntimeInfo, pathtraceConfig, isPathtrace } from './pathtrace.js';
import { addAsset, listAssets, readAsset, bindAsset, removeAsset, importAssets, analyzeAsset, classifyAsset, searchAssets, deriveAsset, curateAsset, instantiateAsset } from './library.js';
import { exportArchive, importArchive } from './archive.js';
import { validateSpec, assertValidSpec } from './schema.js';
import { listVersions, readVersion, restoreVersion, ensureCurrentSnapshot, captureSnapshot } from './versions.js';
import { verifyRender, readVerify } from './verify.js';
import { lintProject } from './lint.js';
import { readTimeline, editTimeline } from './timeline.js';
import { checkTextLayout } from './layout.js';
import { whatIf, applyCodePatches } from './preview-loop.js';
import { visualizeScore } from './audio-preview.js';
import { buildOpScene } from './op-scene.js';
import { addAnnotation, listAnnotations, resolveAnnotation, buildFixCards, updateAnnotation, deleteAnnotation } from './annotations.js';
import { reproduceRender } from './reproduce.js';
import { breakdownReference, probeAudio } from './video.js';
import { setCaptions } from './captions.js';
import { estimateBudget } from './budget.js';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);

const NEXT = {
  brief: ['material.recommend', 'library.add', 'plan.propose', 'spec.validate', 'skill.recommend', 'reference.extract', 'style.recommend', 'style.read', 'brand.memory'],
  styled: ['plan.storyboard', 'look.presets', 'skill.recommend'],
  storyboarded: ['material.apply', 'library.bind', 'plan.apply', 'skill.apply', 'scene.build', 'spec.set', 'score.set', 'look.set', 'score.preview'],
  built: ['preview.stills', 'scene.validate', 'render.estimate', 'score.preview'],
  previewed: ['render.estimate', 'spec.set', 'scene.patch', 'look.set', 'score.set', 'skill.apply'],
  estimated: ['render.start'],
  rendering: ['render.status'],
  qa: ['qa.report', 'qa.matrix', 'qa.beauty', 'spec.validate', 'budget.estimate', 'workflow.run', 'director.evidence', 'director.review', 'director.verdict', 'director.fixplan', 'director.taste', 'director.compare', 'director.benchmarks', 'preview.stills', 'scene.patch', 'spec.set', 'look.set', 'score.set'],
  revising: ['scene.validate', 'render.estimate', 'workflow.resume'],
  delivered: ['project.fork', 'feedback.note', 'brand.memory', 'samples.list', 'workflow.publish']
};

let toolCatalogCache = null;

// Machine-readable catalog for scripts/tool-inventory.mjs and docs.
export function toolCatalog() {
  return toolCatalogCache;
}

const LOOK_PRESETS = {
  cinematic: { grade: { highlights: '#FFE1AE', shadows: '#0B1C33', intensity: 0.16, blackLift: 0.018 }, bloom: 0.18, halation: 0.22, chromatic: 0.28, dof: 0.22, grain: 0.05, vignette: 0.34, camera: { zoom: 0.012, panX: 0.004, panY: 0.003, roll: 0.0015 } },
  clean: { grade: { highlights: '#FFFFFF', shadows: '#101820', intensity: 0.06, blackLift: 0.01 }, bloom: 0.05, halation: 0.04, chromatic: 0.08, dof: 0.05, grain: 0.018, vignette: 0.14, camera: { zoom: 0.004 } },
  noir: { grade: { highlights: '#D9E4FF', shadows: '#05070C', intensity: 0.2, blackLift: 0.008 }, bloom: 0.1, halation: 0.06, chromatic: 0.18, dof: 0.32, grain: 0.085, vignette: 0.5, camera: { zoom: 0.018, panX: 0.006, roll: 0.002 } },
  gold: { grade: { highlights: '#FFE563', shadows: '#241205', intensity: 0.2, blackLift: 0.02 }, bloom: 0.26, halation: 0.3, chromatic: 0.24, dof: 0.18, grain: 0.04, vignette: 0.32, camera: { zoom: 0.01, panY: 0.004 } }
};

function scoreFromShots(spec, preset = 'cinematic') {
  const shots = spec.shotOrder?.length
    ? spec.shotOrder.map(id => ({ id, ...(spec.shots?.[id] || {}) }))
    : Object.entries(spec.shots || {}).map(([id, s]) => ({ id, ...s }));
  const palette = {
    cinematic: { chords: ['Am9', 'Fmaj7', 'Cmaj9', 'G6'], layers: ['pad', 'kick', 'bass', 'hat', 'shaker', 'arp', 'snare'], energy: 0.78, swing: 0.08 },
    drive: { chords: ['Am', 'F', 'C', 'G'], layers: ['pad', 'kick', 'bass', 'hat', 'shaker', 'pluck', 'snare'], energy: 0.9, swing: 0.04 },
    ambient: { chords: ['Am9', 'Fmaj9', 'Cmaj9'], layers: ['pad', 'sub', 'pluck'], energy: 0.38, swing: 0 }
  };
  const p = palette[preset] || palette.cinematic;
  const duration = Number(spec.duration || 15);
  const sections = shots.length
    ? shots.map((s, i) => ({
        t: Number(s.start || 0),
        chords: [p.chords[i % p.chords.length]],
        layers: i === 0 ? p.layers.filter(l => !['kick', 'snare'].includes(l)).concat(['riser']) : p.layers,
        energy: Number((p.energy * (i === 0 ? 0.7 : 1)).toFixed(2))
      }))
    : [{ t: 0, chords: [p.chords[0]], layers: p.layers, energy: p.energy }];
  return {
    bpm: Number(spec.bpm || 100), swing: p.swing, humanize: 0.008, align: 'bar',
    transition: { riser: true, impact: true },
    fx: { reverb: 0.24, delay: 0.08, sidechain: 0.32, saturation: 0.14, widen: 0.28 },
    master: { target: -16, tp: -1.5, lra: 11 },
    sections, outro: true
  };
}

function pack(obj, images = []) {
  return {
    content: [
      { type: 'text', text: JSON.stringify(obj, null, 2) },
      ...images.map(i => ({ type: 'image', data: i.data, mimeType: i.mimeType || 'image/jpeg' }))
    ]
  };
}

function imageBlocks(stills) {
  return (stills || []).slice(0, 4).map(s => ({ data: s.data, mimeType: s.mimeType }));
}

function wrap(fn) {
  return async (args) => {
    try {
      return await fn(args);
    } catch (e) {
      return {
        isError: true,
        content: [{
          type: 'text',
          text: JSON.stringify({
            ok: false,
            code: e.code || 'TOOL_ERROR',
            message: e.message,
            fix: e.fix || 'Check tool arguments and call project.get to see the current stage.'
          }, null, 2)
        }]
      };
    }
  };
}

// ---------------------------------------------------------------------------
// Domain catalog (v0.13 rebuild)
//
// Fine-grained handlers stay in the registry; the MCP surface exposes one tool
// per domain with an `action` argument (25 domains). No legacy aliases remain.
// ---------------------------------------------------------------------------

const DOMAIN_INFO = {
  project: 'Create, inspect and version projects. A work is a film; each project is one version of it.',
  style: 'Search and read the 341-style library; deterministic recommendations.',
  plan: 'Turn a brief into a storyboard or a full creative plan; apply an approved plan.',
  spec: 'Read and edit spec.json fields; validate the spec schema.',
  budget: 'Estimate frames, render time and offline path-trace cost.',
  scene: 'Build, validate or patch the deterministic scene program (HTML + renderAt).',
  preview: 'Render still frames so the agent can look at its own output.',
  render: 'Estimate, start and poll local render jobs.',
  qa: 'Machine QA, revision diffs, heuristic beauty checks and the test matrix.',
  deliver: 'Export final artifacts (needs human approval) and read the provenance manifest.',
  feedback: 'Record human taste feedback into the project decision log.',
  look: 'List or set the declarative look layer (grade, bloom, halation, grain, camera).',
  score: 'Set the declarative score or synthesise a WAV preview.',
  brand: 'Save, load, list or apply a brand kit (look + score).',
  taste: 'Save, load, list or bind the owner taste profile.',
  reference: 'Extract palette and fonts from a reference website.',
  samples: 'List the CC0 one-shot sample library.',
  director: 'Evidence, independent director review, verdicts, fix plans, comparisons and benchmark dials.',
  skill: 'Unified first layer: list, read, recommend, apply and grow reusable methodologies.',
  workflow: 'Create, run, poll, resume or publish reusable workflows.',
  material: 'List, read, recommend or bind OpenPBR material recipes.',
  pathtrace: '[experimental] Inspect or configure the MuTracer path-tracing backend.',
  library: 'Unified second layer: register, classify, curate and reuse assets with licence provenance.'
};

// Tools whose action argument lives inside the standalone handler itself.
const STANDALONE_TOOLS = new Map([
  ['brand.memory', 'brand'],
  ['director.taste', 'taste']
]);

const WRITE_TOOLS = new Set([
  'project.create', 'project.fork',
  'plan.storyboard', 'plan.propose', 'plan.apply', 'plan.story-circle', 'plan.color-script', 'plan.op-rig', 'plan.op-shotlist',
  'spec.set', 'spec.timeline', 'spec.captions', 'feedback.annotate', 'feedback.resolve', 'feedback.update', 'feedback.delete',
  'scene.build', 'scene.patch', 'scene.patch-code',
  'render.start',
  'qa.report',
  'deliver.export',
  'feedback.note',
  'look.set', 'look.color-script', 'score.set',
  'director.evidence', 'director.verdict', 'director.fixplan', 'director.compare', 'director.compare_save',
  'skill.apply', 'skill.draft', 'skill.verify', 'skill.promote', 'skill.deprecate',
  'workflow.create', 'workflow.run', 'workflow.resume', 'workflow.publish',
  'material.apply',
  'pathtrace.configure',
  'library.add', 'library.bind', 'library.remove', 'library.import', 'library.derive', 'library.curate', 'library.instantiate', 'project.import',
  'version.restore'
]);

const WRITE_INNER_ACTIONS = new Map([
  ['brand.memory', new Set(['save', 'apply'])],
  ['director.taste', new Set(['save', 'bind'])]
]);

const REQUEST_ID_RE = /^[A-Za-z0-9_.:-]{1,80}$/;

function isWriteCall(name, args = {}) {
  if (WRITE_INNER_ACTIONS.has(name)) return WRITE_INNER_ACTIONS.get(name).has(args.action);
  if (name === 'spec.timeline') return Array.isArray(args.edits) || Array.isArray(args.order);
  if (name === 'reference.extract') return !!args.apply;
  return WRITE_TOOLS.has(name);
}

function toolError(code, message, extra = {}) {
  return {
    isError: true,
    content: [{
      type: 'text',
      text: JSON.stringify({ ok: false, code, message, ...extra }, null, 2)
    }]
  };
}

function annotateResult(result, fields) {
  if (!result || !Array.isArray(result.content) || !result.content.length) return result;
  const first = result.content[0];
  if (!first || first.type !== 'text') return result;
  try {
    const obj = JSON.parse(first.text);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return result;
    return {
      ...result,
      content: [{ ...first, text: JSON.stringify({ ...obj, ...fields }, null, 2) }, ...result.content.slice(1)]
    };
  } catch {
    return result;
  }
}

function resultJson(result) {
  try {
    const first = result?.content?.find(c => c.type === 'text');
    return first ? JSON.parse(first.text) : null;
  } catch {
    return null;
  }
}

function mergedInputSchema(entries) {
  const fields = new Map();
  for (const entry of entries) {
    for (const [key, value] of Object.entries(entry.def?.inputSchema || {})) {
      if (!fields.has(key)) fields.set(key, []);
      fields.get(key).push(value);
    }
  }
  const shape = {};
  for (const [key, list] of fields) {
    shape[key] = mergedField(list);
  }
  return shape;
}

function mergedField(list) {
  const types = [...new Set(list.map(s => s?._def?.typeName))];
  if (types.length === 1) {
    switch (types[0]) {
      case 'ZodString': return z.string().optional();
      case 'ZodNumber': return z.number().optional();
      case 'ZodBoolean': return z.boolean().optional();
      case 'ZodEnum': return z.enum([...new Set(list.flatMap(s => s._def.values))]).optional();
      case 'ZodArray': return z.array(z.any()).optional();
      case 'ZodAny': return z.any().optional();
      default: break;
    }
  }
  // Objects, unions, defaults and mixed types are re-validated per action.
  return z.any().optional();
}

function buildDomainCatalog(registry) {
  const domains = new Map();
  for (const [name] of registry) {
    if (STANDALONE_TOOLS.has(name)) continue;
    const dot = name.indexOf('.');
    if (dot < 1) continue;
    const domain = name.slice(0, dot);
    const action = name.slice(dot + 1);
    if (!domains.has(domain)) domains.set(domain, []);
    domains.get(domain).push({ action, name, entry: registry.get(name) });
  }
  for (const list of domains.values()) list.sort((a, b) => a.action.localeCompare(b.action));
  return domains;
}

async function guardAndReplay(projectId, name, args, write) {
  if (!write || !projectId) return { blocked: false };
  const rid = args.requestId;
  if (rid && !REQUEST_ID_RE.test(rid)) {
    return { blocked: true, result: toolError('INVALID_REQUEST_ID', 'requestId must match [A-Za-z0-9_.:-]{1,80}.', { applied: false }) };
  }
  if (args.expectedRevision && name !== 'project.fork') {
    let current;
    try { current = (await getProject(projectId)).revision; }
    catch { return { blocked: true, result: toolError('PROJECT_NOT_FOUND', `No project ${projectId}.`, { applied: false }) }; }
    if (args.expectedRevision !== current) {
      return {
        blocked: true,
        result: toolError('REVISION_CONFLICT', `expectedRevision ${args.expectedRevision} does not match current ${current}. Read project.get, then retry.`, {
          applied: false, expectedRevision: args.expectedRevision, currentRevision: current
        })
      };
    }
  }
  if (rid) {
    const cached = await readProjectFile(projectId, `history/requests/${rid}.json`).catch(() => null);
    if (cached) {
      try {
        const obj = JSON.parse(cached);
        return { blocked: true, result: pack({ ...obj, applied: false, replayed: true, requestId: rid }) };
      } catch {
        return { blocked: true, result: toolError('REQUEST_CACHE_CORRUPT', `Cached result for requestId ${rid} is unreadable.`, { applied: false }) };
      }
    }
  }
  return { blocked: false };
}

async function rememberRequest(projectId, requestId, name, result) {
  if (!projectId || !requestId) return;
  const obj = resultJson(result);
  if (!obj || !obj.ok && obj.ok !== undefined) return;
  // Frame previews are large data URLs; the replayed result only needs state.
  delete obj.preview;
  try {
    await writeProjectFile(projectId, `history/requests/${requestId}.json`, JSON.stringify(obj, null, 2));
  } catch (e) {
    log('request cache skipped:', e.message);
  }
}

function registerDomainTools(srv, registry) {
  const domains = buildDomainCatalog(registry);
  for (const [domain, actions] of [...domains].sort((a, b) => a[0].localeCompare(b[0]))) {
    const actionNames = actions.map(a => a.action);
    const shape = {
      action: z.enum(actionNames).describe(`One of: ${actionNames.join(', ')}`),
      expectedRevision: z.string().optional().describe('Optional guard: fail with REVISION_CONFLICT unless the project is still at this revision.'),
      requestId: z.string().optional().describe('Optional idempotency key: replaying the same requestId returns the stored result instead of writing again.'),
      ...mergedInputSchema(actions.map(a => a.entry))
    };
    const info = DOMAIN_INFO[domain] || '';
    const experimental = domain === 'pathtrace' ? ' Marked experimental: not part of the main chain.' : '';
    const writeActions = actions.filter(a => isWriteCall(a.name, { action: a.action, edits: [], order: [] })).map(a => a.action);
    srv.registerTool(domain, {
      description: `${domain} — ${info} Actions: ${actionNames.join(' | ')}.${experimental} Pass action plus that action's own parameters.${writeActions.length ? ` Write actions (${writeActions.join(', ')}) create a new revision and return applied; pass expectedRevision/requestId for safe retries.` : ''}`,
      inputSchema: shape
    }, wrap(async (args = {}) => {
      const { action, expectedRevision, requestId, ...rest } = args;
      const entry = registry.get(`${domain}.${action}`);
      if (!entry) {
        return toolError('UNKNOWN_ACTION', `Unknown action "${action}" for tool "${domain}".`, { applied: false, actions: actionNames });
      }
      let parsed;
      try {
        parsed = z.object(entry.def?.inputSchema || {}).parse(rest);
      } catch (e) {
        return toolError('INVALID_ARGS', e.message, {
          applied: false,
          action,
          issues: (e.issues || []).map(i => ({ path: i.path.join('.'), message: i.message }))
        });
      }
      const write = isWriteCall(entry.name, { ...parsed, action });
      const guard = await guardAndReplay(parsed.projectId, entry.name, { expectedRevision, requestId }, write);
      if (guard.blocked) return guard.result;
      const result = await entry.handler(parsed);
      if (!write) return result;
      if (result?.isError) {
        return annotateResult(result, { applied: 'unknown', action });
      }
      if (requestId && parsed.projectId) {
        await rememberRequest(parsed.projectId, requestId, entry.name, result);
      }
      return annotateResult(result, { applied: true, action });
    }));
  }

  // Standalone tools keep their own inner action enum (brand, taste).
  for (const [handlerName, name] of STANDALONE_TOOLS) {
    const entry = registry.get(handlerName);
    if (!entry) continue;
    const actions = entry.def?.inputSchema?.action?._def?.values || [];
    srv.registerTool(name, {
      description: `${name} — ${DOMAIN_INFO[name] || ''} Actions: ${actions.join(' | ')}. Pass action plus that action's own parameters.`,
      inputSchema: entry.def.inputSchema
    }, wrap(async (args = {}) => {
      const { action, expectedRevision, requestId, ...rest } = args;
      const parsed = { ...rest, action };
      const write = isWriteCall(handlerName, parsed);
      const guard = await guardAndReplay(parsed.projectId, handlerName, { expectedRevision, requestId }, write);
      if (guard.blocked) return guard.result;
      const result = await entry.handler(parsed);
      if (!write) return result;
      if (result?.isError) return annotateResult(result, { applied: 'unknown', action });
      if (requestId && parsed.projectId) await rememberRequest(parsed.projectId, requestId, handlerName, result);
      return annotateResult(result, { applied: true, action });
    }));
  }
  return domains;
}

function withNext(id, extra = {}) {
  return { ...extra, nextTools: NEXT[extra.stage] || [] };
}

function estimateFor(spec, profile = {}) {
  const fps = Number(profile.fps || spec.fps || 30);
  const duration = Number(spec.duration || 15);
  const resolution = profile.resolution || spec.resolution || '1080p';
  const resolutionFactor = resolution === '4K' ? 3 : resolution === '720p' ? 0.5 : 1;
  const tempoFactor = /紧凑|fast|tense/.test(String(spec.stylePrompt || '')) ? 1.2 : 1;
  const perFrame = /^(A|B|C|D|E|F|G|L|V|X)/.test(spec.styleIds?.[0] || '') ? 0.22 : 0.10;
  const render = duration * fps * resolutionFactor * tempoFactor * perFrame;
  const type = spec.audio?.type || 'bgm';
  const audio = type === 'none' ? 0 : type === 'voice' ? 40 + duration * 1.2 : type === 'sfx' ? 10 : type === 'voice+bgm' ? 55 + duration * 1.2 : 15;
  const total = 35 + render + audio + 12;
  return {
    seconds: Math.round(total),
    range: [Math.round(total * 0.8), Math.round(total * 1.3)],
    frames: duration * fps,
    breakdown: { setup: 35, render: Math.round(render), audio: Math.round(audio), encode: 12 },
    profile: { fps, duration, resolution },
    note: 'Estimate from local Chromium + FFmpeg benchmarks on a single machine. Render is local and costs no model tokens.'
  };
}

async function makeStoryboard(id, brief, variants = 3) {
  const meta = await getProject(id);
  const spec = meta.spec;
  const clean = String(brief || spec.brief || spec.title || '一个想法').trim();
  const parts = clean.split(/[。！？!?；;\n]+/).map(s => s.trim()).filter(Boolean);
  const fallback = parts.length < 2 ? clean.split(/[，,、]+/).map(s => s.trim()).filter(Boolean) : parts;
  const segments = (fallback.length ? fallback : [clean]).slice(0, 8);
  const duration = Number(spec.duration || 15);
  const step = duration / segments.length;
  const cameras = ['slow-push', 'orbit', 'whip-pan', 'morph', 'tilt-down', 'dolly-in', 'iris', 'hold'];
  const shots = {};
  const order = [];
  segments.forEach((seg, i) => {
    const sid = `s${String(i + 1).padStart(2, '0')}`;
    order.push(sid);
    shots[sid] = {
      start: Number((i * step).toFixed(2)),
      end: Number(((i + 1) * step).toFixed(2)),
      text: seg.slice(0, 42),
      caption: i === 0 ? spec.title : '',
      camera: cameras[i % cameras.length],
      emphasis: i === segments.length - 1 ? '收束' : ''
    };
  });
  const threeAngles = [
    `讲法 A · 顺序说明：${segments[0]} → 逐步展开 → 给出结论`,
    `讲法 B · 问题驱动：先抛出疑问「为什么会这样？」→ 拆解 → 回答`,
    `讲法 C · 画面先行：用一个连续变形的核心形状贯穿全片，文字只做节拍点`
  ].slice(0, Math.max(1, Math.min(3, variants)));
  spec.shots = shots;
  spec.shotOrder = order;
  spec.threeAngles = threeAngles;
  await saveSpec(id, spec, 'Storyboard scaffold created deterministically; agent should refine it.');
  await advanceStage(id, 'storyboarded');
  return {
    storyboard: { shots, shotOrder: order, bpm: spec.bpm },
    threeAngles,
    note: 'This is a scaffold, not generated prose. Your agent should improve wording, camera and beats before scene.build.'
  };
}

export async function registerTools(server) {
  const srv = server instanceof McpServer ? server : new McpServer({ name: 'codevideo', version: '0.1.0' });
  // Handlers are collected first, then exposed as 25 domain tools with an action enum.
  const registry = new Map();
  const defineTool = (name, def, handler) => {
    registry.set(name, { name, def, handler });
  };

  defineTool('project.create', {
    description: 'Create a new code-video project workspace with an initial spec. No model is called.',
    inputSchema: {
      title: z.string().describe('Video title'),
      brief: z.string().describe('What the video should say/do, in the user\'s own words'),
      aspect: z.enum(['16:9', '9:16', '1:1', '4:3']).optional(),
      duration: z.number().min(2).max(config.maxDuration).optional(),
      fps: z.number().min(12).max(60).optional(),
      resolution: z.enum(['720p', '1080p', '4K']).optional(),
      bpm: z.number().min(40).max(200).optional(),
      styleIds: z.array(z.string()).optional(),
      audio: z.object({ type: z.enum(['none', 'bgm', 'sfx', 'voice', 'voice+bgm']).optional(), music: z.string().optional() }).optional(),
      workId: z.string().optional().describe('Add this project as a new version of an existing work.'),
      versionNote: z.string().optional().describe('What changed in this version.')
    }
  }, wrap(async (a) => {
    const r = await createProject(a);
    const work = await attachProject({ projectId: r.projectId, workId: a.workId || null, note: a.versionNote || '' });
    log('created', r.projectId, 'work', work.id);
    return pack(withNext(r.projectId, {
      ...r, stage: 'brief', workId: work.id,
      versionNo: work.versions[work.versions.length - 1].no, work
    }));
  }));

  defineTool('project.works', {
    description: 'List works (films) with their versions, newest first. One work groups every iteration of the same film.',
    inputSchema: { keyword: z.string().optional(), limit: z.number().min(1).max(200).optional() }
  }, wrap(async ({ keyword, limit }) => pack({
    ok: true, works: await listWorks({ keyword: keyword || '', limit: limit || 100 })
  })));

  defineTool('project.work', {
    description: 'Read one work with its full version list, or resolve the work a project belongs to.',
    inputSchema: { workId: z.string().optional(), projectId: z.string().optional() }
  }, wrap(async ({ workId, projectId }) => {
    if (!workId && !projectId) throw Object.assign(new Error('workId or projectId required'), { code: 'WORK_ID_REQUIRED' });
    const work = workId ? await readWork(workId) : await workOfProject(projectId);
    if (!work) throw Object.assign(new Error(`No work for ${projectId}`), { code: 'WORK_NOT_FOUND' });
    return pack({ ok: true, work });
  }));

  defineTool('project.get', {
    description: 'Get a compact project state snapshot: stage, revision, spec summary, artifacts, QA summary.',
    inputSchema: { projectId: z.string(), include: z.array(z.enum(['spec', 'qa', 'history', 'artifacts'])).optional() }
  }, wrap(async ({ projectId, include = [] }) => {
    const meta = await getProject(projectId);
    const qa = include.includes('qa') ? await readQa(projectId) : null;
    const out = {
      projectId, title: meta.title, stage: meta.stage, revision: meta.revision,
      spec: include.includes('spec') ? meta.spec : {
        title: meta.spec.title, brief: meta.spec.brief, aspect: meta.spec.aspect,
        duration: meta.spec.duration, styleIds: meta.spec.styleIds, shotCount: meta.spec.shotOrder?.length || 0
      },
      qa,
      history: include.includes('history') ? await readProjectFile(projectId, 'history/decisions.md').catch(() => '') : undefined,
      artifacts: include.includes('artifacts') ? await formatArtifacts(projectId, meta.revision) : undefined,
      nextTools: NEXT[meta.stage] || []
    };
    return pack(out);
  }));

  defineTool('project.fork', {
    description: 'Create the next VERSION of the same film: copy the project into a new project under the same work, keeping workId and title.',
    inputSchema: { projectId: z.string(), note: z.string().optional(), name: z.string().optional() }
  }, wrap(async ({ projectId, note, name }) => {
    const r = await createVersion({ projectId, note: note || '', name: name || null });
    return pack(withNext(r.projectId, { ...r, stage: 'brief' }));
  }));

  defineTool('style.list', {
    description: 'Search the 341-style library. Returns compact metadata and thumbnail availability.',
    inputSchema: {
      category: z.string().optional(), series: z.string().optional(), keyword: z.string().optional(),
      availableOnly: z.boolean().optional(), limit: z.number().min(1).max(341).optional()
    }
  }, wrap(async (a) => pack(await styleList(a))));

  defineTool('style.read', {
    description: 'Read one style: prompt template, palette hints, still image path, license and upstream.',
    inputSchema: { styleId: z.string() }
  }, wrap(async ({ styleId }) => pack(await styleRead(styleId))));

  defineTool('style.recommend', {
    description: 'Retrieval-based style recommendation from the brief. No model; scores tags/descriptions/fit.',
    inputSchema: { brief: z.string(), aspect: z.string().optional(), topK: z.number().min(1).max(20).optional() }
  }, wrap(async (a) => pack(await styleRecommend(a))));

  defineTool('plan.storyboard', {
    description: 'Create a deterministic storyboard scaffold from the brief: shots, timings, camera moves and three narration angles.',
    inputSchema: { projectId: z.string(), brief: z.string().optional(), variants: z.number().min(1).max(3).optional() }
  }, wrap(async ({ projectId, brief, variants = 3 }) => pack(withNext(projectId, { projectId, ...(await makeStoryboard(projectId, brief, variants)) }))));

  defineTool('plan.story-circle', {
    description: 'Lay out the eight story-circle beats on the shot timeline. Writes spec.storyCircle with beat/shot/t and does not move shots automatically.',
    inputSchema: {
      projectId: z.string(),
      beats: z.array(z.object({ beat: z.string(), shotId: z.string().optional(), t: z.number().optional(), note: z.string().optional() })).min(1)
    }
  }, wrap(async ({ projectId, beats }) => {
    const meta = await getProject(projectId);
    const spec = JSON.parse(JSON.stringify(meta.spec || {}));
    const names = ['you', 'need', 'go', 'search', 'find', 'take', 'return', 'change'];
    const normalized = beats.map((b, i) => ({
      beat: names[i] || String(b.beat || i + 1),
      shotId: b.shotId || null,
      t: Number(b.t ?? 0),
      note: String(b.note || '').slice(0, 300)
    }));
    spec.storyCircle = normalized;
    await saveSpec(projectId, spec, 'plan.story-circle');
    const revision = await nextRevision(projectId, 'plan.story-circle');
    return pack(withNext(projectId, { projectId, revision, beats: normalized }));
  }));

  defineTool('plan.op-rig', {
    description: 'Write the original OP character rig: skeleton nodes, poses and action keyframes into spec.op.cast/poses/actions.',
    inputSchema: {
      projectId: z.string(),
      cast: z.array(z.object({ id: z.string(), height: z.number().optional(), palette: z.record(z.any()).optional() })).min(1),
      poses: z.record(z.record(z.number())),
      actions: z.record(z.array(z.object({ t: z.number(), pose: z.string(), easing: z.string().optional() })))
    }
  }, wrap(async ({ projectId, cast, poses, actions }) => {
    const meta = await getProject(projectId);
    const spec = JSON.parse(JSON.stringify(meta.spec || {}));
    spec.op = spec.op || {};
    spec.op.cast = cast; spec.op.poses = poses; spec.op.actions = actions;
    await saveSpec(projectId, spec, 'plan.op-rig');
    const revision = await nextRevision(projectId, 'plan.op-rig');
    return pack(withNext(projectId, { projectId, revision, cast: cast.length, poses: Object.keys(poses).length, actions: Object.keys(actions).length }));
  }));

  defineTool('plan.color-script', {
    description: 'Write a scene-by-scene color script (shotId, hue, temp, saturation, reason). Look.apply can consume it later; kept in spec as the single source of truth.',
    inputSchema: {
      projectId: z.string(),
      shots: z.array(z.object({
        shotId: z.string(), hue: z.string().optional(), temp: z.string().optional(),
        saturation: z.number().min(0).max(2).optional(), reason: z.string().optional()
      })).min(1)
    }
  }, wrap(async ({ projectId, shots }) => {
    const meta = await getProject(projectId);
    const spec = JSON.parse(JSON.stringify(meta.spec || {}));
    spec.colorScript = shots.map(s => ({
      shotId: s.shotId, hue: s.hue || '', temp: s.temp || 'neutral',
      saturation: Number(s.saturation ?? 1), reason: String(s.reason || '').slice(0, 300)
    }));
    await saveSpec(projectId, spec, 'plan.color-script');
    const revision = await nextRevision(projectId, 'plan.color-script');
    return pack(withNext(projectId, { projectId, revision, shots: spec.colorScript }));
  }));

  defineTool('plan.op-shotlist', {
    description: 'Write the beat-synced OP shot list into spec.op.shotlist: each shot has time, camera move, character action, background, fx and title.',
    inputSchema: {
      projectId: z.string(),
      shots: z.array(z.object({
        t0: z.number(), t1: z.number(), name: z.string().optional(),
        camera: z.object({ x: z.number().optional(), y: z.number().optional(), zoom: z.number().optional(), rot: z.number().optional(), shake: z.number().optional(), move: z.string().optional() }).optional(),
        cast: z.array(z.object({ id: z.string(), action: z.string().optional(), x: z.number().optional(), y: z.number().optional() })).optional(),
        bg: z.string().optional(), fx: z.array(z.string()).optional(), title: z.string().optional()
      })).min(1)
    }
  }, wrap(async ({ projectId, shots }) => {
    const meta = await getProject(projectId);
    const spec = JSON.parse(JSON.stringify(meta.spec || {}));
    spec.op = spec.op || {};
    spec.op.shotlist = shots.sort((a, b) => a.t0 - b.t0);
    await saveSpec(projectId, spec, 'plan.op-shotlist');
    const revision = await nextRevision(projectId, 'plan.op-shotlist');
    return pack(withNext(projectId, { projectId, revision, shots: shots.length, span: [shots[0].t0, shots[shots.length - 1].t1] }));
  }));

  defineTool('spec.timeline', {
    description: 'Shot timeline (start/end/duration/text/camera per shot). Without edits or order it reads; with them it writes one revision. Ripple on duration, boundary move via endAt, reorder re-packs from t=0. Shares its code path with the workbench timeline.',
    inputSchema: {
      projectId: z.string(),
      edits: z.array(z.object({
        shotId: z.string(),
        duration: z.number().optional(),
        endAt: z.number().optional(),
        text: z.string().optional(),
        caption: z.string().optional(),
        camera: z.enum(['static', 'slow-push', 'pull-back', 'pan-left', 'pan-right']).optional(),
        layout: z.union([z.null(), z.object({ x: z.number(), y: z.number() })]).optional().describe('text anchor, 0..1 of the frame; null restores the default'),
        shape: z.union([z.null(), z.object({ x: z.number(), y: z.number() })]).optional().describe('centre of the background shape, 0..1; null restores the default'),
        cameraAmount: z.union([z.null(), z.number().min(0.25).max(2)]).optional().describe('scales the camera move; 1 is the default'),
        transition: z.union([z.null(), z.object({
          type: z.enum(['polygon', 'dip', 'wipe-left', 'wipe-right', 'dissolve', 'cut']).optional(),
          duration: z.number().min(0.02).max(0.6).optional()
        })]).optional()
      })).optional(),
      order: z.array(z.string()).optional(),
      note: z.string().optional()
    }
  }, wrap(async ({ projectId, edits, order, note }) => {
    if (!edits && !order) return pack(withNext(projectId, await readTimeline(projectId)));
    return pack(withNext(projectId, await editTimeline(projectId, { edits: edits || [], order: order || null, note: note || '' })));
  }));

  defineTool('spec.set', {
    description: 'Fine-grained edit of one spec field (e.g. shots.s03.caption, bpm, constraints.safeInset). Creates a new revision.',
    inputSchema: { projectId: z.string(), path: z.string(), value: z.any() }
  }, wrap(async ({ projectId, path: p, value }) => {
    const meta = await getProject(projectId);
    const spec = JSON.parse(JSON.stringify(meta.spec));
    const before = getPath(spec, p);
    setPath(spec, p, value);
    assertValidSpec(spec, `spec.set ${p}`);
    await saveSpec(projectId, spec, `spec.set ${p}: ${JSON.stringify(before)} -> ${JSON.stringify(value)}`);
    const rev = await nextRevision(projectId, `spec.set ${p}`);
    let preview = [];
    if (await projectFileExists(projectId, 'scene/index.html')) {
      try { preview = imageBlocks(await renderStills(projectId, [Number(spec.duration || 15) * 0.5], { ...previewSize(spec, 640), save: true })); } catch (e) { log('preview skipped:', e.message); }
    }
    return pack(withNext(projectId, { projectId, revision: rev, path: p, before, after: value, stage: meta.stage, preview }), preview);
  }));

  defineTool('spec.validate', {
    description: 'Validate spec.json against the declared schema. Advisory warnings do not block.',
    inputSchema: { projectId: z.string() }
  }, wrap(async ({ projectId }) => {
    const { spec } = await getProject(projectId);
    return pack(withNext(projectId, { projectId, ...validateSpec(spec) }));
  }));

  defineTool('budget.estimate', {
    description: 'Estimate render time, frames and method/effect overhead for a spec and optional profile.',
    inputSchema: {
      projectId: z.string(),
      profile: z.object({
        fps: z.number().optional(), resolution: z.enum(['720p', '1080p', '4K']).optional()
      }).optional()
    }
  }, wrap(async ({ projectId, profile = {} }) => {
    const { spec } = await getProject(projectId);
    return pack({ projectId, ...estimateBudget(spec, profile) });
  }));

  defineTool('scene.build', {
    description: 'Build the scene program. mode=template compiles spec into deterministic code; mode=custom accepts agent-written HTML and validates it.',
    inputSchema: {
      projectId: z.string(),
      mode: z.enum(['template', 'custom', 'pathtrace', 'op']).default('template'),
      code: z.string().optional().describe('Required for custom mode: full HTML with window.__ready and window.renderAt(t)')
    }
  }, wrap(async ({ projectId, mode = 'template', code }) => {
    const meta = await getProject(projectId);
    const spec = meta.spec;
    let source;
    if (mode === 'op') {
      const built = await buildOpScene(projectId);
      await advanceStage(projectId, 'built');
      const revision = await nextRevision(projectId, 'scene.build(op)');
      const stills = await renderStills(projectId, [Number(meta.spec?.duration || 92) * 0.5], { ...previewSize(meta.spec, 640), save: true });
      return pack(withNext(projectId, { projectId, revision, ...built, stage: 'built' }, imageBlocks(stills)));
    }
    if (mode === 'pathtrace') {
      spec.renderer = 'webgpu-pathtrace';
      spec.sceneMode = 'pathtrace';
      const built = await buildPathtraceScene(projectId, spec);
      await saveSpec(projectId, spec, 'scene.build(pathtrace)');
      await advanceStage(projectId, 'built');
      const revision = await nextRevision(projectId, 'scene.build(pathtrace)');
      const d = Number(spec.duration || 15);
      const stills = await renderStills(projectId, [d * 0.5], { ...previewSize(spec, 640), save: true });
      await makeContactSheet(projectId, stills.map(s => s.path), artifactPath(projectId, meta.revision, 'contact.png'));
      await advanceStage(projectId, 'previewed');
      return pack(withNext(projectId, {
        projectId, ok: true, mode: 'pathtrace', built, revision,
        previewPaths: stills.map(s => s.path), stage: 'previewed',
        note: 'Path-trace preview uses previewSamples; final render uses samples. See budget.estimate for offline hours.'
      }), imageBlocks(stills));
    }
    if (mode === 'custom') {
      if (!code) throw Object.assign(new Error('custom mode requires code'), { code: 'CODE_REQUIRED' });
      source = code;
      spec.sceneMode = 'custom';
    } else {
      source = await compileTemplateScene(projectId, spec);
      spec.sceneMode = 'template';
    }
    if (mode === 'custom') await writeProjectFile(projectId, 'scene/index.html', source);
    await saveSpec(projectId, spec, `scene.build(${mode})`);
    const validation = await validateScene(projectId);
    if (!validation.ok) {
      return pack({ projectId, ok: false, validation, fix: 'Fix the listed errors and call scene.build(mode:"custom", code) again.' });
    }
    await advanceStage(projectId, 'built');
    const revision = await nextRevision(projectId, `scene.build(${mode})`);
    const d = Number(spec.duration || 15);
    const stills = await renderStills(projectId, [d * 0.15, d * 0.5, d * 0.85], { ...previewSize(spec, 640), save: true });
    await makeContactSheet(projectId, stills.map(s => s.path), artifactPath(projectId, meta.revision, 'contact.png'));
    await advanceStage(projectId, 'previewed');
    return pack(withNext(projectId, {
      projectId, ok: true, mode, revision, validation: { ok: true, warnings: validation.warnings, anchors: validation.anchors.length },
      previewPaths: stills.map(s => s.path), stage: 'previewed'
    }), imageBlocks(stills));
  }));

  defineTool('scene.validate', {
    description: 'Static + runtime validation: forbidden non-deterministic APIs, renderAt contract, semantic anchors, double-render hash check.',
    inputSchema: { projectId: z.string() }
  }, wrap(async ({ projectId }) => pack(await validateScene(projectId))));

  defineTool('scene.patch-code', {
    description: 'Apply the same literal find/replace patches used by preview.whatif to the saved custom scene and persist once with a new revision. Prefer previewing patches first.',
    inputSchema: {
      projectId: z.string(),
      patches: z.array(z.object({ find: z.string().min(1), replace: z.string(), all: z.boolean().optional() })).min(1),
      note: z.string().optional()
    }
  }, wrap(async ({ projectId, patches, note }) => {
    const saved = await readProjectFile(projectId, 'scene/index.html').catch(() => null);
    if (!saved) throw Object.assign(new Error('no scene to patch'), { code: 'NO_SCENE' });
    const { code, applied } = applyCodePatches(saved, patches);
    if (!applied.some(a => a.changed)) throw Object.assign(new Error('none of the patches matched'), { code: 'NO_MATCH', applied: false });
    await writeProjectFile(projectId, 'scene/index.html', code);
    const meta = await getProject(projectId);
    const spec = JSON.parse(JSON.stringify(meta.spec || {}));
    spec.sceneMode = 'custom';
    await saveSpec(projectId, spec, note || 'scene.patch-code');
    const revision = await nextRevision(projectId, note || `scene.patch-code (${applied.filter(a => a.changed).length} patches)`);
    return pack(withNext(projectId, { projectId, revision, applied, sceneMode: 'custom' }));
  }));

  defineTool('scene.patch', {
    description: 'Fine-grained scene edit by semantic anchor (shotId/elementId) or literal match. Creates a new revision and returns preview frames.',
    inputSchema: {
      projectId: z.string(),
      target: z.object({
        shotId: z.string().optional(), elementId: z.string().optional(),
        file: z.string().optional(), match: z.string().optional()
      }),
      op: z.enum(['replace', 'insert', 'delete', 'whole']).default('replace'),
      content: z.string().default('')
    }
  }, wrap(async ({ projectId, target, op = 'replace', content = '' }) => {
    const patched = await patchScene(projectId, { target, op, content });
    await writeProjectFile(projectId, patched.rel, patched.content);
    const validation = await validateScene(projectId);
    const rev = await nextRevision(projectId, `scene.patch ${target.shotId || target.match || patched.rel}`);
    await advanceStage(projectId, 'built');
    let preview = [];
    if (validation.ok) {
      const d = Number((await getProject(projectId)).spec.duration || 15);
      preview = imageBlocks(await renderStills(projectId, [d * 0.5], { ...previewSize((await getProject(projectId)).spec, 640), save: true }));
      await advanceStage(projectId, 'previewed');
    }
    return pack(withNext(projectId, { projectId, revision: rev, file: patched.rel, validation, stage: validation.ok ? 'previewed' : 'built' }), preview);
  }));

  defineTool('preview.stills', {
    description: 'Render specific times to JPEG frames. Returns image blocks so the agent can actually see its own output.',
    inputSchema: { projectId: z.string(), times: z.array(z.number()).optional(), contactSheet: z.boolean().optional() }
  }, wrap(async ({ projectId, times }) => {
    const meta = await getProject(projectId);
    const d = Number(meta.spec.duration || 15);
    const ts = times?.length ? times : [d * 0.15, d * 0.5, d * 0.85];
    const stills = await renderStills(projectId, ts, { ...previewSize(meta.spec, 960), save: true });
    const contact = await makeContactSheet(projectId, stills.map(s => s.path), artifactPath(projectId, meta.revision, 'contact.png'));
    return pack({ projectId, revision: meta.revision, contactSheet: contact, frames: stills.map(({ t, path, sha256: h }) => ({ t, path, sha256: h })) }, imageBlocks(stills));
  }));

  defineTool('preview.whatif', {
    description: 'Fast coding loop: render candidate scene code or spec edits in a scratch project, compare with the saved frames, run layout/contrast checks — without writing to the project or creating a revision. Keep changes later with scene.build/spec.set.',
    inputSchema: {
      projectId: z.string(),
      code: z.string().optional().describe('candidate full custom scene HTML with window.renderAt(t)'),
      patches: z.array(z.object({
        find: z.string().min(1), replace: z.string(), all: z.boolean().optional()
      })).optional().describe('literal find/replace patches applied to the saved scene HTML — avoids resending the whole file'),
      specEdits: z.array(z.object({ path: z.string(), value: z.any() })).optional().describe('candidate spec changes, e.g. {path:"shots.s01.text", value:"..."}'),
      times: z.array(z.number()).optional(),
      width: z.number().min(160).max(1920).optional(),
      height: z.number().min(90).max(1080).optional(),
      compare: z.boolean().optional(),
      checks: z.boolean().optional(),
      annotationId: z.string().optional().describe('focus the preview on this review note: include its exact time and return a crop of its picture region'),
      perBeat: z.boolean().optional().describe('sample one frame per beat/bar automatically (from spec.bpm) instead of choosing times')
    }
  }, wrap(async (a) => {
    const { result, images } = await whatIf(a.projectId, a);
    return pack(result, images);
  }));

  defineTool('render.estimate', {
    description: 'Estimate render time for the current spec/profile before spending time on a full render.',
    inputSchema: { projectId: z.string(), profile: z.object({ fps: z.number().optional(), resolution: z.enum(['720p', '1080p', '4K']).optional() }).optional() }
  }, wrap(async ({ projectId, profile = {} }) => {
    const { spec } = await getProject(projectId);
    const est = estimateFor(spec, profile);
    await advanceStage(projectId, 'estimated');
    return pack(withNext(projectId, { projectId, ...est, stage: 'estimated' }));
  }));

  defineTool('render.start', {
    description: 'Start an async local render job. Prefer low-res/short preview first; full render is frame-by-frame Chromium + FFmpeg.',
    inputSchema: {
      projectId: z.string(),
      range: z.tuple([z.number(), z.number()]).optional(),
      profile: z.object({
        fps: z.number().optional(), resolution: z.enum(['720p', '1080p', '4K']).optional(),
        quality: z.enum(['standard', 'high']).optional(),
        motionBlur: z.boolean().optional()
      }).optional(),
      requireApproval: z.boolean().optional(),
      approvalToken: z.string().optional()
    }
  }, wrap(async ({ projectId, range, profile = {}, requireApproval = false, approvalToken }) => {
    if (requireApproval && !(await checkApproval(projectId, null, approvalToken))) {
      throw Object.assign(new Error('Human approval required. Ask the user to confirm in the web workbench, then pass approvalToken.'), { code: 'APPROVAL_REQUIRED' });
    }
    const rev = await nextRevision(projectId, 'render');
    const jobId = jobs.start({ id: projectId, revision: rev, range, profile });
    await advanceStage(projectId, 'rendering');
    return pack(withNext(projectId, { projectId, revision: rev, jobId, status: 'queued', stage: 'rendering', nextTools: ['render.status'] }));
  }));

  defineTool('render.status', {
    description: 'Poll an async render job. Returns progress, ETA and final artifact paths when done.',
    inputSchema: { jobId: z.string() }
  }, wrap(async ({ jobId }) => {
    const j = jobs.status(jobId);
    if (j.status === 'done') {
      await advanceStage(j.projectId, 'qa');
      const hashes = jobs.hashes(jobId);
      if (hashes) await attachFrameHashes(j.projectId, j.revision, hashes);
    }
    return pack(withNext(j.projectId, { ...j, stage: j.status === 'done' ? 'qa' : 'rendering' }));
  }));

  defineTool('qa.report', {
    description: 'Machine QA: black/frozen frames, safe zone, loudness, determinism, contact sheet and explicit notVerified list.',
    inputSchema: { projectId: z.string(), revision: z.string().optional(), jobId: z.string().optional(), fast: z.boolean().optional() }
  }, wrap(async ({ projectId, revision, jobId, fast = false }) => {
    let rev = revision;
    let hashes = null;
    if (jobId) {
      const j = jobs.status(jobId);
      rev = j.revision;
      hashes = jobs.hashes(jobId);
    }
    const report = await qaReport(projectId, { revision: rev, frameHashes: hashes, fast });
    if (hashes && report.status !== 'no-video') await attachFrameHashes(projectId, rev || (await getProject(projectId)).revision, hashes);
    return pack({ projectId, ...report, nextTools: report.status === 'pass' ? ['deliver.export'] : ['preview.stills', 'scene.patch', 'spec.set'] });
  }));

  defineTool('qa.diff', {
    description: 'Compare two revisions frame-by-frame; shows which shots actually changed.',
    inputSchema: { projectId: z.string(), a: z.string(), b: z.string() }
  }, wrap(async (a) => pack(await qaDiff(a.projectId, a.a, a.b))));

  defineTool('deliver.export', {
    description: 'Export final artifacts. Requires a human approvalToken issued by the web workbench.',
    inputSchema: {
      projectId: z.string(), revision: z.string().optional(),
      formats: z.array(z.enum(['mp4', 'mov', 'gif', 'webm'])).optional(),
      approvalToken: z.string().describe('Token from the workbench Approve button')
    }
  }, wrap(async ({ projectId, revision, formats = ['mp4'], approvalToken }) => {
    const meta = await getProject(projectId);
    const rev = revision || meta.revision;
    if (!(await checkApproval(projectId, rev, approvalToken))) {
      throw Object.assign(new Error('Valid human approvalToken required for export. Open the workbench and approve this revision.'), { code: 'APPROVAL_REQUIRED' });
    }
    const src = artifactPath(projectId, rev, 'out.mp4');
    if (!(await projectFileExists(projectId, path.relative(meta.dir, src)))) {
      throw Object.assign(new Error('No out.mp4 at this revision'), { code: 'NO_ARTIFACT' });
    }
    const outDir = path.join(meta.dir, 'deliverables', rev);
    await fsp.mkdir(outDir, { recursive: true });
    const verification = await readVerify(projectId, rev);
    const artifacts = [];
    for (const fmt of formats) {
      const target = path.join(outDir, `final_${rev}.${fmt}`);
      if (fmt === 'mp4') await fsp.copyFile(src, target);
      else {
        const { findFfmpeg } = await import('./config.js');
        await exec(findFfmpeg(), ['-y', '-v', 'error', '-i', src, target]);
      }
      const st = await fsp.stat(target);
      artifacts.push({ format: fmt, path: target, bytes: st.size, human: humanBytes(st.size) });
    }
    if (verification) {
      const target = path.join(outDir, 'verify.json');
      await fsp.writeFile(target, JSON.stringify(verification, null, 2));
    }
    const manifest = await buildManifest(projectId, rev, artifacts);
    manifest.verification = verification
      ? { ok: verification.ok, checks: verification.checks?.length || 0, problems: verification.problems || [], path: 'verify.json' }
      : { ok: null, note: 'no verify.json at this revision; run verify(action:"run")' };
    await fsp.writeFile(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
    await advanceStage(projectId, 'delivered');
    return pack(withNext(projectId, {
      projectId, revision: rev, artifacts,
      verification: manifest.verification,
      manifest: path.join(outDir, 'manifest.json'), stage: 'delivered'
    }));
  }));

  defineTool('deliver.manifest', {
    description: 'Licensing/provenance manifest for a revision: styles, licenses, upstream, fonts, generation skill.',
    inputSchema: { projectId: z.string(), revision: z.string().optional() }
  }, wrap(async ({ projectId, revision }) => pack(await buildManifest(projectId, revision, []))));

  defineTool('feedback.annotate', {
    description: 'Pin a review note to a time in the video. Stored with the shot it falls in and the revision it was written against. Does not create a revision.',
    inputSchema: {
      projectId: z.string(), t: z.number(), text: z.string(), author: z.string().optional(),
      region: z.object({ x: z.number(), y: z.number() }).optional().describe('point in the frame, 0..1'),
      scope: z.enum(['visual', 'audio', 'both']).optional().describe('does the note concern the picture, the sound, or both? defaults to both')
    }
  }, wrap(async (a) => pack(withNext(a.projectId, await addAnnotation(a.projectId, a)))));

  defineTool('feedback.annotations', {
    description: 'List time-pinned review notes with status counts; notes from an older revision are flagged stale.',
    inputSchema: { projectId: z.string(), status: z.enum(['open', 'resolved', 'wontfix']).optional(), since: z.string().optional().describe('return only notes created after this cursor (the previous result cursor)') }
  }, wrap(async ({ projectId, status, since }) => pack(withNext(projectId, await listAnnotations(projectId, { status: status || null, since: since || null })))));

  defineTool('feedback.fixcards', {
    description: 'Turn open time-pinned notes into fix cards: instruction, suggested tools, what must not change, and how to validate. Writes reviews/fixcards.json; does not change the project.',
    inputSchema: { projectId: z.string() }
  }, wrap(async ({ projectId }) => pack(withNext(projectId, await buildFixCards(projectId)))));

  defineTool('feedback.update', {
    description: 'Edit an OPEN review note (text, scope, region). Resolved/wontfix notes are locked.',
    inputSchema: {
      projectId: z.string(), id: z.string(), text: z.string().optional(),
      scope: z.enum(['visual', 'audio', 'both']).optional(),
      region: z.union([z.null(), z.object({ x: z.number(), y: z.number() })]).optional()
    }
  }, wrap(async (a) => pack(withNext(a.projectId, await updateAnnotation(a.projectId, a.id, a)))));

  defineTool('feedback.delete', {
    description: 'Delete an OPEN review note. Resolved/wontfix notes are locked.',
    inputSchema: { projectId: z.string(), id: z.string() }
  }, wrap(async ({ projectId, id }) => pack(withNext(projectId, await deleteAnnotation(projectId, id)))));

  defineTool('feedback.resolve', {
    description: 'Mark a time-pinned note as resolved or wontfix, with the resolution that was applied.',
    inputSchema: { projectId: z.string(), id: z.string(), status: z.enum(['resolved', 'wontfix']).optional(), resolution: z.string().optional() }
  }, wrap(async ({ projectId, id, status, resolution }) => pack(withNext(projectId, await resolveAnnotation(projectId, id, { status: status || 'resolved', resolution: resolution || '' })))));

  defineTool('feedback.note', {
    description: 'Record human taste feedback into history/decisions.md for future iterations.',
    inputSchema: { projectId: z.string(), revision: z.string().optional(), note: z.string(), author: z.string().optional() }
  }, wrap(async ({ projectId, revision, note, author = 'human' }) => {
    await appendDecision(projectId, `[${author}${revision ? '@' + revision : ''}] ${note}`);
    return pack({ projectId, savedTo: path.join(projectDir(projectId), 'history/decisions.md'), ok: true });
  }));

  defineTool('version.list', {
    description: 'List revision snapshots with restorability. Every write creates one; blobs are content-addressed and gzipped.',
    inputSchema: { projectId: z.string(), deep: z.boolean().default(true) }
  }, wrap(async ({ projectId, deep }) => pack(withNext(projectId, await listVersions(projectId, { deep })))));

  defineTool('version.read', {
    description: 'Read one snapshot manifest, optionally the exact bytes of a file at that revision.',
    inputSchema: {
      projectId: z.string(), revision: z.string(),
      path: z.string().optional(), includeContent: z.boolean().default(false)
    }
  }, wrap(async ({ projectId, revision, path: rel = '', includeContent }) => {
    return pack(withNext(projectId, await readVersion(projectId, revision, { rel, includeContent })));
  }));

  defineTool('version.restore', {
    description: 'Restore spec.json and scene/** from a snapshot. Creates a new revision; history is never rewritten.',
    inputSchema: { projectId: z.string(), revision: z.string(), note: z.string().optional() }
  }, wrap(async ({ projectId, revision, note = '' }) => {
    const r = await restoreVersion(projectId, revision, { note });
    return pack(withNext(projectId, { ok: true, ...r, stage: 'built' }));
  }));

  defineTool('version.snapshot', {
    description: 'Capture a snapshot of the current revision without changing it. Usually unnecessary: every write snapshots itself.',
    inputSchema: { projectId: z.string(), note: z.string().optional() }
  }, wrap(async ({ projectId, note = '' }) => {
    const meta = await getProject(projectId);
    const manifest = await ensureCurrentSnapshot(projectId).then(() => captureSnapshot(projectId, meta.revision, { note: note || 'manual snapshot' }));
    return pack(withNext(projectId, {
      ok: true, projectId, revision: meta.revision,
      files: manifest.files.length, sceneFiles: manifest.counts.scene,
      bytes: manifest.totalBytes, storedBytes: manifest.storedBytes
    }));
  }));

  defineTool('verify.render', {
    description: 'Technically verify a rendered out.mp4: ffprobe container/streams, resolution, fps, duration, full decode and first/middle/last seek. Writes renders/<rev>/verify.json.',
    inputSchema: {
      projectId: z.string(), revision: z.string().optional(),
      expected: z.object({
        fps: z.number().optional(), width: z.number().optional(),
        height: z.number().optional(), frames: z.number().optional()
      }).optional()
    }
  }, wrap(async ({ projectId, revision, expected }) => {
    const result = await verifyRender(projectId, revision || null, { expected: expected || null });
    return pack(withNext(projectId, result));
  }));

  defineTool('verify.read', {
    description: 'Read the stored verification report for a revision, if one exists.',
    inputSchema: { projectId: z.string(), revision: z.string().optional() }
  }, wrap(async ({ projectId, revision }) => {
    const meta = await getProject(projectId);
    const rev = revision || meta.revision;
    const report = await readVerify(projectId, rev);
    if (!report) throw Object.assign(new Error(`No verification report for ${rev}; run verify(action:"run")`), { code: 'VERIFY_MISSING' });
    return pack(withNext(projectId, { ...report, found: true }));
  }));

  defineTool('verify.layout', {
    description: 'Text layout check in Chrome: records every drawn text box at sampled times and reports anything crossing the safe zone (constraints.safeInset).',
    inputSchema: { projectId: z.string(), times: z.array(z.number()).optional() }
  }, wrap(async ({ projectId, times }) => pack(withNext(projectId, await checkTextLayout(projectId, { times: times || null })))));

  defineTool('verify.reproduce', {
    description: 'Re-render this project on this machine with the settings the source recorded and compare every frame hash. Reports match or the first mismatching frame, and the environment differences from the archive. Writes render/reproduce.json.',
    inputSchema: { projectId: z.string(), revision: z.string().optional() }
  }, wrap(async ({ projectId, revision }) => pack(withNext(projectId, await reproduceRender(projectId, { revision: revision || null })))));

  defineTool('verify.lint', {
    description: 'Unified project lint: spec schema plus scene structure. runtime:true also opens Chrome for a determinism check.',
    inputSchema: { projectId: z.string(), runtime: z.boolean().default(false) }
  }, wrap(async ({ projectId, runtime }) => {
    const r = await lintProject(projectId, { runtime });
    return pack(withNext(projectId, r));
  }));

  async function applySpecChange(projectId, note, mutator, previewAt = null) {
    const meta = await getProject(projectId);
    const spec = JSON.parse(JSON.stringify(meta.spec || {}));
    mutator(spec);
    await saveSpec(projectId, spec, note);
    const revision = await nextRevision(projectId, note);
    let preview = [];
    if (previewAt != null && await projectFileExists(projectId, 'scene/index.html')) {
      try { preview = imageBlocks(await renderStills(projectId, [previewAt], { ...previewSize(spec, 640), save: true })); }
      catch (e) { log('preview skipped:', e.message); }
    }
    return { revision, stage: meta.stage, preview };
  }

  defineTool('look.presets', {
    description: 'List built-in cinematic look presets (grade, bloom, halation, camera, grain).',
    inputSchema: {}
  }, wrap(async () => pack({ ok: true, presets: LOOK_PRESETS })));

  defineTool('look.set', {
    description: 'Set the declarative look layer. Applied to every frame at render time; no scene rewrite needed. Creates a revision.',
    inputSchema: {
      projectId: z.string(),
      preset: z.enum(['cinematic', 'clean', 'noir', 'gold']).optional(),
      path: z.string().default('look'),
      value: z.any().optional()
    }
  }, wrap(async ({ projectId, preset, path: p = 'look', value }) => {
    const chosen = preset ? LOOK_PRESETS[preset] : value;
    if (chosen === undefined) throw Object.assign(new Error('Provide preset or value'), { code: 'LOOK_MISSING' });
    const meta = await getProject(projectId);
    const at = Number(meta.spec?.duration || 15) * 0.35;
    const r = await applySpecChange(projectId, `look.set ${preset || p}`, spec => setPath(spec, p, chosen), at);
    return pack(withNext(projectId, { projectId, ...r, path: p, look: chosen }), r.preview);
  }));

  defineTool('score.set', {
    description: 'Set the declarative musical score. Sections map to shots; align snaps cuts to the BPM grid. Creates a revision.',
    inputSchema: {
      projectId: z.string(),
      preset: z.enum(['cinematic', 'drive', 'ambient']).optional(),
      path: z.string().default('score'),
      value: z.any().optional()
    }
  }, wrap(async ({ projectId, preset, path: p = 'score', value }) => {
    const meta = await getProject(projectId);
    const chosen = preset ? scoreFromShots(meta.spec || {}, preset) : value;
    if (chosen === undefined) throw Object.assign(new Error('Provide preset or value'), { code: 'SCORE_MISSING' });
    const r = await applySpecChange(projectId, `score.set ${preset || p}`, spec => setPath(spec, p, chosen), Number(meta.spec?.duration || 15) * 0.35);
    return pack(withNext(projectId, { projectId, ...r, path: p, score: chosen }), r.preview);
  }));

  defineTool('look.color-script', {
    description: 'Turn spec.colorScript into a declarative look map keyed by shot, so the renderer can apply scene-by-scene palette. Creates a revision.',
    inputSchema: { projectId: z.string() }
  }, wrap(async ({ projectId }) => {
    const meta = await getProject(projectId);
    const script = meta.spec?.colorScript || [];
    if (!script.length) throw Object.assign(new Error('no spec.colorScript; call plan.color-script first'), { code: 'NO_COLOR_SCRIPT' });
    const spec = JSON.parse(JSON.stringify(meta.spec || {}));
    spec.lookByShot = Object.fromEntries(script.map(s => [s.shotId, {
      hue: s.hue, temp: s.temp, saturation: s.saturation, reason: s.reason
    }]));
    await saveSpec(projectId, spec, 'look.color-script');
    const revision = await nextRevision(projectId, 'look.color-script');
    return pack(withNext(projectId, { projectId, revision, shots: Object.keys(spec.lookByShot) }));
  }));

  defineTool('score.visualize', {
    description: 'Hear-by-seeing: synthesize the score and return a spectrogram, waveform and measured loudness/section data so a text-only agent can judge the sound. No project write.',
    inputSchema: {
      projectId: z.string(),
      scoreEdits: z.array(z.object({ path: z.string(), value: z.any() })).optional(),
      width: z.number().min(320).max(2000).optional(),
      height: z.number().min(160).max(1200).optional()
    }
  }, wrap(async (a) => {
    const { result, images } = await visualizeScore(a.projectId, a);
    return pack(result, images);
  }));

  defineTool('score.preview', {
    description: 'Compile and synthesise the score to a WAV for listening before a full render. No video render.',
    inputSchema: { projectId: z.string(), revision: z.string().optional() }
  }, wrap(async ({ projectId, revision }) => {
    const meta = await getProject(projectId);
    const rev = revision || meta.revision;
    const score = meta.spec?.score || scoreFromShots(meta.spec || {}, 'cinematic');
    const compiled = compileScore(score, Number(meta.spec?.duration || 15), Number(meta.spec?.bpm || 100));
    const out = artifactPath(projectId, rev, 'score_preview.wav');
    await fsp.mkdir(path.dirname(out), { recursive: true });
    await fsp.writeFile(out, synthWav(compiled.events, Number(meta.spec?.duration || 15), 44100, compiled.fx));
    return pack({ projectId, revision: rev, path: out, events: compiled.count, sections: compiled.sections, fx: compiled.fx, master: compiled.master, sampleEvents: compiled.events.slice(0, 6), note: 'Raw preview; full render applies two-pass loudnorm mastering.' });
  }));

  defineTool('qa.beauty', {
    description: 'Heuristic visual-taste check: luminance, contrast, saturation, frame variety and cut/beat alignment. Rules, not a model.',
    inputSchema: { projectId: z.string(), revision: z.string().optional() }
  }, wrap(async ({ projectId, revision }) => {
    const meta = await getProject(projectId);
    const rev = revision || meta.revision;
    const video = artifactPath(projectId, rev, 'out.mp4');
    const qa = await readQa(projectId, rev) || {};
    const report = await beautyReport(video, meta.spec || {}, qa.frameHashes || []);
    qa.beauty = report;
    qa.beautyGeneratedAt = now();
    await saveQa(projectId, rev, qa);
    return pack(withNext(projectId, { projectId, revision: rev, ...report, savedTo: path.relative(meta.dir, artifactPath(projectId, rev, 'qa.json')) }));
  }));

  defineTool('qa.matrix', {
    description: 'Build a repeatable test matrix from measured QA plus explicitly unverified manual checks.',
    inputSchema: { projectId: z.string(), revision: z.string().optional() }
  }, wrap(async ({ projectId, revision }) => {
    const r = await qaMatrix(projectId, revision || null);
    return pack(withNext(projectId, r));
  }));

  defineTool('brand.memory', {
    description: 'Save / load / list / apply a brand’s approved look + score across future videos.',
    inputSchema: {
      action: z.enum(['save', 'load', 'list', 'apply']),
      projectId: z.string().optional(),
      name: z.string().optional(),
      key: z.string().optional(),
      look: z.any().optional(),
      score: z.any().optional(),
      palette: z.array(z.string()).optional(),
      fonts: z.array(z.string()).optional(),
      notes: z.string().optional()
    }
  }, wrap(async ({ action, projectId, name, key, look: lk, score: sc, palette = [], fonts = [], notes = '' }) => {
    if (action === 'save') {
      const b = await saveBrand({ name, key, look: lk, score: sc, palette, fonts, notes });
      return pack({ ok: true, action, brand: b });
    }
    if (action === 'load') return pack({ ok: true, action, brand: await loadBrand(name || key) });
    if (action === 'list') return pack({ ok: true, action, brands: await listBrands() });
    if (!projectId) throw Object.assign(new Error('projectId required for apply'), { code: 'PROJECT_REQUIRED' });
    const meta = await getProject(projectId);
    const { spec, brand } = await applyBrand(projectId, name || key, meta.spec || {});
    await saveSpec(projectId, spec, `brand.memory apply ${brand.name}`);
    const revision = await nextRevision(projectId, `brand.memory apply ${brand.name}`);
    return pack(withNext(projectId, { ok: true, action, projectId, revision, brand: { key: brand.key, name: brand.name }, appliedLayers: { look: !!brand.look, score: !!brand.score } }));
  }));

  defineTool('reference.extract', {
    description: 'Extract palette / fonts / theme colour from a brand website and turn them into look + score direction.',
    inputSchema: {
      url: z.string(),
      projectId: z.string().optional(),
      apply: z.boolean().default(false)
    }
  }, wrap(async ({ url, projectId, apply }) => {
    const ref = await extractReference(url, projectId || undefined);
    const direction = directionFromReference(ref, { bpm: projectId ? Number((await getProject(projectId)).spec?.bpm || 100) : 100 });
    if (apply && projectId) {
      const meta = await getProject(projectId);
      const spec = JSON.parse(JSON.stringify(meta.spec || {}));
      spec.look = direction.look;
      spec.score = direction.score;
      spec.references = [...(spec.references || []), { url, extractedAt: ref.extractedAt, palette: direction.palette, fonts: direction.fonts }];
      await saveSpec(projectId, spec, `reference.extract ${ref.hostname}`);
      const revision = await nextRevision(projectId, `reference.extract ${ref.hostname}`);
      return pack({ ok: true, projectId, revision, reference: ref, direction, applied: true });
    }
    return pack({ ok: true, reference: ref, direction, applied: false });
  }));

  defineTool('samples.list', {
    description: 'List the CC0 one-shot sample library (generated in code, no third-party audio).',
    inputSchema: { ensure: z.boolean().default(false) }
  }, wrap(async ({ ensure }) => {
    if (ensure) await ensureSamples();
    const lib = await listSamples();
    if (!lib.files.length) {
      await ensureSamples();
      return pack(await listSamples());
    }
    return pack(lib);
  }));

  defineTool('director.evidence', {
    description: 'Build the critic evidence package for a revision: hook sheet, beat sheet, phone sheet, transition strips, waveform, measured QA and brief.',
    inputSchema: { projectId: z.string(), revision: z.string().optional() }
  }, wrap(async ({ projectId, revision }) => {
    const r = await buildEvidence(projectId, revision || undefined);
    const images = [];
    for (const name of ['hook.jpg', 'beats.jpg', 'phone.jpg']) {
      try {
        const buf = await fsp.readFile(path.join(r.dir, name));
        images.push({ data: buf.toString('base64'), mimeType: 'image/jpeg' });
      } catch { /* optional sheet */ }
    }
    const files = r.files.map(f => ({ ...f, path: path.relative(projectDir(projectId), path.join(r.dir, f.name)) }));
    return pack(withNext(projectId, { projectId, revision: r.revision, dir: r.dir, files, evidence: r.evidence }), images);
  }));

  defineTool('director.review', {
    description: 'Get the independent-director critic brief, vendored MIT rubric and a blank verdict template. The connected agent fills it in fresh context, then calls director.verdict.',
    inputSchema: { projectId: z.string(), revision: z.string().optional() }
  }, wrap(async ({ projectId, revision }) => {
    const meta = await getProject(projectId);
    const rev = revision || meta.revision;
    const rel = `reviews/${rev}`;
    if (!(await projectFileExists(projectId, `${rel}/evidence.json`))) await buildEvidence(projectId, rev);
    const rubric = await readRubric();
    const aiTells = await readTells();
    const existing = await loadVerdict(projectId, rev);
    const taste = await resolveTaste(projectId, meta.spec || {});
    let briefText = null;
    try { briefText = await readProjectFile(projectId, `${rel}/brief.md`); } catch { /* ignore */ }
    const images = [];
    for (const name of ['hook.jpg', 'beats.jpg', 'phone.jpg']) {
      try {
        const buf = await fsp.readFile(path.join(projectDir(projectId), rel, name));
        images.push({ data: buf.toString('base64'), mimeType: 'image/jpeg' });
      } catch { /* optional */ }
    }
    const criticBrief = [
      'You are a harsh motion director reviewing a film you did not make. Default to reject.',
      'Judge the RENDERED FILE and the evidence sheets, never the scene source or author intent.',
      '1. From the frames alone, state the film message in one sentence; compare with the brief.',
      '2. Score all nine axes 1-10 with a timestamp/frame as evidence.',
      '3. List P0/P1/P2 findings with mechanism and a measurable fix. Mark MEASURED vs INTERPRETED and confidence.',
      '4. End with verdict "ship" or "one-more-pass" and name the single weakest shot.',
      'Do not write "looks good overall" without evidence. Do not mark everything as passing.',
      'If an input is missing, mark the affected axis unverifiable rather than guessing.',
      'Respect the supplied taste profile: preserve its "preserve" items; never propose its "avoid" items without explicit owner approval.'
    ].join('\n');
    return pack(withNext(projectId, {
      projectId, revision: rev, criticBrief, rubric, aiTells,
      tasteProfile: taste.merged, tasteSources: { project: !!taste.project, brand: !!taste.brand, key: taste.brandKey },
      brief: briefText, verdictTemplate: VERDICT_TEMPLATE, existingVerdict: existing,
      evidenceFiles: ['hook.jpg', 'beats.jpg', 'phone.jpg', 'waveform.png', 'evidence.json', 'brief.md'],
      note: 'Submit your completed verdict with director.verdict. Human approval in the workbench is still required for export.'
    }), images);
  }));

  defineTool('director.verdict', {
    description: 'Persist a structured director verdict for a revision. Human approval remains separate.',
    inputSchema: { projectId: z.string(), revision: z.string().optional(), verdict: z.any() }
  }, wrap(async ({ projectId, revision, verdict }) => {
    if (!verdict || typeof verdict !== 'object') throw Object.assign(new Error('verdict object required'), { code: 'VERDICT_REQUIRED' });
    const saved = await persistVerdict(projectId, revision || null, verdict);
    await appendDecision(projectId, `[director@${saved.revision}] ${saved.verdict.verdict || 'reviewed'} — ship=${!!saved.verdict.ship}`);
    return pack(withNext(projectId, { projectId, revision: saved.revision, path: saved.path, verdict: saved.verdict }));
  }));

  defineTool('director.taste', {
    description: 'Save/load/list the owner taste profile. Project scope lives in the project; brand scope is shared across videos and auto-loaded into director.review.',
    inputSchema: {
      action: z.enum(['save', 'load', 'list', 'bind']),
      scope: z.enum(['project', 'brand']).default('project'),
      projectId: z.string().optional(),
      key: z.string().optional(),
      preserve: z.array(z.string()).optional(),
      avoid: z.array(z.string()).optional(),
      benchmark: z.string().optional(),
      accent: z.string().optional(),
      banned: z.array(z.string()).optional(),
      notes: z.string().optional()
    }
  }, wrap(async ({ action, scope, projectId, key, preserve = [], avoid = [], benchmark = '', accent = '', banned = [], notes = '' }) => {
    if (action === 'save') {
      const r = await saveTaste({ scope, projectId, key, preserve, avoid, benchmark, accent, banned, notes });
      if (projectId) await appendDecision(projectId, `[director.taste] saved ${scope} profile ${key || projectId}`);
      return pack(withNext(projectId || '', { ok: true, action, ...r }));
    }
    if (action === 'bind') {
      if (!projectId) throw Object.assign(new Error('projectId required to bind a brand'), { code: 'PROJECT_REQUIRED' });
      const meta = await getProject(projectId);
      const spec = JSON.parse(JSON.stringify(meta.spec || {}));
      const k = normalizeBrandKey(key || projectId);
      spec.brand = { key: k, name: key || k, boundAt: now() };
      await saveSpec(projectId, spec, `director.taste bind ${k}`);
      const revision = await nextRevision(projectId, `director.taste bind ${k}`);
      const profile = await loadTaste({ scope: 'brand', key: k });
      return pack(withNext(projectId, { ok: true, action, projectId, revision, brand: spec.brand, brandTaste: profile, autoApply: !!profile }));
    }
    if (action === 'load') {
      const found = await loadTaste({ scope, projectId, key });
      const resolved = projectId ? await resolveTaste(projectId, (await getProject(projectId)).spec || {}) : null;
      return pack({ ok: true, action, scope, profile: found, resolved });
    }
    return pack({ ok: true, action, profiles: await listTastes() });
  }));

  defineTool('director.fixplan', {
    description: 'Turn a verdict into at most three scope-bound fix cards with must-not-change rules, shortcuts to avoid and a validation skill.',
    inputSchema: {
      projectId: z.string(), revision: z.string().optional(),
      maxChanges: z.number().min(1).max(5).default(3),
      persist: z.boolean().default(true)
    }
  }, wrap(async ({ projectId, revision, maxChanges = 3, persist = true }) => {
    const meta = await getProject(projectId);
    const rev = revision || meta.revision;
    const verdict = await loadVerdict(projectId, rev);
    if (!verdict) throw Object.assign(new Error('No director verdict at this revision; call director.verdict first'), { code: 'VERDICT_MISSING' });
    const taste = await resolveTaste(projectId, meta.spec || {});
    const plan = makeFixPlan(verdict, meta.spec || {}, { maxChanges, taste: taste.merged });
    let saved = null;
    if (persist) saved = await saveFixPlan(projectId, rev, plan);
    return pack(withNext(projectId, {
      projectId, revision: rev, ...plan, taste: taste.merged,
      path: saved?.path || null, cardCount: plan.cards.length, deferredCount: plan.deferred.length
    }));
  }));

  defineTool('director.scope_diff', {
    description: 'Verify a fix round: frame hashes inside each fix scope may change; frames outside must be pixel-identical.',
    inputSchema: {
      projectId: z.string(), a: z.string(), b: z.string(), revision: z.string().optional()
    }
  }, wrap(async ({ projectId, a, b, revision }) => {
    const plan = await loadFixPlan(projectId, revision || a);
    if (!plan?.cards?.length) throw Object.assign(new Error('No fix plan found; call director.fixplan first'), { code: 'FIXPLAN_MISSING' });
    const result = await scopeDiff(projectId, a, b, plan.cards.map(c => c.scope));
    return pack(withNext(projectId, { projectId, a, b, ...result, cards: plan.cards.map(c => ({ id: c.id, scope: c.scope })) }));
  }));

  defineTool('director.benchmarks', {
    description: 'List the benchmark library: named technique/register dials (clock, continuity, register, shot lengths, accent, sound).',
    inputSchema: { name: z.string().optional() }
  }, wrap(async ({ name }) => {
    if (name) {
      const dials = benchmarkDials(name);
      if (!dials) throw Object.assign(new Error('Benchmark not found: ' + name), { code: 'BENCHMARK_NOT_FOUND' });
      return pack({ ok: true, benchmark: dials });
    }
    return pack({ ok: true, library: await readBenchmarks() });
  }));

  defineTool('director.compare', {
    description: 'Head-to-head A/B package for two revisions: side-by-side sheets, machine summary, rubric and a fresh-context comparison brief. LEFT=a, RIGHT=b.',
    inputSchema: { projectId: z.string(), a: z.string(), b: z.string() }
  }, wrap(async ({ projectId, a, b }) => {
    if (a === b) throw Object.assign(new Error('Choose two different revisions'), { code: 'SAME_REVISION' });
    const r = await buildComparison(projectId, a, b);
    return pack(withNext(projectId, {
      projectId, a, b, dir: r.dir, files: r.files, summary: r.summary,
      brief: r.brief, rubric: r.rubric, aiTells: r.aiTells,
      winnerTemplate: { winner: null, loser: null, tradeOffs: [], reason: '', note: 'Only the winner enters the fix loop. The owner makes the final call.' },
      note: 'Submit the chosen winner with director.compare_save.'
    }));
  }));

  defineTool('director.compare_save', {
    description: 'Persist the owner/agent choice from a director.compare head-to-head.',
    inputSchema: { projectId: z.string(), a: z.string(), b: z.string(), winner: z.string(), reason: z.string().optional(), tradeOffs: z.array(z.string()).optional() }
  }, wrap(async ({ projectId, a, b, winner, reason = '', tradeOffs = [] }) => {
    if (winner !== a && winner !== b) throw Object.assign(new Error('winner must be a or b'), { code: 'BAD_WINNER' });
    const saved = await saveComparisonResult(projectId, a, b, { winner, loser: winner === a ? b : a, reason, tradeOffs });
    await appendDecision(projectId, `[director.compare] ${a} vs ${b} -> ${winner}${reason ? ': ' + reason : ''}`);
    return pack(withNext(projectId, saved));
  }));

  defineTool('skill.list', {
    description: 'List skills in the unified first layer. Filter by kind, status or keyword.',
    inputSchema: {
      kind: z.enum(['method', 'workflow', 'style', 'template', 'audio', 'material', 'asset-production']).optional(),
      status: z.enum(['draft', 'verified', 'promoted', 'deprecated']).optional(),
      keyword: z.string().optional(), limit: z.number().min(1).max(200).optional()
    }
  }, wrap(async ({ kind, status, keyword, limit }) => pack({
    ok: true, kind: kind || null, status: status || null, keyword: keyword || '',
    skills: await listSkills({ kind: kind || '', status: status || '', keyword: keyword || '', limit: limit || 100 })
  })));

  defineTool('skill.read', {
    description: 'Read one full skill record: kind, inputs, steps, checks, evidence and revision.',
    inputSchema: { id: z.string() }
  }, wrap(async ({ id }) => pack({ ok: true, skill: await readSkill(id) })));

  defineTool('skill.recommend', {
    description: 'Recommend promoted skills for a brief, ranked by tag match and real usage evidence. No model call.',
    inputSchema: { brief: z.string(), kind: z.string().optional(), limit: z.number().min(1).max(20).default(5) }
  }, wrap(async ({ brief, kind, limit = 5 }) => pack({
    ok: true, brief, kind: kind || null,
    recommendations: await recommendSkills(brief, { kind: kind || '', limit })
  })));

  defineTool('skill.apply', {
    description: 'Apply a promoted skill to a project spec. Creates a revision and returns the next tools to call.',
    inputSchema: { projectId: z.string(), skillId: z.string(), options: z.any().optional() }
  }, wrap(async ({ projectId, skillId, options = {} }) => pack(withNext(projectId, await applySkill(projectId, skillId, options)))));

  defineTool('skill.draft', {
    description: 'Create a draft skill from a successful business flow. Requires steps, checks and provenance; stays draft until verified and promoted.',
    inputSchema: {
      name: z.string(), kind: z.enum(['method', 'workflow', 'style', 'template', 'audio', 'material', 'asset-production']),
      intent: z.string(), category: z.string().optional(),
      tags: z.array(z.string()).optional(), inputs: z.record(z.any()).optional(),
      steps: z.array(z.any()).min(1), outputs: z.record(z.any()).optional(),
      checks: z.array(z.string()).min(1), budget: z.record(z.any()).optional(),
      provenance: z.string(), license: z.string().optional(),
      fromProjectId: z.string().optional(), fromRevision: z.string().optional(),
      evidenceMode: z.enum(['replay', 'evidence']).optional().describe('evidence validates against a finished project instead of replaying steps'),
      evidenceRef: z.object({
        projectId: z.string().optional(), revision: z.string().optional(),
        allowOneMorePass: z.boolean().optional(),
        source: z.object({
          path: z.string(), url: z.string().optional(), license: z.string().optional(),
          revision: z.string().optional(), note: z.string().optional(),
          files: z.array(z.union([z.string(), z.object({ path: z.string(), sha256: z.string().optional() })])).min(1)
        }).optional()
      }).optional(),
      artifacts: z.array(z.object({
        path: z.string(), sha256: z.string().optional()
      })).optional().describe('files whose sha256 is checked during evidence verification')
    }
  }, wrap(async (a) => pack(await createSkillDraft(a))));

  defineTool('skill.verify', {
    description: 'Replay a draft skill in a throwaway project, then run lint and QA. Passes the skill to verified only when all checks hold.',
    inputSchema: { id: z.string() }
  }, wrap(async ({ id }) => pack(await verifySkill(id))));

  defineTool('skill.promote', {
    description: 'Promote a verified skill after one successful business use. Enforces licence, provenance and duplicate-intent checks.',
    inputSchema: { id: z.string() }
  }, wrap(async ({ id }) => pack(await promoteSkill({ id }))));

  defineTool('skill.deprecate', {
    description: 'Deprecate a skill. The record and its evidence remain readable; it is no longer recommended.',
    inputSchema: { id: z.string(), reason: z.string().optional() }
  }, wrap(async ({ id, reason }) => pack(await deprecateSkill({ id, reason: reason || '' }))));

  defineTool('workflow.list', {
    description: 'List built-in and published reusable workflows, plus recent workflow jobs.',
    inputSchema: {}
  }, wrap(async () => pack({
    ok: true, workflows: await listWorkflows(), jobs: await workflowListJobs()
  })));

  defineTool('workflow.create', {
    description: 'Create a workflow from ordered steps. Each step names an existing tool and its args; ${input} placeholders are supported.',
    inputSchema: {
      name: z.string(), description: z.string().optional(), id: z.string().optional(),
      publish: z.boolean().default(false),
      steps: z.array(z.object({
        id: z.string(), tool: z.string(), label: z.string().optional(),
        methodId: z.string().optional(), path: z.string().optional(),
        value: z.any().optional(), args: z.any().optional()
      })).min(1)
    }
  }, wrap(async ({ name, description = '', id, publish = false, steps }) => {
    const wf = await createWorkflow({ name, description, id, publish, steps });
    return pack({ ok: true, workflow: wf });
  }));

  defineTool('workflow.run', {
    description: 'Run a workflow asynchronously. Returns a jobId immediately; poll with workflow.status.',
    inputSchema: { workflowId: z.string(), inputs: z.any().optional() }
  }, wrap(async ({ workflowId, inputs = {} }) => {
    const job = await runWorkflow(workflowId, inputs);
    return pack({ ok: true, jobId: job.jobId, projectId: job.projectId, workflowId, status: job.status, nextTools: ['workflow.status'] });
  }));

  defineTool('workflow.status', {
    description: 'Poll a workflow job. Reports step states, outputs and any human gate.',
    inputSchema: { jobId: z.string() }
  }, wrap(async ({ jobId }) => {
    const job = await workflowStatus(jobId);
    if (!job) throw Object.assign(new Error('Unknown workflow job: ' + jobId), { code: 'WORKFLOW_JOB_NOT_FOUND' });
    return pack(withNext(job.projectId, { ok: true, job }));
  }));

  defineTool('workflow.resume', {
    description: 'Resume a workflow paused at a human gate.',
    inputSchema: { jobId: z.string(), decision: z.enum(['approve', 'reject']).default('approve'), note: z.string().optional() }
  }, wrap(async ({ jobId, decision = 'approve', note = '' }) => {
    const job = await resumeWorkflow(jobId, decision, note);
    return pack({ ok: true, jobId, status: job.status, nextTools: ['workflow.status'] });
  }));

  defineTool('workflow.publish', {
    description: 'Publish a workflow so it can be reused across projects.',
    inputSchema: { workflowId: z.string() }
  }, wrap(async ({ workflowId }) => pack({ ok: true, workflow: await publishWorkflow(workflowId) })));

  defineTool('plan.propose', {
    description: 'Turn a brief into a deterministic creative plan: three structures, selected direction, method bindings, timed beats, checks and the workflow to run.',
    inputSchema: {
      projectId: z.string().optional(), brief: z.string(), title: z.string().optional(),
      duration: z.number().optional(), aspect: z.enum(['16:9', '9:16', '1:1', '4:3']).optional(),
      cta: z.string().optional(), facts: z.any().optional()
    }
  }, wrap(async ({ projectId, brief, title, duration, aspect, cta, facts }) => {
    const plan = await proposePlan(brief, { title, duration, aspect, cta, facts });
    let savedTo = null;
    if (projectId) savedTo = await savePlan(projectId, plan);
    return pack({ ok: true, plan, savedTo, note: 'Approve the plan in the workbench, then call plan.apply with the token.' });
  }));

  defineTool('plan.status', {
    description: 'Read the current saved plan and its approval state for a project.',
    inputSchema: { projectId: z.string() }
  }, wrap(async ({ projectId }) => pack(withNext(projectId, {
    ok: true, projectId, plan: await loadPlan(projectId)
  }))));

  defineTool('plan.apply', {
    description: 'Apply an approved plan to a project. Requires the plan approval token issued by the web workbench.',
    inputSchema: { projectId: z.string(), planId: z.string(), approvalToken: z.string() }
  }, wrap(async ({ projectId, planId, approvalToken }) => {
    const r = await applyPlan(projectId, planId, approvalToken);
    return pack(r);
  }));

  defineTool('material.list', {
    description: 'List material-recipe skills (kind=material) from the unified skill library.',
    inputSchema: { category: z.string().optional(), keyword: z.string().optional() }
  }, wrap(async ({ category, keyword }) => pack({
    ok: true, materials: await listSkills({ kind: 'material', category: category || '', keyword: keyword || '' })
  })));

  defineTool('material.read', {
    description: 'Read one material-recipe skill: parameters, steps, checks and provenance.',
    inputSchema: { id: z.string() }
  }, wrap(async ({ id }) => pack({ ok: true, material: await readSkill(id) })));

  defineTool('material.recommend', {
    description: 'Recommend material recipes for a brief from the unified skill library.',
    inputSchema: { brief: z.string(), limit: z.number().min(1).max(10).default(3) }
  }, wrap(async ({ brief, limit = 3 }) => pack({
    ok: true, brief, recommendations: (await recommendSkills(brief, { kind: 'material', limit })).map(r => ({ id: r.id, name: r.name, score: r.score }))
  })));

  defineTool('material.apply', {
    description: 'Apply a material-recipe skill into spec.materials. Creates a revision.',
    inputSchema: { projectId: z.string(), materialId: z.string(), options: z.any().optional() }
  }, wrap(async ({ projectId, materialId, options = {} }) => pack(withNext(projectId, await applySkill(projectId, materialId, options)))));

  defineTool('pathtrace.info', {
    description: 'Inspect the bundled MuTracer runtime. Reports version and runtime files; no model call.',
    inputSchema: {}
  }, wrap(async () => pack({ ok: true, runtime: await pathtraceRuntimeInfo() })));

  defineTool('pathtrace.configure', {
    description: 'Set offline path-trace renderer and quality (samples, previewSamples, bounces, seed, denoiser, backend). Creates a new revision.',
    inputSchema: {
      projectId: z.string(),
      settings: z.object({
        samples: z.number().int().min(1).max(4096).optional(),
        previewSamples: z.number().int().min(1).max(512).optional(),
        bounces: z.number().int().min(1).max(20).optional(),
        seed: z.number().int().min(0).optional(),
        denoiser: z.enum(['auto', 'oidn', 'jnlm', 'none']).optional(),
        toneMapping: z.string().optional(),
        backend: z.enum(['auto', 'webgpu', 'webgl']).optional(),
        scene: z.enum(['materials', 'rainy-night', 'rainy-night-woman']).optional(),
        animation: z.object({
          clip: z.number().int().min(0).optional(),
          timeScale: z.number().optional(),
          loop: z.boolean().optional(),
          startOffset: z.number().optional()
        }).passthrough().optional(),
        fStop: z.number().min(0).optional()
      }).optional()
    }
  }, wrap(async ({ projectId, settings = {} }) => {
    const meta = await getProject(projectId);
    const spec = JSON.parse(JSON.stringify(meta.spec || {}));
    const merged = { ...pathtraceConfig(spec), ...settings };
    spec.renderer = 'webgpu-pathtrace';
    spec.pathtrace = merged;
    assertValidSpec(spec, 'pathtrace.configure');
    await saveSpec(projectId, spec, `pathtrace.configure ${JSON.stringify(settings)}`);
    const revision = await nextRevision(projectId, 'pathtrace.configure');
    const budget = estimateBudget(spec, {});
    return pack(withNext(projectId, {
      projectId, revision, renderer: spec.renderer, pathtrace: merged,
      offline: true, estimatedSeconds: budget.seconds,
      nextTools: ['scene.build(mode:"pathtrace")', 'budget.estimate', 'render.start']
    }));
  }));

  defineTool('library.add', {
    description: 'Register an agent-supplied reference/production asset (image, HDRI, texture, model, audio, document) with source/license/author provenance. Accepts base64 bytes or an http(s) URL. No model is called.',
    inputSchema: {
      projectId: z.string().optional(),
      kind: z.enum(['image', 'hdri', 'texture', 'model', 'audio', 'document', 'font', 'video', 'shader', 'script']),
      name: z.string().optional(),
      filename: z.string().optional(),
      source: z.string().optional().describe('URL or attribution string; recorded verbatim in the manifest.'),
      license: z.string().optional().describe('e.g. CC0, CC-BY-4.0, MIT, owned, proprietary. Required before render binding.'),
      author: z.string().optional(),
      notes: z.string().optional(),
      dataBase64: z.string().optional(),
      url: z.string().optional(),
      filePath: z.string().optional().describe('Local file path on the agent machine; bytes are copied into the workspace.'),
      scope: z.enum(['project', 'workspace']).optional(),
      purpose: z.array(z.string()).optional().describe('library taxonomy: hook, transition, ambience, b-roll, bgm, foley...'),
      traits: z.record(z.any()).optional().describe('library taxonomy: durationSec, bpm, mood, palette...'),
      code: z.object({
        format: z.string().optional(), entry: z.string(),
        params: z.record(z.any()).optional(), guards: z.array(z.string()).optional()
      }).optional().describe('reusable scene fragment for library.instantiate'),
      skillId: z.string().optional().describe('skill that produced this asset'),
      fromRevision: z.string().optional()
    }
  }, wrap(async ({ projectId, kind, name, filename, source, license, author, notes, dataBase64, url, filePath, scope, purpose, traits, code, skillId, fromRevision }) => {
    const r = await addAsset({
      projectId, kind, name, filename, source, license, author, notes, dataBase64, url, filePath, scope,
      purpose, traits, skillId, fromRevision,
      code: code ? { format: code.format || 'scene-fragment-v1', entry: code.entry, params: code.params || {}, guards: code.guards || [] } : null
    });
    return projectId ? pack(withNext(projectId, r)) : pack(r);
  }));

  defineTool('library.list', {
    description: 'List registered assets with license tier and binding state. Optionally filter by project and kind.',
    inputSchema: {
      projectId: z.string().optional(), kind: z.string().optional(), media: z.string().optional(),
      purpose: z.string().optional(), quality: z.enum(['draft', 'verified', 'curated']).optional()
    }
  }, wrap(async ({ projectId, kind, media, purpose, quality }) => pack({
    ok: true, assets: await listAssets({ projectId: projectId || '', kind: kind || '', media: media || '', purpose: purpose || '', quality: quality || '' })
  })));

  defineTool('library.read', {
    description: 'Read one asset record: provenance, SHA-256, licence tier and binding.',
    inputSchema: { id: z.string() }
  }, wrap(async ({ id }) => pack({ ok: true, asset: await readAsset(id) })));

  defineTool('library.bind', {
    description: 'Bind an asset to a project slot (environment = HDRI; character/reference = provenance). Restricted licences need rightsConfirmed:true.',
    inputSchema: {
      projectId: z.string(), assetId: z.string(),
      target: z.enum(['environment', 'character', 'prop', 'reference', 'ground', 'sound', 'font', 'clip', 'voice']),
      offsetSec: z.number().min(0).optional().describe('voice target: seconds from the start of the video'),
      footage: z.object({
        speed: z.number().min(0.25).max(4).optional().describe('footage playback speed (audio mix needs 0.5-2)'),
        loop: z.boolean().optional().describe('repeat the clip when the shot is longer than the clip'),
        mode: z.enum(['background', 'inset']).optional().describe('background fills the frame; inset places it in a rectangle'),
        rect: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).optional().describe('inset rectangle, 0..1 of the frame'),
        opacity: z.number().min(0).max(1).optional(),
        audio: z.enum(['mute', 'mix']).optional().describe('mix: the footage audio is laid over the bed for this shot')
      }).optional().describe('clip target: how the footage is shown'),
      gainDb: z.number().min(-30).max(12).optional().describe('voice target: level change in dB'),
      duckDb: z.number().min(0).max(24).optional().describe('voice target: how much the background music drops under the voice'),
      shotId: z.string().optional().describe('clip target: shot to show the footage under'),
      inSec: z.number().min(0).optional().describe('clip target: in-point in seconds'),
      family: z.string().optional().describe('font target: CSS family name'),
      channel: z.enum(['albedo', 'roughness', 'normal']).optional().describe('ground slot channel'),
      height: z.number().optional().describe('character target height in metres'),
      anchor: z.string().optional().describe('prop bone anchor, e.g. RightHand'),
      x: z.number().optional(), y: z.number().optional(), z: z.number().optional(),
      rx: z.number().optional(), ry: z.number().optional(), rz: z.number().optional(),
      scale: z.number().optional(),
      poseTime: z.number().optional().describe('fixed animation-clip time to sample before conversion'),
      clip: z.number().int().min(0).optional(),
      timeScale: z.number().optional(),
      loop: z.boolean().optional(),
      rightsConfirmed: z.boolean().optional()
    }
  }, wrap(async ({ projectId, assetId, target, channel, height, anchor, x, y, z, rx, ry, rz, scale, poseTime, clip, timeScale, loop, rightsConfirmed, shotId, inSec, family, offsetSec, gainDb, duckDb, footage }) => {
    const r = await bindAsset(projectId, assetId, target, {
      rightsConfirmed, channel, height, anchor, x, y, z, rx, ry, rz, scale, poseTime, clip, timeScale, loop, shotId, inSec, family, offsetSec, gainDb, duckDb, footage
    });
    return pack(withNext(projectId, r));
  }));

  defineTool('library.remove', {
    description: 'Remove an unbound asset file and library record.',
    inputSchema: { id: z.string() }
  }, wrap(async ({ id }) => pack(await removeAsset(id))));

  defineTool('spec.captions', {
    description: 'Set caption cues with times (SRT text, explicit cues, or align lines to the bound voice). Cues are drawn while t is inside them, 1-3 lines, top or bottom; style sets position, outline and size. Checked for overlap and video length. Creates a revision.',
    inputSchema: {
      projectId: z.string(),
      srt: z.string().optional().describe('SRT text; takes precedence over cues'),
      cues: z.array(z.object({ t0: z.number(), t1: z.number(), text: z.string() })).optional(),
      align: z.array(z.string()).optional().describe('caption lines in order; timed to the bound voice by silence detection (no recognition)'),
      style: z.object({
        position: z.enum(['top', 'bottom']).optional(),
        outline: z.boolean().optional(),
        size: z.number().min(0.02).max(0.06).optional().describe('font size as a fraction of frame height'),
        anchor: z.union([z.null(), z.object({ x: z.number(), y: z.number() })]).optional().describe('centre of the caption block, 0..1; null returns to top/bottom placement')
      }).optional(),
      clear: z.boolean().optional(),
      note: z.string().optional()
    }
  }, wrap(async ({ projectId, srt, cues, align, style, clear, note }) => pack(withNext(projectId, await setCaptions(projectId, { srt: srt || null, cues: cues || null, align: align || null, style: style || null, clear: !!clear, note: note || '' })))));

  defineTool('library.breakdown', {
    description: 'Reference breakdown of a video asset: hard-cut detection (colour, not luma), proposed shot timing and sample frames. Read-only: writes analysis/<assetId>/ in the project and does not change spec.json.',
    inputSchema: {
      assetId: z.string(), projectId: z.string(),
      threshold: z.number().min(0.02).max(1).optional(),
      targetDuration: z.number().min(2).max(120).optional()
    }
  }, wrap(async ({ assetId, projectId, threshold, targetDuration }) => {
    const asset = await readAsset(assetId);
    if (asset.kind !== 'video') throw Object.assign(new Error('library.breakdown needs a video asset'), { code: 'BAD_KIND' });
    const r = await breakdownReference(projectId, asset, { threshold: threshold ?? 0.2, targetDuration: targetDuration ?? null });
    return pack(withNext(projectId, { ok: true, ...r }));
  }));

  defineTool('library.import', {
    description: 'Batch-register assets. Each item is independent: returns per-item ok/code, duplicates by SHA-256 are reused, one bad item does not stop the batch (max 50).',
    inputSchema: {
      items: z.array(z.object({
        kind: z.enum(['image', 'hdri', 'texture', 'model', 'audio', 'document', 'font', 'video', 'shader', 'script']),
        projectId: z.string().optional(), scope: z.enum(['project', 'workspace']).optional(),
        name: z.string().optional(), filename: z.string().optional(),
        filePath: z.string().optional(), dataBase64: z.string().optional(), url: z.string().optional(),
        source: z.string().optional(), license: z.string().optional(), author: z.string().optional(), notes: z.string().optional()
      }).passthrough()).min(1).max(50)
    }
  }, wrap(async ({ items }) => pack(await importAssets(items))));

  defineTool('project.export', {
    description: 'Export a project as a ZIP: spec, scene, its own assets, decisions, manifest with SHA-256 per file and NOTICE.md. Refuses unlicensed assets.',
    inputSchema: { projectId: z.string(), revision: z.string().optional() }
  }, wrap(async ({ projectId, revision }) => pack(withNext(projectId, await exportArchive(projectId, { revision: revision || null })))));

  defineTool('project.import', {
    description: 'Import a project archive as a NEW project (never overwrites). Verifies every file against the manifest first.',
    inputSchema: { zipPath: z.string().optional(), dataBase64: z.string().optional() }
  }, wrap(async (a) => pack(await importArchive(a))));

  defineTool('library.analyze', {
    description: 'Inspect one asset: file presence, media probe, licence tier, bindability, code-contract check and quality level.',
    inputSchema: { id: z.string() }
  }, wrap(async ({ id }) => pack({ ok: true, analysis: await analyzeAsset(id) })));

  defineTool('library.classify', {
    description: 'Suggest library taxonomy for a file or source without writing anything.',
    inputSchema: {
      filename: z.string().optional(), name: z.string().optional(), kind: z.string().optional(),
      source: z.string().optional(), skillId: z.string().optional(), license: z.string().optional(),
      durationSec: z.number().optional(), bpm: z.number().optional(), mood: z.array(z.string()).optional()
    }
  }, wrap(async (a) => pack({ ok: true, taxonomy: await classifyAsset(a) })));

  defineTool('library.search', {
    description: 'Search the asset library across media type, purpose and quality, ranked by tags, quality and real reuse count.',
    inputSchema: {
      query: z.string().optional(), media: z.string().optional(), purpose: z.string().optional(),
      quality: z.enum(['draft', 'verified', 'curated']).optional(), limit: z.number().min(1).max(50).optional()
    }
  }, wrap(async ({ query, media, purpose, quality, limit }) => pack({
    ok: true, results: await searchAssets({ query: query || '', media: media || '', purpose: purpose || '', quality: quality || '', limit: limit || 10 })
  })));

  defineTool('library.derive', {
    description: 'Turn artifacts of a project revision into workspace-level reusable assets with sha256, licence and source project.',
    inputSchema: {
      projectId: z.string(), revision: z.string().optional(),
      paths: z.array(z.string()).min(1), skillId: z.string().optional(),
      taxonomy: z.record(z.any()).optional(),
      code: z.object({ format: z.string().optional(), entry: z.string(), params: z.record(z.any()).optional() }).optional()
    }
  }, wrap(async ({ projectId, revision, paths, skillId, taxonomy, code }) => pack(
    withNext(projectId, await deriveAsset({ projectId, revision: revision || null, paths, skillId: skillId || null, taxonomy: taxonomy || null, code: code || null }))
  )));

  defineTool('library.curate', {
    description: 'Promote an asset draft to verified or curated. Checks file, licence and code contract independently of quality.',
    inputSchema: {
      id: z.string(), taxonomy: z.record(z.any()).optional(),
      quality: z.enum(['verified', 'curated']).optional(), humanReviewed: z.boolean().optional()
    }
  }, wrap(async ({ id, taxonomy, quality, humanReviewed }) => pack(
    await curateAsset({ id, taxonomy: taxonomy || null, quality: quality || null, humanReviewed: !!humanReviewed })
  )));

  defineTool('library.instantiate', {
    description: 'Inject a code-bearing asset into a project scene with its params, creating a revision. Frames stay deterministic.',
    inputSchema: {
      assetId: z.string(), projectId: z.string(), args: z.record(z.any()).optional()
    }
  }, wrap(async ({ assetId, projectId, args }) => pack(
    withNext(projectId, await instantiateAsset({ assetId, projectId, args: args || {} }))
  )));

  defineTool('skill.pack_export', {
    description: 'Export a skill pack ZIP (skills + optional example spec + NOTICE) with pack.json listing SHA-256 per file. Makes no render-quality claim.',
    inputSchema: { name: z.string(), skillIds: z.array(z.string()).min(1), projectId: z.string().optional() }
  }, wrap(async (a) => pack(await exportSkillPack(a))));

  defineTool('skill.pack_check', {
    description: 'Validate a skill pack against pack.json: reports missing, extra and modified files. Does not interpret content.',
    inputSchema: { zipPath: z.string().optional(), dataBase64: z.string().optional() }
  }, wrap(async (a) => pack(await checkSkillPack(a))));

  // ---- Public tool surface: 25 domain tools, no legacy aliases ----
  const domains = registerDomainTools(srv, registry);
  toolCatalogCache = {
    domains: [...domains].map(([domain, actions]) => ({
      tool: domain,
      actions: actions.map(a => a.action),
      writeActions: actions.filter(a => isWriteCall(a.name, { action: a.action, edits: [], order: [] })).map(a => a.action)
    })),
    standalone: [...STANDALONE_TOOLS.values()],
    legacy: [],
    registered: domains.size + STANDALONE_TOOLS.size
  };

  // ---- Resources ----
  srv.registerResource('style-index', 'video://styles', {
    title: 'Style library index (341 styles)', mimeType: 'application/json'
  }, async () => {
    const lib = await loadLibrary();
    return { contents: [{ uri: 'video://styles', mimeType: 'application/json', text: JSON.stringify(lib.entries.map(e => ({ id: e.id, name: e.name, series: e.series, category: e.category, fit: e.fit, tags: e.tags, available: e.available })), null, 2) }] };
  });

  srv.registerResource('style-detail', new ResourceTemplate('video://styles/{styleId}', { list: undefined }), {
    title: 'One style prompt template', mimeType: 'text/markdown'
  }, async (uri, vars) => {
    const st = await styleRead(String(vars.styleId));
    return { contents: [{ uri: uri.href, mimeType: 'text/markdown', text: st.promptTemplate + '\n\n---\nlicense: ' + st.license + '\nupstream: ' + st.upstream }] };
  });

function facetCounts(items, values) {
  const m = new Map();
  for (const it of items) {
    for (const v of new Set(values(it) || [])) {
      if (v == null || v === '') continue;
      const k = String(v);
      m.set(k, (m.get(k) || 0) + 1);
    }
  }
  return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([value, count]) => ({ value, count }));
}

  srv.registerResource('skill-index', 'video://skills', {
    title: 'First layer: promoted skills across all seven kinds', mimeType: 'application/json'
  }, async () => {
    const skills = await listSkills({ limit: 200 });
    return { contents: [{
      uri: 'video://skills', mimeType: 'application/json',
      text: JSON.stringify({
        skills,
        facets: {
          kind: facetCounts(skills, s => [s.kind]),
          status: facetCounts(skills, s => [s.status]),
          tags: facetCounts(skills, s => s.tags).slice(0, 24)
        }
      }, null, 2)
    }] };
  });

  srv.registerResource('skill-detail', new ResourceTemplate('video://skills/{skillId}', { list: undefined }), {
    title: 'One full skill record with evidence', mimeType: 'application/json'
  }, async (uri, vars) => ({ contents: [{
    uri: uri.href, mimeType: 'application/json',
    text: JSON.stringify(await readSkill(String(vars.skillId)), null, 2)
  }] }));

  srv.registerResource('library-index', 'video://library', {
    title: 'Second layer: reusable asset library with taxonomy', mimeType: 'application/json'
  }, async () => {
    const assets = await listAssets({});
    return { contents: [{
      uri: 'video://library', mimeType: 'application/json',
      text: JSON.stringify({
        assets,
        facets: {
          media: facetCounts(assets, a => [a.taxonomy?.media || a.kind]),
          purpose: facetCounts(assets, a => a.taxonomy?.purpose),
          quality: facetCounts(assets, a => [a.taxonomy?.quality || 'draft']),
          rights: facetCounts(assets, a => [a.usageRights?.tier || 'unknown'])
        }
      }, null, 2)
    }] };
  });

  srv.registerResource('library-detail', new ResourceTemplate('video://library/{assetId}', { list: undefined }), {
    title: 'One asset record with taxonomy, provenance, code and usage', mimeType: 'application/json'
  }, async (uri, vars) => ({ contents: [{
    uri: uri.href, mimeType: 'application/json',
    text: JSON.stringify(await readAsset(String(vars.assetId)), null, 2)
  }] }));

  srv.registerResource('director-rubric', 'video://director/rubric', {
    title: 'Director critic rubric (vendored MIT)', mimeType: 'text/markdown'
  }, async () => ({ contents: [{ uri: 'video://director/rubric', mimeType: 'text/markdown', text: await readRubric() }] }));

  srv.registerResource('director-ai-tells', 'video://director/ai-tells', {
    title: 'Banned AI defaults for visual review', mimeType: 'text/markdown'
  }, async () => ({ contents: [{ uri: 'video://director/ai-tells', mimeType: 'text/markdown', text: await readTells() }] }));

  srv.registerResource('director-benchmarks', 'video://director/benchmarks', {
    title: 'Director benchmark library (technique/register dials)', mimeType: 'text/markdown'
  }, async () => ({ contents: [{ uri: 'video://director/benchmarks', mimeType: 'text/markdown', text: await readBenchmarks() }] }));

  srv.registerResource('project-spec', new ResourceTemplate('video://projects/{projectId}/spec', { list: undefined }), {
    title: 'Project spec.json', mimeType: 'application/json'
  }, async (uri, vars) => {
    const { spec } = await getProject(String(vars.projectId));
    return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(spec, null, 2) }] };
  });

  srv.registerResource('project-qa', new ResourceTemplate('video://projects/{projectId}/qa', { list: undefined }), {
    title: 'Latest QA report', mimeType: 'application/json'
  }, async (uri, vars) => {
    const qa = await (await import('./qa.js')).readQa(String(vars.projectId));
    return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(qa || { error: 'no QA report yet' }, null, 2) }] };
  });

  // The human review queue: notes pinned on the picture, with the fix cards built from them.
  srv.registerResource('project-review', new ResourceTemplate('video://projects/{projectId}/review', { list: undefined }), {
    title: 'Open review notes from the human reviewer', mimeType: 'application/json'
  }, async (uri, vars) => {
    const projectId = String(vars.projectId);
    const open = await listAnnotations(projectId, { status: 'open' });
    let cards = null;
    try { cards = JSON.parse(await readProjectFile(projectId, 'reviews/fixcards.json')); } catch { cards = null; }
    const review = {
      projectId, revision: open.revision, open: open.items.length, counts: open.counts, cursor: open.cursor,
      notes: open.items.map(a => ({ id: a.id, t: a.t, shotId: a.shotId, region: a.region, scope: a.scope || 'both', text: a.text, stale: a.stale })),
      fixCards: cards?.cards || [],
      next: open.items.length ? 'Call the apply-review prompt, or work through the notes: smallest change per note, respect mustNotChange, render, verify.reproduce, then feedback(action:"resolve").' : 'No open notes.'
    };
    return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(review, null, 2) }] };
  });

  // ---- Prompts ----
  srv.registerPrompt('fast-iterate', {
    description: 'Tight code-preview-modify loop for a code video: avoid full renders while iterating',
    argsSchema: { projectId: z.string() }
  }, async ({ projectId }) => ({
    messages: [{ role: 'user', content: { type: 'text', text: [
      `You are iterating on the scene of project ${projectId}. A full render is slow; do not use render.start while experimenting.`,
      'Loop: (1) write a candidate change; (2) call preview(action:"whatif", projectId, code or specEdits, times:[3-5 representative moments], compare:true, checks:true); (3) look at the returned before/after image and the candidate frames; (4) read layoutOk/contrastOk and their violations; (5) adjust and repeat.',
      'Before drawing, pick a craft skill from the skill library (cr-story-circle-8, cr-color-script, cr-motion-brand-rules, cr-kinetic-type-hierarchy, cr-review-loop, cr-export-audit) and follow its checks. Use plan(action:"story-circle")/plan(action:"color-script") to write the structure into spec, then look(action:"color-script") to apply it.',
      'whatif never writes to the project and creates no revision, so you can try as many candidates as needed. For a custom scene, prefer `patches` [{find,replace}] over resending full code; persist the exact same patches with scene(action:"patch-code"). For a template scene, pass `specEdits`. Keep checks:true so layout, contrast, scene validity, determinism and spec are all checked in the same call.',
      'When the frames are good, persist exactly once with scene(action:"build", mode:"custom", code:...) or spec(action:"set"), then run preview(action:"stills") for a final look and only then render(action:"start").',
      'If layout or contrast checks fail, fix them in the candidate before persisting. Do not ask the human to review every experiment.'
    ].join('\n') } }]
  }));

  srv.registerPrompt('skill-author', {
    description: 'Turn a flow that worked in a real project into a draft skill, verify it by replay, then promote it',
    argsSchema: { projectId: z.string(), kind: z.string() }
  }, async ({ projectId, kind }) => ({
    messages: [{ role: 'user', content: { type: 'text', text: [
      `Project ${projectId} just succeeded. Decide whether a reusable methodology emerged. If so, propose it as a skill of kind ${kind}.`,
      'A skill needs name, intent, inputs, steps, outputs, checks (measurable), provenance naming this project and its revision, and a licence.',
      'Call skill.draft first. It stays draft. Then call skill.verify: it replays executable steps in a throwaway project and runs lint and QA.',
      'After one successful real use, call skill.promote. If validation fails or you change your mind, call skill.deprecate with the reason.',
      'Read video://skills to see what already exists; do not promote a duplicate intent.'
    ].join('\n') } }]
  }));

  srv.registerPrompt('library-curate', {
    description: 'Turn project artifacts into reusable library assets, classify them and raise quality through real reuse',
    argsSchema: { projectId: z.string() }
  }, async ({ projectId }) => ({
    messages: [{ role: 'user', content: { type: 'text', text: [
      `Project ${projectId} produced useful artifacts. Use library.derive with the project id, its revision and the artifact paths to register them into the second layer.`,
      'Tag each asset with media type, purpose, quality and traits. Use library.classify to get a suggestion first.',
      'Call library.analyze to check file, media probe, licence tier and any code fragment. Licence is independent of quality: without a usable licence an asset can never be bound.',
      'Call library.curate to move draft to verified; curated needs two successful reuses or a human review in the workbench.',
      'For a code-bearing asset, use library.instantiate in the next project and verify.reproduce to confirm deterministic frames. Read video://library before you start.'
    ].join('\n') } }]
  }));

  srv.registerPrompt('brief-to-spec', {
    description: 'Turn a user brief into a structured plan for this MCP toolchain',
    argsSchema: { brief: z.string() }
  }, async ({ brief }) => ({
    messages: [{ role: 'user', content: { type: 'text', text: [
      'You are planning a code-generated video. No video model is available; your job is to write/revise code and call MCP tools.',
      'User brief: ' + brief,
      'Version rule: a film is a work. For the first pass use project.create; for every later iteration of the same film use project.fork so it becomes v2/v3 of the same work, not a separate project. Use project.works to see existing works before starting.',
      '',
      'Workflow: style.recommend -> style.read -> plan.storyboard -> (get human confirmation on shots and three angles) -> scene.build -> preview.stills -> render.estimate -> (get human confirmation) -> render.start -> render.status -> qa.report -> spec.set/scene.patch for revisions -> deliver.export with human approvalToken.',
      'Taste rules: first pick a concrete reference style; learn rhythm and palette without copying content; generate three narration angles; align cuts to BPM; make transitions grow out of the previous shot; product demos must use the real logo/screenshots/brand color; look at preview images before approving.',
      'Return a short plan: chosen style id, 3-6 shots with timings, audio choice, and which fields you expect to tweak after seeing preview frames.'
    ].join('\n') } }]
  }));

  srv.registerPrompt('apply-review', {
    description: 'Apply the human reviewer notes on a project: smallest change per note, then render, check and resolve',
    argsSchema: { projectId: z.string() }
  }, async ({ projectId }) => ({
    messages: [{ role: 'user', content: { type: 'text', text: [
      `Read video://projects/${projectId}/review. The notes come from a human who watched and listened. Each note has a scope: visual, audio, or both.`,
      'For each open note: (1) check its scope; (2) for visual/both read the shot at its time and region, for audio/both listen to the sound at that time via score.preview or the rendered audio; (3) choose the smallest change that answers it (spec.captions, spec(timeline) for timing/transition/layout/shape/camera, look.set, scene.patch as a last resort); (3) respect every item in its fix card mustNotChange; (4) do not change things the note did not ask for.',
      'To check a fix before committing it, call preview(action:"whatif", projectId, annotationId, code or specEdits, compare:true, checks:true). It renders the exact time of the note, returns before/after frames, a crop of the region the human pointed at, and all cheap checks. Only resolve a note once its own frames look right.',
      'Then: scene.build if the scene changed, render.start, qa.report, verify.lint runtime, verify.reproduce, and preview.stills at the noted times.',
      'Finally resolve each note with feedback(action:"resolve", id, status:"resolved", resolution:"<what you changed and why>"). Do not ask the human to edit the project; they only review.'
    ].join('\n') } }]
  }));

  srv.registerPrompt('review-qa', {
    description: 'Interpret a QA report plus preview frames and propose the smallest next edit',
    argsSchema: { projectId: z.string() }
  }, async ({ projectId }) => ({
    messages: [{ role: 'user', content: { type: 'text', text:
      `Read video://projects/${projectId}/qa and the preview images from preview.stills. Identify the smallest change that fixes the reported issues. Prefer spec.set over scene.patch, and scene.patch over scene.build(custom). Always state which shots should be re-rendered and call qa.diff afterward to prove the change was local. Remember: notVerified means a human must watch/listen.`
    } }]
  }));

  return srv;
}

async function buildManifest(projectId, revision, artifacts) {
  const meta = await getProject(projectId);
  const rev = revision || meta.revision;
  const styles = [];
  for (const id of meta.spec.styleIds || []) {
    try { const s = await styleRead(id); styles.push({ id: s.id, name: s.name, license: s.license, upstream: s.upstream }); }
    catch { styles.push({ id, error: 'style not found' }); }
  }
  return {
    projectId, revision: rev, title: meta.spec.title, generatedAt: now(),
    generatedBy: 'external agent via @codevideo/mcp (no video/image generation model used by this product)',
    renderer: isPathtrace(meta.spec || {})
      ? 'MuTracer 0.4.0 offline path tracing (WebGPU + OIDN, WebGL2 + JNLM fallback) in Chrome, FFmpeg encode'
      : 'headless Chromium + FFmpeg on this machine',
    pathtrace: isPathtrace(meta.spec || {}) ? pathtraceConfig(meta.spec) : null,
    audio: meta.spec.score
      ? 'declarative score compiled to deterministic stereo events; two-pass loudnorm to ' + (meta.spec.score.master?.target ?? -16) + ' LUFS'
      : 'synthesised in code from BPM events',
    look: meta.spec.look || null,
    score: meta.spec.score || null,
    facts: meta.spec.facts || [],
    methods: meta.spec.methods || [],
    materials: meta.spec.materials || [],
    skillLibrary: { source: '_skillLibrary.json', note: 'Unified first layer; every skill records kind, checks, provenance and evidence.' },
    assetLibrary: { source: '_assetLibrary.json', note: 'Unified second layer; every asset records taxonomy, licence, code and usage.' },
    plan: meta.spec.plan || null,
    workflows: (await workflowListJobs()).filter(j => j.projectId === projectId).map(j => ({ jobId: j.jobId, workflowId: j.workflowId, status: j.status })),
    qaMatrix: await (async () => {
      try { return JSON.parse(await readProjectFile(projectId, `renders/${rev}/qa-matrix.json`)); }
      catch { return null; }
    })(),
    specSchemaVersion: (await import('./schema.js')).SPEC_SCHEMA_VERSION,
    brand: meta.spec.brand || null,
    sampleLibrary: { license: 'CC0 1.0 — generated in code', note: 'Optional one-shots; see _samples/LICENSE.txt' },
    directorRubric: {
      source: 'vendor/director-skills/',
      license: 'MIT (see LICENSE-*.txt)',
      upstream: [
        'https://github.com/win4r/video-director',
        'https://github.com/SnazzyGaz/creative-director',
        'https://github.com/thenguyentrong/pro-video-editing'
      ],
      note: 'Rubric and critique loop are vendored; taste remains with the human owner.'
    },
    styles,
    fonts: ['system fonts / bundled OFL fonts if supplied by agent'],
    assets: (await import('./store.js')).projectDir(projectId) + '/assets',
    assetRegistry: {
      source: '_assetLibrary.json',
      projectAssets: meta.spec.assets || [],
      note: 'Agent-supplied reference/production assets with source, license, author and SHA-256. Render bindings require a usable licence or human rights confirmation.'
    },
    verification: await readVerify(projectId, rev).then(v => v ? { ok: v.ok, checks: v.checks?.length || 0, problems: v.problems || [] } : null).catch(() => null),
    c2pa: 'not embedded in MVP',
    licenseNote: 'Style library: free to share, must not be resold as a paid course or paid skill; upstream attribution required.',
    artifacts
  };
}
