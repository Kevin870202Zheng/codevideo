import path from 'node:path';
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import { once } from 'node:events';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { chromium } from 'playwright';
import { config, findFfmpeg, log } from './config.js';
import { ensureDir, sha256, makeId, now, fileExists } from './util.js';
import { getProject, writeProjectFile, artifactPath } from './store.js';
import { compileScore } from './score.js';
import { isPathtrace, pathtraceConfig, pathtraceFingerprint } from './pathtrace.js';
import { verifyRender } from './verify.js';
import { clipKeys, prepareClips } from './clips.js';
import { probeAudio } from './video.js';

let browser = null;
let chromeBrowser = null;

/**
 * Path-trace scenes need a real Chrome instance: Playwright's bundled headless
 * shell cannot composite a WebGPU/WebGL canvas, so its screenshots hang.
 */
async function getBrowser(preferChrome = false) {
  if (preferChrome) {
    if (!chromeBrowser || !chromeBrowser.isConnected()) {
      try {
        chromeBrowser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] });
      } catch {
        chromeBrowser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-gpu'] });
      }
    }
    return chromeBrowser;
  }
  if (!browser || !browser.isConnected()) {
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-gpu'] });
  }
  return browser;
}

/** Versions of the software that produces frames; recorded in archives to flag drift. */
export async function rendererEnvironment() {
  const ffmpeg = findFfmpeg();
  let ffmpegLine = null;
  try {
    const { stdout } = await execFileAsync(ffmpeg, ['-version']);
    ffmpegLine = String(stdout).split('\n')[0].trim();
  } catch { ffmpegLine = 'unavailable'; }
  let chromium = null;
  try { chromium = (await getBrowser(false)).version(); } catch { chromium = 'unavailable'; }
  return { chromium, ffmpeg: ffmpegLine, platform: process.platform, arch: process.arch, node: process.version };
}

/** Open a built scene for inspection (layout lint). Caller must close page.close(). */
export async function openScenePage(id, opts = {}) {
  return openScene(id, opts);
}

async function openScene(id, { width, height, scaleFactor = 1, look = null, preferChrome = false } = {}) {
  const meta = await getProject(id);
  const dir = meta.dir;
  const entry = path.join(dir, 'scene/index.html');
  if (!(await fileExists(entry))) throw Object.assign(new Error('Scene not built yet'), { code: 'NO_SCENE' });
  const b = await getBrowser(preferChrome || isPathtrace(meta.spec || {}));
  const page = await b.newPage({ viewport: { width: width || 1920, height: height || 1080 }, deviceScaleFactor: scaleFactor, });
  page.on('pageerror', e => log('page error:', e.message));
  await page.goto('file://' + entry, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 15000 });
  // Fit the scene canvas to the requested render profile (scene source stays resolution-independent).
  await page.evaluate(({ w, h }) => {
    const c = document.querySelector('canvas');
    if (c) { c.style.width = w + 'px'; c.style.height = h + 'px'; }
  }, { w: width || 1920, h: height || 1080 });
  // Custom scenes draw footage with footageDraw(ctx) inside renderAt; the renderer sets
  // the current frame and its display settings before each capture.
  await page.evaluate(() => {
    window.footageDraw = function (ctx) {
      const im = window.__clipImg;
      if (!im) return;
      const W = ctx.canvas.width, H = ctx.canvas.height;
      if ((window.__clipMode || 'background') !== 'inset') { ctx.drawImage(im, 0, 0, W, H); return; }
      const r = window.__clipRect || { x: 0.6, y: 0.1, w: 0.35, h: 0.35 };
      const rw = W * r.w, rh = H * r.h;
      const sc = Math.max(rw / W, rh / H), sw = rw / sc, sh = rh / sc;
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, window.__clipOpacity == null ? 1 : window.__clipOpacity));
      ctx.drawImage(im, (W - sw) / 2, (H - sh) / 2, sw, sh, W * r.x, H * r.y, rw, rh);
      ctx.restore();
    };
  });
  if (look) await installLook(page, look);
  return { page, dir };
}

