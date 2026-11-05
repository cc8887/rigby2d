// SPDX-License-Identifier: MIT OR Apache-2.0
// Seeded geometric properties, checked against independent mathematical oracles.
// These cover both the imported CTA math and the native affine bridge it feeds.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Affine } from '../src/core/math.js';
import { createRuntime } from '../src/extensions/cta/runtime.js';

const { math: M, mesh: Mesh, skin: Skin } = createRuntime();
const SEEDS = [0x12345, 0xc0ffee, 0x5eed123, 0xdeadbeef];
// Deliberately independent of CTA.math.rng, so changing its implementation does
// not change the inputs to all the mathematical oracles at the same time.
function random(seed) {
  let state = seed >>> 0;
  return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 0x100000000; };
}
const between = (r, lo, hi) => lo + (hi - lo) * r();
const copy = point => ({ x: point.x, y: point.y });
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const orient = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
const close = (actual, expected, label, epsilon = 1e-8) => assert.ok(
  Number.isFinite(actual) && Math.abs(actual - expected) <= epsilon,
  `${label}: actual=${actual}, expected=${expected}, tolerance=${epsilon}`,
);
const pointClose = (a, b, label, epsilon = 1e-8) => {
  close(a.x, b.x, `${label}.x`, epsilon); close(a.y, b.y, `${label}.y`, epsilon);
};
function rotate(point, center, angle) {
  const x = point.x - center.x, y = point.y - center.y;
  return { x: center.x + x * Math.cos(angle) - y * Math.sin(angle),
    y: center.y + x * Math.sin(angle) + y * Math.cos(angle) };
}
function segmentDistance(p, a, b) {
  const x = b.x - a.x, y = b.y - a.y, squared = x * x + y * y;
  const t = squared === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * x + (p.y - a.y) * y) / squared));
  return Math.hypot(p.x - a.x - t * x, p.y - a.y - t * y);
}
function polygonContains(p, points) {
  let winding = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length], side = orient(a, b, p);
    if (a.y <= p.y && b.y > p.y && side > 0) winding++;
    if (a.y > p.y && b.y <= p.y && side < 0) winding--;
  }
  return winding !== 0;
}
function shapeContains(p, shape, expansion) {
  if (shape.type === 'circle') return distance(p, shape.c) <= shape.r + expansion;
  if (shape.type === 'capsule') return segmentDistance(p, shape.a, shape.b) <= shape.r + expansion;
  return polygonContains(p, shape.pts) || shape.pts.some((a, i) => segmentDistance(p, a, shape.pts[(i + 1) % shape.pts.length]) <= expansion);
}
function hull(points) {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const half = list => {
    const result = [];
    for (const p of list) {
      while (result.length > 1 && orient(result.at(-2), result.at(-1), p) <= 0) result.pop();
      result.push(p);
    }
    return result;
  };
  return [...half(sorted).slice(0, -1), ...half([...sorted].reverse()).slice(0, -1)];
}

for (const seed of SEEDS) {
  test(`geometry affine composition, pivot inverse and native general inverse; seed=${seed}`, () => {
    const r = random(seed);
    for (let iteration = 0; iteration < 75; iteration++) {
      const p = { x: between(r, -100, 100), y: between(r, -100, 100) };
      const pivot = { x: between(r, -20, 20), y: between(r, -20, 20) }, angle = between(r, -8, 8);
      const dx = between(r, -40, 40), dy = between(r, -40, 40), label = `seed=${seed}, iteration=${iteration}`;
      const rotation = M.affineRotAt(pivot.x, pivot.y, angle);
      const result = M.affineApply(M.affineMul(M.affineTranslate(dx, dy), rotation), p);
      const expected = rotate(p, pivot, angle); expected.x += dx; expected.y += dy;
      pointClose(result, expected, label);
      pointClose(M.affineApply(M.affineRotAt(pivot.x, pivot.y, -angle), M.affineApply(rotation, p)), p, `${label} rotation inverse`);
      const a = between(r, .5, 3), b = between(r, -.4, .4), c = between(r, -.4, .4), d = between(r, .5, 3);
      const native = new Affine(a, b, c, d, dx, dy), determinant = a * d - b * c;
      const inverse = native.inverse(), q = [p.x, p.y];
      // Solve the two simultaneous linear equations, without the library inverse.
      const oracle = [(d * (q[0] - dx) - c * (q[1] - dy)) / determinant,
        (-b * (q[0] - dx) + a * (q[1] - dy)) / determinant];
      const actual = inverse.apply(q);
      actual.forEach((value, i) => close(value, oracle[i], `${label} general inverse[${i}]`));
      const composite = native.mul(new Affine(Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 0, 0));
      const x = p.x * Math.cos(angle) - p.y * Math.sin(angle), y = p.x * Math.sin(angle) + p.y * Math.cos(angle);
      const expectedComposition = [a * x + c * y + dx, b * x + d * y + dy];
      composite.apply(q).forEach((value, i) => close(value, expectedComposition[i], `${label} native composition[${i}]`));
    }
  });
}

