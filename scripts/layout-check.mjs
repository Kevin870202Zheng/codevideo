#!/usr/bin/env node
// v0.9 exit check: a bound font is embedded and loaded before the first frame,
// text that fits passes the layout check, and text that overflows is reported.
// Runs in a throwaway workspace.
import os from 'node:os';
import path from 'node:path';
import fsp from 'node:fs/promises';

const ws = path.join(os.tmpdir(), 'codevideo-layout-check-' + Date.now());
process.env.CODEVIDEO_WORKSPACE = ws;
process.env.CODEVIDEO_SKIP_WORKBENCH = '1';

const FONT = process.env.CV_TEST_FONT || '/tmp/cv-fonts/Inter-Bold.ttf';
const LICENCE = 'OFL-1.1 (Inter, SIL Open Font License)';

const store = await import('../src/store.js');
const assets = await import('../src/library.js');
const { compileScene } = await import('../src/compiler.js');
const { loadProjectFont } = await import('../src/fonts.js');
const { checkTextLayout } = await import('../src/layout.js');
const { lintProject } = await import('../src/lint.js');
const { renderStills, closeBrowser } = await import('../src/renderer.js');

const results = [];
const ok = label => { results.push(label); console.log('OK   ' + label); };
const fail = msg => { console.error('FAIL ' + msg); process.exit(1); };

async function makeProject(title, text) {
  const { projectId: id } = await store.createProject({ title, brief: 'layout check', duration: 4, fps: 12 });
  const m = await store.getProject(id);
  const spec = {
    ...m.spec, duration: 4, fps: 12, aspect: '16:9', audio: { type: 'none' }, sceneMode: 'template', bpm: 96,
    shotOrder: ['a', 'b'], shots: { a: { start: 0, end: 2, text }, b: { start: 2, end: 4, text: 'Second shot' } }
  };
  await store.saveSpec(id, spec, 'setup');
  await store.nextRevision(id, 'setup');
  return id;
}

async function build(id) {
  const m = await store.getProject(id);
  const font = await loadProjectFont(id);
  await store.writeProjectFile(id, 'scene/index.html', compileScene(m.spec, { font, width: 1920, height: 1080 }));
  await store.nextRevision(id, 'scene.build');
  return font;
}

// ---- 1. font: upload as asset, bind, embed, load before first frame
const F = await makeProject('font bound', 'Typeset with a bound font');
const bytes = await fsp.readFile(FONT);
const reg = await assets.addAsset({ kind: 'font', projectId: F, filename: 'Inter-Bold.ttf', name: 'Inter', dataBase64: bytes.toString('base64'), license: LICENCE, author: 'Inter Project Authors', source: 'github.com/google/fonts ofl/inter' });
await assets.bindAsset(F, reg.asset.id, 'font', { family: 'Inter' });
const m1 = await store.getProject(F);
if (m1.spec.font?.family !== 'Inter' || !m1.spec.font.storedPath.startsWith('assets/font/')) fail('bind did not record spec.font');
ok('font asset registered (OFL) and bound to spec.font');

const bound = await build(F);
if (!bound || bound.bytes !== bytes.length) fail('compile did not load the bound font bytes');
const html = await fsp.readFile(path.join(ws, F, 'scene/index.html'), 'utf8');
if (!html.includes('@font-face') || !html.includes('"Inter"')) fail('scene does not embed the font');
ok(`scene embeds ${bytes.length} B font as @font-face (self-contained)`);

const { page } = await (await import('../src/renderer.js')).openScenePage(F, { width: 640, height: 360 });
const loaded = await page.evaluate(() => document.fonts.check('700 48px "Inter"'));
await page.close();
if (!loaded) fail('Inter not loaded when __ready fired');
ok('font is loaded when __ready fires (no fallback on the first frame)');

// ---- 2. text that fits passes
const fitPass = await checkTextLayout(F);
if (!fitPass.ok) fail('fitting text reported as overflow: ' + JSON.stringify(fitPass.violations.slice(0, 3)));
if (fitPass.checked < 4) fail('layout check inspected too few text items: ' + fitPass.checked);
ok(`layout passes for fitting text (${fitPass.checked} text draws, ${fitPass.sampledTimes.length} sampled frames)`);

// ---- 3. overflowing text is reported
const long = Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of far too much text`).join(' ');
const O = await makeProject('overflow', long);
await build(O);
const over = await checkTextLayout(O);
if (over.ok || !over.violations.some(v => v.edge === 'top' || v.edge === 'bottom' || v.edge === 'right' || v.edge === 'left')) {
  fail('overflowing text not reported: ' + JSON.stringify(over).slice(0, 300));
}
ok(`overflow detected: ${over.totalViolations} violation(s), e.g. ${over.violations[0].edge} edge by ${over.violations[0].over}px`);

const lint = await lintProject(O, { runtime: true });
if (lint.ok || !lint.errors.some(e => e.code === 'TEXT_OVERFLOW')) fail('lint did not block on TEXT_OVERFLOW');
ok('verify.lint(runtime) blocks on TEXT_OVERFLOW');

// ---- 4. the font changes pixels (proves it is actually used)
const [withFont] = await renderStills(F, [1], { width: 640, height: 360, save: false });
const plainId = await makeProject('plain', 'Typeset with a bound font');
await build(plainId);
const [plain] = await renderStills(plainId, [1], { width: 640, height: 360, save: false });
if (withFont.data === plain.data) fail('bound font produced identical pixels to the system stack');
ok('bound font changes the rendered pixels (not a silent fallback)');

await closeBrowser();
await fsp.rm(ws, { recursive: true, force: true });
console.log(`\nLAYOUT CHECK PASSED (${results.length} checks)`);
process.exit(0);
