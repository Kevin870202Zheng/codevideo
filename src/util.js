import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export async function ensureDir(p) {
  await fsp.mkdir(p, { recursive: true });
  return p;
}

export async function writeJson(p, obj) {
  await ensureDir(path.dirname(p));
  await fsp.writeFile(p, JSON.stringify(obj, null, 2) + '\n', 'utf8');
}

export async function readJson(p, fallback = null) {
  try {
    return JSON.parse(await fsp.readFile(p, 'utf8'));
  } catch {
    return fallback;
  }
}

export async function fileExists(p) {
  try { await fsp.access(p); return true; } catch { return false; }
}

export function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function shortHash(s) {
  return sha256(String(s)).slice(0, 10);
}

export function now() {
  return new Date().toISOString();
}

export function clamp(n, lo, hi) {
  return Math.min(hi, Math.max(lo, n));
}

export function safeJoin(root, rel) {
  const resolved = path.resolve(root, rel);
  const base = path.resolve(root);
  if (!resolved.startsWith(base + path.sep) && resolved !== base) {
    throw Object.assign(new Error('Path outside workspace is not allowed'), { code: 'PATH_ESCAPE' });
  }
  return resolved;
}

export function getPath(obj, pathStr) {
  return String(pathStr).split('.').reduce((acc, key) => {
    if (acc == null) return undefined;
    const m = key.match(/^(.+?)\[(\d+)\]$/);
    return m ? acc[m[1]]?.[Number(m[2])] : acc[key];
  }, obj);
}

export function setPath(obj, pathStr, value) {
  const parts = String(pathStr).split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const m = parts[i].match(/^(.+?)\[(\d+)\]$/);
    if (m) {
      const key = m[1];
      if (!Array.isArray(cur[key])) throw new Error(`Not an array at ${parts[i]}`);
      const idx = Number(m[2]);
      if (!cur[key][idx]) cur[key][idx] = {};
      cur = cur[key][idx];
    } else {
      if (!cur[parts[i]] || typeof cur[parts[i]] !== 'object') cur[parts[i]] = {};
      cur = cur[parts[i]];
    }
  }
  const last = parts[parts.length - 1];
  const lm = last.match(/^(.+?)\[(\d+)\]$/);
  if (lm) {
    if (!Array.isArray(cur[lm[1]])) cur[lm[1]] = [];
    cur[lm[1]][Number(lm[2])] = value;
  } else {
    cur[last] = value;
  }
  return obj;
}

export function truncate(str, max = 12000) {
  if (typeof str !== 'string') return str;
  return str.length > max ? str.slice(0, max) + `\n\n… [truncated ${str.length - max} chars; read full file at the path below]` : str;
}

export function bytesToBase64(buf) {
  return Buffer.from(buf).toString('base64');
}

export function extensionFor(format) {
  return format === 'gif' ? 'gif' : format === 'webm' ? 'webm' : format === 'mov' ? 'mov' : 'mp4';
}

export function humanBytes(n) {
  if (!Number.isFinite(n)) return '?';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function makeId(prefix) {
  return `${prefix}_${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
}

export function stageOrder() {
  return ['brief', 'styled', 'storyboarded', 'built', 'previewed', 'estimated', 'rendering', 'qa', 'revising', 'delivered'];
}

export function nextStage(stage) {
  const o = stageOrder();
  const i = o.indexOf(stage);
  return i < 0 || i >= o.length - 1 ? stage : o[i + 1];
}

/** Frame size for a preview of the given aspect, long edge in pixels. */
export function previewSizeFor(spec, longEdge = 960) {
  const a = spec?.aspect || '16:9';
  if (a === '9:16') return { width: Math.round(longEdge * 9 / 16), height: longEdge };
  if (a === '1:1') return { width: longEdge, height: longEdge };
  if (a === '4:3') return { width: longEdge, height: Math.round(longEdge * 3 / 4) };
  return { width: longEdge, height: Math.round(longEdge * 9 / 16) };
}