for (const seed of SEEDS) {
  test(`geometry Delaunay empty-circle determinant, Euler count and hull area; seed=${seed}`, () => {
    const r = random(seed), points = [];
    while (points.length < 27) {
      const candidate = { x: between(r, -10, 10), y: between(r, -10, 10) };
      if (points.some(p => distance(p, candidate) < .01)) continue;
      if (points.some((a, i) => points.slice(i + 1).some(b => Math.abs(orient(a, b, candidate)) < 1e-5))) continue;
      points.push(candidate);
    }
    const triangles = M.delaunay(points), convex = hull(points), unique = new Set(), used = new Set();
    assert.equal(triangles.length, 2 * points.length - 2 - convex.length, `seed=${seed}: triangulates the complete convex hull`);
    let area = 0;
    for (const triangle of triangles) {
      assert.equal(triangle.length, 3);
      assert.ok(triangle.every(i => Number.isInteger(i) && i >= 0 && i < points.length), `seed=${seed}: indices=${triangle}`);
      assert.equal(new Set(triangle).size, 3);
      const signature = [...triangle].sort((a, b) => a - b).join(',');
      assert.ok(!unique.has(signature), `seed=${seed}: duplicate=${signature}`); unique.add(signature);
      const [a, b, c] = triangle.map(i => points[i]), winding = orient(a, b, c);
      assert.ok(Math.abs(winding) > 1e-10, `seed=${seed}: degenerate=${signature}`);
      area += Math.abs(winding) / 2; triangle.forEach(i => used.add(i));
      points.forEach((p, index) => {
        if (triangle.includes(index)) return;
        // Translated 4x4 in-circle determinant; unlike the implementation this
        // computes neither circumcenter nor radius.
        const ax = a.x - p.x, ay = a.y - p.y, bx = b.x - p.x, by = b.y - p.y, cx = c.x - p.x, cy = c.y - p.y;
        const terms = [(ax * ax + ay * ay) * (bx * cy - by * cx),
          -(bx * bx + by * by) * (ax * cy - ay * cx), (cx * cx + cy * cy) * (ax * by - ay * bx)];
        const signed = Math.sign(winding) * terms.reduce((sum, term) => sum + term, 0);
        const tolerance = 1e-10 * Math.max(1, ...terms.map(Math.abs));
        assert.ok(signed <= tolerance, `seed=${seed}: triangle=${signature}, interior point=${index}, determinant=${signed}`);
      });
    }
    const hullArea = Math.abs(convex.reduce((sum, p, i) => sum + p.x * convex[(i + 1) % convex.length].y - p.y * convex[(i + 1) % convex.length].x, 0)) / 2;
    close(area, hullArea, `seed=${seed}: sum of triangles equals hull area`, 1e-7);
    assert.equal(used.size, points.length, `seed=${seed}: no input vertex omitted`);
  });
}

