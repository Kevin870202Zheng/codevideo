import fsp from 'node:fs/promises';
import path from 'node:path';
import { getProject, projectDir } from './store.js';

/**
 * The project's bound font (spec.font, set by asset.bind target "font") as the
 * compiler expects it. Returns null when the project uses the system stack.
 */
export async function loadProjectFont(projectId) {
  const { spec } = await getProject(projectId);
  if (!spec.font?.storedPath) return null;
  const abs = path.join(projectDir(projectId), ...String(spec.font.storedPath).split('/'));
  let buf;
  try { buf = await fsp.readFile(abs); }
  catch { throw Object.assign(new Error(`Bound font missing: ${spec.font.storedPath}. Re-run asset.bind(target:"font").`), { code: 'FONT_MISSING' }); }
  return { family: spec.font.family || 'Embedded', base64: buf.toString('base64'), bytes: buf.length };
}
