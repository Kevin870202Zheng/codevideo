#!/usr/bin/env node
// v0.10 exit check: notes pin to a time and its shot, do not create revisions, go
// stale when the project moves on, and resolve with a recorded outcome. Also checks
// the workbench HTTP routes. Runs in a throwaway workspace.
import os from 'node:os';
import path from 'node:path';
import fsp from 'node:fs/promises';

const ws = path.join(os.tmpdir(), 'codevideo-annotation-check-' + Date.now());
process.env.CODEVIDEO_WORKSPACE = ws;
const PORT = 4340;
process.env.CODEVIDEO_WORKBENCH_PORT = String(PORT);

const store = await import('../src/store.js');
const ann = await import('../src/annotations.js');
const { startWorkbench } = await import('../src/workbench.js');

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

const { projectId: id } = await store.createProject({ title: 'annotations', brief: 'x', duration: 4, fps: 12 });
const m = await store.getProject(id);
await store.saveSpec(id, { ...m.spec, duration: 4, shotOrder: ['a', 'b'], shots: { a: { start: 0, end: 2 }, b: { start: 2, end: 4 } } }, 'setup');
await store.nextRevision(id, 'setup');
const rev0 = (await store.getProject(id)).revision;

// ---- service layer
const first = await ann.addAnnotation(id, { t: 1.2, text: '字幕太小，第一镜', author: 'owner' });
if (first.annotation.shotId !== 'a') fail('note at 1.2s should sit in shot a, got ' + first.annotation.shotId);
const second = await ann.addAnnotation(id, { t: 3.5, text: '结尾停留太久' });
if (second.annotation.shotId !== 'b') fail('note at 3.5s should sit in shot b');
if ((await store.getProject(id)).revision !== rev0) fail('adding notes created a revision');
ok('notes pin to the right shot and do not create a revision');

await expectCode('note past the end', () => ann.addAnnotation(id, { t: 9, text: 'x' }), 'ANNOTATION_TIME');
await expectCode('empty note', () => ann.addAnnotation(id, { t: 1, text: '   ' }), 'ANNOTATION_TEXT');

// A note can target the picture, the sound, or both at the same frame.
const audioNote = await ann.addAnnotation(id, { t: 2.8, text: '这一帧的热水声太早', scope: 'audio' });
if (audioNote.annotation.scope !== 'audio' || audioNote.annotation.region !== null) fail('audio note scope/region wrong: ' + JSON.stringify(audioNote.annotation));
const bothNote = await ann.addAnnotation(id, { t: 3.1, text: '这里画面和声音都要改', scope: 'both', region: { x: 0.4, y: 0.6 } });
if (bothNote.annotation.scope !== 'both' || !bothNote.annotation.region) fail('both-scope note not stored');
await expectCode('invalid scope', () => ann.addAnnotation(id, { t: 1, text: 'x', scope: 'smell' }), 'ANNOTATION_SCOPE');
const cards = await ann.buildFixCards(id);
const ac = cards.cards.find(c => c.annotationId === audioNote.annotation.id);
const bc = cards.cards.find(c => c.annotationId === bothNote.annotation.id);
if (!ac || ac.scope !== 'audio' || ac.validate.some(v => v.includes('stills'))) fail('audio fixcard should not require stills: ' + JSON.stringify(ac));
if (!bc || bc.scope !== 'both' || !bc.validate.some(v => v.includes('stills')) || !bc.validate.some(v => v.includes('score'))) fail('both fixcard missing visual or audio validation');
ok('scope is stored and fix cards validate picture, sound or both accordingly');

// Open notes are editable/deletable; resolved notes are locked.
const edited = await ann.updateAnnotation(id, audioNote.annotation.id, { text: '热水声晚半拍', scope: 'both', region: { x: 0.3, y: 0.4 } });
if (edited.annotation.text !== '热水声晚半拍' || edited.annotation.scope !== 'both' || !edited.annotation.region) fail('update did not apply: ' + JSON.stringify(edited.annotation));
await ann.resolveAnnotation(id, bothNote.annotation.id, { status: 'resolved', resolution: 'done' });
await expectCode('edit resolved note', () => ann.updateAnnotation(id, bothNote.annotation.id, { text: 'x' }), 'ANNOTATION_LOCKED');
await expectCode('delete resolved note', () => ann.deleteAnnotation(id, bothNote.annotation.id), 'ANNOTATION_LOCKED');
const deleted = await ann.deleteAnnotation(id, audioNote.annotation.id);
if (!deleted.ok) fail('delete open note failed');
ok('open notes can be edited/deleted; resolved notes are locked');

