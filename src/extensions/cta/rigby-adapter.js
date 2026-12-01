// SPDX-License-Identifier: MIT OR Apache-2.0
// CTA authoring operations expressed as ordinary Rigby data. No editor, renderer or global state.
// Coordinates are Rigby's Y-up pixels; angles in the public API are degrees unless named radians.

import { Animation, BONE_CHANNELS, makeKey } from '../../core/animation.js';
import { invalidateConstraints } from '../../core/constraints.js';
import { LINEAR, STEPPED } from '../../core/curve.js';
import { autoWeights, normalizeWeights } from '../../core/meshgeom.js';
import { uniqueName } from '../../core/model.js';
import { Pose, applyDrawOrder } from '../../core/pose.js';
import { createRuntime } from './runtime.js';

const RAD = Math.PI / 180;
const MAX_SAMPLES = 100001;
const finite = (n, label) => {
  if (!Number.isFinite(n)) throw new TypeError(`${label} must be finite`);
  return n;
};

function indexOf(list, ref, label) {
  const i = typeof ref === 'string' ? list.findIndex((x) => x.name === ref) : ref;
  if (!Number.isInteger(i) || i < 0 || i >= list.length) throw new RangeError(`Unknown ${label}: ${ref}`);
  return i;
}

function checkSkeleton(sk) {
  if (!sk || typeof sk.validate !== 'function') throw new TypeError('A Rigby Skeleton is required');
  const error = sk.validate();
  if (error) throw new Error(error);
}

function invert(matrix, label) {
  if (!matrix || Math.abs(matrix.determinant()) < 1e-12) throw new RangeError(`${label} has a singular transform`);
  return matrix.inverse();
}

function pointsOf(points, label = 'vertices') {
  if (!Array.isArray(points) && !ArrayBuffer.isView(points)) throw new TypeError(`${label} must be an array`);
  const input = Array.from(points);
  const out = input.length && typeof input[0] === 'object'
    ? input.flatMap((p) => Array.isArray(p) ? p : [p?.x, p?.y])
    : input;
  if (out.length % 2 || !out.every(Number.isFinite)) throw new TypeError(`${label} must contain finite x/y pairs`);
  return out;
}

function timesOf(options, frames = null) {
  let times;
  if (frames) times = frames.map((f) => f.time);
  else if (options.times !== undefined) times = Array.from(options.times);
  else {
    const duration = finite(options.duration ?? 1, 'duration');
    const fps = finite(options.fps ?? 30, 'fps');
    if (duration < 0 || fps <= 0 || duration * fps > MAX_SAMPLES - 1) throw new RangeError('Invalid duration or fps (too many samples)');
    const count = Math.ceil(duration * fps);
    times = Array.from({ length: count + 1 }, (_, i) => i === count ? duration : i / fps);
  }
  if (!times.length || times.length > MAX_SAMPLES || times.some((t, i) => !Number.isFinite(t) || t < 0 || (i && t <= times[i - 1]))) {
    throw new RangeError('Sample times must be finite, nonnegative and strictly increasing');
  }
  return times;
}

function animationFor(sk, ref, fallback) {
  if (ref instanceof Animation) {
    if (sk.animations.some((a) => a !== ref && a.name === ref.name)) throw new Error(`Animation '${ref.name}' already exists`);
    return ref;
  }
  if (ref !== undefined && (typeof ref !== 'string' || !ref.trim())) throw new TypeError('animation must be a name or Animation');
  return new Animation(uniqueName(ref ?? fallback, (name) => sk.animations.some((a) => a.name === name)));
}

function commitAnimation(sk, animation, times) {
  animation.duration = Math.max(animation.duration, times.at(-1));
  if (!sk.animations.includes(animation)) sk.animations.push(animation);
  invalidateConstraints(sk); // sliders resolve animations by index, including newly authored clips
}

function poseAt(sk, animation, time) {
  const pose = new Pose(sk);
  pose.apply(sk, animation, time, 1);
  pose.updateWorld(sk);
  return pose;
}

