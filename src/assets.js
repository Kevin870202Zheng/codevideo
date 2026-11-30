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
import { getProject, saveSpec, nextRevision, appendDecision, writeProjectFile } from './store.js';
import { probeVideo, probeAudio } from './video.js';
import { normaliseClip } from './clips.js';

const LIB = path.join(config.workspace, '_assetLibrary.json');
const KINDS = ['image', 'hdri', 'texture', 'model', 'audio', 'document', 'font', 'video'];
const EXT = {
  image: ['.png', '.jpg', '.jpeg', '.webp', '.gif'],
  hdri: ['.hdr'],
  texture: ['.png', '.jpg', '.jpeg', '.webp', '.hdr'],
  model: ['.glb', '.gltf'],
  audio: ['.wav', '.mp3', '.ogg'],
  document: ['.txt', '.md', '.json', '.pdf'],
  font: ['.ttf', '.otf', '.woff', '.woff2'],
  video: ['.mp4', '.mov', '.webm']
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
    return { ok: true, deduplicated: true, asset: existing, warnings: ['same bytes already registered; reused existing asset id'], nextTools: ['asset.bind'] };
  }
  const ext = extOf(input.filename || input.url || input.filePath || '') || EXT[kind][0];
  if (!EXT[kind].includes(ext)) {
    throw Object.assign(new Error(`extension ${ext} is not valid for kind ${kind} (allowed: ${EXT[kind].join(', ')})`), { code: 'BAD_EXTENSION' });
  }
  const id = makeId('a');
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
    usageRights: r, bound: null, ...(media ? { media } : {})
  };
  if (input.projectId) asset.projectId = input.projectId;
  const lib = await readLib();
  lib.assets = lib.assets || [];
  lib.assets.push(asset);
  lib.version = Math.max(Number(lib.version || 1), 2);
  await writeLib(lib);

  const warnings = [];
  if (r.note) warnings.push(r.tier + ':' + r.note.trim());
  if (kind === 'hdri' && scope === 'workspace') warnings.push('workspace 级 HDRI 可用 asset.bind 绑定到项目。');

  if (scope === 'project') {
    const meta = await getProject(input.projectId);
    const spec = JSON.parse(JSON.stringify(meta.spec || {}));
    spec.assets = (spec.assets || []).filter(a => a.id !== id).concat({
      id, kind, name: asset.name, storedPath: rel, source: asset.source,
      license: asset.license, author: asset.author, sha256: asset.sha256,
      bytes: asset.bytes, addedAt: asset.addedAt
    });
    await saveSpec(input.projectId, spec, `asset.add ${kind} ${id}`);
    await nextRevision(input.projectId, `asset.add ${kind} ${id}`);
    await appendDecision(input.projectId, `[asset] ${kind} ${id} · ${asset.license} · ${asset.sha256.slice(0, 12)}`);
  }
  return {
    ok: true, asset, warnings,
    nextTools: scope === 'project'
      ? ['asset.list', 'asset.bind', 'pathtrace.configure', 'scene.build(mode:"pathtrace")']
      : ['asset.bind', 'asset.list']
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

export async function listAssets({ projectId = '', kind = '' } = {}) {
  const lib = await readLib();
  let all = lib.assets || [];
  if (projectId) all = all.filter(a => a.scope === 'workspace' || a.projectId === projectId);
  if (kind) all = all.filter(a => a.kind === kind);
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
    if (spec.sceneMode === 'custom') throw Object.assign(new Error('footage shows only in template scenes; custom scenes draw their own background'), { code: 'BAD_BINDING' });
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
      ? ['scene.build(mode:"pathtrace")', 'preview.stills', 'render.start']
      : ['director.evidence', 'deliver.manifest']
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
