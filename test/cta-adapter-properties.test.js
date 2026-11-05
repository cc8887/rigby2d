// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Animation, makeKey, sample } from '../src/core/animation.js';
import { EASE_IN, STEPPED } from '../src/core/curve.js';
import { Skeleton, makeBone, makeSlot } from '../src/core/model.js';
import { Pose } from '../src/core/pose.js';
import { createRuntime } from '../src/extensions/cta/runtime.js';
import { bakeBonePath, bakeMeshDeform, bakeMeshFFD, bakeMeshMorph, bindMeshToBones, reduceAnimationCurves } from '../src/extensions/cta/rigby-adapter.js';

const SEEDS = [0x51eed, 0xc0ffee, 0xabcdef01, 0x80000001];
function rng(seed) { let n = seed >>> 0; return () => ((n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 2 ** 32); }
const range = (r, a, b) => a + (b - a) * r();
const near = (a, b, label, epsilon = 1e-8) => assert.ok(Number.isFinite(a) && Math.abs(a - b) <= epsilon * Math.max(1, Math.abs(b)), `${label}: ${a} != ${b}`);
const pairNear = (a, b, label, epsilon) => { near(a[0], b[0], `${label}/x`, epsilon); near(a[1], b[1], `${label}/y`, epsilon); };

// Independent six-coefficient matrix arithmetic. Do not use Rigby's matrix,
// decomposition, inverse or sampling functions to compute the expected geometry.
function matrix(t) {
  const rad = Math.PI / 180, x = (t.rotation + t.shear_x) * rad, y = (t.rotation + 90 + t.shear_y) * rad;
  return [Math.cos(x) * t.scale_x, Math.sin(x) * t.scale_x, Math.cos(y) * t.scale_y, Math.sin(y) * t.scale_y, t.x, t.y];
}
function mul(a, b) { return [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]]; }
const apply = (m, p) => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
function worlds(sk, local = sk.bones.map(b => b.setup)) {
  const result = [];
  sk.bones.forEach((bone, i) => { result.push(bone.parent === null ? matrix(local[i]) : mul(result[bone.parent], matrix(local[i]))); });
  return result;
}
function setup(r, reflected = false) {
  return { x: range(r, -100, 100), y: range(r, -100, 100), rotation: range(r, -170, 170),
    scale_x: range(r, .35, 2.5) * (reflected ? -1 : 1), scale_y: range(r, .4, 2.7), shear_x: range(r, -15, 15), shear_y: range(r, -15, 15) };
}
function fixture(r, reflection) {
  const sk = new Skeleton(); sk.bones[0].setup = setup(r, reflection);
  sk.bones.push(makeBone('parent', 0, setup(r, !reflection), 40));
  sk.bones.push(makeBone('child', 1, setup(r, false), 30));
  sk.bones.push(makeBone('branch', 0, setup(r, reflection), 20));
  const attachment = { name: 'cloth', type: 'mesh', image: 'cloth', color: [1, 1, 1, 1],
    vertices: [-20, -10, 30, -10, 30, 25, -20, 25], uvs: [0, 1, 1, 1, 1, 0, 0, 0], triangles: [0, 1, 2, 0, 2, 3], hull: 4 };
  sk.slots.push(makeSlot('cloth', 1, attachment));
  return sk;
}
function actualVertices(sk, animation, time) {
  const p = new Pose(sk); if (animation) p.apply(sk, animation, time, 1); p.updateWorld(sk);
  return p.worldVertices(sk, 0, sk.slots[0].attachments[0]);
}
const pairs = flat => Array.from({ length: flat.length / 2 }, (_, i) => flat.slice(i * 2, i * 2 + 2));
function addKnownAnimation(sk) {
  const anim = new Animation('known transforms', 1);
  const deltas = sk.bones.map((_, i) => ({ rotate: 17 + i * 9, translate: [i * 4 - 3, 5 - i], scale: [1.2 + i * .1, .85 + i * .03], shear: [2 - i, -2 + i] }));
  deltas.forEach((delta, i) => {
    const t = anim.boneTimelineMut(i);
    t.rotate = [makeKey(0, 0), makeKey(1, delta.rotate)];
    t.translate = [makeKey(0, [0, 0]), makeKey(1, delta.translate)];
    t.scale = [makeKey(0, [1, 1]), makeKey(1, delta.scale)];
    t.shear = [makeKey(0, [0, 0]), makeKey(1, delta.shear)];
  });
  sk.animations.push(anim);
  const local = time => sk.bones.map((b, i) => ({ ...b.setup,
    x: b.setup.x + deltas[i].translate[0] * time, y: b.setup.y + deltas[i].translate[1] * time,
    rotation: b.setup.rotation + deltas[i].rotate * time,
    scale_x: b.setup.scale_x * (1 + (deltas[i].scale[0] - 1) * time), scale_y: b.setup.scale_y * (1 + (deltas[i].scale[1] - 1) * time),
    shear_x: b.setup.shear_x + deltas[i].shear[0] * time, shear_y: b.setup.shear_y + deltas[i].shear[1] * time,
  }));
  return { anim, local };
}

