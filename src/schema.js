import { z } from 'zod';

const looseObject = z.object({}).passthrough();

export const SPEC_SCHEMA_VERSION = 1;

// Shot camera moves the template renderer applies to a shot's content (not the
// background or HUD). Other strings are kept for compatibility and render as static.
export const CAMERA_MOVES = ['static', 'slow-push', 'pull-back', 'pan-left', 'pan-right'];

// Transition out of a shot, drawn over the last `duration` fraction of that shot.
export const TRANSITION_TYPES = ['polygon', 'dip', 'wipe-left', 'wipe-right', 'dissolve', 'cut'];

export const specSchema = z.object({
  title: z.string().min(1).optional(),
  brief: z.string().optional(),
  aspect: z.enum(['16:9', '9:16', '1:1', '4:3']).optional(),
  duration: z.number().min(2).max(120).optional(),
  fps: z.number().int().min(12).max(60).optional(),
  resolution: z.enum(['720p', '1080p', '4K']).optional(),
  outputFormats: z.array(z.enum(['mp4', 'mov', 'gif', 'webm'])).optional(),
  bpm: z.number().min(40).max(200).optional(),
  styleIds: z.array(z.string()).optional(),
  stylePrompt: z.string().optional(),
  references: z.array(looseObject).optional(),
  constraints: z.object({
    safeInset: z.union([z.string(), z.number()]).optional(),
    forbid: z.array(z.string()).optional()
  }).passthrough().optional(),
  audio: z.object({
    type: z.enum(['none', 'bgm', 'sfx', 'voice', 'voice+bgm']).optional(),
    music: z.string().optional(),
    voice: z.boolean().optional()
  }).passthrough().optional(),
  shots: z.record(z.string(), z.object({
    start: z.number().optional(),
    end: z.number().optional(),
    text: z.string().optional(),
    caption: z.string().optional(),
    camera: z.string().optional(),
    emphasis: z.string().optional(),
    cameraAmount: z.number().min(0.25).max(2).optional(),
    shape: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).optional(),
    transition: z.object({
      type: z.enum(['polygon', 'dip', 'wipe-left', 'wipe-right', 'dissolve', 'cut']).optional(),
      duration: z.number().min(0.02).max(0.6).optional()
    }).optional()
  }).passthrough()).optional(),
  shotOrder: z.array(z.string()).optional(),
  captions: z.array(z.object({ t0: z.number(), t1: z.number(), text: z.string() }).passthrough()).optional(),
  captionStyle: z.object({
    position: z.enum(['top', 'bottom']).optional(),
    outline: z.boolean().optional(),
    size: z.number().min(0.02).max(0.06).optional(),
    anchor: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).optional()
  }).passthrough().optional(),
  titleStyle: z.object({
    outline: z.boolean().optional(),
    shadow: z.boolean().optional()
  }).passthrough().optional(),
  voice: z.object({
    assetId: z.string().optional(),
    storedPath: z.string(),
    offsetSec: z.number().min(0).optional(),
    gainDb: z.number().min(-30).max(12).optional(),
    duckDb: z.number().min(0).max(24).optional(),
    durationSec: z.number().optional()
  }).passthrough().optional(),
  threeAngles: z.array(z.string()).optional(),
  sceneMode: z.enum(['template', 'custom', 'pathtrace']).optional(),
  renderer: z.enum(['canvas2d', 'webgl', 'webgpu-pathtrace', 'pathtrace']).optional(),
  pathtrace: z.object({
    samples: z.number().int().min(1).max(4096).optional(),
    previewSamples: z.number().int().min(1).max(512).optional(),
    bounces: z.number().int().min(1).max(20).optional(),
    seed: z.number().int().min(0).optional(),
    denoiser: z.enum(['auto', 'oidn', 'jnlm', 'none']).optional(),
    toneMapping: z.string().optional(),
    backend: z.enum(['auto', 'webgpu', 'webgl']).optional(),
    scene: z.enum(['materials', 'rainy-night', 'rainy-night-woman']).optional(),
    hdri: z.string().optional(),
    character: z.string().optional(),
    characterOptions: looseObject.optional(),
    prop: looseObject.optional(),
    animation: looseObject.optional(),
    groundTextures: z.object({
      albedo: z.string().optional(), roughness: z.string().optional(), normal: z.string().optional()
    }).passthrough().optional(),
    fStop: z.number().min(0).optional()
  }).passthrough().optional(),
  look: looseObject.optional(),
  score: looseObject.optional(),
  facts: z.array(z.union([z.string(), looseObject])).optional(),
  assets: z.array(looseObject).optional(),
  brand: looseObject.optional(),
  methods: z.array(z.object({
    id: z.string(),
    appliedAt: z.string().optional(),
    inputs: looseObject.optional()
  }).passthrough()).optional(),
  materials: z.array(z.object({
    id: z.string(),
    appliedAt: z.string().optional(),
    parameters: looseObject.optional(),
    shaderCost: z.union([z.string(), z.number()]).optional(),
    target: z.string().nullable().optional()
  }).passthrough()).optional(),
  hook: looseObject.optional(),
  matchCut: looseObject.optional(),
  storyArc: looseObject.optional(),
  payoff: looseObject.optional(),
  testMatrix: looseObject.optional(),
  plan: looseObject.optional(),
  requireFacts: z.boolean().optional(),
  requireScopeDiff: z.boolean().optional(),
  review: looseObject.optional(),
  createdAt: z.string().optional()
}).passthrough();

export function validateSpec(spec) {
  const result = specSchema.safeParse(spec || {});
  const errors = result.success ? [] : result.error.issues.map(i => ({
    path: i.path.join('.') || '(root)',
    message: i.message
  }));
  const warnings = [];
  const s = spec || {};
  if (/\d|\$|%/.test(String(s.brief || '')) && !(s.facts?.length)) {
    warnings.push('brief 含数字但未登记 facts；导演验收会标记为 unverified。');
  }
  if (s.methods?.length && !s.plan) {
    warnings.push('已绑定方法但没有创作计划；建议先 plan.propose。');
  }
  if (s.look?.shader && (s.look?.supersample || s.quality === 'high')) {
    warnings.push('WebGL shader + 2× 超采样会显著增加渲染时间。');
  }
  for (const [id, shot] of Object.entries(s.shots || {})) {
    if (shot?.camera && !CAMERA_MOVES.includes(shot.camera)) {
      warnings.push(`shots.${id}.camera "${shot.camera}" is not a template camera move; it renders as static. Use one of: ${CAMERA_MOVES.join(', ')}.`);
    }
  }
  if (s.sceneMode === 'custom' && !(s.constraints?.forbid || []).includes('Math.random')) {
    warnings.push('custom 场景未在 constraints.forbid 列出 Math.random。');
  }
  return { ok: errors.length === 0, errors, warnings, schemaVersion: SPEC_SCHEMA_VERSION };
}

export function assertValidSpec(spec, note = '') {
  const result = validateSpec(spec);
  if (!result.ok) {
    const msg = result.errors.map(e => `${e.path}: ${e.message}`).join('; ');
    throw Object.assign(new Error(`Invalid spec${note ? ' (' + note + ')' : ''}: ${msg}`), { code: 'SPEC_INVALID', details: result });
  }
  return result;
}
