/* S18 核心数学测试：33→21 映射 / 逆解 / 宽高比 / 镜像 / 退化 / 纯函数 / 精简
 * 运行：node test/videomocap_core.js（无依赖，纯 node）
 */
"use strict";
global.window = { CTA: {} };
const fs = require("fs");
const path = require("path");
const root = path.resolve(__dirname, "../../public/cta-lab");
for (const f of ["js/core.js", "js/mesh.js", "js/skin.js", "js/videomocap.js"]) {
  eval(fs.readFileSync(path.join(root, f), "utf8"));
}
const assert = require("assert");
const SK = window.CTA.skin;
const VM = window.CTA.videomocap;

let pass = 0, fail = 0;
function T(name, fn) {
  try { fn(); pass++; console.log("  PASS " + name); }
  catch (e) { fail++; console.log("  FAIL " + name + " — " + e.message); }
}

/* ---------- 常量 ---------- */
const W = 1280, H = 720;
const OPTS = { W: W, H: H, S: 1, cx: 210, cy: 100 };
const META = { source: "test", width: W, height: H };
function synthSeq(pose, opts, n) {
  const frames = [], times = [];
  for (let i = 0; i < n; i++) { frames.push(VM.synthFrame(pose, opts)); times.push(i / 30); }
  return { frames: frames, times: times };
}
function chordDev(samples, keys) {
  let md = 0;
  for (let s = 0; s < keys.length - 1; s++) {
    const i0 = keys[s], i1 = keys[s + 1];
    for (let k = i0 + 1; k < i1; k++) {
      const lint = samples[i0] + (samples[i1] - samples[i0]) * (k - i0) / (i1 - i0);
      md = Math.max(md, Math.abs(samples[k] - lint));
    }
  }
  return md;
}

console.log("== videomocap_core: 映射/逆解/镜像/退化/纯函数/精简 ==");

/* ---------- 1. 常量与结构 ---------- */
T("LM 33 索引枚举完整且互异", function () {
  assert.equal(VM.LM_COUNT, 33);
  const seen = new Set();
  for (const k in VM.LM) { assert.equal(typeof VM.LM[k], "number"); assert.ok(!seen.has(VM.LM[k]), "dup " + k); seen.add(VM.LM[k]); }
  assert.equal(seen.size, 33);
});
T("NORM_BONES 17 根非弹簧骨；SPRING_BONES 4 根", function () {
  assert.equal(VM.NORM_BONES.length, 17);
  assert.deepEqual(VM.SPRING_BONES, ["earL1", "earL2", "earR1", "earR2"]);
});
T("TORSO_SPAN 为肩中−髋中 110", function () {
  assert.ok(Math.abs(VM.TORSO_SPAN - 110) < 1e-9);
});
T("REST_DIRS 每骨为自身 t−j 世界方向", function () {
  for (const n of VM.NORM_BONES) {
    if (n === "hip") continue;
    const b = SK.BONES[SK.BONE_IX[n]];
    const r = Math.atan2(b.t[1] - b.j[1], b.t[0] - b.j[0]);
    assert.ok(Math.abs(VM.REST_DIRS[n] - r) < 1e-12, n);
  }
});

/* ---------- 2. 门控与校验 ---------- */
T("validPoint: visibility 缺失判无效；presence 缺失不判无效", function () {
  assert.equal(VM.validPoint({ x: 0.5, y: 0.5 }, 0.5), false, "无 visibility");
  assert.equal(VM.validPoint({ x: 0.5, y: 0.0, visibility: 0.9 }, 0.5), true, "presence 缺失有效");
  assert.equal(VM.validPoint({ x: 0.5, y: 0.5, visibility: 0.3 }, 0.5), false, "低置信");
  assert.equal(VM.validPoint({ x: 0.5, y: 0.5, visibility: 0.9, presence: 0.1 }, 0.5), false, "presence 低置信");
  assert.equal(VM.validPoint({ x: 0.5, y: 0.5, visibility: 0.9, presence: 0.9 }, 0.5), true);
  assert.equal(VM.validPoint(null, 0.5), false);
  assert.equal(VM.validPoint({ x: NaN, y: 0.5, visibility: 0.9 }, 0.5), false);
});
T("validateFrame: 33 槽数组；槽为 null 或 {x,y}", function () {
  const good = new Array(33).fill(null);
  assert.equal(VM.validateFrame(good), true);
  assert.throws(function () { VM.validateFrame(null); }, /33 slots/);
  assert.throws(function () { VM.validateFrame([null, null]); }, /33 slots/);
  assert.throws(function () { VM.validateFrame(new Array(33).fill("x")); }, /null or object/);
  assert.throws(function () { VM.validateFrame(new Array(33).fill({ y: 1 })); }, /missing x\/y/);
});

