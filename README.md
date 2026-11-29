# @codevideo/mcp

**面向智能体的代码视频生产后端（MVP）**：智能体写创意与代码，本产品提供风格资产、确定性渲染、自动验收与版本化精修。

> 本产品**不生成视频**，也不内置任何模型。它把智能体写出的场景代码逐帧渲染成 MP4，并让智能体能"看见"自己的输出、自动检查、局部重渲。

## 快速开始

```bash
npm install
npm start                       # 启动 MCP stdio server + 本地 Web 工作台
```

另一个终端（端到端自检，会新建临时工作区）：

```bash
npm run smoke
```

环境变量：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `CODEVIDEO_WORKSPACE` | `~/codevideo-workspace` | 项目/帧缓存/产物存放目录 |
| `CODEVIDEO_WORKBENCH_PORT` | `4317` | Web 工作台端口 |
| `CODEVIDEO_WORKBENCH_HOST` | `127.0.0.1` | 工作台监听地址 |
| `CODEVIDEO_FFMPEG` | 自动探测 | ffmpeg 可执行文件路径 |
| `CODEVIDEO_SKIP_WORKBENCH` | `0` | 设为 `1` 只跑 MCP，不启工作台 |

依赖：Node ≥20、ffmpeg、Playwright Chromium（`npx playwright install chromium`）。

## 接入智能体

在智能体的 MCP 配置中加入（Claude Code / Cursor / Codex 等）：

```json
{
  "mcpServers": {
    "codevideo": {
      "command": "npx",
      "args": ["-y", "@codevideo/mcp"],
      "env": { "CODEVIDEO_WORKSPACE": "~/codevideo-workspace" }
    }
  }
}
```

本地源码调试时用：

```json
{
  "mcpServers": {
    "codevideo": {
      "command": "node",
      "args": ["/absolute/path/to/codevideo/src/index.js"]
    }
  }
}
```

启动后打开 **http://127.0.0.1:4317** 查看项目、预览帧、看 QA、批准导出。

