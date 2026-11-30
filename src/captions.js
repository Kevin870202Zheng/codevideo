import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { getProject, saveSpec, nextRevision, projectDir } from './store.js';
import { assertValidSpec } from './schema.js';
import { findFfmpeg } from './config.js';
import { probeAudio } from './video.js';

const run = promisify(execFile);

// Caption cues with explicit times. Timing comes from the person who knows the
// voice (an SRT typed or pasted in), not from speech recognition: this product does
// not run models. Cues are drawn by the template renderer while t is inside them.

const MAX_CUES = 200;
const MAX_CHARS = 120;
const TIME_RE = /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/;

function ms(h, m, s, f) { return Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(String(f).padEnd(3, '0')) / 1000; }

function bad(code, message) { return Object.assign(new Error(message), { code }); }

export function parseSrt(text) {
  const src = String(text || '').replace(/\r/g, '').trim();
  if (!src) throw bad('CAPTION_INVALID', 'empty SRT');
  const cues = [];
  for (const block of src.split(/\n\s*\n/)) {
    const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
    const at = lines.findIndex(l => l.includes('-->'));
    if (at < 0) throw bad('CAPTION_INVALID', `no timing line in block: "${lines.join(' / ').slice(0, 80)}"`);
    const m = lines[at].match(TIME_RE);
    if (!m) throw bad('CAPTION_INVALID', `bad timing line: "${lines[at]}"`);
    cues.push({
      t0: Math.round(ms(m[1], m[2], m[3], m[4]) * 1000) / 1000,
      t1: Math.round(ms(m[5], m[6], m[7], m[8]) * 1000) / 1000,
      text: lines.slice(at + 1).join(' ').trim()
    });
  }
  return cues;
}

export function validateCues(cues, duration) {
  if (!Array.isArray(cues)) throw bad('CAPTION_INVALID', 'cues must be an array');
  if (cues.length > MAX_CUES) throw bad('CAPTION_INVALID', `at most ${MAX_CUES} cues`);
  const sorted = cues.slice().sort((a, b) => a.t0 - b.t0);
  sorted.forEach((c, i) => {
    if (!(c.t0 >= 0) || !(c.t1 > c.t0)) throw bad('CAPTION_INVALID', `cue ${i + 1}: need 0 <= t0 < t1`);
    if (c.t1 > duration + 0.01) throw bad('CAPTION_INVALID', `cue ${i + 1} ends at ${c.t1}s, past the ${duration}s video`);
    const text = String(c.text || '').trim();
    if (!text || text.length > MAX_CHARS) throw bad('CAPTION_INVALID', `cue ${i + 1}: text must be 1-${MAX_CHARS} characters`);
    if (i > 0 && c.t0 < sorted[i - 1].t1 - 1e-6) throw bad('CAPTION_INVALID', `cues ${i} and ${i + 1} overlap; one caption is shown at a time`);
  });
  return sorted.map(c => ({ t0: Math.round(c.t0 * 1000) / 1000, t1: Math.round(c.t1 * 1000) / 1000, text: String(c.text).trim() }));
}

/**
 * Speech segments of a voice file, from silence detection (no recognition). A
 * segment is the stretch between two silences; very short blips are dropped.
 */
export async function speechSegments(file, { noiseDb = -35, minSilence = 0.3, minSpeech = 0.15 } = {}) {
  const ffmpeg = findFfmpeg();
  const info = await probeAudio(file);
  const duration = Number(info.durationSec || 0);
  const { stderr } = await run(ffmpeg, ['-hide_banner', '-nostats', '-i', file, '-af', `silencedetect=noise=${noiseDb}dB:d=${minSilence}`, '-f', 'null', '-'], { maxBuffer: 16 * 1024 * 1024 }).catch(e => ({ stderr: String(e.stderr || '') }));
  const silences = [];
  let open = null;
  for (const line of String(stderr).split('\n')) {
    const a = line.match(/silence_start:\s*(-?[\d.]+)/);
    const b = line.match(/silence_end:\s*(-?[\d.]+)/);
    if (a) open = Number(a[1]);
    if (b && open != null) { silences.push([open, Number(b[1])]); open = null; }
  }
  const segs = [];
  let cursor = 0;
  for (const [s0, s1] of silences) {
    if (s0 - cursor >= minSpeech) segs.push({ t0: round(cursor), t1: round(s0) });
    cursor = Math.max(cursor, s1);
  }
  if (duration - cursor >= minSpeech) segs.push({ t0: round(cursor), t1: round(duration) });
  return { duration: round(duration), segments: segs };
}

function round(n) { return Math.round(Number(n) * 1000) / 1000; }

/** Pair caption lines with speech segments in order. Refuses when the counts differ. */
export async function alignToVoice(projectId, lines) {
  const meta = await getProject(projectId);
  if (!meta.spec?.voice) throw bad('CAPTION_ALIGN_NO_VOICE', 'bind a voice track first (asset.bind target voice)');
  const file = path.join(projectDir(projectId), ...String(meta.spec.voice.storedPath).split('/'));
  const off = Number(meta.spec.voice.offsetSec || 0);
  const { segments } = await speechSegments(file);
  const shifted = segments.map(sg => ({ t0: round(sg.t0 + off), t1: round(sg.t1 + off) }));
  if (shifted.length !== lines.length) {
    throw Object.assign(new Error(`found ${shifted.length} speech segment(s) for ${lines.length} line(s); add or remove lines, or adjust the voice file, then align again`), { code: 'CAPTION_ALIGN_MISMATCH', segments: shifted });
  }
  return shifted.map((sg, i) => ({ t0: sg.t0, t1: sg.t1, text: String(lines[i]).trim() }));
}

const STYLE_KEYS = ['position', 'outline', 'size', 'anchor'];

export async function setCaptions(projectId, { cues = null, srt = null, align = null, clear = false, style = null, note = '' } = {}) {
  const meta = await getProject(projectId);
  const duration = Number(meta.spec?.duration || 15);
  let next = null;
  if (!style || clear || cues || srt || align) {
    if (clear) next = [];
    else if (align) next = validateCues(await alignToVoice(projectId, align), duration);
    else next = validateCues(srt ? parseSrt(srt) : (cues || []), duration);
  }
  const spec = JSON.parse(JSON.stringify(meta.spec || {}));
  if (next) spec.captions = next;
  if (style) {
    for (const k of Object.keys(style)) if (!STYLE_KEYS.includes(k)) throw bad('CAPTION_INVALID', `unknown caption style key ${k}`);
    if (style.anchor !== undefined && style.anchor !== null) {
      const x = Number(style.anchor.x), y = Number(style.anchor.y);
      if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) throw bad('CAPTION_INVALID', 'anchor x and y must be between 0 and 1');
      style = { ...style, anchor: { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 } };
    }
    const merged = { ...(spec.captionStyle || {}), ...style };
    if (style.anchor === null) delete merged.anchor;
    spec.captionStyle = merged;
  }
  assertValidSpec(spec, 'spec.captions');
  const count = spec.captions?.length || 0;
  await saveSpec(projectId, spec, `captions: ${count} cue(s)${style ? ' · style' : ''}${note ? ' · ' + note : ''}`);
  const revision = await nextRevision(projectId, `captions ${count}`);
  return { ok: true, projectId, revision, applied: true, count, captions: spec.captions || [], captionStyle: spec.captionStyle || null };
}
