// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Animation, makeKey, sample } from '../src/core/animation.js';
import { STEPPED } from '../src/core/curve.js';
import { readSkeletonJson, writeSkeletonJson } from '../src/core/interop.js';
import { transform } from '../src/core/math.js';
import { Skeleton, makeAttachment, makeBone, makeSlot } from '../src/core/model.js';
import { Pose } from '../src/core/pose.js';
import { drawSkeletonGeometry, imageLookup } from '../src/core/draw.js';
import { createRuntime } from '../src/extensions/cta/runtime.js';
import { addLayerMask, bakeBonePath, bakeLayerOrder, bakeMeshDeform, bakeMeshFFD, bakeMeshMorph, bakeSpringRotation, bakeViewAttachments, bindMeshToBones, reduceAnimationCurves, setLayerOrder } from '../src/extensions/cta/rigby-adapter.js';

function rig() {
  const sk = new Skeleton();
  // Deliberately unrelated to the CTA demo's names and rest frames.
  const first = sk.addBone(makeBone('ribbon-a', 0, transform(30, -20, 37), 50));
  sk.addBone(makeBone('ribbon-b', first, transform(50, 0, -22), 50));
  sk.slots.push(makeSlot('ribbon', first, {
    name: 'cloth', type: 'mesh', image: 'cloth', color: [1, 1, 1, 1],
    vertices: [0, -10, 100, -10, 100, 10, 0, 10], uvs: [0, 1, 1, 1, 1, 0, 0, 0], triangles: [0, 1, 2, 0, 2, 3], hull: 4,
  }));
  sk.extra['example:unknown'] = { untouched: ['preserve', 1] };
  return sk;
}

const close = (actual, expected, tolerance = 1e-7) => {
  assert.equal(actual.length, expected.length);
  actual.forEach((n, i) => assert.ok(Math.abs(n - expected[i]) < tolerance, `${i}: ${n} != ${expected[i]}`));
};
const evaluated = (sk, animation, time) => {
  const pose = new Pose(sk);
  pose.apply(sk, animation, time, 1);
  pose.updateWorld(sk);
  return pose;
};
const vertices = (sk, pose = new Pose(sk)) => pose.worldVertices(sk, 0, sk.slots[0].attachments[0]);
const roundtrip = (sk) => readSkeletonJson(writeSkeletonJson(sk, { version: '4.3' }).json).skeleton;

test('CTA binding preserves arbitrary rig geometry and serializes ordinary weighted meshes', () => {
  const sk = rig();
  const before = vertices(sk);
  const report = bindMeshToBones(sk, { slot: 'ribbon', attachment: 'cloth', bones: ['ribbon-a', 'ribbon-b'] });
  assert.equal(report.vertices, 4);
  for (const weights of sk.slots[0].attachments[0].weights) {
    assert.ok(weights.length <= 2);
    assert.ok(Math.abs(weights.reduce((sum, w) => sum + w.weight, 0) - 1) < 1e-12);
  }
  close(vertices(sk), before);
  close(vertices(roundtrip(sk)), before, 1e-3);
  assert.deepEqual(roundtrip(sk).extra['example:unknown'], sk.extra['example:unknown']);
  const snapshot = sk.toSnapshot();
  assert.throws(() => bindMeshToBones(sk, { slot: 'ribbon', bones: ['missing'] }), /Unknown bone/);
  assert.equal(sk.toSnapshot(), snapshot);
});

test('CTA weighted FFD converts per influence and pins world vertices while bones rotate', () => {
  const sk = rig();
  bindMeshToBones(sk, { slot: 0, bones: [1, 2] });
  const rest = vertices(sk);
  const animation = new Animation('existing', 1);
  animation.boneTimelineMut(1).rotate = [makeKey(0, 0), makeKey(1, 60)];
  animation.boneTimelineMut(2).rotate = [makeKey(0, 0), makeKey(1, -50)];
  sk.animations.push(animation);
  const targets = new Map();
  const report = bakeMeshDeform(sk, { animation, slot: 0, times: [0, 0.5, 1], pins: [0], sample: (time, context) => {
    const out = context.vertices.map((v, i) => v + (i % 2 ? 7 * time : -3 * time));
    out.splice(0, 2, ...rest.slice(0, 2));
    targets.set(time, out);
    return out;
  } });
  assert.equal(report.keys, 3);
  const influenceCount = sk.slots[0].attachments[0].weights.reduce((n, ws) => n + ws.length, 0);
  assert.equal(animation.deform[0].keys[0].value.vertices.length, influenceCount * 2);
  for (const [time, expected] of targets) close(vertices(sk, evaluated(sk, animation, time)), expected);
  const restored = roundtrip(sk);
  for (const [time, expected] of targets) close(vertices(restored, evaluated(restored, restored.animation('existing'), time)), expected, 1e-3);
  assert.equal(sk.validate(), null);
  assert.throws(() => bindMeshToBones(sk, { slot: 0, bones: [1, 2] }), /deform timelines/);
});

