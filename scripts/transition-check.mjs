#!/usr/bin/env node
// v0.9 exit check: transitions are configurable per shot, the default is byte-for-byte
// the old polygon wipe, every type draws something different, and invalid values
// are refused. Runs in a throwaway workspace.
import os from 'node:os';
import path from 'node:path';
import fsp from 'node:fs/promises';
import crypto from 'node:crypto';

const ws = path.join(os.tmpdir(), 'codevideo-transition-check-' + Date.now());
process.env.CODEVIDEO_WORKSPACE = ws;
process.env.CODEVIDEO_SKIP_WORKBENCH = '1';

const store = await import('../src/store.js');
const { compileScene } = await import('../src/compiler.js');
const { renderStills, closeBrowser } = await import('../src/renderer.js');
const { editTimeline } = await import('../src/timeline.js');

const results = [];
const ok = label => { results.push(label); console.log('OK   ' + label); };
const fail = msg => { console.error('FAIL ' + msg); process.exit(1); };
const sha = b64 => crypto.createHash('sha256').update(Buffer.from(b64, 'base64')).digest('hex').slice(0, 16);

const base = { duration: 4, fps: 12, aspect: '16:9', audio: { type: 'none' }, sceneMode: 'template', bpm: 96, shotOrder: ['a', 'b'] };
async function still(transition, t = 1.95) {
  const { projectId: id } = await store.createProject({ title: 'tr', brief: 't', duration: 4, fps: 12 });
  const m = await store.getProject(id);
  const a = { start: 0, end: 2, text: 'Shot A' };
  if (transition) a.transition = transition;
  const spec = { ...m.spec, ...base, shots: { a, b: { start: 2, end: 4, text: 'Shot B' } } };
  await store.saveSpec(id, spec, 'setup');
  await store.writeProjectFile(id, 'scene/index.html', compileScene(spec, { width: 1280, height: 720 }));
  const [img] = await renderStills(id, [t], { width: 640, height: 360, save: false });
  return { id, hash: sha(img.data) };
}

// ---- 1. default equals the explicit old behaviour (no visual change for existing projects)
const implicit = await still(null);
const explicit = await still({ type: 'polygon', duration: 0.18 });
if (implicit.hash !== explicit.hash) fail('default transition differs from explicit polygon 0.18');
ok('default transition is identical to the previous polygon wipe');

// ---- 2. each type draws something different in the transition window
const types = {
  polygon: { type: 'polygon', duration: 0.18 },
  dip: { type: 'dip', duration: 0.18 },
  'wipe-left': { type: 'wipe-left', duration: 0.18 },
  'wipe-right': { type: 'wipe-right', duration: 0.18 },
  cut: { type: 'cut', duration: 0.18 }
};
const hashes = {};
for (const [name, tr] of Object.entries(types)) hashes[name] = (await still(tr)).hash;
const distinct = new Set(Object.values(hashes)).size;
if (distinct !== Object.keys(types).length) fail('transition types are not all distinct: ' + JSON.stringify(hashes));
ok(`all ${distinct} transition types render distinct frames in the window`);

// ---- 3. duration controls where the transition starts (longer => it has begun earlier)
const short = await still({ type: 'dip', duration: 0.05 }, 1.7);
const long = await still({ type: 'dip', duration: 0.4 }, 1.7);
if (short.hash === long.hash) fail('transition duration has no effect at t=1.7s');
ok('transition duration changes where the transition begins');

// ---- 4. validation and timeline round-trip
const { projectId: tid } = await store.createProject({ title: 'tl', brief: 't', duration: 4, fps: 12 });
const tm = await store.getProject(tid);
await store.saveSpec(tid, { ...tm.spec, duration: 4, shotOrder: ['a', 'b'], shots: { a: { start: 0, end: 2 }, b: { start: 2, end: 4 } } }, 'setup');
await store.nextRevision(tid, 'setup');
let bad = null;
try { await editTimeline(tid, { edits: [{ shotId: 'a', transition: { type: 'swirl', duration: 0.2 } }] }); } catch (e) { bad = e; }
if (!bad || bad.code !== 'TIMELINE_INVALID') fail('unknown transition type was accepted');
bad = null;
try { await editTimeline(tid, { edits: [{ shotId: 'a', transition: { type: 'dip', duration: 0.9 } }] }); } catch (e) { bad = e; }
if (!bad || bad.code !== 'TIMELINE_INVALID') fail('out-of-range duration was accepted');
const r = await editTimeline(tid, { edits: [{ shotId: 'a', transition: { type: 'wipe-left', duration: 0.3 } }] });
const row = r.timeline.shots.find(s => s.id === 'a');
if (row.transition.type !== 'wipe-left' || row.transition.duration !== 0.3) fail('timeline did not store the transition: ' + JSON.stringify(row.transition));
const reset = await editTimeline(tid, { edits: [{ shotId: 'a', transition: null }] });
if (reset.timeline.shots.find(s => s.id === 'a').transition.type !== 'polygon') fail('null did not restore the default transition');
ok('invalid type and duration refused; timeline stores, reads and resets transitions');

await closeBrowser();
await fsp.rm(ws, { recursive: true, force: true });
console.log(`\nTRANSITION CHECK PASSED (${results.length} checks)`);
process.exit(0);
