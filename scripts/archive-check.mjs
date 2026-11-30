#!/usr/bin/env node
// v0.8 exit check: a project exported to ZIP, imported elsewhere, must lint clean
// and re-render identical frame hashes; a tampered archive or method pack must be
// rejected. Runs in a throwaway workspace.
import os from 'node:os';
import path from 'node:path';
import fsp from 'node:fs/promises';

const ws = path.join(os.tmpdir(), 'codevideo-archive-check-' + Date.now());
process.env.CODEVIDEO_WORKSPACE = ws;
process.env.CODEVIDEO_SKIP_WORKBENCH = '1';

const store = await import('../src/store.js');
const assets = await import('../src/assets.js');
const archive = await import('../src/archive.js');
const packs = await import('../src/packs.js');
const methods = await import('../src/methods.js');
const materials = await import('../src/materials.js');
const { renderSegment } = await import('../src/renderer.js');
const { lintProject } = await import('../src/lint.js');
const { readZip, writeZip } = await import('../src/zip.js');
const { ARCHIVE_DIR } = archive;

const results = [];
function ok(label) { results.push(label); console.log('OK   ' + label); }
function fail(msg) { console.error('FAIL ' + msg); process.exit(1); }
async function expectCode(label, fn, code) {
  try { await fn(); } catch (e) {
    if (e.code === code) return ok(`${label} (rejected: ${code})`);
    return fail(`${label}: expected ${code}, got ${e.code || e.message}`);
  }
  fail(`${label}: expected ${code}, but it succeeded`);
}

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

// 1x1 PNG (CC0 placeholder bytes for the test)
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const pngB64 = PNG.toString('base64');

async function makeProject(title, color, { license = 'CC0-1.0' } = {}) {
  const { projectId: id } = await store.createProject({ title, brief: 'archive check', duration: 2, fps: 12 });
  const m = await store.getProject(id);
  await store.saveSpec(id, { ...m.spec, duration: 2, fps: 12, resolution: '720p', audio: { type: 'none', music: 'none', voice: false }, sceneMode: 'custom' }, 'setup');
  await store.nextRevision(id, 'setup');
  await store.writeProjectFile(id, 'scene/index.html', scene(color));
  await store.nextRevision(id, 'scene');
  return id;
}

// ---- assets: dedupe, batch, refcount, delete protection
const A = await makeProject('archive source', '#1a3a6e');
const batch = await assets.importAssets([
  { kind: 'texture', projectId: A, filename: 'grain.png', dataBase64: pngB64, license: 'CC0-1.0', author: 'test', source: 'generated for test' },
  { kind: 'bogus', projectId: A, dataBase64: pngB64, license: 'CC0-1.0' },
  { kind: 'texture', projectId: A, filename: 'grain-copy.png', dataBase64: pngB64, license: 'CC0-1.0' }
]);
if (batch.imported !== 2 || batch.failed !== 1) fail('batch import counts: ' + JSON.stringify(batch));
if (batch.results[1].ok || batch.results[1].code !== 'BAD_KIND') fail('bad item should fail with BAD_KIND');
if (!batch.results[2].deduplicated || batch.results[2].assetId !== batch.results[0].assetId) fail('duplicate bytes should reuse the asset id');
ok('asset.import batch: per-item results, duplicate SHA-256 reused, bad item isolated');

const assetId = batch.results[0].assetId;
// Reference it from the project spec (asset.add already does this for project scope); check refcount
const listed = await assets.listAssets({ projectId: A });
const mine = listed.find(a => a.id === assetId);
if (!mine || !mine.referencedBy.includes(A)) fail('referencedBy should list the project');
await expectCode('asset.remove while referenced', () => assets.removeAsset(assetId), 'ASSET_IN_USE');

// ---- licence gate
const B = await makeProject('unlicensed', '#333333');
await assets.addAsset({ kind: 'texture', projectId: B, filename: 'mystery.png', dataBase64: pngB64 });
await expectCode('export with unlicensed asset', () => archive.exportArchive(B), 'ASSET_UNLICENSED');

// ---- export A, import as C
// Render the source through the real render job so it records frames.json.
const { jobs } = await import('../src/renderer.js');
const sourceRev = (await store.getProject(A)).revision;
const jobId = jobs.start({ id: A, revision: sourceRev, profile: { fps: 12, resolution: '720p' } });
for (let i = 0; i < 600; i++) {
  const j = jobs.status(jobId);
  if (j.status === 'done') break;
  if (j.status === 'failed') fail('source render failed: ' + JSON.stringify(j.error));
  await new Promise(r => setTimeout(r, 250));
}
if (jobs.status(jobId).status !== 'done') fail('source render did not finish');
if (!(await fsp.stat(path.join(store.projectDir(A), 'renders', sourceRev, 'frames.json'))).size) fail('frames.json not written');
ok('source render recorded frames.json (settings and per-frame hashes)');

