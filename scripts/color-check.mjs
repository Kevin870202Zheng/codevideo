#!/usr/bin/env node
// v0.11 exit check: saturated colours survive the RGB -> video conversion. A solid
// colour frame must decode back to the same RGB whether the player trusts the colour
// tags or assumes BT.709 for an untagged file. Runs in a throwaway workspace.
import os from 'node:os';
import path from 'node:path';
import fsp from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

const ws = path.join(os.tmpdir(), 'codevideo-color-check-' + Date.now());
process.env.CODEVIDEO_WORKSPACE = ws;
process.env.CODEVIDEO_SKIP_WORKBENCH = '1';

const { findFfmpeg } = await import('../src/config.js');
const store = await import('../src/store.js');
const { renderSegment, closeBrowser } = await import('../src/renderer.js');

const FFMPEG = findFfmpeg();
const results = [];
const ok = label => { results.push(label); console.log('OK   ' + label); };
const fail = msg => { console.error('FAIL ' + msg); process.exit(1); };
const TOL = 3;

const colours = { green: [0, 255, 0], red: [255, 0, 0], amber: [255, 204, 0] };
for (const [name, [r, g, b]] of Object.entries(colours)) {
  const { projectId: id } = await store.createProject({ title: `colour ${name}`, brief: 'c', duration: 2, fps: 12 });
  const m = await store.getProject(id);
  await store.saveSpec(id, { ...m.spec, duration: 2, fps: 12, sceneMode: 'custom', audio: { type: 'none' }, shotOrder: ['a'], shots: { a: { start: 0, end: 2 } } }, 'setup');
  await store.nextRevision(id, 'setup');
  const html = `<!doctype html><html><body style="margin:0"><canvas id="c" width="1280" height="720"></canvas><script>
window.__ready = true;
window.renderAt = function () { const c = document.getElementById('c').getContext('2d'); c.fillStyle = 'rgb(${r},${g},${b})'; c.fillRect(0, 0, 1280, 720); };
<\/script></body></html>`;
  await store.writeProjectFile(id, 'scene/index.html', html);
  await store.nextRevision(id, 'scene');
  const seg = await renderSegment(id, { profile: { fps: 12, resolution: '720p' } });

  const read = (matrix) => {
    const args = ['-v', 'error', '-i', seg.path, '-frames:v', '1'];
    if (matrix) args.push('-vf', `scale=in_color_matrix=${matrix}:in_range=tv:out_range=pc`);
    args.push('-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1');
    const out = execFileSync(FFMPEG, args, { maxBuffer: 16 * 1024 * 1024 });
    return [out[0], out[1], out[2]];
  };
  const tagged = read(null), assumed709 = read('bt709');
  const off = (c) => Math.max(...c.map((v, i) => Math.abs(v - [r, g, b][i])));
  if (off(tagged) > TOL) fail(`${name}: tagged read ${tagged} differs from ${[r, g, b]} by ${off(tagged)}`);
  if (off(assumed709) > TOL) fail(`${name}: read as BT.709 ${assumed709} differs from ${[r, g, b]} by ${off(assumed709)}`);
  ok(`${name} ${[r, g, b]}: tagged ${tagged}, read as BT.709 ${assumed709} (tolerance ${TOL})`);
}

await closeBrowser();
await fsp.rm(ws, { recursive: true, force: true });
console.log(`\nCOLOUR CHECK PASSED (${results.length} checks)`);
process.exit(0);
