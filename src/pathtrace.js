/**
 * M2 — offline WebGPU/WebGL path-tracing backend (MuTracer).
 *
 * A scene is still a file: `scene/index.html` plus the MuTracer runtime copied
 * next to it. The page exposes the same `window.renderAt(t)` contract as every
 * other CodeVideo scene, except that it is async and converges a deterministic
 * sample sequence before presenting. Spec remains the single source of truth;
 * this module only compiles `spec.renderer` + `spec.materials` into a scene.
 */
import path from 'node:path';
import fsp from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { getProject, writeProjectFile } from './store.js';
import { sha256 } from './util.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(HERE, '..', 'node_modules', '@meimu/mutracer', 'dist');

export const PATHTRACE_RUNTIME_VERSION = 'mutracer-0.4.0';

export const PATHTRACE_DEFAULTS = Object.freeze({
  samples: 64,          // final per-frame spp
  previewSamples: 8,    // still/contact-sheet spp
  bounces: 4,
  seed: 20261130,       // sampleSequenceOffset base; offset = seed + round(t*1000)
  denoiser: 'auto',     // auto | oidn | jnlm | none
  toneMapping: 'agx',
  backend: 'auto',      // auto | webgpu | webgl
  scene: 'materials'    // materials | rainy-night | rainy-night-woman
});

export const PATHTRACE_ANIMATION_DEFAULTS = Object.freeze({ clip: 0, timeScale: 1, loop: true, startOffset: 0 });

export function pathtraceConfig(spec = {}) {
  const cfg = { ...PATHTRACE_DEFAULTS, ...(spec.pathtrace || {}) };
  cfg.animation = { ...PATHTRACE_ANIMATION_DEFAULTS, ...(spec.pathtrace?.animation || {}) };
  if (spec.pathtrace?.characterOptions?.clip != null) cfg.animation.clip = spec.pathtrace.characterOptions.clip;
  if (spec.pathtrace?.characterOptions?.timeScale != null) cfg.animation.timeScale = spec.pathtrace.characterOptions.timeScale;
  if (spec.pathtrace?.characterOptions?.loop != null) cfg.animation.loop = spec.pathtrace.characterOptions.loop;
  return cfg;
}

/** Materials affect the scene program; include them (and their parameters) in the fingerprint. */
export function pathtraceFingerprint(spec = {}) {
  const cfg = pathtraceConfig(spec);
  return sha256(JSON.stringify({
    cfg,
    runtime: PATHTRACE_RUNTIME_VERSION,
    materials: (spec.materials || []).map(m => ({ id: m.id, parameters: m.parameters || {} })),
    look: { grade: spec.look?.grade, bloom: spec.look?.bloom } || null
  }));
}

export function isPathtrace(spec = {}) {
  return spec.renderer === 'webgpu-pathtrace' || spec.renderer === 'pathtrace';
}

/** Copy the two runtime files MuTracer needs. Relative paths keep the scene portable. */
export async function installPathtraceRuntime(projectId) {
  const files = [
    ['mutracer.umd.js', 'scene/mutracer.umd.js'],
    ['assets/bvh.worker.js', 'scene/assets/bvh.worker.js']
  ];
  const copied = [];
  for (const [src, dest] of files) {
    const data = await fsp.readFile(path.join(DIST, src));
    await writeProjectFile(projectId, dest, data);
    copied.push(dest);
  }
  // glTF bridge: Three.js + GLTFLoader, using the UMD's fromTHREEScene.
  const bridge = await fsp.readFile(path.join(HERE, 'gltf-bridge.bundle.js'));
  await writeProjectFile(projectId, 'scene/gltf-bridge.js', bridge);
  copied.push('scene/gltf-bridge.js');
  return copied;
}

