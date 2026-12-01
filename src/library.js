/**
 * Reference / production assets supplied by the connected agent.
 *
 * Everything is a file with provenance: the byte stream is written into the
 * workspace, its SHA-256 is recorded in a global library, and project-scoped
 * assets are registered in spec.assets. Binding an HDRI to a path-trace scene
 * copies it next to scene/index.html so the file:// scene can load it.
 *
 * This module does not generate or transform media; it only stores, describes
 * and gates assets. License policy is deliberately strict: no license means no
 * render binding.
 */
import path from 'node:path';
import fsp from 'node:fs/promises';
import { config, log } from './config.js';
import { ensureDir, sha256, makeId, now, fileExists } from './util.js';
import { getProject, projectDir, saveSpec, nextRevision, appendDecision, writeProjectFile, projectFileExists, readProjectFile } from './store.js';
import { probeVideo, probeAudio } from './video.js';
import { assertRevision, replayOrRun, logEvent } from './learning.js';
import { normaliseClip } from './clips.js';

const LIB = path.join(config.workspace, '_assetLibrary.json');
const KINDS = ['image', 'hdri', 'texture', 'model', 'audio', 'document', 'font', 'video', 'shader', 'script'];
const EXT = {
  image: ['.png', '.jpg', '.jpeg', '.webp', '.gif'],
  hdri: ['.hdr'],
  texture: ['.png', '.jpg', '.jpeg', '.webp', '.hdr'],
  model: ['.glb', '.gltf'],
  audio: ['.wav', '.mp3', '.ogg'],
  document: ['.txt', '.md', '.json', '.pdf'],
  font: ['.ttf', '.otf', '.woff', '.woff2'],
  video: ['.mp4', '.mov', '.webm'],
  shader: ['.frag', '.glsl', '.vert', '.comp'],
  script: ['.js', '.mjs', '.py', '.sh']
};
const MAX_BYTES = 64 * 1024 * 1024;
// Licences that permit redistribution/derivative use in a rendered video.
const USABLE = /^(cc0|cc-by(?:-[0-9.]+)?|cc-by-sa(?:-[0-9.]+)?|mit|apache-2\.0|bsd(?:-[23]-clause)?|public[ -]?domain|owned|self-created|original|ofl(?:-[0-9.]+)?|sil open font license)/i;
const RESTRICTED = /all rights reserved|proprietary|no commercial|no derivative|editorial only/i;

function extOf(name) { const m = /\.([A-Za-z0-9]+)$/.exec(String(name || '')); return m ? '.' + m[1].toLowerCase() : ''; }

export function rights(license = '') {
  const l = String(license || '').trim();
  if (!l) return { usable: false, allowed: false, tier: 'unspecified', note: ' licence 未声明；禁止绑定到渲染场景。' };
  if (RESTRICTED.test(l)) return { usable: false, allowed: false, tier: 'restricted', note: ' 许可证限制商业/衍生使用；需人工确认授权后才能绑定。' };
  if (USABLE.test(l)) return { usable: true, allowed: true, tier: 'usable', note: '' };
  return { usable: false, allowed: false, tier: 'review', note: ' 许可证需要人工审阅后才能绑定。' };
}

async function readLib() {
  if (!(await fileExists(LIB))) return { version: 1, createdAt: now(), assets: [] };
  try { return JSON.parse(await fsp.readFile(LIB, 'utf8')); }
  catch { return { version: 1, createdAt: now(), assets: [] }; }
}
async function writeLib(lib) {
  await ensureDir(config.workspace);
  await fsp.writeFile(LIB, JSON.stringify(lib, null, 2), 'utf8');
}

/** Resolve bytes from an inline base64 payload or an http(s) URL. */
async function resolveBytes({ dataBase64, url, filePath }) {
  if (filePath) {
    const p = String(filePath).trim();
    const buf = await fsp.readFile(p);
    if (!buf.length) throw Object.assign(new Error('file is empty'), { code: 'EMPTY_ASSET' });
    if (buf.length > MAX_BYTES) throw Object.assign(new Error('asset exceeds 64 MB limit'), { code: 'ASSET_TOO_LARGE' });
    return buf;
  }
  if (dataBase64) {
    const buf = Buffer.from(String(dataBase64), 'base64');
    if (!buf.length) throw Object.assign(new Error('dataBase64 decoded to zero bytes'), { code: 'EMPTY_ASSET' });
    if (buf.length > MAX_BYTES) throw Object.assign(new Error('asset exceeds 64 MB limit'), { code: 'ASSET_TOO_LARGE' });
    return buf;
  }
  if (url) {
    const target = String(url).trim();
    if (!/^https?:\/\//i.test(target)) throw Object.assign(new Error('url must start with http:// or https://'), { code: 'BAD_URL' });
    const res = await fetch(target, { redirect: 'follow' });
    if (!res.ok) throw Object.assign(new Error(`fetch failed: HTTP ${res.status}`), { code: 'FETCH_FAILED' });
    const len = Number(res.headers.get('content-length') || 0);
    if (len > MAX_BYTES) throw Object.assign(new Error('asset exceeds 64 MB limit'), { code: 'ASSET_TOO_LARGE' });
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_BYTES) throw Object.assign(new Error('asset exceeds 64 MB limit'), { code: 'ASSET_TOO_LARGE' });
    return buf;
  }
  throw Object.assign(new Error('provide filePath, dataBase64 or url'), { code: 'ASSET_DATA_REQUIRED' });
}

/**
 * Register a reference/production asset. projectId omitted => workspace-scoped.
 */