function meshOf(sk, options) {
  const slot = indexOf(sk.slots, options.slot, 'slot');
  const name = options.attachment ?? sk.slots[slot].attachment;
  const skin = options.skin === undefined ? sk.skin : options.skin;
  const attachment = sk.attachment(slot, name, skin);
  if (!attachment || !['mesh', 'linkedmesh'].includes(attachment.type)) throw new TypeError(`'${name}' is not a mesh attachment`);
  const source = sk.meshSource(slot, attachment);
  if (!source) throw new Error(`Linked mesh '${name}' has no source mesh`);
  const count = source.uvs?.length / 2;
  if (!Number.isInteger(count) || count < 3 || (source.weights ? source.weights.length !== count : source.vertices?.length !== count * 2)) {
    throw new Error('Mesh vertices and UVs have incompatible lengths');
  }
  if (!source.uvs.every(Number.isFinite) || (!source.weights && !source.vertices.every(Number.isFinite)) || !Array.isArray(source.triangles) || source.triangles.length % 3 || source.triangles.some((v) => !Number.isInteger(v) || v < 0 || v >= count)) throw new Error('Mesh geometry must contain finite vertices, UVs and valid triangle indices');
  if (source.weights) for (const weights of source.weights) {
    if (!weights.length || weights.some((w) => ![w.x, w.y, w.weight].every(Number.isFinite) || w.weight < 0 || !Number.isInteger(w.bone) || !sk.bones[w.bone]) || weights.reduce((n, w) => n + w.weight, 0) <= 1e-12) {
      throw new Error('Mesh influences must reference bones and have finite coordinates and positive total weight');
    }
  }
  const sourceSkin = sk.slots[slot].attachments.includes(source) ? null : sk.skins.find((s) => s.slots.some((entry) => entry.slot === slot && entry.attachments.includes(source)))?.name;
  if (sourceSkin === undefined) throw new Error('Mesh source is not owned by a skeleton skin');
  return { slot, skin, sourceSkin, attachment, source, count };
}

// World vertices without an existing deform timeline. Baking replaces only the requested target.
function undeformed(sk, pose, slot, source) {
  if (!source.weights) return source.vertices.flatMap((_, i, v) => i % 2 ? [] : pose.world[sk.slots[slot].bone].apply([v[i], v[i + 1]]));
  return source.weights.flatMap((weights) => {
    let x = 0;
    let y = 0;
    for (const w of weights) {
      const p = pose.world[w.bone].apply([w.x, w.y]);
      x += p[0] * w.weight;
      y += p[1] * w.weight;
    }
    return [x, y];
  });
}

/**
 * Bind one explicitly selected mesh to named/indexed bones with at most two influences by default.
 * Preserves setup world geometry, UVs, triangles and other attachments. Existing deform timelines
 * require replaceDeform:true because changing influences changes their coordinate layout.
 * Linked meshes require allowShared:true to edit their shared source geometry deliberately.
 * options: {slot, attachment?, skin?, bones:[name|index,...], maxInfluences?:1|2|3|4,
 *           replaceDeform?:false, allowShared?:false}. Returns {slot, attachment, vertices, bones}.
 */
export function bindMeshToBones(sk, options) {
  checkSkeleton(sk);
  const info = meshOf(sk, options);
  if (info.attachment !== info.source && !options.allowShared) throw new Error('Binding a linked mesh changes shared geometry; pass allowShared:true explicitly');
  const refs = options.bones;
  if (!Array.isArray(refs) || !refs.length) throw new RangeError('At least one binding bone is required');
  const bones = refs.map((b) => indexOf(sk.bones, b, 'bone'));
  if (new Set(bones).size !== bones.length) throw new RangeError('Binding bones must be distinct');
  const max = options.maxInfluences ?? 2;
  if (!Number.isInteger(max) || max < 1 || max > 4) throw new RangeError('maxInfluences must be 1..4');
  const affected = sk.animations.flatMap((a) => a.deform.filter((t) => t.slot === info.slot && t.attachment === info.source.name && (t.skin ?? null) === info.sourceSkin).map((timeline) => ({ animation: a, timeline })));
  if (affected.length && !options.replaceDeform) throw new Error('Mesh has deform timelines; bind before baking or pass replaceDeform:true');
  const pose = new Pose(sk);
  const inverses = new Map(bones.map((b) => [b, invert(pose.world[b], sk.bones[b].name)]));
  const flat = undeformed(sk, pose, info.slot, info.source);
  const points = [];
  for (let i = 0; i < flat.length; i += 2) points.push([flat[i], flat[i + 1]]);
  const segments = bones.map((b) => ({ bone: b, from: pose.world[b].apply([0, 0]), to: pose.world[b].apply([sk.bones[b].length, 0]) }));
  const weights = autoWeights(points, segments).map((ws, i) => normalizeWeights(ws, max).map((w) => {
    const [x, y] = inverses.get(w.bone).apply(points[i]);
    return { ...w, x, y };
  }));
  info.source.weights = weights;
  info.source.vertices = null;
  for (const { animation, timeline } of affected) animation.deform.splice(animation.deform.indexOf(timeline), 1);
  return { slot: info.slot, attachment: info.source.name, vertices: info.count, bones: bones.map((b) => sk.bones[b].name), removedDeformTimelines: affected.length };
}