function html(cfg) {
  const cfgJson = JSON.stringify(cfg).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>CodeVideo · Path Trace</title>
<style>html,body{margin:0;padding:0;background:#05070b;overflow:hidden}canvas{display:block;width:100vw;height:100vh}</style>
</head>
<body>
<canvas id="c"></canvas>
<script src="mutracer.umd.js"><\/script>
<script src="gltf-bridge.js"><\/script>
<script>
"use strict";
var PT = ${cfgJson};
var M = window.MuTracer;
var engine = null, render = null, camera = null, sceneReady = null;
var backend = 'unknown', denoiserUsed = 'none', initError = null;
var canvas = document.getElementById('c');
// MuTracer's Render fixes its dimensions at construction, so the drawing buffer
// must match the requested render profile before the engine is created.
canvas.width = Math.max(1, window.innerWidth);
canvas.height = Math.max(1, window.innerHeight);

window.__sceneMeta = {
  title: 'CodeVideo path-trace', duration: PT.duration, fps: PT.fps,
  renderer: 'webgpu-pathtrace', backend: 'unknown', denoiser: 'none',
  samples: PT.samples, previewSamples: PT.previewSamples, seed: PT.seed,
  materials: PT.materials.map(function (m) { return m.id; })
};

function envTexture() {
  var w = 128, h = 64, data = new Float32Array(w * h * 4);
  for (var y = 0; y < h; y++) {
    var v = y / (h - 1);
    for (var x = 0; x < w; x++) {
      var u = x / (w - 1), i = (y * w + x) * 4;
      var b = 0.006 + 0.045 * Math.pow(v, 4);
      var horizon = Math.exp(-Math.pow((v - 0.55) * 9, 2)) * 0.06;
      var neonR = Math.exp(-Math.pow((u - 0.18) * 11, 2)) * Math.exp(-Math.pow((v - 0.58) * 7, 2)) * 0.9;
      var neonB = Math.exp(-Math.pow((u - 0.78) * 11, 2)) * Math.exp(-Math.pow((v - 0.58) * 7, 2)) * 0.8;
      data[i] = b * 0.65 + horizon * 0.7 + neonR;
      data[i + 1] = b * 0.8 + horizon * 0.5 + neonB * 0.35;
      data[i + 2] = b + horizon + neonB;
      data[i + 3] = 1;
    }
  }
  return new M.Texture({ data: data, width: w, height: h });
}

function makeMaterial(id, params) {
  var p = params || {};
  var mat;
  if (id === 'skin-sss') {
    mat = new M.OpenPBRMaterial({
      baseColor: p.baseColor || [0.62, 0.40, 0.32],
      specularRoughness: 0.32, specularColor: [0.028, 0.028, 0.028],
      subsurfaceWeight: 0.85, subsurfaceColor: [0.92, 0.42, 0.30],
      subsurfaceRadius: 1.2, subsurfaceRadiusScale: [1.0, 0.24, 0.12],
      subsurfaceAnisotropy: 0.3, coatWeight: 0.12, coatRoughness: 0.22
    });
  } else if (id === 'cloth-sheen') {
    mat = new M.OpenPBRMaterial({
      baseColor: p.baseColor || [0.045, 0.10, 0.19],
      specularRoughness: 0.82,
      fuzzWeight: 0.55, fuzzColor: p.sheenColor || [0.28, 0.46, 0.72], fuzzRoughness: 0.55,
      coatWeight: 0.18, coatRoughness: 0.42, subsurfaceWeight: 0.08
    });
  } else if (id === 'wet-asphalt-lagarde') {
    mat = new M.OpenPBRMaterial({
      baseColor: [0.014, 0.018, 0.026], specularRoughness: 0.22,
      coatWeight: 0.92, coatRoughness: 0.035,
      fuzzWeight: 0.05, fuzzColor: [0.12, 0.16, 0.22], fuzzRoughness: 0.9
    });
  } else {
    mat = new M.OpenPBRMaterial({ baseColor: [0.36, 0.40, 0.48], specularRoughness: 0.25, baseMetalness: 0.85 });
  }
  return mat;
}

function sphere(x, y, z, r, material) {
  var mesh = new M.Mesh(M.createSphereGeometry(48, 24), material);
  mesh.position = [x, y, z];
  mesh.transform[0] = r; mesh.transform[5] = r; mesh.transform[10] = r;
  return mesh;
}

function buildScene() {
  var byId = {};
  PT.materials.forEach(function (m) { byId[m.id] = m.parameters || {}; });
  var skin = makeMaterial('skin-sss', byId['skin-sss']);
  var cloth = makeMaterial('cloth-sheen', byId['cloth-sheen']);
  var asphalt = makeMaterial('wet-asphalt-lagarde', byId['wet-asphalt-lagarde']);

  var ground = new M.Mesh(M.createPlaneGeometry(), asphalt);
  ground.position = [0, 0, 0];
  ground.transform[0] = 14; ground.transform[10] = 14;

  var meshes = [
    ground,
    sphere(-1.35, 0.92, 0, 0.80, skin),
    sphere(0.0, 0.92, 0, 0.80, cloth),
    sphere(1.35, 0.92, 0, 0.80, makeMaterial('metal', {}))
  ];

  var key = new M.RectLight({ size: [3, 3], color: [0.85, 0.92, 1.0], intensity: 12 });
  key.position = [0, 4.2, 2.2]; key.lookAt([0, 0.4, 0]);
  var neonR = new M.RectLight({ size: [1.6, 4.0], color: [1.0, 0.10, 0.14], intensity: 24 });
  neonR.position = [-3.6, 2.0, -0.6]; neonR.lookAt([0, 1.0, 0]);
  var neonB = new M.RectLight({ size: [1.6, 4.0], color: [0.08, 0.35, 1.0], intensity: 22 });
  neonB.position = [3.6, 2.0, -0.6]; neonB.lookAt([0, 1.0, 0]);
  var rim = new M.RectLight({ size: [4, 1.4], color: [0.35, 0.62, 1.0], intensity: 9 });
  rim.position = [0, 1.8, -3.4]; rim.lookAt([0, 1.0, 0]);

  camera = new M.Camera({ projection: 'perspective', fov: 40, near: 0.05, far: 200 });
  camera.fStop = PT.fStop || 2.8;
  camera.focusDistance = 5.0;
  camera.aspect = canvas.width / Math.max(1, canvas.height);
  camera.position = [0, 1.48, 5.0];
  camera.lookAt([0, 0.92, 0]);

  engine = new M.Engine({ canvas: canvas, backend: PT.backend });
  var envSource = PT.hdriDataUrl ? M.loadRGBE(PT.hdriDataUrl) : Promise.resolve(envTexture());
  return envSource.then(function (map) {
    var env = new M.EnvironmentLight({ map: map, intensity: PT.hdri ? 0.5 : 0.85 });
    engine.scene = { meshes: meshes, lights: [key, neonR, neonB, rim, env], background: [0.003, 0.005, 0.009, 1] };
    engine.camera = camera;
    render = new M.Render(engine, { width: canvas.width, height: canvas.height, bounces: PT.bounces });
    engine.display.toneMapping = PT.toneMapping || 'agx';
    engine.display.setSize(canvas.width, canvas.height);
    window.__sceneMeta.hdri = PT.hdri || null;
    return engine.init();
  }).then(function (info) {
    backend = info.backend;
    window.__sceneMeta.backend = backend;
    sceneReady = true;
    return true;
  });
}

function chooseDenoiser() {
  if (PT.denoiser === 'none') return Promise.resolve('none');
  if (PT.denoiser === 'oidn' && backend === 'webgpu') {
    return render.setDenoiser({ type: 'oidn', model: 'standard' }).then(function () { return 'oidn'; })
      .catch(function () { return render.setDenoiser({ type: 'jnlm' }).then(function () { return 'jnlm'; }); });
  }
  if (PT.denoiser === 'oidn' && backend !== 'webgpu') {
    // OIDN is WebGPU-only; explicitly record the downgrade.
    return render.setDenoiser({ type: 'jnlm' }).then(function () { return 'jnlm(oidn-unavailable)'; });
  }
  if (PT.denoiser === 'jnlm') return render.setDenoiser({ type: 'jnlm' }).then(function () { return 'jnlm'; });
  // auto: OIDN on WebGPU, JNLM on WebGL 2.
  if (backend === 'webgpu') {
    return render.setDenoiser({ type: 'oidn', model: 'standard' }).then(function () { return 'oidn'; })
      .catch(function () { return render.setDenoiser({ type: 'jnlm' }).then(function () { return 'jnlm'; }); });
  }
  return render.setDenoiser({ type: 'jnlm' }).then(function () { return 'jnlm'; });
}

sceneReady = buildScene().then(function () { return chooseDenoiser(); }).then(function (d) {
  denoiserUsed = d;
  window.__sceneMeta.denoiser = d;
  window.__ready = true;
  return true;
}).catch(function (e) {
  initError = (e && e.message) ? e.message : String(e);
  window.__pathtraceError = initError;
  window.__sceneMeta.error = initError;
  window.__ready = true; // let the renderer surface a precise error via renderAt
  return false;
});

window.renderAt = function (t, opts) {
  if (!sceneReady) return Promise.reject(new Error('Path-trace scene not initialized'));
  return Promise.resolve(sceneReady).then(function (ok) {
    if (!ok || initError) throw new Error('Path-trace init failed: ' + initError);
    var samples = Math.max(1, Math.round((opts && opts.samples) || PT.samples));
    var tt = Math.max(0, Math.min(PT.duration, Number(t) || 0));
    // Camera motion is deterministic in t; no Math.random anywhere in the scene.
    camera.position = [0, 1.48 + 0.05 * Math.sin(tt * 0.45), 5.0 - 0.18 * (tt / Math.max(0.001, PT.duration))];
    camera.aspect = canvas.width / Math.max(1, canvas.height);
    camera.lookAt([0, 0.92, 0]);
    engine.update();
    // @shot:s01 @el:scene:begin
    var offset = (PT.seed + Math.round(tt * 1000)) >>> 0;
    return render.converge({ samples: samples, sampleSequenceOffset: offset, timeoutMs: 600000 });
    // @shot:s01 @el:scene:end
  }).then(function () {
    engine.display.present(render);
    return { samples: (opts && opts.samples) || PT.samples, offset: (PT.seed + Math.round((Number(t) || 0) * 1000)) >>> 0, backend: backend, denoiser: denoiserUsed };
  });
};

window.__pathtraceSetSamples = function (n) { PT.samples = Math.max(1, Math.round(n)); };
window.__pathtraceInfo = function () { return { backend: backend, denoiser: denoiserUsed, error: initError, meta: window.__sceneMeta }; };
<\/script>
</body>
</html>
`;
}

/** M3 — rainy-night crossroads: procedural OpenPBR geometry, wet ground, neon GI, deterministic rain. */
function rainyHtml(cfg) {
  const cfgJson = JSON.stringify(cfg).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>CodeVideo · Rainy Night Path Trace</title>
<style>html,body{margin:0;padding:0;background:#04060a;overflow:hidden}canvas{display:block;width:100vw;height:100vh}</style>
</head>
<body>
<canvas id="c"></canvas>
<script src="mutracer.umd.js"><\/script>
<script src="gltf-bridge.js"><\/script>
<script>
"use strict";
var PT = ${cfgJson};
var M = window.MuTracer;
var engine = null, render = null, camera = null, sceneReady = null;
var backend = 'unknown', denoiserUsed = 'none', initError = null;
var canvas = document.getElementById('c');
canvas.width = Math.max(1, window.innerWidth);
canvas.height = Math.max(1, window.innerHeight);
var rain = [], taxiParts = [], personParts = [], canopyMesh = null;

window.__sceneMeta = {
  title: PT.scene === 'rainy-night-woman' ? 'Rainy night · woman with umbrella' : 'Rainy crossroads · path trace',
  duration: PT.duration, fps: PT.fps,
  renderer: 'webgpu-pathtrace', sceneKind: PT.scene,
  backend: 'unknown', denoiser: 'none', samples: PT.samples,
  previewSamples: PT.previewSamples, seed: PT.seed,
  materials: PT.materials.map(function (m) { return m.id; })
};

function hash(n) { var x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

function envTexture() {
  var w = 128, h = 64, data = new Float32Array(w * h * 4);
  for (var y = 0; y < h; y++) {
    var v = y / (h - 1);
    for (var x = 0; x < w; x++) {
      var u = x / (w - 1), i = (y * w + x) * 4;
      var sky = 0.004 + 0.03 * Math.pow(v, 5);
      var horizon = Math.exp(-Math.pow((v - 0.54) * 10, 2)) * 0.045;
      var red = Math.exp(-Math.pow((u - 0.22) * 18, 2)) * Math.exp(-Math.pow((v - 0.57) * 12, 2)) * 0.32;
      var blue = Math.exp(-Math.pow((u - 0.76) * 18, 2)) * Math.exp(-Math.pow((v - 0.57) * 12, 2)) * 0.30;
      data[i] = sky * 0.6 + horizon * 0.8 + red;
      data[i + 1] = sky * 0.75 + horizon * 0.5 + blue * 0.3;
      data[i + 2] = sky + horizon + blue;
      data[i + 3] = 1;
    }
  }
  return new M.Texture({ data: data, width: w, height: h });
}

function makeMaterial(id, params) {
  var p = params || {};
  if (id === 'skin-sss') return new M.OpenPBRMaterial({
    baseColor: p.baseColor || [0.60, 0.39, 0.31],
    specularRoughness: 0.30, specularColor: [0.028, 0.028, 0.028],
    subsurfaceWeight: 0.9, subsurfaceColor: [0.94, 0.40, 0.28],
    subsurfaceRadius: 1.3, subsurfaceRadiusScale: [1.0, 0.22, 0.11],
    subsurfaceAnisotropy: 0.3, coatWeight: 0.14, coatRoughness: 0.2
  });
  if (id === 'cloth-sheen') return new M.OpenPBRMaterial({
    baseColor: p.baseColor || [0.035, 0.075, 0.15],
    specularRoughness: 0.84,
    fuzzWeight: 0.6, fuzzColor: p.sheenColor || [0.26, 0.45, 0.72], fuzzRoughness: 0.52,
    coatWeight: 0.2, coatRoughness: 0.4, subsurfaceWeight: 0.06
  });
  if (id === 'wet-asphalt-lagarde') return new M.OpenPBRMaterial({
    baseColor: [0.012, 0.016, 0.024], specularRoughness: 0.20,
    coatWeight: 0.95, coatRoughness: 0.03,
    fuzzWeight: 0.06, fuzzColor: [0.1, 0.14, 0.2], fuzzRoughness: 0.9
  });
  return new M.OpenPBRMaterial({ baseColor: [0.32, 0.36, 0.44], specularRoughness: 0.28, baseMetalness: 0.8 });
}

function concrete() { return new M.OpenPBRMaterial({ baseColor: [0.018, 0.022, 0.032], specularRoughness: 0.88, fuzzWeight: 0.08 }); }
function glass(color) { return new M.OpenPBRMaterial({ baseColor: color, specularRoughness: 0.12, coatWeight: 0.9, coatRoughness: 0.04 }); }
function emissive(color, lum) { return new M.OpenPBRMaterial({ baseColor: [0.02, 0.02, 0.02], emissionColor: color, emissionLuminance: lum, specularRoughness: 0.4 }); }

function box(x, y, z, sx, sy, sz, mat) {
  var m = new M.Mesh(M.createCubeGeometry(), mat);
  m.position = [x, y, z];
  m.transform[0] = sx / 2; m.transform[5] = sy / 2; m.transform[10] = sz / 2;
  return m;
}
function ball(x, y, z, sx, sy, sz, mat) {
  var m = new M.Mesh(M.createSphereGeometry(24, 12), mat);
  m.position = [x, y, z];
  m.transform[0] = sx; m.transform[5] = sy; m.transform[10] = sz;
  return m;
}
/** Ellipsoid with a Z-axis tilt, for arms and legs. */
function posedBall(x, y, z, sx, sy, sz, mat, rz) {
  var m = new M.Mesh(M.createSphereGeometry(20, 10), mat);
  var c = Math.cos(rz || 0), s = Math.sin(rz || 0);
  m.transform[0] = sx * c; m.transform[1] = sx * s; m.transform[2] = 0;
  m.transform[4] = -sy * s; m.transform[5] = sy * c; m.transform[6] = 0;
  m.transform[8] = 0; m.transform[9] = 0; m.transform[10] = sz;
  m.position = [x, y, z];
  return m;
}

function buildScene() {
  var byId = {};
  PT.materials.forEach(function (m) { byId[m.id] = m.parameters || {}; });
  var skin = makeMaterial('skin-sss', byId['skin-sss']);
  var cloth = makeMaterial('cloth-sheen', byId['cloth-sheen']);
  var asphalt = makeMaterial('wet-asphalt-lagarde', byId['wet-asphalt-lagarde']);
  var wall = concrete();
  var neonRed = emissive([1.0, 0.09, 0.12], 6);
  var neonBlue = emissive([0.06, 0.32, 1.0], 6);
  var warm = emissive([1.0, 0.72, 0.35], 5);
  var rainMat = emissive([0.35, 0.5, 0.7], 0.35);

  var meshes = [];
  // Wet asphalt with a shared wetness field approximated by overlapping puddle coats.
  var ground = new M.Mesh(M.createPlaneGeometry(), asphalt);
  ground.position = [0, 0, 0]; ground.transform[0] = 22; ground.transform[10] = 22;
  meshes.push(ground);
  var puddleMat = new M.OpenPBRMaterial({ baseColor: [0.006, 0.008, 0.012], specularRoughness: 0.08, coatWeight: 1.0, coatRoughness: 0.012 });
  for (var pi = 0; pi < 7; pi++) {
    var px = (hash(pi * 3.1) * 2 - 1) * 5.5;
    var pz = -1.5 + hash(pi * 7.7) * 5;
    meshes.push(ball(px, 0.006, pz, 0.6 + hash(pi * 5.3) * 1.5, 0.008, 0.35 + hash(pi * 9.1) * 1.1, puddleMat));
  }

  // Buildings + emissive windows + neon signs (real area emitters, not painted decals).
  var bx = [-7.0, -4.6, 4.4, 7.2];
  for (var b = 0; b < bx.length; b++) {
    var height = 5 + hash(b * 2.3) * 5;
    meshes.push(box(bx[b], height / 2, -7.2, 2.6, height, 3.2, wall));
    for (var wy = 0; wy < 5; wy++) {
      for (var wx = 0; wx < 2; wx++) {
        if (hash(b * 31 + wy * 7 + wx) < 0.38) continue;
        var lit = hash(b * 17 + wy * 3 + wx + 50) > 0.5 ? warm : emissive([0.22, 0.42, 0.75], 2.2);
        meshes.push(box(bx[b] - 0.55 + wx * 1.1, 1.0 + wy * 1.25, -5.57, 0.42, 0.55, 0.04, lit));
      }
    }
  }
  meshes.push(box(-4.6, 3.4, -5.5, 0.16, 2.8, 0.1, neonRed));
  meshes.push(box(4.4, 3.0, -5.5, 0.16, 2.4, 0.1, neonBlue));

  // Original homage: a woman with an umbrella. No pixels or identity are copied
  // from the reference photograph; only the subject/theme is shared.
  var isWoman = PT.scene === 'rainy-night-woman';
  var useModel = !!PT.characterUrl;
  var sx = isWoman ? -0.22 : -0.84;
  var sz = isWoman ? 0.55 : 0.9;
  canopyMesh = null;
  if (isWoman) {
    var hair = new M.OpenPBRMaterial({ baseColor: [0.012, 0.014, 0.02], specularRoughness: 0.42, fuzzWeight: 0.18, fuzzColor: [0.08, 0.09, 0.12] });
    var umbrellaMat = new M.OpenPBRMaterial({ baseColor: [0.008, 0.010, 0.016], specularRoughness: 0.3, coatWeight: 0.55, coatRoughness: 0.12, fuzzWeight: 0.12 });
    var eye = new M.OpenPBRMaterial({ baseColor: [0.01, 0.01, 0.012], specularRoughness: 0.2 });
    var lip = new M.OpenPBRMaterial({ baseColor: [0.34, 0.12, 0.13], specularRoughness: 0.35, subsurfaceWeight: 0.3 });
    if (!useModel) {
    personParts.push(posedBall(sx - 0.09, 0.46, sz, 0.075, 0.44, 0.09, cloth, 0.04));
    personParts.push(posedBall(sx + 0.09, 0.46, sz, 0.075, 0.44, 0.09, cloth, -0.04));
    personParts.push(ball(sx, 0.78, sz, 0.21, 0.24, 0.15, cloth));
    personParts.push(ball(sx, 1.18, sz, 0.205, 0.36, 0.15, cloth));
    personParts.push(ball(sx, 1.42, sz, 0.235, 0.09, 0.14, cloth));
    personParts.push(box(sx, 1.52, sz, 0.07, 0.12, 0.07, skin));
    personParts.push(ball(sx, 1.67, sz + 0.01, 0.115, 0.14, 0.11, skin));
    personParts.push(ball(sx, 1.72, sz - 0.025, 0.13, 0.15, 0.12, hair));
    personParts.push(ball(sx - 0.115, 1.60, sz - 0.01, 0.035, 0.14, 0.06, hair));
    personParts.push(ball(sx + 0.115, 1.60, sz - 0.01, 0.035, 0.14, 0.06, hair));
    personParts.push(ball(sx - 0.045, 1.68, sz + 0.105, 0.016, 0.008, 0.008, eye));
    personParts.push(ball(sx + 0.045, 1.68, sz + 0.105, 0.016, 0.008, 0.008, eye));
    personParts.push(ball(sx, 1.64, sz + 0.115, 0.014, 0.025, 0.014, skin));
    personParts.push(ball(sx, 1.585, sz + 0.105, 0.03, 0.010, 0.010, lip));
    personParts.push(posedBall(sx - 0.22, 1.26, sz + 0.05, 0.065, 0.30, 0.075, cloth, 0.85));
    personParts.push(posedBall(sx + 0.05, 1.24, sz + 0.16, 0.065, 0.28, 0.075, cloth, -0.35));
    personParts.push(ball(sx + 0.02, 1.08, sz + 0.22, 0.055, 0.06, 0.05, skin));
    }
    canopyMesh = ball(sx + 0.02, 2.12, sz + 0.12, 0.58, 0.17, 0.52, umbrellaMat);
    personParts.push(canopyMesh);
    personParts.push(box(sx + 0.02, 2.04, sz + 0.12, 1.04, 0.008, 0.008, hair));
    personParts.push(box(sx + 0.02, 2.04, sz + 0.12, 0.008, 0.008, 0.92, hair));
    personParts.push(box(sx + 0.07, 1.55, sz + 0.20, 0.018, 0.62, 0.018, glass([0.18, 0.20, 0.24])));
  } else {
    personParts.push(ball(sx - 0.08, 0.50, sz, 0.075, 0.50, 0.085, cloth));
    personParts.push(ball(sx + 0.08, 0.50, sz, 0.075, 0.50, 0.085, cloth));
    personParts.push(ball(sx, 1.24, sz, 0.24, 0.44, 0.17, cloth));
    personParts.push(ball(sx, 1.72, sz, 0.125, 0.15, 0.125, skin));
    personParts.push(box(sx, 1.55, sz, 0.07, 0.13, 0.07, skin));
    canopyMesh = ball(sx, 2.02, sz, 0.78, 0.22, 0.70, cloth);
    personParts.push(canopyMesh);
    personParts.push(box(sx, 1.86, sz, 0.02, 0.32, 0.02, glass([0.2, 0.22, 0.26])));
  }
  meshes.push.apply(meshes, personParts);

  // Taxi with headlights and roof sign; moves slowly across frame.
  function taxi(mesh) { taxiParts.push({ mesh: mesh, baseX: mesh.position[0] }); return mesh; }
  taxi(box(2.2, 0.55, -0.8, 1.7, 0.48, 0.78, glass([0.72, 0.38, 0.04])));
  taxi(box(2.1, 0.98, -0.8, 0.95, 0.38, 0.7, glass([0.05, 0.07, 0.11])));
  for (var wi = 0; wi < 4; wi++) {
    var wheelX = 2.2 + (wi < 2 ? -0.55 : 0.55);
    var wheelZ = -0.8 + (wi % 2 === 0 ? 0.4 : -0.4);
    taxi(ball(wheelX, 0.22, wheelZ, 0.19, 0.19, 0.12, new M.OpenPBRMaterial({ baseColor: [0.01, 0.01, 0.012], specularRoughness: 0.9 })));
  }
  taxi(ball(2.95, 0.6, -0.45, 0.12, 0.09, 0.05, emissive([1.0, 0.9, 0.7], 9)));
  taxi(ball(2.95, 0.6, -1.15, 0.12, 0.09, 0.05, emissive([1.0, 0.9, 0.7], 9)));
  taxi(box(2.1, 1.26, -0.8, 0.55, 0.16, 0.34, emissive([1.0, 0.62, 0.04], 7)));
  for (var tpi = 0; tpi < taxiParts.length; tpi++) meshes.push(taxiParts[tpi].mesh);

  // Deterministic rain streaks (no Math.random, positions hashed by index).
  for (var ri = 0; ri < 70; ri++) {
    var r = box((hash(ri * 1.7) * 2 - 1) * 6, 2, (hash(ri * 4.3) * 2 - 1) * 4, 0.008, 0.34, 0.008, rainMat);
    rain.push({ mesh: r, x: r.position[0], z: r.position[2], phase: hash(ri * 9.7) * 4.5 });
    meshes.push(r);
  }

  var key = new M.RectLight({ size: [4, 4], color: [0.7, 0.82, 1.0], intensity: 8 });
  key.position = [0, 6, 3]; key.lookAt([0, 0.5, 0]);
  var lamp = new M.RectLight({ size: [1.2, 1.2], color: [1.0, 0.78, 0.42], intensity: 16 });
  lamp.position = [0.4, 5.5, 0.6]; lamp.lookAt([0, 0, 0]);
  var neonR = new M.RectLight({ size: [0.5, 3.0], color: [1.0, 0.08, 0.12], intensity: 22 });
  neonR.position = [-4.6, 3.4, -5.2]; neonR.lookAt([0, 1.2, 0]);
  var neonB = new M.RectLight({ size: [0.5, 2.6], color: [0.06, 0.3, 1.0], intensity: 22 });
  neonB.position = [4.4, 3.0, -5.2]; neonB.lookAt([0, 1.2, 0]);
  camera = new M.Camera({ projection: 'perspective', fov: isWoman ? 35 : 38, near: 0.05, far: 200 });
  camera.fStop = PT.fStop || (isWoman ? 2.0 : 2.2);
  camera.focusDistance = isWoman ? 5.0 : 6.2;
  camera.aspect = canvas.width / Math.max(1, canvas.height);
  camera.position = isWoman ? [0.10, 1.48, 5.0] : [0, 1.62, 6.2];
  camera.lookAt(isWoman ? [sx, 1.46, sz] : [0, 1.15, 0]);

  var faceLight = new M.RectLight({ size: [1.4, 1.4], color: [1.0, 0.82, 0.64], intensity: 11 });
  faceLight.position = [1.5, 2.0, 2.4]; faceLight.lookAt([sx, 1.65, sz]);

  engine = new M.Engine({ canvas: canvas, backend: PT.backend });
  function loadImageTexture(url) {
    return new Promise(function (res, rej) {
      var img = new Image();
      img.onload = function () { res(new M.Texture(img)); };
      img.onerror = function () { rej(new Error('texture load failed: ' + String(url).slice(0, 64))); };
      img.src = url;
    });
  }
  function loadGroundTextures() {
    var urls = PT.groundTextureUrls || {}, keys = Object.keys(urls);
    if (!keys.length) return Promise.resolve();
    return Promise.all(keys.map(function (k) {
      return loadImageTexture(urls[k]).then(function (t) { return { k: k, t: t }; });
    })).then(function (items) {
      items.forEach(function (it) {
        if (it.k === 'albedo') asphalt.map = it.t;
        else if (it.k === 'roughness') asphalt.roughnessMap = it.t;
        else if (it.k === 'normal') asphalt.normalMap = it.t;
      });
      return true;
    });
  }
  var envSource = PT.hdriDataUrl ? M.loadRGBE(PT.hdriDataUrl) : Promise.resolve(envTexture());
  var charSource = (PT.characterUrl && window.CVGLTF)
    ? window.CVGLTF.load(PT.characterUrl, PT.characterOptions || {}).then(function (model) {
        for (var ci = 0; ci < model.meshes.length; ci++) meshes.push(model.meshes[ci]);
        window.__sceneMeta.character = {
          meshCount: model.meshCount, triangles: Math.round(model.triangleCount),
          animations: model.animations.length
        };
        return model;
      })
    : Promise.resolve(null);
  return Promise.all([envSource, loadGroundTextures(), charSource]).then(function (loaded) {
    var map = loaded[0];
    var env = new M.EnvironmentLight({ map: map, intensity: PT.hdri ? 0.45 : 0.55 });
    engine.scene = { meshes: meshes, lights: [key, lamp, neonR, neonB, faceLight, env], background: [0.002, 0.004, 0.008, 1] };
    engine.camera = camera;
    render = new M.Render(engine, { width: canvas.width, height: canvas.height, bounces: PT.bounces });
    engine.display.toneMapping = PT.toneMapping || 'agx';
    engine.display.setSize(canvas.width, canvas.height);
    window.__sceneMeta.hdri = PT.hdri || null;
    return engine.init();
  }).then(function (info) {
    backend = info.backend;
    window.__sceneMeta.backend = backend;
    sceneReady = true;
    return true;
  });
}

function chooseDenoiser() {
  if (PT.denoiser === 'none') return Promise.resolve('none');
  if (PT.denoiser === 'oidn' && backend === 'webgpu')
    return render.setDenoiser({ type: 'oidn', model: 'standard' }).then(function () { return 'oidn'; })
      .catch(function () { return render.setDenoiser({ type: 'jnlm' }).then(function () { return 'jnlm'; }); });
  if (PT.denoiser === 'oidn')
    return render.setDenoiser({ type: 'jnlm' }).then(function () { return 'jnlm(oidn-unavailable)'; });
  if (PT.denoiser === 'jnlm')
    return render.setDenoiser({ type: 'jnlm' }).then(function () { return 'jnlm'; });
  if (backend === 'webgpu')
    return render.setDenoiser({ type: 'oidn', model: 'standard' }).then(function () { return 'oidn'; })
      .catch(function () { return render.setDenoiser({ type: 'jnlm' }).then(function () { return 'jnlm'; }); });
  return render.setDenoiser({ type: 'jnlm' }).then(function () { return 'jnlm'; });
}

sceneReady = buildScene().then(function () { return chooseDenoiser(); }).then(function (d) {
  denoiserUsed = d;
  window.__sceneMeta.denoiser = d;
  window.__ready = true;
  return true;
}).catch(function (e) {
  initError = (e && e.message) ? e.message : String(e);
  window.__pathtraceError = initError;
  window.__sceneMeta.error = initError;
  window.__ready = true;
  return false;
});

window.renderAt = function (t, opts) {
  if (!sceneReady) return Promise.reject(new Error('Path-trace scene not initialized'));
  return Promise.resolve(sceneReady).then(function (ok) {
    if (!ok || initError) throw new Error('Path-trace init failed: ' + initError);
    var samples = Math.max(1, Math.round((opts && opts.samples) || PT.samples));
    var tt = Math.max(0, Math.min(PT.duration, Number(t) || 0));
    var progress = tt / Math.max(0.001, PT.duration);
    // All motion is a pure function of t: deterministic, seekable, cache-friendly.
    if (PT.scene === 'rainy-night-woman') {
      camera.position = [0.10 + 0.08 * Math.sin(tt * 0.22), 1.48 + 0.025 * Math.sin(tt * 0.5), 5.0 - 0.35 * progress];
      camera.lookAt([-0.22, 1.46, 0.55]);
    } else {
      camera.position = [0.12 * Math.sin(tt * 0.22), 1.62 + 0.035 * Math.sin(tt * 0.5), 6.2 - 0.7 * progress];
      camera.lookAt([0, 1.15, 0]);
    }
    camera.aspect = canvas.width / Math.max(1, canvas.height);
    for (var ri = 0; ri < rain.length; ri++) {
      var rp = rain[ri];
      rp.mesh.position = [rp.x, 0.3 + ((rp.phase + tt * 4.5) % 4.5), rp.z];
    }
    for (var ti = 0; ti < taxiParts.length; ti++) {
      var tp = taxiParts[ti];
      tp.mesh.position[0] = tp.baseX - 1.1 * progress;
    }
    if (canopyMesh) canopyMesh.position[1] = (PT.scene === 'rainy-night-woman' ? 2.12 : 2.02) + 0.018 * Math.sin(tt * 1.3);
    engine.update();
    // @shot:s01 @el:scene:begin
    var offset = (PT.seed + Math.round(tt * 1000)) >>> 0;
    return render.converge({ samples: samples, sampleSequenceOffset: offset, timeoutMs: 600000 });
    // @shot:s01 @el:scene:end
  }).then(function () {
    engine.display.present(render);
    return { samples: (opts && opts.samples) || PT.samples, offset: (PT.seed + Math.round((Number(t) || 0) * 1000)) >>> 0, backend: backend, denoiser: denoiserUsed };
  });
};

window.__pathtraceInfo = function () { return { backend: backend, denoiser: denoiserUsed, error: initError, meta: window.__sceneMeta }; };
<\/script>
</body>
</html>
`;
}

/**
 * Plan B — the entire source scene lives in Three.js and is synced into
 * MuTracer by THREESync every frame. This enables real skinning animation,
 * bone-anchored props and dynamic geometry refits.
 */
function threeSceneHtml(cfg) {
  const cfgJson = JSON.stringify(cfg).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>CodeVideo · Three.js → MuTracer path trace</title>
<style>html,body{margin:0;padding:0;background:#04060a;overflow:hidden}canvas{display:block;width:100vw;height:100vh}</style>
</head>
<body>
<canvas id="c"></canvas>
<script src="mutracer.umd.js"><\/script>
<script src="gltf-bridge.js"><\/script>
<script>
"use strict";
var PT = ${cfgJson};
var M = window.MuTracer, B = window.CVGLTF, T = B.THREE;
var canvas = document.getElementById('c');
canvas.width = Math.max(1, window.innerWidth);
canvas.height = Math.max(1, window.innerHeight);
var engine = null, render = null, sync = null, camera = null, scene = null;
var character = null, prop = null, backend = 'unknown', denoiserUsed = 'none';
var initError = null, sceneReady = null, rain = [], taxiGroup = null;
var rainDir = null, rainRel = null, umbrellaUp = null, umbrellaShaft = null;

window.__sceneMeta = {
  title: 'Rainy night · animated woman with umbrella', duration: PT.duration, fps: PT.fps,
  renderer: 'webgpu-pathtrace', source: 'threejs', sceneKind: PT.scene,
  backend: 'unknown', denoiser: 'none', samples: PT.samples,
  previewSamples: PT.previewSamples, seed: PT.seed,
  materials: PT.materials.map(function (m) { return m.id; }),
  animation: PT.animation
};

function hash(n) { var x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
function standard(color, rough, metal) {
  return new T.MeshStandardMaterial({ color: new T.Color(color), roughness: rough, metalness: metal || 0 });
}
function box(x, y, z, sx, sy, sz, material) {
  var m = new T.Mesh(new T.BoxGeometry(sx, sy, sz), material);
  m.position.set(x, y, z); return m;
}
function ball(x, y, z, sx, sy, sz, material) {
  var m = new T.Mesh(new T.SphereGeometry(1, 20, 10), material);
  m.position.set(x, y, z); m.scale.set(sx, sy, sz); return m;
}

async function buildScene() {
  scene = new T.Scene();
  scene.background = new T.Color(0x05070c);
  camera = new T.PerspectiveCamera(35, canvas.width / Math.max(1, canvas.height), 0.05, 200);
  camera.position.set(0.10, 1.48, 5.0);
  camera.lookAt(-0.22, 1.46, 0.55);
  camera.filmGauge = 35;
  camera.focus = 5.0;

  // Rain direction is a spec-level fact. The umbrella canopy must oppose it;
  // only the grip follows the hand bone, not the canopy orientation.
  var uc = PT.umbrellaConstraint || {};
  var rd = uc.rainDir || PT.rainDir || [0.18, -1, -0.25];
  rainDir = new T.Vector3(rd[0], rd[1], rd[2]).normalize();
  var rainSpeed = uc.rainSpeed == null ? 6 : uc.rainSpeed;
  var cv = uc.characterVelocity || [0, 0, 0.35];
  // Apparent rain in the walking person's frame: v_rm = v_rain - v_person.
  // The umbrella shaft points along -v_rm (canopy faces the incoming rain),
  // and the tilt from vertical is atan(v_person / v_fall).
  rainRel = rainDir.clone().multiplyScalar(rainSpeed).sub(new T.Vector3(cv[0], cv[1], cv[2])).normalize();
  umbrellaUp = rainRel.clone().negate();
  window.__sceneMeta.rainDir = rainDir.toArray();
  window.__sceneMeta.rainRel = rainRel.toArray();
  window.__sceneMeta.umbrellaUp = umbrellaUp.toArray();
  window.__sceneMeta.umbrellaTiltDeg = Number((Math.acos(Math.max(-1, Math.min(1, umbrellaUp.y))) * 180 / Math.PI).toFixed(1));

  var groundMat = new T.MeshPhysicalMaterial({
    color: new T.Color(0x0b0e15), roughness: 0.32, metalness: 0,
    clearcoat: 0.96, clearcoatRoughness: 0.028, fuzz: 0.04
  });
  var urls = PT.groundTextureUrls || {};
  if (Object.keys(urls).length) {
    var loader = new T.TextureLoader();
    var keys = Object.keys(urls);
    for (var ki = 0; ki < keys.length; ki++) {
      var ch = keys[ki];
      var tex = await loader.loadAsync(urls[ch]);
      tex.wrapS = T.RepeatWrapping; tex.wrapT = T.RepeatWrapping;
      tex.repeat.set(10, 10);
      if (ch === 'albedo') { tex.colorSpace = T.SRGBColorSpace; groundMat.map = tex; }
      else if (ch === 'roughness') groundMat.roughnessMap = tex;
      else if (ch === 'normal') { groundMat.normalMap = tex; groundMat.normalScale = new T.Vector2(0.65, 0.65); }
    }
  }
  var ground = new T.Mesh(new T.PlaneGeometry(44, 44), groundMat);
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);
  var puddleMat = new T.MeshPhysicalMaterial({ color: 0x060810, roughness: 0.06, clearcoat: 1, clearcoatRoughness: 0.012 });
  for (var pi = 0; pi < 7; pi++) {
    var p = ball((hash(pi * 3.1) * 2 - 1) * 5.5, 0.006, -1.5 + hash(pi * 7.7) * 5,
      0.6 + hash(pi * 5.3) * 1.5, 0.008, 0.35 + hash(pi * 9.1) * 1.1, puddleMat);
    scene.add(p);
  }

  var wall = standard(0x121620, 0.88, 0);
  var bx = [-7.0, -4.6, 4.4, 7.2];
  for (var b = 0; b < bx.length; b++) {
    var hgt = 5 + hash(b * 2.3) * 5;
    scene.add(box(bx[b], hgt / 2, -7.2, 2.6, hgt, 3.2, wall));
    for (var wy = 0; wy < 5; wy++) for (var wx = 0; wx < 2; wx++) {
      if (hash(b * 31 + wy * 7 + wx) < 0.38) continue;
      var warm = hash(b * 17 + wy * 3 + wx + 50) > 0.5;
      var win = new T.MeshStandardMaterial({
        color: warm ? 0x1a1208 : 0x081020,
        emissive: warm ? new T.Color(0xffae52) : new T.Color(0x3a78ff),
        emissiveIntensity: warm ? 2.2 : 1.6, roughness: 0.4
      });
      scene.add(box(bx[b] - 0.55 + wx * 1.1, 1.0 + wy * 1.25, -5.57, 0.42, 0.55, 0.04, win));
    }
  }
  var neonR = new T.MeshStandardMaterial({ color: 0x180204, emissive: new T.Color(0xff1620), emissiveIntensity: 6 });
  var neonB = new T.MeshStandardMaterial({ color: 0x020818, emissive: new T.Color(0x1052ff), emissiveIntensity: 6 });
  scene.add(box(-4.6, 3.4, -5.5, 0.16, 2.8, 0.1, neonR));
  scene.add(box(4.4, 3.0, -5.5, 0.16, 2.4, 0.1, neonB));

  taxiGroup = new T.Group();
  taxiGroup.add(box(2.2, 0.55, -0.8, 1.7, 0.48, 0.78, standard(0xb85a08, 0.34, 0.55)));
  taxiGroup.add(box(2.1, 0.98, -0.8, 0.95, 0.38, 0.7, standard(0x0a0e18, 0.12, 0.1)));
  for (var wi = 0; wi < 4; wi++) {
    taxiGroup.add(ball(2.2 + (wi < 2 ? -0.55 : 0.55), 0.22, -0.8 + (wi % 2 === 0 ? 0.4 : -0.4), 0.19, 0.19, 0.12, standard(0x050507, 0.9, 0)));
  }
  var lampMat = new T.MeshStandardMaterial({ color: 0x201808, emissive: new T.Color(0xffe0aa), emissiveIntensity: 9 });
  taxiGroup.add(ball(2.95, 0.6, -0.45, 0.12, 0.09, 0.05, lampMat));
  taxiGroup.add(ball(2.95, 0.6, -1.15, 0.12, 0.09, 0.05, lampMat));
  taxiGroup.add(box(2.1, 1.26, -0.8, 0.55, 0.16, 0.34, lampMat));
  scene.add(taxiGroup);

  var rainMat = new T.MeshStandardMaterial({ color: 0x0a1018, emissive: new T.Color(0x5a7aa8), emissiveIntensity: 0.35 });
  for (var ri = 0; ri < 70; ri++) {
    var r = box((hash(ri * 1.7) * 2 - 1) * 6, 2, (hash(ri * 4.3) * 2 - 1) * 4, 0.008, 0.34, 0.008, rainMat);
    r.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), rainRel.clone().negate());
    rain.push({ mesh: r, x: r.position.x, z: r.position.z, phase: hash(ri * 9.7) * 4.5 });
    scene.add(r);
  }

  var key = new T.RectAreaLight(new T.Color(0xbcd2ff), 8, 4, 4);
  key.position.set(0, 6, 3); key.lookAt(0, 0.5, 0); scene.add(key);
  var street = new T.RectAreaLight(new T.Color(0xffc980), 14, 1.4, 1.4);
  street.position.set(0.4, 5.5, 0.6); street.lookAt(0, 0, 0); scene.add(street);
  var face = new T.RectAreaLight(new T.Color(0xffd0a0), 11, 1.4, 1.4);
  face.position.set(1.5, 2.0, 2.4); face.lookAt(-0.22, 1.65, 0.55); scene.add(face);
  var nR = new T.RectAreaLight(new T.Color(0xff1420), 22, 0.5, 3.0);
  nR.position.set(-4.6, 3.4, -5.2); nR.lookAt(0, 1.2, 0); scene.add(nR);
  var nB = new T.RectAreaLight(new T.Color(0x1052ff), 22, 0.5, 2.6);
  nB.position.set(4.4, 3.0, -5.2); nB.lookAt(0, 1.2, 0); scene.add(nB);

  if (PT.hdriDataUrl) {
    var hdr = await new B.RGBELoader().loadAsync(PT.hdriDataUrl);
    hdr.mapping = T.EquirectangularReflectionMapping;
    scene.environment = hdr;
    scene.environmentIntensity = 0.45;
    window.__sceneMeta.hdri = true;
  }

  if (PT.characterUrl) {
    character = await B.load(PT.characterUrl, PT.characterOptions || {});
    scene.add(character.root);
    window.__sceneMeta.character = { bones: character.boneNames().length, clips: character.animations.map(function (a) { return a.name; }) };
  }
  if (PT.propUrl) {
    prop = await B.load(PT.propUrl, { height: 0.92, x: 0, y: 0, z: 0 });
    // The CC0 umbrella is bright sky blue with cream dots. Darken it so it
    // belongs in a night scene; THREESync picks up the material edit.
    prop.root.traverse(function (o) {
      if (o.isMesh && o.material) {
        o.material = o.material.clone();
        if (o.material.color) o.material.color.multiplyScalar(0.16);
        if (o.material.emissive) o.material.emissive.multiplyScalar(0);
      }
    });
    scene.add(prop.root);
    // A slim shaft from the canopy hub down to the hand: the CC0 model's crook
    // sits at the rim, so a longer central shaft is needed for a natural grip.
    umbrellaShaft = new T.Mesh(
      new T.CylinderGeometry(0.016, 0.016, 1, 8),
      new T.MeshStandardMaterial({ color: 0x14161c, roughness: 0.4, metalness: 0.5 })
    );
    scene.add(umbrellaShaft);
    window.__sceneMeta.prop = PT.prop && PT.prop.anchor;
  }

  engine = new M.Engine({ canvas: canvas, backend: PT.backend });
  await engine.init();
  render = new M.Render(engine, { width: canvas.width, height: canvas.height, bounces: PT.bounces });
  engine.display.toneMapping = PT.toneMapping || 'agx';
  engine.display.setSize(canvas.width, canvas.height);
  sync = new M.THREESync(engine, { scene: scene, camera: camera });
  sync.update();
  engine.update();
  backend = engine.backend;
  window.__sceneMeta.backend = backend;
  sceneReady = true;
  return true;
}

function chooseDenoiser() {
  if (PT.denoiser === 'none') return Promise.resolve('none');
  if (backend === 'webgpu' && PT.denoiser !== 'jnlm')
    return render.setDenoiser({ type: 'oidn', model: 'standard' }).then(function () { return 'oidn'; })
      .catch(function () { return render.setDenoiser({ type: 'jnlm' }).then(function () { return 'jnlm'; }); });
  if (PT.denoiser === 'oidn') return render.setDenoiser({ type: 'jnlm' }).then(function () { return 'jnlm(oidn-unavailable)'; });
  return render.setDenoiser({ type: 'jnlm' }).then(function () { return 'jnlm'; });
}

sceneReady = buildScene().then(function () { return chooseDenoiser(); }).then(function (d) {
  denoiserUsed = d;
  window.__sceneMeta.denoiser = d;
  window.__ready = true;
  return true;
}).catch(function (e) {
  initError = (e && e.message) ? e.message : String(e);
  window.__pathtraceError = initError;
  window.__sceneMeta.error = initError;
  window.__ready = true;
  return false;
});

function clipTime(t) {
  var a = PT.animation || {}, dur = 1;
  if (character && character.animations.length) {
    var clip = character.animations[Math.min(a.clip || 0, character.animations.length - 1)];
    dur = clip.duration || 1;
  }
  var raw = (a.startOffset || 0) + t * (a.timeScale == null ? 1 : a.timeScale);
  if (a.loop === false) return Math.max(0, Math.min(dur, raw));
  return ((raw % dur) + dur) % dur;
}

window.renderAt = function (t, opts) {
  if (!sceneReady) return Promise.reject(new Error('Three.js path-trace scene not initialized'));
  return Promise.resolve(sceneReady).then(function (ok) {
    if (!ok || initError) throw new Error('Path-trace init failed: ' + initError);
    var samples = Math.max(1, Math.round((opts && opts.samples) || PT.samples));
    var tt = Math.max(0, Math.min(PT.duration, Number(t) || 0));
    var progress = tt / Math.max(0.001, PT.duration);
    camera.position.set(0.10 + 0.08 * Math.sin(tt * 0.22), 1.48 + 0.025 * Math.sin(tt * 0.5), 5.0 - 0.35 * progress);
    camera.lookAt(-0.22, 1.46, 0.55);
    for (var ri = 0; ri < rain.length; ri++) {
      var rp = rain[ri];
      rp.mesh.position.y = 0.3 + ((rp.phase + tt * 4.5) % 4.5);
    }
    taxiGroup.position.x = -1.1 * progress;
    if (character) {
      character.setPose((PT.animation && PT.animation.clip) || 0, clipTime(tt));
      // Raise the right arm so the hand can actually hold the umbrella handle
      // at chest height instead of hanging at the hip.
      var headBone = character.getBone('Head');
      var headPos = headBone ? new T.Vector3().fromArray(headBone.position) : new T.Vector3(-0.22, 1.65, 0.55);
      var handTarget = headPos.clone();
      handTarget.y -= 0.34; handTarget.z += 0.16; handTarget.x += 0.10;
      character.ik(handTarget.toArray(), [0.6, 0.2, 0.4]);
    }
    if (prop && character) {
      var anchor = (PT.prop && PT.prop.anchor) || 'RightHand';
      var bone = character.getBone(anchor);
      if (bone && umbrellaUp) {
        // Source GLB lies on its side: local -X is the crook handle, local +X
        // is the canopy apex. Map +X to -v_rm so the dome faces incoming rain.
        var q = new T.Quaternion().setFromUnitVectors(new T.Vector3(1, 0, 0), umbrellaUp);
        q.multiply(new T.Quaternion().setFromAxisAngle(umbrellaUp, 0.025 * Math.sin(tt * 0.7)));
        var sc = (PT.umbrellaConstraint && PT.umbrellaConstraint.scale) || 1.0;
        // Canopy hub sits above the head; the grip is reached by a slim shaft.
        // Local +X is the canopy axis and maps to world +Y under q.
        var head = character.getBone('Head');
        var headPos = head ? new T.Vector3().fromArray(head.position) : new T.Vector3(-0.22, 1.5, 0.55);
        var hubTarget = headPos.clone(); hubTarget.y += 0.42; hubTarget.z -= 0.05;
        var canopyOffset = new T.Vector3(0, 0.35, 0).multiplyScalar(sc).applyQuaternion(q);
        prop.root.quaternion.copy(q);
        prop.root.position.copy(hubTarget).sub(canopyOffset);
        prop.root.scale.set(sc, sc, sc);
        prop.root.updateMatrixWorld(true);
        if (umbrellaShaft) {
          var hub = canopyOffset.clone().add(prop.root.position);
          var hand = new T.Vector3().fromArray(bone.position);
          var d = new T.Vector3().subVectors(hand, hub);
          var len = Math.max(0.05, d.length());
          umbrellaShaft.position.copy(hub).addScaledVector(d, 0.5);
          umbrellaShaft.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), d.normalize());
          umbrellaShaft.scale.set(1, len, 1);
          umbrellaShaft.updateMatrixWorld(true);
        }
      }
    }
    // THREESync re-evaluates skinning and writes dynamic MuTracer geometry.
    sync.update();
    engine.camera.fStop = PT.fStop || 2.0;
    engine.camera.focusDistance = 5.0;
    engine.update();
    // @shot:s01 @el:scene:begin
    var offset = (PT.seed + Math.round(tt * 1000)) >>> 0;
    return render.converge({ samples: samples, sampleSequenceOffset: offset, timeoutMs: 600000 });
    // @shot:s01 @el:scene:end
  }).then(function () {
    engine.display.present(render);
    return {
      samples: (opts && opts.samples) || PT.samples,
      offset: (PT.seed + Math.round((Number(t) || 0) * 1000)) >>> 0,
      backend: backend, denoiser: denoiserUsed,
      clipTime: character ? clipTime(Number(t) || 0) : null
    };
  });
};