工作台 UI 参考 [即梦 AI](https://jimeng.jianying.com/ai-tool/home) 的视觉语言重构：深色近黑底、顶部渐变横幅、图标侧栏、居中创作框 + 快捷 chips + 项目卡片瀑布流；详情页保留分镜 / 规格 / QA / 导演审阅 / 决策记录全部能力，仅做了卡片化与状态徽章化。仅为风格借鉴，未使用其任何素材或代码。

## 工具一览

| 阶段 | 工具 |
|---|---|
| 项目 | `project.create` / `project.get` / `project.fork` |
| 风格 | `style.list` / `style.read` / `style.recommend` |
| 规划 | `plan.storyboard` / `spec.set` / `reference.extract`（抓官网配色字体） |
| 美术 | `look.presets` / `look.set`（声明式调色、光晕、镜头运动）/ `brand.memory`（品牌记忆） |
| 音乐 | `score.set` / `score.preview`（和弦 DSL、混音、母带）/ `samples.list`（CC0 音效库） |
| 场景 | `scene.build`（template/custom）/ `scene.validate` / `scene.patch` |
| 预览 | `preview.stills`（直接返回图像块） |
| 渲染 | `render.estimate` / `render.start`（异步 Job，支持 quality:"high" + motionBlur）/ `render.status` |
| 验收 | `qa.report` / `qa.beauty`（启发式审美自检）/ `qa.diff` |
| 导演审阅 | `director.evidence` / `director.review` / `director.verdict`（独立 critic，证据包 + MIT rubric）/ `director.taste`（品味档案 + 品牌绑定）/ `director.fixplan` / `director.scope_diff`（最多 3 张修复卡 + 范围像素证明）/ `director.compare` / `director.benchmarks` |
| 交付 | `deliver.export`（需人工 token）/ `deliver.manifest` / `feedback.note` |

MCP Resources：`video://styles`、`video://styles/{id}`、`video://projects/{id}/spec`、`video://projects/{id}/qa`、`video://director/rubric`、`video://director/ai-tells`、`video://director/benchmarks`。
MCP Prompts：`brief-to-spec`、`review-qa`。

## 推荐调用顺序

```
project.create
  → style.recommend → style.read
  → plan.storyboard                 （人工确认分镜与三种讲法）
  → reference.extract(url, apply:true)（可选：抓品牌官网配色/字体）
  → look.set / score.set            （声明式美术与配乐，独立于场景代码）
  → score.preview                   （先听配乐）
  → scene.build(mode:"template"|"custom")
  → preview.stills                  （看图）
  → render.estimate                 （人工确认耗时）
  → render.start → render.status
  → qa.report → qa.beauty              （机器验收，先排除“坏了”）
  → director.evidence → director.review（独立导演在全新上下文判“好不好”）
  → director.verdict                  （结构化评审；人类仍拥有最终裁决）
  → director.taste → director.fixplan （品味约束 + 最多 3 张修复卡）
  → spec.set / scene.patch / look.set / score.set（精修，只重渲受影响镜头）
  → director.scope_diff               （证明修复范围外像素未变）
  → director.compare                  （两个 revision 并排 head-to-head，只有 winner 进入下一轮）
  → qa.diff                         （证明改动是局部的）
  → 工作台点击批准 → deliver.export(approvalToken)
```

`deliver.export` **必须**带人工在工作台批准的 `approvalToken`，机器不能自行交付。

## 场景代码契约

template 模式由 `spec.json` 编译生成；custom 模式接受智能体直接写的 HTML：

```html
<script>
window.__ready = true;
window.renderAt = (t) => { /* 只依赖 t，画一帧 */ };
</script>
```

规则：

- **禁止** `Math.random()`、`Date.now()`、`performance.now()`、`requestAnimationFrame()`、CSS `animation/transition`；用带种子 PRNG（如 `mulberry32`）。
- 使用 `data-shot` / 语义锚点注释 `# @shot:s01 @el:scene:begin` … `end`，`scene.patch` 才能只替换某镜头函数体。
- 可选导出 `window.__audioEvents = [{t,type:'kick'|'hat'|'bass',dur,gain,freq}]`，渲染器会据此合成 WAV。
- `scene.validate` 做静态 + 双次渲染哈希校验；不通过则不进入渲染。

## 美术层与配乐层（P0–P2）

美术和声音都是 `spec.json` 里的声明式数据，**不写进场景代码**，每改一次产生新 revision：

```json
{
  "look": {
    "grade": { "highlights": "#FFE563", "shadows": "#241205", "intensity": 0.2, "blackLift": 0.02 },
    "bloom": 0.26, "halation": 0.3, "chromatic": 0.24, "dof": 0.18,
    "grain": 0.04, "vignette": 0.32, "gateWeave": false,
    "camera": { "zoom": 0.01, "panX": 0.004, "panY": 0.004, "roll": 0.001 }
  },
  "score": {
    "bpm": 100, "swing": 0.08, "humanize": 0.008, "align": "bar",
    "transition": { "riser": true, "impact": true },
    "fx": { "reverb": 0.24, "delay": 0.08, "sidechain": 0.32, "saturation": 0.14, "widen": 0.28 },
    "master": { "target": -16, "tp": -1.5, "lra": 11 },
    "sections": [{ "t": 0, "chords": ["Am9"], "layers": ["pad", "kick", "bass", "hat", "arp"], "energy": 0.78 }]
  }
}
```

- Look 在 `renderAt(t)` 之后统一施加：soft-light 调色、bloom、halation、色散、景深、颗粒、暗角、虚拟摄影机。`look.set` 四个预设：`cinematic / clean / noir / gold`。`look.shader` 可开启可选 WebGL pass：`dream / wave / glitch`。
- Score 编译成确定性立体声事件：pad / kick / snare / bass / hat / shaker / arp / pluck / sweep / impact，带混响、侧链、饱和、M/S 展宽，two-pass loudnorm 到目标 LUFS。`align:"bar"` 把切点吸附到节拍网格。
- `render.start` 的 `profile.quality:"high"` 开启 2× 超采样，`profile.motionBlur:true` 开启 3 帧运动模糊。
- 工作台 QA 页提供动态预览（480p/12fps）、波形图和可听音轨；`qa.beauty` 给出亮度/对比度/饱和度/画面变化度/节拍对齐的启发式建议。
- `brand.memory` 把审过的 look + score 按品牌存到 `_brandMemory.json`，下一条片直接 `apply`。
- `reference.extract` 从品牌官网抓配色和字体，生成 look/score 初稿；`samples.list` 列出代码生成的 CC0 音效库。

## 导演审阅（Director）

产品不内置审美模型。`director.evidence` 从成片生成证据包（静音钩子表、分镜抽样、360px 手机表、每个切点的逐帧条、波形、机器 QA 与 brief）；`director.review` 返回 critic brief、vendored rubric 和空白 verdict；连接的智能体在**全新上下文**里填写，`director.verdict` 再写回项目。工作台「导演审阅」页直接展示结论、九轴评分和带时间码的问题清单。

九轴：hook / clarity / readability / motion / rhythm / composition / continuity / truth / sound。通过线是每轴 ≥8 且无 P0。发现必须标 `MEASURED` 或 `INTERPRETED` 与置信度。修正每轮最多 3 处，并用 `qa.diff` 证明范围外像素未变；“原版更好”是合法结论。人类批准仍然是导出的唯一门禁，但工作台会在存在 P0 或 `ship:false` 时显示警告。

`director.taste` 把 owner 审过的「保留 / 避免 / benchmark / accent / 禁用默认」存成项目或品牌档案，下次 `director.review` 自动注入，critic 必须先尊重它。`director.fixplan` 从 findings 生成最多 3 张修复卡：时间码范围、不可改项、禁止的捷径、可衡量的目标、验证方式；`director.scope_diff` 对比两个 revision 的帧哈希，证明范围外 changedFrames = 0。

`director.compare` 把两个 revision 做成左右并排的钩子表/分镜表/手机表 + 机器摘要 + 对比 brief，交给全新上下文的 critic 二选一；`director.compare_save` 记录 winner 与 trade-offs，只有 winner 进入下一轮修复。`director.benchmarks` 提供按技法/类型命名的方向预设（clock、continuity、register、镜头长度、accent、声音），命名不引用在世艺术家；benchmark 写进品味档案后，`director.review` 会把对应 dials 一起注入。`director.taste(bind)` 把项目绑定到品牌 key，品牌档案即自动套用。

Rubric 来自三份 MIT 项目，已 vendored 到 `vendor/director-skills/` 并在 `deliver.manifest` 中署名：
[win4r/video-director](https://github.com/win4r/video-director)、
[SnazzyGaz/creative-director](https://github.com/SnazzyGaz/creative-director)、
[thenguyentrong/pro-video-editing](https://github.com/thenguyentrong/pro-video-editing)。

## 工作区结构

```
~/codevideo-workspace/
├── _frameCache/                 帧缓存（hash(files+look+profile+t)）
├── _brandMemory.json            品牌级 look + score 记忆
├── _samples/                    CC0 音效（代码生成，含 LICENSE.txt）
└── <projectId>/
    ├── project.json             stage / revision
    ├── spec.json                唯一真源，可编辑
    ├── scene/index.html         renderAt(t) 程序
    ├── assets/
    ├── renders/<rev>/           out.mp4 / preview.mp4 / waveform.png / contact.png / audio.wav / qa.json
    ├── history/decisions.md     决策与反馈
    └── deliverables/<rev>/      manifest.json + 导出文件
```

每次修改产生新 revision；旧产物保留，可对比可回滚。

## 风格库与许可

`vendor/code-animation-prompts/` 是 [XiaoyeCodes/code-animation-prompts](https://github.com/XiaoyeCodes/code-animation-prompts)（原始资料来自 B 站 UP 主俯仰观照，BV1bqx76wEUM）的全量镜像：341 条风格，333 条可用，8 条原件为空模板（已标记），196 张静帧。

- 风格库可免费使用与转发，**禁止包装成课程或付费 skill 出售**；L/V/X 系列保留上游 MIT 署名。
- 本产品商业化应落在工具、渲染算力和定制交付上，不转售风格库本身。
- `deliver.manifest` 会列出每条风格的 license / upstream。

## MVP 已知限制

- 只做 2D（HTML/CSS/SVG/Canvas/GSAP/GLSL）；Three.js/Blender 在 P1。
- 不同画幅需在 `scene.build` 时按画幅重新编译；导出阶段不改画幅。
- QA 无法自动判断"好不好看"，`notVerified` 字段会明确列出未验证项；必须人在工作台看片、听音。
- 长渲染是异步 Job，客户端需轮询 `render.status`。
- 未内置 TTS、视频模型或图像模型。

## 开发

```bash
npm run styles:check   # 校验风格库完整性与空模板
npm run smoke          # 端到端：创建→风格→分镜→渲染→QA→批准→导出
```

所有服务日志写到 **stderr**，stdout 保留给 MCP JSON-RPC。
