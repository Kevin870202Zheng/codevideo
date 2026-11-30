# CodeVideo 对标 OpenMotion：能力对比与追赶路线

日期：2026-11-30  
依据：OpenMotion 仓库 `4255ce0`（2026-11-30）的架构文档、MCP 契约与 Skill 体系（只读调研）；CodeVideo 当前工作区状态（M1–M3、素材层、glTF 通道、方案 B 均未提交）。

本文只回答两件事：CodeVideo 与 OpenMotion 差在哪里；按什么顺序追平、哪些不追。

---

## 0. 定位差异（先说清楚，再谈追赶）

| | OpenMotion | CodeVideo |
|---|---|---|
| 核心产品 | 可编辑的代码视频 **工作区**（Studio 时间轴 + Agent 协作 + 云端工程） | 确定性的代码视频 **生产后端**（`renderAt(t)` + 证据链 + 人工门禁） |
| 权威源 | HTML/CSS/JS/GSAP 工程（Hyperframes 0.9.7） | `spec.json`（唯一真源）+ `scene/` 程序 |
| 核心保证 | 协作与版本安全（乐观锁、幂等、历史可恢复） | 同一 revision 同一 t 得到同一帧（帧哈希、缓存分区） |
| 部署形态 | 云原生多进程：Hono API + Postgres + Redis/BullMQ + S3 CAS + 远程渲染 worker | 单机 stdio MCP + 本地 Web 工作台（127.0.0.1:4317），工作区在文件系统 |
| 用户 | 团队与个人，多工作区、RBAC | 单用户（创作者本人 + 其 Agent） |

结论：两者不是同一赛道。**不追云原生多租户**；要追的是 OpenMotion 在「单个作品从编辑到交付」这条链上的工程纪律与可用性。

---

## 1. 能力对比（按模块）

图例：✅ 已有　◐ 部分/原型　❌ 没有　— 不适用

| 模块 | OpenMotion | CodeVideo 现状 | 差距等级 |
|---|---|---|---|
| **可编辑时间轴 / 手工编辑** | Studio 完整时间轴、属性面板、合成切换、字幕轨 | 工作台是项目/方法/材质/素材列表；无 NLE 式时间轴 | 大 |
| **写入安全**（乐观锁、幂等） | `expectedRevision`+`expectedVersionId`+`requestId`，失败返回 `applied` | 有 revision 递增；`requestId` 幂等、`expectedRevision` 守卫不统一 | 中 |
| **版本历史与恢复** | 快照、编辑窗口合并、恢复为新版本、历史资源可用性检查 | revision 记录 spec 变更；没有可恢复的文件级快照/恢复工具 | 大 |
| **预览** | 双轨代理（proxy 快速拖动 / 原片导出），预览 origin 隔离 | 帧截图（stills）+ 缓存；无低分辨率拖动预览 | 中 |
| **导出验收** | lint 预检 → 渲染 → ffprobe 规格 → 全解码 → 首中尾 seek | `qa.report`（黑帧/冻结/响度/确定性）+ `qa.matrix` + 导演证据；缺全解码与规格校验 | 中 |
| **Lint / 结构校验** | 固定引擎 `lintProject`，结构错误阻断导出 | `scene.validate`（renderAt 契约、锚点、双渲染哈希）；无统一 lint 命令 | 小 |
| **工程归档** | ZIP 导出/导入，带 manifest + sha256，独立副本，有大小/数量限制 | 无（工作区直接是文件夹） | 中 |
| **MCP 契约** | 22 个域工具，按领域合并；Cloud Streamable HTTP + OAuth/PAT；Resources 承载 workflow 文档 | 约 60+ 工具，粒度细；stdio；Resources 已有 video:// 系列 | 中（工具面过宽） |
| **写入与读取分离** | `get_project` 分页、分段读文件、sync 增量 | 有 `project.get`、`spec.get`；无分段读与增量同步 | 小 |
| **Skill / 方法生态** | 104 个社区 Skill + 9 个核心 Skill + 300+ Motion.md 指南 | 方法库 15 个（method.*）+ 工作流 3 个 + 材质 3 套 + 素材层 | 大（数量），中（结构） |
| **可移植包** | Motion Package v0.2（manifest、hash 清单、依赖） | 无统一包格式 | 中 |
| **模板** | 4 个原生模板 + 300+ 指南 + hosted catalog | 无模板库（有 brief 模板的思路） | 大 |
| **素材与许可** | 模型网关 + 上传 + 代理 + 许可说明（分散） | 素材层 `asset.*` 带许可门禁与 SHA-256（这是 CodeVideo 的优势点之一） | CodeVideo 更严 |
| **模型生成** | Model Gateway（mock 模式可零成本开发）+ 参数 profile | 无内置生成（产品原则：不内置模型，由 Agent 与外部素材提供） | 有意不同 |
| **可观测性 / 遥测** | opt-in Sentry、任务账本、脱敏 | 无 | 小（个人工具可不做） |
| **确定性渲染** | 不作为保证（Canvas/WebGL 要求按 t 确定性，但无帧哈希体系） | ✅ `renderAt(t)` 逐帧确定性、帧缓存分区、双渲染哈希校验 | **CodeVideo 领先** |
| **照片级/3D 能力** | 无原生 3D、无路径追踪 | ✅ MuTracer 路径追踪、glTF 人物、骨骼蒙皮、prop 锚点（实验性，仍有 P1 写实边界） | **CodeVideo 领先** |
| **人工门禁** | 人工审片与版本，`record_review` 不冒充采用 | ✅ `deliver.export` 需工作台 approvalToken；导演 verdict 与 ship 门槛 | **CodeVideo 领先** |
| **方法论显式化** | Motion.md + Skill 文档 | ✅ 方法层、计划层（三结构、benchmark dials）、导演 rubric | CodeVideo 更结构化 |

