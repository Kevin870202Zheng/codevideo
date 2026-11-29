const $ = s => document.querySelector(s);
const main = $('#main');
let current = null, tab = 'overview', homeMode = 'projects', homeFilter = '全部', homeQuery = '';
let projectsCache = [];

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

async function loadDetail() {
  if (!current) return null;
  return api(`/api/projects/${current}/detail`);
}

/* ---------- home ---------- */
const TOOLS = [
  { n: 'project.create', d: '一句话立项：画幅、时长、BPM、风格与音频', p: '为我的品牌做一支 30 秒 16:9 产品发布片，深色影院感 + 金色数据视觉。' },
  { n: 'reference.extract', d: '从品牌官网抓配色、字体与主题色', p: '提取 https://www.mcmarkets.com/ 的视觉风格，生成 look/score 初稿。' },
  { n: 'scene.build', d: 'template 或 custom 模式生成确定性场景', p: '用 custom 模式写一个 renderAt(t) 场景，逐帧绘制产品界面。' },
  { n: 'score.set', d: '用和弦与段落写配乐，自动对齐 BPM', p: '给当前项目设置 108 BPM 的 cinematic 配乐，10 个段落逐步增强。' },
  { n: 'director.review', d: '独立导演：证据包 + 九轴评审', p: '对当前 revision 做一次独立导演审阅，输出 ship / one-more-pass。' },
  { n: 'qa.beauty', d: '亮度、对比、饱和度、节拍对齐自检', p: '跑一次审美自检，告诉我哪几项需要人工复核。' },
  { n: 'render.start', d: '本地 Chromium 逐帧 + FFmpeg 编码', p: '渲染当前项目为 1080p / 30fps，完成后做 QA。' },
  { n: 'deliver.export', d: '工作台人工批准后才可导出', p: '在工作台批准当前版本后导出 MP4 与 manifest。' }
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

function renderHome() {
  main.innerHTML = `<div class="wrap">
    <div class="hero">
      <h1>你好，今天想要创作什么？</h1>
      <div class="sub">用代码渲染确定性视频 · MCP 驱动 · 本地出片 · 人工批准交付</div>
      <div class="segment">
        <button data-mode="projects" class="${homeMode === 'projects' ? 'active' : ''}">项目</button>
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
    ` : `
      <div class="gallery-head">
        <div class="cats">${['全部', '品牌片', '产品讲解', '实验短片', '竖版'].map(f => `<button data-f="${f}" class="${homeFilter === f ? 'active' : ''}">${f}</button>`).join('')}</div>
        <input class="search" id="homeSearch" placeholder="搜索项目" value="${esc(homeQuery)}">
      </div>
      <div class="cards" id="cards">${projectCards()}</div>
    `}
  </div>`;

  main.querySelectorAll('.segment button').forEach(b => b.onclick = () => { homeMode = b.dataset.mode; renderHome(); });
  main.querySelectorAll('.cats button').forEach(b => b.onclick = () => { homeFilter = b.dataset.f; renderHome(); });
  const hs = $('#homeSearch');
  if (hs) hs.oninput = () => {
    homeQuery = hs.value;
    $('#cards').innerHTML = projectCards();
    $('#cards').querySelectorAll('.pcard').forEach(c => c.onclick = () => { current = c.dataset.id; tab = 'overview'; loadAll(); });
  };
  main.querySelectorAll('.pcard').forEach(c => c.onclick = () => { current = c.dataset.id; tab = 'overview'; loadAll(); });
  main.querySelectorAll('.quick .chip').forEach(c => c.onclick = () => { $('#briefBox').value = c.dataset.q; $('#briefBox').focus(); });
  main.querySelectorAll('.tool').forEach(c => c.onclick = () => { copy(c.dataset.p); toast('已复制提示词到剪贴板'); });
  const send = $('#sendBrief');
  if (send) send.onclick = () => {
    const text = $('#briefBox').value.trim();
    if (!text) { toast('先写一句你的创作需求'); return; }
    const prompt = `请用 CodeVideo MCP 完成这个视频任务：\n${text}\n\n流程：project.create → plan.storyboard → scene.build → preview.stills → render.start → qa.report → director.review → 工作台人工批准 → deliver.export。`;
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
        <span class="badge ok">QA ${qa.score ?? '—'}</span>
        <span style="color:var(--dim);font-size:11px">${esc(d.project.id)}</span>
      </div>
      <div class="notice">这是人工审阅界面。机器只证明“没坏”；好不好看需要你亲眼看、亲耳听。导出必须点击下方批准。</div>
      <div class="tabs">
        ${['overview', 'shots', 'spec', 'qa', 'director', 'history'].map(t => `<div class="tab ${tab === t ? 'active' : ''}" data-tab="${t}">${{ overview: '概览', shots: '分镜', spec: '规格源码', qa: 'QA 与成片', director: '导演审阅', history: '决策记录' }[t]}</div>`).join('')}
      </div>
      <div id="pane"></div>
    </div>`;
  $('#homeBack').onclick = () => { current = null; renderHome(); };
  main.querySelectorAll('.tab').forEach(el => el.onclick = () => { tab = el.dataset.tab; renderShell(d); renderPane(d); });
  renderPane(d);
}

function renderPane(d) {
  const pane = $('#pane');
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
      $('#approveOut').innerHTML = `批准令牌：<code>${esc(r.approvalToken)}</code><br>把它交给你的智能体，用于 <code>deliver.export</code>。`;
      copy(r.approvalToken);
      toast('批准令牌已复制');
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
        await api(`/api/projects/${current}/spec`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj) });
        $('#saveMsg').textContent = '已保存'; toast('规格已保存');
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
  homeMode = nav === 'tools' ? 'tools' : 'projects';
  current = null; renderHome();
});
$('#promoClose').onclick = () => { $('.promo').style.display = 'none'; $('#app').style.minHeight = '100vh'; };
api('/api/health').then(h => { $('#health').textContent = `workspace: ${h.workspace}`; });
loadStyles();
loadAll();
setInterval(loadProjects, 8000);
