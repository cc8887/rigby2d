// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Skeleton, makeBone, makeSlot } from '../src/core/model.js';
import { transform } from '../src/core/math.js';
import { Pose } from '../src/core/pose.js';
import { createRuntime } from '../src/extensions/cta/runtime.js';
import { saveProfile, loadProfile, bakeFacialProfile, bakeViewProfile } from '../src/extensions/cta/profiles.js';

const near = (actual, expected, tolerance = 1e-8) => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} != ${expected}`);
function fixture() {
  const sk = new Skeleton();
  sk.bones[0].setup = { ...transform(20, -8, 35), scale_x: 2, scale_y: 3 };
  sk.bones.push(makeBone('jaw', 0, { ...transform(6, 10, -15), scale_x: .8, scale_y: 1.2 }, 20));
  const mesh = {
    type: 'mesh', name: 'face', image: 'face', color: [1, 1, 1, 1], vertices: null,
    uvs: [0, 0, 1, 0, 0, 1], triangles: [0, 1, 2], hull: 3,
    weights: [[{ bone: 0, x: 0, y: 0, weight: .25 }, { bone: 1, x: 1, y: 0, weight: .75 }],
      [{ bone: 0, x: 5, y: 0, weight: 1 }], [{ bone: 1, x: 0, y: 5, weight: 1 }]],
  };
  sk.slots.push(makeSlot('head', 0, mesh));
  sk.slots[0].attachments.push({ ...mesh, name: 'side' });
  return sk;
}
const displacement = (x, y) => [x, y, x, y, x, y];
function vertices(sk, animation, time) {
  const pose = new Pose(sk); if (animation) pose.apply(sk, animation, time, 1); pose.updateWorld(sk);
  return pose.worldVertices(sk, 0, sk.slots[0].attachments[0]);
}

test('named JSON profiles survive project save/load and validate targets again after renames', () => {
  const sk = fixture();
  const input = { version: 1, bones: { bone_07: { bone: 'jaw', rotate: 90 } },
    morphs: { morph_26: [{ slot: 'head', attachment: 'face', deltas: displacement(2, 3) }] },
    level: 10, views: { C0: { head: 'face' }, C90: { head: 'side' } } };
  saveProfile(sk, 'custom face', input);
  input.bones.bone_07.rotate = 0;
  const reopened = Skeleton.fromObject(JSON.parse(sk.toSnapshot()));
  assert.equal(loadProfile(reopened, 'custom face').bones.bone_07.rotate, 90);
  const copy = loadProfile(reopened, 'custom face'); copy.views.C0.head = null;
  assert.equal(loadProfile(reopened, 'custom face').views.C0.head, 'face');
  reopened.bones[1].name = 'renamed jaw';
  assert.throws(() => loadProfile(reopened, 'custom face'), /jaw.*missing/);
  assert.throws(() => saveProfile(sk, 'bad', { bones: { bone_07: { bone: 1, rotate: 1 } } }), /name/);
  assert.throws(() => saveProfile(sk, 'bad', { sample() {} }), /JSON/);
  assert.throws(() => saveProfile(sk, 'bad', { views: { C0: { missing: 'face' } } }), /slot.*missing/);
  assert.throws(() => saveProfile(sk, 'bad', { views: { C0: { head: 'missing' } } }), /attachment.*missing/);
});

test('facial mouth directions preserve the signed -100/+100 calibration and weighted world targets', () => {
  const sk = fixture(), baseline = vertices(sk);
  saveProfile(sk, 'mouth', { morphs: {
    morph_25: [{ slot: 'head', attachment: 'face', deltas: displacement(10, 0) }],
    morph_26: [{ slot: 'head', attachment: 'face', deltas: displacement(0, 20) }],
  } });
  const { animation, report } = bakeFacialProfile(sk, { profile: 'mouth', animation: 'mouth',
    frames: [{ time: 0, x: 1, y: 0 }, { time: 1, x: -1, y: 0 }] });
  const plus = vertices(sk, animation, 0), minus = vertices(sk, animation, 1);
  for (let i = 0; i < baseline.length; i += 2) {
    near(plus[i], baseline[i] - 10); near(plus[i + 1], baseline[i + 1] + 20);
    near(minus[i], baseline[i] + 10); near(minus[i + 1], baseline[i + 1] - 20);
  }
  assert.equal(animation.deform[0].keys[0].value.vertices.length, 8, 'four influences require eight local offsets');
  assert.equal(report.mappedMeshes, 1); assert.equal(report.unmapped.includes('morph_25'), false);
  assert.equal(sk.animations.filter(a => a === animation).length, 1);
});

test('facial bone rotation/translation/scale and morphs compose in the animated bone pose', () => {
  const sk = fixture();
  const runtime = createRuntime();
  const calibration = runtime.facial.channelMix({ x: 1, y: 0 }, { profile: '0_Ariel/004' });
  const nonzeroMorph = Object.entries(calibration.morph).find(([, value]) => value !== 0);
  assert.ok(nonzeroMorph, 'character calibration must exercise both bone and morph output');
  const profile = { bones: { bone_07: { bone: 'jaw', rotate: 90, translate: [10, 5], scale: [.5, -.5] } },
    morphs: { [nonzeroMorph[0]]: [{ slot: 'head', attachment: 'face', deltas: displacement(3, -2) }] } };
  const { animation, report } = bakeFacialProfile(sk, { profile, frames: [{ time: 0, x: 1, y: 0, profile: '0_Ariel/004' }] });
  const track = animation.bones.find(track => track.bone === 1);
  near(track.rotate[0].value, 18);
  assert.deepEqual(track.translate[0].value, [2, 1]);
  assert.deepEqual(track.scale[0].value, [1.1, .9]);
  const withoutMorph = { ...animation, deform: [] };
  const base = vertices(sk, withoutMorph, 0), deformed = vertices(sk, animation, 0);
  for (let i = 0; i < base.length; i += 2) {
    near(deformed[i] - base[i], 3 * nonzeroMorph[1] / 100);
    near(deformed[i + 1] - base[i + 1], -2 * nonzeroMorph[1] / 100);
  }
  assert.ok(report.unmapped.length > 0, 'unmapped active calibration channels are reported');
  const restored = Skeleton.fromObject(JSON.parse(sk.toSnapshot()));
  const restoredVertices = vertices(restored, restored.animations[0], 0);
  deformed.forEach((value, i) => near(restoredVertices[i], value));
});

test('view profiles apply 15 degree hold before choosing assets, emit discrete native keys and allow null', () => {
  const sk = fixture();
  saveProfile(sk, 'views', { level: 26, views: { C0: { head: 'face' }, C45: { head: 'side' }, C90: { head: null } } });
  const { animation, report } = bakeViewProfile(sk, { profile: 'views', animation: 'turn',
    frames: [{ time: 0, yaw: 0, pitch: 0 }, { time: 1, yaw: 30, pitch: 0 }, { time: 2, yaw: 45, pitch: 0 }, { time: 3, yaw: 90, pitch: 0 }] });
  assert.deepEqual(report.views.map(frame => frame.view), ['C0', 'C0', 'C45', 'C90']);
  assert.equal(report.views[1].held, true);
  for (const [time, expected] of [[0, 'face'], [1.5, 'face'], [2, 'side'], [3, null]]) {
    const pose = new Pose(sk); pose.apply(sk, animation, time, 1); pose.updateWorld(sk);
    assert.equal(pose.attachment[0], expected);
  }
});

test('missing views/assets, invalid frame order and non-JSON profiles cannot partially modify the project', () => {
  const sk = fixture();
  saveProfile(sk, 'views', { views: { C0: { head: 'face' } } });
  const before = sk.toSnapshot();
  assert.throws(() => bakeViewProfile(sk, { profile: 'views', frames: [{ time: 0, yaw: 0 }, { time: 1, yaw: 90 }] }), /no mapping/);
  assert.equal(sk.toSnapshot(), before);
  assert.throws(() => bakeFacialProfile(sk, { profile: {}, frames: [{ time: 0 }, { time: 0 }] }), /strictly increasing/);
  assert.throws(() => saveProfile(sk, 'bad', { morphs: { morph_01: [{ slot: 'head', attachment: 'face', deltas: [1, 2] }] } }), /6 numbers/);
  assert.equal(sk.toSnapshot(), before);
  sk.slots[0].attachments[0].name = 'changed';
  assert.throws(() => bakeViewProfile(sk, { profile: 'views', frames: [{ time: 0, yaw: 0 }] }), /attachment.*missing/);
});

test('view profiles resolve names at the configured 10 or 6 angle replacement level', () => {
  const sk = fixture();
  const frames = [{ time: 0, yaw: 45, pitch: 0 }, { time: 1, yaw: 90, pitch: 0 }];
  const ten = bakeViewProfile(sk, { profile: { level: 10, views: { C45: { head: 'face' }, C90: { head: 'side' } } }, frames });
  assert.deepEqual(ten.report.views.map(frame => frame.view), ['C45', 'C90']);
  const six = bakeViewProfile(sk, { profile: { level: 6, views: { C0: { head: 'face' }, C90: { head: 'side' } } }, frames });
  assert.deepEqual(six.report.views.map(frame => frame.view), ['C0', 'C90']);
});
