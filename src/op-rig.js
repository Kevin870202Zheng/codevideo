// Original OP character rig: evaluate a named action at local time and draw
// a simplified human figure (military silhouette) on a 2D canvas.
// Angles in degrees. Deterministic: no random, no clock.
export function poseAt(actions, poses, actionName, localT) {
  const seq = actions?.[actionName] || actions?.stand || [{ t: 0, pose: 'stand' }];
  if (seq.length === 1) {
    const only = { ...(poses[seq[0].pose] || poses.stand || {}) };
    only.__v = { armL: 0, armR: 0, torso: 0, legL: 0, legR: 0 };
    return only;
  }
  let i = 0;
  while (i < seq.length - 1 && seq[i + 1].t <= localT) i++;
  const a = seq[i], b = seq[Math.min(i + 1, seq.length - 1)];
  const span = Math.max(0.0001, b.t - a.t);
  let u = Math.max(0, Math.min(1, (localT - a.t) / span));
  if (b.easing === 'out' || b.easing === 'outExpo') u = 1 - Math.pow(1 - u, 3);
  else if (b.easing === 'outBack') { const c = 1.70158; u = 1 + (c + 1) * Math.pow(u - 1, 3) + c * Math.pow(u - 1, 2); }
  else u = u * u * (3 - 2 * u);
  const pa = poses[a.pose] || poses.stand || {}, pb = poses[b.pose] || pa;
  const out = {};
  for (const k of new Set([...Object.keys(pa), ...Object.keys(pb)])) {
    out[k] = (pa[k] ?? 0) + ((pb[k] ?? 0) - (pa[k] ?? 0)) * u;
  }
  // Velocity tells the renderer how fast each part is moving; used for
  // overlap, cloth lag and after-images. No randomness involved.
  const v = {
    armL: (pb.armL ?? 0) - (pa.armL ?? 0),
    armR: (pb.armR ?? 0) - (pa.armR ?? 0),
    torso: (pb.torso ?? 0) - (pa.torso ?? 0),
    legL: (pb.legL ?? 0) - (pa.legL ?? 0),
    legR: (pb.legR ?? 0) - (pa.legR ?? 0)
  };
  // Follow-through: forearms and head lag behind the upper body.
  out.foreL += -v.armL * 0.16;
  out.foreR += -v.armR * 0.16;
  out.head = (out.head || 0) - v.torso * 0.06;
  out.__v = v;
  return out;
}

