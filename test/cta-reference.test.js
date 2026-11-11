// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readSkeletonJson, writeSkeletonJson } from '../src/core/interop.js';
import { Skeleton } from '../src/core/model.js';
import { Pose } from '../src/core/pose.js';
import { createRuntime } from '../src/extensions/cta/runtime.js';
import {
  bakeReferenceMotion, createReferenceRig, REFERENCE_PIPELINE_DEFAULTS, REFERENCE_STAGE_SUPPORT,
} from '../src/extensions/cta/reference-rig.js';

const close = (actual, expected, epsilon = 1e-8, label = '') => {
  assert.ok(Math.abs(actual - expected) < epsilon, `${label}: ${actual} != ${expected}`);
};

// Deliberately sample all deformation regions as well as bone joints, tips and
// vertices with two influences; this keeps cross-pipeline regression tests fast.
const SOURCE_POINTS = [
  [430, 326], [430, 250], [410, 235], [451, 285], [430, 150], [416, 142], [444, 142],
  [430, 168], [419, 168], [441, 168], [430, 180], [398, 42], [462, 42], [406, 74],
  [454, 74], [368, 258], [492, 258], [352, 312], [508, 312], [404, 486], [456, 486],
  [418, 330], [442, 330], [430, 118], [408, 128], [452, 128], [430, 155],
];

function fixture(options = {}) {
  const runtime = createRuntime();
  const mesh = {
    verts: SOURCE_POINTS.map(([x, y]) => ({ x, y })),
    tris: Array.from({ length: SOURCE_POINTS.length - 2 }, (_, i) => [0, i + 1, i + 2]),
    shapes: runtime.mesh.buildCharacterShapes(),
  };
  return createReferenceRig({ runtime, mesh, ...options });
}

function sourcePipeline(reference, pins = []) {
  const pipe = new reference.runtime.skin.Pipeline();
  pipe.setMesh(reference.mesh);
  const { radius, heightForScale, power } = reference.doc.extra.cta.reference.bindingOptions;
  pipe.setBinding(radius, heightForScale, power);
  for (const pin of pins) pipe.pins.add(pin);
  return pipe;
}

function compareVertices(doc, animation, time, sourceVertices, origin = [430, 494], epsilon = 1e-8) {
  const pose = new Pose(doc);
  pose.apply(doc, animation, time, 1);
  pose.updateWorld(doc);
  const att = doc.slots[0].attachments[0];
  const vertices = pose.worldVertices(doc, 0, att);
  for (let i = 0; i < sourceVertices.length; i++) {
    close(vertices[i * 2], sourceVertices[i].x - origin[0], epsilon, `vertex ${i} x at ${time}`);
    close(vertices[i * 2 + 1], origin[1] - sourceVertices[i].y, epsilon, `vertex ${i} y at ${time}`);
  }
  return pose;
}

test('reference creates a real weighted Skeleton with rest-aligned bones and top-down UVs', () => {
  const { doc, mesh, attachment, runtime, width, height } = createReferenceRig();
  assert.equal(doc.validate(), null);
  assert.equal(doc.bones.length, runtime.skin.BONES.length + 1);
  assert.ok(mesh.verts.length > 1000, 'exercise the original triangulator, not just a fixture');
  assert.equal(width, 960);
  assert.equal(height, 640);
  const pose = new Pose(doc);
  for (const bone of runtime.skin.BONES) {
    const index = doc.boneIndex(bone.n);
    const start = pose.world[index].apply([0, 0]);
    const tip = pose.world[index].apply([doc.bones[index].length, 0]);
    close(start[0], bone.j[0] - 430);
    close(start[1], 494 - bone.j[1]);
    close(tip[0], bone.t[0] - 430);
    close(tip[1], 494 - bone.t[1]);
  }
  const vertices = pose.worldVertices(doc, 0, attachment);
  for (let i = 0; i < mesh.verts.length; i++) {
    close(vertices[i * 2], mesh.verts[i].x - 430);
    close(vertices[i * 2 + 1], 494 - mesh.verts[i].y);
    close(attachment.uvs[i * 2], mesh.verts[i].x / width);
    close(attachment.uvs[i * 2 + 1], mesh.verts[i].y / height);
    close(attachment.weights[i].reduce((n, w) => n + w.weight, 0), 1);
    assert.ok(attachment.weights[i].length >= 1 && attachment.weights[i].length <= 2);
  }
  assert.ok(attachment.weights.some((weights) => weights.length === 2));
  assert.deepEqual(attachment.triangles.slice(0, 3), [mesh.tris[0][0], mesh.tris[0][2], mesh.tris[0][1]]);
  const reopened = Skeleton.fromJson(doc.toJson());
  assert.equal(reopened.validate(), null);
  assert.deepEqual(new Pose(reopened).worldVertices(reopened, 0, reopened.slots[0].attachments[0]), vertices);
});

