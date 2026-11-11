/* Node 冒烟测试：蒙皮全管线（三角化→绑定→LBS→FFD→Morph→角度联动→弹簧） */
global.window = global;
require("../../public/cta-lab/js/core.js");
require("../../public/cta-lab/js/mesh.js");
require("../../public/cta-lab/js/skin.js");
const M = window.CTA.math, SK = window.CTA.skin, MESH = window.CTA.mesh;

let fails = 0;
function check(name, cond, detail) {
  if (cond) console.log("PASS  " + name + (detail ? "  " + detail : ""));
  else { console.log("FAIL  " + name + (detail ? "  " + detail : "")); fails++; }
}

/* 1. 三角化 */
const mr = MESH.triangulate({ spacing: 14, maskExpand: 14, curveTol: 0.7, densifyHand: true, densifyFace: true, seed: 20261103 });
check("triangulate", mr.tris.length > 200 && mr.stats.verts > 200,
  "verts=" + mr.stats.verts + " tris=" + mr.stats.tris + " ms=" + mr.stats.ms + " maxAng=" + mr.stats.maxAngle);

/* 1b. 无跨区桥接：任意三角形的三边中点都必须在掩膜内。
 * 缺失此判定时 Delaunay 会横跨空白区焊接两个部件（手↔脚 128px 扇形细三角）。 */
{
  let bridge = 0;
  const E = [[0, 1], [1, 2], [2, 0]];
  for (const t of mr.tris) {
    const v = t.map(i => mr.verts[i]);
    for (const [a, b] of E) {
      if (!MESH.nearInside(mr.mask, mr.bb, (v[a].x + v[b].x) / 2, (v[a].y + v[b].y) / 2)) { bridge++; break; }
    }
  }
  check("no cross-part bridge triangles", bridge === 0, "bridge=" + bridge);
}

/* 2. 绑定 */
const binding = SK.buildBinding(mr, 12, 200, 2);
check("binding scale", Math.abs(binding.scale - (494 - 42) / 200) < 1e-9, "scale=" + binding.scale.toFixed(4));
let bound2 = 0;
for (let i = 0; i < mr.verts.length; i++) {
  if (binding.infl[i * 2 + 1] >= 0 && binding.wts[i * 2 + 1] > 0.02) bound2++;
}
check("double-bind exists", bound2 > 200, "double=" + bound2 + "/" + mr.verts.length);
/* 肘部顶点必须由上臂+前臂双绑（CTA 双绑的核心用例：关节过渡） */
let elbowIx = 0, elbowD = Infinity;
for (let i = 0; i < mr.verts.length; i++) {
  const d = Math.hypot(mr.verts[i].x - 370, mr.verts[i].y - 258);
  if (d < elbowD) { elbowD = d; elbowIx = i; }
}
const e0 = binding.infl[elbowIx * 2], e1 = binding.infl[elbowIx * 2 + 1];
check("elbow double-bind", e0 >= 0 && e1 >= 0 &&
  [SK.BONES[e0].n, SK.BONES[e1].n].indexOf("armUpL") >= 0 &&
  [SK.BONES[e0].n, SK.BONES[e1].n].indexOf("foreL") >= 0,
  "elbow bone pair = " + SK.BONES[e0].n + " + " + SK.BONES[e1].n);

/* 3. FK + LBS 各动作 */
const pipe = new SK.Pipeline();
pipe.setMesh(mr);
pipe.setBinding(12, 200, 2);
const motions = ["idle", "walk", "run", "jump", "wave", "raise"];
let allOk = true, maxDev = 0;
for (const mo of motions) {
  for (let f = 0; f < 60; f++) {
    const t = f / 30;
    const res = pipe.deform(t, { motion: mo, useLBS: true, useSpring: true, useFFD: f % 2 === 0, useMorph: true, smile: 0.5, blink: 0.5, useAngle: f % 3 === 0, headTurn: f * 6 - 90, parallax: 0.7, ffdAmp: 0.8, ffdRate: 2.2, springK: 14, springC: 5, dt: 1 / 30 });
    for (let i = 0; i < res.verts.length; i++) {
      const v = res.verts[i];
      if (!isFinite(v.x) || !isFinite(v.y)) { allOk = false; console.log("  NaN at " + mo + " f" + f + " v" + i); break; }
    }
    const d = Math.hypot(res.fk.tips.handR.x - mr.verts[0].x, res.fk.tips.handR.y - mr.verts[0].y);
    if (d > maxDev) maxDev = d;
    if (!allOk) break;
  }
  if (!allOk) break;
}
check("LBS+FFD+Morph+Angle+Spring all motions", allOk, "maxDev=" + maxDev.toFixed(1));

