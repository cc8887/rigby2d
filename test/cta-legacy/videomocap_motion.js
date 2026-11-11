/* S18 动作源测试：注册 → poseMotion → recordCurve → reduceKeys → 重建回放
 * 覆盖 F07（闭包注册表）与 F08（recordCurve options / root 不丢 / hip scale 防御）
 * 运行：node test/videomocap_motion.js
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

console.log("== videomocap_motion: 注册/录制/精简/重建回放 ==");

const W = 1280, H = 720;
const OPTS = { W: W, H: H, S: 1, cx: 210, cy: 100 };
const META = { source: "test", width: W, height: H };
function buildClip(n, genPose) {
  const frames = [], times = [];
  for (let i = 0; i < n; i++) { frames.push(VM.synthFrame(genPose(i), OPTS)); times.push(i / 30); }
  return VM.bakeClip(frames, times, META, { calibFrames: 15 });
}

/* ---------- 1. 注册表（F07） ---------- */
T("registerMotion: 合约校验（id/sample/duration）", function () {
  assert.throws(function () { SK.registerMotion("", {}); }, /id/);
  assert.throws(function () { SK.registerMotion("s18:x", { sample: null, duration: 1 }); }, /sample/);
  assert.throws(function () { SK.registerMotion("s18:x", { sample: function () {}, duration: 0 }); }, /duration/);
  assert.throws(function () { SK.registerMotion("s18:x", { sample: function () {}, duration: -1 }); }, /duration/);
  assert.doesNotThrow(function () { SK.registerMotion("s18:x", { sample: function () { return {}; }, duration: 1 }); });
  SK.unregisterMotion("s18:x");
});
T("registerMotion: 禁止覆盖内置动作名", function () {
  for (const n of ["walk", "run", "jump", "wave", "raise", "idle"]) {
    assert.throws(function () { SK.registerMotion(n, { sample: function () {}, duration: 1 }); }, /builtin/);
  }
});
T("poseMotion: 注册名优先于内置；未知名回 idle", function () {
  SK.registerMotion("s18:t", {
    duration: 2,
    sample: function (t) { return { d: { armUpL: 0.4 * t }, rx: 0, ry: 0 }; }
  });
  const p1 = SK.poseMotion("s18:t", 1.0);
  assert.ok(Math.abs(p1.d.armUpL - 0.4) < 1e-12, "armUpL=" + p1.d.armUpL);
  const p0 = SK.poseMotion("s18:t", 0.5);
  assert.ok(Math.abs(p0.d.armUpL - 0.2) < 1e-12);
  /* 未知名仍回 idle（回归不变量） */
  const pi = SK.poseMotion("no-such-motion", 1.0);
  assert.ok(pi.d && typeof pi.d.armUpL === "number");
  SK.unregisterMotion("s18:t");
});
T("poseMotion: 注册名端点钳制（t 超出 duration）", function () {
  SK.registerMotion("s18:t", {
    duration: 2,
    sample: function (t) { return { d: { armUpL: 0.4 * t }, rx: 0, ry: 0 }; }
  });
  const over = SK.poseMotion("s18:t", 999);
  assert.ok(Math.abs(over.d.armUpL - 0.8) < 1e-12, "over=" + over.d.armUpL);
  const under = SK.poseMotion("s18:t", -5);
  assert.ok(Math.abs(under.d.armUpL) < 1e-12, "under=" + under.d.armUpL);
  SK.unregisterMotion("s18:t");
});
T("listMotions: 元数据快照；unregister 删除", function () {
  SK.registerMotion("s18:a", { sample: function () {}, duration: 3, fps: 60, channels: ["rotate"], revision: 2 });
  SK.registerMotion("s18:b", { sample: function () {}, duration: 1 });
  const list = SK.listMotions();
  const a = list.find(function (m) { return m.id === "s18:a"; });
  assert.ok(a, "a registered");
  assert.equal(a.fps, 60);
  assert.equal(a.duration, 3);
  assert.deepEqual(a.channels, ["rotate"]);
  assert.equal(a.revision, 2);
  assert.ok(list.some(function (m) { return m.id === "s18:b"; }));
  SK.unregisterMotion("s18:a");
  SK.unregisterMotion("s18:b");
  assert.ok(SK.listMotions().every(function (m) { return m.id !== "s18:a"; }));
});
T("注册表不污染内置：unregister 后 walk 仍正常", function () {
  const before = SK.poseMotion("walk", 0.5);
  SK.registerMotion("s18:t", { sample: function () { return { d: {}, rx: 0, ry: 0 }; }, duration: 1 });
  SK.unregisterMotion("s18:t");
  const after = SK.poseMotion("walk", 0.5);
  assert.equal(before.d.armUpL, after.d.armUpL);
});