test('native weighted mesh follows reflected local rotations for every source motion without baking', () => {
  const rig = fixture();
  for (const motion of ['idle', 'walk', 'run', 'jump', 'wave', 'raise']) {
    const time = 0.37;
    const source = sourcePipeline(rig).deform(time, { ...REFERENCE_PIPELINE_DEFAULTS, motion });
    const pose = new Pose(rig.doc);
    const parameters = rig.runtime.skin.poseMotion(motion, time);
    for (const bone of rig.runtime.skin.BONES) {
      // computeWorld intentionally treats absent/non-finite source motion entries as
      // zero (the original sparse jump keys can contain NaN foot channels).
      pose.local[rig.doc.boneIndex(bone.n)].rotation -= (parameters.d[bone.n] || 0) * 180 / Math.PI;
    }
    const hip = pose.local[rig.doc.boneIndex('hip')];
    hip.x += parameters.rx ?? 0;
    hip.y -= parameters.ry ?? 0;
    pose.updateWorld(rig.doc);
    const vertices = pose.worldVertices(rig.doc, 0, rig.attachment);
    for (let i = 0; i < source.verts.length; i++) {
      // CTA uses Float32 delta-form weights; native weights are normalized once.
      close(vertices[i * 2], source.verts[i].x - 430, 2e-5, `${motion} x ${i}`);
      close(vertices[i * 2 + 1], 494 - source.verts[i].y, 2e-5, `${motion} y ${i}`);
    }
  }
});

test('default reference has independent part topology and retains binding provenance after reopening', () => {
  const {doc,mesh,attachment}=createReferenceRig({spacing:30});
  assert(mesh.vertexParts?.length===mesh.verts.length);
  for(const tri of mesh.tris) assert.equal(new Set(tri.map(i=>mesh.vertexParts[i])).size,1,'triangle cannot connect different sprites');
  for(let i=0;i<mesh.verts.length;i++)if(mesh.vertexParts[i]==='handL') {
    assert(attachment.weights[i].every(w=>['handL','foreL'].includes(doc.bones[w.bone].name)),'hand vertices cannot bind to torso/legs');
  }
  const reopened=Skeleton.fromJson(doc.toJson());
  assert.deepEqual(reopened.extra.cta.reference.sourceMesh.vertexParts,mesh.vertexParts);
  assert(bakeReferenceMotion(reopened,{duration:.1,motion:'raise',add:false}));
});

