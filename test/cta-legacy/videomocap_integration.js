/* S18 集成测试：fixture 180 帧离线动作源全管线（报告 5c 帧段设计）
 * 帧段: 0-29 校准 / 30-59 动作 / 60-65 短 gap / 66-89 动作 / 90-119 抖动 /
 *       120-125 肩髋低可见 / 126-149 动作 / 150-179 长空段
 * 运行：node test/videomocap_integration.js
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

console.log("== videomocap_integration: 180 帧离线动作源全管线 ==");

const fx = JSON.parse(fs.readFileSync(path.join(root, "test/fixtures/s18_landmarks_v1.json"), "utf8"));
assert.equal(fx.schemaVersion, 1);
assert.equal(fx.frameCount, 180);
assert.equal(fx.fps, 30);
assert.equal(fx.width, 1280);
assert.equal(fx.height, 720);
assert.equal(fx.frames.length, 180);
assert.equal(fx.times.length, 180);
assert.ok(/MediaPipe/.test(fx.metadata.honesty));

/* 帧段实际分布核验（fixture 元数据与数据一致） */
function nullCount(fr) { let n = 0; for (const p of fr) if (p) n++; return n; }
T("fixture 帧段分布与 framePlan 一致", function () {
  for (let i = 60; i <= 65; i++) assert.equal(nullCount(fx.frames[i]), 0, "60-65 应全 null @" + i);
  for (let i = 150; i <= 179; i++) assert.equal(nullCount(fx.frames[i]), 0, "150-179 应全 null @" + i);
  for (let i = 0; i <= 59; i++) assert.ok(nullCount(fx.frames[i]) === 33, "0-59 全观测 @" + i);
  for (let i = 120; i <= 125; i++) {
    const vis = fx.frames[i][VM.LM.LHIP].visibility;
    assert.ok(vis < 0.5, "120-125 肩髋低可见 @" + i + " vis=" + vis);
  }
});

/* ---------- 全管线烘焙 ---------- */
/* calibFrames=30 对齐 fixture 实际校准段（0-29 静息共 30 帧）：滤波器重建点落在动作首帧 30 */
const clip = VM.bakeClip(fx.frames, fx.times, { source: "s18_landmarks_v1", width: fx.width, height: fx.height }, { calibFrames: 30 });

T("烘焙: 180 帧单段（150-179 尾部空不构成第二段）；校准精确", function () {
  assert.equal(clip.frameCount, 180);
  assert.equal(clip.segments.length, 1);
  assert.deepEqual(clip.segments[0], { a: 0, b: 149 });
  assert.ok(Math.abs(clip.meta.H0.x - 640) < 1e-6, "H0.x=" + clip.meta.H0.x);
  assert.ok(Math.abs(clip.meta.H0.y - 430) < 1e-6, "H0.y=" + clip.meta.H0.y);
  assert.ok(Math.abs(clip.meta.scale - 1) < 1e-9, "scale=" + clip.meta.scale);
});
T("烘焙: 60-65 短 gap 插补并标记", function () {
  for (let i = 60; i <= 65; i++) assert.equal(clip.rows[i].interpolated, true, "@" + i);
  assert.equal(clip.rows[59].interpolated, false);
  assert.equal(clip.rows[66].interpolated, false);
  /* 插补值单调（根 rx 从 59 帧到 66 帧线性增长） */
  const a = clip.rows[59].rx, b = clip.rows[66].rx;
  for (let i = 60; i <= 65; i++) {
    const u = (i - 59) / 7;
    const want = a + (b - a) * u;
    assert.ok(Math.abs(clip.rows[i].rx - want) < 1e-9, "@" + i + " rx=" + clip.rows[i].rx + " want=" + want);
  }
});
T("烘焙: 90-119 抖动段滤波后曲线平滑（差分有界）", function () {
  /* OneEuro 后帧间 |Δd| 应显著小于原始噪声幅度换算（0.8px 均匀噪声 ≈ 0.011 rad 最大单帧角噪声） */
  let maxStep = 0;
  for (let i = 91; i <= 119; i++) {
    const step = Math.abs(clip.rows[i].d.foreL - clip.rows[i - 1].d.foreL);
    if (step > maxStep) maxStep = step;
  }
  /* 正弦信号本身每帧变化 ~0.29*2π*0.5/30 ≈ 0.03；噪声被滤到远小于此 */
  assert.ok(maxStep < 0.05, "maxStep=" + maxStep.toFixed(4));
});
T("烘焙: 120-125 肩髋丢失段腿保持（held）+ root 保持", function () {
  /* 肩髋低可见 → spine/chest/armUp/thigh 无观测 → held 标记；root 保持上一行 */
  for (let i = 120; i <= 125; i++) {
    assert.ok(typeof clip.rows[i].d.thighL === "number");
    /* root 保持：120 帧的 rx 与 119 帧一致（无新观测不更新） */
    assert.ok(Math.abs(clip.rows[i].rx - clip.rows[119].rx) < 1e-12, "@" + i);
  }
  /* 腿部方向仍有观测（膝/踝未丢）→ thigh 有独立方向可用 */
  /* 注意：thigh 的观测链是 hip→knee；hip 点低可见 → thigh 也 held */
  /* 根 rx 在 126 帧恢复更新（肩髋重新可见） */
  assert.ok(Math.abs(clip.rows[126].rx - clip.rows[125].rx) > 1e-6 || clip.rows[126].valid === true);
});
T("烘焙: 150-179 长空段全部 held 且保持末帧姿态", function () {
  const lastValid = clip.rows[149];
  assert.equal(lastValid.valid, true, "149 是最后有效帧");
  for (let i = 150; i <= 179; i++) {
    assert.equal(clip.rows[i].valid, false, "@" + i);
    assert.equal(clip.rows[i].held, true, "@" + i);
    for (const n of ["armUpL", "foreL", "thighL", "shankL"]) {
      assert.ok(Math.abs(clip.rows[i].d[n] - lastValid.d[n]) < 1e-12, "@" + i + " " + n);
    }
    assert.ok(Math.abs(clip.rows[i].rx - lastValid.rx) < 1e-12);
  }
});
/* ---------- 参考重放（与 bakeClip 滤波纪律逐帧一致的独立重算） ----------
 * 逆解精确性已由冒烟 A/B 组验证；此处独立重放 map33→solve→OneEuro 全纪律
 * （gap 重置 / 首个非静息帧重建（阈值 5e-3，与实现常量一致）/ ensureF 惰性初始化
 * / root 双髋有效才更新），断言烘焙行与参考逐位一致——滤波环节无隐藏状态差异 */