/** Install a post-render look layer. Wraps renderAt so stills and video share one grade. */
async function installLook(page, cfg) {
  await page.evaluate(look => {
    if (window.__lookInstalled) return;
    window.__lookInstalled = true;
    const orig = window.renderAt;
    const cv = document.querySelector('canvas');
    if (!cv || !orig) return;
    const W = cv.width, H = cv.height;
    const ctx = cv.getContext('2d');
    // WebGL scenes own their own shading and depth; canvas post layers cannot
    // read their pixels. Apply a CSS-filter approximation and return.
    if (!ctx) {
      const parts = [];
      if (look.grade?.intensity) parts.push(`saturate(${1 + Number(look.grade.intensity)})`);
      if (look.bloom) parts.push(`brightness(${1 + Number(look.bloom) * 0.35})`);
      if (look.vignette) parts.push(`contrast(${1 + Number(look.vignette) * 0.3})`);
      if (look.chromatic) parts.push(`hue-rotate(${Math.round(Number(look.chromatic) * 8)}deg)`);
      if (parts.length) cv.style.filter = parts.join(' ');
      return;
    }
    const tmp = document.createElement('canvas'); tmp.width = W; tmp.height = H;
    const tctx = tmp.getContext('2d');
    const tmp2 = document.createElement('canvas'); tmp2.width = W; tmp2.height = H;
    const t2ctx = tmp2.getContext('2d');

    // Optional WebGL pass (dream / wave / glitch). Deterministic, seeded only by t.
    let shader = null;
    if (look.shader) {
      try {
        const glc = document.createElement('canvas'); glc.width = W; glc.height = H;
        const gl = glc.getContext('webgl', { preserveDrawingBuffer: true, antialias: false });
        if (gl) {
          const vs = gl.createShader(gl.VERTEX_SHADER);
          gl.shaderSource(vs, 'attribute vec2 a;varying vec2 v;void main(){v=(a+1.0)*0.5;gl_Position=vec4(a,0.0,1.0);}');
          gl.compileShader(vs);
          const fs = gl.createShader(gl.FRAGMENT_SHADER);
          gl.shaderSource(fs, [
            'precision mediump float;varying vec2 v;uniform sampler2D tex;uniform float t;uniform float mode;',
            'float h(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}',
            'void main(){vec2 uv=v;vec3 c;',
            'if(mode<0.5){float d=distance(uv,vec2(0.5));vec2 o=normalize(uv-vec2(0.5)+0.0001)*0.0035*d;',
            'c=vec3(texture2D(tex,uv+o).r,texture2D(tex,uv).g,texture2D(tex,uv-o).b);',
            'c*=1.0-0.32*d*d;c+=(h(uv*vec2(1920.0,1080.0)+t)-0.5)*0.03;}',
            'else if(mode<1.5){uv.x+=sin(uv.y*14.0+t*1.4)*0.003;uv.y+=sin(uv.x*9.0-t*0.9)*0.002;c=texture2D(tex,uv).rgb;}',
            'else{float b=step(0.982,h(vec2(floor(uv.y*40.0),floor(t*6.0))));uv.x+=b*(h(vec2(floor(t*6.0),uv.y))-0.5)*0.045;c=texture2D(tex,uv).rgb;}',
            'gl_FragColor=vec4(c,1.0);}'
          ].join('\n'));
          gl.compileShader(fs);
          const prog = gl.createProgram();
          gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
          if (gl.getProgramParameter(prog, gl.LINK_STATUS)) {
            gl.useProgram(prog);
            const buf = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, buf);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
            const loc = gl.getAttribLocation(prog, 'a');
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
            const tex = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
            gl.viewport(0, 0, W, H);
            shader = {
              gl, canvas: glc,
              time: gl.getUniformLocation(prog, 't'),
              mode: gl.getUniformLocation(prog, 'mode'),
              modes: { dream: 0, wave: 1, glitch: 2 }
            };
          }
        }
      } catch (e) { /* WebGL unavailable — Canvas effects still apply */ }
    }

    const grainCanvas = document.createElement('canvas');
    grainCanvas.width = W; grainCanvas.height = H;
    const gctx = grainCanvas.getContext('2d');
    let seed = 0xC0FFEE;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    for (let i = 0; i < 24000; i++) {
      const a = rnd();
      gctx.fillStyle = a > 0.5 ? 'rgba(255,255,255,' + (0.012 + a * 0.035).toFixed(3) + ')' : 'rgba(0,0,0,' + (0.012 + a * 0.04).toFixed(3) + ')';
      gctx.fillRect(rnd() * W, rnd() * H, 1.2, 1.2);
    }

    window.renderAt = function (t) {
      orig(t);
      const cam = look.camera || {};
      const hasCam = cam.zoom || cam.panX || cam.panY || cam.roll || look.gateWeave;
      if (hasCam) {
        tctx.setTransform(1, 0, 0, 1, 0, 0);
        tctx.clearRect(0, 0, W, H);
        const k = 1 + Number(cam.zoom || 0) * Math.sin(t * 0.5 + 0.8);
        const dx = Number(cam.panX || 0) * W * Math.sin(t * 0.37);
        const dy = Number(cam.panY || 0) * H * Math.cos(t * 0.31);
        const rot = Number(cam.roll || 0) * Math.sin(t * 0.23);
        const weave = look.gateWeave ? Math.sin(t * 7.3) * 0.6 : 0;
        tctx.translate(W / 2 + dx + weave, H / 2 + dy);
        tctx.rotate(rot); tctx.scale(k, k); tctx.translate(-W / 2, -H / 2);
        tctx.drawImage(cv, 0, 0);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, W, H);
        ctx.drawImage(tmp, 0, 0);
      }

      const grade = look.grade || {};
      const gi = Number(grade.intensity || 0);
      if (gi > 0) {
        ctx.save();
        ctx.globalCompositeOperation = 'soft-light';
        const warm = ctx.createLinearGradient(0, 0, W * 0.4, H);
        warm.addColorStop(0, grade.highlights || 'rgba(255,210,140,1)');
        warm.addColorStop(1, 'rgba(255,210,140,0)');
        ctx.globalAlpha = gi; ctx.fillStyle = warm; ctx.fillRect(0, 0, W, H);
        const cool = ctx.createRadialGradient(W, H, 0, W, H, H * 1.2);
        cool.addColorStop(0, grade.shadows || 'rgba(20,60,120,1)');
        cool.addColorStop(1, 'rgba(20,60,120,0)');
        ctx.globalAlpha = gi * 0.8; ctx.fillStyle = cool; ctx.fillRect(0, 0, W, H);
        ctx.restore();
      }
      if (grade.blackLift > 0) {
        ctx.save(); ctx.globalCompositeOperation = 'screen';
        ctx.fillStyle = 'rgba(14,22,38,' + Number(grade.blackLift) + ')';
        ctx.fillRect(0, 0, W, H); ctx.restore();
      }

      const bloom = Number(look.bloom || 0);
      if (bloom > 0) {
        tctx.setTransform(1, 0, 0, 1, 0, 0);
        tctx.clearRect(0, 0, W, H);
        tctx.filter = 'blur(20px) brightness(1.45)';
        tctx.drawImage(cv, 0, 0); tctx.filter = 'none';
        ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = bloom;
        ctx.drawImage(tmp, 0, 0); ctx.restore();
      }
      const halation = Number(look.halation || 0);
      if (halation > 0) {
        t2ctx.setTransform(1, 0, 0, 1, 0, 0);
        t2ctx.clearRect(0, 0, W, H);
        t2ctx.filter = 'blur(44px)';
        t2ctx.drawImage(cv, 0, 0); t2ctx.filter = 'none';
        t2ctx.globalCompositeOperation = 'source-atop';
        t2ctx.fillStyle = 'rgba(255,170,90,0.45)';
        t2ctx.fillRect(0, 0, W, H);
        t2ctx.globalCompositeOperation = 'source-over';
        ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = halation;
        ctx.drawImage(tmp2, 0, 0); ctx.restore();
      }
      const ca = Number(look.chromatic || 0);
      if (ca > 0) {
        tctx.setTransform(1, 0, 0, 1, 0, 0);
        tctx.clearRect(0, 0, W, H); tctx.drawImage(cv, 0, 0);
        ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = ca * 0.16;
        ctx.drawImage(tmp, -2.5, 0); ctx.drawImage(tmp, 2.5, 0); ctx.restore();
      }
      const dof = Number(look.dof || 0);
      if (dof > 0) {
        tctx.setTransform(1, 0, 0, 1, 0, 0);
        tctx.clearRect(0, 0, W, H);
        tctx.filter = 'blur(9px)'; tctx.drawImage(cv, 0, 0); tctx.filter = 'none';
        t2ctx.setTransform(1, 0, 0, 1, 0, 0);
        t2ctx.clearRect(0, 0, W, H);
        t2ctx.drawImage(tmp, 0, 0);
        t2ctx.globalCompositeOperation = 'destination-in';
        const mask = t2ctx.createRadialGradient(W / 2, H / 2, H * 0.32, W / 2, H / 2, H * 0.92);
        mask.addColorStop(0, 'rgba(0,0,0,0)'); mask.addColorStop(0.55, 'rgba(0,0,0,0.25)'); mask.addColorStop(1, 'rgba(0,0,0,1)');
        t2ctx.fillStyle = mask; t2ctx.fillRect(0, 0, W, H);
        t2ctx.globalCompositeOperation = 'source-over';
        ctx.save(); ctx.globalAlpha = dof; ctx.drawImage(tmp2, 0, 0); ctx.restore();
      }
      if (shader) {
        try {
          shader.gl.texImage2D(shader.gl.TEXTURE_2D, 0, shader.gl.RGBA, shader.gl.RGBA, shader.gl.UNSIGNED_BYTE, cv);
          shader.gl.uniform1f(shader.time, t);
          shader.gl.uniform1f(shader.mode, shader.modes[look.shader] ?? 0);
          shader.gl.drawArrays(shader.gl.TRIANGLES, 0, 6);
          ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1;
          ctx.drawImage(shader.canvas, 0, 0); ctx.restore();
        } catch (e) { /* ignore GL failure for this frame */ }
      }
      const grain = Number(look.grain ?? 0.04);
      if (grain > 0) {
        ctx.save(); ctx.globalAlpha = grain; ctx.drawImage(grainCanvas, 0, 0); ctx.restore();
      }
      const vig = Number(look.vignette ?? 0.28);
      if (vig > 0) {
        const g = ctx.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, H * 0.95);
        g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,' + vig + ')');
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      }
    };
  }, cfg);
}

