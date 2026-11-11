/* =========================================================================
 * mesh.js — 角色 sprite 定义 + 掩膜 + 自动三角化管线
 * 复现对象: RLImageTriangulate.dll + CTApp.ini 六组 *SmoothParams
 *   FcmSmoothParams / FacialSmoothParams / PropSmoothParams /
 *   SinglePropParams / BoneBaseSmoothParams / BoneHandSmoothParams
 * 参数映射（逆向推断，演示中如实标注）:
 *   MaskExpand             → 蒙版形态学膨胀半径（解析实现）
 *   TriangulateArea        → 最大三角形面积倍率
 *   TriangulateAngle       → 最大内角约束（180 - angle）
 *   TriangulateEdge        → 手部区域加密（BoneHand 专属 = 4）
 *   CurveErrorTolerance    → 边界采样点间距容差
 *   SmoothTriangulationDensity → 依图像尺寸的自适应间距（由 spacing 滑杆承载）
 * ========================================================================= */
window.CTA = window.CTA || {};
(function (NS) {
  "use strict";
  const M = NS.math;

  /* ---------- 图元（纯数学 contains，无 canvas 依赖，Node 可测） ---------- */
  function circle(c, r) {
    const C = { x: c.x, y: c.y };
    return { type: "circle", c: C, r: r, contains(p) { return Math.hypot(p.x - C.x, p.y - C.y) <= r; } };
  }
  function capsule(a, b, r) {
    const A = { x: a.x, y: a.y }, B = { x: b.x, y: b.y };
    return { type: "capsule", a: A, b: B, r: r, contains(p) { return M.distToSeg(p, A, B).d <= r; } };
  }
  function poly(pts) {
    const P = pts.map(function (p) { return { x: p.x, y: p.y }; });
    return {
      type: "poly", pts: P,
      contains(p) {
        let inside = false;
        for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
          const xi = P[i].x, yi = P[i].y, xj = P[j].x, yj = P[j].y;
          if ((yi > p.y) !== (yj > p.y) && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi) inside = !inside;
        }
        return inside;
      },
      edgeDist(p) {
        let d = Infinity;
        for (let i = 0, j = P.length - 1; i < P.length; j = i++) d = Math.min(d, M.distToSeg(p, P[j], P[i]).d);
        return d;
      }
    };
  }

  /* ---------- 角色 sprite（18 部位，与 skin.js 骨骼模板几何对齐） ---------- */
  function buildCharacterShapes() {
    const S = [];
    S.push({ name: "head",  shape: circle({ x: 430, y: 150 }, 44) });
    S.push({ name: "earL",  shape: capsule({ x: 418, y: 118 }, { x: 398, y: 42 }, 10), tag: "ear" });
    S.push({ name: "earR",  shape: capsule({ x: 442, y: 118 }, { x: 462, y: 42 }, 10), tag: "ear" });
    S.push({ name: "neck",  shape: capsule({ x: 430, y: 192 }, { x: 430, y: 206 }, 11) });
    S.push({ name: "torso", shape: poly([{ x: 396, y: 204 }, { x: 464, y: 204 }, { x: 452, y: 268 }, { x: 444, y: 334 }, { x: 416, y: 334 }, { x: 408, y: 268 }]) });
    S.push({ name: "armUpL", shape: capsule({ x: 398, y: 214 }, { x: 368, y: 258 }, 12) });
    S.push({ name: "foreL", shape: capsule({ x: 368, y: 258 }, { x: 352, y: 314 }, 10) });
    S.push({ name: "handL", shape: circle({ x: 346, y: 332 }, 13), tag: "hand" });
    S.push({ name: "armUpR", shape: capsule({ x: 462, y: 214 }, { x: 492, y: 258 }, 12) });
    S.push({ name: "foreR", shape: capsule({ x: 492, y: 258 }, { x: 508, y: 314 }, 10) });
    S.push({ name: "handR", shape: circle({ x: 514, y: 332 }, 13), tag: "hand" });
    S.push({ name: "thighL", shape: capsule({ x: 418, y: 330 }, { x: 410, y: 404 }, 15) });
    S.push({ name: "shankL", shape: capsule({ x: 410, y: 404 }, { x: 404, y: 486 }, 12) });
    S.push({ name: "footL", shape: capsule({ x: 404, y: 486 }, { x: 376, y: 494 }, 9) });
    S.push({ name: "thighR", shape: capsule({ x: 442, y: 330 }, { x: 450, y: 404 }, 15) });
    S.push({ name: "shankR", shape: capsule({ x: 450, y: 404 }, { x: 456, y: 486 }, 12) });
    S.push({ name: "footR", shape: capsule({ x: 456, y: 486 }, { x: 484, y: 494 }, 9) });
    /* 面部特征精灵（CTA 中为独立 sprite：Face/Eyes/Brows/Mouth，此处作为 face 区域） */
    S.push({ name: "eyeL",  shape: circle({ x: 416, y: 142 }, 6), tag: "face" });
    S.push({ name: "eyeR",  shape: circle({ x: 444, y: 142 }, 6), tag: "face" });
    S.push({ name: "browL", shape: capsule({ x: 408, y: 128 }, { x: 424, y: 126 }, 3), tag: "face" });
    S.push({ name: "browR", shape: capsule({ x: 436, y: 126 }, { x: 452, y: 128 }, 3), tag: "face" });
    S.push({ name: "mouth", shape: capsule({ x: 419, y: 168 }, { x: 441, y: 168 }, 4), tag: "face" });
    S.push({ name: "nose",  shape: circle({ x: 430, y: 155 }, 3.5), tag: "face" });
    return S;
  }

  function shapeBBox(s) {
    const sh = s.shape;
    if (sh.type === "circle") return { x0: sh.c.x - sh.r, y0: sh.c.y - sh.r, x1: sh.c.x + sh.r, y1: sh.c.y + sh.r };
    if (sh.type === "capsule") return {
      x0: Math.min(sh.a.x, sh.b.x) - sh.r, y0: Math.min(sh.a.y, sh.b.y) - sh.r,
      x1: Math.max(sh.a.x, sh.b.x) + sh.r, y1: Math.max(sh.a.y, sh.b.y) + sh.r
    };
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of sh.pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    return { x0: x0, y0: y0, x1: x1, y1: y1 };
  }
  function computeBBox(shapes, pad) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const s of shapes) {
      const b = shapeBBox(s);
      x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0); x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1);
    }
    return { x: Math.floor(x0 - pad), y: Math.floor(y0 - pad), w: Math.ceil(x1 - x0 + pad * 2), h: Math.ceil(y1 - y0 + pad * 2) };
  }
  function taggedBBox(shapes, tag, pad) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const s of shapes) if (s.tag === tag) {
      const b = shapeBBox(s);
      x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0); x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1);
    }
    return { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
  }

  /* ---------- 掩膜：解析 contains 栅格化（MaskExpand = 膨胀） ---------- */
  function buildMask(shapes, bb, expand) {
    const w = bb.w, h = bb.h;
    const mask = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const py = bb.y + y + 0.5;
      for (let x = 0; x < w; x++) {
        const p = { x: bb.x + x + 0.5, y: py };
        for (let k = 0; k < shapes.length; k++) {
          const sh = shapes[k].shape;
          let hit;
          if (sh.type === "circle") hit = Math.hypot(p.x - sh.c.x, p.y - sh.c.y) <= sh.r + expand;
          else if (sh.type === "capsule") hit = M.distToSeg(p, sh.a, sh.b).d <= sh.r + expand;
          else hit = sh.contains(p) || sh.edgeDist(p) <= expand;
          if (hit) { mask[y * w + x] = 1; break; }
        }
      }
    }
    return mask;
  }
  function maskAt(mask, bb, x, y) {
    const xi = Math.round(x - bb.x), yi = Math.round(y - bb.y);
    if (xi < 0 || yi < 0 || xi >= bb.w || yi >= bb.h) return 0;
    return mask[yi * bb.w + xi];
  }
  function nearInside(mask, bb, x, y) {
    return maskAt(mask, bb, x, y) || maskAt(mask, bb, x + 1.5, y) || maskAt(mask, bb, x - 1.5, y) ||
           maskAt(mask, bb, x, y + 1.5) || maskAt(mask, bb, x, y - 1.5);
  }

  /* ---------- 边界过渡点（行扫 + 列扫，CurveErrorTolerance 控制密度） ---------- */
  function boundaryPoints(mask, bb, spacing, curveTol) {
    const pts = [];
    const w = bb.w, h = bb.h;
    const minGap = Math.max(2, spacing * (0.52 - curveTol * 0.16));
    for (let y = 0; y < h; y++) {
      let last = -1e9;
      for (let x = 0; x < w - 1; x++) {
        if (mask[y * w + x] !== mask[y * w + x + 1]) {
          if (x + 1 - last >= minGap) { pts.push({ x: bb.x + x + 1, y: bb.y + y + 0.5 }); last = x + 1; }
        }
      }
    }
    for (let x = 0; x < w; x++) {
      let last = -1e9;
      for (let y = 0; y < h - 1; y++) {
        if (mask[y * w + x] !== mask[(y + 1) * w + x]) {
          if (y + 1 - last >= minGap) { pts.push({ x: bb.x + x + 0.5, y: bb.y + y + 1 }); last = y + 1; }
        }
      }
    }
    return pts;
  }

  /* ---------- 内部抖动采样 + 手部加密（TriangulateEdge=4 → BoneHand 加密） ---------- */
  function interiorPoints(mask, bb, spacing, rand, regions) {
    const pts = [];
    const m = function (x, y) { return maskAt(mask, bb, x, y); };
    const sample = function (bx, by, s) {
      const jx = (rand() - 0.5) * s * 0.55, jy = (rand() - 0.5) * s * 0.55;
      const px = bx + jx, py = by + jy, o = s * 0.4;
      if (m(px, py) && m(px + o, py) && m(px - o, py) && m(px, py + o) && m(px, py - o)) pts.push({ x: px, y: py });
    };
    const step = Math.max(3, Math.round(spacing));
    for (let y = step; y < bb.h - 1; y += step)
      for (let x = step; x < bb.w - 1; x += step) sample(bb.x + x, bb.y + y, spacing);
    /* 区域加密：手部 f=0.55（TriangulateEdge=4），面部 f=0.6（FacialSmoothParams） */
    for (let r = 0; r < regions.length; r++) {
      const R = regions[r], s2 = spacing * R.f, st2 = Math.max(2, Math.round(s2));
      for (let y = R.y0 + st2; y < R.y1; y += st2)
        for (let x = R.x0 + st2; x < R.x1; x += st2) sample(x, y, s2);
    }
    return pts;
  }

  /* ---------- 完整自动三角化管线 ---------- */
  function triangulate(opts, partShapes) {
    const o = Object.assign(
      { spacing: 14, maskExpand: 14, areaMul: 3, angleParam: 50, curveTol: 0.7, densifyHand: true, densifyFace: true, seed: 20261103 },
      opts || {}
    );
    if (o.splitParts) return triangulateParts(o);
    const shapes = partShapes || buildCharacterShapes();
    const bb = computeBBox(shapes, 6);
    const mask = buildMask(shapes, bb, o.maskExpand);
    const rand = M.rng(o.seed);
    const bpts = boundaryPoints(mask, bb, o.spacing, o.curveTol);
    const regions = [];
    if (o.densifyHand && shapes.some(s => s.tag === "hand")) { const hb = taggedBBox(shapes, "hand", 8); regions.push({ x0: hb.x0, y0: hb.y0, x1: hb.x1, y1: hb.y1, f: 0.55 }); }
    if (o.densifyFace && shapes.some(s => s.tag === "face")) { const fb = taggedBBox(shapes, "face", 10); regions.push({ x0: fb.x0, y0: fb.y0, x1: fb.x1, y1: fb.y1, f: 0.6 }); }
    const ipts = interiorPoints(mask, bb, o.spacing, rand, regions);
    const pts = bpts.concat(ipts);

    const t0 = Date.now();
    const raw = M.delaunay(pts);
    const maxAng = 180 - o.angleParam;
    const maxArea = o.spacing * o.spacing * o.areaMul * 1.75;
    const tris = [];
    let maxSeen = 0, areaSum = 0;
    for (let k = 0; k < raw.length; k++) {
      const t = raw[k];
      const a = pts[t[0]], b = pts[t[1]], c = pts[t[2]];
      const area = Math.abs(M.triArea2(a, b, c)) / 2;
      if (area < 1e-4) continue;
      const cen = M.triCentroid(a, b, c);
      const inside = nearInside(mask, bb, cen.x, cen.y) &&
        nearInside(mask, bb, (a.x + b.x) / 2, (a.y + b.y) / 2) &&
        nearInside(mask, bb, (b.x + c.x) / 2, (b.y + c.y) / 2) &&
        nearInside(mask, bb, (c.x + a.x) / 2, (c.y + a.y) / 2);
      /* 三角形整体必须在掩膜内：质心 + 三边中点全过。旧的"三顶点都在掩膜内"
       * 保底分支永远为真（边界点在膨胀掩膜边界上），使 Delaunay 横跨空白区
       * 连接两个部件（手↔脚 128px、手↔大腿、双耳 16px 缝隙）的桥接细三角
       * 成片漏过过滤，形成扇形误连接。 */
      if (!inside) continue;
      const ma = M.triMaxAngle(a, b, c);
      if (ma > maxSeen) maxSeen = ma;
      if (ma > maxAng) continue;
      if (area > maxArea) continue;
      tris.push(t);
      areaSum += area;
    }
    const stats = {
      verts: pts.length, boundary: bpts.length, interior: ipts.length,
      tris: tris.length, raw: raw.length, ms: Date.now() - t0,
      maxAngle: Math.round(maxSeen), avgArea: areaSum / Math.max(1, tris.length), spacing: o.spacing
    };
    return { verts: pts, tris: tris, mask: mask, bb: bb, shapes: shapes, stats: stats, params: o };
  }

  /* Independent sprite topology prevents the expanded whole-body mask from
   * welding nearby hands, torso and legs together before they start moving.
   * S18 opts in; the original triangulation demonstrations keep their mesh. */
  function triangulateParts(opts) {
    const shapes = buildCharacterShapes();
    const bb = computeBBox(shapes, 6);
    const mesh = { verts: [], tris: [], vertexParts: [], shapes: shapes, bb: bb,
      mask: buildMask(shapes, bb, opts.maskExpand), params: opts };
    const stats = { verts: 0, tris: 0, boundary: 0, interior: 0, raw: 0, ms: 0,
      maxAngle: 0, avgArea: 0, spacing: opts.spacing };
    for (const shape of shapes) {
      const part = triangulate(Object.assign({}, opts, { splitParts: false }), [shape]);
      const offset = mesh.verts.length;
      for (const p of part.verts) { mesh.verts.push(p); mesh.vertexParts.push(shape.name); }
      for (const t of part.tris) mesh.tris.push(t.map(i => i + offset));
      for (const key of ["verts", "tris", "boundary", "interior", "raw", "ms"]) stats[key] += part.stats[key];
      stats.maxAngle = Math.max(stats.maxAngle, part.stats.maxAngle);
      stats.avgArea += part.stats.avgArea * part.stats.tris;
    }
    stats.avgArea /= Math.max(1, stats.tris);
    mesh.stats = stats;
    return mesh;
  }

  NS.mesh = {
    circle: circle, capsule: capsule, poly: poly,
    buildCharacterShapes: buildCharacterShapes, computeBBox: computeBBox, taggedBBox: taggedBBox,
    buildMask: buildMask, maskAt: maskAt, nearInside: nearInside,
    boundaryPoints: boundaryPoints, interiorPoints: interiorPoints, triangulate: triangulate
  };
})(window.CTA);
