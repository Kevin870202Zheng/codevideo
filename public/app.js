const $ = s => document.querySelector(s);
const main = $('#main');
let current = null, tab = 'overview', homeMode = 'projects', homeFilter = '全部', homeQuery = '';
let groupMode = 'work', workViewId = null;
let lastDetail = null, tlSelected = null, tlFrameSeq = 0, tlRevision = null, tlFocusT = null, tlLastT = null;
const CAMERA_OPTIONS = [['static', '静止'], ['slow-push', '缓慢推进'], ['pull-back', '缓慢拉远'], ['pan-left', '左移'], ['pan-right', '右移']];
const TRANSITION_OPTIONS = [['polygon', '多边形擦除（默认）'], ['dip', '淡入背景色'], ['wipe-left', '左向擦除'], ['wipe-right', '右向擦除'], ['cut', '硬切（无转场）']];
let projectsCache = [], methodsCache = [], workflowsCache = [], materialsCache = [], assetsCache = [], skillsCache = [], libraryCache = [], worksCache = [];

async function api(p, opts) {
  const r = await fetch(p, opts);
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || j.message || 'request failed');
  return j;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function toast(msg) {
  let el = $('#toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.style.cssText = 'position:fixed;right:24px;bottom:24px;background:#242a36;border:1px solid #3d7fd6;color:#eef0f5;padding:11px 16px;border-radius:10px;z-index:99;font-size:12px;box-shadow:0 12px 30px rgba(0,0,0,.4)';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  clearTimeout(window._toastT);
  window._toastT = setTimeout(() => el.remove(), 2400);
}

function copy(text) {
  try {
    const r = navigator.clipboard?.writeText(text);
    if (r && typeof r.catch === 'function') r.catch(() => {});
  } catch { /* clipboard may be blocked; toast still informs the user */ }
}
async function loadProjects() {
  const { projects } = await api('/api/projects');
  projectsCache = projects;
}

// The sidebar shows works, never individual project versions.
function renderRecentWorks() {
  const box = $('#projects');
  if (!box) return;
  box.innerHTML = worksCache.length ? worksCache.map(w => {
    const v = w.latest || {};
    return `<div class="item ${workViewId === w.id ? 'active' : ''}" data-work="${esc(w.id)}">
       <div class="t">${esc(w.title)}</div>
       <div class="s">v${w.versionCount} · ${esc(v.stage || 'draft')} · ${esc(v.revision || '')}</div>
     </div>`;
  }).join('') : '<div class="s" style="padding:8px;color:var(--muted)">还没有作品</div>';
  box.querySelectorAll('.item').forEach(el => el.onclick = () => {
    workViewId = el.dataset.work; current = null;
    renderWorkView();
  });
}





async function loadWorks() {
  const r = await api('/api/works');
  worksCache = r.works || [];
  renderRecentWorks();
}

async function loadSkills() {
  const r = await api('/api/skills');
  skillsCache = r.skills || [];
}

async function loadLibrary() {
  const r = await api('/api/library');
  libraryCache = r.assets || [];
}

async function loadDetail() {
  if (!current) return null;
  return api(`/api/projects/${current}/detail`);
}

/* ---------- home ---------- */
function workCards() {
  const kw = homeQuery.trim().toLowerCase();
  const list = worksCache.filter(w => !kw || `${w.title} ${w.brief}`.toLowerCase().includes(kw));
  if (!list.length) return '<div class="empty" style="margin-top:40px">还没有作品。让智能体用 project(create) 创建，再用 project(fork) 迭代版本。</div>';
  return list.map(w => {
    const v = w.latest || {};
    const thumb = `/api/projects/${v.projectId}/file?path=${encodeURIComponent(`renders/${v.revision}/contact.png`)}`;
    const pill = v.stage === 'delivered' ? '<span class="pill ok">已交付</span>' :
      v.stage === 'qa' ? '<span class="pill warn">待审阅</span>' : `<span class="pill">${esc(v.stage || 'brief')}</span>`;
    return `<div class="pcard" data-work="${esc(w.id)}">
      <div class="thumb"><img src="${thumb}" alt="" onerror="this.parentElement.innerHTML='<div class=ph>暂无预览帧</div>'"></div>
      <div class="meta"><div class="ttl">${esc(w.title)} <span class="pill ok">v${w.versionCount}</span></div>
        <div style="font-size:11px;color:var(--dim);margin-top:4px">${esc(w.brief || '')}</div>
        <div class="line">${pill}<span>${new Date(w.updatedAt || w.createdAt || Date.now()).toLocaleDateString('zh-CN')}</span><span class="rev">v${v.no || 1} · ${esc(v.revision || '')}</span></div>
      </div></div>`;
  }).join('');
}

function renderWorkView() {
  const w = worksCache.find(x => x.id === workViewId);
  if (!w) { workViewId = null; renderHome(); return; }
  main.innerHTML = `<div class="wrap">
    <div class="head"><button class="back" id="workBack">← 返回作品列表</button>
      <h1>${esc(w.title)}</h1><span class="badge">${w.versionCount} 个版本</span></div>
    <div class="notice">同一个作品的每一次迭代都是一个版本。点开任一版本进入审片台看画面、写意见、批准交付。</div>
    <div class="versions">${w.versions.map(v => {
      const thumb = `/api/projects/${v.projectId}/file?path=${encodeURIComponent(`renders/${v.revision}/contact.png`)}`;
      const pill = v.stage === 'delivered' ? '<span class="pill ok">已交付</span>' :
        v.stage === 'qa' ? '<span class="pill warn">待审阅</span>' : `<span class="pill">${esc(v.stage || 'brief')}</span>`;
      return `<div class="vcard" data-goproj="${esc(v.projectId)}">
        <div class="thumb"><img src="${thumb}" alt="" onerror="this.parentElement.innerHTML='<div class=ph>暂无预览帧</div>'"></div>
        <div class="meta"><div class="ttl">版本 v${v.no} ${pill}</div>
          <div style="font-size:11px;color:var(--muted);margin-top:4px">${esc(v.note || '未记录改动说明')}</div>
          <div class="line"><span>${esc(v.revision)} · ${new Date(v.updatedAt || v.createdAt || Date.now()).toLocaleDateString('zh-CN')}</span><span style="margin-left:auto">进入审片 →</span></div>
        </div></div>`;
    }).join('')}</div>
  </div>`;
  const back = $('#workBack');
  if (back) back.onclick = () => { workViewId = null; renderHome(); };
  main.querySelectorAll('.vcard').forEach(c => c.onclick = () => {
    current = c.dataset.goproj; workViewId = null; tab = 'overview'; loadAll();
  });
}

function projectCards() {
  const kw = homeQuery.trim().toLowerCase();
  let list = projectsCache.filter(p => !kw || p.title.toLowerCase().includes(kw));
  if (homeFilter === '品牌片') list = list.filter(p => /品牌|宣传/.test(p.title));
  else if (homeFilter === '产品讲解') list = list.filter(p => /产品|讲解/.test(p.title));
  else if (homeFilter === '实验短片') list = list.filter(p => /万物|实验/.test(p.title));
  else if (homeFilter === '竖版') list = list.filter(p => /竖屏|热泵/.test(p.title));
  if (!list.length) return '<div class="empty" style="margin-top:40px">没有匹配的项目</div>';
  return list.map(p => {
    const thumb = `/api/projects/${p.id}/file?path=${encodeURIComponent(`renders/${p.revision}/contact.png`)}`;
    const pill = p.stage === 'delivered' ? '<span class="pill ok">已交付</span>' :
      p.stage === 'qa' ? '<span class="pill warn">待审阅</span>' :
      p.stage === 'rendering' ? '<span class="pill warn">渲染中</span>' : `<span class="pill">${esc(p.stage)}</span>`;
    return `<div class="pcard" data-id="${p.id}">
      <div class="thumb"><img src="${thumb}" alt="" onerror="this.parentElement.innerHTML='<div class=ph>暂无预览帧</div>'"></div>
      <div class="meta"><div class="ttl">${esc(p.title)}</div>
        <div class="line">${pill}<span>${new Date(p.updatedAt || p.createdAt).toLocaleDateString('zh-CN')}</span><span class="rev">${esc(p.revision)}</span></div>
      </div></div>`;
  }).join('');
}

const SKILL_DIMS = [['kind', '类别'], ['status', '状态'], ['tag', '标签']];
const LIB_DIMS = [['media', '媒体'], ['purpose', '用途'], ['quality', '质量'], ['rights', '许可']];
let skillSel = {}, libSel = {}, skillQuery = '', libQuery = '';

// Facets are derived from what is actually in each library, with real counts.
function countValues(items, values) {
  const m = new Map();
  for (const it of items) {
    for (const v of new Set(values(it))) {
      if (v == null || v === '') continue;
      const k = String(v);
      m.set(k, (m.get(k) || 0) + 1);
    }
  }
  return [...m].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]));
}
function skillVals(s, dim) {
  return dim === 'tag' ? (s.tags || []) : [s[dim]];
}
function assetVals(a, dim) {
  const tx = a.taxonomy || {};
  if (dim === 'purpose') return tx.purpose || [];
  if (dim === 'quality') return [tx.quality || 'draft'];
  if (dim === 'rights') return [a.usageRights?.tier || 'unknown'];
  return [tx.media || a.kind];
}
function filteredSkills() {
  const q = skillQuery.trim().toLowerCase();
  return skillsCache.filter(s => {
    if (skillSel.kind && s.kind !== skillSel.kind) return false;
    if (skillSel.status && s.status !== skillSel.status) return false;
    if (skillSel.tag && !(s.tags || []).includes(skillSel.tag)) return false;
    return !q || `${s.id} ${s.name} ${s.intent} ${(s.tags || []).join(' ')}`.toLowerCase().includes(q);
  });
}
function filteredAssets() {
  const q = libQuery.trim().toLowerCase();
  return libraryCache.filter(a => {
    const tx = a.taxonomy || {};
    if (libSel.media && (tx.media || a.kind) !== libSel.media) return false;
    if (libSel.purpose && !(tx.purpose || []).includes(libSel.purpose)) return false;
    if (libSel.quality && (tx.quality || 'draft') !== libSel.quality) return false;
    if (libSel.rights && (a.usageRights?.tier || 'unknown') !== libSel.rights) return false;
    return !q || `${a.id} ${a.name} ${a.license} ${a.author} ${a.source} ${(tx.purpose || []).join(' ')}`.toLowerCase().includes(q);
  });
}
function filterBar(group, dims, items, vals, sel, query, placeholder) {
  const rows = dims.map(([dim, label]) => {
    const list = countValues(items, it => vals(it, dim)).slice(0, dim === 'tag' ? 14 : 24);
    if (!list.length) return '';
    return `<div class="frow"><span class="flabel">${label}</span>${list.map(([v, n]) =>
      `<button class="fchip ${sel[dim] === v ? 'active' : ''}" data-fgroup="${group}" data-fdim="${dim}" data-fv="${esc(v)}">${esc(v)} <b>${n}</b></button>`
    ).join('')}</div>`;
  }).join('');
  return `<div class="filterbar">
    <div class="fsearchrow"><input class="search" data-fsearch="${group}" placeholder="${placeholder}" value="${esc(query)}"><button class="ghost fclear" data-fclear="${group}">清除筛选</button></div>
    <div class="frows">${rows}</div></div>`;
}
function resultMeta(shown, total) {
  return `<div class="result-meta">显示 <b>${shown}</b> / 共 ${total} 条 · 点分类筛选，再点一次取消</div>`;
}
function skillCards(list) {
  if (!list.length) return '<div class="empty" style="margin-top:20px">没有符合条件的技能</div>';
  return `<div class="cards">${list.map(s => `<div class="pcard">
    <div class="meta"><div class="ttl">${esc(s.name)} <span class="pill">${esc(s.kind)}</span> <span class="pill ${s.status === 'promoted' ? 'ok' : ''}">${esc(s.status)}</span></div>
      <div style="font-size:12px;color:var(--muted);margin-top:6px">${esc(s.intent)}</div>
      <div style="font-size:11px;color:var(--dim);margin-top:8px">标签：${esc((s.tags || []).join(' / ') || '—')}</div>
      <div style="font-size:11px;color:var(--dim);margin-top:4px">检查：${esc((s.checks || []).join('；'))}</div>
      <div class="line"><span>${esc(s.id)} · ${s.uses || 0} 次使用 · ${esc(s.revision)}</span>
        <button class="ghost flag-skill" data-id="${esc(s.id)}" style="margin-left:auto;padding:5px 10px;font-size:11px">标记下架</button></div>
    </div></div>`).join('')}</div>`;
}
function assetCards(list) {
  if (!list.length) return '<div class="empty" style="margin-top:20px">没有符合条件的素材</div>';
  return `<div class="cards">${list.map(a => {
    const tx = a.taxonomy || {};
    return `<div class="pcard"><div class="meta"><div class="ttl">${esc(a.name)} <span class="pill">${esc(tx.media || a.kind)}</span> <span class="pill">${esc(tx.quality || 'draft')}</span> <span class="pill">${esc(a.usageRights?.tier || 'unknown')}</span></div>
      <div style="font-size:12px;color:var(--muted);margin-top:6px">${esc(a.license)} · ${esc(a.author)} · ${(tx.purpose || []).map(x => esc(x)).join(' / ') || '未分类'}</div>
      <div style="font-size:11px;color:var(--dim);margin-top:8px">${esc(a.source)} · ${esc(a.sha256.slice(0, 12))}${a.code ? ' · 含 ' + esc(a.code.format || '代码') : ''}</div>
      <div class="line"><span>${esc(a.id)} · ${a.usage?.count || 0} 次复用 · ${esc(a.revision)}</span>
        <button class="ghost flag-asset" data-id="${esc(a.id)}" style="margin-left:auto;padding:5px 10px;font-size:11px">标记下架</button></div>
    </div></div>`;
  }).join('')}</div>`;
}
function renderSkills() {
  if (!skillsCache.length) return '<div class="empty" style="margin-top:30px">正在加载技能库…</div>';
  const list = filteredSkills();
  return `<div class="gallery-head"><div><h1 style="font-size:18px">技能库（第一层）</h1><div class="sub">七类方法论共用一套记录 · 分类从当前库实际内容生成 · 这里只读</div></div></div>
    ${filterBar('skill', SKILL_DIMS, skillsCache, skillVals, skillSel, skillQuery, '搜索名称 / 意图 / 标签…')}
    ${resultMeta(list.length, skillsCache.length)}<div id="results">${skillCards(list)}</div>`;
}
function renderLibrary() {
  if (!libraryCache.length) return '<div class="empty" style="margin-top:30px">素材库为空。让智能体用 library.derive 把项目产物沉淀进来。</div>';
  const list = filteredAssets();
  return `<div class="gallery-head"><div><h1 style="font-size:18px">素材库（第二层）</h1><div class="sub">按媒体 / 用途 / 质量 / 许可筛选 · 分类从当前库实际内容生成 · 这里只读</div></div></div>
    ${filterBar('lib', LIB_DIMS, libraryCache, assetVals, libSel, libQuery, '搜索名称 / 来源 / 许可…')}
    ${resultMeta(list.length, libraryCache.length)}<div id="results">${assetCards(list)}</div>`;
}
function refreshResults() {
  const box = document.getElementById('results');
  if (!box) return;
  const list = homeMode === 'skills' ? filteredSkills() : filteredAssets();
  box.innerHTML = homeMode === 'skills' ? skillCards(list) : assetCards(list);
  const meta = document.querySelector('.result-meta');
  if (meta) meta.innerHTML = `显示 <b>${list.length}</b> / 共 ${homeMode === 'skills' ? skillsCache.length : libraryCache.length} 条 · 点分类筛选，再点一次取消`;
  const sel = homeMode === 'skills' ? skillSel : libSel;
  main.querySelectorAll('.fchip').forEach(c => {
    c.classList.toggle('active', sel[c.dataset.fdim] === c.dataset.fv);
  });
}

