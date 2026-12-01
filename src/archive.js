import path from 'node:path';
import fsp from 'node:fs/promises';
import { config, log } from './config.js';
import { getProject, createProject, writeProjectFile, nextRevision, appendDecision, projectDir } from './store.js';
import { rights } from './library.js';
import { styleRead } from './styles.js';
import { rendererEnvironment } from './renderer.js';
import { writeZip, readZip, ZIP_LIMITS } from './zip.js';
import { validateSpec } from './schema.js';
import { ensureDir, sha256, now, fileExists } from './util.js';

// Project archive: a ZIP that carries a project's source (spec, scene, its own
// assets, decisions) plus a manifest with per-file SHA-256 and a NOTICE.md with
// licences. Renders, snapshots and idempotency caches are not archived: they are
// derived and can be regenerated from the source.

const FORMAT = 'codevideo-project-archive';
const FORMAT_VERSION = 1;
const ARCHIVE_DIR = path.join(config.workspace, '_archives');
const INCLUDE_TOP = ['spec.json', 'history/decisions.md'];
const INCLUDE_DIRS = ['scene', 'assets'];
const MAX_IMPORT_BYTES = ZIP_LIMITS.maxBytes;

async function walk(dir, prefix) {
  const out = [];
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const rel = `${prefix}/${e.name}`;
    if (e.isDirectory()) out.push(...await walk(path.join(dir, e.name), rel));
    else if (e.isFile()) out.push(rel);
  }
  return out.sort();
}

function archiveError(code, message, extra = {}) {
  return Object.assign(new Error(message), { code, ...extra });
}

function noticeMarkdown({ title, projectId, revision, assets, excluded, styles }) {
  const rows = assets.map(a => `| ${a.id} | ${a.kind} | ${a.name} | ${a.license} | ${a.author} | ${a.source} | \`${a.sha256.slice(0, 16)}…\` | ${a.included ? '包含' : '**未包含**（' + a.reason + '）'} |`);
  const styleRows = styles.map(s => `- ${s.id} · ${s.name || ''} — 许可：${s.license || '未知'}${s.upstream ? `；来源：${s.upstream}` : ''}`);
  return [
    `# NOTICE — ${title}`,
    '',
    `来源项目：\`${projectId}\` @ \`${revision}\``,
    '',
    '## 素材',
    '',
    assets.length
      ? ['| id | 类型 | 名称 | 许可 | 作者 | 来源 | sha256 | 状态 |', '|---|---|---|---|---|---|---|---|', ...rows].join('\n')
      : '本工程没有登记素材。',
    '',
    excluded.length ? `未包含的素材不会出现在包内；渲染时需要它们时请重新获取授权。共 ${excluded.length} 项。` : '',
    '',
    '## 风格',
    '',
    styleRows.length ? styleRows.join('\n') : '未选用风格库条目。',
    '',
    '风格库条目可免费分享，不得作为付费课程或付费 skill 转售；上游署名见各条目。',
    '',
    '## 导演评审规则',
    '',
    '导演 rubric 借用 MIT 许可的方法，文本见 vendor/director-skills/（LICENSE-*.txt）。',
    '',
    '---',
    '本包由 codevideo 生成；不包含视频或图像生成模型，所有媒体由代码逐帧渲染。'
  ].filter(l => l !== undefined).join('\n') + '\n';
}

/**
 * Export a project to <workspace>/_archives/<id>-<rev>-<hash>.zip.
 * Refuses unlicensed assets; excludes unbound assets whose licence does not allow
 * redistribution; refuses if a bound asset cannot be redistributed.
 */
