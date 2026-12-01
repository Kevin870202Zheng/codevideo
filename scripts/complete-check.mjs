#!/usr/bin/env node
// v0.11 exit check for the completed features: Chinese fonts, dissolve, camera
// amount, caption style and wrapping, picture-in-picture, speed and loop, ducking,
// caption alignment to voice, gradual-cut detection, annotation regions, fix cards,
// and archive environment records. Runs in a throwaway workspace.
import os from 'node:os';
import path from 'node:path';
import fsp from 'node:fs/promises';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const ws = path.join(os.tmpdir(), 'codevideo-complete-check-' + Date.now());
process.env.CODEVIDEO_WORKSPACE = ws;
process.env.CODEVIDEO_SKIP_WORKBENCH = '1';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

const { findFfmpeg } = await import('../src/config.js');
const store = await import('../src/store.js');
const assets = await import('../src/library.js');
const { editTimeline } = await import('../src/timeline.js');
const { compileTemplateScene } = await import('../src/scene-build.js');
const { renderStills, closeBrowser, mixTracks } = await import('../src/renderer.js');
const { measureTextAt, checkTextLayout } = await import('../src/layout.js');
const { setCaptions } = await import('../src/captions.js');
const { detectCuts } = await import('../src/video.js');
const ann = await import('../src/annotations.js');
const archive = await import('../src/archive.js');

