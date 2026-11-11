// SPDX-License-Identifier: MIT OR Apache-2.0
/** Isolated CTA algorithm runtime. No global window, DOM, editor or assets required.
 * The optional stage registration exposes the original Canvas builders for tests
 * and custom demo hosts; app.js is intentionally confined to the iframe lab.
 */
import core from './vendor/core.js';
import mesh from './vendor/mesh.js';
import skin from './vendor/skin.js';
import multiangleEvidence from './vendor/evidence/multiangle.js';
import multiangle from './vendor/multiangle.js';
import facialEvidence from './vendor/evidence/facial.js';
import facial from './vendor/facial.js';
import springEvidence from './vendor/evidence/spring.js';
import spring from './vendor/spring.js';
import waveEvidence from './vendor/evidence/wave.js';
import wave from './vendor/wave.js';
import layersEvidence from './vendor/evidence/layers.js';
import layers from './vendor/layers.js';
import render from './vendor/render.js';
import stages from './vendor/stages.js';
import videomocap from './vendor/videomocap.js';
import mocap3d from './vendor/mocap3d.js';
import vmvideo from './vendor/vmvideo.js';

const algorithms = [core, mesh, skin, multiangleEvidence, multiangle, facialEvidence,
  facial, springEvidence, spring, waveEvidence, wave, layersEvidence, layers, videomocap, mocap3d, vmvideo];

export function createRuntime({ includeStages = false } = {}) {
  const CTA = {};
  for (const register of algorithms) register(CTA);
  if (includeStages) { render(CTA); stages(CTA); }
  return CTA;
}

export default createRuntime;
