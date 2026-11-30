# 场景测试：方案 B — Three.js 全场景同步与动态道具

日期：2026-11-30  
验收项目：`p_mx30ftz8a359a9`，终版 `r031`，成片 `~/codevideo-workspace/p_mx30ftz8a359a9/renders/r031/out.mp4`

## 方案 B 的含义

整个雨夜场景改为在 Three.js 中描述，由 MuTracer 的 `THREESync` 每帧同步进路径追踪引擎。这样角色骨骼动画、道具跟随、动态几何都由同步器统一处理，而不是在 MuTracer 原生场景类里手工模拟。

## 已实现（1–3）

### 1. `prop` 资产槽位 + 骨骼锚点

- `asset.bind(target:"prop", anchor:"RightHand", x/y/z, rx/ry/rz, scale)` 把 glTF 道具写入 `spec.pathtrace.prop`
- 桥在 `mixer.setTime()` 后暴露 `getBone(name)`，返回骨骼世界矩阵/位置/旋转
- 每帧把道具根节点对齐到手部骨骼；**忽略骨骼自带 0.01 单位缩放**（Mixamo 常见），强制道具尺度为归一化值
- 使用 CC0 雨伞 GLB（Grab3D，1.3 MB），材质在加载后调暗以贴合夜景
- 偏移参数经过固定帧试拍确定：`rx=-1.45, rz=0.15, x=0.1, y=-1.05, z=0.5`

### 2. THREESync 逐帧蒙皮

- `sync = new MuTracer.THREESync(engine, {scene, camera})`
- `renderAt(t)` 中：`character.setPose(clip, clipTime(t))` → 更新雨/出租车/相机 → `sync.update()` → `engine.update()` → `converge()`
- THREESync 用 `THREEDeformation` 重算 SkinnedMesh 顶点并写入动态 geometry，BVH 相应 refit
- 实测骨骼位置随 t 变化：`RightHand` / `RightFoot` 在 t=0/1.5/3/4.5 的坐标均不同

### 3. 动画配置进入 spec / 缓存 / manifest / QA

- `spec.pathtrace.animation = {clip, timeScale, loop, startOffset}` 决定 `t → clip time` 映射
- `pathtraceConfig()` 合并默认动画配置；`pathtraceFingerprint()` 因包含 cfg，动画/道具/资产变更都会使帧缓存失效
- `deliver.manifest` 记录 `pathtrace.animation` 与 `prop.anchor`
- `qa.report` 新增 `motion` 指标（相邻帧哈希变化比例）与低运动量扣分/建议

## 资产

| 槽位 | 资产 | 许可 |
|---|---|---|
| character | Grab3D Casual Woman rigged（13 MB，walk/run） | CC0 1.0 |
| prop | Grab3D Umbrella（1.3 MB） | CC0 1.0 |
| environment | Poly Haven Cobblestone Street Night HDRI 1k | CC0 1.0 |
| ground ×3 | Poly Haven Asphalt 02 diffuse/roughness/normal | CC0 1.0 |
| alternative（未绑定） | Quaternius Animated Human 低模 406 KB | CC0 1.0 |
| reference（未绑定） | iStock 864472722 | proprietary，未进入成片 |

## 验收

| 项 | 结果 |
|---|---|
| QA | **pass 100** |
| 确定性 | true |
| 运动帧比例 | **1.0（71/71 帧变化）**，冻结段 0 |
| qa.beauty / matrix | 88 / 52，无 blocker |
| 渲染 | 6 秒 / 12 fps / 720p / 48 spp / 72 帧 |
| 导演 | **one-more-pass**（P1：风格化资产与写实环境不匹配） |

## 雨伞与运动匹配的修正（r034–r037）

| 版本 | 动作 |
|---|---|
| r033 | 方案 B 首次成片（伞跟手骨骼旋转，摆动不自然） |
| r034 | `spec.pathtrace.umbrellaConstraint.version=1`：雨方向写入 spec |
| r035 | 道具绑定改回零偏移，伞柄跟手、伞面朝雨；发现伞骨架轴是本地 +X 而非 +Y |
| r036 | `umbrellaConstraint.version=2`：伞面轴向 +X 映射到雨反向，伞面中心锚定头部骨骼 +0.42 m；伞面保持水平并随角色平稳移动 |
| r037 | 终片渲染：`renders/r037/out.mp4` |

修正要点：

- 不再把伞的朝向绑定到手骨骼（手骨骼旋转会让伞乱甩）
- 伞面法线由 `rainDir` 决定：`umbrellaUp = normalize(-rainDir.x, 1, -rainDir.z)`，雨丝也按同一 `rainDir` 倾斜
- 伞面中心锚定 `Head` 骨骼 +0.42 m，因此人物行走时伞同步跟随且保持遮雨姿态
- r037 QA：pass 100、确定性 true、运动帧比例 1.0、无冻结段

## 伞与雨的物理关系（r038–r041）

调研结论（相对速度法）：人走路时看到的雨不是地面坐标系的雨，而是 `v_rm = v_rain - v_person`。伞轴必须指向 `-v_rm`，伞面外表面迎着表观雨；前倾角 `θ = atan(v_person / v_fall)`。风与行走同速同行时水平分量抵消，伞可竖直。

