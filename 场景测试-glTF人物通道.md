# 场景测试：glTF 人物加载通道

日期：2026-11-30  
验收项目：`p_mx30ftz8a359a9`，终版 `r026`，成片 `~/codevideo-workspace/p_mx30ftz8a359a9/renders/r026/out.mp4`

## 目标

让智能体找到的 3D 人物资产真正进入 MuTracer 路径追踪场景，而不只是记录溯源。用户明确说明这是本地测试、不商业化使用；我们仍只接入来源与许可可核验的资产。

## 实现

- `src/gltf-bridge.entry.js`：Three.js + GLTFLoader + MuTracer UMD 的 `fromTHREEScene`
  - 用 UMD 全局的转换器，避免打包出第二份 MuTracer 类
  - `load(url, opts)` 加载 GLB data URL，按目标身高归一化、按 x/y/z 定位，再转换为 MuTracer meshes
  - 支持 `poseTime` + `clip`：用 `THREE.AnimationMixer` 在固定时间采样骨骼姿态，**渲染前确定，逐帧不变**，保证确定性
- `src/gltf-bridge.bundle.js`：esbuild 预打包产物（778 KB），随路径追踪场景复制到 `scene/gltf-bridge.js`
- `asset.bind(target:"character")` 复制 GLB 到 `scene/assets/`，写入 `spec.pathtrace.character/characterOptions`
- `buildPathtraceScene` 把 GLB 以 data URL 嵌入 HTML，规避 `file://` 下 `fetch()` 限制
- 雨夜女人场景检测到 `characterUrl` 后，跳过程序化人物身体，只保留伞具，并追加 glTF 网格

## 测试的资产

| 资产 | 许可 | 结果 |
|---|---|---|
| tevy Hiker LOD0（女性，CC0，1.5 MB） | CC0 1.0 | **失败**：GLB 使用 KTX2 贴图，file:// 无法加载 transcoder |
| Khronos CesiumMan（CC-BY 4.0） | CC-BY 4.0 | 成功，但为男性 T-pose；用于验证通道 |
| Grab3D Casual Woman light（CC0，8.5 MB） | CC0 1.0 | 成功，女性 T-pose |
| **Grab3D Casual Woman rigged（CC0，13 MB）** | CC0 1.0 | **采用**：女性，行走姿态采样 `clip=0, poseTime=0.4` |

此前接入的 Poly Haven CC0 夜间街道 HDRI 与沥青三张 PBR 贴图继续生效。

## 实测结果

| 项 | 结果 |
|---|---|
| QA | **pass 100** |
| 确定性 | true（72 帧哈希校验） |
| qa.beauty / matrix | 88 / 52，无 blocker |
| 渲染 | 6 秒 / 12 fps / 720p / 48 spp / 72 帧 |
| 导演 | **one-more-pass / ship:false**（P1：风格化人物与写实环境不匹配） |
| manifest | 9 件资产，全部含来源/许可证/SHA-256 |

## 仍然存在的边界

1. 找到的 CC0 人物是风格化造型，不是照片级写实；与真实 HDRI/PBR 环境混搭时质感不一致。
2. 伞具仍是程序化几何，没有真正被 glTF 角色的手握住。
3. KTX2 压缩贴图（常见于现代 glTF）尚未支持；需要在桥里打包 basis transcoder 或改用非 KTX2 版本。
4. 用户提供的 iStock 受限参考图仍未绑定、未进入成片。

## 结论

glTF 人物加载通道已打通并实拍验证：外部 CC0 人物可以经 `asset.add/bind` 进入确定性路径追踪成片。写实度边界现在取决于**资产本身的真实度**，而不是产品流程。
