/**
 * Procedural material recipes (M1).
 *
 * Each recipe is data + a GLSL reference implementation. It is not an image
 * texture: the recipe can be bound into spec.json, inspected by the agent and
 * pasted into a WebGL / path-tracing scene. M2 will make path tracers consume
 * the OpenPBR parameters directly; M1 proves the materials are distinguishable
 * in a deterministic single-frame render.
 */
import path from 'node:path';
import { config } from './config.js';
import { getProject, saveSpec, nextRevision, appendDecision } from './store.js';
import { now } from './util.js';

const FILE = path.join(config.workspace, '_materialLibrary.json');

const MATERIALS = [
  {
    id: 'skin-sss', name: '程序化皮肤', category: 'skin', model: 'OpenPBR 1.1',
    intent: '柔和的次表面散射 terminator、双瓣高光、毛孔细节，避免塑料感',
    tags: ['skin', 'subsurface', 'sss', '皮肤', '人脸', '双瓣高光'],
    parameters: {
      baseColor: [0.72, 0.48, 0.38],
      roughness: 0.38,
      specularF0: 0.028,
      subsurfaceWeight: 1.0,
      subsurfaceRadius: [1.0, 0.2, 0.1],
      subsurfaceAnisotropy: 0.25,
      specularRoughnessA: 0.18,
      specularRoughnessB: 0.42,
      poreNormalStrength: 0.08,
      wrap: 0.32
    },
    steps: [
      '用几何法线（非 normal map）计算曲率，驱动预积分 SSS LUT',
      'wrap diffuse 用能量守恒形式 (N·L+w)/(1+w)^2',
      '双 GGX lobe 模拟皮脂层 + 角质层',
      '程序化毛孔 normal 只驱动 N·L，不破坏曲率估计'
    ],
    glsl: [
      'float wrapDiffuse(float NoL, float w){ return clamp((NoL+w)/pow(1.0+w,2.0),0.0,1.0); }',
      'float ggx(float NoH,float a){ float a2=a*a; float d=NoH*NoH*(a2-1.0)+1.0; return a2/(3.14159*d*d); }',
      'vec3 skinShade(vec3 n,vec3 v,vec3 l,vec3 albedo,float rough){',
      '  float NoL=dot(n,l), NoV=max(dot(n,v),0.0), NoH=max(dot(n,normalize(l+v)),0.0);',
      '  float diff=albedo*wrapDiffuse(NoL,0.32);',
      '  float spec=0.5*ggx(NoH,rough*0.5)+0.5*ggx(NoH,min(1.0,rough*1.25));',
      '  float sss=pow(clamp(1.0-NoV,0.0,1.0),3.0)*vec3(1.0,0.35,0.22);',
      '  return diff+spec*0.028+sss*0.11;',
      '}'
    ].join('\n'),
    checks: ['terminator 偏红且柔和', '高光不是单一塑料点', '鼻尖/耳廓等薄处有透光感'],
    budget: { shaderCost: 'medium', textures: 0 },
    provenance: 'OpenPBR 1.1 subsurface + Filament wrap/preintegrated + Pixar Foundation for Materials',
    license: 'MIT-derived / OpenPBR ASF'
  },
  {
    id: 'cloth-sheen', name: '程序化织物', category: 'cloth', model: 'OpenPBR 1.1',
    intent: '布料/防风外套的柔软高光与绒毛边缘，避免 GGX 塑料感',
    tags: ['cloth', 'fabric', 'sheen', '织物', '布料', '外套', 'anisotropy'],
    parameters: {
      baseColor: [0.07, 0.16, 0.28],
      roughness: 0.86,
      sheenColor: [0.35, 0.52, 0.75],
      sheenRoughness: 0.5,
      sheenWeight: 0.42,
      subsurfaceColor: [0.10, 0.18, 0.30],
      anisotropy: 0.25,
      weaveScale: 0.65
    },
    steps: [
      '用 Charlie distribution 代替 GGX 计算 grazing sheen',
      'Neubelt visibility 近似纤维多次散射',
      'weave normal/roughness 提供细密织纹',
      '防风尼龙叠加薄 coat，降低 sheen 强度'
    ],
    glsl: [
      'float charlie(float NoH,float a){ float inv=1.0/max(a,0.01); return pow(max(sin(acos(clamp(NoH,0.0,1.0))),0.0),inv); }',
      'float neubelt(float NoL,float NoV){ return 0.25/(NoL+NoV-NoL*NoV+0.001); }',
      'vec3 clothShade(vec3 n,vec3 v,vec3 l,vec3 base,vec3 sheenC){',
      '  float NoL=max(dot(n,l),0.0), NoV=max(dot(n,v),0.0), NoH=max(dot(n,normalize(l+v)),0.0);',
      '  float diff=base*(0.35+0.65*NoL);',
      '  float sh=charlie(NoH,0.5)*neubelt(NoL,NoV)*0.42;',
      '  return diff+sheenC*sh;',
      '}'
    ].join('\n'),
    checks: ['边缘有柔和绒光', '布面不是硬塑料高光', '织纹在近景可辨但不摩尔纹'],
    budget: { shaderCost: 'medium', textures: 0 },
    provenance: 'Filament Cloth / Charlie sheen / OpenPBR fuzz',
    license: 'MIT-derived / OpenPBR ASF'
  },
  {
    id: 'wet-asphalt-lagarde', name: '程序化湿沥青', category: 'ground', model: 'OpenPBR 1.1',
    intent: '孔隙变暗、水膜 coat、水洼与涟漪，霓虹反射 obeys wetness field',
    tags: ['wet', 'asphalt', 'ground', 'puddle', '沥青', '湿地', '反射', '雨夜'],
    parameters: {
      porosity: 0.82,
      albedoDarken: 0.55,
      roughnessDry: 0.74,
      roughnessWet: 0.18,
      coatWeight: 1.0,
      coatRoughness: 0.02,
      puddleCoverage: 0.42,
      puddleScale: 3.0,
      rippleCell: 0.17,
      wetnessFieldShared: true
    },
    steps: [
      '上表面用 domain-warped world noise 生成 puddle mask',
      '湿区 albedo 变暗最多 55%，roughness 按 wetness 插值',
      '水膜作为 coat 层；水洼内 coat roughness≈0.02 且法线压平',
      '涟漪按世界网格扩张；同一 wetness mask 驱动材质/雨滴/车轮'
    ],
    glsl: [
      'float wetness(vec3 p){ return fbm(p.xz*0.35); }',
      'float puddleMask(vec3 p){ float w=fbm(p.xz*0.25+fbm(p.xz*0.1)*2.0); return smoothstep(0.52,0.72,w); }',
      'vec3 wetAsphalt(vec3 p,vec3 n,vec3 refl){',
      '  float w=wetness(p), pm=puddleMask(p);',
      '  vec3 dry=vec3(0.020,0.026,0.038)*(1.0-0.55*w);',
      '  float rough=mix(0.74,0.18,pm);',
      '  vec3 coat=refl*(0.55+0.45*pm);',
      '  return mix(dry,coat,0.30+0.55*pm);',
      '}'
    ].join('\n'),
    checks: ['干湿过渡自然', '水洼有清晰镜面感', '雨滴溅射与视觉湿度位置一致'],
    budget: { shaderCost: 'high', textures: 0 },
    provenance: 'Lagarde wet-surface model + Saltline shared wetness mask + Blender weather-fx',
    license: 'MIT-derived'
  }
];

