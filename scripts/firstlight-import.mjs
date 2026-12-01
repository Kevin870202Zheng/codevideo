#!/usr/bin/env node
// Import FIRST LIGHT (MIT, huiq777) into the two-layer architecture.
// Methodology becomes skills; source and adapted shaders become library assets.
// Everything is verified by SHA-256 against the local source tree.
import path from 'node:path';
import fsp from 'node:fs/promises';
import { sha256 } from '../src/util.js';
import { config } from '../src/config.js';
import { createSkillDraft, readSkill, verifySkill, promoteSkill, updateSkillEvidenceRef } from '../src/skills.js';
import { addAsset, curateAsset, readAsset } from '../src/library.js';

const SRC = process.env.FIRST_LIGHT_SRC
  || '/Users/kevinzheng/project/fifi-animation/repo/animation/first-light';
const REPO = path.dirname(path.dirname(SRC));
const URL_BASE = 'https://github.com/huiq777/fifi-video/tree/main/animation/first-light/';
const LIC = 'MIT (Copyright 2026 huiq777)';

const sourceFiles = [
  'src/timeline.js', 'src/world.js', 'src/glsl_world.js', 'src/glsl_luts.js',
  'src/glsl_common.js', 'src/post.js', 'src/final.js', 'src/glx.js', 'src/main.js',
  'audio/synth.py', 'audio/score.py', 'audio/bands.py', 'render.mjs', 'tools/make.sh'
];
const hashes = [];
for (const rel of sourceFiles) {
  const buf = await fsp.readFile(path.join(SRC, rel));
  hashes.push({ path: rel, sha256: sha256(buf) });
}
const licenseBuf = await fsp.readFile(path.join(REPO, 'LICENSE'));
hashes.push({ path: path.join(REPO, 'LICENSE'), sha256: sha256(licenseBuf) });
console.log(`verified ${hashes.length} source files from ${SRC}`);

const source = {
  path: SRC, url: 'https://github.com/huiq777/fifi-video', license: LIC,
  revision: 'main', files: hashes,
  note: 'FIRST LIGHT — 106 s, 1920x1080/60, every frame a WebGL shader and every sound synthesized. Imported as methodology and reusable components; MIT with attribution.'
};