const MESH_CASES = [
  { seed: SEEDS[0], spacing: 14, maskExpand: 14, curveTol: .7, areaMul: 3, angleParam: 50, densifyHand: true, densifyFace: true },
  { seed: SEEDS[1], spacing: 24, maskExpand: 0, curveTol: .2, areaMul: 2, angleParam: 60, densifyHand: false, densifyFace: true },
  { seed: SEEDS[2], spacing: 20, maskExpand: 8, curveTol: 1, areaMul: 4, angleParam: 45, densifyHand: true, densifyFace: false },
];
for (const options of MESH_CASES) {
  test(`geometry character mesh triangle quality and analytic pixel mask; ${JSON.stringify(options)}`, () => {
    const mesh = Mesh.triangulate(options), r = random(options.seed), { bb } = mesh;
    assert.ok(mesh.tris.length > 100, `options=${JSON.stringify(options)}: exercise an actual mesh`);
    const analytic = (x, y) => mesh.shapes.some(({ shape }) => shapeContains({ x, y }, shape, options.maskExpand));
    for (let sample = 0; sample < 300; sample++) {
      const x = Math.floor(r() * bb.w), y = Math.floor(r() * bb.h);
      assert.equal(mesh.mask[y * bb.w + x], Number(analytic(bb.x + x + .5, bb.y + y + .5)), `seed=${options.seed}: mask pixel(${x},${y})`);
    }
    // The documented filter accepts a nearby mask centroid OR all three nearby
    // vertices. It does not promise constrained-Delaunay edges entirely in mask.
    const maskAt = (x, y) => {
      const i = Math.round(x - bb.x), j = Math.round(y - bb.y);
      return i >= 0 && i < bb.w && j >= 0 && j < bb.h && analytic(bb.x + i + .5, bb.y + j + .5);
    };
    const nearby = p => [[0, 0], [1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5]].some(([x, y]) => maskAt(p.x + x, p.y + y));
    let areaSum = 0;
    for (const triangle of mesh.tris) {
      assert.ok(triangle.every(i => Number.isInteger(i) && i >= 0 && i < mesh.verts.length));
      const [a, b, c] = triangle.map(i => mesh.verts[i]), area = Math.abs(orient(a, b, c)) / 2;
      assert.ok(area >= 1e-4 && area <= options.spacing ** 2 * options.areaMul * 1.75 + 1e-8, `seed=${options.seed}: triangle=${triangle}, area=${area}`);
      for (const [p, q, v] of [[a, b, c], [b, c, a], [c, a, b]]) {
        const x1 = q.x - p.x, y1 = q.y - p.y, x2 = v.x - p.x, y2 = v.y - p.y;
        const angle = Math.atan2(Math.abs(x1 * y2 - y1 * x2), x1 * x2 + y1 * y2) * 180 / Math.PI;
        assert.ok(angle <= 180 - options.angleParam + 1e-8, `seed=${options.seed}: triangle=${triangle}, angle=${angle}`);
      }
      const center = { x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3 };
      assert.ok(nearby(center) || [a, b, c].every(nearby), `seed=${options.seed}: mask classification triangle=${triangle}`);
      areaSum += area;
    }
    close(mesh.stats.avgArea, areaSum / mesh.tris.length, `seed=${options.seed}: accepted area statistic`, 1e-8);
  });
}

