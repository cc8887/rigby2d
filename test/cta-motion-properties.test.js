// SPDX-License-Identifier: MIT OR Apache-2.0
// Mathematical regression contracts for the demo reconstruction. Window reduction,
// channel geometry, scalar *_t retargeting and spring/pin gating are demo policies,
// not assertions about CTA's undisclosed native engine or its physical units.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRuntime } from '../src/extensions/cta/runtime.js';

const CTA = createRuntime();
const SK = CTA.skin;
const RAD = Math.PI / 180;
const close = (actual, expected, epsilon = 1e-11, message = '') => assert.ok(Math.abs(actual - expected) <= epsilon, `${message}: ${actual} != ${expected}`);
const pointClose = (actual, expected, message = '') => { close(actual.x, expected.x, 1e-10, `${message}.x`); close(actual.y, expected.y, 1e-10, `${message}.y`); };
const copyPoints = (points) => points.map((point) => ({ ...point }));
function random(seed) {
  let state = seed >>> 0;
  return () => { state = (Math.imul(1664525, state) + 1013904223) >>> 0; return state / 4294967296; };
}

function reconstructionError(samples, indices) {
  // Piecewise barycentric interpolation, independent of the reducer's window scan.
  let maxError = 0;
  for (let segment = 1; segment < indices.length; segment++) {
    const first = indices[segment - 1], last = indices[segment], length = last - first;
    for (let frame = first; frame <= last; frame++) {
      const reconstructed = ((last - frame) * samples[first] + (frame - first) * samples[last]) / length;
      maxError = Math.max(maxError, Math.abs(samples[frame] - reconstructed));
    }
  }
  return maxError;
}

test('motion reduction: literal 30-frame window and rotate/translate/scale/FFD thresholds retain endpoints', () => {
  assert.equal(SK.MOTION_OPT.Interval, 30);
  assert.equal(SK.MOTION_OPT.Threshold1, 0.0003);
  assert.equal(SK.MOTION_OPT.Threshold2, 0.005);
  assert.equal(SK.MOTION_OPT.Threshold3, 0.0005);
  assert.equal(SK.MOTION_OPT.FFDThreshold, 0.1);
  for (const [channel, threshold] of [['rotate', 0.0003], ['translate', 0.005], ['scale', 0.0005], ['FFD', 0.1], ['unknown', 0.1]]) {
    assert.equal(SK.MOTION_OPT.channelThreshold(channel), threshold);
  }
  assert.deepEqual(SK.reduceKeys([], 0.1), { keys: [], maxDev: 0 });
  assert.deepEqual(SK.reduceKeys([7], 0.1), { keys: [0], maxDev: 0 });
  assert.deepEqual(SK.reduceKeys([7, -12], 0.1), { keys: [0, 1], maxDev: 0 });
  for (const slope of [-3, 0, 5]) {
    const samples = Array.from({ length: 91 }, (_, i) => 10 + slope * i);
    assert.deepEqual(SK.reduceKeys(samples, 0), { keys: [0, 90], maxDev: 0 }, 'cross-window merging collapses a perfect line');
  }
  const corner = Array.from({ length: 91 }, (_, i) => i <= 30 ? i : i <= 60 ? 30 + 2 * (i - 30) : 90 - (i - 60));
  assert.deepEqual(SK.reduceKeys(corner, 0), { keys: [0, 30, 60, 90], maxDev: 0 }, 'linear window endpoints retain genuine corners');
});

test('motion reduction: threshold is inclusive; exceeding it retains the whole 30-frame window', () => {
  for (const threshold of [0.0003, 0.005, 0.0005, 0.1]) {
    const exact = Array.from({ length: 31 }, (_, i) => i === 15 ? threshold : 0);
    const reduced = SK.reduceKeys(exact, threshold);
    assert.deepEqual(reduced.keys, [0, 30]);
    close(reduced.maxDev, threshold);
    const exceeded = exact.map((value) => value * 1.001);
    const retained = SK.reduceKeys(exceeded, threshold);
    assert.deepEqual(retained.keys, Array.from({ length: 31 }, (_, i) => i));
    assert.equal(retained.maxDev, 0);
  }
  const impulse = Array.from({ length: 61 }, (_, i) => i === 15 ? 1 : 0);
  const result = SK.reduceKeys(impulse, 0.01);
  // The current source's D01 guard retains the quiet-window endpoint too:
  // earlier failed windows have keys inside the candidate merge interval.
  assert.deepEqual(result.keys, [...Array.from({ length: 47 }, (_, i) => i), 60], 'failed windows keep their internal samples and guarded endpoint');
});