function renderHome() {
  const body = homeMode === 'skills' ? renderSkills()
    : homeMode === 'library' ? renderLibrary()
    : `<div class="gallery-head">
        <div class="cats">${['全部', '品牌片', '产品讲解', '实验短片', '竖版'].map(f => `<button data-f="${f}" class="${homeFilter === f ? 'active' : ''}">${f}</button>`).join('')}</div>
        <input class="search" id="homeSearch" placeholder="搜索作品或项目" value="${esc(homeQuery)}">
        <div class="viewtoggle"><button data-group="work" class="${groupMode === 'work' ? 'active' : ''}">按作品</button><button data-group="project" class="${groupMode === 'project' ? 'active' : ''}">按项目</button></div>
      </div>
      <div class="cards" id="cards">${groupMode === 'work' ? workCards() : projectCards()}</div>`;
  main.innerHTML = `<div class="wrap">
    <div class="hero">
      <h1>审片台</h1>
      <div class="sub">打开项目看片、在画面上写意见、批准交付；创作与修改由智能体通过 MCP 完成</div>
    </div>
    ${homeMode === 'projects' ? `<div class="composer">
      <textarea id="briefBox" placeholder="把需求交给你的智能体；这里只生成一段提示词，不创作内容。"></textarea>
      <div class="composer-bar">
        <span class="chip primary">✦ Agent 模式</span><span class="spacer"></span>
        <span class="chip">CodeVideo MCP</span>
        <button class="send" id="sendBrief" title="复制任务提示词">↑</button>
      </div>
    </div>` : ''}
    ${body}
  </div>`;

  main.querySelectorAll('.cats button').forEach(b => b.onclick = () => { homeFilter = b.dataset.f; renderHome(); });
  const hs = $('#homeSearch');
  if (hs) hs.oninput = () => {
    homeQuery = hs.value;
    $('#cards').innerHTML = projectCards();
    $('#cards').querySelectorAll('.pcard').forEach(c => c.onclick = () => { current = c.dataset.id; tab = 'overview'; loadAll(); });
  };
  main.querySelectorAll('[data-group]').forEach(b => b.onclick = () => { groupMode = b.dataset.group; renderHome(); });
  main.querySelectorAll('.pcard[data-work]').forEach(c => c.onclick = () => { workViewId = c.dataset.work; renderWorkView(); });
  main.querySelectorAll('[data-fsearch]').forEach(inp => inp.oninput = () => {
    if (inp.dataset.fsearch === 'skill') skillQuery = inp.value; else libQuery = inp.value;
    refreshResults();
  });
  main.querySelectorAll('.pcard[data-id]').forEach(c => c.onclick = () => { current = c.dataset.id; tab = 'overview'; loadAll(); });
  main.querySelectorAll('.quick .chip').forEach(c => c.onclick = () => { $('#briefBox').value = c.dataset.q; $('#briefBox').focus(); });
  main.querySelectorAll('.tool').forEach(c => c.onclick = () => { copy(c.dataset.p); toast('已复制提示词到剪贴板'); });
  const send = $('#sendBrief');
  if (send) send.onclick = () => {
    const text = $('#briefBox').value.trim();
    if (!text) { toast('先写一句你的创作需求'); return; }
    const prompt = `请用 CodeVideo MCP 完成这个视频任务：\n${text}\n\n流程：project(create) → plan(storyboard) → scene(build) → preview(stills) → render(start) → qa(report) → director(review) → 工作台人工批准 → deliver(export)。`;
    copy(prompt);
    toast('任务提示词已复制，粘贴给你的智能体即可');
  };
}

