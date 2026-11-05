// SPDX-License-Identifier: MIT OR Apache-2.0
// Pixel metrics for renderer comparisons. Errors are normalized over the foreground
// union, so a large empty background cannot hide an incorrect or missing character.
export const DEFAULT_IMAGE_LIMITS = Object.freeze({ minIoU: .975, maxAlphaMAE: .04, maxColorMAE: .06 });

export function compareFrameImages(reference, actual, limits = DEFAULT_IMAGE_LIMITS) {
  if (!reference || !actual || !Number.isInteger(reference.width) || reference.width < 1 || !Number.isInteger(reference.height) || reference.height < 1 ||
      reference.width !== actual.width || reference.height !== actual.height) throw new RangeError('Frame image sizes must be equal positive integer dimensions');
  const count = reference.width * reference.height;
  for (const frame of [reference, actual]) {
    if (!(frame.data instanceof Uint8Array || frame.data instanceof Uint8ClampedArray) || frame.data.length !== count * 4) throw new TypeError('Frame image must contain exactly width*height RGBA bytes');
  }
  const policy = { ...DEFAULT_IMAGE_LIMITS, ...limits };
  if (![policy.minIoU, policy.maxAlphaMAE, policy.maxColorMAE].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) throw new RangeError('Image thresholds must be finite unit-range values');
  let intersection = 0, union = 0, alphaError = 0, colorError = 0, changedPixels = 0, maximumByteDifference = 0;
  const heatmap = new Uint8ClampedArray(count * 4);
  for (let p = 0; p < count; p++) {
    const i = p * 4, a = reference.data[i + 3] / 255, b = actual.data[i + 3] / 255;
    const ra = reference.data[i + 3] >= 128, rb = actual.data[i + 3] >= 128;
    if (ra && rb) intersection++;
    if (ra || rb) union++;
    let error = Math.abs(a - b);
    if (a > 0 || b > 0) {
      alphaError += error;
      for (let c = 0; c < 3; c++) {
        const d = Math.abs(reference.data[i + c] / 255 * a - actual.data[i + c] / 255 * b);
        colorError += d; error = Math.max(error, d);
      }
    }
    maximumByteDifference = Math.max(maximumByteDifference, error * 255);
    if (error > 1 / 255) changedPixels++;
    heatmap[i] = Math.min(255, Math.round(error * 8 * 255));
    heatmap[i + 1] = Math.min(255, Math.round(error * 2 * 255));
    heatmap[i + 2] = 24; heatmap[i + 3] = 255;
  }
  const iou = union ? intersection / union : 0;
  const alphaMAE = union ? alphaError / union : 0;
  const colorMAE = union ? colorError / (union * 3) : 0;
  return { width: reference.width, height: reference.height, foregroundPixels: union, intersectionPixels: intersection,
    iou, alphaMAE, colorMAE, changedPixels, maximumByteDifference, limits: policy,
    passed: union > 0 && iou >= policy.minIoU && alphaMAE <= policy.maxAlphaMAE && colorMAE <= policy.maxColorMAE,
    heatmap };
}