**一句话判断**：OpenMotion 赢在「工作区可用性与协作纪律」，CodeVideo 赢在「渲染确定性、写实路线与人工门禁」。要追的是前者的纪律部分，并把后者做稳。

---

## 2. 追赶原则

1. **去繁就简优先**：CodeVideo 当前 60+ 工具、多条实验路线（方案 B、路径追踪、glTF、雨夜场景）并存。第一阶段不是加功能，而是收敛：确定一条主链，其余降级为可选后端。
2. **只追纪律，不追规模**：借鉴 revision/幂等/版本恢复/导出验收/归档格式，不追云端多租户、桌面壳、22 个 Agent 适配、社交发布、ASR、游戏/设计工作室。
3. **每个版本必须可验收**：每版有明确的退出标准，并保留「确定性」与「人工门禁」两条不退化的红线。
4. **先提交基线**：当前未提交的改动超过一批（M1–M3、素材层、glTF、方案 B）。任何追赶开始前，先按主题分批提交，建立可回滚点。

---

## 3. 追赶路线（五个大版本）

### v0.5「收敛」——确定主链，砍掉分叉

**状态：已完成（2026-11-30），验收记录见 [版本-v0.5-收敛.md](./版本-v0.5-收敛.md)。实际结果：64 个处理器收敛为 23 个域工具，旧点号名经别名桥继续可用。**

目标：一条可讲清楚的主链：`brief → plan → spec → scene(template|custom) → renderAt → stills/video → QA → director → approval → deliver`。

交付：
- 工具面收敛：把 60+ 个工具按领域合并为约 20 个域工具（如 `project.*`、`spec.*`、`scene.*`、`render.*`、`qa.*`、`director.*`、`deliver.*`、`asset.*`、`method.*`、`workflow.*`）。旧名保留为兼容别名，但文档只写新名。
- 实验路线分级：路径追踪（MuTracer）、glTF/方案 B、雨夜场景 → 标注为 `experimental` 后端，不进主链默认路径；`scene.build` 的 mode 只保留 `template | custom`，`pathtrace` 作为显式可选后端。
- 统一写入守卫：所有写工具都带 `expectedRevision`（可选但推荐）与 `requestId`（幂等）；返回 `applied: true|false|unknown`（借鉴 OpenMotion 错误语义）。
- 基线提交：按主题提交当前全部改动，并在 README 写清「稳定 / 实验」边界。

