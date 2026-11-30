#!/usr/bin/env node
// v0.6 exit check: restoring a historical revision and re-rendering it must
// reproduce the same per-frame hashes. Runs in a throwaway workspace.
import os from 'node:os';
import path from 'node:path';
import fsp from 'node:fs/promises';

const ws = path.join(os.tmpdir(), 'codevideo-restore-check-' + Date.now());
process.env.CODEVIDEO_WORKSPACE = ws;
process.env.CODEVIDEO_SKIP_WORKBENCH = '1';

const { createProject, getProject, saveSpec, nextRevision, writeProjectFile } = await import('../src/store.js');
const { renderSegment } = await import('../src/renderer.js');
const { restoreVersion, listVersions } = await import('../src/versions.js');

function scene(color) {
  return `<!doctype html><html><body style="margin:0;background:#000"><canvas id="c" width="1280" height="720"></canvas><script>
window.__ready = true;
window.renderAt = function (t) {
  const c = document.getElementById('c').getContext('2d');
  c.fillStyle = '${color}';
  c.fillRect(0, 0, 1280, 720);
  c.fillStyle = '#fff';
  c.fillRect(Math.round(t * 400) % 1200, 300, 80, 120);
};
<\/script></body></html>`;
}

function fail(msg) {
  console.error('FAIL', msg);
  process.exit(1);
}

const { projectId: id } = await createProject({ title: 'restore determinism', brief: 'check', duration: 1, fps: 12 });
const meta = await getProject(id);
await saveSpec(id, { ...meta.spec, audio: { type: 'none', music: 'none', voice: false } }, 'check setup');

await writeProjectFile(id, 'scene/index.html', scene('#1a3a6e'));
const r1 = await nextRevision(id, 'scene A');
const a = await renderSegment(id, { profile: { fps: 12, resolution: '720p' }, revision: r1 });
console.log(`rendered ${r1}: ${a.frames} frames`);

await writeProjectFile(id, 'scene/index.html', scene('#7a1f1f'));
const r2 = await nextRevision(id, 'scene B');
console.log(`changed to ${r2} (different background)`);
const control = await renderSegment(id, { profile: { fps: 12, resolution: '720p' }, revision: r2 });
if (control.frameHashes.some((h, i) => h === a.frameHashes[i])) fail('control: changed scene produced an identical frame; comparison is not sensitive');
console.log('control: changed scene differs from r001 on every frame');

const restored = await restoreVersion(id, r1, { note: 'check restore' });
console.log(`restored ${r1} as ${restored.revision}`);

const versions = await listVersions(id);
if (versions.missing.length) fail(`unrestorable snapshots: ${versions.missing.join(',')}`);

// Frames are cached by scene fingerprint; without this the second render would
// just replay cached bytes and the comparison would prove nothing.
await fsp.rm(path.join(ws, '_frameCache'), { recursive: true, force: true });
const b = await renderSegment(id, { profile: { fps: 12, resolution: '720p' }, revision: restored.revision });
console.log(`re-rendered ${restored.revision}: ${b.frames} frames`);

if (a.frames !== b.frames) fail(`frame count ${a.frames} != ${b.frames}`);
const diff = a.frameHashes.map((h, i) => (h === b.frameHashes[i] ? -1 : i)).filter(i => i >= 0);
if (diff.length) fail(`frames differ at indexes ${diff.slice(0, 10).join(',')}`);

const distinct = new Set(a.frameHashes).size;
if (distinct < 2) fail('scene produced identical frames; check is meaningless');

console.log(`OK   ${a.frames} frames identical after restore (${distinct} distinct frames)`);
await fsp.rm(ws, { recursive: true, force: true });
process.exit(0);