/** Show the footage frame for time t as the template background (no-op without clips). */
async function applyClipFrame(page, clips, t, state) {
  if (!clips) return;
  const file = clips.frameAt(t);
  if (file === state.file) return;
  state.file = file;
  const info = clips.infoAt(t);
  if (!file) { await page.evaluate(() => { window.__clipImg = null; window.__clipMode = null; }); return; }
  const src = 'data:image/png;base64,' + (await fsp.readFile(file)).toString('base64');
  await page.evaluate(async ({ data, info }) => {
    const im = new Image();
    im.src = data;
    await im.decode();
    window.__clipImg = im;
    window.__clipMode = info.mode;
    window.__clipRect = info.rect;
    window.__clipOpacity = info.opacity;
  }, { data: src, info });
}

async function canvasSize(page) {
  return page.evaluate(() => {
    const c = document.querySelector('canvas');
    return c ? { w: c.width, h: c.height } : { w: 1920, h: 1080 };
  });
}

// Video frames are captured losslessly: a JPEG intermediate costs about 1.8 dB on
// detailed content before the H.264 encode even starts. Stills stay JPEG (previews).
export async function captureFrame(page, t, opts = {}, { format = 'jpeg' } = {}) {
  // Path-trace scenes converge asynchronously; awaiting a plain return value is
  // harmless for the 2D/WebGL renderers.
  await page.evaluate(async ({ tt, o }) => { await window.renderAt(tt, o); }, { tt: t, o: opts });
  if (format === 'png') return page.screenshot({ type: 'png' });
  return page.screenshot({ type: 'jpeg', quality: 92 });
}

function cacheKey(id, sceneText, t, w, h, extra = '') {
  return sha256(`${id}|${sceneText}|${t.toFixed(5)}|${w}x${h}|${extra}`);
}

/** Cache partition for offline render settings: different spp/seed/denoiser never share frames. */
function pathtraceExtra(spec = {}, kind = 'video') {
  if (!isPathtrace(spec)) return '';
  const cfg = pathtraceConfig(spec);
  return `pt|${pathtraceFingerprint(spec)}|${kind}|${kind === 'stills' ? cfg.previewSamples : cfg.samples}`;
}

function specMethodFingerprint(spec = {}) {
  return JSON.stringify({
    look: spec.look || null,
    hook: spec.hook || null,
    matchCut: spec.matchCut || null,
    storyArc: spec.storyArc || null,
    methods: spec.methods || null,
    materials: spec.materials || null,
    facts: spec.facts || null,
    clips: clipKeys(spec)
  });
}

async function sceneFingerprint(dir, extra = '') {
  const files = ['index.html', 'styles.css', 'main.js'];
  let all = '';
  for (const f of files) {
    const p = path.join(dir, 'scene', f);
    if (await fileExists(p)) all += await fsp.readFile(p, 'utf8');
  }
  return sha256(all + '|' + extra);
}

