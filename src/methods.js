/**
 * Reusable creative method layer.
 *
 * A method is not a prompt string: it has inputs, steps, outputs, measurable
 * checks, a performance budget and provenance. Applying a method writes a
 * structured binding into spec.json and returns the next tools the agent
 * should call. The runtime compiler consumes a small subset of those bindings
 * directly (hook overlay, travelling-ring match cut).
 */
import path from 'node:path';
import fsp from 'node:fs/promises';
import { config, log } from './config.js';
import { getProject, saveSpec, nextRevision, appendDecision } from './store.js';
import { now } from './util.js';

const FILE = path.join(config.workspace, '_methodLibrary.json');

const METHODS = [
  {
    id: 'cinematic-no-text', name: '无文字电影镜头', category: 'story',
    intent: '纯画面电影镜头：不叠加标题/CTA，让主体与环境承担叙事',
    tags: ['cinematic', 'no-text', 'film', '电影感', '写实', '中景', '无字幕', '画面叙事'],
    inputs: { subject: '主体', action: '动作', camera: '镜头运动', ambience: '环境声' },
    steps: ['禁用 hook 文字层与 CTA', 'frame 0 就是完整构图', '主体与环境承担叙事', '用环境声与镜头运动制造节律'],
    outputs: { specPath: 'cinematicNoText' },
    checks: ['hook.text 为空', '画面无文字叠加', '导演能从静帧复述主体与动作'],
    budget: { addedDraws: 0 },
    provenance: 'video-director text policy: no-text + director rubric#hook exception', license: 'MIT-derived'
  },
  {
    id: 'hook-3s', name: '三秒钩子', category: 'story',
    intent: '让观众在前三秒静音也能看懂「这是什么、要做什么」',
    tags: ['hook', 'opening', '可读性', '开场', 'cta'],
    inputs: { hookText: '主承诺文本', cta: '行动号召文本', by: '秒，默认 3' },
    steps: ['把承诺写成一句短句', '在 0.6–1.2s 完成主文本', '在 2.5s 前露出 CTA', 'frame 0 就是完整构图'],
    outputs: { specPath: 'hook' },
    checks: ['hook sheet 中 3 秒内可读', '主文 ≥84px，CTA ≥48px', '对比度 ≥7:1'],
    budget: { addedDraws: 2, addedFrames: 90 },
    provenance: 'video-director §1 + Saltline bounded-brief principle', license: 'MIT-derived'
  },
  {
    id: 'one-idea-turn-payoff', name: '一念一转一击', category: 'story',
    intent: '一支片只有一个主张、一个转折、一个 hero moment',
    tags: ['story', 'turn', 'payoff', 'hero', '叙事'],
    inputs: { idea: '一句话主张', turn: '转折', payoff: '意义落点', heroAt: 'hero moment 秒数' },
    steps: ['写一句话主张', '写出 turn 与 payoff', '把 hero moment 放在 60–90% 处', '结尾回答开头'],
    outputs: { specPath: 'storyArc' },
    checks: ['critic 能从静帧复述主张', 'hero moment 不在前半段被用掉'],
    budget: { addedDraws: 0 },
    provenance: 'video-director §2 + creative-director idea-first', license: 'MIT-derived'
  },
  {
    id: 'three-structures', name: '三结构淘汰法', category: 'story',
    intent: '先写三个候选结构，杀掉两个，避免第一个念头成为套路',
    tags: ['structure', 'benchmark', '创意', '分镜'],
    inputs: { structures: '三个候选结构数组' },
    steps: ['写三种结构', '每种写一句核心动作', '选一个并写下为什么', '记录被杀掉的两个'],
    outputs: { specPath: 'structures' },
    checks: ['treatment 中有 benchmark 与两个被否结构', '与上一支片至少 4 项不同'],
    budget: { addedDraws: 0 },
    provenance: 'video-director §12', license: 'MIT-derived'
  },
  {
    id: 'facts-trace', name: '事实溯源', category: 'story',
    intent: '每个屏幕数字都能追到来源，不编造 UI 或数字',
    tags: ['facts', 'truth', '来源', '数字'],
    inputs: { facts: '事实数组：claim/source/quote/verifiedAt' },
    steps: ['列事实表', '数字只取来源原文', '未完成周期标注', 'manifest 引用 facts'],
    outputs: { specPath: 'facts' },
    checks: ['每个数字 100% 有来源或标注', '没有 label 配在计数中的值上'],
    budget: { addedDraws: 0 },
    provenance: 'video-director §11 + director rubric#truth', license: 'MIT-derived'
  },
  {
    id: 'graybox-stills', name: '灰盒关键帧', category: 'visual',
    intent: '先验证镜头可读性与节奏，再做视觉抛光',
    tags: ['graybox', 'storyboard', '关键帧', '先跑通'],
    inputs: { shots: '需要出图的镜头 id 数组' },
    steps: ['用最简几何出关键帧', '检查文字可读与切点', '确认闭环后再加材质', '保留 known-good'],
    outputs: { specPath: 'graybox' },
    checks: ['每个镜头有落定帧', '切点前后无空白', '闭环可完成后才进入视觉'],
    budget: { addedDraws: 0, addedStills: 8 },
    provenance: 'Saltline build checklist §1–2', license: 'method-derived'
  },
  {
    id: 'procedural-primitive', name: '程序化原语', category: 'visual',
    intent: '用少量可组合原语和固定种子生成高密度画面',
    tags: ['procedural', 'particles', 'geometry', '种子'],
    inputs: { primitives: '原语列表：particles/polygon/wave/grid/lathe' },
    steps: ['选 2–4 个原语', '每个原语独立 mulberry32 种子', '按材质分桶/合并', '限制 draw call'],
    outputs: { specPath: 'primitives' },
    checks: ['同 t 双次渲染哈希一致', 'draw call 在预算内'],
    budget: { addedDraws: 3, addedFrames: 0 },
    provenance: 'Saltline geometry mechanism', license: 'method-derived'
  },
  {
    id: 'material-bake', name: '材质过程烘焙', category: 'visual',
    intent: '材质是参数化过程，不是一张张贴图',
    tags: ['material', 'texture', 'look', '材质'],
    inputs: { families: '材质族名称数组' },
    steps: ['定义 surf(uv) 类过程', '一次烘焙 albedo/ORM/height', 'height 转 normal', '按需生成，不用不烘'],
    outputs: { specPath: 'materialBake' },
    checks: ['材质可复用', '贴图尺寸按质量档位', '无外部贴图文件'],
    budget: { addedDraws: 1, memoryMB: 64 },
    provenance: 'Saltline material mechanism', license: 'method-derived'
  },
  {
    id: 'look-apply', name: '声明式调色层', category: 'visual',
    intent: '改 look 不改场景代码，全片一致',
    tags: ['look', 'grade', '调色', 'bloom'],
    inputs: { preset: 'cinematic/clean/noir/gold' },
    steps: ['选 preset', 'look.set 写入 spec', 'preview.stills 验证', '渲染时统一施加'],
    outputs: { specPath: 'look' },
    checks: ['帧缓存指纹包含 look', '不同 preset 哈希不同'],
    budget: { addedDraws: 4 },
    provenance: 'CodeVideo look layer', license: 'Apache-2.0 (project)'
  },
  {
    id: 'match-cut-ring', name: '位置匹配承接切', category: 'continuity',
    intent: '每个硬切都有一个可说出的物体承接',
    tags: ['continuity', 'transition', '切点', 'ring'],
    inputs: { window: '切点前后秒数，默认 0.6' },
    steps: ['上一镜末尾淡入金色环', '下一镜开头同位置出现', '窗口内插值到下一锚点', '不能同时出现两个'],
    outputs: { specPath: 'matchCut' },
    checks: ['切点 strip 中可见同一物体', 'scope_diff 证明范围外未变'],
    budget: { addedDraws: 1, addedFrames: 36 },
    provenance: 'director rubric#continuity + Saltline continuity', license: 'MIT-derived'
  },
  {
    id: 'score-arc', name: '配乐能量弧', category: 'audio',
    intent: '配乐按段落推进，而不是一个 loop 铺到底',
    tags: ['score', 'music', '和弦', '配乐'],
    inputs: { shape: 'build-resolve / ambient / drive' },
    steps: ['按镜头写 sections', '能量先加法后减法', 'payoff 前留静音', 'two-pass loudnorm'],
    outputs: { specPath: 'scoreArc' },
    checks: ['段落数 = 镜头数', 'LUFS 达标', '波形可见能量变化'],
    budget: { addedEvents: 400 },
    provenance: 'CodeVideo score DSL + video-director §10', license: 'MIT-derived'
  },
  {
    id: 'silence-before-payoff', name: 'payoff 前静音', category: 'audio',
    intent: '最响的瞬间落在 payoff，前面必须有呼吸',
    tags: ['silence', 'payoff', 'impact', '静音'],
    inputs: { at: 'payoff 秒数', seconds: '静音长度，默认 0.4' },
    steps: ['停掉 groove', '移除 payoff 前 riser', 'impact 落在切点', '波形验证'],
    outputs: { specPath: 'payoff' },
    checks: ['波形中可见静音缺口', '最响 100ms 在 payoff'],
    budget: { addedEvents: -20 },
    provenance: 'video-director §10', license: 'MIT-derived'
  },
  {
    id: 'test-matrix', name: '可重复测试矩阵', category: 'qa',
    intent: '把支持组合写下来再测，而不是凭记忆',
    tags: ['qa', 'test', 'matrix', '测试'],
    inputs: { browsers: '浏览器/设备列表', checks: '检查项列表' },
    steps: ['列出支持组合', '每组合测首载/完成/失败/重开/暂停', '记录日期与版本', '区分阻塞与打磨'],
    outputs: { specPath: 'testMatrix' },
    checks: ['矩阵有记录', '阻塞项清零才发布'],
    budget: { addedDraws: 0 },
    provenance: 'Saltline build checklist §6', license: 'method-derived'
  },
  {
    id: 'scope-diff', name: '修复范围证明', category: 'qa',
    intent: '局部修复不能悄悄改到别处',
    tags: ['scope', 'diff', 'revision', '局部'],
    inputs: { revision: '基准 revision' },
    steps: ['写 fix card 限定 scope', '重渲', '逐帧哈希对比', '范围外必须为 0'],
    outputs: { specPath: 'requireScopeDiff' },
    checks: ['outsideScope = 0'],
    budget: { addedDraws: 0 },
    provenance: 'CodeVideo director.scope_diff', license: 'Apache-2.0 (project)'
  },
  {
    id: 'variant-export', name: '多版本派生导出', category: 'delivery',
    intent: '同一支主片派生社媒/横版/方版，而不是重做',
    tags: ['variant', '9:16', 'export', '多版本'],
    inputs: { variants: '画幅列表' },
    steps: ['主片先 ship', '按画幅重新构图或安全区裁剪', '逐版 QA', 'manifest 记录版本'],
    outputs: { specPath: 'outputVariants' },
    checks: ['每版通过安全区检查', 'manifest 列出所有版本'],
    budget: { addedRenders: 2 },
    provenance: 'Adobe Run-Workflow example: 16:9/9:16/1:1', license: 'design-inspired'
  }
];

