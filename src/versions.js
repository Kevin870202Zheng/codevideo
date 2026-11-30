import path from 'node:path';
import zlib from 'node:zlib';
import fsp from 'node:fs/promises';
import { getProject, projectDir, appendDecision, nextRevision, writeProjectFile } from './store.js';
import { ensureDir, writeJson, readJson, fileExists, sha256, now, humanBytes } from './util.js';
import { log } from './config.js';

// Content-addressed revision snapshots.
//
//   <project>/_snapshots/<revision>.json      manifest: path -> sha256
//   <project>/_snapshots/blobs/<sha256>.gz    gzipped file bytes, deduplicated
//
// Snapshots cover spec.json and scene/**. Blobs are gzipped because generated
// scene HTML embeds assets as data URLs; identical files are stored once, so a
// revision only pays for what actually changed.
//
// Restoring writes the files back and creates a NEW revision. History is never
// rewritten, so a restore can itself be rolled back.

const SNAP = '_snapshots';
const BLOB = '_snapshots/blobs';
const MAX_PROBLEMS = 8;

function snapshotRoot(id) { return path.join(projectDir(id), SNAP); }
function blobRoot(id) { return path.join(projectDir(id), BLOB); }
function manifestPath(id, revision) { return path.join(snapshotRoot(id), `${revision}.json`); }
function blobPath(id, hash) { return path.join(blobRoot(id), `${hash}.gz`); }

async function walk(dir, prefix = '') {
  const out = [];
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...await walk(path.join(dir, e.name), rel));
    else if (e.isFile()) out.push(rel);
  }
  return out;
}

export async function collectSnapshotFiles(id) {
  const root = projectDir(id);
  const files = [];
  if (await fileExists(path.join(root, 'spec.json'))) files.push('spec.json');
  const scene = await walk(path.join(root, 'scene'), 'scene');
  files.push(...scene.sort());
  return files;
}

export async function captureSnapshot(id, revision, { note = '' } = {}) {
  const rev = revision || (await getProject(id)).revision;
  const root = projectDir(id);
  const blobs = blobRoot(id);
  await ensureDir(blobs);
  const files = [];
  let storedBytes = 0;
  for (const rel of await collectSnapshotFiles(id)) {
    const abs = path.join(root, ...rel.split('/'));
    let buf;
    try { buf = await fsp.readFile(abs); } catch { continue; }
    const hash = sha256(buf);
    const target = blobPath(id, hash);
    if (!(await fileExists(target))) {
      const gz = zlib.gzipSync(buf, { level: 9 });
      await fsp.writeFile(target, gz);
      storedBytes += gz.length;
    }
    files.push({ path: rel, sha256: hash, bytes: buf.length });
  }
  const manifest = {
    version: 1,
    revision: rev,
    capturedAt: now(),
    note,
    encoding: 'gzip',
    files,
    totalBytes: files.reduce((n, f) => n + f.bytes, 0),
    storedBytes,
    counts: {
      spec: files.filter(f => f.path === 'spec.json').length,
      scene: files.filter(f => f.path.startsWith('scene/')).length
    }
  };
  await writeJson(manifestPath(id, rev), manifest);
  return manifest;
}

export async function readManifest(id, revision) {
  return readJson(manifestPath(id, revision), null);
}

async function readBlob(id, hash) {
  const gz = await fsp.readFile(blobPath(id, hash));
  return zlib.gunzipSync(gz);
}

async function verifyManifest(id, manifest, { deep = true } = {}) {
  const problems = [];
  if (!manifest) return { restorable: false, problems: ['snapshot manifest missing'] };
  if (!Array.isArray(manifest.files) || !manifest.files.length) problems.push('snapshot has no files');
  for (const file of manifest.files || []) {
    const blob = blobPath(id, file.sha256);
    let st;
    try { st = await fsp.stat(blob); } catch { problems.push(`${file.path}: blob ${file.sha256.slice(0, 12)}… missing`); continue; }
    if (deep) {
      try {
        const buf = await readBlob(id, file.sha256);
        if (buf.length !== file.bytes) problems.push(`${file.path}: size ${buf.length} != ${file.bytes}`);
        else if (sha256(buf) !== file.sha256) problems.push(`${file.path}: content hash mismatch`);
      } catch (e) {
        problems.push(`${file.path}: blob unreadable (${e.message})`);
      }
    }
    if (problems.length >= MAX_PROBLEMS) break;
  }
  return { restorable: problems.length === 0, problems };
}

