// Shared learning log and write guards for the two-layer architecture.
// Events are the only source of truth for skill promotion and asset quality.
import path from 'node:path';
import fsp from 'node:fs/promises';
import { config } from './config.js';
import { ensureDir, now, makeId } from './util.js';

const FILE = path.join(config.workspace, '_learning.json');
const CACHE_DIR = path.join(config.workspace, '_learningRequests');
const REQUEST_ID_RE = /^[A-Za-z0-9_.:-]{1,80}$/;

export function assertRequestId(requestId) {
  if (requestId == null) return;
  if (!REQUEST_ID_RE.test(String(requestId))) {
    throw Object.assign(new Error('requestId must match [A-Za-z0-9_.:-]{1,80}'), { code: 'INVALID_REQUEST_ID', applied: false });
  }
}

export function assertRevision(current, expected, label = 'record') {
  if (expected && expected !== current) {
    throw Object.assign(
      new Error(`expectedRevision ${expected} does not match ${label} revision ${current}`),
      { code: 'REVISION_CONFLICT', applied: false, expectedRevision: expected, currentRevision: current }
    );
  }
}

async function readLog() {
  try { return JSON.parse(await fsp.readFile(FILE, 'utf8')); }
  catch { return { version: 1, events: [] }; }
}

async function writeLog(log) {
  await ensureDir(config.workspace);
  const tmp = FILE + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(log, null, 2) + '\n', 'utf8');
  await fsp.rename(tmp, FILE);
}

export async function logEvent(event) {
  const log = await readLog();
  const ev = { id: makeId('ev'), at: now(), ...event };
  log.events.push(ev);
  await writeLog(log);
  return ev;
}

export async function queryEvents({ type = null, projectId = null, skillId = null, assetId = null, since = null, limit = 200 } = {}) {
  const log = await readLog();
  let events = log.events || [];
  if (type) events = events.filter(e => e.type === type);
  if (projectId) events = events.filter(e => e.projectId === projectId);
  if (skillId) events = events.filter(e => e.skillId === skillId);
  if (assetId) events = events.filter(e => e.assetId === assetId);
  if (since) events = events.filter(e => e.at >= since);
  return events.slice(-limit).reverse();
}

/**
 * Record-level idempotency. Skill/asset writes have no projectId, so their
 * requestId cache lives in the workspace instead of history/requests/.
 */
export async function replayOrRun(requestId, fn) {
  assertRequestId(requestId);
  if (!requestId) return { ...(await fn()), applied: true };
  await ensureDir(CACHE_DIR);
  const file = path.join(CACHE_DIR, requestId.replace(/[^A-Za-z0-9_.:-]/g, '_') + '.json');
  try {
    const cached = JSON.parse(await fsp.readFile(file, 'utf8'));
    return { ...cached, applied: false, replayed: true, requestId };
  } catch { /* no cache yet */ }
  const out = await fn();
  await fsp.writeFile(file, JSON.stringify(out, null, 2), 'utf8');
  return { ...out, applied: true, requestId };
}