/**
 * Bake arbitrary FFD/Morph results into native deform keys. sample(time, context) returns absolute
 * WORLD target vertices, flat [x,y,...], pairs or {x,y} objects. context is {skeleton, pose, slot,
 * attachment, restVertices, vertices}: restVertices is the setup world mesh, vertices is the
 * undeformed world mesh with this animation's bone transforms at time. Arrays belong to the call.
 * Alternatively frames:[{time,vertices}] supplies the same world targets. Sample times come from
 * times:[seconds] or duration/fps. Pins are indices (held at setup world positions), or
 * {vertex,position:[worldX,worldY]}. Each weighted influence receives its own bone-local delta;
 * pins therefore stay at their world targets at the baked frames, including under rotated bones.
 * Between frames native interpolation is approximate, so choose fps for the required accuracy.
 * animation:string creates a unique clip; an Animation instance edits only its matching deform.
 * Linked geometry writes its parent's deform timeline when deform is inherited (native behavior).
 */
export function bakeMeshDeform(sk, options) {
  checkSkeleton(sk);
  const info = meshOf(sk, options);
  if (info.attachment.type === 'linkedmesh' && info.attachment.deform === false) throw new Error('This linked mesh disables deform inheritance; enable it or bake its source mesh');
  const frames = options.frames;
  if (frames !== undefined && (!Array.isArray(frames) || !frames.length)) throw new TypeError('frames must be a nonempty array');
  if (!frames && typeof options.sample !== 'function') throw new TypeError('A sample function or frames is required');
  const times = timesOf(options, frames);
  const animation = animationFor(sk, options.animation, 'cta_deform');
  const restVertices = undeformed(sk, new Pose(sk), info.slot, info.source);
  const pins = (options.pins ?? []).map((pin) => {
    const vertex = typeof pin === 'number' ? pin : pin.vertex;
    if (!Number.isInteger(vertex) || vertex < 0 || vertex >= info.count) throw new RangeError(`Unknown pin vertex: ${vertex}`);
    const position = typeof pin === 'number' || pin.position === undefined ? restVertices.slice(vertex * 2, vertex * 2 + 2) : pointsOf(pin.position, 'pin position');
    if (position.length !== 2) throw new TypeError('A pin position must have one x/y pair');
    return { vertex, position };
  });
  const keys = times.map((time, frameIndex) => {
    const pose = poseAt(sk, animation, time);
    const vertices = undeformed(sk, pose, info.slot, info.source);
    const value = frames ? frames[frameIndex].vertices : options.sample(time, { skeleton: sk, pose, slot: info.slot, attachment: info.attachment, restVertices: restVertices.slice(), vertices: vertices.slice() });
    const targets = pointsOf(value);
    if (targets.length !== info.count * 2) throw new RangeError('Sample vertex count differs from the mesh');
    for (const pin of pins) targets.splice(pin.vertex * 2, 2, ...pin.position);
    const deltas = [];
    if (info.source.weights) {
      const inverses = new Map();
      info.source.weights.forEach((weights, vertex) => {
        const sum = weights.reduce((n, w) => n + w.weight, 0);
        const change = [(targets[vertex * 2] - vertices[vertex * 2]) / sum, (targets[vertex * 2 + 1] - vertices[vertex * 2 + 1]) / sum];
        for (const w of weights) {
          if (!inverses.has(w.bone)) inverses.set(w.bone, invert(pose.world[w.bone], sk.bones[w.bone].name));
          deltas.push(...inverses.get(w.bone).applyVector(change));
        }
      });
    } else {
      const inverse = invert(pose.world[sk.slots[info.slot].bone], sk.slots[info.slot].name);
      for (let i = 0; i < targets.length; i += 2) deltas.push(...inverse.applyVector([targets[i] - vertices[i], targets[i + 1] - vertices[i + 1]]));
    }
    return makeKey(time, { offset: 0, vertices: deltas });
  });
  // The native Pose map keys deforms by slot/attachment; retain skin in the serialized timeline.
  const attachment = info.source.name;
  const existing = animation.deform.find((t) => t.slot === info.slot && t.attachment === attachment && (t.skin ?? null) === info.sourceSkin);
  if (existing) existing.keys = keys;
  else animation.deform.push({ skin: info.sourceSkin, slot: info.slot, attachment, keys });
  commitAnimation(sk, animation, times);
  return { animation, name: animation.name, slot: info.slot, attachment, keys: keys.length, vertices: info.count, pins: pins.length };
}

