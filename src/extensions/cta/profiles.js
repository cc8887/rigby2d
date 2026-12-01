// SPDX-License-Identifier: MIT OR Apache-2.0
/** Versioned, name-based mappings from CTA calibration channels/views to a user rig.
 * Profiles are plain JSON stored in Skeleton.extra; no evaluator changes or callbacks
 * are persisted. Targets are resolved again on load/bake so renamed assets fail clearly.
 */
import { Animation, makeKey } from '../../core/animation.js';
import { STEPPED } from '../../core/curve.js';
import { invalidateConstraints } from '../../core/constraints.js';
import { createRuntime } from './runtime.js';
import { bakeMeshDeform, bakeViewAttachments } from './rigby-adapter.js';

export const PROFILE_VERSION = 1;
const own = (object, key) => Object.hasOwn(object ?? {}, key);
const clone = value => JSON.parse(JSON.stringify(value));
const finite = (value, label) => {
  if (!Number.isFinite(value)) throw new TypeError(`${label} must be finite`);
  return value;
};
const name = (value, label) => {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError(`${label} must be a nonempty name`);
  return value;
};
function json(value, seen = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') { finite(value, 'profile number'); return; }
  if (typeof value !== 'object' || seen.has(value) || (!Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value)))) {
    throw new TypeError('profiles must contain only finite JSON values; callbacks and cycles are unsupported');
  }
  seen.add(value);
  for (const item of Object.values(value)) json(item, seen);
  seen.delete(value);
}
function vector(value, length, label) {
  if (!Array.isArray(value) || value.length !== length) throw new TypeError(`${label} requires ${length} numbers`);
  value.forEach(v => finite(v, label));
}
function boneIndex(sk, bone) {
  name(bone, 'bone');
  const index = sk.boneIndex(bone);
  if (index === null) throw new RangeError(`Profile bone '${bone}' is missing`);
  return index;
}
function asset(sk, slotName, attachmentName, mesh = false) {
  name(slotName, 'slot');
  const slot = sk.slotIndex(slotName);
  if (slot === null) throw new RangeError(`Profile slot '${slotName}' is missing`);
  if (attachmentName === null && !mesh) return { slot, attachment: null };
  name(attachmentName, 'attachment');
  const attachment = sk.attachment(slot, attachmentName, sk.skin);
  if (!attachment) throw new RangeError(`Profile attachment '${slotName}/${attachmentName}' is missing`);
  const source = sk.meshSource(slot, attachment);
  if (mesh && (!source || !['mesh', 'linkedmesh'].includes(attachment.type))) throw new TypeError(`Profile target '${slotName}/${attachmentName}' must be a mesh`);
  return { slot, attachment, source };
}
function validate(sk, input) {
  json(input);
  if (!input || Array.isArray(input)) throw new TypeError('A profile object is required');
  const profile = clone(input);
  profile.version ??= PROFILE_VERSION;
  if (profile.version !== PROFILE_VERSION) throw new RangeError('Unsupported CTA profile version');
  if (profile.level !== undefined && ![26, 10, 6].includes(profile.level)) throw new RangeError('View level must be 26, 10 or 6');
  for (const [channel, mapping] of Object.entries(profile.bones ?? {})) {
    if (!/^bone_(?:0[1-9]|1[0-2])$/.test(channel) || !mapping || Array.isArray(mapping)) throw new TypeError(`Invalid bone channel '${channel}'`);
    boneIndex(sk, mapping.bone);
    if (mapping.rotate !== undefined) finite(mapping.rotate, 'rotate');
    if (mapping.translate !== undefined) vector(mapping.translate, 2, 'translate');
    if (mapping.scale !== undefined) vector(mapping.scale, 2, 'scale');
    if (mapping.rotate === undefined && mapping.translate === undefined && mapping.scale === undefined) throw new TypeError(`Bone channel '${channel}' has no transform mapping`);
  }
  for (const [channel, mappings] of Object.entries(profile.morphs ?? {})) {
    if (!/^morph_(?:0[1-9]|[12]\d|3[0-6])$/.test(channel) || !Array.isArray(mappings)) throw new TypeError(`Invalid morph channel '${channel}'`);
    for (const mapping of mappings) {
      const { source } = asset(sk, mapping.slot, mapping.attachment, true);
      const count = source.weights ? source.weights.length * 2 : source.vertices.length;
      vector(mapping.deltas, count, `world deltas for ${mapping.slot}/${mapping.attachment}`);
    }
  }
  for (const target of Object.values(profile.mapping ?? {})) if (target !== null) boneIndex(sk, target);
  for (const [viseme, channels] of [...Object.entries(profile.visemes ?? {}), ...Object.entries(profile.controls ?? {})]) {
    if (!channels || typeof channels !== 'object' || Array.isArray(channels)) throw new Error('Invalid viseme ' + viseme);
    for (const [channel, value] of Object.entries(channels)) {
      if (!Object.hasOwn(profile.bones ?? {}, channel) && !Object.hasOwn(profile.morphs ?? {}, channel)) throw new Error('Unmapped viseme channel: ' + channel);
      finite(value, channel);
    }
  }
  const runtime = createRuntime();
  const level = profile.level ?? 26;
  const views = new Set(runtime.multiangle.classes[level === 26 ? 0 : level === 10 ? 1 : 2].map(view => view.name));
  for (const [view, mappings] of Object.entries(profile.views ?? {})) {
    if (!views.has(view) || !mappings || Array.isArray(mappings) || typeof mappings !== 'object') throw new TypeError(`Invalid mapped view '${view}' for level ${level}`);
    for (const [slot, attachment] of Object.entries(mappings)) asset(sk, slot, attachment);
  }
  return profile;
}