export async function addAsset(input = {}) {
  const kind = String(input.kind || '').toLowerCase();
  if (!KINDS.includes(kind)) throw Object.assign(new Error(`kind must be one of ${KINDS.join(', ')}`), { code: 'BAD_KIND' });
  const scope = input.scope === 'workspace' || !input.projectId ? 'workspace' : 'project';
  if (scope === 'project') await getProject(input.projectId); // validate id early
  const buf = await resolveBytes(input);
  const digest = sha256(buf);
  const existing = (await readLib()).assets?.find(a => a.sha256 === digest && a.scope === scope
    && (scope === 'workspace' || a.projectId === input.projectId));
  if (existing) {
    return { ok: true, deduplicated: true, asset: existing, warnings: ['same bytes already registered; reused existing asset id'], nextTools: ['library.bind'] };
  }
  const ext = extOf(input.filename || input.url || input.filePath || '') || EXT[kind][0];
  if (!EXT[kind].includes(ext)) {
    throw Object.assign(new Error(`extension ${ext} is not valid for kind ${kind} (allowed: ${EXT[kind].join(', ')})`), { code: 'BAD_EXTENSION' });
  }
  const id = input.id ? String(input.id) : makeId('a');
  if (!/^[A-Za-z0-9_-]{2,80}$/.test(id)) throw Object.assign(new Error('invalid asset id'), { code: 'BAD_ID' });
  if ((await readLib()).assets?.some(a => a.id === id)) {
    throw Object.assign(new Error('Asset id already exists: ' + id), { code: 'ASSET_ID_EXISTS' });
  }
  const filename = `${id}${ext}`;
  const rel = scope === 'project'
    ? path.posix.join('assets', kind, filename)
    : path.posix.join('_assets', kind, filename);
  if (scope === 'project') await writeProjectFile(input.projectId, rel, buf);
  else {
    const p = path.join(config.workspace, rel);
    await ensureDir(path.dirname(p));
    await fsp.writeFile(p, buf);
  }
  let media = null;
  if (kind === 'video') {
    const abs = scope === 'project' ? path.join(config.workspace, input.projectId, rel) : path.join(config.workspace, rel);
    try { media = await probeVideo(abs); }
    catch (e) { await fsp.rm(abs, { force: true }); throw e; }
  }
  const r = rights(input.license);
  const asset = {
    id, kind, scope, name: String(input.name || filename).slice(0, 200),
    filename: String(input.filename || path.basename(String(input.url || input.filePath || filename))).slice(0, 200),
    storedPath: rel,
    source: String(input.source || input.url || 'agent-supplied').slice(0, 500),
    license: String(input.license || 'unspecified').slice(0, 100),
    author: String(input.author || 'unknown').slice(0, 200),
    notes: String(input.notes || '').slice(0, 1000),
    bytes: buf.length, sha256: sha256(buf), addedAt: now(),
    usageRights: r, bound: null, ...(media ? { media } : {}),
    taxonomy: {
      media: kind,
      purpose: Array.isArray(input.purpose) ? input.purpose.slice(0, 12) : input.purpose ? [String(input.purpose)] : [],
      quality: 'draft',
      traits: input.traits && typeof input.traits === 'object' ? input.traits : {}
    },
    code: input.code && typeof input.code === 'object' ? input.code : null,
    provenance: {
      projectId: input.projectId || null,
      revision: input.fromRevision || null,
      skillId: input.skillId || null,
      derivedFrom: input.derivedFrom || null
    },
    usage: { projects: [], count: 0 },
    revision: 'r001'
  };
  if (input.projectId) asset.projectId = input.projectId;
  const lib = await readLib();
  lib.assets = lib.assets || [];
  lib.assets.push(asset);
  lib.version = Math.max(Number(lib.version || 1), 2);
  await writeLib(lib);

  const warnings = [];
  if (r.note) warnings.push(r.tier + ':' + r.note.trim());
  if (kind === 'hdri' && scope === 'workspace') warnings.push('workspace 级 HDRI 可用 library.bind 绑定到项目。');

  if (scope === 'project') {
    const meta = await getProject(input.projectId);
    const spec = JSON.parse(JSON.stringify(meta.spec || {}));
    spec.assets = (spec.assets || []).filter(a => a.id !== id).concat({
      id, kind, name: asset.name, storedPath: rel, source: asset.source,
      license: asset.license, author: asset.author, sha256: asset.sha256,
      bytes: asset.bytes, addedAt: asset.addedAt
    });
    await saveSpec(input.projectId, spec, `library.add ${kind} ${id}`);
    await nextRevision(input.projectId, `library.add ${kind} ${id}`);
    await appendDecision(input.projectId, `[library] ${kind} ${id} · ${asset.license} · ${asset.sha256.slice(0, 12)}`);
  }
  return {
    ok: true, asset, warnings,
    nextTools: scope === 'project'
      ? ['library.list', 'library.bind', 'pathtrace.configure', 'scene.build']
      : ['library.curate', 'library.bind', 'library.list']
  };
}

/** asset id -> ids of projects whose spec.assets lists it. Drives delete protection. */
export async function assetReferences() {
  const { listProjects, getProject: load } = await import('./store.js');
  const refs = new Map();
  for (const meta of await listProjects()) {
    const spec = (await load(meta.id).catch(() => null))?.spec || {};
    for (const a of spec.assets || []) {
      if (!refs.has(a.id)) refs.set(a.id, []);
      refs.get(a.id).push(meta.id);
    }
  }
  return refs;
}

