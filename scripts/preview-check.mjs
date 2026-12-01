#!/usr/bin/env node
// Fast feedback loop check: candidate preview must never touch the project.
import os from 'node:os';
import path from 'node:path';
import fsp from 'node:fs/promises';

const ws = path.join(os.tmpdir(), 'codevideo-preview-check-' + Date.now());
process.env.CODEVIDEO_WORKSPACE = ws;
process.env.CODEVIDEO_SKIP_WORKBENCH = '1';

const store = await import('../src/store.js');
const tools = await import('../src/tools.js');
const { whatIf } = await import('../src/preview-loop.js');

const results = [];
const ok = label => { results.push(label); console.log('OK   ' + label); };
const fail = msg => { console.error('FAIL ' + msg); process.exit(1); };

const scene = color => `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#071018}canvas{display:block}</style></head><body><canvas id="c" width="640" height="360"></canvas><script>
var c=document.getElementById('c').getContext('2d');
window.renderAt=function(t){c.fillStyle='#071018';c.fillRect(0,0,640,360);c.fillStyle='${color}';c.beginPath();c.arc(320,180,90,0,6.283);c.fill();c.fillStyle='#fff';c.font='28px sans-serif';c.fillText('HELLO',260,190);};
window.__ready=true;
</script></body></html>`;

const p = await store.createProject({ title: 'preview loop', brief: 'fast feedback', duration: 3, fps: 12 });
const meta0 = await store.getProject(p.projectId);
await store.saveSpec(p.projectId, { ...meta0.spec, duration: 3, fps: 12 }, 'setup');
await store.writeProjectFile(p.projectId, 'scene/index.html', scene('#ff0000'));
await store.nextRevision(p.projectId, 'scene built');
const before = await store.getProject(p.projectId);
const beforeHtml = await store.readProjectFile(p.projectId, 'scene/index.html');
const dirsBefore = (await fsp.readdir(ws, { withFileTypes: true })).filter(e => e.isDirectory() && e.name.startsWith('p_')).length;

const out = await whatIf(p.projectId, { code: scene('#0066ff'), times: [0.5, 1.5], width: 320, height: 180, compare: true, checks: true });
if (!out.result.ok || out.result.frames.length !== 2) fail('whatIf did not render frames: ' + JSON.stringify(out.result));
if (!Array.isArray(out.result.changed) || out.result.changed.some(v => v === false)) fail('candidate frames should differ from saved red scene');
ok(`candidate code rendered ${out.result.frames.length} frames, both changed`);
if (!out.images.length || out.images[0].mimeType !== 'image/png') fail('comparison image missing');
ok('before/after comparison image returned');
if (!out.result.checks || typeof out.result.checks.layoutOk !== 'boolean') fail('cheap checks missing');
ok('layout/contrast checks returned alongside images');

const after = await store.getProject(p.projectId);
const afterHtml = await store.readProjectFile(p.projectId, 'scene/index.html');
if (after.revision !== before.revision || afterHtml !== beforeHtml || after.spec.title !== before.spec.title) fail('whatIf wrote to the real project');
ok('project revision, scene and spec untouched');
const dirsAfter = (await fsp.readdir(ws, { withFileTypes: true })).filter(e => e.isDirectory() && e.name.startsWith('p_')).length;
if (dirsAfter !== dirsBefore) fail(`scratch project leaked: ${dirsBefore} -> ${dirsAfter}`);
ok('scratch project removed');

// specEdits mode on a template scene
const specOnly = await whatIf(p.projectId, { specEdits: [{ path: 'title', value: 'candidate title' }], times: [1], width: 320, height: 180, compare: false, checks: false });
if (!specOnly.result.ok || specOnly.result.mode !== 'candidate-spec') fail('specEdits mode failed');
const finalSpec = (await store.getProject(p.projectId)).spec;
if (finalSpec.title !== 'preview loop') fail('spec edit leaked into project');
ok('candidate spec edits previewed without writing');

void tools;
await fsp.rm(ws, { recursive: true, force: true });
console.log(`\nPREVIEW CHECK PASSED (${results.length} checks)`);
process.exit(0);
