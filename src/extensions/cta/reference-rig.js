// SPDX-License-Identifier: MIT OR Apache-2.0
// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * A bridge from the CTA demonstration to ordinary Rigby2D skeleton data.
 *
 * No editor internals, DOM, or additional evaluator is required to play the result.
 * The source is an evidence-informed demonstration, not the proprietary CTA engine.
 */
import { Animation, makeKey } from '../../core/animation.js';
import { Affine, toAffine, transform, wrapDegrees } from '../../core/math.js';
import { Skeleton, makeBone, makeSlot } from '../../core/model.js';
import { Pose } from '../../core/pose.js';
import { createRuntime } from './runtime.js';

const VERSION = 1;
const MESH_KEYS = ['spacing', 'maskExpand', 'areaMul', 'angleParam', 'curveTol', 'densifyHand', 'densifyFace', 'seed', 'splitParts'];
const PIPELINE_KEYS = ['motion', 'useLBS', 'useFFD', 'ffdAmp', 'ffdRate', 'useMorph', 'smile', 'blink',
  'useViseme', 'viseme', 'visemeW', 'visJaw', 'visLips', 'visTongue', 'useAngle', 'headTurn', 'parallax',
  'useSpriteAngle', 'spriteParts', 'useSpring', 'springK', 'springC', 'boneStrength', 'useIK',
  'chain', 'targetL', 'targetR', 'ruleDeg', 'autoFlip', 'squash', 'lockParent'];

export const REFERENCE_PIPELINE_DEFAULTS = Object.freeze({
  motion: 'walk', useLBS: true, useFFD: false, ffdAmp: 1, ffdRate: 3,
  useMorph: false, smile: 0, blink: 0, useViseme: false, viseme: '(None)', visemeW: 1,
  visJaw: 1, visLips: 1, visTongue: 1, useAngle: false, headTurn: 0, parallax: 0.7,
  useSpriteAngle: false, useSpring: false, springK: 14, springC: 5, useIK: false,
  chain: 'both', ruleDeg: 0, autoFlip: false, squash: false, lockParent: false,
});

/** Availability on this single-texture reference character, independently of the full lab. */
export const REFERENCE_STAGE_SUPPORT = Object.freeze([
  { id: 's1', mode: 'setup', options: ['maskExpand'], note: 'Analytic demonstration shapes and mask; no arbitrary image segmentation.' },
  { id: 's2', mode: 'setup', options: MESH_KEYS, note: 'Demonstration Delaunay sampling and quality filters.' },
  { id: 's3', mode: 'setup', options: ['radius', 'heightForScale', 'bindPower'], note: 'Humanoid template with two normalized native bone influences.' },
  { id: 's4', mode: 'bake', options: ['motion', 'useLBS', 'pins'], note: 'Native bones and weighted mesh; world pins are baked as weighted deform.' },
  { id: 's5', mode: 'bake', options: ['useFFD', 'ffdAmp', 'ffdRate'], note: 'Post-skin torso lattice sampled into native weighted deform.' },
  { id: 's6', mode: 'bake', options: ['useMorph', 'smile', 'blink'], note: 'Demonstration smile/blink displacement fields.' },
  { id: 's7', mode: 'bake', options: ['useAngle', 'headTurn', 'parallax', 'useSpring', 'springK', 'springC'], note: 'Demonstration head projection and sequential ear spring simulation.' },
  { id: 's8', mode: 'bake', options: ['useViseme', 'viseme', 'visemeW', 'visJaw', 'visLips', 'visTongue'], note: 'Named viseme displacement fields; no automatic audio transcription.' },
  { id: 's9', mode: 'bake', options: ['useIK', 'chain', 'targetL', 'targetR', 'ruleDeg', 'autoFlip', 'squash', 'lockParent', 'boneStrength'], note: 'CTA demonstration IK is baked as bone keys, not installed as a live constraint.' },
  { id: 's10', mode: 'lab', options: [], note: 'Key reduction remains available in the lab; reference baking retains every sample.' },
  { id: 's11', mode: 'bake', options: ['useSpriteAngle', 'headTurn', 'spriteParts'], note: 'Unique-region displacement approximation; no independent sprite layers on this mesh.' },
  { id: 's12', mode: 'lab', options: [], note: 'FreeBone scaling and template retargeting are lab algorithms; reference rig uses the humanoid template.' },
  { id: 's13', mode: 'lab', options: [], note: 'Multi-angle switching and cross-view FFD need separate view assets and remain in the lab.' },
  { id: 's14', mode: 'lab', options: [], note: 'Facial calibration tables are in the lab; this reference uses the s6 and s8 displacement fields.' },
  { id: 's15', mode: 'lab', options: [], note: 'Advanced spring presets and chain distributions remain in the lab; s7 uses the original ear spring.' },
  { id: 's16', mode: 'lab', options: [], note: 'Mouse paths and wave easing remain in the lab.' },
  { id: 's17', mode: 'lab', options: [], note: 'Layer order, patches and masks need independent attachments and remain in the lab.' },
].map((entry) => Object.freeze({ ...entry, options: Object.freeze([...entry.options]) })));

