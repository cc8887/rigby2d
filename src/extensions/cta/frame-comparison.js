// SPDX-License-Identifier: MIT OR Apache-2.0
// Migrated CTA demonstration versus native Rigby evaluation, not the proprietary CTA engine.
import { readSkeletonJson, writeSkeletonJson } from '../../core/interop.js';
import { Skeleton } from '../../core/model.js';
import { Pose } from '../../core/pose.js';
import { bakeReferenceMotion, createReferenceRig, REFERENCE_PIPELINE_DEFAULTS } from './reference-rig.js';

export const FRAME_COMPARISON_LABEL = 'Migrated CTA demo vs native Rigby';
const KEYS = [...Object.keys(REFERENCE_PIPELINE_DEFAULTS), 'targetL', 'targetR', 'boneStrength', 'spriteParts'];
const pick = (object) => Object.fromEntries(KEYS.filter((key) => object?.[key] !== undefined).map((key) => [key, object[key]]));
const flatten = (points) => points.flatMap((point) => [point.x, point.y]);
const copy = (object) => JSON.parse(JSON.stringify(object));

/** The complete sampling grid, including time zero and one unique exact final frame. */
export function comparisonFrameTimes(duration, fps) {
  if (!Number.isFinite(duration) || duration < 0 || !Number.isFinite(fps) || fps <= 0) throw new RangeError('duration/fps must be finite, duration >= 0 and fps > 0');
  const count = duration === 0 ? 0 : Math.max(1, Math.ceil(duration * fps - 1e-9));
  if (!Number.isSafeInteger(count) || count > 100000) throw new RangeError('too many comparison frames');
  return Array.from({ length: count + 1 }, (_, i) => i === count ? duration : i / fps);
}

/** Thirteen real-character cases. Controls are sampled identically on both sides. */
export function createDefaultFrameCases({ duration = 2, fps = 30 } = {}) {
  const base = { duration, fps };
  const motions = ['idle', 'walk', 'run', 'jump', 'wave', 'raise'].map((motion) => ({ ...base, id: motion, name: motion, motion }));
  const visemes = ['(None)', 'Ah', 'B_M_P', 'Ch_J', 'EE', 'Er', 'F_V', 'Ih', 'K_G', 'N_NG', 'Oh', 'R', 'S_Z', 'T_L_D', 'Th', 'W_OO'];
  return [...motions,
    { ...base, id: 'ffd', name: 'FFD lattice', motion: 'idle', effects: { useFFD: true, ffdAmp: 1.3, ffdRate: 2.2 } },
    { ...base, id: 'morph', name: 'Smile / blink morph', motion: 'idle', effects: { useMorph: true },
      pipeline: (time) => ({ smile: 0.5 + 0.5 * Math.sin(time * 3), blink: 0.5 + 0.5 * Math.cos(time * 6) }), controlPolicy: 'independent sinusoidal smile and blink' },
    { ...base, id: 'visemes-16', name: 'All 16 visemes', motion: 'idle', effects: { useViseme: true, visJaw: 1.2, visLips: 0.8, visTongue: 1.1 },
      pipeline: (time) => ({ viseme: visemes[Math.min(15, Math.floor(time / (duration || 1) * 16))] }), controlPolicy: '16 equal-duration named viseme segments including (None)' },
    { ...base, id: 'angle-sprite', name: 'Head projection and sprite table', motion: 'idle', effects: { useAngle: true, useSpriteAngle: true, parallax: 0.9 },
      pipeline: (time) => ({ headTurn: -180 + 360 * time / (duration || 1) }), controlPolicy: 'head turn -180 to +180 degrees' },
    { ...base, id: 'ik-stretch', name: 'Two-arm IK with stretching', motion: 'wave', effects: { useIK: true, chain: 'both', squash: true, autoFlip: true, ruleDeg: 35,
      targetL: { x: 160, y: 110 }, targetR: { x: 740, y: 360 }, boneStrength: { foreL: 0.5, foreR: 1.4, handL: 1.7, handR: 0.7 } } },
    { ...base, id: 'ik-lock', name: 'IK parent lock', motion: 'raise', effects: { useIK: true, chain: 'both', lockParent: true,
      targetL: { x: 380, y: 170 }, targetR: { x: 545, y: 210 } } },
    { ...base, id: 'spring-pins-combined', name: 'Sequential springs, pins and combined effects', motion: 'run', pinPoints: [[398, 42], [346, 332], [430, 250]],
      effects: { useSpring: true, springK: 21, springC: 3, useFFD: true, ffdAmp: 0.8, ffdRate: 3,
        useMorph: true, smile: 0.7, blink: 0.4, useViseme: true, viseme: 'Th', useAngle: true, useSpriteAngle: true, parallax: 0.8 },
      pipeline: (time) => ({ headTurn: 45 * Math.sin(time * 2) }), controlPolicy: 'fresh sequential ear springs; fixed source-vertex world pins; sinusoidal head turn' },
  ];
}

