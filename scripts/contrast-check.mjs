#!/usr/bin/env node
// Text contrast: a title on a bright frame is flagged, the same title with an
// outline passes, and text on the default dark background passes.
// Runs in a throwaway workspace.
import os from 'node:os';
import path from 'node:path';

const ws = path.join(os.tmpdir(), 'codevideo-contrast-check-' + Date.now());
process.env.CODEVIDEO_WORKSPACE = ws;
process.env.CODEVIDEO_SKIP_WORKBENCH = '1';

const store = await import('../src/store.js');
const { compileScene } = await import('../src/compiler.js');
const { checkTextContrast } = await import('../src/layout.js');
const { closeBrowser } = await import('../src/renderer.js');

const results = [];
const ok = label => { results.push(label); console.log('OK   ' + label); };
const fail = msg => { console.error('FAIL ' + msg); process.exit(1); };

const BRIGHT = "background = function () { ctx.fillStyle = '#f4f4ef'; ctx.fillRect(0, 0, W, H); };";

async function makeProject(titleStyle) {
  const { projectId: id } = await store.createProject({ title: 'contrast', brief: 'contrast check', duration: 2, fps: 12 });
  const base = (await store.getProject(id)).spec;
  const spec = { ...base, duration: 2, fps: 12, aspect: '16:9', audio: { type: 'none' }, sceneMode: 'template', bpm: 96,
    shotOrder: ['a'], shots: { a: { start: 0, end: 2, text: 'Bright footage title' } }, ...(titleStyle ? { titleStyle } : {}) };
  await store.saveSpec(id, spec, 'contrast');
  await store.writeProjectFile(id, 'scene/index.html', compileScene(spec, { font: null, width: 640, height: 360 }));
  return id;
}

const bright = await makeProject(null);
const r1 = await checkTextContrast(bright, { width: 640, height: 360, setup: BRIGHT, times: [1] });
const title1 = r1.violations.find(v => v.text.includes('Bright'));
if (!title1) fail(`title on a bright frame was not flagged (checked ${r1.checked})`);
ok(`title on a bright frame is flagged (ratio ${title1.ratio}, below 3:1)`);

const outlined = await makeProject({ outline: true });
const r2 = await checkTextContrast(outlined, { width: 640, height: 360, setup: BRIGHT, times: [1] });
if (r2.totalViolations) fail('outlined title still flagged: ' + JSON.stringify(r2.violations));
if (r2.checked < 1) fail('outlined title was not measured');
ok('the same title with an outline passes on the bright frame');

const dark = await makeProject(null);
const r3 = await checkTextContrast(dark, { width: 640, height: 360, times: [1] });
if (r3.totalViolations) fail('light text on the dark default background flagged: ' + JSON.stringify(r3.violations));
if (r3.checked < 1) fail('default title was not measured');
ok('light text on the default dark background passes');

await closeBrowser();
console.log(`\nCONTRAST CHECK PASSED (${results.length} checks)`);
process.exit(0);
