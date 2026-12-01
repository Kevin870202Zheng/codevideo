# @codevideo/mcp

**面向智能体的代码视频生产后端（MVP）**：智能体写创意与代码，本产品提供风格资产、确定性渲染、自动验收与版本化精修。

> 本产品**不生成视频**，也不内置任何模型，也不内置任何智能体。它把智能体写出的场景代码逐帧渲染成 MP4，并让智能体能"看见"自己的输出、自动检查、局部重渲。
>
> **主要使用者是智能体**（Claude Code、Codex、WorkBuddy 等，通过 MCP 调用）。

## 人机分工

- **人**：与智能体沟通需求、规划方向；在工作台里**对成片的局部画面**点评、提修改意见（指着某个时刻、某个位置写下意见）；最后批准交付。
- **智能体**：制定计划、编写场景与参数、执行所有修改，并用 MCP 工具渲染、检查、复验、回写处理结果。
- **工作台（审片台）**：只读地查看项目、预览、播放；画面上的批注与交付批准是它的全部写入。规格源码、时间轴、计划、工作流与素材都是只读展示，修改由智能体完成。

人提的意见以「待处理批注」的形式进入项目：智能体读取 `video://projects/{id}/review` 资源（或使用 `apply-review` 提示词），逐条做最小改动，再用 `feedback(action:"resolve")` 回写处理结果。

## 快速反馈循环（给 agent）

写视频代码时不要每改一次就 `render(start)`——那很慢。用 `preview(action:"whatif")`：

- 传候选场景代码（`code`，完整 HTML）或候选规格改动（`specEdits`，如 `{path:"shots.s01.text", value:"..."}`），加几个时间点。
- 系统在临时项目里渲染这些帧，返回与当前版本的**并排对比图**、候选帧图片、每帧 sha256 是否变化，以及 `layoutOk` / `contrastOk` 和具体违规项。
- **不写项目、不产生 revision**，可以反复试。满意后再用 `scene(build)` 或 `spec(set)` 正式落盘一次，再看 `preview(stills)`，最后才 `render(start)`。
- `whatif` 可传 `patches:[{find,replace}]` 对已保存的场景代码做局部替换，不必每次重发整段 HTML；满意后用 `scene(action:"patch-code")` 用同一组补丁落盘一次。
- `whatif(annotationId)` 围绕某条点评：自动包含它的精确时刻、返回修复前后对照图和人指的画面区域裁图；`apply-review` 提示词据此在 resolve 前检查这条点评自身的帧。
- `score(action:"visualize")` 让无法试听的 agent "看见"声音：返回频谱图、波形图，以及 RMS/峰值、段落与事件数等测量值。
- `whatif(checks:true)` 一次跑齐布局、对比度、场景静态校验、确定性双渲染与 spec 校验，返回 `allOk`。
- 提示词 `fast-iterate` 把这个循环直接交给 agent。

自定义场景用 `code`；规格改动只对 template 场景直接生效，自定义场景的代码若不读 spec，改规格不会改变画面，工具会在返回值里说明。`npm run check:preview` 验证临时预览不污染项目。

## 创作工艺 skill（审美层）

`npm run import:aesthetic` 沉淀了 10 条从公开 MIT motion/screenwriting 框架提炼的工艺 skill，全部走完证据型验证并提升为正式：八步故事圈、色彩脚本、主张-转折-落点、品牌 motion 规则、12 原则的 motion 版、动态文字层级、声音桥 J/L cut、cue sheet 同源编曲、节拍接触表精修循环、导出前审美自检。每条都带可测的 checks（首帧非空、主色 ≤8、退场时长 ≤ 入场 0.6 倍、文字对比度 ≥3:1、静默 1–3s、事实来自 facts 等），而不是一句口号。

配套动作：`plan(story-circle)` 写八步节拍、`plan(color-script)` 写逐镜头色彩脚本、`look(color-script)` 把它转成 lookByShot、`preview(whatif, perBeat:true)` 按 spec.bpm 自动在每个小节中点采样。方法与出处保存在 `vendor/aesthetic-methods/SOURCES.md`，用文件哈希作证据；只吸收方法，未复制任何 prompt 文本或风格资产。`npm run check:aesthetic` 验证。