test('motion reduction: seeded curves reconstruct within the requested bound and report their actual maximum error', () => {
  const rand = random(0x10300003);
  for (let trial = 0; trial < 100; trial++) {
    const count = 3 + Math.floor(rand() * 150);
    const threshold = [0.0003, 0.005, 0.0005, 0.1][trial % 4];
    const samples = Array.from({ length: count }, (_, i) => {
      const smooth = Math.sin(i * 0.11 + trial) * threshold * 3;
      const noise = (rand() - 0.5) * threshold * 0.4;
      return smooth + noise + i * threshold * 0.01;
    });
    const before = samples.slice(), reduced = SK.reduceKeys(samples, threshold);
    assert.deepEqual(samples, before, 'reduction is read-only');
    assert.equal(reduced.keys[0], 0);
    assert.equal(reduced.keys.at(-1), count - 1);
    assert.ok(reduced.keys.every((index, i) => Number.isInteger(index) && (!i || index > reduced.keys[i - 1])));
    const error = reconstructionError(samples, reduced.keys);
    assert.ok(error <= threshold + 1e-12, `trial ${trial} exceeds the interpolation bound`);
    close(reduced.maxDev, error, 1e-12, 'reported residual');
  }
});

function expectedMotion(motion, bone, time) {
  let degrees = 0;
  if (motion === 'walk' || motion === 'run') {
    const fast = motion === 'run', scale = fast ? 1.75 : 1, phase = 2 * Math.PI * (fast ? 2.1 : 1.15) * time;
    const known = { thighL: scale * 26 * Math.sin(phase), thighR: scale * 26 * Math.sin(phase + Math.PI),
      shankL: scale * (10 + 22 * Math.sin(phase - 2.1)), footL: scale * 12 * Math.sin(phase - 2.8),
      foreL: -10 - scale * 8 * Math.sin(phase), spine: (fast ? 9 : 3.5) + 3 * Math.sin(phase), chest: fast ? 5 : 1.5 };
    degrees = known[bone] ?? 0;
  } else if (motion === 'raise') degrees = { armUpR: -130, foreR: -15, armUpL: 18, foreL: -30 }[bone] ?? 0;
  else if (motion === 'jump') {
    if (bone === 'thighL') {
      const knots = [[0, -8], [0.22, -52], [0.42, 18], [0.62, -6], [0.8, -30], [1, -8]];
      const phase = (time % 1.5) / 1.5;
      const right = knots.findIndex(([at], i) => i > 0 && at >= phase);
      const [ta, va] = knots[right - 1], [tb, vb] = knots[right];
      degrees = (va * (tb - phase) + vb * (phase - ta)) / (tb - ta);
    }
  } else {
    degrees = { chest: 2 * Math.sin(time * 0.9), spine: Math.sin(time * 0.9 + 0.3),
      armUpL: 2.5 * Math.sin(time * 0.9), armUpR: -2.5 * Math.sin(time * 0.9) }[bone] ?? 0;
    if (motion === 'wave' && bone === 'armUpR') degrees = -125 + 15 * Math.sin(time * 6);
    if (motion === 'wave' && bone === 'foreR') degrees = -25 + 20 * Math.sin(time * 6 + 0.7);
  }
  return degrees * RAD;
}

test('recordCurve: fixed 30 Hz samples are radians and match independent procedural motion formulas', () => {
  const selections = { idle: ['chest', 'spine', 'armUpL', 'hip', 'missing'], walk: ['thighL', 'thighR', 'shankL', 'footL', 'foreL', 'spine', 'chest', 'missing'],
    run: ['thighL', 'thighR', 'shankL', 'footL', 'foreL', 'spine', 'chest'], wave: ['armUpR', 'foreR', 'chest', 'spine'],
    raise: ['armUpR', 'foreR', 'armUpL', 'foreL', 'missing'], jump: ['thighL', 'missing'] };
  for (const [motion, bones] of Object.entries(selections)) {
    const curves = SK.recordCurve(motion, bones, 91);
    assert.deepEqual(Object.keys(curves), bones);
    for (const bone of bones) {
      assert.equal(curves[bone].length, 91);
      for (let frame = 0; frame < 91; frame++) close(curves[bone][frame], expectedMotion(motion, bone, frame / 30), 2e-13, `${motion}/${bone}/${frame}`);
    }
  }
  assert.deepEqual(SK.recordCurve('walk', ['hip'], 0), { hip: [] });
  assert.deepEqual(SK.recordCurve('walk', [], 30), {});
});