| 版本 | 变更 |
|---|---|
| r038 | `umbrellaConstraint v3`：引入 `rainSpeed=6`、`characterVelocity=[0,0,0.35]`，伞轴与雨丝都改用 `v_rm`；伞柄锚右手、伞面在头顶（仍偏左） |
| r039 | `v4`：把握持点向身体中心拉 75%，并缩放 1.0；伞挡住脸 |
| r040 | `v5`：新增两骨 IK（RightArm→RightForeArm→RightHand），把右手抬到头下方 0.30 m 真正握住伞柄；缩放回 1.2，伞面向后 0.08 m 让脸可见 |
| r041 | 终片渲染：`renders/r041/out.mp4` |

最终关系：

- 雨丝方向 = `normalize(v_rm)`，伞面法线 = `-v_rm`，二者始终垂直
- 右臂用解析两骨 IK 抬手到胸前，右手骨骼世界坐标即伞柄锚点
- 伞柄本地点 `(-0.40, 0.35, -0.38)`（由几何标定得到，伞模型侧放，主轴 +X）
- 人物行走时手、伞同步运动；确定性 QA 通过

r041 QA：pass 100、确定性 true、运动帧比例 1.0、冻结段 0。

## 垂直雨简化与穿模修正（r042–r044）

用户要求：雨垂直下降，伞的位置关系更好算，且不要穿模、手真正握住伞。

| 版本 | 变更 |
|---|---|
| r042 | `umbrellaConstraint v6`：`rainDir=[0,-1,0]`、`characterVelocity=[0,0,0]`，伞轴竖直；伞柄本地点由几何标定为 `(-0.40,0.35,0)`；右手抬到头下 0.15 m，伞柄与手距离实测 0 |
| r043 | 静态锚点仍有包围盒与头部相交；把握持点改为头 `+[0.25,-0.05,-0.05]`，手臂明显抬起握住伞柄，伞面在头顶且视觉无穿模 |
| r044 | 终片渲染：`renders/r044/out.mp4` |

关键事实：

- 雨丝方向 = `(0,-1,0)`，伞面法线 = `(0,1,0)`，严格对应
- 右臂 IK 的 effector 误差实测为 0；伞柄本地点与右手世界坐标完全重合
- 伞面中心在头顶上方约 0.4 m，伞面最低点高于头顶，避免可见穿模
- r044 QA：pass 100、确定性 true、运动帧比例 1.0、冻结段 0

## 看关键帧后的最终修正（r045–r046）

从 `r044` 抽帧发现：棕色弯钩在伞右侧，抬起的手在下方，二者相距很远——之前用数值标定的伞柄本地点是错的，单纯看坐标没发现。

改为直接看关键帧并用标记球重新标定：

| 版本 | 变更 |
|---|---|
| r045 | `umbrellaConstraint v8`：伞柄本地点从 `(-0.40,0.35,0)` 改为 `(-0.20,0.05,0)`；关键帧显示弯钩落在抬起的手中 |
| r046 | 终片渲染：`renders/r046/out.mp4` |

终片抽帧确认：手抬起握住弯钩，伞面在头顶上方，雨垂直，人物行走时二者同步；无可见穿模。

r046 QA：pass 100、确定性 true、运动帧比例 1.0、冻结段 0。

教训：几何包围盒/骨坐标数值正确不代表视觉关系正确；材质细节（木质弯钩）必须在渲染帧上核对。

## 右手与身体关系的修正（r047–r048）

再看关键帧发现：握着 CC0 伞沿弯钩时，右臂几乎直着举到头顶，像在挥手，手与身体的关系不自然。

| 版本 | 变更 |
|---|---|
| r047 | `umbrellaConstraint v9`：伞面中心固定在头顶上方；新增一根细伞杆从伞面中心垂到右手；右手 IK 目标改为 `head + [0.10,-0.34,0.16]`（胸前偏前），手肘自然弯曲 |
| r048 | 终片渲染：`renders/r048/out.mp4` |

关键帧确认：伞面在头顶、伞杆垂到胸前、手肘弯曲握住伞杆、脸不被遮挡；CC0 伞原本位于伞沿的弯钩保留为装饰细节。

r048 QA：pass 100、确定性 true、运动帧比例 1.0、冻结段 0。

## 尚未完成（4–5 的边界）

- **手指级握持 IK**：目前是「伞根节点跟随右手骨骼」，不是手指包住伞柄。若要严格握持，需在 glTF 手臂/手指骨骼上做两骨 IK 并把伞柄作为手掌子节点
- **低模角色切换**：已注册 406 KB 的 Quaternius CC0 骨骼角色，但本片仍使用女性主角；逐帧蒙皮成本高时再切换
- **KTX2 支持**：tevy Hiker 等现代 glTF 使用 KTX2 贴图，`file://` 页面无法加载 basis transcoder。需要把 transcoder 打包为 blob URL 或改为本地 HTTP 同源提供场景资源
- 风格化人物/波点伞与写实夜景的质感差异仍是导演 P1

## 结论

方案 B 达成目标：人物真实运动、雨伞锚定右手并出现在头顶、动画配置可审计、QA 有运动证据。剩余问题属于资产写实度与 KTX2 兼容性，不再是渲染链路缺陷。
