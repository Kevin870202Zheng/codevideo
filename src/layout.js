import { getProject } from './store.js';
import { openScenePage } from './renderer.js';

// Text layout check. The scene is driven through renderAt(t) in Chrome; every
// fillText call is wrapped to record its real bounding box (measured with the
// current transform, in canvas pixels). A box that crosses the safe zone is a
// violation: the text would be cut off or sit on the frame edge on some players.

const INSTRUMENT = `
window.__layout = [];
(function () {
  const proto = CanvasRenderingContext2D.prototype;
  const orig = proto.fillText;
  proto.fillText = function (text, x, y) {
    const m = this.measureText(String(text));
    const t = this.getTransform();
    const sx = Math.hypot(t.a, t.b), sy = Math.hypot(t.c, t.d);
    window.__layout.push({
      text: String(text),
      x: t.a * x + t.c * y + t.e,
      y: t.b * x + t.d * y + t.f,
      left: (m.actualBoundingBoxLeft || 0) * sx,
      right: (m.actualBoundingBoxRight || 0) * sx,
      ascent: (m.actualBoundingBoxAscent || 0) * sy,
      descent: (m.actualBoundingBoxDescent || 0) * sy,
      fontSize: parseFloat(this.font) || 0
    });
    return orig.apply(this, arguments);
  };
})();`;

function sampleTimes(spec) {
  const dur = Number(spec.duration || 15);
  const order = Array.isArray(spec.shotOrder) && spec.shotOrder.length ? spec.shotOrder : Object.keys(spec.shots || {});
  const times = new Set([0, dur - 0.05]);
  const n = Math.max(1, order.length);
  order.forEach((id, i) => {
    const s = spec.shots?.[id] || {};
    const start = Number(s.start ?? (dur / n) * i);
    const end = Number(s.end ?? (dur / n) * (i + 1));
    for (const f of [0.05, 0.5, 0.95]) times.add(Number((start + (end - start) * f).toFixed(3)));
  });
  return [...times].filter(t => t >= 0 && t <= dur).sort((a, b) => a - b);
}

/**
 * Inspect every sampled frame and report text outside the safe zone.
 * Safe zone = constraints.safeInset (default 5%) on each side.
 */
export async function checkTextLayout(projectId, { times = null, width = 1280, height = 720 } = {}) {
  const meta = await getProject(projectId);
  const spec = meta.spec || {};
  const inset = Number.parseFloat(String(spec.constraints?.safeInset ?? '5%')) / 100 || 0.05;
  const sampled = times || sampleTimes(spec);
  const { page } = await openScenePage(projectId, { width, height });
  const violations = [];
  let checked = 0;
  try {
    await page.evaluate(INSTRUMENT);
    const canvasSize = await page.evaluate(() => {
      const c = document.querySelector('canvas');
      return c ? { w: c.width, h: c.height } : null;
    });
    if (!canvasSize) return { ok: false, projectId, error: 'no canvas in scene', violations, checked };
    const W = canvasSize.w, H = canvasSize.h;
    const minX = W * inset, maxX = W * (1 - inset), minY = H * inset, maxY = H * (1 - inset);
    for (const t of sampled) {
      const items = await page.evaluate(tt => {
        window.__layout = [];
        try { window.renderAt(tt); } catch (e) { return { error: e.message, items: [] }; }
        return { items: window.__layout };
      }, t);
      if (items.error) violations.push({ t, text: '', edge: 'render', over: 0, message: 'renderAt threw: ' + items.error });
      for (const it of items.items) {
        if (!it.text.trim()) continue;
        checked++;
        const edges = [
          ['left', minX - (it.x - it.left)],
          ['right', (it.x + it.right) - maxX],
          ['top', minY - (it.y - it.ascent)],
          ['bottom', (it.y + it.descent) - maxY]
        ].filter(([, over]) => over > 0.5);
        for (const [edge, over] of edges) {
          violations.push({ t: Number(t.toFixed(3)), text: it.text.slice(0, 40), edge, over: Math.round(over) });
        }
      }
    }
    const fontError = await page.evaluate(() => window.__fontError || null);
    return {
      ok: violations.length === 0 && !fontError,
      projectId, revision: meta.revision, canvas: { width: W, height: H }, safeInset: inset,
      sampledTimes: sampled, checked, fontError,
      violations: violations.slice(0, 50), totalViolations: violations.length
    };
  } finally {
    await page.close();
  }
}

/** Text boxes drawn at time t, in canvas pixels. Used to check where text actually lands. */
export async function measureTextAt(projectId, t, { width = 1280, height = 720 } = {}) {
  const { page } = await openScenePage(projectId, { width, height });
  try {
    await page.evaluate(INSTRUMENT);
    const size = await page.evaluate(() => {
      const c = document.querySelector('canvas');
      return { w: c.width, h: c.height };
    });
    const items = await page.evaluate(tt => {
      window.__layout = [];
      window.renderAt(tt);
      return window.__layout;
    }, Number(t));
    return { canvas: size, items: items.filter(it => it.text.trim()) };
  } finally {
    await page.close();
  }
}

