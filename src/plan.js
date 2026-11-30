/**
 * Intent planning layer (P3).
 *
 * plan.propose turns a brief into a deterministic creative plan: three candidate
 * structures, a selected direction, method bindings, timed beats, measurable
 * checks and the workflow that can execute it. plan.apply is gated by a token
 * issued in the web workbench.
 */
import path from 'node:path';
import { config, log } from './config.js';
import { getProject, saveSpec, nextRevision, appendDecision, writeProjectFile, readProjectFile, projectFileExists } from './store.js';
import { makeId, now } from './util.js';
import { recommendMethods, applyMethod } from './methods.js';
import { benchmarkDials } from './director.js';

function parseDuration(brief = '', fallback = 30) {
  const m = String(brief).match(/(\d+(?:\.\d+)?)\s*(秒|s|sec|seconds)/i);
  return m ? Number(m[1]) : fallback;
}
function parseAspect(brief = '') {
  if (/9:16|竖屏|短视频/.test(brief)) return '9:16';
  if (/1:1|方版/.test(brief)) return '1:1';
  if (/4:3/.test(brief)) return '4:3';
  return '16:9';
}
function firstSentence(text) {
  return String(text || '').split(/[。！？!?\n]/)[0].trim().slice(0, 80);
}

const STRUCTURES = [
  { id: 'linear', name: '线性递进', logline: '钩子 → 证据 → 演示 → 规模 → CTA', fit: /介绍|讲解|教程|产品|发布/ },
  { id: 'inverted', name: '结果先行', logline: '结果 → 回溯证据 → 方法 → 再证实 → CTA', fit: /震撼|数据|规模|结果|先看/ },
  { id: 'montage', name: '蒙太奇', logline: '多场景快切 → 一个贯穿物 → 收束', fit: /多资产|多场景|合集|万物|世界/ }
];

function selectStructure(brief) {
  const hit = STRUCTURES.find(s => s.fit.test(brief));
  return hit || STRUCTURES[0];
}

function selectBenchmark(brief) {
  if (/竖屏|社媒|信息流|9:16/.test(brief)) return 'social-vertical';
  if (/讲解|说明|教程|科普|为什么/.test(brief)) return 'editorial-explainer';
  if (/文档|纪实|故事/.test(brief)) return 'brand-documentary';
  return 'cinematic-fintech-launch';
}

function selectWorkflow(brief, aspect) {
  if (aspect === '9:16' || /竖屏|切条|社媒/.test(brief)) return 'social-cutdown-v2';
  if (/讲解|说明|教程|科普/.test(brief)) return 'explainer-v2';
  return 'product-launch-v2';
}

function buildTimeline(duration, structure) {
  const n = 6;
  const beats = [];
  const labels = structure.id === 'inverted'
    ? ['结果钩子', '规模证据', '回溯起点', '方法演示', '再证实', 'CTA']
    : structure.id === 'montage'
      ? ['快速开场', '场景一', '场景二', '贯穿物', '收束', 'CTA']
      : ['钩子', '承诺', '证据', '演示', '规模', 'CTA'];
  for (let i = 0; i < n; i++) {
    const start = Number((duration * i / n).toFixed(2));
    const end = Number((duration * (i + 1) / n).toFixed(2));
    beats.push({
      id: `b${String(i + 1).padStart(2, '0')}`,
      start, end,
      beat: labels[i],
      read: i === 0 ? 'subject + promise' : i === n - 1 ? 'CTA' : 'one idea',
      cue: i === 0 ? 'frame 0' : i === n - 1 ? 'payoff' : 'beat / bar'
    });
  }
  return beats;
}

function isNoTextCinematic(text) {
  return /电影感|写实|中景|特写|无字幕|无文字|画面叙事|cinematic|35mm|浅景深|镜头质感/i.test(text || '');
}

