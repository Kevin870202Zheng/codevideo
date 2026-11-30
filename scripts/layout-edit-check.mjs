#!/usr/bin/env node
// v0.11 exit check: a text anchor moved through the timeline lands where it was
// placed in the frame, the scene is recompiled with it, other shots keep their
// place, and invalid or custom-scene edits are refused. Runs in a throwaway workspace.
import os from 'node:os';
import path from 'node:path';
import fsp from 'node:fs/promises';

const ws = path.join(os.tmpdir(), 'codevideo-layout-edit-check-' + Date.now());
process.env.CODEVIDEO_WORKSPACE = ws;
process.env.CODEVIDEO_SKIP_WORKBENCH = '1';

const store = await import('../src/store.js');
const { editTimeline } = await import('../src/timeline.js');
const { compileTemplateScene } = await import('../src/scene-build.js');
const { measureTextAt } = await import('../src/layout.js');
const { closeBrowser } = await import('../src/renderer.js');

const results = [];
const ok = label => { results.push(label); console.log('OK   ' + label); };
const fail = msg => { console.error('FAIL ' + msg); process.exit(1); };
async function expectCode(label, fn, code) {
  try { await fn(); } catch (e) {
    if (e.code === code) return ok(`${label} (rejected: ${code})`);
    return fail(`${label}: expected ${code}, got ${e.code || e.message}`);
  }
  fail(`${label}: expected ${code}, but it succeeded`);
}
const near = (a, b, tol) => Math.abs(a - b) <= tol;

const { projectId: id } = await store.createProject({ title: 'layout edit', brief: 'l', duration: 4, fps: 12 });
const m = await store.getProject(id);
await store.saveSpec(id, {
  ...m.spec, duration: 4, fps: 12, aspect: '16:9', audio: { type: 'none' }, sceneMode: 'template', bpm: 96,
  shotOrder: ['a', 'b'], shots: { a: { start: 0, end: 2, text: 'Alpha' }, b: { start: 2, end: 4, text: 'Bravo' } }
}, 'setup');
await store.nextRevision(id, 'setup');
await compileTemplateScene(id, (await store.getProject(id)).spec);

// The text anchor sits where layout says, in canvas pixels (1280x720 measurement frame).
const defaultA = await measureTextAt(id, 1.0);
const { w: W, h: H } = defaultA.canvas;
const aText = defaultA.items.find(i => i.text === 'Alpha');
if (!aText || !near(aText.x, W * 0.5, 2) || !near(aText.y, H * 0.47, 2)) fail(`default anchor wrong: ${JSON.stringify(aText)}`);
ok('default text anchor is the centre (0.5, 0.47), unchanged from before');

const moved = await editTimeline(id, { edits: [{ shotId: 'a', layout: { x: 0.2, y: 0.3 } }] });
if (!moved.applied || moved.revision === (await store.getProject(id)).revision + 1) fail('layout edit did not write exactly one revision');
const sceneNow = await fsp.readFile(path.join(store.projectDir(id), 'scene/index.html'), 'utf8');
if (!sceneNow.includes('"layout":{"x":0.2,"y":0.3}')) fail('scene was not recompiled with the new layout');
const after = await measureTextAt(id, 1.0);
const aMoved = after.items.find(i => i.text === 'Alpha');
if (!near(aMoved.x, W * 0.2, 2) || !near(aMoved.y, H * 0.3, 2)) fail(`text not at (0.2, 0.3): ${JSON.stringify(aMoved)} for canvas ${W}x${H}`);
ok(`text moved to (0.2, 0.3) and the scene recompiled automatically (${Math.round(aMoved.x)}, ${Math.round(aMoved.y)} px)`);

const bText = (await measureTextAt(id, 3.0)).items.find(i => i.text === 'Bravo');
if (!near(bText.x, W * 0.5, 2) || !near(bText.y, H * 0.47, 2)) fail('moving shot a moved shot b');
ok('shot b keeps its default anchor');

await expectCode('layout outside 0..1', () => editTimeline(id, { edits: [{ shotId: 'a', layout: { x: 1.5, y: 0.3 } }] }), 'TIMELINE_INVALID');

const reset = await editTimeline(id, { edits: [{ shotId: 'a', layout: null }] });
const back = (await measureTextAt(id, 1.0)).items.find(i => i.text === 'Alpha');
if (!near(back.x, W * 0.5, 2) || !near(back.y, H * 0.47, 2)) fail('null did not restore the default anchor');
ok('layout null restores the default anchor');

const { projectId: cid } = await store.createProject({ title: 'custom', brief: 'c', duration: 2, fps: 12 });
const cm = await store.getProject(cid);
await store.saveSpec(cid, { ...cm.spec, duration: 2, sceneMode: 'custom', shotOrder: ['a'], shots: { a: { start: 0, end: 2, text: 'x' } } }, 'setup');
await store.nextRevision(cid, 'setup');
await expectCode('layout on a custom scene', () => editTimeline(cid, { edits: [{ shotId: 'a', layout: { x: 0.3, y: 0.3 } }] }), 'TIMELINE_INVALID');

await closeBrowser();
await fsp.rm(ws, { recursive: true, force: true });
console.log(`\nLAYOUT EDIT CHECK PASSED (${results.length} checks)`);
process.exit(0);