/** World-space additive morph targets: [{deltas:[dx,dy,...],weight:number|(time)=>number}]. */
export function bakeMeshMorph(sk, options) {
  checkSkeleton(sk);
  const info = meshOf(sk, options);
  if (!Array.isArray(options.targets) || !options.targets.length) throw new RangeError('Morph targets are required');
  const targets = options.targets.map((target) => {
    const deltas = pointsOf(target.deltas, 'morph deltas');
    if (deltas.length !== info.count * 2) throw new RangeError('Morph vertex count differs from the mesh');
    if (target.weight !== undefined && typeof target.weight !== 'function') finite(target.weight, 'morph weight');
    return { deltas, weight: target.weight ?? 1 };
  });
  return bakeMeshDeform(sk, { ...options, frames: undefined, sample: (time, context) => {
    const out = context.vertices.slice();
    for (const target of targets) {
      const weight = finite(typeof target.weight === 'function' ? target.weight(time) : target.weight, 'morph weight');
      for (let i = 0; i < out.length; i++) out[i] += target.deltas[i] * weight;
    }
    return out;
  } });
}

/**
 * General-purpose CTA bilinear FFD, with an explicit world lattice {box:{x0,y0,x1,y1},cols,rows}.
 * displacements is an array or (time,context)=>array of (cols+1)*(rows+1) world delta pairs.
 * Other options match bakeMeshDeform, including pins and time sampling.
 */
export function bakeMeshFFD(sk, options) {
  const lattice = options.lattice;
  if (!lattice || !Number.isInteger(lattice.cols) || !Number.isInteger(lattice.rows) || lattice.cols < 1 || lattice.rows < 1 || lattice.cols > 128 || lattice.rows > 128) throw new RangeError('FFD lattice needs cols/rows in 1..128');
  const box = lattice.box;
  if (!box || ![box.x0, box.y0, box.x1, box.y1].every(Number.isFinite) || box.x1 <= box.x0 || box.y1 <= box.y0) throw new RangeError('FFD lattice needs a nonempty finite box');
  const skin = createRuntime().skin;
  const grid = skin.buildLattice({ ...box }, lattice.cols, lattice.rows);
  return bakeMeshDeform(sk, { ...options, frames: undefined, sample: (time, context) => {
    const flat = pointsOf(typeof options.displacements === 'function' ? options.displacements(time, context) : options.displacements, 'FFD displacements');
    if (flat.length !== (lattice.cols + 1) * (lattice.rows + 1) * 2) throw new RangeError('FFD displacement count differs from its lattice');
    const disp = [];
    for (let i = 0; i < flat.length; i += 2) disp.push({ x: flat[i], y: flat[i + 1] });
    const vertices = [];
    for (let i = 0; i < context.vertices.length; i += 2) vertices.push({ x: context.vertices[i], y: context.vertices[i + 1] });
    skin.applyFFD(vertices, grid, disp);
    return vertices;
  } });
}

/**
 * Bake S16 path/easing into native translation keys. path contains world x/y pairs by default;
 * space:'local' means absolute positions in the bone parent's coordinates. Bone keys remain
 * relative to setup. easing is one of CTA's 36 names/ids (default TT_LINEAR). duration/fps or
 * explicit times choose samples; reverse reverses progress. threshold optionally simplifies
 * path points using CTA's relative bounding-diagonal tolerance. No demo bone names are assumed.
 */
export function bakeBonePath(sk, options) {
  checkSkeleton(sk);
  const bone = indexOf(sk.bones, options.bone, 'bone');
  const flat = pointsOf(options.path, 'path');
  if (flat.length < 2) throw new RangeError('The path needs at least one point');
  if (options.space !== undefined && !['world', 'local'].includes(options.space)) throw new RangeError('Path space must be world or local');
  const times = timesOf(options);
  const duration = finite(options.duration ?? times.at(-1), 'duration');
  if (duration <= 0) throw new RangeError('Path duration must be positive');
  const wave = createRuntime().wave;
  let path = [];
  for (let i = 0; i < flat.length; i += 2) path.push({ x: flat[i], y: flat[i + 1] });
  if (options.threshold !== undefined) path = wave.simplifyPath(path, options.threshold);
  const animation = animationFor(sk, options.animation, 'cta_path');
  const setup = sk.bones[bone].setup;
  const parent = sk.bones[bone].parent;
  const keys = times.map((time) => {
    let progress = wave.ease(options.easing ?? options.ease ?? 'TT_LINEAR', Math.min(1, time / duration));
    if (options.wave) progress = (wave.waveform(progress, options.wave).value + 1) / 2;
    if (options.reverse) progress = 1 - progress;
    const point = wave.samplePath(path, progress);
    let local = [point.x, point.y];
    if ((options.space ?? 'world') === 'world' && parent !== null) local = invert(poseAt(sk, animation, time).world[parent], sk.bones[parent].name).apply(local);
    const easing = options.easing ?? options.ease ?? 'TT_LINEAR';
    return makeKey(time, [local[0] - setup.x, local[1] - setup.y], easing === 'TT_STEP' || Number(easing) === 1 ? STEPPED : LINEAR);
  });
  const timeline = animation.boneTimelineMut(bone);
  timeline.translate = keys;
  timeline.translateX = [];
  timeline.translateY = [];
  commitAnimation(sk, animation, times);
  return { animation, name: animation.name, bone, keys: keys.length, pathPoints: path.length, easing: options.easing ?? options.ease ?? 'TT_LINEAR' };
}

