#!/usr/bin/env node
// Glyph coverage: text the bound font cannot draw is reported, text it can draw
// passes, and a project with no bound font but non-Latin text is flagged.
// Runs in a throwaway workspace.
import os from 'node:os';
import path from 'node:path';
import fsp from 'node:fs/promises';

const ws = path.join(os.tmpdir(), 'codevideo-glyph-check-' + Date.now());
process.env.CODEVIDEO_WORKSPACE = ws;
process.env.CODEVIDEO_SKIP_WORKBENCH = '1';

const FONT = path.resolve('vendor/fonts/NotoSansSC-Subset.ttf');
const LICENCE = 'OFL-1.1 (Noto Sans SC)';

const store = await import('../src/store.js');
const assets = await import('../src/library.js');
const { lintProject } = await import('../src/lint.js');
const { readGlyphMap, missingGlyphs } = await import('../src/glyphs.js');

const results = [];
const ok = label => { results.push(label); console.log('OK   ' + label); };
const fail = msg => { console.error('FAIL ' + msg); process.exit(1); };

async function makeProject(shotText) {
  const { projectId: id } = await store.createProject({ title: 'glyphs', brief: 'glyph check', duration: 4, fps: 12 });
  const base = (await store.getProject(id)).spec;
  const spec = { ...base, duration: 4, fps: 12, aspect: '16:9', audio: { type: 'none' }, sceneMode: 'template', bpm: 96,
    shotOrder: ['a'], shots: { a: { start: 0, end: 4, text: shotText } } };
  await store.saveSpec(id, spec, 'setup');
  await store.nextRevision(id, 'setup');
  return id;
}

const bytes = await fsp.readFile(FONT);
const hasGlyph = readGlyphMap(bytes);
if (!hasGlyph) fail('could not read the cmap of the bundled font');
if (!hasGlyph(0x5496) || !hasGlyph(0x41)) fail('bundled font should draw 咖 and A');
if (hasGlyph(0x20000)) fail('bundled font should not draw U+20000');
ok('cmap reader: bundled font draws 咖 and A, not U+20000');

const probe = missingGlyphs(hasGlyph, '咖啡 A, 𠀀 ');
if (probe.join('') !== '𠀀') fail('missingGlyphs wrong: ' + JSON.stringify(probe));
ok('missingGlyphs ignores spaces and reports only the undrawable character');

const withFont = await makeProject('咖啡慢慢开始');
const reg = await assets.addAsset({ kind: 'font', projectId: withFont, filename: 'NotoSansSC-Subset.ttf', name: 'Noto Sans SC', dataBase64: bytes.toString('base64'), license: LICENCE, author: 'Google Fonts', source: 'github.com/google/fonts ofl/notosanssc' });
await assets.bindAsset(withFont, reg.asset.id, 'font', { family: 'Noto Sans SC' });
const clean = await lintProject(withFont);
if (clean.warnings.some(w => w.code === 'GLYPH_MISSING')) fail('covered text reported as missing: ' + JSON.stringify(clean.warnings));
ok('text the bound font draws produces no GLYPH_MISSING');

const rare = await makeProject('咖啡慢慢开始 𠀀');
const reg2 = await assets.addAsset({ kind: 'font', projectId: rare, filename: 'NotoSansSC-Subset.ttf', name: 'Noto Sans SC', dataBase64: bytes.toString('base64'), license: LICENCE, author: 'Google Fonts', source: 'github.com/google/fonts ofl/notosanssc' });
await assets.bindAsset(rare, reg2.asset.id, 'font', { family: 'Noto Sans SC' });
const gapped = await lintProject(rare);
const gw = gapped.warnings.find(w => w.code === 'GLYPH_MISSING');
if (!gw || !gw.message.includes('𠀀')) fail('undrawable character not reported: ' + JSON.stringify(gapped.warnings));
ok('an undrawable character is reported as GLYPH_MISSING (warning, not an error)');
if (gapped.errors.some(e => e.code === 'GLYPH_MISSING')) fail('glyph gaps were reported as errors');
ok('glyph gaps do not block rendering');

const unbound = await makeProject('咖啡慢慢开始');
const u = await lintProject(unbound);
if (!u.warnings.some(w => w.code === 'FONT_NOT_BOUND')) fail('non-Latin text without a bound font not flagged');
ok('non-Latin text without a bound font is flagged FONT_NOT_BOUND');

console.log(`\nGLYPH CHECK PASSED (${results.length} checks)`);
process.exit(0);
