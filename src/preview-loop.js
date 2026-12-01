// Fast feedback loop for coding agents: render candidate scene code / spec
// edits in a scratch project, compare with the saved version, run the cheap
// checks, and return images — without a single write to the real project.
import path from 'node:path';
import fsp from 'node:fs/promises';
import { chromium } from 'playwright';
import { config } from './config.js';
import { setPath, sha256, now } from './util.js';
import { createProject, getProject, projectDir, writeProjectFile, readProjectFile, projectFileExists } from './store.js';
import { compileScene } from './compiler.js';
import { loadProjectFont } from './fonts.js';
import { renderStills } from './renderer.js';
import { checkTextLayout, checkTextContrast } from './layout.js';

function fail(code, message, extra = {}) {
  return Object.assign(new Error(message), { code, ...extra });
}

function applyEdits(spec, edits) {
  const out = JSON.parse(JSON.stringify(spec || {}));
  for (const e of edits || []) {
    if (!e || typeof e.path !== 'string') throw fail('BAD_EDIT', 'specEdits need {path, value}');
    setPath(out, e.path, e.value);
  }
  return out;
}

async function linkAssets(fromDir, toDir) {
  for (const rel of ['assets', path.join('scene', 'assets')]) {
    const src = path.join(fromDir, rel);
    const dst = path.join(toDir, rel);
    try {
      const st = await fsp.stat(src);
      if (!st.isDirectory()) continue;
      await fsp.mkdir(path.dirname(dst), { recursive: true });
      await fsp.rm(dst, { recursive: true, force: true });
      await fsp.symlink(src, dst, 'dir');
    } catch { /* no assets to share */ }
  }
}

async function composeComparison(before, after, width) {
  if (!before?.length || !after?.length || before.length !== after.length) return null;
  const labels = before.map((_, i) => {
    const t = after[i].t;
    return `<div style="display:flex;gap:8px;align-items:center;padding:4px 8px;color:#9fb4c8;font:12px sans-serif">
      <span style="min-width:58px">t=${t.toFixed(2)}s</span>
      <span>before</span><img src="data:image/jpeg;base64,${before[i].data}" style="width:${width}px">
      <span>after</span><img src="data:image/jpeg;base64,${after[i].data}" style="width:${width}px">
      <span>${after[i].sha256 === before[i].sha256 ? 'same' : 'CHANGED'}</span></div>`;
  }).join('');
  const html = `<body style="margin:0;background:#0d1117">${labels}</body>`;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: width * 2 + 320, height: Math.max(200, before.length * (width * 9 / 16 + 30)) } });
    await page.setContent(html, { waitUntil: 'load' });
    return (await page.screenshot({ type: 'png' })).toString('base64');
  } finally { await browser.close(); }
}

/**
 * Render a candidate without touching the project. Returns image blocks plus
 * machine-readable checks so a text-only agent can reason about the result.
 */
export async function whatIf(projectId, {
  code = null, specEdits = [], times = [], width = 640, height = 360,
  compare = true, checks = true
} = {}) {
  const meta = await getProject(projectId);
  const baseSpec = meta.spec || {};
  const dur = Number(baseSpec.duration || 15);
  const ts = (times.length ? times : [dur * 0.2, dur * 0.5, dur * 0.8])
    .map(t => Math.max(0, Math.min(dur, Number(t))))
    .filter(Number.isFinite);
  if (!ts.length) throw fail('TIMES_REQUIRED', 'no valid times');

  const candidateSpec = applyEdits(baseSpec, specEdits);
  const scratch = await createProject({ title: `__whatif ${projectId}`, brief: 'scratch preview', duration: dur, fps: Number(candidateSpec.fps || 30) });
  const sid = scratch.projectId;
  const scratchDir = projectDir(sid);
  try {
    await linkAssets(meta.dir, scratchDir);
    const font = await loadProjectFont(projectId).catch(() => null);
    let html;
    if (code) {
      html = String(code);
    } else if (specEdits.length && String(candidateSpec.sceneMode || baseSpec.sceneMode || '') !== 'custom') {
      html = compileScene(candidateSpec, { font, width, height });
    } else {
      html = await readProjectFile(projectId, 'scene/index.html').catch(() => null);
      if (!html) throw fail('NO_SCENE', 'no scene and no candidate code given');
    }
    await writeProjectFile(sid, 'scene/index.html', html);
    await writeProjectFile(sid, 'spec.json', JSON.stringify(candidateSpec, null, 2));

    const after = await renderStills(sid, ts, { width, height, save: false });
    const before = compare ? await renderStills(projectId, ts, { width, height, save: false }).catch(() => []) : [];

    const result = {
      ok: true, projectId, scratchProjectId: sid, revision: meta.revision,
      mode: code ? 'candidate-scene-code' : specEdits.length ? 'candidate-spec' : 'saved-scene',
      times: ts, frames: after.map(f => ({ t: f.t, sha256: f.sha256 })),
      changed: before.length ? after.map((f, i) => before[i]?.sha256 !== f.sha256) : null,
      note: specEdits.length && String(candidateSpec.sceneMode || baseSpec.sceneMode || '') === 'custom'
        ? 'Custom scene code was reused; spec edits only affect the picture if the scene reads spec. Nothing was written.'
        : 'Nothing was written to the project; call scene.build or spec.set to keep these changes.'
    };

    if (checks) {
      const layout = await checkTextLayout(sid, { times: ts, width, height }).catch(() => null);
      const contrast = await checkTextContrast(sid, { times: ts, width, height }).catch(() => null);
      result.checks = {
        layoutOk: layout?.ok ?? null,
        layoutViolations: (layout?.violations || []).slice(0, 12),
        contrastOk: contrast?.ok ?? null,
        contrastViolations: (contrast?.violations || []).slice(0, 12)
      };
    }
    const comparisonPng = await composeComparison(before, after, width).catch(() => null);
    const images = [];
    if (comparisonPng) images.push({ data: comparisonPng, mimeType: 'image/png', label: 'before / after comparison' });
    for (const f of after) images.push({ data: f.data, mimeType: f.mimeType, label: `candidate t=${f.t}` });
    return { result, images };
  } finally {
    await fsp.rm(scratchDir, { recursive: true, force: true }).catch(() => {});
  }
}