// Text contrast. Each frame is drawn twice: once with text, recording every
// fillText box, its fill colour and any outline colour; once without text, to
// read the background under each box. The background is taken at the 90th
// percentile of luminance (the brightest pixels the text sits on). A text with
// an outline is measured against the outline, since that is what the reader sees.
// Text still fading in (alpha < 0.5) is skipped.
const CONTRAST_INSTRUMENT = `
window.__ct = [];
window.__noText = false;
window.__pendingStroke = null;
(function () {
  const proto = CanvasRenderingContext2D.prototype;
  const fillOrig = proto.fillText, strokeOrig = proto.strokeText;
  proto.strokeText = function (text) {
    if (window.__noText) return;
    window.__pendingStroke = { text: String(text), color: String(this.strokeStyle) };
    return strokeOrig.apply(this, arguments);
  };
  proto.fillText = function (text, x, y) {
    if (window.__noText) return;
    const str = String(text);
    const ps = window.__pendingStroke;
    window.__pendingStroke = null;
    const m = this.measureText(str);
    const t = this.getTransform();
    const sx = Math.hypot(t.a, t.b), sy = Math.hypot(t.c, t.d);
    const cx = t.a * x + t.c * y + t.e, cy = t.b * x + t.d * y + t.f;
    window.__ct.push({
      text: str,
      fill: String(this.fillStyle),
      edge: ps && ps.text === str ? ps.color : null,
      box: [cx - (m.actualBoundingBoxLeft || 0) * sx, cy - (m.actualBoundingBoxAscent || 0) * sy,
            cx + (m.actualBoundingBoxRight || 0) * sx, cy + (m.actualBoundingBoxDescent || 0) * sy]
    });
    return fillOrig.apply(this, arguments);
  };
})();`;

export async function checkTextContrast(projectId, { times = null, width = 1280, height = 720, minRatio = 3, setup = null } = {}) {
  const meta = await getProject(projectId);
  const spec = meta.spec || {};
  const sampled = times || sampleTimes(spec);
  const { page } = await openScenePage(projectId, { width, height, look: spec.look || null });
  const violations = [];
  let checked = 0;
  try {
    await page.evaluate(CONTRAST_INSTRUMENT);
    if (setup) await page.evaluate(setup);
    for (const t of sampled) {
      const items = await page.evaluate(tt => {
        const parse = s => {
          const m = /rgba?\(\s*(\d+)\D+(\d+)\D+(\d+)(?:\D+([\d.]+))?/.exec(s);
          if (m) return { rgb: [+m[1], +m[2], +m[3]], a: m[4] === undefined ? 1 : +m[4] };
          const h = /^#([0-9a-f]{6})$/i.exec(s);
          if (h) { const n = parseInt(h[1], 16); return { rgb: [n >> 16, (n >> 8) & 255, n & 255], a: 1 }; }
          return null;
        };
        const lin = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
        const lum = rgb => 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
        const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        window.__noText = false;
        window.__ct = [];
        window.renderAt(tt);
        const found = window.__ct.slice();
        window.__noText = true;
        window.renderAt(tt);
        window.__noText = false;
        const canvas = document.querySelector('canvas');
        const ctx = canvas.getContext('2d');
        const out = [];
        for (const it of found) {
          const fill = parse(it.fill);
          if (!fill || fill.a < 0.5) continue;
          const edge = it.edge ? parse(it.edge) : null;
          let r;
          if (edge) {
            r = ratio(lum(fill.rgb), lum(edge.rgb));
          } else {
            const x0 = Math.max(0, Math.floor(it.box[0])), y0 = Math.max(0, Math.floor(it.box[1]));
            const x1 = Math.min(canvas.width, Math.ceil(it.box[2])), y1 = Math.min(canvas.height, Math.ceil(it.box[3]));
            if (x1 <= x0 || y1 <= y0) continue;
            const d = ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data;
            const ls = [];
            for (let i = 0; i < d.length; i += 4 * 3) ls.push(lum([d[i], d[i + 1], d[i + 2]]));
            ls.sort((a, b) => a - b);
            const bg = ls[Math.min(ls.length - 1, Math.floor(ls.length * 0.9))];
            r = ratio(lum(fill.rgb), bg);
          }
          out.push({ text: it.text.slice(0, 40), ratio: Math.round(r * 100) / 100, outlined: !!edge });
        }
        return out;
      }, Number(t));
      for (const it of items) {
        checked++;
        if (it.ratio < minRatio) violations.push({ t: Number(t.toFixed(3)), text: it.text, ratio: it.ratio, outlined: it.outlined });
      }
    }
    return {
      ok: violations.length === 0,
      projectId, revision: meta.revision, minRatio,
      sampledTimes: sampled, checked,
      violations: violations.slice(0, 50), totalViolations: violations.length
    };
  } finally {
    await page.close();
  }
}