const REF = (function () {
  const seq = [];
  let prevD = null, prevC = null;
  for (let i = 0; i < fx.frameCount; i++) {
    const pix = VM.applySideMap(VM.toPixelFrame(fx.frames[i], fx.width, fx.height, false), false);
    const mapped = VM.map33ToDirections(pix, clip.meta.threshold, clip.meta.minLen);
    if (!mapped.root && !VM.NORM_BONES.some(n => mapped.dirs[n] !== null && mapped.dirs[n] !== undefined)) { seq.push(null); continue; }
    const solved = VM.solveDeltas(mapped, prevD, prevC);
    prevD = solved.d; prevC = solved.D;
    seq.push({ d: solved.d, root: mapped.root });
  }
  const bank = {}; for (const n of VM.NORM_BONES) bank[n] = null;
  let fxr = null, fyr = null, started = false, lastValid = -1;
  const out = [];
  for (let i = 0; i < fx.frameCount; i++) {
    const s = seq[i];
    if (!s) { out.push(null); continue; }
    const t = fx.times[i];
    if (lastValid >= 0 && i - lastValid > 1) { for (const n of VM.NORM_BONES) bank[n] = null; fxr = null; fyr = null; }
    if (!started) {
      const rootOff = s.root ? { x: clip.meta.scale * (s.root.x - clip.meta.H0.x), y: clip.meta.scale * (s.root.y - clip.meta.H0.y) } : null;
      const moving = VM.NORM_BONES.some(n => Math.abs(s.d[n] || 0) > 5e-3) ||
        (rootOff && (Math.abs(rootOff.x) > 5e-3 || Math.abs(rootOff.y) > 5e-3));
      if (moving) { for (const n of VM.NORM_BONES) bank[n] = null; fxr = null; fyr = null; started = true; }
    }
    const row = { d: {}, rx: null, ry: null };
    for (const n of VM.NORM_BONES) {
      const x = s.d[n] || 0;
      if (!bank[n]) { bank[n] = new VM.OneEuroFilter(t, x, 0, clip.meta.minCutoff, clip.meta.beta, clip.meta.dCutoff); row.d[n] = x; }
      else row.d[n] = bank[n].filter(t, x);
    }
    if (s.root) {
      const rx0 = clip.meta.scale * (s.root.x - clip.meta.H0.x), ry0 = clip.meta.scale * (s.root.y - clip.meta.H0.y);
      if (!fxr) { fxr = new VM.OneEuroFilter(t, rx0, 0, clip.meta.minCutoff, clip.meta.beta, clip.meta.dCutoff); row.rx = rx0; }
      else row.rx = fxr.filter(t, rx0);
      if (!fyr) { fyr = new VM.OneEuroFilter(t, ry0, 0, clip.meta.minCutoff, clip.meta.beta, clip.meta.dCutoff); row.ry = ry0; }
      else row.ry = fyr.filter(t, ry0);
    }
    out.push(row);
    lastValid = i;
  }
  return out;
})();

