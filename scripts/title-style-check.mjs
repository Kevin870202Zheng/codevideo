#!/usr/bin/env node
// Title legibility: titleStyle.outline and titleStyle.shadow are validated,
// off by default, and when on they add dark edges behind the title on a bright frame.
// Runs in a throwaway workspace.
import os from 'node:os';
import path from 'node:path';

const ws = path.join(os.tmpdir(), 'codevideo-title-style-check-' + Date.now());
process.env.CODEVIDEO_WORKSPACE = ws;
process.env.CODEVIDEO_SKIP_WORKBENCH = '1';

const store = await import('../src/store.js');
const { compileScene } = await import('../src/compiler.js');
const { assertValidSpec } = await import('../src/schema.js');
const { openScenePage, closeBrowser } = await import('../src/renderer.js');

const results = [];
const ok = label => { results.push(label); console.log('OK   ' + label); };
const fail = msg => { console.error('FAIL ' + msg); process.exit(1); };

const { projectId: id } = await store.createProject({ title: 'title style', brief: 'title style check', duration: 2, fps: 12 });
const base = (await store.getProject(id)).spec;
const spec = { ...base, duration: 2, fps: 12, aspect: '16:9', audio: { type: 'none' }, sceneMode: 'template', bpm: 96,
  shotOrder: ['a'], shots: { a: { start: 0, end: 2, text: 'Bright footage title' } } };

try { assertValidSpec({ ...spec, titleStyle: { outline: true, shadow: true } }, 'check'); ok('titleStyle {outline, shadow} passes the schema'); }
catch (e) { fail('valid titleStyle rejected: ' + e.message); }
try { assertValidSpec({ ...spec, titleStyle: { outline: 'yes' } }, 'check'); fail('non-boolean outline was accepted'); }
catch { ok('non-boolean outline is rejected by the schema'); }

async function darkTitlePixels(titleStyle) {
  await store.saveSpec(id, { ...spec, titleStyle }, 'title style');
  await store.writeProjectFile(id, 'scene/index.html', compileScene({ ...spec, titleStyle }, { font: null, width: 640, height: 360 }));
  const { page } = await openScenePage(id, { width: 640, height: 360 });
  try {
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 15000 });
    return await page.evaluate(() => {
      // A bright frame: replace the background so only the title's own edges can be dark.
      background = function () { ctx.fillStyle = '#f4f4ef'; ctx.fillRect(0, 0, W, H); };
      renderAt(1.5);
      const img = ctx.getImageData(0, Math.round(H * 0.36), W, Math.round(H * 0.24));
      let dark = 0, sum = 0;
      for (let i = 0; i < img.data.length; i += 4) {
        const lum = 0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2];
        if (lum < 80) dark++;
        sum += lum;
      }
      return { dark, sum };
    });
  } finally {
    await page.close();
  }
}

const off = await darkTitlePixels({});
const outline = await darkTitlePixels({ outline: true });
const shadow = await darkTitlePixels({ shadow: true });
if (off.dark > 40) fail(`title without style already has ${off.dark} dark pixels on a bright frame; test background is wrong`);
ok(`default title on bright frame has no dark edge (${off.dark} dark px)`);
if (outline.dark < off.dark + 200) fail(`outline adds too few dark edge pixels: ${off.dark} -> ${outline.dark}`);
ok(`outline adds a dark edge (${off.dark} -> ${outline.dark} dark px)`);
if (shadow.sum >= off.sum - 2000) fail(`shadow did not darken the title area: luminance sum ${off.sum} -> ${shadow.sum}`);
ok(`shadow adds a soft dark edge (luminance sum ${off.sum} -> ${shadow.sum})`);

await closeBrowser();
console.log(`\nTITLE STYLE CHECK PASSED (${results.length} checks)`);
process.exit(0);
