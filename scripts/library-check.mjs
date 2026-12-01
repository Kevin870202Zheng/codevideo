#!/usr/bin/env node
// Second-layer check: taxonomy, curation gates, rights gate, code fragments,
// deterministic instantiation and usage-driven ranking. Throwaway workspace.
import os from 'node:os';
import path from 'node:path';

const ws = path.join(os.tmpdir(), 'codevideo-library-check-' + Date.now());
process.env.CODEVIDEO_WORKSPACE = ws;
process.env.CODEVIDEO_SKIP_WORKBENCH = '1';

const lib = await import('../src/library.js');
const store = await import('../src/store.js');
const { compileScene } = await import('../src/compiler.js');
const { renderStills } = await import('../src/renderer.js');

const results = [];
const ok = label => { results.push(label); console.log('OK   ' + label); };
const fail = msg => { console.error('FAIL ' + msg); process.exit(1); };
async function expectCode(fn, code, label) {
  try { await fn(); fail(`${label}: expected ${code} but call succeeded`); }
  catch (e) { if (e.code !== code) fail(`${label}: expected ${code}, got ${e.code}: ${e.message}`); }
  ok(label);
}

const p = await store.createProject({ title: 'library check', brief: 'assets', duration: 2, fps: 12 });
const meta = await store.getProject(p.projectId);
await store.writeProjectFile(p.projectId, 'scene/index.html', compileScene(meta.spec, { font: null, width: 640, height: 360 }));
await store.nextRevision(p.projectId, 'scene.build');

const FRAGMENT = 'function(ctx,t,W,H,p){ctx.fillStyle="rgba(255,0,0,"+(p.a||0.2)+")";ctx.fillRect(0,0,W*p.s,W);}';
let seq = 0;
async function addAsset(extra = {}) {
  return lib.addAsset({
    kind: 'image', filename: `frame-${++seq}.png`, name: 'warm b-roll', license: 'CC0',
    scope: 'workspace', dataBase64: Buffer.from('frame-' + seq).toString('base64'),
    purpose: ['b-roll', 'hook'], traits: { mood: ['warm'] },
    code: { format: 'scene-fragment-v1', entry: FRAGMENT, params: { a: 0.2, s: 0.5 } },
    ...extra
  });
}
const added = await addAsset();
const id = added.asset.id;
if (added.asset.taxonomy.quality !== 'draft') fail('new asset should be draft');
if (!added.asset.provenance || !added.asset.usage || !added.asset.revision) fail('asset record lacks new fields');
ok('asset is registered as draft with taxonomy, provenance, usage and revision');

const cls = await lib.classifyAsset({ filename: 'ambience.wav', name: 'coffee room ambience', kind: 'audio', license: 'CC0' });
if (!cls.purpose.includes('ambience')) fail('classify did not infer ambience: ' + JSON.stringify(cls));
ok('classify suggests purpose from name and kind');

const filtered = await lib.listAssets({ purpose: 'b-roll', quality: 'draft' });
if (!filtered.some(a => a.id === id)) fail('purpose/quality filter missed the asset');
ok('listAssets filters by purpose and quality');

const search = await lib.searchAssets({ query: 'warm', purpose: 'b-roll' });
if (!search.length || search[0].id !== id) fail('search ranking missed the asset');
ok(`search returns ranked matches (${search.length})`);

const analysis = await lib.analyzeAsset(id);
if (!analysis.code?.ok || !analysis.bindable) fail('analyze should find a valid fragment and a usable licence');
ok('analyze checks code contract and licence independently');

await expectCode(() => lib.curateAsset({ id, quality: 'curated' }), 'QUALITY_GATE', 'curated needs reuse or human review');
const verified = await lib.curateAsset({ id, quality: 'verified' });
if (verified.quality !== 'verified') fail('verification did not apply');
ok(`draft promoted to verified (record ${verified.revision})`);

const restricted = await addAsset({ license: 'all rights reserved', name: 'restricted asset' });
await expectCode(() => lib.curateAsset({ id: restricted.asset.id, quality: 'verified' }), 'RIGHTS_NOT_CONFIRMED', 'restricted licence cannot be curated for binding');
await expectCode(() => lib.bindAsset(p.projectId, restricted.asset.id, 'reference'), 'RIGHTS_NOT_CONFIRMED', 'restricted licence cannot be bound');
ok('licence gate is independent of quality and blocks binding');