/* ---------- detail ---------- */
function renderShell(d) {
  const stage = d.project.stage;
  const cls = stage === 'delivered' ? 'ok' : stage === 'qa' || stage === 'rendering' ? 'warn' : '';
  const qa = d.qa || {};
  main.innerHTML = `
    <div class="wrap">
      <div class="head">
        <button class="back" id="homeBack">← 返回首页</button>
        <h1>${esc(d.project.title)}</h1>
        <span class="badge ${cls}">${esc(stage)}</span>
        <span class="badge">${esc(d.project.revision)}</span>
        ${d.work ? `<span class="badge ok">版本 v${d.project.versionNo || '?'} / ${d.work.versionCount}</span>` : ''}
        <span id="newRev"></span>
        <span class="badge ok">QA ${qa.score ?? '—'}</span>
        <span style="color:var(--dim);font-size:11px">${esc(d.project.id)}</span>
      </div>
      ${d.work ? `<div class="verline">作品 <b>${esc(d.work.title)}</b> · ${d.work.versions.map(v => `<button class="vjump ${v.projectId === d.project.id ? 'active' : ''}" data-goproj="${esc(v.projectId)}">v${v.no}${v.stage === 'delivered' ? ' ✓' : ''}</button>`).join('')}</div>` : ''}
      <div class="notice">这是人工审阅界面。机器只证明“没坏”；好不好看需要你亲眼看、亲耳听。导出必须点击下方批准。</div>
      <div class="tabs">
        ${['overview', 'plan', 'shots', 'timeline', 'live', 'spec', 'qa', 'director', 'history'].map(t => `<div class="tab ${tab === t ? 'active' : ''}" data-tab="${t}">${{ overview: '概览', plan: '创作计划', shots: '分镜', timeline: '时间轴', live: '实时预览', spec: '规格源码', qa: 'QA 与成片', director: '导演审阅', history: '决策记录' }[t]}</div>`).join('')}
      </div>
      <div id="pane"></div>
    </div>`;
  $('#homeBack').onclick = () => { current = null; renderHome(); };
  main.querySelectorAll('[data-goproj]').forEach(b => b.onclick = () => { current = b.dataset.goproj; tab = 'overview'; loadAll(); });
  main.querySelectorAll('.tab').forEach(el => el.onclick = () => { tab = el.dataset.tab; renderShell(d); renderPane(d); });
  renderPane(d);
}

