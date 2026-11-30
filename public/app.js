const $ = s => document.querySelector(s);
const main = $('#main');
let current = null, tab = 'overview', homeMode = 'projects', homeFilter = '全部', homeQuery = '';
let lastDetail = null, tlSelected = null, tlFrameSeq = 0, tlRevision = null, tlFocusT = null, tlLastT = null;
const CAMERA_OPTIONS = [['static', '静止'], ['slow-push', '缓慢推进'], ['pull-back', '缓慢拉远'], ['pan-left', '左移'], ['pan-right', '右移']];
const TRANSITION_OPTIONS = [['polygon', '多边形擦除（默认）'], ['dip', '淡入背景色'], ['wipe-left', '左向擦除'], ['wipe-right', '右向擦除'], ['cut', '硬切（无转场）']];
let projectsCache = [], methodsCache = [], workflowsCache = [], materialsCache = [], assetsCache = [];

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
  const box = $('#projects');
  box.innerHTML = projects.length ? projects.map(p =>
    `<div class="item ${current === p.id ? 'active' : ''}" data-id="${p.id}">
       <div class="t">${esc(p.title)}</div>
       <div class="s">${esc(p.stage)} · ${esc(p.revision)}</div>
     </div>`).join('') : '<div class="s" style="padding:8px;color:var(--muted)">还没有项目</div>';
  box.querySelectorAll('.item').forEach(el => el.onclick = () => {
    current = el.dataset.id; tab = 'overview';
    document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
    loadAll();
  });
}

async function loadStyles() {
  const q = $('#styleQuery').value.trim();
  const r = await api('/api/styles?limit=30' + (q ? '&keyword=' + encodeURIComponent(q) : ''));
  $('#styles').innerHTML = r.items.map(s =>
    `<div class="item" data-id="${s.id}" title="${esc(s.fit || s.description || '')}">
       <div class="t">${s.id} · ${esc(s.name)}</div>
       <div class="s">${esc(s.series)} ${s.hasStill ? '· 有静帧' : ''} ${s.available ? '' : '· 空模板'}</div>
     </div>`).join('');
  $('#styles').querySelectorAll('.item').forEach(el => el.onclick = async () => {
    const s = await api('/api/styles?keyword=' + encodeURIComponent(el.dataset.id) + '&limit=5');
    const hit = s.items.find(x => x.id === el.dataset.id);
    if (hit) { copy(hit.id); el.querySelector('.s').textContent = '已复制风格 ID'; toast('已复制风格 ID：' + hit.id); }
  });
}

async function loadMethods() {
  const r = await api('/api/methods');
  methodsCache = r.methods || [];
}

async function loadWorkflows() {
  const r = await api('/api/workflows');
  workflowsCache = r.workflows || [];
}

async function loadMaterials() {
  const r = await api('/api/materials');
  materialsCache = r.materials || [];
}

async function loadAssets() {
  const r = await api('/api/assets');
  assetsCache = r.assets || [];
}

async function loadDetail() {
  if (!current) return null;
  return api(`/api/projects/${current}/detail`);
}

/* ---------- home ---------- */
const TOOLS = [
  { n: 'project · create', d: '一句话立项：画幅、时长、BPM、风格与音频', p: '为我的品牌做一支 30 秒 16:9 产品发布片，深色影院感 + 金色数据视觉。' },
  { n: 'reference · extract', d: '从品牌官网抓配色、字体与主题色', p: '提取 https://www.mcmarkets.com/ 的视觉风格，生成 look/score 初稿。' },
  { n: 'scene · build', d: 'template / custom / pathtrace 三种场景模式', p: '用 custom 模式写一个 renderAt(t) 场景，逐帧绘制产品界面。' },
  { n: 'pathtrace · configure', d: '离线路径追踪：spp、seed、去噪、材质', p: '把当前项目改成离线路径追踪渲染，48 spp、固定 seed、WebGPU OIDN；先给我小时级预算。' },
  { n: 'asset · add', d: '提供参考图 / HDRI / 模型 / 贴图，带来源与许可证', p: '把我给的这张 CC0 HDRI 注册为项目素材，源地址与作者照实记录，然后绑定到环境光。' },
  { n: 'score · set', d: '用和弦与段落写配乐，自动对齐 BPM', p: '给当前项目设置 108 BPM 的 cinematic 配乐，10 个段落逐步增强。' },
  { n: 'director · review', d: '独立导演：证据包 + 九轴评审', p: '对当前 revision 做一次独立导演审阅，输出 ship / one-more-pass。' },
  { n: 'qa · beauty', d: '亮度、对比、饱和度、节拍对齐自检', p: '跑一次审美自检，告诉我哪几项需要人工复核。' },
  { n: 'render · start', d: '本地 Chromium 逐帧 + FFmpeg 编码', p: '渲染当前项目为 1080p / 30fps，完成后做 QA。' },
  { n: 'deliver · export', d: '工作台人工批准后才可导出', p: '在工作台批准当前版本后导出 MP4 与 manifest。' }
];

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

function renderMaterials() {
  if (!materialsCache.length) return '<div class="empty" style="margin-top:30px">正在加载材质库…</div>';
  return `<div class="gallery-head"><div><h1 style="font-size:18px">程序化材质配方</h1><div class="sub">OpenPBR / MaterialX 子集 · 皮肤 / 织物 / 湿沥青 · 应用到当前项目后写入 spec.materials</div></div></div>
    <div class="cards">${materialsCache.map(m => `<div class="pcard" data-material="${m.id}">
      <div class="meta"><div class="ttl">${esc(m.name)} <span class="pill">${esc(m.category)}</span></div>
        <div style="font-size:12px;color:var(--muted);margin-top:6px">${esc(m.intent)}</div>
        <div style="font-size:11px;color:var(--dim);margin-top:8px">检查：${esc((m.checks || []).join('；'))}</div>
        <div class="line"><span>${esc(m.id)} · ${esc(m.model)}</span><button class="apply-material" data-id="${m.id}" style="margin-left:auto;padding:5px 10px;font-size:11px">应用</button></div>
      </div></div>`).join('')}</div>`;
}

