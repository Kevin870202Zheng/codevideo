import { styleRead } from './styles.js';
import { compileScene } from './compiler.js';
import { loadProjectFont } from './fonts.js';
import { writeProjectFile } from './store.js';

// The one place a template scene is compiled from spec.json. scene.build and the
// timeline (layout edits) both call it, so the picture always matches the spec.
export async function compileTemplateScene(projectId, spec) {
  let style = null;
  if (spec.styleIds?.[0]) { try { style = await styleRead(spec.styleIds[0]); } catch { /* optional */ } }
  const font = await loadProjectFont(projectId);
  const vertical = spec.aspect === '9:16';
  const square = spec.aspect === '1:1';
  const source = compileScene(spec, {
    style, font,
    width: vertical || square ? 1080 : 1920,
    height: vertical ? 1920 : square ? 1080 : 1080
  });
  await writeProjectFile(projectId, 'scene/index.html', source);
  return source;
}