function renderPane(d) {
  stopLive();
  lastDetail = d;
  const pane = $('#pane');
  if (tab === 'timeline') { renderTimelinePane(d, pane); return; }
  if (tab === 'live') { renderLivePane(d, pane); return; }
  if (tab === 'overview') {
    const s = d.spec;
    pane.innerHTML = `<div class="grid"><div>
      <div class="card"><h2>项目摘要</h2><div class="kv">
        <div class="k">需求</div><div>${esc(s.brief)}</div>
        <div class="k">画幅 / 时长</div><div>${esc(s.aspect)} · ${s.duration}s · ${s.fps}fps · ${esc(s.resolution)}</div>
        <div class="k">风格</div><div>${esc((s.styleIds || []).join(', ') || '未选')}</div>
        <div class="k">BPM / 音频</div><div>${s.bpm} · ${esc(s.audio?.type || 'bgm')}</div>
        <div class="k">镜头数</div><div>${(s.shotOrder || []).length}</div>
        <div class="k">场景模式</div><div>${esc(s.sceneMode || '未构建')}</div>
      </div></div>
      <div class="card"><h2>关键帧预览</h2>${d.stills?.length
        ? `<div class="stills">${d.stills.map(x => `<img src="/api/projects/${current}/file?path=${encodeURIComponent(x.path)}" alt="${esc(x.name)}">`).join('')}</div>`
        : `<img class="contact" src="/api/projects/${current}/file?path=renders/${d.project.revision}/contact.png" onerror="this.style.display='none'">`}</div>
    </div><div>
      <div class="card"><h2>预算</h2><pre>${esc(JSON.stringify({
        seconds: d.budget?.seconds, range: d.budget?.range, frames: d.budget?.frames,
        resolution: d.budget?.resolution, methods: d.budget?.methodCount,
        breakdown: d.budget?.breakdown, note: d.budget?.note
      }, null, 2))}</pre></div>
      <div class="card"><h2>最新 QA</h2><div class="row" style="margin-bottom:10px"><div class="score-big">${d.qa?.score ?? '—'}</div><span class="badge ${d.qa?.status === 'pass' ? 'ok' : 'warn'}">${esc(d.qa?.status || '暂无')}</span></div><pre>${esc(JSON.stringify(d.qa ? {
        blackFrames: d.qa.blackFrames?.length, freezeFrames: d.qa.freezeFrames?.length,
        lufs: d.qa.lufs, determinism: d.qa.determinism?.ok, notVerified: d.qa.notVerified
      } : { status: '暂无 QA 报告' }, null, 2))}</pre></div>
      <div class="card"><h2>批准导出</h2>
        ${d.director?.warning ? `<div class="notice" style="margin-bottom:10px">⚠ ${esc(d.director.warning.message)}。${esc(d.director.warning.verdict || '')}。你仍可自行决定，但请先看「导演审阅」。</div>` : ''}
        <div class="row"><button id="approve">批准当前版本</button><button id="refresh" class="ghost">刷新</button></div>
        <div id="approveOut" style="margin-top:10px;color:var(--muted);font-size:12px"></div>
      </div>
    </div></div>`;
    $('#refresh').onclick = loadAll;
    $('#approve').onclick = async () => {
      const r = await api(`/api/projects/${current}/approve`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: d.project.revision }) });
      $('#approveOut').innerHTML = `批准令牌：<code>${esc(r.approvalToken)}</code><br>把它交给你的智能体，用于 <code>deliver</code> 的 <code>export</code> 动作。`;
      copy(r.approvalToken);
      toast('批准令牌已复制');
    };
  } else if (tab === 'plan') {
    const p = d.plan;
    pane.innerHTML = `<div class="card"><h2>创作计划（由智能体制定）</h2>
      <div class="notice">计划在与智能体的对话中制定，并通过 MCP 写入项目；这里只读。想改动某个画面，请在「实时预览」里标注，或直接告诉智能体。</div>
      ${p ? `<div class="row"><span class="badge ${p.status === 'applied' ? 'ok' : 'warn'}">${esc(p.status)}</span><span class="badge">${esc(p.selected)}</span><span class="badge">${esc(p.workflowId)}</span></div>
        <div class="kv" style="margin-top:12px">
          <div class="k">意图</div><div>${esc(p.intent || '')}</div>
          <div class="k">benchmark</div><div>${esc(p.benchmark?.id || '')} · ${esc(p.clock || '')}</div>
          <div class="k">方法</div><div>${(p.methods || []).map(m => esc(m.id)).join(' → ')}</div>
          <div class="k">时长/画幅</div><div>${p.duration}s · ${esc(p.aspect)} · ${p.budget?.frames || 0} 帧</div>
        </div>
        <h2 style="margin-top:16px">候选结构</h2>
        ${(p.structures || []).map(s => `<div style="margin:8px 0;padding:10px;border:1px solid var(--line);border-radius:10px;${s.selected ? 'border-color:#3d7fd6;background:#1d2a3d' : ''}"><b>${esc(s.name)}</b> ${s.selected ? '<span class="pill ok">已选</span>' : ''}<br><span style="color:var(--muted)">${esc(s.logline)}</span></div>`).join('')}
        <h2 style="margin-top:16px">时间线与检查项</h2>
        <pre>${esc(JSON.stringify({ timeline: p.timeline, checks: p.checks, gates: p.gates }, null, 2))}</pre>`
        : '<div style="color:var(--muted)">智能体尚未制定计划。</div>'}
    </div>`;
  } else if (tab === 'shots') {
    const rows = (d.spec.shotOrder || []).map(id => {
      const x = d.spec.shots[id] || {};
      return `<tr><td>${esc(id)}</td><td>${x.start ?? ''}–${x.end ?? ''}</td><td>${esc(x.camera || '')}</td><td>${esc(x.text || '')}</td><td>${esc(x.caption || '')}</td></tr>`;
    }).join('');
    pane.innerHTML = `<div class="card"><h2>分镜（可由智能体用 spec.set / scene.patch 精修）</h2>
      <table><thead><tr><th>ID</th><th>时间</th><th>镜头</th><th>文字</th><th>字幕</th></tr></thead><tbody>${rows || '<tr><td colspan="5">尚未生成分镜</td></tr>'}</tbody></table></div>`;
  } else if (tab === 'spec') {
    pane.innerHTML = `<div class="card"><h2>spec.json — 唯一真源（只读，由智能体修改）</h2>
      <textarea class="spec" readonly>${esc(JSON.stringify(d.spec, null, 2))}</textarea></div>`;
  } else if (tab === 'qa') {
    const mp4 = d.artifacts.find(a => a.name === 'out.mp4');
    const review = d.review || {};
    pane.innerHTML = `<div class="grid"><div>
      <div class="card"><h2>成片</h2>${mp4 ? `<video controls src="/api/projects/${current}/file?path=renders/${d.project.revision}/out.mp4"></video>` : '<div style="color:var(--muted)">尚未渲染</div>'}</div>
      <div class="card"><h2>动态预览 · 480p / 12fps</h2>${review.preview ? `<video controls src="/api/projects/${current}/file?path=${encodeURIComponent(review.preview)}"></video>` : '<div style="color:var(--muted)">渲染后生成</div>'}</div>
      <div class="card"><h2>抽帧拼图</h2><img class="contact" src="/api/projects/${current}/file?path=renders/${d.project.revision}/contact.png" onerror="this.style.display='none'"></div>
    </div><div><div class="card"><h2>音频波形</h2>${review.waveform ? `<img class="wave" src="/api/projects/${current}/file?path=${encodeURIComponent(review.waveform)}">` : '<div style="color:var(--muted)">渲染后生成</div>'}${review.audio ? `<audio controls src="/api/projects/${current}/file?path=${encodeURIComponent(review.audio)}"></audio>` : ''}</div>
    <div class="card"><h2>QA 报告</h2><pre>${esc(JSON.stringify(d.qa || { status: '暂无' }, null, 2))}</pre></div>
    <div class="card"><h2>测试矩阵</h2><div class="notice">机器项已测；manual 项需人在真实设备/浏览器复核。</div><pre>${esc(JSON.stringify(d.qa?.matrix || { note: '调用 qa.matrix 生成测试矩阵' }, null, 2))}</pre></div>
    <div class="card"><h2>产物</h2>${d.artifacts.map(a => `<div><a href="/api/projects/${current}/file?path=renders/${d.project.revision}/${encodeURIComponent(a.name)}">${esc(a.name)}</a> · ${a.bytes} B</div>`).join('') || '<span style="color:var(--muted)">无</span>'}</div></div></div>`;
  } else if (tab === 'director') {
    const dr = d.director || { verdict: null, files: [] };
    const v = dr.verdict, axes = v?.axes || {}, findings = v?.findings || [];
    const img = name => `/api/projects/${current}/file?path=${encodeURIComponent(`reviews/${d.project.revision}/${name}`)}`;
    pane.innerHTML = `<div class="grid"><div>
      <div class="card"><h2>导演结论</h2>${v ? `<div class="row"><span class="badge ${v.ship ? 'ok' : 'warn'}">${esc(v.verdict || 'reviewed')}</span><span class="badge ${v.ship ? 'ok' : 'err'}">${v.ship ? '建议通过' : '建议再改一版'}</span></div>
        <p>一句话（仅从画面）：${esc(v.messageFromFrames || '未填写')}</p>
        <p>与 brief 对照：${esc(v.intendedMessage || '未填写')}</p>
        <p>最弱镜头：${esc(v.weakestShot || '未填写')}</p>` : '<div style="color:var(--muted)">尚未提交导演评审。先让智能体调用 director.review，再用 director.verdict 写回。</div>'}</div>
      <div class="card"><h2>九轴评分</h2><pre>${esc(Object.keys(axes).length ? JSON.stringify(axes, null, 2) : '暂无评分')}</pre></div>
      <div class="card"><h2>问题清单（按严重度）</h2>${findings.length ? findings.map(f => `<div style="margin-bottom:10px"><b>${esc(f.severity || '?')}</b> · ${esc(f.t ?? '')}s · ${esc(f.axis || '')} — ${esc(f.evidence || '')}<br><span style="color:var(--muted)">机制：${esc(f.mechanism || '')}</span><br><span style="color:#7fc7ff">改法：${esc(f.fix || '')}</span></div>`).join('') : '<span style="color:var(--muted)">暂无 findings</span>'}</div>
      <div class="card"><h2>品味档案</h2><pre>${esc(JSON.stringify(d.director?.taste || {}, null, 2))}</pre></div>
      <div class="card"><h2>修复卡（每轮最多 3 张）</h2>${d.director?.fixPlan?.cards?.length ? d.director.fixPlan.cards.map(c => `<div style="margin-bottom:10px"><b>${esc(c.id)} · ${esc(c.severity)}</b> · ${esc(c.shotId || '')} ${esc(c.scope?.start)}-${esc(c.scope?.end)}s<br>目标：${esc(c.observableTarget || '')}<br><span style="color:var(--muted)">不可改：${esc((c.mustNotChange || []).join('；'))}</span><br><span style="color:var(--warn)">捷径：${esc(c.shortcutsToAvoid || '')}</span></div>`).join('') : '<span style="color:var(--muted)">尚未生成 fix plan</span>'}</div>
    </div><div>
      <div class="card"><h2>静音钩子测试 · 0–3s</h2><img class="contact" src="${img('hook.jpg')}" onerror="this.style.display='none'"></div>
      <div class="card"><h2>分镜抽样</h2><img class="contact" src="${img('beats.jpg')}" onerror="this.style.display='none'"></div>
      <div class="card"><h2>手机可读性 · 360px</h2><img class="contact" src="${img('phone.jpg')}" onerror="this.style.display='none'"></div>
      <div class="card"><h2>证据文件</h2>${dr.files.map(f => `<div><a href="/api/projects/${current}/file?path=${encodeURIComponent(f.path)}">${esc(f.name)}</a></div>`).join('') || '<span style="color:var(--muted)">尚未生成证据包</span>'}</div>
      <div class="card"><h2>A/B 对比</h2>${(dr.comparisons || []).length ? dr.comparisons.map(c => `<div style="margin-bottom:12px"><b>${esc(c.a)} vs ${esc(c.b)}</b> · winner: ${esc(c.winner || '未定')}<br><img class="contact" src="/api/projects/${current}/file?path=${encodeURIComponent(`${c.dir}/side_hook.jpg`)}" onerror="this.style.display='none'"></div>`).join('') : '<span style="color:var(--muted)">尚无对比</span>'}</div>
    </div></div>`;
  } else {
    const lineage = d.work ? `<div class="card"><h2>作品版本 · ${esc(d.work.title)}</h2>
      ${d.work.versions.map(v => `<div class="vrow"><b>v${v.no}</b> ${esc(v.projectId)} · ${esc(v.stage)} · ${esc(v.revision)} · ${esc(v.note || '')} ${v.projectId === d.project.id ? '<span class="pill ok">当前</span>' : ''}</div>`).join('')}</div>` : '';
    pane.innerHTML = lineage + `<div class="card"><h2>决策记录</h2><pre id="hist">加载中…</pre></div>`;
    fetch(`/api/projects/${current}/file?path=history/decisions.md`).then(r => r.text()).then(t => { const el = $('#hist'); if (el) el.textContent = t; });
  }
}

