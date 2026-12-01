// Built-in skill seeds for the unified first layer. Generated from the
// existing method/material/workflow definitions during the v0.13 rebuild;
// these are the only seeds. No legacy library is read at runtime.

export const METHODS = [
  {
    id: 'cinematic-no-text', name: '无文字电影镜头', category: 'story',
    intent: '纯画面电影镜头：不叠加标题/CTA，让主体与环境承担叙事',
    tags: ['cinematic', 'no-text', 'film', '电影感', '写实', '中景', '无字幕', '画面叙事'],
    inputs: { subject: '主体', action: '动作', camera: '镜头运动', ambience: '环境声' },
    steps: ['禁用 hook 文字层与 CTA', 'frame 0 就是完整构图', '主体与环境承担叙事', '用环境声与镜头运动制造节律'],
    outputs: { specPath: 'cinematicNoText' },
    checks: ['hook.text 为空', '画面无文字叠加', '导演能从静帧复述主体与动作'],
    budget: { addedDraws: 0 },
    provenance: 'video-director text policy: no-text + director rubric#hook exception', license: 'MIT-derived'
  },
  {
    id: 'hook-3s', name: '三秒钩子', category: 'story',
    intent: '让观众在前三秒静音也能看懂「这是什么、要做什么」',
    tags: ['hook', 'opening', '可读性', '开场', 'cta'],
    inputs: { hookText: '主承诺文本', cta: '行动号召文本', by: '秒，默认 3' },
    steps: ['把承诺写成一句短句', '在 0.6–1.2s 完成主文本', '在 2.5s 前露出 CTA', 'frame 0 就是完整构图'],
    outputs: { specPath: 'hook' },
    checks: ['hook sheet 中 3 秒内可读', '主文 ≥84px，CTA ≥48px', '对比度 ≥7:1'],
    budget: { addedDraws: 2, addedFrames: 90 },
    provenance: 'video-director §1 + Saltline bounded-brief principle', license: 'MIT-derived'
  },
  {
    id: 'one-idea-turn-payoff', name: '一念一转一击', category: 'story',
    intent: '一支片只有一个主张、一个转折、一个 hero moment',
    tags: ['story', 'turn', 'payoff', 'hero', '叙事'],
    inputs: { idea: '一句话主张', turn: '转折', payoff: '意义落点', heroAt: 'hero moment 秒数' },
    steps: ['写一句话主张', '写出 turn 与 payoff', '把 hero moment 放在 60–90% 处', '结尾回答开头'],
    outputs: { specPath: 'storyArc' },
    checks: ['critic 能从静帧复述主张', 'hero moment 不在前半段被用掉'],
    budget: { addedDraws: 0 },
    provenance: 'video-director §2 + creative-director idea-first', license: 'MIT-derived'
  },
  {
    id: 'three-structures', name: '三结构淘汰法', category: 'story',
    intent: '先写三个候选结构，杀掉两个，避免第一个念头成为套路',
    tags: ['structure', 'benchmark', '创意', '分镜'],
    inputs: { structures: '三个候选结构数组' },
    steps: ['写三种结构', '每种写一句核心动作', '选一个并写下为什么', '记录被杀掉的两个'],
    outputs: { specPath: 'structures' },
    checks: ['treatment 中有 benchmark 与两个被否结构', '与上一支片至少 4 项不同'],
    budget: { addedDraws: 0 },
    provenance: 'video-director §12', license: 'MIT-derived'
  },
  {
    id: 'facts-trace', name: '事实溯源', category: 'story',
    intent: '每个屏幕数字都能追到来源，不编造 UI 或数字',
    tags: ['facts', 'truth', '来源', '数字'],
    inputs: { facts: '事实数组：claim/source/quote/verifiedAt' },
    steps: ['列事实表', '数字只取来源原文', '未完成周期标注', 'manifest 引用 facts'],
    outputs: { specPath: 'facts' },
    checks: ['每个数字 100% 有来源或标注', '没有 label 配在计数中的值上'],
    budget: { addedDraws: 0 },
    provenance: 'video-director §11 + director rubric#truth', license: 'MIT-derived'
  },
  {
    id: 'graybox-stills', name: '灰盒关键帧', category: 'visual',
    intent: '先验证镜头可读性与节奏，再做视觉抛光',
    tags: ['graybox', 'storyboard', '关键帧', '先跑通'],
    inputs: { shots: '需要出图的镜头 id 数组' },
    steps: ['用最简几何出关键帧', '检查文字可读与切点', '确认闭环后再加材质', '保留 known-good'],
    outputs: { specPath: 'graybox' },
    checks: ['每个镜头有落定帧', '切点前后无空白', '闭环可完成后才进入视觉'],
    budget: { addedDraws: 0, addedStills: 8 },
    provenance: 'Saltline build checklist §1–2', license: 'method-derived'
  },
  {
    id: 'procedural-primitive', name: '程序化原语', category: 'visual',
    intent: '用少量可组合原语和固定种子生成高密度画面',
    tags: ['procedural', 'particles', 'geometry', '种子'],
    inputs: { primitives: '原语列表：particles/polygon/wave/grid/lathe' },
    steps: ['选 2–4 个原语', '每个原语独立 mulberry32 种子', '按材质分桶/合并', '限制 draw call'],
    outputs: { specPath: 'primitives' },
    checks: ['同 t 双次渲染哈希一致', 'draw call 在预算内'],
    budget: { addedDraws: 3, addedFrames: 0 },
    provenance: 'Saltline geometry mechanism', license: 'method-derived'
  },
  {
    id: 'material-bake', name: '材质过程烘焙', category: 'visual',
    intent: '材质是参数化过程，不是一张张贴图',
    tags: ['material', 'texture', 'look', '材质'],
    inputs: { families: '材质族名称数组' },
    steps: ['定义 surf(uv) 类过程', '一次烘焙 albedo/ORM/height', 'height 转 normal', '按需生成，不用不烘'],
    outputs: { specPath: 'materialBake' },
    checks: ['材质可复用', '贴图尺寸按质量档位', '无外部贴图文件'],
    budget: { addedDraws: 1, memoryMB: 64 },
    provenance: 'Saltline material mechanism', license: 'method-derived'
  },
  {
    id: 'look-apply', name: '声明式调色层', category: 'visual',
    intent: '改 look 不改场景代码，全片一致',
    tags: ['look', 'grade', '调色', 'bloom'],
    inputs: { preset: 'cinematic/clean/noir/gold' },
    steps: ['选 preset', 'look.set 写入 spec', 'preview.stills 验证', '渲染时统一施加'],
    outputs: { specPath: 'look' },
    checks: ['帧缓存指纹包含 look', '不同 preset 哈希不同'],
    budget: { addedDraws: 4 },
    provenance: 'CodeVideo look layer', license: 'Apache-2.0 (project)'
  },
  {
    id: 'match-cut-ring', name: '位置匹配承接切', category: 'continuity',
    intent: '每个硬切都有一个可说出的物体承接',
    tags: ['continuity', 'transition', '切点', 'ring'],
    inputs: { window: '切点前后秒数，默认 0.6' },
    steps: ['上一镜末尾淡入金色环', '下一镜开头同位置出现', '窗口内插值到下一锚点', '不能同时出现两个'],
    outputs: { specPath: 'matchCut' },
    checks: ['切点 strip 中可见同一物体', 'scope_diff 证明范围外未变'],
    budget: { addedDraws: 1, addedFrames: 36 },
    provenance: 'director rubric#continuity + Saltline continuity', license: 'MIT-derived'
  },
  {
    id: 'score-arc', name: '配乐能量弧', category: 'audio',
    intent: '配乐按段落推进，而不是一个 loop 铺到底',
    tags: ['score', 'music', '和弦', '配乐'],
    inputs: { shape: 'build-resolve / ambient / drive' },
    steps: ['按镜头写 sections', '能量先加法后减法', 'payoff 前留静音', 'two-pass loudnorm'],
    outputs: { specPath: 'scoreArc' },
    checks: ['段落数 = 镜头数', 'LUFS 达标', '波形可见能量变化'],
    budget: { addedEvents: 400 },
    provenance: 'CodeVideo score DSL + video-director §10', license: 'MIT-derived'
  },
  {
    id: 'silence-before-payoff', name: 'payoff 前静音', category: 'audio',
    intent: '最响的瞬间落在 payoff，前面必须有呼吸',
    tags: ['silence', 'payoff', 'impact', '静音'],
    inputs: { at: 'payoff 秒数', seconds: '静音长度，默认 0.4' },
    steps: ['停掉 groove', '移除 payoff 前 riser', 'impact 落在切点', '波形验证'],
    outputs: { specPath: 'payoff' },
    checks: ['波形中可见静音缺口', '最响 100ms 在 payoff'],
    budget: { addedEvents: -20 },
    provenance: 'video-director §10', license: 'MIT-derived'
  },
  {
    id: 'test-matrix', name: '可重复测试矩阵', category: 'qa',
    intent: '把支持组合写下来再测，而不是凭记忆',
    tags: ['qa', 'test', 'matrix', '测试'],
    inputs: { browsers: '浏览器/设备列表', checks: '检查项列表' },
    steps: ['列出支持组合', '每组合测首载/完成/失败/重开/暂停', '记录日期与版本', '区分阻塞与打磨'],
    outputs: { specPath: 'testMatrix' },
    checks: ['矩阵有记录', '阻塞项清零才发布'],
    budget: { addedDraws: 0 },
    provenance: 'Saltline build checklist §6', license: 'method-derived'
  },
  {
    id: 'scope-diff', name: '修复范围证明', category: 'qa',
    intent: '局部修复不能悄悄改到别处',
    tags: ['scope', 'diff', 'revision', '局部'],
    inputs: { revision: '基准 revision' },
    steps: ['写 fix card 限定 scope', '重渲', '逐帧哈希对比', '范围外必须为 0'],
    outputs: { specPath: 'requireScopeDiff' },
    checks: ['outsideScope = 0'],
    budget: { addedDraws: 0 },
    provenance: 'CodeVideo director.scope_diff', license: 'Apache-2.0 (project)'
  },
  {
    id: 'variant-export', name: '多版本派生导出', category: 'delivery',
    intent: '同一支主片派生社媒/横版/方版，而不是重做',
    tags: ['variant', '9:16', 'export', '多版本'],
    inputs: { variants: '画幅列表' },
    steps: ['主片先 ship', '按画幅重新构图或安全区裁剪', '逐版 QA', 'manifest 记录版本'],
    outputs: { specPath: 'outputVariants' },
    checks: ['每版通过安全区检查', 'manifest 列出所有版本'],
    budget: { addedRenders: 2 },
    provenance: 'Adobe Run-Workflow example: 16:9/9:16/1:1', license: 'design-inspired'
  }
];

