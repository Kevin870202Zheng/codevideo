#!/usr/bin/env node
// v0.10 exit check: a bound voice track is heard at its offset in the rendered
// audio, timed captions appear only inside their cues, and bad timing or licences
// are refused. Runs in a throwaway workspace.
import os from 'node:os';
import path from 'node:path';
import fsp from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

const ws = path.join(os.tmpdir(), 'codevideo-voice-check-' + Date.now());
process.env.CODEVIDEO_WORKSPACE = ws;
process.env.CODEVIDEO_SKIP_WORKBENCH = '1';

const { findFfmpeg } = await import('../src/config.js');
const store = await import('../src/store.js');
const assets = await import('../src/library.js');
const { compileScene } = await import('../src/compiler.js');
const { parseSrt, validateCues, setCaptions } = await import('../src/captions.js');
const { renderStills, renderSegment, closeBrowser } = await import('../src/renderer.js');
const crypto = await import('node:crypto');

const FFMPEG = findFfmpeg();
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
const sha = b64 => crypto.createHash('sha256').update(Buffer.from(b64, 'base64')).digest('hex');

// ---- 1. SRT parsing and validation
const srt = `1
00:00:01,000 --> 00:00:02,000
压缩机开始升温

2
00:00:02,500 --> 00:00:03,800
热量被搬运到室内`;
const cues = parseSrt(srt);
if (cues.length !== 2 || cues[0].t0 !== 1 || cues[1].t1 !== 3.8) fail('SRT times parsed wrong: ' + JSON.stringify(cues));
ok('SRT parsed into timed cues');
let overlapErr = null;
try { validateCues([{ t0: 1, t1: 3, text: 'a' }, { t0: 2, t1: 4, text: 'b' }], 5); } catch (e) { overlapErr = e; }
if (!overlapErr || overlapErr.code !== 'CAPTION_INVALID') fail('overlapping cues were accepted');
ok('overlapping cues refused');

const { projectId: id } = await store.createProject({ title: 'voice and captions', brief: 'v', duration: 4, fps: 12 });
const m = await store.getProject(id);
await store.saveSpec(id, {
  ...m.spec, duration: 4, fps: 12, aspect: '16:9', audio: { type: 'none' }, sceneMode: 'template', bpm: 96,
  shotOrder: ['a', 'b'], shots: { a: { start: 0, end: 2, text: 'Alpha' }, b: { start: 2, end: 4, text: 'Bravo' } }
}, 'setup');
await store.nextRevision(id, 'setup');
await expectCode('cue past the video end', () => setCaptions(id, { cues: [{ t0: 3, t1: 6, text: 'too long' }] }), 'CAPTION_INVALID');
const set = await setCaptions(id, { srt });
if (set.count !== 2 || set.revision === (await store.getProject(id)).revision + 1) fail('captions did not write one revision');
ok(`captions written as one revision (${set.count} cues)`);

// ---- 2. captions are drawn only inside their cue (1.5 s inside cue 1; 2.2 s between cues)
async function compileAndSave() {
  const cur = await store.getProject(id);
  await store.writeProjectFile(id, 'scene/index.html', compileScene(cur.spec, { width: 1920, height: 1080 }));
}
await compileAndSave();
const [inCue] = await renderStills(id, [1.5], { width: 640, height: 360, save: false });
const [outCue] = await renderStills(id, [2.2], { width: 640, height: 360, save: false });
await setCaptions(id, { clear: true });
await compileAndSave();
const [noCapsIn] = await renderStills(id, [1.5], { width: 640, height: 360, save: false });
const [noCapsOut] = await renderStills(id, [2.2], { width: 640, height: 360, save: false });
if (sha(inCue.data) === sha(noCapsIn.data)) fail('caption not visible inside its cue');
if (sha(outCue.data) !== sha(noCapsOut.data)) fail('caption visible outside its cue');
ok('caption shows inside its cue and not outside it');

// ---- 3. voice track is heard at its offset
await setCaptions(id, { srt });
await compileAndSave();
const tone = path.join(ws, 'voice.wav');
execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2:sample_rate=44100', '-af', 'volume=4', tone]);
const reg = await assets.addAsset({ kind: 'audio', projectId: id, filePath: tone, license: 'owned', author: 'test', source: 'generated sine' });
await assets.bindAsset(id, reg.asset.id, 'voice', { offsetSec: 1 });
const voiced = (await store.getProject(id)).spec.voice;
if (!voiced || voiced.offsetSec !== 1 || Math.abs(voiced.durationSec - 2) > 0.1) fail('voice not recorded: ' + JSON.stringify(voiced));
ok('voice bound at 1.0 s (2.0 s long)');

const seg = await renderSegment(id, { profile: { fps: 12, resolution: '720p' } });
const pcm = execFileSync(FFMPEG, ['-v', 'error', '-i', seg.path, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1'], { maxBuffer: 64 * 1024 * 1024 });
const samples = new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.length / 2));
const dbfs = (a, b) => {
  const from = Math.floor(a * 8000), to = Math.min(samples.length, Math.floor(b * 8000));
  let s = 0;
  for (let i = from; i < to; i++) s += samples[i] * samples[i];
  const rms = Math.sqrt(s / Math.max(1, to - from)) / 32768;
  return rms > 0 ? 20 * Math.log10(rms) : -120;
};
const audioSeconds = samples.length / 8000;
if (audioSeconds < 3.9) fail(`rendered audio is ${audioSeconds.toFixed(2)} s; the video is 4 s`);
const before = dbfs(0.05, 0.85), during = dbfs(1.2, 2.8);
if (before > -45) fail(`audio before the voice is not silent: ${before.toFixed(1)} dBFS`);
if (during < -25) fail(`voice not audible during its window: ${during.toFixed(1)} dBFS`);
ok(`voice audible at its offset (${before.toFixed(0)} dBFS before, ${during.toFixed(0)} dBFS during)`);

// ---- 4. refusals
await expectCode('voice running past the video end', () => assets.bindAsset(id, reg.asset.id, 'voice', { offsetSec: 3.5 }), 'BAD_BINDING');
// Different bytes on purpose: identical bytes would be deduplicated to the licensed asset.
const otherTone = path.join(ws, 'other.wav');
execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=660:duration=1:sample_rate=44100', otherTone]);
const unlicensed = await assets.addAsset({ kind: 'audio', projectId: id, filePath: otherTone });
if (unlicensed.deduplicated) fail('test asset was deduplicated; use different bytes');
let rights = null;
try { await assets.bindAsset(id, unlicensed.asset.id, 'voice', { offsetSec: 0 }); } catch (e) { rights = e; }
if (!rights || rights.code !== 'RIGHTS_NOT_CONFIRMED') fail('unlicensed voice was not refused: ' + rights?.code);
ok('unlicensed voice refused (RIGHTS_NOT_CONFIRMED)');

await closeBrowser();
await fsp.rm(ws, { recursive: true, force: true });
console.log(`\nVOICE CHECK PASSED (${results.length} checks)`);
process.exit(0);