export async function renderStills(id, times, { width = 1280, height = 720, save = true } = {}) {
  const meta = await getProject(id);
  const look = meta.spec?.look || null;
  const { page, dir } = await openScene(id, { width, height, look });
  const size = await canvasSize(page);
  const clips = await prepareClips(id, meta.spec || {}, { width: size.w, height: size.h });
  const clipState = { file: undefined };
  const fp = await sceneFingerprint(dir, specMethodFingerprint(meta.spec || {}) + '|stills');
  const extra = pathtraceExtra(meta.spec || {}, 'stills');
  const samples = isPathtrace(meta.spec || {}) ? pathtraceConfig(meta.spec).previewSamples : 0;
  const out = [];
  try {
    for (const t of times) {
      const key = cacheKey(id, fp, Number(t), width, height, extra);
      const cache = path.join(config.workspace, '_frameCache', key + '.jpg');
      let buf;
      if (await fileExists(cache)) buf = await fsp.readFile(cache);
      else {
        await applyClipFrame(page, clips, Number(t), clipState);
        buf = await captureFrame(page, t, samples ? { samples } : {});
        await ensureDir(path.dirname(cache));
        await fsp.writeFile(cache, buf);
      }
      let savedPath = null;
      if (save) {
        savedPath = artifactPath(id, meta.revision, `still_${String(t).replace('.', '_')}.jpg`);
        await writeProjectFile(id, path.relative(meta.dir, savedPath), buf);
      }
      out.push({ t: Number(t), path: savedPath, data: buf.toString('base64'), mimeType: 'image/jpeg', sha256: sha256(buf) });
    }
  } finally {
    await page.close();
  }
  return out;
}

export async function getSceneMeta(id) {
  const { page } = await openScene(id);
  try {
    return await page.evaluate(() => window.__sceneMeta || null);
  } finally {
    await page.close();
  }
}

export async function getAudioEvents(id) {
  const { page } = await openScene(id);
  try {
    return await page.evaluate(() => window.__audioEvents || null);
  } finally {
    await page.close();
  }
}

/**
 * Deterministic 16-bit stereo PCM WAV synthesised from an event list.
 * Voices: kick, impact, hat, shaker, bass, pad, sweep, tone.
 * Optional per-event pan (-1..1) widens pads and arpeggios.
 */