/* 4. LBS 刚体跟随：单骨骼 90° 时臂长不变 */
{
  const fk = SK.computeWorld({ armUpR: Math.PI / 2 }, 0, 0, null);
  const j = fk.joints.armUpR, t = fk.tips.armUpR;
  const L0 = Math.hypot(490 - 458, 258 - 220), L1 = Math.hypot(t.x - j.x, t.y - j.y);
  check("FK rigid length", Math.abs(L1 - L0) < 1e-6, "L0=" + L0.toFixed(3) + " L1=" + L1.toFixed(3));
}

/* 5. 角度联动表 */
{
  const T = [0, 45, 90, 135, 180, 225, 270, 315];
  let okT = true;
  T.forEach(function (d, i) { if (Math.abs(SK.tableSx(d) - [1, 0.5, 0, -0.5, -1, -0.5, 0, 0.5][i]) > 1e-9) okT = false; });
  const mid = SK.tableSx(22.5);
  check("sx table (C0..C315)", okT && Math.abs(mid - 0.75) < 1e-9, "sx(22.5)=" + mid.toFixed(3));
  const st = SK.angleLinkState(90, 0.7);
  const pt = { x: 474, y: 150 };   /* 五官盒外：头顶边缘点 */
  const q = SK.angleLinkVert(pt, st);
  check("angle collapse at 90°", Math.abs(q.x - 430) < 1e-6, "edge x=" + q.x.toFixed(2) + " → axis 430");
  const pn = { x: 430, y: 150 };   /* 五官盒内：鼻尖点 */
  const qn = SK.angleLinkVert(pn, st);
  check("feature parallax at 90°", Math.abs(qn.x - (430 + 0.7 * 9)) < 1e-6, "nose x=" + qn.x.toFixed(2) + " = 430+6.3 (前凸视差)");
}

/* 6. 弹簧激励收敛 */
{
  const sim = new SK.SpringSim();
  let fkPrev = SK.computeWorld(SK.poseMotion("idle", 0).d, 0, 0, null);
  let e = 0, stable = true;
  for (let f = 0; f < 300; f++) {
    const t = f / 30;
    const pose = SK.poseMotion("walk", t);
    const fk0 = SK.computeWorld(pose.d, pose.rx, pose.ry, null);
    const out = sim.update(fk0, 1 / 30, 14, 5);
    e = sim.energy();
    if (!isFinite(e)) { stable = false; break; }
  }
  check("spring stable", stable && e < 4.01, "energy=" + e.toFixed(3));
}

/* 7. Pin 不动点 */
{
  pipe.pins.add(0);
  const res = pipe.deform(0.5, { motion: "walk", useLBS: true, dt: 1 / 30 });
  const d = Math.hypot(res.verts[0].x - mr.verts[0].x, res.verts[0].y - mr.verts[0].y);
  check("pin lock", d < 1e-6, "dev=" + d.toFixed(6));
  pipe.pins.delete(0);
}