export function saveProfile(sk, profileName, profile) {
  name(profileName, 'profile name');
  const stored = validate(sk, profile);
  sk.extra.cta ??= {};
  sk.extra.cta.profiles ??= {};
  Object.defineProperty(sk.extra.cta.profiles, profileName, { value: stored, enumerable: true, configurable: true, writable: true });
  return clone(stored);
}

export function loadProfile(sk, profileName) {
  name(profileName, 'profile name');
  if (!own(sk.extra?.cta?.profiles, profileName)) throw new RangeError(`CTA profile '${profileName}' is missing`);
  return validate(sk, sk.extra.cta.profiles[profileName]);
}
const resolve = (sk, profile) => typeof profile === 'string' ? loadProfile(sk, profile) : validate(sk, profile);
function orderedFrames(frames) {
  if (!Array.isArray(frames) || !frames.length) throw new TypeError('At least one input frame is required');
  let previous = -Infinity;
  return frames.map(frame => {
    finite(frame.time, 'frame time');
    if (frame.time < 0 || frame.time <= previous) throw new RangeError('Frame times must be nonnegative and strictly increasing');
    previous = frame.time;
    return frame;
  });
}
function stagedAnimationOn(staging, requested, fallback, duration) {
  const base = name(requested ?? fallback, 'animation name');
  let label = base;
  for (let suffix = 2; staging.animation(label); suffix++) label = `${base} ${suffix}`;
  const animation = new Animation(label, duration);
  staging.animations.push(animation);
  return animation;
}

/** Channel percentages map to signed unit weights; mapped bone deltas are added
 * relative to setup, while scale values are 1 + weighted delta. Morph displacement
 * vectors are world-space offsets applied after the mapped bone pose at each frame.
 * Returns { animation, report }; adds a new animation only after every target succeeds.
 */