T("烘焙: 全段 = OneEuro 参考重放（滤波纪律逐位对照）", function () {
  let max = 0, bn = "", maxRx = 0, maxRy = 0;
  for (let i = 0; i < fx.frameCount; i++) {
    const r = REF[i];
    if (!r) { assert.equal(clip.rows[i].valid, false, "@" + i + " 无观测帧应 valid=false"); continue; }
    for (const n of VM.NORM_BONES) {
      const err = Math.abs(clip.rows[i].d[n] - r.d[n]);
      if (err > max) { max = err; bn = n + "@" + i; }
    }
    if (r.rx != null) maxRx = Math.max(maxRx, Math.abs(clip.rows[i].rx - r.rx));
    if (r.ry != null) maxRy = Math.max(maxRy, Math.abs(clip.rows[i].ry - r.ry));
  }
  assert.ok(max <= 1e-12, "17 骨重放误差 " + max.toExponential(3) + " @ " + bn);
  assert.ok(maxRx <= 1e-12, "root rx 重放误差 " + maxRx.toExponential(3));
  assert.ok(maxRy <= 1e-12, "root ry 重放误差 " + maxRy.toExponential(3));
});
/* 生成器公式复刻（与 .agent/gen_s18_fixtures.js 一致）——供滞后界参考 */
function expectedD(i, n) {
  if (i < 30) return 0;
  const t = i / 30;
  const w = 2 * Math.PI * 0.5;
  const table = {
    armUpL: 0.30 * Math.sin(w * t), foreL: 0.55 + 0.25 * Math.sin(w * t + 0.7),
    armUpR: -0.30 * Math.sin(w * t), foreR: 0.55 + 0.25 * Math.sin(w * t + 0.7),
    thighL: 0.20 * Math.sin(2 * w * t), shankL: -0.35 * Math.sin(2 * w * t + 0.5),
    thighR: -0.20 * Math.sin(2 * w * t), shankR: 0.35 * Math.sin(2 * w * t + 0.5),
    spine: 0.06 * Math.sin(w * t), head: -0.10 * Math.sin(w * t + 1.0)
  };
  return table[n] || 0;
}
T("烘焙: 动作段正弦跟踪（滞后有界 + 首帧直通）", function () {
  /* OneEuro(min_cutoff=1, beta≈0) 对 0.5Hz/0.25 幅正弦的稳态相位滞后：
   * 一阶低通 τ=1/(2π·1Hz)≈0.159s → 相位滞后 atan(π·τ)≈26.6°、幅值衰减≈0.89
   * → 持续跟踪误差 ~0.11 rad（物理滞后而非瞬态；消除滞后需 cutoff≥10Hz 即近乎关滤波） */
  assert.ok(Math.abs(clip.rows[30].d.foreR - expectedD(30, "foreR")) < 1e-9,
    "动作首帧直通（滤波器组于首个非静息帧重建） foreR@30=" + clip.rows[30].d.foreR.toFixed(6));
  let max = 0, at = -1;
  for (let i = 30; i <= 59; i++) {
    const err = Math.abs(clip.rows[i].d.foreR - expectedD(i, "foreR"));
    if (err > max) { max = err; at = i; }
  }
  assert.ok(max <= 0.13, "foreR 30-59 稳态滞后界 " + max.toFixed(4) + " @" + at);
});