const EFFECT_CASES = [
  { label: 'all post-skin effects', options: { motion: 'idle', useFFD: true, ffdAmp: 1.3, ffdRate: 2.4,
    useMorph: true, smile: 0.8, blink: 0.6, useViseme: true, viseme: 'Ah', visemeW: 0.9,
    visJaw: 1.2, visLips: 0.8, visTongue: 0.5, useAngle: true, headTurn: 36,
    parallax: 1.1, useSpriteAngle: true } },
  { label: 'LBS disabled', options: { motion: 'run', useLBS: false, useFFD: true,
    useMorph: true, blink: 0.4, smile: 0.9, useViseme: true, viseme: 'W_OO' } },
  { label: 'stretched IK and hand strength', options: { motion: 'wave', useIK: true, chain: 'both',
    targetL: { x: 120, y: 100 }, targetR: { x: 750, y: 370 }, squash: true, autoFlip: true,
    ruleDeg: 35, boneStrength: { handL: 1.5, handR: 0.6, foreL: 0.4, foreR: 1.7 } } },
  { label: 'locked parent IK', options: { motion: 'raise', useIK: true, chain: 'left',
    targetL: { x: 380, y: 170 }, lockParent: true } },
  { label: 'sequential springs and world pins', options: { motion: 'jump', useSpring: true,
    springK: 21, springC: 3, useFFD: true, pins: [11, 17],
    pipeline: (time) => ({ useAngle: true, headTurn: 40 * Math.sin(time * 2),
      useMorph: true, smile: 0.5 + Math.sin(time) * 0.3 }) } },
];

for (const { label, options } of EFFECT_CASES) {
  test(`baked native bones and weighted deform reproduce ${label} at every sample`, () => {
    const rig = fixture();
    const duration = 0.37;
    const fps = 24;
    const startTime = 0.2;
    const animation = bakeReferenceMotion(rig.doc, { ...options, duration, fps, startTime });
    assert.equal(rig.doc.animations[0], animation);
    assert.equal(rig.doc.validate(), null);
    assert.equal(animation.bones.length, rig.doc.bones.length);
    const source = sourcePipeline(rig, options.pins);
    const keys = animation.deform[0].keys;
    assert.equal(keys[0].time, 0);
    assert.equal(keys.at(-1).time, duration);
    let previousTime;
    for (let frame = 0; frame < keys.length; frame++) {
      const time = keys[frame].time;
      const original = source.deform(startTime + time, {
        ...REFERENCE_PIPELINE_DEFAULTS, ...options,
        ...(typeof options.pipeline === 'function' ? options.pipeline(startTime + time, frame) : {}),
        dt: previousTime === undefined ? 1 / fps : time - previousTime,
      });
      const pose = compareVertices(rig.doc, animation, time, original.verts);
      for (const bone of rig.runtime.skin.BONES) {
        const joint = pose.world[rig.doc.boneIndex(bone.n)].apply([0, 0]);
        close(joint[0], original.fk.joints[bone.n].x - 430, 1e-8, `${bone.n} x`);
        close(joint[1], 494 - original.fk.joints[bone.n].y, 1e-8, `${bone.n} y`);
      }
      previousTime = time;
    }
    if (options.pins) {
      const posed = new Pose(rig.doc);
      posed.apply(rig.doc, animation, duration, 1);
      posed.updateWorld(rig.doc);
      const vertices = posed.worldVertices(rig.doc, 0, rig.attachment);
      for (const i of options.pins) {
        close(vertices[i * 2], SOURCE_POINTS[i][0] - 430);
        close(vertices[i * 2 + 1], 494 - SOURCE_POINTS[i][1]);
      }
    }
    assert.equal(animation.extra.cta.exactAtSamples, true);
    assert.ok(animation.extra.cta.maxCorrection >= 0);
  });
}

test('saved snapshots and skeleton JSON retain native playback and can bake another motion', () => {
  const rig = fixture({ origin: [400, 500] });
  const options = { duration: 0.25, fps: 12, motion: 'wave', useFFD: true, useViseme: true, viseme: 'Oh' };
  const animation = bakeReferenceMotion(rig.doc, options);
  const source = sourcePipeline(rig).deform(0.25, { ...REFERENCE_PIPELINE_DEFAULTS, ...options });
  const snapshot = Skeleton.fromJson(rig.doc.toJson());
  compareVertices(snapshot, snapshot.animations[0], 0.25, source.verts, [400, 500]);
  const another = bakeReferenceMotion(snapshot, { name: animation.name, duration: 0, motion: 'raise' });
  assert.equal(another.name, `${animation.name} 2`);
  assert.equal(snapshot.validate(), null);
  for (const version of ['3.8', '4.2']) {
    const output = writeSkeletonJson(rig.doc, { version });
    assert.deepEqual(output.warnings, []);
    const { skeleton: reopened } = readSkeletonJson(output.json);
    assert.equal(reopened.validate(), null);
    compareVertices(reopened, reopened.animations[0], 0.25, source.verts, [400, 500], 0.002);
    assert.ok(bakeReferenceMotion(reopened, { duration: 0, add: false }));
  }
});