## 作品与版本

一个短片是**作品（work）**，每次迭代是它的一个**版本（version）**。每个项目都是一个版本，带 `workId` 与 `versionNo`；同一主题的多次重做在审片台里归到同一部作品，而不是散成几个互不相干的项目。

- `project(action:"create")` 可带 `workId` / `versionNote`，把新项目作为某作品的新版本。
- `project(action:"fork")` 现在是「同一作品的下一版」：沿用同一个 workId 和标题，不生成 `(fork)` 后缀的独立片子。
- `project(action:"works")` / `project(action:"work")` 查询作品与版本谱系。
- 审片台首页默认「按作品」分组，可切「按项目」；点作品进入版本列表，点版本进入审片；审片页顶部可直接跳转 v1/v2/v3，历史页列出版本谱系。
- 已有项目首次读取时按标题归组（`_works.json`），并回写 workId / versionNo，不丢数据。

`npm run check:works` 验证迁移、查询、fork 与幂等性。

## 两层架构

**证据型验证与代码素材**

- 无法用内部工具重放的方法论（WebGL 多 pass、Python 配乐、长片分段渲染）可用 `evidenceMode:"evidence"` 创建草稿：`verify` 会核验引用项目的 verify / QA / verdict 与声明文件的 SHA-256，通过后才可 `promote`。外部作品可用 `evidenceRef.source` 指向源码目录与文件哈希。
- 素材库新增 `shader` / `script` 两类，并支持 `glsl-fragment-v1` 代码格式。`library.instantiate` 会为 GLSL 片段生成最小 WebGL2 场景，注入 `uTime / uRes / uP`，同参数帧可复现。

**证据存档与提纯**

`npm run curate` 把 first-light 的 15 个证据文件复制到工作区 `_evidence/first-light/`（含 manifest 与每个文件的 SHA-256），并把导入 skill 的验证引用改指向存档——脱离原仓库也能复验。同时按「是否能直接改变画面/声音的审美结果」提纯：38 条 skill 留 19 条（通用流程、QA 门禁、重复方法降级为 deprecated，仍可读）；素材只留 3 段可注入的 GLSL 为 curated，原始源码移入证据存档，被旧项目引用的早期测试素材保留记录但标记为 draft，不再进入排序。

**已沉淀的 FIRST LIGHT**