/* ---------- 2. recordCurve 向后兼容（F08） ---------- */
T("recordCurve: 旧 4 参行为不变（rotate, f/30 采样）", function () {
  const out = SK.recordCurve("walk", ["armUpL", "foreL"], 90, "rotate");
  const out2 = SK.recordCurve("walk", ["armUpL", "foreL"], 90, "rotate", undefined);
  for (const b in out) {
    assert.equal(out[b].length, 90);
    for (let i = 0; i < 90; i++) assert.equal(out[b][i], out2[b][i]);
  }
});
T("recordCurve: translate 现在传 rx/ry（根平移不丢）", function () {
  /* 依赖前置：无注册时 walk 无根平移；注册一个带根平移的动作验证传播 */
  SK.registerMotion("s18:root", {
    duration: 2,
    sample: function (t) { return { d: {}, rx: 10 * t, ry: -4 * t }; }
  });
  const out = SK.recordCurve("s18:root", ["hip"], 60, "translate");
  /* 起始静息 hip 关节 y = 326；f=59 → t=59/30 → ry=-4*(59/30)=-7.8667 → hip y = 318.133 */
  assert.ok(Math.abs(out.hip[0] - 326) < 1e-9, "hip[0]=" + out.hip[0]);
  assert.ok(Math.abs(out.hip[59] - (326 - 4 * 59 / 30)) < 1e-9, "hip[59]=" + out.hip[59]);
  SK.unregisterMotion("s18:root");
});
T("recordCurve: space=rootDelta 录根平移差（hip 键）", function () {
  SK.registerMotion("s18:root", {
    duration: 2,
    sample: function (t) { return { d: {}, rx: 10 * t, ry: -4 * t }; }
  });
  const outX = SK.recordCurve("s18:root", ["hip"], 60, "translate", { space: "rootDelta", axis: "x" });
  const outY = SK.recordCurve("s18:root", ["hip"], 60, "translate", { space: "rootDelta", axis: "y" });
  assert.deepEqual(Object.keys(outX), ["hip"]);
  assert.equal(outX.hip.length, 60);
  assert.ok(Math.abs(outX.hip[0]) < 1e-12, "rx[0]=" + outX.hip[0]);
  /* f=59 → t=59/30 < duration=2 → rx=10*(59/30)=19.6667（未触钳制） */
  assert.ok(Math.abs(outX.hip[59] - 10 * 59 / 30) < 1e-9, "rx[59]=" + outX.hip[59]);
  assert.ok(Math.abs(outY.hip[59] + 4 * 59 / 30) < 1e-9, "ry[59]=" + outY.hip[59]);
  SK.unregisterMotion("s18:root");
});
T("recordCurve: options.fps / startTime 生效", function () {
  SK.registerMotion("s18:t", {
    duration: 10,
    sample: function (t) { return { d: { armUpL: 0.1 * t }, rx: 0, ry: 0 }; }
  });
  const out = SK.recordCurve("s18:t", ["armUpL"], 30, "rotate", { fps: 15, startTime: 3 });
  /* f=0 → t=3 → 0.3；f=29 → t=3+29/15 → 0.1*(3+1.933)=0.49333 */
  assert.ok(Math.abs(out.armUpL[0] - 0.3) < 1e-12, "f0=" + out.armUpL[0]);
  assert.ok(Math.abs(out.armUpL[29] - 0.1 * (3 + 29 / 15)) < 1e-12, "f29=" + out.armUpL[29]);
  SK.unregisterMotion("s18:t");
});
T("recordCurve: 非法 space/axis/通道组合拒绝", function () {
  assert.throws(function () { SK.recordCurve("walk", ["hip"], 10, "rotate", { space: "bad" }); }, /space/);
  assert.throws(function () { SK.recordCurve("walk", ["hip"], 10, "translate", { axis: "z" }); }, /axis/);
  assert.throws(function () { SK.recordCurve("walk", ["hip"], 10, "rotate", { space: "rootDelta" }); }, /rootDelta/);
});
T("recordCurve: scale 通道零长 hip 返回 1（F08 bugfix）", function () {
  const out = SK.recordCurve("walk", ["hip"], 30, "scale");
  for (let i = 0; i < 30; i++) assert.equal(out.hip[i], 1, "frame " + i);
});

