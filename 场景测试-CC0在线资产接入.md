# 场景测试：在线 CC0 资产接入路径追踪

日期：2026-11-30  
验收项目：`p_mx30ftz8a359a9`，终版 `r017`，成片 `~/codevideo-workspace/p_mx30ftz8a359a9/renders/r017/out.mp4`

## 目标

由智能体自行从网上寻找**明确 CC0 / 公有领域**的资产，通过 `asset.add` 注册、核对来源与许可证后绑定，实际进入路径追踪渲染，验证「资产进片」的完整链路。

## 找到的资产（全部来自 Poly Haven，CC0 1.0）

| 槽位 | 资产 | 许可证 | 来源 | 大小 |
|---|---|---|---|---|
| environment | Cobblestone Street Night HDRI (1k) | CC0 1.0 | `https://polyhaven.com/a/cobblestone_street_night` | 1,760,191 B |
| ground/albedo | Asphalt 02 Diffuse (1k) | CC0 1.0 | `https://polyhaven.com/a/asphalt_02` | 731,707 B |
| ground/roughness | Asphalt 02 Roughness (1k) | CC0 1.0 | 同上 | 544,032 B |
| ground/normal | Asphalt 02 Normal GL (1k) | CC0 1.0 | 同上 | 1,240,122 B |

所有直链来自 Poly Haven 官方 API `https://api.polyhaven.com/files/<asset>`；许可证在对应资产页明确标注 CC0。每件资产都记录了 `source / license / author / sha256`，并在 manifest 的 `assetRegistry` 中列出。

## 接入方式

```
asset.add(url=<官方直链>, license="CC0 1.0", source=<资产页>, author="Poly Haven contributors")
asset.bind(target="environment")
asset.bind(target="ground", channel="albedo"|"roughness"|"normal")
scene.build(mode:"pathtrace")
render.start(12fps, 720p)
```

工程实现：

- HDRI 复制到 `scene/assets/`，重建场景时以 data URL 嵌入 HTML，规避 Chrome 对 `file://` 的 `fetch()` 限制；作为 `EnvironmentLight.map` 参与 GI 与湿地面反射，强度 0.45
- 三张贴图同样以 data URL 嵌入，通过 `Image → M.Texture` 赋给沥青材质：`map` / `roughnessMap` / `normalMap`
- `spec.pathtrace.groundTextures` 记录槽位绑定；HDRI 与贴图字节都进入场景指纹与帧缓存，资产变更必然失效旧帧

## 实测结果

| 项 | 结果 |
|---|---|
| QA | **pass 100** |
| 确定性 | true |
| qa.beauty / matrix | 88 / 52，无 blocker |
| 渲染规格 | 6 秒 / 12 fps / 720p / 48 spp / 72 帧 |
| 导演 | **one-more-pass / ship:false**（P1：人物与伞仍为程序化几何） |

画面变化：真实夜间街道环境光让建筑受光、湿地面反射与整体色温明显更可信；沥青粗糙度/法线贴图让地面高光破碎、不再是均匀镜面。

## 边界

- 没有找到可**直接下载、明确 CC0** 的真人 3D 资产；Sketchfab 上的人物/伞模型多数需要 API 授权或非 CC0
- MuTracer 当前场景用原生 scene classes，尚未接入 `THREESync + GLTFLoader`，因此 `character` 槽位目前只记录溯源，不进入渲染
- 用户此前提供的 iStock 受限参考图仍 `restricted`、未绑定、未进入成片

## 结论

智能体自主找资产并直接喂给 CodeVideo 的链路已打通：**只有可核验的 CC0 资产才被允许绑定并进入成片**，全过程有来源、许可证、SHA-256 与 manifest 记录。写实度提升来自真实环境与材质，而不是人物资产；人物仍需授权 3D/glTF 与对应的渲染通道。
