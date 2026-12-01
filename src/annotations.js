import { getProject, readProjectFile, writeProjectFile, appendDecision } from './store.js';
import { materialize } from './timeline.js';
import { makeId, now } from './util.js';

// Time-anchored review notes. They are feedback, not render input: they live in
// reviews/annotations.json and never create a revision, so leaving notes does not
// add version noise. Each note records the shot it sits in and the revision it was
// written against, so a stale note is easy to spot.

const FILE = 'reviews/annotations.json';
const CARDS = 'reviews/fixcards.json';
const STATUSES = ['open', 'resolved', 'wontfix'];
const SCOPES = ['visual', 'audio', 'both'];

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

export async function addAnnotation(projectId, { t, text, author = 'reviewer', region = null, scope = 'both' } = {}) {
  const meta = await getProject(projectId);
  const duration = Number(meta.spec?.duration || 15);
  const time = Number(t);
  if (!Number.isFinite(time) || time < 0 || time > duration) {
    throw fail('ANNOTATION_TIME', `t must be between 0 and ${duration}s`);
  }
  const body = String(text || '').trim();
  if (!body || body.length > 500) throw fail('ANNOTATION_TEXT', 'text must be 1-500 characters');
  if (!SCOPES.includes(scope)) throw fail('ANNOTATION_SCOPE', 'scope must be visual, audio or both');

  const { ids, shots } = materialize(meta.spec || {});
  const shotId = ids.find(id => time >= shots[id].start && time < shots[id].end) || ids[ids.length - 1] || null;
  const items = await readAnnotations(projectId);
  let box = null;
  if (region) {
    const x = Number(region.x), y = Number(region.y);
    if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) throw fail('ANNOTATION_REGION', 'region x and y must be between 0 and 1');
    box = { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 };
  }
  const item = {
    id: makeId('an'), t: Math.round(time * 1000) / 1000, shotId, text: body, region: box,
    scope,
    author: String(author).slice(0, 40), revision: meta.revision,
    status: 'open', resolution: null, createdAt: now(), resolvedAt: null
  };
  items.push(item);
  await saveAnnotations(projectId, items);
  await appendDecision(projectId, `[annotation@${meta.revision} ${item.t}s ${shotId || '-'}] ${body}`);
  return { ok: true, projectId, annotation: item, total: items.length };
}

export async function listAnnotations(projectId, { status = null, since = null } = {}) {
  const meta = await getProject(projectId);
  const all = await readAnnotations(projectId);
  let items = (status ? all.filter(a => a.status === status) : all).sort((a, b) => a.t - b.t);
  if (since) items = items.filter(a => a.createdAt > since);
  const cursor = all.reduce((m, a) => (a.createdAt > m ? a.createdAt : m), '');
  const counts = Object.fromEntries(STATUSES.map(s => [s, all.filter(a => a.status === s).length]));
  return {
    projectId, revision: meta.revision, counts, cursor: cursor || null,
    items: items.map(a => ({ ...a, stale: a.revision !== meta.revision }))
  };
}

/**
 * Open notes stay editable by the human until an agent resolves them. Once
 * resolved/wontfix the note becomes part of the decision record and is locked.
 */
export async function updateAnnotation(projectId, id, patch = {}) {
  const items = await readAnnotations(projectId);
  const item = items.find(a => a.id === id);
  if (!item) throw fail('ANNOTATION_NOT_FOUND', `no annotation ${id}`);
  if (item.status !== 'open') throw fail('ANNOTATION_LOCKED', 'only open notes can be edited');
  if (patch.text !== undefined) {
    const text = String(patch.text || '').trim();
    if (!text || text.length > 500) throw fail('ANNOTATION_TEXT', 'text must be 1-500 characters');
    item.text = text;
  }
  if (patch.scope !== undefined) {
    if (!SCOPES.includes(patch.scope)) throw fail('ANNOTATION_SCOPE', 'scope must be visual, audio or both');
    item.scope = patch.scope;
  }
  if (patch.region !== undefined) {
    if (patch.region == null) item.region = null;
    else {
      const x = Number(patch.region.x), y = Number(patch.region.y);
      if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) throw fail('ANNOTATION_REGION', 'region x and y must be between 0 and 1');
      item.region = { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 };
    }
  }
  item.updatedAt = now();
  await saveAnnotations(projectId, items);
  await appendDecision(projectId, `[annotation ${id} edited @${item.t}s] ${item.text}`);
  return { ok: true, projectId, annotation: item };
}

export async function deleteAnnotation(projectId, id) {
  const items = await readAnnotations(projectId);
  const item = items.find(a => a.id === id);
  if (!item) throw fail('ANNOTATION_NOT_FOUND', `no annotation ${id}`);
  if (item.status !== 'open') throw fail('ANNOTATION_LOCKED', 'only open notes can be deleted');
  await saveAnnotations(projectId, items.filter(a => a.id !== id));
  await appendDecision(projectId, `[annotation ${id} deleted @${item.t}s] ${item.text}`);
  return { ok: true, projectId, deleted: id, total: items.length - 1 };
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

// Tool suggestions are keyword hints, not decisions: the agent or reviewer picks.
function suggest(text) {
  const t = String(text);
  if (/字|字幕|caption|subtitle/i.test(t)) return ['spec(action:"captions", style|cues)'];
  if (/转场|过渡|溶解|transition|dissolve/i.test(t)) return ['spec(action:"timeline", edits:[{transition}])'];
  if (/慢|快|节奏|时长|拖|timing|pace|long|short/i.test(t)) return ['spec(action:"timeline", edits:[{duration|endAt}])'];
  if (/颜色|色|光|亮|暗|look|color|grade/i.test(t)) return ['look(action:"set")'];
  if (/位置|偏|居中|layout|position|move/i.test(t)) return ['spec(action:"timeline", edits:[{layout|shape}])'];
  if (/人|脸|角色|person|character/i.test(t)) return ['asset(action:"bind", target:"character")'];
  return ['scene(action:"patch") on the shot at this time'];
}

/** Open notes -> fix cards: what to change, what must not change, how to check it. */
export async function buildFixCards(projectId) {
  const meta = await getProject(projectId);
  const open = (await readAnnotations(projectId)).filter(a => a.status === 'open');
  const cards = open.map(a => ({
    id: `fc_${a.id}`,
    annotationId: a.id,
    t: a.t,
    shotId: a.shotId,
    region: a.region || null,
    scope: a.scope || 'both',
    instruction: a.text,
    suggestedTools: suggest(a.text),
    mustNotChange: [
      'spec.duration',
      a.shotId ? `every shot other than ${a.shotId}` : 'all shots',
      'other annotations'
    ],
    validate: [
      ...((a.scope || 'both') !== 'audio' ? [`preview(action:"stills") at t=${a.t}`] : []),
      ...((a.scope || 'both') !== 'visual' ? ['score(action:"preview") then listen at the noted time', 'qa(action:"report") check lufs and avSync'] : []),
      'verify(action:"lint", runtime:true)',
      'director(action:"scope_diff") against the current revision'
    ],
    stale: a.revision !== meta.revision,
    status: 'open'
  }));
  await writeProjectFile(projectId, CARDS, JSON.stringify({ version: 1, revision: meta.revision, cards }, null, 2));
  return { ok: true, projectId, revision: meta.revision, count: cards.length, cards, savedTo: CARDS };
}