test('seeded binding and weighted deforms preserve world targets under real reflection, nonuniform scale and shear', () => {
  let cases = 0;
  for (const seed of SEEDS) {
    const r = rng(seed);
    for (let run = 0; run < 15; run++) {
      const label = `seed=${seed}, run=${run}`, sk = fixture(r, run % 2 === 0);
      const rest = pairs(sk.slots[0].attachments[0].vertices).map(v => apply(worlds(sk)[1], v));
      bindMeshToBones(sk, { slot: 0, bones: ['parent', 'child', 'branch'] });
      pairs(actualVertices(sk)).forEach((v, i) => pairNear(v, rest[i], `${label}/rest/${i}`));
      const { anim, local } = addKnownAnimation(sk), att = sk.slots[0].attachments[0], targets = new Map();
      bakeMeshDeform(sk, { animation: anim, slot: 0, times: [0, .17, .5, .83, 1], pins: [0], sample(time) {
        const m = worlds(sk, local(time));
        const target = att.weights.flatMap((weights, vertex) => {
          if (vertex === 0) return rest[0];
          const v = weights.reduce((sum, w) => { const p = apply(m[w.bone], [w.x, w.y]); return [sum[0] + w.weight * p[0], sum[1] + w.weight * p[1]]; }, [0, 0]);
          return [v[0] + 7 * Math.sin(time * Math.PI), v[1] - 4 * time];
        }); targets.set(time, target); return target;
      } });
      for (const [time, expected] of targets) actualVertices(sk, anim, time).forEach((v, i) => near(v, expected[i], `${label}/t=${time}/${i}`));
      const reopened = Skeleton.fromJson(sk.toJson());
      for (const [time, expected] of targets) actualVertices(reopened, reopened.animations[0], time).forEach((v, i) => near(v, expected[i], `${label}/saved/t=${time}/${i}`));
      cases++;
    }
  }
  assert.equal(cases, 60);
});

test('world path baking compensates a moving, reflected and sheared parent at every sample', () => {
  for (const seed of SEEDS) {
    const sk = fixture(rng(seed), true), { anim } = addKnownAnimation(sk);
    bakeBonePath(sk, { bone: 'child', animation: anim, path: [[-30, 20], [90, 100]], duration: 1, times: [0, .2, .55, .8, 1] });
    for (const time of [0, .2, .55, .8, 1]) {
      const p = new Pose(sk); p.apply(sk, anim, time, 1); p.updateWorld(sk);
      pairNear(p.world[2].apply([0, 0]), [-30 + 120 * time, 20 + 80 * time], `seed=${seed}/path/t=${time}`);
    }
  }
});

test('native FFD includes exact closed lattice edges and keeps pinned targets after reflection', () => {
  const sk = new Skeleton();
  sk.bones[0].setup.scale_x = -1;
  sk.slots.push(makeSlot('quad', 0, { name: 'mesh', type: 'mesh', image: 'quad', color: [1, 1, 1, 1], vertices: [0, 0, -10, 0, -10, 10, 0, 10], uvs: [0, 0, 1, 0, 1, 1, 0, 1], triangles: [0, 1, 2, 0, 2, 3], hull: 4 }));
  const { animation } = bakeMeshFFD(sk, { slot: 0, animation: 'closed edges', times: [0], lattice: { box: { x0: 0, y0: 0, x1: 10, y1: 10 }, cols: 1, rows: 1 }, displacements: [0, 0, 10, 0, 0, 10, 10, 10], pins: [0] });
  actualVertices(sk, animation, 0).forEach((v, i) => near(v, [0, 0, 20, 0, 20, 20, 0, 20][i], `closed edge ${i}`, 1e-12));
});