test('geometry independent binding weights, rest LBS and root translation across four seeds', () => {
  let dualInfluences = 0;
  for (const seed of SEEDS) {
    const r = random(seed), mesh = { verts: Array.from({ length: 55 }, () => ({ x: between(r, 200, 650), y: between(r, -50, 600) })), tris: [] };
    const radius = between(r, 4, 35), height = between(r, 100, 400), power = between(r, 1, 4);
    const binding = Skin.buildBinding(mesh, radius, height, power), label = `seed=${seed},radius=${radius},height=${height},power=${power}`;
    mesh.verts.forEach((point, vertex) => {
      const candidates = Skin.BONES.map((bone, index) => {
        const a = { x: bone.j[0], y: bone.j[1] }, b = { x: bone.t[0], y: bone.t[1] };
        const d = segmentDistance(point, a, b), reach = Math.max(radius * Skin.CHAR.height / height, distance(a, b) * .55);
        return { index, distance: d, weight: Math.max(0, 1 - d / reach) ** power };
      });
      const positive = candidates.filter(candidate => candidate.weight > 0).sort((a, b) => b.weight - a.weight).slice(0, 2);
      const expected = positive.length ? positive : [{ ...candidates.reduce((a, b) => a.distance <= b.distance ? a : b), weight: 1 }];
      const sum = expected.reduce((total, candidate) => total + candidate.weight, 0);
      if (expected.length === 2) dualInfluences++;
      let actualTotal = 0;
      for (let influence = 0; influence < 2; influence++) {
        const index = binding.infl[vertex * 2 + influence], weight = binding.wts[vertex * 2 + influence];
        assert.ok(weight >= 0 && weight <= 1, `${label}, vertex=${vertex}: normalized nonnegative weight`);
        if (expected[influence]) {
          assert.ok(Number.isInteger(index) && index >= 0 && index < candidates.length, `${label}: valid bone index`);
          // Shared joints can yield exact ties. Either tied bone is correct;
          // do not turn a particular stable-sort order into a solver contract.
          const metric = positive.length ? 'weight' : 'distance';
          close(candidates[index][metric], expected[influence][metric], `${label}, vertex=${vertex}: independently ranked influence=${influence}`, 1e-10);
          if (influence) assert.notEqual(index, binding.infl[vertex * 2], `${label}: distinct influences`);
        } else assert.equal(index, -1, `${label}: absent second influence`);
        close(weight, expected[influence] ? expected[influence].weight / sum : 0, `${label}, vertex=${vertex}: weight`, 4e-8);
        actualTotal += weight;
      }
      close(actualTotal, 1, `${label}, vertex=${vertex}: partition of unity`, 6e-8);
    });
    const output = mesh.verts.map(() => ({ x: 0, y: 0 }));
    Skin.lbs(mesh, binding, Skin.computeWorld({}, 0, 0), output);
    output.forEach((p, i) => pointClose(p, mesh.verts[i], `${label}: rest LBS vertex=${i}`, 1e-10));
    Skin.lbs(mesh, binding, Skin.computeWorld({}, 17, -23), output);
    output.forEach((p, i) => pointClose(p, { x: mesh.verts[i].x + 17, y: mesh.verts[i].y - 23 }, `${label}: root translation vertex=${i}`, 2e-6));
  }
  assert.ok(dualInfluences >= 10, `exercise genuine two-bone blends; actual=${dualInfluences}`);
});

test('geometry FK agrees with independently rotating each point through its ancestors and stays rigid', () => {
  for (const seed of SEEDS) {
    const r = random(seed), deltas = {}, springs = {}, root = { x: between(r, -30, 30), y: between(r, -30, 30) };
    Skin.BONES.forEach(bone => { deltas[bone.n] = between(r, -2, 2); springs[bone.n] = between(r, -.2, .2); });
    const fk = Skin.computeWorld(deltas, root.x, root.y, springs);
    for (const bone of Skin.BONES) {
      const oracle = rest => {
        let p = { x: rest[0], y: rest[1] }, ancestor = bone;
        while (ancestor) {
          p = rotate(p, { x: ancestor.j[0], y: ancestor.j[1] }, deltas[ancestor.n] + springs[ancestor.n]);
          ancestor = ancestor.p ? Skin.BONES.find(b => b.n === ancestor.p) : null;
        }
        return { x: p.x + root.x, y: p.y + root.y };
      };
      pointClose(fk.joints[bone.n], oracle(bone.j), `seed=${seed},bone=${bone.n}: joint`);
      pointClose(fk.tips[bone.n], oracle(bone.t), `seed=${seed},bone=${bone.n}: tip`);
      close(distance(fk.joints[bone.n], fk.tips[bone.n]), Math.hypot(bone.t[0] - bone.j[0], bone.t[1] - bone.j[1]), `seed=${seed},bone=${bone.n}: rigid rest length`);
    }
  }
});

