// Original OP camera: evaluate shot camera parameters at local time and
// produce a 2D canvas transform. Deterministic: shake comes from a seeded hash.
export function evalCamera(shot = {}, local = 0, t = 0) {
  const c = shot.camera || {};
  const move = c.move || 'hold';
  const p = Math.max(0, Math.min(1, local));
  const e = p * p * (3 - 2 * p);
  const base = {
    x: Number(c.x || 0), y: Number(c.y || 0),
    zoom: Number(c.zoom || 1), rot: Number(c.rot || 0),
    shake: Number(c.shake || 0)
  };
  let x = base.x, y = base.y, zoom = base.zoom, rot = base.rot;
  if (move === 'push') zoom = 1 + (base.zoom - 1) * e;
  else if (move === 'pull') zoom = base.zoom + (1 - base.zoom) * e;
  else if (move === 'track' || move === 'pan') { x = base.x * e; y = base.y * e; }
  else if (move === 'tilt') { rot = base.rot * e; x = base.x * e; }
  else if (move === 'whip') { rot = base.rot * (1 - Math.pow(1 - p, 3)); x = base.x * e; }
  // Shake: deterministic, decays with the shot's own shake amount.
  let dx = 0, dy = 0;
  if (base.shake > 0) {
    const env = Math.pow(1 - p, 2);
    dx = (Math.sin(t * 41.3) + Math.sin(t * 27.7) * 0.6) * base.shake * 0.02 * env;
    dy = (Math.cos(t * 37.1) + Math.cos(t * 19.3) * 0.6) * base.shake * 0.02 * env;
  }
  // Keep the frame inside the picture: zoom >= 1 and offset bounded.
  zoom = Math.max(1, Math.min(1.45, zoom));
  const maxOff = Math.max(0, 1 - 1 / zoom) * 0.5;
  x = Math.max(-maxOff, Math.min(maxOff, x + dx));
  y = Math.max(-maxOff, Math.min(maxOff, y + dy));
  rot = Math.max(-8, Math.min(8, rot));
  // When the camera rotates, zoom in enough so the rotated frame still covers
  // the canvas; otherwise the background edge swings into view.
  if (Math.abs(rot) > 0.2) {
    const rad = Math.abs(rot) * Math.PI / 180;
    const need = Math.cos(rad) + Math.sin(rad);
    zoom = Math.max(zoom, Math.min(1.45, need * 1.012));
  }
  return { x, y, zoom, rot, move };
}

export function applyCamera(ctx, cam, W, H) {
  ctx.translate(W / 2, H / 2);
  ctx.rotate((cam.rot * Math.PI) / 180);
  ctx.scale(cam.zoom, cam.zoom);
  ctx.translate(-W / 2 - cam.x * W, -H / 2 - cam.y * H);
}