/**
 * Bake S15 into native keys on one bone or a direct parent-to-child bones chain. Without frames,
 * options {duration,fps,mode:0|1|2,preset,target:degrees|(time,index)=>degrees,parameters:{...}}
 * use an isolated CTA spring simulation. targetRotation (radians, number/array/function) is an
 * alternative to target. Positive bone lengths are required (or explicit lengths). Rest frames
 * come from this rig. Translation/scale presets also author their native channels by default;
 * set includeTranslationScale:false for rotation only. Solver offsets use world pixels.
 * Explicit frames:[{time,value:relativeDegrees}] or [{time,values:[relativeDegrees,...]}] skip
 * simulation. Such frames can include translates:[[dx,dy],...], scales:[[sx,sy],...] relative
 * to setup. No source/demo skeleton mapping is inferred. Returns the authored animation/report.
 */
export function bakeSpringRotation(sk, options) {
  checkSkeleton(sk);
  if (options.frames !== undefined && (!Array.isArray(options.frames) || !options.frames.length)) throw new TypeError('Spring frames must be a nonempty array');
  const bones = (options.bones ?? [options.bone]).map((b) => indexOf(sk.bones, b, 'bone'));
  if (!bones.length || new Set(bones).size !== bones.length) throw new RangeError('Spring bones must be nonempty and distinct');
  if (bones.some((b, i) => i && sk.bones[b].parent !== bones[i - 1])) throw new Error('Spring bones must be a direct parent-to-child chain');
  if (options.target !== undefined && options.targetRotation !== undefined) throw new Error('Specify target (degrees) or targetRotation (radians)');
  const times = timesOf(options, options.frames);
  const animation = animationFor(sk, options.animation, 'cta_spring');
  let frames;
  if (options.frames) frames = options.frames.map((frame) => {
    const values = frame.values ?? (bones.length === 1 ? [frame.value] : null);
    if (!Array.isArray(values) || values.length !== bones.length || !values.every(Number.isFinite)) throw new TypeError('Spring frames need a finite rotation value per bone');
    const checkVectors = (list, label) => {
      if (list === undefined) return undefined;
      if (!Array.isArray(list) || list.length !== bones.length) throw new TypeError(`${label} needs one pair per bone`);
      return list.map((p) => {
        const pair = pointsOf(p, label);
        if (pair.length !== 2) throw new TypeError(`${label} needs x/y pairs`);
        return pair;
      });
    };
    return { time: frame.time, values: values.slice(), translates: checkVectors(frame.translates, 'translates'), scales: checkVectors(frame.scales, 'scales') };
  });
  else {
    const spring = createRuntime().spring;
    const lengths = options.lengths ?? bones.map((b) => sk.bones[b].length);
    if (lengths.length !== bones.length) throw new RangeError('Spring lengths must match bones');
    const chain = spring.createChain(lengths);
    const setupPose = new Pose(sk);
    chain.nodes.forEach((node, i) => { node.restAngle = (i ? sk.bones[bones[i]].setup.rotation : setupPose.world[bones[i]].rotation()) * RAD; });
    const parameters = { ...options.parameters, mode: options.mode ?? options.parameters?.mode ?? 1, preset: options.preset ?? options.parameters?.preset ?? 'Default' };
    const blendCurve = parameters.blendCurve ?? Number(spring.settings.ChainSetting.Root_AnimationBlend_CurveType);
    let previous = 0;
    frames = times.map((time) => {
      const pose = poseAt(sk, animation, time);
      const targets = bones.map((_, i) => {
        let value = options.targetRotation ?? options.target ?? 30;
        value = typeof value === 'function' ? value(time, i) : Array.isArray(value) ? value[i] : value;
        return finite(value, 'spring target') * (options.targetRotation === undefined ? RAD : 1);
      });
      spring.simulate({ ...parameters, targetRotation: targets }, chain, time - previous);
      previous = time;
      const values = chain.nodes.map((node, i) => {
        const blend = spring.curveDist(bones.length === 1 ? 0 : i / (bones.length - 1), blendCurve);
        return pose.local[bones[i]].rotation - sk.bones[bones[i]].setup.rotation + ((1 - blend) * node.rotation + blend * targets[i]) / RAD;
      });
      const frame = { time, values };
      if (options.includeTranslationScale !== false && (spring.presets[parameters.preset].translate || parameters.translate)) {
        frame.translates = chain.nodes.map((node, i) => {
          const b = bones[i];
          const parent = sk.bones[b].parent;
          const delta = parent === null ? [node.offset.x, node.offset.y] : invert(pose.world[parent], sk.bones[parent].name).applyVector([node.offset.x, node.offset.y]);
          return [pose.local[b].x - sk.bones[b].setup.x + delta[0], pose.local[b].y - sk.bones[b].setup.y + delta[1]];
        });
        frame.scales = chain.nodes.map((node, i) => {
          const b = bones[i];
          const setup = sk.bones[b].setup;
          if (Math.abs(setup.scale_x) < 1e-12 || Math.abs(setup.scale_y) < 1e-12) throw new RangeError('Spring scale cannot be baked onto zero setup scale');
          return [pose.local[b].scale_x / setup.scale_x * node.scale, pose.local[b].scale_y / setup.scale_y];
        });
      }
      return frame;
    });
  }
  for (const frame of frames) {
    if (!frame.values.every(Number.isFinite) || [frame.translates, frame.scales].some((list) => list && list.some((pair) => !pair.every(Number.isFinite)))) throw new RangeError('Spring parameters produced non-finite keys');
  }
  bones.forEach((b, i) => {
    const timeline = animation.boneTimelineMut(b);
    timeline.rotate = frames.map((f) => makeKey(f.time, f.values[i]));
    if (frames.some((f) => f.translates)) {
      timeline.translate = frames.map((f) => makeKey(f.time, f.translates?.[i] ?? [0, 0]));
      timeline.translateX = [];
      timeline.translateY = [];
    }
    if (frames.some((f) => f.scales)) {
      timeline.scale = frames.map((f) => makeKey(f.time, f.scales?.[i] ?? [1, 1]));
      timeline.scaleX = [];
      timeline.scaleY = [];
    }
  });
  commitAnimation(sk, animation, times);
  return { animation, name: animation.name, bones: bones.map((b) => sk.bones[b].name), keys: frames.length * bones.length, channels: frames.some((f) => f.translates) ? ['rotate', 'translate', 'scale'] : ['rotate'] };
}