const HORIZONTAL = [1, 0.5, 0, -0.5, -1, -0.5, 0, 0.5];
function expectedAngle(degrees) {
  const positive = ((degrees % 360) + 360) % 360;
  return 1 - Math.min(positive, 360 - positive) / 90;
}

test('sprite angles: all 41 parts preserve literal H/V tables, periodic interpolation and quadrant boundaries', () => {
  const parts = Object.keys(SK.SPRITE_ANGLE_TABLE);
  assert.equal(parts.length, 41);
  const rand = random(0x11520041);
  const angles = [0, 45, 90, 135, 180, 225, 270, 315, 360, -360, -45, 359.999999, -0.000001, 90 - 1e-7, 90 + 1e-7];
  for (let i = 0; i < 60; i++) angles.push(rand() * 1440 - 720);
  for (const part of parts) {
    const literal = SK.SPRITE_ANGLE_TABLE[part];
    assert.deepEqual(literal.H, HORIZONTAL);
    assert.deepEqual(literal.V, Array(8).fill(1));
    assert.equal(literal.Bottom_H, 1); assert.equal(literal.Top_H, 1);
    assert.equal(literal.Bottom_V, 0); assert.equal(literal.Top_V, 0);
    for (const degrees of angles) {
      const result = SK.spriteAngleOffset(part, degrees);
      close(result.h, expectedAngle(degrees), 2e-14, `${part}/${degrees}`);
      assert.equal(result.v, 1);
      assert.equal(result.id, literal.id); assert.equal(result.name, literal.name);
      close(SK.spriteAngleOffset(part, degrees + 720).h, expectedAngle(degrees), 2e-14);
    }
  }
  assert.equal(SK.spriteAngleOffset('not-a-part', 30), null);
});

test('sprite chains: cumulative coefficients are independent powers, unknown parts are skipped, clamps remain asymmetric', () => {
  const chains = [ ['EarExtL3', 'EarExtL2', 'EarExtL1'], ['EarExtR3', 'EarExtR2', 'EarExtR1'],
    Array.from({ length: 9 }, (_, i) => `Tail${9 - i}`) ];
  for (const chain of chains) for (const angle of [0, 22.5, 45, 90, 135, 180, 225, 315, -45, 360]) {
    const withMissing = ['missing', ...chain.slice(0, 1), 'unknown', ...chain.slice(1)];
    const result = SK.extChainOffset(withMissing, angle);
    assert.equal(result.length, chain.length);
    result.forEach((entry, i) => {
      assert.equal(entry.part, chain[i]);
      close(entry.h, expectedAngle(angle) ** (i + 1));
      assert.equal(entry.v, 1);
    });
  }
  assert.deepEqual(SK.extChainOffset([], 40), []);
  assert.deepEqual(SK.extChainOffset(['missing'], 40), []);
  const local = createRuntime().skin;
  local.SPRITE_ANGLE_TABLE.Face.Bottom_H = 0.25;
  local.SPRITE_ANGLE_TABLE.Face.Top_H = 0.75;
  assert.equal(local.spriteAngleOffset('Face', 0).h, 0.75);
  assert.equal(local.spriteAngleOffset('Face', 180).h, -0.25);
  assert.equal(local.spriteAngleOffset('Face', 90).v, 1, 'zero V bounds mean no V clamp in the demo policy');
});

test('FreeBone: human/wing height bases and weighted template leg lengths follow independent ratio oracles', () => {
  assert.equal(SK.FREEBONE_CFG.HeightForScale, 200);
  assert.equal(SK.FREEBONE_CFG.Template_Wing_Scale, 300);
  assert.equal(SK.FREEBONE_CFG.BoneRadius, 12);
  assert.deepEqual(SK.FREEBONE_CFG.TemplateBaseType.map((template) => template.type), ['0000100001', '0000200001', '0000300001', '0000300002']);
  const rand = random(0x12000300);
  for (let i = 0; i < 100; i++) {
    const height = 25 + rand() * 1000;
    for (const wing of [false, true]) {
      const result = SK.freeBoneScale(height, wing), base = wing ? 300 : 200;
      assert.equal(result.base, base);
      close(result.scale, height / base);
      close(result.scale * base, height);
    }
  }
  for (const missing of [undefined, null, 0]) for (const wing of [false, true]) assert.deepEqual(SK.freeBoneScale(missing, wing), { scale: 1, base: wing ? 300 : 200 });
  const cfg = createRuntime().skin.FREEBONE_CFG;
  cfg.DefLegLength.push({ id: 700001, length: 40, weight: 1 }, { id: 700001, length: 100, weight: 3 });
  close(cfg.legLengthOf(700001), 85);
  assert.equal(cfg.legLengthOf('700001'), null, 'template IDs are numeric, not coerced strings');
  assert.equal(cfg.legLengthOf(999999), null);
});