test('seeded key reduction bounds continuous component error, preserves endpoints, and is idempotent', () => {
  for (const seed of SEEDS) {
    const r = rng(seed), sk = new Skeleton(), animation = new Animation('curve', 4), keys = animation.boneTimelineMut(0).translate;
    let t = 0;
    for (let i = 0; i <= 100; i++) { keys.push(makeKey(t, [Math.sin(t * 2) + .02 * r(), Math.cos(t * 3) + .02 * r()])); t += range(r, .02, .06); }
    const original = structuredClone(keys), tolerance = .035;
    sk.animations.push(animation);
    reduceAnimationCurves(sk, { animation, tolerance });
    const reduced = animation.bones[0].translate;
    assert.deepEqual(reduced[0], original[0]); assert.deepEqual(reduced.at(-1), original.at(-1));
    assert.ok(reduced.length < original.length);
    // Independent linear interpolation, including dense samples between original keys.
    const linear = (list, time) => {
      const i = list.findIndex(k => k.time >= time);
      if (i <= 0) return list[i < 0 ? list.length - 1 : 0].value;
      const a = list[i - 1], b = list[i], u = (time - a.time) / (b.time - a.time);
      return a.value.map((v, j) => v + (b.value[j] - v) * u);
    };
    for (let i = 0; i <= 1000; i++) {
      const time = original.at(-1).time * i / 1000, a = linear(original, time), b = linear(reduced, time);
      for (let component = 0; component < 2; component++) assert.ok(Math.abs(a[component] - b[component]) <= tolerance + 1e-12, `seed=${seed}/t=${time}/component=${component}`);
    }
    const first = JSON.stringify(reduced);
    reduceAnimationCurves(sk, { animation, tolerance }); assert.equal(JSON.stringify(animation.bones[0].translate), first);
  }
});

test('key reduction leaves stepped and Bezier intervals mathematically unchanged', () => {
  const sk = new Skeleton(), animation = new Animation('mixed', 1);
  const keys = [makeKey(0, 0, EASE_IN), makeKey(.2, 2), makeKey(.4, 2, STEPPED), makeKey(.6, 4), makeKey(.8, 8), makeKey(1, 9)];
  animation.boneTimelineMut(0).rotate = keys; sk.animations.push(animation);
  const original = structuredClone(keys);
  reduceAnimationCurves(sk, { animation, tolerance: 1e6 });
  const reduced = animation.bones[0].rotate;
  for (const time of [0, .05, .1, .15, .19999, .4, .45, .55, .59999, .6]) near(sample(reduced, time), sample(original, time), `protected interval at ${time}`, 1e-12);
});

test('sampled sinusoidal morph has the analytic linear-interpolation error bound and converges with fps', t => {
  const maxima = [];
  for (const fps of [15, 30, 60, 120]) {
    const sk = new Skeleton();
    sk.slots.push(makeSlot('quad', 0, { name: 'quad', type: 'mesh', image: 'quad', color: [1, 1, 1, 1], vertices: [0, 0, 10, 0, 0, 10], uvs: [0, 0, 1, 0, 0, 1], triangles: [0, 1, 2], hull: 3 }));
    const { animation } = bakeMeshMorph(sk, { slot: 0, duration: 1, fps, animation: 'sinusoid', targets: [{ deltas: [10, 0, 10, 0, 10, 0], weight: t => Math.sin(2 * Math.PI * t) }] });
    let error = 0;
    for (let i = 0; i < 1000; i++) {
      const time = (i + .371) / 1000;
      error = Math.max(error, Math.abs(actualVertices(sk, animation, time)[0] - 10 * Math.sin(2 * Math.PI * time)));
    }
    // For linear interpolation: ||f-L||∞ <= h² max|f''| / 8.
    const bound = 10 * 4 * Math.PI ** 2 / (8 * fps ** 2);
    assert.ok(error <= bound + 1e-12, `fps=${fps}, error=${error}, analytic bound=${bound}`);
    maxima.push(error);
  }
  for (let i = 1; i < maxima.length; i++) assert.ok(maxima[i] < maxima[i - 1] * .27, `halving step should reduce interpolation error by approximately four: ${maxima}`);
  t.diagnostic(`Maximum world-coordinate interpolation error at 15/30/60/120 fps: ${maxima.map(n => n.toPrecision(5)).join(' / ')}`);
});

test('spring rejects finite inputs whose derived oscillator coefficients overflow or underflow, without changing state', () => {
  const { spring } = createRuntime();
  for (const parameters of [{ frequency: 1e-200 }, { frequency: 1e160 }, { mode: 0, exponentialHalfLife: 1e-320 }, { mode: 2, dampingRatio: 1e300 }]) {
    const chain = spring.createChain([10]), before = structuredClone(chain);
    assert.throws(() => spring.simulate(parameters, chain, .1), /representable numeric domain/);
    assert.deepEqual(chain, before);
  }
});