/** Native evaluator hook; coordinates are returned in the original demo's Y-down pixel space. */
export function sampleRigbyFrame({ doc, animation, time, origin = [430, 494] }) {
  const pose = new Pose(doc);
  pose.apply(doc, animation, time, 1);
  pose.updateWorld(doc);
  const metadata = doc.extra.cta.reference;
  const slot = doc.slotIndex(metadata.slotName), attachment = doc.attachment(slot, metadata.attachmentName, null);
  const vertices = pose.worldVertices(doc, slot, attachment).map((value, i) => i % 2 ? origin[1] - value : value + origin[0]);
  const raw = ([x, y]) => [x + origin[0], origin[1] - y];
  const bones = doc.bones.flatMap((bone, index) => bone.name === metadata.rootName ? [] : [{
    name: bone.name, joint: raw(pose.world[index].apply([0, 0])), tip: raw(pose.world[index].apply([bone.length, 0])),
  }]);
  return { time, vertices, bones };
}

function vertexMetrics(reference, actual) {
  const source = Array.from(reference ?? []), target = Array.from(actual ?? []);
  const complete = !!actual && target.length === source.length && source.length % 2 === 0;
  const finite = !!actual && source.every(Number.isFinite) && target.every(Number.isFinite);
  let max = 0, sum = 0, worstVertex = null;
  for (let i = 0; i + 1 < Math.min(source.length, target.length); i += 2) {
    const distance = Math.hypot(target[i] - source[i], target[i + 1] - source[i + 1]);
    if (distance > max) { max = distance; worstVertex = i / 2; }
    sum += distance * distance;
  }
  return { count: source.length / 2, actualCount: target.length / 2, complete, finite,
    max: complete && finite ? max : null, rms: complete && finite ? Math.sqrt(sum / (source.length / 2 || 1)) : null, worstVertex };
}

function boneMetrics(reference, actual) {
  const bones = Array.isArray(actual) ? actual : [];
  const target = new Map(bones.map((bone) => [bone?.name, bone]));
  let complete = !!actual && bones.length === reference.length && target.size === reference.length;
  let finite = !!actual, jointMax = 0, tipMax = 0, jointSum = 0, tipSum = 0, worstJoint = null, worstTip = null;
  for (const bone of reference) {
    const other = target.get(bone.name);
    if (!other || !Array.isArray(other.joint) || other.joint.length !== 2 || !Array.isArray(other.tip) || other.tip.length !== 2) { complete = false; finite = false; continue; }
    if (![...bone.joint, ...bone.tip, ...other.joint, ...other.tip].every(Number.isFinite)) { finite = false; continue; }
    const joint = Math.hypot(other.joint[0] - bone.joint[0], other.joint[1] - bone.joint[1]);
    const tip = Math.hypot(other.tip[0] - bone.tip[0], other.tip[1] - bone.tip[1]);
    jointSum += joint * joint; tipSum += tip * tip;
    if (joint > jointMax) { jointMax = joint; worstJoint = bone.name; }
    if (tip > tipMax) { tipMax = tip; worstTip = bone.name; }
  }
  return { count: reference.length, actualCount: bones.length, complete, finite,
    jointMax: complete && finite ? jointMax : null, tipMax: complete && finite ? tipMax : null,
    jointRms: complete && finite ? Math.sqrt(jointSum / (reference.length || 1)) : null,
    tipRms: complete && finite ? Math.sqrt(tipSum / (reference.length || 1)) : null, worstJoint, worstTip };
}

