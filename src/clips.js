import path from 'node:path';
import fsp from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { config, findFfmpeg } from './config.js';
import { projectDir } from './store.js';
import { materialize } from './timeline.js';
import { ensureDir, fileExists } from './util.js';

const run = promisify(execFile);

// Footage under a template shot. The renderer extracts the clip's frames at the
// spec fps, cover-fits them to the frame, and the template draws the current one
// as the shot background (text and shapes stay on top). Clip identity (sha256,
// in-point) is part of the scene fingerprint, so changing footage re-renders.

export function clipKeys(spec = {}) {
  if (spec.sceneMode === 'custom') return [];
  return Object.entries(spec.shots || {})
    .filter(([, s]) => s?.clip)
    .map(([id, s]) => `${id}:${s.clip.sha256}:${s.clip.inSec}`)
    .sort();
}

/** Extract frames for every clipped shot. Returns a resolver from time to frame file. */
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
    const src = path.join(projectDir(projectId), ...String(s.clip.storedPath).split('/'));
    if (!(await fileExists(src))) throw Object.assign(new Error(`clip missing: ${s.clip.storedPath}`), { code: 'CLIP_MISSING' });
    const count = Math.max(1, Math.ceil((t.end - t.start) * fps) + 1);
    const dir = path.join(config.workspace, '_clipCache', s.clip.sha256.slice(0, 12), `${fps}x${width}x${height}_${Math.round(s.clip.inSec * 1000)}_${count}`);
    if (!(await fileExists(path.join(dir, `f${String(count - 1).padStart(5, '0')}.png`)))) {
      await ensureDir(dir);
      await run(ffmpeg, ['-v', 'error', '-y', '-ss', String(s.clip.inSec), '-i', src, '-t', String(t.end - t.start + 1 / fps),
        '-vf', `fps=${fps},scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height}`,
        '-start_number', '0', path.join(dir, 'f%05d.png')], { maxBuffer: 16 * 1024 * 1024 });
    }
    plan.push({ id, start: t.start, end: t.end, dir, count, fps });
  }
  return {
    frameAt(time) {
      const shot = plan.find(p => time >= p.start && time < p.end) || null;
      if (!shot) return null;
      const idx = Math.min(shot.count - 1, Math.max(0, Math.floor((time - shot.start) * shot.fps + 1e-6)));
      return path.join(shot.dir, `f${String(idx).padStart(5, '0')}.png`);
    }
  };
}
