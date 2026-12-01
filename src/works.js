// Work layer: a film is a work, and each project is one version of it.
// Projects without a workId are grouped by title on first read, so existing
// workspaces gain the version view without losing any project.
import path from 'node:path';
import fsp from 'node:fs/promises';
import { config } from './config.js';
import { now, makeId } from './util.js';
import { getProject, listProjects, saveMeta, projectDir } from './store.js';

const FILE = path.join(config.workspace, '_works.json');
const norm = s => String(s || '').trim().toLowerCase();

function error(code, message, extra = {}) {
  return Object.assign(new Error(message), { code, ...extra });
}

async function readData() {
  try { return JSON.parse(await fsp.readFile(FILE, 'utf8')); }
  catch { return { version: 1, works: [] }; }
}

async function writeData(data) {
  await fsp.mkdir(config.workspace, { recursive: true });
  const tmp = FILE + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  await fsp.rename(tmp, FILE);
}

function versionEntry(meta, no, note = '') {
  return {
    projectId: meta.id, no,
    createdAt: meta.createdAt || now(),
    updatedAt: meta.updatedAt || now(),
    stage: meta.stage || 'brief',
    revision: meta.revision || 'r000',
    note
  };
}

/**
 * One-time migration: group projects that do not belong to a work yet by
 * title, then write workId/versionNo back into each project.json. Idempotent.
 */
export async function ensureWorks() {
  const data = await readData();
  data.works = data.works || [];
  const projects = await listProjects();
  const claimed = new Set(data.works.flatMap(w => (w.versions || []).map(v => v.projectId)));
  const orphans = projects.filter(p => !p.workId && !claimed.has(p.id));
  if (orphans.length) {
    const groups = new Map();
    for (const p of orphans) {
      const key = norm(p.title) || p.id;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(p);
    }
    for (const [, list] of groups) {
      list.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
      const first = list[0];
      const work = {
        id: makeId('w'),
        title: first.title || 'Untitled',
        brief: first.brief || '',
        createdAt: first.createdAt || now(),
        updatedAt: now(),
        versions: list.map((p, i) => versionEntry(p, i + 1, 'migrated from an existing project'))
      };
      data.works.push(work);
      for (let i = 0; i < list.length; i++) {
        await saveMeta(list[i].id, { workId: work.id, versionNo: i + 1 });
      }
    }
    await writeData(data);
  }
  // Refresh mutable fields (stage / revision) from the projects themselves.
  let changed = false;
  for (const w of data.works) {
    for (const v of w.versions || []) {
      const p = projects.find(x => x.id === v.projectId);
      if (p && (v.stage !== p.stage || v.revision !== p.revision)) {
        v.stage = p.stage; v.revision = p.revision; v.updatedAt = p.updatedAt;
        changed = true;
      }
    }
  }
  if (changed) await writeData(data);
  return data;
}

function decorate(w) {
  const versions = [...(w.versions || [])].sort((a, b) => a.no - b.no);
  const latest = versions[versions.length - 1] || null;
  return {
    id: w.id, title: w.title, brief: w.brief || '',
    createdAt: w.createdAt, updatedAt: w.updatedAt || latest?.updatedAt,
    versionCount: versions.length,
    latest: latest ? { projectId: latest.projectId, no: latest.no, stage: latest.stage, revision: latest.revision, updatedAt: latest.updatedAt } : null,
    versions: versions.map(v => ({ ...v }))
  };
}

export async function listWorks({ keyword = '', limit = 100 } = {}) {
  const data = await ensureWorks();
  const q = String(keyword).trim().toLowerCase();
  return data.works
    .filter(w => !q || `${w.title} ${w.brief || ''}`.toLowerCase().includes(q))
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
    .slice(0, Math.max(1, Math.min(200, limit)))
    .map(decorate);
}

export async function readWork(id) {
  const data = await ensureWorks();
  const w = data.works.find(x => x.id === id);
  if (!w) throw error('WORK_NOT_FOUND', `Work not found: ${id}`);
  return decorate(w);
}

export async function workOfProject(projectId) {
  const data = await ensureWorks();
  const w = data.works.find(x => (x.versions || []).some(v => v.projectId === projectId));
  return w ? decorate(w) : null;
}

/** Register a newly created project as a version of a work. */
export async function attachProject({ projectId, workId = null, note = '', versionNo = null } = {}) {
  const data = await ensureWorks();
  const meta = await getProject(projectId);
  // Migration may already have placed this project in a work. Never create a
  // second work for the same project, even if a different workId was passed.
  const existing = data.works.find(x => (x.versions || []).some(v => v.projectId === projectId));
  let w = workId ? data.works.find(x => x.id === workId) : null;
  if (existing && (!w || w.id !== existing.id)) w = existing;
  if (!w) {
    w = { id: workId || makeId('w'), title: meta.title, brief: meta.brief || '', createdAt: meta.createdAt || now(), updatedAt: now(), versions: [] };
    data.works.push(w);
  }
  if ((w.versions || []).some(v => v.projectId === projectId)) return decorate(w);
  const no = versionNo || (w.versions.length ? Math.max(...w.versions.map(v => v.no)) + 1 : 1);
  w.versions.push(versionEntry(meta, no, note));
  w.versions.sort((a, b) => a.no - b.no);
  w.updatedAt = now();
  await saveMeta(projectId, { workId: w.id, versionNo: no });
  await writeData(data);
  return decorate(w);
}

/**
 * Create the next version of a work by copying the source project. The new
 * project keeps the work id and title (no "(fork)" suffix) so the review room
 * shows it as v2 of the same film, not as a separate film.
 */
export async function createVersion({ projectId, note = '', name = null } = {}) {
  const src = await getProject(projectId);
  const work = await workOfProject(projectId);
  if (!work) throw error('WORK_NOT_FOUND', `Project ${projectId} is not part of a work`, { applied: false });
  const id = makeId('p');
  await fsp.cp(projectDir(projectId), projectDir(id), { recursive: true });
  const meta = JSON.parse(await fsp.readFile(path.join(projectDir(id), 'project.json'), 'utf8'));
  meta.id = id;
  meta.title = name || work.title;
  meta.stage = 'brief';
  meta.updatedAt = now();
  meta.forkedFrom = projectId;
  await fsp.writeFile(path.join(projectDir(id), 'project.json'), JSON.stringify(meta, null, 2));
  const out = await attachProject({ projectId: id, workId: work.id, note: note || `based on v${work.latest?.no || 1}` });
  return { projectId: id, workId: work.id, versionNo: out.versions[out.versions.length - 1].no, work: out };
}