function reducedKeys(keys, tolerance, valueOf = (k) => Array.isArray(k.value) ? k.value : [k.value]) {
  if (keys.length < 3) return keys.slice();
  if (keys.some((k, i) => !Number.isFinite(k.time) || (i && k.time <= keys[i - 1].time))) return keys.slice();
  const values = keys.map(valueOf);
  if (values.some((v) => !Array.isArray(v) || !v.length || !v.every(Number.isFinite) || v.length !== values[0].length)) return keys.slice();
  // Only remove linear keys. Both ends of a stepped/bezier interval remain exact.
  const fixed = new Set([0, keys.length - 1]);
  keys.forEach((key, i) => { if (key.curve && key.curve !== LINEAR) { fixed.add(i); if (i + 1 < keys.length) fixed.add(i + 1); } });
  const boundaries = [...fixed].sort((a, b) => a - b);
  const keep = new Set(boundaries);
  const stack = boundaries.slice(1).map((b, i) => [boundaries[i], b]);
  while (stack.length) {
    const [a, b] = stack.pop();
    let worst = tolerance;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const progress = (keys[i].time - keys[a].time) / (keys[b].time - keys[a].time);
      const error = Math.max(...values[i].map((v, c) => Math.abs(v - (values[a][c] + (values[b][c] - values[a][c]) * progress))));
      if (error > worst) { worst = error; at = i; }
    }
    if (at >= 0) { keep.add(at); stack.push([a, at], [at, b]); }
  }
  return [...keep].sort((a, b) => a - b).map((i) => keys[i]);
}

/**
 * S10 reduction of native numeric bone/slot/deform keys. The maximum component error is bounded
 * by tolerance at all original linear keys; stepped/bezier intervals and unknown timelines are
 * retained. Deform keys are expanded before comparison. animation must name an EXISTING clip or
 * be its Animation instance. channels optionally limits bone channels. Returns before/after.
 */
