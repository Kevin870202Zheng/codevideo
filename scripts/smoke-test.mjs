import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const ws = path.join(os.tmpdir(), 'codevideo-smoke-' + Date.now());
const port = 4319;
const transport = new StdioClientTransport({
  command: process.execPath,
  args: ['src/index.js'],
  cwd: process.cwd(),
  env: { ...process.env, CODEVIDEO_WORKSPACE: ws, CODEVIDEO_WORKBENCH_PORT: String(port) }
});
const client = new Client({ name: 'codevideo-smoke', version: '0.1.0' });
// A failed run must not leave the spawned server (and its workbench port) behind.
process.on('exit', () => { try { transport._process?.kill(); } catch { /* already gone */ } });
await client.connect(transport);

const results = [];
async function raw(name, args = {}) {
  const r = await client.callTool({ name, arguments: args });
  const text = (r.content || []).find(c => c.type === 'text')?.text || '';
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  return { r, data, text };
}

async function call(label, args = {}, tool = label) {
  const { r, data, text } = await raw(tool, args);
  const images = (r.content || []).filter(c => c.type === 'image').length;
  results.push({ name: label, ok: !r.isError, images, code: data.code, stage: data.stage });
  console.log(`${r.isError ? 'FAIL' : 'OK  '} ${label}${images ? ` (${images} images)` : ''}${r.isError ? ' :: ' + text.slice(0, 400) : ''}`);
  if (r.isError) throw new Error(`${label}: ${text.slice(0, 500)}`);
  return data;
}

async function expectError(label, args, code, tool = label) {
  const { r, data } = await raw(tool, args);
  if (!r.isError || data.code !== code) {
    throw new Error(`${label}: expected ${code}, got ${r.isError ? data.code : 'success'}`);
  }
  console.log(`OK   ${label} (rejected with ${code})`);
  return data;
}

async function health() {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/api/health`); if (r.ok) return; } catch { /* wait */ }
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error('workbench did not start');
}

const listed = await client.listTools();
if (listed.tools.length > 25) throw new Error(`tool surface grew to ${listed.tools.length}; v0.5 caps it at 25`);
console.log(`OK   tools/list (${listed.tools.length} domain tools: ${listed.tools.map(t => t.name).join(' ')})`);
results.push({ name: 'tools/list', ok: true, tools: listed.tools.length });

const project = await call('project.create', { action: 'create', title: '热泵原理 30 秒', brief: '用中国风水墨讲清楚热泵如何搬运热量。三段：吸热、压缩、放热。', duration: 4, fps: 12, aspect: '16:9', resolution: '720p' }, 'project');
const id = project.projectId;
await call('project.get', { action: 'get', projectId: id }, 'project');
await call('project.get (legacy alias)', { projectId: id }, 'project.get');
await call('style.recommend', { action: 'recommend', brief: '水墨 国风 科普', topK: 3 }, 'style');
await call('style.read', { action: 'read', styleId: 'Z1' }, 'style');
await call('plan.storyboard', { action: 'storyboard', projectId: id, brief: '用中国风水墨讲清楚热泵如何搬运热量。三段：吸热、压缩、放热。' }, 'plan');
await call('scene.build', { action: 'build', projectId: id, mode: 'template' }, 'scene');
await call('scene.validate', { action: 'validate', projectId: id }, 'scene');
await call('preview.stills', { action: 'stills', projectId: id, times: [0.5, 2, 3.5] }, 'preview');
await call('spec.set', { action: 'set', projectId: id, path: 'shots.s02.caption', value: '压缩升温' }, 'spec');
await call('scene.patch', { action: 'patch', projectId: id, target: { shotId: 's02', elementId: 'scene' }, op: 'replace', content: 'core(SHOTS[1],p,t);transition(SHOTS[1],p,SHOTS[2]);' }, 'scene');
await call('render.estimate', { action: 'estimate', projectId: id }, 'render');

const before = await call('project.get', { action: 'get', projectId: id }, 'project');
await expectError('spec.set stale expectedRevision', {
  action: 'set', projectId: id, path: 'bpm', value: 90, expectedRevision: 'r999'
}, 'REVISION_CONFLICT', 'spec');

const lookFirst = await call('look.set with requestId', {
  action: 'set', projectId: id, preset: 'cinematic', expectedRevision: before.revision, requestId: 'smoke-look-1'
}, 'look');
const lookAgain = await raw('look', { action: 'set', projectId: id, preset: 'noir', requestId: 'smoke-look-1' });
const replay = JSON.parse(lookAgain.r.content.find(c => c.type === 'text').text);
if (!(replay.replayed === true && replay.applied === false && replay.revision === lookFirst.revision)) {
  throw new Error('requestId replay did not return the cached result: ' + JSON.stringify(replay).slice(0, 300));
}
console.log(`OK   look.set replayed (revision stayed ${replay.revision})`);


await health();
const started = await call('render.start', { action: 'start', projectId: id, profile: { fps: 12, resolution: '720p' } }, 'render');
let status;
for (let i = 0; i < 120; i++) {
  status = await call('render.status', { action: 'status', jobId: started.jobId }, 'render');
  if (status.status === 'done' || status.status === 'failed') break;
  await new Promise(r => setTimeout(r, 1000));
}
if (status.status !== 'done') throw new Error('render failed: ' + JSON.stringify(status.error));

const qa = await call('qa.report', { action: 'report', projectId: id, jobId: started.jobId, fast: true }, 'qa');
console.log('QA summary:', JSON.stringify({ status: qa.status, score: qa.score, black: qa.blackFrames?.length, freeze: qa.freezeFrames?.length, determinism: qa.determinism?.ok }));

const ap = await fetch(`http://127.0.0.1:${port}/api/projects/${id}/approve`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ revision: started.revision })
});
const approval = await ap.json();
await call('deliver.export', { action: 'export', projectId: id, revision: started.revision, formats: ['mp4'], approvalToken: approval.approvalToken }, 'deliver');
await call('deliver.manifest', { action: 'manifest', projectId: id, revision: started.revision }, 'deliver');

