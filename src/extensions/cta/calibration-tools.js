// SPDX-License-Identifier: MIT OR Apache-2.0
import { makeSlot, uniqueName } from '../../core/model.js';
import { applyDrawOrder } from '../../core/pose.js';
import { bakeMeshFFD, bakeLayerOrder, setLayerOrder } from './rigby-adapter.js';

/** Apply the directed S13 transition to artwork with an explicitly matching lattice. */
export function bakeViewTransition(doc, runtime, { slot, attachment, skin, from, to, lattice, frames = 5, fps = 30, part, animation, startTime = 0 }) {
  if (!Number.isInteger(frames) || !Number.isInteger(fps) || fps < 1 || fps > 120) throw new Error('请填写整数帧数和 1–120 的帧率。');
  if (!Number.isFinite(startTime) || startTime < 0) throw new Error('过渡开始时间必须是非负秒数。');
  const count = runtime.multiangle.transitionFrames(frames);
  const end = runtime.multiangle.smoothFFD(from, to, 1, part);
  if (!end.points?.length) throw new Error('需要两个视角的对应晶格位移。');
  return bakeMeshFFD(doc, { slot, attachment, skin, lattice, animation: animation ?? 'CTA view FFD',
    times: Array.from({ length: count + 1 }, (_, i) => startTime + i / fps),
    displacements: time => runtime.multiangle.smoothFFD(from, to, (time - startTime) * fps / count, part).points.flatMap(p => [p.x, p.y]),
  });
}

function layerPlan(doc, runtime, settings, frame) {
  if (!settings.parts || typeof settings.parts !== 'object' || Array.isArray(settings.parts)) throw new Error('请提供图层到部位的映射。');
  const parts = Object.entries(settings.parts);
  if (!parts.length) throw new Error('至少映射一个图层。');
  const ids = new Set(), known = new Set(Object.values(runtime.skin.SPRITE_ANGLE_TABLE).map(part => String(part.id)));
  for (const [slot, part] of parts) {
    if (doc.slotIndex(slot) === null) throw new Error(`找不到图层 ${slot}。`);
    const id = runtime.layerorder.partId(part);
    if (!known.has(id)) throw new Error(`未知标准部位 ${part}。`);
    if (ids.has(id)) throw new Error(`部位 ${part} 已映射到另一图层。`);
    ids.add(id);
  }
  const effective = { ...settings.angles, ...frame.angles };
  const sprites = doc.slots.map(({ name }) => ({ slot: name, name,
    id: Object.hasOwn(settings.parts, name) ? runtime.layerorder.partId(settings.parts[name]) : undefined,
    angles: Object.hasOwn(effective, name) ? effective[name] : 0, view: frame.view ?? settings.view ?? 'base' }));
  // Unmapped slots participate in the stable sort but never in the CTA rules.
  for (const sprite of sprites) if (sprite.id === undefined) sprite.name = `Unmapped slot ${sprite.slot}`;
  const result = runtime.layerorder.apply({ yaw: frame.yaw ?? 0, pitch: frame.pitch ?? 0 }, sprites);
  if (result.conflicts.length) throw new Error(`图层规则冲突：${result.conflicts.join('、')}`);
  return result;
}

export function applyLayerCalibration(doc, runtime, settings, animate) {
  const frames = settings.frames;
  if (!Array.isArray(frames) || !frames.length) throw new Error('请添加至少一个图层姿态。');
  const plans = (animate ? frames : frames.slice(0, 1)).map(frame => ({ time: frame.time,
    order: layerPlan(doc, runtime, settings, frame).sprites.map(sprite => sprite.slot) }));
  return animate ? bakeLayerOrder(doc, { animation: settings.name ?? 'CTA layer order', frames: plans }) : setLayerOrder(doc, plans[0]);
}

/** Use the patch rule to choose a layer, then add its authored patch as a native attachment. */
export function createLayerPatch(doc, runtime, settings, { pair, attachments }) {
  const frame = settings.frames?.[0];
  if (!frame) throw new Error('请添加补片参考姿态。');
  const result = layerPlan(doc, runtime, settings, frame);
  const patch = result.patches.find(item => item.pair === pair);
  if (!patch) throw new Error('未找到已映射部位组合的补片规则。');
  const source = result.sprites.find(sprite => sprite.id === patch.part);
  const sourceIndex = doc.slotIndex(source.slot), original = doc.slots[sourceIndex];
  const attachment = doc.attachment(sourceIndex, attachments?.[source.slot], doc.skin);
  if (!attachment || !['region', 'mesh'].includes(attachment.type)) throw new Error(`请选择 ${source.slot} 中已有的补片图像或网格。`);
  const patchSlot = makeSlot(uniqueName(`${source.slot} patch`, name => doc.slotIndex(name) !== null), original.bone, structuredClone(attachment));
  patchSlot.color = original.color.slice(); patchSlot.blend = original.blend;
  const keyed = doc.animations.flatMap(animation => animation.drawOrder.filter(key => key.value?.length).map(key => ({ key,
    order: applyDrawOrder(doc.slots.length, key.value).map(i => doc.slots[i].name) })));
  const insertAfterSource = order => order.splice(order.indexOf(source.slot) + 1, 0, patchSlot.name);
  const order = doc.slots.map(slot => slot.name);
  insertAfterSource(order);
  doc.slots.push(patchSlot);
  setLayerOrder(doc, { order });
  // Keep the patch adjacent to its source in the already-authored orders too.
  for (const entry of keyed) {
    insertAfterSource(entry.order);
    const positions = new Map(entry.order.map((name, i) => [name, i]));
    entry.key.value = doc.slots.map((slot, i) => ({ slot: i, offset: positions.get(slot.name) - i }));
  }
  return patchSlot;
}