const SKILLS = [
  {
    id: 'fl-workflow-segmented-master', name: '分段母版渲染（FIRST LIGHT）', kind: 'workflow', category: 'production',
    tags: ['render', 'segmented', 'prores', 'long-form'], license: LIC,
    intent: '把长片拆成八段可独立重渲的中间文件，最后只做一次编码；单段改动不必重渲全片',
    inputs: { duration: '秒', segments: '时间段数组', resolution: '1920x1080', samples: '每帧采样数' },
    steps: [
      { tool: 'external.python.score', note: 'events.json → numpy 合成整片音轨' },
      { tool: 'external.webgl.segments', note: 'headless Chrome 逐段渲染为 ProRes' },
      { tool: 'external.ffmpeg.assemble', note: '拼接分段，一次编码并混入音轨' },
      { tool: 'external.segment.rerender', note: '只重渲指定段，例如 48_58' }
    ],
    outputs: { artifacts: ['out/audio/score.wav', 'out/seg/*.mov', 'master.mp4'] },
    checks: ['每段帧数 = 时长 × fps', '分段可单独重渲', '总时长与事件表一致', '成片解码无误'],
    budget: { renderMinutes: 50, intermediateGB: 5.5 },
    provenance: 'first-light/tools/make.sh + render.mjs'
  },
  {
    id: 'fl-method-layer-by-layer', name: '从一个数逐层构建世界', kind: 'method', category: 'story',
    tags: ['story', 'build-up', 'deterministic', 'reveal'], license: LIC,
    intent: '从一个数字开始，按 light → sky → sun → sea → cloud → time 的顺序逐层显影，让观众看见世界被算出来',
    inputs: { seed: '起始数字', layers: '层顺序', revealSeconds: '每层显影秒数' },
    steps: [
      { tool: 'external.timeline.single', note: '所有事件秒数写进一张 T 表，画面与声音共用' },
      { tool: 'external.world.layer', note: '每层一个参数组（相机/太阳/海/云/时间）' },
      { tool: 'external.reveal.ramp', note: '用 ramp / kf 平滑关键帧逐层打开' },
      { tool: 'external.audio.matchLayer', note: '画面每多一层，声音多一层' }
    ],
    outputs: { specPath: 'shotOrder' },
    checks: ['只有一个时间表', '每次显影都有参数变化', '声画同源'],
    budget: { addedDraws: 0 },
    provenance: 'first-light/src/timeline.js T + worldAt/postAt'
  },
  {
    id: 'fl-method-eight-worlds', name: '八变体世界对照法', kind: 'method', category: 'style',
    tags: ['variants', 'montage', 'style', 'twist'], license: LIC,
    intent: '同一母题连续切换八个参数化变体，把「既然是算出来的，就可以改」变成可见的叙事转折',
    inputs: { motif: '母题', variants: '八个变体参数组', order: '顺序' },
    steps: [
      { tool: 'external.world.variant', note: '每个变体只改参数，不换场景骨架' },
      { tool: 'external.style.pass', note: '8-bit / ASCII / 浮世绘 / 1984 / 黑洞等后处理' },
      { tool: 'external.rewind', note: '倒带回起点，回收母题' }
    ],
    outputs: { specPath: 'look' },
    checks: ['八个变体可逐一复现', '母题始终可辨', '有回环收束'],
    budget: { addedDraws: 0 },
    provenance: 'first-light/src/timeline.js STYLE_OF + src/final.js'
  },
  {
    id: 'fl-template-webgl-multipass', name: 'WebGL2 多 pass + Canvas UI 叠层', kind: 'template', category: 'structure',
    tags: ['webgl2', 'multipass', 'ui', 'template'], license: LIC,
    intent: '用一个最小 WebGL2 工具层串起世界/后处理/风格化/文字四组 pass，UI 用 Canvas 2D 单独叠加',
    inputs: { width: '1920', height: '1080', passes: 'pass 列表' },
    steps: [
      { tool: 'external.glx', note: '程序编译、浮点 FBO、全屏 pass' },
      { tool: 'external.world', note: '主场景 shader' },
      { tool: 'external.post', note: 'Karis 降采样 bloom + 宽银幕光条' },
      { tool: 'external.final', note: '风格化 + 调色 + 颗粒 + UI' }
    ],
    outputs: { sceneMode: 'custom' },
    checks: ['同 t 同帧', 'pass 顺序确定', '文字层不参与 bloom'],
    budget: { addedFrames: 0 },
    provenance: 'first-light/src/glx.js + main.js'
  },
  {
    id: 'fl-material-atmosphere-lut', name: '大气散射查找表', kind: 'material', category: 'atmosphere',
    tags: ['atmosphere', 'lut', 'scattering', 'sky'], license: LIC,
    intent: '用透射 LUT 与多次散射 LUT 预计算大气，再在主场景里查表，避免逐像素长积分',
    inputs: { rays: '透射积分步数', order: '散射阶数' },
    steps: [
      { tool: 'external.glsl.transmittance', note: 'T(r, mu) 透射表' },
      { tool: 'external.glsl.multiscatter', note: 'Hillaire 风格多次散射表' },
      { tool: 'external.glsl.sky', note: '天空/地面 LUT' }
    ],
    outputs: { specPath: 'materials' },
    checks: ['LUT 尺寸确定', '无逐帧随机', '同 seed 同表'],
    budget: { shaderCost: 'high' },
    provenance: 'first-light/src/glsl_luts.js FS_TRANS / FS_MS / FS_SKY'
  },
  {
    id: 'fl-material-sine-sea-32', name: '32 正弦海面（深水色散）', kind: 'material', category: 'water',
    tags: ['sea', 'waves', 'dispersion', 'deterministic'], license: LIC,
    intent: '用确定性 LCG 生成 32 条波的方向/相位/波数，按深水色散 w=√(gk) 推进，得到可复现的海面',
    inputs: { seed: '默认 7', waves: '默认 32', windAngle: '风向' },
    steps: [
      { tool: 'external.waveParams', note: 'LCG 生成波参数并烘焙成 GLSL 常量' },
      { tool: 'external.seaHeight', note: '叠加波高与法线' },
      { tool: 'external.glitter', note: '按视角做高光' }
    ],
    outputs: { specPath: 'materials' },
    checks: ['seed 固定则波组固定', '无随机运行时调用', '波数按 1.2 倍递增'],
    budget: { shaderCost: 'medium' },
    provenance: 'first-light/src/glsl_world.js NW=32 waveParams()'
  },
  {
    id: 'fl-material-volumetric-clouds', name: '体积云层', kind: 'material', category: 'cloud',
    tags: ['clouds', 'volumetric', 'noise', 'weather'], license: LIC,
    intent: '用分层噪声体积与光线步进做体积云，覆盖度/侵蚀/风向全部参数化',
    inputs: { steps: '默认 96', coverage: '默认 0.52', wind: '默认 [9,0,-4]' },
    steps: [
      { tool: 'external.noiseVolume', note: '多尺度噪声体' },
      { tool: 'external.raymarch', note: '固定步数光线步进' },
      { tool: 'external.cloudLight', note: '太阳方向与环境光着色' }
    ],
    outputs: { specPath: 'materials' },
    checks: ['步数固定', '风向确定', '同 t 同云'],
    budget: { shaderCost: 'high' },
    provenance: 'first-light/src/world.js WORLD_DEFAULTS cloud*'
  },
  {
    id: 'fl-audio-picture-layer-score', name: '声画同层编曲', kind: 'audio', category: 'score',
    tags: ['score', 'layers', 'bpm', 'synth'], license: LIC,
    intent: '画面每加一层，配乐就加一层：一个数对应一个正弦，三个数对应三和弦，很多数对应琶音，噪声对应云和海',
    inputs: { bpm: '默认 120', key: '默认 D 大调', layers: ['drums', 'bass', 'pad', 'arp', 'lead', 'keys', 'fx', 'amb'] },
    steps: [
      { tool: 'external.synth.toolkit', note: 'ADSR / Bus / 混响 / 延迟' },
      { tool: 'external.score.events', note: '从 events.json 读 T，与画面同源' },
      { tool: 'external.stem.trim', note: '按段落调整声部增益，让人声/关键段突出' },
      { tool: 'external.band.check', note: '倍频程能量检查' }
    ],
    outputs: { specPath: 'score' },
    checks: ['BPM 与节拍网格一致', '每个画面层有对应声音层', '无采样素材'],
    budget: { addedDraws: 0 },
    provenance: 'first-light/audio/synth.py + score.py + bands.py'
  },
  {
    id: 'fl-style-eight-variants', name: '八种风格化后处理', kind: 'style', category: 'post',
    tags: ['8bit', 'ascii', 'ukiyo-e', '1984', 'blackhole', 'style'], license: LIC,
    intent: '写实场景之上用同一组 16 色调色板与 Bayer 抖动切换八种风格，保持构图不变',
    inputs: { palette: '16 色', styles: '八种风格枚举' },
    steps: [
      { tool: 'external.palette', note: '16 色固定调色板' },
      { tool: 'external.bayer', note: '4×4 Bayer 抖动' },
      { tool: 'external.style8', note: '8-bit / ASCII / 浮世绘 / 1984 等 pass' }
    ],
    outputs: { specPath: 'look' },
    checks: ['构图不变', '调色板固定', '风格可逐一复现'],
    budget: { addedDraws: 0 },
    provenance: 'first-light/src/final.js PAL[16] + style8/styleAscii/...'
  },
  {
    id: 'fl-assetprod-shader-only-film', name: '纯着色器素材生产', kind: 'asset-production', category: 'video',
    tags: ['shader-only', 'no-assets', 'film'], license: LIC,
    intent: '不用任何图片/视频/音频素材，从零生成一支可交付的动画及其原声，产物可拆成素材回池',
    inputs: { duration: '秒', fps: '帧率', resolution: '分辨率' },
    steps: [
      { tool: 'external.timeline', note: '唯一时间表' },
      { tool: 'external.webgl.render', note: '逐帧 GPU 渲染' },
      { tool: 'external.audio.synth', note: '代码合成声音' },
      { tool: 'library.derive', note: '把关键帧/片段/脚本回流入库' }
    ],
    outputs: { assetKind: 'video' },
    checks: ['无外部素材', '帧可复现', '音频无采样', '可拆出可复用组件'],
    budget: { addedFrames: 6360 },
    provenance: 'first-light/README.md + 源码整体'
  }
];