test('geometry FFD constant displacement partitions unity including closed edges; outside points are untouched', () => {
  for (const seed of SEEDS) {
    const r = random(seed), box = { x0: -11, y0: -7, x1: 19, y1: 13 }, cols = 2 + Math.floor(r() * 4), rows = 2 + Math.floor(r() * 4);
    const lattice = Skin.buildLattice(box, cols, rows), shift = { x: between(r, -9, 9), y: between(r, -9, 9) };
    const points = [...lattice.pts.map(copy), ...Array.from({ length: 30 }, () => ({ x: between(r, box.x0, box.x1), y: between(r, box.y0, box.y1) })),
      { x: box.x0 - 1e-6, y: 0 }, { x: box.x1 + 1e-6, y: 0 }, { x: 0, y: box.y0 - 1e-6 }, { x: 0, y: box.y1 + 1e-6 }];
    const original = points.map(copy);
    Skin.applyFFD(points, lattice, lattice.pts.map(() => ({ ...shift })));
    points.forEach((p, i) => {
      const source = original[i], inside = source.x >= box.x0 && source.x <= box.x1 && source.y >= box.y0 && source.y <= box.y1;
      pointClose(p, { x: source.x + (inside ? shift.x : 0), y: source.y + (inside ? shift.y : 0) }, `seed=${seed},grid=${cols}x${rows},point=${i}`);
    });
  }
});

test('geometry FFD reproduces affine fields at all control points, interior grid edges and closed boundaries', () => {
  const lattice = Skin.buildLattice({ x0: 0, y0: 0, x1: 10, y1: 10 }, 2, 2);
  const points = [...lattice.pts.map(copy), { x: 10, y: 5 }, { x: 5, y: 10 }, { x: 10 - 1e-8, y: 3 }];
  const original = points.map(copy);
  const field = p => ({ x: p.x + .25 * p.y - 1, y: -.5 * p.x + 2 * p.y + 3 });
  Skin.applyFFD(points, lattice, lattice.pts.map(field));
  points.forEach((p, i) => {
    const expected = field(original[i]); expected.x += original[i].x; expected.y += original[i].y;
    pointClose(p, expected, `FFD closed-domain point=${JSON.stringify(original[i])}`, 1e-10);
  });
});

test('geometry FFD arbitrary piecewise bilinear values agree with independent four-corner area weights', () => {
  for (const seed of SEEDS) {
    const r = random(seed), cols = 3, rows = 4, box = { x0: -5, x1: 25, y0: -8, y1: 32 };
    const lattice = Skin.buildLattice(box, cols, rows), disp = lattice.pts.map(() => ({ x: between(r, -10, 10), y: between(r, -10, 10) }));
    for (let sample = 0; sample < 35; sample++) {
      const column = Math.floor(r() * cols), row = Math.floor(r() * rows), dx = 10, dy = 10;
      const point = { x: box.x0 + column * dx + between(r, .001, .999) * dx, y: box.y0 + row * dy + between(r, .001, .999) * dy };
      const x0 = box.x0 + column * dx, x1 = x0 + dx, y0 = box.y0 + row * dy, y1 = y0 + dy;
      const weights = [(x1 - point.x) * (y1 - point.y), (point.x - x0) * (y1 - point.y),
        (x1 - point.x) * (point.y - y0), (point.x - x0) * (point.y - y0)].map(area => area / (dx * dy));
      const offsets = [row * (cols + 1) + column, row * (cols + 1) + column + 1, (row + 1) * (cols + 1) + column, (row + 1) * (cols + 1) + column + 1];
      const expected = { x: point.x + offsets.reduce((sum, index, i) => sum + weights[i] * disp[index].x, 0),
        y: point.y + offsets.reduce((sum, index, i) => sum + weights[i] * disp[index].y, 0) };
      const actual = copy(point); Skin.applyFFD([actual], lattice, disp);
      pointClose(actual, expected, `seed=${seed},cell=${column},${row},sample=${sample}`);
    }
  }
});