/* ---------- live preview (browser renderAt, no server render) ---------- */
let livePlayer = null;

function stopLive() {
  if (livePlayer) {
    cancelAnimationFrame(livePlayer.raf);
    if (livePlayer.audio) { try { livePlayer.audio.pause(); } catch {} }
    livePlayer = null;
  }
}

function renderLivePane(d, pane) {
  stopLive();
  const spec = d.spec || {};
  const dur = Number(spec.duration || 15);
  const shots = spec.shotOrder || [];
  if (spec.sceneMode === 'pathtrace' || spec.renderer === 'pathtrace') {
    pane.innerHTML = `<div class="notice">路径追踪场景需要 WebGPU 逐帧收敛，不提供浏览器实时预览。用「时间轴」看结构，用「QA 与成片」看渲染结果。</div>`;
    return;
  }
  pane.innerHTML = `
    <div class="card">
      <h2>实时预览 <span class="badge">${esc(d.project.revision)}</span>
        <span style="color:var(--muted);font-size:12px;font-weight:400">浏览器直接调用场景的 renderAt(t)，不经服务端；拖动和播放都是即时的</span></h2>
      <div class="notice">这是预览，不是导出。画面与导出使用同一套 renderAt，正式成片以 render.start 为准。声音来自已渲染音轨或配乐预览，优先使用成片混音；配乐预览未做响度处理，音量与成片会有差异。'<br>开启「在画面上标注」后点击画面写点评；一帧可以写多条，处理前都能改或删。'</div>
      <div class="live-stage" id="liveStage"><iframe id="liveFrame" src="/api/projects/${current}/scene?v=${encodeURIComponent(d.project.revision)}" title="scene preview"></iframe>
        <div id="liveNotes"></div>
      </div>
      <div class="row" style="margin-top:8px">
        <button class="ghost" id="liveAudioBtn">声音：检测中…</button>
        <audio id="liveAudio" preload="auto"></audio>
        <span id="liveAudioInfo" style="color:var(--muted);font-size:11px"></span>
      </div>
      <div id="liveErr" style="color:#ff8a8a;font-size:12px;min-height:16px;margin-top:6px"></div>
      <div class="live-bar">
        <button id="livePlay">播放</button>
        <button class="ghost" id="liveStep">下一帧 +1/12</button>
        <div class="live-trackwrap"><div class="anndots" id="liveDots" style="display:none" title="点评分布：一个点代表一个时刻，数字是同一时刻的条数"></div>
          <input id="liveScrub" type="range" min="0" max="${dur}" step="0.01" value="0"></div>
        <span id="liveTime" class="live-time">0.00 / ${dur.toFixed(2)} s</span>
        <label style="font-size:12px;color:var(--muted)"><input type="checkbox" id="liveLoop" checked style="width:auto"> 循环</label>
      </div>
      <div class="notehead" id="liveNoteHead" style="display:none">点评 · 未处理的可以改或删，点条目或播放条上的圆点跳到该时刻</div>
      <div id="liveNotesList" class="audnotes" style="display:none"></div>
      <div class="row" style="margin-top:8px">
        <button class="ghost" id="liveAnnot">在画面上标注：关</button>
        <span id="liveAnnotHint" style="color:var(--muted);font-size:12px">开启后点击画面某处，写下这一时刻的意见</span>
      </div>
      <div class="live-shots">${shots.map(id => `<span class="pill" data-shot="${esc(id)}">${esc(id)}</span>`).join('')}</div>
      <div class="annmodal" id="annModal" style="display:none">
        <div class="annbox">
          <div class="annboxtop"><div><h3 id="annTitle">写点评</h3><div id="annMeta" class="annmeta"></div></div><button class="ghost annx" id="annClose">×</button></div>
          <div class="annscopes">
            <button data-scope="visual">▣ 仅画面</button>
            <button data-scope="both" class="active">◈ 画面 + 声音</button>
            <button data-scope="audio">♪ 仅声音</button>
          </div>
          <textarea id="annText" rows="3" placeholder="这一帧想改什么？写得越具体，智能体越好改。"></textarea>
          <div class="annbar"><span id="annHint" class="annhint"></span><button class="ghost" id="annCancel">取消</button><button class="primary" id="annSave">保存点评</button></div>
        </div>
      </div>
    </div>`;

  const frame = pane.querySelector('#liveFrame');
  const stage = pane.querySelector('#liveStage');
  const err = pane.querySelector('#liveErr');
  const scrub = pane.querySelector('#liveScrub');
  const time = pane.querySelector('#liveTime');
  const playBtn = pane.querySelector('#livePlay');
  const notesBox = pane.querySelector('#liveNotes');
  const dotsBox = pane.querySelector('#liveDots');
  const notesListBox = pane.querySelector('#liveNotesList');
  const noteHead = pane.querySelector('#liveNoteHead');
  const annotBtn = pane.querySelector('#liveAnnot');
  const modal = pane.querySelector('#annModal');
  const annTitle = pane.querySelector('#annTitle');
  const annMeta = pane.querySelector('#annMeta');
  const annText = pane.querySelector('#annText');
  const annHint = pane.querySelector('#annHint');
  const player = { t: 0, playing: false, raf: 0, last: 0, ready: false, annotMode: false };
  livePlayer = player;
  let notes = [];
  let editingId = null, draftScope = 'both', draftRegion = null, lastListKey = null;

  const audioEl = pane.querySelector('#liveAudio');
  const audioBtn = pane.querySelector('#liveAudioBtn');
  const audioInfo = pane.querySelector('#liveAudioInfo');
  player.audio = audioEl;
  let audioReady = false;
  api(`/api/projects/${current}/audio`).then(r => {
    if (!r.available) { audioBtn.textContent = '声音：无音轨'; audioInfo.textContent = r.label || ''; return; }
    audioEl.src = r.src; audioEl.loop = true; audioReady = true;
    audioBtn.textContent = '声音：开（点击静音）';
    audioInfo.textContent = r.label;
    audioBtn.onclick = () => {
      audioEl.muted = !audioEl.muted;
      audioBtn.textContent = audioEl.muted ? '声音：已静音（点击开启）' : '声音：开（点击静音）';
    };
  }).catch(e => { audioBtn.textContent = '声音：读取失败'; audioInfo.textContent = e.message; });

  const seekAudio = (t, force) => {
    if (!audioReady) return;
    try { if (force || Math.abs(audioEl.currentTime - t) > 0.3) audioEl.currentTime = Math.max(0, Math.min(t, audioEl.duration || t)); }
    catch {}
  };
  const clamp01 = v => Math.min(1, Math.max(0, v));
  const shotAt = t => shots.find(id => {
    const x = spec.shots?.[id] || {};
    return t >= Number(x.start ?? 0) && t < Number(x.end ?? dur);
  });
  const groupKey = a => Math.round(a.t * 10) / 10;
  function grouped() {
    const m = new Map();
    for (const a of notes) {
      const k = groupKey(a);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(a);
    }
    return m;
  }

  function openModal(note, t, region) {
    editingId = note ? note.id : null;
    draftScope = note ? (note.scope || 'both') : (draftScope || 'both');
    draftRegion = note ? note.region : (region || null);
    annTitle.textContent = note ? '修改点评' : '写点评';
    annMeta.textContent = `${(note ? note.t : t).toFixed(2)} s · ${draftRegion ? `画面 (${draftRegion.x.toFixed(2)}, ${draftRegion.y.toFixed(2)})` : '声音 / 全画面'}`;
    annText.value = note ? note.text : '';
    annHint.textContent = note ? '修改只作用于这条未处理的点评' : '一帧可以写多条；处理前都能改或删';
    modal.querySelectorAll('.annscopes button').forEach(b => b.classList.toggle('active', b.dataset.scope === draftScope));
    modal.style.display = 'flex';
    setTimeout(() => annText.focus(), 30);
  }
  function closeModal() { modal.style.display = 'none'; editingId = null; }
  async function refreshNotes() {
    const fresh = await api(`/api/projects/${current}/annotations`);
    notes = fresh.items || [];
    draw(player.t);
  }
  async function saveModal() {
    const text = annText.value.trim();
    if (!text) { annText.focus(); toast('点评不能为空'); return; }
    try {
      if (editingId) {
        await api(`/api/projects/${current}/annotations/${encodeURIComponent(editingId)}`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, scope: draftScope, region: draftScope === 'audio' ? null : draftRegion })
        });
        toast('点评已修改');
      } else {
        await api(`/api/projects/${current}/annotations`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ t: player.t, text, scope: draftScope, region: draftScope === 'audio' ? null : draftRegion })
        });
        toast(`点评已记录 @ ${player.t.toFixed(2)} s`);
      }
      closeModal();
      await refreshNotes();
    } catch (e) { toast(e.message); }
  }

  modal.querySelectorAll('.annscopes button').forEach(b => b.onclick = () => {
    draftScope = b.dataset.scope;
    modal.querySelectorAll('.annscopes button').forEach(x => x.classList.toggle('active', x === b));
  });
  pane.querySelector('#annClose').onclick = closeModal;
  pane.querySelector('#annCancel').onclick = closeModal;
  pane.querySelector('#annSave').onclick = saveModal;
  annText.onkeydown = ev => {
    if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') { ev.preventDefault(); saveModal(); }
    if (ev.key === 'Escape') closeModal();
  };
  modal.onclick = ev => { if (ev.target === modal) closeModal(); };

  const draw = t => {
    player.t = Math.min(dur, Math.max(0, t));
    scrub.value = player.t;
    time.textContent = `${player.t.toFixed(2)} / ${dur.toFixed(2)} s`;
    const shot = shotAt(player.t);
    pane.querySelectorAll('.live-shots .pill').forEach(el => el.classList.toggle('ok', el.dataset.shot === shot));
    const near = a => Math.abs(a.t - player.t) <= 0.6;

    notesBox.innerHTML = notes
      .filter(a => a.region && a.scope !== 'audio' && near(a))
      .map(a => `<div class="live-note" title="${esc(a.text)}" style="left:${a.region.x * 100}%;top:${a.region.y * 100}%"></div>`).join('');

    const key = notes.map(a => `${a.id}:${a.status}:${a.t}:${a.scope}:${a.text}`).join('|');
    if (key !== lastListKey) {
      lastListKey = key;
      const hasNotes = notes.length > 0;
      dotsBox.style.display = hasNotes ? '' : 'none';
      noteHead.style.display = hasNotes ? '' : 'none';
      notesListBox.style.display = hasNotes ? '' : 'none';
      const g = grouped();
      dotsBox.innerHTML = [...g.entries()].sort((x, y) => x[0] - y[0]).map(([k, list]) => {
        const icon = list.some(a => a.scope === 'audio') ? '♪' : '◈';
        const ratio = Math.max(0, Math.min(1, k / dur));
        return `<button class="anndot" data-t="${list[0].t}" style="left:calc(8px + (100% - 16px) * ${ratio.toFixed(6)})" title="${list[0].t.toFixed(2)}s · ${list.length} 条点评">${icon}${list.length > 1 ? `<span>${list.length}</span>` : ''}</button>`;
      }).join('') + '<div class="anndot-base"></div>';
      dotsBox.querySelectorAll('.anndot').forEach(el => el.onclick = () => {
        const t0 = Number(el.dataset.t);
        player.playing = false; playBtn.textContent = '播放';
        if (audioReady) audioEl.pause();
        draw(t0); seekAudio(t0, true);
      });
      dotsBox.querySelectorAll('.anndot').forEach(el => el.classList.toggle('near', Math.abs(Number(el.dataset.t) - player.t) <= 0.6));

      notesListBox.innerHTML = notes.length
        ? notes.slice().sort((a, b) => a.t - b.t).map(a => {
            const label = a.scope === 'audio' ? '声音' : a.scope === 'visual' ? '画面' : '画面+声音';
            const icon = a.scope === 'audio' ? '♪' : a.scope === 'visual' ? '▣' : '◈';
            const actions = a.status === 'open'
              ? `<span class="anote-actions"><button data-edit="${esc(a.id)}">改</button><button data-del="${esc(a.id)}">删</button></span>`
              : `<span class="pill">${esc(a.status)}</span>`;
            return `<div class="anote ${esc(a.status)}" data-id="${esc(a.id)}">
              <span class="anote-main" data-jump="${a.t}" title="跳到 ${a.t.toFixed(2)}s">${icon} <b>${a.t.toFixed(2)}s</b> · ${label} · ${esc(a.text)}</span>
              ${actions}</div>`;
          }).join('')
        : '';
    }
    notesListBox.querySelectorAll('.anote[data-id]').forEach(el => el.classList.toggle('near', near(notes.find(a => a.id === el.dataset.id) || { t: -99 })));
    try {
      const w = frame.contentWindow;
      if (!w || !w.renderAt) return;
      w.renderAt(player.t);
      err.textContent = '';
    } catch (e) { err.textContent = '预览错误：' + e.message; }
  };

  notesListBox.onclick = async ev => {
    const edit = ev.target.closest('[data-edit]');
    if (edit) {
      const note = notes.find(a => a.id === edit.dataset.edit);
      if (note) openModal(note, note.t, note.region);
      return;
    }
    const del = ev.target.closest('[data-del]');
    if (del) {
      const note = notes.find(a => a.id === del.dataset.del);
      if (!note) return;
      if (!confirm(`删除 ${note.t.toFixed(2)}s 的点评「${note.text}」？未处理的点评可以删除，已处理的不能。`)) return;
      try {
        await api(`/api/projects/${current}/annotations/${encodeURIComponent(note.id)}`, { method: 'DELETE' });
        toast('点评已删除'); await refreshNotes();
      } catch (e) { toast(e.message); }
      return;
    }
    const jump = ev.target.closest('[data-jump]');
    if (jump) {
      const t = Number(jump.dataset.jump);
      player.playing = false; playBtn.textContent = '播放';
      if (audioReady) audioEl.pause();
      draw(t); seekAudio(t, true);
    }
  };

  const fitCanvas = () => {
    try {
      const doc = frame.contentDocument;
      const c = doc && doc.querySelector('canvas');
      if (c) c.style.cssText = 'width:100%;height:100%;display:block;object-fit:contain';
      if (doc) doc.documentElement.style.cssText = 'width:100%;height:100%;overflow:hidden';
      if (doc && doc.body) doc.body.style.cssText = 'margin:0;width:100%;height:100%;overflow:hidden';
    } catch {}
  };
  frame.onload = () => { fitCanvas(); player.ready = true; draw(player.t); };

  stage.addEventListener('click', ev => {
    if (!player.annotMode) return;
    const box = stage.getBoundingClientRect();
    const pos = {
      x: Math.round(clamp01((ev.clientX - box.left) / box.width) * 1000) / 1000,
      y: Math.round(clamp01((ev.clientY - box.top) / box.height) * 1000) / 1000
    };
    openModal(null, player.t, pos);
  });
  annotBtn.onclick = () => {
    player.annotMode = !player.annotMode;
    annotBtn.textContent = `在画面上标注：${player.annotMode ? '开' : '关'}`;
    stage.classList.toggle('annotating', player.annotMode);
    frame.style.pointerEvents = player.annotMode ? 'none' : '';
  };

  const tick = now => {
    if (!livePlayer || livePlayer !== player) return;
    if (player.playing) {
      const dt = player.last ? (now - player.last) / 1000 : 0;
      let next = player.t + dt;
      if (next >= dur) {
        if (pane.querySelector('#liveLoop').checked) next = next % dur;
        else { next = dur; player.playing = false; playBtn.textContent = '播放'; if (audioReady) audioEl.pause(); }
      }
      draw(next);
      seekAudio(player.t, false);
    }
    player.last = now;
    player.raf = requestAnimationFrame(tick);
  };
  player.raf = requestAnimationFrame(tick);

  playBtn.onclick = () => {
    player.playing = !player.playing;
    if (player.playing && player.t >= dur) draw(0);
    player.last = 0;
    playBtn.textContent = player.playing ? '暂停' : '播放';
    if (player.playing) { seekAudio(player.t, true); if (audioReady) audioEl.play().catch(() => {}); }
    else if (audioReady) audioEl.pause();
  };
  scrub.oninput = () => {
    player.playing = false; playBtn.textContent = '播放';
    if (audioReady) audioEl.pause();
    const t = Number(scrub.value);
    draw(t); seekAudio(t, true);
  };
  const loopEl = pane.querySelector('#liveLoop');
  loopEl.onchange = () => { if (audioReady) audioEl.loop = loopEl.checked; };
  pane.querySelector('#liveStep').onclick = () => { player.playing = false; playBtn.textContent = '播放'; draw(player.t + 1 / 12); };

  api(`/api/projects/${current}/annotations`).then(r => { notes = r.items || []; draw(player.t); }).catch(() => {});
}

