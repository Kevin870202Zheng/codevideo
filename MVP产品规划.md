# 面向智能体的代码视频生成服务 — MVP 产品规划

> 版本：v0.1（2026-11-28）
> 定位一句话：**一个 MCP 优先的"代码视频生产后端"——智能体负责创意与写代码，本产品负责风格资产、确定性渲染、自动验收和版本化精修。**
> 配套阅读：`代码生成视频-调研综述.md`（尤其第 3、7、9 章）

---

## 0. 产品原则（决定后面所有设计）

| # | 原则 | 含义 |
|---|---|---|
| 1 | **模型无关** | 产品不绑定 Fable/Opus/DeepSeek。外部智能体写内容，我们提供可插拔的执行与质检层。 |
| 2 | **一切皆是文件** | 项目 = 一个文件夹：spec、scene 源码、素材、渲染产物、QA 报告、修订历史。天然可 git diff、可被任何 agent 读写。 |
| 3 | **帧是时间的纯函数** | `renderAt(t)` 契约；禁 `Math.random/Date.now/rAF/CSS animation`；带种子 PRNG。可跳帧、可并行、可复现。 |
| 4 | **风格是数据，不是提示词硬编码** | 一条风格 = `.md` 提示词 + 静帧 + 元数据；可检索、可组合、可换模型、可校验完整性。 |
| 5 | **先预览后渲染** | 任何昂贵渲染前必须产出静帧/低清 animatic；MCP 工具把预览图**直接作为图像内容返回**，让智能体能"看见"自己的作品。 |
| 6 | **智能体必须能自查** | 每次渲染返回结构化 QA（黑帧/冻结帧/安全区/LUFS/确定性复渲差异），形成"生成→看→改→再渲"的闭环。 |
| 7 | **人类只做品味判断** | 机器证明"没坏"，人类决定"好不好"。导出前必须有人类确认；工具不替人做审美决策。 |
| 8 | **结果紧凑** | MCP 返回结构化小对象 + 文件路径 + 缩略图，**绝不把整段视频/大帧 base64 塞进上下文**。 |

---

## 1. 用户与使用场景

### 1.1 目标用户

1. **智能体开发者 / 重度 Agent 用户**：已在用 Claude Code、DeepSeek Harness、Cursor、Codex 等，想把"做视频"变成一个可调用能力。
2. **内容运营 / 知识创作者**：不懂代码，但有自己的智能体；想做课程讲解、产品发布、数据可视化、短视频。
3. **企业市场团队**：需要批量、多尺寸、品牌一致的视频；要求可复现、可审计、可改一行重渲。

### 1.2 连接方式（"通过链接产品和智能体沟通"）

产品主体是 **MCP Server**，三种接入形态：

```jsonc
// ① 本地 stdio（MVP 默认，零部署）
{
  "mcpServers": {
    "codevideo": {
      "command": "npx",
      "args": ["-y", "@codevideo/mcp", "--workspace", "~/codevideo-workspace"]
    }
  }
}
```

```jsonc
// ② 远程 Streamable HTTP（团队/云渲染）
{ "mcpServers": { "codevideo": { "url": "https://api.example.com/mcp", "headers": { "Authorization": "Bearer ..." } } } }
```

```jsonc
// ③ 非 MCP 智能体：等价的 OpenAPI HTTP 桥
POST /v1/tools/project.create      // 与 MCP 工具同名同 schema
GET  /v1/resources/video://projects/{id}/spec
POST /v1/webhooks/job-done          // 长渲染完成回调
```

另提供 `codevideo` CLI（`codevideo init / render / qa / export`）供脚本与调试使用。**三种入口共用同一套工具实现**，只是传输层不同。

### 1.3 典型交互（用户视角）

> 用户对自己的智能体说："用 30 秒讲清楚热泵原理，中文，水墨风，横屏，配轻音乐。先给我看分镜和风格预览，别直接渲染。"
>
> 智能体调用本产品的 MCP：推荐风格 → 生成分镜 spec → 生成场景代码 → 返回 3 张关键帧预览图 → 用户确认 → 估算耗时/成本并再次确认 → 渲染 → 拿到 QA 报告 → 发现"第 12 秒文字出框" → 精修 → 重渲受影响片段 → 导出 MP4 + 9:16 版本。

用户全程不需要读代码、不需要开渲染软件，只需要**看图、点头、说哪里不对**。

---

## 2. 产品边界（MVP 做什么 / 不做什么）

