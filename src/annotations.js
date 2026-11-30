import { getProject, readProjectFile, writeProjectFile, appendDecision } from './store.js';
import { materialize } from './timeline.js';
import { makeId, now } from './util.js';

// Time-anchored review notes. They are feedback, not render input: they live in
// reviews/annotations.json and never create a revision, so leaving notes does not
// add version noise. Each note records the shot it sits in and the revision it was
// written against, so a stale note is easy to spot.

const FILE = 'reviews/annotations.json';
const STATUSES = ['open', 'resolved', 'wontfix'];

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

export async function readAnnotations(projectId) {
  let raw;
  try { raw = await readProjectFile(projectId, FILE); } catch { return []; }
  try { return JSON.parse(raw).items || []; } catch { return []; }
}

async function saveAnnotations(projectId, items) {
  await writeProjectFile(projectId, FILE, JSON.stringify({ version: 1, items }, null, 2));
}

export async function addAnnotation(projectId, { t, text, author = 'reviewer' } = {}) {
  const meta = await getProject(projectId);
  const duration = Number(meta.spec?.duration || 15);
  const time = Number(t);
  if (!Number.isFinite(time) || time < 0 || time > duration) {
    throw fail('ANNOTATION_TIME', `t must be between 0 and ${duration}s`);
  }
  const body = String(text || '').trim();
  if (!body || body.length > 500) throw fail('ANNOTATION_TEXT', 'text must be 1-500 characters');

  const { ids, shots } = materialize(meta.spec || {});
  const shotId = ids.find(id => time >= shots[id].start && time < shots[id].end) || ids[ids.length - 1] || null;
  const items = await readAnnotations(projectId);
  const item = {
    id: makeId('an'), t: Math.round(time * 1000) / 1000, shotId, text: body,
    author: String(author).slice(0, 40), revision: meta.revision,
    status: 'open', resolution: null, createdAt: now(), resolvedAt: null
  };
  items.push(item);
  await saveAnnotations(projectId, items);
  await appendDecision(projectId, `[annotation@${meta.revision} ${item.t}s ${shotId || '-'}] ${body}`);
  return { ok: true, projectId, annotation: item, total: items.length };
}

export async function listAnnotations(projectId, { status = null } = {}) {
  const meta = await getProject(projectId);
  const all = await readAnnotations(projectId);
  const items = (status ? all.filter(a => a.status === status) : all).sort((a, b) => a.t - b.t);
  const counts = Object.fromEntries(STATUSES.map(s => [s, all.filter(a => a.status === s).length]));
  return {
    projectId, revision: meta.revision, counts,
    items: items.map(a => ({ ...a, stale: a.revision !== meta.revision }))
  };
}

export async function resolveAnnotation(projectId, id, { status = 'resolved', resolution = '' } = {}) {
  if (!STATUSES.includes(status) || status === 'open') throw fail('ANNOTATION_STATUS', 'status must be resolved or wontfix');
  const items = await readAnnotations(projectId);
  const item = items.find(a => a.id === id);
  if (!item) throw fail('ANNOTATION_NOT_FOUND', `no annotation ${id}`);
  item.status = status;
  item.resolution = String(resolution || '').slice(0, 500) || null;
  item.resolvedAt = now();
  await saveAnnotations(projectId, items);
  await appendDecision(projectId, `[annotation ${id} ${status}] ${item.resolution || ''}`.trim());
  return { ok: true, projectId, annotation: item };
}