function renderAssets() {
  if (!assetsCache.length) return '<div class="empty" style="margin-top:30px">还没有注册素材。让智能体调用 asset.add 上传参考图 / HDRI / 模型，并声明来源与许可证。</div>';
  const tier = a => a.usageRights?.tier || 'unknown';
  return `<div class="gallery-head"><div><h1 style="font-size:18px">参考与生产素材</h1><div class="sub">来源 / 许可证 / SHA-256 全程可审计 · 受限许可禁止绑定渲染</div></div></div>
    <div class="cards">${assetsCache.map(a => `<div class="pcard">
      <div class="meta"><div class="ttl">${esc(a.name)} <span class="pill">${esc(a.kind)}</span> <span class="pill" style="margin-left:4px">${esc(tier(a))}</span></div>
        <div style="font-size:12px;color:var(--muted);margin-top:6px">${esc(a.license)} · ${esc(a.author)}</div>
        <div style="font-size:11px;color:var(--dim);margin-top:8px">${esc(a.source)}</div>
        <div class="line"><span>${esc(a.id)} · ${a.bytes} B · ${esc(a.sha256.slice(0, 12))}</span><span style="margin-left:auto">${a.bound ? '已绑定 ' + esc(a.bound.target) : '未绑定'}</span></div>
      </div></div>`).join('')}</div>`;
}

function renderWorkflows() {
  if (!workflowsCache.length) return '<div class="empty" style="margin-top:30px">正在加载工作流…</div>';
  return `<div class="gallery-head"><div><h1 style="font-size:18px">可复用工作流</h1><div class="sub">按意图选择流程，智能体负责创意裁决，服务器负责机械步骤 · 人工闸门保持可编辑</div></div></div>
    <div class="cards">${workflowsCache.map(w => `<div class="pcard" data-workflow="${w.id}">
      <div class="meta"><div class="ttl">${esc(w.name)} <span class="pill ${w.published ? 'ok' : ''}">${w.published ? '已发布' : '内置'}</span></div>
        <div style="font-size:12px;color:var(--muted);margin-top:6px">${esc(w.description)}</div>
        <div style="font-size:11px;color:var(--dim);margin-top:8px">步骤：${(w.steps || []).map(s => esc(s.tool)).join(' → ')}</div>
        <div style="display:flex;gap:8px;margin-top:10px">
          <input class="wf-title" placeholder="片名" style="flex:1">
          <input class="wf-brief" placeholder="一句话 brief" style="flex:2">
          <button class="run-workflow" data-id="${w.id}" style="padding:6px 12px;font-size:12px">运行</button>
        </div>
      </div></div>`).join('')}</div>
    <div class="card" id="wfStatus" style="margin-top:16px;display:none"><h2>运行状态</h2><pre id="wfStatusText">等待中…</pre></div>`;
}

function renderMethods() {
  if (!methodsCache.length) return '<div class="empty" style="margin-top:30px">正在加载方法库…</div>';
  const cats = [...new Set(methodsCache.map(m => m.category))];
  return `<div class="gallery-head"><div><h1 style="font-size:18px">可复用创意方法</h1><div class="sub">每个方法都有输入、步骤、可测检查与性能预算 · 绑定到项目后由智能体调用</div></div>
    <div class="cats">${cats.map(c => `<button data-mcat="${c}">${c}</button>`).join('')}</div></div>
    <div class="cards">${methodsCache.map(m => `<div class="pcard" data-method="${m.id}" data-cat="${m.category}">
      <div class="meta"><div class="ttl">${esc(m.name)} <span class="pill">${esc(m.category)}</span></div>
        <div style="font-size:12px;color:var(--muted);margin-top:6px">${esc(m.intent)}</div>
        <div style="font-size:11px;color:var(--dim);margin-top:8px">检查：${esc((m.checks || []).join('；'))}</div>
        <div class="line"><span>${esc(m.id)}</span><button class="ghost apply-method" data-id="${m.id}" style="margin-left:auto;padding:5px 10px;font-size:11px">应用</button></div>
      </div></div>`).join('')}</div>`;
}

