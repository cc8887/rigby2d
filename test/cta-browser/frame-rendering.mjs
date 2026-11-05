// SPDX-License-Identifier: MIT OR Apache-2.0
// Browser-only test helpers. Reference positions never enter native collection or drawing.
import { drawSkeletonGeometry } from '../../src/core/draw.js';
import { compareFrameImages } from '../../src/extensions/cta/frame-image-metrics.js';

export const MATCHED_GEOMETRY_LIMITS = Object.freeze({ minIoU: .99999, maxAlphaMAE: 1e-4, maxColorMAE: 1e-4 });
const UV_TOLERANCE = 1e-12;

export function collectNativeDraws(doc, pose, lookup) {
  const draws = [];
  drawSkeletonGeometry(doc, pose, lookup, (texture, blend, positions, uvs, triangles, light, dark) => {
    draws.push({ texture, blend, positions: Array.from(positions), uvs: Array.from(uvs),
      triangles: Array.from(triangles), light: Array.from(light), dark: dark ? Array.from(dark) : null });
  });
  return draws;
}

/** Check the emitted native mesh against the independent classic mesh. UV expectations are
 * derived from classic rest pixel positions, not geometry.uvs (which came from the target).
 * Triangle order is preserved; each triangle must reverse winding for the Y reflection.
 */
export function checkNativeDraws(draws, geometry) {
  const issues = [];
  if (draws.length !== 1) issues.push('expected-one-native-mesh-draw');
  const draw = draws[0];
  const expectedVertices = geometry.restVertices.length / 2;
  const expectedTriangles = geometry.triangles.length / 3;
  const vertexCount = draw ? draw.positions.length / 2 : 0;
  const triangleCount = draw ? draw.triangles.length / 3 : 0;
  const finite = !!draw && draw.positions.length === expectedVertices * 2 && draw.positions.every(Number.isFinite) && draw.uvs.every(Number.isFinite);
  if (!finite) issues.push('missing-or-invalid-native-positions');
  let uvMaxError = 0;
  let uvsMatch = !!draw && draw.uvs.length === geometry.restVertices.length;
  if (uvsMatch) for (let i = 0; i < draw.uvs.length; i++) {
    const expected = geometry.restVertices[i] / (i % 2 ? geometry.height : geometry.width);
    const difference = Math.abs(draw.uvs[i] - expected);
    if (!Number.isFinite(difference)) { uvsMatch = false; break; }
    uvMaxError = Math.max(uvMaxError, difference);
  }
  uvsMatch &&= uvMaxError <= UV_TOLERANCE;
  if (!uvsMatch) issues.push('native-uvs-differ-from-classic-rest-geometry');
  let topologyMatches = !!draw && draw.triangles.length === geometry.triangles.length;
  let windingMatches = topologyMatches;
  if (topologyMatches) for (let i = 0; i < geometry.triangles.length; i += 3) {
    const source = geometry.triangles.slice(i, i + 3);
    const actual = draw.triangles.slice(i, i + 3);
    if (actual.some((index) => !Number.isInteger(index) || index < 0 || index >= expectedVertices) ||
        source.slice().sort((a, b) => a - b).some((index, component) => index !== actual.slice().sort((a, b) => a - b)[component])) topologyMatches = false;
    const reflected = [source[0], source[2], source[1]];
    if (![0, 1, 2].some((offset) => actual.every((index, component) => index === reflected[(component + offset) % 3]))) windingMatches = false;
  }
  if (!topologyMatches) issues.push('native-triangle-order-or-topology-differs');
  if (!windingMatches) issues.push('native-winding-does-not-reflect-y');
  if (draw && (draw.blend !== 'normal' || draw.dark !== null || draw.light.length !== 4 || draw.light.some((n) => Math.abs(n - 1) > 1e-12))) issues.push('unexpected-native-blend-or-tint');
  return { passed: issues.length === 0, issues, drawCalls: draws.length, finite, vertexCount, expectedVertices,
    triangleCount, expectedTriangles, topologyMatches, windingMatches, uvsMatch,
    uvMaxError: uvsMatch || (draw && draw.uvs.length === geometry.restVertices.length) ? uvMaxError : null, uvTolerance: UV_TOLERANCE };
}

