#!/usr/bin/env node
// v0.9 exit check: footage bound to a shot is what the viewer sees under that
// shot's text, changing the in-point changes the picture, and other shots keep
// their own background. Runs in a throwaway workspace.
import os from 'node:os';
import path from 'node:path';
import fsp from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

const ws = path.join(os.tmpdir(), 'codevideo-footage-check-' + Date.now());
process.env.CODEVIDEO_WORKSPACE = ws;
process.env.CODEVIDEO_SKIP_WORKBENCH = '1';

const { findFfmpeg } = await import('../src/config.js');
const store = await import('../src/store.js');
const assets = await import('../src/assets.js');
const { compileScene } = await import('../src/compiler.js');
const { renderStills, closeBrowser } = await import('../src/renderer.js');

const FFMPEG = findFfmpeg();
const results = [];
const ok = label => { results.push(label); console.log('OK   ' + label); };
const fail = msg => { console.error('FAIL ' + msg); process.exit(1); };

// Reference clip: red 2 s, green 2 s, blue 2 s (12 fps).
const clip = path.join(ws, 'footage.mp4');
await fsp.mkdir(ws, { recursive: true });
execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:d=2', '-f', 'lavfi', '-i', 'color=c=green:s=320x180:d=2', '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:d=2', '-filter_complex', '[0][1][2]concat=n=3:v=1:a=0,format=yuv420p', '-r', '12', clip]);

const { projectId: id } = await store.createProject({ title: 'footage', brief: 'footage check', duration: 4, fps: 12 });
const m = await store.getProject(id);
await store.saveSpec(id, {
  ...m.spec, duration: 4, fps: 12, aspect: '16:9', audio: { type: 'none' }, sceneMode: 'template', bpm: 96,
  shotOrder: ['a', 'b'], shots: { a: { start: 0, end: 2, text: 'Footage' }, b: { start: 2, end: 4, text: 'Plain' } }
}, 'setup');
await store.nextRevision(id, 'setup');

const reg = await assets.addAsset({ kind: 'video', projectId: id, filePath: clip, license: 'owned', author: 'test', source: 'generated' });
await assets.bindAsset(id, reg.asset.id, 'clip', { shotId: 'a', inSec: 0 });
const bound = (await store.getProject(id)).spec.shots.a.clip;
if (!bound || bound.inSec !== 0 || !bound.storedPath.startsWith('assets/video/')) fail('clip not recorded on shot a');
ok('footage bound to shot a; copied into assets/video (travels with the archive)');

async function build() {
  const cur = await store.getProject(id);
  await store.writeProjectFile(id, 'scene/index.html', compileScene(cur.spec, { width: 1920, height: 1080 }));
  await store.nextRevision(id, 'scene.build');
}
await build();

// Mean colour of a corner patch, away from the centred text.
function corner(b64) {
  const out = execFileSync(FFMPEG, ['-v', 'error', '-i', 'pipe:0', '-vf', 'crop=60:34:12:12,scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { input: Buffer.from(b64, 'base64') });
  return { r: out[0], g: out[1], b: out[2] };
}
const redDominant = c => c.r > c.g + 80 && c.r > c.b + 80;
const greenDominant = c => c.g > c.r + 80 && c.g > c.b + 80;

const [inShotA] = await renderStills(id, [1], { width: 640, height: 360, save: false });
const cA = corner(inShotA.data);
if (!redDominant(cA)) fail(`shot a at t=1 should show red footage, got rgb(${cA.r},${cA.g},${cA.b})`);
ok(`shot a shows the footage (corner rgb ${cA.r},${cA.g},${cA.b} at t=1s)`);

const [inShotB] = await renderStills(id, [3], { width: 640, height: 360, save: false });
const cB = corner(inShotB.data);
if (redDominant(cB) || greenDominant(cB)) fail(`shot b should keep its own background, got rgb(${cB.r},${cB.g},${cB.b})`);
ok(`shot b keeps its own background (corner rgb ${cB.r},${cB.g},${cB.b} at t=3s)`);

// Changing the in-point must change the picture (fingerprint includes the clip).
await assets.bindAsset(id, reg.asset.id, 'clip', { shotId: 'a', inSec: 2 });
await build();
const [moved] = await renderStills(id, [1], { width: 640, height: 360, save: false });
const cM = corner(moved.data);
if (!greenDominant(cM)) fail(`in-point 2s should show green at t=1s, got rgb(${cM.r},${cM.g},${cM.b}); the frame cache may be stale`);
ok(`changing in-point to 2 s updates the picture (rgb ${cM.r},${cM.g},${cM.b})`);

// Custom scenes draw their own background: binding must be refused.
const { projectId: cid } = await store.createProject({ title: 'custom', brief: 'x', duration: 2, fps: 12 });
const cm = await store.getProject(cid);
await store.saveSpec(cid, { ...cm.spec, duration: 2, sceneMode: 'custom', shotOrder: ['a'], shots: { a: { start: 0, end: 2 } } }, 'setup');
await store.nextRevision(cid, 'setup');
const creg = await assets.addAsset({ kind: 'video', projectId: cid, filePath: clip, license: 'owned' });
let refused = null;
try { await assets.bindAsset(cid, creg.asset.id, 'clip', { shotId: 'a', inSec: 0 }); } catch (e) { refused = e; }
if (!refused || refused.code !== 'BAD_BINDING') fail('custom scene accepted a clip binding');
ok('custom scenes refuse footage binding (BAD_BINDING)');

await closeBrowser();
await fsp.rm(ws, { recursive: true, force: true });
console.log(`\nFOOTAGE CHECK PASSED (${results.length} checks)`);
process.exit(0);