/* ---------- 注册与回放 ---------- */
T("注册播放: clip 注册后端点钳制与采样一致性", function () {
  const MID = "s18:fixture";
  SK.registerMotion(MID, { sample: function (t) { return VM.sampleClip(clip, t); }, duration: clip.duration });
  try {
    const p = SK.poseMotion(MID, 1.0);
    const ref = VM.sampleClip(clip, 1.0);
    for (const n of VM.NORM_BONES) {
      assert.ok(Math.abs((p.d[n] || 0) - (ref.d[n] || 0)) < 1e-12, n);
    }
    assert.ok(Math.abs(p.rx - ref.rx) < 1e-12);
    const over = SK.poseMotion(MID, 999);
    const lastRow = clip.rows[clip.rows.length - 1];
    assert.ok(Math.abs(over.rx - lastRow.rx) < 1e-12, "钳制 rx=" + over.rx);
  } finally {
    SK.unregisterMotion(MID);
  }
});
T("注册播放: recordCurve translate 含根平移（root 不丢，F08）", function () {
  const MID = "s18:fixture";
  SK.registerMotion(MID, { sample: function (t) { return VM.sampleClip(clip, t); }, duration: clip.duration });
  try {
    /* 根平移差轨（hip 键）：与参考重放逐位一致 + 稳态滞后界 */
    const rootX = SK.recordCurve(MID, ["hip"], 180, "translate", { space: "rootDelta", axis: "x" });
    assert.ok(rootX.hip.length === 180);
    assert.ok(Math.abs(rootX.hip[29]) < 0.01, "校准段 rx=0 @29=" + rootX.hip[29]);
    assert.ok(Math.abs(rootX.hip[149] - REF[149].rx) < 1e-9,
      "rx@149=" + rootX.hip[149].toFixed(4) + " 重放=" + REF[149].rx.toFixed(4));
    /* 线性增长的 OneEuro 稳态滞后：末帧 ≈14.4-14.5 < 15，不超调 */
    assert.ok(rootX.hip[149] > 13 && rootX.hip[149] <= 15 + 1e-9, "稳态滞后界 rx@149=" + rootX.hip[149].toFixed(4));
  } finally {
    SK.unregisterMotion(MID);
  }
});

/* ---------- 精简与重建 ---------- */
T("精简: reduceClip 按段×通道重建误差 ≤ 阈值", function () {
  const TH1 = SK.MOTION_OPT.channelThreshold("rotate");
  const red = VM.reduceClip(clip, ["rotate", "rootX", "rootY"]);
  assert.equal(red.length, 1);
  const seg = red[0];
  const rowsSeg = clip.rows.slice(seg.a, seg.b + 1);
  for (const n of VM.NORM_BONES) {
    const e = seg.channels.rotate[n];
    const samples = rowsSeg.map(function (r) { return r.d[n] || 0; });
    assert.ok(e.keys.length >= 2, n + " keys");
    let md = 0;
    for (let s = 0; s < e.keys.length - 1; s++) {
      const i0 = e.keys[s], i1 = e.keys[s + 1];
      for (let k = i0 + 1; k < i1; k++) {
        const lint = samples[i0] + (samples[i1] - samples[i0]) * (k - i0) / (i1 - i0);
        md = Math.max(md, Math.abs(samples[k] - lint));
      }
    }
    assert.ok(md <= TH1 + 1e-12, n + " dev=" + md);
  }
  /* root 轨 */
  for (const chn of ["rootX", "rootY"]) {
    const e = seg.channels[chn].hip;
    const key = chn === "rootX" ? "rx" : "ry";
    const samples = rowsSeg.map(function (r) { return r[key] || 0; });
    assert.ok(e.keys.length >= 2, chn + " keys");
    let md = 0;
    for (let s = 0; s < e.keys.length - 1; s++) {
      const i0 = e.keys[s], i1 = e.keys[s + 1];
      for (let k = i0 + 1; k < i1; k++) {
        const lint = samples[i0] + (samples[i1] - samples[i0]) * (k - i0) / (i1 - i0);
        md = Math.max(md, Math.abs(samples[k] - lint));
      }
    }
    assert.ok(md <= SK.MOTION_OPT.channelThreshold("translate") + 1e-12, chn + " dev=" + md);
  }
});
T("精简: 有效精简与全键守恒并存（键数 ≤ 全键，重建误差达界）", function () {
  const red = VM.reduceClip(clip, ["rotate"]);
  assert.equal(red.length, 1);
  let best = null;
  for (const n of VM.NORM_BONES) {
    const e = red[0].channels.rotate[n];
    assert.ok(e.keys.length >= 2 && e.keys[0] === 0 && e.keys[e.keys.length - 1] === 149,
      n + " 键含首末帧 keys=" + e.keys.length);
    assert.ok(e.keys.length <= 150, n + " keys=" + e.keys.length);
    /* 有效精简：至少一根骨的键数显著少于全键（静息/缓变段坍缩） */
    if (e.keys.length < 100 && (best == null || e.keys.length < best.k)) best = { n: n, k: e.keys.length };
  }
  assert.ok(best, "存在显著精简通道（缓变段坍缩）");
  /* 重建误差全局达标已在上一断言验证；此处补充正弦骨不静默坍缩为 2 键 */
  const eFore = red[0].channels.rotate.foreR;
  assert.ok(eFore.keys.length > 5, "正弦骨 foreR 非直线坍缩 keys=" + eFore.keys.length);
});

console.log("");
console.log("videomocap_integration: " + pass + " pass / " + fail + " fail");
process.exit(fail > 0 ? 1 : 0);
