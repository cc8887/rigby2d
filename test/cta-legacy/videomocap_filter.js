/* S18 OneEuroFilter 滤波测试：与 Python 移植对照向量回归
 * 期望值来源：test/fixtures/s18_oneEuro_expected_v1.json（OneEuroFilter.py 移植，报告 4.4：
 *   JS 与 Python 对照 6 组 911 次调用 6396 次标量比较最大绝对差 0）
 * 运行：node test/videomocap_filter.js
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
const VM = window.CTA.videomocap;

let pass = 0, fail = 0;
function T(name, fn) {
  try { fn(); pass++; console.log("  PASS " + name); }
  catch (e) { fail++; console.log("  FAIL " + name + " — " + e.message); }
}

console.log("== videomocap_filter: OneEuroFilter 移植对照与边界 ==");

const expectedDoc = JSON.parse(fs.readFileSync(path.join(root, "test/fixtures/s18_oneEuro_expected_v1.json"), "utf8"));
assert.equal(expectedDoc.schemaVersion, 1);
assert.equal(expectedDoc.sampleRate, 30);

/* ---------- 1. 对照向量回归（数值与 fixture 一致） ---------- */
T("6 组对照向量逐点一致（fixture 回归）", function () {
  assert.equal(expectedDoc.groups.length, 6);
  for (const g of expectedDoc.groups) {
    const f = new VM.OneEuroFilter(0, g.input[0], 0, g.min_cutoff, g.beta, g.d_cutoff);
    assert.equal(g.output.length, g.input.length, g.name + " len");
    for (let i = 1; i < g.input.length; i++) {
      const got = f.filter(i / 30, g.input[i]);
      const want = g.output[i];
      assert.ok(Math.abs(got - want) <= 1e-9,
        g.name + "[" + i + "] got " + got.toExponential(6) + " want " + want.toExponential(6));
    }
  }
});

/* ---------- 2. 构造与校验 ---------- */
T("set(): 非正 cutoff / 负 beta 拒绝", function () {
  const f = new VM.OneEuroFilter(0, 0, 0, 1, 0, 1);
  assert.throws(function () { f.set(0, 0, 1); }, /cutoffs must be positive/);
  assert.throws(function () { f.set(1, -0.1, 1); }, /cutoffs must be positive/);
  assert.throws(function () { f.set(1, 0, 0); }, /cutoffs must be positive/);
  assert.throws(function () { f.set(NaN, 0, 1); }, /finite number/);
  assert.doesNotThrow(function () { f.set(0.5, 0.02, 1); });
});
T("t ≤ t_prev 直通且清导数（Python 原文行为）", function () {
  const f = new VM.OneEuroFilter(0, 1, 0, 1, 0.007, 1);
  const a = f.filter(1.0, 2);      /* 正常滤波 */
  const b = f.filter(1.0, 5);      /* t 相同 → 直通 */
  assert.equal(b, 5, "t 相同直通");
  const c = f.filter(0.5, 7);      /* t 回退 → 直通 */
  assert.equal(c, 7, "t 回退直通");
  /* 直通后导数已清：下一帧从新起点滤波（无跳变爆炸） */
  const d = f.filter(2.0, 7.1);
  assert.ok(Number.isFinite(d));
});

/* ---------- 3. reset 家族 ---------- */
T("resetPrev(): 清零历史（返回无意义输入）", function () {
  const f = new VM.OneEuroFilter(0, 1, 0, 1, 0.007, 1);
  f.filter(0.5, 2);
  f.filter(1.0, 3);
  f.resetPrev();
  /* resetPrev 后内部状态归零；t 前进仍可继续滤波（等效新滤波器首帧直通语义） */
  const v = f.filter(1.5, 4);
  assert.ok(Number.isFinite(v));
});
T("reset(t0,x0,dx0): 新段重定位（下一帧正常滤波）", function () {
  const f = new VM.OneEuroFilter(0, 0, 0, 1, 0.007, 1);
  f.filter(0.5, 1);
  f.reset(10, 5, 0);
  const v = f.filter(10.5, 5.2);
  assert.ok(Math.abs(v - 5.2) < 0.5, "新段首帧近直通 got " + v);
});
T("filter(): 非有限输入（Infinity/NaN）抛 TypeError", function () {
  const f = new VM.OneEuroFilter(0, 0, 0, 1, 0.007, 1);
  assert.throws(function () { f.filter(1, Infinity); }, TypeError);
  assert.throws(function () { f.filter(1, NaN); }, TypeError);
  assert.throws(function () { f.filter(NaN, 1); }, TypeError);
});

/* ---------- 4. 行为特征 ---------- */
T("滤波特征: 阶跃输入收敛（阻尼 < 1）", function () {
  const f = new VM.OneEuroFilter(0, 0, 0, 1, 0.007, 1);
  let v = 0;
  for (let i = 1; i <= 60; i++) v = f.filter(i / 30, 10);
  assert.ok(v > 9 && v <= 10, "60 帧后收敛 10 附近 got " + v);
});
T("滤波特征: 常量输入收敛到输入值（低通不动点）", function () {
  /* 初值 3.14，输入恒 3.16 → 滤波器不动点 = 3.16（一阶低通对常量无稳态误差） */
  const f = new VM.OneEuroFilter(0, 3.14, 0, 1, 0, 1);
  let v = 3.14;
  for (let i = 1; i <= 30; i++) v = f.filter(i / 30, 3.16);
  assert.ok(Math.abs(v - 3.16) < 1e-3, "got " + v);
});
T("滤波特征: 高 beta 对快速变化响应更快（adaptive）", function () {
  const run = function (beta) {
    const f = new VM.OneEuroFilter(0, 0, 0, 1, beta, 1);
    let v = 0;
    for (let i = 1; i <= 6; i++) v = f.filter(i / 30, 5);
    return v;
  };
  const slow = run(0);
  const fast = run(0.5);
  assert.ok(fast > slow, "beta=0.5 (" + fast.toFixed(4) + ") > beta=0 (" + slow.toFixed(4) + ")");
});
T("unwrapNear: 展开到参考的 ±π 邻域", function () {
  /* 角 π−0.1 与参考 −π+0.05：差 > π → 角减 2π = −π−0.1，在参考邻域 */
  assert.ok(Math.abs(VM.unwrapNear(Math.PI - 0.1, -Math.PI + 0.05) - (-Math.PI - 0.1)) < 1e-12);
  /* 角 −π+0.1 与参考 π−0.05：差 < −π → 角加 2π = π+0.1 */
  assert.ok(Math.abs(VM.unwrapNear(-Math.PI + 0.1, Math.PI - 0.05) - (Math.PI + 0.1)) < 1e-12);
  /* 已在邻域内不动 */
  assert.ok(Math.abs(VM.unwrapNear(0.5, 0.5) - 0.5) < 1e-12);
  assert.ok(Math.abs(VM.unwrapNear(1.2, 0.1) - 1.2) < 1e-12);
});

console.log("");
console.log("videomocap_filter: " + pass + " pass / " + fail + " fail");
process.exit(fail > 0 ? 1 : 0);