/* 8. 视位 morph（Image/Viseme 16 实名 + RVisemeSmoothOption 三部件） */
{
  check("viseme names", SK.VISEME_NAMES.length === 16 &&
    SK.VISEME_NAMES.indexOf("Ah") >= 0 && SK.VISEME_NAMES.indexOf("W_OO") >= 0 &&
    SK.VISEME_NAMES.indexOf("T_L_D") >= 0,
    "names=" + SK.VISEME_NAMES.length + " e.g. " + SK.VISEME_NAMES[1] + "/" + SK.VISEME_NAMES[15]);
  /* Ah 视位：Jaw 通道开合 —— 嘴中心下方顶点应有显著向下位移 */
  const V = SK.buildVisemeMorphs(mr);
  const ah = V.morphs["Ah"];
  let jawDown = 0, jawCnt = 0;
  for (let i = 0; i < ah.jaw.length; i++) {
    if (ah.jaw[i] && ah.jaw[i].dy > 4) { jawDown += ah.jaw[i].dy; jawCnt++; }
  }
  check("viseme Ah jaw open", jawCnt > 3 && jawDown / Math.max(jawCnt, 1) > 5,
    "jaw verts=" + jawCnt + " avg dy=" + (jawDown / Math.max(jawCnt, 1)).toFixed(2));
  /* W_OO 圆唇：唇部水平内收（dx 指向中轴） */
  const woo = V.morphs["W_OO"];
  const C = SK.MOUTH.c;
  let pucker = 0;
  for (let i = 0; i < woo.lips.length; i++) {
    const l = woo.lips[i];
    if (l) {
      const side = mr.verts[i].x - C.x;
      if (side > 2 && l.dx < -1) pucker++;
    }
  }
  check("viseme W_OO pucker", pucker > 2, "pucker verts=" + pucker);
  /* B_M_P 闭唇：上下唇向中缝收敛 */
  const bmp = V.morphs["B_M_P"];
  let closed = 0;
  for (let i = 0; i < bmp.lips.length; i++) {
    const l = bmp.lips[i];
    if (l && mr.verts[i].y < C.y && l.dy > 1.5) closed++;
  }
  check("viseme B_M_P close", closed > 2, "closed verts=" + closed);
  /* 三部件强度独立：Jaw=0 时 Ah 只剩 Lips/Tongue 位移，下颌顶点 dy≈0 */
  const res0 = pipe.deform(0, { motion: "idle", useLBS: true, useViseme: true, viseme: "Ah", visJaw: 0, visLips: 1, visTongue: 1, dt: 1 / 30 });
  const snap = res0.verts.map(function (p) { return { x: p.x, y: p.y }; });
  const res1 = pipe.deform(0, { motion: "idle", useLBS: true, useViseme: true, viseme: "Ah", visJaw: 2, visLips: 1, visTongue: 1, dt: 1 / 30 });
  let diff = 0;
  for (let i = 0; i < snap.length; i++) diff = Math.max(diff, Math.abs(res1.verts[i].y - snap[i].y));
  check("viseme channel independent", diff > 8, "max jaw dy diff=" + diff.toFixed(2) + " (visJaw 0→2)");
}

/* 9. 手部骨骼旋转强度（RHandStrengthSetting.SetBoneRotateStrength） */
{
  const d = { armUpR: 0.5, foreR: -0.8, handR: 0.3, armUpL: 0.2, foreL: -0.4, handL: 0.1 };
  const s = SK.applyBoneStrength(d, { handR: 2, foreR: 0.5 });
  check("boneStrength scale", Math.abs(s.handR - 0.6) < 1e-9 && Math.abs(s.foreR + 0.4) < 1e-9 &&
    Math.abs(s.handL - 0.1) < 1e-9 && Math.abs(s.armUpR - 0.5) < 1e-9,
    "handR 0.3→" + s.handR.toFixed(2) + " foreR -0.8→" + s.foreR.toFixed(2) + " 未设骨骼不变");
  /* 管线级：wave 动作 handStr=0 时手链姿态弱化（tip 位移小于 handStr=1） */
  const rA = pipe.deform(0.6, { motion: "wave", useLBS: true, dt: 1 / 30, boneStrength: { handL: 0, foreL: 0, handR: 0, foreR: 0 } });
  const rB = pipe.deform(0.6, { motion: "wave", useLBS: true, dt: 1 / 30 });
  const dh = Math.hypot(rA.fk.tips.handR.x - rB.fk.tips.handR.x, rA.fk.tips.handR.y - rB.fk.tips.handR.y);
  check("boneStrength pipeline", dh > 2, "handR tip Δ=" + dh.toFixed(2) + "px (0 vs 1)");
}

