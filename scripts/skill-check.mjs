#!/usr/bin/env node
// First-layer check: unified skill store, seven kinds, lifecycle gates,
// recommendation, evidence, deprecation and skill packs. Throwaway workspace.
import os from 'node:os';
import path from 'node:path';

const ws = path.join(os.tmpdir(), 'codevideo-skill-check-' + Date.now());
process.env.CODEVIDEO_WORKSPACE = ws;
process.env.CODEVIDEO_SKIP_WORKBENCH = '1';

const sk = await import('../src/skills.js');
const store = await import('../src/store.js');
const { saveVerdict } = await import('../src/director.js');
const { createProject } = store;

const results = [];
const ok = label => { results.push(label); console.log('OK   ' + label); };
const fail = msg => { console.error('FAIL ' + msg); process.exit(1); };
async function expectCode(fn, code, label) {
  try { await fn(); fail(`${label}: expected ${code} but call succeeded`); }
  catch (e) { if (e.code !== code) fail(`${label}: expected ${code}, got ${e.code}: ${e.message}`); }
  ok(label);
}

const built = await sk.ensureSkillLibrary();
const kinds = ['method', 'workflow', 'style', 'template', 'audio', 'material', 'asset-production'];
if (built.skills.length < 28) fail('built-in skills missing: ' + built.skills.length);
ok(`built-in skills generated from the new library (${built.skills.length})`);
for (const k of kinds) {
  if (!(await sk.listSkills({ kind: k })).length) fail('no skills of kind ' + k);
}
ok('all seven kinds share one store');
if ((await sk.listSkills({ status: 'promoted' })).length < 28) fail('built-in skills are not promoted');
ok('built-in skills are promoted and immediately usable');

const recs = await sk.recommendSkills('开场钩子 三结构 配乐');
if (!recs.length || recs.some(r => r.status !== 'promoted')) fail('recommend returned non-promoted skills');
ok(`recommend only promotes (${recs.length} candidates)`);

const p = await createProject({ title: 'skill check', brief: 'lifecycle', duration: 2, fps: 12 });
const applied = await sk.applySkill(p.projectId, 'hook-3s', { hookText: 'Hello' });
if (applied.revision !== 'r001') fail('applySkill did not create a revision');
ok('skill.apply writes spec and creates a revision');

await expectCode(() => sk.createSkillDraft({ name: 'x', kind: 'method', intent: 'x', steps: [{ tool: 'x' }], provenance: 'x' }),
  'SKILL_INCOMPLETE', 'draft without measurable checks is rejected');

const bad = await sk.createSkillDraft({
  name: 'bad replay', kind: 'method', intent: 'fails on purpose',
  steps: [{ tool: 'skill.apply', methodId: 'sk_does_not_exist' }],
  checks: ['no error'], provenance: 'skill-check', license: 'MIT',
  fromProjectId: p.projectId, fromRevision: applied.revision
});
const badVerify = await sk.verifySkill(bad.skill.id);
if (badVerify.ok || badVerify.status !== 'draft') fail('failing replay should keep the draft: ' + JSON.stringify(badVerify.verification));
ok('failed replay keeps the skill in draft with recorded errors');
await expectCode(() => sk.promoteSkill({ id: bad.skill.id }), 'SKILL_NOT_VERIFIED', 'a failed draft cannot be promoted');

const draft = await sk.createSkillDraft({
  name: 'good replay', kind: 'method', intent: 'set a hook',
  inputs: {}, steps: [{ tool: 'skill.apply', methodId: 'hook-3s', args: { hookText: 'Replay' } }],
  checks: ['hook is set'], provenance: 'skill-check from a real project', license: 'MIT',
  fromProjectId: p.projectId, fromRevision: applied.revision
});
const goodVerify = await sk.verifySkill(draft.skill.id);
if (!goodVerify.ok || goodVerify.status !== 'verified') fail('good replay should verify: ' + JSON.stringify(goodVerify.verification));
ok(`replay verification passes (${goodVerify.verification.replayed} steps)`);
await expectCode(() => sk.promoteSkill({ id: draft.skill.id }), 'SKILL_NO_USAGE', 'promotion needs real business usage');

