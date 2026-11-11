/* =========================================================================
 * skin.js — 骨骼模板 / FK / 自动双绑 / LBS / FFD / Morph / 角度联动 / 弹簧
 * 证据：
 *   FreeBone.ini           TemplateBaseType0=0000100001(人形) HeightForScale=200
 *                          BoneRadius=12  Template_Wing_Scale=300
 *   CTApp.ini BoneGizmo    BoneDoubleBind(双绑) BonePin(固定点) BoneBranch...
 *   HotKeys.ini            pBoneEditReleasePinAction=Alt+Q / SpringEditor
 *   ActorSpriteTranslateAngleLinked.ini  C0..C315 水平=余弦表 垂直=1.0
 * ========================================================================= */
window.CTA = window.CTA || {};
(function (NS) {
  "use strict";
  const M = NS.math;
  const D2R = Math.PI / 180;

  /* ---------------- 角色常量（与 mesh.js 图元对齐） ---------------- */
  const CHAR = { groundY: 494, topY: 42, hip: { x: 430, y: 326 }, headC: { x: 430, y: 150 } };
  CHAR.height = CHAR.groundY - CHAR.topY;

  /* ---------------- 人形骨骼模板（TemplateBaseType0） ---------------- */
  const BONES = [
    { n: "hip",    p: null,     j: [430, 326], t: [430, 326] },
    { n: "spine",  p: "hip",    j: [430, 326], t: [430, 272] },
    { n: "chest",  p: "spine",  j: [430, 272], t: [430, 224] },
    { n: "neck",   p: "chest",  j: [430, 224], t: [430, 198] },
    { n: "head",   p: "neck",   j: [430, 198], t: [430, 110] },
    { n: "armUpL", p: "chest",  j: [402, 220], t: [370, 258] },
    { n: "foreL",  p: "armUpL", j: [370, 258], t: [352, 312] },
    { n: "handL",  p: "foreL",  j: [352, 312], t: [346, 330] },
    { n: "armUpR", p: "chest",  j: [458, 220], t: [490, 258] },
    { n: "foreR",  p: "armUpR", j: [490, 258], t: [508, 312] },
    { n: "handR",  p: "foreR",  j: [508, 312], t: [514, 330] },
    { n: "thighL", p: "hip",    j: [420, 330], t: [412, 402] },
    { n: "shankL", p: "thighL", j: [412, 402], t: [406, 484] },
    { n: "footL",  p: "shankL", j: [406, 484], t: [380, 494] },
    { n: "thighR", p: "hip",    j: [440, 330], t: [448, 402] },
    { n: "shankR", p: "thighR", j: [448, 402], t: [454, 484] },
    { n: "footR",  p: "shankR", j: [454, 484], t: [480, 494] },
    { n: "earL1",  p: "head",   j: [418, 116], t: [406, 74], spring: true },
    { n: "earL2",  p: "earL1",  j: [406, 74],  t: [396, 34], spring: true },
    { n: "earR1",  p: "head",   j: [442, 116], t: [454, 74], spring: true },
    { n: "earR2",  p: "earR1",  j: [454, 74],  t: [464, 34], spring: true }
  ];
  const BONE_IX = {};
  BONES.forEach(function (b, i) { BONE_IX[b.n] = i; });
  function boneLen(b) { return Math.hypot(b.t[0] - b.j[0], b.t[1] - b.j[1]); }
  function boneHue(i) { return (i * 47 + 20) % 360; }
  function boneColor(i, l, s) { return "hsl(" + boneHue(i) + "," + (s || 62) + "%," + (l || 55) + "%)"; }

  /* ---------------- FK：W_bone = W_parent ∘ Rot(joint, δ) ---------------- */
  function computeWorld(deltas, rootX, rootY, springDeltas) {
    const world = {}, joints = {}, tips = {};
    const root = M.affineTranslate(rootX || 0, rootY || 0);
    for (let i = 0; i < BONES.length; i++) {
      const b = BONES[i];
      const pw = b.p ? world[b.p] : root;
      let d = (deltas && deltas[b.n]) || 0;
      if (springDeltas && springDeltas[b.n] !== undefined) d += springDeltas[b.n];
      const W = M.affineMul(pw, M.affineRotAt(b.j[0], b.j[1], d));
      world[b.n] = W;
      joints[b.n] = M.affineApply(W, { x: b.j[0], y: b.j[1] });
      tips[b.n] = M.affineApply(W, { x: b.t[0], y: b.t[1] });
    }
    return { world: world, joints: joints, tips: tips };
  }

  /* ---------------- 自动双绑（每顶点 2 根骨骼，BoneDoubleBind） ---------------- */
  const PART_BONES = {
    torso: ["hip", "spine", "chest"], earL: ["earL1", "earL2"], earR: ["earR1", "earR2"],
    eyeL: ["head"], eyeR: ["head"], browL: ["head"], browR: ["head"], mouth: ["head"], nose: ["head"]
  };
  function buildBinding(mesh, radius, heightForScale, power) {
    const k = CHAR.height / (heightForScale || 200);
    const n = mesh.verts.length;
    const R = BONES.map(function (b) { return Math.max(radius * k, boneLen(b) * 0.55); });
    const infl = new Int32Array(n * 2).fill(-1);
    const wts = new Float32Array(n * 2);
    const vB = mesh.verts;
    for (let vi = 0; vi < n; vi++) {
      const p = vB[vi];
      const part = mesh.vertexParts && mesh.vertexParts[vi];
      const allowed = part ? (PART_BONES[part] || [part]) : null;
      let b0 = -1, b1 = -1, w0 = 0, w1 = 0;
      for (let bi = 0; bi < BONES.length; bi++) {
        const b = BONES[bi];
        if (allowed && !allowed.includes(b.n)) continue;
        const d = M.distToSeg(p, { x: b.j[0], y: b.j[1] }, { x: b.t[0], y: b.t[1] }).d;
        if (d >= R[bi]) continue;
        const w = Math.pow(1 - d / R[bi], power || 2);
        if (w > w0) { w1 = w0; b1 = b0; w0 = w; b0 = bi; }
        else if (w > w1) { w1 = w; b1 = bi; }
      }
      if (b0 < 0) {
        let best = Infinity, bi = 0;
        for (let q = 0; q < BONES.length; q++) {
          const b = BONES[q];
          if (allowed && !allowed.includes(b.n)) continue;
          const d = M.distToSeg(p, { x: b.j[0], y: b.j[1] }, { x: b.t[0], y: b.t[1] }).d;
          if (d < best) { best = d; bi = q; }
        }
        infl[vi * 2] = bi; wts[vi * 2] = 1;
      } else {
        const sum = w0 + w1 || 1;
        infl[vi * 2] = b0; wts[vi * 2] = w0 / sum;
        infl[vi * 2 + 1] = b1; wts[vi * 2 + 1] = w1 / sum;
      }
    }
    /* 三角形主骨骼缓存（用于填充配色） */
    const triDom = new Int32Array(mesh.tris.length);
    for (let ti = 0; ti < mesh.tris.length; ti++) triDom[ti] = infl[mesh.tris[ti][0] * 2];
    return { infl: infl, wts: wts, R: R, triDom: triDom, scale: k };
  }

  /* ---------------- LBS：v' = v + Σ w_i (W_i v − v) ---------------- */
  function lbs(mesh, binding, fk, out) {
    const vB = mesh.verts, n = vB.length;
    for (let vi = 0; vi < n; vi++) {
      const v = vB[vi];
      const i0 = binding.infl[vi * 2], i1 = binding.infl[vi * 2 + 1];
      const w0 = binding.wts[vi * 2], w1 = binding.wts[vi * 2 + 1];
      let x = v.x, y = v.y;
      if (i0 >= 0) {
        const W = fk.world[BONES[i0].n];
        const dx = W.m00 * v.x + W.m01 * v.y + W.tx - v.x;
        const dy = W.m10 * v.x + W.m11 * v.y + W.ty - v.y;
        x += w0 * dx; y += w0 * dy;
        if (i1 >= 0 && w1 > 0) {
          const W2 = fk.world[BONES[i1].n];
          x += w1 * (W2.m00 * v.x + W2.m01 * v.y + W2.tx - v.x);
          y += w1 * (W2.m10 * v.x + W2.m11 * v.y + W2.ty - v.y);
        }
      }
      out[vi].x = x; out[vi].y = y;
    }
  }

  /* ---------------- FFD：躯干晶格（ObjectFFDEditor + FFDPreset） ---------------- */
  function torsoBox(mesh) {
    for (let i = 0; i < mesh.shapes.length; i++) if (mesh.shapes[i].name === "torso") {
      const b = mesh.shapes[i].shape.pts;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of b) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
      return { x0: x0 - 8, y0: y0 - 6, x1: x1 + 8, y1: y1 + 6 };
    }
    return { x0: 390, y0: 200, x1: 470, y1: 340 };
  }
  function buildLattice(box, cols, rows) {
    const L = { box: box, cols: cols, rows: rows, pts: [] };
    for (let r = 0; r <= rows; r++)
      for (let c = 0; c <= cols; c++)
        L.pts.push({ x: box.x0 + (box.x1 - box.x0) * c / cols, y: box.y0 + (box.y1 - box.y0) * r / rows });
    return L;
  }
  function latticeDisp(L, t, amp, rate) {
    const d = [];
    for (let r = 0; r <= L.rows; r++)
      for (let c = 0; c <= L.cols; c++) {
        const u = c / L.cols;
        d.push({
          x: amp * 9 * Math.sin(rate * t) * (0.35 - Math.abs(u - 0.5)),
          y: amp * 1.6 * Math.sin(rate * t + 1.1) * (r / L.rows)
        });
      }
    return d;
  }
  function applyFFD(verts, L, disp) {
    const b = L.box;
    for (let vi = 0; vi < verts.length; vi++) {
      const p = verts[vi];
      if (p.x < b.x0 || p.x > b.x1 || p.y < b.y0 || p.y > b.y1) continue;
      const u = M.clamp((p.x - b.x0) / (b.x1 - b.x0), 0, 1);
      const v = M.clamp((p.y - b.y0) / (b.y1 - b.y0), 0, 1);
      const c0 = Math.min(L.cols - 1, Math.floor(u * L.cols));
      const r0 = Math.min(L.rows - 1, Math.floor(v * L.rows));
      const fu = u * L.cols - c0, fv = v * L.rows - r0;
      const i00 = r0 * (L.cols + 1) + c0;
      const d00 = disp[i00], d10 = disp[i00 + 1], d01 = disp[i00 + L.cols + 1], d11 = disp[i00 + L.cols + 2];
      p.x += (1 - fu) * (1 - fv) * d00.x + fu * (1 - fv) * d10.x + (1 - fu) * fv * d01.x + fu * fv * d11.x;
      p.y += (1 - fu) * (1 - fv) * d00.y + fu * (1 - fv) * d10.y + (1 - fu) * fv * d01.y + fu * fv * d11.y;
    }
  }

  /* ---------------- Morph 变形目标（RIMorphComponent.AddKey） ---------------- */
  const MOUTH = { c: { x: 430, y: 168 }, r: 20 };
  const EYES = [{ c: { x: 416, y: 142 }, r: 11 }, { c: { x: 444, y: 142 }, r: 11 }];
  function buildMorphs(mesh) {
    const n = mesh.verts.length;
    const smile = new Array(n).fill(null), blink = new Array(n).fill(null);
    const smileMask = new Uint8Array(n), blinkMask = new Uint8Array(n);
    for (let vi = 0; vi < n; vi++) {
      const p = mesh.verts[vi];
      const dm = Math.hypot(p.x - MOUTH.c.x, p.y - MOUTH.c.y);
      if (dm < MOUTH.r) {
        const fall = 1 - dm / MOUTH.r;
        smile[vi] = { dx: (p.x - MOUTH.c.x) * 0.24 * fall, dy: -8 * fall * (Math.abs(p.x - MOUTH.c.x) / 14 + 0.25) };
        smileMask[vi] = 1;
      }
      for (let e = 0; e < 2; e++) {
        const E = EYES[e];
        const de = Math.hypot(p.x - E.c.x, p.y - E.c.y);
        if (de < E.r) {
          const fall = 1 - de / E.r;
          blink[vi] = { dx: 0, dy: (E.c.y + (p.y - E.c.y) * (1 - 0.75 * fall)) - p.y };
          blinkMask[vi] = 1;
          break;
        }
      }
    }
    return { smile: smile, blink: blink, smileMask: smileMask, blinkMask: blinkMask };
  }

  /* ---------------- 视位 Lipsync（Image/Viseme 16 实名 + RVisemeSmoothOption） ----------------
   * 证据：
   *   Image/Viseme/*.png   16 个实名视位位图
   *   RLPy.py:7283 RVisemeSmoothOption.SetStrengthEnable(bJaw,bLips,bTongue)
   *   RLPy.py:7289 RVisemeSmoothOption.SetStrengthValue(fJaw,fLips,fTongue)
   * 语义：视位 morph 按 Jaw（下颌开合）/ Lips（唇形）/ Tongue（舌部）三部件分离，
   *      各部件强度独立可调（stylize mouth movement），用于平滑两个视位关键帧过渡。
   */
  const VISEME_NAMES = ["(None)", "Ah", "B_M_P", "Ch_J", "EE", "Er", "F_V", "Ih", "K_G", "N_NG", "Oh", "R", "S_Z", "T_L_D", "Th", "W_OO"];
  const VISEME_DEFS = {
    "(None)": { jaw: 0.00, lipW: 1.00, puck: 0.00, close: 0.00, tongue: 0.00 },
    "Ah":     { jaw: 0.95, lipW: 1.12, puck: 0.00, close: 0.00, tongue: 0.00 },
    "B_M_P":  { jaw: 0.02, lipW: 1.00, puck: 0.00, close: 1.00, tongue: 0.00 },
    "Ch_J":   { jaw: 0.25, lipW: 0.82, puck: 0.15, close: 0.05, tongue: 0.10 },
    "EE":     { jaw: 0.35, lipW: 1.35, puck: 0.00, close: 0.00, tongue: 0.15 },
    "Er":     { jaw: 0.30, lipW: 0.95, puck: 0.10, close: 0.00, tongue: 0.70 },
    "F_V":    { jaw: 0.08, lipW: 1.05, puck: 0.00, close: 0.45, tongue: 0.00 },
    "Ih":     { jaw: 0.22, lipW: 1.18, puck: 0.00, close: 0.00, tongue: 0.15 },
    "K_G":    { jaw: 0.45, lipW: 1.02, puck: 0.00, close: 0.00, tongue: 0.50 },
    "N_NG":   { jaw: 0.15, lipW: 1.06, puck: 0.00, close: 0.00, tongue: 0.55 },
    "Oh":     { jaw: 0.65, lipW: 0.62, puck: 0.55, close: 0.00, tongue: 0.10 },
    "R":      { jaw: 0.40, lipW: 0.72, puck: 0.40, close: 0.00, tongue: 0.20 },
    "S_Z":    { jaw: 0.12, lipW: 1.08, puck: 0.05, close: 0.15, tongue: 0.10 },
    "T_L_D":  { jaw: 0.35, lipW: 1.04, puck: 0.00, close: 0.00, tongue: 0.80 },
    "Th":     { jaw: 0.25, lipW: 1.10, puck: 0.00, close: 0.00, tongue: 0.85 },
    "W_OO":   { jaw: 0.30, lipW: 0.50, puck: 0.85, close: 0.00, tongue: 0.10 }
  };
  /* 三通道位移场：Jaw=下颌开合(下唇+下巴下移) Lips=唇形(咧宽/圆唇/闭唇) Tongue=口内舌面抬升 */
  function visemeChannels(mesh, def) {
    const n = mesh.verts.length;
    const jaw = new Array(n).fill(null), lips = new Array(n).fill(null), tongue = new Array(n).fill(null);
    const C = MOUTH.c, r = MOUTH.r;
    for (let vi = 0; vi < n; vi++) {
      const p = mesh.verts[vi];
      const dm = Math.hypot(p.x - C.x, p.y - C.y);
      if (dm < r) {
        const fall = 1 - dm / r;
        const rel = (p.y - C.y) / r;   /* -1 上唇 … +1 下唇 */
        if (def.jaw > 0) {
          const dy = def.jaw * (rel >= 0 ? 18 * fall * (rel * 0.7 + 0.3) : 3 * fall);
          jaw[vi] = { dx: 0, dy: dy };
        }
        let dx = (p.x - C.x) * (def.lipW - 1) * 0.5 * fall;
        let dy = 0;
        if (def.puck > 0) {
          dx += (C.x - p.x) * def.puck * 0.35 * fall;
          dy += (C.y - p.y) * def.puck * 0.18 * fall;
        }
        if (def.close > 0) dy += (C.y - p.y) * def.close * 0.55 * fall;
        if (dx !== 0 || dy !== 0) lips[vi] = { dx: dx, dy: dy };
        if (def.tongue > 0 && rel >= 0 && dm < r * 0.75) {
          const fall2 = 1 - dm / (r * 0.75);
          tongue[vi] = { dx: (p.x - C.x) * def.tongue * 0.2 * fall2, dy: -def.tongue * 6 * fall2 };
        }
      } else if (def.jaw > 0 && p.y > C.y + r && p.y < C.y + r * 2.3 && Math.abs(p.x - C.x) < r * 1.15) {
        /* 下颌跟随域：下巴整体随开合下移（双重径向衰减） */
        const fy = 1 - (p.y - (C.y + r)) / (r * 1.3);
        const fx = 1 - Math.abs(p.x - C.x) / (r * 1.15);
        const w = Math.max(0, fy) * Math.max(0, fx);
        if (w > 0) jaw[vi] = { dx: 0, dy: def.jaw * 9 * w };
      }
    }
    return { jaw: jaw, lips: lips, tongue: tongue };
  }
  function buildVisemeMorphs(mesh) {
    const out = { names: VISEME_NAMES.slice(), defs: {}, morphs: {} };
    for (let i = 0; i < VISEME_NAMES.length; i++) {
      const nm = VISEME_NAMES[i];
      out.defs[nm] = VISEME_DEFS[nm];
      out.morphs[nm] = visemeChannels(mesh, VISEME_DEFS[nm]);
    }
    return out;
  }
  /* 应用：v' = v + w·s_ch·Δ_ch(视位)，ch ∈ {jaw, lips, tongue}；支持两视位线性混合（平滑过渡） */
  function applyVisemeMorph(verts, morphs, name, weight, sJaw, sLips, sTongue) {
    if (!name || weight <= 0) return;
    const m = morphs[name];
    if (!m) return;
    const CH = [["jaw", sJaw], ["lips", sLips], ["tongue", sTongue]];
    for (let c = 0; c < 3; c++) {
      const arr = m[CH[c][0]], s = CH[c][1] == null ? 1 : CH[c][1];
      if (s <= 0) continue;
      const wgt = weight * s;
      for (let vi = 0; vi < arr.length; vi++) {
        if (arr[vi]) { verts[vi].x += wgt * arr[vi].dx; verts[vi].y += wgt * arr[vi].dy; }
      }
    }
  }

  /* ---------------- 角度联动（ActorSpriteTranslateAngleLinked.ini） ---------------- */
  const C_TABLE = [1, 0.5, 0, -0.5, -1, -0.5, 0, 0.5]; /* C0..C315 水平系数（真实表值） */
  function tableSx(deg) {
    const a = Math.abs(((deg % 360) + 360) % 360);
    const f = a / 45, i = Math.floor(f) % 8, u = f - Math.floor(f);
    const v0 = C_TABLE[i], v1 = C_TABLE[(i + 1) % 8];
    return v0 + (v1 - v0) * u;
  }
  const HEAD_BOX = { x0: 380, y0: 26, x1: 480, y1: 198 };
  const FEAT_BOX = { x0: 400, y0: 120, x1: 460, y1: 184 };
  /* 逐部位精灵区域（头部五官/头发/耳），供 useSpriteAngle 查表平移。
   * H01 诚实性标注：区域几何为演示网格适配；位移幅度 amp 为演示选定值
   * （安装 ActorSpriteTranslateAngleLinked.ini 只披露 V/H 系数表，无像素幅度字段） */
  const SPRITE_REGION = {
    Face:      { x0: HEAD_BOX.x0, y0: HEAD_BOX.y0, x1: HEAD_BOX.x1, y1: HEAD_BOX.y1, amp: 26 },
    EyeL:      { x0: EYES[0].c.x - 14, y0: EYES[0].c.y - 12, x1: EYES[0].c.x + 14, y1: EYES[0].c.y + 12, amp: 34 },
    EyeR:      { x0: EYES[1].c.x - 14, y0: EYES[1].c.y - 12, x1: EYES[1].c.x + 14, y1: EYES[1].c.y + 12, amp: 34 },
    BrowL:     { x0: EYES[0].c.x - 14, y0: EYES[0].c.y - 24, x1: EYES[0].c.x + 14, y1: EYES[0].c.y - 10, amp: 30 },
    BrowR:     { x0: EYES[1].c.x - 14, y0: EYES[1].c.y - 24, x1: EYES[1].c.x + 14, y1: EYES[1].c.y - 10, amp: 30 },
    Nose:      { x0: 422, y0: 148, x1: 440, y1: 168, amp: 36 },
    Mouth:     { x0: MOUTH.c.x - 18, y0: MOUTH.c.y - 14, x1: MOUTH.c.x + 18, y1: MOUTH.c.y + 14, amp: 30 },
    FrontHair: { x0: HEAD_BOX.x0, y0: HEAD_BOX.y0, x1: HEAD_BOX.x1, y1: 80, amp: 20 },
    BackHair:  { x0: HEAD_BOX.x0, y0: HEAD_BOX.y0, x1: HEAD_BOX.x1, y1: 110, amp: 16 },
    EarL:      { x0: HEAD_BOX.x0 - 10, y0: 120, x1: HEAD_BOX.x0 + 12, y1: 170, amp: 24 },
    EarR:      { x0: HEAD_BOX.x1 - 12, y0: 120, x1: HEAD_BOX.x1 + 10, y1: 170, amp: 24 }
  };
  function featFall(p) {
    const fx = M.smoothstep(FEAT_BOX.x0 - 6, FEAT_BOX.x0 + 8, p.x) * (1 - M.smoothstep(FEAT_BOX.x1 - 8, FEAT_BOX.x1 + 6, p.x));
    const fy = M.smoothstep(FEAT_BOX.y0 - 6, FEAT_BOX.y0 + 8, p.y) * (1 - M.smoothstep(FEAT_BOX.y1 - 8, FEAT_BOX.y1 + 6, p.y));
    return fx * fy;
  }
  function angleLinkState(deg, parallax) {
    const sx = tableSx(deg);
    const shift = parallax * (1 - Math.abs(sx)) * 9 * (deg >= 0 ? 1 : -1);
    return { sx: sx, shift: shift, deg: deg, swapBack: Math.abs(deg) > 112 };
  }
  function angleLinkVert(p, st) {
    if (p.x < HEAD_BOX.x0 || p.x > HEAD_BOX.x1 || p.y < HEAD_BOX.y0 || p.y > HEAD_BOX.y1) return p;
    const ff = featFall(p);
    return {
      x: CHAR.headC.x + (p.x - CHAR.headC.x) * st.sx + st.shift * ff,
      y: p.y
    };
  }

  /* ---------------- 弹簧骨骼（SpringEditor） ----------------
   * H01 诚实性标注：积分形式与 k/c 直传参数为演示重建——安装 Spring/Setting.ini
   * 披露的是 Frequency / HalfLife / DampingRatio（预设值），未直接披露 k/c；
   * excite=0.55、v clamp ±12、a clamp ±1.0 亦为演示稳定化参数 */
  function SpringSim() {
    this.segs = [
      { bone: "earL1", a: 0, v: 0, prev: null },
      { bone: "earL2", a: 0, v: 0, prev: null },
      { bone: "earR1", a: 0, v: 0, prev: null },
      { bone: "earR2", a: 0, v: 0, prev: null }
    ];
  }
  SpringSim.prototype.reset = function () {
    for (const s of this.segs) { s.a = 0; s.v = 0; s.prev = null; }
  };
  SpringSim.prototype.update = function (fk0, dt, k, c) {
    const out = {};
    dt = M.clamp(dt, 0.001, 0.033);
    for (let i = 0; i < this.segs.length; i++) {
      const s = this.segs[i];
      const B = BONES[BONE_IX[s.bone]];
      const base = fk0.joints[s.bone];          /* 附着点 = 该段关节（earL2 的关节即 earL1 的 tip） */
      let excite = 0;
      if (s.prev && dt > 0) {
        const vx = (base.x - s.prev.x) / dt, vy = (base.y - s.prev.y) / dt;
        const pj = fk0.joints[s.bone], pt = fk0.tips[s.bone];
        let dx = pt.x - pj.x, dy = pt.y - pj.y;
        const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
        excite = -(vx * -dy + vy * dx) * 0.55;   /* 附着点速度的切向分量激励摆动 */
      }
      s.v += (-k * s.a - c * s.v + excite) * dt;
      s.v = M.clamp(s.v, -12, 12);
      s.a += s.v * dt;
      s.a = M.clamp(s.a, -1.0, 1.0);
      s.prev = { x: base.x, y: base.y };
      out[s.bone] = s.a;
    }
    return out;
  };
  SpringSim.prototype.energy = function () {
    let e = 0;
    for (const s of this.segs) e += Math.abs(s.a);
    return e;
  };

  /* ---------------- 姿态库（程序化动作） ---------------- */
  function setD(d, name, deg) { d[name] = deg * D2R; }
  function poseIdle(t) {
    const d = {}, br = Math.sin(t * 0.9);
    setD(d, "chest", 2 * br); setD(d, "spine", 1 * Math.sin(t * 0.9 + 0.3));
    setD(d, "armUpL", 2.5 * br); setD(d, "armUpR", -2.5 * br);
    return { d: d, rx: 0, ry: 0 };
  }
  function poseWalk(t, run) {
    const d = {}, m = run ? 1.75 : 1, w = t * (Math.PI * 2) * (run ? 2.1 : 1.15);
    setD(d, "thighL", m * 26 * Math.sin(w)); setD(d, "thighR", m * 26 * Math.sin(w + Math.PI));
    setD(d, "shankL", m * (10 + 22 * Math.sin(w - 2.1))); setD(d, "shankR", m * (10 + 22 * Math.sin(w - 2.1 + Math.PI)));
    setD(d, "footL", m * 12 * Math.sin(w - 2.8)); setD(d, "footR", m * 12 * Math.sin(w - 2.8 + Math.PI));
    setD(d, "armUpL", -m * 16 * Math.sin(w)); setD(d, "armUpR", m * 16 * Math.sin(w));
    setD(d, "foreL", -10 - m * 8 * Math.sin(w)); setD(d, "foreR", -10 + m * 8 * Math.sin(w));
    setD(d, "spine", (run ? 9 : 3.5) + 3 * Math.sin(w));
    setD(d, "chest", run ? 5 : 1.5);
    return { d: d, rx: 0, ry: -5 * (0.5 - 0.5 * Math.cos(2 * w)) };
  }
  function kfLerp(u, keys) {
    let a = keys[0], b = keys[keys.length - 1];
    for (let i = 0; i < keys.length - 1; i++) if (u >= keys[i][0] && u <= keys[i + 1][0]) { a = keys[i]; b = keys[i + 1]; break; }
    const span = (b[0] - a[0]) || 1, f = M.clamp((u - a[0]) / span, 0, 1);
    const out = {};
    for (const k in a[1]) out[k] = a[1][k] + (b[1][k] - a[1][k]) * f;
    return out;
  }
  const JUMP_KEYS = [
    [0.00, { thighL: -8, thighR: -8, shankL: 12, shankR: 12, spine: 4, ry: 2, armUpL: 6, armUpR: 6 }],
    [0.22, { thighL: -52, thighR: -52, shankL: 78, shankR: 78, spine: 14, ry: 30, armUpL: 24, armUpR: 24, footL: 10, footR: 10 }],
    [0.42, { thighL: 18, thighR: 18, shankL: 4, shankR: 4, spine: -6, ry: -70, armUpL: -150, armUpR: -150, foreL: -20, foreR: -20 }],
    [0.62, { thighL: -6, thighR: -6, shankL: 8, shankR: 8, spine: 0, ry: -20, armUpL: -40, armUpR: -40 }],
    [0.80, { thighL: -30, thighR: -30, shankL: 44, shankR: 44, spine: 10, ry: 16, armUpL: 20, armUpR: 20 }],
    [1.00, { thighL: -8, thighR: -8, shankL: 12, shankR: 12, spine: 4, ry: 2, armUpL: 6, armUpR: 6 }]
  ];
  function poseJump(t) {
    const u = (t % 1.5) / 1.5;
    const v = kfLerp(u, JUMP_KEYS);
    const d = {};
    for (const k in v) if (k !== "ry") setD(d, k, v[k]);
    return { d: d, rx: 0, ry: v.ry };
  }
  function poseWave(t) {
    const p = poseIdle(t), d = p.d;
    setD(d, "armUpR", -125 + 15 * Math.sin(t * 6));
    setD(d, "foreR", -25 + 20 * Math.sin(t * 6 + 0.7));
    return { d: d, rx: 0, ry: 0 };
  }
  function poseRaise() {
    const d = {};
    setD(d, "armUpR", -130); setD(d, "foreR", -15);
    setD(d, "armUpL", 18); setD(d, "foreL", -30);
    return { d: d, rx: 0, ry: 0 };
  }
  /* ---------------- 动作注册表（F07：S18 视频动捕动作源接入） ----------------
   * poseMotion 为闭包内硬编码分发，外部替换导出属性无效（codex 核验 F07）；
   * 注册表置于闭包内 Map，poseMotion 先查注册表再走内置分发，未知名仍回 idle。
   * id 命名空间约定 "s18:"（S18 视频烘焙 clip），禁与内置名冲突。
   * source 契约：{ sample(tSeconds)->{d,rx,ry}, fps, duration, channels?, revision? }
   */
  const BUILTIN_MOTIONS = { walk: true, run: true, jump: true, wave: true, raise: true, idle: true };
  const MOTION_REGISTRY = new Map();
  function registerMotion(id, source) {
    if (typeof id !== "string" || !id) throw new TypeError("motion id must be non-empty string");
    if (BUILTIN_MOTIONS[id]) throw new RangeError("cannot override builtin motion: " + id);
    if (!source || typeof source.sample !== "function") throw new TypeError("motion source.sample(t) function required");
    if (typeof source.duration !== "number" || !(source.duration > 0)) throw new TypeError("motion source.duration > 0 required");
    MOTION_REGISTRY.set(id, {
      sample: source.sample,
      fps: source.fps || 30,
      duration: source.duration,
      channels: (source.channels || ["rotate", "rootX", "rootY"]).slice(),
      revision: source.revision || 1
    });
    return true;
  }
  function unregisterMotion(id) {
    if (typeof id !== "string" || !id) return false;
    return MOTION_REGISTRY.delete(id);
  }
  function listMotions() {
    const out = [];
    MOTION_REGISTRY.forEach(function (src, id) {
      out.push({ id: id, fps: src.fps, duration: src.duration, channels: src.channels.slice(), revision: src.revision });
    });
    return out;
  }
  function poseMotion(name, t) {
    const reg = typeof name === "string" ? MOTION_REGISTRY.get(name) : null;
    if (reg) {
      /* 注册动作：端点钳制（与 sampleClip 语义一致），缺省字段补 0 */
      const p = reg.sample(Math.max(0, Math.min(t, reg.duration))) || {};
      return { d: p.d || {}, rx: p.rx || 0, ry: p.ry || 0 };
    }
    if (name === "walk") return poseWalk(t, false);
    if (name === "run") return poseWalk(t, true);
    if (name === "jump") return poseJump(t);
    if (name === "wave") return poseWave(t);
    if (name === "raise") return poseRaise();
    return poseIdle(t);
  }

  /* ---------------- 手部骨骼旋转强度（RHandStrengthSetting） ----------------
   * 证据：RLPy.py:10817 RHandStrengthSetting.SetBoneRotateStrength(strBoneName, fStrength)
   *      GetBoneRotateStrength / GetAllBoneRotateStrength / ClearAllBoneRotateStrength
   *      SetHandMovementLeftRightStrength / FrontBackStrength / UpDownStrength（三轴移动强度）
   * 语义：按骨骼名对手链（fore/hand）局部旋转量乘以 fStrength ∈ [0,2]，1=原始。
   */
  const HAND_BONES = ["handL", "foreL", "handR", "foreR"];
  function applyBoneStrength(deltas, strength) {
    const out = {};
    for (const k in deltas) out[k] = deltas[k];
    for (let i = 0; i < HAND_BONES.length; i++) {
      const b = HAND_BONES[i];
      if (strength[b] != null && out[b] !== undefined) out[b] = out[b] * strength[b];
    }
    return out;
  }

  /* ---------------- 手部 IK（RHandIkSetting） ----------------
   * 证据：RLPy.py:10756 RHandIkSetting
   *   SetIkEffectorBoneNameList(vEffectors)              — IK 效应骨骼（手）
   *   SetIkSolveLeftElbowDirectionRule / Right...Rule    — 肘部求解方向规则（向量）
   *   SetAutoFlipElbowEnable(bIsAutoFlipElbow)           — 越过中线自动翻肘
   *   SetSquashForearmEnable(bIsSquashForearm)           — 超出可达范围时前臂拉伸（挤压伸展）
   *   SetEffectorIsLockParentBone(strBoneName, bLock)    — 锁父骨骼：仅手骨旋转，链不上溯
   */
  const IK_CHAINS = [
    { side: "L", shoulder: "armUpL", elbow: "foreL", hand: "handL", sideSign: -1 },
    { side: "R", shoulder: "armUpR", elbow: "foreR", hand: "handR", sideSign: 1 }
  ];
  function scaleAt(x, y, s) {
    return { m00: s, m01: 0, m10: 0, m11: s, tx: (1 - s) * x, ty: (1 - s) * y };
  }
  /* 构造世界仿射：W(restJoint)=j 且 W(restTip)=t（s=|t−j|/骨长 时拉伸） */
  function boneWorldFromPoints(name, j, t, allowStretch) {
    const b = BONES[BONE_IX[name]];
    const L0 = boneLen(b);
    const dx = t.x - j.x, dy = t.y - j.y;
    const L1 = Math.hypot(dx, dy) || 1e-6;
    const s = allowStretch ? L1 / L0 : 1;
    const a0 = Math.atan2(b.t[1] - b.j[1], b.t[0] - b.j[0]);
    const a1 = Math.atan2(dy, dx);
    let W = M.affineRotAt(b.j[0], b.j[1], a1 - a0);
    if (s !== 1) W = M.affineMul(scaleAt(b.j[0], b.j[1], s), W);
    W = M.affineMul(M.affineTranslate(j.x - b.j[0], j.y - b.j[1]), W);
    return W;
  }
  /* 双骨解析 IK：余弦定理求肩/肘角度，肘置于方向规则一侧 */
  function solveTwoBoneIK(S, T, L1, L2, ruleDeg, autoFlip, squash, sideSign) {
    if (!S || !T || ![S.x, S.y, T.x, T.y, L1, L2].every(Number.isFinite) || L1 <= 0 || L2 <= 0) throw new RangeError("Finite IK points and positive bone lengths required");
    ruleDeg = ruleDeg == null ? 0 : ruleDeg;
    if (!Number.isFinite(ruleDeg) || (sideSign != null && !Number.isFinite(sideSign))) throw new TypeError("Finite IK direction required");
    const dx = T.x - S.x, dy = T.y - S.y;
    const d = Math.hypot(dx, dy), reach = L1 + L2, minD = Math.abs(L1 - L2);
    if (!Number.isFinite(d) || !Number.isFinite(reach)) throw new RangeError("IK geometry exceeds the finite domain");
    const ux = d > 0 ? dx / d : 1, uy = d > 0 ? dy / d : 0;
    const dd = M.clamp(d, minD, reach);
    const stretched = !!squash && d > reach;
    const clamped = d < minD || (!stretched && d > reach);
    // Normalize the cosine law; no absolute epsilon changes the reachable annulus.
    const size = Math.max(L1, L2, dd), a1 = L1 / size, a2 = L2 / size, distance = dd / size;
    const cosA = dd === 0 ? 0 : M.clamp((a1 * a1 + distance * distance - a2 * a2) / (2 * a1 * distance), -1, 1);
    const a = Math.acos(cosA);
    /* 肘部方向规则：ruleDeg=0 → 肘垂落；±90° → 肘外翻（sideSign 镜像左右） */
    const sg = sideSign || 1;
    const rule = { x: Math.sin(ruleDeg * D2R) * sg, y: Math.cos(ruleDeg * D2R) };
    let side = (ux * rule.y - uy * rule.x) >= 0 ? 1 : -1;
    if (autoFlip) {
      /* SetAutoFlipElbowEnable：目标越过身体中线到对侧时翻转肘侧（反关节规避） */
      const mid = CHAR.hip.x;
      const crossed = sg > 0 ? (T.x < mid - 24) : (T.x > mid + 24);
      if (crossed) side = -side;
    }
    const baseAng = Math.atan2(uy, ux);
    const eAng = baseAng + side * a;
    const E = { x: S.x + L1 * Math.cos(eAng), y: S.y + L1 * Math.sin(eAng) };
    const H = stretched || !clamped ? { x: T.x, y: T.y } : { x: S.x + ux * dd, y: S.y + uy * dd };
    return { E: E, H: H, clamped: clamped, stretched: stretched, side: side, d: d, reach: reach };
  }
  /* 应用到 FK：覆盖肩/前臂/手三骨骼的世界仿射（LBS 自动跟随重蒙皮） */
  function applyHandIK(fk, o) {
    const info = { chains: [], mode: o.lockParent ? "lockParent" : "twoBone" };
    for (let ci = 0; ci < IK_CHAINS.length; ci++) {
      const ch = IK_CHAINS[ci];
      const enabled = o.chain === "both" || o.chain === (ch.side === "L" ? "left" : "right");
      const T = ch.side === "L" ? o.targetL : o.targetR;
      if (!enabled || !T) continue;
      if (o.lockParent) {
        /* SetEffectorIsLockParentBone：链不上溯，仅手骨朝目标旋转 */
        const S = fk.joints[ch.hand];
        fk.world[ch.hand] = boneWorldFromPoints(ch.hand, S, T, false);
        fk.joints[ch.hand] = { x: S.x, y: S.y };
        fk.tips[ch.hand] = M.affineApply(fk.world[ch.hand], { x: BONES[BONE_IX[ch.hand]].t[0], y: BONES[BONE_IX[ch.hand]].t[1] });
        info.chains.push({ chain: ch, S: S, E: fk.joints[ch.elbow], H: S, target: T, locked: true });
        continue;
      }
      const S = fk.joints[ch.shoulder];
      const bS = BONES[BONE_IX[ch.shoulder]], bF = BONES[BONE_IX[ch.elbow]];
      const sol = solveTwoBoneIK(S, T, boneLen(bS), boneLen(bF),
        o.ruleDeg || 0, !!o.autoFlip, !!o.squash, ch.sideSign);
      fk.world[ch.shoulder] = boneWorldFromPoints(ch.shoulder, S, sol.E, false);
      fk.joints[ch.shoulder] = { x: S.x, y: S.y };
      fk.tips[ch.shoulder] = { x: sol.E.x, y: sol.E.y };
      fk.world[ch.elbow] = boneWorldFromPoints(ch.elbow, sol.E, sol.H, sol.stretched);
      fk.joints[ch.elbow] = { x: sol.E.x, y: sol.E.y };
      fk.tips[ch.elbow] = { x: sol.H.x, y: sol.H.y };
      /* 手骨跟随前臂世界（含拉伸缩放），保持抓握姿态 */
      fk.world[ch.hand] = fk.world[ch.elbow];
      const bH = BONES[BONE_IX[ch.hand]];
      fk.joints[ch.hand] = { x: sol.H.x, y: sol.H.y };
      fk.tips[ch.hand] = M.affineApply(fk.world[ch.hand], { x: bH.t[0], y: bH.t[1] });
      info.chains.push({ chain: ch, S: S, E: sol.E, H: sol.H, target: T,
        clamped: sol.clamped, stretched: sol.stretched, side: sol.side, d: sol.d, reach: sol.reach });
    }
    return info;
  }

  /* ---------------- 动作关键帧优化（OptimizeMotion.ini） ----------------
   * 证据：Config/OptimizeMotion.ini [Optimize] 节
   *   Interval=30      — 精简窗口（帧）
   *   Threshold1=0.0003 — Rotate 阈值；0.0003rad ≈ 0.0171887°
   *     （N07：安装旁注写 "0.05°" 与数值自身不一致；实现保留有效值 0.0003）
   *   Threshold2=0.005  — Translate 阈值（0.01cm）
   *   Threshold3=0.0005 — Scale 魔值（0.05%）
   *   FFDThreshold=0.1  — FFD 通道阈值
   * H02 诚实性标注：滑动窗口精简流程为演示重建，INI 仅披露 Interval 与各阈值
   */
  const MOTION_OPT = {
    Interval: 30,
    Threshold1: 0.0003,
    Threshold2: 0.005,
    Threshold3: 0.0005,
    FFDThreshold: 0.1,
    channelThreshold: function (ch) {
      return ch === "rotate" ? this.Threshold1 : ch === "translate" ? this.Threshold2 : ch === "scale" ? this.Threshold3 : this.FFDThreshold;
    }
  };
  /* 关键帧精简：Interval 帧滑动窗口，窗口内样点相对首末键线性插值最大偏差 ≤ threshold 则删除中间帧；
   * 任一样点超阈值 → 整窗关键帧保留（需求 1.5 宁多勿失），窗口右移一步续扫 */
  function reduceKeys(samples, threshold) {
    const n = samples.length;
    if (n <= 2) return { keys: samples.map(function (_, i) { return i; }), maxDev: 0 };
    const keep = new Array(n).fill(false);
    keep[0] = true; keep[n - 1] = true;
    let i = 0;      /* 当前锚点（关键帧） */
    let q = -1;     /* i 之前的上一锚点（-1 = 无） */
    while (i < n - 1) {
      const win = Math.min(n - 1, i + MOTION_OPT.Interval);
      if (win === i) break;
      /* 窗口 [i..win]：内部样点相对 (i,win) 弦的最大偏差 */
      let maxDev = 0;
      const v0 = samples[i], v1 = samples[win];
      for (let k = i + 1; k < win; k++) {
        const lint = v0 + (v1 - v0) * (k - i) / (win - i);
        const dev = Math.abs(samples[k] - lint);
        if (dev > maxDev) maxDev = dev;
      }
      if (maxDev <= threshold) {
        /* 整窗线性：win 成为新锚点（右端点必须保留，否则跨窗拐点被静默删除） */
        keep[win] = true;
        /* 贪心合并：若上一锚点 q → win 的弦偏差也 ≤ 阈值，撤销中间锚点 i
         * （完美直线段可跨窗口完全坍缩，如 91 帧 → [0,90] 两键）
         * D01 守卫：仅当 i 是 q 与 win 之间唯一的保留键时才允许撤销——
         * 被拒窗口会在 (q, win) 内留下成片保留键，若仍撤销 i，实际相邻对
         * 变为 (q, k1) 而非 (q, win)，q→win 弦检查通过 ≠ 实际相邻对误差达标 */
        let merged = false;
        if (q >= 0) {
          let sole = true;
          for (let k = q + 1; k < win; k++) {
            if (k !== i && keep[k]) { sole = false; break; }
          }
          if (sole) {
            let mdev = 0;
            const a0 = samples[q], a1 = samples[win];
            for (let k = q + 1; k < win; k++) {
              const lint = a0 + (a1 - a0) * (k - q) / (win - q);
              const dev = Math.abs(samples[k] - lint);
              if (dev > mdev) mdev = dev;
            }
            if (mdev <= threshold) { keep[i] = false; merged = true; }
          }
        }
        if (!merged) q = i;   /* i 仍是 win 的前一锚点 */
        i = win;
      } else {
        /* 超阈值：整窗关键帧保留，窗口右移一步 */
        for (let k = i; k <= win; k++) keep[k] = true;
        q = i;
        i = i + 1;
      }
    }
    const keys = [];
    for (let k = 0; k < n; k++) if (keep[k]) keys.push(k);
    return { keys: keys, maxDev: maxDevOf(samples, keys) };
  }
  function maxDevOf(samples, keys) {
    let md = 0;
    for (let s = 0; s < keys.length - 1; s++) {
      const i = keys[s], j = keys[s + 1];
      for (let k = i + 1; k < j; k++) {
        const lint = samples[i] + (samples[j] - samples[i]) * (k - i) / (j - i);
        md = Math.max(md, Math.abs(samples[k] - lint));
      }
    }
    return md;
  }
  /* 录制曲线：从 poseMotion 采样 frames 帧，供精简与时间轴共用。
   * ch 通道（D08）："rotate"（默认，骨骼旋转弧度，原始 3 参行为不变）
   *   "translate" — 骨骼关节世界坐标 Y 分量（cm 演示单位，computeWorld().joints）
   *   "scale"     — 骨骼世界长度 / 静息长度比（FK 拉伸的标量投影）
   *   "FFD"       — 躯干晶格中心位移幅值（latticeDisp 位移向量模长，演示波形）
   * options（F08，S18 向后兼容扩展，第 5 参缺省时行为与旧版完全一致）：
   *   { fps=30, startTime=0, space="world"|"rootDelta", axis="y"|"x" }
   *   space="rootDelta"：translate 通道改为记录根平移差（rx/ry，rig px），
   *     每骨返回该骨轨 samples 数组；根轨挂 hip 键（与 reduceClip 一致） */
  function recordCurve(motion, bones, frames, ch, options) {
    ch = ch || "rotate";
    options = options || {};
    const fps = options.fps || 30;
    const startTime = options.startTime || 0;
    const space = options.space || "world";
    const axis = options.axis || "y";
    if (space !== "world" && space !== "rootDelta") throw new RangeError("recordCurve space: world|rootDelta");
    if (axis !== "x" && axis !== "y") throw new RangeError("recordCurve axis: x|y");
    if (space === "rootDelta" && ch !== "translate") {
      throw new RangeError("recordCurve space=rootDelta only supports translate channel");
    }
    const out = {};
    if (space === "rootDelta") {
      /* 根平移差：单一全局轨，挂 hip 键；bones 形参保留但输出仅含 hip（根平移是骨架级单轨） */
      const arr = new Array(frames);
      for (let f = 0; f < frames; f++) {
        const pm = poseMotion(motion, startTime + f / fps);
        arr[f] = axis === "x" ? (pm.rx || 0) : (pm.ry || 0);
      }
      out.hip = arr;
      return out;
    }
    for (const b of bones) {
      const arr = new Array(frames);
      if (ch === "rotate") {
        for (let f = 0; f < frames; f++) {
          const pm = poseMotion(motion, startTime + f / fps);
          arr[f] = pm.d[b] || 0;
        }
      } else if (ch === "translate") {
        for (let f = 0; f < frames; f++) {
          const pm = poseMotion(motion, startTime + f / fps);
          const fk = computeWorld(pm.d, pm.rx, pm.ry);
          arr[f] = fk.joints[b] ? fk.joints[b][axis] : 0;
        }
      } else if (ch === "scale") {
        const rest = Math.hypot(BONES[BONE_IX[b]].t[0] - BONES[BONE_IX[b]].j[0], BONES[BONE_IX[b]].t[1] - BONES[BONE_IX[b]].j[1]);
        /* 零长骨（hip：j==t）rest=0 → NaN（F08 bugfix）：返回 1 表示无缩放信息 */
        if (rest === 0) {
          for (let f = 0; f < frames; f++) arr[f] = 1;
          out[b] = arr;
          continue;
        }
        for (let f = 0; f < frames; f++) {
          const pm = poseMotion(motion, startTime + f / fps);
          const fk = computeWorld(pm.d, pm.rx, pm.ry);
          const j = fk.joints[b], tp = fk.tips[b];
          arr[f] = j && tp ? Math.hypot(tp.x - j.x, tp.y - j.y) / rest : 1;
        }
      } else if (ch === "FFD") {
        /* latticeDisp 位移只由 (r,c) 行列索引决定，与盒子坐标无关；
         * 静态 3×3 演示晶格（torsoBox 默认值），amp/rate 与 S5 默认一致 */
        const L = buildLattice({ x0: 390, y0: 200, x1: 470, y1: 340 }, 3, 3);
        for (let f = 0; f < frames; f++) {
          const d = latticeDisp(L, (startTime + f / fps), 0.8, 2.2);
          const c = d[Math.floor(d.length / 2)];
          arr[f] = c ? Math.hypot(c.x, c.y) : 0;
        }
      } else {
        throw new RangeError("Unknown recordCurve channel: " + ch);
      }
      out[b] = arr;
    }
    return out;
  }

  /* ---------------- 角度联动精灵位移全表（ActorSpriteTranslateAngleLinked.ini） ----------------
   * 证据：Config/ActorSpriteTranslateAngleLinked.ini — 26 部位 × V/H 两通道共 52 表
   * 实测规律（逐字对应 ini 各节，数值完全一致）：
   *   _V（Vertical）通道：C0..C315 全档 1.0，Bottom=0, Top=0
   *   _H（Horizontal）通道：C0=1.0, C45=0.5, C90=0, C135=-0.5, C180=-1, C225=-0.5, C270=0, C315=0.5，Bottom=1.0, Top=1.0
   * 逐部位节名（Sprite ID）：Lower Torso 269156352 · Upper Torso 269090816 · Neck 268632064 · Face 268566528
   *   L/R Arm 269221888/269287424 · L/R Forearm 269352960/269418496 · L/R Hand 269484032/269549568
   *   L/R Thigh 269615104/269680640 · L/R Shank 269746176/269811712 · L/R Foot 269877248/269942784
   *   L/R Eye 285409280/285474816 · L/R Brow 285278208/285343744 · L/R Ear 285671424/285736960
   *   Nose 285540352 · Mouth 285605888 · Front Hair 285802496 · Back Hair 01 285868032
   * 扩展精灵：兔耳 3 节（L 268959744/268828672/268697600 · R 269025280/268894208/268763136）
   *          尾巴 9 节（270532608..270008320），全部同 V=1.0/H=余弦模式
   */
  const ANGLE_V = [1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0];
  const ANGLE_H = [1.0, 0.5, 0, -0.5, -1, -0.5, 0, 0.5];
  function angleEntry(vid, name) {
    return { id: vid, name: name, V: ANGLE_V.slice(), H: ANGLE_H.slice(),
      Bottom_H: 1.0, Top_H: 1.0, Bottom_V: 0, Top_V: 0 };
  }
  const SPRITE_ANGLE_TABLE = {
    /* 主 26 部位（SectionName1-3） */
    LowerTorso: angleEntry(269156352, "Lower Torso"),
    UpperTorso: angleEntry(269090816, "Upper Torso"),
    Neck:       angleEntry(268632064, "Neck"),
    Face:       angleEntry(268566528, "Face"),
    ArmL:       angleEntry(269221888, "Left Arm"),
    ArmR:       angleEntry(269287424, "Right Arm"),
    ForearmL:   angleEntry(269352960, "Left Forearm"),
    ForearmR:   angleEntry(269418496, "Right Forearm"),
    HandL:      angleEntry(269484032, "Left Hand"),
    HandR:      angleEntry(269549568, "Right Hand"),
    ThighL:     angleEntry(269615104, "Left Thigh"),
    ThighR:     angleEntry(269680640, "Right Thigh"),
    ShankL:     angleEntry(269746176, "Left Shank"),
    ShankR:     angleEntry(269811712, "Right Shank"),
    FootL:      angleEntry(269877248, "Left Foot"),
    FootR:      angleEntry(269942784, "Right Foot"),
    EyeL:       angleEntry(285409280, "Left Eye"),
    EyeR:       angleEntry(285474816, "Right Eye"),
    BrowL:      angleEntry(285278208, "Left Brow"),
    BrowR:      angleEntry(285343744, "Right Brow"),
    EarL:       angleEntry(285671424, "Left Ear"),
    EarR:       angleEntry(285736960, "Right Ear"),
    Nose:       angleEntry(285540352, "Nose"),
    Mouth:      angleEntry(285605888, "Mouth"),
    FrontHair:  angleEntry(285802496, "Front Hair"),
    BackHair:   angleEntry(285868032, "Back Hair 01"),
    /* 扩展精灵：兔耳 3 节 ×2 + 尾巴 9 节（SectionName4-5） */
    EarExtL3: angleEntry(268959744, "Left Rabbit Ear 03"),
    EarExtL2: angleEntry(268828672, "Left Rabbit Ear 02"),
    EarExtL1: angleEntry(268697600, "Left Rabbit Ear 01"),
    EarExtR3: angleEntry(269025280, "Right Rabbit Ear 03"),
    EarExtR2: angleEntry(268894208, "Right Rabbit Ear 02"),
    EarExtR1: angleEntry(268763136, "Right Rabbit Ear 01"),
    Tail9: angleEntry(270532608, "Tail 09"),
    Tail8: angleEntry(270467072, "Tail 08"),
    Tail7: angleEntry(270401536, "Tail 07"),
    Tail6: angleEntry(270336000, "Tail 06"),
    Tail5: angleEntry(270270464, "Tail 05"),
    Tail4: angleEntry(270204928, "Tail 04"),
    Tail3: angleEntry(270139392, "Tail 03"),
    Tail2: angleEntry(270073856, "Tail 02"),
    Tail1: angleEntry(270008320, "Tail 01")
  };
  /* 逐部位精灵角度位移查表：45° 档间线性插值 + Bottom/Top 钳制；无表项返回 null（回退统一 sx 表）。
   * H02 诚实性标注：V/H 系数表与 Sprite ID 为安装字面值；位移映射方式
   * （(系数−1)×amp 像素幅度）为演示重建，INI 未披露像素幅度字段 */
  function spriteAngleOffset(part, deg) {
    const e = SPRITE_ANGLE_TABLE[part];
    if (!e) return null;
    /* deg 归一到 [0,360)，档位 k=deg/45 */
    let d = deg % 360; if (d < 0) d += 360;
    const k = d / 45;
    const i0 = Math.floor(k) % 8, i1 = (i0 + 1) % 8, fr = k - Math.floor(k);
    const lerpc = function (arr) { return arr[i0] + (arr[i1] - arr[i0]) * fr; };
    let h = lerpc(e.H), v = lerpc(e.V);
    /* 钳制（证据：_H 表 Bottom=Top=1.0 → H 位移系数全程限制在 ±1.0 内；
     *        _V 表 Bottom=Top=0 → V 通道不钳制，全档 1.0 原样保留） */
    h = M.clamp(h, -e.Bottom_H, e.Top_H);
    return { h: h, v: v, id: e.id, name: e.name };
  }
  /* 扩展精灵链：兔耳/尾巴按节级联（每节 = 自身表值 × 前节累计），形成次级动画链 */
  function extChainOffset(parts, deg) {
    const out = [];
    let acc = 1;
    for (const p of parts) {
      const o = spriteAngleOffset(p, deg);
      if (!o) continue;
      acc *= o.h;
      out.push({ part: p, h: acc, v: o.v, id: o.id, name: o.name });
    }
    return out;
  }

  /* ---------------- FreeBone 自由骨骼与动作重定向（FreeBone.ini） ----------------
   * 证据：Config/FreeBone.ini
   *   [CreateFreeBone] HeightForScale=200 · Template_Wing_Scale=300
   *   [LoadIMotionSetting] ID100001_TranslateScale=2 · ID200001_TranslateScale=5.8 · ID300001/2=1
   *   [DefLegLength] ID100001=70.546921(W=1) · ID200001=74.872253(W=1)
   *   [BoneRadius] Radius=12
   *   [TemplateBaseType0-3] 人形 0000100001 · 四足 0000200001 · 功能 0000300001/0000300002
   */
  const FREEBONE_CFG = {
    HeightForScale: 200,
    Template_Wing_Scale: 300,
    BoneRadius: 12,
    /* LoadIMotionSetting：iMotion 动作加载位移缩放（注释证据：CAT=5.8 / DOG=4.5 / HORSE=1.415 / FASHION HUMAN=1.4） */
    IMotionTranslateScale: { 100001: 2, 200001: 5.8, 300001: 1, 300002: 1 },
    /* DefLegLength：模板默认腿长（权重求和结构，可扩展） */
    DefLegLength: [
      { id: 100001, length: 70.546921, weight: 1 },
      { id: 200001, length: 74.872253, weight: 1 }
    ],
    /* TemplateBaseType0-3：模板 TypeID */
    TemplateBaseType: [
      { idx: 0, type: "0000100001", kind: "Human" },
      { idx: 1, type: "0000200001", kind: "FourFeet" },
      { idx: 2, type: "0000300001", kind: "Function1" },
      { idx: 3, type: "0000300002", kind: "Function2" }
    ],
    legLengthOf: function (id) {
      let sum = 0, w = 0;
      for (const e of this.DefLegLength) { if (e.id === id) { sum += e.length * e.weight; w += e.weight; } }
      return w > 0 ? sum / w : null;
    }
  };
  /* 动作重定向：按源/目标模板腿长比缩放位移通道（旋转保持，位移归一化）。
   * H02 诚实性标注：腿长比公式为安装字面值（DefLegLength）；_t 后缀的
   * 位移/旋转通道划分约定为演示约定，INI 未披露通道命名规则 */
  function retargetMotion(deltas, srcId, dstId) {
    const ls = FREEBONE_CFG.legLengthOf(srcId), ld = FREEBONE_CFG.legLengthOf(dstId);
    if (ls == null || ld == null) return { deltas: deltas, scale: 1 };
    const scale = ld / ls;
    const out = {};
    for (const k in deltas) {
      /* 位移通道（_t 后缀）按腿长比缩放；旋转通道原样 */
      out[k] = k.endsWith("_t") ? deltas[k] * scale : deltas[k];
    }
    return { deltas: out, scale: scale };
  }
  /* 自由骨骼缩放：HeightForScale 基准（翅膀模板用 Template_Wing_Scale） */
  function freeBoneScale(height, isWing) {
    const base = isWing ? FREEBONE_CFG.Template_Wing_Scale : FREEBONE_CFG.HeightForScale;
    return { scale: (height || base) / base, base: base };
  }

  /* ---------------- 总管线 ---------------- */
  function Pipeline() {
    this.mesh = null; this.binding = null; this.morphs = null;
    this.springs = new SpringSim(); this.pins = new Set();
    this.lattice = null; this.out = null;
  }
  Pipeline.prototype.setMesh = function (mesh) {
    this.mesh = mesh;
    this.morphs = buildMorphs(mesh);
    this.visemes = buildVisemeMorphs(mesh);
    this.lattice = buildLattice(torsoBox(mesh), 4, 5);
    this.out = mesh.verts.map(function (p) { return { x: p.x, y: p.y }; });
    if (this.pendingRadius) this.setBinding(this.pendingRadius[0], this.pendingRadius[1], this.pendingRadius[2]);
  };
  Pipeline.prototype.setBinding = function (radius, hfs, power) {
    this.pendingRadius = [radius, hfs, power];
    if (this.mesh) this.binding = buildBinding(this.mesh, radius, hfs, power);
  };
  Pipeline.prototype.deform = function (t, o) {
    const pose = poseMotion(o.motion, t);
    /* BoneRotateStrength: 手链骨骼局部旋转 × 强度（RHandStrengthSetting） */
    const deltas = o.boneStrength != null ? applyBoneStrength(pose.d, o.boneStrength) : pose.d;
    let springDeltas = null, fk0 = null;
    if (o.useSpring) {
      fk0 = computeWorld(deltas, pose.rx, pose.ry, null);
      springDeltas = this.springs.update(fk0, o.dt || 0.016, o.springK || 14, o.springC || 5);
    } else this.springs.reset();
    const fk = computeWorld(deltas, pose.rx, pose.ry, springDeltas);
    /* 手部 IK：覆盖肩/肘/手世界仿射（RHandIkSetting），随后 LBS 重蒙皮 */
    let ikInfo = null;
    if (o.useIK) {
      ikInfo = applyHandIK(fk, o);
    }
    const verts = this.out, vB = this.mesh.verts, n = vB.length;
    if (o.useLBS) lbs(this.mesh, this.binding, fk, verts);
    else for (let i = 0; i < n; i++) { verts[i].x = vB[i].x; verts[i].y = vB[i].y; }
    if (o.useFFD) applyFFD(verts, this.lattice, latticeDisp(this.lattice, t, o.ffdAmp, o.ffdRate));
    if (o.useMorph) {
      const sm = this.morphs.smile, bl = this.morphs.blink;
      for (let i = 0; i < n; i++) {
        if (o.smile > 0 && sm[i]) { verts[i].x += o.smile * sm[i].dx; verts[i].y += o.smile * sm[i].dy; }
        if (o.blink > 0 && bl[i]) { verts[i].y += o.blink * bl[i].dy; }
      }
    }
    /* Lipsync：视位 morph 叠加（RVisemeSmoothOption 三部件强度） */
    if (o.useViseme && this.visemes && o.viseme && o.viseme !== "(None)") {
      applyVisemeMorph(verts, this.visemes.morphs, o.viseme, o.visemeW == null ? 1 : o.visemeW,
        o.visJaw == null ? 1 : o.visJaw, o.visLips == null ? 1 : o.visLips, o.visTongue == null ? 1 : o.visTongue);
    }
    let angle = null;
    if (o.useAngle) {
      angle = angleLinkState(o.headTurn || 0, o.parallax === undefined ? 0.7 : o.parallax);
      for (let i = 0; i < n; i++) {
        const q = angleLinkVert(verts[i], angle);
        verts[i].x = q.x; verts[i].y = q.y;
      }
    }
    /* 逐部位精灵角度联动（ActorSpriteTranslateAngleLinked.ini）：五官层各自查表差异位移
     * 语义 1：表值为位移系数，C0（正面）=1.0 为零基准 → 实际位移 = (系数-1)×amp
     * 语义 2：CTA 中每个 sprite 是独立图层，各层位移互不叠加 → 顶点按"最小命中区域"
     *         优先取唯一部位（眼/鼻/嘴 > 眉/耳 > 头发 > Face 兜底），只应用一次 */
    if (o.useSpriteAngle) {
      const deg = o.headTurn || 0;
      const parts = o.spriteParts || ["Face", "EyeL", "EyeR", "BrowL", "BrowR", "Nose", "Mouth", "FrontHair", "BackHair", "EarL", "EarR"];
      /* 预处理：有效部位按区域面积升序（最具体优先），带各自查表系数 */
      const layers = [];
      for (const part of parts) {
        const e = spriteAngleOffset(part, deg);
        const region = SPRITE_REGION[part];
        if (!e || !region) continue;
        layers.push({ x0: region.x0, y0: region.y0, x1: region.x1, y1: region.y1,
          dx: (e.h - 1) * region.amp, dy: (e.v - 1) * region.amp * 0.3,
          area: (region.x1 - region.x0) * (region.y1 - region.y0), name: e.name });
      }
      layers.sort(function (a, b) { return a.area - b.area; });
      for (let i = 0; i < n; i++) {
        const v = verts[i];
        for (let li = 0; li < layers.length; li++) {
          const L = layers[li];
          if (v.x >= L.x0 && v.x <= L.x1 && v.y >= L.y0 && v.y <= L.y1) {
            v.x += L.dx; v.y += L.dy;
            break;   /* 独立图层：命中即止，不叠加 */
          }
        }
      }
    }
    /* Pin 固定点：世界锁定（Alt+Q 释放） */
    if (o.useLBS || o.useFFD) {
      for (const idx of this.pins) {
        if (idx < n) { verts[idx].x = vB[idx].x; verts[idx].y = vB[idx].y; }
      }
    }
    return { verts: verts, fk: fk, fk0: fk0, pose: pose, angle: angle, ik: ikInfo, springDeltas: springDeltas, springE: this.springs.energy() };
  };
  Pipeline.prototype.togglePin = function (x, y, r) {
    let best = -1, bd = (r || 12);
    for (let i = 0; i < this.mesh.verts.length; i++) {
      const d = Math.hypot(this.mesh.verts[i].x - x, this.mesh.verts[i].y - y);
      if (d < bd) { bd = d; best = i; }
    }
    if (best < 0) return false;
    if (this.pins.has(best)) this.pins.delete(best); else this.pins.add(best);
    return true;
  };

  NS.skin = {
    BONES: BONES, BONE_IX: BONE_IX, CHAR: CHAR, C_TABLE: C_TABLE,
    HEAD_BOX: HEAD_BOX, FEAT_BOX: FEAT_BOX, MOUTH: MOUTH, EYES: EYES,
    boneLen: boneLen, boneHue: boneHue, boneColor: boneColor,
    computeWorld: computeWorld, buildBinding: buildBinding, lbs: lbs,
    torsoBox: torsoBox, buildLattice: buildLattice, latticeDisp: latticeDisp, applyFFD: applyFFD,
    buildMorphs: buildMorphs, tableSx: tableSx, angleLinkState: angleLinkState, angleLinkVert: angleLinkVert,
    SpringSim: SpringSim, poseMotion: poseMotion, Pipeline: Pipeline,
    VISEME_NAMES: VISEME_NAMES, VISEME_DEFS: VISEME_DEFS, HAND_BONES: HAND_BONES,
    buildVisemeMorphs: buildVisemeMorphs, applyVisemeMorph: applyVisemeMorph,
    applyBoneStrength: applyBoneStrength,
    IK_CHAINS: IK_CHAINS, solveTwoBoneIK: solveTwoBoneIK, applyHandIK: applyHandIK,
    MOTION_OPT: MOTION_OPT, reduceKeys: reduceKeys, recordCurve: recordCurve,
    registerMotion: registerMotion, unregisterMotion: unregisterMotion, listMotions: listMotions,
    SPRITE_ANGLE_TABLE: SPRITE_ANGLE_TABLE, spriteAngleOffset: spriteAngleOffset,
    extChainOffset: extChainOffset, SPRITE_REGION: SPRITE_REGION,
    FREEBONE_CFG: FREEBONE_CFG, retargetMotion: retargetMotion, freeBoneScale: freeBoneScale
  };
})(window.CTA);