export function synthWav(events, duration, sampleRate = 44100, fx = {}) {
  const n = Math.max(1, Math.floor(duration * sampleRate));
  const L = new Float32Array(n), R = new Float32Array(n);
  const dL = new Float32Array(n), dR = new Float32Array(n); // duckable bus (pad/bass)
  let seed = 0xC0FFEE;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const duckables = { pad: true, bass: true };
  const kicks = [];

  for (const ev of events || []) {
    const t0 = Number(ev.t || 0);
    const dur = Number(ev.dur || 0.2);
    const gain = Number(ev.gain ?? 0.2);
    const pan = Math.max(-1, Math.min(1, Number(ev.pan || 0)));
    const start = Math.floor(t0 * sampleRate);
    const len = Math.min(n - start, Math.floor(dur * sampleRate));
    if (start < 0 || len <= 0) continue;
    if (ev.type === 'kick') kicks.push(start);
    const gl = Math.cos((pan + 1) * Math.PI / 4);
    const gr = Math.sin((pan + 1) * Math.PI / 4);
    const duck = !!duckables[ev.type] && Number(fx.sidechain || 0) > 0;
    let phase = 0, phase2 = 0, lp = 0;
    const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;
    const lerpN = (a, b, k) => a + (b - a) * k;
    for (let i = 0; i < len; i++) {
      const tt = i / sampleRate;
      let s = 0;
      switch (ev.type) {
        case 'kick': {
          const f = 46 + 150 * Math.exp(-tt * 22);
          phase += (2 * Math.PI * f) / sampleRate;
          s = Math.sin(phase) * Math.exp(-tt * 9);
          break;
        }
        case 'impact': {
          const f = 32 + 88 * Math.exp(-tt * 14);
          phase += (2 * Math.PI * f) / sampleRate;
          s = Math.sin(phase) * Math.exp(-tt * 3.4) + (rnd() * 2 - 1) * Math.exp(-tt * 26) * 0.45;
          break;
        }
        case 'snare': {
          const noise = rnd() * 2 - 1;
          phase += (2 * Math.PI * 180) / sampleRate;
          s = (noise * 0.75 + Math.sin(phase) * 0.35) * Math.exp(-tt * 14);
          break;
        }
        case 'hat':
          s = (rnd() * 2 - 1) * Math.exp(-tt * 55);
          break;
        case 'shaker':
          s = (rnd() * 2 - 1) * Math.exp(-tt * 18) * (0.4 + 0.6 * Math.sin(Math.PI * Math.min(1, tt / dur)));
          break;
        case 'bass':
          phase += (2 * Math.PI * (ev.freq || 82.41)) / sampleRate;
          s = Math.sin(phase) * Math.min(1, tt * 30) * Math.exp(-tt * 1.6);
          break;
        case 'pad': {
          const f = ev.freq || 220;
          phase += (2 * Math.PI * f) / sampleRate;
          phase2 += (2 * Math.PI * f * 1.006) / sampleRate;
          const atk = Math.min(1, tt / Math.max(0.05, dur * 0.35));
          const rel = Math.min(1, (dur - tt) / Math.max(0.05, dur * 0.3));
          const env = Math.max(0, Math.min(atk, rel));
          s = (Math.sin(phase) * 0.6 + Math.sin(phase2) * 0.4 + Math.sin(phase * 0.5) * 0.3) * env;
          break;
        }
        case 'pluck': {
          const f = ev.freq || 440;
          phase += (2 * Math.PI * f) / sampleRate;
          s = (Math.sin(phase) + Math.sin(phase * 2) * 0.32) * Math.exp(-tt * 7);
          break;
        }
        case 'sweep': {
          const f0 = ev.freq || 180, f1 = ev.freq2 || f0 * 4;
          const k = Math.min(1, tt / Math.max(0.01, dur));
          phase += (2 * Math.PI * f0 * Math.pow(f1 / f0, k)) / sampleRate;
          s = Math.sin(phase) * Math.pow(k, 1.6);
          break;
        }
        case 'ambient': {
          // Continuous filtered-noise bed: one-pole lowpass with a slow sweep.
          const kind = ev.kind || 'ambient';
          const base = kind === 'rain' ? 2600 : kind === 'traffic' ? 620 : 900;
          const end = ev.freq2 || ev.freq || base;
          const startF = ev.freq || base;
          const k = clamp01(tt / Math.max(0.01, dur));
          const cutoff = clamp01((lerpN(startF, end, k) + 100 * Math.sin(tt * 0.3 + (ev.ph || 0))) / sampleRate * 6.2832);
          const noise = rnd() * 2 - 1;
          lp = lp + cutoff * (noise - lp);
          const atk = Math.min(1, tt / 0.8);
          const rel = Math.min(1, (dur - tt) / 1.2);
          s = lp * Math.max(0, Math.min(atk, rel)) * (kind === 'traffic' ? 0.7 : 1);
          break;
        }
        default: {
          phase += (2 * Math.PI * (ev.freq || 220)) / sampleRate;
          s = Math.sin(phase) * Math.sin(Math.PI * tt / dur) * 0.5;
        }
      }
      const a = s * gain * gl, b = s * gain * gr;
      if (duck) { dL[start + i] += a; dR[start + i] += b; }
      else { L[start + i] += a; R[start + i] += b; }
    }
  }

  // deterministic sidechain: duck pads/bass under every kick
  const depth = Number(fx.sidechain || 0);
  if (depth > 0) {
    for (const k of kicks) {
      const span = Math.floor(sampleRate * 0.45);
      for (let i = k; i < Math.min(n, k + span); i++) {
        const g = 1 - depth * Math.exp(-(i - k) / sampleRate * 11);
        L[i] += dL[i] * g; R[i] += dR[i] * g;
      }
    }
    // events not covered by a kick envelope still need their tail
    for (let i = 0; i < n; i++) L[i] += dL[i] * 0.35, R[i] += dR[i] * 0.35;
  } else {
    for (let i = 0; i < n; i++) { L[i] += dL[i]; R[i] += dR[i]; }
  }

  // tape-style saturation
  const sat = Number(fx.saturation || 0);
  if (sat > 0) {
    const drive = 1 + sat * 3, norm = Math.tanh(drive);
    for (let i = 0; i < n; i++) {
      L[i] = Math.tanh(L[i] * drive) / norm;
      R[i] = Math.tanh(R[i] * drive) / norm;
    }
  }

  // Schroeder reverb: four damped combs + two allpasses, per channel
  const wet = Number(fx.reverb || 0);
  if (wet > 0) {
    const combs = [0.0297, 0.0371, 0.0411, 0.0437];
    const allpass = [0.0050, 0.0017];
    const process = (buf, channel) => {
      const out = new Float32Array(n);
      const cb = combs.map((sec, idx) => {
        const d = Math.max(1, Math.floor((sec + channel * 0.00013 * (idx + 1)) * sampleRate));
        return { line: new Float32Array(d), pos: 0, d };
      });
      const ap = allpass.map(sec => {
        const d = Math.max(1, Math.floor((sec + channel * 0.00007) * sampleRate));
        return { line: new Float32Array(d), pos: 0, d };
      });
      for (let i = 0; i < n; i++) {
        let v = 0;
        for (const c of cb) {
          const y = c.line[c.pos];
          c.line[c.pos] = buf[i] + y * 0.78;
          c.pos = (c.pos + 1) % c.d;
          v += y;
        }
        for (const a of ap) {
          const y = a.line[a.pos];
          const x = v + y * -0.5;
          a.line[a.pos] = x;
          a.pos = (a.pos + 1) % a.d;
          v = y + x * 0.5;
        }
        out[i] = v * 0.25;
      }
      return out;
    };
    const revL = process(L, 0), revR = process(R, 1);
    for (let i = 0; i < n; i++) { L[i] += revL[i] * wet; R[i] += revR[i] * wet; }
  }

  // ping-pong-ish stereo delay
  const dl = Number(fx.delay || 0);
  if (dl > 0) {
    const d = Math.max(1, Math.floor(0.375 * sampleRate));
    const echoL = new Float32Array(n), echoR = new Float32Array(n);
    for (let i = d; i < n; i++) {
      echoL[i] = R[i - d] * dl;
      echoR[i] = L[i - d] * dl;
    }
    for (let i = 0; i < n; i++) { L[i] += echoL[i]; R[i] += echoR[i]; }
  }

  // M/S width
  const widen = Number(fx.widen || 0);
  if (widen > 0) {
    for (let i = 0; i < n; i++) {
      const m = (L[i] + R[i]) * 0.5, sd = (L[i] - R[i]) * (0.5 + widen);
      L[i] = m + sd; R[i] = m - sd;
    }
  }

  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  const scale = peak > 0.95 ? 0.95 / peak : 1;
  const dataSize = n * 4;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + dataSize, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22); buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < n; i++) {
    const l = Math.max(-1, Math.min(1, L[i] * scale));
    const r = Math.max(-1, Math.min(1, R[i] * scale));
    buf.writeInt16LE(Math.round(l * 32767), 44 + i * 4);
    buf.writeInt16LE(Math.round(r * 32767), 46 + i * 4);
  }
  return buf;
}

const execFileAsync = promisify(execFile);

/**
 * EBU R128 loudness normalisation. Falls back to the raw WAV when ffmpeg's
 * loudnorm filter is unavailable, so a mastering failure never loses audio.
 */
