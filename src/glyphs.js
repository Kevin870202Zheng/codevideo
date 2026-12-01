// Reads the character map (cmap) of a TrueType/OpenType font, so the project can
// check that its text can be drawn with the bound font. Formats 4 and 12 cover
// the Unicode range used for text here; anything else reports "unknown".

const tag = (dv, o) => String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3));

function format4(dv, off) {
  const segX2 = dv.getUint16(off + 6);
  const segs = segX2 / 2;
  const endO = off + 14, startO = endO + segX2 + 2, deltaO = startO + segX2, rangeO = deltaO + segX2;
  return cp => {
    for (let i = 0; i < segs; i++) {
      if (cp > dv.getUint16(endO + 2 * i)) continue;
      const start = dv.getUint16(startO + 2 * i);
      if (cp < start) return 0;
      const delta = dv.getUint16(deltaO + 2 * i);
      const ro = dv.getUint16(rangeO + 2 * i);
      if (ro === 0) return (cp + delta) & 0xFFFF;
      const g = dv.getUint16(rangeO + 2 * i + ro + 2 * (cp - start));
      return g ? (g + delta) & 0xFFFF : 0;
    }
    return 0;
  };
}

function format12(dv, off) {
  const n = dv.getUint32(off + 12);
  return cp => {
    for (let i = 0; i < n; i++) {
      const g = off + 16 + i * 12;
      const start = dv.getUint32(g), end = dv.getUint32(g + 4);
      if (cp >= start && cp <= end) return dv.getUint32(g + 8) + (cp - start);
    }
    return 0;
  };
}

/** Returns hasGlyph(codePoint) -> boolean, or null when the font has no readable cmap. */
export function readGlyphMap(buf) {
  if (!buf || buf.length < 12) return null;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const base = tag(dv, 0) === 'ttcf' ? dv.getUint32(12) : 0;
  const n = dv.getUint16(base + 4);
  let cmapOff = -1;
  for (let i = 0; i < n; i++) {
    const r = base + 12 + i * 16;
    if (tag(dv, r) === 'cmap') cmapOff = dv.getUint32(r + 8);
  }
  if (cmapOff < 0) return null;
  const subs = [];
  const count = dv.getUint16(cmapOff + 2);
  for (let i = 0; i < count; i++) {
    const r = cmapOff + 4 + i * 8;
    const platform = dv.getUint16(r), enc = dv.getUint16(r + 2);
    const off = cmapOff + dv.getUint32(r + 4);
    const fmt = dv.getUint16(off);
    if (fmt === 4 || fmt === 12) subs.push({ platform, enc, off, fmt });
  }
  if (!subs.length) return null;
  const rank = s => (s.platform === 3 && s.enc === 10 && s.fmt === 12) ? 0
    : (s.platform === 3 && s.enc === 1) ? 1
    : (s.platform === 0 && s.fmt === 12) ? 2 : 3;
  subs.sort((a, b) => rank(a) - rank(b));
  const pick = subs[0];
  const lookup = pick.fmt === 12 ? format12(dv, pick.off) : format4(dv, pick.off);
  return cp => lookup(cp) !== 0;
}

/** Characters in `text` that the font cannot draw (whitespace and control characters are ignored). */
export function missingGlyphs(hasGlyph, text) {
  const missing = new Set();
  for (const ch of String(text || '')) {
    const cp = ch.codePointAt(0);
    if (cp <= 0x20 || (cp >= 0x7f && cp <= 0x9f)) continue;
    if (!hasGlyph(cp)) missing.add(ch);
  }
  return [...missing];
}
