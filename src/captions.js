import { getProject, saveSpec, nextRevision } from './store.js';
import { assertValidSpec } from './schema.js';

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

export async function setCaptions(projectId, { cues = null, srt = null, clear = false, note = '' } = {}) {
  const meta = await getProject(projectId);
  const duration = Number(meta.spec?.duration || 15);
  const next = clear ? [] : validateCues(srt ? parseSrt(srt) : (cues || []), duration);
  const spec = JSON.parse(JSON.stringify(meta.spec || {}));
  spec.captions = next;
  assertValidSpec(spec, 'spec.captions');
  await saveSpec(projectId, spec, `captions: ${next.length} cue(s)${note ? ' · ' + note : ''}`);
  const revision = await nextRevision(projectId, `captions ${next.length}`);
  return { ok: true, projectId, revision, applied: true, count: next.length, captions: next };
}