### 2.1 MVP 做（P0）

- 2D 代码视频：HTML/CSS、SVG、Canvas 2D、GSAP、GLSL 后处理（扫描线/色差/颗粒）、Web Audio 合成音。
- 时长 4–120 秒，1080p/30fps 为主，支持 16:9 / 9:16 / 1:1。
- 风格库 40–60 种精选风格（从 341 种库中筛），含中文/中国风系列。
- 两种生成模式：**模板编译**（结构化 spec → 可靠代码）与 **智能体自写代码**（校验 + 渲染）。
- 完整流程：brief → 风格 → 分镜 → 场景 → 预览 → 渲染 → QA → 精修 → 导出。
- 版本化修订、局部重渲、QA 报告、确定性校验、离线 review 页、许可清单。
- MCP stdio + HTTP 桥 + CLI。

### 2.2 MVP 不做（P1/P2）

- Three.js/Blender 3D、路径追踪、角色动画（P1）。
- 视频/图像生成模型调用（用户自己接，我们不内置）（P2）。
- TTS 与口播克隆（P1，先允许外挂音频文件）。
- 多机分布式渲染、4K 批量投放（P1）。
- 从参考视频自动学风格（P2）。
- 团队协作/权限/计费系统（P2）。

**理由**：先证明"闭环 + 可精修"这个核心价值，再堆画质。画质上限在调研里已经很清楚，但 MVP 的差异化不在画质。

---

## 3. 核心抽象与数据模型

### 3.1 五个一等对象

| 对象 | 作用 | 关键字段 |
|---|---|---|
| **Project** | 一次视频生产的容器 | `id`, `title`, `profile`(aspect/fps/resolution), `stage`, `revision`, `workspacePath` |
| **Spec** | 内容与设计意图的可编辑结构化描述 | `brief`, `styleIds[]`, `bpm`, `duration`, `shots[]`, `audio`, `constraints`, `references[]` |
| **Scene** | 真正被渲染的程序（`renderAt(t)`） | `files[]`, `entry`, `semanticAnchors`(shotId/elementId), `validation` |
| **RenderJob** | 一次异步渲染 | `jobId`, `revision`, `range`, `status`, `progress`, `eta`, `artifacts` |
| **QAReport** | 机器验收结果 + 未验证清单 | `blackFrames[]`, `freezeFrames[]`, `safeZoneViolations[]`, `lufs`, `dBTP`, `determinism`, `notVerified[]` |

### 3.2 项目目录（一切皆是文件）

```
<workspace>/<projectId>/
├── project.json              # 元信息、阶段、当前 revision
├── spec.json                 # 结构化规格（唯一真源）
├── scene/
│   ├── index.html            # window.__ready + window.renderAt(t)
│   ├── styles.css
│   ├── main.js               # 带 data-shot / data-el 语义锚点
│   └── recipe.json           # 模板模式下由 spec 编译出的配方
├── assets/                   # 用户提供：logo、截图、字体、音频（本地、白名单）
├── renders/<rev>/
│   ├── frames/               # 帧缓存（可跨修订复用未变片段）
│   ├── contact.png           # 抽帧拼图
│   ├── out.mp4 / out.mov / out.gif
│   ├── qa.json
│   └── render.log
├── history/
│   ├── r001.json  r002.json  # 每次变更的 patch + 说明 + 操作者
│   └── decisions.md
└── review.html               # 自包含离线审阅页（视频 + 时间轴 + QA + 对比）
```

`revision` 是不可变的：任何修改都产生新 revision，旧产物保留。这是"改一行只影响一处"和"可回滚"的基础。

### 3.3 两种生成模式

| 模式 | 谁写代码 | 适用场景 | 优点 | 代价 |
|---|---|---|---|---|
| **template（默认）** | 我们的编译器按 `spec.json` + 风格配方生成 | 解说、发布片、图表、动态字体、数据故事 | 稳定、跨模型一致、改参数即改片、可复现 | 表达力受配方限制 |
| **custom（逃生舱）** | 外部智能体写 HTML/JS，通过 `scene.validate` 校验 | 特殊视觉、复杂交互 | 表达力无限 | 依赖模型水平，需确定性校验 |

**MVP 策略**：template 为主，custom 用于局部 patch（例如替换某镜头的一段 shader）。这样既稳定又不封闭。

---

## 4. 系统架构