const badFragment = await addAsset({ name: 'bad fragment', code: { entry: 'function(ctx){return Math.random();}' } });
await expectCode(() => lib.curateAsset({ id: badFragment.asset.id, quality: 'verified' }), 'FRAGMENT_INVALID', 'non-deterministic fragment is rejected');
ok('code contract is enforced before curation');

const inst = await lib.instantiateAsset({ assetId: id, projectId: p.projectId, args: { s: 0.25 } });
if (inst.revision === 'r001') fail('instantiate did not create a revision');
const withInst = await store.getProject(p.projectId);
if (!(withInst.spec.libraryAssets || []).some(b => b.id === id)) fail('spec lacks the library binding');
const html = await store.readProjectFile(p.projectId, 'scene/index.html');
if (!html.includes('__libraryFragments')) fail('scene does not contain the injected fragment');
ok(`code asset instantiated into the scene (${inst.revision})`);

const after = await lib.readAsset(id);
if (after.usage.count !== 1) fail('usage count was not written back: ' + after.usage.count);
ok('instantiation writes usage back to the asset record');

const curated = await lib.curateAsset({ id, quality: 'curated', humanReviewed: true });
if (curated.quality !== 'curated') fail('human review did not allow curated');
ok('human-reviewed verified asset can be curated');

const a = await renderStills(p.projectId, [1], { width: 320, height: 180, save: false });
const b = await renderStills(p.projectId, [1], { width: 320, height: 180, save: false });
const ha = JSON.stringify(a?.[0]?.data), hb = JSON.stringify(b?.[0]?.data);
if (!ha || ha !== hb) fail('instantiated fragment is not deterministic');
ok('same asset + same params renders identical frames');

// GLSL fragments get a WebGL2 runner instead of the Canvas overlay injection.
const GLSL = 'void main(){vec2 u=(gl_FragCoord.xy-0.5*uRes)/uRes.y;float a=exp(-abs(length(u)-0.3-uP.x*0.1)*30.0);fragColor=vec4(a*0.2,a*0.8,a,1.0);}';
const sh = await lib.addAsset({
  kind: 'shader', filename: 'ring.frag', name: 'GLSL ring', license: 'MIT',
  scope: 'workspace', dataBase64: Buffer.from(GLSL).toString('base64'),
  purpose: ['shader'], traits: { format: 'glsl-fragment-v1' },
  code: { format: 'glsl-fragment-v1', entry: GLSL, params: { x: 1 } }
});
const glslCheck = lib.checkCodeFragment(sh.asset.code);
if (!glslCheck.ok) fail('valid GLSL fragment rejected: ' + JSON.stringify(glslCheck.violations));
const badGlsl = lib.checkGlslFragment('#version 300 es\nvoid main(){gl_FragColor=vec4(1.0);}');
if (badGlsl.ok) fail('GLSL with its own #version should be rejected');
ok('GLSL format is validated (and #version conflicts are rejected)');
await lib.curateAsset({ id: sh.asset.id, quality: 'verified' });
const gi = await lib.instantiateAsset({ assetId: sh.asset.id, projectId: p.projectId, args: { x: 2 } });
if (gi.format !== 'glsl-fragment-v1') fail('GLSL instantiate returned wrong format');
const ghtml = await store.readProjectFile(p.projectId, 'scene/index.html');
if (!ghtml.includes('uTime') || !ghtml.includes('fragColor')) fail('WebGL2 runner was not generated');
const gstills = await renderStills(p.projectId, [0.5], { width: 320, height: 180, save: false });
if (!gstills?.length) fail('GLSL scene did not render');
const ga = await lib.readAsset(sh.asset.id);
if (ga.usage.count !== 1) fail('GLSL usage was not recorded');
ok('GLSL fragment instantiates into a renderable WebGL2 scene and records usage');

await expectCode(() => lib.instantiateAsset({ assetId: id, projectId: p.projectId, expectedRevision: 'r999' }), 'REVISION_CONFLICT', 'instantiate honours expectedRevision');
const replayed = await lib.instantiateAsset({ assetId: id, projectId: p.projectId, requestId: 'library-check-inst' });
const replayed2 = await lib.instantiateAsset({ assetId: id, projectId: p.projectId, requestId: 'library-check-inst' });
if (replayed2.replayed !== true || replayed2.applied !== false) fail('requestId replay did not dedupe instantiation');
ok('record/project writes honour expectedRevision and requestId');

console.log(`\nLIBRARY CHECK PASSED (${results.length} checks)`);
process.exit(0);