function measureFrame(reference, actual, { index, time, tolerance, topologyMatches, includeGeometry }) {
  const vertex = vertexMetrics(reference.vertices, actual?.vertices), bones = boneMetrics(reference.bones, actual?.bones);
  const timeError = Number.isFinite(actual?.time) ? Math.abs(actual.time - time) : null;
  const issues = [];
  if (!actual) issues.push('missing-target-frame');
  if (!topologyMatches) issues.push('mesh-topology-mismatch');
  if (!vertex.complete) issues.push('incomplete-vertices');
  if (!bones.complete) issues.push('incomplete-bones');
  if (!vertex.finite || !bones.finite) issues.push('non-finite-geometry');
  if (timeError === null || timeError > 1e-9) issues.push('sample-time-mismatch');
  if (vertex.max !== null && vertex.max > tolerance) issues.push('vertex-error');
  if (bones.jointMax !== null && bones.jointMax > tolerance) issues.push('bone-joint-error');
  if (bones.tipMax !== null && bones.tipMax > tolerance) issues.push('bone-tip-error');
  const result = { index, time, sampledTime: Number.isFinite(actual?.time) ? actual.time : null, timeError,
    passed: issues.length === 0, finite: vertex.finite && bones.finite, present: !!actual, issues, vertex, bones };
  if (includeGeometry) result.geometry = { referenceVertices: reference.vertices.slice(), actualVertices: actual?.vertices ? Array.from(actual.vertices) : null,
    referenceBones: copy(reference.bones), actualBones: actual?.bones ? copy(actual.bones) : null };
  return result;
}

function frameSeverity(frame) {
  if (!frame.finite || !frame.vertex.complete || !frame.bones.complete || frame.timeError === null || frame.timeError > 1e-9) return Infinity;
  return Math.max(frame.vertex.max, frame.bones.jointMax, frame.bones.tipMax);
}

function summarize(frames, tolerance) {
  let worst = null, score = -1;
  for (const frame of frames) {
    const error = frameSeverity(frame);
    if (error > score) { score = error; worst = frame; }
  }
  const first = frames.find((frame) => !frame.passed);
  const description = (frame) => frame ? { index: frame.index, time: frame.time, sampledTime: frame.sampledTime, timeError: frame.timeError,
    finite: frame.finite, present: frame.present, issues: frame.issues, vertex: frame.vertex, bones: frame.bones } : null;
  const maximum = (get) => frames.some((frame) => get(frame) === null) ? null : frames.reduce((value, frame) => Math.max(value, get(frame)), 0);
  return { passed: frames.every((frame) => frame.passed), finite: frames.every((frame) => frame.finite), tolerance,
    frameCount: frames.length, failedFrames: frames.filter((frame) => !frame.passed).length,
    firstFailure: description(first), worstFrame: description(worst), maxVertexError: maximum((frame) => frame.vertex.max),
    maxJointError: maximum((frame) => frame.bones.jointMax), maxTipError: maximum((frame) => frame.bones.tipMax) };
}

/**
 * Compare every vertex and bone endpoint at every baked sample, using an independent
 * classic-script namespace supplied by referenceFactory(caseConfig) or referenceRuntime.
 * No DOM, filesystem or global window is used here. The CLI supplies a Node vm reference.
 * sampleTarget(context) is injectable for another native evaluator or fault detection tests.
 * Geometry is optional; when included, case.target.snapshot can drive a native renderer.
 */