```
┌──────────────────────────────────────────────────────────────┐
│  智能体（Claude Code / DeepSeek Harness / Cursor / 自定义）    │
│    ↑↓ MCP tools + resources + image content blocks           │
├──────────────────────────────────────────────────────────────┤
│  接口层   MCP Server (stdio) ─ HTTP Bridge ─ CLI             │
├──────────────────────────────────────────────────────────────┤
│  编排层   Project 状态机 · Revision/Diff · Job 调度 · 门禁审批 │
├──────────────────────────────────────────────────────────────┤
│  能力层   Style Library │ Spec Compiler │ Scene Validator     │
│           Renderer │ QA Engine │ Estimator │ Delivery          │
├──────────────────────────────────────────────────────────────┤
│  执行层   Headless Chromium(CDP) · FFmpeg · numpy/Web Audio   │
│           （可选）沙箱：无网络、资源限额、路径白名单             │
├──────────────────────────────────────────────────────────────┤
│  存储层   本地 workspace / 对象存储；帧缓存；history；许可清单   │
└──────────────────────────────────────────────────────────────┘
```

关键实现点：

- **渲染器**：本地 Playwright/Puppeteer 起 Chromium → CDP `Page.captureScreenshot({format:'jpeg', quality:90})` → 通过 stdin 管道喂给 `ffmpeg -f image2pipe -framerate 30 -i pipe:0 ...`。等待 `window.__ready`，再对每个 t 调用 `page.evaluate(t => renderAt(t))`。
- **帧缓存**：以 `hash(scene files + t + profile)` 为 key；精修后仅重渲变化帧/片段，再拼接。
- **异步 Job**：`render.start` 立即返回 jobId；`render.status` 查进度；避免 MCP 超时。长任务可配 webhook。
- **确定性校验**：同一 revision 随机抽 N 帧渲染两次，比较像素哈希；不一致则 QA 失败并提示智能体检查 `Math.random/rAF/Date.now`。

---

## 5. 接口设计

### 5.1 MCP Tools（P0 = MVP 必备）

| 工具 | 优先级 | 输入 | 输出 | 说明 |
|---|---|---|---|---|
| `project.create` | P0 | `{title, brief, aspect?, duration?, fps?, resolution?, styleIds?, outputFormats?}` | `{projectId, workspacePath, specPath, stage:"brief"}` | 创建项目文件夹与初始 spec |
| `project.get` | P0 | `{projectId, include?:["spec","qa","history"]}` | `{stage, revision, files, qaSummary, pendingApproval}` | 紧凑状态快照 |
| `project.fork` | P1 | `{projectId, name}` | `{projectId}` | A/B 对比分支 |
| `style.list` | P0 | `{category?, keyword?, withThumb?, limit?}` | `{total, items:[{id,name,category,tags,thumbPath?,license}]}` | 风格检索 |
| `style.read` | P0 | `{styleId}` | `{promptTemplate, keywords, recipe?, stillPath, license, upstream, notes}` | 完整风格详情 |
| `style.recommend` | P0 | `{brief, aspect, topK?}` | `{items:[{styleId, reason, confidence}]}` | 基于标签/场景/配色的检索式推荐（不调模型） |
| `plan.storyboard` | P0 | `{projectId, brief, reference?, variants?:3}` | `{shots:[{id,start,end,action,camera,text,emphasis}], bpm, threeAngles[], specPath}` | 结构化分镜 + 三种讲法；写回 spec |
| `spec.set` | P0 | `{projectId, path, value}` | `{revision, diff, previewStillPath}` | **精细调整入口**：改 `shots[2].camera.easing` 等字段 |
| `scene.build` | P0 | `{projectId, mode:"template"\|"custom", code?}` | `{files, validation:{ok,errors}, previewStills:[image]}` | 编译/校验场景代码（custom 模式接收智能体写的代码） |
| `scene.validate` | P0 | `{projectId}` | `{ok, errors:[{file,line,rule}], deterministic}` | 契约与确定性校验（可单独调用） |
| `scene.patch` | P0 | `{projectId, target:{shotId?\|elementId?\|file?}, op:"replace"\|"insert"\|"delete", content}` | `{revision, validation, previewStills:[image]}` | 语义化精修；只动指定镜头/元素 |
| `preview.stills` | P0 | `{projectId, times?:number[], contactSheet?:true, size?}` | `{images:[image blocks], paths:[], meta:[{t,shotId}]}` | **关键**：返回图像内容块，智能体可直接看图 |
| `render.estimate` | P0 | `{projectId, profile?}` | `{seconds, frames, breakdown:{setup,render,audio,encode}, range:[lo,hi], costHint}` | 耗时/成本预估；渲染前给用户看 |
| `render.start` | P0 | `{projectId, range?, profile?, requireApproval?:true}` | `{jobId, status:"queued", eta}` | 异步启动；支持只渲某时间区间 |
| `render.status` | P0 | `{jobId}` | `{status, progress, eta, logTail, artifacts?}` | 进度查询 |
| `qa.report` | P0 | `{projectId, revision}` | `{blackFrames[], freezeFrames[], safeZoneViolations[], lufs, dBTP, avSyncMs, determinism, notVerified[], score}` | 机器验收 + 未验证清单 |
| `qa.diff` | P1 | `{projectId, a, b}` | `{changedFrames, changedShots[], pixelDiffMedian, summary}` | 证明"只改了一处" |
| `deliver.export` | P0 | `{projectId, revision, formats:["mp4","gif"], aspects?, approvalToken}` | `{artifacts:[{path,format,aspect,bytes}], manifestPath}` | **需人工确认令牌**；多尺寸批量导出 |
| `deliver.manifest` | P0 | `{projectId, revision}` | `{styles:[{id,license,upstream}], fonts[], assets[], c2pa, generatedBy}` | 许可/溯源清单 |
| `feedback.note` | P1 | `{projectId, revision, note, author}` | `{savedTo:"history/decisions.md"}` | 记录人类反馈，作为后续修订依据 |