test('retarget: only scalar *_t channels scale by destination/source leg length, preserving rotations and inputs', () => {
  const lengths = new Map([[100001, 70.546921], [200001, 74.872253]]);
  const input = { hip_t: 17, arm_t: -4, zero_t: 0, spine: 0.37, arm: -1.4, hip_tx: 22 };
  for (const [source, sourceLength] of lengths) for (const [destination, destinationLength] of lengths) {
    const before = { ...input }, result = SK.retargetMotion(input, source, destination);
    close(result.scale, destinationLength / sourceLength);
    for (const [channel, value] of Object.entries(input)) close(result.deltas[channel], channel.endsWith('_t') ? value * destinationLength / sourceLength : value);
    assert.deepEqual(input, before);
    const reversed = SK.retargetMotion(result.deltas, destination, source);
    for (const [channel, value] of Object.entries(input)) close(reversed.deltas[channel], value);
  }
  assert.deepEqual(SK.FREEBONE_CFG.IMotionTranslateScale, { 100001: 2, 200001: 5.8, 300001: 1, 300002: 1 });
  for (const [source, destination] of [[999, 100001], [100001, 999], [300001, 300002]]) {
    const result = SK.retargetMotion(input, source, destination);
    assert.equal(result.scale, 1);
    assert.equal(result.deltas, input, 'unknown leg lengths explicitly return the original channels unchanged');
  }
});

const VISEMES = [
  ['(None)', 0, 1, 0, 0, 0], ['Ah', 0.95, 1.12, 0, 0, 0], ['B_M_P', 0.02, 1, 0, 1, 0],
  ['Ch_J', 0.25, 0.82, 0.15, 0.05, 0.1], ['EE', 0.35, 1.35, 0, 0, 0.15], ['Er', 0.3, 0.95, 0.1, 0, 0.7],
  ['F_V', 0.08, 1.05, 0, 0.45, 0], ['Ih', 0.22, 1.18, 0, 0, 0.15], ['K_G', 0.45, 1.02, 0, 0, 0.5],
  ['N_NG', 0.15, 1.06, 0, 0, 0.55], ['Oh', 0.65, 0.62, 0.55, 0, 0.1], ['R', 0.4, 0.72, 0.4, 0, 0.2],
  ['S_Z', 0.12, 1.08, 0.05, 0.15, 0.1], ['T_L_D', 0.35, 1.04, 0, 0, 0.8], ['Th', 0.25, 1.1, 0, 0, 0.85], ['W_OO', 0.3, 0.5, 0.85, 0, 0.1],
];
const MOUTH_POINTS = [[430, 168], [424, 162], [436, 176], [442, 168], [445, 168], [450, 168], [430, 188],
  [430, 200], [453, 200], [430, 214], [430, 100], [430, 260], [380, 494]].map(([x, y]) => ({ x, y }));
const mouthMesh = { verts: MOUTH_POINTS, tris: [], shapes: [] };

function channelOracle(point, definition) {
  const [, jaw, width, pucker, closeAmount, tongue] = definition;
  const u = (point.x - 430) / 20, v = (point.y - 168) / 20, radius = Math.hypot(u, v);
  const out = { jaw: { x: 0, y: 0 }, lips: { x: 0, y: 0 }, tongue: { x: 0, y: 0 } };
  if (radius < 1) {
    const fall = 1 - radius;
    out.jaw.y = jaw * (v < 0 ? 3 : 5.4 + 12.6 * v) * fall;
    out.lips.x = 20 * u * ((width - 1) / 2 - pucker * 0.35) * fall;
    out.lips.y = -20 * v * (pucker * 0.18 + closeAmount * 0.55) * fall;
    if (v >= 0 && radius < 0.75) {
      out.tongue.x = 4 * u * tongue * (1 - radius / 0.75);
      out.tongue.y = -6 * tongue * (1 - radius / 0.75);
    }
  } else if (v > 1 && v < 2.3 && Math.abs(u) < 1.15) out.jaw.y = 9 * jaw * (2.3 - v) / 1.3 * (1 - Math.abs(u) / 1.15);
  return out;
}

