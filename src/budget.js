/** Render-time and token/time budget estimate, shared by tools and workbench. */
export function estimateBudget(spec = {}, profile = {}) {
  const isPathtrace = spec.renderer === 'webgpu-pathtrace' || spec.renderer === 'pathtrace';
  const fps = Number(profile.fps || spec.fps || 30);
  const duration = Number(spec.duration || 15);
  const resolution = profile.resolution || spec.resolution || '1080p';
  const resolutionFactor = resolution === '4K' ? 3 : resolution === '720p' ? 0.5 : 1;
  const frames = Math.round(duration * fps);
  const methodCount = (spec.methods || []).length;
  const materialCost = (spec.materials || []).reduce((n, m) => {
    const cost = m.shaderCost || 'medium';
    return n + (typeof cost === 'number' ? cost : cost === 'high' ? 3 : cost === 'medium' ? 2 : 1);
  }, 0);
  const perFrame = spec.sceneMode === 'custom' ? 0.13 : 0.10;
  const render = Math.round(duration * fps * resolutionFactor * perFrame);
  const effects = (spec.look?.bloom ? 8 : 0) + (spec.look?.halation ? 8 : 0)
    + (spec.look?.dof ? 8 : 0) + (spec.look?.shader ? 24 : 0) + materialCost * 4;
  const audio = (spec.audio?.type || 'bgm') === 'none' ? 0 : 18;
  const setup = 28;
  const encode = 12;
  const seconds = setup + render + effects + audio + encode;

  if (isPathtrace) {
    // Calibration: MuTracer ~12 s/frame at 1920x1080, 64 spp, 6 bounces on an
    // Apple M4 Max (heavy scene). We use 12 s as the base and scale linearly by
    // spp, resolution and bounce count. WebGL 2 fallback is often slower.
    const pt = spec.pathtrace || {};
    const samples = Number(pt.samples || 64);
    const bounces = Number(pt.bounces || 4);
    const denoiser = pt.denoiser || 'auto';
    const resolutionPx = resolution === '4K' ? 3840 * 2160 : resolution === '720p' ? 1280 * 720 : 1920 * 1080;
    const perFrameSeconds = 12 * (samples / 64) * (resolutionPx / (1920 * 1080)) * (bounces / 6);
    const renderSeconds = Math.round(frames * perFrameSeconds);
    const total = setup + renderSeconds + audio + encode;
    return {
      duration, fps, frames, resolution, aspect: spec.aspect || '16:9',
      methodCount, offline: true, samples, bounces, denoiser,
      seconds: total,
      range: [Math.round(total * 0.6), Math.round(total * 1.8)],
      breakdown: { setup, render: renderSeconds, effects: 0, audio, encode },
      note: 'OFFLINE path tracing: every frame converges a deterministic sample sequence. Estimate assumes WebGPU ~12 s/frame @1080p/64spp/6 bounces (M4 Max); WebGL 2 fallback can be slower. Preview uses previewSamples. Frame cache makes repeat renders instant.'
    };
  }

  return {
    duration, fps, frames, resolution, aspect: spec.aspect || '16:9',
    methodCount,
    seconds,
    range: [Math.round(seconds * 0.8), Math.round(seconds * 1.3)],
    breakdown: { setup, render, effects, audio, encode },
    note: 'Local Chromium + FFmpeg estimate. Frame cache can make repeat renders much faster.'
  };
}