const LOOK_PRESETS = {
  cinematic: { grade: { highlights: '#FFE1AE', shadows: '#0B1C33', intensity: 0.16, blackLift: 0.018 }, bloom: 0.18, halation: 0.22, chromatic: 0.28, dof: 0.22, grain: 0.05, vignette: 0.34, camera: { zoom: 0.012, panX: 0.004, panY: 0.003, roll: 0.0015 } },
  clean: { grade: { highlights: '#FFFFFF', shadows: '#101820', intensity: 0.06, blackLift: 0.01 }, bloom: 0.05, halation: 0.04, chromatic: 0.08, dof: 0.05, grain: 0.018, vignette: 0.14, camera: { zoom: 0.004 } },
  noir: { grade: { highlights: '#D9E4FF', shadows: '#05070C', intensity: 0.2, blackLift: 0.008 }, bloom: 0.1, halation: 0.06, chromatic: 0.18, dof: 0.32, grain: 0.085, vignette: 0.5, camera: { zoom: 0.018, panX: 0.006, roll: 0.002 } },
  gold: { grade: { highlights: '#FFE563', shadows: '#241205', intensity: 0.2, blackLift: 0.02 }, bloom: 0.26, halation: 0.3, chromatic: 0.24, dof: 0.18, grain: 0.04, vignette: 0.32, camera: { zoom: 0.01, panY: 0.004 } }
};

