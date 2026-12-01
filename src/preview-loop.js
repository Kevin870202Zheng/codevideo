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
import { validateScene } from './validator.js';
import { validateSpec } from './schema.js';
import { readAnnotations } from './annotations.js';

function fail(code, message, extra = {}) {
  return Object.assign(new Error(message), { code, ...extra });
}

/** Apply literal find/replace patches to scene code, in order. */
export function applyCodePatches(code, patches = []) {
  let out = String(code || '');
  const applied = [];
  for (const p of patches || []) {
    if (!p || typeof p.find !== 'string' || !p.find) throw fail('BAD_PATCH', 'each patch needs a non-empty find string');
    const before = out;
    const replacement = String(p.replace ?? '');
    out = p.all ? out.split(p.find).join(replacement) : out.replace(p.find, replacement);
    applied.push({ find: p.find.slice(0, 80), changed: out !== before });
  }
  return { code: out, applied };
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

async function cropAround(data, mimeType, region, width, height) {
  if (!region) return null;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    const src = `data:${mimeType};base64,${data}`;
    return await page.evaluate(async ({ src, region, width, height }) => {
      const img = new Image(); img.src = src; await img.decode();
      const span = 0.34, x0 = Math.max(0, Math.min(1 - span, region.x - span / 2));
      const y0 = Math.max(0, Math.min(1 - span, region.y - span / 2));
      const sx = Math.round(x0 * img.width), sy = Math.round(y0 * img.height);
      const sw = Math.round(span * img.width), sh = Math.round(span * img.height);
      const out = document.createElement('canvas'); out.width = width; out.height = height;
      const ctx = out.getContext('2d'); ctx.drawImage(img, sx, sy, sw, sh, 0, 0, width, height);
      ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(width / 2, height / 2, Math.min(width, height) * 0.08, 0, 6.283); ctx.stroke();
      return out.toDataURL('image/png').split(',')[1];
    }, { src, region, width, height });
  } finally { await browser.close(); }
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
  code = null, patches = [], specEdits = [], times = [], width = 640, height = 360,
  compare = true, checks = true, annotationId = null, perBeat = false
} = {}) {
  const meta = await getProject(projectId);
  const baseSpec = meta.spec || {};
  const dur = Number(baseSpec.duration || 15);
  if (perBeat && !times.length) {
    const bpm = Number(baseSpec.bpm || 100);
    const bar = 240 / bpm;
    const n = Math.max(2, Math.min(12, Math.floor(dur / bar)));
    times = Array.from({ length: n }, (_, i) => Number(((i + 0.5) * (dur / n)).toFixed(2)));
  }
  let reviewNote = null;
  if (annotationId) {
    const all = await readAnnotations(projectId);
    const note = all.find(a => a.id === annotationId);
    if (!note) throw fail('ANNOTATION_NOT_FOUND', `no annotation ${annotationId}`);
    reviewNote = { id: note.id, t: note.t, text: note.text, scope: note.scope || 'both', region: note.region, status: note.status };
    if (!times.length) times = [note.t];
    else if (!times.some(t => Math.abs(t - note.t) < 0.01)) times = [note.t, ...times];
  }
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
    let html, patchReport = null;
    if (code) {
      html = String(code);
    } else if (patches.length) {
      const saved = await readProjectFile(projectId, 'scene/index.html').catch(() => null);
      if (!saved) throw fail('NO_SCENE', 'no saved scene to patch');
      const patched = applyCodePatches(saved, patches);
      html = patched.code;
      patchReport = patched.applied;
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
      mode: code ? 'candidate-scene-code' : patches.length ? 'candidate-code-patches' : specEdits.length ? 'candidate-spec' : 'saved-scene',
      patches: patchReport,
      times: ts, perBeat, reviewNote, frames: after.map(f => ({ t: f.t, sha256: f.sha256 })),
      changed: before.length ? after.map((f, i) => before[i]?.sha256 !== f.sha256) : null,
      note: specEdits.length && String(candidateSpec.sceneMode || baseSpec.sceneMode || '') === 'custom'
        ? 'Custom scene code was reused; spec edits only affect the picture if the scene reads spec. Nothing was written.'
        : 'Nothing was written to the project; call scene.build or spec.set to keep these changes.'
    };

    if (checks) {
      const layout = await checkTextLayout(sid, { times: ts, width, height }).catch(() => null);
      const contrast = await checkTextContrast(sid, { times: ts, width, height }).catch(() => null);
      const sceneCheck = await validateScene(sid, { runtime: true }).catch(() => null);
      const specCheck = validateSpec(candidateSpec);
      result.checks = {
        layoutOk: layout?.ok ?? null,
        layoutViolations: (layout?.violations || []).slice(0, 12),
        contrastOk: contrast?.ok ?? null,
        contrastViolations: (contrast?.violations || []).slice(0, 12),
        sceneOk: sceneCheck ? sceneCheck.errors.length === 0 : null,
        sceneErrors: (sceneCheck?.errors || []).slice(0, 12),
        sceneWarnings: (sceneCheck?.warnings || []).slice(0, 8),
        deterministic: sceneCheck?.determinism?.ok ?? null,
        specOk: !specCheck.errors.length,
        specErrors: (specCheck.errors || []).slice(0, 8),
        allOk: (layout?.ok ?? false) && (contrast?.ok ?? false) &&
          (sceneCheck ? sceneCheck.errors.length === 0 : false) && !specCheck.errors.length
      };
    }
    const comparisonPng = await composeComparison(before, after, width).catch(() => null);
    const images = [];
    if (comparisonPng) images.push({ data: comparisonPng, mimeType: 'image/png', label: 'before / after comparison' });
    if (reviewNote?.region) {
      const idx = after.findIndex(f => Math.abs(f.t - reviewNote.t) < 0.01);
      if (idx >= 0) {
        const crop = await cropAround(after[idx].data, after[idx].mimeType, reviewNote.region, width, height).catch(() => null);
        if (crop) images.push({ data: crop, mimeType: 'image/png', label: `review region at t=${reviewNote.t}` });
      }
    }
    for (const f of after) images.push({ data: f.data, mimeType: f.mimeType, label: `candidate t=${f.t}` });
    return { result, images };
  } finally {
    await fsp.rm(scratchDir, { recursive: true, force: true }).catch(() => {});
  }
}