/* ---------- 3. 全链路：clip → 注册 → 录制 → 精简 → 重建回放 ---------- */
T("全链路: 烘焙 clip 注册后 walk 驱动一致性（root 不丢）", function () {
  /* 生成带根平移的 clip：校准 15 帧静息 + 45 帧线性根位移 */
  const clip = buildClip(60, function (i) {
    return { d: i < 15 ? {} : { armUpL: 0.3 }, rx: i < 15 ? 0 : 12, ry: i < 15 ? 0 : -8 };
  });
  const MID = "s18:e2e";
  SK.registerMotion(MID, { sample: function (t) { return VM.sampleClip(clip, t); }, duration: clip.duration });
  const pm = SK.poseMotion(MID, 1.9);
  const ref = VM.sampleClip(clip, 1.9);
  assert.ok(Math.abs(pm.rx - ref.rx) < 1e-9, "rx " + pm.rx + " vs " + ref.rx);
  assert.ok(Math.abs(pm.ry - ref.ry) < 1e-9);
  assert.ok(Math.abs(pm.d.armUpL - ref.d.armUpL) < 1e-9);
  /* recordCurve translate 也能取到根位移：hip 关节 y 含 ry */
  const tc = SK.recordCurve(MID, ["hip"], 57, "translate", { fps: 30, startTime: 0.5 });
  assert.ok(Math.abs(tc.hip[0] - (326 + clip.rows[15].ry)) < 0.01, "hip y[0]=" + tc.hip[0]);
  SK.unregisterMotion(MID);
});
T("全链路: 精简键重建回放与全帧采样偏差 ≤ 阈值", function () {
  const clip = buildClip(90, function (i) {
    const t = i / 30;
    return {
      d: i < 15 ? {} : { armUpL: 0.35 * Math.sin(t * 2), foreL: 0.6 + 0.2 * Math.sin(t * 3 + 0.5) },
      rx: i < 15 ? 0 : 10 * (i - 15) / 74, ry: 0
    };
  });
  const MID = "s18:red";
  SK.registerMotion(MID, { sample: function (t) { return VM.sampleClip(clip, t); }, duration: clip.duration });
  const TH1 = SK.MOTION_OPT.channelThreshold("rotate");
  const TH2 = SK.MOTION_OPT.channelThreshold("translate");
  /* 全帧录制后精简（与 reduceClip 相同流程，但走 recordCurve 路径验证一致性） */
  const recRot = SK.recordCurve(MID, VM.NORM_BONES, 90, "rotate", { fps: 30 });
  const recRoot = SK.recordCurve(MID, ["hip"], 90, "translate", { space: "rootDelta", axis: "x" });
  for (const n of VM.NORM_BONES) {
    const red = SK.reduceKeys(recRot[n], TH1);
    let md = 0;
    for (let s = 0; s < red.keys.length - 1; s++) {
      const i0 = red.keys[s], i1 = red.keys[s + 1];
      for (let k = i0 + 1; k < i1; k++) {
        const lint = recRot[n][i0] + (recRot[n][i1] - recRot[n][i0]) * (k - i0) / (i1 - i0);
        md = Math.max(md, Math.abs(recRot[n][k] - lint));
      }
    }
    assert.ok(md <= TH1 + 1e-12, n + " dev " + md);
  }
  const redRoot = SK.reduceKeys(recRoot.hip, TH2);
  assert.ok(redRoot.keys.length >= 2);
  SK.unregisterMotion(MID);
});
T("全链路: 重复采样一致（注册动作多次驱动无状态泄漏）", function () {
  const clip = buildClip(45, function (i) {
    return { d: { foreL: 0.2 * Math.sin(i / 45 * Math.PI) }, rx: 0, ry: 0 };
  });
  const MID = "s18:pure";
  SK.registerMotion(MID, { sample: function (t) { return VM.sampleClip(clip, t); }, duration: clip.duration });
  const a = SK.poseMotion(MID, 0.7), b = SK.poseMotion(MID, 0.7);
  for (const k in a.d) assert.equal(a.d[k], b.d[k]);
  const c = SK.poseMotion(MID, 0.7);
  for (const k in a.d) assert.equal(a.d[k], c.d[k]);
  SK.unregisterMotion(MID);
});

console.log("");
console.log("videomocap_motion: " + pass + " pass / " + fail + " fail");
process.exit(fail > 0 ? 1 : 0);