function renderHome() {
  main.innerHTML = `<div class="wrap">
    <div class="hero">
      <h1>你好，今天想要创作什么？</h1>
      <div class="sub">用代码渲染确定性视频 · MCP 驱动 · 本地出片 · 人工批准交付</div>
      <div class="segment">
        <button data-mode="projects" class="${homeMode === 'projects' ? 'active' : ''}">项目</button>
        <button data-mode="methods" class="${homeMode === 'methods' ? 'active' : ''}">方法</button>
        <button data-mode="materials" class="${homeMode === 'materials' ? 'active' : ''}">材质</button>
        <button data-mode="assets" class="${homeMode === 'assets' ? 'active' : ''}">素材</button>
        <button data-mode="workflows" class="${homeMode === 'workflows' ? 'active' : ''}">工作流</button>
        <button data-mode="tools" class="${homeMode === 'tools' ? 'active' : ''}">工具</button>
      </div>
    </div>
    <div class="composer">
      <textarea id="briefBox" placeholder="输入想法、brief，或粘贴一段产品资料……也可以直接把需求交给你的智能体，让它调用下面的 MCP 工具。"></textarea>
      <div class="composer-bar">
        <span class="chip primary">✦ Agent 模式</span>
        <span class="chip">⚙ 技能</span>
        <span class="chip">＋ 附件</span>
        <span class="spacer"></span>
        <span class="chip">CodeVideo MCP</span>
        <button class="send" id="sendBrief" title="复制任务提示词">↑</button>
      </div>
    </div>
    <div class="quick">
      ${['/ 创意视频复刻', '/ 产品发布片', '/ 多资产品牌介绍', '/ 纯代码短片', '/ 导演审阅'].map(t => `<span class="chip" data-q="${t.slice(2)}">${t}</span>`).join('')}
    </div>
    ${homeMode === 'tools' ? `
      <div class="gallery-head"><div><h1 style="font-size:18px">MCP 工具箱</h1><div class="sub">点卡片复制一段可直接交给智能体的提示词</div></div></div>
      <div class="toolgrid">${TOOLS.map(t => `<div class="tool" data-p="${esc(t.p)}"><div class="ti">✦</div><div class="tn">${esc(t.n)}</div><div class="td">${esc(t.d)}</div></div>`).join('')}</div>
    ` : homeMode === 'methods' ? renderMethods() : homeMode === 'materials' ? renderMaterials() : homeMode === 'assets' ? renderAssets() : homeMode === 'workflows' ? renderWorkflows() : `
      <div class="gallery-head">
        <div class="cats">${['全部', '品牌片', '产品讲解', '实验短片', '竖版'].map(f => `<button data-f="${f}" class="${homeFilter === f ? 'active' : ''}">${f}</button>`).join('')}</div>
        <input class="search" id="homeSearch" placeholder="搜索项目" value="${esc(homeQuery)}">
      </div>
      <div class="cards" id="cards">${projectCards()}</div>
    `}
  </div>`;

  main.querySelectorAll('.segment button').forEach(b => b.onclick = () => {
    homeMode = b.dataset.mode;
    if (homeMode !== 'methods' && homeMode !== 'materials' && homeMode !== 'assets' && homeMode !== 'workflows') current = null;
    renderHome();
  });
  main.querySelectorAll('.cats button').forEach(b => b.onclick = () => { homeFilter = b.dataset.f; renderHome(); });
  main.querySelectorAll('[data-mcat]').forEach(b => b.onclick = () => {
    const cat = b.dataset.mcat;
    main.querySelectorAll('.pcard[data-method]').forEach(c => { c.style.display = !cat || c.dataset.cat === cat ? '' : 'none'; });
  });
  main.querySelectorAll('.apply-method').forEach(b => b.onclick = async (e) => {
    e.stopPropagation();
    if (!current) { toast('先在侧栏选择项目，再应用方法'); return; }
    try {
      const r = await api(`/api/projects/${current}/methods/apply`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ methodId: b.dataset.id, options: {} })
      });
      toast(`已应用 ${r.method?.name || b.dataset.id} · ${r.revision}`);
      await loadMethods(); await loadAll();
    } catch (err) { toast('应用失败：' + err.message); }
  });
  main.querySelectorAll('.apply-material').forEach(b => b.onclick = async (e) => {
    e.stopPropagation();
    if (!current) { toast('先在侧栏选择项目，再应用材质'); return; }
    try {
      const r = await api(`/api/projects/${current}/materials/apply`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ materialId: b.dataset.id, options: {} })
      });
      toast(`已应用 ${r.material?.name || b.dataset.id} · ${r.revision}`);
      await loadAll();
    } catch (err) { toast('应用失败：' + err.message); }
  });
  main.querySelectorAll('.run-workflow').forEach(b => b.onclick = async () => {
    const card = b.closest('.pcard');
    const title = card.querySelector('.wf-title').value.trim() || b.dataset.id;
    const brief = card.querySelector('.wf-brief').value.trim() || title;
    const box = $('#wfStatus'); const text = $('#wfStatusText');
    if (box) box.style.display = '';
    if (text) text.textContent = '启动中…';
    try {
      const r = await api('/api/workflows/run', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workflowId: b.dataset.id, inputs: { title, brief, duration: 20, profile: { fps: 30, resolution: '720p' } } })
      });
      if (text) text.textContent = `jobId: ${r.job.jobId}\nprojectId: ${r.job.projectId}\nstatus: ${r.job.status}`;
      toast('工作流已启动：' + r.job.jobId);
      const poll = setInterval(async () => {
        try {
          const s = await api('/api/workflows/status?jobId=' + encodeURIComponent(r.job.jobId));
          if (text) text.textContent = JSON.stringify(s.job, null, 2);
          if (s.job.status === 'done' || s.job.status === 'failed' || s.job.status === 'waiting-human') clearInterval(poll);
        } catch { clearInterval(poll); }
      }, 2000);
    } catch (err) { toast('启动失败：' + err.message); if (text) text.textContent = err.message; }
  });
  const hs = $('#homeSearch');
  if (hs) hs.oninput = () => {
    homeQuery = hs.value;
    $('#cards').innerHTML = projectCards();
    $('#cards').querySelectorAll('.pcard').forEach(c => c.onclick = () => { current = c.dataset.id; tab = 'overview'; loadAll(); });
  };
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
        <span id="newRev"></span>
        <span class="badge ok">QA ${qa.score ?? '—'}</span>
        <span style="color:var(--dim);font-size:11px">${esc(d.project.id)}</span>
      </div>
      <div class="notice">这是人工审阅界面。机器只证明“没坏”；好不好看需要你亲眼看、亲耳听。导出必须点击下方批准。</div>
      <div class="tabs">
        ${['overview', 'plan', 'shots', 'timeline', 'live', 'spec', 'qa', 'director', 'history'].map(t => `<div class="tab ${tab === t ? 'active' : ''}" data-tab="${t}">${{ overview: '概览', plan: '创作计划', shots: '分镜', timeline: '时间轴', live: '实时预览', spec: '规格源码', qa: 'QA 与成片', director: '导演审阅', history: '决策记录' }[t]}</div>`).join('')}
      </div>
      <div id="pane"></div>
    </div>`;
  $('#homeBack').onclick = () => { current = null; renderHome(); };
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
    pane.innerHTML = `<div class="card"><h2>创作计划（brief → 方法序列 → 检查项）</h2>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:12px">
        <input id="planBrief" placeholder="输入或改写 brief，如：30 秒产品发布片，前三秒给出承诺…" value="${esc(d.spec?.brief || '')}" style="flex:1;min-width:320px">
        <button id="proposePlan" class="ghost">生成计划</button>
      </div>
      ${p ? `<div class="row"><span class="badge ${p.status === 'applied' ? 'ok' : 'warn'}">${esc(p.status)}</span><span class="badge">${esc(p.selected)}</span><span class="badge">${esc(p.workflowId)}</span></div>
        <div class="kv" style="margin-top:12px">
          <div class="k">意图</div><div>${esc(p.intent || '')}</div>
          <div class="k">benchmark</div><div>${esc(p.benchmark?.id || '')} · ${esc(p.clock || '')}</div>
          <div class="k">方法</div><div>${(p.methods || []).map(m => esc(m.id)).join(' → ')}</div>
          <div class="k">时长/画幅</div><div>${p.duration}s · ${esc(p.aspect)} · ${p.budget?.frames || 0} 帧</div>
        </div>
        <h2 style="margin-top:16px">三个候选结构</h2>
        ${(p.structures || []).map(s => `<div style="margin:8px 0;padding:10px;border:1px solid var(--line);border-radius:10px;${s.selected ? 'border-color:#3d7fd6;background:#1d2a3d' : ''}"><b>${esc(s.name)}</b> ${s.selected ? '<span class="pill ok">已选</span>' : ''}<br><span style="color:var(--muted)">${esc(s.logline)}</span></div>`).join('')}
        <h2 style="margin-top:16px">时间线与检查项</h2>
        <pre>${esc(JSON.stringify({ timeline: p.timeline, checks: p.checks, gates: p.gates }, null, 2))}</pre>
        <div class="row"><button id="approvePlan">批准计划并获取 token</button><span id="planToken" style="color:var(--muted);font-size:12px"></span></div>
        <div class="notice" style="margin-top:10px">批准后把 token 交给智能体，调用 <code>plan.apply(projectId, planId, approvalToken)</code>，再由工作流执行。</div>`
        : '<div style="color:var(--muted)">尚未生成计划。填一句 brief 后点「生成计划」。</div>'}
    </div>`;
    $('#proposePlan').onclick = async () => {
      const brief = $('#planBrief').value.trim();
      if (!brief) { toast('先写一句 brief'); return; }
      try {
        const r = await api('/api/plan/propose', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ projectId: current, brief, duration: d.spec?.duration || 30, aspect: d.spec?.aspect || '16:9', cta: d.spec?.cta || '' })
        });
        toast('计划已生成：' + r.plan.id);
        loadAll();
      } catch (e) { toast('生成失败：' + e.message); }
    };
    const ap = $('#approvePlan');
    if (ap) ap.onclick = async () => {
      try {
        const r = await api(`/api/projects/${current}/plan/approve`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ planId: p.id })
        });
        $('#planToken').innerHTML = `token: <code>${esc(r.approvalToken)}</code>`;
        copy(r.approvalToken);
        toast('计划批准令牌已复制');
      } catch (e) { toast('批准失败：' + e.message); }
    };
  } else if (tab === 'shots') {
    const rows = (d.spec.shotOrder || []).map(id => {
      const x = d.spec.shots[id] || {};
      return `<tr><td>${esc(id)}</td><td>${x.start ?? ''}–${x.end ?? ''}</td><td>${esc(x.camera || '')}</td><td>${esc(x.text || '')}</td><td>${esc(x.caption || '')}</td></tr>`;
    }).join('');
    pane.innerHTML = `<div class="card"><h2>分镜（可由智能体用 spec.set / scene.patch 精修）</h2>
      <table><thead><tr><th>ID</th><th>时间</th><th>镜头</th><th>文字</th><th>字幕</th></tr></thead><tbody>${rows || '<tr><td colspan="5">尚未生成分镜</td></tr>'}</tbody></table></div>`;
  } else if (tab === 'spec') {
    pane.innerHTML = `<div class="card"><h2>spec.json — 唯一真源</h2>
      <textarea class="spec" id="specEdit">${esc(JSON.stringify(d.spec, null, 2))}</textarea>
      <div class="row" style="margin-top:10px"><button id="saveSpec">保存规格</button><span id="saveMsg" style="color:var(--muted);font-size:12px"></span></div></div>`;
    $('#saveSpec').onclick = async () => {
      try {
        const obj = JSON.parse($('#specEdit').value);
        const r = await api(`/api/projects/${current}/spec`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expectedRevision: d.project.revision, spec: obj }) });
        if (r.ok === false) { $('#saveMsg').textContent = r.message; toast(r.message); return; }
        $('#saveMsg').textContent = '已保存为 ' + r.revision; toast('规格已保存：' + r.revision);
        loadAll();
      } catch (e) { $('#saveMsg').textContent = 'JSON 错误：' + e.message; }
    };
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
    pane.innerHTML = `<div class="card"><h2>决策记录</h2><pre id="hist">加载中…</pre></div>`;
    fetch(`/api/projects/${current}/file?path=history/decisions.md`).then(r => r.text()).then(t => { const el = $('#hist'); if (el) el.textContent = t; });
  }
}

/* ---------- live preview (browser renderAt, no server render) ---------- */
let livePlayer = null;

function stopLive() {
  if (livePlayer) { cancelAnimationFrame(livePlayer.raf); livePlayer = null; }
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
  const editable = spec.sceneMode !== 'custom';
  pane.innerHTML = `
    <div class="card">
      <h2>实时预览 <span class="badge">${esc(d.project.revision)}</span>
        <span style="color:var(--muted);font-size:12px;font-weight:400">浏览器直接调用场景的 renderAt(t)，不经服务端；拖动和播放都是即时的</span></h2>
      <div class="notice">这是预览，不是导出。无声（音频只在渲染时合成）；画面与导出使用同一套 renderAt，但正式成片以 render.start 为准。${editable ? '<br>拖动：<b style="color:#ffd166">黄</b> 文字位置 · <b style="color:#7fd1ff">蓝</b> 形状中心 · <b style="color:#7fe3a0">绿</b> 字幕位置。' : '自定义场景的位置由场景代码决定，这里只能看。'}</div>
      <div class="live-stage" id="liveStage"><iframe id="liveFrame" src="/api/projects/${current}/scene?v=${encodeURIComponent(d.project.revision)}" title="scene preview"></iframe>
        <div class="live-handle" id="liveHandle" style="display:none"><span></span></div>
        <div class="live-handle shape" id="liveShape" style="display:none"><span>形状</span></div>
        <div class="live-handle cap" id="liveCap" style="display:none"><span>字幕</span></div>
        <div id="liveNotes"></div>
      </div>
      <div id="liveErr" style="color:#ff8a8a;font-size:12px;min-height:16px;margin-top:6px"></div>
      <div class="live-bar">
        <button id="livePlay">播放</button>
        <button class="ghost" id="liveStep">下一帧 +1/12</button>
        <input id="liveScrub" type="range" min="0" max="${dur}" step="0.01" value="0">
        <span id="liveTime" class="live-time">0.00 / ${dur.toFixed(2)} s</span>
        <label style="font-size:12px;color:var(--muted)"><input type="checkbox" id="liveLoop" checked style="width:auto"> 循环</label>
      </div>
      <div class="row" style="margin-top:8px">
        <button class="ghost" id="liveAnnot">在画面上标注：关</button>
        <span id="liveAnnotHint" style="color:var(--muted);font-size:12px">开启后点击画面某处，写下这一时刻这一位置的意见</span>
      </div>
      <div class="live-shots">${shots.map(id => `<span class="pill" data-shot="${esc(id)}">${esc(id)}</span>`).join('')}</div>
    </div>`;

  const frame = pane.querySelector('#liveFrame');
  const stage = pane.querySelector('#liveStage');
  const err = pane.querySelector('#liveErr');
  const scrub = pane.querySelector('#liveScrub');
  const time = pane.querySelector('#liveTime');
  const playBtn = pane.querySelector('#livePlay');
  const hText = pane.querySelector('#liveHandle');
  const hShape = pane.querySelector('#liveShape');
  const hCap = pane.querySelector('#liveCap');
  const notesBox = pane.querySelector('#liveNotes');
  const annotBtn = pane.querySelector('#liveAnnot');
  const player = { t: 0, playing: false, raf: 0, last: 0, ready: false, annotMode: false };
  livePlayer = player;
  let notes = [];
  api(`/api/projects/${current}/annotations`).then(r => { notes = r.items || []; draw(player.t); }).catch(() => {});

  const shotAt = t => shots.find(id => {
    const x = spec.shots?.[id] || {};
    return t >= Number(x.start ?? 0) && t < Number(x.end ?? dur);
  });
  const pct = (el, pos) => { el.style.left = (pos.x * 100) + '%'; el.style.top = (pos.y * 100) + '%'; };
  const snapX = x => (Math.abs(x - 0.5) < 0.01 ? 0.5 : x);
  const snapY = y => (Math.abs(y - 0.47) < 0.01 ? 0.47 : Math.abs(y - 0.5) < 0.01 ? 0.5 : y);
  const clamp01 = v => Math.min(1, Math.max(0, v));

  const draw = t => {
    player.t = Math.min(dur, Math.max(0, t));
    scrub.value = player.t;
    time.textContent = `${player.t.toFixed(2)} / ${dur.toFixed(2)} s`;
    const shot = shotAt(player.t);
    pane.querySelectorAll('.live-shots .pill').forEach(el => el.classList.toggle('ok', el.dataset.shot === shot));
    if (editable && shot) {
      const L = spec.shots[shot]?.layout || { x: 0.5, y: 0.47 };
      hText.style.display = 'block'; pct(hText, L); hText.dataset.shot = shot; hText.querySelector('span').textContent = shot;
      const Sh = spec.shots[shot]?.shape || { x: 0.5, y: 0.47 };
      hShape.style.display = 'block'; pct(hShape, Sh); hShape.dataset.shot = shot;
    } else {
      hText.style.display = 'none'; hShape.style.display = 'none';
    }
    const cue = (spec.captions || []).find(c => player.t >= c.t0 && player.t < c.t1);
    if (editable && cue) {
      const A = spec.captionStyle?.anchor || (spec.captionStyle?.position === 'top' ? { x: 0.5, y: 0.08 } : { x: 0.5, y: 0.9 });
      hCap.style.display = 'block'; pct(hCap, A);
    } else {
      hCap.style.display = 'none';
    }
    notesBox.innerHTML = notes
      .filter(a => a.region && Math.abs(a.t - player.t) <= 0.6)
      .map(a => `<div class="live-note" title="${esc(a.text)}" style="left:${a.region.x * 100}%;top:${a.region.y * 100}%"></div>`).join('');
    try {
      const w = frame.contentWindow;
      if (!w || !w.renderAt) return;
      w.renderAt(player.t);
      err.textContent = '';
    } catch (e) {
      err.textContent = '预览错误：' + e.message;
    }
  };

  const fitCanvas = () => {
    try {
      const doc = frame.contentDocument;
      const c = doc && doc.querySelector('canvas');
      if (c) c.style.cssText = 'width:100%;height:100%;display:block;object-fit:contain';
      if (doc) doc.documentElement.style.cssText = 'width:100%;height:100%;overflow:hidden';
      if (doc && doc.body) doc.body.style.cssText = 'margin:0;width:100%;height:100%;overflow:hidden';
    } catch { /* same origin, never cross-origin here */ }
  };

  frame.onload = () => {
    fitCanvas();
    player.ready = true;
    draw(player.t);
  };

  // One drag helper for every handle: move with the pointer, commit once on release.
  const drag = (el, snap, commit) => {
    el.onpointerdown = ev => {
      ev.preventDefault();
      el.setPointerCapture(ev.pointerId);
      const box = stage.getBoundingClientRect();
      let pos = null;
      el.classList.add('dragging');
      el.onpointermove = e => {
        pos = snap({ x: clamp01((e.clientX - box.left) / box.width), y: clamp01((e.clientY - box.top) / box.height) });
        pos = { x: Math.round(pos.x * 1000) / 1000, y: Math.round(pos.y * 1000) / 1000 };
        pct(el, pos);
      };
      el.onpointerup = async () => {
        el.onpointermove = null;
        el.onpointerup = null;
        el.classList.remove('dragging');
        if (!pos) return;
        try { await commit(pos, el); } catch (e) { toast(e.message); }
        await loadAll();
      };
    };
  };
  const timelineEdit = async (edit, note) => {
    const cur = await api(`/api/projects/${current}/timeline`);
    const r = await api(`/api/projects/${current}/timeline`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expectedRevision: cur.revision, edits: [edit], note }) });
    if (r.ok === false) toast(r.message); else toast(`${note} → ${r.revision}`);
  };
  if (editable) {
    drag(hText, p => ({ x: snapX(p.x), y: snapY(p.y) }), pos => timelineEdit({ shotId: hText.dataset.shot, layout: pos }, `文字位置 ${hText.dataset.shot}`));
    drag(hShape, p => ({ x: snapX(p.x), y: snapY(p.y) }), pos => timelineEdit({ shotId: hShape.dataset.shot, shape: pos }, `形状中心 ${hShape.dataset.shot}`));
    drag(hCap, p => ({ x: snapX(p.x), y: p.y }), async pos => {
      const cur = await api(`/api/projects/${current}/timeline`);
      const r = await api(`/api/projects/${current}/caption-style`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expectedRevision: cur.revision, anchor: pos }) });
      if (r.ok === false) toast(r.message); else toast(`字幕位置 → ${r.revision}`);
    });
  }

  stage.addEventListener('click', async ev => {
    if (!player.annotMode || ev.target.closest('.live-handle')) return;
    const box = stage.getBoundingClientRect();
    const pos = { x: Math.round(clamp01((ev.clientX - box.left) / box.width) * 1000) / 1000, y: Math.round(clamp01((ev.clientY - box.top) / box.height) * 1000) / 1000 };
    const text = window.prompt(`在 ${player.t.toFixed(2)} s、画面位置 (${pos.x.toFixed(2)}, ${pos.y.toFixed(2)}) 写下意见`, '');
    if (!text || !text.trim()) return;
    try {
      const r = await api(`/api/projects/${current}/annotations`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ t: player.t, text: text.trim(), region: pos }) });
      if (r.ok === false) toast(r.message); else toast(`批注已记录 @ ${r.annotation.t.toFixed(2)} s`);
      await loadAll();
    } catch (e) { toast(e.message); }
  });
  annotBtn.onclick = () => {
    player.annotMode = !player.annotMode;
    annotBtn.textContent = `在画面上标注：${player.annotMode ? '开' : '关'}`;
    stage.classList.toggle('annotating', player.annotMode);
    // Clicks inside an iframe never reach the parent; hand the pointer to the stage.
    frame.style.pointerEvents = player.annotMode ? 'none' : '';
  };

  const tick = now => {
    if (!livePlayer || livePlayer !== player) return;
    if (player.playing) {
      const dt = player.last ? (now - player.last) / 1000 : 0;
      let next = player.t + dt;
      if (next >= dur) {
        if (pane.querySelector('#liveLoop').checked) next = next % dur;
        else { next = dur; player.playing = false; playBtn.textContent = '播放'; }
      }
      draw(next);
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
  };
  scrub.oninput = () => { player.playing = false; playBtn.textContent = '播放'; draw(Number(scrub.value)); };
  pane.querySelector('#liveStep').onclick = () => { player.playing = false; playBtn.textContent = '播放'; draw(player.t + 1 / 12); };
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

async function tlCommit(body, okMsg) {
  try {
    const r = await api(`/api/projects/${current}/timeline`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expectedRevision: tlRevision, ...body }) });
    if (r.ok === false) { toast(r.message); return false; }
    toast(`${okMsg} → ${r.revision}`);
    return true;
  } catch (e) {
    toast(e.message);
    return false;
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
      <h2>时间轴 <span class="badge">${esc(tl.revision)}</span> <span style="color:var(--muted);font-size:12px;font-weight:400">点击轨道看对应帧；拖动镜头之间的黄色边界调整转场时间</span></h2>
      ${tl.problems.length ? `<div class="notice">时间轴问题：${tl.problems.map(esc).join('；')}</div>` : ''}
      ${tl.timingBoundToScene ? '<div class="notice">custom 场景的画面不读取 spec.shots 时间：这里改的是规格，画面要 scene.patch 才会跟随。</div>' : ''}
      <div class="tl-track" id="tlTrack">
        ${shots.map(s => `<div class="tl-shot ${s.id === tlSelected ? 'sel' : ''}" data-id="${esc(s.id)}" style="left:${pct(s.start)}%;width:${pct(s.end) - pct(s.start)}%"><span>${esc(s.id)} · ${s.duration}s</span></div>`).join('')}
        ${shots.slice(0, -1).map(s => `<div class="tl-handle" data-id="${esc(s.id)}" data-t="${s.end}" style="left:${pct(s.end)}%"></div>`).join('')}
        ${an.items.map(a => `<div class="tl-mark ${esc(a.status)}" data-t="${a.t}" title="${esc(a.text)}" style="left:${pct(a.t)}%"></div>`).join('')}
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
        <label>时长（秒）<input id="tlDur" type="number" step="0.1" min="0.2" value="${sel.duration}" ${idx === shots.length - 1 ? 'disabled' : ''}></label>
        ${idx === shots.length - 1 ? '<div style="color:var(--dim);font-size:11px">末镜头时长 = 总时长 − 前面的镜头；要改请调前面的镜头或规格时长。</div>' : ''}
        <label>镜头运动<select id="tlCam">${CAMERA_OPTIONS.map(([v, label]) => `<option value="${v}" ${sel.camera === v ? 'selected' : ''}>${label}</option>`).join('')}${CAMERA_OPTIONS.some(([v]) => v === sel.camera) ? '' : `<option value="static" selected>旧值「${esc(sel.camera)}」→ 静止</option>`}</select></label>
        <label>转场（出镜头时）<select id="tlTrans">${TRANSITION_OPTIONS.map(([v, label]) => `<option value="${v}" ${sel.transition?.type === v ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
        <label>转场长度（占本镜头的比例，0.02–0.6）<input id="tlTransDur" type="number" step="0.01" min="0.02" max="0.6" value="${sel.transition?.duration ?? 0.18}"></label>
        <label>文字<input id="tlText" value="${esc(sel.text)}"></label>
        <label>字幕<input id="tlCap" value="${esc(sel.caption)}"></label>
        <div class="row" style="margin-top:10px"><button id="tlApply">应用</button>
          <button class="ghost" id="tlUp" ${idx <= 0 ? 'disabled' : ''}>前移</button>
          <button class="ghost" id="tlDown" ${idx >= shots.length - 1 ? 'disabled' : ''}>后移</button>
          <span id="tlMsg" style="color:var(--muted);font-size:12px"></span></div>
        <div class="notice" style="margin-top:12px">改时长时，后面相邻的镜头整体平移；末镜头吸收余量。总长超过 ${tl.duration}s 会被拒绝，需要先改规格时长。</div>`
        : '<div style="color:var(--muted)">尚未生成分镜。先用 plan / scene 生成。</div>'}
      </div>
    </div>
    <div class="card">
      <h2>批注（钉在时间点上；不产生新版本）</h2>
      <div class="row" style="margin-bottom:10px">
        <input id="anText" placeholder="${tlLastT == null ? '先点击轨道查看一帧' : '在 ' + tlLastT.toFixed(2) + ' s 写批注…'}" style="flex:1;min-width:320px" ${tlLastT == null ? 'disabled' : ''}>
        <button id="anAdd" ${tlLastT == null ? 'disabled' : ''}>在当前帧添加</button>
      </div>
      <table><thead><tr><th>时间</th><th>镜头</th><th>批注</th><th>版本</th><th>状态</th><th></th></tr></thead><tbody>
        ${an.items.map(a => `<tr data-t="${a.t}"><td>${a.t.toFixed(2)}s</td><td>${esc(a.shotId || '-')}</td><td>${esc(a.text)}${a.resolution ? `<div style="color:var(--muted);font-size:11px">→ ${esc(a.resolution)}</div>` : ''}</td><td>${esc(a.revision)}${a.stale ? ' <span class="pill warn">旧版本</span>' : ''}</td><td><span class="pill ${a.status === 'open' ? 'warn' : 'ok'}">${esc(a.status)}</span></td><td>${a.status === 'open' ? `<button class="ghost an-resolve" data-id="${esc(a.id)}">解决</button> <button class="ghost an-wontfix" data-id="${esc(a.id)}">不做</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6">暂无批注。点击轨道看一帧，再写下意见。</td></tr>'}
      </tbody></table>
    </div>
    <div class="card">
      <h2>版本（每次改动都是快照；恢复 = 新版本，历史不删）</h2>
      <table><thead><tr><th>revision</th><th>时间</th><th>备注</th><th>文件</th><th>状态</th><th></th></tr></thead><tbody>
        ${vs.versions.slice().reverse().map(v => `<tr><td>${esc(v.revision)}${v.current ? ' <span class="pill ok">当前</span>' : ''}</td><td>${esc((v.capturedAt || '').slice(11, 19))}</td><td>${esc(v.note)}</td><td>${v.files}</td><td>${v.restorable ? '可恢复' : '<span style="color:#ff8a8a">不可恢复</span>'}</td><td>${v.current || !v.restorable ? '' : `<button class="ghost tl-restore" data-rev="${esc(v.revision)}">恢复为新版本</button>`}</td></tr>`).join('') || '<tr><td colspan="6">暂无快照</td></tr>'}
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
    if (ev.target.closest('.tl-handle')) return;
    const r = track.getBoundingClientRect();
    const t = Math.min(tl.duration, Math.max(0, (ev.clientX - r.left) / r.width * tl.duration));
    const hit = shots.find(x => t >= x.start && t < x.end) || shots[shots.length - 1];
    tlFocusT = t;
    if (hit && hit.id !== tlSelected) { tlSelected = hit.id; renderTimelinePane(d, pane); return; }
    pane.querySelector('#tlHead').style.left = pct(t) + '%';
    tlShowFrame(t);
  };
  track.querySelectorAll('.tl-handle').forEach(h => h.onpointerdown = ev => {
    ev.preventDefault(); ev.stopPropagation();
    h.setPointerCapture(ev.pointerId);
    const r = track.getBoundingClientRect();
    const i = shots.findIndex(s => s.id === h.dataset.id);
    const left = shots[i], right = shots[i + 1];
    const minT = left.start + 0.2, maxT = right.end - 0.2;
    const t0 = Number(h.dataset.t);
    let t = t0, lastSent = 0;
    const toT = x => Math.min(maxT, Math.max(minT, (x - r.left) / r.width * tl.duration));
    const block = id => track.querySelector(`.tl-shot[data-id="${id}"]`);
    const paint = () => {
      h.style.left = pct(t) + '%';
      const a = block(left.id), b = block(right.id);
      if (a) a.style.width = (pct(t) - pct(left.start)) + '%';
      if (b) { b.style.left = pct(t) + '%'; b.style.width = (pct(right.end) - pct(t)) + '%'; }
    };
    h.onpointermove = e => {
      t = toT(e.clientX);
      paint();
      if (Date.now() - lastSent > 180) { lastSent = Date.now(); tlShowFrame(Math.max(0, t - 0.01)); }
    };
    h.onpointerup = async () => {
      h.onpointermove = null; h.onpointerup = null;
      const snapped = Math.round(t * 1000) / 1000;
      if (Math.abs(snapped - t0) < 0.001) return;
      const ok = await tlCommit({ edits: [{ shotId: left.id, endAt: snapped }], note: `boundary ${left.id}|${right.id} -> ${snapped}s` }, `边界 ${snapped}s`);
      await loadAll();
      if (ok) tlShowFrame(Math.max(0, snapped - 0.01));
    };
  });

  const applyBtn = pane.querySelector('#tlApply');
  if (applyBtn) {
    applyBtn.onclick = async () => {
      const edit = {
        shotId: sel.id, text: pane.querySelector('#tlText').value, caption: pane.querySelector('#tlCap').value, camera: pane.querySelector('#tlCam').value,
        transition: { type: pane.querySelector('#tlTrans').value, duration: Number(pane.querySelector('#tlTransDur').value) }
      };
      const durEl = pane.querySelector('#tlDur');
      const dur = durEl && !durEl.disabled ? Number(durEl.value) : sel.duration;
      if (durEl && !durEl.disabled && Math.abs(dur - sel.duration) > 0.001) edit.duration = dur;
      const ok = await tlCommit({ edits: [edit], note: `edit ${sel.id}` }, `镜头 ${sel.id} 已更新`);
      if (!ok) { pane.querySelector('#tlMsg').textContent = '未写入（见提示）'; return; }
      await loadAll();
    };
    const move = async delta => {
      const ids = shots.map(s => s.id);
      const j = idx + delta;
      [ids[idx], ids[j]] = [ids[j], ids[idx]];
      if (await tlCommit({ order: ids, note: `reorder ${sel.id}` }, '顺序已调整')) await loadAll();
    };
    pane.querySelector('#tlUp').onclick = () => move(-1);
    pane.querySelector('#tlDown').onclick = () => move(1);
  }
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
  pane.querySelectorAll('.an-resolve, .an-wontfix').forEach(btn => btn.onclick = async () => {
    const wontfix = btn.classList.contains('an-wontfix');
    const resolution = wontfix ? '' : (window.prompt('怎么处理的？（可留空）', '') || '');
    try {
      await api(`/api/projects/${current}/annotations/${encodeURIComponent(btn.dataset.id)}/resolve`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: wontfix ? 'wontfix' : 'resolved', resolution }) });
      await renderTimelinePane(d, pane);
    } catch (e) { toast(e.message); }
  });
  pane.querySelectorAll('.tl-mark').forEach(m => m.onclick = ev => {
    ev.stopPropagation();
    tlFocusT = Number(m.dataset.t);
    tlShowFrame(tlFocusT);
  });

  pane.querySelectorAll('.tl-restore').forEach(btn => btn.onclick = async () => {
    const rev = btn.dataset.rev;
    if (!confirm(`把 ${rev} 恢复为新版本？当前版本会保留在历史里。`)) return;
    try {
      const r = await api(`/api/projects/${current}/restore`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: rev, expectedRevision: tlRevision }) });
      if (r.ok === false) { toast(r.message); return; }
      toast(`${rev} 已恢复为 ${r.revision}`);
      tlSelected = null;
      await loadAll();
    } catch (e) { toast(e.message); }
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

$('#styleQuery').addEventListener('input', () => { clearTimeout(window._st); window._st = setTimeout(loadStyles, 250); });
$('#homeBtn').onclick = () => { current = null; homeMode = 'projects'; renderHome(); };
document.querySelectorAll('.nav-item').forEach(n => n.onclick = () => {
  document.querySelectorAll('.nav-item').forEach(x => x.classList.remove('active'));
  n.classList.add('active');
  const nav = n.dataset.nav;
  if (nav === 'styles') { $('#styleQuery').focus(); return; }
  homeMode = nav === 'tools' ? 'tools' : nav === 'methods' ? 'methods' : nav === 'materials' ? 'materials' : nav === 'assets' ? 'assets' : nav === 'workflows' ? 'workflows' : 'projects';
  if (homeMode !== 'methods' && homeMode !== 'materials' && homeMode !== 'assets' && homeMode !== 'workflows') current = null;
  renderHome();
});
$('#promoClose').onclick = () => { $('.promo').style.display = 'none'; $('#app').style.minHeight = '100vh'; };
api('/api/health').then(h => { $('#health').textContent = `workspace: ${h.workspace}`; });
loadStyles();
loadMethods().then(loadAll).catch(loadAll);
loadWorkflows().catch(() => {});
loadMaterials().catch(() => {});
loadAssets().catch(() => {});
setInterval(loadProjects, 8000);