export function reduceAnimationCurves(sk, options) {
  checkSkeleton(sk);
  const animation = typeof options.animation === 'string' ? sk.animation(options.animation) : options.animation;
  if (!(animation instanceof Animation)) throw new Error('An existing animation is required');
  const tolerance = finite(options.tolerance ?? 0.1, 'tolerance');
  if (tolerance < 0) throw new RangeError('tolerance must be nonnegative');
  const channels = options.channels ?? BONE_CHANNELS.filter((ch) => ch !== 'inherit');
  if (!Array.isArray(channels) || channels.some((ch) => !BONE_CHANNELS.includes(ch))) throw new RangeError('Unknown bone channel');
  const edits = [];
  for (const t of animation.bones) for (const channel of channels) edits.push([t, channel, t[channel], reducedKeys(t[channel], tolerance)]);
  for (const t of animation.slots) for (const channel of ['color', 'rgb', 'alpha', 'rgba2', 'rgb2']) edits.push([t, channel, t[channel], reducedKeys(t[channel], tolerance)]);
  for (const t of animation.deform) {
    const n = t.keys.reduce((max, k) => Math.max(max, (k.value.offset ?? 0) + k.value.vertices.length), 0);
    const reduced = reducedKeys(t.keys, tolerance, (k) => {
      const out = new Array(n).fill(0);
      k.value.vertices.forEach((v, i) => { out[(k.value.offset ?? 0) + i] = v; });
      return out;
    });
    edits.push([t, 'keys', t.keys, reduced]);
  }
  let before = 0;
  let after = 0;
  for (const [timeline, channel, old, next] of edits) { before += old.length; after += next.length; timeline[channel] = next; }
  return { animation, name: animation.name, before, after, removed: before - after, tolerance };
}

/**
 * S13/Sprite explicit attachment mapping: views:{front:{slotName:attachmentName|null},...},
 * frames:[{time,view}], animation. Only mapped slots are edited; unknown views/attachments fail
 * before mutation. A missing slot mapping is left alone rather than guessing an asset name.
 */
export function bakeViewAttachments(sk, options) {
  checkSkeleton(sk);
  if (!Array.isArray(options.frames) || !options.frames.length) throw new TypeError('View frames are required');
  const times = timesOf(options, options.frames);
  if (!options.views || typeof options.views !== 'object') throw new TypeError('Explicit view mappings are required');
  const mapped = new Map();
  for (const [view, bySlot] of Object.entries(options.views)) {
    const entries = new Map();
    if (!bySlot || typeof bySlot !== 'object' || Array.isArray(bySlot)) throw new TypeError(`View '${view}' needs a slot mapping`);
    for (const [slotName, name] of Object.entries(bySlot)) {
      const slot = indexOf(sk.slots, slotName, 'slot');
      if (name !== null && (typeof name !== 'string' || !sk.attachment(slot, name, options.skin === undefined ? sk.skin : options.skin))) throw new Error(`Unknown attachment '${name}' for slot '${slotName}'`);
      entries.set(slot, name);
    }
    mapped.set(view, entries);
  }
  const keys = new Map();
  options.frames.forEach((frame) => {
    const entries = mapped.get(frame.view);
    if (!entries) throw new Error(`Unknown view '${frame.view}'`);
    for (const [slot, name] of entries) {
      if (!keys.has(slot)) keys.set(slot, frame.time > 0 ? [makeKey(0, sk.slots[slot].attachment, STEPPED)] : []);
      keys.get(slot).push(makeKey(frame.time, name, STEPPED));
    }
  });
  const animation = animationFor(sk, options.animation, 'cta_views');
  for (const [slot, list] of keys) animation.slotTimelineMut(slot).attachment = list;
  commitAnimation(sk, animation, times);
  return { animation, name: animation.name, slots: [...keys.keys()], keys: [...keys.values()].reduce((n, list) => n + list.length, 0) };
}

function slotOrder(sk, order) {
  if (!Array.isArray(order) || order.length !== sk.slots.length) throw new RangeError('Layer order must explicitly include every slot');
  const indices = order.map((s) => indexOf(sk.slots, s, 'slot'));
  if (new Set(indices).size !== indices.length) throw new RangeError('Layer order must contain each slot exactly once');
  return indices;
}

/**
 * Reorder setup slots, back-to-front, using the model's reference-remapping operation. Existing
 * explicit draw-order keys retain their pictured order by slot name; setup-order keys follow the
 * new setup order. Slot references in skins, deformation, clipping and animation remain valid.
 */