test('sampling has one final key and repeated spring bakes start from independent state', () => {
  const rig = fixture();
  const options = { duration: 0.14, fps: 100, useSpring: true, motion: 'run', add: false };
  const a = bakeReferenceMotion(rig.doc, options);
  const b = bakeReferenceMotion(rig.doc, options);
  assert.equal(a.extra.cta.samples, 15);
  assert.deepEqual(a.deform, b.deform);
  assert.deepEqual(a.bones, b.bones);
  assert.equal(rig.doc.animations.length, 0);
  const times = a.deform[0].keys.map((key) => key.time);
  assert.ok(times.every((time, i) => i === 0 || time > times[i - 1]));
  assert.equal(bakeReferenceMotion(rig.doc, { duration: 0, add: false }).extra.cta.samples, 1);
});

test('tiny positive durations preserve distinct start/end controls while zero duration samples only time zero', () => {
  const rig = fixture();
  for (const duration of [Number.MIN_VALUE, 1e-12, 0]) {
    const observed = [];
    const controls = (frame) => ({ useLBS: false, useMorph: true, smile: frame ? 1 : 0, blink: frame ? 1 : 0 });
    const animation = bakeReferenceMotion(rig.doc, { duration, fps: 30, add: false,
      pipeline(time, frame) { observed.push([time, frame]); return controls(frame); },
    });
    const times = duration > 0 ? [0, duration] : [0];
    assert.deepEqual(observed, times.map((time, frame) => [time, frame]));
    assert.equal(animation.extra.cta.samples, times.length);
    assert.deepEqual(animation.deform[0].keys.map((key) => key.time), times);
    for (const timeline of animation.bones) for (const channel of ['rotate', 'translate', 'scale', 'shear']) {
      assert.deepEqual(timeline[channel].map((key) => key.time), times);
    }
    const source = sourcePipeline(rig);
    times.forEach((time, frame) => {
      const original = source.deform(time, { ...REFERENCE_PIPELINE_DEFAULTS, ...controls(frame) });
      compareVertices(rig.doc, animation, time, original.verts);
      if (frame) assert.ok(Math.abs(original.verts[7].y - rig.mesh.verts[7].y) > 1, 'the end control changes actual mouth geometry');
    });
  }
  assert.equal(rig.doc.animations.length, 0);
});

test('invalid inputs fail before attaching a partial animation; stage coverage stays explicit', () => {
  const rig = fixture();
  for (const options of [{ duration: -1 }, { fps: 0 }, { fps: Infinity }, { startTime: -0.1 }, { pins: [-1] }, { pins: [999] }]) {
    assert.throws(() => bakeReferenceMotion(rig.doc, options), RangeError);
  }
  assert.equal(rig.doc.animations.length, 0);
  const damaged = rig.doc.clone();
  damaged.slots[0].attachments[0].weights.pop();
  assert.throws(() => bakeReferenceMotion(damaged), /topology/);
  assert.throws(() => bakeReferenceMotion(new Skeleton()), /supported CTA reference/);
  assert.equal(REFERENCE_STAGE_SUPPORT.length, 17);
  assert.equal(REFERENCE_STAGE_SUPPORT.find((stage) => stage.id === 's13').mode, 'lab');
  assert.equal(REFERENCE_STAGE_SUPPORT.find((stage) => stage.id === 's17').mode, 'lab');
  assert.equal(REFERENCE_STAGE_SUPPORT.find((stage) => stage.id === 's9').mode, 'bake');
});
