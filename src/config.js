import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const home = os.homedir();

export const config = {
  workspace: process.env.CODEVIDEO_WORKSPACE || path.join(home, 'codevideo-workspace'),
  vendorStyles: path.resolve('vendor/code-animation-prompts'),
  port: Number(process.env.CODEVIDEO_WORKBENCH_PORT || 4317),
  host: process.env.CODEVIDEO_WORKBENCH_HOST || '127.0.0.1',
  ffmpeg: process.env.CODEVIDEO_FFMPEG || '',
  noWorkbench: process.env.CODEVIDEO_SKIP_WORKBENCH === '1',
  viewport: { width: 1920, height: 1080 },
  maxDuration: 120,
  maxFrames: 120 * 60
};

export function findFfmpeg() {
  const candidates = [
    config.ffmpeg,
    '/opt/homebrew/bin/ffmpeg',
    '/usr/local/bin/ffmpeg',
    path.join(home, '.homebrew/bin/ffmpeg'),
    '/usr/bin/ffmpeg'
  ].filter(Boolean);
  for (const p of candidates) {
    try {
      if (fs.statSync(p).isFile()) return p;
    } catch { /* ignore */ }
  }
  // Playwright ships a minimal ffmpeg; good enough for encoding.
  const cache = path.join(home, 'Library/Caches/ms-playwright');
  try {
    for (const d of fs.readdirSync(cache)) {
      if (!d.startsWith('ffmpeg-')) continue;
      for (const name of ['ffmpeg-mac', 'ffmpeg-linux', 'ffmpeg.exe']) {
        const p = path.join(cache, d, name);
        if (fs.existsSync(p)) return p;
      }
    }
  } catch { /* ignore */ }
  return null;
}

export function log(...args) {
  // stdout is reserved for MCP JSON-RPC.
  console.error('[codevideo]', ...args);
}