export async function exportArchive(projectId, { revision = null } = {}) {
  const meta = await getProject(projectId);
  if (revision && revision !== meta.revision) {
    throw archiveError('ARCHIVE_REVISION', `export reads the current files; ${revision} is not current (${meta.revision}). Restore it first with version.restore.`);
  }
  const spec = meta.spec || {};
  const rev = meta.revision;
  const root = projectDir(projectId);

  const undeclared = l => !l || /^unspecified$/i.test(String(l).trim()) || rights(l).tier === 'unspecified';
  const unlicensed = (spec.assets || []).filter(a => undeclared(a.license));
  if (unlicensed.length) {
    throw archiveError('ASSET_UNLICENSED', `${unlicensed.length} asset(s) have no licence; declare one before archiving: ${unlicensed.map(a => a.id).join(', ')}`, { assets: unlicensed.map(a => a.id) });
  }
  const blocked = (spec.assets || []).filter(a => a.bound && !rights(a.license).allowed);
  if (blocked.length) {
    throw archiveError('ASSET_NOT_REDISTRIBUTABLE', `bound asset(s) cannot be redistributed (${blocked.map(a => a.license).join(', ')}): ${blocked.map(a => a.id).join(', ')}. Unbind them or replace with a CC0/CC-BY asset.`, { assets: blocked.map(a => a.id) });
  }
  const excludedIds = new Map();
  for (const a of spec.assets || []) {
    if (!rights(a.license).allowed) excludedIds.set(a.storedPath, a);
  }

  const files = [];
  for (const rel of INCLUDE_TOP) if (await fileExists(path.join(root, ...rel.split('/')))) files.push(rel);
  for (const dir of INCLUDE_DIRS) files.push(...await walk(path.join(root, dir), dir));
  // The render record (settings and per-frame hashes, no video) lets the receiving
  // machine reproduce the frames and report whether it did.
  const extraAbs = new Map();
  const frameRecord = path.join(root, 'renders', rev, 'frames.json');
  if (await fileExists(frameRecord)) {
    files.push('render/frames.json');
    extraAbs.set('render/frames.json', frameRecord);
  }

  const included = [];
  const excluded = [];
  for (const rel of files) {
    const asset = excludedIds.get(rel);
    if (asset) {
      excluded.push({ id: asset.id, name: asset.name, license: asset.license, reason: 'licence does not allow redistribution' });
      continue;
    }
    included.push(rel);
  }

  let total = 0;
  const entries = [];
  const manifestFiles = [];
  for (const rel of included) {
    const buf = await fsp.readFile(extraAbs.get(rel) || path.join(root, ...rel.split('/')));
    total += buf.length;
    if (total > MAX_IMPORT_BYTES) throw archiveError('ARCHIVE_TOO_LARGE', 'project exceeds 256 MB; split assets or export without large HDRIs');
    manifestFiles.push({ path: rel, sha256: sha256(buf), bytes: buf.length });
    entries.push({ name: rel, data: buf });
  }
  if (manifestFiles.length > ZIP_LIMITS.maxEntries) throw archiveError('ARCHIVE_TOO_LARGE', 'too many files');

  const assetRows = (spec.assets || []).map(a => ({
    id: a.id, kind: a.kind, name: a.name || a.id, license: a.license, author: a.author || 'unknown',
    source: a.source || '', sha256: a.sha256 || '', included: rights(a.license).allowed,
    reason: rights(a.license).allowed ? '' : '许可不允许再分发'
  }));
  const styles = [];
  for (const id of spec.styleIds || []) {
    try { const st = await styleRead(id); styles.push({ id: st.id, name: st.name, license: st.license, upstream: st.upstream }); }
    catch { styles.push({ id, name: '', license: '未在库中找到', upstream: '' }); }
  }
  const createdAt = now();
  const notice = noticeMarkdown({ title: spec.title || projectId, projectId, revision: rev, assets: assetRows, excluded, styles });
  const manifest = {
    format: FORMAT, formatVersion: FORMAT_VERSION, createdAt,
    source: { projectId, revision: rev, title: spec.title || '' },
    environment: await rendererEnvironment(),
    files: manifestFiles,
    excluded,
    notice: 'NOTICE.md',
    note: 'Every file except manifest.json and NOTICE.md is listed here with SHA-256. Import rejects anything that does not match.'
  };
  const zipBuf = writeZip([
    { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2)) },
    { name: 'NOTICE.md', data: Buffer.from(notice) },
    ...entries
  ]);
  await ensureDir(ARCHIVE_DIR);
  const digest = sha256(zipBuf).slice(0, 8);
  const out = path.join(ARCHIVE_DIR, `${projectId}-${rev}-${digest}.zip`);
  await fsp.writeFile(out, zipBuf);
  log(`archive ${projectId} ${rev} -> ${out} (${manifestFiles.length} files, ${excluded.length} excluded)`);
  return {
    ok: true, projectId, revision: rev, path: out, bytes: zipBuf.length, sha256: sha256(zipBuf),
    files: manifestFiles.length, excluded, licences: assetRows.map(a => ({ id: a.id, license: a.license, included: a.included }))
  };
}

async function readArchiveBuffer({ zipPath = '', dataBase64 = '' } = {}) {
  if (zipPath) {
    const st = await fsp.stat(zipPath).catch(() => null);
    if (!st) throw archiveError('ARCHIVE_NOT_FOUND', `no file at ${zipPath}`);
    if (st.size > MAX_IMPORT_BYTES) throw archiveError('ARCHIVE_TOO_LARGE', 'archive exceeds 256 MB');
    return fsp.readFile(zipPath);
  }
  if (dataBase64) {
    const buf = Buffer.from(String(dataBase64), 'base64');
    if (buf.length > MAX_IMPORT_BYTES) throw archiveError('ARCHIVE_TOO_LARGE', 'archive exceeds 256 MB');
    return buf;
  }
  throw archiveError('ARCHIVE_DATA_REQUIRED', 'provide zipPath or dataBase64');
}

const ALLOWED_PREFIX = ['spec.json', 'history/decisions.md', 'scene/', 'assets/', 'render/frames.json'];

/**
 * Verify an archive against its manifest and create a NEW project from it.
 * Existing projects are never overwritten; the imported project gets a new id.
 */
