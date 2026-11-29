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
async function call(name, args = {}) {
  const r = await client.callTool({ name, arguments: args });
  const text = (r.content || []).find(c => c.type === 'text')?.text || '';
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  const images = (r.content || []).filter(c => c.type === 'image').length;
  results.push({ name, ok: !r.isError, images, code: data.code, stage: data.stage });
  console.log(`${r.isError ? 'FAIL' : 'OK  '} ${name}${images ? ` (${images} images)` : ''}${r.isError ? ' :: ' + text.slice(0, 400) : ''}`);
  if (r.isError) throw new Error(`${name}: ${text.slice(0, 500)}`);
  return data;
}

async function health() {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/api/health`); if (r.ok) return; } catch { /* wait */ }
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error('workbench did not start');
}

const project = await call('project.create', { title: '热泵原理 30 秒', brief: '用中国风水墨讲清楚热泵如何搬运热量。三段：吸热、压缩、放热。', duration: 4, fps: 12, aspect: '16:9', resolution: '720p' });
const id = project.projectId;
await call('style.recommend', { brief: '水墨 国风 科普', topK: 3 });
await call('style.read', { styleId: 'Z1' });
await call('plan.storyboard', { projectId: id, brief: '用中国风水墨讲清楚热泵如何搬运热量。三段：吸热、压缩、放热。' });
await call('scene.build', { projectId: id, mode: 'template' });
await call('scene.validate', { projectId: id });
await call('preview.stills', { projectId: id, times: [0.5, 2, 3.5] });
await call('spec.set', { projectId: id, path: 'shots.s02.caption', value: '压缩升温' });
await call('scene.patch', { projectId: id, target: { shotId: 's02', elementId: 'scene' }, op: 'replace', content: 'core(SHOTS[1],p,t);transition(SHOTS[1],p,SHOTS[2]);' });
await call('render.estimate', { projectId: id });

await health();
const started = await call('render.start', { projectId: id, profile: { fps: 12, resolution: '720p' } });
let status;
for (let i = 0; i < 120; i++) {
  status = await call('render.status', { jobId: started.jobId });
  if (status.status === 'done' || status.status === 'failed') break;
  await new Promise(r => setTimeout(r, 1000));
}
if (status.status !== 'done') throw new Error('render failed: ' + JSON.stringify(status.error));

const qa = await call('qa.report', { projectId: id, jobId: started.jobId, fast: true });
console.log('QA summary:', JSON.stringify({ status: qa.status, score: qa.score, black: qa.blackFrames?.length, freeze: qa.freezeFrames?.length, determinism: qa.determinism?.ok }));

const ap = await fetch(`http://127.0.0.1:${port}/api/projects/${id}/approve`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ revision: status.revision })
});
const approval = await ap.json();
await call('deliver.export', { projectId: id, revision: status.revision, formats: ['mp4'], approvalToken: approval.approvalToken });
await call('deliver.manifest', { projectId: id, revision: status.revision });
await call('feedback.note', { projectId: id, note: '水墨风不错，第三镜字幕再大一点', author: 'smoke-test' });

// custom mode on a separate project
const p2 = await call('project.create', { title: 'custom 模式校验', brief: 'test', duration: 2, fps: 12 });
const custom = `<!doctype html><html><body><script>
window.__ready=true;
window.renderAt=function(t){document.body.style.background='rgb('+Math.floor(t*100)+',0,0)';};
<\/script></body></html>`;
await call('scene.build', { projectId: p2.projectId, mode: 'custom', code: custom });

console.log('\nSMOKE TEST PASSED', JSON.stringify({ workspace: ws, calls: results.length }));
await client.close();
process.exit(0);
