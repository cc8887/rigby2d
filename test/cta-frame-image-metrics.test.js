// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareFrameImages } from '../src/extensions/cta/frame-image-metrics.js';
function frame(x, color = [40, 80, 160, 255], width = 50) {
  const data = new Uint8ClampedArray(width * 20 * 4);
  for (let row = 5; row < 15; row++) for (let col = x; col < x + 10; col++) data.set(color, (row * width + col) * 4);
  return { width, height: 20, data };
}
test('frame image oracle measures identical nonempty frames exactly and rejects blank agreement', () => {
  const result = compareFrameImages(frame(5), frame(5));
  assert.equal(result.passed, true); assert.equal(result.iou, 1); assert.equal(result.foregroundPixels, 100);
  assert.equal(result.alphaMAE, 0); assert.equal(result.colorMAE, 0); assert.equal(result.changedPixels, 0);
  const blank = frame(5); blank.data.fill(0);
  assert.equal(compareFrameImages(blank, blank).passed, false, 'two empty images must not prove a renderer worked');
});
test('frame image oracle catches spatial, color and missing-render regressions without background dilution', () => {
  for (const width of [50, 500]) {
    const reference = frame(5, [40, 80, 160, 255], width);
    const displaced = compareFrameImages(reference, frame(25, [40, 80, 160, 255], width));
    assert.equal(displaced.iou, 0); assert.equal(displaced.passed, false);
    assert.equal(displaced.alphaMAE, 1);
    const changed = compareFrameImages(reference, frame(5, [220, 30, 10, 255], width));
    assert.equal(changed.iou, 1); assert.ok(changed.colorMAE > .4); assert.equal(changed.passed, false);
    const blank = frame(5, [0, 0, 0, 0], width);
    assert.equal(compareFrameImages(reference, blank).passed, false);
  }
});
test('frame image validation rejects incomplete frames, mixed dimensions and invalid thresholds', () => {
  const valid = frame(5);
  assert.throws(() => compareFrameImages(valid, { ...valid, height: 21 }), /sizes/);
  assert.throws(() => compareFrameImages(valid, { ...valid, data: new Uint8Array(2) }), /exactly/);
  assert.throws(() => compareFrameImages(valid, valid, { minIoU: NaN }), /thresholds/);
});
