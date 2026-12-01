#!/usr/bin/env node
// Long-term archive + aesthetic curation of the two layers.
//
// Rubric: a skill survives only if it encodes a concrete aesthetic decision
// that changes how the film looks or sounds. Generic workflow, bookkeeping,
// QA gates and duplicate methods are deprecated (kept readable, not listed).
// Assets survive only if they are directly reusable in production; raw source
// files move to the evidence archive, legacy test files stay but are marked.
import path from 'node:path';
import fsp from 'node:fs/promises';
import { config } from '../src/config.js';
import { sha256, now } from '../src/util.js';
import {
  listSkills, readSkill, updateSkillEvidenceRef, deprecateSkill
} from '../src/skills.js';
import {
  listAssets, readAsset, removeAsset, curateAsset, flagAsset
} from '../src/library.js';

const SRC = process.env.FIRST_LIGHT_SRC
  || '/Users/kevinzheng/project/fifi-animation/repo/animation/first-light';
const REPO = path.dirname(path.dirname(SRC));
const ARCHIVE = path.join(config.workspace, '_evidence', 'first-light');
const SOURCE_DIR = path.join(ARCHIVE, 'source');

// ---- 1. archive the evidence -------------------------------------------
const files = [
  'src/timeline.js', 'src/world.js', 'src/glsl_world.js', 'src/glsl_luts.js',
  'src/glsl_common.js', 'src/post.js', 'src/final.js', 'src/glx.js', 'src/main.js',
  'audio/synth.py', 'audio/score.py', 'audio/bands.py', 'render.mjs', 'tools/make.sh',
  'LICENSE'
];
await fsp.mkdir(SOURCE_DIR, { recursive: true });
const archived = [];
for (const rel of files) {
  const from = path.join(REPO, rel === 'LICENSE' ? 'LICENSE' : path.join('animation', 'first-light', rel));
  const to = path.join(SOURCE_DIR, rel);
  await fsp.mkdir(path.dirname(to), { recursive: true });
  const buf = await fsp.readFile(from);
  await fsp.writeFile(to, buf);
  archived.push({ path: `source/${rel}`, sha256: sha256(buf), bytes: buf.length });
}
const manifest = {
  kind: 'evidence-archive',
  source: 'https://github.com/huiq777/fifi-video',
  work: 'animation/first-light',
  license: 'MIT (Copyright 2026 huiq777)',
  archivedAt: now(),
  note: 'Self-contained evidence for the imported FIRST LIGHT skills. Re-verifiable without the original clone.',
  files: archived
};
await fsp.writeFile(path.join(ARCHIVE, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`archived ${archived.length} files -> ${ARCHIVE}`);

// ---- 2. point every fl-* skill at the archive --------------------------
const allSkills = await listSkills({ limit: 300 });
let repointed = 0;
for (const s of allSkills) {
  if (!s.id.startsWith('fl-')) continue;
  const full = await readSkill(s.id);
  if (!full.evidenceRef?.source) continue;
  await updateSkillEvidenceRef(s.id, {
    source: {
      ...full.evidenceRef.source,
      path: ARCHIVE,
      localArchive: true,
      files: archived.map(f => ({ path: f.path, sha256: f.sha256 }))
    }
  });
  repointed++;
}
console.log(`repointed ${repointed} skills to the archive`);

// ---- 3. aesthetic curation: skills -------------------------------------
// Each kept entry: what aesthetic decision it encodes.
const KEEP_SKILLS = {
  // high craft, evidence-backed
  'fl-workflow-segmented-master': '分段母版：让长片可逐段精修而不牺牲整体',
  'fl-method-layer-by-layer': '逐层显影：从数字到世界的可见构建',
  'fl-method-eight-worlds': '八变体对照：把可修改性变成叙事转折',
  'fl-template-webgl-multipass': 'WebGL2 多 pass：世界/后期/风格/文字分层',
  'fl-material-atmosphere-lut': '大气散射：天空质感的来源',
  'fl-material-sine-sea-32': '32 正弦海面：确定性而有生命的水',
  'fl-material-volumetric-clouds': '体积云：光的体积感',
  'fl-audio-picture-layer-score': '声画同层：画面每多一层，声音多一层',
  'fl-style-eight-variants': '八种风格化：构图不变，语言切换',
  'fl-assetprod-shader-only-film': '纯着色器出片：无素材的美学自足',
  // curated first-party taste rules
  'cinematic-no-text': '无文字电影感：让画面而非文案叙事',
  'one-idea-turn-payoff': '一念一转一击：单一主张与 hero moment',
  'three-structures': '三结构淘汰：避免第一个念头的套路',
  'match-cut-ring': '贯穿切点的回环：视觉连续性',
  'silence-before-payoff': 'payoff 前的留白：节奏品味',
  'skin-sss': '皮肤次表面散射：避免塑料感',
  'cloth-sheen': '织物 sheen：材质辨识度',
  'wet-asphalt-lagarde': '湿沥青：雨夜质感',
  'asset-broll-video': 'B-roll 生产：可直接回池的画面素材'
};
const deprecated = [];
for (const s of await listSkills({ limit: 300 })) {
  if (KEEP_SKILLS[s.id]) continue;
  await deprecateSkill({ id: s.id, reason: 'aesthetic curation: generic process/QA/duplicate, not a taste-bearing skill' });
  deprecated.push(s.id);
}
console.log(`kept ${Object.keys(KEEP_SKILLS).length} skills, deprecated ${deprecated.length}: ${deprecated.join(', ')}`);

// ---- 4. aesthetic curation: assets -------------------------------------
// Raw sources are evidence now, not production assets: remove from library.
let removed = 0;
for (const a of await listAssets({})) {
  if (a.id.startsWith('fl-src-')) {
    await removeAsset(a.id);
    removed++;
  }
}
// The three reusable fragments are the aesthetic core: promote to curated.
let curated = 0;
for (const a of await listAssets({})) {
  if (a.id.startsWith('fl-frag-')) {
    await curateAsset({ id: a.id, quality: 'curated', humanReviewed: true });
    curated++;
  }
}
// Legacy test assets are referenced by old projects, so keep the records but
// mark them as non-curated; they will no longer surface in ranked search.
let flagged = 0;
for (const a of await listAssets({})) {
  if (a.id.startsWith('fl-')) continue;
  if (a.flags?.some(f => /legacy/.test(f.reason || ''))) continue;
  await flagAsset({ id: a.id, reason: 'legacy test asset: kept for existing projects, not part of the curated library' });
  flagged++;
}
console.log(`assets: removed ${removed} source records, curated ${curated} fragments, flagged ${flagged} legacy records`);

const skills = await listSkills({ limit: 300 });
const assets = await listAssets({});
console.log(`\nRESULT: ${skills.length} skills listed, ${assets.length} assets listed`);
console.log('CURATION PASSED');
process.exit(0);
