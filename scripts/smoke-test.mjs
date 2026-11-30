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
  body: JSON.stringify({ revision: status.revision })
});
const approval = await ap.json();
await call('deliver.export', { action: 'export', projectId: id, revision: status.revision, formats: ['mp4'], approvalToken: approval.approvalToken }, 'deliver');
await call('deliver.manifest', { action: 'manifest', projectId: id, revision: status.revision }, 'deliver');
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