export const MATERIALS = [
  {
    id: 'skin-sss', name: '程序化皮肤', category: 'skin', model: 'OpenPBR 1.1',
    intent: '柔和的次表面散射 terminator、双瓣高光、毛孔细节，避免塑料感',
    tags: ['skin', 'subsurface', 'sss', '皮肤', '人脸', '双瓣高光'],
    parameters: {
      baseColor: [0.72, 0.48, 0.38],
      roughness: 0.38,
      specularF0: 0.028,
      subsurfaceWeight: 1.0,
      subsurfaceRadius: [1.0, 0.2, 0.1],
      subsurfaceAnisotropy: 0.25,
      specularRoughnessA: 0.18,
      specularRoughnessB: 0.42,
      poreNormalStrength: 0.08,
      wrap: 0.32
    },
    steps: [
      '用几何法线（非 normal map）计算曲率，驱动预积分 SSS LUT',
      'wrap diffuse 用能量守恒形式 (N·L+w)/(1+w)^2',
      '双 GGX lobe 模拟皮脂层 + 角质层',
      '程序化毛孔 normal 只驱动 N·L，不破坏曲率估计'
    ],
    glsl: [
      'float wrapDiffuse(float NoL, float w){ return clamp((NoL+w)/pow(1.0+w,2.0),0.0,1.0); }',
      'float ggx(float NoH,float a){ float a2=a*a; float d=NoH*NoH*(a2-1.0)+1.0; return a2/(3.14159*d*d); }',
      'vec3 skinShade(vec3 n,vec3 v,vec3 l,vec3 albedo,float rough){',
      '  float NoL=dot(n,l), NoV=max(dot(n,v),0.0), NoH=max(dot(n,normalize(l+v)),0.0);',
      '  float diff=albedo*wrapDiffuse(NoL,0.32);',
      '  float spec=0.5*ggx(NoH,rough*0.5)+0.5*ggx(NoH,min(1.0,rough*1.25));',
      '  float sss=pow(clamp(1.0-NoV,0.0,1.0),3.0)*vec3(1.0,0.35,0.22);',
      '  return diff+spec*0.028+sss*0.11;',
      '}'
    ].join('\n'),
    checks: ['terminator 偏红且柔和', '高光不是单一塑料点', '鼻尖/耳廓等薄处有透光感'],
    budget: { shaderCost: 'medium', textures: 0 },
    provenance: 'OpenPBR 1.1 subsurface + Filament wrap/preintegrated + Pixar Foundation for Materials',
    license: 'MIT-derived / OpenPBR ASF'
  },
  {
    id: 'cloth-sheen', name: '程序化织物', category: 'cloth', model: 'OpenPBR 1.1',
    intent: '布料/防风外套的柔软高光与绒毛边缘，避免 GGX 塑料感',
    tags: ['cloth', 'fabric', 'sheen', '织物', '布料', '外套', 'anisotropy'],
    parameters: {
      baseColor: [0.07, 0.16, 0.28],
      roughness: 0.86,
      sheenColor: [0.35, 0.52, 0.75],
      sheenRoughness: 0.5,
      sheenWeight: 0.42,
      subsurfaceColor: [0.10, 0.18, 0.30],
      anisotropy: 0.25,
      weaveScale: 0.65
    },
    steps: [
      '用 Charlie distribution 代替 GGX 计算 grazing sheen',
      'Neubelt visibility 近似纤维多次散射',
      'weave normal/roughness 提供细密织纹',
      '防风尼龙叠加薄 coat，降低 sheen 强度'
    ],
    glsl: [
      'float charlie(float NoH,float a){ float inv=1.0/max(a,0.01); return pow(max(sin(acos(clamp(NoH,0.0,1.0))),0.0),inv); }',
      'float neubelt(float NoL,float NoV){ return 0.25/(NoL+NoV-NoL*NoV+0.001); }',
      'vec3 clothShade(vec3 n,vec3 v,vec3 l,vec3 base,vec3 sheenC){',
      '  float NoL=max(dot(n,l),0.0), NoV=max(dot(n,v),0.0), NoH=max(dot(n,normalize(l+v)),0.0);',
      '  float diff=base*(0.35+0.65*NoL);',
      '  float sh=charlie(NoH,0.5)*neubelt(NoL,NoV)*0.42;',
      '  return diff+sheenC*sh;',
      '}'
    ].join('\n'),
    checks: ['边缘有柔和绒光', '布面不是硬塑料高光', '织纹在近景可辨但不摩尔纹'],
    budget: { shaderCost: 'medium', textures: 0 },
    provenance: 'Filament Cloth / Charlie sheen / OpenPBR fuzz',
    license: 'MIT-derived / OpenPBR ASF'
  },
  {
    id: 'wet-asphalt-lagarde', name: '程序化湿沥青', category: 'ground', model: 'OpenPBR 1.1',
    intent: '孔隙变暗、水膜 coat、水洼与涟漪，霓虹反射 obeys wetness field',
    tags: ['wet', 'asphalt', 'ground', 'puddle', '沥青', '湿地', '反射', '雨夜'],
    parameters: {
      porosity: 0.82,
      albedoDarken: 0.55,
      roughnessDry: 0.74,
      roughnessWet: 0.18,
      coatWeight: 1.0,
      coatRoughness: 0.02,
      puddleCoverage: 0.42,
      puddleScale: 3.0,
      rippleCell: 0.17,
      wetnessFieldShared: true
    },
    steps: [
      '上表面用 domain-warped world noise 生成 puddle mask',
      '湿区 albedo 变暗最多 55%，roughness 按 wetness 插值',
      '水膜作为 coat 层；水洼内 coat roughness≈0.02 且法线压平',
      '涟漪按世界网格扩张；同一 wetness mask 驱动材质/雨滴/车轮'
    ],
    glsl: [
      'float wetness(vec3 p){ return fbm(p.xz*0.35); }',
      'float puddleMask(vec3 p){ float w=fbm(p.xz*0.25+fbm(p.xz*0.1)*2.0); return smoothstep(0.52,0.72,w); }',
      'vec3 wetAsphalt(vec3 p,vec3 n,vec3 refl){',
      '  float w=wetness(p), pm=puddleMask(p);',
      '  vec3 dry=vec3(0.020,0.026,0.038)*(1.0-0.55*w);',
      '  float rough=mix(0.74,0.18,pm);',
      '  vec3 coat=refl*(0.55+0.45*pm);',
      '  return mix(dry,coat,0.30+0.55*pm);',
      '}'
    ].join('\n'),
    checks: ['干湿过渡自然', '水洼有清晰镜面感', '雨滴溅射与视觉湿度位置一致'],
    budget: { shaderCost: 'high', textures: 0 },
    provenance: 'Lagarde wet-surface model + Saltline shared wetness mask + Blender weather-fx',
    license: 'MIT-derived'
  }
];

