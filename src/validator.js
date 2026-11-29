import path from 'node:path';
import { getProject, readProjectFile, projectFileExists } from './store.js';
import { renderStills } from './renderer.js';

const FORBIDDEN = [
  { re: /Math\.random\s*\(/, code: 'MATH_RANDOM', message: 'Math.random() breaks determinism; use mulberry32(seed).' },
  { re: /Date\.now\s*\(/, code: 'DATE_NOW', message: 'Date.now() breaks determinism; only use t.' },
  { re: /performance\.now\s*\(/, code: 'PERF_NOW', message: 'performance.now() breaks determinism; only use t.' },
  { re: /requestAnimationFrame\s*\(/, code: 'RAF', message: 'requestAnimationFrame is not seekable; define renderAt(t).' },
  { re: /new\s+Date\s*\(/, code: 'NEW_DATE', message: 'new Date() breaks determinism.' }
];

const WARN = [
  { re: /@keyframes|animation\s*:|transition\s*:/, code: 'CSS_TIME', message: 'CSS time-based animation will not track renderAt(t).' },
  { re: /fetch\s*\(/, code: 'NETWORK', message: 'Remote fetch is blocked in the render sandbox and breaks reproducibility.' }
];

export async function validateScene(id, { runtime = true } = {}) {
  const meta = await getProject(id);
  const errors = [];
  const warnings = [];
  const files = ['scene/index.html', 'scene/styles.css', 'scene/main.js'].filter(f => meta && true);
  let source = '';
  for (const f of files) {
    if (!(await projectFileExists(id, f))) continue;
    const text = await readProjectFile(id, f);
    source += `\n/* FILE ${f} */\n` + text;
    for (const rule of FORBIDDEN) {
      const m = text.match(rule.re);
      if (m) {
        const before = text.slice(0, m.index);
        errors.push({ file: f, line: before.split('\n').length, rule: rule.code, message: rule.message });
      }
    }
    for (const rule of WARN) {
      if (rule.re.test(text)) warnings.push({ file: f, rule: rule.code, message: rule.message });
    }
  }
  if (!/window\s*\.\s*__ready\s*=/.test(source)) errors.push({ file: 'scene/index.html', line: 0, rule: 'NO_READY', message: 'Missing window.__ready = true.' });
  if (!/window\s*\.\s*renderAt\s*=/.test(source) && !/function\s+renderAt\s*\(/.test(source)) {
    errors.push({ file: 'scene', line: 0, rule: 'NO_RENDERAT', message: 'Missing window.renderAt(t).' });
  }
  const anchors = [...source.matchAll(/\/\/\s*@shot:([^\s]+)\s+@el:([^\s]+):begin/g)].map(m => ({ shotId: m[1], elementId: m[2] }));
  if (!anchors.length) warnings.push({ file: 'scene', rule: 'NO_ANCHORS', message: 'No @shot/@el semantic anchors; scene.patch can only target whole files.' });

  let determinism = null;
  if (runtime && errors.length === 0) {
    try {
      const t = Math.min(1.25, Number(meta.spec.duration || 15) / 2);
      const a = await renderStills(id, [t], { width: 480, height: 270, save: false });
      const b = await renderStills(id, [t], { width: 480, height: 270, save: false });
      determinism = { ok: a[0].sha256 === b[0].sha256, hashes: [a[0].sha256, b[0].sha256], t };
      if (!determinism.ok) errors.push({ file: 'scene', line: 0, rule: 'NONDETERMINISTIC', message: 'Same t produced different frames.' });
    } catch (e) {
      errors.push({ file: 'scene', line: 0, rule: 'RUNTIME', message: e.message });
    }
  }
  return { ok: errors.length === 0, errors, warnings, anchors, determinism };
}

export async function patchScene(id, { target = {}, op = 'replace', content = '' }) {
  const meta = await getProject(id);
  const file = target.file || 'scene/index.html';
  const rel = file.startsWith('scene/') ? file : `scene/${file}`;
  if (!(await projectFileExists(id, rel))) throw Object.assign(new Error(`No such scene file: ${rel}`), { code: 'FILE_NOT_FOUND' });
  let text = await readProjectFile(id, rel);

  if (target.shotId) {
    const begin = new RegExp(`//\\s*@shot:${escapeRe(target.shotId)}(?:\\s+@el:${escapeRe(target.elementId || 'scene')})?:begin`);
    const end = new RegExp(`//\\s*@shot:${escapeRe(target.shotId)}(?:\\s+@el:${escapeRe(target.elementId || 'scene')})?:end`);
    const bm = text.match(begin), em = text.match(end);
    if (!bm || !em || bm.index > em.index) {
      throw Object.assign(new Error(`Semantic anchor not found: ${target.shotId}/${target.elementId || 'scene'}`), { code: 'ANCHOR_NOT_FOUND' });
    }
    const startIdx = bm.index + bm[0].length;
    const endIdx = em.index;
    const replacement = op === 'delete' ? '' : String(content);
    text = text.slice(0, startIdx) + '\n' + replacement + '\n' + text.slice(endIdx);
  } else if (target.match) {
    if (!text.includes(target.match)) throw Object.assign(new Error('target.match not found in file'), { code: 'MATCH_NOT_FOUND' });
    text = text.replace(target.match, op === 'delete' ? '' : String(content));
  } else if (op === 'whole') {
    text = String(content);
  } else {
    throw Object.assign(new Error('Patch needs target.shotId, target.match or op:"whole"'), { code: 'PATCH_TARGET_REQUIRED' });
  }
  return { rel, content: text };
}

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