`npm run import:first-light` 已从 [fifi-video 的 first-light](https://github.com/huiq777/fifi-video)（MIT）导入 10 条 skill 与 17 条素材：方法论覆盖分段母版渲染、逐层构建、八变体、WebGL2 多 pass、大气散射 / 32 正弦海面 / 体积云、声画同层编曲、八种风格化；素材含原始源码与三段可注入的 GLSL 片段。全部按哈希核验、保留 MIT 署名。


系统收敛为两层，业务中的经验与产物会回流，越做越好：

- **第一层 Skill**：七类方法论（method / workflow / style / template / audio / material / asset-production）共用一份记录。agent 从成功业务中创建 `draft`，用 `skill(action:"verify")` 在干净项目里重放验证，再用 `skill(action:"promote")` 提升为正式技能；`skill.recommend` 按真实使用证据排序。
- **第二层 素材库**：素材带六维分类（媒体类型 / 用途 / 质量级 / 许可 / 来源 / 形态参数）和可复用的 `renderAt` 代码片段。`library.derive` 从项目产物入池，`library.curate` 按条件升级，`library.instantiate` 把代码素材带参数注入新项目且帧可复现。
- **闭环**：业务用 skill 做出素材 → 素材入池；成功的流程 → 提炼成 skill 回第一层；下一次业务先检索两层。人在工作台只做画面点评、批准交付和「标记下架」，不创建或编辑。

**分类查询**：审片台的「技能库」「素材库」页提供数据驱动的分类筛选（分类值与实际计数都从当前库生成，不写死）。技能可按类别 / 状态 / 标签筛选，素材可按媒体 / 用途 / 质量 / 许可筛选，都可叠加关键词；同维度再点一次取消，或一键清除。同一套 facet 也随 `video://skills`、`video://library` 资源返回，agent 可直接读取有哪些有效分类。

架构重构：[需求文档-两层架构.md](./需求文档-两层架构.md)（Skill 层与素材库的产品需求）· [技术实现文档-两层架构.md](./技术实现文档-两层架构.md)（数据模型、接口、迁移与测试）。

研究文档：[代码生成视频-调研综述.md](./代码生成视频-调研综述.md) · [MVP产品规划.md](./MVP产品规划.md) · [技术路径可行性研究-创意方法层.md](./技术路径可行性研究-创意方法层.md) · [场景测试-雨夜十字路口.md](./场景测试-雨夜十字路口.md)（写实人物提示词压力测试与问题清单）· [技术调研-照片级写实路径.md](./技术调研-照片级写实路径.md)（从程序化几何到照片级写实的技术路线调研）· [场景测试-路径追踪M2.md](./场景测试-路径追踪M2.md)（WebGPU/OIDN 后端验收与问题清单）· [场景测试-雨夜路口M3.md](./场景测试-雨夜路口M3.md)（雨夜场景路径追踪重建与材质边界）· [场景测试-雨夜撑伞女人-原创致敬.md](./场景测试-雨夜撑伞女人-原创致敬.md)（受限许可参考素材的处理与原创致敬工作流）· [场景测试-CC0在线资产接入.md](./场景测试-CC0在线资产接入.md)（智能体自主寻找 CC0 资产并接入渲染的链路）· [场景测试-glTF人物通道.md](./场景测试-glTF人物通道.md)（外部 3D 人物经 GLTFLoader 进入路径追踪场景）· [场景测试-方案B动态场景.md](./场景测试-方案B动态场景.md)（Three.js 全场景同步、骨骼动画与手持道具）· [版本-v0.5-收敛.md](./版本-v0.5-收敛.md)（域工具、写入守卫与主链/实验分界）。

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

工作台是审片台（见上文「人机分工」）：左侧只有「项目（审片）」「技能库」「素材库」三项导航。「实时预览」页带声音：按优先级播放成片混音、成片音轨、配乐预览或绑定人声，播放/拖动与画面同步，可静音；配乐预览未做响度处理，与成片音量有差异。画面批注可选「画面 / 声音 / 画面+声音」范围：画面批注钉在坐标上，声音批注显示在播放条下方，时间轴用不同颜色区分，修复卡按范围给出画面或声音的验证方式。点评用与项目视觉一致的弹窗输入（范围切换、Cmd/Ctrl+Enter 保存、Esc 取消）；同一时刻可写多条，视频下方的一排圆点显示分布，数字表示同帧条数；未处理的点评在列表里可随时修改或删除，已 resolve 的锁定。
项目列表、播放与预览、画面批注、批准交付、以及两库的「标记下架」为人可操作的部分，其余只读。

工作台 UI 参考 [即梦 AI](https://jimeng.jianying.com/ai-tool/home) 的视觉语言重构：深色近黑底、顶部渐变横幅、图标侧栏、居中输入框（生成的提示词复制给智能体，本身不创作）+ 项目卡片瀑布流；详情页保留分镜 / 规格 / QA / 导演审阅 / 决策记录全部能力，仅做了卡片化与状态徽章化。仅为风格借鉴，未使用其任何素材或代码。

## 工具一览

公开 MCP 面是 **25 个域工具**（上限 25），每个工具用 `action` 选择动作（`npm run tools` 可打印完整清单并校验 25 个上限）。运行 `npm run tools` 的实时输出是权威来源；下表只列动作名。

| 域 | 动作（标 * 为写入：产生新 revision） |
|---|---|
| `project` | create* / get / fork* |
| `style` | list / read / recommend |
| `plan` | storyboard* / propose* / status / apply* |
| `spec` | set* / validate |
| `budget` | estimate |
| `scene` | build* / validate / patch* |
| `preview` | stills |
| `render` | estimate / start* / status |
| `qa` | report* / diff / beauty / matrix |
| `deliver` | export*（需人工 token）/ manifest |
| `feedback` | annotate*（画面批注）/ annotations / fixcards / resolve*（回写处理结果）/ note* |
| `look` | presets / set* |
| `score` | set* / preview |
| `brand` | save* / load / list / apply* |
| `taste` | save* / load / list / bind* |
| `reference` | extract（`apply:true` 时写入） |
| `samples` | list |
| `director` | evidence* / review / verdict* / fixplan* / scope_diff / benchmarks / compare* / compare_save* |
| `skill` | list / read / recommend / apply* / draft* / verify* / promote* / deprecate* / pack_export / pack_check |
| `workflow` | list / create* / run* / status / resume* / publish* |
| `material` | skill 库的 kind=material 视图（list / read / recommend / apply*） |
| `pathtrace` | info / configure*（experimental 后端） |
| `library` | add* / list / read / analyze / classify / search / bind* / remove* / derive* / curate* / instantiate* |
| `version` | list / read / snapshot* / restore*（恢复会产生新 revision） |
| `verify` | render / read / layout / reproduce / lint |

调用示例：

```json
{ "tool": "scene", "arguments": { "action": "build", "projectId": "p_...", "mode": "template" } }
```

**v0.13 是开发期重建，没有兼容层**：旧工具名与别名已全部移除，`npm run tools` 打印 25 个域、legacy 为 0。`workflow` / `material` / `style` 是同一份 skill 库上的视图，不是别名。

### 写入守卫（v0.5）

所有写入动作都支持两个可选参数，行为与 OpenMotion 的写入门禁对齐：

| 参数 | 行为 |
|---|---|
| `expectedRevision` | 与项目当前 revision 不符时返回 `REVISION_CONFLICT`，不写入，并返回 `currentRevision` |
| `requestId` | 幂等键（`[A-Za-z0-9_.:-]{1,80}`）。同一项目内重复使用会返回缓存结果，带 `replayed:true, applied:false`，不会产生第二个 revision |

- 成功写入返回 `applied:true`；参数校验失败、revision 冲突返回 `applied:false`；处理中途失败返回 `applied:"unknown"`（可能已部分写入，需重新 `project(action:"get")` 确认）。
- 幂等缓存存放在项目目录 `history/requests/<requestId>.json`，不缓存帧预览图。

MCP Resources：`video://styles`、`video://styles/{id}`、`video://projects/{id}/spec`、`video://projects/{id}/qa`、`video://projects/{id}/review`（人提的待处理批注与修复卡）、`video://director/rubric`、`video://director/ai-tells`、`video://director/benchmarks`。
MCP Prompts：`brief-to-spec`、`review-qa`、`apply-review`（逐条处理人的批注并回写）、`skill-author`（把成功流程沉淀成技能）、`library-curate`（把项目产物沉淀成素材）。

## 推荐调用顺序

智能体按下面的闭环工作。人只在画面上点评并批准，不直接改项目。

```
project(action:"create")
  → skill(action:"recommend") → library(action:"search") → skill(action:"read")
  → plan(action:"storyboard")       （与人在对话中确认分镜与三种讲法）
  → reference(action:"extract", apply:true)（可选：抓品牌官网配色/字体）
  → look(action:"set") / score(action:"set")（声明式美术与配乐，独立于场景代码）
  → score(action:"preview")         （先听配乐）
  → scene(action:"build", mode:"template"|"custom")
  → preview(action:"stills")        （看图）
  → render(action:"estimate")       （先估耗时，告知人）
  → render(action:"start") → render(action:"status")
  → qa(action:"report") → qa(action:"beauty")（机器验收，先排除“坏了”）
  → director(action:"evidence") → director(action:"review")（独立导演在全新上下文判“好不好”）
  → director(action:"verdict")      （结构化评审）
  → taste(action:"load") → director(action:"fixplan")（品味约束 + 最多 3 张修复卡）
  → 人在工作台成片上标注（时间、位置、意见）
  → feedback(action:"annotations") → feedback(action:"fixcards")（读取待处理批注与修复卡）
  → spec(action:"set") / scene(action:"patch") / look(action:"set") / score(action:"set")（最小改动，只重渲受影响镜头）
  → render(action:"start") → qa(action:"report")
  → director(action:"scope_diff")   （证明修复范围外像素未变）
  → qa(action:"diff")               （证明改动是局部的）
  → feedback(action:"resolve")      （逐条回写处理结果）
  → skill(action:"draft") → skill(action:"verify") → skill(action:"promote")（把这次成功的做法沉淀回第一层）
  → library(action:"derive") → library(action:"curate")（把这次做好的素材沉淀回第二层）
  → 人在工作台批准 → deliver(action:"export", approvalToken)
```

也可以直接使用 MCP 资源 `video://projects/{id}/review` 与提示词 `apply-review` 处理待办批注。

`deliver` 的 `export` 动作**必须**带人工在工作台批准的 `approvalToken`，机器不能自行交付。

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
- 场景可用 Canvas 2D 或 WebGL（全屏 GLSL / raymarching）；WebGL 场景的 Look 层使用 CSS 滤镜近似，具体材质、景深和光照由场景 shader 负责。
- 使用 `data-shot` / 语义锚点注释 `# @shot:s01 @el:scene:begin` … `end`，`scene(action:"patch")` 才能只替换某镜头函数体。
- 可选导出 `window.__audioEvents = [{t,type:'kick'|'hat'|'bass',dur,gain,freq}]`，渲染器会据此合成 WAV。
- `scene(action:"validate")` 做静态 + 双次渲染哈希校验；不通过则不进入渲染。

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

- Look 在 `renderAt(t)` 之后统一施加：soft-light 调色、bloom、halation、色散、景深、颗粒、暗角、虚拟摄影机。`look(action:"set")` 四个预设：`cinematic / clean / noir / gold`。`look.shader` 可开启可选 WebGL pass：`dream / wave / glitch`。
- Score 编译成确定性立体声事件：pad / kick / snare / bass / hat / shaker / arp / pluck / sweep / impact，带混响、侧链、饱和、M/S 展宽，two-pass loudnorm 到目标 LUFS。`align:"bar"` 把切点吸附到节拍网格。
- `render(action:"start")` 的 `profile.quality:"high"` 开启 2× 超采样，`profile.motionBlur:true` 开启 3 帧运动模糊。
- 工作台 QA 页提供动态预览（480p/12fps）、波形图和可听音轨；`qa(action:"beauty")` 给出亮度/对比度/饱和度/画面变化度/节拍对齐的启发式建议。
- 标题可读性：`spec.titleStyle` 的 `outline`（深色描边）与 `shadow`（柔和阴影）默认关闭，开启后标题在明亮画面上仍可读。智能体用 `spec(action:"set", path:"titleStyle.outline", value:true)` 设置；`npm run check:title-style` 验证。运行时 lint（`verify(action:"lint", runtime:true)`）会按带美术层的成片检查每段文字的对比度（文字与背景 90 分位亮度之比，低于 3:1 给出 `TEXT_LOW_CONTRAST` 警告，不阻塞渲染）；有描边的文字按描边颜色计算。`npm run check:contrast` 验证。字形覆盖：绑定字体时，lint 读取字体的 cmap，列出文字中字体画不出的字符（`GLYPH_MISSING`，警告，渲染会变成空白方框）；未绑定字体却含非 ASCII 文字时给出 `FONT_NOT_BOUND`，因为渲染依赖本机系统字体。`npm run check:glyphs` 验证。
- `brand(action:"memory")` 把审过的 look + score 按品牌存到 `_brandMemory.json`，下一条片直接 `apply`。
- `reference(action:"extract")` 从品牌官网抓配色和字体，生成 look/score 初稿；`samples(action:"list")` 列出代码生成的 CC0 音效库。

## 导演审阅（Director）

产品不内置审美模型。`director(action:"evidence")` 从成片生成证据包（静音钩子表、分镜抽样、360px 手机表、每个切点的逐帧条、波形、机器 QA 与 brief）；`director(action:"review")` 返回 critic brief、vendored rubric 和空白 verdict；连接的智能体在**全新上下文**里填写，`director(action:"verdict")` 再写回项目。工作台「导演审阅」页直接展示结论、九轴评分和带时间码的问题清单。

九轴：hook / clarity / readability / motion / rhythm / composition / continuity / truth / sound。通过线是每轴 ≥8 且无 P0。发现必须标 `MEASURED` 或 `INTERPRETED` 与置信度。修正每轮最多 3 处，并用 `qa(action:"diff")` 证明范围外像素未变；“原版更好”是合法结论。人类批准仍然是导出的唯一门禁，但工作台会在存在 P0 或 `ship:false` 时显示警告。

`director(action:"taste")` 把 owner 审过的「保留 / 避免 / benchmark / accent / 禁用默认」存成项目或品牌档案，下次 `director(action:"review")` 自动注入，critic 必须先尊重它。`director(action:"fixplan")` 从 findings 生成最多 3 张修复卡：时间码范围、不可改项、禁止的捷径、可衡量的目标、验证方式；`director(action:"scope_diff")` 对比两个 revision 的帧哈希，证明范围外 changedFrames = 0。

`director(action:"compare")` 把两个 revision 做成左右并排的钩子表/分镜表/手机表 + 机器摘要 + 对比 brief，交给全新上下文的 critic 二选一；`director(action:"compare_save")` 记录 winner 与 trade-offs，只有 winner 进入下一轮修复。`director(action:"benchmarks")` 提供按技法/类型命名的方向预设（clock、continuity、register、镜头长度、accent、声音），命名不引用在世艺术家；benchmark 写进品味档案后，`director(action:"review")` 会把对应 dials 一起注入。`director(action:"taste", bind)` 把项目绑定到品牌 key，品牌档案即自动套用。

Rubric 来自三份 MIT 项目，已 vendored 到 `vendor/director-skills/` 并在 `deliver(action:"manifest")` 中署名：
[win4r/video-director](https://github.com/win4r/video-director)、
[SnazzyGaz/creative-director](https://github.com/SnazzyGaz/creative-director)、
[thenguyentrong/pro-video-editing](https://github.com/thenguyentrong/pro-video-editing)。

## 方法层（P1）

创意方法是可复用的一等资产，不是 prompt 字符串。`skill(action:"apply")` 会把方法绑定进 `spec.methods` 与对应字段（如 `hook`、`matchCut`、`facts`），产生新 revision；template 编译器直接消费 `hook`（前三秒承诺/CTA）与 `matchCut`（贯穿切点的金色环），其余方法返回下一步工具建议。帧缓存指纹已纳入方法相关 spec 字段，方法变化会让缓存失效。

方法库默认 15 个：`hook-3s`、`cinematic-no-text`、`one-idea-turn-payoff`、`three-structures`、`facts-trace`、`graybox-stills`、`procedural-primitive`、`material-bake`、`look-apply`、`match-cut-ring`、`score-arc`、`silence-before-payoff`、`test-matrix`、`scope-diff`、`variant-export`。库文件在工作区 `_methodLibrary.json`，可直接编辑；新增内置方法会自动合并到旧库。工作台「方法」页只读展示方法库，按类别筛选；应用方法由智能体通过 `skill(action:"apply")` 完成。

详细背景见 [技术路径可行性研究-创意方法层.md](./技术路径可行性研究-创意方法层.md)。

## 工作流层（P2）

工作流是一组有序步骤，每步调用现有工具；`${input}` 占位符在运行时注入。工作流由智能体通过 MCP 调用；工作台的工作流页只读展示。`workflow(action:"run")` 返回 `jobId` 后立即在后台执行，状态与每步输出持久化到 `_workflowJobs/`，重启不丢。内置模板：`product-launch-v2`、`explainer-v2`、`social-cutdown-v2`。工作流在 `human.gate` 处暂停，用 `workflow(action:"resume")` 继续；发布后的工作流进入 `_workflowLibrary.json`，可跨项目复用。工作台「工作流」页只读展示工作流与运行状态。

## 材质层（M1）

`src/materials.js` 提供三套程序化 OpenPBR/MaterialX 配方：`skin-sss`、`cloth-sheen`、`wet-asphalt-lagarde`。每套配方包含参数、步骤、GLSL 参考实现、检查项、预算与来源。`skill(action:"apply")` 把配方写入 `spec.materials`，帧缓存与预算估算都会纳入材质变更；manifest 记录材质库与配方来源。`examples/material-recipes.html` 是单帧验收场景。

## 离线路径追踪层（M2）

`src/pathtrace.js` 接入 MuTracer 0.4.0：`pathtrace(action:"info")` 检查运行时，`pathtrace(action:"configure")` 设置 `spec.pathtrace`（samples / previewSamples / bounces / seed / denoiser / backend），`scene(action:"build", mode:"pathtrace")` 生成 WebGPU/WebGL2 路径追踪场景。每帧调用 `converge({samples, sampleSequenceOffset})` 确定性收敛；帧缓存按 spp/seed/denoiser/材质版本分区。`budget(action:"estimate")` 标记为离线渲染并给出小时级估算。WebGPU 上用 OIDN 去噪；无 WebGPU 时降级 WebGL 2 + JNLM。路径追踪场景使用系统 Chrome（channel `chrome`）渲染 —— Playwright 自带 headless shell 无法合成 WebGPU/WebGL 画布，截图会挂起。验收项目 `p_mx2yl07bfdfa70/r005`：WebGPU + OIDN，三次同帧像素哈希一致，QA pass 100，导演 `ship=true`（后端验收通过，非照片级成片）。

`spec.pathtrace.scene = "rainy-night"` 可切换到 M3 雨夜路口场景：湿沥青水洼、霓虹区域光、行人/出租车/雨幕、薄透镜 DOF，全部程序化。验收项目 `p_mx30ftz8a359a9/r005`：QA pass 100、确定性 true，导演 `one-more-pass` —— 材质项从 P0 降为 P1，剩余 P1 是程序化人物尚未达到照片级。

### 主链与实验后端（v0.5）

v0.5 起明确区分两条渲染路线：

- **主链**：`scene(action:"build", mode:"template"|"custom")` → Chromium 逐帧 `renderAt(t)` → FFmpeg。默认路径，`scene` 的默认 `mode` 就是 `template`。
- **实验后端**：`pathtrace` 域（MuTracer）、`scene(action:"build", mode:"pathtrace")`、glTF 人物通道与方案 B 的 `THREESync` 动态场景。它们不进入默认路径，工具描述里标 `[experimental]`，接口可能随版本变化；使用时需要系统 Chrome 与 WebGPU/WebGL2。

实验后端不参与主链回归：`npm run smoke` 只跑 template + custom 主链，不依赖 MuTracer。

`"rainy-night-woman"` 是原创雨夜撑伞女人近景，验收项目同为 `p_mx30ftz8a359a9`：受限许可的 iStock 参考图只注册为溯源素材、未绑定渲染；后续通过 `library(action:"add")` / `library(action:"bind")` 接入 Poly Haven 的 CC0 夜间街道 HDRI 与沥青三张 PBR 贴图，终版 `r017` QA pass 100、确定性 true，导演 `one-more-pass`（P1：人物几何与伞柄连接）。

## 素材层（agent-supplied assets）

智能体可通过 `library(action:"add")` 提供素材：参考图、HDRI、PBR 贴图、glTF 模型、音频或文档。支持 `dataBase64` 内联字节或 `http(s)` URL 抓取，可指定项目级或 workspace 级作用域。每条素材都写入 `_assetLibrary.json`，记录 `source / license / author / notes / bytes / sha256`；项目级素材同时写入 `spec.assets` 并产生新 revision。

`library(action:"list")` / `library(action:"read")` 查看溯源与许可等级，`library(action:"bind", projectId, assetId, target)` 绑定槽位。许可门禁：未声明许可证、专有/禁止商用等受限素材**默认禁止绑定渲染**，需 `rightsConfirmed:true`（仅应在人工确认授权后使用）。`environment` 槽位接受 HDRI：文件复制到 `scene/assets/`，再嵌入场景 HTML 的 data URL（Chrome 不允许 `file://` 页面 `fetch()` 同级文件），重建路径追踪场景后生效。`ground` 槽位用 `channel=albedo|roughness|normal` 接入 PBR 贴图。`character` 槽位接受 glTF/GLB：由 `src/gltf-bridge.bundle.js`（Three.js GLTFLoader + MuTracer UMD 的 `THREESync`）逐帧同步并做骨骼蒙皮；`prop` 槽位用 `anchor` 指定骨骼（如 `RightHand`），道具每帧跟随手部世界变换。`spec.pathtrace.animation`（clip / timeScale / loop / startOffset）决定时间映射并进入帧缓存指纹与 manifest；`qa(action:"report")` 新增运动帧比例指标。方案 B 场景模板把整个场景放在 Three.js 中描述，由 THREESync 统一同步，见 `场景测试-方案B动态场景.md`。

工作台新增「素材」页，可查看所有素材的许可等级、来源与绑定状态。

## 意图规划层（P3）

`plan(action:"propose")` 把 brief 编译成创作计划：三个候选结构、一个选定结构、benchmark dials、方法绑定、带秒数的时间线、可测检查项、预算和两个人工闸门。计划保存在项目的 `plan/` 目录。工作台「创作计划」页只读展示计划（三结构与检查项）；计划由智能体与人在对话中制定。智能体用 `plan(action:"apply", projectId, planId, approvalToken)` 绑定计划后，再调用 `workflow(action:"run")` 执行。导演证据包也会把计划的检查项带上，供独立 critic 复核。

## 治理与性能（P4）

- `spec.json` 有 zod schema（`src/schema.js`），`spec(action:"set")` 会先校验，错误字段被拒绝并给出路径；`spec(action:"validate")` 可单独检查并给建议性 warnings。
- `qa(action:"matrix")` 生成可重复测试矩阵：机器项来自 QA/导演结论，人工项（失败/重开/暂停/手机）明确标 `unverified`，不冒充通过；结果同时写入 QA 报告与 `renders/<rev>/qa-matrix.json`。
- `budget(action:"estimate")` 和工作台概览页展示帧数、时长、分辨率、方法与效果开销估算。
- `deliver(action:"manifest")` 现在包含 methods、methodLibrary、plan、workflow jobs、qaMatrix、specSchemaVersion、facts 与既有 style/license 溯源。

## 工作区结构

```
~/codevideo-workspace/
├── _frameCache/                 帧缓存（hash(files+look+profile+t)）
├── _brandMemory.json            品牌级 look + score 记忆
├── _samples/                    CC0 音效（代码生成，含 LICENSE.txt）
└── <projectId>/
    ├── project.json             stage / revision
    ├── spec.json                唯一真源，由智能体通过 MCP 修改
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
- `deliver(action:"manifest")` 会列出每条风格的 license / upstream。

## MVP 已知限制

- 只做 2D（HTML/CSS/SVG/Canvas/GSAP/GLSL）；Three.js/Blender 在 P1。
- 不同画幅需在 `scene(action:"build")` 时按画幅重新编译；导出阶段不改画幅。
- QA 无法自动判断"好不好看"，`notVerified` 字段会明确列出未验证项；必须人在工作台看片、听音。
- 长渲染是异步 Job，客户端需轮询 `render(action:"status")`。
- 未内置 TTS、视频模型或图像模型。

## 开发

```bash
npm run styles:check   # 校验风格库完整性与空模板
npm run check:tools    # 25 个域、legacy 为 0
npm run check:skills   # 第一层：统一存储、生命周期、提升门槛、skill pack
npm run check:library  # 第二层：分类、策展、许可门禁、代码素材确定性
npm run smoke          # 端到端：创建→风格→分镜→渲染→QA→批准→导出
```

所有服务日志写到 **stderr**，stdout 保留给 MCP JSON-RPC。
