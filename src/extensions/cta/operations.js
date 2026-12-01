// SPDX-License-Identifier: MIT OR Apache-2.0
// Document operations shared by the toolbox and file clients. No editor or file state.
import { Pose } from '../../core/pose.js';
import { SoftRenderer } from '../../editor/raster.js';
import { bakeMeshDeform, bakeMeshFFD, bakeMeshMorph, bakeBonePath, bakeSpringRotation } from './rigby-adapter.js';
import { bakeViewProfile, loadProfile } from './profiles.js';
import { bakeViewTransition } from './calibration-tools.js';
import { createRuntime } from './runtime.js';
import { bakeReferenceMotion, referenceContext } from './reference-rig.js';
import { suggestMocapMapping, mocapCandidates, readMocap, bakeMocap } from './mocap.js';
import { prepareVideoMotion, readVideoObservations } from './video-motion.js';

export function meshTargets(doc, skin = doc.skin) {
  return doc.slots.flatMap((slot, i) => {
    const names = new Set([...slot.attachments, ...doc.skinAttachments(i, skin)].map((a) => a.name));
    return [...names]
      .filter((n) => ['linkedmesh', 'mesh'].includes(doc.attachment(i, n, skin)?.type))
      .map((attachment) => ({ slot: slot.name, attachment }));
  });
}

export function uniqueTarget(values, label) {
  if (values.length === 1) return values[0];
  throw new Error(
    'Specify ' +
      label +
      '. Candidates: ' +
      (values.map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join(', ') || 'none')
  );
}

export function meshTarget(doc, args) {
  if (args.skin && args.skin !== 'default' && !doc.findSkin(args.skin)) throw new Error('Unknown skin: ' + args.skin);
  const candidates = meshTargets(doc, args.skin).filter(
    (t) =>
      (args.slot === undefined || args.slot === t.slot) &&
      (args.attachment === undefined || t.attachment === args.attachment)
  );
  return uniqueTarget(candidates, 'slot and attachment');
}

export function resolveProfile(doc, profile, field) {
  if (profile !== undefined) return profile;
  const names = Object.entries(doc.extra.cta?.profiles ?? {})
    .filter(([, p]) => (field === 'face' ? p.bones || p.morphs : p[field]))
    .map(([n]) => n);
  return uniqueTarget(names, 'profile');
}

export function ctaSummary(doc) {
  const problems = [],
    cta = doc.extra.cta;
  if (cta?.reference) {
    try {
      referenceContext(doc, createRuntime());
    } catch (e) {
      problems.push(e.message);
    }
  }
  for (const name of Object.keys(cta?.profiles ?? {})) {
    try {
      loadProfile(doc, name);
    } catch (e) {
      problems.push(name + ': ' + e.message);
    }
  }
  return {
    referenceVersion: cta?.reference?.version ?? null,
    profiles: Object.keys(cta?.profiles ?? {}),
    meshes: meshTargets(doc),
    problems,
  };
}