/* ---------- timeline (v0.7) ---------- */
function tlTrackPct(t, dur) { return dur > 0 ? Math.min(100, Math.max(0, (t / dur) * 100)) : 0; }

async function tlShowFrame(t) {
  const seq = ++tlFrameSeq;
  const img = $('#tlFrame');
  if (!img) return;
  try {
    const started = performance.now();
    const r = await api(`/api/projects/${current}/proxy`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ times: [t], longEdge: 320 }) });
    if (seq !== tlFrameSeq || !$('#tlFrame')) return;
    const f = r.frames[0];
    $('#tlFrame').src = `data:${f.mimeType};base64,${f.data}`;
    tlLastT = f.t;
    $('#tlFrameInfo').textContent = `t=${f.t.toFixed(2)}s · proxy ${r.width}×${r.height} · 服务端 ${r.ms} ms · 往返 ${Math.round(performance.now() - started)} ms`;
  } catch (e) {
    if ($('#tlFrameInfo')) $('#tlFrameInfo').textContent = '帧预览失败：' + e.message;
  }
}


async function renderTimelinePane(d, pane) {
  pane.innerHTML = '<div style="color:var(--muted)">读取时间轴…</div>';
  const [tl, vs, an] = await Promise.all([
    api(`/api/projects/${current}/timeline`),
    api(`/api/projects/${current}/versions`),
    api(`/api/projects/${current}/annotations`)
  ]);
  if (tab !== 'timeline' || !pane.isConnected) return;
  const shots = tl.shots;
  tlRevision = tl.revision;
  if (!tlSelected || !shots.some(s => s.id === tlSelected)) tlSelected = shots[0]?.id || null;
  const sel = shots.find(s => s.id === tlSelected);
  const idx = shots.findIndex(s => s.id === tlSelected);
  const pct = t => tlTrackPct(t, tl.duration);
  const restorable = vs.versions.filter(v => v.restorable);

  pane.innerHTML = `
    <div class="card">
      <h2>时间轴 <span class="badge">${esc(tl.revision)}</span> <span style="color:var(--muted);font-size:12px;font-weight:400">点击轨道看对应帧；标记为批注</span></h2>
      ${tl.problems.length ? `<div class="notice">时间轴问题：${tl.problems.map(esc).join('；')}</div>` : ''}
      ${tl.timingBoundToScene ? '<div class="notice">custom 场景的画面不读取 spec.shots 时间：这里改的是规格，画面要 scene.patch 才会跟随。</div>' : ''}
      <div class="tl-track" id="tlTrack">
        ${shots.map(s => `<div class="tl-shot ${s.id === tlSelected ? 'sel' : ''}" data-id="${esc(s.id)}" style="left:${pct(s.start)}%;width:${pct(s.end) - pct(s.start)}%"><span>${esc(s.id)} · ${s.duration}s</span></div>`).join('')}
        
        ${an.items.map(a => `<div class="tl-mark ${esc(a.status)} ${esc(a.scope || 'both')}" data-t="${a.t}" title="${esc(a.scope || 'both')} · ${esc(a.text)}" style="left:${pct(a.t)}%"></div>`).join('')}
        <div class="tl-playhead" id="tlHead" style="left:0%"></div>
      </div>
      <div class="tl-scale"><span>0s</span><span>${tl.duration}s</span></div>
    </div>
    <div class="tl-grid">
      <div class="card">
        <h2>帧预览（proxy，用于拖动和点选）</h2>
        <div class="tl-preview"><img id="tlFrame" alt="点击轨道查看帧"></div>
        <div id="tlFrameInfo" style="color:var(--muted);font-size:12px;margin-top:6px">点击轨道查看帧</div>
      </div>
      <div class="card tl-inspector">
        ${sel ? `
        <h2>镜头 ${esc(sel.id)} · ${sel.start}s–${sel.end}s</h2>
        <div class="kv">
          <div class="k">时长</div><div>${sel.duration}s</div>
          <div class="k">镜头运动</div><div>${esc(sel.camera)}</div>
          <div class="k">转场</div><div>${esc(sel.transition?.type || 'polygon')} · ${sel.transition?.duration ?? 0.18}</div>
          <div class="k">文字</div><div>${esc(sel.text)}</div>
          <div class="k">字幕</div><div>${esc(sel.caption || '—')}</div>
          <div class="k">文字位置</div><div>${sel.layout ? `${sel.layout.x}, ${sel.layout.y}` : '默认'}</div>
        </div>
        <div class="notice" style="margin-top:12px">只读。修改由智能体完成：你可以在「实时预览」里标注画面，或在下方写一条时间点意见。</div>`
        : '<div style="color:var(--muted)">尚未生成分镜。</div>'}
      </div>
    </div>
    <div class="card">
      <h2>批注（钉在时间点上；不产生新版本）</h2>
      <div class="row" style="margin-bottom:10px">
        <input id="anText" placeholder="${tlLastT == null ? '先点击轨道查看一帧' : '在 ' + tlLastT.toFixed(2) + ' s 写批注…'}" style="flex:1;min-width:320px" ${tlLastT == null ? 'disabled' : ''}>
        <button id="anAdd" ${tlLastT == null ? 'disabled' : ''}>在当前帧添加</button>
      </div>
      <table><thead><tr><th>时间</th><th>镜头</th><th>批注</th><th>版本</th><th>状态</th><th></th></tr></thead><tbody>
        ${an.items.map(a => `<tr data-t="${a.t}"><td>${a.t.toFixed(2)}s</td><td>${esc(a.shotId || '-')}</td><td>${esc(a.text)}${a.resolution ? `<div style="color:var(--muted);font-size:11px">→ ${esc(a.resolution)}</div>` : ''}</td><td>${esc(a.revision)}${a.stale ? ' <span class="pill warn">旧版本</span>' : ''}</td><td><span class="pill ''</td></tr>`).join('') || '<tr><td colspan="6">暂无批注。点击轨道看一帧，再写下意见。</td></tr>'}
      </tbody></table>
    </div>
    <div class="card">
      <h2>版本（每次改动都是快照；恢复 = 新版本，历史不删）</h2>
      <table><thead><tr><th>revision</th><th>时间</th><th>备注</th><th>文件</th><th>状态</th><th></th></tr></thead><tbody>
        ${vs.versions.slice().reverse().map(v => `<tr><td>${esc(v.revision)}${v.current ? ' <span class="pill ok">当前</span>' : ''}</td><td>${esc((v.capturedAt || '').slice(11, 19))}</td><td>${esc(v.note)}</td><td>${v.files}</td><td>${v.restorable ? '可恢复' : '<span style="color:#ff8a8a">不可恢复</span>'}</td><td>''</td></tr>`).join('') || '<tr><td colspan="6">暂无快照</td></tr>'}
      </tbody></table>
    </div>
    <div class="card">
      <h2>A/B 对比（任意两个可恢复版本）</h2>
      <div class="row">
        <select id="cmpA">${restorable.map(v => `<option value="${esc(v.revision)}" ${v.revision === restorable[Math.max(0, restorable.length - 2)]?.revision ? 'selected' : ''}>${esc(v.revision)}</option>`).join('')}</select>
        <span style="color:var(--muted)">vs</span>
        <select id="cmpB">${restorable.map(v => `<option value="${esc(v.revision)}" ${v.revision === restorable[restorable.length - 1]?.revision ? 'selected' : ''}>${esc(v.revision)}</option>`).join('')}</select>
        <button class="ghost" id="cmpGo">对比规格</button>
      </div>
      <div id="cmpOut" style="margin-top:12px"></div>
    </div>`;

  const track = pane.querySelector('#tlTrack');
  track.onclick = ev => {
    const r = track.getBoundingClientRect();
    const t = Math.min(tl.duration, Math.max(0, (ev.clientX - r.left) / r.width * tl.duration));
    const hit = shots.find(x => t >= x.start && t < x.end) || shots[shots.length - 1];
    tlFocusT = t;
    if (hit && hit.id !== tlSelected) { tlSelected = hit.id; renderTimelinePane(d, pane); return; }
    pane.querySelector('#tlHead').style.left = pct(t) + '%';
    tlShowFrame(t);
  };

  const focusT = tlFocusT ?? (sel ? (sel.start + sel.end) / 2 : 0);
  tlFocusT = null;
  pane.querySelector('#tlHead').style.left = pct(focusT) + '%';
  tlShowFrame(focusT);

  const addBtn = pane.querySelector('#anAdd');
  if (addBtn) addBtn.onclick = async () => {
    const text = pane.querySelector('#anText').value.trim();
    if (!text) { toast('批注不能为空'); return; }
    try {
      const r = await api(`/api/projects/${current}/annotations`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ t: tlLastT, text, author: 'reviewer' }) });
      if (r.ok === false) { toast(r.message); return; }
      toast(`批注已记录 @ ${r.annotation.t.toFixed(2)}s`);
      await renderTimelinePane(d, pane);
    } catch (e) { toast(e.message); }
  };
  pane.querySelectorAll('.tl-mark').forEach(m => m.onclick = ev => {
    ev.stopPropagation();
    tlFocusT = Number(m.dataset.t);
    tlShowFrame(tlFocusT);
  });


  pane.querySelector('#cmpGo').onclick = async () => {
    const a = pane.querySelector('#cmpA').value, b = pane.querySelector('#cmpB').value;
    const out = pane.querySelector('#cmpOut');
    if (a === b) { out.innerHTML = '<span style="color:var(--muted)">选两个不同的版本</span>'; return; }
    try {
      const c = await api(`/api/projects/${current}/compare?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`);
      const vid = (rev, src) => src ? `<div><div style="color:var(--muted);font-size:12px">${esc(rev)}</div><video controls src="/api/projects/${current}/file?path=${encodeURIComponent(src)}"></video></div>` : `<div style="color:var(--muted);font-size:12px">${esc(rev)} 未渲染</div>`;
      out.innerHTML = `
        <div class="grid" style="grid-template-columns:1fr 1fr">${vid(a, c.videos.a)}${vid(b, c.videos.b)}</div>
        <div style="margin:10px 0;color:var(--muted);font-size:12px">规格差异 ${c.changed} 项${c.changed > 80 ? '（仅显示前 80 项）' : ''}</div>
        <table><thead><tr><th>路径</th><th>${esc(a)}</th><th>${esc(b)}</th></tr></thead><tbody>
          ${c.changes.slice(0, 80).map(x => `<tr><td><code>${esc(x.path)}</code></td><td>${esc(JSON.stringify(x.from))}</td><td>${esc(JSON.stringify(x.to))}</td></tr>`).join('') || '<tr><td colspan="3">两个版本的规格相同</td></tr>'}
        </tbody></table>`;
    } catch (e) { out.innerHTML = `<span style="color:#ff8a8a">${esc(e.message)}</span>`; }
  };
}

// Live refresh: Agents write through the same API, so the open project can change
// under the reviewer. Re-render when it is safe; otherwise offer a manual refresh.
let lastSeenRevision = null;
async function pollRevision() {
  if (!current || !lastDetail) return;
  try {
    const r = await api(`/api/projects/${current}/revision`);
    if (r.revision === lastDetail.project.revision) { $('#newRev') && ($('#newRev').innerHTML = ''); return; }
    if (r.revision === lastSeenRevision && document.activeElement?.closest?.('#pane')) return;
    lastSeenRevision = r.revision;
    const pane = $('#pane');
    const editing = pane && document.activeElement && document.activeElement.closest('#pane') &&
      ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName);
    if (editing) {
      if ($('#newRev')) $('#newRev').innerHTML = `<button class="ghost" id="reloadRev">有新版本 ${esc(r.revision)} · 刷新</button>`;
      const b = $('#reloadRev'); if (b) b.onclick = loadAll;
      return;
    }
    await loadAll();
    toast(`已更新到 ${r.revision}`);
  } catch { /* transient; try again next tick */ }
}
setInterval(pollRevision, 3000);

async function loadAll() {
  await loadProjects();
  const d = await loadDetail();
  if (d) renderShell(d); else renderHome();
}

$('#homeBtn').onclick = () => { current = null; homeMode = 'projects'; renderHome(); };
document.querySelectorAll('.nav-item').forEach(n => n.onclick = () => {
  document.querySelectorAll('.nav-item').forEach(x => x.classList.remove('active'));
  n.classList.add('active');
  const nav = n.dataset.nav;
  homeMode = nav === 'skills' || nav === 'library' ? nav : 'projects';
  if (homeMode === 'projects') { current = null; tab = 'overview'; }
  renderHome();
});
api('/api/health').then(h => { $('#health').textContent = `workspace: ${h.workspace}`; });
Promise.all([
  loadWorks().catch(() => {}),
  loadSkills().catch(() => {}),
  loadLibrary().catch(() => {})
]).then(loadAll).catch(loadAll);

main.addEventListener('click', async ev => {
  const chip = ev.target.closest('[data-fdim]');
  if (chip) {
    const sel = chip.dataset.fgroup === 'skill' ? skillSel : libSel;
    sel[chip.dataset.fdim] = sel[chip.dataset.fdim] === chip.dataset.fv ? '' : chip.dataset.fv;
    refreshResults();
    return;
  }
  const clr = ev.target.closest('[data-fclear]');
  if (clr) {
    if (clr.dataset.fclear === 'skill') { skillSel = {}; skillQuery = ''; } else { libSel = {}; libQuery = ''; }
    renderHome();
    return;
  }
  const sb = ev.target.closest('.flag-skill');
  if (sb) {
    if (!confirm('标记下架这条技能？记录会保留，但不再推荐。')) return;
    try {
      await api(`/api/skills/${encodeURIComponent(sb.dataset.id)}/deprecate`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 'marked in workbench' })
      });
      toast('已标记下架'); await loadSkills(); renderHome();
    } catch (e) { toast('标记失败：' + e.message); }
    return;
  }
  const ab = ev.target.closest('.flag-asset');
  if (ab) {
    if (!confirm('标记下架这条素材？质量级会降为草稿。')) return;
    try {
      await api(`/api/library/${encodeURIComponent(ab.dataset.id)}/flag`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 'marked in workbench' })
      });
      toast('已标记下架'); await loadLibrary(); renderHome();
    } catch (e) { toast('标记失败：' + e.message); }
  }
});
setInterval(() => {
  loadWorks().catch(() => {});
  loadProjects().catch(() => {});
}, 8000);