/* 10. 手部 IK（RHandIkSetting 双骨解析） */
{
  /* 数学核心：solveTwoBoneIK 余弦定理精确性 */
  const S = { x: 458, y: 220 };
  const T = { x: 520, y: 290 };
  const bS = SK.BONES[SK.BONE_IX.armUpR], bF = SK.BONES[SK.BONE_IX.foreR];
  const L1 = SK.boneLen(bS), L2 = SK.boneLen(bF);
  const sol = SK.solveTwoBoneIK(S, T, L1, L2, 0, false, false, 1);
  const eLen = Math.hypot(sol.E.x - S.x, sol.E.y - S.y);
  const hLen = Math.hypot(sol.H.x - sol.E.x, sol.H.y - sol.E.y);
  check("IK bone lengths", Math.abs(eLen - L1) < 1e-9 && Math.abs(hLen - L2) < 1e-9,
    "|SE|=" + eLen.toFixed(3) + "=" + L1.toFixed(3) + " |EH|=" + hLen.toFixed(3) + "=" + L2.toFixed(3));
  /* autoFlip：右臂目标拖过身体中线（mid−24）时肘侧翻转，肘点位置显著改变 */
  const T2 = { x: 390, y: 250 };   /* 右肩(458)→目标在中线左侧且 d=74<reach=107：可达越中线 */
  const solN = SK.solveTwoBoneIK(S, T2, L1, L2, 0, false, false, 1);
  const solFlip = SK.solveTwoBoneIK(S, T2, L1, L2, 0, true, false, 1);
  check("IK elbow mirror", solN.side !== solFlip.side && Math.hypot(solN.E.x - solFlip.E.x, solN.E.y - solFlip.E.y) > 5,
    "elbow flip Δ=" + Math.hypot(solN.E.x - solFlip.E.x, solN.E.y - solFlip.E.y).toFixed(2) + "px (cross-midline target)");
  /* squash：超远目标时手到点、前臂世界含拉伸缩放 */
  const far = { x: 700, y: 420 };
  const solF = SK.solveTwoBoneIK(S, far, L1, L2, 0, false, true, 1);
  check("IK squash stretch", solF.stretched && Math.hypot(solF.H.x - far.x, solF.H.y - far.y) < 1e-6,
    "H=" + solF.H.x.toFixed(1) + "," + solF.H.y.toFixed(1) + " = target (reach=" + (L1 + L2).toFixed(0) + " < d=" + solF.d.toFixed(0) + ")");
  /* clamp（无 squash）：手停在可达边界 */
  const solC = SK.solveTwoBoneIK(S, far, L1, L2, 0, false, false, 1);
  check("IK reach clamp", solC.clamped && Math.hypot(solC.H.x - S.x, solC.H.y - S.y) < L1 + L2 + 0.01,
    "|SH|=" + Math.hypot(solC.H.x - S.x, solC.H.y - S.y).toFixed(2) + " ≤ reach=" + (L1 + L2).toFixed(2));
  /* lockParent：肩肘世界不动，仅手骨旋转 */
  const fkA = SK.computeWorld(SK.poseMotion("idle", 0).d, 0, 0, null);
  const sh0 = { x: fkA.joints.armUpR.x, y: fkA.joints.armUpR.y };
  const fkB = SK.computeWorld(SK.poseMotion("idle", 0).d, 0, 0, null);
  SK.applyHandIK(fkB, { chain: "right", targetR: { x: 560, y: 260 }, lockParent: true });
  check("IK lockParent", Math.hypot(fkB.joints.armUpR.x - sh0.x, fkB.joints.armUpR.y - sh0.y) < 1e-9,
    "shoulder fixed at " + sh0.x.toFixed(1) + "," + sh0.y.toFixed(1));
  /* 管线级：IK + LBS 重蒙皮全程无 NaN，手部顶点跟随目标 */
  let ok = true, minDist = Infinity;
  for (let f = 0; f < 90; f++) {
    const tt = f / 30;
    const ang = tt * 0.7;
    const res = pipe.deform(tt, {
      motion: "idle", useLBS: true, useSpring: true, useIK: true,
      chain: "both", ruleDeg: 0, autoFlip: true, squash: true,
      targetL: { x: 330 + 40 * Math.cos(ang), y: 300 + 40 * Math.sin(ang) },
      targetR: { x: 560 + 40 * Math.cos(-ang), y: 300 + 40 * Math.sin(-ang) },
      dt: 1 / 30, springK: 14, springC: 5
    });
    for (let i = 0; i < res.verts.length; i++) {
      if (!isFinite(res.verts[i].x) || !isFinite(res.verts[i].y)) { ok = false; break; }
    }
    const hd = Math.hypot(res.fk.tips.handR.x - (560 + 40 * Math.cos(-ang)), res.fk.tips.handR.y - (300 + 40 * Math.sin(-ang)));
    minDist = Math.min(minDist, hd);
    if (!ok) break;
  }
  check("IK pipeline reskin", ok && minDist < 20, "handR tip→target min=" + minDist.toFixed(2) + "px 0NaN");
}

