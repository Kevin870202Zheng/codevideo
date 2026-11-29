import path from 'node:path';
import fsp from 'node:fs/promises';
import { config, log } from './config.js';
import { synthWav } from './renderer.js';

const LICENSE = 'CC0 1.0 — generated deterministically in code by @codevideo/mcp; no third-party audio.';

const DEFS = {
  riser: { dur: 1.6, events: [{ t: 0, type: 'sweep', dur: 1.6, gain: 0.45, freq: 120, freq2: 2400 }] },
  impact: { dur: 1.4, events: [{ t: 0, type: 'impact', dur: 1.4, gain: 0.55 }] },
  whoosh: { dur: 1.0, events: [{ t: 0, type: 'sweep', dur: 1.0, gain: 0.3, freq: 900, freq2: 90 }, { t: 0, type: 'shaker', dur: 1.0, gain: 0.22 }] },
  click: { dur: 0.12, events: [{ t: 0, type: 'hat', dur: 0.05, gain: 0.5 }, { t: 0.02, type: 'tone', dur: 0.08, gain: 0.2, freq: 880 }] },
  subdrop: { dur: 1.2, events: [{ t: 0, type: 'bass', dur: 1.2, gain: 0.5, freq: 38 }, { t: 0, type: 'impact', dur: 1.2, gain: 0.22 }] },
  shaker: { dur: 0.4, events: [{ t: 0, type: 'shaker', dur: 0.35, gain: 0.4 }] },
  chord: { dur: 2.0, events: [220, 261.63, 329.63].map((f, i) => ({ t: 0, type: 'pad', dur: 2.0, gain: 0.28, freq: f, pan: -0.5 + i * 0.5 })) }
};

export function sampleDir() { return path.join(config.workspace, '_samples'); }

export async function ensureSamples() {
  const dir = sampleDir();
  await fsp.mkdir(dir, { recursive: true });
  const files = [];
  for (const [name, def] of Object.entries(DEFS)) {
    const p = path.join(dir, name + '.wav');
    await fsp.writeFile(p, synthWav(def.events, def.dur, 44100, { reverb: 0.2, widen: 0.2 }));
    files.push({ name, path: p, seconds: def.dur });
  }
  await fsp.writeFile(path.join(dir, 'LICENSE.txt'), LICENSE + '\n', 'utf8');
  return files;
}

export async function listSamples() {
  const dir = sampleDir();
  const files = [];
  for (const name of Object.keys(DEFS)) {
    const p = path.join(dir, name + '.wav');
    try {
      const st = await fsp.stat(p);
      files.push({ name, path: p, bytes: st.size, seconds: DEFS[name].dur });
    } catch { /* not generated yet */ }
  }
  return { dir, license: LICENSE, files };
}