### 5.2 MCP Resources（按需读取大块上下文）

```
video://styles                             风格索引（id/名称/分类/tags）
video://styles/{styleId}                   单条风格完整提示词与配方
video://projects/{id}/spec                当前 spec.json
video://projects/{id}/qa/{revision}        QA 报告
video://projects/{id}/history             修订决策日志
```

### 5.3 MCP Prompts（给智能体的标准作业流程）

- `video://prompts/brief-to-spec`：把用户口语 brief 转成结构化 spec 的提示模板。
- `video://prompts/review-qa`：让智能体读 QA 报告 + 预览图，给出下一步修改建议的格式。
- `video://prompts/revision-notes`：精修时强制写"改了什么、为什么、预期影响哪些帧"。

> 这三个 prompt 是把调研里的"品味规则"固化下来的地方：先给对标 → 三种讲法 → BPM 卡点 → 连续性转场 → 无字幕可懂 → 产品演示给真素材 → 看图自检。

### 5.4 工具返回的硬约束

- 单个工具返回 **≤ 4 KB 文本 + ≤ 4 张缩略图**；多余内容放文件路径让智能体按需读。
- 所有工具返回 `nextTools` 建议，形成可引导的状态机（智能体不会"不知道下一步干嘛"）。
- 错误返回结构化 `{code, message, fix}`，例如 `DETERMINISM_FAIL` 附具体文件名与行号。

---

## 6. 完整工作流与状态机

| 阶段 | 触发工具 | 产物 | 门禁（自动/人工） | 失败处理 |
|---|---|---|---|---|
| 1. Brief | `project.create` | `spec.json` 草稿 | 自动：必填项校验（时长/比例/风格） | 返回缺失字段 |
| 2. 风格 | `style.recommend` → `style.read` | `spec.styleIds` | 自动：许可可用、风格与比例兼容 | 换候选风格 |
| 3. 分镜 | `plan.storyboard` | `shots[]`、`threeAngles[]` | **人工**：确认分镜与三种讲法 | 重新生成变体 |
| 4. 场景 | `scene.build` | `scene/*` + 关键帧预览 | 自动：契约校验 + 确定性校验 | 返回错误行号；custom 模式退回智能体修 |
| 5. 预览 | `preview.stills` | contact sheet、低清 animatic | **人工**：看预览再继续 | 回到 3/4 |
| 6. 估算 | `render.estimate` | 耗时/成本区间 | **人工**：确认后才允许渲染 | 降分辨率/缩时长 |
| 7. 渲染 | `render.start` → `status` | `renders/<rev>/out.mp4` | 自动：帧数一致、无 NaN 帧 | 自动重渲坏帧 ≤3 次，仍失败则报错 |
| 8. 验收 | `qa.report` | QA JSON + review 页 | 自动：黑帧=0、冻结帧=0、安全区=0、响度达标 | 生成"建议修改项"给智能体 |
| 9. 精修 | `spec.set` / `scene.patch` | 新 revision | 自动：仅重渲受影响区间 | `qa.diff` 验证改动范围 |
| 10. 交付 | `deliver.export` | 多格式多尺寸 + manifest | **人工**：approvalToken | — |