export async function listAssets({ projectId = '', kind = '', media = '', purpose = '', quality = '' } = {}) {
  const lib = await readLib();
  let all = lib.assets || [];
  if (projectId) all = all.filter(a => a.scope === 'workspace' || a.projectId === projectId);
  if (kind) all = all.filter(a => a.kind === kind);
  if (media) all = all.filter(a => a.taxonomy?.media === media);
  if (purpose) all = all.filter(a => (a.taxonomy?.purpose || []).includes(purpose));
  if (quality) all = all.filter(a => (a.taxonomy?.quality || 'draft') === quality);
  const refs = await assetReferences();
  return all.map(a => ({
    ...a,
    usageRights: a.usageRights || rights(a.license),
    referencedBy: refs.get(a.id) || []
  }));
}

/** Batch import: each item is registered independently; failures do not stop the batch. */
export async function importAssets(items = []) {
  if (!Array.isArray(items) || !items.length) throw Object.assign(new Error('items must be a non-empty array'), { code: 'ITEMS_REQUIRED' });
  if (items.length > 50) throw Object.assign(new Error('at most 50 items per batch'), { code: 'BATCH_TOO_LARGE' });
  const results = [];
  for (let i = 0; i < items.length; i++) {
    try {
      const r = await addAsset(items[i] || {});
      results.push({ index: i, ok: true, assetId: r.asset.id, deduplicated: !!r.deduplicated, scope: r.asset.scope, sha256: r.asset.sha256, warnings: r.warnings || [] });
    } catch (e) {
      results.push({ index: i, ok: false, code: e.code || 'ERROR', message: e.message });
    }
  }
  const okCount = results.filter(r => r.ok).length;
  return { ok: okCount === items.length, imported: okCount, failed: items.length - okCount, results };
}

export async function readAsset(id) {
  const lib = await readLib();
  const a = (lib.assets || []).find(x => x.id === id);
  if (!a) throw Object.assign(new Error('Asset not found: ' + id), { code: 'ASSET_NOT_FOUND' });
  return a;
}