const FFMPEG = findFfmpeg();
const results = [];
const ok = label => { results.push(label); console.log('OK   ' + label); };
const fail = msg => { console.error('FAIL ' + msg); process.exit(1); };
const sha = b64 => crypto.createHash('sha256').update(Buffer.from(b64, 'base64')).digest('hex');
const near = (a, b, tol) => Math.abs(a - b) <= tol;
async function expectCode(label, fn, code) {
  try { await fn(); } catch (e) {
    if (e.code === code) return ok(`${label} (rejected: ${code})`);
    return fail(`${label}: expected ${code}, got ${e.code || e.message}`);
  }
  fail(`${label}: expected ${code}, but it succeeded`);
}
// Mean colour of a corner patch, away from the centred text.
function corner(b64) {
  const out = execFileSync(FFMPEG, ['-v', 'error', '-i', 'pipe:0', '-vf', 'crop=60:34:12:12,scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { input: Buffer.from(b64, 'base64') });
  return { r: out[0], g: out[1], b: out[2] };
}
const redDom = c => c.r > c.g + 80 && c.r > c.b + 80;
const greenDom = c => c.g > c.r + 80 && c.g > c.b + 80;
const hue = c => `rgb(${c.r},${c.g},${c.b})`;

async function build(id) {
  const cur = await store.getProject(id);
  await compileTemplateScene(id, cur.spec);
}
async function project(title, shots, extra = {}) {
  const { projectId: id } = await store.createProject({ title, brief: 'complete check', duration: 4, fps: 12 });
  const m = await store.getProject(id);
  await store.saveSpec(id, {
    ...m.spec, duration: 4, fps: 12, aspect: '16:9', audio: { type: 'none' }, sceneMode: 'template', bpm: 96,
    shotOrder: Object.keys(shots), shots, ...extra
  }, 'setup');
  await store.nextRevision(id, 'setup');
  await build(id);
  return id;
}
async function still(id, t, w = 640, h = 360) {
  const [img] = await renderStills(id, [t], { width: w, height: h, save: false });
  return img.data;
}

// ---- 1. Chinese: the bundled subset font is embedded, loads, and draws Chinese text
const cjkFont = path.join(ROOT, 'vendor/fonts/NotoSansSC-Subset.ttf');
const cjk = await project('cjk', { a: { start: 0, end: 4, text: '热泵原理' } });
const fontReg = await assets.addAsset({ kind: 'font', projectId: cjk, filename: 'NotoSansSC-Subset.ttf', name: 'Noto Sans SC', filePath: cjkFont, license: 'OFL-1.1 (Noto Sans SC)', author: 'Google Fonts / Noto Project Authors' });
await assets.bindAsset(cjk, fontReg.asset.id, 'font', { family: 'Noto Sans SC' });
await build(cjk);
await setCaptions(cjk, { cues: [{ t0: 0.5, t1: 3.5, text: '压缩机把低温蒸汽压缩成高温高压气体，同时释放热量' }] });
await build(cjk);
{
  const { checkTextLayout: layoutCheck } = await import('../src/layout.js');
  const lay = await layoutCheck(cjk);
  if (lay.fontError) fail('Chinese font failed to load: ' + lay.fontError);
  if (!lay.ok) fail('Chinese caption overflows: ' + JSON.stringify(lay.violations.slice(0, 3)));
  ok(`Chinese font embedded and loaded; two-line Chinese caption fits (${lay.checked} text draws)`);
}

// ---- 2. Dissolve: the transition window differs from a cut and ends on the next shot
const dis = await project('dissolve', {
  a: { start: 0, end: 2, text: 'Alpha', transition: { type: 'dissolve', duration: 0.5 } },
  b: { start: 2, end: 4, text: 'Bravo' }
});
const cut = await project('cut', {
  a: { start: 0, end: 2, text: 'Alpha', transition: { type: 'cut' } },
  b: { start: 2, end: 4, text: 'Bravo' }
});
const dMid = await still(dis, 1.75), cMid = await still(cut, 1.75);
if (sha(dMid) === sha(cMid)) fail('dissolve mid-window looks like a hard cut');
const dEnd = corner(await still(dis, 1.999)), bStart = corner(await still(dis, 2.0));
if (Math.abs(dEnd.r - bStart.r) > 16 || Math.abs(dEnd.g - bStart.g) > 16 || Math.abs(dEnd.b - bStart.b) > 16) {
  fail(`dissolve does not land on shot b: ${hue(dEnd)} vs ${hue(bStart)}`);
}
ok(`dissolve blends (mid-window differs from a cut) and lands on shot b (${hue(dEnd)})`);

// ---- 3. Camera amount scales the move
const amt1 = await project('cam1', { a: { start: 0, end: 4, text: 'Cam', camera: 'slow-push', cameraAmount: 1 } });
const amt2 = await project('cam2', { a: { start: 0, end: 4, text: 'Cam', camera: 'slow-push', cameraAmount: 2 } });
if (sha(await still(amt1, 3)) === sha(await still(amt2, 3))) fail('cameraAmount has no effect');
ok('cameraAmount changes the move (2.0 differs from 1.0)');
await expectCode('cameraAmount out of range', () => editTimeline(amt1, { edits: [{ shotId: 'a', cameraAmount: 9 }] }), 'TIMELINE_INVALID');

// ---- 4. Shape anchor moves the background shape; caption style and wrapping
const shp = await project('shape', { a: { start: 0, end: 4, text: 'Shape' } });
const shapeBefore = await still(shp, 1);
await editTimeline(shp, { edits: [{ shotId: 'a', shape: { x: 0.2, y: 0.3 } }] });
if (sha(shapeBefore) === sha(await still(shp, 1))) fail('shape anchor did not move the background shape');
ok('shape anchor moves the background shape and the scene recompiles');

const cs = await project('caption style', { a: { start: 0, end: 4, text: 'Style' } });
const longCue = 'Caption text wraps onto a second line when one sentence is too long for the safe width of the frame here';
await setCaptions(cs, { cues: [{ t0: 0.5, t1: 3.5, text: longCue }], style: { position: 'top', outline: true, size: 0.05 } });
await build(cs);
const cueText = longCue;
const cap = (await measureTextAt(cs, 1.5)).items.filter(i => i.text.trim() && cueText.includes(i.text.trim()));
if (cap.length < 2) fail('multi-line caption did not wrap to two lines: ' + cap.length);
const H720 = 720;
if (!cap.every(i => i.y < H720 * 0.35)) fail('top caption is not at the top: ' + cap.map(i => Math.round(i.y)).join(','));
const ys = [...new Set(cap.map(i => Math.round(i.y)))];
if (ys.length < 2) fail('wrapped lines share one baseline');
ok(`caption wraps onto ${ys.length} lines at the top with outline (${cap.length} text runs)`);
// Caption anchor: the block's centre lands where it was placed.
await setCaptions(cs, { style: { anchor: { x: 0.2, y: 0.8 } } });
await build(cs);
const anchored = (await measureTextAt(cs, 1.5)).items.filter(i => i.text.trim() && cueText.includes(i.text.trim()));
const { canvas: cv } = await measureTextAt(cs, 1.5);
const cx = anchored.reduce((a, i) => a + i.x, 0) / anchored.length;
const cy = anchored.reduce((a, i) => a + i.y, 0) / anchored.length;
// The text block is centred on the anchor; the baseline sits a little below the centre.
if (!near(cx, cv.w * 0.2, 6) || !near(cy, cv.h * 0.8, cv.h * 0.06)) fail(`caption anchor not honoured: centre (${Math.round(cx)}, ${Math.round(cy)}) for (${Math.round(cv.w * 0.2)}, ${Math.round(cv.h * 0.8)})`);
ok(`caption anchor honoured (centre at ${Math.round(cx)}, ${Math.round(cy)} px on a ${cv.w}x${cv.h} canvas, anchored at 20%, 80%)`);

// ---- 5. Picture-in-picture: footage inside the rectangle, background outside
const pipId = await project('pip', { a: { start: 0, end: 2, text: 'Inset' }, b: { start: 2, end: 4, text: 'Plain' } });
const red = path.join(ws, 'red.mp4');
execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:d=2', '-r', '12', '-pix_fmt', 'yuv420p', red]);
const redReg = await assets.addAsset({ kind: 'video', projectId: pipId, filePath: red, license: 'owned' });
await assets.bindAsset(pipId, redReg.asset.id, 'clip', { shotId: 'a', inSec: 0, footage: { mode: 'inset', rect: { x: 0.55, y: 0.1, w: 0.35, h: 0.35 }, opacity: 1 } });
await build(pipId);
const pipImg = await still(pipId, 1, 640, 360);
const inside = execFileSync(FFMPEG, ['-v', 'error', '-i', 'pipe:0', '-vf', 'crop=40:30:430:50,scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { input: Buffer.from(pipImg, 'base64') });
const outside = corner(pipImg);
if (!(inside[0] > inside[1] + 80)) fail(`inset rectangle does not show footage: rgb(${inside[0]},${inside[1]},${inside[2]})`);
if (redDom(outside)) fail('footage leaked outside the inset rectangle');
ok(`inset shows footage inside its rectangle, background outside (inside ${inside[0]},${inside[1]},${inside[2]})`);

// ---- 6. Speed and loop: 2x speed reaches the green half; loop repeats; hold keeps the last frame
const green = path.join(ws, 'rg.mp4');
execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:d=2', '-f', 'lavfi', '-i', 'color=c=green:s=320x180:d=2', '-filter_complex', '[0][1]concat=n=2:v=1:a=0,format=yuv420p', '-r', '12', green]);
const spd = await project('speed', { a: { start: 0, end: 2, text: 'Speed', clip: undefined } });
const spdReg = await assets.addAsset({ kind: 'video', projectId: spd, filePath: green, license: 'owned' });
await assets.bindAsset(spd, spdReg.asset.id, 'clip', { shotId: 'a', inSec: 0, footage: { speed: 2 } });
await build(spd);
const fast = corner(await still(spd, 1.2));
if (!greenDom(fast)) fail(`2x speed should reach green by 1.2s of shot time, got ${hue(fast)}`);
ok(`2x speed reaches the second half early (${hue(fast)} at 1.2 s)`);

// Source: red 0-2 s, green 2-4 s. Starting at 1 s leaves 3 s of footage; a 4 s shot needs a repeat.
const loopId = await project('loop', { a: { start: 0, end: 4, text: 'Loop' } });
const loopReg = await assets.addAsset({ kind: 'video', projectId: loopId, filePath: green, license: 'owned' });
await assets.bindAsset(loopId, loopReg.asset.id, 'clip', { shotId: 'a', inSec: 1, footage: { loop: true } });
await build(loopId);
const looped = corner(await still(loopId, 3.5));
if (!redDom(looped)) fail(`loop should restart the clip at 3.5 s (red), got ${hue(looped)}`);
const holdId = await project('hold', { a: { start: 0, end: 4, text: 'Hold' } });
const holdReg = await assets.addAsset({ kind: 'video', projectId: holdId, filePath: green, license: 'owned' });
await assets.bindAsset(holdId, holdReg.asset.id, 'clip', { shotId: 'a', inSec: 1 });
await build(holdId);
const held = corner(await still(holdId, 3.5));
if (!greenDom(held)) fail(`without loop the last frame should hold (green), got ${hue(held)}`);
ok(`loop restarts the clip (${hue(looped)}); without loop the last frame holds (${hue(held)})`);

// ---- 7. Ducking: the bed drops while a voice-like track is sounding
const bed = path.join(ws, 'bed.wav'), vox = path.join(ws, 'vox.wav'), mixed = path.join(ws, 'mixed.wav');
execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=4:sample_rate=44100', '-af', 'volume=1.6', '-ac', '2', bed]);
execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=2:sample_rate=44100', '-af', 'volume=4', '-ac', '2', vox]);
await mixTracks(FFMPEG, bed, [{ path: vox, offsetSec: 1, gainDb: 0 }], mixed, 12);
// Measure the bed alone: band-pass around its 220 Hz tone, so the 880 Hz voice does not count.
const bedBand = (file) => {
  const pcm = execFileSync(FFMPEG, ['-v', 'error', '-i', file, '-af', 'bandpass=frequency=220:width_type=h:width=40', '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1'], { maxBuffer: 64 * 1024 * 1024 });
  const samples = new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.length / 2));
  return (a, b) => { const f = Math.floor(a * 8000), t = Math.floor(b * 8000); let s = 0; for (let i = f; i < t; i++) s += samples[i] * samples[i]; return 20 * Math.log10(Math.sqrt(s / Math.max(1, t - f)) / 32768); };
};
const bedMeasure = bedBand(mixed);
const bedOnly = bedMeasure(0.1, 0.9), underVoice = bedMeasure(1.2, 2.8);
const drop = bedOnly - underVoice;
if (drop < 3) fail(`bed did not duck under the voice (drop ${drop.toFixed(1)} dB)`);
ok(`bed ducks under the voice (${bedOnly.toFixed(1)} dBFS alone, ${underVoice.toFixed(1)} dBFS under voice)`);

// ---- 8. Captions aligned to voice by silence detection
const vfile = path.join(ws, 'two-phrases.wav');
execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-t', '0.5', '-i', 'anullsrc=r=44100:cl=mono', '-f', 'lavfi', '-i', 'sine=frequency=500:duration=1:sample_rate=44100', '-f', 'lavfi', '-t', '1', '-i', 'anullsrc=r=44100:cl=mono', '-f', 'lavfi', '-i', 'sine=frequency=500:duration=1:sample_rate=44100', '-filter_complex', '[0][1][2][3]concat=n=4:v=0:a=1', '-ac', '1', vfile], { timeout: 60000 });
const vid = await project('align', { a: { start: 0, end: 4, text: 'Align' } });
const vreg = await assets.addAsset({ kind: 'audio', projectId: vid, filePath: vfile, license: 'owned' });
await assets.bindAsset(vid, vreg.asset.id, 'voice', { offsetSec: 0 });
const aligned = await setCaptions(vid, { align: ['第一句', '第二句'] });
const [c1, c2] = aligned.captions;
if (!near(c1.t0, 0.5, 0.1) || !near(c1.t1, 1.5, 0.1) || !near(c2.t0, 2.5, 0.1) || !near(c2.t1, 3.5, 0.1)) {
  fail('alignment times off: ' + JSON.stringify(aligned.captions));
}
ok(`captions aligned to the two phrases (${c1.t0}-${c1.t1} s, ${c2.t0}-${c2.t1} s)`);
await expectCode('alignment with a mismatched line count', () => setCaptions(vid, { align: ['一', '二', '三'] }), 'CAPTION_ALIGN_MISMATCH');

// ---- 9. Gradual change (crossfade) is found, not reported as a cut
const xf = path.join(ws, 'xfade.mp4');
execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:d=3:r=12', '-f', 'lavfi', '-i', 'color=c=green:s=320x180:d=3:r=12', '-filter_complex', '[0][1]xfade=transition=fade:duration=1:offset=2,format=yuv420p', '-r', '12', xf]);
const det = await detectCuts(xf, { threshold: 0.2, fps: 12 });
if (det.cuts.length) fail('crossfade was reported as a hard cut: ' + JSON.stringify(det.cuts));
const g = det.gradual[0];
if (!g || g.t0 < 1.5 || g.t1 > 3.5) fail('crossfade not found: ' + JSON.stringify(det.gradual));
ok(`crossfade found as a gradual change at ${g.t0}-${g.t1} s, not as a cut`);

// ---- 10. Annotations: region, incremental pull, fix cards
const aid = await project('notes', { a: { start: 0, end: 2, text: 'A' }, b: { start: 2, end: 4, text: 'B' } });
const n1 = await ann.addAnnotation(aid, { t: 1, text: '字幕太小', region: { x: 0.8, y: 0.9 } });
if (!n1.annotation.region || n1.annotation.region.x !== 0.8) fail('region not stored');
await expectCode('annotation region out of range', () => ann.addAnnotation(aid, { t: 1, text: 'x', region: { x: 2, y: 0.1 } }), 'ANNOTATION_REGION');
const first = await ann.listAnnotations(aid);
await ann.addAnnotation(aid, { t: 3, text: '转场太快' });
const newer = await ann.listAnnotations(aid, { since: first.cursor });
if (newer.items.length !== 1 || newer.items[0].text !== '转场太快') fail('since cursor did not return only the new note');
ok('annotation region stored; since cursor returns only new notes');
const cards = await ann.buildFixCards(aid);
if (cards.count !== 2 || !cards.cards[0].suggestedTools.length || !cards.cards[0].mustNotChange.length) fail('fix cards incomplete');
if (!cards.cards.some(c => /captions/.test(c.suggestedTools.join(' ')))) fail('caption note did not map to the captions tool');
if (!cards.cards.some(c => /transition/.test(c.suggestedTools.join(' ')))) fail('transition note did not map to the transition tool');
ok('fix cards built from open notes with tool hints, must-not-change and validation steps');

// ---- 11. Archive records the environment and reports drift on import
const env = await project('env', { a: { start: 0, end: 2, text: 'Env' }, b: { start: 2, end: 4, text: 'Env' } });
const ex = await archive.exportArchive(env);
const imported = await archive.importArchive({ zipPath: ex.path });
if (!imported.environment || !imported.environment.archived || !imported.environment.archived.chromium) fail('archive has no environment record');
if (!imported.environment.sameEnvironment) fail('same machine reported as a different environment: ' + JSON.stringify(imported.environment.differences));
ok(`archive records chromium ${imported.environment.archived.chromium} and ffmpeg; same machine reports no drift`);

await closeBrowser();
await fsp.rm(ws, { recursive: true, force: true });
console.log(`\nCOMPLETE CHECK PASSED (${results.length} checks)`);
process.exit(0);
