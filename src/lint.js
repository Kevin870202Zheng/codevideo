import { getProject, projectFileExists } from './store.js';
import { validateSpec } from './schema.js';
import { validateScene } from './validator.js';
import { now } from './util.js';
import { checkTextLayout, checkTextContrast } from './layout.js';
import { loadProjectFont } from './fonts.js';
import { readGlyphMap, missingGlyphs } from './glyphs.js';

function specTexts(spec) {
  const shots = spec.shots && typeof spec.shots === 'object' ? Object.values(spec.shots) : [];
  return [
    ...shots.flatMap(s => [s?.text, s?.caption]),
    ...(Array.isArray(spec.captions) ? spec.captions.map(c => c?.text) : []),
    spec.hook?.text, spec.hook?.cta
  ].filter(x => typeof x === 'string').join('');
}

/**
 * Unified project lint: spec schema + scene structure. Structural errors block
 * rendering; warnings never do. Pass {runtime:true} to also run the double-render
 * determinism check (slower, opens Chrome).
 */
export async function lintProject(id, { runtime = false } = {}) {
  const meta = await getProject(id);
  const spec = meta.spec || {};
  const errors = [];
  const warnings = [];

  const specCheck = validateSpec(spec);
  for (const e of specCheck.errors) errors.push({ scope: 'spec', code: 'SPEC_INVALID', path: e.path, message: e.message });
  for (const w of specCheck.warnings) warnings.push({ scope: 'spec', code: 'SPEC_WARNING', message: w });

  if (!(Number(spec.duration) > 0)) {
    errors.push({ scope: 'spec', code: 'BAD_DURATION', message: 'duration must be greater than 0' });
  }
  if (!Array.isArray(spec.shotOrder) || !spec.shotOrder.length) {
    warnings.push({ scope: 'spec', code: 'NO_SHOTS', message: 'no shotOrder yet; run plan(action:"storyboard") for timed shots' });
  }

  const drawn = specTexts(spec);
  const font = await loadProjectFont(id);
  if (font) {
    const hasGlyph = readGlyphMap(Buffer.from(font.base64, 'base64'));
    const missing = hasGlyph ? missingGlyphs(hasGlyph, drawn) : null;
    if (missing?.length) {
      warnings.push({ scope: 'spec', code: 'GLYPH_MISSING', message: `绑定字体「${font.family}」缺少 ${missing.length} 个字符：${missing.slice(0, 20).join(' ')}，这些字会渲染成空白方框。换一个覆盖更广的字体（asset(action:"bind", target:"font")）。` });
    }
  } else if (/[^\x00-\x7f]/.test(drawn)) {
    warnings.push({ scope: 'spec', code: 'FONT_NOT_BOUND', message: '文字含非 ASCII 字符但未绑定字体；渲染依赖本机系统字体，换一台机器可能不同。用 asset(action:"bind", target:"font") 绑定字体。' });
  }

  const sceneExists = await projectFileExists(id, 'scene/index.html');
  if (!sceneExists) {
    errors.push({ scope: 'scene', code: 'NO_SCENE', message: 'scene/index.html is missing; run scene(action:"build") before rendering' });
  } else {
    const scene = await validateScene(id, { runtime });
    for (const e of scene.errors) errors.push({ scope: 'scene', code: e.rule, file: e.file, line: e.line, message: e.message });
    for (const w of scene.warnings) warnings.push({ scope: 'scene', code: w.rule, file: w.file, message: w.message });
    if (scene.determinism && !scene.determinism.ok) {
      errors.push({ scope: 'scene', code: 'NONDETERMINISTIC', t: scene.determinism.t, message: `same t produced different frames (${scene.determinism.t}s)` });
    }
  }

  if (runtime && sceneExists) {
    const layout = await checkTextLayout(id);
    if (layout.error) errors.push({ scope: 'scene', code: 'LAYOUT_UNAVAILABLE', message: layout.error });
    if (layout.fontError) errors.push({ scope: 'scene', code: 'FONT_LOAD_FAILED', message: layout.fontError });
    for (const v of layout.violations || []) {
      errors.push({ scope: 'scene', code: 'TEXT_OVERFLOW', t: v.t, message: `${v.edge} edge by ${v.over}px at t=${v.t}s: "${v.text}"` });
    }
    const contrast = await checkTextContrast(id);
    for (const v of contrast.violations || []) {
      warnings.push({ scope: 'scene', code: 'TEXT_LOW_CONTRAST', t: v.t, message: `contrast ${v.ratio}:1 at t=${v.t}s${v.outlined ? '' : ' (no outline)'}: "${v.text}" — below 3:1; add titleStyle.outline or darken the background` });
    }
  }

  return {
    projectId: id,
    revision: meta.revision,
    stage: meta.stage,
    ok: errors.length === 0,
    blocking: errors.length > 0,
    errors,
    warnings,
    runtime,
    checkedAt: now()
  };
}