export async function ensureMethodLibrary() {
  let lib;
  try { lib = JSON.parse(await fsp.readFile(FILE, 'utf8')); }
  catch { lib = { version: 1, createdAt: now(), note: 'Reusable creative methods. Edit this file to customise.', methods: METHODS }; }
  const existing = new Set((lib.methods || []).map(m => m.id));
  const missing = METHODS.filter(m => !existing.has(m.id));
  if (missing.length) {
    lib.methods = (lib.methods || []).concat(missing);
    lib.version = Math.max(Number(lib.version || 1), 2);
    lib.migratedAt = now();
  }
  await fsp.mkdir(config.workspace, { recursive: true });
  await fsp.writeFile(FILE, JSON.stringify(lib, null, 2), 'utf8');
  return lib;
}

export async function listMethods({ category = null, keyword = '' } = {}) {
  const lib = await ensureMethodLibrary();
  const q = String(keyword || '').toLowerCase();
  return (lib.methods || []).filter(m =>
    (!category || m.category === category) &&
    (!q || `${m.id} ${m.name} ${m.intent} ${m.tags.join(' ')}`.toLowerCase().includes(q))
  ).map(m => ({ id: m.id, name: m.name, category: m.category, intent: m.intent, tags: m.tags, checks: m.checks }));
}