/**
 * Lay a voice track over the background bed. The voice starts at offsetSec; the bed
 * drops by duckDb for the whole video (a fixed duck, not a sidechain). The bed keeps
 * the video length, the limiter guards against clipping when both are loud.
 */
/**
 * Mix voice-like tracks (voice, footage audio) over the background bed. The bed is
 * sidechain-compressed by the sum of the tracks: it drops only while they are
 * sounding, by an amount set by duckDb. The bed keeps the video length; a limiter
 * guards against clipping.
 */
export async function mixTracks(ffmpeg, bedPath, tracks, outPath, duckDb = 8) {
  if (!tracks.length) return bedPath;
  const n = tracks.length;
  // The sidechain/amix chain can come out a few milliseconds short, which
  // makes ffmpeg's -shortest truncate the video. Pin the mix to the bed length.
  const bed = await probeAudio(bedPath).catch(() => null);
  const bedDur = Number(bed?.durationSec || 0);
  const tail = bedDur > 0 ? `,apad,atrim=duration=${bedDur}` : '';
  const inputs = ['-i', bedPath];
  const chains = [];
  tracks.forEach((tr, i) => {
    inputs.push('-i', tr.path);
    const delay = Math.max(0, Math.round(Number(tr.offsetSec || 0) * 1000));
    chains.push(`[${i + 1}:a]adelay=${delay}|${delay},volume=${Number(tr.gainDb || 0)}dB[t${i + 1}]`);
  });
  const sum = n === 1 ? '[t1]' : `${tracks.map((_, i) => `[t${i + 1}]`).join('')}amix=inputs=${n}:duration=longest:normalize=0[sum];[sum]`;
  const ratio = Math.min(20, Math.max(1, 1 + Number(duckDb) / 2));
  const graph = [
    ...chains,
    `${sum}asplit=2[k1][k2]`,
    // sidechaincompress ends with its shortest input; pad the key so the bed keeps its length.
    `[k1]apad[kp]`,
    `[0:a][kp]sidechaincompress=threshold=0.02:ratio=${ratio}:attack=20:release=400[bedd]`,
    `[bedd][k2]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95${tail}[out]`
  ].join(';');
  await execFileAsync(ffmpeg, ['-y', '-v', 'error', ...inputs, '-filter_complex', graph, '-map', '[out]', '-ac', '2', '-ar', '44100', outPath], { maxBuffer: 16 * 1024 * 1024 });
  return outPath;
}

/** Footage audio for one clipped shot, time-stretched by its speed (atempo range 0.5-2). */
async function extractClipAudio(ffmpeg, track, outPath) {
  if (track.speed < 0.5 || track.speed > 2) {
    log(`footage audio for ${track.id} skipped: speed ${track.speed} is outside 0.5-2`);
    return null;
  }
  const args = ['-y', '-v', 'error'];
  if (track.loop) args.push('-stream_loop', '-1');
  args.push('-ss', String(track.inSec), '-t', String(track.durationSec * track.speed + 0.05), '-i', track.src, '-vn');
  if (track.speed !== 1) args.push('-af', `atempo=${track.speed}`);
  args.push('-ac', '2', '-ar', '44100', outPath);
  try { await execFileAsync(ffmpeg, args, { maxBuffer: 16 * 1024 * 1024 }); }
  catch (e) { log(`footage audio for ${track.id} failed (${e.message.slice(0, 120)}); the clip is silent`); return null; }
  return outPath;
}

async function masterAudio(ffmpeg, rawPath, outPath, opts = {}) {
  const I = Number(opts.target ?? -16), TP = Number(opts.tp ?? -1.5), LRA = Number(opts.lra ?? 11);
  const base = `loudnorm=I=${I}:TP=${TP}:LRA=${LRA}`;
  try {
    // Pass 1 — measure. loudnorm prints its JSON report to stderr.
    let measured = null;
    try {
      const { stderr } = await execFileAsync(ffmpeg, [
        '-hide_banner', '-nostats', '-i', rawPath,
        '-af', `${base}:print_format=json`, '-f', 'null', '-'
      ], { maxBuffer: 16 * 1024 * 1024 });
      // ffmpeg 9 reports measured values as input_i/input_tp/... (older builds: measured_I/...).
      const blocks = stderr.match(/\{[^{}]*(?:input_i|measured_I)[^{}]*\}/g);
      if (blocks?.length) {
        const j = JSON.parse(blocks[blocks.length - 1]);
        measured = {
          I: j.input_i ?? j.measured_I, TP: j.input_tp ?? j.measured_TP,
          LRA: j.input_lra ?? j.measured_LRA, thresh: j.input_thresh ?? j.measured_thresh,
          offset: j.target_offset ?? j.offset ?? 0
        };
      }
    } catch { /* fall through to single-pass */ }

    if (measured && !Number.isFinite(Number(measured.I))) {
      // Silent bed: loudness is undefined, so there is nothing to normalise. Just convert.
      await execFileAsync(ffmpeg, ['-y', '-v', 'error', '-i', rawPath, '-ar', '44100', '-ac', '2', outPath], { maxBuffer: 16 * 1024 * 1024 });
      await fsp.unlink(rawPath).catch(() => {});
      return outPath;
    }

    const filter = measured && measured.I != null
      ? `${base}:linear=true:measured_I=${measured.I}:measured_TP=${measured.TP}:measured_LRA=${measured.LRA}:measured_thresh=${measured.thresh}:offset=${measured.offset}:print_format=summary`
      : base;
    await execFileAsync(ffmpeg, [
      '-y', '-v', 'error', '-i', rawPath, '-af', filter,
      '-ar', '44100', '-ac', '2', outPath
    ], { maxBuffer: 16 * 1024 * 1024 });
    await fsp.unlink(rawPath).catch(() => {});
    return outPath;
  } catch (e) {
    log('masterAudio failed, keeping raw audio:', e.message);
    return rawPath;
  }
}