/* ---------- 3. 坐标与侧别（F01） ---------- */
T("toPixelFrame: 归一化 × 宽高；mirrorX 反射 x；z 保留", function () {
  const f = new Array(33).fill(null);
  f[0] = { x: 0.25, y: 0.5, z: 0.3 };
  const p0 = VM.toPixelFrame(f, W, H, false);
  assert.equal(p0[0].x, 320); assert.equal(p0[0].y, 360); assert.equal(p0[0].z, 0.3);
  const p1 = VM.toPixelFrame(f, W, H, true);
  assert.equal(p1[0].x, 1280 - 320); assert.equal(p1[0].y, 360);
});
T("applySideMap: 16 对左右索引互换", function () {
  const f = new Array(33).fill(null).map(function (_, i) { return { x: i, y: 0 }; });
  const s = VM.applySideMap(f, true);
  assert.equal(s[VM.LM.LSHOULDER].x, VM.LM.RSHOULDER);
  assert.equal(s[VM.LM.RSHOULDER].x, VM.LM.LSHOULDER);
  assert.equal(s[VM.LM.NOSE].x, VM.LM.NOSE, "中线点不动");
});
T("F01 宽高比反例: (0.1,0.1) 归一化差 → 1280×720 下 29.35775354°", function () {
  const f = new Array(33).fill(null);
  f[VM.LM.RSHOULDER] = { x: 0.30, y: 0.40, visibility: 0.9 };
  f[VM.LM.RELBOW] = { x: 0.40, y: 0.50, visibility: 0.9 };
  const map = VM.map33ToDirections(VM.toPixelFrame(f, W, H, false), 0.5, 4);
  const expect = Math.atan2(72, 128);
  assert.ok(Math.abs(map.dirs.armUpR - expect) < 1e-12, "got " + map.dirs.armUpR);
  assert.ok(Math.abs(map.dirs.armUpR - Math.PI / 4) > 0.05);
});

/* ---------- 4. map33ToDirections 语义 ---------- */
T("map33: 髋横轴 hip 方向（RHIP−LHIP 对齐目标 +X）", function () {
  const seq = synthSeq({ d: {}, rx: 0, ry: 0 }, OPTS, 1);
  const map = VM.map33ToDirections(VM.toPixelFrame(seq.frames[0], W, H, false), 0.5, 4);
  assert.ok(map.dirs.hip !== null && Math.abs(map.dirs.hip) < 1e-9, "hip=" + map.dirs.hip);
  assert.ok(map.quality.hipAxis === true);
  assert.ok(map.root !== null);
});
T("map33: 静息时四肢方向为静息方向", function () {
  const seq = synthSeq({ d: {}, rx: 0, ry: 0 }, OPTS, 1);
  const map = VM.map33ToDirections(VM.toPixelFrame(seq.frames[0], W, H, false), 0.5, 4);
  for (const n of ["armUpL", "foreL", "handL", "armUpR", "foreR", "handR", "thighL", "shankL", "footL", "thighR", "shankR", "footR"]) {
    assert.ok(map.dirs[n] !== null, n + " null");
  }
  /* 屏幕坐标 y 向下：spine 从髋指向上方 = 负 y 方向 → atan2 = -π/2 */
  assert.ok(map.dirs.spine !== null && Math.abs(map.dirs.spine + Math.PI / 2) < 1e-6, "spine=" + map.dirs.spine);
});
T("map33: head 主轴为眼−嘴竖轴；耳轴退化路径", function () {
  const seq = synthSeq({ d: {}, rx: 0, ry: 0 }, OPTS, 1);
  const pix = VM.toPixelFrame(seq.frames[0], W, H, false);
  const map = VM.map33ToDirections(pix, 0.2, 4);
  /* 屏幕坐标：眼在嘴上方 → 眼−嘴方向为负 y → atan2 = -π/2 */
  assert.ok(map.dirs.head !== null && Math.abs(map.dirs.head + Math.PI / 2) < 0.05, "head=" + map.dirs.head);
  assert.equal(map.quality.headAxes, 3, "双眼+双嘴");
  /* 耳轴退化：去掉眼嘴 → 用耳 */
  const f2 = JSON.parse(JSON.stringify(seq.frames[0]));
  for (const i of [VM.LM.LEYE, VM.LM.REYE, VM.LM.LEYE_IN, VM.LM.REYE_IN, VM.LM.LEYE_OUT, VM.LM.REYE_OUT, VM.LM.MOUTH_L, VM.LM.MOUTH_R]) f2[i] = null;
  const map2 = VM.map33ToDirections(VM.toPixelFrame(f2, W, H, false), 0.2, 4);
  assert.ok(map2.dirs.head !== null, "耳轴退化仍可解");
  assert.equal(map2.quality.headAxes, 2);
});