test('CTA unweighted morph/FFD are generic world-space bakes and preserve pins', () => {
  const sk = rig();
  const rest = vertices(sk);
  const morph = bakeMeshMorph(sk, { animation: 'face', slot: 0, times: [0, 1], pins: [{ vertex: 0, position: rest.slice(0, 2) }], targets: [
    { deltas: [5, -2, 5, -2, 5, -2, 5, -2], weight: (time) => time },
  ] });
  const result = vertices(sk, evaluated(sk, morph.animation, 1));
  close(result.slice(0, 2), rest.slice(0, 2));
  close(result.slice(2), rest.slice(2).map((n, i) => n + (i % 2 ? -2 : 5)));
  const x = rest.filter((_, i) => i % 2 === 0), y = rest.filter((_, i) => i % 2);
  const ffd = bakeMeshFFD(sk, { animation: 'face', slot: 0, times: [0, 1], lattice: { cols: 1, rows: 1, box: { x0: Math.min(...x) - 1, x1: Math.max(...x) + 1, y0: Math.min(...y) - 1, y1: Math.max(...y) + 1 } },
    displacements: (time) => [[2 * time, 3 * time], [2 * time, 3 * time], [2 * time, 3 * time], [2 * time, 3 * time]],
  });
  assert.equal(ffd.name, 'face2');
  close(vertices(sk, evaluated(sk, ffd.animation, 1)), rest.map((n, i) => n + (i % 2 ? 3 : 2)));
  const before = sk.toSnapshot();
  assert.throws(() => bakeMeshDeform(sk, { slot: 0, times: [0, 1], sample: () => [NaN, 0] }), /finite/);
  assert.throws(() => bakeMeshDeform(sk, { slot: 0, times: [1, 0], sample: () => rest }), /strictly increasing/);
  assert.throws(() => bakeMeshDeform(sk, { slot: 0, times: [0], pins: [99], sample: () => rest }), /pin/);
  assert.equal(sk.toSnapshot(), before);
});

test('CTA all 36 easing paths produce native world positions under transformed parents', () => {
  const sk = rig();
  const parentAnimation = new Animation('moving-parent', 1);
  parentAnimation.boneTimelineMut(1).rotate = [makeKey(0, -10), makeKey(1, 80)];
  sk.animations.push(parentAnimation);
  const wave = createRuntime().wave;
  const path = [[100, -50], [200, 75], [250, 100]];
  for (const easing of wave.eases()) {
    // Pass a clip instance to retain its unrelated parent keys while authoring the child.
    const animation = new Animation(`path-${easing.id}`, 1);
    animation.boneTimelineMut(1).rotate = parentAnimation.boneTimeline(1).rotate.slice();
    const report = bakeBonePath(sk, { animation, bone: 'ribbon-b', path, easing: easing.id, duration: 1, fps: 4 });
    assert.equal(report.keys, 5);
    for (const time of [0, 0.25, 0.5, 0.75, 1]) {
      const expected = wave.samplePath(path.map(([x, y]) => ({ x, y })), wave.ease(easing.id, time));
      const pose = evaluated(sk, animation, time);
      close(pose.world[2].apply([0, 0]), [expected.x, expected.y]);
    }
  }
  const back = roundtrip(sk);
  close(evaluated(back, back.animation('path-0'), 1).world[2].apply([0, 0]), [250, 100], 1e-3);
});