/** Bind an asset to a scene slot. HDRI becomes a scene-relative loadRGBE path. */
export async function bindAsset(projectId, assetId, target = 'reference', options = {}) {
  const meta = await getProject(projectId);
  const asset = await readAsset(assetId);
  if (options.rightsConfirmed !== true && !asset.usageRights?.allowed) {
    throw Object.assign(new Error(
      `Asset ${assetId} has ${asset.usageRights?.tier || 'unreviewed'} licence (${asset.license}). ` +
      'Set rightsConfirmed:true only after a human confirmed redistribution rights.'
    ), { code: 'RIGHTS_NOT_CONFIRMED' });
  }
  const spec = JSON.parse(JSON.stringify(meta.spec || {}));
  let sceneRel = null;
  if (target === 'environment') {
    if (asset.kind !== 'hdri') throw Object.assign(new Error('environment binding requires an hdri asset'), { code: 'BAD_BINDING' });
    const src = asset.scope === 'project'
      ? path.join(config.workspace, asset.projectId, asset.storedPath)
      : path.join(config.workspace, asset.storedPath);
    if (!(await fileExists(src))) throw Object.assign(new Error('Asset file missing: ' + asset.storedPath), { code: 'ASSET_FILE_MISSING' });
    sceneRel = path.posix.join('assets', asset.id + extOf(asset.filename));
    const data = await fsp.readFile(src);
    await writeProjectFile(projectId, 'scene/' + sceneRel, data);
    spec.pathtrace = spec.pathtrace || {};
    spec.pathtrace.hdri = sceneRel;
  }
  if (target === 'character') {
    if (!['model', 'image'].includes(asset.kind)) {
      throw Object.assign(new Error('character binding requires a model or image asset'), { code: 'BAD_BINDING' });
    }
    if (asset.kind === 'model') {
      const src = asset.scope === 'project'
        ? path.join(config.workspace, asset.projectId, asset.storedPath)
        : path.join(config.workspace, asset.storedPath);
      if (!(await fileExists(src))) throw Object.assign(new Error('Asset file missing: ' + asset.storedPath), { code: 'ASSET_FILE_MISSING' });
      sceneRel = path.posix.join('assets', asset.id + extOf(asset.filename));
      await writeProjectFile(projectId, 'scene/' + sceneRel, await fsp.readFile(src));
      spec.pathtrace = spec.pathtrace || {};
      spec.pathtrace.character = sceneRel;
      spec.pathtrace.characterOptions = {
        height: Number(options.height || 1.7),
        x: Number(options.x ?? -0.22), y: Number(options.y ?? 0), z: Number(options.z ?? 0.55),
        poseTime: options.poseTime == null ? null : Number(options.poseTime),
        clip: options.clip == null ? 0 : Number(options.clip),
        timeScale: options.timeScale == null ? 1 : Number(options.timeScale),
        loop: options.loop == null ? true : !!options.loop,
        source: asset.id
      };
    }
  }
  if (target === 'prop') {
    if (asset.kind !== 'model') throw Object.assign(new Error('prop binding requires a model asset'), { code: 'BAD_BINDING' });
    const src = asset.scope === 'project'
      ? path.join(config.workspace, asset.projectId, asset.storedPath)
      : path.join(config.workspace, asset.storedPath);
    if (!(await fileExists(src))) throw Object.assign(new Error('Asset file missing: ' + asset.storedPath), { code: 'ASSET_FILE_MISSING' });
    sceneRel = path.posix.join('assets', asset.id + extOf(asset.filename));
    await writeProjectFile(projectId, 'scene/' + sceneRel, await fsp.readFile(src));
    spec.pathtrace = spec.pathtrace || {};
    spec.pathtrace.prop = {
      path: sceneRel,
      anchor: String(options.anchor || 'RightHand'),
      offset: {
        x: Number(options.x ?? 0), y: Number(options.y ?? 0), z: Number(options.z ?? 0),
        rx: Number(options.rx ?? 0), ry: Number(options.ry ?? 0), rz: Number(options.rz ?? 0),
        scale: Number(options.scale ?? 1)
      },
      source: asset.id
    };
  }
  if (target === 'voice') {
    if (asset.kind !== 'audio') throw Object.assign(new Error('voice binding requires an audio asset'), { code: 'BAD_BINDING' });
    const src = asset.scope === 'project'
      ? path.join(config.workspace, asset.projectId, asset.storedPath)
      : path.join(config.workspace, asset.storedPath);
    if (!(await fileExists(src))) throw Object.assign(new Error('Asset file missing: ' + asset.storedPath), { code: 'ASSET_FILE_MISSING' });
    const info = await probeAudio(src);
    const offsetSec = Number(options.offsetSec ?? 0);
    const gainDb = Number(options.gainDb ?? 0);
    const duckDb = Number(options.duckDb ?? 8);
    if (!(offsetSec >= 0) || !(gainDb >= -30 && gainDb <= 12) || !(duckDb >= 0 && duckDb <= 24)) {
      throw Object.assign(new Error('offsetSec >= 0, gainDb in -30..12, duckDb in 0..24'), { code: 'BAD_BINDING' });
    }
    const dur = Number(info.durationSec || 0);
    if (!(dur > 0)) throw Object.assign(new Error('voice file has no duration'), { code: 'BAD_BINDING' });
    if (offsetSec + dur > Number(spec.duration || 0) + 0.01) {
      throw Object.assign(new Error(`voice runs to ${(offsetSec + dur).toFixed(2)}s, past the ${spec.duration}s video; trim the voice or lengthen the video`), { code: 'BAD_BINDING' });
    }
    sceneRel = path.posix.join('assets', 'audio', asset.id + (extOf(asset.filename) || '.wav'));
    await writeProjectFile(projectId, sceneRel, await fsp.readFile(src));
    spec.voice = { assetId: asset.id, storedPath: sceneRel, offsetSec, gainDb, duckDb, durationSec: dur };
  }
  if (target === 'clip') {
    if (asset.kind !== 'video') throw Object.assign(new Error('clip binding requires a video asset'), { code: 'BAD_BINDING' });
    const shotId = String(options.shotId || '');
    const known = new Set([...(spec.shotOrder || []), ...Object.keys(spec.shots || {})]);
    if (!shotId || !known.has(shotId)) throw Object.assign(new Error(`shotId "${shotId}" is not a shot in this project`), { code: 'BAD_BINDING' });
    const duration = Number(asset.media?.durationSec || 0);
    if (!(duration > 0)) throw Object.assign(new Error('video has no duration metadata; re-add it'), { code: 'BAD_BINDING' });
    const inSec = Number(options.inSec ?? 0);
    if (!(inSec >= 0 && inSec < duration)) throw Object.assign(new Error(`inSec must be within 0..${duration.toFixed(2)}s`), { code: 'BAD_BINDING' });
    const src = asset.scope === 'project'
      ? path.join(config.workspace, asset.projectId, asset.storedPath)
      : path.join(config.workspace, asset.storedPath);
    if (!(await fileExists(src))) throw Object.assign(new Error('Asset file missing: ' + asset.storedPath), { code: 'ASSET_FILE_MISSING' });
    sceneRel = path.posix.join('assets', 'video', asset.id + extOf(asset.filename));
    await writeProjectFile(projectId, sceneRel, await fsp.readFile(src));
    spec.shots = spec.shots || {};
    const fp = options.footage || {};
    const display = normaliseClip({ speed: fp.speed, loop: fp.loop, mode: fp.mode, rect: fp.rect, opacity: fp.opacity, audio: fp.audio });
    spec.shots[shotId] = { ...(spec.shots[shotId] || {}), clip: { assetId: asset.id, storedPath: sceneRel, inSec, sha256: asset.sha256, durationSec: duration, ...display } };
  }
  if (target === 'font') {
    if (asset.kind !== 'font') throw Object.assign(new Error('font binding requires a font asset'), { code: 'BAD_BINDING' });
    const src = asset.scope === 'project'
      ? path.join(config.workspace, asset.projectId, asset.storedPath)
      : path.join(config.workspace, asset.storedPath);
    if (!(await fileExists(src))) throw Object.assign(new Error('Asset file missing: ' + asset.storedPath), { code: 'ASSET_FILE_MISSING' });
    sceneRel = path.posix.join('assets', 'font', asset.id + (extOf(asset.filename) || '.ttf'));
    await writeProjectFile(projectId, sceneRel, await fsp.readFile(src));
    const family = String(options.family || asset.name || 'Embedded').replace(/[^A-Za-z0-9 _-]/g, '').trim().slice(0, 40) || 'Embedded';
    spec.font = { family, assetId: asset.id, storedPath: sceneRel, license: asset.license };
  }
  if (target === 'ground') {
    if (asset.kind !== 'texture' && asset.kind !== 'image') {
      throw Object.assign(new Error('ground binding requires a texture/image asset'), { code: 'BAD_BINDING' });
    }
    const channel = String(options.channel || 'albedo');
    if (!['albedo', 'roughness', 'normal'].includes(channel)) {
      throw Object.assign(new Error('channel must be albedo, roughness or normal'), { code: 'BAD_CHANNEL' });
    }
    const src = asset.scope === 'project'
      ? path.join(config.workspace, asset.projectId, asset.storedPath)
      : path.join(config.workspace, asset.storedPath);
    if (!(await fileExists(src))) throw Object.assign(new Error('Asset file missing: ' + asset.storedPath), { code: 'ASSET_FILE_MISSING' });
    sceneRel = path.posix.join('assets', asset.id + extOf(asset.filename));
    await writeProjectFile(projectId, 'scene/' + sceneRel, await fsp.readFile(src));
    spec.pathtrace = spec.pathtrace || {};
    spec.pathtrace.groundTextures = spec.pathtrace.groundTextures || {};
    spec.pathtrace.groundTextures[channel] = sceneRel;
  }
  spec.assets = (spec.assets || []).map(a => a.id === assetId
    ? { ...a, bound: { target, boundAt: now(), sceneRel } } : a);
  if (!spec.assets.some(a => a.id === assetId)) {
    spec.assets.push({ id: asset.id, kind: asset.kind, name: asset.name, storedPath: asset.storedPath,
      source: asset.source, license: asset.license, author: asset.author, sha256: asset.sha256,
      bound: { target, boundAt: now(), sceneRel } });
  }
  await saveSpec(projectId, spec, `asset.bind ${assetId} -> ${target}`);
  const revision = await nextRevision(projectId, `asset.bind ${assetId} -> ${target}`);
  const lib = await readLib();
  lib.assets = (lib.assets || []).map(a => a.id === assetId
    ? { ...a, bound: { projectId, target, boundAt: now(), sceneRel } } : a);
  await writeLib(lib);
  return {
    ok: true, projectId, revision, assetId, target, sceneRel,
    note: target === 'environment'
      ? 'HDRI 已复制到 scene/assets；重新执行 scene.build(mode:"pathtrace") 后生效。'
      : target === 'prop'
        ? '道具 glTF 已复制到 scene/assets；渲染时每帧按骨骼锚点（' + String(options.anchor || 'RightHand') + '）对齐世界变换。'
        : target === 'character'
          ? 'glTF 已复制到 scene/assets；重新执行 scene.build(mode:"pathtrace") 后由 GLTFLoader + THREESync 逐帧蒙皮进入场景。'
        : target === 'font'
          ? `字体已复制到 ${sceneRel}（随工程归档）；重新执行 scene.build 后以 @font-face 嵌入场景，并在 __ready 之前完成加载。`
        : target === 'voice'
          ? `人声已复制到 ${sceneRel}：从 ${Number(options.offsetSec ?? 0)}s 开始，背景音乐在人声期间压低 ${Number(options.duckDb ?? 8)} dB。字幕用 spec(action:"captions") 写入。`
        : target === 'clip'
          ? `视频已复制到 ${sceneRel}；镜头 ${options.shotId} 的背景改为该片段（从 ${Number(options.inSec ?? 0)}s 起），渲染时自动抽帧。换素材或改入点后会重新抽帧。`
        : target === 'ground'
          ? '贴图已复制到 scene/assets；重新执行 scene.build(mode:"pathtrace") 后作为沥青 map/roughnessMap/normalMap 生效。'
          : '绑定已写入 spec.assets（仅记录溯源与导演参考）。',
    nextTools: target === 'environment'
      ? ['scene.build', 'preview.stills', 'render.start']
      : ['director.evidence', 'deliver']
  };
}

