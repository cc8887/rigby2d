/* =========================================================================
 * stages.js — CTA 蒙皮及证据驱动的扩展演示阶段
 *   S1 图元→掩膜     MaskExpand / UseEntireImageAsMask
 *   S2 自动三角化     TriangulateArea/Angle/Edge + 密度自适应 + 手面加密
 *   S3 模板绑定       TemplateBaseType0 人形 + BoneRadius=12 + HeightForScale
 *   S4 双绑 LBS       BoneDoubleBind 2 影响线性混合蒙皮 + Pin(Alt+Q)
 *   S5 FFD            ObjectFFDEditor + FFDPreset + FFDThreshold
 *   S6 Morph          RIMorphComponent.AddKey(smile/blink)
 *   S7 角度联动+弹簧   C0..C315 余弦表 + SpringEditor 惯性
 *   S8 视位口型同步    Image/Viseme 16 视位 + RVisemeSmoothOption 三部件
 *   S9 手部 IK        RHandIkSetting 双骨解析 + 3D Motion 木偶人
 *   S10 关键帧优化     OptimizeMotion.ini Interval=30 + 三通道阈值
 *   S11 角度联动全表   ActorSpriteTranslateAngleLinked.ini 26 主部位 + 15 扩展精灵 = 41 部位 82 表
 *   S12 FreeBone      FreeBone.ini HeightForScale + DefLegLength 重定向
 *   S13 多视角        26→10→6 分类 + SwitchHold + 跨角 FFD
 *   S14 面部标定      四方向混合 + 28 控制 / 198 端点
 *   S15 弹簧模式      指数 / 半衰期 / 阻尼比 + 七种链分布
 *   S16 物件路径      鼠标路径 + 36 缓动 / 四象限波形
 *   S17 组合层序      15×100 前后表 / P-C 补片 / 头转遮罩
 *   S18 视频动捕      33 点逆解 + OneEuro 烘焙（MediaPipe 演示 · 诚实性声明见 hint）
 * ========================================================================= */