test('CTA spring bakes all three modes and translation/scale presets deterministically', () => {
  for (const mode of [0, 1, 2]) {
    const sk = rig();
    const options = { bone: 'ribbon-a', animation: 'spring', mode, target: 25, duration: 0.5, fps: 20 };
    const a = bakeSpringRotation(sk, options);
    const b = bakeSpringRotation(sk, options);
    assert.deepEqual(a.animation.boneTimeline(1).rotate, b.animation.boneTimeline(1).rotate);
    assert.ok(a.animation.boneTimeline(1).rotate.at(-1).value > 0);
    const back = roundtrip(sk);
    close([evaluated(sk, a.animation, 0.5).local[1].rotation], [evaluated(back, back.animation(a.name), 0.5).local[1].rotation], 1e-3);
  }
  const sk = rig();
  const stretch = bakeSpringRotation(sk, { bone: 1, preset: 'Stretch', duration: 0.5, fps: 20, parameters: { targetScale: 2, targetOffset: { x: 5, y: 0 } } });
  assert.deepEqual(stretch.channels, ['rotate', 'translate', 'scale']);
  assert.ok(stretch.animation.boneTimeline(1).scale.at(-1).value[0] > 1);
  assert.ok(stretch.animation.boneTimeline(1).translate.at(-1).value.some((v) => Math.abs(v) > 0));
  const explicit = bakeSpringRotation(sk, { bone: 1, frames: [{ time: 0, value: -20 }, { time: 1, value: 25 }] });
  assert.equal(evaluated(sk, explicit.animation, 1).local[1].rotation, sk.bones[1].setup.rotation + 25);
  assert.throws(() => bakeSpringRotation(sk, { bone: 1, mode: 3 }), /mode/);
});

test('CTA curve reduction bounds linear error and retains nonlinear/stepped intervals', () => {
  const sk = rig();
  const animation = new Animation('curves', 1);
  const timeline = animation.boneTimelineMut(1);
  timeline.rotate = Array.from({ length: 101 }, (_, i) => makeKey(i / 100, i / 2));
  timeline.translate = [makeKey(0, [0, 0], { bezier: [0.42, 0, 0.58, 1] }), makeKey(0.25, [10, 5]), makeKey(0.5, [15, 6], STEPPED), makeKey(1, [20, 7])];
  const nonlinear = cloneForTest(timeline.translate);
  animation.deform.push({ slot: 0, attachment: 'cloth', skin: null, keys: [makeKey(0, { offset: 0, vertices: [0, 0] }), makeKey(0.5, { offset: 2, vertices: [0, 0] }), makeKey(1, { offset: 0, vertices: [0, 0] })] });
  sk.animations.push(animation);
  const original = timeline.rotate.slice();
  const report = reduceAnimationCurves(sk, { animation: 'curves', tolerance: 1e-7 });
  assert.equal(timeline.rotate.length, 2);
  assert.equal(animation.deform[0].keys.length, 2);
  assert.deepEqual(timeline.translate, nonlinear);
  assert.ok(report.removed > 90);
  for (let i = 0; i <= 100; i++) close([sample(timeline.rotate, i / 100)], [sample(original, i / 100)]);
  assert.throws(() => reduceAnimationCurves(sk, { animation, tolerance: -1 }), /nonnegative/);
});

function cloneForTest(v) { return JSON.parse(JSON.stringify(v)); }

test('CTA explicit view mappings author native swaps and reject incomplete asset references', () => {
  const sk = rig();
  sk.slots[0].attachments.push({ ...sk.slots[0].attachments[0], name: 'side', image: 'side' });
  const views = { front: { ribbon: 'cloth' }, side: { ribbon: 'side' }, hidden: { ribbon: null } };
  const report = bakeViewAttachments(sk, { views, animation: 'turn', frames: [{ time: 0, view: 'front' }, { time: 0.5, view: 'side' }, { time: 1, view: 'hidden' }] });
  assert.equal(evaluated(sk, report.animation, 0.49).attachment[0], 'cloth');
  assert.equal(evaluated(sk, report.animation, 0.5).attachment[0], 'side');
  assert.equal(evaluated(sk, report.animation, 1).attachment[0], null);
  const back = roundtrip(sk);
  assert.equal(evaluated(back, back.animation('turn'), 0.5).attachment[0], 'side');
  const before = sk.toSnapshot();
  assert.throws(() => bakeViewAttachments(sk, { views: { side: { ribbon: 'missing' } }, frames: [{ time: 0, view: 'side' }] }), /Unknown attachment/);
  assert.equal(sk.toSnapshot(), before);
});