export function bakeFacialProfile(sk, options = {}) {
  const profile = resolve(sk, options.profile), frames = orderedFrames(options.frames);
  const runtime = createRuntime();
  const frameIndices = new Map(frames.map((frame, index) => [frame.time, index]));
  const mixes = frames.map(frame => {
    if (frame.viseme !== undefined || frame.channels !== undefined || frame.control !== undefined) {
      let channels = frame.channels ?? profile.visemes?.[frame.viseme];
      if (frame.control !== undefined) {
        const control = profile.controls?.[frame.control];
        if (!control) throw new Error('Unmapped face control: ' + frame.control);
        const amount = finite(frame.value ?? 1, 'control value');
        channels = Object.fromEntries(Object.entries(control).map(([key, value]) => [key, value * amount]));
      }
      if (!channels) throw new Error('Unmapped viseme: ' + frame.viseme);
      for (const [key,value] of Object.entries(channels)) {
        if (!Object.hasOwn(profile.bones ?? {}, key) && !Object.hasOwn(profile.morphs ?? {}, key)) throw new Error('Unmapped channel: ' + key);
        finite(value, key);
      }
      return { channels };
    }
    return runtime.facial.channelMix({ x: frame.x ?? 0, y: frame.y ?? 0 }, {
      mode: frame.mode ?? profile.face?.mode ?? 'KeyEdit', group: frame.group ?? profile.face?.group ?? 'mouth',
      profile: frame.profile ?? profile.face?.profile,
    });
  });
  const existing = options.into;
  const staging = sk.clone();
  const animation = existing ? staging.animation(existing.name) : stagedAnimationOn(staging, options.animation, 'CTA facial profile', frames.at(-1).time);
  if (!animation || (existing && !sk.animations.includes(existing))) throw new Error('Unknown target animation');
  const start = frames[0].time, end = frames.at(-1).time;
  const outside = k => k.time < start || k.time > end;
  const channels = new Set(mixes.flatMap(mix => Object.keys(mix.channels)));
  const edited = new Set();
  const unmapped = new Set();
  for (let i = 0; i < frames.length; i++) {
    const transforms = new Map();
    for (const channel of channels) {
      const raw = mixes[i].channels[channel] ?? 0;
      const mapping = profile.bones?.[channel];
      if (raw && !mapping && !profile.morphs?.[channel]?.length) unmapped.add(channel);
      if (!mapping) continue;
      const index = boneIndex(staging, mapping.bone);
      const value = transforms.get(index) ?? { rotate: 0, translate: [0, 0], scale: [1, 1], channels: new Set() };
      const weight = raw / 100;
      for (const kind of ['rotate', 'translate', 'scale']) {
        if (mapping[kind] === undefined) continue;
        value.channels.add(kind);
        if (kind === 'rotate') value.rotate += mapping.rotate * weight;
        else mapping[kind].forEach((component, axis) => { value[kind][axis] += component * weight; });
      }
      transforms.set(index, value);
    }
    for (const [index, values] of transforms) {
      const timeline = animation.boneTimelineMut(index);
      for (const kind of values.channels) {
        const key = index + '/' + kind;
        if (!edited.has(key)) { timeline[kind] = timeline[kind].filter(outside); edited.add(key); }
        timeline[kind].push(makeKey(frames[i].time, values[kind], frames[i].viseme === undefined ? undefined : STEPPED));
      }
    }
  }
  for (const tl of animation.bones) for (const kind of ['rotate','translate','scale']) tl[kind].sort((a,b) => a.time-b.time);
  const targets = new Map();
  for (const [channel, mappings] of Object.entries(profile.morphs ?? {})) for (const mapping of mappings) {
    if (!channels.has(channel)) continue;
    const resolved = asset(staging, mapping.slot, mapping.attachment, true);
    const key = JSON.stringify([mapping.slot, resolved.source.name]);
    if (!targets.has(key)) targets.set(key, { slot: mapping.slot, attachment: mapping.attachment, mappings: [] });
    targets.get(key).mappings.push({ channel, deltas: mapping.deltas });
  }
  for (const target of targets.values()) {
    const { slot, attachment } = asset(staging, target.slot, target.attachment, true);
    const source = staging.meshSource(slot, attachment);
    const sourceSkin = staging.slots[slot].attachments.includes(source) ? null :
      staging.skins.find(s => s.slots.some(entry => entry.slot === slot && entry.attachments.includes(source)))?.name;
    const matches = t => t.slot === slot && t.attachment === source.name && (t.skin ?? null) === sourceSkin;
    const kept = animation.deform.find(matches)?.keys.filter(outside) ?? [];
    bakeMeshDeform(staging, { animation, slot, attachment: attachment.name, times: frames.map(frame => frame.time),
      sample(time, context) {
        const frame = frameIndices.get(time);
        if (frame === undefined) throw new RangeError('Unexpected facial bake sample time');
        const vertices = context.vertices.slice();
        for (const mapping of target.mappings) {
          const weight = (mixes[frame].channels[mapping.channel] ?? 0) / 100;
          mapping.deltas.forEach((delta, index) => { vertices[index] += delta * weight; });
        }
        return vertices;
      },
    });
    const track = animation.deform.find(matches);
    for (const key of track.keys) if (frames[frameIndices.get(key.time)].viseme !== undefined) key.curve = STEPPED;
    if (kept.length) track.keys = [...track.keys, ...kept].sort((a,b) => a.time-b.time);
  }
  const report = { unmapped: [...unmapped].sort(), mappedBones: Object.keys(profile.bones ?? {}).length, mappedMeshes: targets.size, frames: frames.length };
  if (existing) {
    existing.bones = animation.bones;
    existing.deform = animation.deform;
    return { animation: existing, report };
  }
  animation.extra.cta = { ...(animation.extra.cta ?? {}), type: 'facial-profile', profileVersion: PROFILE_VERSION,
    profileName: typeof options.profile === 'string' ? options.profile : null, report };
  sk.animations.push(animation);
  invalidateConstraints(sk);
  return { animation, report };
}

