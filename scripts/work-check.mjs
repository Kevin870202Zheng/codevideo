#!/usr/bin/env node
// Work/version layer check: create, fork, migration by title, work queries.
// Runs in a throwaway workspace.
import os from 'node:os';
import path from 'node:path';

const ws = path.join(os.tmpdir(), 'codevideo-work-check-' + Date.now());
process.env.CODEVIDEO_WORKSPACE = ws;
process.env.CODEVIDEO_SKIP_WORKBENCH = '1';

const store = await import('../src/store.js');
const works = await import('../src/works.js');
const results = [];
const ok = label => { results.push(label); console.log('OK   ' + label); };
const fail = msg => { console.error('FAIL ' + msg); process.exit(1); };

// Migration: three independent projects with the same title become one work.
const a = await store.createProject({ title: '同一部片子', brief: 'a', duration: 2, fps: 12 });
const b = await store.createProject({ title: '同一部片子', brief: 'b', duration: 2, fps: 12 });
const c = await store.createProject({ title: '另一部片子', brief: 'c', duration: 2, fps: 12 });
const migrated = await works.listWorks();
if (migrated.length !== 2) fail('expected two works after migration, got ' + migrated.length);
const film = migrated.find(w => w.title === '同一部片子');
if (!film || film.versionCount !== 2) fail('same-title projects were not grouped: ' + JSON.stringify(film));
for (const v of film.versions) {
  const p = await store.getProject(v.projectId);
  if (p.workId !== film.id || p.versionNo !== v.no) fail('workId/versionNo not written back to project');
}
ok(`same-title projects migrated into one work with ${film.versionCount} versions`);

// Queries
const byProject = await works.workOfProject(b.projectId);
if (!byProject || byProject.id !== film.id) fail('workOfProject failed');
if ((await works.readWork(film.id)).versionCount !== 2) fail('readWork failed');
ok('work queries resolve by id and by project');

// Tool-level create + fork keep the same work
const sk = await import('../src/skills.js');
void sk;
const p1 = await store.createProject({ title: '新作品', brief: 'n', duration: 2, fps: 12 });
const w1 = await works.attachProject({ projectId: p1.projectId, note: 'v1' });
const v2 = await works.createVersion({ projectId: p1.projectId, note: '改了结尾' });
if (v2.workId !== w1.id) fail('createVersion changed the work id');
const after = await works.listWorks();
const nw = after.find(w => w.id === w1.id);
if (!nw || nw.versionCount !== 2 || nw.versions[1].note !== '改了结尾') fail('new version was not recorded correctly');
if (nw.versions[1].projectId === p1.projectId) fail('new version reused the same project');
ok('project.fork-style createVersion produces v2 under the same work');

// Idempotency
const again = await works.listWorks();
if (again.length !== after.length) fail('listWorks is not idempotent');
ok('work store is idempotent');

console.log(`\nWORK CHECK PASSED (${results.length} checks)`);
process.exit(0);