export const WORKFLOWS = [
  {
    id: 'product-launch-v2', name: '产品发布片', description: '钩子 → 事实 → 灰盒 → Look → 配乐 → 渲染 → QA → 导演证据',
    inputs: ['title', 'brief', 'duration', 'cta', 'facts', 'profile'],
    steps: [
      { id: 'hook', tool: 'skill.apply', methodId: 'hook-3s', args: { hookText: '${title}', cta: '${cta}' } },
      { id: 'facts', tool: 'skill.apply', methodId: 'facts-trace', args: { facts: '${facts}' } },
      { id: 'graybox', tool: 'skill.apply', methodId: 'graybox-stills', args: {} },
      { id: 'look', tool: 'skill.apply', methodId: 'look-apply', args: { preset: 'gold' } },
      { id: 'score', tool: 'skill.apply', methodId: 'score-arc', args: { shape: 'build-resolve' } },
      { id: 'scene', tool: 'scene.build', args: { mode: 'template' } },
      { id: 'render', tool: 'render.start', args: { profile: '${profile}' } },
      { id: 'qa', tool: 'qa.report', args: {} },
      { id: 'evidence', tool: 'director.evidence', args: {} },
      { id: 'gate', tool: 'human.gate', label: '人工审阅 / 导演裁决 / 批准导出' }
    ]
  },
  {
    id: 'explainer-v2', name: '讲解片', description: '一句话主张 → 三结构 → 事实溯源 → 渲染 → QA',
    inputs: ['title', 'brief', 'duration', 'idea', 'profile'],
    steps: [
      { id: 'idea', tool: 'skill.apply', methodId: 'one-idea-turn-payoff', args: { idea: '${idea}' } },
      { id: 'structures', tool: 'skill.apply', methodId: 'three-structures', args: {} },
      { id: 'facts', tool: 'skill.apply', methodId: 'facts-trace', args: { facts: '${facts}' } },
      { id: 'look', tool: 'skill.apply', methodId: 'look-apply', args: { preset: 'clean' } },
      { id: 'scene', tool: 'scene.build', args: { mode: 'template' } },
      { id: 'render', tool: 'render.start', args: { profile: '${profile}' } },
      { id: 'qa', tool: 'qa.report', args: {} },
      { id: 'evidence', tool: 'director.evidence', args: {} },
      { id: 'gate', tool: 'human.gate', label: '人工审阅' }
    ]
  },
  {
    id: 'social-cutdown-v2', name: '社媒竖版切条', description: '承接切 → 多版本 → 9:16 重编译 → 渲染 → QA',
    inputs: ['title', 'brief', 'duration', 'profile'],
    steps: [
      { id: 'aspect', tool: 'spec.set', path: 'aspect', value: '9:16', args: {} },
      { id: 'match', tool: 'skill.apply', methodId: 'match-cut-ring', args: { window: 0.5 } },
      { id: 'variants', tool: 'skill.apply', methodId: 'variant-export', args: { variants: ['9:16', '1:1'] } },
      { id: 'look', tool: 'skill.apply', methodId: 'look-apply', args: { preset: 'cinematic' } },
      { id: 'scene', tool: 'scene.build', args: { mode: 'template' } },
      { id: 'render', tool: 'render.start', args: { profile: '${profile}' } },
      { id: 'qa', tool: 'qa.report', args: {} },
      { id: 'evidence', tool: 'director.evidence', args: {} },
      { id: 'gate', tool: 'human.gate', label: '竖版安全区人工复核' }
    ]
  }
];