test('visemes: all 16 named demonstration fields match independent mouth/chin geometry and strict domain boundaries', () => {
  const built = SK.buildVisemeMorphs(mouthMesh);
  assert.deepEqual(built.names, VISEMES.map(([name]) => name));
  for (const definition of VISEMES) {
    const [name, jaw, lipW, puck, closeAmount, tongue] = definition;
    assert.deepEqual(built.defs[name], { jaw, lipW, puck, close: closeAmount, tongue });
    MOUTH_POINTS.forEach((point, i) => {
      const oracle = channelOracle(point, definition);
      for (const channel of ['jaw', 'lips', 'tongue']) {
        const actual = built.morphs[name][channel][i];
        pointClose({ x: actual?.dx ?? 0, y: actual?.dy ?? 0 }, oracle[channel], `${name}/${i}/${channel}`);
      }
    });
  }
});

test('visemes: Jaw/Lips/Tongue strengths are independently linear, zero disables each channel and outer vertices stay untouched', () => {
  const built = SK.buildVisemeMorphs(mouthMesh), rand = random(0x08031600);
  for (let trial = 0; trial < 120; trial++) {
    const definition = VISEMES[trial % VISEMES.length], name = definition[0];
    const weight = rand() * 1.6, strengths = [rand() * 2, rand() * 2, rand() * 2];
    if (trial % 4 < 3) strengths[trial % 4] = 0;
    const output = copyPoints(MOUTH_POINTS);
    SK.applyVisemeMorph(output, built.morphs, name, weight, ...strengths);
    output.forEach((point, i) => {
      const oracle = channelOracle(MOUTH_POINTS[i], definition);
      const delta = ['jaw', 'lips', 'tongue'].reduce((sum, channel, channelIndex) => ({ x: sum.x + weight * strengths[channelIndex] * oracle[channel].x,
        y: sum.y + weight * strengths[channelIndex] * oracle[channel].y }), { x: 0, y: 0 });
      pointClose(point, { x: MOUTH_POINTS[i].x + delta.x, y: MOUTH_POINTS[i].y + delta.y }, `strength trial ${trial}/${i}`);
      if (i >= 8) assert.deepEqual(point, MOUTH_POINTS[i], 'vertices beyond the mouth/chin domain are never modified');
    });
  }
  for (const strengths of [[0, 0, 0], [-1, 0, -2]]) {
    const output = copyPoints(MOUTH_POINTS);
    SK.applyVisemeMorph(output, built.morphs, 'Th', 1, ...strengths);
    assert.deepEqual(output, MOUTH_POINTS);
  }
  for (const weight of [0, -1]) {
    const output = copyPoints(MOUTH_POINTS);
    SK.applyVisemeMorph(output, built.morphs, 'Th', weight, 1, 1, 1);
    assert.deepEqual(output, MOUTH_POINTS);
  }
});

test('visemes: two named fields blend by independent weighted displacement and missing names are no-ops', () => {
  const built = SK.buildVisemeMorphs(mouthMesh);
  for (const alpha of [0, 0.25, 0.6, 1]) {
    const output = copyPoints(MOUTH_POINTS);
    SK.applyVisemeMorph(output, built.morphs, 'Ah', alpha, null, undefined, null);
    SK.applyVisemeMorph(output, built.morphs, 'Th', 1 - alpha, 1, 1, 1);
    output.forEach((point, i) => {
      const a = channelOracle(MOUTH_POINTS[i], VISEMES[1]), b = channelOracle(MOUTH_POINTS[i], VISEMES[14]);
      const delta = ['jaw', 'lips', 'tongue'].reduce((sum, channel) => ({ x: sum.x + alpha * a[channel].x + (1 - alpha) * b[channel].x,
        y: sum.y + alpha * a[channel].y + (1 - alpha) * b[channel].y }), { x: 0, y: 0 });
      pointClose(point, { x: MOUTH_POINTS[i].x + delta.x, y: MOUTH_POINTS[i].y + delta.y });
    });
  }
  for (const name of [null, '', 'missing', '(None)']) {
    const output = copyPoints(MOUTH_POINTS);
    SK.applyVisemeMorph(output, built.morphs, name, 1, 1, 1, 1);
    assert.deepEqual(output, MOUTH_POINTS);
  }
  assert.deepEqual(mouthMesh.verts, MOUTH_POINTS, 'field construction and application leave bind geometry intact');
});

