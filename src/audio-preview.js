// Make sound legible to a text/vision agent that cannot listen: render the
// score to a WAV, then return spectrogram + waveform images and measured
// loudness / section metrics. Never writes to the project.
import path from 'node:path';
import fsp from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { config, findFfmpeg } from './config.js';
import { setPath } from './util.js';
import { getProject } from './store.js';
import { compileScore } from './score.js';
import { synthWav } from './renderer.js';

const exec = promisify(execFile);

function applyEdits(spec, edits = []) {
  const out = JSON.parse(JSON.stringify(spec || {}));
  for (const e of edits) {
    if (!e || typeof e.path !== 'string') throw Object.assign(new Error('scoreEdits need {path,value}'), { code: 'BAD_EDIT' });
    setPath(out, e.path, e.value);
  }
  return out;
}

async function measure(wav) {
  const ffmpeg = findFfmpeg();
  const { stderr } = await exec(ffmpeg, ['-hide_banner', '-i', wav, '-af', 'volumedetect', '-f', 'null', '-'], { maxBuffer: 8 * 1024 * 1024 }).catch(e => ({ stderr: e.stderr || String(e.message) }));
  const text = String(stderr || '');
  const mean = /mean_volume:\s*([-\d.]+) dB/.exec(text);
  const max = /max_volume:\s*([-\d.]+) dB/.exec(text);
  return { meanDb: mean ? Number(mean[1]) : null, peakDb: max ? Number(max[1]) : null };
}

async function picture(wav, filter, width, height) {
  const ffmpeg = findFfmpeg();
  const out = wav.replace(/\.wav$/, `-${filter}.png`);
  const opts = filter === 'showwavespic' ? `s=${width}x${height}` : `s=${width}x${height}:legend=0`;
  await exec(ffmpeg, [
    '-y', '-loglevel', 'error', '-i', wav,
    '-filter_complex', `${filter}=${opts}`,
    '-frames:v', '1', out
  ], { maxBuffer: 8 * 1024 * 1024 });
  return (await fsp.readFile(out)).toString('base64');
}

/** Score -> audible-data view for an agent: images + numbers, no audio claim. */
export async function visualizeScore(projectId, { scoreEdits = [], width = 1200, height = 520 } = {}) {
  const meta = await getProject(projectId);
  const spec = applyEdits(meta.spec || {}, scoreEdits);
  const duration = Number(spec.duration || 15);
  const bpm = Number(spec.bpm || 100);
  const score = spec.score || {};
  const compiled = compileScore(score, duration, bpm);
  const dir = path.join(config.workspace, '_previewAudio');
  await fsp.mkdir(dir, { recursive: true });
  const stamp = `${projectId}_${Date.now()}`;
  const wav = path.join(dir, `${stamp}.wav`);
  await fsp.writeFile(wav, synthWav(compiled.events, duration, 44100, compiled.fx));

  try {
    const stats = await measure(wav);
    const spectrogram = await picture(wav, 'showspectrumpic', width, height).catch(() => null);
    const waveform = await picture(wav, 'showwavespic', width, Math.round(height / 3)).catch(() => null);
    const sections = (Array.isArray(spec.score?.sections) ? spec.score.sections : []).map(s => ({
      t: s.t, energy: s.energy ?? null, layers: s.layers || []
    }));
    return {
      result: {
        ok: true, projectId, revision: meta.revision, duration, bpm,
        mode: spec.score ? 'spec.score' : 'generatedScore',
        events: compiled.count, sectionCount: compiled.sections || 0, sections, fx: compiled.fx, master: compiled.master,
        loudness: stats,
        note: 'Agent cannot listen; these are measured signals and images of the synthesized score. Nothing was written to the project.'
      },
      images: [
        ...(spectrogram ? [{ data: spectrogram, mimeType: 'image/png', label: 'spectrogram' }] : []),
        ...(waveform ? [{ data: waveform, mimeType: 'image/png', label: 'waveform' }] : [])
      ]
    };
  } finally {
    for (const f of await fsp.readdir(dir).catch(() => [])) {
      if (f.startsWith(stamp)) await fsp.rm(path.join(dir, f), { force: true }).catch(() => {});
    }
  }
}