退出标准：工具数 ≤ 25；`npm run smoke` 通过；主链一条端到端演示（一个 6 秒模板片）可从 brief 跑到 deliver 且 QA pass；实验路线不影响主链。

### v0.6「可回滚」——版本与导出验收

**状态：已完成（2026-11-30）。详见 [版本-v0.6-可回滚.md](./版本-v0.6-可回滚.md)。**

目标：任何一次改动都可以回到过去，任何一个导出都可以被独立验证。

交付：
- **版本快照**：每个 revision 保存 `spec.json` 与 `scene/` 的完整快照（内容哈希去重，存于 `_snapshots/`）；新增 `version.list / version.read / version.restore`，恢复为新 revision（不删除历史）。借鉴 OpenMotion 的「恢复 = 新版本」。
- **历史可用性检查**：快照缺失或哈希不符时 `restorable=false` 并列出受影响文件（OpenMotion 的 `VERSION_NOT_RESTORABLE` 思路）。
- **导出验收增强**：在 `render.start` 之后自动执行 ffprobe（分辨率、fps、时长、音轨）、完整解码、首中尾 seek；结果写入 `renders/<rev>/verify.json`，与现有 `qa.report` 分开记录（技术验证 ≠ 视听验收）。
- **统一 lint**：`scene.validate` 升级为 `project.lint`：结构错误阻断渲染，warning 不阻断；可被 CLI 直接调用。

退出标准：任意历史 revision 可恢复并重新渲染出相同帧哈希；导出自动产出 verify.json；故意损坏的快照被正确标记为不可恢复。

### v0.7「可编辑」——工作台时间轴与双轨预览

**状态：已完成（2026-11-30）。详见 [版本-v0.7-可编辑.md](./版本-v0.7-可编辑.md)。转场时长独立字段未做，见文档第 5 节。**

目标：不靠 Agent 也能在工作台里做基础剪辑（调整镜头时长、顺序、文字、镜头间转场时间），且编辑和 Agent 写入走同一个领域服务。

交付：
- **只读时间轴**先行：读取 `spec.shots`（start/end/camera/text）与 `score` 段落，渲染为轨道；点击可 seek。
- **受控编辑**：拖动镜头边界、改时长、改文字，通过 `spec.set` 同一路径写入（带 expectedRevision），不引入第二套写入逻辑（借鉴 OpenMotion 的 edit-core 原则：手势与 MCP 收敛到同一实现）。
- **双轨预览**：低分辨率 proxy（如 320×180 预渲染序列或 JPEG 条带）用于拖动；原分辨率只在停止时渲染。Proxy 由缓存键 `scene+spec+t` 派生，与最终导出分离。
- **A/B 对比视图**保留并接入版本快照（任意两个 revision 对比）。

退出标准：在工作台完成一次「改时长 + 改文字 + 回退一个版本」，全程不手改 JSON；拖动预览延迟在可接受范围（以实测为准，不预设数字）。

### v0.8「可交换」——素材、方法与工程包

**状态：已完成（2026-11-30）。详见 [版本-v0.8-可交换.md](./版本-v0.8-可交换.md)。方法包只做导出与校验，未做导入安装。**

目标：让创作者的素材、方法、成片工程可以打包、分享、导入，且许可与来源随包走。

交付：
- **素材服务正式化**：在现有 `asset.*` 基础上补齐 SHA-256 去重、引用计数、删除前的引用检查、批量导入（逐项结果，借鉴 OpenMotion 的 `import_assets` 语义）。
- **工程归档**：`project.archive.export / import`，ZIP 含 `manifest.json`（每个文件的 sha256 与大小）、`spec.json`、`scene/`、`assets/`（仅许可允许的）、许可清单；导入生成新身份，不覆盖；有大小与数量上限。
- **方法包（Method Pack）**：参考 Motion Package v0.2 的思路，定义 CodeVideo 的方法包格式（`pack.json` + 方法 + 材质配方 + 示例 spec + 预览 + 证据），支持校验（不解析内容、只校验清单与哈希），不声明渲染质量保证。
- **许可导出**：归档时生成 `NOTICE.md`，列出每个素材的来源与许可；未声明许可的素材拒绝打包。