/** Match the classic flat-fill contract using only emitted native geometry. The common palette
 * is a test fixture, so this layer does not claim to verify texture filtering or palette authoring.
 * Native Y-up is converted back to classic pixels; reverse native winding for identical Canvas
 * path traversal. No source/reference positions or triangle indices are substituted here.
 */
export function drawMatchedGeometry(context, classicRenderer, draws, geometry) {
  const [ox, oy] = geometry.origin;
  let triangleOffset = 0;
  for (const draw of draws) {
    const points = [];
    for (let i = 0; i < draw.positions.length; i += 2) points.push({ x: draw.positions[i] + ox, y: oy - draw.positions[i + 1] });
    const triangles = [];
    for (let i = 0; i < draw.triangles.length; i += 3) triangles.push([draw.triangles[i], draw.triangles[i + 2], draw.triangles[i + 1]]);
    classicRenderer.drawMesh(context, { tris: triangles }, points,
      { fill: true, fillAlpha: 1, domColor: geometry.triangleBones.slice(triangleOffset, triangleOffset + triangles.length) });
    triangleOffset += triangles.length;
  }
}

export function runRenderingSelfTests({ reference, draws, geometry, classicRenderer, width, height }) {
  const checks = [];
  const clone = () => draws.map((draw) => ({ ...draw, positions: draw.positions.slice(), uvs: draw.uvs.slice(), triangles: draw.triangles.slice(), light: draw.light.slice() }));
  const imageOf = (candidate) => {
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true }); context.scale(.5, .5);
    drawMatchedGeometry(context, classicRenderer, candidate, geometry);
    return context.getImageData(0, 0, width, height);
  };
  const measure = (candidate) => {
    const contract = checkNativeDraws(candidate, geometry);
    const { heatmap, ...pixels } = compareFrameImages(reference, imageOf(candidate), MATCHED_GEOMETRY_LIMITS);
    return { contract, pixels, passed: contract.passed && pixels.passed };
  };
  const baseline = measure(draws);
  checks.push({ name: 'uncorrupted independently evaluated native geometry passes', passed: baseline.passed,
    contract: baseline.contract, pixels: baseline.pixels });
  const uv = clone(); uv[0].uvs[0] += .05;
  const badUV = measure(uv);
  checks.push({ name: 'wrong native UV fails the explicit UV contract', passed: !badUV.passed && !badUV.contract.uvsMatch, contract: badUV.contract });
  const missing = clone(); missing[0].triangles.splice(Math.floor(missing[0].triangles.length / 6) * 3);
  const badTriangles = measure(missing);
  checks.push({ name: 'missing native triangles fail topology and matched pixels', passed: !badTriangles.contract.topologyMatches && !badTriangles.pixels.passed,
    contract: badTriangles.contract, pixels: badTriangles.pixels });
  const empty = measure([]);
  checks.push({ name: 'empty native output fails contract and matched pixels', passed: !empty.contract.passed && !empty.pixels.passed, contract: empty.contract, pixels: empty.pixels });
  const shifted = clone(); for (const draw of shifted) for (let i = 0; i < draw.positions.length; i += 2) draw.positions[i] += 4;
  const badPosition = measure(shifted);
  checks.push({ name: 'two-pixel native vertex shift fails matched pixels', passed: !badPosition.pixels.passed, pixels: badPosition.pixels });
  const blank = imageOf([]);
  const { heatmap, ...blankMetrics } = compareFrameImages(blank, blank, MATCHED_GEOMETRY_LIMITS);
  checks.push({ name: 'two blank images cannot pass', passed: !blankMetrics.passed && blankMetrics.foregroundPixels === 0, pixels: blankMetrics });
  return { passed: checks.every((check) => check.passed), checks };
}
