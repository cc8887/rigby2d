/* =========================================================================
 * videomocap.js — S18 视频动捕 → 2D 动作（MediaPipe 演示集成）
 * 诚实性声明（对齐 H01/H02 标准）：
 *   视频姿态估计为浏览器端 MediaPipe 演示集成，非 CTA5 原生算法复刻；
 *   原版无内置"视频 → 全身 33 点骨骼姿态估计"入口，
 *   MotionLIVE2D 为外部设备接入层（set_body_smooth 等仅证实接口存在），
 *   3DMotionConvertor 为已有 3D 动作文件的导入转换层。
 * 证据（OneEuroFilter 移植来源，只读）：
 *   bin64/OpenPlugin/MotionLIVE2D/script/library/OneEuroFilter.py
 *   （60 行 / 1707 字节，SHA-256 0A5FD588A45D1B22F526A6C37288E8D0D5B20D380B61B6BC616A1FD7B956BF7F）
 *   codex 核验轮已做 Python/JS 逐样本对照：6 组序列、911 次滤波调用、
 *   6396 次标量比较，最大绝对差 0；12 项非法输入检查通过。
 * 核心设计依据 .agent/codex_vmocap_review.md（APPROVE_WITH_FIXES）：
 *   F01 归一化 XY × 输入宽高 → 像素空间；z 保留原值不钳制
 *   F02 hip 零长根骨用双髋虚拟横轴（thighL 侧 → thighR 侧），不套一般骨公式
 *   F03 静息角 r_b = 每骨自身 t−j 世界方向；D_b = a_b − r_b；d_b = D_b − D_parent
 *   F04 默认"保留投影姿态"：输入 T-pose 在角色上仍为 T-pose（不清零校准角）
 *   F05 neck 无独立颈点 → 继承 chest（d.neck=0）；head 用眼/嘴竖轴 + 耳轴退化
 *   F08 只录旋转 + root X/Y（rig px）；hip 零长 scale 防御在 skin.js
 *   报告 4.1 比例 s 工程修正：s = 目标可观测躯干跨距(110px) / 校准帧 |S0−H0|
 *   （报告原文用 spine+chest=102；因可观测跨距为肩中点−髋中点=110px，
 *    按 102 会把同比例人体的 root 系统性缩至 0.927；B 插值仍按 54/102
 *    比例——B 在 H→S 连线上，位置不影响方向，与报告公式兼容）
 * ========================================================================= */