export function drawFigure(ctx, pose, opts = {}) {
  const {
    x = 0, y = 0, scale = 1, palette = {}, t = 0,
    coat = palette.coat || '#3c4a3e', skin = palette.skin || '#d0c09f',
    gear = palette.gear || '#b9a06a', blade = palette.blade || '#d9e0d8',
    line = '#0c0f0c', lineWidth = 2.4, boil = 0, alpha = 1,
    trail = 0
  } = opts;
  ctx.save();ctx.globalAlpha *= alpha;
  const D = Math.PI / 180;
  const vel = pose.__v || {};
  const r = (deg) => deg * D;
  const L = (len, deg, ox, oy) => [ox + Math.sin(r(deg)) * len * scale, oy - Math.cos(r(deg)) * len * scale];
  const w = (n) => lineWidth * scale;
  const seg = (pts, fill, stroke = line) => {
    ctx.beginPath();
    pts.forEach((p, i) => { const jx = Math.sin(t * 9 + i * 3.1) * boil, jy = Math.cos(t * 7 + i * 2.3) * boil;
      if (i === 0) ctx.moveTo(p[0] + jx, p[1] + jy); else ctx.lineTo(p[0] + jx, p[1] + jy); });
    ctx.closePath(); if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = w(1); ctx.stroke(); }
  };

  const pelvis = [x, y - 46 * scale];
  const chest = L(38, pose.torso || 0, pelvis[0], pelvis[1]);
  const head = L(26, (pose.torso || 0) + (pose.head || 0), chest[0], chest[1]);
  // legs
  const hipL = [pelvis[0] - 9 * scale, pelvis[1]];
  const hipR = [pelvis[0] + 9 * scale, pelvis[1]];
  const kneeL = L(30, 180 + (pose.legL || 0), hipL[0], hipL[1]);
  const kneeR = L(30, 180 + (pose.legR || 0), hipR[0], hipR[1]);
  const footL = L(30, 180 + (pose.legL || 0) + (pose.kneeL || 0), kneeL[0], kneeL[1]);
  const footR = L(30, 180 + (pose.legR || 0) + (pose.kneeR || 0), kneeR[0], kneeR[1]);
  // arms
  const shL = [chest[0] - 15 * scale, chest[1] - 2 * scale];
  const shR = [chest[0] + 15 * scale, chest[1] - 2 * scale];
  const elbowL = L(26, 180 + (pose.torso || 0) + (pose.armL || 0), shL[0], shL[1]);
  const elbowR = L(26, 180 + (pose.torso || 0) + (pose.armR || 0), shR[0], shR[1]);
  const handL = L(24, 180 + (pose.torso || 0) + (pose.armL || 0) + (pose.foreL || 0), elbowL[0], elbowL[1]);
  const handR = L(24, 180 + (pose.torso || 0) + (pose.armR || 0) + (pose.foreR || 0), elbowR[0], elbowR[1]);

  // limbs first (behind torso)
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.strokeStyle = coat; ctx.lineWidth = 9 * scale;
  ctx.beginPath(); ctx.moveTo(...hipL); ctx.lineTo(...kneeL); ctx.lineTo(...footL); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(...hipR); ctx.lineTo(...kneeR); ctx.lineTo(...footR); ctx.stroke();
  ctx.strokeStyle = skin; ctx.lineWidth = 6 * scale;
  ctx.beginPath(); ctx.moveTo(...shL); ctx.lineTo(...elbowL); ctx.lineTo(...handL); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(...shR); ctx.lineTo(...elbowR); ctx.lineTo(...handR); ctx.stroke();
  // torso polygon (cel body)
  seg([
    [pelvis[0] - 14 * scale, pelvis[1]], [pelvis[0] + 14 * scale, pelvis[1]],
    [chest[0] + 17 * scale, chest[1]], [chest[0] - 17 * scale, chest[1]]
  ], coat);
  // Jacket tails with secondary motion: they lag behind torso rotation and speed.
  const cloth = (vel.torso || 0) * 0.18 + Math.sin(t * 6) * (2 + Math.abs(vel.legL || 0) * 0.05);
  seg([[pelvis[0] - 12 * scale, pelvis[1] - 10 * scale],
       [pelvis[0] - (30 + cloth) * scale, pelvis[1] + (12 + Math.abs(cloth) * 0.4) * scale],
       [pelvis[0] - 4 * scale, pelvis[1] + 4 * scale]], coat);
  seg([[pelvis[0] + 12 * scale, pelvis[1] - 10 * scale],
       [pelvis[0] + (30 - cloth) * scale, pelvis[1] + (12 + Math.abs(cloth) * 0.4) * scale],
       [pelvis[0] + 4 * scale, pelvis[1] + 4 * scale]], coat);
  // Scarf / hair ribbon trailing from the neck.
  if ((vel.torso || 0) !== 0 || trail > 0) {
    const sway = -(vel.torso || 0) * 0.12 - trail * 8;
    ctx.strokeStyle = gear; ctx.lineWidth = 3 * scale;
    ctx.beginPath(); ctx.moveTo(chest[0], chest[1] - 6 * scale);
    ctx.quadraticCurveTo(chest[0] - 20 * scale, chest[1] - 14 * scale + sway,
                         chest[0] - 42 * scale, chest[1] - 6 * scale + sway * 1.6);
    ctx.stroke();
  }
  // head
  ctx.beginPath(); ctx.ellipse(head[0], head[1], 11 * scale, 13 * scale, r((pose.head || 0) * 0.4), 0, 6.283);
  ctx.fillStyle = skin; ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = w(1); ctx.stroke();
  // hair cap
  ctx.beginPath(); ctx.ellipse(head[0], head[1] - 5 * scale, 11 * scale, 8 * scale, 0, Math.PI, 2 * Math.PI);
  ctx.fillStyle = line; ctx.fill();
  // ODM gear boxes + blades
  ctx.fillStyle = gear;
  ctx.fillRect(pelvis[0] - 24 * scale, pelvis[1] - 18 * scale, 9 * scale, 16 * scale);
  ctx.fillRect(pelvis[0] + 15 * scale, pelvis[1] - 18 * scale, 9 * scale, 16 * scale);
  ctx.strokeStyle = blade; ctx.lineWidth = 1.8 * scale;
  ctx.beginPath(); ctx.moveTo(handL[0] - 16 * scale, handL[1] + 10 * scale); ctx.lineTo(handL[0] + 8 * scale, handL[1] - 16 * scale); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(handR[0] - 8 * scale, handR[1] - 16 * scale); ctx.lineTo(handR[0] + 16 * scale, handR[1] + 10 * scale); ctx.stroke();
  // Motion arcs: fast blade strokes leave a deterministic after-image.
  if (trail > 0) {
    ctx.strokeStyle = blade; ctx.lineWidth = 1.5 * scale;
    ctx.globalAlpha *= 0.35;
    ctx.beginPath(); ctx.arc(handR[0], handR[1], 26 * scale, -1.2, 1.3); ctx.stroke();
  }
  ctx.restore();
  return { head, chest, pelvis, handL, handR, footL, footR };
}