export function referenceTexture(rig) {
  const { width, height, mesh, binding, runtime } = rig;
  const renderer = new SoftRenderer(width, height, { x0: 0, y1: 0, scale: 1 });
  const points = mesh.verts.flatMap((p) => [p.x, -p.y]);
  const uv = points.map(() => 0);
  const groups = new Map();
  mesh.tris.forEach((tri, i) => {
    const bone = binding.triDom[i];
    if (!groups.has(bone)) groups.set(bone, []);
    groups.get(bone).push(...tri);
  });
  for (const [bone, tris] of groups) {
    const hue = runtime.skin.boneHue(bone) / 360;
    // HSL with the reference palette's 48% saturation and 58% lightness.
    const rgb = [0, 8, 4].map((n) => {
      const k = (n + hue * 12) % 12;
      return Math.round(255 * (0.58 - 0.48 * 0.42 * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
    });
    renderer.mesh({ width: 1, height: 1, data: [...rgb, 255] }, 'normal', points, uv, tris, [1, 1, 1, 1], [0, 0, 0, 0]);
  }
  return { width, height, data: renderer.resolve() };
}

export function deformMesh(doc, args) {
  if (args.method === 'vertices') {
    if (!args.frames?.length) throw new Error('Provide frames with time and world vertices.');
    return bakeMeshDeform(doc, args);
  }
  if (args.method === 'ffd' && args.lattice) return bakeMeshFFD(doc, args);
  if (args.method === 'morph' && args.targets) return bakeMeshMorph(doc, args);
  const preset = args.preset ?? (args.method === 'morph' ? 'width' : 'breathing');
  const duration = args.duration ?? 2,
    amplitude = args.amplitude ?? 12;
  if (!['width', 'height', 'breathing'].includes(preset) || !Number.isFinite(amplitude) || !(duration > 0))
    throw new Error('Invalid deform preset, amplitude or duration.');
  return bakeMeshDeform(doc, {
    ...args,
    duration,
    sample(time, { restVertices }) {
      const bounds = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = 0; i < restVertices.length; i++) {
        const axis = i % 2;
        bounds[axis] = Math.min(bounds[axis], restVertices[i]);
        bounds[2 + axis] = Math.max(bounds[2 + axis], restVertices[i]);
      }
      const [x0, y0, x1, y1] = bounds,
        cx = (x0 + x1) / 2,
        cy = (y0 + y1) / 2;
      const pulse = amplitude * Math.sin((2 * Math.PI * time) / duration);
      return restVertices.map((p, i) => {
        const x = restVertices[i - (i % 2)],
          y = restVertices[i - (i % 2) + 1];
        if (preset === 'width') return i % 2 ? p : p + (pulse * (x - cx)) / Math.max(1, (x1 - x0) / 2);
        if (preset === 'height') return i % 2 ? p + (pulse * (y - cy)) / Math.max(1, (y1 - y0) / 2) : p;
        const u = (x - x0) / Math.max(1, x1 - x0),
          v = (y - y0) / Math.max(1, y1 - y0);
        return p + pulse * Math.sin(Math.PI * u) * Math.sin(Math.PI * v) * (i % 2 ? 0.25 : x < cx ? -1 : 1);
      });
    },
  });
}

export function animatePath(doc, args) {
  let points = args.points;
  if (args.space === 'offset') {
    const i = typeof args.bone === 'string' ? doc.boneIndex(args.bone) : args.bone;
    if (!doc.bones[i]) throw new Error('Unknown path bone: ' + args.bone);
    const origin = new Pose(doc).world[i].apply([0, 0]);
    points = points.map(([x, y]) => [x + origin[0], y + origin[1]]);
  }
  return bakeBonePath(doc, { ...args, path: points, space: args.space === 'offset' ? 'world' : args.space });
}

export function springMotion(doc, args) {
  const bones = args.bones ?? [args.bone];
  const parameters = { ...args.parameters };
  if (parameters.targetScale === undefined && ['Stretch', 'Squash'].includes(args.preset))
    parameters.targetScale = args.preset === 'Stretch' ? 1.5 : 0.5;
  return bakeSpringRotation(doc, { ...args, bones, parameters, mode: args.model ?? args.mode });
}

// Keyed controls are held for visemes; yaw is interpolated between observations.
export function referenceFrames(doc, args, kind) {
  const frames = args.frames;
  if (
    !Array.isArray(frames) ||
    !frames.length ||
    frames.some((f, i) => !Number.isFinite(f.time) || f.time < 0 || (i && f.time <= frames[i - 1].time))
  )
    throw new Error('Provide frames with strictly increasing times.');
  const runtime = createRuntime();
  for (const f of frames) {
    if (kind === 'viseme' && !runtime.skin.VISEME_NAMES.includes(f.viseme))
      throw new Error('Unknown reference viseme: ' + f.viseme);
    if (kind !== 'viseme' && !Number.isFinite(f.yaw)) throw new Error('Reference turns require yaw in degrees.');
  }
  const fps = args.fps ?? 30,
    duration = frames.at(-1).time;
  const vertices = doc.extra.cta?.reference?.sourceMesh?.verts.length ?? 0;
  if ((Math.ceil(fps * duration) + 1) * vertices > 2000000)
    throw new Error('Shorten the reference clip or reduce fps.');
  let index = 0;
  const animation = bakeReferenceMotion(doc, {
    name: args.animation,
    runtime,
    fps,
    duration,
    motion: 'idle',
    pipeline: (time) => {
      while (index + 1 < frames.length && frames[index + 1].time <= time) index++;
      const left = frames[index],
        right = frames[index + 1];
      if (kind === 'viseme') return { useViseme: true, viseme: left.viseme };
      const factor = right ? Math.max(0, (time - left.time) / (right.time - left.time)) : 0;
      return {
        useAngle: kind === 'projection',
        useSpriteAngle: kind === 'sprite_table',
        headTurn: left.yaw + factor * ((right?.yaw ?? left.yaw) - left.yaw),
      };
    },
  });
  return { animation, method: kind };
}

export function animateView(doc, args) {
  if (['projection', 'sprite_table'].includes(args.method)) {
    if (args.transition) throw new Error('A lattice transition needs attachment views.');
    return referenceFrames(doc, args, args.method);
  }
  const runtime = createRuntime();
  const transition = args.transition && { ...args.transition, ...meshTarget(doc, args.transition) };
  if (!args.frames && transition) return bakeViewTransition(doc, runtime, { ...transition, animation: args.animation });
  const result = bakeViewProfile(doc, { ...args, profile: resolveProfile(doc, args.profile, 'views') });
  if (transition) {
    try {
      bakeViewTransition(doc, runtime, { ...transition, animation: result.animation });
    } catch (error) {
      doc.animations.splice(doc.animations.indexOf(result.animation), 1);
      throw error;
    }
  }
  return result;
}

export function videoMapping(doc, runtime) {
  const suggested = suggestMocapMapping(doc),
    used = new Set();
  return Object.fromEntries(
    runtime.videomocap.NORM_BONES.map((role) => {
      const name = doc.extra.cta?.reference?.boneNames?.[role] ?? role;
      let i = doc.boneIndex(name) ?? suggested[role === 'hip' ? 'pelvis' : role];
      if (i == null || used.has(i)) i = null;
      if (i !== null) used.add(i);
      return [role, i];
    })
  );
}

export function observationClip(runtime, observations, options) {
  const { frames, times, meta } = observations;
  const clip = runtime.videomocap.bakeClip(frames, times, meta, options);
  if (!clip.rows.some((row) => row.valid)) throw new Error('文件中没有可用的人体姿态。');
  if (meta.poseOnly)
    for (const row of clip.rows) {
      row.rx = 0;
      row.ry = 0;
    }
  return clip;
}

export function importMotion(doc, data, source, opts) {
  const runtime = createRuntime();
  const world = data.schema === 'rigby-mocap3d/1' || data.model === 'after' || Array.isArray(data.world);
  const defaults = world ? suggestMocapMapping(doc) : videoMapping(doc, runtime);
  if (world && doc.extra.cta?.reference?.boneNames) {
    for (const role of Object.keys(defaults)) {
      const name = doc.extra.cta.reference.boneNames[role === 'pelvis' ? 'hip' : role];
      if (name) defaults[role] = doc.boneIndex(name);
    }
  }
  const profiles = Object.entries(doc.extra.cta?.profiles ?? {})
    .filter(([, p]) => p.mapping)
    .map(([name]) => name);
  const profile = opts.profile ?? (profiles.length ? uniqueTarget(profiles, 'motion profile') : null);
  const stored = profile ? (loadProfile(doc, profile).mapping ?? {}) : {};
  const overrides = {};
  for (const [role, name] of Object.entries(stored)) {
    const key = world && role === 'hip' ? 'pelvis' : !world && role === 'pelvis' ? 'hip' : role;
    if (Object.hasOwn(defaults, key)) overrides[key] = name;
  }
  for (const [role, name] of Object.entries({ ...overrides, ...opts.mapping })) {
    if (!Object.hasOwn(defaults, role)) throw new Error('Unknown mapping role: ' + role);
    const i = name === null ? null : doc.boneIndex(name);
    if (name !== null && i === null) throw new Error('Unknown mapping bone: ' + name);
    defaults[role] = i;
  }
  for (const role of Object.keys(defaults)) {
    if (defaults[role] !== null || Object.hasOwn(overrides, role) || Object.hasOwn(opts.mapping ?? {}, role)) continue;
    const choices = mocapCandidates(doc, role === 'hip' ? 'pelvis' : role).map((i) => doc.bones[i].name);
    if (choices.length > 1) uniqueTarget(choices, 'mapping.' + role);
  }
  if (world) {
    const motion = readMocap(data);
    if (opts.source_ground !== undefined) motion.groundY = opts.source_ground;
    const { animation, report } = bakeMocap(doc, motion, {
      name: opts.name,
      scale: opts.scale,
      mirror: opts.mirror,
      yawDegrees: opts.yaw,
      targetGround: opts.target_ground,
      keepContacts: opts.keep_contacts,
      mapping: defaults,
      add: true,
    });
    return { animation, method: 'world_3d', report };
  }
  const observations = readVideoObservations(data, source);
  const clip = observationClip(runtime, observations, {
    mirrorX: opts.mirror,
    swapLR: opts.swap_lr,
    minCutoff: opts.min_cutoff ?? 1,
    beta: opts.beta ?? 0.007,
  });
  const animation = prepareVideoMotion(doc, runtime, clip, { mapping: defaults, scale: opts.scale, name: opts.name });
  doc.animations.push(animation);
  return {
    animation,
    method: observations.meta.poseOnly ? 'hip_relative' : 'observations',
    report: animation.extra.mocap,
  };
}