window.CTA = window.CTA || {};
(function (NS) {
  "use strict";
  const M = NS.math;
  const SK = NS.skin;
  const R = NS.render;

  function stageList() {
    return [
      { id: "s1", name: "1 · 图元与掩膜", sub: "MaskExpand 膨胀" },
      { id: "s2", name: "2 · 自动三角化", sub: "Delaunay + 质量过滤" },
      { id: "s3", name: "3 · 模板骨骼绑定", sub: "TemplateBaseType0" },
      { id: "s4", name: "4 · 双绑 LBS 蒙皮", sub: "BoneDoubleBind + Pin" },
      { id: "s5", name: "5 · FFD 自由变形", sub: "ObjectFFDEditor" },
      { id: "s6", name: "6 · Morph 变形目标", sub: "RIMorphComponent" },
      { id: "s7", name: "7 · 角度联动 + 弹簧", sub: "360° 头 + SpringEditor" },
      { id: "s8", name: "8 · 视位口型同步", sub: "16 Viseme + Jaw/Lips/Tongue" },
      { id: "s9", name: "9 · 手部 IK 求解", sub: "RHandIkSetting 双骨 IK" },
      { id: "s10", name: "10 · 关键帧优化", sub: "OptimizeMotion + Timeline" },
    { id: "s11", name: "11 · 角度联动全表", sub: "41 部位 V/H 位移表（26 主 + 15 扩展）" },
      { id: "s12", name: "12 · FreeBone 重定向", sub: "DefLegLength 腿长归一" },
      { id: "s13", name: "13 · 多视角与 FFD", sub: "26→10→6 / SwitchHold" },
      { id: "s14", name: "14 · 面部控制标定", sub: "36 Morph + 12 Bone" },
      { id: "s15", name: "15 · 弹簧模式与链条", sub: "3 模式 / 7 分布 / 12 预设" },
      { id: "s16", name: "16 · 物件路径与缓动", sub: "mouse → path / 36 WAVE" },
      { id: "s17", name: "17 · 角度组合层序", sub: "15 对 × 100 / F-B-P-C" },
      { id: "s18", name: "18 · 视频动捕 → 2D 动作", sub: "33 点逆解 + OneEuro 烘焙" }
    ];
  }

  /* ---------------- 参数描述符 ---------------- */
  const PARAMS = {
    spacing:   { label: "网格间距",  min: 8, max: 30, step: 1,   ini: "SmoothTriangulationDensity", note: "演示值 14px" },
    maskExpand:{ label: "蒙版扩展",  min: 0, max: 40, step: 1,   ini: "MaskExpand = 14", note: "膨胀半径 px" },
    curveTol:  { label: "曲线容差",  min: 0, max: 1,  step: 0.05,ini: "CurveErrorTolerance = 0.7", note: "边界点密度" },
    densifyHand:{label: "手部加密",  min: 0, max: 1, step: 1,    ini: "BoneHandSmoothParams.TriangulateEdge = 4", note: "1=开" },
    densifyFace:{label: "面部加密",  min: 0, max: 1, step: 1,    ini: "FacialSmoothParams", note: "1=开" },
    radius:    { label: "骨骼影响半径", min: 4, max: 40, step: 1, ini: "BoneRadius = 12", note: "×角色高度缩放" },
    bindPower: { label: "权重幂次",  min: 1, max: 4,  step: 0.25,ini: "双绑权重衰减（逆向推断）", note: "(1-d/R)^p" },
    motion:    { label: "动作",      select: ["idle", "walk", "run", "jump", "wave", "raise"], ini: "ctBMotion 演示" },
    angleDeg:  { label: "头部角度",  min: -180, max: 180, step: 5, ini: "C0..C315 系数表", note: "滑到 90° 看水平翻转" },
    parallax:  { label: "视差位移",  min: 0, max: 2, step: 0.1,  ini: "FCM_Depth 视差", note: "五官 1.0×系数" },
    ffdAmp:    { label: "FFD 振幅",  min: 0, max: 2, step: 0.05, ini: "FFDPreset 预设权重", note: "呼吸/挤压" },
    ffdRate:   { label: "FFD 速率",  min: 0, max: 8, step: 0.1,  ini: "呼吸频率 Hz", note: "×π" },
    smile:     { label: "Smile Morph", min: 0, max: 1, step: 0.02, ini: "AddKey(mouth_smile)", note: "0..1 权重" },
    blink:     { label: "Blink Morph", min: 0, max: 1, step: 0.02, ini: "AddKey(eye_blink)", note: "0..1 权重" },
    springK:   { label: "弹簧刚度 k", min: 2, max: 60, step: 1,   ini: "SpringEditor 刚度", note: "k↑ 回正快" },
    springC:   { label: "弹簧阻尼 c", min: 0.5, max: 20, step: 0.5, ini: "SpringEditor 阻尼", note: "c↑ 摆动少" },
    viseme:    { label: "视位",       select: ["(None)", "Ah", "B_M_P", "Ch_J", "EE", "Er", "F_V", "Ih", "K_G", "N_NG", "Oh", "R", "S_Z", "T_L_D", "Th", "W_OO"], ini: "Image/Viseme 16 实名", note: "口型位图" },
    visJaw:    { label: "Jaw 强度",   min: 0, max: 2, step: 0.05, ini: "RVisemeSmoothOption.SetStrengthValue(fJaw,…)", note: "下颌开合" },
    visLips:   { label: "Lips 强度",  min: 0, max: 2, step: 0.05, ini: "RVisemeSmoothOption.SetStrengthValue(…,fLips,…)", note: "唇形" },
    visTongue: { label: "Tongue 强度", min: 0, max: 2, step: 0.05, ini: "RVisemeSmoothOption.SetStrengthValue(…,…,fTongue)", note: "舌部" },
    handStr:   { label: "手部旋转强度", min: 0, max: 2, step: 0.05, ini: "RHandStrengthSetting.SetBoneRotateStrength", note: "手链 fStrength" },
    ikChain:   { label: "IK 链",       select: ["both", "left", "right"], ini: "SetIkEffectorBoneNameList", note: "效应骨骼选择" },
    ikRule:    { label: "肘部方向规则", min: -90, max: 90, step: 5, ini: "SetIkSolveLeft/RightElbowDirectionRule", note: "肘外翻角" },
    ikAutoFlip:{ label: "自动翻肘",     min: 0, max: 1, step: 1,   ini: "SetAutoFlipElbowEnable", note: "越中线翻转" },
    ikSquash:  { label: "前臂拉伸",     min: 0, max: 1, step: 1,   ini: "SetSquashForearmEnable", note: "超远伸展" },
    ikLockParent:{ label: "锁父骨骼",   min: 0, max: 1, step: 1,   ini: "SetEffectorIsLockParentBone", note: "仅手骨旋转" },
    ikPuppet:  { label: "2D IK 木偶",    min: 0, max: 1, step: 1,   ini: "3DMotionConvActorColors.ini 配色参考", note: "Canvas 分肢显示" },
    optOn:     { label: "精简启用",     min: 0, max: 1, step: 1,   ini: "OptimizeMotion.ini [Optimize]", note: "reduceKeys 开关" },
    optCh:     { label: "精简通道",     select: ["rotate", "translate", "scale", "FFD"], ini: "Threshold1/2/3·FFD", note: "0.0003/0.005/0.0005/0.1" },
    optMotion: { label: "录制动作",     select: ["wave", "walk", "run", "dance"], ini: "recordCurve", note: "90 帧采样" },
    turnDeg:   { label: "转身角度",     min: -90, max: 90, step: 1, ini: "C0..C315 档间插值", note: "V/H 双通道" },
    spriteExt: { label: "扩展精灵链",   min: 0, max: 1, step: 1,   ini: "SectionName4/5", note: "兔耳3+尾巴9" },
    fbSrc:     { label: "源模板",       select: ["100001", "200001"], ini: "TemplateBaseType0/1", note: "人形/四足" },
    fbDst:     { label: "目标模板",     select: ["100001", "200001"], ini: "TemplateBaseType0/1", note: "人形/四足" },
    fbHeight:  { label: "角色身高",     min: 100, max: 320, step: 10, ini: "HeightForScale=200", note: "缩放基准" },
    multiYaw:  { label: "视角 X", min: -180, max: 180, step: 1, ini: "MultiAngle/DefaultAngleMappingTable.ini X=0..360" },
    multiPitch:{ label: "视角 Y", min: -90, max: 90, step: 1, ini: "MultiAngle/DefaultAngleMappingTable.ini Y=90 Bottom / 270 Top" },
    multiPart: { label: "过渡部位", select: ["body", "foot"], ini: "SmoothFFDMap.ini / SmoothFFDFootMap.ini" },
    multiAuto: { label: "转身播放", min: 0, max: 1, step: 1, ini: "演示驱动（非 CTA 配置）", note: "关闭后拖动 X/Y" },
    faceMode:  { label: "控制模式", select: ["KeyEdit", "Puppet"], ini: "FaceGroup/KeyEdit 与 Puppet（两套不同标定）" },
    faceGroup: { label: "控制组", select: NS.facial ? NS.facial.groupNames() : ["mouth", "jaw"], ini: "FaceGroup 每模式 21 组" },
    faceProfile:{ label: "角色预设", select: ["(group)"].concat(NS.facial ? NS.facial.profiles : []), ini: "FaceProfile 14×6=84 预设" },
    faceXP: { label: "X+ 输入", min: 0, max: 1, step: 0.01, ini: "[X+] 权重（演示归一化输入）" },
    faceXN: { label: "X− 输入", min: 0, max: 1, step: 0.01, ini: "[X-] 权重" },
    faceYP: { label: "Y+ 输入", min: 0, max: 1, step: 0.01, ini: "[Y+] 权重" },
    faceYN: { label: "Y− 输入", min: 0, max: 1, step: 0.01, ini: "[Y-] 权重" },
    faceControl:{ label: "端点控制", select: NS.facial ? NS.facial.controlNames : ["Brow-Deform.01"], ini: "FacialDeform.ini 28 控制名" },
    faceValue:{ label: "变形值", min: -100, max: 100, step: 1, ini: "FacialDeform Min/Def/Max=-100/0/100" },
    facePose: { label: "Morpher 姿态", select: NS.facial ? NS.facial.poses() : ["01_def"], ini: "FacialMorpherAni.ini 58 组姿态全名", note: "逐节点 TRS 读出" },
    springMode:{ label: "强调模式 0/1/2", select: ["0", "1", "2"], ini: "Spring/Setting.ini Position/Rotation Mode=1" },
    springCurve:{ label: "链分布 0..6", select: ["0", "1", "2", "3", "4", "5", "6"], ini: "CurveType: One/Half/Zero/根尾四种线性分布" },
    springPreset:{ label: "弹簧预设", select: NS.spring ? Object.keys(NS.spring.presets) : ["Default", "AngleLimit"], ini: "Spring/ 的 12 JSON" },
    springTarget:{ label: "目标角幅度", min: -30, max: 30, step: 1, ini: "SpringBone.MaxAngle=30（演示激励幅度）" },
    waveEase: { label: "路径缓动", select: NS.wave ? NS.wave.eases().map(e => e.name) : ["TT_LINEAR", "TT_STEP"], ini: "ObjectPuppet [WAVE] 36 枚举 0..35" },
    waveVariant:{ label: "波形变体", select: ["custom", "semicircle", "anticipate", "overshoot", "repeat"], ini: "四象限数学组合（演示）" },
    waveFirst:{ label: "第一象限", select: NS.wave ? NS.wave.eases().map(e => e.name) : ["TT_LINEAR"], ini: "FirstQuadrantTransitionType=0" },
    waveSecond:{ label: "第二象限", select: NS.wave ? NS.wave.eases().map(e => e.name) : ["TT_LINEAR"], ini: "SecondQuadrantTransitionType=0" },
    waveThird:{ label: "第三象限", select: NS.wave ? NS.wave.eases().map(e => e.name) : ["TT_LINEAR"], ini: "ThirdQuadrantTransitionType=0" },
    waveForth:{ label: "第四象限", select: NS.wave ? NS.wave.eases().map(e => e.name) : ["TT_LINEAR"], ini: "ForthQuadrantTransitionType=0（原文拼写）" },
    pathReverse:{ label: "反向路径", min: 0, max: 1, step: 1, ini: "AutoFlip.Threshold=2 / MotionReverseThreshold=1" },
    layerPair:{ label: "部位对", select: NS.layerorder ? NS.layerorder.partPairs : ["269090816_268632064"], ini: "OptimizeLayer*.ini 15 部位对" },
    layerView:{ label: "层序表", select: ["base", "front", "back"], ini: "OptimizeLayer / OptimizeLayerFront / OptimizeLayerBack" },
    layerParentYaw:{ label: "父部位 Y", min: -180, max: 180, step: 1, ini: "Angle 10 的 C0..C315 / Bottom / Top" },
    layerChildYaw:{ label: "子部位 Y", min: -180, max: 180, step: 1, ini: "每对 10×10 精确查表" },
    layerPitch:{ label: "部位 X", min: -90, max: 90, step: 1, ini: "三轴旋转后朝向分类（演示轴约定）" },
    layerRoll:{ label: "部位 Z", min: -180, max: 180, step: 1, ini: "Rz·Ry·Rx 朝向法线（演示）" },
    layerHeadYaw:{ label: "头部左右", min: -90, max: 90, step: 1, ini: "HeadTurnAngleRange LeftMost=-45 RightMost=45（超限钳制）" },
    layerHeadPitch:{ label: "头部上下", min: -90, max: 90, step: 1, ini: "TopMost=45 BottomMost=-45（超限钳制）" },
    vmocapMirror:{ label: "镜像 X",  min: 0, max: 1, step: 1, ini: "bakeClip mirrorX", note: "自拍视频左右翻转" },
    vmocapSwap: { label: "交换 L/R", min: 0, max: 1, step: 1, ini: "bakeClip swapLR", note: "输入左右命名颠倒时" },
    vmocapCutoff:{ label: "minCutoff", min: 0.2, max: 3, step: 0.1, ini: "OneEuroFilter minCutoff=1", note: "Hz 截止频率" },
    vmocapBeta: { label: "beta",     min: 0, max: 0.05, step: 0.001, ini: "OneEuroFilter beta=0.007", note: "速度自适应系数" },
    vmocapLM:   { label: "显示 33 点", min: 0, max: 1, step: 1, ini: "观测散点开关", note: "当前帧 landmarks" },
    speed:     { label: "播放速度",  min: 0, max: 3, step: 0.05,  ini: "—", note: "×时间倍率" }
  };

  /* ---------------- 阶段配置 ---------------- */
  function stageConfig(stageId, P) {
    /* P = 当前参数快照 */
    const triOpts = function () {
      return {
        spacing: P.spacing, maskExpand: P.maskExpand, areaMul: 3, angleParam: 50,
        curveTol: P.curveTol, densifyHand: !!P.densifyHand, densifyFace: !!P.densifyFace, seed: 20261103
      };
    };
    const cfg = {};
    cfg.s1 = {
      title: "阶段 1 · 图元与掩膜（自动蒙皮入口）",
      hint: "CTA 导入 sprite 后自动生成蒙版：解析形状 contains 栅格化 → MaskExpand 形态学膨胀。橙色=蒙版内，青色=sprite 原始轮廓。",
      algo: [
        "1. sprite 图元（圆/胶囊/多边形）数学 contains 栅格化",
        "2. MaskExpand=14 半径膨胀（骨骼基 8 / 手部 8，其余部位 14）",
        "3. 掩膜即蒙皮区域：后续三角化、绑定均在此域内进行",
        "4. UseEntireImageAsMask=false：按 sprite 形状而非整图"
      ],
      evidence: [
        "CTApp.ini §FcmSmoothParams MaskExpand=14",
        "CTApp.ini §BoneBaseSmoothParams MaskExpand=8",
        "CTApp.ini §BoneHandSmoothParams MaskExpand=8",
        "RLImageTriangulate.dll — 三角化引擎"
      ],
      params: ["maskExpand", "spacing", "curveTol"],
      build: function (ctx, t, pipe) { renderStage1(ctx, t, pipe, P); }
    };
    cfg.s2 = {
      title: "阶段 2 · 自动三角化（质量受控 Delaunay）",
      hint: "边界扫描点 + 抖动内部点 → Bowyer-Watson Delaunay → 三重质量过滤（面积/内角/掩膜）。拖动“网格间距”观察密度自适应。",
      algo: [
        "1. 边界过渡点：行列扫描，CurveErrorTolerance 控制间距",
        "2. 内部抖动点：网格 + 0.55 抖动 + 手/面加密区",
        "3. Delaunay 三角化（空外接圆性质）",
        "4. 过滤：area ≤ spacing²×3×1.75，maxAngle ≤ 180−50°=130°，质心+三边中点在掩膜内（防跨区桥接）"
      ],
      evidence: [
        "CTApp.ini TriangulateArea=3 / TriangulateAngle=50",
        "CTApp.ini §BoneHandSmoothParams TriangulateEdge=4",
        "CTApp.ini §SmoothTriangulationDensity 50..2048 / Step=1.3",
        "§SmoothTriangulationAlignment Interval=1.2 DensityTimes=2.0"
      ],
      params: ["spacing", "curveTol", "densifyHand", "densifyFace"],
      build: function (ctx, t, pipe) { renderStage2(ctx, t, pipe, P); }
    };
    cfg.s3 = {
      title: "3 · 模板骨骼绑定（自动，无需手工）",
      hint: "骨骼按生物类型模板自动生成：人形=TemplateBaseType0(0000100001)。骨骼半径 R=12×(身高/200) 自适应缩放。",
      algo: [
        "1. 模板选择：TemplateBaseType0 人形 / 1 四足 / 2、3 功能型",
        "2. HeightForScale=200：半径按实际角色高度归一",
        "3. R_bone = BoneRadius × (角色身高 / 200)，且 ≥ 骨长×0.55",
        "4. 骨骼与网格生成顺序：先网格后骨骼，骨骼自动对位"
      ],
      evidence: [
        "FreeBone.ini §TemplateBaseType0 TypeID=0000100001",
        "FreeBone.ini §BoneRadius Radius=12",
        "FreeBone.ini HeightForScale=200 / Template_Wing_Scale=300",
        "FreeBone.ini §LoadIMotionSetting 狗4.5 马1.415 猫5.8"
      ],
      params: ["radius", "bindPower", "motion", "speed"],
      build: function (ctx, t, pipe) { renderStage3(ctx, t, pipe, P); }
    };
    cfg.s4 = {
      title: "4 · 双绑 LBS 蒙皮 + Pin（核心变形）",
      hint: "每顶点取权重最高的 2 根骨骼线性混合（BoneDoubleBind）：v' = Σ wᵢ(Wᵢv−v)。虚线圈=影响半径；点击网格添加/移除 Pin 固定点（Alt+Q 释放）。",
      algo: [
        "1. 每顶点对每根骨骼计算 w=(1−d/R)^p，d=顶点到骨骼线段距离",
        "2. 取 w 最高的两根 → 归一化 w0+w1=1（双绑）",
        "3. FK：W = W_parent ∘ Rot(joint, δ)",
        "4. LBS：v' = v + w0·(W_b0·v−v) + w1·(W_b1·v−v)",
        "5. Pin：顶点世界坐标锁回初始位置（释放=Alt+Q）"
      ],
      evidence: [
        "CTApp.ini §BoneGizmo BoneDoubleBind*（双绑 gizmo 配色 1,0,0）",
        "CTApp.ini §BoneGizmo BonePin（固定点 gizmo）",
        "HotKeys.ini pBoneEditReleasePinAction=Alt+Q",
        "FreeBone.ini BoneRadius=12"
      ],
      params: ["radius", "bindPower", "motion", "speed"],
      build: function (cfgCtx, tt, pp) { renderStage4(cfgCtx, tt, pp, P); }
    };
    cfg.s5 = {
      title: "5 · FFD 自由变形（骨骼之上的晶格层）",
      hint: "躯干包围盒 4×5 晶格双线性插值变形，叠加在 LBS 之上：呼吸/挤压。OptimizeMotion.ini FFDThreshold=0.1 控制关键帧抽稀。",
      algo: [
        "1. 躯干包围盒 → 4×5 晶格控制点（FFDPreset 分类之一）",
        "2. 控制点正弦驱动（呼吸模拟），位移双线性插值到域内顶点",
        "3. 变形顺序：LBS → FFD（晶格空间为变形后空间）",
        "4. FFDThreshold=0.1：位移 < 0.1 的关键帧被抽稀丢弃"
      ],
      evidence: [
        "HotKeys.ini §ObjectFFDEditor 六类预设 1..6 / M 镜像 / R 重置 / A 平均",
        "CTApp.ini §Style / APData/FFDPreset 预设库",
        "OptimizeMotion.ini FFDThreshold=0.1",
        "3DMotionProperty.ini FFD_Speed=1.5（3D→2D 管线同源）"
      ],
      params: ["ffdAmp", "ffdRate", "motion", "speed"],
      build: function (ctx, t, pipe) { renderStage5(ctx, t, pipe, P); }
 },
    cfg.s6 = {
      title: "6 · Morph 变形目标（网格级第二通道）",
      hint: "morph 通道与骨骼无关：smile/blink 预生成位移场，按权重 w∈[0,1] 直接加到顶点。RIMorphComponent.AddKey(mesh, morph, time, w)。",
      algo: [
        "1. 离线构造 morph 目标：smile（嘴角上扬）、blink（眼睛压扁）",
        "2. 位移场：圆形影响域 + 径向衰减",
        "3. 应用：v' = v + w·Δ_morph(w∈[0,1])",
        "4. AddKey 可按时间轴动画化（演示中用滑杆代替时间轴）"
      ],
      evidence: [
        "RLPy.py:7500 RIMorphComponent.AddKey(strMeshName, strMorphName, kTime, fWeight)",
        "RLPy.py:7539 GetWeight / RemoveAllKeys",
        "APData/Morph 数据目录"
      ],
      params: ["smile", "blink", "motion", "speed"],
      build: function (ctx, t, pipe) { renderStage6(ctx, t, pipe, P); }
    };
    cfg.s7 = {
      title: "7 · 角度联动 + 弹簧骨骼（伪 3D + 惯性）",
      hint: "头部区顶点按 θ 查余弦表压缩 sx(θ)，五官附加视差位移 → 2D 网格模拟 360° 转头。耳朵=弹簧骨骼，受头部运动激励做惯性摆动。",
      algo: [
        "1. sx(θ)：C0..C315 系数表线性插值（1, 0.5, 0, −0.5, −1, …）",
        "2. v.x ← headC.x + (v.x−headC.x)·sx(θ) + shift·featFall(v)",
        "3. featFall：五官盒的 smoothstep 平滑衰减",
        "4. 弹簧：θ̈ = −k·θ − c·θ̇ + excite(头部角速度)，4 段耳朵链"
      ],
      evidence: [
        "ActorSpriteTranslateAngleLinked.ini §285409280_H 眼/§268566528_H 面：C0=1.0 C45=0.5 C90=0 C135=−0.5 C180=−1 …",
        "同表 1117 行全部部位 _H 均为余弦，_V 恒 1.0（垂直不压缩）",
        "CTApp.ini §Eye TranslateWeight=0.8（眼睛随动 0.8×）",
        "HotKeys.ini §SpringEditor pSpringShowBone=B"
      ],
      params: ["angleDeg", "parallax", "springK", "springC", "motion", "speed"],
      build: function (ctx, t, pipe) { renderStage7(ctx, t, pipe, P); }
    };
    cfg.s8 = {
      title: "8 · 视位口型同步（Lipsync 三部件）",
      hint: "16 个实名视位（Image/Viseme 位图）驱动嘴部 morph。RVisemeSmoothOption 将口型分离为 Jaw（下颌开合）/ Lips（唇形）/ Tongue（舌部）三个部件，各强度独立可调并平滑视位间过渡。",
      algo: [
        "1. 视位库：16 个实名 PNG（(None)/Ah/B_M_P/Ch_J/EE/Er/F_V/Ih/K_G/N_NG/Oh/R/S_Z/T_L_D/Th/W_OO）",
        "2. 每视位 → 三通道位移场：Jaw 下颌开合（下唇+下巴下移）/ Lips 唇形（咧宽·圆唇·闭唇）/ Tongue 舌面抬升",
        "3. 应用：v' = v + w·s_ch·Δ_ch(v)，w=视位权重，s_ch=部件强度",
        "4. 平滑：SetStrengthValue(fJaw,fLips,fTongue) 线性插值过渡两个视位关键帧"
      ],
      evidence: [
        "Image/Viseme/ 16 个实名视位 PNG（(None)…W_OO）",
        "RLPy.py:7283 RVisemeSmoothOption.SetStrengthEnable(bJaw,bLips,bTongue)",
        "RLPy.py:7289 RVisemeSmoothOption.SetStrengthValue(fJaw,fLips,fTongue)",
        "RLPy.py:7261 RIAvatarComponent.GetSkinBones（蒙皮骨骼 vs 运动骨骼语义）"
      ],
      params: ["viseme", "visJaw", "visLips", "visTongue", "motion", "speed"],
      build: function (ctx, t, pipe) { renderStage8(ctx, t, pipe, P); }
    };
    cfg.s9 = {
      title: "9 · 手部 IK 求解（双骨解析 + 2D IK 木偶）",
      hint: "RHandIkSetting 双骨解析 IK：拖拽目标 gizmo，肩肘按余弦定理求解，网格经 LBS 实时重蒙皮。肘部方向规则控外翻，自动翻肘应对越中线目标，前臂拉伸允许超远伸展，锁父骨骼退化为仅手骨朝目标。",
      algo: [
        "1. 双骨 IK：cos(肩角) = (L₁²+L₂²−L₂²)/(2·L₁·d)，肘点 E = S + L₁·∠(ST 向量 ± a)",
        "2. 肘部方向规则 SetIkSolveElbowDirectionRule：决定肘在 ST 连线哪一侧（外翻/垂落）",
        "3. SetAutoFlipElbowEnable：目标越过身体中线时翻转肘侧（镜像姿态）",
        "4. SetSquashForearmEnable：d > L₁+L₂ 时肘锁直、手骨按前臂世界仿射拉伸到手",
        "5. SetEffectorIsLockParentBone：锁定上溯——仅手骨旋转对准目标，肩肘不动",
        "6. 求解结果覆盖肩/肘/手世界仿射 → LBS 双绑网格自动重蒙皮"
      ],
      evidence: [
        "RLPy.py:10756 RHandIkSetting 完整 API（EffectorList/ElbowRule/AutoFlip/Squash/LockParent）",
        "RLPy.py:10788 SetIkSolveLeftElbowDirectionRule / SetIkSolveRightElbowDirectionRule",
        "Config/3DMotionConvActorColors.ini 分肢配色（左橙 250,120,10 / 右绿 50,150,0）",
        "Config/HikColors.ini PickBoneDiffuseColor=50,180,220（HIK 拾取青）"
      ],
      params: ["ikChain", "ikRule", "ikAutoFlip", "ikSquash", "ikLockParent", "ikPuppet", "motion", "speed"],
      build: function (ctx, t, pipe) { renderStage9(ctx, t, pipe, P); }
    };
    cfg.s10 = {
      title: "10 · 关键帧优化 × 时间轴（OptimizeMotion × Timeline）",
      hint: "OptimizeMotion.ini 关键帧精简：Interval=30 帧窗口，窗口内样点相对首末键线性插值最大偏差小于通道阈值则删除中间帧（窗口精简流程为演示重建，INI 仅披露 Interval 与阈值）。Timeline.ini 四类轨道可视化精简前后键分布。",
      algo: [
        "1. recordCurve 录制 90 帧曲线（wave/walk/run/dance × rotate/translate/scale/FFD 四通道）",
        "2. reduceKeys：窗口 [i..i+30]，内部样点相对 (i,win) 弦的最大偏差 ≤ 阈值 → 整窗删中间帧",
        "3. 超阈值 → 保留偏差最大点为新键续扫（宁多勿失）",
        "4. 阈值按通道：rotate 0.0003 / translate 0.005 / scale 0.0005 / FFD 0.1",
        "5. Timeline 渲染：红点=原始全帧，绿点=每骨骼独立精简键，红色竖线=当前帧标线"
      ],
      evidence: [
        "Config/OptimizeMotion.ini [Optimize] Interval=30 · Threshold1=0.0003rad(≈0.0172°，安装旁注写 0.05° 自身不一致，实现取有效值 0.0003) · Threshold2=0.005(0.01cm) · Threshold3=0.0005(0.05%) · FFDThreshold=0.1",
        "Config/Timeline.ini [TickTrack] MarkLine=RGB(255,0,0) · TxtColor=RGB(33,33,33) · TxtMinSize=12",
        "Config/Timeline.ini [KeyTrack1] Disable=RGBA(180,180,180,127) · DisableSel=RGBA(180,180,180,178) · TrackBgType=1",
        "四类轨道：KeyTrack1-8 / TransKeyTrack1 / LinkKeyTrack1 / SwitchTrack1（TrackKey=SwitchBtn1）"
      ],
      params: ["optMotion", "optCh", "optOn", "speed"],
      build: function (ctx, t, pipe) { renderStage10(ctx, t, pipe, P); }
    };
    cfg.s11 = {
      title: "11 · 角度联动精灵位移全表（41 部位 × V/H：26 主 + 15 扩展）",
      hint: "ActorSpriteTranslateAngleLinked.ini：转身时每部位精灵按独立 V/H 表位移。_V 全档 1.0（底/顶 0），_H 为余弦八档 1.0/0.5/0/-0.5/-1/-0.5/0/0.5（Bottom=Top=1.0 钳制）。兔耳尾巴级联成次级链。",
      algo: [
        "1. spriteAngleOffset(part, deg)：deg 归一 [0,360)，档位 k=deg/45 线性插值",
        "2. _H 系数经 Bottom/Top=±1.0 钳制后，位移 = (系数−1) × 部位 amp（像素幅度为演示选定值）",
        "3. 五官层（眼/眉/鼻/嘴/发/耳）各自查表 → 差异位移形成透视层次",
        "4. extChainOffset：兔耳 3 节/尾巴 9 节按节级联（累计 × 当前节系数）",
        "5. 无表部位回退 S7 统一 sx 余弦表；位移公式与像素幅度为演示重建，INI 仅披露 V/H 系数表"
      ],
      evidence: [
      "Config/ActorSpriteTranslateAngleLinked.ini 41 部位 82 表：26 主（SectionName1-3）+ 兔耳 6 + 尾巴 9（V 全 1.0 / H 余弦八档）",
        "Sprite ID：Lower Torso 269156352 · Face 268566528 · L Eye 285409280 · Nose 285540352 · Mouth 285605888",
        "扩展精灵：兔耳 268959744..268763136 · 尾巴 270532608..270008320",
        "兔耳 _H 通道 Bottom=Top=1.0（H 系数全程限制 ±1.0）"
      ],
      params: ["turnDeg", "spriteExt", "motion", "speed"],
      build: function (ctx, t, pipe) { renderStage11(ctx, t, pipe, P); }
    };
    cfg.s12 = {
      title: "12 · FreeBone 动作重定向（HeightForScale × DefLegLength）",
      hint: "FreeBone.ini 比例字段演示：HeightForScale=200、人形/四足位移系数 2/5.8、DefLegLength 腿长比。预览始终使用同一人形骨架；切换模板仅改变缩放，不执行跨骨架或 3D 动作重定向。",
      algo: [
        "1. freeBoneScale(height)：scale = height / HeightForScale(200)，翅膀模板 300",
        "2. LoadIMotionSetting：ID100001×2 · ID200001×5.8 · ID300001/2×1（CAT=5.8/DOG=4.5/HORSE=1.415）",
        "3. retargetMotion：位移通道 × dst.legLength/src.legLength × fs.scale（旋转保持；接线为演示重建，_t 后缀约定为演示约定）",
        "4. 权重求和结构：DefLegLength 各条目 length×weight / Σweight，可扩展",
        "5. BoneRadius=12 绑定半径；TemplateBaseType0-3 TypeID 标注"
      ],
      evidence: [
        "Config/FreeBone.ini [CreateFreeBone] HeightForScale=200 · Template_Wing_Scale=300",
        "Config/FreeBone.ini [LoadIMotionSetting] ID100001_TranslateScale=2 · ID200001_TranslateScale=5.8",
        "Config/FreeBone.ini [DefLegLength] ID100001=70.546921(W=1) · ID200001=74.872253(W=1)",
        "Config/FreeBone.ini [BoneRadius] Radius=12 · [TemplateBaseType0-3] TypeID 0000100001/0000200001/0000300001/0000300002"
      ],
      params: ["fbSrc", "fbDst", "fbHeight", "motion", "speed"],
      build: function (ctx, t, pipe) { renderStage12(ctx, t, pipe, P); }
    };
    cfg.s13 = {
      title: "13 · 多视角选择与跨角 FFD 过渡",
      hint: "26→10→6 精确替换网格，15° 保持抑制边界抖动；晶格显示有向角度对及普通/足部强度差异。播放转身或手动拖动 X/Y。",
      algo: ["1. ReplaceMap 的部位角域与 UnitChildID 分类，级联 26/10/6", "2. 旧视角格外扩 SwitchHold_Angle=15°（演示保持策略）", "3. 有向 FFD 表选强度；端点连续插值，方向枚举作二维解释", "4. 插值公式为演示重建；未给出的角度对明确退回线性"],
      evidence: ["MultiAngle/AngleDef.ini [Angle] 26 / [Angle 10] 10", "ReplaceMap.ini [Setup] SwitchHold_Angle=15 Min=0 Max=22", "SmoothFFD*Map.ini UnitCount=48 MinSpaceFrame=4 MaxSpaceFrame=20 KeyProportion=4", "[0] body Smooth/Squash=1/0 · foot=0.6/0.3"],
      params: ["multiYaw", "multiPitch", "multiPart", "multiAuto", "speed"],
      build: function (ctx, t, pipe) { renderStage13(ctx, t, pipe, P); }
    };
    cfg.s14 = {
      title: "14 · 面部控制标定与混合",
      hint: "四方向输入混合成 36 Morph 与 12 Bone 通道，比较 KeyEdit/Puppet 和 84 个角色预设；28 控制按 −100/0/100 端点插值。",
      algo: ["1. 读取 42 份控制组映射与 84 份角色标定", "2. 四方向权重和大于 1 时归一化，保持正负通道值", "3. FacialDeform 逐节点插值 Position/Scale，四元数取最短半球", "4. FacialMorpherAni 58 组姿态 × 117 节点完整 TRS 读出（01_def 基准）", "5. 条形图为完整通道输出；网格和端点投影为演示适配"],
      evidence: ["FaceGroup/KeyEdit/mouth.ini [X+] morph_25=-100 morph_26=100；[X-] 符号相反", "FaceGroup/Puppet/Mouth.ini [X+] 仅 morph_26=100", "KeyEdit/jaw.ini [X+] bone_07=-40 bone_10=-8", "FacialDeform.ini 28 控制名 / 198 端点块；FaceProfile 84 预设", "FacialMorpherAni.ini 58 组姿态 / 117 节点 / 6786 条 TRS（SHA-256 快照）"],
      params: ["faceMode", "faceGroup", "faceProfile", "faceXP", "faceXN", "faceYP", "faceYN", "faceControl", "faceValue", "facePose"],
      build: function (ctx, t, pipe) { renderStage14(ctx, t, pipe, P); }
    };
    cfg.s15 = {
      title: "15 · 弹簧物理模式与链条分布",
      hint: "三种模式并排比较；切换七种根尾分布和十二个预设，观察旋转/位移、重力、限角、伸长与压缩。",
      algo: ["1. 固定步长解析积分：指数衰减 / 半衰期振荡 / 阻尼比振荡", "2. 七种 CurveType 分配姿态和长度刚度", "3. JSON 的 speed/damping 相对 Default 映射（演示解释）", "4. 重力与正负限角，Stretch/Squash 百分比限制链长", "5. 半径 0.1 只作可视提示；积分公式为演示重建"],
      evidence: ["Spring/Setting.ini Mode=1；枚举 0/1/2", "Preset_Default Frequency=5 HalfLife=0.1 DampingRatio=0.5 ExponentialHalfLife=0.02", "CurveType=0..6；Root_CollisionRadius=0.1", "AngleLimit.json ±5°；Light/Weight gravity=+1000/-1000；Stretch/Squash=100"],
      params: ["springMode", "springCurve", "springPreset", "springTarget", "speed"],
      build: function (ctx, t, pipe) { renderStage15(ctx, t, pipe, P); }
    };
    cfg.s16 = {
      title: "16 · 物件路径驱动与 36 缓动",
      hint: "在画布拖动绘制鼠标路径；原始线与 0.03 简化线对照，角色沿点到点路径移动。选择 36 缓动和四象限波形。",
      algo: ["1. WAVE 0..35 完整枚举；Linear 线性，Step 在终点前保持", "2. 鼠标采样 → RDP 简化（0.03×路径包围盒对角线，演示单位解释）", "3. 弧长驱动与缓动，翻转阈值 2 / 反向阈值 1", "4. 四象限各自选曲线，组合 semicircle/anticipate/overshoot/repeat", "5. 曲线是数学重建；INI 只给名称、枚举和参数"],
      evidence: ["ObjectPuppet/Setting.ini [WAVE] TT_LINEAR=0 TT_STEP=1 … TT_EASE_IN_OUT_BOUNCE=35", "[ConvertToBezierPath] Threshold=0.03", "[AutoFlip] Threshold=2 MotionReverseThreshold=1", "[InputDevice] deviceMode=mouse path_mode_period=30"],
      params: ["waveEase", "waveVariant", "waveFirst", "waveSecond", "waveThird", "waveForth", "pathReverse", "speed"],
      build: function (ctx, t, pipe) { renderStage16(ctx, t, pipe, P); }
    };
    cfg.s17 = {
      title: "17 · 角度组合层序表、补片与面部遮罩",
      hint: "三轴朝向分成 10 角，父/子组合精确查 15×100 表；切换 base/front/back 比较层序。头转 ±45° 钳制，五个精灵裁剪在 Face 内。",
      algo: ["1. 三轴旋转法线 → 10 角分类 → 父/子 100 组合索引", "2. base/front/back 各自查 F/B；Patch 查 P/C（演示解释父/子侧）", "3. 有向约束稳定排序，冲突显式返回", "4. 头转范围 ±45°，方向层序照原表，MaskedSprites 在 Face 上裁剪", "5. Replace: Rotate/Scale/Deform 取内容；Translate 取角色"],
      evidence: ["OptimizeLayer.ini / OptimizeLayerFront.ini / OptimizeLayerBack.ini / OptimizePatch.ini 各 15 对×100=1500 项", "FacialSmoothAngleDataPreset.ini HeadTurnAngleRange=-45..45", "[Mask] Left Brow,Right Brow,Left Eye,Right Eye,Mouth", "[Layer] 四方向顺序；[Replace] Rotate=true Translate=false Scale=true Deform=true"],
      params: ["layerPair", "layerView", "layerParentYaw", "layerChildYaw", "layerPitch", "layerRoll", "layerHeadYaw", "layerHeadPitch"],
      build: function (ctx, t, pipe) { renderStage17(ctx, t, pipe, P); }
    };
    cfg.s18 = {
      title: "18 · 视频动捕 → 2D 动作（离线烘焙管线）",
      hint: "视频观测经异常方向清理、世界方向双向平滑，再求局部关节角并烘焙。遮挡后渐进恢复；角色保持骨长。此为 MediaPipe 视频转 2D 演示，未实现原生 3D 动作文件导入或 CTA5 的 3D 投影转换。",
      algo: [
        "1. 归一化 33 点 ×宽高 → 像素 → mirrorX / swapLR 侧向映射",
        "2. 骨方向 atan2 → unwrapNear 累积角 → 父子相减得局部增量（F01/F02/F03 修正）",
        "3. 真实视频：短投影/异常方向清理 → 世界方向按度双向 OneEuro → 局部角；遮挡恢复渐入，角速度上限 1080°/s；合成演示保留原局部角滤波",
        "4. gap 后处理：短 gap（≤0.2s）展开角线性插补；长 gap 分段；整帧无效 held 冻结上一行",
        "5. reduceKeys 按段精简（Interval=30 滑窗弦偏差 ≤ rotate thr=0.0003）",
        "6. bakeClip 结果经 registerMotion 注册为动作，Pipeline.deform 统一播放（F07 注册表分发）"
      ],
      evidence: [
        "MediaPipe Pose Landmarker 33 点拓扑（浏览器端演示集成，非 CTA5 原生）",
        "OneEuroFilter minCutoff=1Hz / beta=0.007 / dCutoff=1Hz（报告 6.2）",
        "codex 核验 F01-F08 修正全部落实（.agent/codex_vmocap_review.md）",
        "诚实性：原版无内置视频解析器；MotionLIVE2D 为外部设备接入层"
      ],
      params: ["vmocapMirror", "vmocapSwap", "vmocapCutoff", "vmocapBeta", "vmocapLM", "speed"],
      build: function (ctx, t, pipe) { renderStage18(ctx, t, pipe, P); }
    };
    return cfg[stageId] || null;
  }

  /* ---------------- S1：掩膜 ---------------- */
  function renderStage1(ctx, t, pipe, P) {
    R.drawBackground(ctx);
    const mr = pipe.mesh;
    R.drawMask(ctx, mr, P.maskExpand);
    R.drawShapesOutline(ctx, mr.shapes);
    R.drawTag(ctx, "sprite primitives → mask (alpha=" + 64 + ")", 14, 18, "#c9d6e3");
    R.drawTag(ctx, "MaskExpand = " + P.maskExpand, 14, 40, "#ff9f43");
  }

  /* ---------------- S2：三角化 ---------------- */
  function renderStage2(ctx, t, pipe, P) {
    R.drawBackground(ctx);
    const mr = pipe.mesh;
    R.drawMesh(ctx, mr, mr.verts, { fill: true, wire: true, fillAlpha: 0.55, domColor: null });
    const hb = NS.mesh.taggedBBox(mr.shapes, "hand", 8);
    ctx.strokeStyle = "rgba(74,222,128,0.6)";
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(hb.x0, hb.y0, hb.x1 - hb.x0, hb.y1 - hb.y0);
    const fb = NS.mesh.taggedBBox(mr.shapes, "face", 10);
    ctx.strokeStyle = "rgba(255,224,102,0.6)";
    ctx.strokeRect(fb.x0, fb.y0, fb.x1 - fb.x0, fb.y1 - fb.y0);
    ctx.setLineDash([]);
    R.drawTag(ctx, "hand densify f=0.55 (TriangulateEdge=4)", hb.x0, hb.y0 - 8, "#4ade80");
    R.drawTag(ctx, "face densify f=0.6 (FacialSmoothParams)", fb.x0, fb.y1 + 6, "#ffe066");
    R.drawTag(ctx, "verts=" + mr.stats.verts + " tris=" + mr.stats.tris + " ms=" + mr.stats.ms + " maxAng=" + mr.stats.maxAngle, 14, 18, "#00e5ff");
  }

  /* ---------------- S3：模板骨骼 ---------------- */
  function renderStage3(ctx, t, pipe, P) {
    R.drawBackground(ctx);
    const mr = pipe.mesh;
    R.drawMesh(ctx, mr, mr.verts, { fill: true, wire: false, fillAlpha: 0.35 });
    const pose = SK.poseMotion(P.motion, t);
    const fk = SK.computeWorld(pose.d, pose.rx, pose.ry, null);
    R.drawRadius(ctx, pipe.binding);
    R.drawBones(ctx, fk, { labels: false });
    /* BoneTip（BoneTip.lua 1:1）：跟随 head 骨骼 tip 的名字提示框 */
    const ht = fk.tips.head;
    R.drawBoneTip(ctx, ht.x, ht.y, "head");
    const k = pipe.binding.scale;
    R.drawTag(ctx, "TemplateBaseType0 humanoid · R = " + P.radius + "×" + k.toFixed(2) + " = " + (P.radius * k).toFixed(1), 14, 18, "#ff9f43");
    R.drawTag(ctx, "BoneRadius=12 HeightForScale=200 → per-bone R≥0.55×len", 14, 40, "#66788c");
  }

  /* ---------------- S4：双绑 LBS ---------------- */
  function renderStage4(ctx, t, pipe, P) {
    R.drawBackground(ctx);
    const mr = pipe.mesh;
    const res = pipe.deform(t, {
      motion: P.motion, useLBS: true, useSpring: true, dt: 0.016,
      springK: P.springK, springC: P.springC
    });
    R.drawMesh(ctx, mr, res.verts, { fill: true, wire: true, fillAlpha: 0.6, domColor: pipe.binding.triDom });
    R.drawBindLinks(ctx, mr, pipe.binding, res.verts, res.fk, 150);
    R.drawBones(ctx, res.fk, {});
    R.drawPins(ctx, pipe.pins, res.verts);
    const j = res.fk.joints.handR;
    R.drawTag(ctx, "double-bind LBS · motion=" + P.motion + " · pins=" + pipe.pins.size, 14, 18, "#00e5ff");
    R.drawTag(ctx, "click mesh to add/remove Pin (Alt+Q release)", 14, 40, "#ff5c5c");
  }

  /* ---------------- S5：FFD ---------------- */
  function renderStage5(ctx, t, pipe, P) {
    R.drawBackground(ctx);
    const mr = pipe.mesh;
    const res = pipe.deform(t, {
      motion: P.motion, useLBS: true, useFFD: true, useSpring: true,
      ffdAmp: P.ffdAmp, ffdRate: P.ffdRate, dt: 0.016, springK: P.springK, springC: P.springC
    });
    R.drawMesh(ctx, mr, res.verts, { fill: true, wire: true, fillAlpha: 0.6, domColor: pipe.binding.triDom });
    R.drawBones(ctx, res.fk, {});
    R.drawLattice(ctx, pipe.lattice, SK.latticeDisp(pipe.lattice, t, P.ffdAmp, P.ffdRate));
    /* FFD 控制点精灵（FFDCircle.lua 1:1）：9×9 三态 + SetRect 外扩命中框
     * CLICK 态（橙）标记呼吸相位峰值控制点，NORMAL 态（紫）为其余 */
    const disp = SK.latticeDisp(pipe.lattice, t, P.ffdAmp, P.ffdRate);
    const cpts = pipe.lattice.pts.map(function (p, i) {
      const d = disp[i];
      const isClick = d.y > 0 && i % (pipe.lattice.cols + 1) === Math.round(pipe.lattice.cols / 2);
      return { x: p.x + d.x, y: p.y + d.y, state: isClick ? 2 : (d.x > 0 ? 1 : 0) };
    });
    R.drawFFDCircles(ctx, cpts);
    /* 相机工具条（3DMotionConvertor.lua 1:1）：35×200 面板 + 五按钮 + Link */
    R.drawCamToolbar(ctx, 14, 42);
    R.drawTag(ctx, "FFD 4×5 lattice on torso · LBS→FFD order", 14, 18, "#b085ff");
    R.drawTag(ctx, "amp=" + P.ffdAmp.toFixed(2) + " rate=" + P.ffdRate.toFixed(1) + " · FFDThreshold=0.1", 14, 40, "#66788c");
  }

  /* ---------------- S6：Morph ---------------- */
  function renderStage6(ctx, t, pipe, P) {
    R.drawBackground(ctx);
    const mr = pipe.mesh;
    const res = pipe.deform(t, {
      motion: P.motion, useLBS: true, useMorph: true, useSpring: true,
      smile: P.smile, blink: P.blink, dt: 0.016, springK: P.springK, springC: P.springC
    });
    R.drawMesh(ctx, mr, res.verts, { fill: true, wire: true, fillAlpha: 0.6, domColor: pipe.binding.triDom });
    R.drawMorphMask(ctx, res.verts, pipe.morphs, ["rgba(74,222,128,0.95)", "rgba(255,224,102,0.95)"]);
    R.drawBones(ctx, res.fk, {});
    const head = res.fk.tips.head;
    const hx = head.x - 64, hy = head.y - 78;
    ctx.save();
    R.drawTag(ctx, "smile=" + P.smile.toFixed(2), hx, hy, "#4ade80");
    R.drawTag(ctx, "blink=" + P.blink.toFixed(2), hx, hy + 22, "#ffe066");
    R.drawTag(ctx, "AddKey(mesh,morph,t,w)", hx, hy + 44, "#66788c");
    ctx.restore();
  }

  /* ---------------- S7：角度联动 + 弹簧 ---------------- */
  function renderStage7(ctx, t, pipe, P) {
    R.drawBackground(ctx);
    const mr = pipe.mesh;
    const res = pipe.deform(t, {
      motion: P.motion, useLBS: true, useSpring: true, useAngle: true,
      headTurn: P.angleDeg, parallax: P.parallax,
      dt: 0.016, springK: P.springK, springC: P.springC
    });
    R.drawMesh(ctx, mr, res.verts, { fill: true, wire: true, fillAlpha: 0.6, domColor: pipe.binding.triDom });
    R.drawBones(ctx, res.fk, {});
    R.drawAngleBox(ctx, res.angle);
    R.drawSxCurve(ctx, 14, 470, P.angleDeg);
    R.drawSpringMeter(ctx, res.springE);
    R.drawTag(ctx, "angle=" + P.angleDeg + "°  sx=" + (res.angle ? res.angle.sx.toFixed(2) : "-"), 14, 18, "#ff9f43");
  }

  /* ---------------- S8：视位口型同步 ---------------- */
  function renderStage8(ctx, t, pipe, P) {
    R.drawBackground(ctx);
    const mr = pipe.mesh;
    const res = pipe.deform(t, {
      motion: P.motion, useLBS: true, useSpring: true, useViseme: true,
      viseme: P.viseme, visJaw: P.visJaw, visLips: P.visLips, visTongue: P.visTongue,
      dt: 0.016, springK: P.springK, springC: P.springC
    });
    R.drawMesh(ctx, mr, res.verts, { fill: true, wire: true, fillAlpha: 0.6, domColor: pipe.binding.triDom });
    R.drawBones(ctx, res.fk, {});
    /* 嘴部视位域三通道高亮：Jaw 绿 / Lips 黄 / Tongue 青 */
    const V = pipe.visemes;
    if (P.viseme && P.viseme !== "(None)" && V && V.morphs[P.viseme]) {
      const ch = V.morphs[P.viseme];
      const cols = { jaw: "rgba(74,222,128,0.95)", lips: "rgba(255,224,102,0.95)", tongue: "rgba(0,229,255,0.95)" };
      for (let c = 0; c < 3; c++) {
        const key = ["jaw", "lips", "tongue"][c];
        const arr = ch[key];
        if (!arr) continue;
        ctx.fillStyle = cols[key];
        for (let vi = 0; vi < arr.length; vi++) {
          if (arr[vi]) ctx.fillRect(res.verts[vi].x - 1.4, res.verts[vi].y - 1.4, 2.8, 2.8);
        }
      }
      /* 视位参数读数 */
      const d = V.defs[P.viseme];
      const mc = NS.skin.MOUTH.c;
      R.drawTag(ctx, "viseme=" + P.viseme + "  jaw=" + d.jaw.toFixed(2) + " lipW=" + d.lipW.toFixed(2) + " puck=" + d.puck.toFixed(2) + " tongue=" + d.tongue.toFixed(2), 14, 18, "#00e5ff");
      R.drawTag(ctx, "strength: Jaw=" + P.visJaw.toFixed(2) + " Lips=" + P.visLips.toFixed(2) + " Tongue=" + P.visTongue.toFixed(2), 14, 40, "#4ade80");
      R.drawTag(ctx, "v' = v + w·s_ch·Δ_ch  (RVisemeSmoothOption)", mc.x - 120, mc.y + 46, "#66788c");
    } else {
      R.drawTag(ctx, "viseme=(None) — 选择视位查看口型 morph", 14, 18, "#66788c");
    }
    /* 底部视位条带：16 视位实名（Image/Viseme） */
    const names = NS.skin.VISEME_NAMES;
    const bx = 14, by = 588, cw = 26;
    for (let i = 0; i < names.length; i++) {
      const x = bx + i * cw;
      const on = names[i] === P.viseme;
      ctx.fillStyle = on ? "#ff9f43" : "rgba(20,27,36,0.92)";
      ctx.fillRect(x, by, cw - 3, 30);
      ctx.strokeStyle = on ? "#ff9f43" : "rgba(102,120,140,0.5)";
      ctx.strokeRect(x + 0.5, by + 0.5, cw - 4, 29);
      ctx.fillStyle = on ? "#0b0f14" : "#c9d6e3";
      ctx.font = "7.5px Consolas"; ctx.textAlign = "center";
      ctx.fillText(names[i].slice(0, 5), x + (cw - 3) / 2, by + 19);
      ctx.textAlign = "left";
    }
    R.drawTag(ctx, "Image/Viseme · 16 named visemes", bx, by - 16, "#66788c");
  }

  /* ---------------- S9：手部 IK ---------------- */
  /* IK 目标状态（拖拽交互） */
  const IK_STATE = {
    targetL: { x: 300, y: 320 },
    targetR: { x: 560, y: 320 },
    drag: null
  };
  function renderStage9(ctx, t, pipe, P) {
    R.drawBackground(ctx);
    const mr = pipe.mesh;
    /* 目标轻微浮动（未拖拽时的演示驱动） */
    const fl = Math.sin(t * 0.8) * 6;
    const TL = { x: IK_STATE.targetL.x, y: IK_STATE.targetL.y + fl };
    const TR = { x: IK_STATE.targetR.x, y: IK_STATE.targetR.y - fl };
    const res = pipe.deform(t, {
      motion: P.motion, useLBS: true, useSpring: true, useIK: true,
      chain: P.ikChain, ruleDeg: P.ikRule, autoFlip: !!P.ikAutoFlip,
      squash: !!P.ikSquash, lockParent: !!P.ikLockParent,
      targetL: TL, targetR: TR,
      dt: 0.016, springK: P.springK, springC: P.springC
    });
    R.drawMesh(ctx, mr, res.verts, { fill: true, wire: true, fillAlpha: 0.6, domColor: pipe.binding.triDom });
    if (P.ikPuppet) R.drawIKPuppet(ctx, res.fk);
    R.drawBones(ctx, res.fk, {});
    R.drawIKChains(ctx, res.ik);
    R.drawIKTarget(ctx, TL, "#ff9f43", "IK L");
    R.drawIKTarget(ctx, TR, "#4ade80", "IK R");
    /* 求解信息面板 */
    let ix = 14, iy = 18;
    R.drawTag(ctx, "RHandIkSetting · two-bone analytic IK", ix, iy, "#00e5ff");
    iy += 23;
    if (res.ik && res.ik.chains.length) {
      for (let i = 0; i < res.ik.chains.length; i++) {
        const c = res.ik.chains[i];
        const side = c.chain.side === "L" ? "L" : "R";
        const mode = c.locked ? "lockParent" : (c.stretched ? "squash" : (c.clamped ? "clamp" : "solve"));
        R.drawTag(ctx, "chain " + side + " · d=" + c.d.toFixed(0) + "/" + c.reach.toFixed(0) + "px · " + mode, ix, iy, c.chain.side === "L" ? "#ff9f43" : "#4ade80");
        iy += 23;
      }
    }
    R.drawTag(ctx, "drag orange/green target · rule=" + P.ikRule + "° flip=" + (P.ikAutoFlip ? "on" : "off") + " squash=" + (P.ikSquash ? "on" : "off"), ix, iy, "#66788c");
  }

  /* ---------------- S10：关键帧优化 × 时间轴 ---------------- */
  function renderStage10(ctx, t, pipe, P) {
    R.drawBackground(ctx);
    const mr = pipe.mesh;
    const frames = 90;
    const frame = Math.floor((t * 30) % frames);
    /* 上：动作网格播放（与曲线录制同一动作） */
    const res = pipe.deform(t, { motion: P.optMotion || "walk", useLBS: true, useSpring: true, dt: 0.016, springK: P.springK, springC: P.springC });
    R.drawMesh(ctx, mr, res.verts, { fill: true, wire: true, fillAlpha: 0.6, domColor: pipe.binding.triDom });
    R.drawBones(ctx, res.fk, {});
    /* 录制曲线并精简（平坦段删空 + 摆动段整窗保留对比） */
    const bones = ["chest", "foreR", "handR"];
    const ch = P.optCh || "rotate";
    const curves = SK.recordCurve(P.optMotion || "walk", bones, frames, ch);
    const thr = SK.MOTION_OPT.channelThreshold(ch);
    /* 时间轴轨道：四类（KeyTrack 分组 / TransKeyTrack / LinkKeyTrack / SwitchTrack）
     * D04：底层红键恒为原始全帧（optOn 关闭时不再把精简键当原始帧显示）；
     * 精简后绿键按骨骼独立计算（不同骨骼精简结果不同），存入 track.cmp */
    const tracks = [];
    const allKeys = Array.from({ length: frames }, function (_, i) { return i; });
    const reduced = bones.map(function (b) { return SK.reduceKeys(curves[b], thr); });
    for (let bi = 0; bi < bones.length; bi++) {
      tracks.push({
        name: bones[bi] + (bi === 0 ? "  [Caption2]" : ""),
        type: bi === 0 ? "Key" : bi === 1 ? "Trans" : "Link",
        caption: bi === 0,
        keys: allKeys,
        cmp: P.optOn ? { keys: reduced[bi].keys } : null
      });
    }
    /* SwitchTrack：整段开关（单键） */
    tracks.push({ name: "IK switch", type: "Switch", keys: [0, 45, 89], disabled: !P.optOn });
    /* 双层渲染：底=原始全帧（红），上=每骨骼独立精简键（绿） */
    const red0 = reduced[0];
    R.drawTimeline(ctx, tracks, frame, null, { x: 40, y: 404, w: 820, h: 130, rowH: 22 });
    /* 统计面板 */
    const before = frames, after = red0.keys.length;
    R.drawTag(ctx, "OptimizeMotion · Interval=" + SK.MOTION_OPT.Interval + " · " + ch + " thr=" + thr, 14, 18, "#00e5ff");
    R.drawTag(ctx, "keys " + before + " → " + after + "  (" + (100 * after / before).toFixed(1) + "% · 压缩 " + (100 - 100 * after / before).toFixed(0) + "%)", 14, 41, "#00c07f");
    R.drawTag(ctx, "maxDev=" + red0.maxDev.toFixed(6) + (red0.maxDev <= thr ? " ≤ " : " > ") + "thr=" + thr + "  ·  maxDevOf 实测最终相邻对偏差", 14, 64, red0.maxDev <= thr ? "#ffe066" : "#ff6b6b");
    R.drawTag(ctx, "record: " + (P.optMotion || "wave") + " @30fps × " + frames + "f · " + bones.join("/") + " · 通道 " + ch + (ch === "rotate" ? "（骨骼旋转 rad）" : ch === "translate" ? "（关节世界 Y）" : ch === "scale" ? "（骨长比）" : "（晶格位移模长）"), 14, 87, "#66788c");
  }

  /* ---------------- S11：角度联动精灵位移全表 ---------------- */
  const EXT_CHAIN_L = ["EarExtL3", "EarExtL2", "EarExtL1"];
  const EXT_CHAIN_R = ["EarExtR3", "EarExtR2", "EarExtR1"];
  const EXT_TAIL = ["Tail9", "Tail8", "Tail7", "Tail6", "Tail5", "Tail4", "Tail3", "Tail2", "Tail1"];
  function renderStage11(ctx, t, pipe, P) {
    R.drawBackground(ctx);
    const mr = pipe.mesh;
    const deg = P.turnDeg || 0;
    const res = pipe.deform(t, {
      motion: P.motion || "idle", useLBS: true, useSpring: false,
      useSpriteAngle: true, headTurn: deg, dt: 0.016
    });
    R.drawMesh(ctx, mr, res.verts, { fill: true, wire: true, fillAlpha: 0.6, domColor: pipe.binding.triDom });
    R.drawBones(ctx, res.fk, {});
    /* 代表部位表值读出 */
    const parts = ["Face", "EyeL", "Nose", "Mouth", "FrontHair"];
    let iy = 18;
    R.drawTag(ctx, "ActorSpriteTranslateAngleLinked · turn=" + deg + "°", 14, iy, "#00e5ff");
    iy += 23;
    for (const p of parts) {
      const o = SK.spriteAngleOffset(p, deg);
      if (o) R.drawTag(ctx, o.name + " (#" + o.id + ")  H=" + o.h.toFixed(3) + " V=" + o.v.toFixed(3), 14, iy, "#9fd6ff");
      iy += 23;
    }
    /* 扩展精灵链（兔耳/尾巴级联） */
    if (P.spriteExt) {
      const cl = SK.extChainOffset(EXT_CHAIN_L, deg);
      R.drawTag(ctx, "兔耳 L 链: " + cl.map(function (c) { return c.h.toFixed(3); }).join(" → "), 14, iy, "#ff9f43");
      iy += 23;
      const tl = SK.extChainOffset(EXT_TAIL, deg);
      R.drawTag(ctx, "尾巴链末节: h=" + tl[tl.length - 1].h.toFixed(3) + " (9 节级联)", 14, iy, "#c792ea");
      iy += 23;
      /* 尾巴可视化：右侧身体后方 9 节链，逐节偏移 */
      const tx0 = 322, ty0 = 330;
      for (let i = 0; i < tl.length; i++) {
        const px = tx0 + i * 6, py = ty0 - Math.sin(i * 0.5) * 18 - 40;
        ctx.fillStyle = "rgba(199,146,234," + (0.4 + 0.06 * i) + ")";
        ctx.beginPath(); ctx.arc(px, py + tl[i].h * 8, 4 + i * 0.4, 0, M.TAU); ctx.fill();
      }
      /* 兔耳可视化：头顶两侧 3 节 */
      const drawEar = function (chain, ex) {
        for (let i = 0; i < chain.length; i++) {
          const px = ex + (chain[i].h - 1) * 10;
          const py = 60 - i * 16;
          ctx.strokeStyle = "rgba(255,159,67,0.8)"; ctx.lineWidth = 3;
          ctx.beginPath(); ctx.moveTo(ex, 76); ctx.lineTo(px, py); ctx.stroke();
        }
      };
      drawEar(cl, 402);
      drawEar(SK.extChainOffset(EXT_CHAIN_R, deg), 458);
    }
    R.drawTag(ctx, "V=全1.0 · H=cos八档(1.0/0.5/0/-0.5/-1) · Bottom/Top 钳制 ±1.0", 14, iy, "#66788c");
  }

  /* ---------------- S12：FreeBone 动作重定向 ---------------- */
  function renderStage12(ctx, t, pipe, P) {
    R.drawBackground(ctx);
    const mr = pipe.mesh;
    const src = parseInt(P.fbSrc || "100001", 10);
    const dst = parseInt(P.fbDst || "200001", 10);
    /* iMotion 加载缩放 + 腿长比重定向 */
    const imScale = SK.FREEBONE_CFG.IMotionTranslateScale[src] || 1;
    const ret = SK.retargetMotion(SK.poseMotion(P.motion || "walk", t).d, src, dst);
    const fs = SK.freeBoneScale(P.fbHeight || 200, false);
    /* 目标模板身高缩放整体网格（HeightForScale 基准） */
    const res = pipe.deform(t, { motion: P.motion || "walk", useLBS: true, useSpring: true, dt: 0.016, springK: P.springK, springC: P.springC });
    const mr2 = { verts: res.verts.map(function (v) { return { x: v.x, y: v.y }; }), tris: mr.tris, edges: mr.edges };
    /* 重定向后位移演示：目标骨架平移通道按 src/dst TranslateScale 比值 × 腿长比缩放 */
    let iy = 18;
    R.drawTag(ctx, "FreeBone 比例预览 · " + P.fbSrc + " → " + P.fbDst + " · 同一人形骨架", 14, iy, "#00e5ff");
    iy += 23;
    R.drawTag(ctx, "DefLegLength: " + SK.FREEBONE_CFG.legLengthOf(src).toFixed(6) + " → " + SK.FREEBONE_CFG.legLengthOf(dst).toFixed(6) + "  scale=" + ret.scale.toFixed(6), 14, iy, "#00c07f");
    iy += 23;
    R.drawTag(ctx, "IMotionTranslateScale: src ID" + src + "=×" + imScale + " · dst ID" + dst + "=×" + (SK.FREEBONE_CFG.IMotionTranslateScale[dst] || 1) + "  (人形2/四足5.8)", 14, iy, "#ffe066");
    iy += 23;
    R.drawTag(ctx, "freeBoneScale(" + (P.fbHeight || 200) + ") = " + fs.scale.toFixed(3) + " · 基准 HeightForScale=200", 14, iy, "#ff9f43");
    iy += 23;
    const tbt = SK.FREEBONE_CFG.TemplateBaseType;
    for (let i = 0; i < tbt.length; i++) {
      const sel = (i === 0 && dst === 100001) || (i === 1 && dst === 200001);
      R.drawTag(ctx, "TemplateBaseType" + tbt[i].idx + " " + tbt[i].kind + " TypeID=" + tbt[i].type + (sel ? "  ← dst" : ""), 14, iy, sel ? "#00c07f" : "#66788c");
      iy += 20;
    }
    /* 左：原始动作 · 右：重定向后（位移按腿长比 × 身高缩放，围绕髋部中心） */
    R.drawMesh(ctx, mr, res.verts, { fill: true, wire: false, fillAlpha: 0.35, domColor: null });
    const hip = SK.CHAR.hip;
    /* D03：rx 现包含 freeBoneScale 身高缩放（fbHeight / HeightForScale=200），
     * fbHeight 滑杆真正影响网格；腿长比与 iMotion TranslateScale 比值保持原逻辑 */
    const rx = fs.scale * ret.scale * (dst === src ? 1 : imScale / (SK.FREEBONE_CFG.IMotionTranslateScale[dst] || imScale));
    const shifted = mr2.verts.map(function (v) {
      /* 位移重定向：偏离髋部中心的向量 × 腿长比 × 身高比（腿长不变部分保持贴地） */
      const dx = v.x - hip.x, dy = v.y - hip.y;
      return { x: hip.x + dx * rx, y: hip.y + dy * rx };
    });
    R.drawMesh(ctx, mr2, shifted, { fill: false, wire: true, wireColor: "#00c07f", domColor: null });
    R.drawTag(ctx, "灰=原始人形 · 绿=同人形缩放×" + rx.toFixed(4) + " · 未切换目标骨架", 14, iy + 4, "#66788c");
  }

  /* Per-pipeline demo state is discarded on rewind and mesh rebuild. */
  function renderStage13(ctx, t, pipe, P) {
    const A = NS.multiangle;
    R.drawBackground(ctx);
    const x = (P.multiYaw || 0) + (P.multiAuto === 0 ? 0 : 90 * Math.sin(t));
    const y = (P.multiPitch || 0) + (P.multiAuto === 0 ? 0 : 90 * Math.sin(t / 2));
    const raw = A.classify({ x, y });
    let st = pipe.multiDemo;
    if (!st || t < st.time || st.mesh !== pipe.mesh) st = pipe.multiDemo = { mesh: pipe.mesh, time: t, current: raw, from: raw, start: t };
    const next = A.hold(st.current, { x, y });
    if (next.id !== st.current.id) { st.from = st.current; st.fromPoints = st.points; st.start = t; }
    st.current = next; st.time = t;
    // Display timing uses evidence frame spacing / ObjectPuppet's existing 30fps convention.
    const u = M.clamp((t - st.start) * 30 / A.transitionFrames(20), 0, 1);
    const from = st.fromPoints || SK.latticeDisp(pipe.lattice, st.from.id / 16777216, 1, 1);
    const to = SK.latticeDisp(pipe.lattice, next.id / 16777216, 1, 1);
    const ffd = A.smoothFFD({ id: st.from.id, points: from }, { id: next.id, points: to }, u, P.multiPart || "body");
    st.points = ffd.points;
    const res = pipe.deform(t, { motion: "idle", useLBS: true, useSpriteAngle: true, headTurn: x });
    SK.applyFFD(res.verts, pipe.lattice, ffd.points);
    R.drawMesh(ctx, pipe.mesh, res.verts, { fill: true, wire: true, fillAlpha: 0.6 });
    R.drawLattice(ctx, pipe.lattice, ffd.points);
    R.drawTag(ctx, "X=" + x.toFixed(1) + " Y=" + y.toFixed(1) + " raw=" + raw.name, 14, 18, "#00e5ff");
    R.drawTag(ctx, "26: " + next.name + " → 10: " + next.level10.name + " → 6: " + next.level6.name, 14, 41, "#ff9f43");
    R.drawTag(ctx, "hold=15° " + (next.held ? "保持" : "切换/稳定"), 14, 64, "#ffe066");
    R.drawTag(ctx, st.from.name + " → " + next.name + " · " + (P.multiPart || "body") + " t=" + u.toFixed(2), 14, 87, "#b085ff");
    R.drawTag(ctx, "Smooth=" + ffd.smoothStrength + " Squash=" + ffd.squashStrength + " · " + (ffd.supported ? "有向表" : "线性回退"), 14, 110, "#9fd6ff");
    R.drawSxCurve(ctx, 14, 470, x);
  }

  function renderStage14(ctx, t, pipe, P) {
    const F = NS.facial;
    const mix = F.channelMix({ "X+": P.faceXP == null ? 1 : P.faceXP, "X-": P.faceXN || 0, "Y+": P.faceYP || 0, "Y-": P.faceYN || 0 },
      { group: P.faceGroup || "mouth", mode: P.faceMode || "KeyEdit", profile: P.faceProfile && P.faceProfile !== "(group)" ? P.faceProfile : null });
    const deform = F.applyDeform(P.faceControl || "Brow-Deform.01", P.faceValue || 0);
    const neutral = F.applyDeform(deform.id, 0);
    R.drawBackground(ctx);
    const res = pipe.deform(t, { motion: "idle", useLBS: false });
    // Illustrative mouth/jaw adapter; raw channel-to-native-mesh binding is not in the INIs.
    for (const v of res.verts) {
      const fall = Math.max(0, 1 - M.vdist(v, SK.MOUTH.c) / SK.MOUTH.r);
      v.x += fall * SK.MOUTH.r * (mix.morph.morph_26 - mix.morph.morph_25) / 200;
      v.y += fall * SK.MOUTH.r * (mix.morph.morph_31 - mix.morph.morph_24 - mix.bone.bone_07) / 200;
    }
    R.drawMesh(ctx, pipe.mesh, res.verts, { fill: true, wire: true, fillAlpha: 0.6 });
    R.drawTag(ctx, (P.faceMode || "KeyEdit") + "/" + (P.faceGroup || "mouth") + " · 36 Morph + 12 Bone", 14, 18, "#00e5ff");
    R.drawTag(ctx, "输入权重归一化 ÷" + mix.normalization.toFixed(2), 14, 41, "#ffe066");
    R.drawTag(ctx, "morph_25=" + mix.morph.morph_25.toFixed(1) + " morph_26=" + mix.morph.morph_26.toFixed(1), 14, 64, "#4ade80");
    F.channels.forEach(function (name, i) {
      const y = 150 + i * 8, value = mix.channels[name];
      ctx.fillStyle = i < 36 ? "#4ade80" : "#ff9f43";
      ctx.fillRect(740, y, value, 5);
      ctx.font = "9px Consolas"; ctx.fillText(name + " " + value.toFixed(1), 625, y + 5);
    });
    Object.entries(deform.nodes).forEach(function ([name, node], i) {
      const base = neutral.nodes[name], x = 50 + i * 100, y = 560;
      const px = x + (node.position[2] - base.position[2]) * 30, py = y - (node.position[1] - base.position[1]) * 30;
      ctx.strokeStyle = "#b085ff"; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(px, py); ctx.stroke();
      ctx.fillStyle = "#b085ff"; ctx.beginPath(); ctx.arc(px, py, 4, 0, M.TAU); ctx.fill();
      R.drawTag(ctx, name, x, y + 20, "#b085ff");
    });
    R.drawTag(ctx, deform.id + " = " + deform.value + " · Position Δ 投影 ×30（演示比例）", 14, 510, "#b085ff");
    // FacialMorpherAni pose catalog readout: literal TRS per selected pose (D02).
    const poseName = P.facePose || "01_def", pose = F.poseEntry(poseName);
    const def = F.poseEntry("01_def");
    let mi = 0;
    for (const [name, node] of Object.entries(pose)) {
      if (!def[name]) continue;
      const x = 50 + mi * 18, y = 640;
      const dx = node.position[0] - def[name].position[0], dy = node.position[1] - def[name].position[1];
      ctx.fillStyle = Math.abs(dx) + Math.abs(dy) > 0.001 ? "#00e5ff" : "#334155";
      ctx.fillRect(x, y - Math.min(24, Math.abs(dy) * 24), 6, Math.min(24, Math.abs(dy) * 24));
      if (++mi >= 40) break;
    }
    R.drawTag(ctx, "Morpher 姿态 " + F.poseCount + " 组 · 117 节点 TRS · 当前: " + poseName, 14, 612, "#00e5ff");
    R.drawTag(ctx, "Bone_Connect Δ = [" + (pose["Bone_Connect"].position[0] - def["Bone_Connect"].position[0]).toFixed(4) + ", " + (pose["Bone_Connect"].position[1] - def["Bone_Connect"].position[1]).toFixed(4) + ", " + (pose["Bone_Connect"].position[2] - def["Bone_Connect"].position[2]).toFixed(4) + "] vs 01_def", 14, 634, "#00e5ff");
  }

  function renderStage15(ctx, t, pipe, P) {
    const S = NS.spring, preset = P.springPreset || "Default", curve = Number(P.springCurve || 0);
    const key = preset + ":" + curve;
    let st = pipe.springDemo;
    if (!st || t < st.time || st.mesh !== pipe.mesh || st.key !== key) {
      st = pipe.springDemo = { mesh: pipe.mesh, key, time: t, chains: [0, 1, 2].map(() => S.createChain([1, 1, 1, 1])) };
    }
    const dt = t - st.time; st.time = t;
    R.drawBackground(ctx);
    const colors = ["#4ade80", "#b085ff", "#ff9f43"];
    st.chains.forEach(function (chain, mode) {
      S.simulate({ mode, preset, poseCurve: curve, lengthCurve: curve,
        targetRotation: (P.springTarget == null ? 30 : P.springTarget) * Math.sin(t) * Math.PI / 180,
        targetScale: preset === "Stretch" ? 2 : preset === "Squash" ? 0 : 1,
        targetOffset: { x: Math.sin(t), y: 0 } }, chain, dt);
      const x0 = 220 + mode * 260, y0 = 180, scale = 60;
      ctx.lineWidth = mode === Number(P.springMode == null ? 1 : P.springMode) ? 4 : 2;
      ctx.strokeStyle = colors[mode]; ctx.beginPath();
      chain.positions.forEach(function (p, i) { const x = x0 + p.x * scale, y = y0 + p.y * scale; if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }); ctx.stroke();
      chain.positions.forEach(function (p) {
        ctx.strokeStyle = "#66788c"; ctx.beginPath(); ctx.arc(x0 + p.x * scale, y0 + p.y * scale, chain.collisionRadius * scale, 0, M.TAU); ctx.stroke();
      });
      R.drawTag(ctx, mode + " · " + ["指数", "半衰期", "阻尼比"][mode], x0 - 70, 130, colors[mode]);
      R.drawTag(ctx, "根 " + (chain.nodes[0].rotation * 180 / Math.PI).toFixed(1) + "°  尾 " + (chain.nodes[3].rotation * 180 / Math.PI).toFixed(1) + "°", x0 - 100, 500, colors[mode]);
      R.drawTag(ctx, "scale=" + chain.nodes[3].scale.toFixed(2), x0 - 60, 525, colors[mode]);
    });
    R.drawTag(ctx, preset + " · " + S.curves[curve] + " · 5Hz / halfLife=0.1 / ratio=0.5", 14, 18, "#00e5ff");
    R.drawTag(ctx, "固定步长 " + S.FIXED_STEP.toFixed(5) + "s（演示）· 半径0.1×显示比例", 14, 41, "#66788c");
  }

  const WAVE_STATE = { drag: false, driver: null };
  function renderStage16(ctx, t, pipe, P) {
    const W = NS.wave;
    let st = pipe.waveDemo;
    if (!st || t < st.time || st.mesh !== pipe.mesh) st = pipe.waveDemo = { mesh: pipe.mesh, time: t, playback: W.createDriver() };
    st.time = t;
    const recorded = WAVE_STATE.driver ? WAVE_STATE.driver.points : [];
    const raw = recorded.length > 1 ? recorded : [{ x: 100, y: 280 }, { x: 310, y: 200 }, { x: 570, y: 330 }, { x: 840, y: 220 }];
    const drive = W.pathDrive(null, { state: st.playback, path: raw, frame: t * 30, ease: P.waveEase || "TT_LINEAR", repeat: true, reverse: !!P.pathReverse });
    R.drawBackground(ctx);
    const drawPath = function (points, color) {
      ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.beginPath();
      points.forEach((p, i) => { if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); }); ctx.stroke();
    };
    drawPath(raw, "#66788c"); drawPath(drive.path, "#4ade80");
    const res = pipe.deform(t, { motion: "idle", useLBS: true });
    const verts = res.verts.map(v => ({ x: drive.position.x + (v.x - SK.CHAR.hip.x) * 0.25 * drive.heading, y: drive.position.y + (v.y - SK.CHAR.hip.y) * 0.25 }));
    R.drawMesh(ctx, pipe.mesh, verts, { fill: true, wire: true, fillAlpha: 0.6 });
    const q = [P.waveFirst, P.waveSecond, P.waveThird, P.waveForth].map(v => v || "TT_LINEAR");
    const waveParams = { variant: P.waveVariant || "custom", quadrantTypes: q };
    const points = Array.from({ length: 241 }, (_, i) => ({ x: 80 + i * 3, y: 515 - 50 * W.waveform(i / 120, waveParams).value }));
    drawPath(points, "#b085ff");
    const phase = W.waveform(t, waveParams);
    R.drawTag(ctx, (P.waveEase || "TT_LINEAR") + " · path " + raw.length + " → " + drive.path.length + " points (Threshold=0.03)", 14, 18, "#4ade80");
    R.drawTag(ctx, "flip=" + drive.flipped + " · threshold=" + (P.pathReverse ? 1 : 2) + " · drag to draw", 14, 41, "#ff9f43");
    R.drawTag(ctx, "四象限 " + (P.waveVariant || "custom") + " · q=" + (phase.quadrant + 1) + " value=" + phase.value.toFixed(2), 14, 420, "#b085ff");
  }

  function renderStage17(ctx, t, pipe, P) {
    const L = NS.layerorder, pair = P.layerPair || L.partPairs[0], view = P.layerView || "base";
    const [parent] = pair.split("_");
    const head = L.apply({ yaw: P.layerHeadYaw || 0, pitch: P.layerHeadPitch || 0 }, []);
    const res = pipe.deform(t, { motion: "wave", useLBS: true });
    const partBones = { LowerTorso: "hip", UpperTorso: "chest", Neck: "neck", Face: "head", ArmL: "armUpL", ArmR: "armUpR", ForearmL: "foreL", ForearmR: "foreR", HandL: "handL", HandR: "handR", ThighL: "thighL", ThighR: "thighR", ShankL: "shankL", ShankR: "shankR", FootL: "footL", FootR: "footR" };
    const sprites = Object.entries(partBones).map(function ([name, bone], i) {
      const info = SK.SPRITE_ANGLE_TABLE[name], a = res.fk.joints[bone], b = res.fk.tips[bone];
      return { id: info.id, name: info.name, view, angles: { yaw: String(info.id) === parent ? P.layerParentYaw || 0 : P.layerChildYaw || 0, pitch: P.layerPitch || 0, roll: P.layerRoll || 0 },
        shape: name === "Face" ? { type: "ellipse", c: { x: 430, y: 142 }, rx: 44, ry: 56 } : { type: "capsule", a, b, r: name.includes("Torso") ? 24 : 12 }, color: SK.boneColor(i, 55, 48),
        patch: { shape: { type: "ellipse", c: { x: b.x, y: b.y }, rx: 4, ry: 4 } } };
    });
    for (const name of ["EarL", "EarR", "BrowL", "BrowR", "EyeL", "EyeR", "Nose", "Mouth"]) {
      const region = SK.SPRITE_REGION[name], info = SK.SPRITE_ANGLE_TABLE[name];
      const shift = head.headAngle.yaw / 45 * 28;
      sprites.push({ id: info.id, name: info.name, shape: { type: "ellipse", c: { x: (region.x0 + region.x1) / 2 + shift, y: (region.y0 + region.y1) / 2 },
        rx: (region.x1 - region.x0) / 2, ry: (region.y1 - region.y0) / 2 }, color: name.startsWith("Eye") ? "#00e5ff" : name === "Mouth" ? "#ff5c5c" : "#ff9f43" });
    }
    const state = L.apply({ yaw: P.layerHeadYaw || 0, pitch: P.layerHeadPitch || 0 }, sprites);
    const rule = L.lookup(pair, { parent: { yaw: P.layerParentYaw || 0, pitch: P.layerPitch || 0, roll: P.layerRoll || 0 }, child: { yaw: P.layerChildYaw || 0, pitch: P.layerPitch || 0, roll: P.layerRoll || 0 }, view });
    R.drawBackground(ctx); R.drawLayerSprites(ctx, state);
    R.drawTag(ctx, view + " · " + pair + " · " + rule.key + " [" + rule.index + "]", 14, 18, "#00e5ff");
    R.drawTag(ctx, "F/B=" + rule.layer + "  P/C=" + rule.patch + " → patch part " + rule.patchPart, 14, 41, "#4ade80");
    R.drawTag(ctx, "头转 " + state.headAngle.yaw + "/" + state.headAngle.pitch + "°（±45°）方向 " + state.direction, 14, 64, "#ff9f43");
    state.rules.forEach((r, i) => R.drawTag(ctx, r.pair + " " + r.layer + "/" + r.patch, 620, 130 + i * 23, r.pair === pair ? "#4ade80" : "#66788c"));
    R.drawTag(ctx, "五层 Mask → Face · Nose/Ear 不受 Mask", 14, 550, "#b085ff");
    R.drawTag(ctx, "Replace Rotate/Scale/Deform=content · Translate=actor", 14, 573, "#66788c");
    if (state.conflicts.length) R.drawTag(ctx, "层序冲突: " + state.conflicts.join(","), 14, 596, "#ff5c5c");
  }

  /* ---------------- S18：视频动捕 → 2D 动作（离线烘焙演示） ---------------- */
  const VMOCAP_ID = "s18:demo";
  const VMOCAP_VIDEO_ID = "s18:video";
  function renderStage18(ctx, t, pipe, P) {
    R.drawBackground(ctx);
    const VM = NS.videomocap;
    if (!VM) {
      R.drawTag(ctx, "S18 需要 js/videomocap.js（script 顺序：skin.js 之后）", 14, 18, "#ff5c5c");
      return;
    }
    const mirror = P.vmocapMirror == null ? 0 : P.vmocapMirror;
    const swap = P.vmocapSwap == null ? 0 : P.vmocapSwap;
    const cutoff = P.vmocapCutoff == null ? 1 : P.vmocapCutoff;
    const beta = P.vmocapBeta == null ? 0.007 : P.vmocapBeta;
    const fp = mirror + "/" + swap + "/" + cutoff + "/" + beta;

    /* 视频源优先：app.js 会话完成的 clip（参数变化时用缓存 landmarks 重烘焙） */
    let videoInfo = null;
    if (NS.vmvideo && pipe.vmSession && typeof pipe.vmSession.getState === "function") {
      const gs = pipe.vmSession.getState();
      const cap = gs.capture;
      if (cap && cap.frames && cap.frames.length) {
        const vfp = gs.clipId + "/" + fp;
        let vst = pipe.vmocapVideo;
        if (!vst || vst.fingerprint !== vfp) {
          const clip = VM.bakeClip(cap.frames, cap.times, cap.meta,
            { fps: 30, calibFrames: 15, mirrorX: !!mirror, swapLR: !!swap, minCutoff: cutoff, beta: beta });
          const reduced = VM.reduceClip(clip, ["rotate", "rootX"]);
          SK.unregisterMotion(VMOCAP_VIDEO_ID);
          SK.registerMotion(VMOCAP_VIDEO_ID, {
            sample: function (ts) { return VM.sampleClip(clip, ts % clip.duration); },
            fps: clip.fps, duration: clip.duration, channels: ["rotate", "rootX", "rootY"]
          });
          vst = pipe.vmocapVideo = { fingerprint: vfp, clip: clip, reduced: reduced, frames: cap.frames };
        }
        videoInfo = { st: vst, phase: gs.phase, delegate: gs.delegate, error: gs.error, source: cap.meta.source };
      }
    }

    /* 无视频 → 合成 demo（指纹缓存） */
    let st, motionId;
    if (videoInfo) {
      st = videoInfo.st; motionId = VMOCAP_VIDEO_ID;
    } else {
      st = pipe.vmocapDemo;
      if (!st || st.fingerprint !== fp) {
      /* 合成 180 帧观测（帧段设计与 test/fixtures/s18_landmarks_v1.json 一致）：
       * 0-29 校准(T-pose) / 30-59 wave / 60-65 短gap / 66-89 walk /
       * 90-119 run+抖动 / 120-125 四肢低可见 / 126-149 walk / 150-179 长空段(held)。
       * S=1, cx=cy=0 → 观测像素=rig 像素，静息躯干跨度恰为 TORSO_SPAN → scale=1 */
      const LOWVIS = [VM.LM.LELBOW, VM.LM.RELBOW, VM.LM.LWRIST, VM.LM.RWRIST,
        VM.LM.LPINKY, VM.LM.RPINKY, VM.LM.LINDEX, VM.LM.RINDEX, VM.LM.LTHUMB, VM.LM.RTHUMB,
        VM.LM.LKNEE, VM.LM.RKNEE, VM.LM.LANKLE, VM.LM.RANKLE, VM.LM.LHEEL, VM.LM.RHEEL, VM.LM.LFOOT, VM.LM.RFOOT];
      const frames = [], times = [];
      for (let i = 0; i < 180; i++) {
        times.push(i / 30);
        if ((i >= 60 && i <= 65) || i >= 150) { frames.push(new Array(VM.LM_COUNT).fill(null)); continue; }
        const pose = i < 30 ? { d: {}, rx: 0, ry: 0 }
          : i < 60 ? SK.poseMotion("wave", (i - 30) / 30)
          : i < 90 ? SK.poseMotion("walk", (i - 66) / 30)
          : i < 120 ? SK.poseMotion("run", (i - 90) / 30)
          : i < 126 ? SK.poseMotion("wave", (i - 120) / 30 * 0.2)
          : SK.poseMotion("walk", (i - 126) / 30);
        const opts = { W: 1280, H: 720, S: 1, cx: 0, cy: 0 };
        if (i >= 90 && i < 120) opts.jitter = function () { return { dx: (Math.random() - 0.5) * 0.004, dy: (Math.random() - 0.5) * 0.004 }; };
        if (i >= 120 && i < 126) { opts.visibility = {}; for (const k of LOWVIS) opts.visibility[k] = 0.2; }
        frames.push(VM.synthFrame(pose, opts));
      }
      const clip = VM.bakeClip(frames, times, { width: 1280, height: 720, source: "synthetic demo" },
        { fps: 30, calibFrames: 30, mirrorX: !!mirror, swapLR: !!swap, minCutoff: cutoff, beta: beta });
      const reduced = VM.reduceClip(clip, ["rotate", "rootX"]);
      /* F07：注册表动作分发（闭包内扩展注册，poseMotion 经 MOTION_REGISTRY 查表） */
      SK.registerMotion(VMOCAP_ID, {
        sample: function (ts) { return VM.sampleClip(clip, ts % clip.duration); },
        fps: clip.fps, duration: clip.duration, channels: ["rotate", "rootX", "rootY"]
      });
      pipe.vmocapDemo = { fingerprint: fp, clip: clip, reduced: reduced, frames: frames };
      st = pipe.vmocapDemo; motionId = VMOCAP_ID;
      }
    }
    const clip = st.clip;
    const N = clip.frameCount;
    const tt = t % clip.duration;
    const res = pipe.deform(tt, { motion: motionId, useLBS: true, useSpring: true, dt: 0.016, springK: P.springK == null ? 14 : P.springK, springC: P.springC == null ? 5 : P.springC });
    R.drawMesh(ctx, pipe.mesh, res.verts, { fill: true, wire: true, fillAlpha: 0.6, domColor: pipe.binding.triDom });
    R.drawBones(ctx, res.fk, {});
    const fi = Math.max(0, Math.min(N - 1, Math.floor(tt * clip.fps)));
    /* 右上：当前帧 33 点观测缩略（归一化 → 280×158 视频窗） */
    if (P.vmocapLM == null || P.vmocapLM > 0.5) {
      const vx0 = 640, vy0 = 60, vw = 280, vh = 158;
      ctx.fillStyle = "rgba(16,22,30,0.72)";
      ctx.fillRect(vx0 - 6, vy0 - 6, vw + 12, vh + 12);
      ctx.strokeStyle = "#66788c"; ctx.lineWidth = 1;
      ctx.strokeRect(vx0 - 6, vy0 - 6, vw + 12, vh + 12);
      const fr = st.frames[fi];
      let obs = 0;
      for (let k = 0; k < fr.length; k++) {
        const p = fr[k];
        if (!p) continue;
        obs++;
        ctx.fillStyle = p.visibility != null && p.visibility < 0.5 ? "#ff5c5c" : "#00e5ff";
        ctx.fillRect(vx0 + p.x * vw - 1, vy0 + p.y * vh - 1, 2.5, 2.5);
      }
      R.drawTag(ctx, "frame " + fi + "/" + (N - 1) + " · 观测 " + obs + "/33 · 红=vis<0.5", vx0, vy0 + vh + 16, "#66788c");
    }
    /* 底部：N 帧状态条 + foreR / rx 曲线 */
    const tx0 = 40, tw = 840, ty = 596, cy0 = 584, ch = 70;
    if (!st.curveRanges) st.curveRanges = {
      foreR: R.curveRange(clip.rows.map(r => r.d.foreR || 0)),
      rx: R.curveRange(clip.rows.map(r => r.rx || 0))
    };
    const ranges = st.curveRanges;
    const rangeLabel = function (name, range, unit) {
      return name + " [" + range.min.toFixed(1) + ", " + (range.max > 0 ? "+" : "") + range.max.toFixed(1) + "] " + unit + " · 自适应";
    };
    R.drawTag(ctx, rangeLabel("foreR", ranges.foreR, "rad"), tx0, cy0 - ch - 9, "#00e5ff");
    R.drawTag(ctx, rangeLabel("rx", ranges.rx, "px"), tx0 + tw / 2, cy0 - ch - 9, "#ff9f43");
    let nValid = 0, nInterp = 0, nHeld = 0;
    ctx.strokeStyle = "#00e5ff"; ctx.lineWidth = 1.5; ctx.beginPath();
    for (let i = 0; i < N; i++) {
      const r = clip.rows[i];
      if (r.valid) nValid++; else if (r.interpolated) nInterp++; else nHeld++;
      const x = tx0 + (i + 0.5) * tw / N;
      const y = R.curveY(r.d.foreR || 0, ranges.foreR, cy0, ch);
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
    ctx.stroke();
    ctx.strokeStyle = "#ff9f43"; ctx.beginPath();
    for (let i = 0; i < N; i++) {
      const x = tx0 + (i + 0.5) * tw / N;
      const y = R.curveY(clip.rows[i].rx || 0, ranges.rx, cy0, ch);
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
    ctx.stroke();
    for (let i = 0; i < N; i++) {
      const r = clip.rows[i];
      ctx.fillStyle = r.valid ? "#00c07f" : r.interpolated ? "#ffe066" : "#66788c";
      ctx.fillRect(tx0 + i * tw / N, ty, tw / N + 0.6, 10);
    }
    ctx.fillStyle = "#ff5c5c";
    ctx.fillRect(tx0 + fi * tw / N - 1.5, ty - 3, 3.5, 16);
    let redKeys = 0, segFrames = 0;
    for (const seg of st.reduced) {
      redKeys += seg.channels.rotate.foreR.keys.length;
      segFrames += seg.b - seg.a + 1;
    }
    R.drawTag(ctx, "bakeClip · " + N + "f@" + clip.fps + "fps · scale=" + clip.meta.scale.toFixed(3) + " · H0=(" + clip.meta.H0.x.toFixed(0) + "," + clip.meta.H0.y.toFixed(0) + ")px", 14, 18, "#00e5ff");
    R.drawTag(ctx, "rows: valid=" + nValid + " · interp=" + nInterp + " · held=" + nHeld + " · segments=" + clip.segments.length + " · 段内帧=" + segFrames, 14, 41, "#00c07f");
    R.drawTag(ctx, "reduceKeys foreR/rotate: " + N + " → " + redKeys + " keys（Interval=30 · thr=0.0003）", 14, 64, "#ffe066");
    R.drawTag(ctx, "OneEuro minCutoff=" + cutoff + "Hz · beta=" + beta + (videoInfo ? " · 世界方向双向滤波 / 度" : " · 合成观测局部角滤波"), 14, 87, "#b085ff");
    if (videoInfo) {
      R.drawTag(ctx, "源: " + videoInfo.source + " · delegate=" + (videoInfo.delegate || "?") + " · MediaPipe PoseLandmarker（tasks-vision 0.10.32）", 14, 110, "#00c07f");
      R.drawTag(ctx, "诚实性：浏览器端 MediaPipe 演示集成 · 非 CTA5 原生算法 · MotionLIVE2D 为外部设备接入层", 14, 133, "#ff9f43");
    } else {
      R.drawTag(ctx, "诚实性：浏览器端 MediaPipe 演示集成 · 非 CTA5 原生算法 · MotionLIVE2D 为外部设备接入层", 14, 110, "#ff9f43");
    }
    R.drawTag(ctx, "绿=valid · 黄=短gap插补 · 灰=held冻结 · 青=foreR(rad) · 橙=rx(px) · 各通道自适应", 14, ty + 24, "#66788c");
  }

  NS.stages = { stageList: stageList, stageConfig: stageConfig, PARAMS: PARAMS, IK_STATE: IK_STATE, WAVE_STATE: WAVE_STATE };
})(window.CTA);
