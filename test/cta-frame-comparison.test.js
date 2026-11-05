// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Skeleton } from '../src/core/model.js';
import { comparisonCsv, comparisonHtml, loadClassicReferenceRuntime, main } from '../scripts/check-cta-frames.mjs';
import { compareReferenceFrames, comparisonFrameTimes, createDefaultFrameCases, sampleRigbyFrame } from '../src/extensions/cta/frame-comparison.js';

// One independently loaded classic namespace is safe to share: each comparison
// builds a fresh Pipeline, including independent spring history and output buffers.
const referenceRuntime = await loadClassicReferenceRuntime();
const close = (actual, expected, epsilon = 1e-9) => assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} != ${expected}`);
const tiny = { id: 'walk-short', motion: 'walk', duration: 0.13, fps: 20 };
const run = (options = {}) => compareReferenceFrames({ referenceRuntime, cases: [tiny], meshOptions: { spacing: 30 }, ...options });

test('frame comparison uses independent classic VM code and checks every real-mesh vertex and bone at every sample', async () => {
  assert.notEqual(Object.getPrototypeOf(referenceRuntime.skin.BONES), Array.prototype, 'classic reference lives in a separate JS realm');
  const report = await run();
  assert.equal(report.label, 'Migrated CTA demo vs native Rigby');
  assert.equal(report.passed, true);
  assert.equal(report.finite, true);
  const result = report.cases[0];
  assert.ok(result.counts.vertices > 1000, 'actual triangulated character, not a sparse test fixture');
  assert.equal(result.counts.bones, 21);
  assert.equal(result.counts.frames, 4);
  assert.equal(result.counts.vertexSamples, result.counts.vertices * result.counts.frames);
  assert.equal(report.totals.evaluations, 12);
  assert.equal(report.totals.vertexSamples, result.counts.vertices * 4);
  for (const frame of result.frames) {
    assert.equal(frame.vertex.actualCount, result.counts.vertices);
    assert.equal(frame.bones.actualCount, 21);
    assert.equal(frame.vertex.complete, true);
    assert.equal(frame.bones.complete, true);
    assert.ok(frame.vertex.max < 1e-9);
    assert.ok(frame.bones.jointMax < 1e-9);
    assert.ok(frame.bones.tipMax < 1e-9);
    assert.equal(frame.timeError, 0);
    assert.equal(frame.geometry, undefined);
  }
  assert.equal(result.geometry, undefined);
  assert.equal(result.target.snapshot, undefined);
  assert.equal(result.roundTrips.snapshot.passed, true);
  assert.equal(result.roundTrips.json43.passed, true);
  assert.equal(result.roundTrips.snapshot.frames.length, 4);
  assert.equal(result.roundTrips.json43.frames.length, 4);
});

test('sampling includes time zero and the exact unique last frame for zero, integral and nonintegral durations', () => {
  assert.deepEqual(comparisonFrameTimes(0, 30), [0]);
  assert.deepEqual(comparisonFrameTimes(1e-12, 30), [0, 1e-12]);
  assert.deepEqual(comparisonFrameTimes(0.13, 20), [0, 0.05, 0.1, 0.13]);
  const corrected = comparisonFrameTimes(0.14, 100);
  assert.equal(corrected.length, 15);
  assert.equal(corrected[0], 0);
  assert.equal(corrected.at(-1), 0.14);
  assert.ok(corrected.every((time, i) => !i || time > corrected[i - 1]));
  for (const [duration, fps] of [[-1, 30], [NaN, 30], [Infinity, 30], [1, 0], [1, Infinity], [1, NaN]]) assert.throws(() => comparisonFrameTimes(duration, fps), RangeError);
});

test('geometry export supports native rendering after reopening and keeps full arrays only once per native frame', async () => {
  const report = await run({ includeGeometry: true });
  const result = report.cases[0];
  assert.equal(result.geometry.width, 960);
  assert.equal(result.geometry.height, 640);
  assert.equal(result.geometry.restVertices.length, result.counts.vertices * 2);
  assert.equal(result.geometry.uvs.length, result.counts.vertices * 2);
  assert.ok(result.geometry.triangles.length > 1000);
  assert.equal(result.geometry.triangleBones.length * 3, result.geometry.triangles.length);
  const doc = Skeleton.fromJson(result.target.snapshot), animation = doc.animation(result.target.animationName);
  for (const frame of result.frames) {
    assert.equal(frame.geometry.referenceVertices.length, result.counts.vertices * 2);
    assert.equal(frame.geometry.actualVertices.length, result.counts.vertices * 2);
    assert.equal(frame.geometry.referenceBones.length, 21);
    assert.equal(frame.geometry.actualBones.length, 21);
    const restored = sampleRigbyFrame({ doc, animation, time: frame.time, origin: result.geometry.origin });
    assert.deepEqual(restored.vertices, frame.geometry.actualVertices);
    assert.deepEqual(restored.bones, frame.geometry.actualBones);
  }
  for (const reopened of Object.values(result.roundTrips)) for (const frame of reopened.frames) assert.equal(frame.geometry, undefined);
});

test('a deliberate vertex displacement reports its exact norm/RMS and the correct first and worst frame', async () => {
  const report = await run({ roundTrips: [], sampleTarget(context) {
    const result = sampleRigbyFrame(context);
    if (context.frameIndex === 1) { result.vertices[0] += 0.2; result.vertices[1] -= 0.15; }
    return result;
  } });
  assert.equal(report.passed, false);
  assert.equal(report.finite, true);
  assert.equal(report.firstFailure.caseId, tiny.id);
  assert.equal(report.firstFailure.variant, 'native');
  assert.equal(report.firstFailure.index, 1);
  assert.equal(report.worstFrame.index, 1);
  const result = report.cases[0], frame = result.frames[1];
  close(frame.vertex.max, 0.25);
  close(frame.vertex.rms, 0.25 / Math.sqrt(result.counts.vertices));
  assert.equal(frame.vertex.worstVertex, 0);
  assert.deepEqual(frame.issues, ['vertex-error']);
  assert.equal(result.failedFrames, 1);
  assert.equal(report.totals.failedFrames, 1);
});

test('deliberate bone joint and tip perturbations are detected independently of matching mesh vertices', async () => {
  const report = await run({ roundTrips: [], sampleTarget(context) {
    const result = sampleRigbyFrame(context);
    if (context.frameIndex === 2) { result.bones[2].joint[1] += 3; result.bones[4].tip[0] -= 4; }
    return result;
  } });
  const frame = report.cases[0].frames[2];
  assert.equal(report.passed, false);
  assert.ok(frame.vertex.max < 1e-9);
  close(frame.bones.jointMax, 3);
  close(frame.bones.tipMax, 4);
  close(frame.bones.jointRms, 3 / Math.sqrt(21));
  close(frame.bones.tipRms, 4 / Math.sqrt(21));
  assert.equal(frame.bones.worstJoint, 'chest');
  assert.equal(frame.bones.worstTip, 'head');
  assert.deepEqual(frame.issues, ['bone-joint-error', 'bone-tip-error']);
  assert.equal(report.firstFailure.index, 2);
});

test('a shifted sample time is rejected even when a static pose produces identical geometry', async () => {
  const report = await run({ cases: [{ id: 'static-clock', motion: 'raise', duration: 0.1, fps: 20 }], roundTrips: [], sampleTarget(context) {
    return sampleRigbyFrame({ ...context, time: context.time + (context.frameIndex === 1 ? 0.025 : 0) });
  } });
  const frame = report.cases[0].frames[1];
  assert.equal(report.passed, false);
  assert.ok(frame.vertex.max < 1e-9);
  close(frame.timeError, 0.025);
  assert.deepEqual(frame.issues, ['sample-time-mismatch']);
  assert.equal(report.firstFailure.index, 1);
  assert.equal(report.worstFrame.index, 1);
});

test('missing frames, missing vertices and non-finite geometry cannot pass or serialize as a valid zero error', async () => {
  const report = await run({ roundTrips: [], sampleTarget(context) {
    if (context.frameIndex === 1) return undefined;
    const result = sampleRigbyFrame(context);
    if (context.frameIndex === 2) result.vertices[0] = NaN;
    if (context.frameIndex === 3) { result.vertices.pop(); result.bones.pop(); }
    return result;
  } });
  assert.equal(report.passed, false);
  assert.equal(report.finite, false);
  const frames = report.cases[0].frames;
  assert.equal(frames[1].present, false);
  assert.ok(frames[1].issues.includes('missing-target-frame'));
  assert.equal(frames[2].finite, false);
  assert.equal(frames[2].vertex.max, null);
  assert.equal(frames[2].vertex.rms, null);
  assert.equal(frames[3].vertex.complete, false);
  assert.equal(frames[3].bones.complete, false);
  assert.equal(report.totals.failedFrames, 3);
  const reopened = JSON.parse(JSON.stringify(report));
  assert.equal(reopened.passed, false);
  assert.equal(reopened.finite, false);
  assert.equal(reopened.cases[0].frames[2].vertex.max, null);
});

test('sequential spring/pin histories and animated controls agree after snapshot and quantized JSON reopening', async () => {
  const config = createDefaultFrameCases({ duration: 0.17, fps: 24 }).find((entry) => entry.id === 'spring-pins-combined');
  const report = await run({ cases: [config], roundTripTolerance: 0.01 });
  const result = report.cases[0];
  assert.equal(report.passed, true);
  assert.equal(result.config.pins.length, 3);
  assert.equal(result.counts.frames, 6);
  assert.equal(result.frames.at(-1).time, 0.17);
  assert.equal(result.roundTrips.snapshot.passed, true);
  assert.equal(result.roundTrips.json43.passed, true);
  assert.ok(result.maxVertexError < 1e-9);
  assert.ok(result.roundTrips.snapshot.maxVertexError < 1e-9);
});

test('default suite covers six motions and independent effects, including all sixteen viseme names', () => {
  const cases = createDefaultFrameCases();
  assert.equal(cases.length, 13);
  for (const entry of cases) { assert.equal(entry.duration, 2); assert.equal(entry.fps, 30); }
  assert.deepEqual(cases.slice(0, 6).map((entry) => entry.motion), ['idle', 'walk', 'run', 'jump', 'wave', 'raise']);
  const visemes = cases.find((entry) => entry.id === 'visemes-16');
  const names = new Set(comparisonFrameTimes(2, 30).map((time) => visemes.pipeline(time).viseme));
  assert.equal(names.size, 16);
  for (const id of ['ffd', 'morph', 'angle-sprite', 'ik-stretch', 'ik-lock', 'spring-pins-combined']) assert.ok(cases.some((entry) => entry.id === id));
});

test('JSON 4.3 has an explicit lossy budget: strict .001 fails, default .02 passes and retains the true nonzero error', async () => {
  const config = createDefaultFrameCases().find((entry) => entry.id === 'angle-sprite');
  const strict = await run({ cases: [config], roundTripTolerance: 0.001 });
  assert.equal(strict.passed, false);
  assert.equal(strict.cases[0].native.passed, true);
  assert.equal(strict.cases[0].roundTrips.snapshot.passed, true);
  assert.equal(strict.cases[0].roundTrips.json43.passed, false);
  assert.equal(strict.firstFailure.variant, 'json43');
  const budgeted = await run({ cases: [config] });
  const reopened = budgeted.cases[0].roundTrips.json43;
  assert.equal(budgeted.passed, true);
  assert.equal(budgeted.precision.native.tolerance, 1e-7);
  assert.equal(budgeted.precision.snapshot.tolerance, 1e-7);
  assert.equal(budgeted.precision.json43.tolerance, 0.02);
  assert.equal(reopened.tolerance, 0.02);
  assert.ok(reopened.maxVertexError > 0.001);
  assert.ok(reopened.maxVertexError < 0.02);
  close(reopened.maxVertexError, strict.cases[0].roundTrips.json43.maxVertexError, 1e-12);
  assert.ok(reopened.frames.every((frame, i) => frame.time === budgeted.cases[0].frames[i].time));
});

test('CSV and lightweight HTML retain every frame, escape labels and link a failed red frame', async () => {
  const report = await run({ cases: [{ id: 'fault', name: '<unsafe & label>', motion: 'idle', duration: 0.1, fps: 20 }], sampleTarget(context) {
    const result = sampleRigbyFrame(context);
    if (context.frameIndex === 1 && context.variant === 'native') result.vertices[0] += 1;
    return result;
  } });
  const csv = comparisonCsv(report), html = comparisonHtml(report);
  assert.equal(csv.trim().split('\n').length, 1 + 3 * 3);
  assert.ok(csv.includes('vertex-error'));
  assert.ok(html.includes('&lt;unsafe &amp; label&gt;'));
  assert.ok(!html.includes('<unsafe & label>'));
  assert.ok(html.includes('href="#fault-native-1"'));
  assert.ok(html.includes('id="fault-native-1" class="bad"'));
  assert.ok(html.includes('This does not compare against proprietary Cartoon Animator software'));
});

test('configuration requires an independent reference and rejects duplicate cases or unknown round trips', async () => {
  await assert.rejects(compareReferenceFrames(), /independent classic-script/);
  await assert.rejects(run({ cases: [] }), /At least one/);
  await assert.rejects(run({ cases: [tiny, tiny] }), /Duplicate comparison case/);
  await assert.rejects(run({ roundTrips: ['binary'] }), /Unknown or duplicate/);
  await assert.rejects(run({ tolerance: NaN }), /tolerances/);
  await assert.rejects(run({ referenceRuntime: {} }), /classic CTA namespace/);
});

test('CLI rejects a missing output argument before writing reports into the current directory', async () => {
  await assert.rejects(main(['--out']), /Missing value for --out/);
  await assert.rejects(main(['--out', '--case', 'walk']), /Missing value for --out/);
  for (const option of ['--spacing', '--duration', '--fps', '--case']) await assert.rejects(main([option]), /Missing value/);
});