export async function compareReferenceFrames({ cases = createDefaultFrameCases(), referenceFactory, referenceRuntime,
  includeGeometry = false, meshOptions = { spacing: 24 }, tolerance = 1e-7, roundTripTolerance = 0.02,
  roundTrips = ['snapshot', 'json43'], sampleTarget = sampleRigbyFrame } = {}) {
  if (!referenceFactory && !referenceRuntime) throw new TypeError('An independent classic-script referenceFactory or referenceRuntime is required');
  if (!Array.isArray(cases) || !cases.length) throw new TypeError('At least one comparison case is required');
  for (const value of [tolerance, roundTripTolerance]) if (!Number.isFinite(value) || value < 0) throw new RangeError('Comparison tolerances must be finite and non-negative');
  if (!Array.isArray(roundTrips) || roundTrips.some((variant) => !['snapshot', 'json43'].includes(variant)) || new Set(roundTrips).size !== roundTrips.length) throw new RangeError('Unknown or duplicate round-trip variant');
  const report = { label: FRAME_COMPARISON_LABEL, coordinateSpace: 'original demo pixels, Y down', passed: true, finite: true,
    precision: { native: { tolerance, contract: 'same-time full geometry comparison' }, snapshot: { tolerance, contract: 'lossless snapshot; same sample times' },
      json43: { tolerance: roundTripTolerance, contract: 'lossy JSON 4.3 writer (including five-decimal key times); unchanged original sample times' } }, cases: [],
    totals: { cases: cases.length, frames: 0, vertexSamples: 0, boneEndpointSamples: 0, evaluations: 0, failedFrames: 0 }, firstFailure: null, worstFrame: null };
  const sourceMeshes = new WeakMap(), targetMeshes = new Map();
  let reportWorstError = -1;
  const ids = new Set();
  for (let caseIndex = 0; caseIndex < cases.length; caseIndex++) {
    const config = cases[caseIndex], id = config.id ?? `case-${caseIndex + 1}`;
    if (ids.has(id)) throw new RangeError(`Duplicate comparison case ID: ${id}`);
    ids.add(id);
    const duration = config.duration ?? config.dur ?? 2, fps = config.fps ?? 30, startTime = config.startTime ?? 0;
    const times = comparisonFrameTimes(duration, fps);
    if (!Number.isFinite(startTime) || startTime < 0) throw new RangeError('startTime must be finite and non-negative');
    const reference = referenceFactory ? await referenceFactory(config) : referenceRuntime;
    if (!reference?.mesh?.triangulate || !reference?.skin?.Pipeline) throw new TypeError('Reference factory must return the classic CTA namespace');
    // Match both triangulators explicitly; authoring's new independent-sprite
    // default must not silently change only the native side of this oracle.
    const triangulation = { splitParts: false, maskExpand: 14, ...meshOptions, ...config.meshOptions }, cacheKey = JSON.stringify(triangulation);
    if (!sourceMeshes.has(reference.mesh)) sourceMeshes.set(reference.mesh, new Map());
    const sourceCache = sourceMeshes.get(reference.mesh);
    if (!sourceCache.has(cacheKey)) sourceCache.set(cacheKey, reference.mesh.triangulate(triangulation));
    const sourceMesh = sourceCache.get(cacheKey);
    const rig = createReferenceRig({ ...triangulation, mesh: targetMeshes.get(cacheKey), name: `CTA comparison ${id}` });
    if (!targetMeshes.has(cacheKey)) targetMeshes.set(cacheKey, rig.mesh);
    const meta = rig.doc.extra.cta.reference;
    const pins = [...(config.pins ?? [])];
    for (const [x, y] of config.pinPoints ?? []) {
      let nearest = 0, distance = Infinity;
      rig.mesh.verts.forEach((point, index) => { const candidate = Math.hypot(point.x - x, point.y - y); if (candidate < distance) { distance = candidate; nearest = index; } });
      if (!pins.includes(nearest)) pins.push(nearest);
    }
    const baseOptions = { ...REFERENCE_PIPELINE_DEFAULTS, ...pick(config.options), ...pick(config.effects), ...pick(config), motion: config.motion ?? config.effects?.motion ?? config.options?.motion ?? 'walk',
      ...(config.pipeline && typeof config.pipeline === 'object' ? pick(config.pipeline) : {}) };
    const animation = bakeReferenceMotion(rig.doc, { ...baseOptions, duration, fps, startTime, pins, pipeline: typeof config.pipeline === 'function' ? config.pipeline : undefined, name: `comparison-${id}` });
    const topologyMatches = sourceMesh.verts.length === rig.mesh.verts.length && JSON.stringify(sourceMesh.tris) === JSON.stringify(rig.mesh.tris);
    const pipe = new reference.skin.Pipeline();
    pipe.setMesh(sourceMesh); pipe.setBinding(12, 200, 2);
    for (const pin of pins) pipe.pins.add(pin);
    const variants = [{ name: 'native', doc: rig.doc, animation, tolerance }];
    if (roundTrips.includes('snapshot')) {
      const doc = Skeleton.fromJson(rig.doc.toJson());
      variants.push({ name: 'snapshot', doc, animation: doc.animation(animation.name), tolerance });
    }
    if (roundTrips.includes('json43')) {
      const doc = readSkeletonJson(writeSkeletonJson(rig.doc, { version: '4.3' }).json).skeleton;
      variants.push({ name: 'json43', doc, animation: doc.animation(animation.name), tolerance: roundTripTolerance });
    }
    const variantFrames = Object.fromEntries(variants.map((variant) => [variant.name, []]));
    for (let index = 0; index < times.length; index++) {
      const time = times[index], sourceTime = startTime + time;
      const options = { ...baseOptions, ...(typeof config.pipeline === 'function' ? pick(config.pipeline(sourceTime, index)) : {}), dt: index ? time - times[index - 1] : 1 / fps };
      const source = pipe.deform(sourceTime, options);
      const expected = { vertices: flatten(source.verts), bones: reference.skin.BONES.map((bone) => ({ name: bone.n,
        joint: [source.fk.joints[bone.n].x, source.fk.joints[bone.n].y], tip: [source.fk.tips[bone.n].x, source.fk.tips[bone.n].y] })) };
      for (const variant of variants) {
        const actual = await sampleTarget({ ...variant, time, frameIndex: index, variant: variant.name, origin: meta.origin, caseConfig: config });
        variantFrames[variant.name].push(measureFrame(expected, actual, { index, time, tolerance: variant.tolerance, topologyMatches, includeGeometry: includeGeometry && variant.name === 'native' }));
      }
    }
    const native = summarize(variantFrames.native, tolerance);
    const result = { id, name: config.name ?? id, config: { duration, fps, startTime, meshOptions: triangulation, pipeline: copy(baseOptions), controlPolicy: config.controlPolicy ?? (typeof config.pipeline === 'function' ? 'caller-supplied animated controls' : null), pins },
      counts: { frames: times.length, vertices: sourceMesh.verts.length, bones: reference.skin.BONES.length, vertexSamples: times.length * sourceMesh.verts.length, boneEndpointSamples: times.length * reference.skin.BONES.length * 2, variants: variants.length },
      topologyMatches, ...native, native: { ...native }, frames: variantFrames.native, roundTrips: {}, target: { animationName: animation.name } };
    for (const variant of variants.slice(1)) {
      const summary = summarize(variantFrames[variant.name], variant.tolerance);
      result.roundTrips[variant.name] = { ...summary, frames: variantFrames[variant.name] };
      result.passed &&= summary.passed; result.finite &&= summary.finite;
    }
    const allFrames = variants.flatMap((variant) => variantFrames[variant.name].map((frame) => ({ variant: variant.name, frame })))
      .sort((a, b) => a.frame.index - b.frame.index);
    const failure = allFrames.find(({ frame }) => !frame.passed);
    result.firstFailure = failure ? { variant: failure.variant, ...summarize([failure.frame], tolerance).firstFailure } : null;
    let worstError = -1;
    for (const { variant, frame } of allFrames) {
      const error = frameSeverity(frame);
      if (error > worstError) {
        worstError = error;
        result.worstFrame = { variant, ...summarize([frame], tolerance).worstFrame };
      }
    }
    result.failedFrames = allFrames.filter(({ frame }) => !frame.passed).length;
    if (includeGeometry) {
      result.geometry = { triangles: sourceMesh.tris.flat(), uvs: rig.attachment.uvs.slice(), restVertices: flatten(sourceMesh.verts),
        width: rig.width, height: rig.height, origin: [...meta.origin], triangleBones: Array.from(rig.binding.triDom) };
      result.target.snapshot = rig.doc.toSnapshot();
    }
    report.cases.push(result);
    report.passed &&= result.passed; report.finite &&= result.finite;
    report.totals.frames += times.length;
    report.totals.vertexSamples += result.counts.vertexSamples;
    report.totals.boneEndpointSamples += result.counts.boneEndpointSamples;
    report.totals.evaluations += times.length * variants.length;
    report.totals.failedFrames += variants.reduce((sum, variant) => sum + variantFrames[variant.name].filter((frame) => !frame.passed).length, 0);
    if (!report.firstFailure && result.firstFailure) report.firstFailure = { caseId: id, ...result.firstFailure };
    if (worstError > reportWorstError) { reportWorstError = worstError; report.worstFrame = { caseId: id, ...result.worstFrame }; }
  }
  return report;
}
