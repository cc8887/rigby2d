// SPDX-License-Identifier: MIT OR Apache-2.0
import { Animation, makeKey } from '../../core/animation.js';
import { Affine, toAffine, wrapDegrees } from '../../core/math.js';
import { uniqueName } from '../../core/model.js';
import { Pose } from '../../core/pose.js';

const RAD = Math.PI / 180;

/** S18's cleaned 33-point export supplies pose in metres with a hip origin.
 * Project onto the frontal plane and keep it separate from the world-motion format. */
export function readVideoObservations(input, source) {
  const pose = input?.cleaned ?? (input?.meta?.space === 'hip-relative' ? input : null);
  const rows = pose?.frames ?? input?.frames;
  if (!Array.isArray(rows) || !rows.length || rows.length > 3601) throw new Error('文件需要 1–3601 帧姿态观测。');
  const times = pose?.times ?? input.times ?? rows.map((row, i) => row?.t ?? row?.time ?? i / 30);
  if (!Array.isArray(times) || times.length !== rows.length || !times.every((time, i) => Number.isFinite(time) && Math.abs(time - times[0] - i / 30) < 1e-4)) {
    throw new Error('姿态观测需要连续的 30fps 时间戳。');
  }
  if (pose && (pose.meta?.space !== 'hip-relative' || pose.meta?.units !== 'm' || pose.meta?.upAxis !== 'y')) throw new Error('此入口需要 S18 的髋部相对、米制、Y 向上 3D 姿态。');
  const width = pose ? 1000 : input.width, height = pose ? 1000 : input.height;
  if (![width, height].every(n => Number.isFinite(n) && n > 0)) throw new Error('二维观测需要有效的画面尺寸。');
  const frames = rows.map(row => {
    const points = row?.landmarks ?? row;
    if (!Array.isArray(points) || points.length !== 33) throw new Error('每帧需要 33 个 MediaPipe 观测点。');
    if (!pose) return points;
    return points.map(p => p && { ...p, x: p.x + .5, y: .5 - p.y, z: -p.z });
  });
  return { frames, times: times.map(time => time - times[0]), meta: { width, height, landmarkConvention: 'mediapipe', source, poseOnly: !!pose } };
}

/** Retarget the S18 2D clip relative to both characters' setup poses. */
export function prepareVideoMotion(doc, runtime, clip, { mapping, scale = 1, name = 'Video motion' }) {
  if (doc.scene) throw new Error('请打开单个角色项目。');
  const problem = doc.validate();
  if (problem) throw new Error(problem);
  if (!clip?.rows?.length || !Number.isFinite(clip.fps) || clip.fps <= 0 || clip.rows.length * doc.bones.length > 1_000_000) throw new Error('动作为空或骨骼帧数过多。');
  if (!clip.rows.some(row => row.valid === true)) throw new Error('没有可用的人体姿态。');
  if (!Number.isFinite(scale) || scale < 0) throw new Error('位移比例必须为非负有限数。');
  if (['constraints', 'transform', 'path', 'physics'].some(key => doc.extra?.[key]?.length)) throw new Error('请先处理实时变换、路径或物理约束。');
  const source = runtime.skin.BONES;
  const roles = new Set(runtime.videomocap.NORM_BONES);
  const targetRoles = new Map();
  for (const [role, target] of Object.entries(mapping)) {
    if (target == null) continue;
    if (!roles.has(role) || !Number.isInteger(target) || !doc.bones[target] || targetRoles.has(target)) throw new Error('请选择有效且不重复的目标骨骼。');
    targetRoles.set(target, role);
  }
  if (!targetRoles.size) throw new Error('至少映射一根骨骼。');
  const root = mapping.hip;
  for (const index of targetRoles.keys()) {
    let rooted = root == null;
    for (let i = index; i !== null; i = doc.bones[i].parent) {
      if ((doc.bones[i].inherit ?? 'normal') !== 'normal') throw new Error('动捕映射需要普通父子变换继承。');
      if (i === root) rooted = true;
    }
    if (!rooted) throw new Error('映射骨骼必须位于目标髋骨的层级下。');
  }
  const setup = new Pose(doc), duration = (clip.rows.length - 1) / clip.fps;
  const animation = new Animation(uniqueName(name.trim() || 'Video motion', value => !!doc.animation(value)), duration);
  doc.ik.forEach((_, constraint) => animation.ik.push({ constraint, keys: [makeKey(0, { mix: 0 })] }));
  const tracks = new Map([...targetRoles.keys()].map(i => [i, animation.boneTimelineMut(i)]));
  const previous = new Map(), sourceAngles = new Map(), world = doc.bones.map(() => new Affine());
  // Only walk the ancestors of driven bones. Other branches still inherit normally at playback.
  const required = new Set();
  for (const index of targetRoles.keys()) for (let i = index; i !== null; i = doc.bones[i].parent) required.add(i);
  const order = [...required].sort((a, b) => a - b), local = new Affine();
  clip.rows.forEach((row, frame) => {
    const time = frame / clip.fps;
    if (!Number.isFinite(row.rx) || !Number.isFinite(row.ry)) throw new Error('动作根位移无效。');
    for (const bone of source) {
      const angle = row.d?.[bone.n] ?? 0;
      if (!Number.isFinite(angle)) throw new Error('动作骨骼角度无效。');
      const worldAngle = (sourceAngles.get(bone.p) ?? 0) - angle;
      if (!Number.isFinite(worldAngle)) throw new Error('动作骨骼角度超出范围。');
      sourceAngles.set(bone.n, worldAngle);
    }
    for (const index of order) {
      const bone = doc.bones[index], parent = bone.parent === null ? null : world[bone.parent];
      const role = targetRoles.get(index), transform = { ...bone.setup };
      if (role) {
        const base = setup.world[index];
        const angle = Math.atan2(base.b, base.a) + sourceAngles.get(role);
        if (Math.hypot(base.a, base.b) < 1e-10 || (parent && Math.abs(parent.determinant()) < 1e-10)) throw new Error(`骨骼 ${bone.name} 的静止变换不可逆。`);
        const inverse = parent?.inverse();
        const direction = [Math.cos(angle), Math.sin(angle)];
        const [x, y] = inverse ? inverse.applyVector(direction) : direction;
        const desired = Math.atan2(y, x) / RAD - (bone.setup.shear_x ?? 0) - (bone.setup.scale_x < 0 ? 180 : 0);
        const last = previous.get(index) ?? 0;
        const delta = last + wrapDegrees(desired - bone.setup.rotation - last);
        previous.set(index, delta);
        transform.rotation += delta;
        tracks.get(index).rotate.push(makeKey(time, delta));
        if (index === root) {
          const movement = [row.rx * scale, -row.ry * scale];
          const offset = inverse ? inverse.applyVector(movement) : movement;
          transform.x += offset[0]; transform.y += offset[1];
          if (![transform.x, transform.y].every(Number.isFinite)) throw new Error('动作根位移超出范围。');
          tracks.get(index).translate.push(makeKey(time, offset));
        }
      }
      if (parent) Affine.multiply(parent, toAffine(transform, local), world[index]);
      else toAffine(transform, world[index]);
    }
  });
  animation.extra.mocap = { type: 'video-2d', frames: clip.rows.length, fps: clip.fps, scale,
    mapping: Object.fromEntries([...targetRoles].map(([index, role]) => [role, doc.bones[index].name])) };
  return animation;
}