export function setLayerOrder(sk, options) {
  checkSkeleton(sk);
  const names = slotOrder(sk, options.order).map((i) => sk.slots[i].name);
  const keyedOrders = sk.animations.flatMap((a) => a.drawOrder.filter((key) => key.value?.length).map((key) => ({ key, names: applyDrawOrder(sk.slots.length, key.value).map((slot) => sk.slots[slot].name) })));
  names.forEach((name, to) => sk.moveSlot(sk.slotIndex(name), to));
  for (const saved of keyedOrders) {
    const positions = new Map(saved.names.map((name, i) => [name, i]));
    saved.key.value = sk.slots.map((slot, i) => ({ slot: i, offset: positions.get(slot.name) - i }));
  }
  invalidateConstraints(sk);
  return { order: names };
}

/** Native animated draw order: frames:[{time,order:[all slot names/indices, back-to-front]}]. */
export function bakeLayerOrder(sk, options) {
  checkSkeleton(sk);
  if (!Array.isArray(options.frames) || !options.frames.length) throw new TypeError('Layer order frames are required');
  const times = timesOf(options, options.frames);
  const keys = options.frames.map((frame) => {
    const indices = slotOrder(sk, frame.order);
    const positions = new Map(indices.map((slot, index) => [slot, index]));
    return makeKey(frame.time, sk.slots.map((_, slot) => ({ slot, offset: positions.get(slot) - slot })), STEPPED);
  });
  const animation = animationFor(sk, options.animation, 'cta_layers');
  animation.drawOrder = keys;
  commitAnimation(sk, animation, times);
  return { animation, name: animation.name, keys: keys.length };
}

/**
 * Add a native polygon clipping attachment to an explicitly selected mask slot. vertices are
 * world coordinates by default, space:'local' uses slot-bone coordinates. end is the last masked
 * slot (null = end of skeleton). Existing attachments are retained; the new mask becomes active.
 * Rigby's renderer supports one active clip at a time; overlapping/nested masks are not inferred.
 */
export function addLayerMask(sk, options) {
  checkSkeleton(sk);
  const slot = indexOf(sk.slots, options.slot, 'slot');
  const end = options.end === undefined || options.end === null ? null : indexOf(sk.slots, options.end, 'end slot');
  if (end !== null && end < slot) throw new RangeError('Mask end must follow its slot in draw order');
  const name = options.name ?? 'cta_mask';
  if (typeof name !== 'string' || !name || sk.slots[slot].attachments.some((a) => a.name === name)) throw new Error('Mask attachment name must be nonempty and unique in its slot');
  if (options.space !== undefined && !['world', 'local'].includes(options.space)) throw new RangeError('Mask space must be world or local');
  let vertices = pointsOf(options.vertices, 'mask vertices');
  if (vertices.length >= 8 && vertices[0] === vertices.at(-2) && vertices[1] === vertices.at(-1)) vertices = vertices.slice(0, -2);
  if (vertices.length < 6) throw new RangeError('A mask needs at least three vertices');
  if (vertices.length > 8192) throw new RangeError('A mask supports at most 4096 vertices');
  const point = (i) => [vertices[2 * i], vertices[2 * i + 1]];
  const n = vertices.length / 2;
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const onSegment = (a, b, p) => Math.abs(cross(a, b, p)) < 1e-10 && p[0] >= Math.min(a[0], b[0]) - 1e-10 && p[0] <= Math.max(a[0], b[0]) + 1e-10 && p[1] >= Math.min(a[1], b[1]) - 1e-10 && p[1] <= Math.max(a[1], b[1]) + 1e-10;
  for (let i = 0; i < n; i++) {
    const a = point(i), b = point((i + 1) % n);
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-10) throw new RangeError('A mask polygon cannot contain duplicate consecutive points');
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue;
      const c = point(j), d = point((j + 1) % n);
      if ((cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) || onSegment(a, b, c) || onSegment(a, b, d) || onSegment(c, d, a) || onSegment(c, d, b)) throw new RangeError('A mask polygon must be simple, without crossing edges');
    }
  }
  let area = 0;
  for (let i = 0; i < vertices.length; i += 2) { const j = (i + 2) % vertices.length; area += vertices[i] * vertices[j + 1] - vertices[j] * vertices[i + 1]; }
  if (Math.abs(area) < 1e-10) throw new RangeError('A mask polygon must have nonzero area');
  if ((options.space ?? 'world') === 'world') {
    const inverse = invert(new Pose(sk).world[sk.slots[slot].bone], sk.slots[slot].name);
    vertices = vertices.flatMap((_, i, v) => i % 2 ? [] : inverse.apply([v[i], v[i + 1]]));
  }
  const attachment = { name, type: 'clipping', image: name, color: [1, 1, 1, 1], vertexCount: vertices.length / 2, vertices, weights: null, end };
  sk.slots[slot].attachments.push(attachment);
  sk.slots[slot].attachment = name;
  return { slot, attachment: name, end, vertices: attachment.vertexCount };
}
