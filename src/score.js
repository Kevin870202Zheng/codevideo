/**
 * Declarative score compiler.
 *
 * A score is data, not scene code:
 *   { key, bpm, swing, humanize, sections:[{t, chords, layers, energy}], fx:{...} }
 * It compiles to the same deterministic event list that synthWav() consumes.
 */

const CHORDS = {
  maj: [0, 4, 7], min: [0, 3, 7], maj7: [0, 4, 7, 11], min7: [0, 3, 7, 10],
  maj9: [0, 4, 7, 11, 14], min9: [0, 3, 7, 10, 14], dom7: [0, 4, 7, 10],
  sus4: [0, 5, 7], add9: [0, 4, 7, 14], power: [0, 7, 12], dim: [0, 3, 6]
};
const PC = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };

function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const freq = midi => 440 * Math.pow(2, (midi - 69) / 12);

function parseChord(name, octave = 4) {
  const m = /^([A-G][#b]?)(.*)$/.exec(String(name || 'Am').trim());
  if (!m) return { root: 57, notes: [57, 60, 64] };
  const pc = PC[m[1]] ?? 9;
  const quality = m[2] || 'min';
  const intervals = CHORDS[quality] || CHORDS.min;
  const root = 12 * (octave + 1) + pc;
  return { root, notes: intervals.map(i => root + i) };
}

/** Snap a time to the nearest musical grid position. */
export function snapTime(t, bpm, grid = 'bar') {
  const beat = 60 / Number(bpm || 100);
  const unit = grid === 'bar' ? beat * 4 : grid === 'beat' ? beat : grid === '8th' ? beat / 2 : 0;
  return unit ? Math.round(t / unit) * unit : t;
}

export function compileScore(score = {}, duration = 30, bpm = 100) {
  const bpmN = Number(score.bpm || bpm || 100);
  const beat = 60 / bpmN;
  const bar = beat * 4;
  const swing = Number(score.swing || 0);
  const humanize = Number(score.humanize || 0);
  const align = score.align || 'off';
  const sections = Array.isArray(score.sections) && score.sections.length
    ? score.sections
    : [{ t: 0, chords: ['Am9'], layers: ['pad', 'kick', 'bass', 'hat', 'arp'], energy: 0.7 }];

  const rnd = mulberry32(0x5C0FE);
  const events = [];
  const push = (t, type, dur, gain, extra = {}) => {
    if (t < 0 || t >= duration) return;
    const e = { t: Number(t.toFixed(3)), type, dur: Number(Math.min(dur, duration - t).toFixed(3)), gain: Number(gain.toFixed(4)) };
    Object.assign(e, extra);
    events.push(e);
  };
  const jitter = amount => (rnd() * 2 - 1) * amount;

  for (let si = 0; si < sections.length; si++) {
    const sec = sections[si];
    const rawStart = Number(sec.t || 0);
    const start = align === 'off' ? rawStart : snapTime(rawStart, bpmN, align);
    const end = si + 1 < sections.length
      ? (align === 'off' ? Number(sections[si + 1].t || duration) : snapTime(Number(sections[si + 1].t || duration), bpmN, align))
      : duration;
    const layers = sec.layers || ['pad'];
    const energy = Number(sec.energy ?? 0.7);
    const chords = sec.chords?.length ? sec.chords : ['Am9'];
    const chordCount = Math.max(1, Math.ceil((end - start) / (bar * 2)));
    const has = name => layers.includes(name);

    // section hit: reverse swell before the cut + impact on the cut
    if (si > 0 && score.transition?.riser !== false) {
      push(Math.max(0, start - beat * 2), 'sweep', beat * 2, 0.13 + 0.05 * energy, { freq: 260, freq2: 1800, pan: si % 2 ? 0.45 : -0.45 });
    }
    if (si > 0 && score.transition?.impact !== false) {
      push(start, 'impact', 0.9, 0.26 + 0.08 * energy);
    }

    for (let c = 0; c < chordCount; c++) {
      const cs = start + c * bar * 2;
      const ce = Math.min(end, cs + bar * 2);
      const chord = parseChord(chords[c % chords.length], 4);
      const bassChord = parseChord(chords[c % chords.length], 2);

      if (has('pad')) {
        chord.notes.forEach((n, k) => {
          push(cs, 'pad', ce - cs, 0.055 + 0.02 * energy, {
            freq: freq(n), pan: -0.7 + (k / Math.max(1, chord.notes.length - 1)) * 1.4
          });
        });
      }
      if (has('sub')) push(cs, 'bass', bar * 1.6, 0.19 + 0.04 * energy, { freq: freq(bassChord.root) });
      if (has('counter')) push(cs + bar, 'pad', bar, 0.05, { freq: freq(chord.notes[1] + 12), pan: 0.5 });
      // Ambience: continuous beds for rain / traffic / wind. Long events with
      // slow envelopes; synthWav renders them as filtered, seeded noise beds.
      if (has('ambient') || has('rain') || has('traffic')) {
        const ambDur = Math.min(ce - cs, bar * 2);
        if (has('ambient') || has('rain')) {
          push(cs, 'ambient', ambDur, Number(score.ambience?.rain ?? 0.16), {
            kind: 'rain', freq: 900, freq2: 180, pan: -0.35, ph: rnd() * 6.28
          });
        }
        if (has('ambient') || has('traffic')) {
          push(cs, 'ambient', ambDur, Number(score.ambience?.traffic ?? 0.12), {
            kind: 'traffic', freq: 220, freq2: 90, pan: 0.35, ph: rnd() * 6.28
          });
        }
      }
      if (has('wind')) push(cs, 'ambient', Math.min(ce - cs, bar * 2), Number(score.ambience?.wind ?? 0.1), {
        kind: 'wind', freq: 400, freq2: 120, pan: 0, ph: rnd() * 6.28
      });

      const beatCount = Math.max(1, Math.floor((ce - cs) / beat));
      for (let b = 0; b < beatCount; b++) {
        const bt = cs + b * beat + jitter(humanize);
        if (has('kick') && (energy >= 0.6 || b % 2 === 0)) push(bt, 'kick', 0.22, 0.29 + 0.04 * energy);
        if (has('snare') && energy >= 0.55 && b % 4 === 2) push(bt, 'snare', 0.18, 0.16);
        if (has('bass')) {
          const pat = [0, 0, 7, 0, 3, 0, 7, 5][b % 8];
          push(bt, 'bass', beat * 0.86, 0.18 + 0.04 * energy, { freq: freq(bassChord.root + pat) });
        }
        if (has('hat')) {
          push(bt, 'hat', 0.05, 0.07, { pan: b % 2 ? 0.28 : -0.28 });
          push(bt + beat / 2 + swing * beat * 0.5, 'hat', 0.04, 0.045, { pan: b % 2 ? -0.4 : 0.4 });
        }
        if (has('shaker')) {
          push(bt + beat * 0.25, 'shaker', 0.085, 0.045, { pan: 0.38 });
          push(bt + beat * 0.75, 'shaker', 0.075, 0.04, { pan: -0.38 });
        }
        if (has('arp')) {
          const note = chord.notes[(b + (si % 3)) % chord.notes.length] + 12;
          push(bt + beat * 0.5, 'tone', beat * 0.8, 0.055 + 0.015 * energy, { freq: freq(note), pan: b % 2 ? 0.46 : -0.46 });
        }
        if (has('pluck')) {
          const note = chord.notes[(b * 3) % chord.notes.length];
          push(bt, 'pluck', beat * 0.7, 0.075, { freq: freq(note + 12), pan: jitter(0.4) });
        }
      }
    }
  }

  // final resolve
  if (score.outro !== false) {
    const last = parseChord(score.sections?.[score.sections.length - 1]?.chords?.[0] || 'Am9', 4);
    last.notes.forEach((n, k) => push(duration - 3.2, 'pad', 3.2, 0.075, { freq: freq(n), pan: -0.5 + k * 0.35 }));
    push(duration - 0.8, 'impact', 0.8, 0.16);
  }

  return {
    events: events.sort((a, b) => a.t - b.t),
    fx: Object.assign({ reverb: 0.22, delay: 0, sidechain: 0.3, saturation: 0.12, widen: 0.25 }, score.fx || {}),
    master: Object.assign({ target: -16, tp: -1.5, lra: 11 }, score.master || {}),
    bpm: bpmN, sections: sections.length, count: events.length
  };
}
