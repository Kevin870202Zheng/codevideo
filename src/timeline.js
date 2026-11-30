import { getProject, saveSpec, nextRevision } from './store.js';
import { assertValidSpec, CAMERA_MOVES, TRANSITION_TYPES } from './schema.js';
import { compileTemplateScene } from './scene-build.js';

// Timeline domain service. The workbench (drag, duration, text) and the MCP
// `spec` tool (timeline action) both go through here, so there is one write path
// with one revision bump per edit batch.

const MIN_SHOT = 0.2;
const EPS = 1e-6;

function fail(code, message, extra = {}) {
  return Object.assign(new Error(message), { code, ...extra });
}

function orderedIds(spec) {
  return Array.isArray(spec.shotOrder) && spec.shotOrder.length
    ? spec.shotOrder.slice()
    : Object.keys(spec.shots || {});
}

// Same default split as compiler.js, so the timeline shows what the render uses.
export function materialize(spec) {
  const ids = orderedIds(spec);
  const duration = Number(spec.duration || 15);
  const n = Math.max(1, ids.length);
  const shots = {};
  ids.forEach((id, i) => {
    const s = (spec.shots && spec.shots[id]) || {};
    const start = Number(s.start ?? (duration / n) * i);
    const end = Number(s.end ?? (duration / n) * (i + 1));
    shots[id] = { ...s, start, end };
  });
  return { ids, shots, duration };
}

export async function readTimeline(projectId) {
  const meta = await getProject(projectId);
  const spec = meta.spec || {};
  const { ids, shots, duration } = materialize(spec);
  const problems = [];
  const rows = ids.map((id, i) => {
    const s = shots[id];
    if (s.end <= s.start) problems.push(`${id}: end ${s.end} <= start ${s.start}`);
    if (i > 0 && Math.abs(shots[ids[i - 1]].end - s.start) > EPS) {
      problems.push(`${ids[i - 1]} and ${id} are not contiguous (gap or overlap)`);
    }
    return {
      id, index: i, start: round(s.start), end: round(s.end), duration: round(s.end - s.start),
      camera: s.camera || 'static', text: s.text || '', caption: s.caption || '',
      transition: s.transition || { type: 'polygon', duration: 0.18 },
      layout: s.layout || { x: 0.5, y: 0.47 }
    };
  });
  if (rows.length && Math.abs(rows[rows.length - 1].end - duration) > 0.01) {
    problems.push(`last shot ends at ${rows[rows.length - 1].end}s but duration is ${duration}s`);
  }
  const sections = Array.isArray(spec.score?.sections) ? spec.score.sections : [];
  return {
    projectId,
    revision: meta.revision,
    duration,
    fps: Number(spec.fps || 30),
    sceneMode: spec.sceneMode || null,
    shots: rows,
    problems,
    score: sections.length ? {
      bpm: Number(spec.bpm || spec.score?.bpm || 0) || null,
      sections: sections.map(sec => ({ t: Number(sec.t || 0), chords: sec.chords || [] }))
    } : null,
    // Custom scenes read time from renderAt(t), not spec.shots; edits to timing
    // change the spec but not the picture until the scene is patched.
    timingBoundToScene: spec.sceneMode === 'custom'
  };
}

function round(n) { return Math.round(Number(n) * 1000) / 1000; }

/**
 * Apply a batch of timeline edits as one revision.
 *   edits: [{ shotId, duration?, endAt?, text?, caption?, camera? }]
 *     duration  - change the shot length; following shots that were contiguous ripple by the same delta
 *     endAt     - move the boundary between this shot and the next; only the two neighbours change
 *   order: optional full permutation of shot ids; shots are re-packed from t=0 in that order
 */
