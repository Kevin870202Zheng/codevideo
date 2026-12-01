import path from 'node:path';
import fsp from 'node:fs/promises';
import fs from 'node:fs';
import { config, log } from './config.js';
import { ensureDir, writeJson, readJson, fileExists, safeJoin, now, makeId, setPath, nextStage } from './util.js';

const ROOT = config.workspace;

export async function initWorkspace() {
  await ensureDir(ROOT);
  await ensureDir(path.join(ROOT, '_frameCache'));
  await writeJson(path.join(ROOT, 'workspace.json'), {
    createdAt: now(),
    version: 1,
    note: 'codevideo local workspace. All projects, frames and artifacts live here.'
  });
}

export function projectDir(id) {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw Object.assign(new Error('Invalid project id'), { code: 'BAD_ID' });
  return path.join(ROOT, id);
}

export async function createProject(input) {
  const id = makeId('p');
  const dir = projectDir(id);
  await ensureDir(path.join(dir, 'scene'));
  await ensureDir(path.join(dir, 'renders'));
  await ensureDir(path.join(dir, 'history'));
  await ensureDir(path.join(dir, 'assets'));

  const spec = {
    title: input.title || 'Untitled',
    brief: input.brief || '',
    aspect: input.aspect || '16:9',
    duration: input.duration || 15,
    fps: input.fps || 30,
    resolution: input.resolution || '1080p',
    outputFormats: input.outputFormats || ['mp4'],
    bpm: input.bpm || 96,
    styleIds: input.styleIds || [],
    stylePrompt: input.stylePrompt || '',
    references: [],
    constraints: { safeInset: '5%', forbid: ['Math.random', 'Date.now', 'requestAnimationFrame'] },
    audio: { type: input.audio?.type || 'bgm', music: input.audio?.music || 'soft', voice: false },
    shots: {},
    shotOrder: [],
    threeAngles: [],
    review: { approved: false, approvalToken: null, approvedRevision: null },
    createdAt: now()
  };
  await writeJson(path.join(dir, 'project.json'), {
    id, title: spec.title, stage: 'brief', revision: 'r000', createdAt: spec.createdAt, updatedAt: now(),
    ...(input.workId ? { workId: input.workId } : {}),
    ...(Number.isInteger(input.versionNo) ? { versionNo: input.versionNo } : {})
  });
  await writeJson(path.join(dir, 'spec.json'), spec);
  await fsp.writeFile(path.join(dir, 'history/decisions.md'), `# ${spec.title}\n\n`);
  await captureInitialSnapshot(id);
  return { projectId: id, workspacePath: dir, specPath: path.join(dir, 'spec.json'), stage: 'brief' };
}

export async function getProject(id) {
  const dir = projectDir(id);
  const meta = await readJson(path.join(dir, 'project.json'));
  if (!meta) throw Object.assign(new Error(`Project not found: ${id}`), { code: 'NOT_FOUND' });
  const spec = await readJson(path.join(dir, 'spec.json'), {});
  return { ...meta, dir, spec };
}

export async function listProjects() {
  await ensureDir(ROOT);
  const entries = await fsp.readdir(ROOT, { withFileTypes: true });
  const out = [];
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith('_')) continue;
    const meta = await readJson(path.join(ROOT, e.name, 'project.json'));
    if (meta) out.push(meta);
  }
  return out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

export async function saveMeta(id, patch) {
  const dir = projectDir(id);
  const meta = await readJson(path.join(dir, 'project.json'), {});
  Object.assign(meta, patch, { updatedAt: now() });
  await writeJson(path.join(dir, 'project.json'), meta);
  return meta;
}

export async function saveSpec(id, spec, note = '') {
  const dir = projectDir(id);
  await writeJson(path.join(dir, 'spec.json'), spec);
  if (note) await appendDecision(id, note);
  return spec;
}

export async function advanceStage(id, stage) {
  const meta = await readJson(path.join(projectDir(id), 'project.json'), {});
  meta.stage = stage;
  meta.updatedAt = now();
  await writeJson(path.join(projectDir(id), 'project.json'), meta);
  return meta;
}

export async function nextRevision(id, note = '') {
  const meta = await getProject(id);
  const n = Number(String(meta.revision || 'r000').slice(1)) + 1;
  const rev = `r${String(n).padStart(3, '0')}`;
  await saveMeta(id, { revision: rev });
  if (note) await appendDecision(id, `Revision ${rev}: ${note}`);
  await captureRevisionSnapshot(id, rev, note);
  return rev;
}

// Snapshot capture lives in versions.js, which imports this module. The dynamic
// import keeps the dependency acyclic and never blocks the write if a snapshot fails.
async function captureRevisionSnapshot(id, rev, note = '') {
  try {
    const { captureSnapshot } = await import('./versions.js');
    await captureSnapshot(id, rev, { note });
  } catch (e) {
    log(`WARN snapshot failed for ${id} ${rev}: ${e.message}`);
  }
}

async function captureInitialSnapshot(id) {
  try {
    const { captureSnapshot } = await import('./versions.js');
    await captureSnapshot(id, 'r000', { note: 'project created' });
  } catch (e) {
    log(`WARN snapshot failed for ${id} r000: ${e.message}`);
  }
}

export async function appendDecision(id, text) {
  const p = path.join(projectDir(id), 'history/decisions.md');
  await fsp.appendFile(p, `- ${now()} ${text}\n`, 'utf8');
}

export async function writeProjectFile(id, rel, content) {
  const p = safeJoin(projectDir(id), rel);
  await ensureDir(path.dirname(p));
  if (Buffer.isBuffer(content)) await fsp.writeFile(p, content);
  else await fsp.writeFile(p, String(content), 'utf8');
  return p;
}

export async function readProjectFile(id, rel) {
  const p = safeJoin(projectDir(id), rel);
  return fsp.readFile(p, 'utf8');
}

export async function projectFileExists(id, rel) {
  return fileExists(safeJoin(projectDir(id), rel));
}

export async function issueApproval(id, revision) {
  const token = makeId('ap');
  const meta = await getProject(id);
  meta.spec.review = { approved: true, approvalToken: token, approvedRevision: revision };
  await saveSpec(id, meta.spec, `Human approved revision ${revision} in workbench`);
  return token;
}

export async function checkApproval(id, revision, token) {
  const { spec } = await getProject(id);
  if (token !== spec.review?.approvalToken) return false;
  if (revision && spec.review?.approvedRevision && spec.review.approvedRevision !== revision) return false;
  return true;
}

export async function saveQa(id, revision, qa) {
  const p = path.join(projectDir(id), 'renders', revision, 'qa.json');
  await writeJson(p, qa);
  return p;
}

export async function readQa(id, revision) {
  const meta = await getProject(id);
  if (!revision) revision = meta.revision;
  return readJson(path.join(projectDir(id), 'renders', revision, 'qa.json'), null);
}

export function artifactPath(id, revision, name) {
  return path.join(projectDir(id), 'renders', revision, name);
}

export async function formatArtifacts(id, revision) {
  const dir = path.join(projectDir(id), 'renders', revision);
  if (!(await fileExists(dir))) return [];
  const files = await fsp.readdir(dir, { withFileTypes: true });
  const out = [];
  for (const f of files) {
    if (!f.isFile()) continue;
    const st = await fsp.stat(path.join(dir, f.name));
    out.push({ name: f.name, path: path.join(dir, f.name), bytes: st.size });
  }
  return out;
}

export { fs, path };