await sk.recordSkillUsage(draft.skill.id, p.projectId, applied.revision, 'pass');
await expectCode(() => sk.promoteSkill({ id: draft.skill.id, expectedRevision: 'r999' }), 'REVISION_CONFLICT', 'promotion honours expectedRevision');
const promoted = await sk.promoteSkill({ id: draft.skill.id, requestId: 'skill-check-promote' });
if (promoted.status !== 'promoted') fail('promotion failed: ' + JSON.stringify(promoted));
ok('verified skill with usage is promoted');
const replayed = await sk.promoteSkill({ id: draft.skill.id, requestId: 'skill-check-promote' });
if (replayed.replayed !== true || replayed.applied !== false) fail('requestId replay did not return cached result');
ok('requestId replay returns the stored promotion without a second write');

const listed = await sk.listSkills({ status: 'promoted' });
if (!listed.some(s => s.id === draft.skill.id)) fail('promoted skill missing from list');
ok('promoted skill becomes discoverable');

const deprecated = await sk.deprecateSkill({ id: draft.skill.id, reason: 'superseded' });
if (deprecated.status !== 'deprecated') fail('deprecation failed');
if ((await sk.listSkills()).some(s => s.id === draft.skill.id)) fail('deprecated skill still listed by default');
if ((await sk.recommendSkills('set a hook')).some(s => s.id === draft.skill.id)) fail('deprecated skill still recommended');
if ((await sk.readSkill(draft.skill.id)).status !== 'deprecated') fail('deprecated skill is not readable');
ok('deprecated skill is hidden from list/recommend but stays readable');

// Evidence mode: a methodology that cannot be replayed is validated against
// the finished project's own verify / QA / verdict and declared artefact hashes.
const ep = await createProject({ title: 'evidence', brief: 'evidence check', duration: 2, fps: 12 });
await store.writeProjectFile(ep.projectId, 'renders/r000/verify.json', JSON.stringify({ ok: true, checks: 3 }));
await store.saveQa(ep.projectId, 'r000', { ok: true, blocking: false, errors: [] });
await store.writeProjectFile(ep.projectId, 'artifacts/evidence.bin', 'proof');
const artefactHash = (await import('../src/util.js')).sha256(Buffer.from('proof'));
await saveVerdict(ep.projectId, 'r000', { verdict: 'one-more-pass', ship: true, allowOneMorePass: true });
const evDraft = await sk.createSkillDraft({
  name: 'evidence skill', kind: 'method', intent: 'validated by a finished film',
  steps: [{ tool: 'external.webgl.pipeline' }], checks: ['verify ok', 'qa clean'],
  provenance: 'from a finished film', license: 'MIT',
  evidenceMode: 'evidence',
  evidenceRef: { projectId: ep.projectId, revision: 'r000', allowOneMorePass: true },
  artifacts: [{ path: 'artifacts/evidence.bin', sha256: artefactHash }]
});
const ev = await sk.verifySkill(evDraft.skill.id);
if (!ev.ok || ev.verification.mode !== 'evidence') fail('evidence verification should pass: ' + JSON.stringify(ev.verification));
ok(`evidence verification passes (${ev.verification.artefactsChecked} artefact checked)`);
const badEv = await sk.createSkillDraft({
  name: 'bad evidence', kind: 'method', intent: 'hash mismatch',
  steps: [{ tool: 'external.webgl.pipeline' }], checks: ['hash match'],
  provenance: 'check', license: 'MIT', evidenceMode: 'evidence',
  evidenceRef: { projectId: ep.projectId, revision: 'r000' },
  artifacts: [{ path: 'artifacts/evidence.bin', sha256: 'deadbeef' }]
});
const badEvResult = await sk.verifySkill(badEv.skill.id);
if (badEvResult.ok) fail('mismatched artefact hash should fail evidence verification');
ok('a mismatched artefact hash fails evidence verification');

const pack = await sk.exportSkillPack({ name: 'skill-check-pack', skillIds: ['hook-3s', 'three-structures'] });
const check = await sk.checkSkillPack({ zipPath: pack.path });
if (!check.ok || !check.valid) fail('fresh skill pack should validate: ' + JSON.stringify(check.problems));
ok(`skill pack exports and validates (${pack.files} files)`);

console.log(`\nSKILL CHECK PASSED (${results.length} checks)`);
process.exit(0);