async function readLib() {
  try { return JSON.parse(await fspRead(FILE)); }
  catch { return { version: 1, materials: MATERIALS }; }
}
async function fspRead(p) { const fsp = await import('node:fs/promises'); return fsp.readFile(p, 'utf8'); }
async function writeLib(lib) {
  const fsp = await import('node:fs/promises');
  await fsp.mkdir(config.workspace, { recursive: true });
  await fsp.writeFile(FILE, JSON.stringify(lib, null, 2), 'utf8');
}

export async function ensureMaterialLibrary() {
  let lib;
  try { lib = JSON.parse(await fspRead(FILE)); }
  catch { lib = { version: 1, createdAt: now(), materials: [] }; }
  const have = new Set((lib.materials || []).map(m => m.id));
  const missing = MATERIALS.filter(m => !have.has(m.id));
  if (missing.length) {
    lib.materials = (lib.materials || []).concat(missing);
    lib.version = Math.max(Number(lib.version || 1), 2);
    lib.migratedAt = now();
  }
  await writeLib(lib);
  return lib;
}

export async function listMaterials({ category = '', keyword = '' } = {}) {
  const lib = await ensureMaterialLibrary();
  const q = String(keyword || '').toLowerCase();
  return (lib.materials || []).filter(m =>
    (!category || m.category === category) &&
    (!q || `${m.id} ${m.name} ${m.intent} ${m.tags.join(' ')}`.toLowerCase().includes(q))
  ).map(m => ({
    id: m.id, name: m.name, category: m.category, model: m.model,
    intent: m.intent, checks: m.checks, tags: m.tags
  }));
}

export async function readMaterial(id) {
  const lib = await ensureMaterialLibrary();
  const m = (lib.materials || []).find(x => x.id === id);
  if (!m) throw Object.assign(new Error('Material not found: ' + id), { code: 'MATERIAL_NOT_FOUND' });
  return m;
}

export async function recommendMaterials(brief = '', limit = 3) {
  const lib = await ensureMaterialLibrary();
  const text = String(brief || '').toLowerCase();
  const scored = (lib.materials || []).map(m => {
    const hay = `${m.id} ${m.name} ${m.intent} ${m.tags.join(' ')}`.toLowerCase();
    let score = 0;
    for (const token of text.split(/[^\p{L}\p{N}]+/u).filter(t => t.length > 1)) if (hay.includes(token)) score += 3;
    if (/皮肤|人脸|skin|face/.test(text) && m.category === 'skin') score += 6;
    if (/布|衣|cloth|fabric|外套/.test(text) && m.category === 'cloth') score += 6;
    if (/湿|雨|地面|沥青|wet|road/.test(text) && m.category === 'ground') score += 6;
    return { id: m.id, name: m.name, category: m.category, score };
  }).sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

export async function applyMaterial(projectId, materialId, options = {}) {
  const meta = await getProject(projectId);
  const spec = JSON.parse(JSON.stringify(meta.spec || {}));
  const recipe = await readMaterial(materialId);
  const binding = {
    id: recipe.id, appliedAt: now(), parameters: { ...recipe.parameters, ...(options.parameters || {}) },
    shaderCost: recipe.budget?.shaderCost || 'medium', target: options.target || null
  };
  spec.materials = (spec.materials || []).filter(m => m.id !== materialId).concat(binding);
  await saveSpec(projectId, spec, `material.apply ${materialId}`);
  const revision = await nextRevision(projectId, `material.apply ${materialId}`);
  await appendDecision(projectId, `[material] applied ${recipe.id} → ${recipe.model}`);
  return {
    projectId, revision, material: { id: recipe.id, name: recipe.name, model: recipe.model },
    parameters: binding.parameters, checks: recipe.checks,
    nextTools: ['scene.build', 'preview.stills', 'render.start']
  };
}
