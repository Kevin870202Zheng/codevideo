import path from 'node:path';
import fsp from 'node:fs/promises';
import { config, log } from './config.js';
import { readMethod } from './methods.js';
import { readMaterial } from './materials.js';
import { getProject } from './store.js';
import { writeZip, readZip, ZIP_LIMITS } from './zip.js';
import { ensureDir, sha256, now } from './util.js';

// Method pack: a ZIP of reusable creative methods, material recipes and an
// optional example spec, described by pack.json (per-file SHA-256). Validation
// checks the manifest and hashes only; it never interprets method content, and
// a pack makes no render-quality promise.

const FORMAT = 'codevideo-method-pack';
const FORMAT_VERSION = '0.2';
const PACK_DIR = path.join(config.workspace, '_packs');
const NAME_RE = /^[a-z0-9][a-z0-9-]{1,60}$/;
const MAX_PACK_BYTES = ZIP_LIMITS.maxBytes;

function packError(code, message, extra = {}) {
  return Object.assign(new Error(message), { code, ...extra });
}

function licenceOf(item) {
  return item.license || item.provenance?.license || null;
}

export async function exportMethodPack({ name, methodIds = [], materialIds = [], projectId = null } = {}) {
  if (!NAME_RE.test(String(name || ''))) throw packError('PACK_NAME_INVALID', 'name must be lowercase letters, digits and dashes (2-61 chars)');
  if (!methodIds.length && !materialIds.length) throw packError('PACK_EMPTY', 'provide methodIds and/or materialIds');
  const entries = [];
  const files = [];
  const unlicensed = [];
  const add = (rel, obj) => {
    const buf = Buffer.from(JSON.stringify(obj, null, 2) + '\n');
    entries.push({ name: rel, data: buf });
    files.push({ path: rel, sha256: sha256(buf), bytes: buf.length });
  };
  const methods = [];
  for (const id of methodIds) {
    const m = await readMethod(id);
    if (!licenceOf(m)) unlicensed.push(id);
    methods.push({ id, license: licenceOf(m) });
    add(`methods/${id}.json`, m);
  }
  const materials = [];
  for (const id of materialIds) {
    const m = await readMaterial(id);
    if (!licenceOf(m)) unlicensed.push(id);
    materials.push({ id, license: licenceOf(m) });
    add(`materials/${id}.json`, m);
  }
  if (unlicensed.length) {
    throw packError('PACK_UNLICENSED', `items without a licence or provenance licence cannot be packed: ${unlicensed.join(', ')}`, { items: unlicensed });
  }
  if (projectId) {
    const { spec } = await getProject(projectId);
    const { assets, review, references, brand, ...rest } = spec || {};
    add(`examples/${name}.spec.json`, { ...rest, title: `${name} example`, note: 'Exported example; project-specific assets and review data removed.' });
  }
  const notice = [
    `# NOTICE — method pack ${name}`,
    '',
    '| 类型 | id | 许可 |',
    '|---|---|---|',
    ...methods.map(m => `| method | ${m.id} | ${m.license} |`),
    ...materials.map(m => `| material | ${m.id} | ${m.license} |`),
    '',
    '方法与材质配方是程序化描述，不包含任何媒体文件。本包不承诺渲染质量；质量由使用者在自己的项目里用 QA 与导演审阅确认。',
    ''
  ].join('\n');
  entries.push({ name: 'NOTICE.md', data: Buffer.from(notice) });
  files.push({ path: 'NOTICE.md', sha256: sha256(Buffer.from(notice)), bytes: Buffer.byteLength(notice) });

  const pack = {
    format: FORMAT, formatVersion: FORMAT_VERSION, name, createdAt: now(),
    claims: { renderQualityGuarantee: false, contentInterpretedOnValidate: false },
    methods, materials, files
  };
  const zipBuf = writeZip([{ name: 'pack.json', data: Buffer.from(JSON.stringify(pack, null, 2)) }, ...entries]);
  if (zipBuf.length > MAX_PACK_BYTES) throw packError('PACK_TOO_LARGE', 'pack exceeds 256 MB');
  await ensureDir(PACK_DIR);
  const out = path.join(PACK_DIR, `${name}-${sha256(zipBuf).slice(0, 8)}.zip`);
  await fsp.writeFile(out, zipBuf);
  log(`method pack ${name} -> ${out} (${files.length} files)`);
  return { ok: true, name, path: out, bytes: zipBuf.length, sha256: sha256(zipBuf), files: files.length, methods: methods.map(m => m.id), materials: materials.map(m => m.id) };
}

/**
 * Check a pack against its pack.json. Reports missing, extra and modified files.
 * Only pack.json is parsed; method and material contents are not interpreted.
 */
export async function checkMethodPack({ zipPath = '', dataBase64 = '' } = {}) {
  let buf;
  if (zipPath) {
    buf = await fsp.readFile(zipPath).catch(() => { throw packError('PACK_NOT_FOUND', `no file at ${zipPath}`); });
  } else if (dataBase64) {
    buf = Buffer.from(String(dataBase64), 'base64');
  } else {
    throw packError('PACK_DATA_REQUIRED', 'provide zipPath or dataBase64');
  }
  if (buf.length > MAX_PACK_BYTES) throw packError('PACK_TOO_LARGE', 'pack exceeds 256 MB');
  let entries;
  try { entries = readZip(buf); }
  catch (e) { return { ok: false, valid: false, problems: [{ path: '(archive)', reason: e.message, code: e.code }] }; }
  const byName = new Map(entries.map(e => [e.name, e.data]));
  const packBuf = byName.get('pack.json');
  if (!packBuf) return { ok: false, valid: false, problems: [{ path: 'pack.json', reason: 'missing' }] };
  let pack;
  try { pack = JSON.parse(packBuf.toString('utf8')); }
  catch { return { ok: false, valid: false, problems: [{ path: 'pack.json', reason: 'not valid JSON' }] }; }
  if (pack.format !== FORMAT) return { ok: false, valid: false, problems: [{ path: 'pack.json', reason: `format is not ${FORMAT}` }] };

  const problems = [];
  const listed = new Set();
  for (const f of pack.files || []) {
    listed.add(f.path);
    const data = byName.get(f.path);
    if (!data) { problems.push({ path: f.path, reason: 'missing' }); continue; }
    if (sha256(data) !== f.sha256) problems.push({ path: f.path, reason: 'modified: sha256 differs from pack.json' });
    else if (data.length !== f.bytes) problems.push({ path: f.path, reason: 'size differs from pack.json' });
  }
  for (const name of byName.keys()) {
    if (name === 'pack.json') continue;
    if (!listed.has(name)) problems.push({ path: name, reason: 'extra file not listed in pack.json' });
  }
  return {
    ok: problems.length === 0, valid: true, name: pack.name, formatVersion: pack.formatVersion,
    checked: (pack.files || []).length, claims: pack.claims, problems
  };
}