let list = await ann.listAnnotations(id);
if (list.counts.open !== 2 || list.items.some(a => a.stale)) fail('list counts or staleness wrong: ' + JSON.stringify(list.counts));
ok('list shows two open notes, none stale');

// The project moves on; the notes should be flagged stale, not silently reattached.
await store.nextRevision(id, 'an edit');
list = await ann.listAnnotations(id);
if (!list.items.every(a => a.stale)) fail('notes written against an older revision were not flagged stale');
ok('notes from an older revision are flagged stale');

const resolved = await ann.resolveAnnotation(id, first.annotation.id, { status: 'resolved', resolution: '字幕字号加大到 6%' });
if (resolved.annotation.status !== 'resolved' || !resolved.annotation.resolution) fail('resolve did not record the outcome');
await expectCode('resolve unknown note', () => ann.resolveAnnotation(id, 'an_nope', {}), 'ANNOTATION_NOT_FOUND');
await expectCode('resolve back to open', () => ann.resolveAnnotation(id, second.annotation.id, { status: 'open' }), 'ANNOTATION_STATUS');
const after = await ann.listAnnotations(id, { status: 'resolved' });
if (after.items.length !== 2 || after.counts.open !== 1) fail('resolve bookkeeping wrong');
const decisions = await fsp.readFile(path.join(store.projectDir(id), 'history/decisions.md'), 'utf8');
if (!decisions.includes('[annotation@') || !decisions.includes('字幕太小')) fail('decisions.md did not record the note');
ok('resolve records the outcome; invalid transitions refused; decisions.md updated');

// ---- workbench HTTP routes
const server = await startWorkbench();
const base = `http://127.0.0.1:${PORT}/api/projects/${id}/annotations`;
try {
  const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const created = await post(base, { t: 2.5, text: '从 HTTP 添加', scope: 'visual' });
  const createdJson = await created.json();
  if (created.status !== 200 || createdJson.annotation?.shotId !== 'b') fail('POST annotations failed: ' + created.status);
  const bad = await post(base, { t: 99, text: 'x' });
  if (bad.status !== 400) fail('out-of-range note should be HTTP 400, got ' + bad.status);
  // Resolving is the agent's job (MCP feedback.resolve); the workbench has no route for it.
  const res = await post(`${base}/${createdJson.annotation.id}/resolve`, { status: 'wontfix' });
  if (res.status !== 404) fail('workbench must not resolve notes; got HTTP ' + res.status);
  // Edit and delete while the note is still open.
  const put = await fetch(`${base}/${createdJson.annotation.id}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'HTTP 改过的点评', scope: 'visual' })
  });
  const putJson = await put.json();
  if (put.status !== 200 || putJson.annotation?.text !== 'HTTP 改过的点评') fail('PUT annotation failed: ' + put.status);
  const del = await fetch(`${base}/${createdJson.annotation.id}`, { method: 'DELETE' });
  if (del.status !== 200) fail('DELETE annotation failed: ' + del.status);
  ok('workbench PUT/DELETE edit and remove open notes');
  const created2 = await post(base, { t: 1.8, text: '留给 agent 处理的点评' });
  await ann.resolveAnnotation(id, (await created2.json()).annotation.id, { status: 'wontfix', resolution: 'agent decided' });
  const got = await (await fetch(base)).json();
  if (got.items.length !== 4 || got.counts.wontfix !== 1) fail('GET annotations wrong: ' + JSON.stringify(got.counts));
  ok('workbench: create (200), out-of-range (400), resolve refused (404), edit/delete, list');
} finally {
  await new Promise(r => server.close(r));
}

await fsp.rm(ws, { recursive: true, force: true });
console.log(`\nANNOTATION CHECK PASSED (${results.length} checks)`);
process.exit(0);
