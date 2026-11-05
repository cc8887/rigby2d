/* =========================================================================
 * core.js — 数学核心：向量 / 仿射变换 / Delaunay 三角化 / 随机数
 * CTA5 蒙皮算法完整复现 · 纯前端实现，无任何依赖
 * ========================================================================= */
window.CTA = window.CTA || {};
(function (NS) {
  "use strict";

  /* ---------- 标量工具 ---------- */
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const bell = (v, mu, sigma) => Math.exp(-((v - mu) / sigma) * ((v - mu) / sigma));
  const TAU = Math.PI * 2;

  /* ---------- 向量 ---------- */
  const V = (x, y) => ({ x: x, y: y });
  const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y });
  const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
  const mul = (a, s) => ({ x: a.x * s, y: a.y * s });
  const vlen = (a) => Math.hypot(a.x, a.y);
  const vdist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const vnorm = (a) => { const l = vlen(a) || 1; return { x: a.x / l, y: a.y / l }; };
  const angleOf = (a) => Math.atan2(a.y, a.x);
  function angDiff(a, b) { let d = a - b; while (d > Math.PI) d -= TAU; while (d < -Math.PI) d += TAU; return d; }

  /* 点到线段距离（骨骼影响半径计算的基础） */
  function distToSeg(p, a, b) {
    const abx = b.x - a.x, aby = b.y - a.y;
    const l2 = abx * abx + aby * aby || 1e-9;
    let t = ((p.x - a.x) * abx + (p.y - a.y) * aby) / l2;
    t = clamp(t, 0, 1);
    const c = { x: a.x + abx * t, y: a.y + aby * t };
    return { d: Math.hypot(p.x - c.x, p.y - c.y), t: t, c: c };
  }

  /* ---------- 可复现随机数（mulberry32） ---------- */
  function rng(seed) {
    let s = seed >>> 0;
    return function () {
      s |= 0; s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ---------- 2D 仿射 {m00,m01,m10,m11,tx,ty} ---------- */
  function affineId() { return { m00: 1, m01: 0, m10: 0, m11: 1, tx: 0, ty: 0 }; }
  function affineTranslate(tx, ty) { return { m00: 1, m01: 0, m10: 0, m11: 1, tx: tx, ty: ty }; }
  /* 绕点旋转 T(p)·R·T(-p) */
  function affineRotAt(px, py, ang) {
    const c = Math.cos(ang), s = Math.sin(ang);
    return { m00: c, m01: -s, m10: s, m11: c, tx: px - (c * px - s * py), ty: py - (s * px + c * py) };
  }
  /* 复合 A∘B（先施加 B 再施加 A） */
  function affineMul(A, B) {
    return {
      m00: A.m00 * B.m00 + A.m01 * B.m10,
      m01: A.m00 * B.m01 + A.m01 * B.m11,
      m10: A.m10 * B.m00 + A.m11 * B.m10,
      m11: A.m10 * B.m01 + A.m11 * B.m11,
      tx: A.m00 * B.tx + A.m01 * B.ty + A.tx,
      ty: A.m10 * B.tx + A.m11 * B.ty + A.ty
    };
  }
  function affineApply(A, p) {
    return { x: A.m00 * p.x + A.m01 * p.y + A.tx, y: A.m10 * p.x + A.m11 * p.y + A.ty };
  }

  /* ---------- Bowyer-Watson Delaunay ---------- */
  function circumcircle(a, b, c) {
    const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
    if (Math.abs(d) < 1e-12) return null;
    const a2 = a.x * a.x + a.y * a.y, b2 = b.x * b.x + b.y * b.y, c2 = c.x * c.x + c.y * c.y;
    const ux = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d;
    const uy = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
    return { x: ux, y: uy, r2: (a.x - ux) * (a.x - ux) + (a.y - uy) * (a.y - uy) };
  }

  function delaunay(points) {
    const n = points.length;
    if (n < 3) return [];
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (const p of points) {
      if (p.x < minx) minx = p.x; if (p.y < miny) miny = p.y;
      if (p.x > maxx) maxx = p.x; if (p.y > maxy) maxy = p.y;
    }
    const midx = (minx + maxx) / 2, midy = (miny + maxy) / 2;
    const dmax = Math.max(maxx - minx, maxy - miny) * 100 + 10;
    const pts = points.slice();
    pts.push({ x: midx - dmax, y: midy - dmax }, { x: midx, y: midy + dmax }, { x: midx + dmax, y: midy - dmax });
    let tris = [[n, n + 1, n + 2]];
    for (let i = 0; i < n; i++) {
      const p = pts[i];
      const bad = [];
      for (const t of tris) {
        const cc = circumcircle(pts[t[0]], pts[t[1]], pts[t[2]]);
        if (cc) {
          const dx = p.x - cc.x, dy = p.y - cc.y;
          if (dx * dx + dy * dy < cc.r2) bad.push(t);
        }
      }
      if (!bad.length) continue;
      const keep = [];
      for (const t of tris) if (bad.indexOf(t) < 0) keep.push(t);
      const edges = new Map();
      for (const t of bad) {
        for (let k = 0; k < 3; k++) {
          const a = t[k], b = t[(k + 1) % 3];
          const key = a < b ? a + "_" + b : b + "_" + a;
          const e = edges.get(key);
          if (e) e.dup = true; else edges.set(key, { a: a, b: b, dup: false });
        }
      }
      tris = keep;
      for (const e of edges.values()) if (!e.dup) tris.push([e.a, e.b, i]);
    }
    const out = [];
    for (const t of tris) if (t[0] < n && t[1] < n && t[2] < n) out.push(t);
    return out;
  }

  /* ---------- 三角形度量 ---------- */
  function triArea2(a, b, c) { return (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y); }
  function triCentroid(a, b, c) { return { x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3 }; }
  function triAngles(a, b, c) {
    const la = vdist(b, c), lb = vdist(a, c), lc = vdist(a, b);
    const ang = (x, y, z) => Math.acos(clamp((y * y + z * z - x * x) / (2 * y * z || 1e-9), -1, 1));
    const A = ang(la, lb, lc), B = ang(lb, la, lc), C = Math.PI - A - B;
    return [A, B, C];
  }
  function triMaxAngle(a, b, c) { return Math.max.apply(null, triAngles(a, b, c)) * 180 / Math.PI; }
  function triMinAngle(a, b, c) { return Math.min.apply(null, triAngles(a, b, c)) * 180 / Math.PI; }

  NS.math = {
    clamp: clamp, lerp: lerp, smoothstep: smoothstep, bell: bell, TAU: TAU,
    V: V, add: add, sub: sub, mul: mul, vlen: vlen, vdist: vdist, vnorm: vnorm,
    angleOf: angleOf, angDiff: angDiff, distToSeg: distToSeg, rng: rng,
    affineId: affineId, affineTranslate: affineTranslate, affineRotAt: affineRotAt,
    affineMul: affineMul, affineApply: affineApply,
    delaunay: delaunay, circumcircle: circumcircle,
    triArea2: triArea2, triCentroid: triCentroid, triMaxAngle: triMaxAngle, triMinAngle: triMinAngle
  };
})(window.CTA);
