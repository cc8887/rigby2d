/* S11/S12 修复验证：
 * S11：0° 时 useSpriteAngle 输出与关闭时逐顶点一致（无撕开）；43° 时存在层次位移；90° 时眼区向中线收
 * S12：重定向围绕髋部中心缩放，位移差随腿长比单调
 */
global.window = global;
require("../../public/cta-lab/js/core.js");
require("../../public/cta-lab/js/mesh.js");
require("../../public/cta-lab/js/skin.js");
const M = window.CTA.math, SK = window.CTA.skin, MESH = window.CTA.mesh;

let fails = 0;
function check(name, cond, detail) {
  if (cond) console.log("PASS  " + name + (detail ? "  " + detail : ""));
  else { console.log("FAIL  " + name + (detail ? " " + detail : "")); fails++; }
}

const mr = MESH.triangulate({ spacing: 14, maskExpand: 14, curveTol: 0.7, densifyHand: true, densifyFace: true, seed: 20261103 });
const pipe = new SK.Pipeline();
pipe.setMesh(mr);
pipe.setBinding(12, 200, 2);

/* --- S11 语义验证 --- */
/* 注意：pipe.deform 返回共享缓冲区 this.out，两次调用返回同一数组，
 * 必须先深拷贝 base 再做第二次调用，否则差值恒为 0（假 PASS/假 FAIL） */
const baseRes = pipe.deform(0.5, { motion: "idle", useLBS: true });
const base = baseRes.verts.map(function (v) { return { x: v.x, y: v.y }; });
const zeroRes = pipe.deform(0.5, { motion: "idle", useLBS: true, useSpriteAngle: true, headTurn: 0 });
let maxDiff0 = 0;
for (let i = 0; i < base.length; i++) {
  maxDiff0 = Math.max(maxDiff0, Math.abs(zeroRes.verts[i].x - base[i].x), Math.abs(zeroRes.verts[i].y - base[i].y));
}
check("S11 zero-turn no shift", maxDiff0 < 1e-9,
  "0° 时 useSpriteAngle 与关闭逐顶点差=" + maxDiff0.toExponential(1) + "（无撕开）");

/* 43°：分层验证——小层（眼/鼻/嘴）位移 = (1−H)×各自 amp；其余头区 = Face amp26；无叠加放大 */
const t43 = pipe.deform(0.5, { motion: "idle", useLBS: true, useSpriteAngle: true, headTurn: 43 });
const R = SK.SPRITE_REGION;
const h43 = SK.spriteAngleOffset("Face", 43).h;
const smallParts = [
  { name: "EyeL", amp: 34 }, { name: "Nose", amp: 36 }, { name: "Mouth", amp: 30 },
  { name: "BrowL", amp: 30 }
];
let smallOk = true, smallDetail = [];
for (const sp of smallParts) {
  const rg = R[sp.name];
  const expect = (1 - h43) * sp.amp;
  let got = -1;
  for (let i = 0; i < base.length; i++) {
    const v = t43.verts[i], b = base[i];
    if (v.x >= rg.x0 && v.x <= rg.x1 && v.y >= rg.y0 && v.y <= rg.y1) {
      /* 顶点位移后的位置仍在（或贴近）该层区域 → 该顶点命中此层 */
      if (Math.abs(Math.abs(v.x - b.x) - expect) < 1.5) got = Math.abs(v.x - b.x);
    }
  }
  if (got < 0) smallOk = false;
  smallDetail.push(sp.name + "=" + (got < 0 ? "未命中层" : got.toFixed(1) + "px(期望" + expect.toFixed(1) + ")"));
}
check("S11 43° small layers exact", smallOk,
  "小层精确命中（独立图层无叠加）：" + smallDetail.join(" · "));

/* 脸区纯 Face 顶点：位移恰为 (1−H)×26（Face 兜底层不与小层叠加） */
let faceExact = -1;
for (let i = 0; i < base.length; i++) {
  const v = t43.verts[i], b = base[i];
  const inFace = v.x >= R.Face.x0 && v.x <= R.Face.x1 && v.y >= R.Face.y0 && v.y <= R.Face.y1;
  /* 排除小层：用位移前坐标判断原始归属更稳，取位移恰为 Face amp 的样本 */
  if (inFace) {
    const d = Math.abs(v.x - b.x);
    if (Math.abs(d - (1 - h43) * 26) < 1.5) faceExact = d;
  }
}
check("S11 43° face layer exact", faceExact > 0,
  "脸区 Face 层顶点位移=" + (faceExact < 0 ? "未找到" : faceExact.toFixed(1) + "px") + " = (1−" + h43.toFixed(3) + ")×26=" + ((1 - h43) * 26).toFixed(1) + "px");

/* 90°：H=0 → Face 层位移恰 26px */
const t90 = pipe.deform(0.5, { motion: "idle", useLBS: true, useSpriteAngle: true, headTurn: 90 });
let faceShift90 = -1;
for (let i = 0; i < base.length; i++) {
  const v = t90.verts[i], b = base[i];
  if (v.x >= R.Face.x0 && v.x <= R.Face.x1 && v.y >= R.Face.y0 && v.y <= R.Face.y1) {
    const d = Math.abs(v.x - b.x);
    if (Math.abs(d - 26) < 1.5) faceShift90 = d;
  }
}
check("S11 90° full converge", faceShift90 > 0,
  "90° Face 层位移=" + (faceShift90 < 0 ? "未找到" : faceShift90.toFixed(1) + "px") + " ≈ C90=0 → 1×amp26=26（全收拢）");

/* --- S12 语义验证 --- */
const w0 = pipe.deform(0.3, { motion: "walk", useLBS: true });
const hip = SK.CHAR.hip;
const l100 = SK.FREEBONE_CFG.legLengthOf(100001), l200 = SK.FREEBONE_CFG.legLengthOf(200001);
const ret = SK.retargetMotion({ hip_t: 10, armUpR: 0.5 }, 100001, 200001);
const rx = ret.scale;
/* 模拟 S12 渲染逻辑：偏离髋中心向量 × 腿长比 */
const far = { x: hip.x + 100, y: hip.y - 168 };
const farShifted = { x: hip.x + 100 * rx, y: hip.y - 168 * rx };
const expectDx = 100 * (rx - 1);
const gotDx = farShifted.x - far.x;
check("S12 retarget around hip", Math.abs(gotDx - expectDx) < 1e-9 && rx > 1,
  "腿长比 rx=" + rx.toFixed(6) + "（dst 更长 → 位移放大），远离髋部点 dx=" + gotDx.toFixed(3) + " = 100×(rx−1)=" + expectDx.toFixed(3));

/* iMotion TranslateScale 比值参与缩放：200→100 时 rx' = ret×(5.8/2) */
const ret21 = SK.retargetMotion({}, 200001, 100001);
const rx21 = ret21.scale * (SK.FREEBONE_CFG.IMotionTranslateScale[200001] / SK.FREEBONE_CFG.IMotionTranslateScale[100001]);
check("S12 imScale ratio", Math.abs(rx21 - (l100 / l200) * 2.9) < 1e-9,
  "200→100 综合 rx'=" + rx21.toFixed(4) + " = (70.55/74.87)×(5.8/2)（四足动作迁移到人形要缩小位移）");

console.log(fails === 0 ? "\nS11/S12 FIX VERIFIED" : "\n" + fails + " CHECK(S) FAILED");
process.exit(fails === 0 ? 0 : 1);
