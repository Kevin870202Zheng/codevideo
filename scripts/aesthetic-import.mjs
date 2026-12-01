#!/usr/bin/env node
// Import ten craft skills distilled from the surveyed agent motion/screenwriting
// frameworks. Methods are re-authored in our own words with measurable checks;
// provenance names the source and licence. No prompt text or style assets copied.
import { createSkillDraft, readSkill, verifySkill, promoteSkill, updateSkillEvidenceRef } from '../src/skills.js';
import path from 'node:path';
import fsp from 'node:fs/promises';
import { sha256 } from '../src/util.js';

const LIC = 'MIT-derived (methods re-authored; source credited)';

const evidenceFile = path.resolve('vendor/aesthetic-methods/SOURCES.md');
const evidenceHash = sha256(await fsp.readFile(evidenceFile));
const sourceRef = {
  path: path.dirname(evidenceFile), url: null, license: LIC,
  note: 'Surveyed sources; methods re-authored into our skill schema.',
  files: [{ path: 'SOURCES.md', sha256: evidenceHash }]
};

const SRC = {
  hills: 'charlie947/motion-graphics-skills (MIT) house rules + motion-brief',
  lottie: 'LottieFiles/motion-design-skill (MIT) director/ + quality checklist',
  motion: 'whaleyxbt/claude-motion (MIT) motion rules, review loop, sound engine',
  iart: 'iart-ai/motion-skills (MIT) deliver-and-verify + beat-synced cuts',
  circle: 'Dan Harmon story circle / Campbell monomyth (public domain method)',
  color: 'Pixar color script practice (widely documented industry method)',
  sound: 'film sound-bridge / J-L cut / strategic silence practice'
};

