// SPDX-License-Identifier: MIT OR Apache-2.0
// Independent mathematical contracts for the reconstruction, not a claim about CTA's native
// undisclosed solver. Angles are radians, lengths/model positions are arbitrary consistent units,
// time is seconds, and frequency is Hz. Scalar +gravity acts along -Y; vector gravity uses its
// supplied Y-up components. Analytic cases explicitly disable gravity and animation blending.
// Simulation advances in complete 1/120 s ticks, retaining the fractional remainder; dt-splitting
// equivalence below assumes constant forcing. Absolute/relative roundoff tolerances are stated at
// each oracle. Fixed seeds make geometry and dt partitions reproducible. No DOM or snapshots.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRuntime } from '../src/extensions/cta/runtime.js';

const { spring, wave } = createRuntime();
const TAU = 2 * Math.PI;
const RAD = Math.PI / 180;
const near = (actual, expected, tolerance = 2e-11, label = '') => {
  assert.ok(Number.isFinite(actual), `${label}: non-finite result ${actual}`);
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${label}: expected ${expected}, got ${actual}, tolerance ${tolerance}`);
};
const pointNear = (actual, expected, tolerance = 2e-11, label = '') => {
  near(actual.x, expected.x, tolerance, `${label}.x`);
  near(actual.y, expected.y, tolerance, `${label}.y`);
};
const random = (seed) => () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 0x100000000;
};
const uncapped = { gravity: 0, blendCurve: 2, poseCurve: 0, lengthCurve: 0,
  damping: 50, maxAngleLimit: 180, minAngleLimit: 180 };

// Zero-initial-state solution of x'' + 2*decay*x' + omega^2*(x-target) = 0.
// The overdamped oracle uses cosh/sinh, independently of the implementation's root decomposition.
function stepResponse(target, omega, decay, time) {
  const discriminant = omega * omega - decay * decay;
  const envelope = Math.exp(-decay * time);
  if (Math.abs(discriminant) < 1e-10) return {
    position: target * (1 - (1 + omega * time) * Math.exp(-omega * time)),
    velocity: target * omega * omega * time * Math.exp(-omega * time),
  };
  if (discriminant > 0) {
    const wd = Math.sqrt(discriminant);
    return {
      position: target * (1 - envelope * (Math.cos(wd * time) + decay / wd * Math.sin(wd * time))),
      velocity: target * omega * omega / wd * envelope * Math.sin(wd * time),
    };
  }
  const wd = Math.sqrt(-discriminant);
  return {
    position: target * (1 - envelope * (Math.cosh(wd * time) + decay / wd * Math.sinh(wd * time))),
    velocity: target * omega * omega / wd * envelope * Math.sinh(wd * time),
  };
}

test('CTA dynamics oracle: exponential mode obeys its half-life, stiffness and instantaneous derivative', () => {
  for (const halfLife of [0.05, 0.2, 0.8]) for (const time of [0.05, 0.2, 0.75]) {
    const chain = spring.createChain([2, 3, 4]);
    chain.nodes.forEach((node) => { node.rotation = -0.25; node.velocity = 0.7; });
    spring.simulate({ ...uncapped, mode: 0, exponentialHalfLife: halfLife, poseCurve: 4, targetRotation: 0.4 }, chain, time);
    // Root One Tail Zero has stiffnesses 1, 1/2, 0 at the three bone centers.
    [1, 0.5, 0].forEach((stiffness, i) => {
      const expected = 0.4 + (-0.25 - 0.4) * 2 ** (-time * stiffness / halfLife);
      near(chain.nodes[i].rotation, expected, 2e-12, `halfLife=${halfLife}, time=${time}, bone=${i}`);
      near(chain.nodes[i].velocity, -Math.LN2 / halfLife * stiffness * (expected - 0.4), 2e-11, 'first-order derivative');
    });
  }
  assert.equal(spring.FIXED_STEP, 1 / 120, 'the tick contract is intentionally explicit');
});

test('CTA dynamics oracle: modes 1/2 match independent underdamped, critical and overdamped step responses', () => {
  const frequency = 1.25, omega = TAU * frequency, target = 0.35;
  const regimes = [0.3, 1, 2.5];
  for (const mode of [1, 2]) for (const ratio of regimes) for (const time of [0.05, 0.2, 0.75, 1.5]) {
    const chain = spring.createChain([2]);
    // For mode 1 choose halfLife so ln(2)/halfLife equals the desired decay.
    const parameters = { ...uncapped, mode, frequency, targetRotation: target,
      halfLife: Math.LN2 / (ratio * omega), dampingRatio: ratio };
    spring.simulate(parameters, chain, time);
    const expected = stepResponse(target, omega, ratio * omega, time);
    near(chain.nodes[0].rotation, expected.position, 3e-11, `mode=${mode}, ratio=${ratio}, t=${time}`);
    near(chain.nodes[0].velocity, expected.velocity, 3e-11, 'second-order velocity');
  }
});

test('CTA dynamics invariant: undamped oscillator conserves energy, damped oscillator dissipates it', () => {
  for (const dampingRatio of [0, 0.25, 1, 2]) {
    const frequency = 1.7, omega = TAU * frequency;
    const chain = spring.createChain([1]);
    chain.nodes[0].rotation = 0.2;
    chain.nodes[0].velocity = -0.3;
    const energy = () => (chain.nodes[0].velocity ** 2 + (omega * chain.nodes[0].rotation) ** 2) / 2;
    const initial = energy();
    let previous = initial;
    for (let frame = 0; frame < 180; frame++) {
      spring.simulate({ ...uncapped, mode: 2, frequency, dampingRatio, targetRotation: 0 }, chain, 1 / 60);
      const current = energy();
      if (dampingRatio === 0) near(current, initial, 3e-11, 'conserved mechanical energy');
      else assert.ok(current <= previous + 2e-12, `energy increased: ${current} > ${previous}`);
      previous = current;
    }
    if (dampingRatio > 0) assert.ok(previous < initial * 1e-4, 'the damped system must settle');
  }
});

function stateVector(chain) {
  return chain.nodes.flatMap((node) => [node.rotation, node.velocity, node.offset.x, node.offset.y,
    node.offsetVelocity.x, node.offsetVelocity.y, node.scale, node.scaleVelocity])
    .concat(chain.positions.flatMap((point) => [point.x, point.y]));
}

test('CTA dynamics invariant: fixed accumulator makes constant forcing independent of fps and seeded dt partitions', () => {
  const duration = 2 + 0.375 / 120;
  const rng = random(0x5eeda11);
  const partitions = [24, 30, 60, 144, 240].map((fps) => {
    const full = Math.floor(duration * fps);
    return [...Array(full).fill(1 / fps), duration - full / fps];
  });
  const irregular = [];
  let remaining = duration;
  while (remaining > 0) {
    const step = Math.min(remaining, (0.05 + rng() * 2) / 120);
    irregular.push(step);
    remaining -= step;
  }
  partitions.push(irregular);
  for (const mode of [0, 1, 2]) {
    const parameters = { ...uncapped, mode, translate: true, lengthStretchRatio: 100, lengthSquashRatio: 100,
      targetRotation: [0.15, -0.2, 0.1], targetOffset: { x: 0.2, y: -0.1 }, targetScale: 1.3,
      gravity: { x: 0.01, y: -0.02 }, poseCurve: 3, lengthCurve: 5, blendCurve: 6 };
    const single = spring.createChain([1, 2, 4]);
    spring.simulate(parameters, single, duration);
    assert.equal(single.steps, 240);
    near(single.time, 2, 1e-13);
    near(single.accumulator, 0.375 / 120, 1e-13);
    for (const partition of partitions) {
      const split = spring.createChain([1, 2, 4]);
      for (const dt of partition) spring.simulate(parameters, split, dt);
      assert.equal(split.steps, 240);
      near(split.accumulator, single.accumulator, 2e-12, 'accumulated fractional tick');
      stateVector(split).forEach((value, i) => near(value, stateVector(single)[i], 3e-11, `mode=${mode}, component=${i}`));
    }
  }
  const partial = spring.createChain([1]);
  const parameters = { ...uncapped, mode: 0, targetRotation: 0.5 };
  spring.simulate(parameters, partial, 1 / 240);
  assert.equal(partial.steps, 0);
  assert.equal(partial.nodes[0].rotation, 0);
  spring.simulate(parameters, partial, 1 / 240);
  assert.equal(partial.steps, 1);
  near(partial.nodes[0].rotation, 0.5 * (1 - 2 ** (-(1 / 120) / 0.02)), 2e-12);
});

const distribution = [
  () => 1, () => 0.5, () => 0, (u) => 1 - u / 2, (u) => 1 - u,
  (u) => (1 + u) / 2, (u) => u,
];

test('CTA dynamics oracle: seven chain distributions have exact endpoint/interior values and clamping', () => {
  const rng = random(0xc0ffee);
  for (let mode = 0; mode < 7; mode++) {
    for (const input of [-3, 0, 0.25, 0.5, 0.75, 1, 4, ...Array.from({ length: 32 }, () => rng())]) {
      near(spring.curveDist(input, mode), distribution[mode](Math.max(0, Math.min(1, input))), 1e-14);
    }
  }
  for (const mode of [-1, 7, 0.5, NaN, Infinity]) assert.throws(() => spring.curveDist(0.5, mode));
  for (const coordinate of [NaN, Infinity, -Infinity]) assert.throws(() => spring.curveDist(coordinate, 0));
});

test('CTA dynamics stability: all 12 presets x 3 modes x 7 curves honor angular/scale limits for 16 seconds', () => {
  const names = ['AngleLimit', 'Bounce', 'Default', 'Fast', 'GlobalStrength', 'Light', 'Separate', 'Slowly', 'Smooth', 'Squash', 'Stretch', 'Weight'];
  assert.deepEqual(Object.keys(spring.presets).sort(), names.slice().sort());
  for (const preset of names) for (const mode of [0, 1, 2]) for (let curve = 0; curve < 7; curve++) {
    const chain = spring.createChain([0.7, 1.3, 2.1]);
    const config = spring.presets[preset];
    const label = `${preset}, mode=${mode}, curve=${curve}`;
    for (let interval = 0; interval < 8; interval++) {
      const sign = interval < 4 ? 1 : -1;
      spring.simulate({ preset, mode, poseCurve: curve, lengthCurve: curve, blendCurve: 2,
        targetRotation: sign * 100, targetOffset: { x: sign * 3, y: -sign * 2 }, targetScale: sign * 20 }, chain, 2);
      chain.nodes.forEach((node, i) => {
        assert.ok(node.rotation >= -config.minAngleLimit * RAD - 1e-12 && node.rotation <= config.maxAngleLimit * RAD + 1e-12, `${label}: signed angle bounds`);
        assert.ok(node.scale >= Math.max(0, 1 - config.lengthSquashRatio / 100) - 1e-12 && node.scale <= 1 + config.lengthStretchRatio / 100 + 1e-12, `${label}: independent scale bounds`);
        if (!config.rotate) { assert.equal(node.rotation, 0); assert.equal(node.velocity, 0); }
        if (!config.translate) { assert.deepEqual(node.offset, { x: 0, y: 0 }); assert.equal(node.scale, 1); }
        // Positional reconstruction must retain the segment's scaled length after its explicit
        // translational offset is removed, including squash-to-zero and extreme angle clamps.
        const a = chain.positions[i], b = chain.positions[i + 1];
        near(Math.hypot(b.x - a.x - node.offset.x, b.y - a.y - node.offset.y), node.length * node.scale, 2e-11, `${label}: reconstructed length`);
        if (config.translate) assert.ok(Math.hypot(node.offset.x, node.offset.y) < 8, `${label}: bounded offset under bounded forcing`);
      });
    }
    assert.equal(chain.steps, 1920, label);
    if (config.rotate) chain.nodes.forEach((node, i) => {
      if (distribution[curve](i / 2) > 0) {
        near(node.rotation, -config.minAngleLimit * RAD, 2e-11, `${label}: eventually reaches negative angle cap`);
        assert.equal(node.velocity, 0, `${label}: angle clamp discards outward velocity`);
      }
    });
    if (config.translate) chain.nodes.forEach((node, i) => {
      if (distribution[curve](i / 2) > 0) {
        near(node.scale, Math.max(0, 1 - config.lengthSquashRatio / 100), 2e-11, `${label}: eventually reaches squash cap`);
        assert.equal(node.scaleVelocity, 0, `${label}: scale clamp discards outward velocity`);
      }
    });
  }
});

test('CTA dynamics oracle: scalar/vector gravity signs, inverse length scaling and horizontal torque', () => {
  const frequency = 2, omega = TAU * frequency, time = 0.5;
  for (const [gravity, restAngle, worldTorque] of [
    [9, 0, -9], [-9, 0, 9], [{ x: 0, y: 9 }, 0, 9],
    [{ x: 9, y: 0 }, Math.PI / 2, -9], [{ x: -9, y: 0 }, Math.PI / 2, 9],
  ]) for (const length of [1, 3]) {
    const chain = spring.createChain([length]);
    chain.nodes[0].restAngle = restAngle;
    spring.simulate({ ...uncapped, mode: 2, dampingRatio: 1, frequency, gravity, targetRotation: 0 }, chain, time);
    const target = worldTorque / (length * omega * omega);
    const expected = stepResponse(target, omega, omega, time);
    near(chain.nodes[0].rotation, expected.position, 2e-12, 'gravity angular deflection');
    near(chain.nodes[0].velocity, expected.velocity, 2e-12, 'gravity angular velocity');
    assert.equal(Math.sign(chain.nodes[0].rotation), Math.sign(worldTorque));
  }
});

test('CTA dynamics boundaries: invalid lengths, dt, modes and physical constants reject before state changes', () => {
  for (const lengths of [[], [0], [-1], [NaN], [Infinity], [1, 0]]) assert.throws(() => spring.createChain(lengths));
  const invalid = [
    [{}, -0.1], [{}, NaN], [{}, Infinity], [{ mode: -1 }, 0.1], [{ mode: 3 }, 0.1],
    [{ frequency: 0 }, 0.1], [{ frequency: NaN }, 0.1], [{ halfLife: 0 }, 0.1],
    [{ exponentialHalfLife: -1 }, 0.1], [{ dampingRatio: -1 }, 0.1],
    [{ gravity: { x: NaN, y: 0 } }, 0.1], [{ maxAngleLimit: -1 }, 0.1],
    [{ lengthStretchRatio: -1 }, 0.1], [{ preset: 'missing' }, 0.1],
    [{ poseCurve: 7 }, 0.1], [{ lengthCurve: 7 }, 0.1], [{ blendCurve: 7 }, 0.1],
  ];
  for (const [parameters, dt] of invalid) {
    const chain = spring.createChain([1]);
    const before = structuredClone(chain);
    assert.throws(() => spring.simulate(parameters, chain, dt));
    assert.deepEqual(chain, before, 'bad parameters must not advance or poison a chain');
  }
});

// These finite-forcing cases previously either became NaN or silently turned NaN into zero.
for (const [label, parameters] of [
  ['NaN rotation target', { targetRotation: NaN }],
  ['infinite rotation target', { targetRotation: Infinity }],
  ['non-finite target array', { targetRotation: [0, NaN] }],
  ['non-finite offset', { translate: true, targetOffset: { x: NaN, y: 0 } }],
  ['non-finite scale', { translate: true, targetScale: Infinity }],
  ['non-finite anchor', { anchor: { x: NaN, y: 0 } }],
]) test(`CTA dynamics boundaries: reject ${label} without poisoning state`, () => {
  const chain = spring.createChain([1, 2]);
  const before = structuredClone(chain);
  assert.throws(() => spring.simulate(parameters, chain, 0.1));
  assert.deepEqual(chain, before);
});

const families = ['SINE', 'QUAD', 'CUBIC', 'QUART', 'QUINT', 'EXPO', 'CIRC', 'BACK', 'ELASTIC', 'BOUNCE'];
const easeNames = ['TT_LINEAR', 'TT_STEP', 'TT_EASE_OUT', 'TT_EASE_IN', 'TT_EASE_OUT_IN', 'TT_EASE_IN_OUT',
  ...families.flatMap((family) => [`TT_EASE_IN_${family}`, `TT_EASE_OUT_${family}`, `TT_EASE_IN_OUT_${family}`])];

test('CTA wave oracle: 36 named easings have exact endpoints, clamping and independent family samples', () => {
  assert.equal(easeNames.length, 36);
  assert.deepEqual(wave.eases().map((entry) => entry.name), easeNames);
  for (const name of easeNames) {
    assert.equal(wave.ease(name, 0), 0, name);
    assert.equal(wave.ease(name, 1), 1, name);
    assert.equal(wave.ease(name, -5), 0, name);
    assert.equal(wave.ease(name, 5), 1, name);
  }
  for (const t of [0.125, 0.25, 0.5, 0.75, 0.875]) {
    near(wave.ease('TT_LINEAR', t), t, 1e-14);
    assert.equal(wave.ease('TT_STEP', t), 0);
    near(wave.ease('TT_EASE_IN', t), t ** 3, 1e-14);
    near(wave.ease('TT_EASE_OUT', t), 3 * t - 3 * t * t + t ** 3, 1e-14);
    for (const [family, power] of [['QUAD', 2], ['CUBIC', 3], ['QUART', 4], ['QUINT', 5]]) near(wave.ease(`TT_EASE_IN_${family}`, t), t ** power, 1e-14);
    near(wave.ease('TT_EASE_IN_SINE', t), 2 * Math.sin(Math.PI * t / 4) ** 2, 1e-14);
    near(wave.ease('TT_EASE_IN_CIRC', t), t * t / (1 + Math.sqrt(1 - t * t)), 1e-14);
  }
  near(wave.ease('TT_EASE_IN_EXPO', 0.5), 1 / (Math.sqrt(Math.E) + 1), 1e-14);
  near(wave.ease('TT_EASE_IN_BACK', 0.25), -1 / 32, 1e-14);
  near(wave.ease('TT_EASE_OUT_BACK', 0.75), 33 / 32, 1e-14);
  near(wave.ease('TT_EASE_IN_ELASTIC', 2 / 3), -4 / 9, 1e-14);
  near(wave.ease('TT_EASE_OUT_ELASTIC', 1 / 3), 13 / 9, 1e-14);
  for (const [time, expected] of [[4 / 11, 1], [6 / 11, 3 / 4], [8 / 11, 1], [9 / 11, 15 / 16], [10 / 11, 1], [21 / 22, 63 / 64]]) {
    near(wave.ease('TT_EASE_OUT_BOUNCE', time), expected, 1e-14, 'bounce contact/apex');
  }
});

test('CTA wave invariants: complement symmetry and monotonic families exclude back/elastic/bounce', () => {
  const rng = random(0x7ea51234);
  const samples = [0, 1, 0.5, ...Array.from({ length: 128 }, () => rng())];
  for (const family of families) for (const t of samples) {
    near(wave.ease(`TT_EASE_IN_${family}`, t) + wave.ease(`TT_EASE_OUT_${family}`, 1 - t), 1, 2e-14, `${family} in/out complement`);
    near(wave.ease(`TT_EASE_IN_OUT_${family}`, t) + wave.ease(`TT_EASE_IN_OUT_${family}`, 1 - t), 1, 2e-14, `${family} point symmetry`);
  }
  for (const name of ['TT_EASE_OUT_IN', 'TT_EASE_IN_OUT']) for (const t of samples) near(wave.ease(name, t) + wave.ease(name, 1 - t), 1, 2e-14, name);
  for (const name of easeNames.filter((name) => !/BACK|ELASTIC|BOUNCE/.test(name))) {
    let previous = 0;
    for (let i = 0; i <= 512; i++) {
      const value = wave.ease(name, i / 512);
      assert.ok(value >= previous - 1e-14 && value >= -1e-14 && value <= 1 + 1e-14, `${name}: expected nondecreasing unit-range progress`);
      previous = value;
    }
  }
  // Nonmonotonic behavior is part of these definitions, not an error to clamp away.
  assert.ok(wave.ease('TT_EASE_IN_BACK', 0.25) < 0);
  assert.ok(wave.ease('TT_EASE_OUT_ELASTIC', 1 / 3) > 1);
  assert.ok(wave.ease('TT_EASE_OUT_BOUNCE', 4 / 11) > wave.ease('TT_EASE_OUT_BOUNCE', 6 / 11));
  for (const boundary of [4 / 11, 8 / 11, 10 / 11]) near(wave.ease('TT_EASE_OUT_BOUNCE', boundary - 1e-9), wave.ease('TT_EASE_OUT_BOUNCE', boundary + 1e-9), 2e-8, 'bounce continuity');
});

test('CTA wave boundaries: invalid progress and unknown transition ids/names throw', () => {
  for (const progress of [NaN, Infinity, -Infinity, null, undefined, '0.5', {}, []]) assert.throws(() => wave.ease('TT_LINEAR', progress));
  for (const type of [-1, 36, 0.5, NaN, Infinity, 'TT_UNKNOWN', undefined, {}]) assert.throws(() => wave.ease(type, 0.5));
  near(wave.ease('0', 0.25), 0.25, 1e-14, 'numeric-string compatibility');
  assert.equal(wave.ease('1', 0.25), 0);
});

for (const [label, type] of [['null', null], ['false', false], ['true', true], ['empty string', ''], ['whitespace', '  '], ['array', []], ['numeric array', [1]]]) {
  test(`CTA wave boundaries: ${label} is not a transition name or id`, () => {
    assert.throws(() => wave.ease(type, 0.5));
  });
}

test('CTA wave oracle: default waveform is a periodic triangular wave, including negative phases', () => {
  const rng = random(0xab10);
  const triangle = (phase) => {
    const u = phase - Math.floor(phase);
    return u < 0.25 ? 4 * u : u < 0.75 ? 2 - 4 * u : 4 * u - 4;
  };
  for (const phase of [-10, -1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1, ...Array.from({ length: 200 }, () => (rng() - 0.5) * 100)]) {
    near(wave.waveform(phase).value, triangle(phase), 1e-12);
    near(wave.waveform(phase + 1).value, triangle(phase), 1e-12);
    near(wave.waveform(-phase).value, -triangle(phase), 1e-12);
  }
  for (const variant of ['semicircle', 'anticipate', 'overshoot', 'repeat']) {
    [0, 1, 0, -1, 0].forEach((level, quadrant) => near(wave.waveform(quadrant / 4, { variant }).value, level, 1e-14, `${variant} quadrant endpoint`));
  }
});

test('CTA path oracle: progress measures arc length, not point index, for seeded polylines and repeated vertices', () => {
  const rng = random(0x4a7c1e);
  for (let example = 0; example < 64; example++) {
    const points = [{ x: -3, y: 2 }];
    for (let i = 0; i < 8; i++) {
      const last = points.at(-1);
      points.push({ x: last.x + 0.1 + rng() * 10, y: last.y + (rng() - 0.5) * 15 });
      if (i % 2 === 0) points.push({ ...points.at(-1) });
    }
    const before = structuredClone(points);
    const lengths = points.slice(1).map((point, i) => Math.hypot(point.x - points[i].x, point.y - points[i].y));
    const total = lengths.reduce((sum, length) => sum + length, 0);
    let distance = 0;
    lengths.forEach((length, i) => {
      if (length) {
        pointNear(wave.samplePath(points, distance / total), points[i], 2e-10, 'original vertex at cumulative arc length');
        pointNear(wave.samplePath(points, (distance + length * 0.37) / total), {
          x: points[i].x + 0.37 * (points[i + 1].x - points[i].x),
          y: points[i].y + 0.37 * (points[i + 1].y - points[i].y),
        }, 2e-10, 'interior segment fraction');
      }
      distance += length;
    });
    pointNear(wave.samplePath(points, 1), points.at(-1));
    assert.deepEqual(points, before, 'path sampling does not edit source points');
  }
});

test('CTA path boundaries: closed paths, duplicates, one-point paths and both-end overshoot retain geometry', () => {
  const closed = [{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 4 }, { x: 0, y: 4 }, { x: 0, y: 0 }];
  pointNear(wave.samplePath(closed, 0.5), { x: 3, y: 4 });
  pointNear(wave.samplePath(closed, 1), { x: 0, y: 0 });
  pointNear(wave.pathDrive(null, { path: closed, t: -0.25, repeat: true, threshold: 0 }).position, { x: 0, y: 3.5 });
  pointNear(wave.pathDrive(null, { path: closed, t: 0.25, reverse: true, threshold: 0 }).position, { x: 0, y: 3.5 });
  const a = { x: -3, y: 2 }, b = { x: 0, y: 6 }, c = { x: 12, y: 6 };
  const repeated = [a, a, b, b, c, c, c]; // lengths 5+12, so extrapolation uses distance/17
  pointNear(wave.samplePath(repeated, -0.5), { x: -8.1, y: -4.8 });
  pointNear(wave.samplePath(repeated, 1.25), { x: 16.25, y: 6 });
  pointNear(wave.pathDrive(null, { path: repeated, t: 0.25, ease: 'TT_EASE_IN_BACK', threshold: 0 }).position,
    { x: -3 - 17 / 32 * 3 / 5, y: 2 - 17 / 32 * 4 / 5 });
  pointNear(wave.pathDrive(null, { path: repeated, t: 0.75, ease: 'TT_EASE_OUT_BACK', threshold: 0 }).position,
    { x: 12 + 17 / 32, y: 6 });
  assert.equal(wave.samplePath([], 0.5), null);
  for (const progress of [-2, 0, 0.5, 1, 3]) {
    pointNear(wave.samplePath([a], progress), a);
    pointNear(wave.samplePath([a, a, a], progress), a);
  }
});

for (const progress of [NaN, Infinity, -Infinity]) test(`CTA path boundaries: non-finite progress ${progress} is rejected`, () => {
  assert.throws(() => wave.samplePath([{ x: 0, y: 0 }, { x: 1, y: 0 }], progress));
});

// Independent Euclidean point-to-segment distance, deliberately not CTA.math.distToSeg.
function distanceToSegment(point, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  const projection = length2 ? ((point.x - a.x) * dx + (point.y - a.y) * dy) / length2 : 0;
  const fraction = Math.min(1, Math.max(0, projection));
  return Math.hypot(point.x - a.x - fraction * dx, point.y - a.y - fraction * dy);
}

test('CTA path property: simplification bounds every omitted point against its own retained span', () => {
  const rng = random(0xd09f00d);
  for (let example = 0; example < 16; example++) {
    const original = Array.from({ length: 161 }, (_, i) => ({ x: i * 0.7, y: 15 * Math.sin(i * 0.07) + (rng() - 0.5) * 0.5 }));
    const before = structuredClone(original);
    const xs = original.map((p) => p.x), ys = original.map((p) => p.y);
    const diagonal = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    let previousCount = Infinity;
    for (const threshold of [0, 0.003, 0.03, 0.15]) {
      const simplified = wave.simplifyPath(original, threshold);
      assert.deepEqual(simplified[0], original[0]);
      assert.deepEqual(simplified.at(-1), original.at(-1));
      assert.ok(simplified.length <= previousCount, 'raising the error threshold cannot add retained vertices');
      previousCount = simplified.length;
      const indices = simplified.map((point) => original.findIndex((p) => p.x === point.x && p.y === point.y));
      for (let span = 1; span < indices.length; span++) {
        assert.ok(indices[span] > indices[span - 1], 'output is an ordered subset of input, not fitted new geometry');
        for (let i = indices[span - 1]; i <= indices[span]; i++) {
          const error = distanceToSegment(original[i], simplified[span - 1], simplified[span]);
          assert.ok(error <= threshold * diagonal + 2e-10, `RDP error ${error} exceeds ${threshold * diagonal} in span ${span}`);
        }
      }
      const transformed = original.map((point) => ({ x: 37.5 * point.x - 230, y: 37.5 * point.y + 117 }));
      const scaled = wave.simplifyPath(transformed, threshold);
      assert.equal(scaled.length, simplified.length, 'relative threshold is invariant under translation/uniform scaling');
      scaled.forEach((point, i) => pointNear(point, { x: 37.5 * simplified[i].x - 230, y: 37.5 * simplified[i].y + 117 }, 2e-11));
    }
    assert.deepEqual(original, before);
  }
  assert.deepEqual(wave.simplifyPath([{ x: 1, y: 1 }, { x: 1, y: 1 }], 0.03), [{ x: 1, y: 1 }]);
  assert.equal(wave.simplifyPath(Array.from({ length: 101 }, (_, i) => ({ x: i, y: i * 2 + 1 })), 0).length, 2);
  for (const threshold of [-1, NaN, Infinity]) assert.throws(() => wave.simplifyPath([{ x: 0, y: 0 }], threshold));
  assert.throws(() => wave.simplifyPath([{ x: NaN, y: 0 }], 0.03));
});