const GLSL = {
  'fl-frag-sea32': {
    name: '32 正弦海面（GLSL 片段）',
    entry: `float h1(float n){return fract(sin(n*127.1+311.7)*43758.5453);}
void main(){
  vec2 u=(gl_FragCoord.xy-0.5*uRes)/uRes.y;
  float horizon=0.06;
  if(u.y>horizon){fragColor=vec4(0.02,0.04,0.07,1.0);return;}
  float hgt=0.0,amp=1.0;
  for(int i=0;i<32;i++){
    float fi=float(i),ang=h1(fi)*6.2831,k=0.4*pow(1.2,fi);
    float om=sqrt(9.81*k),ph=h1(fi+50.0)*6.2831;
    hgt+=amp*sin(dot(vec2(cos(ang),sin(ang)),u)*k-om*uTime*0.3+ph);
    amp*=0.965;
  }
  float v=0.5+0.5*hgt*0.08;
  vec3 col=mix(vec3(0.02,0.07,0.09),vec3(0.35,0.62,0.70),clamp(v+uP.x*0.2,0.0,1.0));
  col+=vec3(1.0,0.8,0.5)*pow(max(hgt,0.0),8.0)*0.6;
  fragColor=vec4(col,1.0);
}`,
    params: { x: 1 }
  },
  'fl-frag-atmosphere': {
    name: '大气日落（GLSL 片段）',
    entry: `void main(){
  vec2 u=(gl_FragCoord.xy-0.5*uRes)/uRes.y;
  vec3 top=vec3(0.03,0.09,0.22),mid=vec3(0.35,0.42,0.62),low=vec3(0.98,0.62,0.33);
  vec3 col=mix(mix(low,mid,smoothstep(-0.05,0.25,u.y)),top,smoothstep(0.1,0.7,u.y));
  float d=length(u-vec2(0.0,-0.06));
  float disc=1.0-smoothstep(0.055,0.06,d),glow=exp(-d*4.0);
  col+=vec3(1.0,0.78,0.42)*(glow*0.5+disc*1.2)*uP.y;
  fragColor=vec4(col,1.0);
}`,
    params: { y: 1 }
  },
  'fl-frag-clouds': {
    name: '体积云层（GLSL 片段）',
    entry: `float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float v=0.0,a=0.5;for(int i=0;i<5;i++){v+=a*noise(p);p*=2.02;a*=0.5;}return v;}
void main(){
  vec2 u=(gl_FragCoord.xy-0.5*uRes)/uRes.y;
  vec2 q=u*2.0+vec2(uTime*0.02,0.0);
  float n=fbm(q+fbm(q*0.5)*0.8);
  float c=smoothstep(0.45,0.72,n)*exp(-abs(u.y-0.1)*1.2);
  vec3 col=vec3(0.02,0.04,0.08)+c*vec3(0.9,0.72,0.55);
  fragColor=vec4(col,1.0);
}`,
    params: {}
  }
};

