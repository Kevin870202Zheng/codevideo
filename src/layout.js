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