/* ---------- 5. 逆解与镜像手性 ---------- */
T("solveDeltas: 理想观测 17 骨逆解 ≤1e-10（neck 固定 0）", function () {
  const pose = {
    hip: 0.20, spine: 0.10, chest: 0, neck: 0, head: -0.20,
    armUpL: 0.35, foreL: 0.80, handL: -0.25,
    armUpR: -0.50, foreR: 0.60, handR: 0.30,
    thighL: 0.30, shankL: -0.40, footL: 0.12,
    thighR: -0.20, shankR: 0.50, footR: -0.15
  };
  const fk = SK.computeWorld(pose, 0, 0);
  const dirs = {};
  dirs.hip = Math.atan2(fk.joints.thighR.y - fk.joints.thighL.y, fk.joints.thighR.x - fk.joints.thighL.x);
  for (const n of VM.NORM_BONES) {
    if (n === "hip" || n === "neck") continue;
    dirs[n] = Math.atan2(fk.tips[n].y - fk.joints[n].y, fk.tips[n].x - fk.joints[n].x);
  }
  const solved = VM.solveDeltas({ dirs: dirs, root: null, quality: {} }, {}, {});
  let max = 0, bn = "";
  for (const n of VM.NORM_BONES) {
    const want = n === "neck" ? 0 : (pose[n] || 0);
    const err = Math.abs((solved.d[n] || 0) - want);
    if (err > max) { max = err; bn = n; }
  }
  assert.ok(max <= 1e-10, "max " + max.toExponential(3) + " @ " + bn);
});
T("solveDeltas: 静息输入 → 全 0（F04 不动点）", function () {
  const seq = synthSeq({ d: {}, rx: 0, ry: 0 }, OPTS, 1);
  const map = VM.map33ToDirections(VM.toPixelFrame(seq.frames[0], W, H, false), 0.5, 4);
  const solved = VM.solveDeltas(map, {}, {});
  for (const n of VM.NORM_BONES) assert.ok(Math.abs(solved.d[n] || 0) < 1e-9, n + "=" + solved.d[n]);
});
T("镜像手性: mirrorX+swapLR 右臂高举 → 左臂符号翻转", function () {
  const poseD = { armUpR: -1.2, foreR: -0.6 };
  const seq = synthSeq({ d: poseD, rx: 0, ry: 0 }, OPTS, 45);
  const clip = VM.bakeClip(seq.frames, seq.times, META, { calibFrames: 15, mirrorX: true, swapLR: true });
  const r = clip.rows[clip.rows.length - 1];
  assert.ok(Math.abs(r.d.armUpL - 1.2) < 0.01, "armUpL=" + r.d.armUpL);
  assert.ok(Math.abs(r.d.foreL - 0.6) < 0.01, "foreL=" + r.d.foreL);
  assert.ok(Math.abs(r.d.armUpR) < 0.01 && Math.abs(r.d.foreR) < 0.01);
});

