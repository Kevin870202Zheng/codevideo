#!/usr/bin/env node
import os from 'node:os';
import path from 'node:path';
import fsp from 'node:fs/promises';
const ws = path.join(os.tmpdir(), 'codevideo-aesthetic-check-' + Date.now());
process.env.CODEVIDEO_WORKSPACE = ws;
process.env.CODEVIDEO_SKIP_WORKBENCH = '1';
const sourceWs = process.env.CODEVIDEO_SOURCE_WORKSPACE || '/Users/kevinzheng/codevideo-workspace';
await fsp.mkdir(ws, { recursive: true });
await fsp.copyFile(path.join(sourceWs, '_skillLibrary.json'), path.join(ws, '_skillLibrary.json'));
const store = await import('../src/store.js');
const sk = await import('../src/skills.js');
const { whatIf } = await import('../src/preview-loop.js');
let n = 0;
const ok = l => { n++; console.log('OK   ' + l); };
const fail = m => { console.error('FAIL ' + m); process.exit(1); };

const all = await sk.listSkills({ limit: 300 });
const craft = all.filter(s => s.id.startsWith('cr-'));
if (craft.length !== 10) fail('expected 10 craft skills, got ' + craft.length);
if (craft.some(s => s.status !== 'promoted')) fail('a craft skill is not promoted');
ok('10 craft skills promoted');
const kinds = [...new Set(craft.map(s => s.kind))];
if (kinds.length < 5) fail('craft skills should span multiple kinds: ' + kinds);
ok('craft skills span ' + kinds.length + ' kinds');

const p = await store.createProject({ title: 'craft', brief: 'b', duration: 4, fps: 12 });
const code = '<!doctype html><html><body><canvas id=c width=320 height=180></canvas><script>window.renderAt=function(t){var x=document.getElementById("c").getContext("2d");x.fillStyle="#101820";x.fillRect(0,0,320,180);};window.__ready=true;</script></body></html>';
await store.writeProjectFile(p.projectId, 'scene/index.html', code);
const out = await whatIf(p.projectId, { perBeat: true, width: 320, height: 180, compare: false, checks: false });
if (!out.result.perBeat || out.result.times.length < 2 || out.result.times.length > 12) fail('perBeat sampling wrong: ' + JSON.stringify(out.result.times));
ok('perBeat auto-samples ' + out.result.times.length + ' bar-aligned frames');

await fsp.rm(ws, { recursive: true, force: true });
console.log('\nAESTHETIC CHECK PASSED (' + n + ' checks)');
process.exit(0);
