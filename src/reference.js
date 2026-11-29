import fsp from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { config, log } from './config.js';

/** Pull palette / typography clues from a live brand page. No model is called. */
export async function extractReference(url, projectId = null) {
  const target = String(url || '').trim();
  if (!/^https?:\/\//i.test(target)) throw Object.assign(new Error('url must start with http:// or https://'), { code: 'BAD_URL' });
  let browser;
  try {
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-gpu'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(900);
    const raw = await page.evaluate(() => {
      const norm = c => {
        const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(c || '');
        if (!m) return null;
        return [Number(m[1]), Number(m[2]), Number(m[3])];
      };
      const counts = new Map();
      const fonts = new Map();
      const add = (rgb, weight) => {
        if (!rgb) return;
        const q = rgb.map(v => Math.round(v / 16) * 16);
        const hex = '#' + q.map(v => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('');
        counts.set(hex, (counts.get(hex) || 0) + weight);
      };
      const all = document.querySelectorAll('body *');
      for (const el of all) {
        const st = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        if (r.width < 8 || r.height < 8) continue;
        const area = Math.min(40000, r.width * r.height);
        add(norm(st.backgroundColor), Math.round(area / 4000) + 1);
        add(norm(st.color), Math.round(area / 30000) + 1);
        const fam = st.fontFamily.split(',')[0].replace(/["']/g, '').trim();
        if (fam && r.width > 100) fonts.set(fam, (fonts.get(fam) || 0) + 1);
      }
      return {
        title: document.title || '',
        themeColor: document.querySelector('meta[name="theme-color"]')?.content || '',
        description: document.querySelector('meta[name="description"]')?.content || '',
        palette: [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([color, weight]) => ({ color, weight })),
        fonts: [...fonts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, weight]) => ({ name, weight })),
        hostname: location.hostname
      };
    });
    let screenshot = null;
    if (projectId) {
      const shot = await page.screenshot({ type: 'png', fullPage: false });
      const rel = 'assets/reference.png';
      const { writeProjectFile } = await import('./store.js');
      await writeProjectFile(projectId, rel, shot);
      screenshot = rel;
    }
    return { ...raw, url: target, screenshot, extractedAt: new Date().toISOString() };
  } catch (e) {
    log('reference extraction failed:', e.message);
    throw Object.assign(new Error('Reference extraction failed: ' + e.message), { code: 'REFERENCE_FAILED' });
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

/** Turn page colors into a usable look + score starting point. */
export function directionFromReference(ref, { bpm = 100 } = {}) {
  const colors = (ref.palette || []).map(p => p.color).filter(Boolean);
  const lum = c => { const n = parseInt(c.slice(1), 16); return (n >> 16) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114; };
  const sat = c => { const n = parseInt(c.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255; return Math.max(r, g, b) - Math.min(r, g, b); };
  const dark = colors.filter(c => lum(c) < 60).sort((a, b) => lum(a) - lum(b));
  const bright = colors.filter(c => lum(c) > 110).sort((a, b) => sat(b) - sat(a));
  const pick = (arr, fallback) => arr[0] || fallback;
  return {
    look: {
      grade: {
        highlights: pick(bright, '#FFE6B0'),
        shadows: pick(dark, '#0B1626'),
        intensity: 0.14,
        blackLift: 0.018
      },
      bloom: 0.16, halation: 0.18, chromatic: 0.26, dof: 0.2,
      grain: 0.045, vignette: 0.32,
      gateWeave: false,
      camera: { zoom: 0.012, panX: 0.004, panY: 0.003, roll: 0.0015 }
    },
    score: {
      bpm, swing: 0.08, humanize: 0.008, align: 'bar',
      transition: { riser: true, impact: true },
      fx: { reverb: 0.24, delay: 0.08, sidechain: 0.32, saturation: 0.14, widen: 0.28 },
      master: { target: -16, tp: -1.5, lra: 11 },
      sections: []
    },
    palette: colors.slice(0, 8),
    fonts: (ref.fonts || []).map(f => f.name)
  };
}