export async function proposePlan(brief = '', options = {}) {
  const text = String(brief || '').trim();
  const noText = isNoTextCinematic(text);
  const duration = Number(options.duration || parseDuration(text, 30));
  const aspect = options.aspect || parseAspect(text);
  const title = options.title || firstSentence(text) || 'Untitled plan';
  const structure = selectStructure(text);
  const benchmark = selectBenchmark(text);
  const dials = benchmarkDials(benchmark) || {};
  const workflowId = selectWorkflow(text, aspect);
  const recs = await recommendMethods(text, { limit: 8 });
  let methods = recs.filter(r => r.score > 0).slice(0, 6).map(r => ({
    id: r.id, reason: `brief 匹配分 ${r.score}`, options: {}
  }));
  if (noText) {
    methods = [{ id: 'cinematic-no-text', reason: '电影感/写实/无文字镜头：禁止文字钩子与 CTA', options: { subject: title, camera: 'steady dolly-in' } }];
  } else if (!methods.some(m => m.id === 'hook-3s')) {
    methods.unshift({ id: 'hook-3s', reason: '所有带信息传达的片子都需要前三秒可读钩子', options: { hookText: title, cta: options.cta || '' } });
  }
  if (/\d|\$|%|\d+[+KMB]/.test(text) && !noText && !methods.some(m => m.id === 'facts-trace')) methods.push({ id: 'facts-trace', reason: 'brief 含数字，需要溯源', options: { facts: options.facts || [] } });
  if (/切点|转场|承接/.test(text) && !noText && !methods.some(m => m.id === 'match-cut-ring')) methods.push({ id: 'match-cut-ring', reason: 'brief 强调切点', options: { window: 0.6 } });

  const checks = [
    ...methods.flatMap(m => [`method:${m.id}`]),
    'qa.status=pass',
    'director.ship=true',
    'human.approval-token'
  ];
  const plan = {
    id: 'plan_' + makeId('').replace(/^_/, ''),
    title, brief: text, duration, aspect,
    intent: firstSentence(text) || title,
    structures: STRUCTURES.map(s => ({ ...s, selected: s.id === structure.id })),
    selected: structure.id,
    benchmark: { id: benchmark, dials },
    cinematicNoText: noText,
    clock: dials.clock || 'music grid',
    methods,
    timeline: buildTimeline(duration, structure),
    checks,
    budget: { duration, frames: duration * 30, methods: methods.length, estimatedRender: Math.round(duration * 30 * 0.15) },
    gates: [
      { id: 'plan-approval', required: true, label: '批准计划后才可以执行工作流' },
      { id: 'export-approval', required: true, label: '交付仍需工作台批准' }
    ],
    workflowId,
    status: 'draft',
    createdAt: now()
  };
  return plan;
}

export async function savePlan(projectId, plan) {
  const rel = `plan/${plan.id}.json`;
  await writeProjectFile(projectId, rel, JSON.stringify(plan, null, 2));
  await writeProjectFile(projectId, 'plan/current.json', JSON.stringify({ planId: plan.id, savedAt: now() }, null, 2));
  await appendDecision(projectId, `[plan.propose] ${plan.id} · ${plan.selected} · ${plan.methods.length} methods`);
  return rel;
}

export async function loadPlan(projectId, planId = null) {
  let id = planId;
  if (!id && await projectFileExists(projectId, 'plan/current.json')) {
    try { id = JSON.parse(await readProjectFile(projectId, 'plan/current.json')).planId; } catch { return null; }
  }
  if (!id) return null;
  const rel = `plan/${id}.json`;
  if (!(await projectFileExists(projectId, rel))) return null;
  return JSON.parse(await readProjectFile(projectId, rel));
}

export async function issuePlanApproval(projectId, planId) {
  const token = makeId('pap');
  await writeProjectFile(projectId, `plan/${planId}.approval.json`, JSON.stringify({ token, planId, at: now() }, null, 2));
  return token;
}

export async function checkPlanApproval(projectId, planId, token) {
  const rel = `plan/${planId}.approval.json`;
  if (!(await projectFileExists(projectId, rel))) return false;
  try { return JSON.parse(await readProjectFile(projectId, rel)).token === token; }
  catch { return false; }
}

export async function applyPlan(projectId, planId, approvalToken) {
  const plan = await loadPlan(projectId, planId);
  if (!plan) throw Object.assign(new Error('Plan not found: ' + planId), { code: 'PLAN_NOT_FOUND' });
  if (!(await checkPlanApproval(projectId, planId, approvalToken))) {
    throw Object.assign(new Error('Valid plan approval token required. Approve the plan in the workbench first.'), { code: 'PLAN_APPROVAL_REQUIRED' });
  }
  for (const m of plan.methods) {
    try { await applyMethod(projectId, m.id, m.options || {}); }
    catch (e) { log('plan.apply method failed', m.id, e.message); }
  }
  const applied = { ...plan, status: 'applied', appliedAt: now(), approvalToken };
  await writeProjectFile(projectId, `plan/${plan.id}.json`, JSON.stringify(applied, null, 2));
  const meta = await getProject(projectId);
  const spec = JSON.parse(JSON.stringify(meta.spec || {}));
  spec.plan = applied;
  await saveSpec(projectId, spec, `plan.apply ${plan.id}`);
  const revision = await nextRevision(projectId, `plan.apply ${plan.id}`);
  await appendDecision(projectId, `[plan.apply] ${plan.id} → workflow ${plan.workflowId}`);
  return {
    projectId, revision, plan: spec.plan,
    nextTools: ['workflow.run'],
    workflow: { workflowId: plan.workflowId, inputs: { title: plan.title, brief: plan.brief, duration: plan.duration, profile: { fps: 30, resolution: '720p' } } }
  };
}