**状态机字段**：`stage ∈ {brief, styled, storyboarded, built, previewed, estimated, rendering, qa, revising, delivered}`；非法跃迁返回 `INVALID_TRANSITION` 并附 `nextTools`。

---

## 7. 迭代与精细化调整（产品核心差异点）

调研显示，代码视频相对扩散模型最大的优势就是"改一行重渲，其余不变"。MVP 必须把这变成可用的产品机制，而不只是一句口号。

### 7.1 三层调节粒度

| 粒度 | 工具 | 例子 | 代价 |
|---|---|---|---|
| **参数旋钮**（最轻） | `spec.set` | 改 BPM、配色、某镜头 easing、字幕位置、旁白音量 | 只重渲受影响镜头 |
| **语义锚点**（中） | `scene.patch(target:{shotId,elementId})` | "把第 3 镜的太阳从圆形改成从上一镜的圆长出来" | 局部重渲 |
| **源码级**（最重） | `scene.build(mode:"custom", code)` | 整段替换 shader 或物理模拟 | 全片重渲 |

场景代码必须带 `data-shot="s03"` / `data-el="sun"` 语义锚点——**这是精细化调整能成立的前提**，编译器生成代码时自动插入。

### 7.2 闭环回路

```
render → qa.report + preview.stills(图像块) → 智能体"看图" → 生成修订说明
      → spec.set / scene.patch → scene.validate → 局部重渲 → qa.diff → 人工确认
```

- `qa.report` 必须包含 `notVerified[]`（沿袭 Cat Garden 的做法）：例如"未做全片连续观看""未听完整音轨"。
- `qa.diff` 给出 `changedShots` 与像素中位差，让智能体自证"改动是局部的"。
- `feedback.note` 把人类品味反馈沉淀进 `history/decisions.md`，下次同项目继续时智能体可读。

### 7.3 人工确认的边界

- **必须人工**：分镜确认、渲染前成本确认、最终导出。
- **不必人工**：风格推荐、代码校验、坏帧重渲、QA 跑分。
- 确认方式：智能体在对话里展示摘要 + 预览图，用户说"可以"；或 MCP elicitation / review 页按钮生成 `approvalToken`。

---

## 8. QA 与验收体系

| 检查项 | 实现 | 通过标准 |
|---|---|---|
| 黑帧/全白帧 | 逐帧亮度扫描，比邻居暗 >50% 触发 | 片头淡入外 0 帧 |
| 冻结帧 | 帧差分，最长静止段 | ≤0.5 s |
| 文字安全区 | 每 0.05 s 探测 bbox 与 5% 安全框 | 0 越界 |
| 确定性 | 抽 N 帧双次渲染比哈希 | 不一致即失败 |
| 音画同步 | 事件时间线 vs 音频包络峰值 | 偏差 ≤2 帧 |
| 响度 | ffmpeg loudnorm / numpy | -14 LUFS（短视频）/ -16（说明片）；dBTP ≤ -1 |
| 素材完整性 | 文件存在 + 哈希比对 | 风格库 8 条空模板需显式标注 |
| 许可清单 | `deliver.manifest` | 每条风格/字体/素材有 license 与 upstream |
| **未验证清单** | 报告固定字段 | 必须显式列出（不可省略） |

**自动修坏帧**：发现 NaN/黑帧 → 定位到具体 t 与源文件 → 最多自动重渲 3 轮 → 仍失败则报错并给出修复建议（如"shader 里负数开幂"）。

---

## 9. 风格库与知识资产

### 9.1 数据格式（一条风格）

```jsonc
{
  "id": "Z1",
  "name": "水墨晕染",
  "category": "中国风",
  "tags": ["ink-wash", "留白", "竹林", "国风"],
  "scenes": ["科普", "片头", "文化"],
  "promptTemplate": "... {{topic}} ...",
  "recipe": {
    "palette": ["#f5f2ea", "#1a1a1a", "#b23a2b"],
    "fonts": ["Noto Serif CJK SC"],
    "techniques": ["Canvas fbm", "paper texture", "stroke-dashoffset"],
    "taboo": ["渐变霓虹", "粒子堆砌"]
  },
  "thumbnail": "assets/library/Z/Z1_.jpg",
  "license": "free-redistribute-no-resale",
  "upstream": "俯仰观照 / BV1bqx76wEUM",
  "detailTier": "one-line"   // detailed | medium | one-line
}
```