/* 11. OptimizeMotion 关键帧精简（OptimizeMotion.ini [Optimize]） */
{
  /* 直线段：所有中间帧可删 */
  const line = [];
  for (let i = 0; i < 90; i++) line.push(i * 0.001);
  const rl = SK.reduceKeys(line, SK.MOTION_OPT.Threshold1);
  check("optMotion line collapse", rl.keys.length <= 3 && rl.maxDev <= SK.MOTION_OPT.Threshold1,
    "90f line → " + rl.keys.length + " keys maxDev=" + rl.maxDev.toExponential(2));
  /* 拐点保留：单峰曲线峰值帧必须成键 */
  const peak = [];
  for (let i = 0; i < 90; i++) peak.push(i < 45 ? i * 0.01 : (89 - i) * 0.01);
  const rp = SK.reduceKeys(peak, SK.MOTION_OPT.Threshold1);
  const hasPeak = rp.keys.indexOf(44) >= 0 || rp.keys.indexOf(45) >= 0;
  check("optMotion peak kept", rp.keys.length > 3 && hasPeak && rp.maxDev <= SK.MOTION_OPT.Threshold1,
    "peak curve " + rp.keys.length + " keys, peak frame kept=" + hasPeak + " maxDev=" + rp.maxDev.toExponential(2));
  /* 真实曲线精简：walk chest 常数段（1.5°）90 帧必删空至端点键 */
  const cc = SK.recordCurve("walk", ["chest"], 90).chest;
  const rc = SK.reduceKeys(cc, SK.MOTION_OPT.Threshold1);
  check("optMotion wave compress", rc.keys.length <= 2 && rc.maxDev <= SK.MOTION_OPT.Threshold1,
    "walk chest 常数段 90 → " + rc.keys.length + " keys maxDev=" + rc.maxDev.toExponential(2) + " ≤ 3e-4");
  /* 四通道阈值精确读出 */
  const mo = SK.MOTION_OPT;
  check("optMotion thresholds", mo.Interval === 30 && mo.Threshold1 === 0.0003 && mo.Threshold2 === 0.005 &&
    mo.Threshold3 === 0.0005 && mo.FFDThreshold === 0.1 &&
    mo.channelThreshold("rotate") === 0.0003 && mo.channelThreshold("FFD") === 0.1,
    "Interval=30 T1=0.0003 T2=0.005 T3=0.0005 FFD=0.1");
}

/* 12. 角度联动精灵位移全表（ActorSpriteTranslateAngleLinked.ini） */
{
  const T = SK.SPRITE_ANGLE_TABLE;
  /* 档位精确：C0/C45/C90/C180 查表值逐字断言（Face _H 余弦八档） */
  const f0 = SK.spriteAngleOffset("Face", 0);
  const f45 = SK.spriteAngleOffset("Face", 45);
  const f90 = SK.spriteAngleOffset("Face", 90);
  const f180 = SK.spriteAngleOffset("Face", 180);
  const vAll1 = SK.spriteAngleOffset("Face", 137);
  check("angleTable exact slots", f0.h === 1.0 && f45.h === 0.5 && f90.h === 0 && f180.h === -1 && vAll1.v === 1.0,
    "H: C0=1.0 C45=0.5 C90=0 C180=-1 · V 全 1.0 (Face #" + f0.id + ")");
  /* 档间插值：30° → 1.0 + (0.5-1.0)*(30/45) = 0.6667 */
  const f30 = SK.spriteAngleOffset("Face", 30);
  check("angleTable lerp 30°", Math.abs(f30.h - (1 + (0.5 - 1) * (30 / 45))) < 1e-12,
    "H(30°)=" + f30.h.toFixed(6) + " = 1+(0.5−1)·30/45");
  /* Bottom/Top 钳制：H 通道极限 ±1.0 */
  const hAll = [];
  for (let d = 0; d < 360; d++) hAll.push(SK.spriteAngleOffset("Nose", d).h);
  check("angleTable clamp", Math.max.apply(null, hAll) <= 1.0 && Math.min.apply(null, hAll) >= -1.0,
    "Nose H ∈ [−1,1] max=" + Math.max.apply(null, hAll) + " min=" + Math.min.apply(null, hAll));
  /* 26 部位齐全 + ID 断言（LowerTorso 269156352 / Mouth 285605888） */
  const mainKeys = ["LowerTorso", "UpperTorso", "Neck", "Face", "ArmL", "ArmR", "ForearmL", "ForearmR",
    "HandL", "HandR", "ThighL", "ThighR", "ShankL", "ShankR", "FootL", "FootR",
    "EyeL", "EyeR", "BrowL", "BrowR", "EarL", "EarR", "Nose", "Mouth", "FrontHair", "BackHair"];
  let all26 = true;
  for (const k of mainKeys) if (!T[k]) all26 = false;
  check("angleTable 26 parts", all26 && T.LowerTorso.id === 269156352 && T.Mouth.id === 285605888 &&
    T.EarExtR1.id === 268763136 && T.Tail9.id === 270532608,
    "26 主部位 + 兔耳6 + 尾巴9（R Ear01#" + T.EarExtR1.id + " Tail09#" + T.Tail9.id + "）");
  /* 无表部位回退：返回 null */
  check("angleTable fallback", SK.spriteAngleOffset("NonExistPart", 45) === null,
    "无表项 → null（回退统一 sx 余弦表）");
  /* 级联链：兔耳 3 节累计 = 0.5³ = 0.125 @45° */
  const cl = SK.extChainOffset(["EarExtL3", "EarExtL2", "EarExtL1"], 45);
  check("angleTable ext chain", Math.abs(cl[cl.length - 1].h - 0.125) < 1e-12,
    "兔耳链 @45° 累计 H=" + cl[cl.length - 1].h + " = 0.5³");
}