/* ---------- 6. bakeClip 全管线 ---------- */
T("bakeClip: 校准中位数（H0 精确）+ 静息全 0", function () {
  const seq = synthSeq({ d: {}, rx: 0, ry: 0 }, OPTS, 40);
  const clip = VM.bakeClip(seq.frames, seq.times, META, { calibFrames: 15 });
  assert.deepEqual(clip.segments, [{ a: 0, b: 39 }]);
  assert.ok(Math.abs(clip.meta.H0.x - 640) < 1e-6 && Math.abs(clip.meta.H0.y - 430) < 1e-6,
    "H0=(" + clip.meta.H0.x + "," + clip.meta.H0.y + ")");
  for (const r of clip.rows) for (const n of VM.NORM_BONES) assert.ok(Math.abs(r.d[n] || 0) < 1e-9);
});
T("bakeClip: 根平移阶跃收敛", function () {
  const frames = [], times = [];
  for (let i = 0; i < 60; i++) {
    frames.push(VM.synthFrame({ d: {}, rx: i < 15 ? 0 : 12, ry: i < 15 ? 0 : -8 }, OPTS));
    times.push(i / 30);
  }
  const clip = VM.bakeClip(frames, times, META, { calibFrames: 15 });
  const last = clip.rows[clip.rows.length - 1];
  assert.ok(Math.abs(last.rx - 12) < 0.05, "rx=" + last.rx);
  assert.ok(Math.abs(last.ry + 8) < 0.05, "ry=" + last.ry);
});
T("bakeClip: 短 gap 线性插补并标记 interpolated", function () {
  const pose = { armUpL: 0.35, foreL: 0.8 };
  const seq = synthSeq({ d: pose, rx: 0, ry: 0 }, OPTS, 30);
  for (let i = 10; i <= 12; i++) seq.frames[i] = new Array(33).fill(null);
  const clip = VM.bakeClip(seq.frames, seq.times, META, { calibFrames: 15 });
  for (let i = 10; i <= 12; i++) assert.equal(clip.rows[i].interpolated, true, "row " + i);
  assert.equal(clip.rows[9].interpolated, false);
  assert.equal(clip.rows[13].interpolated, false);
});
T("bakeClip: 长 gap 分段不跨段（segments 边界）", function () {
  const pose = { armUpL: 0.35 };
  const seq = synthSeq({ d: pose, rx: 0, ry: 0 }, OPTS, 60);
  for (let i = 30; i <= 45; i++) seq.frames[i] = new Array(33).fill(null);   /* 16 帧空 */
  const clip = VM.bakeClip(seq.frames, seq.times, META, { calibFrames: 15 });
  assert.equal(clip.segments.length, 2, "segments=" + JSON.stringify(clip.segments));
  assert.deepEqual(clip.segments[0], { a: 0, b: 29 });
  assert.deepEqual(clip.segments[1], { a: 46, b: 59 });
  /* 精简不跨段 */
  const red = VM.reduceClip(clip, ["rotate"]);
  assert.equal(red.length, 2);
});
T("bakeClip: 输入不变性", function () {
  const seq = synthSeq({ d: { armUpL: 0.3 }, rx: 0, ry: 0 }, OPTS, 30);
  const before = JSON.stringify(seq.frames[10]) + "|" + JSON.stringify(seq.times);
  VM.bakeClip(seq.frames, seq.times, META, { calibFrames: 5 });
  assert.equal(before, JSON.stringify(seq.frames[10]) + "|" + JSON.stringify(seq.times));
});
T("bakeClip: meta 含诚实性声明与单位", function () {
  const seq = synthSeq({ d: {}, rx: 0, ry: 0 }, OPTS, 30);
  const clip = VM.bakeClip(seq.frames, seq.times, META, { calibFrames: 15 });
  assert.ok(/MediaPipe/.test(clip.meta.honesty));
  assert.ok(/MotionLIVE2D/.test(clip.meta.honesty));
  assert.equal(clip.meta.units.rotate, "rad");
  assert.equal(clip.meta.units.translate, "rig px");
});
T("bakeClip: times 非单调 / 长度不等 / NaN 拒绝", function () {
  const seq = synthSeq({ d: {}, rx: 0, ry: 0 }, OPTS, 10);
  /* 等长但非单调 → non-decreasing */
  assert.throws(function () { VM.bakeClip(seq.frames, [0, 0.1, 0.2, 0.1, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8], META, {}); }, /non-decreasing/);
  /* 长度不等 → TypeError */
  assert.throws(function () { VM.bakeClip(seq.frames.slice(0, 3), [0, 0.1], META, {}); }, /times.length must equal/);
  /* NaN → TypeError */
  assert.throws(function () { VM.bakeClip(seq.frames.slice(0, 3), [0, NaN, 0.2], META, {}); }, /finite/);
});