if (!status.verification || status.verification.ok !== true) {
  throw new Error('render did not auto-verify: ' + JSON.stringify(status.verification));
}
console.log('OK   render auto-verification (ffprobe + full decode + seek)');

const verifyRead = await call('verify.read', { action: 'read', projectId: id, revision: started.revision }, 'verify');
if (!verifyRead.ok) throw new Error('verify.read reported problems: ' + JSON.stringify(verifyRead.problems));
await call('verify.render', { action: 'render', projectId: id, revision: started.revision }, 'verify');
const lint = await call('verify.lint', { action: 'lint', projectId: id }, 'verify');
if (!lint.ok) throw new Error('lint reported blocking errors: ' + JSON.stringify(lint.errors));

const tl0 = await call('spec.timeline (read)', { action: 'timeline', projectId: id }, 'spec');
if (tl0.shots.length >= 2) {
  if (tl0.problems.length) throw new Error('timeline has problems before edit: ' + tl0.problems.join('; '));
  const first = tl0.shots[0], last = tl0.shots[tl0.shots.length - 1];
  const tl1 = await call('spec.timeline (text edit)', {
    action: 'timeline', projectId: id, expectedRevision: tl0.revision,
    edits: [{ shotId: first.id, text: 'timeline smoke', caption: '边界编辑' }]
  }, 'spec');
  if (tl1.revision === tl0.revision) throw new Error('timeline edit did not create a revision');
  await expectError('spec.timeline stale expectedRevision', {
    action: 'timeline', projectId: id, expectedRevision: tl0.revision, edits: [{ shotId: first.id, text: 'stale' }]
  }, 'REVISION_CONFLICT', 'spec');
  await expectError('spec.timeline last shot length', {
    action: 'timeline', projectId: id, edits: [{ shotId: last.id, duration: last.duration + 1 }]
  }, 'TIMELINE_INVALID', 'spec');
  await expectError('spec.timeline boundary too close', {
    action: 'timeline', projectId: id, edits: [{ shotId: first.id, endAt: first.start + 0.05 }]
  }, 'TIMELINE_INVALID', 'spec');
} else {
  throw new Error('smoke project has fewer than two shots; timeline checks cannot run');
}

const versions = await call('version.list', { action: 'list', projectId: id }, 'version');
if (!versions.versions.length || versions.missing.length) {
  throw new Error('version.list has un-restorable snapshots: ' + JSON.stringify(versions.missing));
}
if (!versions.versions.some(v => v.revision === started.revision)) {
  throw new Error('render revision has no snapshot: ' + started.revision);
}
console.log(`OK   version.list (${versions.count} snapshots, all restorable)`);
const specAtR000 = await call('version.read', { action: 'read', projectId: id, revision: 'r000', path: 'spec.json', includeContent: true }, 'version');
if (!specAtR000.content || typeof specAtR000.content !== 'string') throw new Error('version.read did not return spec content');
await expectError('version.restore stale expectedRevision', {
  action: 'restore', projectId: id, revision: 'r000', expectedRevision: 'r999'
}, 'REVISION_CONFLICT', 'version');
const restored = await call('version.restore', { action: 'restore', projectId: id, revision: 'r000', note: 'smoke rollback' }, 'version');
const afterRestore = await call('project.get', { action: 'get', projectId: id, include: ['spec'] }, 'project');
if (afterRestore.revision !== restored.revision) throw new Error('restore did not create a new revision');
const r000Spec = JSON.parse(specAtR000.content);
if (JSON.stringify(afterRestore.spec?.look ?? null) !== JSON.stringify(r000Spec.look ?? null)
  || JSON.stringify(afterRestore.spec?.shots ?? null) !== JSON.stringify(r000Spec.shots ?? null)) {
  throw new Error('restore did not roll look/shots back to r000');
}
console.log(`OK   version.restore (${restored.restoredFrom} -> ${restored.revision}, ${restored.files} files)`);
const snap = await call('version.snapshot', { action: 'snapshot', projectId: id }, 'version');
console.log(`OK   version.snapshot (${snap.files} files, stored ${snap.storedBytes} B)`);

await call('feedback.note (legacy alias)', { projectId: id, note: '水墨风不错，第三镜字幕再大一点', author: 'smoke-test' }, 'feedback.note');
await call('brand.memory (legacy alias)', { action: 'list' }, 'brand.memory');
await call('director.taste (legacy alias)', { action: 'list' }, 'director.taste');

// custom mode on a separate project
const p2 = await call('project.create', { action: 'create', title: 'custom 模式校验', brief: 'test', duration: 2, fps: 12 }, 'project');
const custom = `<!doctype html><html><body><script>
window.__ready=true;
window.renderAt=function(t){document.body.style.background='rgb('+Math.floor(t*100)+',0,0)';};
<\/script></body></html>`;
await call('scene.build', { action: 'build', projectId: p2.projectId, mode: 'custom', code: custom }, 'scene');

console.log('\nSMOKE TEST PASSED', JSON.stringify({ workspace: ws, calls: results.length }));
await client.close();
process.exit(0);