// First-party skill seeds for kinds that had no library before the rebuild.
export const EXTRA_SKILLS = [
  {
    id: 'style-neutral', name: '中性风格基准', kind: 'style', category: 'baseline',
    intent: '在没有明确风格要求时，使用中性、可读的默认风格作为起点',
    tags: ['neutral', 'baseline', 'clean'], inputs: {}, steps: ['用 look.presets 的 clean 预设', '文字对比度 ≥3:1'],
    outputs: { specPath: 'look' }, checks: ['无 P0 导演问题', '文字对比度通过'], budget: { addedDraws: 0 },
    provenance: 'codevideo look.presets clean', license: 'MIT'
  },
  {
    id: 'template-three-shot', name: '三镜头模板', kind: 'template', category: 'structure',
    intent: '用钩子 / 展开 / 收束三镜头承载一支短视频',
    tags: ['three-shot', 'template', 'structure'], inputs: { duration: '秒', subject: '主体' },
    steps: ['按 20/55/25 分配时长', '每镜头一句话文案', '切点对齐 BPM'],
    outputs: { specPath: 'shots' }, checks: ['三镜头各有一句话文案', '切点对齐节拍'], budget: { addedFrames: 0 },
    provenance: 'codevideo template compiler', license: 'MIT'
  },
  {
    id: 'audio-score-arc', name: '配乐弧线', kind: 'audio', category: 'score',
    intent: '用 build → resolve 的能量弧线支撑叙事转折',
    tags: ['score', 'arc', 'bgm'], inputs: { shape: 'build-resolve|calm', bpm: '节拍' },
    steps: ['按镜头划分 sections', '前段去掉鼓组', 'hero moment 加 riser/impact', 'master 到 -16 LUFS'],
    outputs: { specPath: 'score' }, checks: ['切点落在节拍网格', '响度 -16 LUFS'], budget: { addedDraws: 0 },
    provenance: 'codevideo score compiler', license: 'MIT'
  },
  {
    id: 'audio-silence-before-payoff', name: '留白先行', kind: 'audio', category: 'score',
    intent: '在 payoff 前留 0.4–0.8 秒静默，让转折更清楚',
    tags: ['silence', 'payoff', 'rhythm'], inputs: { seconds: '静默秒数' },
    steps: ['在 hero moment 前插入静默段', 'payoff 时一次性进入全部声部'],
    outputs: { specPath: 'score.sections' }, checks: ['静默段位于 payoff 前', '无声音重叠'], budget: { addedDraws: 0 },
    provenance: 'video-director silence principle', license: 'MIT-derived'
  },
  {
    id: 'asset-broll-video', name: '生成 B-roll 视频素材', kind: 'asset-production', category: 'video',
    intent: '生成一段可入库复用的 B-roll 视频素材',
    tags: ['b-roll', 'video', 'asset'], inputs: { subject: '主体', duration: '秒', mood: '调性' },
    steps: ['用 template 场景逐帧渲染', 'render.start 导出 MP4', 'probeVideo 读取时长与分辨率', 'library.derive 入池'],
    outputs: { assetKind: 'video' }, checks: ['时长与请求一致', '帧哈希可复现', '许可已声明'], budget: { addedFrames: 72 },
    provenance: 'codevideo renderer + library.derive', license: 'MIT'
  },
  {
    id: 'asset-ambience-audio', name: '生成环境声素材', kind: 'asset-production', category: 'audio',
    intent: '生成一段可入库复用的环境声音频素材',
    tags: ['ambience', 'audio', 'foley', 'asset'], inputs: { mood: '调性', duration: '秒' },
    steps: ['用 score 编译器合成 WAV', 'probeAudio 读取时长', 'library.derive 入池'],
    outputs: { assetKind: 'audio' }, checks: ['时长与请求一致', '响度达标', '许可已声明'], budget: { addedFrames: 0 },
    provenance: 'codevideo score compiler + library.derive', license: 'MIT'
  },
  {
    id: 'asset-still-reference', name: '生成参考静帧素材', kind: 'asset-production', category: 'image',
    intent: '生成一张可入库复用的参考静帧',
    tags: ['reference', 'image', 'asset'], inputs: { subject: '主体', palette: '配色' },
    steps: ['preview.stills 渲染指定时刻', 'library.derive 入池'],
    outputs: { assetKind: 'image' }, checks: ['帧非空白', '许可已声明'], budget: { addedFrames: 1 },
    provenance: 'codevideo preview.stills + library.derive', license: 'MIT'
  }
];
