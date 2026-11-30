import path from 'node:path';
import fsp from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { config, findFfmpeg } from './config.js';
import { projectDir } from './store.js';
import { materialize } from './timeline.js';
import { ensureDir, fileExists } from './util.js';

const run = promisify(execFile);

// Footage under a template shot. Frames are extracted at the render size and
// cached; the template draws the current frame either as the whole background
// (mode "background") or inside a rectangle (mode "inset", picture-in-picture),
// with text and shapes on top. Speed remaps the clip's time, loop repeats it,
// and audio can be muted or mixed in. Every one of these is part of the scene
// fingerprint (clipKeys), so changing footage re-renders.

const DEFAULT_RECT = { x: 0.6, y: 0.1, w: 0.35, h: 0.35 };

function normalise(clip = {}) {
  const speed = Math.min(4, Math.max(0.25, Number(clip.speed) || 1));
  const mode = clip.mode === 'inset' ? 'inset' : 'background';
  const r = clip.rect || DEFAULT_RECT;
  const rect = {
    x: Math.min(1, Math.max(0, Number(r.x ?? DEFAULT_RECT.x))),
    y: Math.min(1, Math.max(0, Number(r.y ?? DEFAULT_RECT.y))),
    w: Math.min(1, Math.max(0.05, Number(r.w ?? DEFAULT_RECT.w))),
    h: Math.min(1, Math.max(0.05, Number(r.h ?? DEFAULT_RECT.h)))
  };
  return {
    speed, mode, rect,
    loop: !!clip.loop,
    opacity: Math.min(1, Math.max(0, Number(clip.opacity ?? 1))),
    audio: clip.audio === 'mix' ? 'mix' : 'mute'
  };
}

export function clipKeys(spec = {}) {
  if (spec.sceneMode === 'custom') return [];
  return Object.entries(spec.shots || {})
    .filter(([, s]) => s?.clip)
    .map(([id, s]) => {
      const c = normalise(s.clip);
      return `${id}:${s.clip.sha256}:${s.clip.inSec}:${c.speed}:${c.loop ? 'L' : 'H'}:${c.mode}:${JSON.stringify(c.rect)}:${c.opacity}:${c.audio}`;
    })
    .sort();
}

/**
 * Extract frames for every clipped shot at the canvas size. Returns the time ->
 * frame resolver used by the renderer, plus the per-shot display settings and the
 * audio tracks to mix. Null when there is nothing to show.
 */
export async function prepareClips(projectId, spec, { width, height } = {}) {
  if (spec.sceneMode === 'custom') return null;
  const shots = Object.entries(spec.shots || {}).filter(([, s]) => s?.clip);
  if (!shots.length) return null;
  if (!(width > 0 && height > 0)) throw Object.assign(new Error('clip frames need a canvas size'), { code: 'CLIP_SIZE' });
  const fps = Number(spec.fps || 30);
  const ffmpeg = findFfmpeg();
  const timing = materialize(spec).shots;
  const plan = [];
  for (const [id, s] of shots) {
    const t = timing[id];
    if (!t) continue;
    const c = normalise(s.clip);
    const src = path.join(projectDir(projectId), ...String(s.clip.storedPath).split('/'));
    if (!(await fileExists(src))) throw Object.assign(new Error(`clip missing: ${s.clip.storedPath}`), { code: 'CLIP_MISSING' });
    const wanted = Math.max(1, Math.ceil((t.end - t.start) * fps) + 1);
    const key = `${fps}x${width}x${height}_${Math.round(s.clip.inSec * 1000)}_${wanted}_s${Math.round(c.speed * 1000)}_${c.loop ? 'L' : 'H'}`;
    const dir = path.join(config.workspace, '_clipCache', s.clip.sha256.slice(0, 12), key);
    const sentinel = path.join(dir, `f${String(wanted - 1).padStart(5, '0')}.png`);
    if (!(await fileExists(sentinel))) {
      await ensureDir(dir);
      const args = ['-v', 'error', '-y'];
      if (c.loop) args.push('-stream_loop', '-1');
      args.push('-ss', String(s.clip.inSec), '-i', src, '-t', String((t.end - t.start) * c.speed + 1 / fps),
        '-vf', `fps=${fps / c.speed},scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height}`,
        '-start_number', '0', path.join(dir, 'f%05d.png'));
      await run(ffmpeg, args, { maxBuffer: 16 * 1024 * 1024 });
    }
    const produced = (await fsp.readdir(dir)).filter(f => /^f\d+\.png$/.test(f)).length;
    if (!produced) throw Object.assign(new Error(`no frames extracted from ${s.clip.storedPath}`), { code: 'CLIP_EMPTY' });
    plan.push({ id, start: t.start, end: t.end, dir, count: Math.min(wanted, produced), fps, ...c, src, inSec: s.clip.inSec, speed: c.speed, audio: c.audio });
  }
  return {
    frameAt(time) {
      const shot = plan.find(p => time >= p.start && time < p.end) || null;
      if (!shot) return null;
      const idx = Math.min(shot.count - 1, Math.max(0, Math.floor((time - shot.start) * shot.fps + 1e-6)));
      return path.join(shot.dir, `f${String(idx).padStart(5, '0')}.png`);
    },
    infoAt(time) {
      const shot = plan.find(p => time >= p.start && time < p.end) || null;
      if (!shot) return null;
      return { mode: shot.mode, rect: shot.rect, opacity: shot.opacity };
    },
    audioTracks() {
      return plan.filter(p => p.audio === 'mix').map(p => ({
        id: p.id, offsetSec: p.start, speed: p.speed, loop: p.loop, src: p.src, inSec: p.inSec,
        durationSec: p.end - p.start
      }));
    }
  };
}

export { DEFAULT_RECT, normalise as normaliseClip };
