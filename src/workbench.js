import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { config, log } from './config.js';
import { getProject, listProjects, saveSpec, issueApproval, projectDir, formatArtifacts, artifactPath, readQa } from './store.js';
import { styleList, styleStats } from './styles.js';
import { loadVerdict, loadFixPlan, resolveTaste, listComparisons } from './director.js';
import { listMethods, applyMethod } from './methods.js';
import { listWorkflows, runWorkflow, workflowStatus, resumeWorkflow } from './workflow.js';
import { proposePlan, savePlan, loadPlan, issuePlanApproval } from './plan.js';
import { listMaterials, applyMaterial } from './materials.js';
import { listAssets } from './assets.js';
import { estimateBudget } from './budget.js';
import { fileExists, safeJoin, previewSizeFor } from './util.js';
import { readTimeline, editTimeline } from './timeline.js';
import { listAnnotations, addAnnotation, resolveAnnotation } from './annotations.js';
import { setCaptions } from './captions.js';
import { listVersions, readVersion, restoreVersion } from './versions.js';
import { renderStills } from './renderer.js';
import { assertValidSpec } from './schema.js';
import { nextRevision } from './store.js';

const PUBLIC = path.resolve('public');

function json(res, obj, status = 200) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
  res.end(body);
}

async function serveStatic(res, rel) {
  const clean = String(rel || '').replace(/^\/+/, '');
  const p = safeJoin(PUBLIC, clean === '' ? 'index.html' : clean);
  if (!(await fileExists(p))) { json(res, { error: 'not found' }, 404); return; }
  const ext = path.extname(p);
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };
  res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
}

async function serveArtifact(res, p) {
  if (!(await fileExists(p))) { json(res, { error: 'artifact not found', path: p }, 404); return; }
  const st = await fsp.stat(p);
  const ext = path.extname(p).toLowerCase();
  const types = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.gif': 'image/gif', '.png': 'image/png', '.jpg': 'image/jpeg', '.json': 'application/json', '.wav': 'audio/wav' };
  const headers = { 'Content-Type': types[ext] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  const range = res.req?.headers?.range;
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    if (m) {
      const start = m[1] ? Number(m[1]) : 0;
      const end = m[2] ? Number(m[2]) : st.size - 1;
      if (start >= st.size || end < start) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); res.end(); return; }
      headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
      headers['Content-Length'] = end - start + 1;
      res.writeHead(206, headers);
      fs.createReadStream(p, { start, end }).pipe(res);
      return;
    }
  }
  headers['Content-Length'] = st.size;
  res.writeHead(200, headers);
  fs.createReadStream(p).pipe(res);
}

function failJson(res, e) {
  const status = e.code === 'REVISION_CONFLICT' ? 409
    : ['TIMELINE_INVALID', 'SPEC_INVALID', 'VERSION_NOT_RESTORABLE', 'NO_SCENE', 'TIMES_REQUIRED', 'ANNOTATION_TIME', 'ANNOTATION_TEXT', 'ANNOTATION_STATUS'].includes(e.code) ? 400
    : ['NOT_FOUND', 'ANNOTATION_NOT_FOUND'].includes(e.code) ? 404 : 500;
  return json(res, { ok: false, applied: false, code: e.code || 'ERROR', message: e.message, ...(e.currentRevision ? { currentRevision: e.currentRevision } : {}), ...(e.problems ? { problems: e.problems } : {}) }, status);
}

function conflict(current, expected) {
  return Object.assign(new Error(`expectedRevision ${expected} does not match current ${current}. Reload and retry.`), { code: 'REVISION_CONFLICT', currentRevision: current });
}

function flatten(obj, prefix = '', out = {}) {
  if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
    for (const k of Object.keys(obj)) flatten(obj[k], prefix ? `${prefix}.${k}` : k, out);
  } else {
    out[prefix || '(root)'] = obj;
  }
  return out;
}