export async function readMethod(id) {
  const lib = await ensureMethodLibrary();
  const found = (lib.methods || []).find(m => m.id === id);
  if (!found) throw Object.assign(new Error('Method not found: ' + id), { code: 'METHOD_NOT_FOUND' });
  return found;
}

const SYNONYMS = {
  '开场': ['hook', 'opening', '前三秒', '开头'], '前三秒': ['hook', '3s', '开场'],
  '钩子': ['hook', 'hook-3s'], '网址': ['cta', 'mcmarkets.com', '网址'],
  '配乐': ['score', 'score-arc', 'music'], '音乐': ['score', 'score-arc'],
  '增强': ['build', 'score-arc', '能量'], '逐步': ['arc', 'score-arc'],
  '切点': ['match-cut-ring', 'continuity', '承接'], '承接': ['continuity', 'match-cut-ring'],
  '事实': ['facts-trace', 'truth'], '数字': ['facts-trace', 'truth'],
  '审阅': ['director', 'qa', 'test-matrix'], '测试': ['qa', 'test-matrix'],
  '竖版': ['variant-export', '9:16'], '多版本': ['variant-export']
};

export async function recommendMethods(brief = '', { category = null, limit = 5 } = {}) {
  const lib = await ensureMethodLibrary();
  const text = String(brief || '').toLowerCase();
  const expanded = new Set(text.split(/[^\p{L}\p{N}]+/u).filter(t => t.length > 1));
  for (const [word, aliases] of Object.entries(SYNONYMS)) {
    if (text.includes(word)) aliases.forEach(a => expanded.add(a.toLowerCase()));
  }
  const scored = (lib.methods || []).map(m => {
    const hay = `${m.id} ${m.name} ${m.intent} ${m.tags.join(' ')} ${m.checks.join(' ')}`.toLowerCase();
    let score = 0;
    for (const token of expanded) if (hay.includes(token)) score += 3;
    if (m.tags.some(t => text.includes(t))) score += 2;
    if (category && m.category === category) score += 4;
    return { id: m.id, name: m.name, category: m.category, intent: m.intent, score };
  }).sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

export async function applyMethod(projectId, methodId, options = {}) {
  const meta = await getProject(projectId);
  const spec = JSON.parse(JSON.stringify(meta.spec || {}));
  const method = await readMethod(methodId);
  const duration = Number(spec.duration || 15);
  const appliedAt = now();
  const binding = { id: method.id, appliedAt, inputs: options };

  spec.methods = (spec.methods || []).filter(m => m.id !== method.id).concat(binding);

  switch (method.id) {
    case 'hook-3s':
      spec.hook = { text: options.hookText || spec.title || '', cta: options.cta || '', by: Number(options.by || 3), hookPx: 84, ctaPx: 48 };
      break;
    case 'cinematic-no-text':
      spec.cinematicNoText = {
        enabled: true, subject: options.subject || '', action: options.action || '',
        camera: options.camera || '', ambience: options.ambience || '', appliedAt: now()
      };
      spec.hook = { text: '', cta: '', by: 3, hookPx: 84, ctaPx: 48 };
      spec.matchCut = { enabled: false };
      break;
    case 'one-idea-turn-payoff':
      spec.storyArc = { idea: options.idea || '', turn: options.turn || '', payoff: options.payoff || '', heroAt: Number(options.heroAt || duration * 0.75) };
      break;
    case 'three-structures':
      spec.structures = options.structures || ['linear', 'inverted', 'montage'];
      break;
    case 'facts-trace': {
      let facts = options.facts || spec.facts || [];
      if (typeof facts === 'string') { try { facts = JSON.parse(facts); } catch { facts = []; } }
      spec.facts = Array.isArray(facts) ? facts : [];
      spec.requireFacts = true;
      break;
    }
    case 'graybox-stills':
      spec.graybox = { required: true, shots: options.shots || spec.shotOrder || [] };
      break;
    case 'procedural-primitive':
      spec.primitives = options.primitives || ['particles', 'polygon', 'wave', 'grid'];
      break;
    case 'material-bake':
      spec.materialBake = { enabled: true, families: options.families || ['metal', 'concrete', 'glass'] };
      break;
    case 'look-apply': {
      const preset = options.preset || 'cinematic';
      if (LOOK_PRESETS[preset]) spec.look = JSON.parse(JSON.stringify(LOOK_PRESETS[preset]));
      else spec.lookRequest = { preset };
      break;
    }
    case 'match-cut-ring':
      spec.matchCut = { enabled: true, object: options.object || 'gold-ring', window: Number(options.window || 0.6), from: options.from || null, to: options.to || null };
      break;
    case 'score-arc':
      spec.scoreArc = { shape: options.shape || 'build-resolve', silenceBeforePayoff: true };
      break;
    case 'silence-before-payoff':
      spec.payoff = { at: Number(options.at || duration * 0.8), silenceBefore: Number(options.seconds || 0.4) };
      break;
    case 'test-matrix':
      spec.testMatrix = { browsers: options.browsers || ['Chrome desktop', 'lower-power laptop'], checks: options.checks || ['first-load', 'complete', 'failure', 'restart', 'pause'] };
      break;
    case 'scope-diff':
      spec.requireScopeDiff = true;
      break;
    case 'variant-export':
      spec.outputVariants = options.variants || ['16:9', '9:16'];
      break;
    default:
      break;
  }

  await saveSpec(projectId, spec, `method.apply ${method.id}`);
  const revision = await nextRevision(projectId, `method.apply ${method.id}`);
  await appendDecision(projectId, `[method] applied ${method.id} → spec.${method.outputs.specPath}`);

  return {
    projectId, revision, method: { id: method.id, name: method.name, category: method.category },
    boundTo: method.outputs.specPath, steps: method.steps, checks: method.checks,
    nextTools: method.category === 'audio' ? ['score.set', 'render.start', 'qa.report']
      : method.category === 'qa' ? ['scene.validate', 'qa.report', 'director.scope_diff']
      : ['scene.build', 'preview.stills', 'render.estimate'],
    note: 'Method bindings are in spec.json. Call scene.build to materialize template-mode methods; custom scenes should be patched to honour the bindings.'
  };
}