function ffmpegArgs({ fps, width, height, audioPath, outPath, scaleTo = null, motionBlur = false }) {
  const args = ['-y', '-f', 'image2pipe', '-framerate', String(fps), '-vcodec', 'png', '-i', 'pipe:0'];
  if (audioPath) args.push('-i', audioPath);
  const filters = [];
  if (motionBlur) filters.push('tmix=frames=3:weights=1 2 1');
  if (scaleTo) filters.push(`scale=${scaleTo[0]}:${scaleTo[1]}:flags=lanczos`);
  // RGB -> YUV with the BT.709 matrix (what HD players assume) and tagged as such.
  // Without this, ffmpeg converts with BT.601 and saturated colours drift on players
  // that read the file as BT.709 (green 255 came back as 216).
  filters.push('scale=out_color_matrix=bt709:out_range=tv', 'format=yuv420p');
  args.push('-vf', filters.join(','));
  if (audioPath) args.push('-map', '0:v:0', '-map', '1:a:0', '-c:a', 'aac', '-b:a', '160k', '-shortest');
  args.push('-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-r', String(fps), outPath);
  return args;
}

export async function renderSegment(id, { range = null, profile = {}, onProgress = null, events = null, revision = null } = {}) {
  const exe = findFfmpeg();
  if (!exe) throw Object.assign(new Error('ffmpeg not found. Set CODEVIDEO_FFMPEG or install ffmpeg.'), { code: 'NO_FFMPEG' });
  const meta = await getProject(id);
  const spec = meta.spec;
  const fps = Number(profile.fps || spec.fps || 30);
  const scale = profile.resolution === '720p' ? 0.667 : profile.resolution === '4K' ? 2 : 1;
  const aspect = spec.aspect || '16:9';
  const base = aspect === '9:16' ? [1080, 1920] : aspect === '1:1' ? [1080, 1080] : aspect === '4:3' ? [1440, 1080] : [1920, 1080];
  const width = Math.round((base[0] * scale) / 2) * 2, height = Math.round((base[1] * scale) / 2) * 2;
  const duration = Number(spec.duration || 15);
  const start = range?.[0] ?? 0;
  const end = range?.[1] ?? duration;
  const total = Math.max(1, Math.round((end - start) * fps));

  const look = spec.look || null;
  const highQuality = profile.quality === 'high' || look?.supersample === true;
  const scaleFactor = highQuality ? 2 : 1;
  const motionBlur = profile.motionBlur ?? look?.motionBlur ?? false;
  const { page, dir } = await openScene(id, { width, height, scaleFactor, look });
  const size = await canvasSize(page);
  const clips = await prepareClips(id, spec, { width: size.w, height: size.h });
  const clipState = { file: undefined };
  const fp = await sceneFingerprint(dir, specMethodFingerprint(spec) + `|video|${highQuality}`);
  const extra = pathtraceExtra(spec, 'video');
  const samples = isPathtrace(spec) ? pathtraceConfig(spec).samples : 0;
  // Render into the revision the job was started for, not whatever revision is
  // current by the time the worker picks the job up.
  const rev = revision || meta.revision;
  const revDir = path.join(meta.dir, 'renders', rev);
  await ensureDir(revDir);
  const outPath = path.join(revDir, range ? `segment_${start}_${end}.mp4` : 'out.mp4');

  let audioPath = null;
  const footageAudio = clips && !range ? clips.audioTracks() : [];
  if (((spec.audio?.type || 'bgm') !== 'none' || spec.voice || footageAudio.length) && !range) {
    let list = events, fx = {}, masterOpts = {};
    if (spec.score) {
      const compiled = compileScore(spec.score, duration, Number(spec.bpm || 100));
      list = compiled.events; fx = compiled.fx; masterOpts = compiled.master;
    } else if (!list) list = await getAudioEvents(id);
    const rawPath = path.join(revDir, 'audio.raw.wav');
    audioPath = path.join(revDir, 'audio.wav');
    await fsp.writeFile(rawPath, synthWav(list || [], duration, 44100, fx));
    audioPath = await masterAudio(exe, rawPath, audioPath, masterOpts);
    const tracks = [];
    if (spec.voice) {
      tracks.push({ path: path.join(meta.dir, ...String(spec.voice.storedPath).split('/')), offsetSec: spec.voice.offsetSec || 0, gainDb: spec.voice.gainDb || 0 });
    }
    for (const ft of footageAudio) {
      const out = path.join(revDir, `footage_${ft.id}.wav`);
      if (await extractClipAudio(exe, ft, out)) tracks.push({ path: out, offsetSec: ft.offsetSec, gainDb: 0 });
    }
    if (tracks.length) {
      audioPath = await mixTracks(exe, audioPath, tracks, path.join(revDir, 'audio.mix.wav'), spec.voice?.duckDb ?? 8);
    }
  }

  const ff = spawn(exe, ffmpegArgs({
    fps, width, height, audioPath, outPath,
    scaleTo: highQuality ? [width, height] : null, motionBlur
  }), { stdio: ['pipe', 'pipe', 'pipe'] });
  let stderr = '';
  ff.stderr.on('data', d => { stderr += String(d); });
  const exitPromise = new Promise((resolve, reject) => ff.on('close', code => {
    if (code === 0) resolve();
    else reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-1500)}`));
  }));

  const frameHashes = [];
  try {
    for (let i = 0; i < total; i++) {
      const t = Number((start + i / fps).toFixed(5));
      const key = cacheKey(id, fp, t, width, height, extra);
      const cache = path.join(config.workspace, '_frameCache', key + '.png');
      let buf;
      if (await fileExists(cache)) buf = await fsp.readFile(cache);
      else {
        await applyClipFrame(page, clips, t, clipState);
        buf = await captureFrame(page, t, samples ? { samples } : {}, { format: 'png' });
        await ensureDir(path.dirname(cache));
        await fsp.writeFile(cache, buf);
      }
      frameHashes.push(sha256(buf));
      if (!ff.stdin.write(buf)) await once(ff.stdin, 'drain');
      if (onProgress && (i % 5 === 0 || i === total - 1)) onProgress({ frame: i + 1, total, t });
    }
    ff.stdin.end();
    await exitPromise;
  } catch (e) {
    ff.kill('SIGKILL');
    throw e;
  } finally {
    await page.close();
  }
  await makeReviewMedia(exe, outPath, audioPath, revDir);
  return { path: outPath, frames: total, frameHashes, fps, width, height, start, end };
}

/** Low-bitrate motion review and a waveform image, served by the workbench. */
async function makeReviewMedia(ffmpeg, video, audio, revDir) {
  const preview = path.join(revDir, 'preview.mp4');
  const waveform = path.join(revDir, 'waveform.png');
  try {
    await execFileAsync(ffmpeg, ['-y', '-v', 'error', '-i', video, '-vf', 'scale=480:-2', '-r', '12',
      '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '30', preview], { maxBuffer: 8 * 1024 * 1024 });
  } catch (e) { log('preview generation failed:', e.message); }
  if (audio) {
    try {
      await execFileAsync(ffmpeg, ['-y', '-v', 'error', '-i', audio,
        '-filter_complex', 'showwavespic=s=1200x240:colors=0xFFB256', '-frames:v', '1', waveform], { maxBuffer: 8 * 1024 * 1024 });
    } catch (e) { log('waveform generation failed:', e.message); }
  }
  return { preview, waveform };
}

/** Build a contact sheet from saved stills so the workbench always has something to show. */
export async function makeContactSheet(id, savedPaths, output, { cols = 4, thumbWidth = 270 } = {}) {
  const exe = findFfmpeg();
  if (!exe || !savedPaths?.length) return null;
  const rows = Math.max(1, Math.ceil(savedPaths.length / cols));
  const list = path.join(config.workspace, '_frameCache', `contact_${Date.now()}.txt`);
  const quote = p => String(p).replace(/'/g, `'\\''`);
  const body = savedPaths.map(p => `file '${quote(p)}'\nduration 0.1`).join('\n') + `\nfile '${quote(savedPaths[0])}'\n`;
  await fsp.writeFile(list, body, 'utf8');
  const run = promisify(execFile);
  try {
    await ensureDir(path.dirname(output));
    await run(exe, ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list,
      '-vf', `scale=${thumbWidth}:-2,tile=${cols}x${rows}`, '-frames:v', '1', output]);
    return output;
  } catch (e) {
    log('contact sheet failed:', e.message);
    return null;
  } finally {
    await fsp.rm(list, { force: true }).catch(() => {});
  }
}