window.CTA = window.CTA || {};
(function (NS) {
  "use strict";
  const SK = NS.skin;
  const M = NS.math;

  /* ================= OneEuroFilter 移植（与安装原文逐行对照） ================= */
  function smoothing_factor(t_e, cutoff) {
    const r = 2 * Math.PI * cutoff * t_e;
    return r / (r + 1);
  }
  function exponential_smoothing(a, x, x_prev) {
    return a * x + (1 - a) * x_prev;
  }
  function oneEuroFinite(name, value) {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new TypeError(name + " must be a finite number");
    }
  }
  function OneEuroFilter(t0, x0, dx0, min_cutoff, beta, d_cutoff) {
    oneEuroFinite("t0", t0);
    oneEuroFinite("x0", x0);
    oneEuroFinite("dx0", dx0 == null ? 0 : dx0);
    this.set(min_cutoff == null ? 1 : min_cutoff, beta == null ? 0 : beta, d_cutoff == null ? 1 : d_cutoff);
    this.x_prev = x0;
    this.dx_prev = dx0 == null ? 0 : dx0;
    this.t_prev = t0;
  }
  OneEuroFilter.prototype.set = function (min_cutoff, beta, d_cutoff) {
    oneEuroFinite("min_cutoff", min_cutoff);
    oneEuroFinite("beta", beta);
    oneEuroFinite("d_cutoff", d_cutoff);
    if (min_cutoff <= 0 || d_cutoff <= 0 || beta < 0) {
      throw new RangeError("cutoffs must be positive and beta nonnegative");
    }
    this.min_cutoff = min_cutoff;
    this.beta = beta;
    this.d_cutoff = d_cutoff;
    return this;
  };
  OneEuroFilter.prototype.resetPrev = function () {   /* Python 原文：清零历史 */
    this.x_prev = 0;
    this.dx_prev = 0;
    this.t_prev = 0;
  };
  OneEuroFilter.prototype.reset = function (t0, x0, dx0) {   /* 新段以真实首观测重定位 */
    oneEuroFinite("t0", t0);
    oneEuroFinite("x0", x0);
    oneEuroFinite("dx0", dx0 == null ? 0 : dx0);
    this.x_prev = x0;
    this.dx_prev = dx0 == null ? 0 : dx0;
    this.t_prev = t0;
    return x0;
  };
  /* t 为媒体秒；x 为标量；角度须先 unwrap 后再滤波 */
  OneEuroFilter.prototype.filter = function (t, x) {
    oneEuroFinite("t", t);
    oneEuroFinite("x", x);
    if (t <= this.t_prev) {          /* 原文 35–40 行：时间不前进 → 直通并清导数 */
      this.x_prev = x;
      this.dx_prev = 0;
      this.t_prev = t;
      return x;
    }
    const t_e = t - this.t_prev;
    const a_d = smoothing_factor(t_e, this.d_cutoff);
    const dx = (x - this.x_prev) / t_e;
    const dx_hat = exponential_smoothing(a_d, dx, this.dx_prev);
    const cutoff = this.min_cutoff + this.beta * Math.abs(dx_hat);
    const a = smoothing_factor(t_e, cutoff);
    const x_hat = exponential_smoothing(a, x, this.x_prev);
    if (![t_e, a_d, dx, dx_hat, cutoff, a, x_hat].every(Number.isFinite)) {
      throw new RangeError("OneEuroFilter arithmetic overflow");
    }
    this.x_prev = x_hat;
    this.dx_prev = dx_hat;
    this.t_prev = t;
    return x_hat;
  };

  /* ================= 角度展开（跨 ±π 不当高速反转；报告 2.1/4.2） ================= */
  const TAU = Math.PI * 2;
  function unwrapNear(angle, ref) {
    let a = angle;
    while (a - ref > Math.PI) a -= TAU;
    while (ref - a > Math.PI) a += TAU;
    return a;
  }

  /* ================= MediaPipe 33 点索引（官方 PoseLandmark 枚举） ================= */
  const LM = {
    NOSE: 0, LEYE_IN: 1, LEYE: 2, LEYE_OUT: 3, REYE_IN: 4, REYE: 5, REYE_OUT: 6,
    LEAR: 7, REAR: 8, MOUTH_L: 9, MOUTH_R: 10,
    LSHOULDER: 11, RSHOULDER: 12, LELBOW: 13, RELBOW: 14, LWRIST: 15, RWRIST: 16,
    LPINKY: 17, RPINKY: 18, LINDEX: 19, RINDEX: 20, LTHUMB: 21, RTHUMB: 22,
    LHIP: 23, RHIP: 24, LKNEE: 25, RKNEE: 26, LANKLE: 27, RANKLE: 28,
    LHEEL: 29, RHEEL: 30, LFOOT: 31, RFOOT: 32
  };
  const LM_COUNT = 33;
  const NORM_BONES = ["hip", "spine", "chest", "neck", "head",
    "armUpL", "foreL", "handL", "armUpR", "foreR", "handR",
    "thighL", "shankL", "footL", "thighR", "shankR", "footR"];   /* 17 根非弹簧骨 */
  const SPRING_BONES = ["earL1", "earL2", "earR1", "earR2"];     /* 兔耳由 SpringSim 驱动 */
  const SPRING_SET = {};
  for (const e of SPRING_BONES) SPRING_SET[e] = true;

  /* ================= 目标骨架派生常量（不改 BONES，只读计算） ================= */
  const REST_DIRS = {};            /* r_b：每骨自身 t−j 的静息世界方向（F03） */
  const BONE_PARENT = {};
  for (const b of SK.BONES) {
    BONE_PARENT[b.n] = b.p;
    if (b.n !== "hip") REST_DIRS[b.n] = Math.atan2(b.t[1] - b.j[1], b.t[0] - b.j[0]);
  }
  const shoMid = {
    x: (SK.BONES.find(b => b.n === "armUpL").j[0] + SK.BONES.find(b => b.n === "armUpR").j[0]) / 2,
    y: (SK.BONES.find(b => b.n === "armUpL").j[1] + SK.BONES.find(b => b.n === "armUpR").j[1]) / 2
  };
  const hipMid = {
    x: (SK.BONES.find(b => b.n === "thighL").j[0] + SK.BONES.find(b => b.n === "thighR").j[0]) / 2,
    y: (SK.BONES.find(b => b.n === "thighL").j[1] + SK.BONES.find(b => b.n === "thighR").j[1]) / 2
  };
  const TORSO_SPAN = Math.hypot(shoMid.x - hipMid.x, shoMid.y - hipMid.y);   /* =110 */
  const SPINE_LEN = 54, CHEST_LEN = 48;   /* spine/chest 静息长（B 插值比例 54/102，报告 3.2） */

  /* ================= 门控与校验（报告 2.3） ================= */
  /* visibility 缺失判无效（报告 2.3 明示）；presence 缺失不等于零置信度 */
  function validPoint(p, threshold) {
    if (!p || typeof p !== "object") return false;
    if (typeof p.x !== "number" || typeof p.y !== "number" || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return false;
    if (typeof p.visibility !== "number" || !Number.isFinite(p.visibility) || p.visibility < threshold) return false;
    if (p.presence !== undefined && !(typeof p.presence === "number" && Number.isFinite(p.presence) && p.presence >= threshold)) return false;
    return true;
  }
  function validateFrame(frame) {
    if (!Array.isArray(frame) || frame.length !== LM_COUNT) {
      throw new TypeError("landmark frame must be an array of 33 slots");
    }
    for (let i = 0; i < LM_COUNT; i++) {
      const p = frame[i];
      if (p === null) continue;
      if (!p || typeof p !== "object") throw new TypeError("slot " + i + " must be null or object");
      if (typeof p.x !== "number" || typeof p.y !== "number") throw new TypeError("slot " + i + " missing x/y");
    }
    return true;
  }

  /* ================= 坐标与侧别（F01 / 报告 3.3） ================= */
  /* 归一化 XY × 输入宽高 → 像素（反例：Δ=(0.1,0.1) 在 1920×1080 → 29.3578° 而非 45°） */
  function toPixelFrame(frame, W, H, mirrorX) {
    const out = new Array(LM_COUNT).fill(null);
    for (let i = 0; i < LM_COUNT; i++) {
      const p = frame[i];
      if (!p) continue;
      out[i] = {
        x: mirrorX ? W - p.x * W : p.x * W,
        y: p.y * H,
        z: typeof p.z === "number" && Number.isFinite(p.z) ? p.z : 0,   /* 有符号相对深度，不钳制 */
        visibility: p.visibility, presence: p.presence
      };
    }
    return out;
  }
  /* swapLR：解剖侧索引互换（16 对）；mirrorX 与 swapLR 独立、至多各执行一次 */
  function applySideMap(frame, swapLR) {
    if (!swapLR) return frame;
    const out = frame.slice();
    const pairs = [[LM.LEYE_IN, LM.REYE_IN], [LM.LEYE, LM.REYE], [LM.LEYE_OUT, LM.REYE_OUT],
      [LM.LEAR, LM.REAR], [LM.MOUTH_L, LM.MOUTH_R],
      [LM.LSHOULDER, LM.RSHOULDER], [LM.LELBOW, LM.RELBOW], [LM.LWRIST, LM.RWRIST],
      [LM.LPINKY, LM.RPINKY], [LM.LINDEX, LM.RINDEX], [LM.LTHUMB, LM.RTHUMB],
      [LM.LHIP, LM.RHIP], [LM.LKNEE, LM.RKNEE], [LM.LANKLE, LM.RANKLE],
      [LM.LHEEL, LM.RHEEL], [LM.LFOOT, LM.RFOOT]];
    for (const pair of pairs) { out[pair[0]] = frame[pair[1]]; out[pair[1]] = frame[pair[0]]; }
    return out;
  }

  /* ================= 向量工具 ================= */
  function vSub(a, b) { return { x: a.x - b.x, y: a.y - b.y }; }
  function vAdd(a, b) { return { x: a.x + b.x, y: a.y + b.y }; }
  function vScale(a, s) { return { x: a.x * s, y: a.y * s }; }
  function vLen(v) { return Math.hypot(v.x, v.y); }
  function mid(a, b) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
  function ang(v) { return Math.atan2(v.y, v.x); }

  /* ================= 33 点 → 21 骨方向映射（报告 3.1/3.2） =================
   * 输入为像素空间 + sideMap 之后的帧。L 索引已对齐目标 L 骨（画面左）。
   * 返回 { dirs:{骨: 世界角|null}, root:{x,y}|null, quality }
   * null = 本帧无有效观测（保持策略由 bake/solve 处理） */
  function map33ToDirections(pix, threshold, minLen) {
    const dirs = {};
    const q = { hipAxis: false, shoulderAxis: false, headAxes: 0, projectedLengths: {} };
    const P = function (i) { return validPoint(pix[i], threshold) ? pix[i] : null; };
    const LHIP = P(LM.LHIP), RHIP = P(LM.RHIP), LSHO = P(LM.LSHOULDER), RSHO = P(LM.RSHOULDER);

    /* 根位置 H：双髋中点（单髋无效则整帧 root 缺失 → 保持，不做单髋偏置） */
    const root = (LHIP && RHIP) ? mid(LHIP, RHIP) : null;

    /* hip 零长根骨（F02）：thighL 侧髋 → thighR 侧髋 的横轴角
     * 目标静息横轴 = (420,330)→(440,330) = +X → D_hip = ang(RHIP−LHIP) */
    if (LHIP && RHIP && vLen(vSub(RHIP, LHIP)) >= minLen) {
      dirs.hip = ang(vSub(RHIP, LHIP));
      q.hipAxis = true;
    } else dirs.hip = null;

    /* spine：H → B；B = H + (54/102)(S−H)（共线 → 方向与 H→S 一致）
     * chest：B → S（共线 → d_chest 恒 0，缺中躯干观测的诚实降阶） */
    if (root && LSHO && RSHO) {
      const S = mid(LSHO, RSHO);
      q.shoulderAxis = true;
      const v = vSub(S, root);
      dirs.spine = vLen(v) >= minLen ? ang(v) : null;
      dirs.chest = dirs.spine;
    } else { dirs.spine = null; dirs.chest = null; }

    /* neck：无独立颈点 → 继承 chest（F05），dirs 置 null 由 solve 固定 d=0 */
    dirs.neck = null;

    /* head：眼中心−嘴中心为主竖轴（朝上符号），耳横轴退化 */
    const LE = P(LM.LEYE), RE = P(LM.REYE), ML = P(LM.MOUTH_L), MR = P(LM.MOUTH_R);
    const LEA = P(LM.LEAR), REA = P(LM.REAR);
    dirs.head = null;
    if (LE && RE && ML && MR) {
      const v = vSub(mid(LE, RE), mid(ML, MR));
      if (vLen(v) >= minLen) { dirs.head = ang(v); q.headAxes = 3; }
    }
    if (dirs.head === null && LEA && REA) {
      const v = vSub(REA, LEA);
      if (vLen(v) >= minLen) { dirs.head = ang(v) - Math.PI / 2; q.headAxes = 2; }
    }

    /* 四肢链方向 */
    const chain = function (jIdx, eIdx, name) {
      const J = P(jIdx), E = P(eIdx);
      if (!J || !E) { dirs[name] = null; return; }
      const v = vSub(E, J);
      q.projectedLengths[name] = vLen(v);
      dirs[name] = vLen(v) >= minLen ? ang(v) : null;
    };
    chain(LM.LSHOULDER, LM.LELBOW, "armUpL");
    chain(LM.RSHOULDER, LM.RELBOW, "armUpR");
    chain(LM.LELBOW, LM.LWRIST, "foreL");
    chain(LM.RELBOW, LM.RWRIST, "foreR");
    /* hand：wrist → index/pinky 加权中心（两指取中点，单指退化，皆无则 null） */
    const handDir = function (wIdx, iIdx, pIdx, name) {
      const W = P(wIdx), I = P(iIdx), K = P(pIdx);
      if (!W) { dirs[name] = null; return; }
      let tip = null;
      if (I && K) tip = mid(I, K);
      else if (I) tip = I;
      else if (K) tip = K;
      if (!tip) { dirs[name] = null; return; }
      const v = vSub(tip, W);
      q.projectedLengths[name] = vLen(v);
      dirs[name] = vLen(v) >= minLen ? ang(v) : null;
    };
    handDir(LM.LWRIST, LM.LINDEX, LM.LPINKY, "handL");
    handDir(LM.RWRIST, LM.RINDEX, LM.RPINKY, "handR");
    chain(LM.LHIP, LM.LKNEE, "thighL");
    chain(LM.RHIP, LM.RKNEE, "thighR");
    chain(LM.LKNEE, LM.LANKLE, "shankL");
    chain(LM.RKNEE, LM.RANKLE, "shankR");
    /* foot：ankle→toe 主导 + heel→toe 辅助，单位向量融合（±π 附近不直接平均角） */
    const footDir = function (aIdx, fIdx, hIdx, name) {
      const A = P(aIdx), F = P(fIdx), Hh = P(hIdx);
      if (!A) { dirs[name] = null; return; }
      if (F && Hh) {
        const d1 = vSub(F, A), d2 = vSub(F, Hh);
        const l1 = vLen(d1), l2 = vLen(d2);
        if (l1 < 1e-9 || l2 < 1e-9) { dirs[name] = null; return; }
        const u = vAdd(vScale(d1, 1 / l1), vScale(d2, 1 / l2));
        dirs[name] = vLen(u) >= 1e-9 ? ang(u) : null;
      } else if (F) {
        const v = vSub(F, A);
        dirs[name] = vLen(v) >= minLen ? ang(v) : null;
      } else dirs[name] = null;
    };
    footDir(LM.LANKLE, LM.LFOOT, LM.LHEEL, "footL");
    footDir(LM.RANKLE, LM.RFOOT, LM.RHEEL, "footR");

    return { dirs: dirs, root: root, quality: q };
  }

  /* ================= 逆解（报告 4.2，与当前 FK 精确对应） =================
   * D_hip = h（髋横轴角，静息 +X）
   * D_b = unwrapNear(a_b − r_b, prevD_b)；d_b = unwrapNear(D_b − D_parent, prev_d_b)
   * 无观测骨 → 保持上一累计角（held 标记）；neck 固定 d=0；耳骨固定 d=0 */
  function solveDeltas(mapped, prevDeltas, prevCum) {
    const d = {}, D = {}, held = {};
    if (mapped.dirs.hip !== null && mapped.dirs.hip !== undefined) {
      D.hip = unwrapNear(mapped.dirs.hip, prevCum && prevCum.hip !== undefined ? prevCum.hip : 0);
    } else if (prevCum && prevCum.hip !== undefined) { D.hip = prevCum.hip; held.hip = true; }
    else D.hip = 0;
    d.hip = D.hip;
    for (const b of SK.BONES) {
      const n = b.n;
      if (n === "hip" || SPRING_SET[n]) continue;
      if (n === "neck") { D.neck = D.chest !== undefined ? D.chest : 0; d.neck = 0; continue; }
      const a = mapped.dirs[n];
      if (a !== null && a !== undefined) {
        const prev = prevCum && prevCum[n] !== undefined ? prevCum[n] : 0;
        D[n] = unwrapNear(a - REST_DIRS[n], prev);
      } else {
        D[n] = prevCum && prevCum[n] !== undefined ? prevCum[n] : 0;
        if (prevCum && prevCum[n] !== undefined) held[n] = true;
      }
      const pn = BONE_PARENT[n];
      const Dp = pn === "hip" ? D.hip : (D[pn] !== undefined ? D[pn] : 0);
      const prevD = prevDeltas && prevDeltas[n] !== undefined ? prevDeltas[n] : 0;
      d[n] = unwrapNear(D[n] - Dp, prevD);
    }
    for (const e of SPRING_BONES) d[e] = 0;
    return { d: d, D: D, held: held };
  }

  /* ================= 烘焙（映射 → 逆解 → 滤波 → gap/分段） ================= */
  function cloneDeltas(src) {
    const out = {};
    if (src) for (const k in src) out[k] = src[k];
    return out;
  }
  function medianOf(values) {
    const v = values.slice().sort(function (a, b) { return a - b; });
    return v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
  }
  /* File capture is available in full: reject isolated angular impulses on the
   * circle before unwrapping. Linear medians near -pi/+pi invent a half turn.
   * Do not create observations for missing bones or cross a capture gap. */
  function cleanDirectionFrames(mapped, times, gapSeconds) {
    return mapped.map(function (frame, i) {
      const dirs = Object.assign({}, frame.dirs);
      for (const n of NORM_BONES) {
        if (dirs[n] == null) continue;
        const samples = [];
        for (let j = Math.max(0, i - 2); j <= Math.min(mapped.length - 1, i + 2); j++) {
          if (Math.abs(times[j] - times[i]) > gapSeconds || mapped[j].dirs[n] == null) continue;
          let connected = true;
          for (let k = Math.min(i, j); k <= Math.max(i, j); k++) {
            if (mapped[k].dirs[n] == null) { connected = false; break; }
          }
          if (connected) samples.push(mapped[j].dirs[n]);
        }
        if (samples.length < 3) continue;
        let best = dirs[n], cost = Infinity;
        for (const candidate of samples) {
          const sum = samples.reduce(function (s, a) { return s + Math.abs(unwrapNear(a, candidate) - candidate); }, 0);
          if (sum < cost - 1e-12) { cost = sum; best = candidate; }
        }
        /* Keep ordinary motion unchanged; the median only replaces an impulse. */
        if (Math.abs(unwrapNear(dirs[n], best) - best) > Math.PI / 3) dirs[n] = best;
      }
      return { dirs: dirs, root: frame.root, quality: frame.quality };
    });
  }

  /* Filter absolute bone rotations, then reconstruct local channels. Filtering
   * local rotations independently adds the parent's lag to every descendant.
   * The backward pass reduces phase lag for offline video, without disabling
   * smoothing or changing the standalone OneEuro port. Missing-bone runs are
   * separate filter segments and keep their existing hold semantics. */
  function smoothWorldDirections(rows, mapped, times, options) {
    const absolute = [];
    let previous = {};
    for (let i = 0; i < mapped.length; i++) {
      const solved = solveDeltas(mapped[i], null, previous);
      previous = solved.D;
      absolute.push(solved.D);
    }
    const filtered = absolute.map(function (d) { return Object.assign({}, d); });
    for (const n of NORM_BONES) {
      if (n === "neck") continue;
      let a = 0;
      while (a < rows.length) {
        if (mapped[a].dirs[n] == null) { a++; continue; }
        let b = a;
        while (b + 1 < rows.length && mapped[b + 1].dirs[n] != null && times[b + 1] - times[b] <= options.gapInterpSec) b++;
        const forward = [], backward = [];
        const pass = function (start, end, step, result) {
          let f = null;
          for (let i = start; step > 0 ? i <= end : i >= end; i += step) {
            /* beta has inverse-value units. Degree-valued rotation speeds give
             * the UI's 0.007 beta useful adaptation; radian speeds made fast
             * turns behave almost like a fixed 1 Hz low pass. Clip/FK stay rad. */
            const t = step * times[i], x = absolute[i][n] * 180 / Math.PI;
            if (!f) { f = new OneEuroFilter(t, x, 0, options.minCutoff, options.beta, options.dCutoff); result[i - a] = absolute[i][n]; }
            else result[i - a] = f.filter(t, x) * Math.PI / 180;
          }
        };
        pass(a, b, 1, forward); pass(b, a, -1, backward);
        for (let i = a; i <= b; i++) filtered[i][n] = (forward[i - a] + backward[i - a]) / 2;
        a = b + 1;
      }
    }
    let prevD = {}, prevWorld = {};
    const missing = {}, recovery = {};
    for (let i = 0; i < rows.length; i++) {
      if (!rows[i].valid) { for (const n of NORM_BONES) missing[n] = true; continue; }
      const world = filtered[i], d = {};
      for (const bone of SK.BONES) {
        const n = bone.n;
        if (SPRING_SET[n]) { d[n] = 0; continue; }
        if (n === "neck") { world.neck = world.chest; d.neck = 0; continue; }
        if (mapped[i].dirs[n] == null) {
          if (prevWorld[n] !== undefined) world[n] = prevWorld[n];
          missing[n] = true; delete recovery[n];
        } else {
          if (missing[n] && prevWorld[n] !== undefined) {
            recovery[n] = { t: times[i], offset: unwrapNear(prevWorld[n], world[n]) - world[n] };
          }
          missing[n] = false;
          if (recovery[n]) {
            const u = Math.min(1, (times[i] - recovery[n].t + 1 / options.fps) / 0.2);
            world[n] += recovery[n].offset * (1 - u);
            if (u >= 1) delete recovery[n];
          }
        }
        /* A high detector confidence does not rule out an occlusion-induced
         * flip. Bound world angular speed (time-based, not frame-based), while
         * leaving the rig lengths and the standalone OneEuro math unchanged. */
        if (prevWorld[n] !== undefined && i > 0) {
          const delta = unwrapNear(world[n], prevWorld[n]) - prevWorld[n];
          const limit = options.maxAngularSpeedDeg * Math.PI / 180 * Math.max(0, times[i] - times[i - 1]);
          world[n] = prevWorld[n] + Math.max(-limit, Math.min(limit, delta));
        }
        const parent = bone.p ? (world[bone.p] || 0) : 0;
        d[n] = unwrapNear(world[n] - parent, prevD[n] || 0);
      }
      rows[i].d = d; prevD = d; prevWorld = world;
    }
    /* Entirely missing frames must hold the final filtered output, not the
     * obsolete causal/local pose. Short gaps are interpolated by the caller. */
    for (let i = 1; i < rows.length; i++) if (!rows[i].valid) rows[i].d = cloneDeltas(rows[i - 1].d);
  }
  /* options: { fps, threshold, minLen, mirrorX, swapLR, minCutoff, beta, dCutoff,
   *           calibFrames, gapInterpSec(0.2), maxAngularSpeedDeg(1080), source }
   * meta.landmarkConvention="mediapipe" opts raw anatomical observations into
   * clip-wide screen-side calibration; absent/"rig" keeps legacy rig indices. */
  function bakeClip(frames, times, meta, options) {
    options = options || {};
    const fps = options.fps || 30;
    const threshold = options.threshold == null ? 0.5 : options.threshold;
    const minLen = options.minLen == null ? 1e-3 : options.minLen;
    const mirrorX = !!options.mirrorX;
    const swapLR = !!options.swapLR;
    const minCutoff = options.minCutoff == null ? 1.0 : options.minCutoff;
    const beta = options.beta == null ? 0.007 : options.beta;
    const dCutoff = options.dCutoff == null ? 1.0 : options.dCutoff;
    const calibFrames = options.calibFrames == null ? 15 : options.calibFrames;
    const gapInterpSec = options.gapInterpSec == null ? 0.2 : options.gapInterpSec;
    const offlineDirections = meta && meta.landmarkConvention === "mediapipe";
    const maxAngularSpeedDeg = options.maxAngularSpeedDeg == null ? 1080 : options.maxAngularSpeedDeg;
    if (!Number.isFinite(maxAngularSpeedDeg) || maxAngularSpeedDeg <= 0) throw new RangeError("maxAngularSpeedDeg must be positive and finite");
    const stillEps = 5e-3;   /* 静息判定阈值（rad / rig-px）：T-pose 解算噪声远低于此 */
    const W = (meta && meta.width) || 1280, H = (meta && meta.height) || 720;

    if (!Array.isArray(frames) || frames.length === 0) throw new TypeError("frames required");
    if (!Array.isArray(times) || times.length !== frames.length) throw new TypeError("times.length must equal frames.length");
    for (let i = 0; i < times.length; i++) {
      if (typeof times[i] !== "number" || !Number.isFinite(times[i])) throw new TypeError("times[" + i + "] not finite");
      if (i > 0 && times[i] < times[i - 1]) throw new RangeError("times must be non-decreasing");
    }
    for (const f of frames) validateFrame(f);

    /* MediaPipe uses anatomical L/R; the rig uses screen L/R. Determine this
     * correspondence once in the calibration window, relative to the torso
     * (so camera roll does not change it). Never relabel during a turn. Legacy
     * rig-space/synthetic inputs retain their explicit mirror/swap semantics. */
    let autoSwapLR = false;
    if (meta && meta.landmarkConvention === "mediapipe") {
      const handedness = [];
      for (let i = 0; i < Math.min(calibFrames, frames.length); i++) {
        const pix = toPixelFrame(frames[i], W, H, mirrorX);
        const lh = pix[LM.LHIP], rh = pix[LM.RHIP];
        const ls = pix[LM.LSHOULDER], rs = pix[LM.RSHOULDER];
        if (![lh, rh, ls, rs].every(p => validPoint(p, threshold))) continue;
        const up = vSub(mid(ls, rs), mid(lh, rh));
        const right = { x: -up.y, y: up.x };
        const lateral = vAdd(vSub(rh, lh), vSub(rs, ls));
        const denom = vLen(right) * vLen(lateral);
        if (denom >= minLen * minLen) handedness.push((lateral.x * right.x + lateral.y * right.y) / denom);
      }
      if (handedness.length) autoSwapLR = medianOf(handedness) < 0;
    }
    const effectiveSwapLR = autoSwapLR !== swapLR;
    let mappedFrames = frames.map(function (frame) {
      return map33ToDirections(applySideMap(toPixelFrame(frame, W, H, mirrorX), effectiveSwapLR), threshold, minLen);
    });
    if (offlineDirections) {
      /* atan2 becomes unreliable when a projected limb collapses during
       * foreshortening/occlusion. Estimate each limb's visible length in this
       * clip, so the gate scales with image resolution and subject size. */
      for (const n of NORM_BONES) {
        const lengths = mappedFrames.map(f => f.quality.projectedLengths[n]).filter(v => v > minLen);
        if (!lengths.length) continue;
        const minimum = medianOf(lengths) * 0.25;
        for (const f of mappedFrames) if (f.quality.projectedLengths[n] < minimum) f.dirs[n] = null;
      }
      mappedFrames = cleanDirectionFrames(mappedFrames, times, gapInterpSec);
    }

    /* 校准（报告 2.3/4.1）：前 calibFrames 帧双髋/双肩中点中位数 → H0/S0/s */
    const calHip = [], calSho = [];
    for (let i = 0; i < Math.min(calibFrames, frames.length); i++) {
      const pix = applySideMap(toPixelFrame(frames[i], W, H, mirrorX), effectiveSwapLR);
      const lh = validPoint(pix[LM.LHIP], threshold) ? pix[LM.LHIP] : null;
      const rh = validPoint(pix[LM.RHIP], threshold) ? pix[LM.RHIP] : null;
      const ls = validPoint(pix[LM.LSHOULDER], threshold) ? pix[LM.LSHOULDER] : null;
      const rs = validPoint(pix[LM.RSHOULDER], threshold) ? pix[LM.RSHOULDER] : null;
      if (lh && rh) calHip.push(mid(lh, rh));
      if (ls && rs) calSho.push(mid(ls, rs));
    }
    if (calHip.length === 0) throw new Error("calibration failed: no frame with both hips valid in first " + calibFrames + " frames");
    const H0 = { x: medianOf(calHip.map(p => p.x)), y: medianOf(calHip.map(p => p.y)) };
    let s = 1;
    if (calSho.length > 0) {
      const S0 = { x: medianOf(calSho.map(p => p.x)), y: medianOf(calSho.map(p => p.y)) };
      const torsoPx = Math.hypot(S0.x - H0.x, S0.y - H0.y);
      if (torsoPx > 1e-6) s = TORSO_SPAN / torsoPx;   /* 工程修正常数 110，见文件头 */
    }

    /* 逐帧处理；滤波器惰性初始化（首有效观测即初值，报告 6.2）；
     * gap 后重置滤波（避免缺失期导数积累，报告 2.3） */
    const N = frames.length;
    const rows = [];
    let prevDeltas = null, prevCum = null;
    let filters = null, fx = null, fy = null;
    let lastValidIdx = -1;
    let motionStarted = false;   /* 首个非静息帧标记（校准段→动作段转换点） */
    const makeBank = function () {
      const bank = {};
      for (const n of NORM_BONES) bank[n] = null;   /* 惰性：首观测时 new */
      return bank;
    };
    filters = makeBank();
    const ensureF = function (bank, n, t, x) {
      if (!bank[n]) { bank[n] = new OneEuroFilter(t, x, 0, minCutoff, beta, dCutoff); return x; }
      return bank[n].filter(t, x);
    };

    for (let i = 0; i < N; i++) {
      const t = times[i];
      const mapped = mappedFrames[i];
      const anyDir = NORM_BONES.some(n => mapped.dirs[n] !== null && mapped.dirs[n] !== undefined);
      if (!mapped.root && !anyDir) {
        /* 整帧无效：保持上一姿态（held；短 gap 由后处理插补，长 gap 分段）。
         * d 必须复制上一行烘焙值（滤波后），而非 prevDeltas 原始解算值——
         * held 语义 = 冻结上一输出行，与末行逐位一致（长空段姿态冻结） */
        const prevRow = rows.length ? rows[rows.length - 1] : null;
        rows.push({
          t: t, d: prevRow ? cloneDeltas(prevRow.d) : zeroDeltas(),
          rx: prevRow ? prevRow.rx : 0, ry: prevRow ? prevRow.ry : 0,
          held: true, interpolated: false, valid: false
        });
        continue;
      }
      const solved = solveDeltas(mapped, prevDeltas, prevCum);
      prevDeltas = solved.d;
      prevCum = solved.D;
      /* gap 恢复：距上一有效帧 >1 帧时重置滤波（首观测直通） */
      if (lastValidIdx >= 0 && i - lastValidIdx > 1) { filters = makeBank(); fx = null; fy = null; }
      /* 校准段→动作段转换：首个非静息有效帧重建滤波器组。
       * 校准段（T-pose）解算值为 0 也会经 ensureF 建滤波器（初值 0、dx_prev=0），
       * 动作首帧的突变会因一阶低通的时间常数被拖慢（实测 0.389 → 0.068）。
       * 语义：校准段仅用于 H0/S0/scale 估计，不积累滤波状态；
       * 不依赖 calibFrames 边界（实际校准段长度可与参数不一致），按静息阈值检测。 */
      if (!motionStarted) {
        const rootOff = mapped.root ? { x: s * (mapped.root.x - H0.x), y: s * (mapped.root.y - H0.y) } : null;
        const moving = NORM_BONES.some(n => Math.abs(solved.d[n] || 0) > stillEps) ||
          (rootOff && (Math.abs(rootOff.x) > stillEps || Math.abs(rootOff.y) > stillEps));
        if (moving) { filters = makeBank(); fx = null; fy = null; motionStarted = true; }
      }
      const d = {};
      for (const n of NORM_BONES) d[n] = ensureF(filters, n, t, solved.d[n] || 0);
      for (const e of SPRING_BONES) d[e] = 0;
      /* root：双髋有效才更新，否则保持上一行 */
      let rx, ry;
      const prevRow = rows.length ? rows[rows.length - 1] : null;
      if (mapped.root) {
        const rawX = s * (mapped.root.x - H0.x), rawY = s * (mapped.root.y - H0.y);
        rx = fx ? fx.filter(t, rawX) : (fx = new OneEuroFilter(t, rawX, 0, minCutoff, beta, dCutoff), rawX);
        ry = fy ? fy.filter(t, rawY) : (fy = new OneEuroFilter(t, rawY, 0, minCutoff, beta, dCutoff), rawY);
      } else {
        rx = prevRow ? prevRow.rx : 0;
        ry = prevRow ? prevRow.ry : 0;
      }
      rows.push({ t: t, d: d, rx: rx, ry: ry, held: false, interpolated: false, valid: true });
      lastValidIdx = i;
    }
    if (offlineDirections) smoothWorldDirections(rows, mappedFrames, times,
      { minCutoff: minCutoff, beta: beta, dCutoff: dCutoff, gapInterpSec: gapInterpSec, fps: fps, maxAngularSpeedDeg: maxAngularSpeedDeg });

    /* gap 后处理：短 gap（≤ gapInterpSec）两端有效 → 展开角线性插补并标记；
     * 长 gap → 分段边界。分段 = 有效帧被长 gap 隔开的连续区段 */
    const gapMax = Math.max(1, Math.round(gapInterpSec * fps));
    const gaps = [];   /* {a,b,len} 无效行区间（含端点） */
    let i2 = 0;
    while (i2 < N) {
      if (!rows[i2].valid) {
        let j = i2;
        while (j < N && !rows[j].valid) j++;
        gaps.push({ a: i2, b: j - 1, len: j - i2 });
        i2 = j;
      } else i2++;
    }
    for (const g of gaps) {
      if (g.len <= gapMax && g.a - 1 >= 0 && g.b + 1 < N) {
        const r0 = rows[g.a - 1], r1 = rows[g.b + 1];
        for (let k = g.a; k <= g.b; k++) {
          const u = (k - (g.a - 1)) / (g.b + 1 - (g.a - 1));
          const d = {};
          for (const n in r0.d) d[n] = (r0.d[n] || 0) + ((r1.d[n] || 0) - (r0.d[n] || 0)) * u;
          rows[k] = {
            t: rows[k].t, d: d,
            rx: r0.rx + (r1.rx - r0.rx) * u, ry: r0.ry + (r1.ry - r0.ry) * u,
            held: false, interpolated: true, valid: false
          };
        }
      }
    }
    /* 分段：跨长 gap 切开（精简不跨段插值） */
    const segments = [];
    let segStart = null;
    for (let k = 0; k < N; k++) {
      const inLongGap = !rows[k].valid && !rows[k].interpolated;
      if (!inLongGap && segStart === null) segStart = k;
      if (inLongGap && segStart !== null) { segments.push({ a: segStart, b: k - 1 }); segStart = null; }
    }
    if (segStart !== null) segments.push({ a: segStart, b: N - 1 });
    if (segments.length === 0) segments.push({ a: 0, b: N - 1 });

    return {
      fps: fps, duration: (N - 1) / fps, frameCount: N,
      rows: rows, segments: segments,
      meta: {
        schemaVersion: 1,
        source: (meta && meta.source) || "synthetic",
        width: W, height: H, mirrorX: mirrorX, swapLR: swapLR,
        landmarkConvention: (meta && meta.landmarkConvention) || "rig",
        autoSwapLR: autoSwapLR, effectiveSwapLR: effectiveSwapLR,
        scale: s, H0: H0, threshold: threshold, minLen: minLen,
        minCutoff: minCutoff, beta: beta, dCutoff: dCutoff,
        rotationSmoothing: offlineDirections ? "world-bidirectional" : "local-causal",
        rotationFilterUnit: offlineDirections ? "deg" : "rad",
        maxAngularSpeedDeg: offlineDirections ? maxAngularSpeedDeg : null,
        calibFrames: calibFrames, gapInterpSec: gapInterpSec,
        units: { rotate: "rad", translate: "rig px", time: "s" },
        honesty: "视频姿态估计为浏览器端 MediaPipe 演示集成，非 CTA5 原生算法复刻；原版无内置视频解析器，MotionLIVE2D 为外部设备接入层。"
      }
    };
  }
  function zeroDeltas() {
    const d = {};
    for (const b of SK.BONES) d[b.n] = 0;
    return d;
  }

  /* ================= 采样（纯函数：端点钳制 + 线性插值，零状态） ================= */
  function sampleClip(clip, t) {
    if (!clip || !clip.rows || clip.rows.length === 0) return { d: zeroDeltas(), rx: 0, ry: 0 };
    const T = Math.max(0, Math.min(t, clip.duration));
    const fps = clip.fps;
    const i0 = Math.min(clip.rows.length - 1, Math.floor(T * fps));
    const i1 = Math.min(clip.rows.length - 1, i0 + 1);
    const u = Math.min(1, Math.max(0, T * fps - i0));
    const r0 = clip.rows[i0], r1 = clip.rows[i1];
    const d = {};
    for (const k in r0.d) {
      const a = r0.d[k] || 0;
      const b = r1.d && r1.d[k] !== undefined ? r1.d[k] : a;
      d[k] = a + (b - a) * u;
    }
    const rx1 = r1 ? (r1.rx || 0) : 0, ry1 = r1 ? (r1.ry || 0) : 0;
    return {
      d: d,
      rx: (r0.rx || 0) + (rx1 - (r0.rx || 0)) * u,
      ry: (r0.ry || 0) + (ry1 - (r0.ry || 0)) * u
    };
  }

  /* ================= 精简适配（按段 × 通道调用 reduceKeys，独立复核） ================= */
  function reduceClip(clip, channels) {
    channels = channels || ["rotate", "rootX", "rootY"];
    const out = [];
    for (const seg of clip.segments) {
      const entry = { a: seg.a, b: seg.b, channels: {} };
      for (const ch of channels) {
        const per = {};
        if (ch === "rotate") {
          for (const n of NORM_BONES) {
            const samples = clip.rows.slice(seg.a, seg.b + 1).map(r => r.d[n] || 0);
            per[n] = SK.reduceKeys(samples, SK.MOTION_OPT.channelThreshold("rotate"));
          }
        } else if (ch === "rootX" || ch === "rootY") {
          const key = ch === "rootX" ? "rx" : "ry";
          const samples = clip.rows.slice(seg.a, seg.b + 1).map(r => r[key] || 0);
          per.hip = SK.reduceKeys(samples, SK.MOTION_OPT.channelThreshold("translate"));
        } else throw new RangeError("reduceClip channel not supported: " + ch);
        entry.channels[ch] = per;
      }
      out.push(entry);
    }
    return out;
  }

  /* ================= 合成 landmarks 生成器（测试与离线演示样例） =================
   * 从目标骨架的局部增量经真实 FK 生成 33 点观测：
   *   pose = { d: {骨: 局部弧度}, rx, ry }   （与 poseMotion 返回结构同构）
   *   opts = { W,H, S(视频px/rigpx), cx,cy(髋映射中心), nulls:[idx],
   *            visibility:{idx:v}, omitVisibility:[idx], jitter:fn(idx)-> {dx,dy}|null }
   * 发射点全部取自 computeWorld 的 joints/tips/head 仿射 → 往返可精确验证。
   * 约定：L 索引位于画面左（与目标 BONES 一致），对应 mirrorX=false/swapLR=false。 */
  function synthFrame(pose, opts) {
    opts = opts || {};
    const fk = SK.computeWorld(pose.d || {}, pose.rx || 0, pose.ry || 0);
    const W = opts.W || 1280, H = opts.H || 720;
    const S = opts.S || 2;
    const cx = opts.cx == null ? W / 2 : opts.cx;
    const cy = opts.cy == null ? H * 0.55 : opts.cy;
    const nullSet = {};
    if (opts.nulls) for (const i of opts.nulls) nullSet[i] = true;
    const omitSet = {};
    if (opts.omitVisibility) for (const i of opts.omitVisibility) omitSet[i] = true;
    const F = new Array(LM_COUNT).fill(null);
    const put = function (idx, p, vis) {
      if (nullSet[idx]) return;
      let q = { x: (p.x * S + cx) / W, y: (p.y * S + cy) / H };
      if (opts.jitter) {
        const j = opts.jitter(idx);
        if (j) q = { x: q.x + j.dx, y: q.y + j.dy };
      }
      const lm = { x: q.x, y: q.y, z: 0 };
      if (!omitSet[idx]) lm.visibility = opts.visibility && opts.visibility[idx] != null ? opts.visibility[idx] : (vis == null ? 0.95 : vis);
      if (opts.presence && opts.presence[idx] != null) lm.presence = opts.presence[idx];
      F[idx] = lm;
    };
    /* 头部局部坐标点（head 世界仿射） */
    const hw = function (x, y) { return M.affineApply(fk.world.head, { x: x, y: y }); };
    /* 脚跟：踝沿脚轴后方 8px（u2 = unit(toe−heel) 与脚轴同向 → 融合方向精确） */
    const heelOf = function (ankle, toe) {
      const v = vSub(ankle, toe);
      const l = vLen(v) || 1;
      return vAdd(ankle, vScale(v, 8 / l));
    };
    /* 髋/肩/四肢：全部用目标骨架关节与端点的世界坐标 */
    put(LM.LHIP, fk.joints.thighL, 0.97);
    put(LM.RHIP, fk.joints.thighR, 0.97);
    put(LM.LSHOULDER, fk.joints.armUpL, 0.97);
    put(LM.RSHOULDER, fk.joints.armUpR, 0.97);
    put(LM.LELBOW, fk.joints.foreL, 0.95);
    put(LM.RELBOW, fk.joints.foreR, 0.95);
    put(LM.LWRIST, fk.joints.handL, 0.95);
    put(LM.RWRIST, fk.joints.handR, 0.95);
    put(LM.LPINKY, fk.tips.handL, 0.85);       /* 食指/小指共线于手轴 → 手方向精确 */
    put(LM.LINDEX, fk.tips.handL, 0.9);
    put(LM.RPINKY, fk.tips.handR, 0.85);
    put(LM.RINDEX, fk.tips.handR, 0.9);
    put(LM.LTHUMB, vAdd(fk.tips.handL, { x: 4, y: -4 }), 0.3);   /* 拇指不参与方向映射 */
    put(LM.RTHUMB, vAdd(fk.tips.handR, { x: 4, y: -4 }), 0.3);
    put(LM.LKNEE, fk.joints.shankL, 0.96);
    put(LM.RKNEE, fk.joints.shankR, 0.96);
    put(LM.LANKLE, fk.joints.footL, 0.95);
    put(LM.RANKLE, fk.joints.footR, 0.95);
    put(LM.LHEEL, heelOf(fk.joints.footL, fk.tips.footL), 0.9);
    put(LM.RHEEL, heelOf(fk.joints.footR, fk.tips.footR), 0.9);
    put(LM.LFOOT, fk.tips.footL, 0.92);
    put(LM.RFOOT, fk.tips.footR, 0.92);
    put(LM.NOSE, hw(430, 136), 0.97);
    put(LM.LEYE_IN, hw(418, 138), 0.9);
    put(LM.LEYE, hw(414, 138), 0.95);
    put(LM.LEYE_OUT, hw(410, 138), 0.9);
    put(LM.REYE_IN, hw(442, 138), 0.9);
    put(LM.REYE, hw(446, 138), 0.95);
    put(LM.REYE_OUT, hw(450, 138), 0.9);
    put(LM.LEAR, hw(408, 154), 0.85);
    put(LM.REAR, hw(452, 154), 0.85);
    put(LM.MOUTH_L, hw(420, 164), 0.9);
    put(LM.MOUTH_R, hw(440, 164), 0.9);
    return F;
  }

  /* ================= 导出 ================= */
  NS.videomocap = {
    OneEuroFilter: OneEuroFilter,
    unwrapNear: unwrapNear,
    LM: LM, LM_COUNT: LM_COUNT,
    NORM_BONES: NORM_BONES, SPRING_BONES: SPRING_BONES,
    REST_DIRS: REST_DIRS, TORSO_SPAN: TORSO_SPAN, SPINE_LEN: SPINE_LEN, CHEST_LEN: CHEST_LEN,
    validPoint: validPoint, validateFrame: validateFrame,
    toPixelFrame: toPixelFrame, applySideMap: applySideMap,
    map33ToDirections: map33ToDirections, solveDeltas: solveDeltas,
    bakeClip: bakeClip, sampleClip: sampleClip, reduceClip: reduceClip,
    synthFrame: synthFrame
  };
})(window.CTA);