function pipeline(points, bindingFirst = false) {
  const pipe = new SK.Pipeline();
  if (bindingFirst) pipe.setBinding(12, 200, 2);
  pipe.setMesh({ verts: copyPoints(points), tris: [], shapes: [] });
  if (!bindingFirst) pipe.setBinding(12, 200, 2);
  return pipe;
}

test('pins: nearest vertex wins, exact radius is excluded, equal distances are stable and a second click releases', () => {
  const pipe = pipeline([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }]);
  assert.equal(pipe.togglePin(5, 0, 6), true);
  assert.deepEqual([...pipe.pins], [0], 'a tie selects the first source vertex');
  assert.equal(pipe.togglePin(5, 0, 6), true);
  assert.equal(pipe.pins.size, 0);
  assert.equal(pipe.togglePin(9, 0, 15), true);
  assert.deepEqual([...pipe.pins], [1], 'search continues after finding a vertex inside the radius');
  assert.equal(pipe.togglePin(10, 0), true);
  assert.equal(pipe.pins.size, 0);
  assert.equal(pipe.togglePin(0, 12, 12), false, 'distance == radius is outside the strict search');
  assert.equal(pipe.togglePin(100, 100, 1), false);
  assert.equal(pipe.pins.size, 0);
  assert.equal(pipe.togglePin(0, 11, 0), true, 'zero radius follows the original default-to-12 policy');
  assert.deepEqual([...pipe.pins], [0]);
});

test('Pipeline pins: pending binding resolves and world locks run after skinning, FFD, facial and angle effects', () => {
  const points = [{ x: 430, y: 250 }, { x: 416, y: 146 }, { x: 398, y: 42 }, { x: 346, y: 332 }, { x: 404, y: 486 }, { x: 100, y: 100 }];
  const pipe = pipeline(points, true);
  assert.ok(pipe.binding);
  close(pipe.binding.scale, 452 / 200);
  assert.equal(pipe.binding.infl.length, points.length * 2);
  for (const vertex of [0, 1, 2, 3]) pipe.togglePin(points[vertex].x, points[vertex].y, 0.1);
  pipe.pins.add(9999); // A stale index is deliberately ignored by the source pipeline.
  const options = { motion: 'wave', useLBS: true, useFFD: true, ffdAmp: 1.2, ffdRate: 3,
    useMorph: true, smile: 0.8, blink: 1, useViseme: true, viseme: 'Th', visemeW: 0.7,
    useAngle: true, headTurn: 40, parallax: 0.8, useSpriteAngle: true,
    useSpring: true, springK: 14, springC: 5, dt: 1 / 30 };
  for (const time of [0, 0.2, 0.7]) {
    const result = pipe.deform(time, options);
    for (const vertex of [0, 1, 2, 3]) assert.deepEqual(result.verts[vertex], points[vertex], 'pinned positions are the original world coordinates after all effects');
  }
  assert.deepEqual(pipe.mesh.verts, points);
  pipe.togglePin(points[3].x, points[3].y, 0.1);
  const released = pipe.deform(0.7, options).verts[3];
  assert.ok(Math.hypot(released.x - points[3].x, released.y - points[3].y) > 0.1, 'released vertices resume their animated motion');
});

test('Pipeline pin gate: Morph-only bypasses pins; enabling even zero-amplitude FFD restores the world lock', () => {
  const source = { x: 416, y: 146 }, pipe = pipeline([source]);
  pipe.togglePin(source.x, source.y, 1);
  const options = { motion: 'idle', useLBS: false, useFFD: false, useMorph: true, smile: 0, blink: 1 };
  const morphOnly = pipe.deform(0.3, options).verts[0];
  close(morphOnly.x, 416);
  close(morphOnly.y, 146 - 3 * (1 - 4 / 11), 1e-12, 'independent blink radial falloff');
  const locked = pipe.deform(0.3, { ...options, useFFD: true, ffdAmp: 0, ffdRate: 3 }).verts[0];
  assert.deepEqual(locked, source);
});
