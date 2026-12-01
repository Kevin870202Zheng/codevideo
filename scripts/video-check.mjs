#!/usr/bin/env node
// v0.9 exit check: a video asset is registered with metadata, a reference clip is
// broken into shots at the right frames, and the breakdown never changes the spec.
// Runs in a throwaway workspace.
import os from 'node:os';
import path from 'node:path';
import fsp from 'node:fs/promises';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const ws = path.join(os.tmpdir(), 'codevideo-video-check-' + Date.now());
process.env.CODEVIDEO_WORKSPACE = ws;
process.env.CODEVIDEO_SKIP_WORKBENCH = '1';

const { config, findFfmpeg } = await import('../src/config.js');
const store = await import('../src/store.js');
const assets = await import('../src/library.js');
const { breakdownReference, shotsFromCuts } = await import('../src/video.js');

const results = [];
const ok = label => { results.push(label); console.log('OK   ' + label); };
const fail = msg => { console.error('FAIL ' + msg); process.exit(1); };
const FFMPEG = findFfmpeg();
const FRAME = 1 / 12;

// Reference clip: three flat colours, 2 s each, 12 fps. Red and green have almost
// the same luma, which is exactly what a luma-only detector misses.
const clip = path.join(ws, 'reference.mp4');
await fsp.mkdir(ws, { recursive: true });
execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:d=2', '-f', 'lavfi', '-i', 'color=c=green:s=320x180:d=2', '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:d=2', '-filter_complex', '[0][1][2]concat=n=3:v=1:a=0,format=yuv420p', '-r', '12', clip]);

const { projectId: id } = await store.createProject({ title: 'reference breakdown', brief: 'video check', duration: 6, fps: 12 });

// ---- 1. register with metadata
const reg = await assets.addAsset({ kind: 'video', projectId: id, filePath: clip, license: 'owned', author: 'test', source: 'generated in check' });
const media = reg.asset.media;
if (!media || media.width !== 320 || media.height !== 180 || !media.durationSec) fail('video metadata missing: ' + JSON.stringify(media));
ok(`video asset registered with metadata (${media.width}x${media.height}, ${media.fps?.toFixed(2)} fps, ${media.durationSec.toFixed(2)} s)`);
// Registration itself writes spec.assets; the read-only check starts after it.
const spec0 = JSON.stringify((await store.getProject(id)).spec);

// ---- 2. unreadable video is refused and leaves no file
const junk = Buffer.from('not a video at all, just text');
let refused = null;
try { await assets.addAsset({ kind: 'video', projectId: id, filename: 'junk.mp4', dataBase64: junk.toString('base64'), license: 'owned' }); }
catch (e) { refused = e; }
if (!refused || refused.code !== 'BAD_VIDEO') fail('unreadable video was not refused with BAD_VIDEO: ' + refused?.code);
const leftover = (await store.getProject(id)).dir;
const files = await fsp.readdir(path.join(leftover, 'assets', 'video')).catch(() => []);
if (files.some(f => f.includes('junk') || f.endsWith('.mp4') && files.length > 1)) fail('refused video left a file behind: ' + files.join(','));
ok('unreadable video refused with BAD_VIDEO and no file left behind');

// ---- 3. breakdown: cuts land on the right frames
const result = await breakdownReference(id, reg.asset, { threshold: 0.2 });
const cuts = result.cuts.map(c => c.t);
if (cuts.length !== 2) fail(`expected 2 hard cuts, got ${cuts.length}: ${JSON.stringify(result.cuts)}`);
// The concat'd clip's first frame of each new colour is frame 26 (2.167 s) and 50 (4.167 s).
if (Math.abs(cuts[0] - 2.1667) > FRAME * 1.01) fail('first cut off: ' + cuts[0]);
if (Math.abs(cuts[1] - 4.1667) > FRAME * 1.01) fail('second cut off: ' + cuts[1]);
ok(`cuts found at ${cuts.map(c => c.toFixed(3)).join(' s, ')} s (within one frame)`);

if (result.shots.length !== 3) fail('expected 3 shots, got ' + result.shots.length);
if (result.samples.length !== 3) fail('expected 3 sample frames, got ' + result.samples.length);
const sampleFile = path.join(leftover, result.samples[0].path);
if (!(await fsp.stat(sampleFile)).size) fail('sample frame is empty');
ok(`breakdown: ${result.shots.length} shots, ${result.samples.length} sample frames written to analysis/`);

// ---- 4. the breakdown is read-only
const spec1 = JSON.stringify((await store.getProject(id)).spec);
if (spec0 !== spec1) fail('breakdown changed spec.json');
ok('breakdown leaves spec.json unchanged');

// ---- 5. rescale to a target length keeps proportions and sums to the target
const scaled = await breakdownReference(id, reg.asset, { threshold: 0.2, targetDuration: 6 });
const last = scaled.proposal[scaled.proposal.length - 1].end;
if (Math.abs(last - 6) > 0.01) fail('rescaled proposal does not end at target: ' + last);
const k = 6 / result.shots[result.shots.length - 1].end;
const drift = scaled.proposal.map((p, i) => Math.abs(p.duration - result.shots[i].duration * k));
if (Math.max(...drift) > 0.01) fail('rescale changed proportions: ' + drift.join(','));
ok('target-duration proposal ends at 6.00 s with proportions kept');

// ---- 6. no cuts in a continuous clip: reported as a warning, not an error
const solid = path.join(ws, 'solid.mp4');
execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x336699:s=320x180:d=3', '-r', '12', '-pix_fmt', 'yuv420p', solid]);
const solidReg = await assets.addAsset({ kind: 'video', projectId: id, filePath: solid, license: 'owned' });
const solidRes = await breakdownReference(id, solidReg.asset, { threshold: 0.2 });
if (solidRes.cuts.length || !solidRes.warnings.some(w => /no cuts found/.test(w)) || solidRes.dissolves.length) fail('continuous clip should report no cuts with a warning');
ok('continuous clip: no cuts, reported as a warning');

// ---- 7. shotsFromCuts edge cases
const edge = shotsFromCuts([{ t: 0.01 }, { t: 3 }, { t: 6.5 }], 6);
if (edge.length !== 2 || edge[0].start !== 0 || edge[1].end !== 6) fail('edge cuts not handled: ' + JSON.stringify(edge));
ok('cuts at the very start or past the end are ignored');

await fsp.rm(ws, { recursive: true, force: true });
console.log(`\nVIDEO CHECK PASSED (${results.length} checks)`);
process.exit(0);