退出标准：一个项目导出 ZIP 后在另一台目录导入，`project.lint` 与 `render` 结果的帧哈希一致；方法包校验能发现被篡改的文件。

### v0.9「可服务」——可选的多端与远程渲染（按需，不是默认）

目标：只在确有需要时，让同一工程可以被远程 Agent 调用、或在另一台机器渲染。这一步**不是默认目标**，仅当用户场景出现时启动。

交付（可选项，按优先级）：
- **Streamable HTTP MCP** 端点（同一工具集，本地监听，带 PAT 鉴权），与 stdio 并存。
- **渲染 worker 进程**：从归档包取工程，渲染并回传 MP4 与 verify.json，worker 不持有凭据。
- **预览 origin 隔离**（仅当工作台需要嵌入不可信脚本时）。

明确不做：多租户、OAuth 完整实现、计费、社交发布、桌面安装包、Brand Kit 网页抓取、ASR。

退出标准：本地 HTTP MCP 调用与 stdio 调用对同一工程产生相同的 revision 与帧哈希；worker 渲染结果与本地一致。

---

## 4. 不追赶的部分（明确写出）

| OpenMotion 能力 | 不追的理由 |
|---|---|
| Postgres + Redis/BullMQ + S3 CAS 云架构 | 单用户本地工具用文件系统 + 内容哈希已够，额外组件只增加运维 |
| 多工作区、RBAC、团队邀请 | 目标用户不是团队（当前阶段） |
| 22 个 Agent 本地适配、桌面 Electron 壳 | 分发成本高，收益低；Agent 通过 MCP 接入即可 |
| Design Studio、Game Studio、Workflows | 与「代码视频生产后端」定位无关 |
| 社交平台发布、定时发布、效果回收 | 属于运营层；CodeVideo 只交付 MP4 + 证据 |
| Brand Kit 网页抓取、ASR 转录 | 可以用外部工具完成，结果以素材形式进入 |
| 300+ 社区指南与 104 个 Skill 的数量 | 数量不是能力；先把 CodeVideo 自有的 15 个方法做到可复用、可验证 |
| 原生 3D 编辑器 | 不做；glTF/路径追踪作为渲染后端的实验路线保留 |

---

## 5. 从 OpenMotion 借鉴的具体设计（可直接复用的思路）

1. **写入守卫三件套**：`expectedRevision` + `requestId` + `applied` 字段（失败时明确是否已生效）。
2. **恢复 = 新版本**：历史不可变，恢复产生新 revision。
3. **导出验收分层**：lint 预检 → 渲染 → ffprobe → 全解码 → seek；技术通过不等于视听通过。
4. **领域工具合并**：工具数量服从概念数量，而不是服从实现细节。
5. **双轨预览**：拖动用 proxy，停止用原片；两者缓存分离。
6. **手势与 Agent 收敛到同一写入路径**：工作台编辑不另写一套逻辑。
7. **归档格式带清单与哈希**：导入时校验，导入结果是独立副本。
8. **记录真实依据**：`record_review` 只保存真实观察，不替用户声明采用。

---

## 6. 风险与待核对

- OpenMotion 部分文档仍残留本地 BYOK 叙事（如 `docs/model-gateway.md`），以 `docs/product/architecture.md` 为准；本文只采用其中的架构事实。
- 本文中 OpenMotion 的数字（工具数、Skill 数、限制值）来自只读调研与文档引用，落地前应以其仓库当前代码复核。
- CodeVideo 的工具数、功能现状以实际 `tools.js` 注册为准；本文估算为「60+」，v0.5 启动时需先精确盘点。
- 每个版本的数字目标（如拖动延迟）故意不预设，待实测后再定。

---

## 7. 立即可执行的第一步

1. 盘点：导出当前全部注册工具清单，标注「主链 / 实验 / 兼容」三类。
2. 基线提交：按主题分批提交 M1–M3、素材层、glTF 通道、方案 B，每批配上对应测试记录。
3. 写 v0.5 的工具收敛表（旧名 → 新域工具），先不删旧名，只标注废弃。

完成 1–3 后再进入 v0.5 的实现。