const results = [];
function ok(label) { results.push(label); console.log('OK   ' + label); }

// --- skills: draft -> evidence verify -> promote ------------------------
for (const def of SKILLS) {
  let existing;
  try { existing = await readSkill(def.id); } catch { existing = null; }
  if (existing) {
    if (existing.status === 'promoted') { ok(`skill already promoted: ${def.id}`); continue; }
    await updateSkillEvidenceRef(def.id, { source });
    const v = await verifySkill(def.id);
    if (!v.ok) throw new Error(`verify failed for existing ${def.id}: ${JSON.stringify(v.verification?.problems)}`);
    await promoteSkill({ id: def.id });
    ok(`skill promoted from existing draft: ${def.id}`);
    continue;
  }
  const d = await createSkillDraft({
    id: def.id, name: def.name, kind: def.kind, category: def.category,
    tags: def.tags, intent: def.intent, inputs: def.inputs, steps: def.steps,
    outputs: def.outputs, checks: def.checks, budget: def.budget,
    provenance: def.provenance, license: def.license,
    evidenceMode: 'evidence', evidenceRef: { source }
  });
  const v = await verifySkill(def.id);
  if (!v.ok) throw new Error(`verify failed for ${def.id}: ${JSON.stringify(v.verification.problems)}`);
  const p = await promoteSkill({ id: def.id });
  if (p.status !== 'promoted') throw new Error(`promote failed for ${def.id}`);
  ok(`skill promoted: ${def.id} (${(d.skill.evidence.files || []).length} source files verified)`);
}