/** Hold the previous 26-angle cell before choosing the requested replacement class.
 * Missing view mappings/attachments are errors; explicit null hides that slot.
 */
export function bakeViewProfile(sk, options = {}) {
  const profile = resolve(sk, options.profile), frames = orderedFrames(options.frames);
  const runtime = createRuntime(), level = profile.level ?? 26;
  let current = null;
  const selected = frames.map(frame => {
    finite(frame.yaw ?? 0, 'yaw'); finite(frame.pitch ?? 0, 'pitch');
    current = runtime.multiangle.hold(current, { yaw: frame.yaw ?? 0, pitch: frame.pitch ?? 0, part: frame.part });
    const view = (level === 26 ? current.level26 : level === 10 ? current.level10 : current.level6).name;
    if (!own(profile.views, view)) throw new RangeError(`Profile has no mapping for held view '${view}'`);
    for (const [slot, attachment] of Object.entries(profile.views[view])) asset(sk, slot, attachment);
    return { time: frame.time, view, attachments: clone(profile.views[view]), held: current.held };
  });
  const staging = sk.clone();
  const animation = stagedAnimationOn(staging, options.animation, 'CTA view profile', frames.at(-1).time);
  bakeViewAttachments(staging, { animation, views: profile.views, frames: selected.map(({ time, view }) => ({ time, view })) });
  const report = { unmapped: [], views: selected.map(({ time, view, held }) => ({ time, view, held })), level };
  animation.extra.cta = { ...(animation.extra.cta ?? {}), type: 'view-profile', profileVersion: PROFILE_VERSION,
    profileName: typeof options.profile === 'string' ? options.profile : null, report };
  sk.animations.push(animation);
  invalidateConstraints(sk);
  return { animation, report };
}

/** Apply timed mouth cues to a calibrated profile over the audio track's range. */
export function bakeProfileLipSync(doc, animation, profile, cues, { start, end, offset }) {
  const keyed = new Map();
  for (const cue of cues) {
    let time = Math.round((cue.time + offset) * 1e4) / 1e4;
    if (time < start && time > start - 0.25) time = start;
    if (time >= start && time <= end) keyed.set(time, cue.viseme);
  }
  if (end < start || !keyed.size) throw new Error('No lip-sync cues overlap the animation.');
  keyed.set(end, 'rest');
  const frames = [...keyed].sort(([a], [b]) => a - b).map(([time, viseme]) => ({ time, viseme }));
  bakeFacialProfile(doc, { profile, frames, into: animation });
  return frames.length;
}