window.__pathtraceInfo = function () {
  return { backend: backend, denoiser: denoiserUsed, error: initError, meta: window.__sceneMeta };
};
<\/script>
</body>
</html>
`;
}

/** Compile a path-trace scene into the project. Caller must set spec.renderer first. */
export async function buildPathtraceScene(projectId, spec) {
  if (!isPathtrace(spec)) throw Object.assign(new Error('spec.renderer is not a path-trace renderer'), { code: 'NOT_PATHTRACE' });
  const cfg = {
    ...pathtraceConfig(spec),
    duration: Number(spec.duration || 15),
    fps: Number(spec.fps || 30),
    materials: (spec.materials || []).map(m => ({ id: m.id, parameters: m.parameters || {} })),
    fStop: spec.look?.dof ? 2.0 : (spec.pathtrace?.fStop || 2.8)
  };
  const runtime = await installPathtraceRuntime(projectId);
  // file:// pages cannot fetch() sibling assets in Chrome, so an agent-supplied
  // HDRI is embedded as a data URL. The byte hash therefore lives in the scene
  // fingerprint and the frame cache invalidates when the asset changes.
  const meta = await getProject(projectId);
  if (cfg.hdri) {
    const hdriBytes = await fsp.readFile(path.join(meta.dir, 'scene', cfg.hdri));
    cfg.hdriDataUrl = 'data:application/octet-stream;base64,' + hdriBytes.toString('base64');
  }
  if (cfg.character) {
    const bytes = await fsp.readFile(path.join(meta.dir, 'scene', cfg.character));
    cfg.characterUrl = 'data:model/gltf-binary;base64,' + bytes.toString('base64');
  }
  if (cfg.prop && cfg.prop.path) {
    const bytes = await fsp.readFile(path.join(meta.dir, 'scene', cfg.prop.path));
    cfg.propUrl = 'data:model/gltf-binary;base64,' + bytes.toString('base64');
  }
  if (cfg.groundTextures) {
    cfg.groundTextureUrls = {};
    for (const [ch, rel] of Object.entries(cfg.groundTextures)) {
      const bytes = await fsp.readFile(path.join(meta.dir, 'scene', rel));
      const mime = /\.png$/i.test(rel) ? 'image/png' : 'image/jpeg';
      cfg.groundTextureUrls[ch] = `data:${mime};base64,${bytes.toString('base64')}`;
    }
  }
  const sceneKind = cfg.scene === 'rainy-night-woman' ? 'rainy-night-woman'
    : cfg.scene === 'rainy-night' ? 'rainy-night' : 'materials';
  await writeProjectFile(projectId, 'scene/index.html',
    sceneKind === 'materials' ? html(cfg)
      : sceneKind === 'rainy-night-woman' ? threeSceneHtml(cfg)
        : rainyHtml(cfg));
  return {
    ok: true, sceneMode: 'pathtrace', runtime, sceneKind,
    config: { samples: cfg.samples, previewSamples: cfg.previewSamples, bounces: cfg.bounces, seed: cfg.seed, denoiser: cfg.denoiser, backend: cfg.backend, scene: sceneKind },
    fingerprint: pathtraceFingerprint(spec),
    note: 'Offline progressive path tracing. Backend auto-selects WebGPU; headless Chromium without WebGPU uses the WebGL 2 fallback with JNLM denoising.'
  };
}

/** Runtime availability check for diagnostics (does not require a project). */
export async function pathtraceRuntimeInfo() {
  try {
    const pkg = JSON.parse(await fsp.readFile(path.join(DIST, '..', 'package.json'), 'utf8'));
    const files = await Promise.all(['mutracer.umd.js', 'assets/bvh.worker.js'].map(async f => ({
      file: f, bytes: (await fsp.stat(path.join(DIST, f))).size
    })));
    return { ok: true, version: pkg.version, files, workspace: config.workspace };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}
