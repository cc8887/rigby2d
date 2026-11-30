// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeAttachment, makeSlot, Skeleton } from '../src/core/model.js';
import { transform } from '../src/core/math.js';
import { Pose, applyDrawOrder } from '../src/core/pose.js';
import { createRuntime } from '../src/extensions/cta/runtime.js';
import { createReferenceRig } from '../src/extensions/cta/reference-rig.js';
import { prepareVideoMotion, readVideoObservations } from '../src/extensions/cta/video-motion.js';
import { applyLayerCalibration, bakeViewTransition, createLayerPatch } from '../src/extensions/cta/calibration-tools.js';

const runtime = createRuntime();
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);

test('S18 retargeting preserves source joint/tip positions on the reference rig', () => {
  const fixture = { verts: [{ x: 430, y: 300 }, { x: 410, y: 275 }, { x: 445, y: 272 }], tris: [[0, 1, 2]] };
  const { doc } = createReferenceRig({ mesh: fixture });
  const mapping = Object.fromEntries(runtime.videomocap.NORM_BONES.map(role => [role, doc.boneIndex(role)]));
  const sample = { valid: true, d: { hip: .1, chest: .3, foreL: -.55, shankL: .2 }, rx: 50, ry: -24 };
  const clip = { fps: 30, rows: [{ valid: true, d: {}, rx: 0, ry: 0 }, sample] };
  const animation = prepareVideoMotion(doc, runtime, clip, { mapping });
  assert.equal(doc.animations.length, 0, 'preview does not publish');
  doc.animations.push(animation);
  const restored = Skeleton.fromJson(doc.toSnapshot());
  const pose = new Pose(restored);
  pose.apply(restored, restored.animations[0], 1 / 30, 1); pose.updateWorld(restored);
  const original = runtime.skin.computeWorld(sample.d, sample.rx, sample.ry);
  for (const [role, i] of Object.entries(mapping)) {
    const joint = pose.world[i].apply([0, 0]), tip = pose.world[i].apply([doc.bones[i].length, 0]);
    near(joint[0], original.joints[role].x - 430); near(joint[1], 494 - original.joints[role].y);
    near(tip[0], original.tips[role].x - 430); near(tip[1], 494 - original.tips[role].y);
  }
  assert.throws(() => prepareVideoMotion(doc, runtime, clip, { mapping: { hip: 0, neck: 0 } }), /不重复/);
});

test('hip-relative S18 exports preserve the explicit coordinate space and fixed 30fps clock', () => {
  const frame = Array.from({ length: 33 }, () => ({ x: .25, y: .5, z: .2 }));
  const input = { cleaned: { frames: [frame, frame], times: [2, 2 + 1 / 30], meta: { space: 'hip-relative', units: 'm', upAxis: 'y' } } };
  const observation = readVideoObservations(input, 'cleaned');
  assert.equal(observation.meta.poseOnly, true);
  assert.deepEqual(observation.frames[0][0], { x: .75, y: 0, z: -.2 });
  assert.equal(observation.times[0], 0);
  input.cleaned.times[1] = 3;
  assert.throws(() => readVideoObservations(input, 'bad clock'), /30fps/);
});

test('cross-view FFD writes matching start, transition and final native mesh keys', () => {
  const doc = new Skeleton();
  const mesh = { name: 'head', type: 'mesh', image: 'head', color: [1, 1, 1, 1], vertices: [0, 0, 10, 0, 0, 10], uvs: [0, 0, 1, 0, 0, 1], triangles: [0, 1, 2], hull: 3 };
  doc.slots.push(makeSlot('head', 0, mesh));
  const points = (x, y) => Array.from({ length: 4 }, () => ({ x, y }));
  const from = { angle: 'C0', points: points(0, 0) }, to = { angle: 'C45', points: points(4, 2) };
  const { animation } = bakeViewTransition(doc, runtime, { slot: 'head', attachment: 'head', from, to, lattice: { cols: 1, rows: 1, box: { x0: 0, y0: 0, x1: 10, y1: 10 } }, frames: 4 });
  for (const f of [0, 2, 4]) {
    const pose = new Pose(doc); pose.apply(doc, animation, f / 30, 1); pose.updateWorld(doc);
    const actual = pose.worldVertices(doc, 0, mesh), expected = runtime.multiangle.smoothFFD(from, to, f / 4).points[0];
    near(actual[0], expected.x); near(actual[1], expected.y);
  }
});

test('mapped parts bake native layer keys and choose the authored patch source', () => {
  const doc = new Skeleton();
  for (const name of ['neck', 'body']) doc.slots.push(makeSlot(name, 0, makeAttachment('patch', name, transform(0, 0, 0), 12, 10)));
  const settings = { parts: { neck: 'Neck', body: 'UpperTorso' }, frames: [{ time: 0, yaw: 0 }, { time: 1, yaw: 30, angles: { neck: 45 } }] };
  const pair = [runtime.layerorder.partId('UpperTorso'), runtime.layerorder.partId('Neck')].join('_');
  const rule = runtime.layerorder.lookup(pair, [0, 0]);
  const expected = rule.patchPart === runtime.layerorder.partId('Neck') ? 'neck' : 'body';
  const result = applyLayerCalibration(doc, runtime, settings, true);
  assert.equal(result.animation.drawOrder.length, 2);
  const orders = result.animation.drawOrder.map(key => applyDrawOrder(doc.slots.length, key.value).map(i => doc.slots[i].name));
  const patch = createLayerPatch(doc, runtime, settings, { pair, attachments: { neck: 'patch', body: 'patch' } });
  assert.equal(patch.attachments[0].image, expected);
  assert.equal(doc.slots[doc.slotIndex(expected) + 1], patch);
  result.animation.drawOrder.forEach((key, i) => {
    const order = orders[i]; order.splice(order.indexOf(expected) + 1, 0, patch.name);
    assert.deepEqual(applyDrawOrder(doc.slots.length, key.value).map(i => doc.slots[i].name), order);
  });
  assert.equal(doc.validate(), null);
});
