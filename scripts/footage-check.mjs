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
const assets = await import('../src/library.js');
const { compileScene } = await import('../src/compiler.js');
const { renderStills, renderSegment, closeBrowser } = await import('../src/renderer.js');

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

async function build(pid = id) {
  const cur = await store.getProject(pid);
  await store.writeProjectFile(pid, 'scene/index.html', compileScene(cur.spec, { width: 1920, height: 1080 }));
  await store.nextRevision(pid, 'scene.build');
}
await build();

// Mean colour of a corner patch, away from the centred text.
function corner(b64) {
  const out = execFileSync(FFMPEG, ['-v', 'error', '-i', 'pipe:0', '-vf', 'crop=60:34:12:12,scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { input: Buffer.from(b64, 'base64') });
  return { r: out[0], g: out[1], b: out[2] };
}
const redDominant = c => c.r > c.g + 80 && c.r > c.b + 80;
async function project(title, shots) {
  const { projectId: id } = await store.createProject({ title, brief: 'footage check', duration: 4, fps: 12 });
  const m = await store.getProject(id);
  await store.saveSpec(id, { ...m.spec, duration: 4, fps: 12, aspect: '16:9', audio: { type: 'none' }, sceneMode: 'template', bpm: 96, shotOrder: Object.keys(shots), shots }, 'setup');
  await store.nextRevision(id, 'setup');
  await build(id);
  return id;
}
async function still(id, t) {
  const [img] = await renderStills(id, [t], { width: 640, height: 360, save: false });
  return img.data;
}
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

// Custom scenes may bind footage too: the scene decides where it appears (see 5b).
const { projectId: refuseId } = await store.createProject({ title: 'custom bind', brief: 'x', duration: 2, fps: 12 });
const refuseMeta = await store.getProject(refuseId);
await store.saveSpec(refuseId, { ...refuseMeta.spec, duration: 2, sceneMode: 'custom', shotOrder: ['a'], shots: { a: { start: 0, end: 2 } } }, 'setup');
await store.nextRevision(refuseId, 'setup');
const refuseReg = await assets.addAsset({ kind: 'video', projectId: refuseId, filePath: clip, license: 'owned' });
await assets.bindAsset(refuseId, refuseReg.asset.id, 'clip', { shotId: 'a', inSec: 0 });
if (!(await store.getProject(refuseId)).spec.shots.a.clip) fail('custom scene did not record the footage binding');
ok('custom scenes accept footage binding (the scene decides where it appears)');

// ---- 5b. Custom scenes can show footage: they call footageDraw(ctx) where they want it
const customProj = await store.createProject({ title: 'custom footage', brief: 'x', duration: 4, fps: 12 });
const customId = customProj.projectId;
const customMeta = await store.getProject(customId);
await store.saveSpec(customId, { ...customMeta.spec, duration: 4, fps: 12, sceneMode: 'custom', audio: { type: 'none' }, shotOrder: ['a', 'b'], shots: { a: { start: 0, end: 2 }, b: { start: 2, end: 4 } } }, 'setup');
await store.nextRevision(customId, 'setup');
await store.writeProjectFile(customId, 'scene/index.html', `<!doctype html><html><body style="margin:0"><canvas id="c" width="1280" height="720"></canvas><script>
window.__ready = true;
window.renderAt = function (t) { const c = document.getElementById('c').getContext('2d'); c.fillStyle = 'rgb(20,40,220)'; c.fillRect(0, 0, 1280, 720); footageDraw(c); };
<\/script></body></html>`);
await store.nextRevision(customId, 'scene');
const customReg = await assets.addAsset({ kind: 'video', projectId: customId, filePath: clip, license: 'owned' });
await assets.bindAsset(customId, customReg.asset.id, 'clip', { shotId: 'a', inSec: 0 });
await store.nextRevision(customId, 'bind');
const inCustom = corner(await still(customId, 1));
const afterCustom = corner(await still(customId, 3));
if (!redDominant(inCustom)) fail(`custom scene did not show footage through footageDraw: rgb(${inCustom.r},${inCustom.g},${inCustom.b})`);
if (redDominant(afterCustom)) fail('footage leaked into shot b of the custom scene');
ok(`custom scene shows footage via footageDraw (corner rgb ${inCustom.r},${inCustom.g},${inCustom.b} at t=1s; shot b keeps its own colour)`);

// ---- 6. footage audio mixed over the shot it belongs to, and silent elsewhere
const tone = path.join(ws, 'footage-with-sound.mp4');
execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:d=2', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2:sample_rate=44100', '-af', 'volume=4', '-r', '12', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-c:a', 'aac', '-shortest', tone]);
const sound = await project('footage audio', { a: { start: 0, end: 2, text: 'Sound' }, b: { start: 2, end: 4, text: 'Quiet' } });
const soundReg = await assets.addAsset({ kind: 'video', projectId: sound, filePath: tone, license: 'owned' });
await assets.bindAsset(sound, soundReg.asset.id, 'clip', { shotId: 'a', inSec: 0, footage: { audio: 'mix' } });
await build(sound);
const seg = await renderSegment(sound, { profile: { fps: 12, resolution: '720p' } });
const pcm = execFileSync(FFMPEG, ['-v', 'error', '-i', seg.path, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1'], { maxBuffer: 64 * 1024 * 1024 });
const samples = new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.length / 2));
const level = (a, b) => { const f = Math.floor(a * 8000), t = Math.floor(b * 8000); let x = 0; for (let i = f; i < t; i++) x += samples[i] * samples[i]; return 20 * Math.log10(Math.sqrt(x / Math.max(1, t - f)) / 32768 + 1e-9); };
const inShot = level(0.2, 1.8), afterShot = level(2.2, 3.8);
const audioSeconds = samples.length / 8000;
if (audioSeconds < 3.9) fail(`rendered audio is ${audioSeconds.toFixed(2)} s; the video is 4 s`);
if (!Number.isFinite(inShot) || !Number.isFinite(afterShot)) fail(`audio levels are not numbers (${inShot}, ${afterShot})`);
if (!(inShot >= -30)) fail(`footage audio not audible in its shot: ${inShot.toFixed(1)} dBFS`);
if (!(afterShot <= -45)) fail(`footage audio leaked into the next shot: ${afterShot.toFixed(1)} dBFS`);
results.push('footage audio');
ok(`footage audio mixed into its shot (${inShot.toFixed(0)} dBFS there, ${afterShot.toFixed(0)} dBFS in the next shot)`);

await closeBrowser();
await fsp.rm(ws, { recursive: true, force: true });
console.log(`\nFOOTAGE CHECK PASSED (${results.length} checks)`);
process.exit(0);