export async function listVersions(id, { deep = true } = {}) {
  const meta = await getProject(id);
  let names = [];
  try { names = (await fsp.readdir(snapshotRoot(id))).filter(n => n.endsWith('.json')); } catch { names = []; }
  const revisions = names
    .map(n => n.slice(0, -5))
    .filter(r => /^r\d+$/.test(r))
    .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  const versions = [];
  for (const rev of revisions) {
    const manifest = await readManifest(id, rev);
    const check = await verifyManifest(id, manifest, { deep });
    versions.push({
      revision: rev,
      current: rev === meta.revision,
      capturedAt: manifest?.capturedAt || null,
      note: manifest?.note || '',
      specHash: manifest?.files?.find(f => f.path === 'spec.json')?.sha256 || null,
      sceneFiles: manifest?.counts?.scene ?? null,
      files: manifest?.files?.length ?? 0,
      bytes: manifest?.totalBytes ?? 0,
      storedBytes: manifest?.storedBytes ?? 0,
      humanBytes: manifest ? humanBytes(manifest.totalBytes || 0) : null,
      restorable: check.restorable,
      problems: check.problems
    });
  }
  return {
    projectId: id,
    currentRevision: meta.revision,
    count: versions.length,
    missing: versions.filter(v => !v.restorable).map(v => v.revision),
    versions
  };
}

export async function readVersion(id, revision, { rel = '', includeContent = false } = {}) {
  const meta = await getProject(id);
  const manifest = await readManifest(id, revision);
  const check = await verifyManifest(id, manifest, { deep: !!rel });
  const out = {
    projectId: id,
    revision,
    currentRevision: meta.revision,
    restorable: check.restorable,
    problems: check.problems,
    manifest
  };
  if (includeContent && rel) {
    const file = manifest?.files?.find(f => f.path === rel);
    if (!file) throw Object.assign(new Error(`Snapshot ${revision} does not contain ${rel}`), { code: 'VERSION_FILE_NOT_FOUND' });
    if (!check.restorable) throw Object.assign(new Error(`Snapshot ${revision} is not restorable`), { code: 'VERSION_NOT_RESTORABLE', problems: check.problems });
    const buf = await readBlob(id, file.sha256);
    out.path = rel;
    out.content = buf.toString('utf8');
    out.sha256 = file.sha256;
  }
  return out;
}

export async function restoreVersion(id, revision, { note = '' } = {}) {
  const meta = await getProject(id);
  const manifest = await readManifest(id, revision);
  const check = await verifyManifest(id, manifest, { deep: true });
  if (!check.restorable) {
    throw Object.assign(new Error(`Snapshot ${revision} is not restorable: ${check.problems.join('; ')}`), {
      code: 'VERSION_NOT_RESTORABLE', problems: check.problems
    });
  }

  // Restore scene/ exactly: files added after the snapshot are removed.
  const sceneDir = path.join(projectDir(id), 'scene');
  await fsp.rm(sceneDir, { recursive: true, force: true });
  await ensureDir(sceneDir);
  for (const file of manifest.files) {
    const buf = await readBlob(id, file.sha256);
    if (file.path === 'spec.json') await fsp.writeFile(path.join(projectDir(id), 'spec.json'), buf);
    else await writeProjectFile(id, file.path, buf);
  }

  await appendDecision(id, `version.restore ${revision} -> workspace (${manifest.files.length} files)${note ? ' · ' + note : ''}`);
  const newRevision = await nextRevision(id, `version.restore ${revision}`);
  log(`restored ${id} from ${revision} as ${newRevision}`);
  return {
    projectId: id,
    restoredFrom: revision,
    revision: newRevision,
    files: manifest.files.length,
    sceneFiles: manifest.counts.scene,
    specHash: manifest.files.find(f => f.path === 'spec.json')?.sha256 || null,
    previousRevision: meta.revision,
    stage: meta.stage
  };
}

export async function ensureCurrentSnapshot(id) {
  const meta = await getProject(id);
  if (!(await fileExists(manifestPath(id, meta.revision)))) {
    return captureSnapshot(id, meta.revision, { note: 'lazy capture' });
  }
  return readManifest(id, meta.revision);
}

export { verifyManifest, manifestPath, blobRoot, snapshotRoot };
