import path from 'node:path';
import fsp from 'node:fs/promises';
import { config } from './config.js';
import { readJson, truncate } from './util.js';

let cache = null;

const SYNONYMS = {
  '水墨': ['水墨', 'ink', '国风', '中国风', '留白'],
  '中国风': ['中国风', '国风', '剪纸', '皮影', '敦煌', '年画', '青花', '工笔', '水墨'],
  '赛博': ['赛博', '霓虹', 'cyber', '雨夜', '像素'],
  '科普': ['讲解', '白板', '科普', '教育', '说明', '工程'],
  '粒子': ['粒子', '光尘', '萤火', '聚形'],
  '漫画': ['漫画', 'comic', '英雄', '美式'],
  '电影': ['电影', '光影', '奥斯卡', 'noir'],
  '数据': ['数据', '图表', '卡片', '版式'],
  '手绘': ['手绘', '白板', '铅笔', '涂鸦'],
  '像素': ['像素', '8bit', 'retro', '街机']
};

export async function loadLibrary() {
  if (cache) return cache;
  const root = config.vendorStyles;
  const catalog = await readJson(path.join(root, 'references/catalog.json'));
  if (!catalog) {
    throw Object.assign(new Error('Style catalog not found. Run npm run setup:styles or check vendor/code-animation-prompts'), { code: 'STYLE_LIBRARY_MISSING' });
  }
  const entries = await Promise.all(catalog.entries.map(async (e) => {
    const absolute = path.join(root, e.file);
    let prompt = '';
    try { prompt = await fsp.readFile(absolute, 'utf8'); } catch { prompt = ''; }
    return {
      id: e.id,
      name: e.name,
      series: e.series,
      category: e.category,
      description: e.description || '',
      fit: e.fit || '',
      tags: e.tags || [],
      promptFile: absolute,
      prompt,
      available: prompt.trim().length > 40,
      still: e.image ? path.join(root, e.image) : null,
      stillExists: e.image ? await fileExistsSafe(path.join(root, e.image)) : false,
      license: 'free-redistribute-no-resale',
      upstream: 'XiaoyeCodes/code-animation-prompts · 俯仰观照 BV1bqx76wEUM',
      detailTier: /^([A-G]|L|V|X|O)/.test(e.id) ? 'detailed' : (e.series === 'M' || e.series === 'R' ? 'medium' : 'one-line')
    };
  }));
  cache = {
    total: catalog.total,
    withStill: catalog.with_still,
    series: catalog.series,
    entries
  };
  return cache;
}

async function fileExistsSafe(p) {
  try { await fsp.access(p); return true; } catch { return false; }
}

function compact(item) {
  return {
    id: item.id, name: item.name, series: item.series, category: item.category,
    description: item.description, fit: item.fit, tags: item.tags,
    hasStill: item.stillExists, available: item.available,
    detailTier: item.detailTier, license: item.license
  };
}

export async function styleList({ category, series, keyword, availableOnly = true, limit = 50 } = {}) {
  const lib = await loadLibrary();
  const terms = String(keyword || '').toLowerCase().split(/[\s,，、]+/).filter(Boolean);
  let items = lib.entries.filter(e => {
    if (availableOnly && !e.available) return false;
    if (series && e.series !== String(series).toUpperCase()) return false;
    if (category && !e.category.toLowerCase().includes(String(category).toLowerCase())) return false;
    if (terms.length) {
      const hay = [e.id, e.name, e.category, e.description, e.fit, ...e.tags].join(' ').toLowerCase();
      if (!terms.every(t => hay.includes(t))) return false;
    }
    return true;
  });
  return { total: items.length, showing: Math.min(items.length, limit), items: items.slice(0, limit).map(compact) };
}

export async function styleRead(id) {
  const lib = await loadLibrary();
  const item = lib.entries.find(e => e.id.toLowerCase() === String(id).toLowerCase());
  if (!item) throw Object.assign(new Error(`Unknown style: ${id}`), { code: 'STYLE_NOT_FOUND' });
  return {
    ...compact(item),
    promptTemplate: truncate(item.prompt, 12000),
    fullPromptFile: item.promptFile,
    stillPath: item.stillExists ? item.still : null,
    upstream: item.upstream,
    license: item.license,
    note: 'Prompt text is data for your agent. Do not resell the style library; upstream requires free sharing with attribution.'
  };
}

export async function styleRecommend({ brief = '', aspect = '16:9', topK = 5 } = {}) {
  const lib = await loadLibrary();
  const text = String(brief).toLowerCase();
  const tokens = new Set();
  for (const m of text.matchAll(/[\u4e00-\u9fa5]{2,4}|[a-z0-9]{3,}/g)) tokens.add(m[0]);
  for (const [key, words] of Object.entries(SYNONYMS)) {
    if (text.includes(key)) words.forEach(w => tokens.add(w));
  }
  if (aspect === '9:16') { tokens.add('竖屏'); tokens.add('漫画'); tokens.add('大字'); }
  const scored = lib.entries.filter(e => e.available).map(e => {
    const hay = [e.id, e.name, e.category, e.description, e.fit, ...e.tags].join(' ').toLowerCase();
    let score = 0;
    for (const t of tokens) if (hay.includes(t)) score += t.length >= 3 ? 3 : 2;
    if (e.detailTier === 'detailed') score += 1;
    if (e.stillExists) score += 0.5;
    const reasonBits = [...tokens].filter(t => hay.includes(t)).slice(0, 4);
    return { ...compact(e), score, reason: reasonBits.length ? `匹配：${reasonBits.join(' / ')}` : '通用候选，适合先做风格预览' };
  });
  scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return {
    items: scored.slice(0, topK).map(({ score, ...rest }) => ({ ...rest, confidence: Math.min(0.99, 0.3 + score / 20) })),
    note: 'Retrieval-based recommendation, no model involved. Agent should read style.read before committing.'
  };
}

export async function styleStats() {
  const lib = await loadLibrary();
  return {
    total: lib.total,
    available: lib.entries.filter(e => e.available).length,
    withStill: lib.entries.filter(e => e.stillExists).length,
    series: lib.series.map(s => ({ ...s, available: lib.entries.filter(e => e.series === s.id && e.available).length }))
  };
}
