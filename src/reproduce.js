import crypto from 'node:crypto';
import { getProject, readProjectFile, writeProjectFile } from './store.js';
import { renderSegment } from './renderer.js';
import { now } from './util.js';

// Reproduction check: re-render the project on this machine with the settings the
// source recorded, compare every frame hash, and write the verdict. A mismatch is
// information, not an error: it says this machine does not reproduce the source.

function digestOf(hashes) {
  return crypto.createHash('sha256').update(hashes.join('')).digest('hex');
}

async function readJsonOrNull(projectId, rel) {
  try { return JSON.parse(await readProjectFile(projectId, rel)); } catch { return null; }
}

export async function reproduceRender(projectId, { revision = null } = {}) {
  const meta = await getProject(projectId);
  const rev = revision || meta.revision;
  // An imported project carries the source record at render/; a project rendered
  // here carries it with the revision that produced the frames.
  const record = (await readJsonOrNull(projectId, 'render/frames.json'))
    || (await readJsonOrNull(projectId, `renders/${rev}/frames.json`));
  if (!record || !Array.isArray(record.frameHashes)) {
    throw Object.assign(new Error('no render/frames.json: render this project, or import an archive that carries one'), { code: 'REPRODUCE_NO_RECORD' });
  }
  const source = await readJsonOrNull(projectId, 'render/source.json');
  const duration = Number(meta.spec?.duration || 0);
  const result = await renderSegment(projectId, { profile: record.profile || {}, revision: rev, range: [0, duration] });
  const actual = result.frameHashes || [];
  const actualDigest = digestOf(actual);
  let firstMismatch = null;
  for (let i = 0; i < Math.max(actual.length, record.frameHashes.length); i++) {
    if (record.frameHashes[i] !== actual[i]) { firstMismatch = i; break; }
  }
  const match = actualDigest === record.digest && actual.length === record.frames;
  const report = {
    ok: true, projectId, revision: rev, match,
    expected: { digest: record.digest, frames: record.frames, profile: record.profile, fps: record.fps, width: record.width, height: record.height },
    actual: { digest: actualDigest, frames: actual.length, fps: result.fps, width: result.width, height: result.height },
    firstMismatchFrame: firstMismatch,
    source: source ? { revision: source.source?.revision || null, projectId: source.source?.projectId || null } : null,
    environmentDifferences: source?.environment?.differences || [],
    checkedAt: now()
  };
  await writeProjectFile(projectId, 'render/reproduce.json', JSON.stringify(report, null, 2));
  return report;
}