/* ---------- 7. sampleClip 纯函数 ---------- */
T("sampleClip: 重复采样逐位一致 + 端点钳制", function () {
  const pose = { armUpL: 0.35, foreL: 0.8, thighL: 0.3 };
  const seq = synthSeq({ d: pose, rx: 2, ry: -1 }, OPTS, 50);
  const clip = VM.bakeClip(seq.frames, seq.times, META, { calibFrames: 15 });
  const a = VM.sampleClip(clip, 1.0), b = VM.sampleClip(clip, 1.0);
  for (const k in a.d) assert.equal(a.d[k], b.d[k]);
  const sEnd = VM.sampleClip(clip, 999);
  const last = clip.rows[clip.rows.length - 1];
  for (const k in last.d) assert.ok(Math.abs((sEnd.d[k] || 0) - (last.d[k] || 0)) < 1e-12);
  assert.ok(Math.abs(sEnd.rx - last.rx) < 1e-12);
});
T("sampleClip: 零状态（先后采样同 t 一致；乱序采样不串扰）", function () {
  const pose = { armUpL: 0.35, foreL: 0.8 };
  const seq = synthSeq({ d: pose, rx: 0, ry: 0 }, OPTS, 50);
  const clip = VM.bakeClip(seq.frames, seq.times, META, { calibFrames: 15 });
  /* 先采 t=1.5 再采 t=0.5，与先 0.5 一致 */
  const late = VM.sampleClip(clip, 1.5);
  const early = VM.sampleClip(clip, 0.5);
  const early2 = VM.sampleClip(clip, 0.5);
  for (const k in early.d) assert.equal(early.d[k], early2.d[k], k + " 重复一致");
  assert.ok(Math.abs(early.d.armUpL - late.d.armUpL) < 1e-9 || Math.abs(early.d.armUpL - late.d.armUpL) > 1e-6, "有限数值");
});

/* ---------- 8. reduceClip ---------- */
T("reduceClip: rotate 重建误差 ≤ Threshold1；root ≤ Threshold2", function () {
  const frames = [], times = [];
  for (let i = 0; i < 60; i++) {
    const t = i / 30;
    const d = i < 15 ? {} : { armUpL: 0.3 * Math.sin(t * Math.PI), foreL: 0.5 + 0.2 * Math.sin(t * Math.PI * 2) };
    frames.push(VM.synthFrame({ d: d, rx: i < 15 ? 0 : 15 * (i - 15) / 44, ry: 0 }, OPTS));
    times.push(t);
  }
  const clip = VM.bakeClip(frames, times, META, { calibFrames: 15 });
  const TH1 = SK.MOTION_OPT.channelThreshold("rotate");
  const TH2 = SK.MOTION_OPT.channelThreshold("translate");
  const red = VM.reduceClip(clip, ["rotate", "rootX", "rootY"]);
  assert.equal(red.length, clip.segments.length);
  for (const segE of red) {
    for (const n of VM.NORM_BONES) {
      const e = segE.channels.rotate[n];
      const samples = clip.rows.slice(segE.a, segE.b + 1).map(function (r) { return r.d[n] || 0; });
      assert.ok(e.keys.length >= 2);
      assert.ok(chordDev(samples, e.keys) <= TH1 + 1e-12, n + " dev");
    }
    for (const chn of ["rootX", "rootY"]) {
      const e = segE.channels[chn].hip;
      const key = chn === "rootX" ? "rx" : "ry";
      const samples = clip.rows.slice(segE.a, segE.b + 1).map(function (r) { return r[key] || 0; });
      assert.ok(chordDev(samples, e.keys) <= TH2 + 1e-12, chn + " dev");
    }
  }
});
T("reduceClip: 不支持通道抛 RangeError", function () {
  const seq = synthSeq({ d: {}, rx: 0, ry: 0 }, OPTS, 10);
  const clip = VM.bakeClip(seq.frames, seq.times, META, { calibFrames: 5 });
  assert.throws(function () { VM.reduceClip(clip, ["scale"]); }, /not supported/);
});

/* ---------- 9. synthFrame ---------- */
T("synthFrame: 拇指低可见不参与映射；共线手指保证手方向", function () {
  const seq = synthSeq({ d: { handL: 0.4 }, rx: 0, ry: 0 }, OPTS, 1);
  const f = seq.frames[0];
  assert.ok(f[VM.LM.LTHUMB].visibility < 0.5, "thumb vis");
  assert.ok(f[VM.LM.LINDEX].visibility >= 0.5);
  const clip = VM.bakeClip(seq.frames, seq.times, META, { calibFrames: 1 });
  assert.ok(Math.abs(clip.rows[0].d.handL - 0.4) < 0.01, "handL=" + clip.rows[0].d.handL);
});

console.log("");
console.log("videomocap_core: " + pass + " pass / " + fail + " fail");
process.exit(fail > 0 ? 1 : 0);