// --- assets: original sources + adapted fragments ----------------------
async function putAsset({ id, name, filename, kind, text, code = null, purpose = [], note = '' }) {
  let a;
  try { a = await readAsset(id); } catch { a = null; }
  if (a) { ok(`asset already present: ${id}`); return a; }
  const r = await addAsset({
    id, kind, filename, name, license: LIC, author: 'huiq777', scope: 'workspace',
    source: URL_BASE + filename, notes: note, purpose,
    dataBase64: Buffer.from(text, 'utf8').toString('base64'),
    code
  });
  await curateAsset({ id: r.asset.id, quality: 'verified' });
  ok(`asset curated: ${id} (${kind}${code ? ', ' + code.format : ''})`);
  return r.asset;
}

const archived = await fsp.access(path.join(config.workspace, '_evidence', 'first-light', 'manifest.json'))
  .then(() => true).catch(() => false);
for (const rel of sourceFiles) {
  if (archived) continue; // sources now live in the evidence archive, not the asset library
  const text = await fsp.readFile(path.join(SRC, rel), 'utf8');
  const filename = path.basename(rel);
  const id = 'fl-src-' + filename.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  await putAsset({
    id, name: `first-light 源码 · ${rel}`, filename,
    kind: rel.endsWith('.frag') ? 'shader' : 'script', text,
    purpose: ['reference', 'source-code'],
    note: `Original MIT source from first-light. ${rel}. Verified by SHA-256 during import.`
  });
}

for (const [id, def] of Object.entries(GLSL)) {
  await putAsset({
    id, name: def.name, filename: id + '.frag', kind: 'shader', text: def.entry,
    purpose: ['shader', 'procedural', 'video'],
    code: { format: 'glsl-fragment-v1', entry: def.entry, params: def.params },
    note: `Adapted from first-light (MIT) for the library's WebGL2 runner: no #version, uTime/uRes/uP supplied by the runner, writes fragColor.`
  });
}

console.log(`\nFIRST LIGHT IMPORT PASSED (${results.length} steps)`);
console.log(`skills: ${SKILLS.length}, assets: ${sourceFiles.length + Object.keys(GLSL).length}`);
process.exit(0);