export async function removeAsset(id) {
  const lib = await readLib();
  const asset = (lib.assets || []).find(a => a.id === id);
  if (!asset) throw Object.assign(new Error('Asset not found: ' + id), { code: 'ASSET_NOT_FOUND' });
  if (asset.bound) throw Object.assign(new Error('Unbind / recreate the project before removing a bound asset'), { code: 'ASSET_BOUND' });
  const refs = (await assetReferences()).get(id) || [];
  if (refs.length) {
    throw Object.assign(new Error(`Asset ${id} is listed in ${refs.length} project(s): ${refs.join(', ')}. Drop its entry from spec.assets in those projects first (spec(action:"set", path:"assets", ...)).`), { code: 'ASSET_IN_USE', referencedBy: refs });
  }
  const p = asset.scope === 'project'
    ? path.join(config.workspace, asset.projectId, asset.storedPath)
    : path.join(config.workspace, asset.storedPath);
  await fsp.rm(p, { force: true }).catch(e => log('asset remove failed:', e.message));
  lib.assets = lib.assets.filter(a => a.id !== id);
  await writeLib(lib);
  return { ok: true, removed: id };
}

// ---------------------------------------------------------------------------
// Two-layer library: classification, curation, code instantiation.
// ---------------------------------------------------------------------------

function bumpRevision(rev) {
  const n = Number(String(rev || 'r000').replace(/^r/, '')) || 0;
  return 'r' + String(n + 1).padStart(3, '0');
}

function kindForFile(filename) {
  const ext = extOf(filename);
  const hit = Object.entries(EXT).find(([, list]) => list.includes(ext));
  return hit ? hit[0] : 'document';
}

/** Static check of a reusable scene fragment. Same contract as scene code. */
export function checkSceneFragment(entry) {
  const banned = ['Math.random', 'Date.now', 'performance.now', 'requestAnimationFrame', 'setInterval', '@keyframes', 'animation:', 'transition:'];
  const text = String(entry || '');
  const violations = banned.filter(token => text.includes(token));
  return { ok: violations.length === 0, violations };
}

/**
 * GLSL fragments are compiled by our WebGL2 runner, which owns the version
 * pragma, the output declaration and the uTime/uRes/uP uniforms. A source that
 * declares its own #version would conflict, so it is rejected with a clear
 * reason instead of producing a confusing compiler error at render time.
 */