export class JobManager {
  constructor() { this.jobs = new Map(); }

  start({ id, revision, range, profile, events }) {
    const jobId = makeId('j');
    this.jobs.set(jobId, { jobId, projectId: id, revision, profile: profile || {}, status: 'queued', progress: 0, createdAt: now(), result: null, error: null });
    const run = async () => {
      const job = this.jobs.get(jobId);
      job.status = 'rendering';
      try {
        const result = await renderSegment(id, {
          range, profile, events, revision,
          onProgress: p => { job.progress = Math.round((p.frame / p.total) * 100); }
        });
        job.progress = 100;
        job.result = { path: result.path, frames: result.frames, fps: result.fps };
        job.frameHashes = result.frameHashes;
        job.frameHashDigest = result.frameHashes?.length
          ? crypto.createHash('sha256').update(result.frameHashes.join('')).digest('hex')
          : null;
        // Verification runs before status flips to 'done', so a poller that sees
        // 'done' always sees the verification result too.
        try {
          const verification = await verifyRender(id, revision, {
            expected: { fps: result.fps, width: result.width, height: result.height, frames: result.frames }
          });
          job.verification = {
            ok: verification.ok,
            path: verification.path || null,
            problems: verification.problems,
            checks: verification.checks.length
          };
        } catch (e) {
          job.verification = { ok: false, error: e.message };
        }
        // Record what produced these frames, so another machine can reproduce them.
        if (!range && result.frameHashes?.length) {
          const record = {
            version: 1, revision, profile: job.profile, fps: result.fps, width: result.width, height: result.height,
            frames: result.frames, digest: job.frameHashDigest, frameHashes: result.frameHashes, createdAt: now()
          };
          await writeProjectFile(id, `renders/${revision}/frames.json`, JSON.stringify(record, null, 2)).catch(e => log('frames.json not written:', e.message));
        }
        job.status = 'done';
      } catch (e) {
        job.status = 'failed';
        job.error = { code: e.code || 'RENDER_FAILED', message: e.message };
      }
      job.updatedAt = now();
    };
    setImmediate(run);
    return jobId;
  }

  status(jobId) {
    const j = this.jobs.get(jobId);
    if (!j) throw Object.assign(new Error(`Unknown job: ${jobId}`), { code: 'JOB_NOT_FOUND' });
    return {
      jobId: j.jobId, projectId: j.projectId, status: j.status, progress: j.progress,
      result: j.result, error: j.error, verification: j.verification || null,
      frameHashDigest: j.frameHashDigest || null, createdAt: j.createdAt, updatedAt: j.updatedAt
    };
  }

  hashes(jobId) { return this.jobs.get(jobId)?.frameHashes || null; }

  cancel(jobId) {
    const j = this.jobs.get(jobId);
    if (!j) return false;
    if (j.status === 'queued' || j.status === 'rendering') j.status = 'cancelled';
    return true;
  }
}

export const jobs = new JobManager();

export async function closeBrowser() {
  for (const key of ['browser', 'chromeBrowser']) {
    const b = key === 'browser' ? browser : chromeBrowser;
    if (b) { try { await b.close(); } catch { /* ignore */ } }
  }
  browser = null;
  chromeBrowser = null;
}