const SKILLS = [
  {
    id: 'cr-story-circle-8', name: '八步故事圈短片法', kind: 'method', category: 'story',
    tags: ['story', 'short', 'arc', 'change', 'scale-free'], license: LIC,
    intent: '用八步（安于现状 / 渴望 / 跨出 / 摸索 / 找到 / 付出代价 / 回归 / 改变）安排一支短片，让 30 秒也有完整的角色变化',
    inputs: { steps: '八步对应镜头段', duration: '秒', protagonist: '主体' },
    steps: [
      { tool: 'plan(storyboard)', note: '把八步映射成 3-8 个镜头段，不必一步一镜' },
      { tool: 'spec(set)', note: '把跨出与付出代价放在中段，回归与改变放在末段' },
      { tool: 'preview(whatif)', note: '抽每镜中帧确认首帧非空、末帧有变化' }
    ],
    outputs: { specPath: 'threeAngles' },
    checks: ['八步各有对应镜头或镜头段', '首帧非空', '回到起点但主体状态已变', '转折在中段（40%-70%）', '每 0.5s 有可见变化'],
    budget: { addedDraws: 0 }, provenance: SRC.circle
  },
  {
    id: 'cr-color-script', name: '色彩脚本：情绪调色', kind: 'method', category: 'direction',
    tags: ['color', 'emotion', 'palette', 'script', 'mood'], license: LIC,
    intent: '逐镜头写主色与色温/饱和度，让调色由情绪弧线决定，而不是随手加滤镜',
    inputs: { shots: '镜头 id 列表', paletteMax: '默认 8', arc: '情绪词序列' },
    steps: [
      { tool: 'spec(set)', note: '写 spec.colorScript: [{shotId, hue, temp, saturation, reason}]' },
      { tool: 'look(set)', note: '按脚本分段调色，全片主色不超过 8 种' },
      { tool: 'preview(whatif)', note: '每镜头抽帧看色温变化是否与情绪词一致' }
    ],
    outputs: { specPath: 'colorScript' },
    checks: ['每镜头有主色与理由', '全片主色数 <=8', '色温/饱和度随情绪弧线变化', '无纯随机配色', '审查对比度通过'],
    budget: { addedDraws: 0 }, provenance: SRC.color
  },
  {
    id: 'cr-one-turn-payoff', name: '主张-转折-落点', kind: 'method', category: 'story',
    tags: ['message', 'turn', 'payoff', 'hero'], license: LIC,
    intent: '一支片只讲一个主张，转折落在 60%-90%，结尾回答开头；静帧能复述',
    inputs: { claim: '一句话主张', turn: '转折', payoff: '落点', heroAt: '秒' },
    steps: [
      { tool: 'spec(set)', note: '写 spec.storyArc 与 hook' },
      { tool: 'preview(whatif)', note: '在主张帧与 hero 帧抽帧，检查可复述性' },
      { tool: 'director(evidence)', note: '用独立 critic 验证主张能否从静帧复述' }
    ],
    outputs: { specPath: 'storyArc' },
    checks: ['主张只有一句', '转折在 60%-90%', '结尾回应开头', 'hero 帧带视觉强调'],
    budget: { addedDraws: 0 }, provenance: SRC.circle
  },
  {
    id: 'cr-motion-brand-rules', name: '品牌 motion 规则档案', kind: 'style', category: 'brand',
    tags: ['brand', 'rules', 'consistency', 'banned-defaults'], license: LIC,
    intent: '先写一份 motion 规则（配色、字体、时长、缓动、禁用效果），所有镜头从中取值，避免"看起来像 AI 做的"',
    inputs: { colors: '色值表', font: '字体', durations: '时长规则', banned: '禁用效果' },
    steps: [
      { tool: 'spec(set)', note: '写 spec.motionRules: {colors,font,easing,durations,banned}' },
      { tool: 'skill(apply)', note: '后续每个制作 skill 先读档案' },
      { tool: 'verify(lint)', note: '检查是否有禁用效果与越界用色' }
    ],
    outputs: { specPath: 'motionRules' },
    checks: ['颜色来自档案', '字体来自档案', '无禁用默认效果（打字机/发光/弹跳/文字渐变/紫蓝背景）', '时长符合档案'],
    budget: { addedDraws: 0 }, provenance: SRC.hills
  },
  {
    id: 'cr-motion-12-principles', name: '12 原则的 motion 版', kind: 'template', category: 'motion',
    tags: ['easing', 'timing', 'anticipation', 'follow-through', 'arcs'], license: LIC,
    intent: '把入场缓动、退场减半、词间 0.09s、跟随重叠、弧形路径写成可套用的时间模板',
    inputs: { entrance: '默认 bezier(0.16,1,0.3,1)', exitRatio: '默认 0.5', wordGap: '默认 0.09', posesOnTwos: '默认 false' },
    steps: [
      { tool: 'spec(timeline)', note: '把时长/缓动写入镜头参数' },
      { tool: 'preview(whatif)', note: '在入/出/稳态各抽一帧确认姿态' }
    ],
    outputs: { specPath: 'motion' },
    checks: ['入场有缓动', '退场时长 <= 入场的 0.6 倍', '多元素错开 0.05-0.15s', '运动路径为弧线或明确直线', '无机械匀速'],
    budget: { addedDraws: 0 }, provenance: SRC.lottie
  },
  {
    id: 'cr-kinetic-type-hierarchy', name: '动态文字层级', kind: 'template', category: 'typography',
    tags: ['typography', 'hierarchy', 'readability', 'beat'], license: LIC,
    intent: '主文案/辅助/注释三级，文字运动服务于含义，逐词错开并对齐节拍',
    inputs: { levels: '主/辅/注', wordGap: '0.09', align: 'bar' },
    steps: [
      { tool: 'spec(captions)', note: '按层级设置字号与样式' },
      { tool: 'preview(whatif)', note: '抽帧看文字是否被裁切、层级是否清晰' },
      { tool: 'verify(layout)', note: '安全区与可读性复核' }
    ],
    outputs: { specPath: 'captions' },
    checks: ['三级层级可辨', '文字不被裁切', '对比度 >=3:1', '无过度动画（每字最多 2 种属性同时变化）', '关键文字对齐节拍'],
    budget: { addedDraws: 0 }, provenance: SRC.iart
  },
  {
    id: 'cr-sound-bridge-jl', name: '声音桥与 J/L cut', kind: 'audio', category: 'edit',
    tags: ['sound', 'jcut', 'lcut', 'silence', 'impact'], license: LIC,
    intent: '声音先于画面进入（J cut）或延后离开（L cut），用 1-3 秒静默做呼吸，峰值对齐冲击点',
    inputs: { bridgeSec: '默认 0.25', silenceSec: '默认 1.5', align: 'impact' },
    steps: [
      { tool: 'score(set)', note: '在切点前后安排声音段落' },
      { tool: 'score(visualize)', note: '看波形确认声音跨越切点' },
      { tool: 'qa(report)', note: '检查 lufs 与 avSync' }
    ],
    outputs: { specPath: 'score' },
    checks: ['至少一个声音跨切点', '静默 1-3s 作呼吸', '冲击点对齐画面峰值', '无全程等音量', 'lufs 达标'],
    budget: { addedDraws: 0 }, provenance: SRC.sound
  },
  {
    id: 'cr-sound-cue-timeline', name: 'cue sheet 同源编曲', kind: 'audio', category: 'score',
    tags: ['score', 'timeline', 'cue-sheet', 'sync'], license: LIC,
    intent: '每个声音的时刻引用唯一 timeline，改节奏时画面与声音一起改',
    inputs: { bpm: '默认 100', grid: 'bar', layers: '声部列表' },
    steps: [
      { tool: 'spec(set)', note: '所有 cue 引用 timeline 常量而非硬编码秒数' },
      { tool: 'score(visualize)', note: '看频谱/波形验证段落' }
    ],
    outputs: { specPath: 'score' },
    checks: ['无硬编码声音秒数', '对齐节拍网格', '每个画面层有对应声音层', '峰值与静默交替'],
    budget: { addedDraws: 0 }, provenance: SRC.motion
  },
  {
    id: 'cr-review-loop', name: '节拍接触表精修循环', kind: 'workflow', category: 'review',
    tags: ['review', 'contact-sheet', 'iterate', 'self-check'], license: LIC,
    intent: '按节拍生成带时间戳的接触表，逐帧查碰撞/裁切/停顿/安全区，修完再渲',
    inputs: { perBeat: 'true', checks: '碰撞,裁切,停顿,安全区,手机可读性' },
    steps: [
      { tool: 'preview(whatif)', note: 'times 取每个节拍中帧，compare=true' },
      { tool: 'feedback(annotations)', note: '读人点评并与接触表对照' },
      { tool: 'preview(whatif)', note: '带 annotationId 复查修复帧' },
      { tool: 'render(start)', note: '仅在所有帧通过后启动' }
    ],
    outputs: { artifacts: ['contact sheet', 'fix list'] },
    checks: ['每节拍有一帧', '无碰撞/裁切', '无 >0.5s 意外静止', '安全区通过', '手机 360px 可读'],
    budget: { addedFramesPerLoop: 8 }, provenance: SRC.motion
  },
  {
    id: 'cr-export-audit', name: '导出前审美自检', kind: 'workflow', category: 'qa',
    tags: ['checklist', 'export', 'facts', 'anti-patterns'], license: LIC,
    intent: '导出前逐项核对：首三秒钩子、事实、禁用默认效果、每镜头中帧、手机可读性',
    inputs: { checklist: '钩子/事实/禁用项/中帧/可读性' },
    steps: [
      { tool: 'qa(report)', note: '机器项与未验证项分开' },
      { tool: 'director(evidence)', note: '独立 critic 在干净上下文判断' },
      { tool: 'verify(reproduce)', note: '帧哈希复验' },
      { tool: 'deliver(export)', note: '仅在人工批准后' }
    ],
    outputs: { specPath: 'review' },
    checks: ['首帧非空且首 3s 有钩子', '所有数字来自 facts', '无禁用默认效果', '每镜头中帧已人工看过', 'notVerified 明确列出'],
    budget: { addedDraws: 0 }, provenance: SRC.hills
  }
];