export function checkGlslFragment(entry) {
  const text = String(entry || '');
  const violations = [];
  if (/#version/.test(text)) violations.push('do not declare #version; the runner supplies it');
  if (!/void\s+main\s*\(/.test(text)) violations.push('missing void main()');
  if (/\bfragColor\s*=/.test(text) === false) violations.push('must write to fragColor');
  if (/\btexture\s*\(/.test(text)) violations.push('external textures are not available in an instantiated fragment');
  return { ok: violations.length === 0, violations };
}

export function checkCodeFragment(code) {
  const format = code?.format || 'scene-fragment-v1';
  if (format === 'scene-fragment-v1') return checkSceneFragment(code?.entry);
  if (format === 'glsl-fragment-v1') return checkGlslFragment(code?.entry);
  return { ok: false, violations: ['unsupported code format: ' + format] };
}

function glslSceneHtml(assetId, source, params) {
  const nums = Object.keys(params || {}).filter(k => Number.isFinite(Number(params[k]))).sort();
  const p = [0,0,0,0].map((_, i) => Number(nums[i] != null ? params[nums[i]] : 0));
  const pNames = nums.slice(0, 4).join(',');
  const fs = [
    '#version 300 es',
    'precision highp float;',
    'out vec4 fragColor;',
    'uniform float uTime;',
    'uniform vec2 uRes;',
    'uniform vec4 uP;',
    '// params: ' + (pNames || '(none)'),
    String(source || '')
  ].join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#000;overflow:hidden}canvas{display:block}</style></head><body><canvas id="c"></canvas><script>
  (function(){
    var cv=document.getElementById('c'), gl=cv.getContext('webgl2',{antialias:false,alpha:false,preserveDrawingBuffer:true,powerPreference:'high-performance'});
    if(!gl){document.body.textContent='WebGL2 unavailable';return;}
    var vs='#version 300 es\\nvoid main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.0-1.0,0.0,1.0);}';
    function sh(t,src){var s=gl.createShader(t);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(s));return s;}
    var prog=gl.createProgram();gl.attachShader(prog,sh(gl.VERTEX_SHADER,vs));gl.attachShader(prog,sh(gl.FRAGMENT_SHADER,${JSON.stringify(fs)}));gl.linkProgram(prog);
    if(!gl.getProgramParameter(prog,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(prog));
    gl.useProgram(prog);gl.bindVertexArray(gl.createVertexArray());
    var uT=gl.getUniformLocation(prog,'uTime'),uR=gl.getUniformLocation(prog,'uRes'),uP=gl.getUniformLocation(prog,'uP');
    window.setSize=function(w,h){cv.width=w;cv.height=h;gl.viewport(0,0,w,h);};
    window.renderAt=function(t){
      if(!cv.width||!cv.height)window.setSize(1920,1080);
      gl.uniform1f(uT,t);gl.uniform2f(uR,cv.width,cv.height);gl.uniform4f(uP,${p.join(',')});
      gl.drawArrays(gl.TRIANGLES,0,3);
    };
    window.__assetId=${JSON.stringify(assetId)};
    window.__ready=true;
  })();
  <\/script></body></html>`;
}

export async function analyzeAsset(id) {
  const a = await readAsset(id);
  const src = a.scope === 'project'
    ? path.join(config.workspace, a.projectId || '', a.storedPath)
    : path.join(config.workspace, a.storedPath);
  const exists = await fileExists(src);
  let media = a.media || null;
  if (exists && ['video', 'audio'].includes(a.kind)) {
    try { media = a.kind === 'video' ? await probeVideo(src) : await probeAudio(src); }
    catch (e) { media = { error: e.message }; }
  }
  const code = a.code ? checkCodeFragment(a.code) : null;
  const r = a.usageRights || rights(a.license);
  return {
    assetId: id, kind: a.kind, taxonomy: a.taxonomy || null,
    exists, media, rights: r, code,
    quality: a.taxonomy?.quality || 'draft',
    bindable: !!r.allowed,
    issues: [
      ...(!exists ? ['file missing'] : []),
      ...(!r.allowed ? ['licence not usable'] : []),
      ...(code && !code.ok ? code.violations : [])
    ]
  };
}

/** Suggest taxonomy from a file name / skill id without writing. */
export async function classifyAsset(input = {}) {
  const kind = input.kind || kindForFile(input.filename || '');
  const text = `${input.name || ''} ${input.filename || ''} ${input.source || ''} ${input.skillId || ''}`.toLowerCase();
  const purpose = [];
  const rules = [
    ['ambience|环境|氛围', 'ambience'], ['transition|转场', 'transition'],
    ['b-roll|B-roll|空镜'.toLowerCase(), 'b-roll'], ['title|标题', 'title-card'],
    ['bgm|配乐|music', 'bgm'], ['foley|音效|sfx', 'foley'],
    ['font|字体', 'font'], ['reference|参考', 'reference'], ['hook|开场|钩子', 'hook']
  ];
  for (const [pattern, tag] of rules) if (new RegExp(pattern, 'i').test(text) && !purpose.includes(tag)) purpose.push(tag);
  const traits = {};
  if (input.durationSec != null) traits.durationSec = Number(input.durationSec);
  if (input.bpm != null) traits.bpm = Number(input.bpm);
  if (input.mood) traits.mood = Array.isArray(input.mood) ? input.mood : [String(input.mood)];
  return { media: kind, purpose, quality: 'draft', traits, license: input.license || 'unspecified' };
}

/** A human reviewer can flag an asset down; it drops to draft and stops ranking. */
export async function flagAsset({ id, reason = '' } = {}) {
  const a = await readAsset(id);
  const flags = [...(a.flags || []), { reason: reason || 'flagged by reviewer', at: now() }];
  const out = await patchAsset(id, { flags, taxonomy: { ...(a.taxonomy || {}), quality: 'draft' } });
  await logEvent({ type: 'asset.flag', assetId: id, detail: { reason } });
  return { assetId: id, quality: 'draft', revision: out.revision, flags: flags.length };
}

export async function searchAssets({ query = '', media = '', purpose = '', quality = '', limit = 10 } = {}) {
  const all = await listAssets({ media, purpose, quality });
  const tokens = String(query).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(t => t.length > 1);
  const scored = all.map(a => {
    const hay = `${a.id} ${a.name} ${a.source} ${(a.taxonomy?.purpose || []).join(' ')} ${(a.taxonomy?.traits?.mood || []).join(' ')}`.toLowerCase();
    let score = 0;
    for (const t of tokens) if (hay.includes(t)) score += 3;
    score += { curated: 6, verified: 3, draft: 0 }[a.taxonomy?.quality || 'draft'] || 0;
    score += Math.min(4, Number(a.usage?.count || 0));
    if (a.flags?.length) score -= 30;
    if (!a.usageRights?.allowed) score -= 20;
    return { asset: a, score };
  }).filter(x => x.score > -10).sort((a, b) => b.score - a.score);
  return scored.slice(0, Math.max(1, Math.min(50, limit))).map(x => ({
    id: x.asset.id, name: x.asset.name, kind: x.asset.kind, score: x.score,
    taxonomy: x.asset.taxonomy, license: x.asset.license, usageRights: x.asset.usageRights,
    usage: x.asset.usage, hasCode: !!x.asset.code
  }));
}

async function patchAsset(id, patch) {
  const lib = await readLib();
  const a = (lib.assets || []).find(x => x.id === id);
  if (!a) throw Object.assign(new Error('Asset not found: ' + id), { code: 'ASSET_NOT_FOUND' });
  Object.assign(a, patch);
  a.revision = bumpRevision(a.revision);
  a.updatedAt = now();
  await writeLib(lib);
  return a;
}

/**
 * Turn artifacts of a project revision into workspace-level reusable assets.
 * Nothing is invented: every entry keeps its sha256, licence and source project.
 */
export async function deriveAsset({ projectId, revision = null, paths = [], skillId = null, taxonomy = null, code = null } = {}) {
  if (!projectId) throw Object.assign(new Error('projectId required'), { code: 'PROJECT_REQUIRED' });
  if (!Array.isArray(paths) || !paths.length) throw Object.assign(new Error('paths must be a non-empty array'), { code: 'PATHS_REQUIRED' });
  const meta = await getProject(projectId);
  const base = projectDir(projectId);
  const derived = [];
  for (const rel of paths) {
    const abs = path.resolve(base, String(rel));
    if (!abs.startsWith(base + path.sep)) throw Object.assign(new Error('path escapes project directory: ' + rel), { code: 'PATH_ESCAPE' });
    if (!(await fileExists(abs))) throw Object.assign(new Error('artifact missing: ' + rel), { code: 'ARTIFACT_MISSING' });
    const buf = await fsp.readFile(abs);
    const filename = path.basename(abs);
    const kind = taxonomy?.media || kindForFile(filename);
    const fromSpec = (meta.spec?.assets || []).find(a => a.storedPath === rel || a.filename === filename);
    const reg = await addAsset({
      kind, filename, dataBase64: buf.toString('base64'), scope: 'workspace',
      name: filename, source: `${projectId}${revision ? '@' + revision : ''}:${rel}`,
      license: fromSpec?.license || 'unspecified', author: fromSpec?.author || 'agent',
      purpose: taxonomy?.purpose || [], traits: taxonomy?.traits || {},
      skillId, fromRevision: revision, derivedFrom: rel
    });
    const a = reg.asset;
    if (reg.deduplicated) {
      await patchAsset(a.id, {
        provenance: { projectId, revision, skillId, derivedFrom: rel },
        code: code || null
      });
    }
    derived.push({ id: a.id, kind: a.kind, sha256: a.sha256, bytes: a.bytes, scope: a.scope });
  }
  await logEvent({ type: 'asset.derive', projectId, revision, skillId, detail: { count: derived.length } });
  return { ok: true, projectId, revision, derived, quality: 'draft', nextTools: ['library.analyze', 'library.curate'] };
}

/** Promote an asset through draft -> verified -> curated. Rights are checked independently. */
export async function curateAsset({ id, taxonomy = null, quality = null, humanReviewed = false, expectedRevision = null, requestId = null } = {}) {
  return replayOrRun(requestId, async () => {
    const a = await readAsset(id);
    assertRevision(a.revision, expectedRevision, 'asset');
    const info = await analyzeAsset(id);
    const target = quality || (humanReviewed ? 'curated' : 'verified');
    if (!['verified', 'curated'].includes(target)) {
      throw Object.assign(new Error('quality must be verified or curated'), { code: 'BAD_QUALITY', applied: false });
    }
    if (!info.exists) throw Object.assign(new Error('cannot curate a missing file'), { code: 'ASSET_FILE_MISSING', applied: false });
    if (!info.rights.allowed) throw Object.assign(new Error(`licence ${a.license} is ${info.rights.tier}; no render binding is allowed`), { code: 'RIGHTS_NOT_CONFIRMED', applied: false });
    if (a.kind === 'video' || a.kind === 'audio') {
      if (info.media?.error) throw Object.assign(new Error('media probe failed: ' + info.media.error), { code: 'MEDIA_PROBE_FAILED', applied: false });
    }
    if (a.code && !info.code?.ok) throw Object.assign(new Error('code fragment violates its contract: ' + info.code.violations.join(', ')), { code: 'FRAGMENT_INVALID', applied: false });
    if (target === 'curated') {
      const enough = Number(a.usage?.count || 0) >= 2 || humanReviewed === true;
      if (!enough) throw Object.assign(new Error('curated requires two successful reuses or human review'), { code: 'QUALITY_GATE', applied: false });
    }
    const merged = taxonomy ? {
      media: taxonomy.media || a.taxonomy?.media || a.kind,
      purpose: taxonomy.purpose || a.taxonomy?.purpose || [],
      quality: target,
      traits: { ...(a.taxonomy?.traits || {}), ...(taxonomy.traits || {}) }
    } : { ...(a.taxonomy || {}), quality: target };
    const out = await patchAsset(id, { taxonomy: merged, humanReviewed: humanReviewed || a.humanReviewed || false });
    await logEvent({ type: 'asset.curate', assetId: id, projectId: a.provenance?.projectId || null, detail: { quality: target } });
    return {
      assetId: id, quality: target, revision: out.revision,
      licence: a.license, rights: info.rights.tier,
      nextTools: a.code ? ['library.instantiate', 'library.search'] : ['library.bind', 'library.search']
    };
  });
}

/** Inject a code-bearing asset into a project scene and record the revision. */
export async function instantiateAsset({ assetId, projectId, args = {}, expectedRevision = null, requestId = null } = {}) {
  return replayOrRun(requestId, async () => {
    const a = await readAsset(assetId);
    const meta = await getProject(projectId);
    assertRevision(meta.revision, expectedRevision, 'project');
    if (!a.code) throw Object.assign(new Error('asset has no reusable code fragment'), { code: 'NO_CODE', applied: false });
    if (!(a.usageRights?.allowed)) throw Object.assign(new Error(`asset licence ${a.license} is not usable for rendering`), { code: 'RIGHTS_NOT_CONFIRMED', applied: false });
    const format = a.code.format || 'scene-fragment-v1';
    const contract = checkCodeFragment(a.code);
    if (!contract.ok) throw Object.assign(new Error('fragment violates its contract: ' + contract.violations.join(', ')), { code: 'FRAGMENT_INVALID', applied: false });
    if (format !== 'glsl-fragment-v1' && !(await projectFileExists(projectId, 'scene/index.html'))) {
      throw Object.assign(new Error('scene not built; call scene.build first'), { code: 'NO_SCENE', applied: false });
    }
    const params = { ...(a.code.params || {}), ...(args || {}) };
    const paramsHash = sha256(Buffer.from(JSON.stringify(params)));

    if (format === 'glsl-fragment-v1') {
      const html = glslSceneHtml(assetId, a.code.entry, params);
      await writeProjectFile(projectId, 'scene/index.html', html);
      const spec = JSON.parse(JSON.stringify(meta.spec || {}));
      spec.sceneMode = 'custom';
      spec.libraryAssets = (spec.libraryAssets || []).filter(x => x.id !== assetId)
        .concat({ id: assetId, sha256: a.sha256, params, paramsHash, format, revision: meta.revision });
      await saveSpec(projectId, spec, `library.instantiate ${assetId}`);
      const revision = await nextRevision(projectId, `library.instantiate ${assetId}`);
      await appendDecision(projectId, `[library] instantiated GLSL ${assetId} (${a.sha256.slice(0, 12)}) params ${paramsHash.slice(0, 12)}`);
      await patchAsset(assetId, { usage: { projects: [...new Set([...(a.usage?.projects || []), projectId])], count: Number(a.usage?.count || 0) + 1 } });
      await logEvent({ type: 'asset.instantiate', assetId, projectId, revision, detail: { paramsHash, format } });
      return {
        projectId, revision, assetId, params, paramsHash, format,
        note: 'A WebGL2 custom scene was generated from this GLSL fragment. renderAt(t) is deterministic.',
        nextTools: ['preview.stills', 'scene.validate', 'verify.reproduce']
      };
    }

    const injection = [
      'window.__libraryFragments=window.__libraryFragments||[];',
      `window.__libraryFragments.push({id:${JSON.stringify(assetId)},fn:${a.code.entry},params:${JSON.stringify(params)}});`,
      '(function(){var _r=window.renderAt;window.renderAt=function(t){_r(t);var c=document.getElementById("c");if(!c)return;var ctx=c.getContext("2d");if(!ctx)return;for(var i=0;i<window.__libraryFragments.length;i++){var f=window.__libraryFragments[i];try{f.fn(ctx,t,c.width,c.height,f.params);}catch(e){}}};})();'
    ].join('\n');
    const html = await readProjectFile(projectId, 'scene/index.html');
    const at = html.lastIndexOf('</script>');
    const next = at >= 0 ? html.slice(0, at) + '\n' + injection + '\n' + html.slice(at) : html + '\n<script>' + injection + '</script>';
    await writeProjectFile(projectId, 'scene/index.html', next);
    const spec = JSON.parse(JSON.stringify(meta.spec || {}));
    const binding = { id: assetId, sha256: a.sha256, params, paramsHash, revision: meta.revision };
    spec.libraryAssets = (spec.libraryAssets || []).filter(x => x.id !== assetId).concat(binding);
    await saveSpec(projectId, spec, `library.instantiate ${assetId}`);
    const revision = await nextRevision(projectId, `library.instantiate ${assetId}`);
    await appendDecision(projectId, `[library] instantiated ${assetId} (${a.sha256.slice(0, 12)}) with params ${paramsHash.slice(0, 12)}`);
    await patchAsset(assetId, {
      usage: { projects: [...new Set([...(a.usage?.projects || []), projectId])], count: Number(a.usage?.count || 0) + 1 }
    });
    await logEvent({ type: 'asset.instantiate', assetId, projectId, revision, detail: { paramsHash } });
    return {
      projectId, revision, assetId, params, paramsHash,
      note: 'Fragment runs after renderAt; its sha256 and params are part of the frame-cache key.',
      nextTools: ['preview.stills', 'verify.reproduce', 'qa.report']
    };
  });
}