async function handleTimelineApi(req, res, p, u, id) {
  if (p === `/api/projects/${id}/timeline` && req.method === 'GET') return json(res, await readTimeline(id));
  if (p === `/api/projects/${id}/timeline` && req.method === 'POST') {
    const body = await readBody(req);
    const meta = await getProject(id);
    if (body.expectedRevision && body.expectedRevision !== meta.revision) throw conflict(meta.revision, body.expectedRevision);
    return json(res, await editTimeline(id, { edits: body.edits || [], order: body.order || null, note: body.note || 'workbench' }));
  }
  if (p === `/api/projects/${id}/proxy` && req.method === 'POST') {
    const body = await readBody(req);
    const meta = await getProject(id);
    const times = (Array.isArray(body.times) ? body.times : [body.t]).map(Number).filter(t => Number.isFinite(t) && t >= 0).slice(0, 8);
    if (!times.length) return json(res, { ok: false, code: 'TIMES_REQUIRED', message: 'times required' }, 400);
    const size = previewSizeFor(meta.spec || {}, Math.min(480, Number(body.longEdge) || 320));
    const started = Date.now();
    const frames = await renderStills(id, times, { ...size, save: false });
    return json(res, { ok: true, revision: meta.revision, width: size.width, height: size.height, ms: Date.now() - started, frames: frames.map(f => ({ t: f.t, data: f.data, mimeType: f.mimeType })) });
  }
  if (p === `/api/projects/${id}/scene` && req.method === 'GET') {
    const meta = await getProject(id);
    if (meta.spec?.sceneMode === 'pathtrace' || meta.spec?.renderer === 'pathtrace') {
      return json(res, { ok: false, code: 'PATHTRACE_NOT_LIVE', message: '路径追踪场景需要 WebGPU 逐帧收敛，不做浏览器实时预览；请用 preview.stills 或 render.start。' }, 409);
    }
    const file = path.join(projectDir(id), 'scene', 'index.html');
    if (!(await fileExists(file))) return json(res, { ok: false, code: 'NO_SCENE', message: '场景尚未构建：先执行 scene(action:"build")。' }, 400);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(await fsp.readFile(file));
    return;
  }
  if (p === `/api/projects/${id}/revision` && req.method === 'GET') {
    const meta = await getProject(id);
    return json(res, { projectId: id, revision: meta.revision, stage: meta.stage, updatedAt: meta.updatedAt });
  }
  if (p === `/api/projects/${id}/versions` && req.method === 'GET') return json(res, await listVersions(id));
  if (p === `/api/projects/${id}/restore` && req.method === 'POST') {
    const body = await readBody(req);
    const meta = await getProject(id);
    if (body.expectedRevision && body.expectedRevision !== meta.revision) throw conflict(meta.revision, body.expectedRevision);
    const r = await restoreVersion(id, body.revision, { note: 'workbench' });
    return json(res, { ok: true, applied: true, ...r });
  }
  if (p === `/api/projects/${id}/compare` && req.method === 'GET') {
    const a = String(u.searchParams.get('a') || ''), b = String(u.searchParams.get('b') || '');
    const meta = await getProject(id);
    const sa = await readVersion(id, a, { rel: 'spec.json', includeContent: true });
    const sb = await readVersion(id, b, { rel: 'spec.json', includeContent: true });
    const fa = flatten(JSON.parse(sa.content || '{}')), fb = flatten(JSON.parse(sb.content || '{}'));
    const keys = [...new Set([...Object.keys(fa), ...Object.keys(fb)])].sort();
    const changes = keys.filter(k => JSON.stringify(fa[k]) !== JSON.stringify(fb[k]))
      .map(k => ({ path: k, from: fa[k] ?? null, to: fb[k] ?? null }));
    const hasVideo = rev => fileExists(artifactPath(id, rev, 'out.mp4'));
    return json(res, {
      ok: true, projectId: id, current: meta.revision, a, b,
      changes, changed: changes.length,
      videos: {
        a: (await hasVideo(a)) ? `renders/${a}/out.mp4` : null,
        b: (await hasVideo(b)) ? `renders/${b}/out.mp4` : null
      },
      restorable: { a: sa.restorable, b: sb.restorable }
    });
  }
  if (p === `/api/projects/${id}/caption-style` && req.method === 'POST') {
    const body = await readBody(req);
    const meta = await getProject(id);
    if (body.expectedRevision && body.expectedRevision !== meta.revision) throw conflict(meta.revision, body.expectedRevision);
    return json(res, await setCaptions(id, { style: { anchor: body.anchor ?? null }, note: 'workbench caption position' }));
  }
  const annotationsBase = `/api/projects/${id}/annotations`;
  if (p === annotationsBase && req.method === 'GET') return json(res, await listAnnotations(id));
  if (p === annotationsBase && req.method === 'POST') return json(res, await addAnnotation(id, await readBody(req)));
  const resolveMatch = p.match(new RegExp(`^${annotationsBase}/([^/]+)/resolve$`));
  if (resolveMatch && req.method === 'POST') return json(res, await resolveAnnotation(id, resolveMatch[1], await readBody(req)));
  return json(res, { error: 'method not allowed', path: p }, 405);
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export async function startWorkbench() {
  if (config.noWorkbench) { log('workbench disabled'); return null; }
  const server = http.createServer(async (req, res) => {
    res.req = req;
    try {
      const u = new URL(req.url, `http://${config.host}:${config.port}`);
      const p = u.pathname;

      if (p === '/' || p === '/index.html' || p === '/app.js' || p === '/style.css') return await serveStatic(res, p);

      if (p === '/api/health') return json(res, { ok: true, workspace: config.workspace, version: '0.1.0' });

      if (p === '/api/projects') {
        const projects = await listProjects();
        return json(res, { projects });
      }

      if (p === '/api/styles') {
        return json(res, await styleList({
          keyword: u.searchParams.get('keyword') || undefined,
          series: u.searchParams.get('series') || undefined,
          limit: Number(u.searchParams.get('limit') || 60)
        }));
      }

      if (p === '/api/styles/stats') return json(res, await styleStats());

      if (p === '/api/methods' && req.method === 'GET') {
        return json(res, { methods: await listMethods() });
      }

      if (p === '/api/materials' && req.method === 'GET') {
        return json(res, { materials: await listMaterials() });
      }

      if (p === '/api/assets' && req.method === 'GET') {
        const u = new URL(req.url, 'http://127.0.0.1');
        return json(res, { assets: await listAssets({ projectId: u.searchParams.get('projectId') || '', kind: u.searchParams.get('kind') || '' }) });
      }

      if (p === '/api/workflows' && req.method === 'GET') {
        return json(res, { workflows: await listWorkflows() });
      }

      if (p === '/api/workflows/run' && req.method === 'POST') {
        const body = await readBody(req);
        const job = await runWorkflow(body.workflowId, body.inputs || {});
        return json(res, { ok: true, job });
      }

      if (p === '/api/workflows/status' && req.method === 'GET') {
        const job = await workflowStatus(u.searchParams.get('jobId'));
        return json(res, { ok: true, job });
      }

      if (p === '/api/workflows/resume' && req.method === 'POST') {
        const body = await readBody(req);
        const job = await resumeWorkflow(body.jobId, body.decision || 'approve', body.note || '');
        return json(res, { ok: true, job });
      }

      if (p === '/api/plan/propose' && req.method === 'POST') {
        const body = await readBody(req);
        const plan = await proposePlan(body.brief || '', body);
        const savedTo = body.projectId ? await savePlan(body.projectId, plan) : null;
        return json(res, { ok: true, plan, savedTo });
      }

      const tl = p.match(/^\/api\/projects\/([^/]+)\/(timeline|proxy|versions|restore|compare|revision|scene|caption-style|annotations(?:\/[^/]+\/resolve)?)$/);
      if (tl) {
        try { return await handleTimelineApi(req, res, p, u, tl[1]); }
        catch (e) { log('workbench', p, e.message); return failJson(res, e); }
      }

      const m = p.match(/^\/api\/projects\/([^/]+)\/(spec|qa|approve|file|detail|methods\/apply|materials\/apply|plan|plan\/approve)$/);
      if (m) {
        const [, id, action] = m;
        if (action === 'plan' && req.method === 'GET') {
          return json(res, { ok: true, plan: await loadPlan(id) });
        }
        if (action === 'plan/approve' && req.method === 'POST') {
          const body = await readBody(req);
          const planId = body.planId || (await loadPlan(id))?.id;
          if (!planId) { json(res, { error: 'planId required' }, 400); return; }
          const token = await issuePlanApproval(id, planId);
          return json(res, { ok: true, planId, approvalToken: token });
        }
        if (action === 'materials/apply' && req.method === 'POST') {
          const body = await readBody(req);
          const r = await applyMaterial(id, body.materialId, body.options || {});
          return json(res, r);
        }
        if (action === 'methods/apply' && req.method === 'POST') {
          const body = await readBody(req);
          const r = await applyMethod(id, body.methodId, body.options || {});
          return json(res, r);
        }
        if (action === 'spec') {
          if (req.method === 'GET') {
            const { spec } = await getProject(id);
            return json(res, spec);
          }
          if (req.method === 'PUT') {
            // Raw spec edit: same guard and revision bump as every other write.
            const body = await readBody(req);
            const meta = await getProject(id);
            if (!body.spec || typeof body.spec !== 'object') return json(res, { ok: false, code: 'SPEC_REQUIRED', message: 'body must be { expectedRevision, spec }' }, 400);
            if (body.expectedRevision && body.expectedRevision !== meta.revision) return failJson(res, conflict(meta.revision, body.expectedRevision));
            try { assertValidSpec(body.spec, 'workbench spec edit'); } catch (e) { return failJson(res, e); }
            await saveSpec(id, body.spec, 'Spec edited in workbench');
            const revision = await nextRevision(id, 'workbench spec edit');
            return json(res, { ok: true, applied: true, revision });
          }
        }
        if (action === 'qa' && req.method === 'GET') return json(res, await readQa(id) || { status: 'no-qa' });
        if (action === 'approve' && req.method === 'POST') {
          const body = await readBody(req);
          const meta = await getProject(id);
          const token = await issueApproval(id, body.revision || meta.revision);
          log('approved', id, body.revision || meta.revision);
          return json(res, { ok: true, approvalToken: token, revision: body.revision || meta.revision });
        }
        if (action === 'file' && req.method === 'GET') {
          const rel = String(u.searchParams.get('path') || '').replace(/^\/+/, '');
          const p2 = safeJoin(projectDir(id), rel);
          return await serveArtifact(res, p2);
        }
        if (action === 'detail' && req.method === 'GET') {
          const meta = await getProject(id);
          const qa = await readQa(id);
          const rev = meta.revision;
          const artifacts = await formatArtifacts(id, rev);
          const reviewsDir = path.join(projectDir(id), 'reviews', rev);
          let reviewFiles = [];
          try {
            reviewFiles = (await fsp.readdir(reviewsDir)).map(name => ({ name, path: `reviews/${rev}/${name}` }));
          } catch { /* no evidence yet */ }
          const verdict = await loadVerdict(id, rev);
          const fixPlan = await loadFixPlan(id, rev);
          const taste = await resolveTaste(id, meta.spec || {});
          const p0 = (verdict?.findings || []).filter(f => f.severity === 'P0');
          const directorWarning = verdict && (!verdict.ship || p0.length)
            ? { verdict: verdict.verdict, ship: !!verdict.ship, p0: p0.length, message: p0.length ? `导演评审发现 ${p0.length} 个 P0 问题` : '导演建议再改一版' }
            : null;
          return json(res, {
            project: { id: meta.id, title: meta.title, stage: meta.stage, revision: rev, updatedAt: meta.updatedAt },
            spec: meta.spec,
            qa,
            artifacts,
            stills: artifacts.filter(a => a.name.startsWith('still_')).map(a => ({
              name: a.name,
              path: `renders/${rev}/${a.name}`
            })),
            contact: qa?.contactSheet || artifactPath(id, rev, 'contact.png'),
            review: {
              preview: artifacts.some(a => a.name === 'preview.mp4') ? `renders/${rev}/preview.mp4` : null,
              waveform: artifacts.some(a => a.name === 'waveform.png') ? `renders/${rev}/waveform.png` : null,
              audio: artifacts.find(a => a.name === 'audio.wav') ? `renders/${rev}/audio.wav` : null
            },
            director: { verdict, fixPlan, taste: taste.merged, files: reviewFiles, warning: directorWarning, comparisons: await listComparisons(id) },
            plan: await loadPlan(id),
            materials: (meta.spec || {}).materials || [],
            budget: estimateBudget(meta.spec || {}),
            historyPath: path.join(projectDir(id), 'history/decisions.md')
          });
        }
      }

      return json(res, { error: 'unknown endpoint', path: p }, 404);
    } catch (e) {
      log('workbench error', e.message);
      return json(res, { error: e.message, code: e.code }, 500);
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, config.host, resolve);
  });
  log(`workbench at http://${config.host}:${config.port}`);
  return server;
}