export async function editTimeline(projectId, { edits = [], order = null, note = '' } = {}) {
  const meta = await getProject(projectId);
  const spec = JSON.parse(JSON.stringify(meta.spec || {}));
  const { ids, shots, duration } = materialize(spec);
  const idSet = new Set(ids);
  const next = {};
  for (const id of ids) next[id] = { ...shots[id] };

  let layoutChanged = false;
  for (const e of edits) {
    if (!e || !idSet.has(e.shotId)) throw fail('TIMELINE_INVALID', `unknown shotId ${e?.shotId}`);
    const i = ids.indexOf(e.shotId);
    const cur = next[e.shotId];
    if (e.text !== undefined) cur.text = String(e.text);
    if (e.caption !== undefined) cur.caption = String(e.caption);
    if (e.transition !== undefined) {
      if (e.transition === null) cur.transition = undefined;
      else {
        const type = String(e.transition.type || 'polygon');
        if (!TRANSITION_TYPES.includes(type)) throw fail('TIMELINE_INVALID', `${e.shotId}: transition must be one of ${TRANSITION_TYPES.join(', ')}`);
        const d = Number(e.transition.duration ?? 0.18);
        if (!(d >= 0.02 && d <= 0.6)) throw fail('TIMELINE_INVALID', `${e.shotId}: transition duration must be 0.02..0.6 (fraction of the shot)`);
        cur.transition = { type, duration: d };
      }
    }
    if (e.layout !== undefined) {
      if (spec.sceneMode === 'custom') throw fail('TIMELINE_INVALID', `${e.shotId}: custom scenes place their own text; change the scene code instead`);
      if (e.layout === null) cur.layout = undefined;
      else {
        const x = Number(e.layout.x), y = Number(e.layout.y);
        if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) throw fail('TIMELINE_INVALID', `${e.shotId}: layout x and y must be between 0 and 1`);
        cur.layout = { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 };
      }
      layoutChanged = true;
    }
    if (e.shape !== undefined) {
      if (spec.sceneMode === 'custom') throw fail('TIMELINE_INVALID', `${e.shotId}: custom scenes draw their own shapes`);
      if (e.shape === null) cur.shape = undefined;
      else {
        const x = Number(e.shape.x), y = Number(e.shape.y);
        if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) throw fail('TIMELINE_INVALID', `${e.shotId}: shape x and y must be between 0 and 1`);
        cur.shape = { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 };
      }
      layoutChanged = true;
    }
    if (e.cameraAmount !== undefined) {
      if (e.cameraAmount === null) cur.cameraAmount = undefined;
      else {
        const a = Number(e.cameraAmount);
        if (!(a >= 0.25 && a <= 2)) throw fail('TIMELINE_INVALID', `${e.shotId}: cameraAmount must be 0.25..2`);
        cur.cameraAmount = a;
      }
      layoutChanged = true;
    }
    if (e.camera !== undefined) {
      if (!CAMERA_MOVES.includes(String(e.camera))) throw fail('TIMELINE_INVALID', `${e.shotId}: camera must be one of ${CAMERA_MOVES.join(', ')}`);
      cur.camera = String(e.camera);
    }

    if (e.duration !== undefined) {
      const d = Number(e.duration);
      if (!(d >= MIN_SHOT)) throw fail('TIMELINE_INVALID', `${e.shotId}: duration must be >= ${MIN_SHOT}s`);
      if (i === ids.length - 1 && Math.abs(d - (duration - cur.start)) > EPS) {
        throw fail('TIMELINE_INVALID', `${e.shotId} is the last shot: its length is spec.duration minus the shots before it. Shorten or lengthen an earlier shot, or change spec.duration.`);
      }
      const delta = d - (cur.end - cur.start);
      const oldEnd = cur.end;
      cur.end = cur.start + d;
      // Ripple: subsequent shots that touched the old end move with it.
      let touch = oldEnd;
      for (let j = i + 1; j < ids.length; j++) {
        const nx = next[ids[j]];
        if (Math.abs(nx.start - touch) > EPS) break;
        touch = nx.end;
        nx.start = round(nx.start + delta);
        nx.end = round(nx.end + delta);
      }
    }

    if (e.endAt !== undefined) {
      if (i === ids.length - 1) throw fail('TIMELINE_INVALID', `${e.shotId} is the last shot; change duration instead`);
      const nx = next[ids[i + 1]];
      const t = Number(e.endAt);
      if (!(t >= cur.start + MIN_SHOT && t <= nx.end - MIN_SHOT)) {
        throw fail('TIMELINE_INVALID', `${e.shotId}: boundary ${t}s must sit between ${round(cur.start + MIN_SHOT)}s and ${round(nx.end - MIN_SHOT)}s`);
      }
      cur.end = t;
      nx.start = t;
    }
  }

  if (order) {
    if (!Array.isArray(order) || order.length !== ids.length || new Set(order).size !== ids.length || order.some(id => !idSet.has(id))) {
      throw fail('TIMELINE_INVALID', 'order must be a permutation of the existing shot ids');
    }
    let t = 0;
    const repacked = {};
    for (const id of order) {
      const d = next[id].end - next[id].start;
      repacked[id] = { ...next[id], start: round(t), end: round(t + d) };
      t += d;
    }
    for (const id of ids) next[id] = repacked[id];
    spec.shotOrder = order.slice();
  }

  // The picture always runs for spec.duration. Shortening a shot in the middle
  // pulls the tail left; the last shot absorbs the slack so there is no blank end.
  const orderIds = order || ids;
  const lastId = orderIds[orderIds.length - 1];
  if (next[lastId].end < duration - EPS) next[lastId].end = round(duration);

  for (const id of ids) {
    const s = next[id];
    if (s.start < -EPS) throw fail('TIMELINE_INVALID', `${id}: start ${s.start} < 0`);
    if (s.end - s.start < MIN_SHOT - EPS) throw fail('TIMELINE_INVALID', `${id}: shorter than ${MIN_SHOT}s`);
  }
  const last = next[lastId];
  if (last.end > duration + 0.01) {
    throw fail('TIMELINE_INVALID', `shots run to ${round(last.end)}s, past spec duration ${duration}s; raise spec.duration first (spec.set duration)`, { overflow: round(last.end) });
  }

  spec.shots = spec.shots || {};
  for (const id of Object.keys(next)) {
    spec.shots[id] = { ...(spec.shots[id] || {}), ...next[id] };
  }
  spec.shotOrder = order ? order.slice() : ids.slice();
  assertValidSpec(spec, 'timeline edit');
  // Text position is a compile-time input: recompile so the scene matches spec.json.
  if (layoutChanged && spec.sceneMode === 'template') await compileTemplateScene(projectId, spec);

  const summary = edits.map(e => e.shotId + Object.keys(e).filter(k => k !== 'shotId').map(k => `.${k}`).join('')).join(', ') || 'reorder';
  await saveSpec(projectId, spec, `timeline: ${note || summary}`);
  const revision = await nextRevision(projectId, `timeline ${note || summary}`);
  const timeline = await readTimeline(projectId);
  return { ok: true, projectId, revision, applied: true, timeline };
}