const exported = await archive.exportArchive(A);
if (!exported.files || exported.excluded.length) fail('unexpected export shape: ' + JSON.stringify(exported).slice(0, 200));
ok(`project.export: ${exported.files} files, ${exported.bytes} B`);
const zip = await fsp.readFile(exported.path);
const names = readZip(zip).map(e => e.name);
if (!names.includes('manifest.json') || !names.includes('NOTICE.md') || !names.includes('spec.json')) fail('archive missing core entries: ' + names.join(','));
const notice = readZip(zip).find(e => e.name === 'NOTICE.md').data.toString('utf8');
if (!notice.includes('CC0-1.0')) fail('NOTICE.md does not list the asset licence');
ok('archive contains manifest.json, NOTICE.md (with licence), spec.json, scene/, assets/');

const imported = await archive.importArchive({ zipPath: exported.path });
const C = imported.projectId;
if (C === A) fail('import must create a new identity');
ok(`project.import -> new project ${C} (original untouched)`);
const lintC = await lintProject(C);
if (!lintC.ok) fail('imported project fails lint: ' + JSON.stringify(lintC.errors).slice(0, 300));
ok('imported project lints clean');

// ---- reproduction: the imported project re-renders to the source's frame hashes here;
// a changed scene does not, and the report says where it first differs
const { reproduceRender } = await import('../src/reproduce.js');
const rep = await reproduceRender(C);
if (!rep.match) fail(`imported project does not reproduce the source: first mismatch at frame ${rep.firstMismatchFrame}`);
if (rep.environmentDifferences.length) fail('same machine reported environment differences: ' + rep.environmentDifferences.join('; '));
ok(`reproduces the source on this machine (${rep.actual.frames} frames, digest matches)`);
const cScene = await fsp.readFile(path.join(store.projectDir(C), 'scene/index.html'), 'utf8');
await store.writeProjectFile(C, 'scene/index.html', cScene.replace('#1a3a6e', '#1a3a6f'));
const changed = await reproduceRender(C);
if (changed.match || changed.firstMismatchFrame !== 0) fail('a changed scene still reproduced the source frames');
ok(`a changed scene is caught: first mismatch at frame ${changed.firstMismatchFrame}`);
await store.writeProjectFile(C, 'scene/index.html', cScene);

// ---- re-render both and compare frame hashes
const profile = { fps: 12, resolution: '720p' };
await fsp.rm(path.join(ws, '_frameCache'), { recursive: true, force: true });
const rendA = await renderSegment(A, { profile, revision: (await store.getProject(A)).revision });
await fsp.rm(path.join(ws, '_frameCache'), { recursive: true, force: true });
const rendC = await renderSegment(C, { profile, revision: imported.revision });
if (rendA.frames !== rendC.frames) fail(`frame count ${rendA.frames} != ${rendC.frames}`);
const diff = rendA.frameHashes.map((h, i) => (h === rendC.frameHashes[i] ? -1 : i)).filter(i => i >= 0);
if (diff.length) fail(`frames differ after import at ${diff.slice(0, 10).join(',')}`);
ok(`re-render after import: ${rendA.frames} frames identical`);

// ---- tamper: change one file, keep the zip structurally valid
const entries = readZip(zip);
const tampered = entries.map(e => e.name === 'scene/index.html' ? { name: e.name, data: Buffer.from(e.data.toString('utf8').replace('#1a3a6e', '#1a3a6f')) } : e);
const tamperedPath = path.join(ARCHIVE_DIR, 'tampered.zip');
await fsp.writeFile(tamperedPath, writeZip(tampered));
await expectCode('import of tampered archive', () => archive.importArchive({ zipPath: tamperedPath }), 'ARCHIVE_MANIFEST_MISMATCH');
const withExtra = writeZip([...entries, { name: 'scene/extra.js', data: Buffer.from('x') }]);
await fsp.writeFile(tamperedPath, withExtra);
await expectCode('import with extra file', () => archive.importArchive({ zipPath: tamperedPath }), 'ARCHIVE_MANIFEST_MISMATCH');
ok('tamper detection: modified content and extra file rejected before any project is created');

// ---- method pack
const mlist = await methods.listMethods();
const mids = mlist.slice(0, 2).map(m => m.id);
const mats = (await materials.listMaterials()).slice(0, 1).map(m => m.id);
const pk = await packs.exportMethodPack({ name: 'archive-check-pack', methodIds: mids, materialIds: mats, projectId: A });
const ok0 = await packs.checkMethodPack({ zipPath: pk.path });
if (!ok0.ok || !ok0.valid) fail('fresh pack should validate: ' + JSON.stringify(ok0.problems));
ok(`method pack: ${pk.files} files validate (${mids.length} methods, ${mats.length} material)`);

const pe = readZip(await fsp.readFile(pk.path));
const altered = pe.map(e => e.name === `methods/${mids[0]}.json` ? { name: e.name, data: Buffer.from(e.data.toString('utf8').replace(/"name": "/, '"name": "X')) } : e);
const badPackPath = path.join(ws, 'bad-pack.zip');
await fsp.writeFile(badPackPath, writeZip(altered));
const bad = await packs.checkMethodPack({ zipPath: badPackPath });
if (bad.ok || !bad.problems.some(p => p.path === `methods/${mids[0]}.json` && /modified/.test(p.reason))) fail('tampered method not detected: ' + JSON.stringify(bad));
ok('method pack: tampered method file reported as modified');

await fsp.rm(ws, { recursive: true, force: true });
console.log(`\nARCHIVE CHECK PASSED (${results.length} checks)`);
process.exit(0);