/* 13. FreeBone 动作重定向（FreeBone.ini） */
{
  const FB = SK.FREEBONE_CFG;
  /* HeightForScale 基准缩放 */
  const fs200 = SK.freeBoneScale(200, false);
  const fs300 = SK.freeBoneScale(300, false);
  const fsWing = SK.freeBoneScale(300, true);
  check("freeBone scale base", fs200.scale === 1 && Math.abs(fs300.scale - 1.5) < 1e-12 && fsWing.scale === 1,
    "HFS(200)=1.00 HFS(300)=1.50 Wing(300/300)=1.00 基准200/300");
  /* DefLegLength 腿长查表与重定向比例 */
  const l100 = FB.legLengthOf(100001), l200 = FB.legLengthOf(200001);
  const rt = SK.retargetMotion({ hip_t: 10, armUpR: 0.5 }, 100001, 200001);
  check("freeBone retarget ratio", l100 === 70.546921 && l200 === 74.872253 &&
    Math.abs(rt.scale - 74.872253 / 70.546921) < 1e-12 &&
    Math.abs(rt.deltas.hip_t - 10 * rt.scale) < 1e-9 && rt.deltas.armUpR === 0.5,
    "100→200 scale=" + rt.scale.toFixed(6) + " hip_t 10→" + rt.deltas.hip_t.toFixed(4) + " 旋转不变");
  /* IMotionTranslateScale + BoneRadius + TemplateBaseType */
  check("freeBone ini constants", FB.IMotionTranslateScale[100001] === 2 && FB.IMotionTranslateScale[200001] === 5.8 &&
    FB.IMotionTranslateScale[300001] === 1 && FB.BoneRadius === 12 &&
    FB.TemplateBaseType[0].type === "0000100001" && FB.TemplateBaseType[1].type === "0000200001" &&
    FB.TemplateBaseType[2].type === "0000300001" && FB.TemplateBaseType[3].type === "0000300002",
    "iMotion 2/5.8/1 · Radius=12 · TypeID 0000100001/0000200001/0000300001/0000300002");
  /* S10-S12 管线级回归：精简→插值→重定向→重蒙皮全链路 0 NaN */
  let ok = true;
  try {
    const curves = SK.recordCurve("dance", ["armUpL", "foreL"], 90);
    const rd = SK.reduceKeys(curves.foreL, SK.MOTION_OPT.channelThreshold("rotate"));
    if (rd.maxDev > SK.MOTION_OPT.Threshold1) ok = false;
    for (let d = -90; d <= 90; d += 15) {
      const o11 = SK.spriteAngleOffset("EyeL", d);
      if (!isFinite(o11.h) || !isFinite(o11.v)) ok = false;
      const r12 = SK.retargetMotion(SK.poseMotion("run", 0.5).d, 200001, 100001);
      for (const k in r12.deltas) if (!isFinite(r12.deltas[k])) ok = false;
    }
    const res = pipe.deform(0.8, { motion: "dance", useLBS: true, useSpring: true, useSpriteAngle: true, headTurn: 45, dt: 1 / 30 });
    for (const v of res.verts) if (!isFinite(v.x) || !isFinite(v.y)) ok = false;
  } catch (e) { ok = false; }
  check("S10-S12 pipeline 0NaN", ok, "reduce+table+retarget+deform 全链路无异常无 NaN");
}

console.log(fails === 0 ? "\nALL TESTS PASSED" : "\n" + fails + " TEST(S) FAILED");
process.exit(fails === 0 ? 0 : 1);