test('geometry reachable two-bone IK matches circle intersections and preserves both link lengths', () => {
  for (const seed of SEEDS) {
    const r = random(seed);
    for (let sample = 0; sample < 60; sample++) {
      const shoulder = { x: between(r, -100, 100), y: between(r, -100, 100) };
      const l1 = between(r, 5, 100), l2 = between(r, 5, 100), angle = between(r, -Math.PI, Math.PI);
      const d = between(r, Math.abs(l1 - l2) + .01, l1 + l2 - .01), u = { x: Math.cos(angle), y: Math.sin(angle) };
      const target = { x: shoulder.x + d * u.x, y: shoulder.y + d * u.y };
      const result = Skin.solveTwoBoneIK(shoulder, target, l1, l2, between(r, -180, 180), false, false, r() < .5 ? -1 : 1);
      const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d), height = Math.sqrt(Math.max(0, l1 * l1 - along * along));
      const candidates = [-1, 1].map(sign => ({ x: shoulder.x + along * u.x - sign * height * u.y,
        y: shoulder.y + along * u.y + sign * height * u.x }));
      const label = `seed=${seed},sample=${sample},lengths=${l1},${l2},distance=${d}`;
      assert.ok(candidates.some(p => distance(p, result.E) < 1e-7), `${label}: elbow belongs to the two circle intersections`);
      pointClose(result.H, target, `${label}: reachable endpoint`, 1e-7);
      close(distance(shoulder, result.E), l1, `${label}: upper length`);
      close(distance(result.E, result.H), l2, `${label}: forearm length`);
      assert.equal(result.clamped, false, label); assert.equal(result.stretched, false, label);
    }
  }
});

test('geometry unreachable IK clamps to its annulus; stretch reaches target and coincident targets preserve lengths', () => {
  const shoulder = { x: 14, y: -9 };
  for (const [l1, l2] of [[30, 20], [20, 30], [25, 25]]) {
    for (const d of [0, 1, 200]) {
      const target = { x: shoulder.x + d, y: shoulder.y }, result = Skin.solveTwoBoneIK(shoulder, target, l1, l2, 0, false, false, 1);
      const label = `lengths=${l1},${l2},distance=${d}`;
      close(distance(shoulder, result.E), l1, `${label}: upper length`);
      close(distance(result.E, result.H), l2, `${label}: forearm length`);
      const radius = distance(shoulder, result.H);
      assert.ok(radius >= Math.abs(l1 - l2) - 1e-8 && radius <= l1 + l2 + 1e-8, `${label}: endpoint in reachable annulus`);
      if (d === 0) close(radius, Math.abs(l1 - l2), `${label}: coincident target reaches the nearest inner boundary`);
      if (d > l1 + l2) {
        assert.equal(result.clamped, true, label);
        assert.ok(radius >= l1 + l2 - .01, `${label}: outer clamp remains near full extension`);
        const stretched = Skin.solveTwoBoneIK(shoulder, target, l1, l2, 0, false, true, 1);
        pointClose(stretched.H, target, `${label}: stretch endpoint`);
        close(distance(shoulder, stretched.E), l1, `${label}: stretch does not change upper length`);
        close(distance(stretched.E, stretched.H), d - l1, `${label}: only forearm stretches`);
      }
    }
  }
});

test('geometry IK is scale-covariant for positive near-zero bones and does not clamp a reachable target', () => {
  for (const scale of [1e-7, 1e-5, .001, 1, 1000]) {
    const result = Skin.solveTwoBoneIK({ x: 0, y: 0 }, { x: 2 * scale, y: 0 }, scale, 2 * scale, 0, false, false, 1);
    // Circle intersection: x=(1²-2²+2²)/(2*2)=1/4,
    // y=sqrt(1-(1/4)²)=sqrt(15)/4, in units of the common scale.
    pointClose({ x: result.E.x / scale, y: result.E.y / scale }, { x: .25, y: Math.sqrt(15) / 4 }, `scale=${scale}: elbow`, 1e-8);
    pointClose({ x: result.H.x / scale, y: result.H.y / scale }, { x: 2, y: 0 }, `scale=${scale}: reachable endpoint`, 1e-8);
    assert.equal(result.clamped, false, `scale=${scale}: target is strictly within the reachable annulus`);
  }
});