test('CTA layer order remaps native references and masks render through native clipping', () => {
  const sk = new Skeleton();
  sk.slots.push(makeSlot('mask', 0, null), makeSlot('picture', 0, makeAttachment('picture', 'picture', transform(), 100, 100)));
  addLayerMask(sk, { slot: 'mask', end: 'picture', vertices: [[-10, -10], [10, -10], [10, 10], [-10, 10]] });
  const emitted = [];
  drawSkeletonGeometry(sk, new Pose(sk), imageLookup({ picture: {} }), (texture, blend, positions) => emitted.push(positions));
  assert.ok(emitted.length);
  assert.ok(emitted.flat().every((n) => Math.abs(n) <= 10 + 1e-7));
  const order = bakeLayerOrder(sk, { animation: 'layers', frames: [{ time: 0, order: ['mask', 'picture'] }, { time: 1, order: ['picture', 'mask'] }] });
  assert.deepEqual(evaluated(sk, order.animation, 1).drawOrder, [1, 0]);
  setLayerOrder(sk, { order: ['picture', 'mask'] });
  assert.deepEqual(sk.slots.map((s) => s.name), ['picture', 'mask']);
  assert.equal(sk.slots[1].attachments[0].end, 0);
  assert.deepEqual(evaluated(sk, order.animation, 1).drawOrder.map((i) => sk.slots[i].name), ['picture', 'mask']);
  assert.equal(sk.validate(), null);
  const back = roundtrip(sk);
  assert.equal(back.slots[1].attachments[0].type, 'clipping');
  assert.throws(() => setLayerOrder(sk, { order: ['picture', 'picture'] }), /exactly once/);
  assert.throws(() => addLayerMask(sk, { slot: 'mask', name: 'bad', vertices: [[0, 0], [1, 0], [2, 0]] }), /area/);
  assert.throws(() => addLayerMask(sk, { slot: 'mask', name: 'crossed', vertices: [[0, 0], [10, 10], [10, 0], [0, 5]] }), /crossing/);
});

test('CTA linked deform inheritance is explicit and bindings never silently edit shared meshes', () => {
  const sk = rig();
  sk.slots[0].attachments.push({ name: 'linked', type: 'linkedmesh', parent: 'cloth', skin: null, deform: true, image: 'linked', color: [1, 1, 1, 1] });
  sk.slots[0].attachment = 'linked';
  assert.throws(() => bindMeshToBones(sk, { slot: 0, bones: [1, 2] }), /shared geometry/);
  const rest = vertices(sk);
  const report = bakeMeshDeform(sk, { slot: 0, times: [0, 1], sample: (time, ctx) => ctx.vertices.map((v) => v + time) });
  assert.equal(report.attachment, 'cloth');
  const pose = evaluated(sk, report.animation, 1);
  close(pose.worldVertices(sk, 0, sk.slots[0].attachments[1]), rest.map((v) => v + 1));
  const back = roundtrip(sk);
  close(evaluated(back, back.animation(report.name), 1).worldVertices(back, 0, back.slots[0].attachments[1]), rest.map((v) => v + 1), 1e-3);
});

test('CTA shared meshes write deform to the source skin, and failed inversions leave the rig intact', () => {
  const sk = rig();
  const linked = { name: 'coat', type: 'linkedmesh', parent: 'cloth', skin: null, deform: true, image: 'coat', color: [1, 1, 1, 1] };
  sk.skins.push({ name: 'winter', slots: [{ slot: 0, attachments: [linked] }], bones: [], ik: [], extra: {} });
  sk.skin = 'winter';
  sk.slots[0].attachment = 'coat';
  const report = bakeMeshDeform(sk, { slot: 0, times: [0, 1], sample: (time, ctx) => ctx.vertices.map((v) => v + time) });
  assert.equal(report.animation.deform[0].skin, null);
  const output = writeSkeletonJson(sk, { version: '4.3' }).json;
  assert.ok(output.animations[report.name].attachments.default.ribbon.cloth.deform);
  assert.equal(output.animations[report.name].attachments.winter, undefined);
  sk.bones[1].setup.scale_x = 0;
  const before = sk.toSnapshot();
  assert.throws(() => bakeMeshDeform(sk, { slot: 0, times: [0], sample: (time, ctx) => ctx.vertices }), /singular/);
  assert.throws(() => bakeBonePath(sk, { bone: 2, path: [[0, 0], [10, 10]], duration: 1 }), /singular/);
  assert.equal(sk.toSnapshot(), before);
});