const results = [];
for (const def of SKILLS) {
  let existing;
  try { existing = await readSkill(def.id); } catch { existing = null; }
  if (existing) {
    if (existing.status === 'promoted') { results.push(`exists ${def.id}`); continue; }
    await updateSkillEvidenceRef(def.id, { source: sourceRef });
    const v = await verifySkill(def.id);
    if (!v.ok) throw new Error(`verify failed for existing ${def.id}: ${JSON.stringify(v.verification?.problems)}`);
    await promoteSkill({ id: def.id });
    results.push(`promoted existing ${def.id}`);
    continue;
  }
  const d = await createSkillDraft({ ...def, evidenceMode: 'evidence', evidenceRef: { source: sourceRef }, provenance: def.provenance + ' | evidence: ' + evidenceHash.slice(0, 12) });
  const v = await verifySkill(def.id);
  if (!v.ok) throw new Error(`verify failed ${def.id}: ${JSON.stringify(v.verification?.problems)}`);
  const p = await promoteSkill({ id: def.id });
  if (p.status !== 'promoted') throw new Error(`promote failed ${def.id}`);
  results.push(`promoted ${def.id}`);
}
console.log(`AESTHETIC SKILL IMPORT PASSED (${results.length} steps)`);
for (const r of results) console.log('  ' + r);
process.exit(0);