export async function importArchive(input = {}) {
  const buf = await readArchiveBuffer(input);
  const entries = readZip(buf);
  const byName = new Map();
  for (const e of entries) {
    if (byName.has(e.name)) throw archiveError('ARCHIVE_INVALID', `duplicate entry ${e.name}`);
    byName.set(e.name, e.data);
  }
  const manifestBuf = byName.get('manifest.json');
  if (!manifestBuf) throw archiveError('ARCHIVE_INVALID', 'manifest.json missing');
  if (!byName.get('NOTICE.md')) throw archiveError('ARCHIVE_INVALID', 'NOTICE.md missing; licence information must travel with the project');
  let manifest;
  try { manifest = JSON.parse(manifestBuf.toString('utf8')); }
  catch { throw archiveError('ARCHIVE_INVALID', 'manifest.json is not valid JSON'); }
  if (manifest.format !== FORMAT) throw archiveError('ARCHIVE_INVALID', `not a ${FORMAT} archive`);
  if (Number(manifest.formatVersion) > FORMAT_VERSION) throw archiveError('ARCHIVE_VERSION', `archive format ${manifest.formatVersion} is newer than this server supports (${FORMAT_VERSION})`);

  const problems = [];
  const listed = new Map((manifest.files || []).map(f => [f.path, f]));
  for (const f of manifest.files || []) {
    const data = byName.get(f.path);
    if (!data) { problems.push({ path: f.path, reason: 'listed in manifest but missing from archive' }); continue; }
    if (data.length !== f.bytes) { problems.push({ path: f.path, reason: `size ${data.length} != manifest ${f.bytes}` }); continue; }
    if (sha256(data) !== f.sha256) problems.push({ path: f.path, reason: 'sha256 does not match manifest (modified after export)' });
  }
  for (const name of byName.keys()) {
    if (name === 'manifest.json' || name === 'NOTICE.md') continue;
    if (!listed.has(name)) problems.push({ path: name, reason: 'present in archive but not in manifest' });
    if (!ALLOWED_PREFIX.some(p => name === p || name.startsWith(p.endsWith('/') ? p : p + '/'))) {
      problems.push({ path: name, reason: 'path outside the project layout' });
    }
  }
  if (problems.length) throw archiveError('ARCHIVE_MANIFEST_MISMATCH', `${problems.length} file(s) do not match the manifest`, { problems: problems.slice(0, 20) });

  const spec = JSON.parse(byName.get('spec.json').toString('utf8'));
  const check = validateSpec(spec);
  if (!check.ok) throw archiveError('SPEC_INVALID', 'spec.json fails schema validation', { problems: check.errors.slice(0, 10) });

  // Frames depend on the browser, the encoder and the platform. Differences do not
  // block the import, but they are reported: a re-render may not match the source.
  const here = await rendererEnvironment();
  const was = manifest.environment || null;
  const major = v => (String(v || '').match(/(\d+)\./) || [])[1] || null;
  const differences = [];
  if (!was) differences.push('archive has no environment record (made before v0.11)');
  else {
    if (major(was.chromium) !== major(here.chromium)) differences.push(`chromium ${was.chromium} -> ${here.chromium}`);
    if (String(was.ffmpeg).split(' ')[2] !== String(here.ffmpeg).split(' ')[2]) differences.push(`ffmpeg ${was.ffmpeg} -> ${here.ffmpeg}`);
    if (was.platform !== here.platform || was.arch !== here.arch) differences.push(`platform ${was.platform}/${was.arch} -> ${here.platform}/${here.arch}`);
  }
  const environment = { archived: was, current: here, differences, sameEnvironment: differences.length === 0 };

  const created = await createProject({ title: `${spec.title || 'Imported'} (imported)`, brief: spec.brief || '', aspect: spec.aspect, duration: spec.duration, fps: spec.fps });
  const id = created.projectId;
  await writeProjectFile(id, 'render/source.json', JSON.stringify({ source: manifest.source || {}, environment, createdAt: now() }, null, 2));
  for (const [name, data] of byName) {
    if (name === 'manifest.json' || name === 'NOTICE.md') continue;
    if (name === 'history/decisions.md') continue;
    await writeProjectFile(id, name, data);
  }
  await writeProjectFile(id, 'spec.json', JSON.stringify(spec, null, 2));
  const src = manifest.source || {};
  if (byName.get('history/decisions.md')) {
    await writeProjectFile(id, 'history/decisions.md', byName.get('history/decisions.md'));
  }
  await appendDecision(id, `[import] from ${src.projectId || 'unknown'} @ ${src.revision || 'unknown'} · ${manifest.files.length} files · archive sha256 ${sha256(buf).slice(0, 12)}`);
  const revision = await nextRevision(id, `import ${src.projectId || 'archive'}@${src.revision || '?'}`);
  return {
    ok: true, projectId: id, revision, importedFrom: src, environment,
    files: manifest.files.length, excluded: manifest.excluded || [],
    note: 'New project; the original is untouched. Run verify(action:"lint") then scene/render as usual.'
  };
}

export { ARCHIVE_DIR, FORMAT as ARCHIVE_FORMAT, FORMAT_VERSION as ARCHIVE_FORMAT_VERSION };
