import path from 'node:path';
import fsp from 'node:fs/promises';
import { config } from './config.js';

const FILE = path.join(config.workspace, '_brandMemory.json');

async function readAll() {
  try { return JSON.parse(await fsp.readFile(FILE, 'utf8')); }
  catch { return {}; }
}
async function writeAll(data) {
  await fsp.mkdir(config.workspace, { recursive: true });
  await fsp.writeFile(FILE, JSON.stringify(data, null, 2), 'utf8');
}

export function normalizeBrandKey(name) {
  return String(name || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/?#].*$/, '').replace(/[^a-z0-9._-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
}

export async function listBrands() {
  const all = await readAll();
  return Object.entries(all).map(([key, v]) => ({ key, name: v.name || key, updatedAt: v.updatedAt, look: !!v.look, score: !!v.score, palette: v.palette || [] }));
}

export async function saveBrand({ name, key, look = null, score = null, palette = [], fonts = [], notes = '' }) {
  const k = normalizeBrandKey(key || name);
  if (!k) throw Object.assign(new Error('brand name/key required'), { code: 'BRAND_KEY_REQUIRED' });
  const all = await readAll();
  all[k] = { name: name || k, key: k, look, score, palette, fonts, notes, updatedAt: new Date().toISOString() };
  await writeAll(all);
  return all[k];
}

export async function loadBrand(name) {
  const all = await readAll();
  const k = normalizeBrandKey(name);
  return all[k] || null;
}

export async function applyBrand(projectId, name, spec) {
  const brand = await loadBrand(name);
  if (!brand) throw Object.assign(new Error('Brand memory not found: ' + name), { code: 'BRAND_NOT_FOUND' });
  const next = JSON.parse(JSON.stringify(spec || {}));
  if (brand.look) next.look = JSON.parse(JSON.stringify(brand.look));
  if (brand.score) next.score = JSON.parse(JSON.stringify(brand.score));
  next.brand = { key: brand.key, name: brand.name, appliedAt: new Date().toISOString() };
  return { spec: next, brand };
}