const select = (object, keys) => Object.fromEntries(keys.filter((key) => object?.[key] !== undefined).map((key) => [key, object[key]]));
const copy = (value) => JSON.parse(JSON.stringify(value));

function positive(value, label) {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${label} must be positive and finite`);
  return value;
}

function pointToWorld(p, origin) { return [p.x - origin[0], origin[1] - p.y]; }

function sourceRestFrames(CTA, origin) {
  return CTA.skin.BONES.map((bone) => {
    const [x, y] = pointToWorld({ x: bone.j[0], y: bone.j[1] }, origin);
    const angle = Math.atan2(bone.j[1] - bone.t[1], bone.t[0] - bone.j[0]) * 180 / Math.PI;
    return toAffine(transform(x, y, angle));
  });
}

/** Reflect and translate an absolute-coordinate CTA deformation into Rigby's world space. */
function deformationToWorld(matrix, origin) {
  const [ox, oy] = origin;
  return new Affine(matrix.m00, -matrix.m10, -matrix.m01, matrix.m11,
    matrix.m00 * ox + matrix.m01 * oy + matrix.tx - ox,
    oy - matrix.m10 * ox - matrix.m11 * oy - matrix.ty);
}

function checkMesh(mesh) {
  if (!Array.isArray(mesh?.verts) || !mesh.verts.length || !Array.isArray(mesh.tris)) throw new TypeError('reference mesh requires verts and tris arrays');
  for (const p of mesh.verts) if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) throw new TypeError('reference mesh contains a non-finite vertex');
  for (const tri of mesh.tris) if (tri.length !== 3 || tri.some((v) => !Number.isInteger(v) || v < 0 || v >= mesh.verts.length)) throw new TypeError('reference mesh contains an invalid triangle');
}

/**
 * Create a normal editable Skeleton with correctly oriented bones and a weighted mesh.
 * Flat mesh options or `meshOptions` configure triangulation. `mesh` can supply an already
 * triangulated CTA mesh. UVs use source pixel coordinates in the returned texture size.
 * `texture.shapes` describes the original character artwork for a Canvas host to draw.
 */
export function createReferenceRig(options = {}) {
  const runtime = options.runtime ?? createRuntime();
  const width = positive(options.width ?? 960, 'width');
  const height = positive(options.height ?? 640, 'height');
  const origin = options.origin ? [...options.origin] : [430, 494];
  if (origin.length !== 2 || origin.some((v) => !Number.isFinite(v))) throw new TypeError('origin must contain two finite numbers');
  const meshOptions = { splitParts: true, maskExpand: 0, ...options.meshOptions, ...select(options, MESH_KEYS) };
  const mesh = options.mesh ?? runtime.mesh.triangulate(meshOptions);
  checkMesh(mesh);
  const bindingOptions = {
    radius: positive(options.radius ?? 12, 'radius'),
    heightForScale: positive(options.heightForScale ?? 200, 'heightForScale'),
    power: positive(options.bindPower ?? 2, 'bindPower'),
  };
  const binding = runtime.skin.buildBinding(mesh, bindingOptions.radius, bindingOptions.heightForScale, bindingOptions.power);
  const imageName = options.imageName ?? 'cta-reference';
  const attachmentName = 'cta-character';
  const slotName = 'cta-character';
  const doc = new Skeleton();
  doc.name = options.name ?? 'CTA reference character';
  const rest = sourceRestFrames(runtime, origin);
  const boneIndices = new Map([['root', 0]]);
  for (let i = 0; i < runtime.skin.BONES.length; i++) {
    const bone = runtime.skin.BONES[i];
    const parent = bone.p ? boneIndices.get(bone.p) : 0;
    const parentWorld = bone.p ? rest[runtime.skin.BONE_IX[bone.p]] : new Affine();
    const setup = parentWorld.inverse().mul(rest[i]).decompose();
    boneIndices.set(bone.n, doc.bones.length);
    doc.bones.push(makeBone(bone.n, parent, setup, runtime.skin.boneLen(bone)));
  }
  const weights = mesh.verts.map((p, vertex) => {
    const influences = [];
    for (let j = 0; j < 2; j++) {
      const source = binding.infl[vertex * 2 + j];
      const weight = binding.wts[vertex * 2 + j];
      if (source < 0 || weight <= 0) continue;
      const [x, y] = rest[source].inverse().apply(pointToWorld(p, origin));
      influences.push({ bone: boneIndices.get(runtime.skin.BONES[source].n), x, y, weight });
    }
    // Float32 source weights can sum to 1 ± 3e-8. Native skinning requires a partition
    // of unity. The baker accounts for the tiny difference from CTA's delta-form LBS.
    const total = influences.reduce((sum, w) => sum + w.weight, 0);
    for (const influence of influences) influence.weight /= total;
    return influences;
  });
  const attachment = {
    name: attachmentName, type: 'mesh', image: imageName, color: [1, 1, 1, 1],
    width, height, weights, vertices: null,
    uvs: mesh.verts.flatMap((p) => [p.x / width, p.y / height]),
    // Reflecting Y reverses winding. Keep native triangle orientation consistent.
    triangles: mesh.tris.flatMap(([a, b, c]) => [a, c, b]), hull: 0, edges: null,
  };
  doc.slots.push(makeSlot(slotName, 0, attachment));
  doc.images.push({ name: imageName, path: null, width, height });
  doc.extra.cta = { reference: {
    version: VERSION, source: 'cta_skinning_demo', origin, width, height, imageName,
    slotName, attachmentName, rootName: 'root', meshOptions: copy(mesh.params ?? meshOptions), bindingOptions,
    // Store the actual geometry so a future triangulator revision cannot silently change
    // vertex correspondence when reopening an existing project and baking another motion.
    sourceMesh: { verts: mesh.verts.map((p) => ({ x: p.x, y: p.y })), tris: mesh.tris.map((t) => [...t]),
      ...(mesh.vertexParts ? { vertexParts: [...mesh.vertexParts] } : {}) },
    note: 'Evidence-informed algorithm demonstration; inferred geometry, binding and motion semantics are not a verified CTA implementation.',
  } };
  return { doc, mesh, binding, imageName, width, height, attachment, attachmentName, slotIndex: 0, runtime,
    texture: { width, height, shapes: copy(mesh.shapes ?? runtime.mesh.buildCharacterShapes()) } };
}

export function referenceContext(doc, runtime) {
  const reference = doc.extra?.cta?.reference;
  if (reference?.version !== VERSION) throw new TypeError('document is not a supported CTA reference rig');
  const slot = doc.slotIndex(reference.slotName);
  const attachment = slot === null ? null : doc.attachment(slot, reference.attachmentName, null);
  if (!attachment?.weights || attachment.weights.length !== reference.sourceMesh.verts.length) throw new TypeError('reference mesh topology changed; create a new reference rig before baking');
  const original = reference.sourceMesh;
  if (attachment.triangles.length !== original.tris.length * 3 || original.tris.some(([a,b,c], t) =>
      attachment.triangles[t*3] !== a || attachment.triangles[t*3+1] !== c || attachment.triangles[t*3+2] !== b)) {
    throw new TypeError('reference mesh triangle correspondence changed');
  }
  const root = doc.boneIndex(reference.rootName);
  if (root === null || doc.bones[root].parent !== null) throw new TypeError('reference root bone is missing or reparented');
  const targetName = name => Object.hasOwn(reference.boneNames ?? {}, name) ? reference.boneNames[name] : name;
  const indices = runtime.skin.BONES.map((bone) => {
    const index = doc.boneIndex(targetName(bone.n));
    const expectedParent = bone.p ? doc.boneIndex(targetName(bone.p)) : root;
    if (index === null || doc.bones[index].parent !== expectedParent) throw new TypeError(`reference bone '${bone.n}' is missing or reparented`);
    return index;
  });
  return { reference, slot, attachment, root, indices };
}

/**
 * Sample the original pipeline into native bone and per-influence deform keys.
 *
 * All original Pipeline.deform options are accepted directly. `pipeline` can additionally
 * be an object or a (sourceTime, frameIndex) => options function for animated controls.
 * Pins are source vertex indices. Springs start from a fresh state and advance sequentially
 * at 1/fps. The result is exact at sample times; linear interpolation between them is an
 * approximation of the source simulation. Returns Animation; appends it unless add:false.
 */
export function bakeReferenceMotion(doc, options = {}) {
  const runtime = options.runtime ?? createRuntime();
  const { reference, slot, attachment, root, indices } = referenceContext(doc, runtime);
  const duration = options.duration ?? 2;
  const startTime = options.startTime ?? 0;
  const fps = positive(options.fps ?? 30, 'fps');
  if (!Number.isFinite(duration) || duration < 0) throw new RangeError('duration must be non-negative and finite');
  if (!Number.isFinite(startTime) || startTime < 0) throw new RangeError('startTime must be non-negative and finite');
  // Avoid a duplicate final key when a nominal integer frame count rounds just above
  // that integer (for example 0.14 * 100). A duplicate also changes spring integration.
  // Every positive duration still needs distinct start/end samples, even when the
  // entire interval is smaller than that rounding allowance (or multiplication underflows).
  const frameCount = duration === 0 ? 0 : Math.max(1, Math.ceil(duration * fps - 1e-9));
  if (!Number.isSafeInteger(frameCount)) throw new RangeError('bake contains too many frames');
  const mesh = { ...copy(reference.sourceMesh), shapes: runtime.mesh.buildCharacterShapes() };
  const pipe = new runtime.skin.Pipeline();
  pipe.setMesh(mesh);
  const { radius, heightForScale, power } = reference.bindingOptions;
  pipe.setBinding(radius, heightForScale, power);
  for (const vertex of options.pins ?? []) {
    if (!Number.isInteger(vertex) || vertex < 0 || vertex >= mesh.verts.length) throw new RangeError('pin index is outside the reference mesh');
    pipe.pins.add(vertex);
  }
  const baseOptions = { ...REFERENCE_PIPELINE_DEFAULTS,
    ...(typeof options.pipeline === 'object' ? select(options.pipeline, PIPELINE_KEYS) : {}),
    ...select(options, PIPELINE_KEYS) };
  const baseName = options.name ?? `CTA ${baseOptions.motion}`;
  let name = baseName;
  for (let suffix = 2; doc.animation(name); suffix++) name = `${baseName} ${suffix}`;
  const animation = new Animation(name, duration);
  const deformation = { skin: null, slot, attachment: attachment.name, keys: [] };
  animation.deform.push(deformation);
  const rest = sourceRestFrames(runtime, reference.origin);
  const pose = new Pose(doc);
  const previousAngles = new Map();
  let maxCorrection = 0;
  for (let frame = 0; frame <= frameCount; frame++) {
    const time = frame === frameCount ? duration : frame / fps;
    const sourceTime = startTime + time;
    const activeOptions = { ...baseOptions,
      ...(typeof options.pipeline === 'function' ? select(options.pipeline(sourceTime, frame), PIPELINE_KEYS) : {}),
      dt: frame > 0 ? time - (frame - 1) / fps : 1 / fps };
    const sample = pipe.deform(sourceTime, activeOptions);
    const desiredWorld = new Map([[root, new Affine()]]);
    for (let i = 0; i < runtime.skin.BONES.length; i++) {
      const bone = runtime.skin.BONES[i];
      desiredWorld.set(indices[i], deformationToWorld(sample.fk.world[bone.n], reference.origin).mul(rest[i]));
    }
    pose.reset(doc);
    for (const [index, world] of desiredWorld) {
      const parent = doc.bones[index].parent;
      const local = parent === null ? world.decompose() : desiredWorld.get(parent).inverse().mul(world).decompose();
      const setup = doc.bones[index].setup;
      let rotation = local.rotation - setup.rotation;
      const previous = previousAngles.get(index);
      rotation = previous === undefined ? wrapDegrees(rotation) : previous + wrapDegrees(rotation - previous);
      previousAngles.set(index, rotation);
      const timeline = animation.boneTimelineMut(index);
      timeline.rotate.push(makeKey(time, rotation));
      timeline.translate.push(makeKey(time, [local.x - setup.x, local.y - setup.y]));
      timeline.scale.push(makeKey(time, [local.scale_x / setup.scale_x, local.scale_y / setup.scale_y]));
      timeline.shear.push(makeKey(time, [local.shear_x - (setup.shear_x ?? 0), local.shear_y - (setup.shear_y ?? 0)]));
      pose.local[index] = local;
    }
    pose.updateWorld(doc);
    const inverse = pose.world.map((world) => world.inverse());
    const baseline = pose.worldVertices(doc, slot, attachment);
    const deltas = [];
    for (let vertex = 0; vertex < attachment.weights.length; vertex++) {
      const target = pointToWorld(sample.verts[vertex], reference.origin);
      const correction = [target[0] - baseline[vertex * 2], target[1] - baseline[vertex * 2 + 1]];
      maxCorrection = Math.max(maxCorrection, Math.hypot(...correction));
      const total = attachment.weights[vertex].reduce((sum, w) => sum + w.weight, 0);
      if (!(total > 0)) throw new TypeError('reference vertex has no positive total weight');
      // Give every influence the same world correction, expressed in its current bone's
      // axes. This preserves genuine skinning rather than flattening into one root bone.
      for (const influence of attachment.weights[vertex]) {
        const local = inverse[influence.bone].applyVector(correction);
        deltas.push(local[0] / total, local[1] / total);
      }
    }
    if (deltas.some((value) => !Number.isFinite(value))) throw new TypeError('pipeline produced a non-finite deformation');
    deformation.keys.push(makeKey(time, { offset: 0, vertices: deltas }));
  }
  animation.extra.cta = {
    referenceVersion: VERSION, fps, samples: frameCount + 1, startTime, maxCorrection,
    pipeline: copy(baseOptions), animatedControls: typeof options.pipeline === 'function',
    pins: [...pipe.pins], exactAtSamples: true,
    interpolation: 'linear approximation between samples; springs depend on sequential frame rate',
    provenance: 'CTA demonstration pipeline, including inferred behavior; not a verified implementation of the proprietary engine',
  };
  if (options.add !== false) doc.animations.push(animation);
  return animation;
}