### 9.2 导入与治理

- 从 [XiaoyeCodes/code-animation-prompts](https://github.com/XiaoyeCodes/code-animation-prompts) 导入，**只读、不改原文**，附 upstream 与许可字段。
- 导入器做完整性校验：空文件、缺静帧、哈希漂移都写入 `import-report.json`；M 系列 8 条空模板显式标注为 `available:false`。
- **合规红线**：风格库约定"免费、可免费转发，禁止包装成课程/付费 skills 售卖"；L/V/X 系列保留 MIT 署名。产品可以卖渲染与工具，**不得把风格库本身作为付费 skill 转售**。
- MVP 精选 40–60 种：优先 A–G（带参考代码）、Z 中国风 15 种、H 版式 12 种、V/X 中的高完成度风格；O 系列 98 种作为 P1 扩展。

### 9.3 风格组合

`spec.styleIds` 支持多风格 + 转场规则；规则来自调研："下一个画面从上一个画面里长出来"——编译器把转场实现为形状变形/镜头延续，而不是淡入淡出。

---

## 10. 渲染与成本估算

### 10.1 Job 生命周期

```
queued → preparing → rendering(progress) → encoding → qa → done | failed | cancelled
```

- `render.start` 支持 `range:[start,end]` 与 `profile:{resolution,fps,crf}`。
- 用 `hash(files + t + profile)` 做帧缓存；精修后只渲变化帧。
- 超时保护：单帧 >30s 自动告警；总时长上限（MVP 120s）。

### 10.2 估算公式（来自 DSH 插件实践，MVP 直接采用）

```
perFrame = 0.22s（代码样片类）/ 0.10s（文字图形类）
render   = duration × fps × resolutionFactor × tempoFactor × perFrame
audio    = 无 0 / 口播 40+duration×1.2 / BGM 15 / 音效 10 / 口播+BGM 55+duration×1.2
total    = setup 35 + render + audio + encode
区间     = total × [0.8, 1.3]
```

`render.estimate` 返回区间 +  breakdown，让"要多久"在渲染前就透明。后续用真实渲染日志回归校准系数。

---

## 11. 安全与合规

- **代码沙箱**：headless Chromium 默认禁网；只允许本地白名单字体/素材；禁 `fetch`/外链脚本（custom 模式需显式声明）。
- **路径校验**：资源路由一律拒绝 `..`，避免路径穿越。
- **资源限额**：单项目时长 ≤120s、分辨率 ≤4K、帧数上限、渲染超时；防止 agent 误操作烧爆机器。
- **密钥隔离**：项目文件不写 API key；TTS/云渲染凭证走环境变量或服务端配置。
- **溯源**：产物带 C2PA 标记（Anthropic code execution 的做法）；`deliver.manifest` 记录生成模型、风格来源、许可。
- **确定性门禁**：`scene.validate` 拒绝非确定性写法，避免"同一 spec 两次出片不同"的信任问题。

---

## 12. 典型会话示例（Agent ↔ MCP 调用轨迹）

用户："做一个 30 秒中文科普短视频讲热泵原理，水墨风，横屏，配轻音乐。先给我看分镜和风格预览，别直接渲染。"

```jsonc
// 1. 创建
→ project.create({title:"热泵科普", brief:"...", aspect:"16:9", duration:30})
← {projectId:"p_8f21", stage:"brief", nextTools:["style.recommend"]}

// 2. 风格
→ style.recommend({brief:"...", aspect:"16:9", topK:5})
← {items:[{styleId:"Z1", reason:"水墨+留白适合原理讲解"}, {styleId:"A3", ...}]}
→ style.read({styleId:"Z1"})
← {promptTemplate:"...", recipe:{palette:[...]}, thumbnail:"...", license:"free-redistribute-no-resale"}

// 3. 分镜（人工门禁）
→ plan.storyboard({projectId:"p_8f21", brief:"...", variants:3})
← {shots:[{id:"s01",start:0,end:5,action:"..."}], bpm:96, threeAngles:[...]}
← "请确认分镜；确认后调用 scene.build"

// 用户："用第二种讲法，第三镜的圆变成太阳那个转场"

// 4. 生成场景 + 预览（图像块直接回给智能体）
→ spec.set({projectId, path:"narration.angle", value:1})
→ scene.build({projectId, mode:"template"})
← {validation:{ok:true}, previewStills:[<image>, <image>, <image>], paths:[...]}

// 5. 估算（人工门禁）
→ render.estimate({projectId})
← {seconds:410, range:[328,554], breakdown:{setup:35,render:340,audio:20,encode:15}}
← "预计 5~9 分钟，确认后渲染？"

// 用户："可以"

// 6. 异步渲染
→ render.start({projectId, requireApproval:true})
← {jobId:"j_31", status:"queued"}
→ render.status({jobId:"j_31"})
← {status:"done", artifacts:["renders/r003/out.mp4"]}

// 7. 验收：智能体"看见"问题
→ qa.report({projectId, revision:"r003"})
← {blackFrames:[], freezeFrames:[], safeZoneViolations:[{t:12.4,shotId:"s03",element:"caption"}], lufs:-13.8, notVerified:["未全片连续观看","未听完整音轨"]}
→ preview.stills({projectId, times:[12.4]})
← {images:[<image>], meta:[{t:12.4,shotId:"s03"}]}

// 8. 精修：只改一个字段，只重渲一镜
→ spec.set({projectId, path:"shots.s03.caption.safeInset", value:"8%"})
← {revision:"r004", diff:{path:"shots.s03.caption.safeInset", before:"5%", after:"8%"}}
→ render.start({projectId, range:[9,15]})
→ qa.diff({projectId, a:"r003", b:"r004"})
← {changedShots:["s03"], changedFrames:180, pixelDiffMedian:0}

// 9. 交付（人工确认）
→ deliver.export({projectId, revision:"r004", formats:["mp4"], aspects:["16:9","9:16"], approvalToken:"..."})
← {artifacts:[...], manifestPath:".../manifest.json"}
```

整个过程中，用户只说了三句话：初始需求、选讲法、确认渲染/导出。

---

## 13. 路线图与里程碑

| 阶段 | 周期 | 交付 | 验收 |
|---|---|---|---|
| **M0 骨架** | 1–2 周 | MCP server（stdio）、project 模型、风格导入器（40 种）、Playwright→FFmpeg 渲染管线、`preview.stills` | 一个 agent 能创建项目、出 3 张关键帧 |
| **M1 MVP** | 3–4 周 | 全部 P0 工具、template 编译器、spec.set / scene.patch、estimate、QA、revision/diff、review 页、HTTP 桥 | 用户用自己智能体完成一条 30 秒片并做 1 轮精修 |
| **M2 增强** | 3–4 周 | custom 模式完整支持、Three.js 风格、TTS 外挂、4K、多机渲染、qa.diff 精确化 | 3D 风格片可交付 |
| **M3 生态** | 持续 | 参考视频学风格、团队空间、云部署、风格贡献机制、批量投放 | 风格库扩展到 200+ |

**MVP 发布定义**：M0 + M1 完成，并至少有 3 个外部智能体（不同模型）跑通完整闭环。

---

## 14. 成功指标

| 指标 | MVP 目标 | 说明 |
|---|---|---|
| 首次预览时间（TTFP） | ≤3 分钟（15s/1080p） | 从 brief 到关键帧图 |
| 完成一条 30s 片的工具调用数 | ≤12 次 | 太多说明流程不够顺 |
| 人工确认次数 | 2–3 次 | 分镜、渲染、导出 |
| 一次通过率 | ≥60% | QA 无严重问题、无需精修 |
| 确定性通过率 | 100%（template 模式） | 双次渲染一致 |
| 坏帧率 | 0 黑帧 / 0 冻结帧 | 交付硬指标 |
| 精修往返时间 | ≤60 秒（局部重渲） | 体现"改一行"优势 |
| 单条成本 | ≤¥1–5（低成本模型 + 本地渲染） | 对标调研中的 1 元/段 |
| 智能体可理解性 | 错误返回含 `fix` 字段比例 100% | 让 agent 能自愈 |

---

## 15. 商业化与主要风险

### 15.1 商业化

- **开源免费**：MCP server、CLI、渲染管线、QA 工具（MIT/Apache）。
- **收费点**：托管渲染算力（按分钟/按帧）、企业私有化部署与权限、定制风格开发、批量投放交付。
- **不收费**：风格库本身（上游明确禁止包装成付费 skill 售卖），保留署名与出处。

### 15.2 风险与对策

| 风险 | 对策 |
|---|---|
| 智能体写出非确定性代码 | `scene.validate` 静态检查 + 双次渲染抽样门禁 |
| 渲染长任务导致 MCP 超时 | 异步 Job + status 轮询 + webhook |
| 大帧塞爆上下文 | 工具只返回缩略图图像块 + 路径 |
| 风格库许可纠纷 | 只读导入 + manifest + 转售红线写进产品条款 |
| "机器检查通过但片子难看" | 强制人工门禁 + notVerified 字段 + review 页 |
| 用户以为我们是视频模型 | 产品介绍第一句就讲清"我们渲染智能体写的代码" |
| 同质化审美（深蓝霓虹粒子） | 风格库 taboo 字段 + 对标词 + 三种讲法 |

---

## 16. 需要你拍板的设计选择

1. **接入优先级**：先做本地 stdio MCP，还是先做远程 HTTP（决定部署与多用户架构）？
2. **默认模型策略**：产品内是否内置一个便宜模型做 template 编译，还是完全交给用户智能体？（建议：完全交给用户，我们只做编译器与执行层。）
3. **风格库范围**：直接用 341 种全量导入，还是先精选 40–60 种？（建议：精选，但导入器支持全量。）
4. **渲染运行环境**：仅本地 Chromium，还是 MVP 就支持云端渲染？（建议：MVP 仅本地，云端作为 M2。）
5. **审阅界面**：只做自包含 HTML 离线页，还是做一个带后端的 Web 工作台？（建议：MVP 离线页，M2 再做 Web。）
6. **是否支持 custom 模式首版开放**：开放表达力但增加确定性风险，还是首版只开放 template？（建议：首版开放但默认 template，custom 需显式声明。）

---

## 17. 实现状态（2026-11-28）

用户已拍板：**stdio / 不内置模型 / 全量风格库 / 本地渲染 / Web 工作台 / custom 首版开放**。M0 + M1 骨架已在仓库中实现：

| 规划项 | 状态 | 位置 |
|---|---|---|
| MCP stdio server + 资源 + prompts | ✅ | `src/index.js`、`src/tools.js` |
| Web 工作台（项目列表、分镜、spec 编辑、预览、QA、批准、产物） | ✅ | `src/workbench.js`、`public/` |
| 项目文件系统模型 / revision / 决策日志 | ✅ | `src/store.js` |
| 全量 341 风格库（333 可用、8 空模板标记、196 静帧） | ✅ | `vendor/code-animation-prompts/`、`src/styles.js` |
| template 编译器（纯函数 `renderAt(t)` + 语义锚点 + 合成音频事件） | ✅ | `src/compiler.js` |
| custom 模式 + 静态/运行时确定性校验 | ✅ | `src/validator.js` |
| Chromium 逐帧渲染 + FFmpeg + 帧缓存 + 异步 Job | ✅ | `src/renderer.js` |
| QA（黑帧/冻结帧/响度/确定性/抽帧拼图/未验证清单）+ qa.diff | ✅ | `src/qa.js` |
| 声明式 Look 层（调色/bloom/halation/色散/景深/虚拟摄影机/WebGL shader） | ✅ P0/P1/P2 | `src/renderer.js`、`src/tools.js` |
| 声明式 Score DSL（和弦/段落/侧链/混响/two-pass loudnorm） | ✅ P0 | `src/score.js`、`src/renderer.js` |
| 工作台动态预览 + 波形 + 品牌记忆 + 官网参考提取 | ✅ P0/P1/P2 | `public/`、`src/workbench.js`、`src/brand.js`、`src/reference.js` |
| CC0 代码生成音效库 + deliver.manifest 溯源 | ✅ P2 | `src/samples.js`、`src/tools.js` |
| 导演审阅（独立 critic 证据包 + MIT rubric + 品味档案 + fix card + A/B 对比 + 工作台审阅页） | ✅ 阶段 A+B+C | `src/director.js`、`vendor/director-skills/`、`public/app.js` |
| 端到端测试（20 次工具调用：创建→风格→分镜→渲染→QA→批准→导出） | ✅ | `npm run smoke` |
| 多画幅导出、TTS、3D/Blender、多机渲染 | ⏳ P2+ | — |

启动：`npm install && npm start`；MCP 配置与工具说明见 `README.md`。
